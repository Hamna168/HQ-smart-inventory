# HQ Smart Inventory — Production Deployment Checklist

## 1. Prerequisites
- **MongoDB Atlas (M10+ Replica Set)** or local **Docker MongoDB Replica Set (`rs0`)** — required for ACID multi-document transactions (`session.withTransaction()`) and Point-in-Time Recovery (PITR).
- **Node.js v20+** (or Docker 24+).
- **HTTPS Domain** with TLS termination (Render, Railway, Fly.io, Cloudflare, or Nginx).

## 2. Environment Secrets (`server/.env`)
Copy [`server/.env.example`](file:///c:/Users/HP/hq-inventory/server/.env.example) to `server/.env` and configure:
1. `NODE_ENV=production`
2. `MONGO_URI` — MongoDB replica set connection string (`MONGO_MAX_POOL_SIZE=20` recommended).
3. `JWT_SECRET` — Minimum 32+ random characters (no dictionary words like `secret`, `change_this`, `12345`, or `default`).
4. `CLIENT_ORIGIN` — Exact HTTPS frontend URL (e.g. `https://app.yourdomain.com`). Never use `*` in production.
5. `EASYPAISA_ACCOUNT_NUMBER=+92 3319300535` & `EASYPAISA_ACCOUNT_TITLE=HQ Smart Inventory`.
6. `VENDOR_ADMIN_KEY` — Strong random key used to confirm Easypaisa TIDs (`POST /api/subscription/easypaisa-verify`) and trigger global auto-renewals.
7. `SAFEPAY_API_KEY`, `SAFEPAY_SECRET_KEY`, `SAFEPAY_WEBHOOK_SECRET` — Live merchant keys from Safepay dashboard; point Safepay webhook callback to `https://<your-domain>/api/subscription/webhook`.
8. `VENDOR_PUBLIC_KEY` — Vendor RSA-2048 public PEM key for verifying offline license files.
9. `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` — SMTP credentials for Password Reset emails and Low-Stock alerts.

## 3. Deploy Options
- **Docker Compose**: `docker compose up -d --build`
- **Render**: Connect repo using [`render.yaml`](file:///c:/Users/HP/hq-inventory/render.yaml) and fill `sync: false` secrets.
- **Direct Node**:
  ```powershell
  npm --prefix client ci
  npm --prefix client run build
  npm --prefix server ci --omit=dev
  npm --prefix server start
  ```

## 4. Post-Deploy Smoke Checks
- `GET /api/health` returns `200 OK` with `{ ok: true, database: "connected" }`.
- `GET /` serves the React SPA (`client/dist/index.html`).
- Register a test organization at `/`: confirm 14-day `TRIAL` banner, default `Main Warehouse` (`WH-MAIN`), and Chart of Accounts.
- Confirm Easypaisa account `+92 3319300535` is shown on the Subscription page and verify a test TID using `node server/src/scripts/verify_easypaisa.js --ref <TID>` (or `POST /api/subscription/easypaisa-verify` with `x-vendor-admin-key`).
- Run `npm --prefix server test` locally before every release tag.
