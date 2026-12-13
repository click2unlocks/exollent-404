# LENTZX WEB ORDER

Website toko digital otomatis berbasis **HTML5, CSS3, Vanilla JavaScript, Node.js, Express.js, Firebase (Auth, Firestore, Storage), PayQris.id API, dan Telegram Bot API** yang siap di-deploy ke **Vercel**.

## Struktur Folder
- `public/` : Halaman HTML (`index.html`, `checkout.html`, `notifications.html`, `admin.html`), CSS (`css/style.css`), dan JS (`js/*.js`).
- `src/` : Backend Express (`server.js`), REST API routes (`routes/*.js`), dan integrasi Firebase/PayQris/Telegram (`lib/*.js`).
- `firebase.rules` : Aturan keamanan Firebase Firestore.
- `.env.example` : Template Environment Variables.

## Instalasi Lokal
1. Jalankan `npm install`
2. Salin `.env.example` menjadi `.env` dan isi seluruh kredensial Firebase, PayQris.id, serta Telegram Bot.
3. Jalankan `npm run dev` dan buka `http://localhost:3000`.

## Konfigurasi Akun Admin Firebase
1. Aktifkan Email/Password Authentication di Firebase Console.
2. Buat akun admin melalui menu Authentication, salin `UID`-nya.
3. Di Firestore buat dokumen `users/{UID}` dengan field:
   - `email`: `"admin@domain.com"`
   - `role`: `"admin"`
   - `createdAt`: timestamp saat ini

## Konfigurasi PayQris.id & Telegram Webhook
- **Webhook PayQris.id**: Arahkan ke `https://domain-kamu.vercel.app/api/webhook/payqris` (sesuaikan path endpoint API di `.env` jika berbeda pada dokumentasi resmi PayQris.id).
- **Webhook Telegram Bot**: Jalankan request ke:
  `https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://domain-kamu.vercel.app/api/telegram/webhook`
