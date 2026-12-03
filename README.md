# Simple Core (SC v1) 🟢

Part of the **Simple Series** — a minimalist, zero-bloat, self-hosted data & multi-device sync hub built for **TrueNAS SCALE** and Docker.

Simple Core lets you host your own data on your home server or NAS and synchronize your **Simple Series** Android applications (**Simple Shopping List** and **Simple Budget Tracker**) across any number of phones, tablets, and browsers without relying on third-party clouds.

---

## 📱 Companion Android Applications (Simple Series)

Simple Core is designed to pair seamlessly with the **Simple Series** Android apps via built-in QR code pairing:

| App | Platform | Status | Syncs With Simple Core |
|---|---|---|---|
| **Simple Shopping List** | Android | *Google Play — Coming Soon* | Real-time grocery & shopping lists with conflict-free item merging and 30-day deletion tombstones |
| **Simple Budget Tracker** | Android | *Google Play — Coming Soon* | Monthly expenses & income, category budgets, detailed multi-currency **Base Savings** breakdown, and daily FX rates |

> **Note:** Direct Google Play Store download badges and links will be added here as soon as the apps go live on Google Play.

---

## ✨ Key Features

- **Multi-App Hub for the Simple Series**:
  - **Simple Shopping List (`shopping-list`)**: Smart item-level timestamp conflict resolution (`updatedAt` Last-Write-Wins) + 30-day deletion tombstones (`deletedMap`), ensuring groceries added or crossed off on two phones simultaneously merge without ever losing an item.
  - **Simple Budget Tracker (`budget-tracker`)**: Full sync for monthly expenses, income, category budgets, merchant descriptions, and multi-currency **Base Savings** accounts (Cash, Bank, ETF, Stocks, Crypto, Gold, Deposits, Bonds).
  - **Automatic Daily FX Rate Engine (`v1.2.0`)**: Fetches live FX rates once every 24 hours and automatically recalculates foreign-currency Base Savings accounts against your chosen base currency.
  - **Future-Proof Namespaces**: Any `/api/v1/sync/:appId` endpoint automatically provisions an isolated, conflict-free dataset bucket.
- **Web Admin & Analytics Dashboard (Port `3080`)**:
  - **Live Shopping List Manager**: View, add, cross off, search, filter, edit, and delete shopping list items directly from your browser on TrueNAS.
  - **Budget Analytics & Insights (`v1.2.0`)**: Clean 4-tab view (**Overview**, **Base Savings**, **Patterns & Merchants**, and **Ledger**) with 12-month cashflow charts, category donut, weekday spending patterns, top merchants, and CSV/JSON export.
  - **Offline QR Code Phone Pairing**: Built-in pure-SVG QR Code generator (100% offline/LAN private) encoding your Server URL and Sync Key for rapid mobile setup.
  - **Import / Export Compatibility**: Directly import your existing backups from Simple Shopping List or Simple Budget Tracker, or export full server snapshots.
  - **Connected Devices & Sync Audit Log**: See every device syncing with your TrueNAS server and inspect recent sync merges.
- **Zero External Dependencies**:
  - Written in 100% native Node.js (`http`, `https`, `fs`, `crypto`) — zero `node_modules` bloat, instant `<200ms` startup, and atomic JSON storage with automatic rolling backups in `/data/backups/`.
- **Built-In Security Shield (`v1.1.0`)**:
  - **Brute-Force IP Lockout**: Automatically locks out any IP for 15 minutes (`HTTP 429`) after 5 failed Sync Key attempts, and logs blocked attempts in the Sync Activity Log.
  - **Constant-Time Key Verification**: Uses SHA-256 digests + `crypto.timingSafeEqual` / `hmac.compare_digest` to prevent timing side-channel attacks.
  - **Security Headers & DoS Guards**: Enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on API routes, 2MB payload caps, and Slowloris socket timeouts.
  - **Native TLS / HTTPS Support**: Optional `TLS_CERT_FILE` and `TLS_KEY_FILE` environment variables to serve `https://` directly (or pair effortlessly with **Tailscale** / **Cloudflare Tunnel** / **Nginx Proxy Manager**).

---

## 🚀 How to Deploy on TrueNAS SCALE ("Install via YAML")

