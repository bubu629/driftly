const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,X-User-Id,X-User-Name,X-User-Username"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS }
  });

const distKm = (lat1, lon1, lat2, lon2) => {
  if (lat1 == null || lat2 == null) return null;
  const R = 6371, rad = d => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.max(1, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
};

async function notifyTG(env, tgId, text) {
  if (!env.BOT_TOKEN || !/^\d+$/.test(String(tgId))) return;
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: tgId, text })
  }).catch(() => {});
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

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname;
    const db = env.DB;
    const uid = request.headers.get("X-User-Id") || "";
    const now = Date.now();

    if (path === "/health") return json({ ok: true, service: "driftly-api" });
    if (!uid) return json({ error: "Missing X-User-Id" }, 401);

    // 1. 同步用户与模糊定位（基于 Cloudflare 边缘位置，无需弹窗）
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
        INSERT INTO users (tg_id,nickname,username,avatar_emoji,city,lat,lng,last_active)
        VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(tg_id) DO UPDATE SET
          nickname=excluded.nickname,
          username=CASE WHEN excluded.username!='' THEN excluded.username ELSE users.username END,
          avatar_emoji=excluded.avatar_emoji,
          city=excluded.city,
          lat=COALESCE(excluded.lat, users.lat),
          lng=COALESCE(excluded.lng, users.lng),
          last_active=excluded.last_active
      `).bind(uid, nickname, username, avatar, city, lat, lng, now).run();
      return json({ ok: true, city });
    }

    // 2. 扔漂流瓶
    if (path === "/api/bottles" && request.method === "POST") {
      const { content, mood = "chat" } = await request.json();
      if (!content || !content.trim()) return json({ error: "内容不能为空" }, 400);
      const id = crypto.randomUUID().slice(0, 10);
      await db.prepare(
        "INSERT INTO bottles (id,sender_id,content,mood,status,created_at) VALUES (?,?,?,?,'floating',?)"
      ).bind(id, uid, content.trim().slice(0, 300), mood, now).run();
      return json({ ok: true, id });
    }

    // 3. 捞漂流瓶
    if (path === "/api/bottles/pick" && request.method === "GET") {
      const row = await db.prepare(`
        SELECT b.id, b.sender_id, b.content, b.mood, b.created_at, u.nickname, u.avatar_emoji, u.city
        FROM bottles b LEFT JOIN users u ON b.sender_id = u.tg_id
        WHERE b.status='floating' AND b.sender_id != ?
        ORDER BY RANDOM() LIMIT 1
      `).bind(uid).first();
      return json({ bottle: row || null });
    }

    // 4. 回复漂流瓶并开启聊天室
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

    // 5. 附近的人
    if (path === "/api/nearby" && request.method === "GET") {
      const me = await db.prepare("SELECT lat,lng FROM users WHERE tg_id=?").bind(uid).first();
      const { results } = await db.prepare(
        "SELECT tg_id,nickname,avatar_emoji,city,lat,lng,last_active FROM users WHERE tg_id!=? ORDER BY last_active DESC LIMIT 30"
      ).bind(uid).all();
      const list = results.map(u => ({
        tg_id: u.tg_id,
        nickname: u.nickname,
        avatar_emoji: u.avatar_emoji,
        city: u.city,
        distance_km: me ? distKm(me.lat, me.lng, u.lat, u.lng) : null,
        last_active: u.last_active
      })).sort((a, b) => (a.distance_km ?? 99999) - (b.distance_km ?? 99999));
      return json({ users: list });
    }

    // 6. 摇一摇匹配（优先 15 秒内同摇，兜底最近活跃用户）
    if (path === "/api/shake" && request.method === "POST") {
      await db.prepare("UPDATE users SET last_shake=?, last_active=? WHERE tg_id=?").bind(now, now, uid).run();
      let peer = await db.prepare(
        "SELECT tg_id,nickname,avatar_emoji,city FROM users WHERE tg_id!=? AND last_shake>? ORDER BY RANDOM() LIMIT 1"
      ).bind(uid, now - 15000).first();
      let mode = "realtime";
      if (!peer) {
        peer = await db.prepare(
          "SELECT tg_id,nickname,avatar_emoji,city FROM users WHERE tg_id!=? ORDER BY last_active DESC LIMIT 1"
        ).bind(uid).first();
        mode = "recent";
      }
      if (!peer) return json({ matched: null });
      const room = await getOrCreateRoom(db, uid, peer.tg_id, "shake");
      return json({ matched: peer, room_id: room.id, mode });
    }

    // 7. 主动打招呼开房（附近的人）
    if (path === "/api/rooms/open" && request.method === "POST") {
      const { target_id } = await request.json();
      if (!target_id || target_id === uid) return json({ error: "无效目标" }, 400);
      const room = await getOrCreateRoom(db, uid, target_id, "nearby");
      return json({ ok: true, room_id: room.id });
    }

    // 8. 聊天室列表
    if (path === "/api/rooms" && request.method === "GET") {
      const { results } = await db.prepare(`
        SELECT r.*,
          CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END AS peer_id,
          u.nickname AS peer_name, u.avatar_emoji AS peer_avatar, u.city AS peer_city,
          (SELECT content FROM messages m WHERE m.room_id=r.id ORDER BY m.id DESC LIMIT 1) AS last_msg
        FROM rooms r
        LEFT JOIN users u ON u.tg_id = (CASE WHEN r.user_a=? THEN r.user_b ELSE r.user_a END)
        WHERE r.user_a=? OR r.user_b=?
        ORDER BY r.updated_at DESC LIMIT 30
      `).bind(uid, uid, uid, uid).all();
      return json({ rooms: results });
    }

    // 9. 单个房间消息 & 双向名片状态
    const msgMatch = path.match(/^\/api\/rooms\/([^/]+)\/messages$/);
    if (msgMatch) {
      const roomId = msgMatch[1];
      const room = await db.prepare("SELECT * FROM rooms WHERE id=?").bind(roomId).first();
      if (!room || (room.user_a !== uid && room.user_b !== uid)) return json({ error: "无权访问" }, 403);
      const peerId = room.user_a === uid ? room.user_b : room.user_a;

      if (request.method === "GET") {
        const { results } = await db.prepare(
          "SELECT id,sender_id,content,created_at FROM messages WHERE room_id=? ORDER BY id ASC LIMIT 100"
        ).bind(roomId).all();
        const bothAgreed = room.a_share_contact === 1 && room.b_share_contact === 1;
        const myAgreed = (room.user_a === uid ? room.a_share_contact : room.b_share_contact) === 1;
        const peer = await db.prepare("SELECT nickname,avatar_emoji,city,username FROM users WHERE tg_id=?").bind(peerId).first();
        return json({
          messages: results,
          peer: {
            nickname: peer?.nickname || "神秘旅人",
            avatar_emoji: peer?.avatar_emoji || "🌊",
            city: peer?.city || "",
            username: bothAgreed ? (peer?.username || null) : null
          },
          my_agreed: myAgreed,
          both_agreed: bothAgreed
        });
      }

      if (request.method === "POST") {
        const { content } = await request.json();
        if (!content || !content.trim()) return json({ error: "空消息" }, 400);
        await db.prepare("INSERT INTO messages (room_id,sender_id,content,created_at) VALUES (?,?,?,?)")
          .bind(roomId, uid, content.trim().slice(0, 500), now).run();
        await db.prepare("UPDATE rooms SET updated_at=? WHERE id=?").bind(now, roomId).run();
        await notifyTG(env, peerId, "💬 你在 Driftly 收到一条新匿名消息，点击查看！");
        return json({ ok: true });
      }
    }

    // 10. 双向同意交换 Telegram 名片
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

    return json({ error: "Not Found" }, 404);
  }
};
