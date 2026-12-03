const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,X-User-Id"
};

const PLANS = {
  vip_7d:  { title: "Driftly VIP (7天)",  desc: "无限捞瓶子/摇一摇 + 性别筛选", stars: 50,  days: 7 },
  vip_30d: { title: "Driftly VIP (30天)", desc: "无限捞瓶子/摇一摇 + 性别筛选", stars: 100, days: 30 }
};

const FREE_DAILY_LIMIT = 3;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS }
  });

const todayStr = () => new Date().toISOString().slice(0, 10);

const distKm = (lat1, lon1, lat2, lon2) => {
  if (lat1 == null || lat2 == null) return null;
  const R = 6371, rad = d => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.max(1, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
};

async function tgApi(env, method, payload) {
  if (!env.BOT_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }).catch(() => null);
  return res ? res.json().catch(() => null) : null;
}

async function notifyTG(env, tgId, text) {
  if (!/^\d+$/.test(String(tgId))) return;
  await tgApi(env, "sendMessage", { chat_id: tgId, text });
}

async function getOrCreateRoom(db, u1, u2, source) {
  const [a, b] = u1 < u2 ? [u1, u2] : [u2, u1];
  const existing = await db.prepare("SELECT * FROM rooms WHERE user_a=? AND user_b=?").bind(a, b).first();
  if (existing) return existing;
  const id = crypto.randomUUID().slice(0, 12);
  const now = Date.now();
  await db.prepare(
    "INSERT INTO rooms (id,user_a,user_b,source,created_at,updated_at) VALUES (?,?,?,?,?,?)"
  ).bind(id, a, b, source, now, now).run();
  return { id, user_a: a, user_b: b, source, a_share_contact: 0, b_share_contact: 0 };
}

