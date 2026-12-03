<div align="center">

# 🌊 Driftly · 漂遇

**Local-First Anonymous Social, Drift Bottle & Shake-to-Match Telegram Mini App**  
**轻量级、本地优先的陌生人匿名交友、漂流瓶与摇一摇 Telegram Mini App**

[![Open in Telegram](https://img.shields.io/badge/Open_in_Telegram-@driftlybot-26A5E4?style=for-the-badge&logo=telegram)](https://t.me/driftlybot/app)
[![Web Demo](https://img.shields.io/badge/Web_Preview-GitHub_Pages-3b82f6?style=for-the-badge&logo=github)](https://bubu629.github.io/driftly/)
[![Cloudflare Workers](https://img.shields.io/badge/Backend-Cloudflare_Workers-f38020?style=for-the-badge&logo=cloudflare)](https://workers.cloudflare.com/)
[![Cloudflare D1](https://img.shields.io/badge/Database-Cloudflare_D1-22c55e?style=for-the-badge&logo=sqlite)](https://developers.cloudflare.com/d1/)
[![Telegram Stars](https://img.shields.io/badge/VIP-Telegram_Stars-f59e0b?style=for-the-badge&logo=telegram)](https://core.telegram.org/bots/payments-stars)

👉 **Launch Telegram Mini App / 立即在 Telegram 中打开：** **[t.me/driftlybot/app](https://t.me/driftlybot/app)**

</div>

---

## 🚀 Try It Now / 立即体验

* **Telegram Mini App (推荐 / Recommended):** https://t.me/driftlybot/app
* **Web Preview (网页游客预览):** https://bubu629.github.io/driftly/

---

## ✨ Features / 核心功能

| Feature / 功能 | English | 中文说明 |
| :--- | :--- | :--- |
| **🍾 Drift Bottle<br>漂流瓶** | Throw bottles with mood tags (`Chat`, `Secret`, `Wish`, `Share`), pick random bottles from strangers, and reply to start an anonymous chat. | 支持心情标签（闲聊/树洞/许愿/分享）扔出漂流瓶，随机捞取陌生人瓶子并一键回复开启匿名对话。 |
| **📱 Shake to Match<br>摇一摇偶遇** | Gyroscope & haptic vibration matching (with one-tap fallback) to pair you with online strangers in real time. | 支持手机陀螺仪摇动与震动反馈（兼顾一键按钮兜底），实时匹配正在线上的有缘人。 |
| **📍 Privacy-First Nearby<br>脱敏附近的人** | Fuzzy city-level distance powered by Cloudflare Edge (`request.cf`) — zero intrusive GPS permission popups. | 基于 Cloudflare 边缘节点自动计算模糊城市距离，无需弹窗索要精准 GPS 权限，保护真实隐私。 |
| **💬 Anonymous Chat & Reveal<br>匿名聊 & 双向换名片** | Bubble chat with unread badges, block/report safety controls, and mutual-consent Telegram `@username` exchange. | 实时气泡聊天室，支持未读红点、拉黑举报，以及**双方同意后才解锁交换 Telegram `@username` 名片**。 |
| **🔔 Offline Bot Push<br>离线私信提醒** | Integrated with Telegram Bot API to notify you when someone picks your bottle or messages you while offline. | 接入 Telegram Bot 主动推送，即使关闭 Mini App，收到回复或新消息也能第一时间收到私信提醒。 |
| **👑 Telegram Stars VIP<br>原生 Stars 变现** | Free daily quota (3 picks & 3 shakes/day) with native Telegram Stars (`XTR`) checkout for unlimited access & gender filters. | 免费用户每日 3 次捞瓶/摇一摇，内置原生 Telegram Stars 支付一键开通 VIP，解锁无限次数与性别筛选。 |
| **🌐 Bilingual & Dark UI<br>中英双语暗黑风** | Clean dark interface with instant `中文 / EN` switching and customizable nickname, avatar & gender. | 极简暗黑 UI，支持一键中英文切换，支持自定义匿名昵称、表情头像与性别。 |

---

## ⚡ Architecture / 架构亮点

Built with an **asset-light, zero-build, local-first** edge architecture for near-zero operating cost:  
采用**零构建、资产轻量、本地优先**的边缘计算架构，极低运维成本即可支撑高并发访问：

* **Frontend / 前端:** Single-file Vanilla HTML/CSS/JS hosted on GitHub Pages (`/docs`), ready for Capacitor Android APK packaging.
* **Local-First Cache / 本地优先缓存:** `localStorage` caching for profiles, read cursors, blocks, and chat history + `?after_id=` incremental delta sync + auto-pause polling when backgrounded.
* **Backend / 后端:** Cloudflare Workers handling API routing, CORS, fuzzy geo-location, and Telegram Bot Webhook callbacks.
* **Database / 数据库:** Cloudflare D1 (SQLite) storing `users`, `bottles`, `rooms`, `messages`, `blocks`, and `reports`.

---

## 🛠️ Quick Deploy / 快速部署

~~~bash
# 1. Create & initialize Cloudflare D1 database / 创建并初始化 D1 数据库
cd worker
npx wrangler d1 create driftly-db
npx wrangler d1 execute driftly-db --remote --file=./schema.sql
npx wrangler d1 execute driftly-db --remote --file=./migrate_v2.sql

# 2. Configure Bot Token & deploy Worker / 配置机器人 Token 并部署后端
npx wrangler secret put BOT_TOKEN
npx wrangler deploy

# 3. Bind Telegram Webhook for Stars payments / 绑定 Webhook 开启 Stars 支付回调
curl "https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook?url=https://<YOUR_WORKER_URL>/webhook"
~~~

Then enable **GitHub Pages** on `main` -> `/docs`, and bind the URL in `@BotFather`.  
随后在 GitHub 仓库开启 Pages（`main` 分支 `/docs` 目录），并在 `@BotFather` 中绑定上线地址即可。

---

## 📄 License

MIT License — Star ⭐ this repo if you find it useful!  
MIT 开源协议 — 如果这个项目对你有帮助，欢迎点个 Star ⭐ 支持！