TrueNAS SCALE (Electric Eel 24.10+ / Fangtooth 25.04+) includes native Docker Compose support via **Install via YAML**. Because Simple Core has zero npm dependencies, you don't even need to push an image to Docker Hub first!

### Step 1: Copy Files to Your TrueNAS Dataset
1. Create a folder on your TrueNAS dataset (for example via SMB share), such as:
   ```text
   /mnt/pool/appdata/simple-core
   ```
   *(Replace `pool` with your actual TrueNAS storage pool name).*
2. Copy the contents of this `SC v1` folder into `/mnt/pool/appdata/simple-core`:
   - `server.js`
   - `package.json`
   - `public/` (`index.html`, `styles.css`, `app.js`, `qr.js`)

### Step 2: Paste the YAML in TrueNAS Apps
1. Open your **TrueNAS Web UI** and go to **Apps** → **Discover Apps**.
2. Click the **three dots menu (`⋮`)** in the top-right corner and choose **Install via YAML**.
3. Set **Application Name** to: `simple-core`
4. Paste the contents of [`truenas-compose.yml`](./truenas-compose.yml) into **Custom Config**:

```yaml
services:
  simple-core:
    image: ghcr.io/bolaykim/simple-core:latest
    container_name: simple-core
    hostname: simple-core
    restart: unless-stopped
    ports:
      - "3080:3080"
    environment:
      - TZ=Europe/Warsaw
      - PORT=3080
      - HOST=0.0.0.0
      - DATA_DIR=/data
      - SERVER_NAME=Simple Core (TrueNAS)
      - SYNC_KEY=simple-core-key
    volumes:
      - /mnt/pool/appdata/simple-core/data:/data
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3080/api/v1/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 5s
```

5. Update `/mnt/pool/appdata/simple-core` to match your pool name, optionally customize `SYNC_KEY`, and click **Save**.
6. Open **`http://<YOUR-TRUENAS-IP>:3080`** in your browser!

---

## 🐳 Alternative: Standard Docker Compose (Anywhere)

If you are running Docker via SSH, Dockge, Portainer, or another Linux/Windows host:

```bash
docker compose up -d --build
```

This builds the self-contained [`Dockerfile`](./Dockerfile) and persists all database files in `./data`.

---

## 💻 Running Locally on Windows (For Testing)

Double-click **`start.bat`** or run:

```powershell
node server.js
```

Then visit **`http://localhost:3080`**.

---

## 🔌 REST API Reference (For Simple Series Apps)

All `/api/v1/*` endpoints (except `/api/v1/health`) require your Sync Key passed via header `X-Sync-Key: <your-key>` (or `Authorization: Bearer <your-key>` or `?key=<your-key>`).

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/v1/health` | Public health check & server name discovery |
| `GET` | `/api/v1/info` | Server stats, apps summary, connected devices & sync logs |
| `POST` | `/api/v1/sync/shopping-list` | Smart bidirectional timestamp + tombstone merge for Simple Shopping List |
| `POST` | `/api/v1/sync/:appId` | Smart bidirectional merge for any Simple Series app (`budget-tracker`, etc.) |
| `GET` | `/api/v1/shopping-list/items` | Get current shopping list items and deletion map |
| `POST` | `/api/v1/shopping-list/items` | Add a new shopping list item (`{ "text": "Fresh Milk" }`) |
| `PATCH` | `/api/v1/shopping-list/items/:id` | Toggle completion or rename an item (`{ "completed": true }`) |
| `DELETE` | `/api/v1/shopping-list/items/:id` | Delete item & record 30-day tombstone so phones remove it too |
| `POST` | `/api/v1/shopping-list/actions` | Bulk actions: `{ "action": "clear-completed" \| "uncheck-all" \| "clear-all" }` |
| `GET` | `/api/v1/backup` | Download full Simple Core JSON snapshot |
| `POST` | `/api/v1/restore` | Restore full snapshot or import a `Simple Shopping List` backup JSON |

---

## ☕ Support Simple Core & the Simple Series

Simple Core is 100% free, open-source, and self-hosted with zero tracking or subscriptions. If it helps you manage your home or budget, you can support ongoing development with a coffee:

[![Support via PayPal](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-PayPal-0070ba?style=for-the-badge&logo=paypal&logoColor=white)](https://www.paypal.com/ncp/payment/CQJS8ERS5WBFL)