async function getUserWithQuota(db, uid) {
  let u = await db.prepare("SELECT * FROM users WHERE tg_id=?").bind(uid).first();
  if (!u) return null;
  const today = todayStr();
  if (u.daily_date !== today) {
    await db.prepare("UPDATE users SET daily_date=?, daily_picks=0, daily_shakes=0 WHERE tg_id=?")
      .bind(today, uid).run();
    u.daily_date = today;
    u.daily_picks = 0;
    u.daily_shakes = 0;
  }
  u.is_vip = (u.vip_until || 0) > Date.now();
  return u;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname;
    const db = env.DB;
    const now = Date.now();

    if (path === "/health") return json({ ok: true, service: "driftly-api", v: 2 });

    // Telegram Stars 支付 Webhook 回调
    if (path === "/webhook" && request.method === "POST") {
      const update = await request.json().catch(() => ({}));
      if (update.pre_checkout_query) {
        await tgApi(env, "answerPreCheckoutQuery", {
          pre_checkout_query_id: update.pre_checkout_query.id,
          ok: true
        });
        return json({ ok: true });
      }
      const sp = update.message?.successful_payment;
      if (sp) {
        const [planKey, buyerId] = (sp.invoice_payload || "").split(":");
        const plan = PLANS[planKey];
        if (plan && buyerId) {
          const u = await db.prepare("SELECT vip_until FROM users WHERE tg_id=?").bind(buyerId).first();
          const base = Math.max(now, u?.vip_until || 0);
          const newUntil = base + plan.days * 86400000;
          await db.prepare("UPDATE users SET vip_until=? WHERE tg_id=?").bind(newUntil, buyerId).run();
          await notifyTG(env, buyerId, `🎉 恭喜开通 ${plan.title}！已解锁无限捞瓶子、无限摇一摇与性别筛选。`);
        }
      }
      return json({ ok: true });
    }

    const uid = request.headers.get("X-User-Id") || "";
    if (!uid) return json({ error: "Missing X-User-Id" }, 401);

    // 1. 同步用户 + 返回资料、配额、VIP 与未读总数
    if (path === "/api/sync" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const cf = request.cf || {};
      const city = body.city || cf.city || "Unknown";
      const rawLat = body.lat ?? (cf.latitude ? Number(cf.latitude) : null);
      const rawLng = body.lng ?? (cf.longitude ? Number(cf.longitude) : null);
      const lat = rawLat != null ? Math.round(rawLat * 100) / 100 : null;
      const lng = rawLng != null ? Math.round(rawLng * 100) / 100 : null;
      const nickname = (body.nickname || "神秘旅人").slice(0, 20);
      const username = (body.username || "").replace(/^@/, "");
      const avatar = body.avatar_emoji || "🌊";

      await db.prepare(`
        INSERT INTO users (tg_id,nickname,username,avatar_emoji,city,lat,lng,last_active,daily_date)
        VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(tg_id) DO UPDATE SET
          username=CASE WHEN excluded.username!='' THEN excluded.username ELSE users.username END,
          city=excluded.city,
          lat=COALESCE(excluded.lat, users.lat),
          lng=COALESCE(excluded.lng, users.lng),
          last_active=excluded.last_active
      `).bind(uid, nickname, username, avatar, city, lat, lng, now, todayStr()).run();

      const me = await getUserWithQuota(db, uid);
      const unreadRow = await db.prepare(`
        SELECT COUNT(*) AS cnt FROM messages m
        JOIN rooms r ON m.room_id = r.id
        WHERE (r.user_a=? OR r.user_b=?)
          AND m.sender_id != ?
          AND m.created_at > (CASE WHEN r.user_a=? THEN r.a_last_read ELSE r.b_last_read END)
          AND NOT EXISTS (
            SELECT 1 FROM blocks b WHERE b.blocker_id=? AND b.blocked_id=(CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END)
          )
      `).bind(uid, uid, uid, uid, uid, uid).first();

      return json({
        ok: true,
        profile: {
          nickname: me.nickname,
          avatar_emoji: me.avatar_emoji,
          gender: me.gender || "secret",
          city: me.city,
          is_vip: me.is_vip,
          vip_until: me.vip_until || 0,
          picks_left: me.is_vip ? 999 : Math.max(0, FREE_DAILY_LIMIT - (me.daily_picks || 0)),
          shakes_left: me.is_vip ? 999 : Math.max(0, FREE_DAILY_LIMIT - (me.daily_shakes || 0))
        },
        total_unread: unreadRow?.cnt || 0
      });
    }

    // 2. 更新个人资料（昵称、头像、性别）
    if (path === "/api/profile" && request.method === "POST") {
      const { nickname, avatar_emoji, gender } = await request.json();
      const g = ["male", "female", "secret"].includes(gender) ? gender : "secret";
      const nick = (nickname || "神秘旅人").trim().slice(0, 20) || "神秘旅人";
      const av = (avatar_emoji || "🌊").slice(0, 4);
      await db.prepare("UPDATE users SET nickname=?, avatar_emoji=?, gender=? WHERE tg_id=?")
        .bind(nick, av, g, uid).run();
      return json({ ok: true });
    }

    // 3. 扔漂流瓶（带心情标签）
    if (path === "/api/bottles" && request.method === "POST") {
      const { content, mood = "chat" } = await request.json();
      if (!content || !content.trim()) return json({ error: "内容不能为空" }, 400);
      const id = crypto.randomUUID().slice(0, 10);
      await db.prepare(
        "INSERT INTO bottles (id,sender_id,content,mood,status,created_at) VALUES (?,?,?,?,'floating',?)"
      ).bind(id, uid, content.trim().slice(0, 300), mood, now).run();
      return json({ ok: true, id });
    }

    // 4. 捞漂流瓶（每日限额 + 拉黑过滤 + VIP 性别筛选）
    if (path === "/api/bottles/pick" && request.method === "GET") {
      const me = await getUserWithQuota(db, uid);
      if (!me) return json({ error: "请先刷新同步" }, 400);
      if (!me.is_vip && me.daily_picks >= FREE_DAILY_LIMIT) {
        return json({ error: "LIMIT_REACHED", message: "今日免费捞瓶子次数已用完" }, 402);
      }
      const filterGender = url.searchParams.get("gender") || "all";
      const useGender = me.is_vip && ["male", "female"].includes(filterGender);

      const sql = `
        SELECT b.id, b.sender_id, b.content, b.mood, b.created_at, u.nickname, u.avatar_emoji, u.city, u.gender
        FROM bottles b LEFT JOIN users u ON b.sender_id = u.tg_id
        WHERE b.status='floating' AND b.sender_id != ?
          AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_id=? AND bk.blocked_id=b.sender_id) OR (bk.blocker_id=b.sender_id AND bk.blocked_id=?))
          ${useGender ? "AND u.gender = ?" : ""}
        ORDER BY RANDOM() LIMIT 1
      `;
      const stmt = useGender
        ? db.prepare(sql).bind(uid, uid, uid, filterGender)
        : db.prepare(sql).bind(uid, uid, uid);
      const row = await stmt.first();

      if (row && !me.is_vip) {
        await db.prepare("UPDATE users SET daily_picks = daily_picks + 1 WHERE tg_id=?").bind(uid).run();
      }
      const left = me.is_vip ? 999 : Math.max(0, FREE_DAILY_LIMIT - me.daily_picks - (row ? 1 : 0));
      return json({ bottle: row || null, picks_left: left });
    }

    // 5. 回复漂流瓶并开启聊天室
    if (path === "/api/bottles/reply" && request.method === "POST") {
      const { bottle_id, reply } = await request.json();
      const bottle = await db.prepare("SELECT * FROM bottles WHERE id=?").bind(bottle_id).first();
      if (!bottle) return json({ error: "瓶子已消失" }, 404);
      await db.prepare("UPDATE bottles SET status='picked' WHERE id=?").bind(bottle_id).run();
      const room = await getOrCreateRoom(db, uid, bottle.sender_id, "bottle");
      await db.prepare("INSERT INTO messages (room_id,sender_id,content,created_at) VALUES (?,?,?,?)")
        .bind(room.id, bottle.sender_id, "🍾 " + bottle.content, now - 1).run();
      if (reply && reply.trim()) {
        await db.prepare("INSERT INTO messages (room_id,sender_id,content,created_at) VALUES (?,?,?,?)")
          .bind(room.id, uid, reply.trim().slice(0, 500), now).run();
      }
      await db.prepare("UPDATE rooms SET updated_at=? WHERE id=?").bind(now, room.id).run();
      await notifyTG(env, bottle.sender_id, "🌊 有人捞起了你的漂流瓶并回复了你，打开 Driftly 查看！");
      return json({ ok: true, room_id: room.id });
    }

    // 6. 附近的人（拉黑过滤 + VIP 性别筛选）
    if (path === "/api/nearby" && request.method === "GET") {
      const me = await getUserWithQuota(db, uid);
      const filterGender = url.searchParams.get("gender") || "all";
      const useGender = me?.is_vip && ["male", "female"].includes(filterGender);

      const sql = `
        SELECT tg_id,nickname,avatar_emoji,gender,city,lat,lng,last_active FROM users
        WHERE tg_id != ?
          AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_id=? AND bk.blocked_id=users.tg_id) OR (bk.blocker_id=users.tg_id AND bk.blocked_id=?))
          ${useGender ? "AND gender = ?" : ""}
        ORDER BY last_active DESC LIMIT 30
      `;
      const stmt = useGender
        ? db.prepare(sql).bind(uid, uid, uid, filterGender)
        : db.prepare(sql).bind(uid, uid, uid);
      const { results } = await stmt.all();
      const list = results.map(u => ({
        tg_id: u.tg_id,
        nickname: u.nickname,
        avatar_emoji: u.avatar_emoji,
        gender: u.gender || "secret",
        city: u.city,
        distance_km: me ? distKm(me.lat, me.lng, u.lat, u.lng) : null,
        last_active: u.last_active
      })).sort((a, b) => (a.distance_km ?? 99999) - (b.distance_km ?? 99999));
      return json({ users: list });
    }

    // 7. 摇一摇匹配（每日限额 + 拉黑过滤 + VIP 性别筛选）
    if (path === "/api/shake" && request.method === "POST") {
      const me = await getUserWithQuota(db, uid);
      if (!me) return json({ error: "请先刷新同步" }, 400);
      if (!me.is_vip && me.daily_shakes >= FREE_DAILY_LIMIT) {
        return json({ error: "LIMIT_REACHED", message: "今日免费摇一摇次数已用完" }, 402);
      }
      const body = await request.json().catch(() => ({}));
      const useGender = me.is_vip && ["male", "female"].includes(body.gender);
      await db.prepare("UPDATE users SET last_shake=?, last_active=? WHERE tg_id=?").bind(now, now, uid).run();

      const baseWhere = `tg_id!=? AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_id=? AND bk.blocked_id=users.tg_id) OR (bk.blocker_id=users.tg_id AND bk.blocked_id=?)) ${useGender ? "AND gender=?" : ""}`;
      const bindBase = useGender ? [uid, uid, uid, body.gender] : [uid, uid, uid];

      let peer = await db.prepare(`SELECT tg_id,nickname,avatar_emoji,gender,city FROM users WHERE ${baseWhere} AND last_shake>? ORDER BY RANDOM() LIMIT 1`)
        .bind(...bindBase, now - 15000).first();
      if (!peer) {
        peer = await db.prepare(`SELECT tg_id,nickname,avatar_emoji,gender,city FROM users WHERE ${baseWhere} ORDER BY last_active DESC LIMIT 1`)
          .bind(...bindBase).first();
      }
      if (!peer) return json({ matched: null, shakes_left: me.is_vip ? 999 : Math.max(0, FREE_DAILY_LIMIT - me.daily_shakes) });

      if (!me.is_vip) {
        await db.prepare("UPDATE users SET daily_shakes = daily_shakes + 1 WHERE tg_id=?").bind(uid).run();
      }
      const room = await getOrCreateRoom(db, uid, peer.tg_id, "shake");
      const left = me.is_vip ? 999 : Math.max(0, FREE_DAILY_LIMIT - me.daily_shakes - 1);
      return json({ matched: peer, room_id: room.id, shakes_left: left });
    }

    // 8. 主动打招呼开房
    if (path === "/api/rooms/open" && request.method === "POST") {
      const { target_id } = await request.json();
      if (!target_id || target_id === uid) return json({ error: "无效目标" }, 400);
      const room = await getOrCreateRoom(db, uid, target_id, "nearby");
      return json({ ok: true, room_id: room.id });
    }

    // 9. 聊天室列表（含未读红点计数 + 拉黑过滤）
    if (path === "/api/rooms" && request.method === "GET") {
      const { results } = await db.prepare(`
        SELECT r.*,
          CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END AS peer_id,
          u.nickname AS peer_name, u.avatar_emoji AS peer_avatar, u.city AS peer_city, u.gender AS peer_gender,
          (SELECT content FROM messages m WHERE m.room_id=r.id ORDER BY m.id DESC LIMIT 1) AS last_msg,
          (SELECT COUNT(*) FROM messages m WHERE m.room_id=r.id AND m.sender_id!=?
            AND m.created_at > (CASE WHEN r.user_a=? THEN r.a_last_read ELSE r.b_last_read END)) AS unread_count
        FROM rooms r
        LEFT JOIN users u ON u.tg_id = (CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END)
        WHERE (r.user_a=? OR r.user_b=?)
          AND NOT EXISTS (
            SELECT 1 FROM blocks b WHERE b.blocker_id=? AND b.blocked_id=(CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END)
          )
        ORDER BY r.updated_at DESC LIMIT 30
      `).bind(uid, uid, uid, uid, uid, uid, uid, uid).all();
      return json({ rooms: results });
    }

    // 10. 单个房间消息（自动标记已读）
    const msgMatch = path.match(/^\/api\/rooms\/([^/]+)\/messages$/);
    if (msgMatch) {
      const roomId = msgMatch[1];
      const room = await db.prepare("SELECT * FROM rooms WHERE id=?").bind(roomId).first();
      if (!room || (room.user_a !== uid && room.user_b !== uid)) return json({ error: "无权访问" }, 403);
      const peerId = room.user_a === uid ? room.user_b : room.user_a;

      if (request.method === "GET") {
      const afterId = Number(url.searchParams.get("after_id") || 0);
      const { results } = afterId > 0
        ? await db.prepare("SELECT id,sender_id,content,created_at FROM messages WHERE room_id=? AND id>? ORDER BY id ASC LIMIT 100").bind(roomId, afterId).all()
        : await db.prepare("SELECT id,sender_id,content,created_at FROM messages WHERE room_id=? ORDER BY id ASC LIMIT 100").bind(roomId).all();
        const bothAgreed = room.a_share_contact === 1 && room.b_share_contact === 1;
        const myAgreed = (room.user_a === uid ? room.a_share_contact : room.b_share_contact) === 1;
        const peer = await db.prepare("SELECT nickname,avatar_emoji,city,gender,username FROM users WHERE tg_id=?").bind(peerId).first();
        return json({
          messages: results,
          peer: {
            tg_id: peerId,
            nickname: peer?.nickname || "神秘旅人",
            avatar_emoji: peer?.avatar_emoji || "🌊",
            city: peer?.city || "",
            gender: peer?.gender || "secret",
            username: bothAgreed ? (peer?.username || null) : null
          },
          my_agreed: myAgreed,
          both_agreed: bothAgreed
        });
      }

      if (request.method === "POST") {
        const blocked = await db.prepare("SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)")
          .bind(uid, peerId, peerId, uid).first();
        if (blocked) return json({ error: "无法向对方发送消息" }, 403);
        const { content } = await request.json();
        if (!content || !content.trim()) return json({ error: "空消息" }, 400);
        await db.prepare("INSERT INTO messages (room_id,sender_id,content,created_at) VALUES (?,?,?,?)")
          .bind(roomId, uid, content.trim().slice(0, 500), now).run();
        const readCol = room.user_a === uid ? "a_last_read" : "b_last_read";
        await db.prepare(`UPDATE rooms SET updated_at=?, ${readCol}=? WHERE id=?`).bind(now, now, roomId).run();
        await notifyTG(env, peerId, "💬 你在 Driftly 收到一条新匿名消息，点击查看！");
        return json({ ok: true });
      }
    }

    // 11. 双向同意交换名片
    const shareMatch = path.match(/^\/api\/rooms\/([^/]+)\/share$/);
    if (shareMatch && request.method === "POST") {
      const roomId = shareMatch[1];
      const room = await db.prepare("SELECT * FROM rooms WHERE id=?").bind(roomId).first();
      if (!room || (room.user_a !== uid && room.user_b !== uid)) return json({ error: "无权访问" }, 403);
      const col = room.user_a === uid ? "a_share_contact" : "b_share_contact";
      await db.prepare(`UPDATE rooms SET ${col}=1, updated_at=? WHERE id=?`).bind(now, roomId).run();
      const peerId = room.user_a === uid ? room.user_b : room.user_a;
      await notifyTG(env, peerId, "🤝 对方在 Driftly 请求交换 Telegram 好友名片，快去看看！");
      return json({ ok: true });
    }

    // 12. 拉黑用户
    if (path === "/api/block" && request.method === "POST") {
      const { target_id } = await request.json();
      if (!target_id || target_id === uid) return json({ error: "无效目标" }, 400);
      await db.prepare("INSERT OR IGNORE INTO blocks (blocker_id,blocked_id,created_at) VALUES (?,?,?)")
        .bind(uid, target_id, now).run();
      return json({ ok: true });
    }

    // 13. 举报用户（自动顺带拉黑）
    if (path === "/api/report" && request.method === "POST") {
      const { target_id, reason = "不当言论" } = await request.json();
      if (!target_id || target_id === uid) return json({ error: "无效目标" }, 400);
      await db.prepare("INSERT INTO reports (reporter_id,target_id,reason,created_at) VALUES (?,?,?,?)")
        .bind(uid, target_id, reason.slice(0, 200), now).run();
      await db.prepare("INSERT OR IGNORE INTO blocks (blocker_id,blocked_id,created_at) VALUES (?,?,?)")
        .bind(uid, target_id, now).run();
      return json({ ok: true });
    }

    // 14. 生成 Telegram Stars 支付链接
    if (path === "/api/vip/invoice" && request.method === "POST") {
      const { plan = "vip_7d" } = await request.json().catch(() => ({}));
      const p = PLANS[plan];
      if (!p) return json({ error: "无效套餐" }, 400);
      const res = await tgApi(env, "createInvoiceLink", {
        title: p.title,
        description: p.desc,
        payload: `${plan}:${uid}`,
        provider_token: "",
        currency: "XTR",
        prices: [{ label: p.title, amount: p.stars }]
      });
      if (!res?.ok) return json({ error: res?.description || "创建支付链接失败" }, 500);
      return json({ ok: true, invoice_url: res.result });
    }

    return json({ error: "Not Found" }, 404);
  }
};
