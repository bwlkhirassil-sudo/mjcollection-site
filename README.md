# M&J COLLECTION — Website + Admin Panel

This package contains the full site (same design/UI as before) plus a real backend:

- `public/index.html` — the storefront. It now loads editable content from `/api/content` on every page view, so admin changes appear to every visitor immediately.
- `admin/` — password-protected control panel at `/admin`.
- `server.js` — a small Node.js server (no external npm packages needed) that serves the site, protects `/admin`, and stores content in `data/content.json` on the server (a real server-side data store, not browser localStorage).
- `config/admin.json` — holds only a salted password **hash** (never the plain password). It is created automatically the first time the server runs.
- `scripts/set-admin-password.js` — change the admin password any time.

## 1. Run it

Requires Node.js 18+ (no npm install needed — zero dependencies).

```
node server.js
```

The site runs at `http://localhost:3000/` and the admin panel at `http://localhost:3000/admin`.

## 2. Set your admin password

```
node scripts/set-admin-password.js "choose-a-strong-password"
```

Run this before you deploy, or right after your first deploy. If you skip it, the server auto-generates a random password on first start and prints it once in the server logs.

## 3. Editing content

Go to `/admin`, log in, edit any field (brand name, phone, WhatsApp number, email, Instagram/Facebook/TikTok, address, hours, hero image, logo/favicon), then click **Save Changes**. The public site immediately reflects the new values for every visitor because it reads them from `/api/content` on load.

## 4. Put it live on the internet (get a public link)

This sandbox cannot expose a permanent public URL by itself. Deploy this folder to any Node.js hosting provider — it takes about 5 minutes and needs no code changes. Two easy, free options:

### Option A — Render.com (recommended, no credit card)
1. Create a free account at render.com.
2. Put this project in a GitHub repo (or use Render's "Deploy from a zip" / "Public Git repository" option).
3. New → Web Service → connect the repo.
4. Build command: (leave empty) — Start command: `node server.js`.
5. Add an environment variable `ADMIN_PASSWORD` if you want to set the first password directly (otherwise use `scripts/set-admin-password.js` via the Render shell after deploy).
6. Deploy. Render gives you a public URL like `https://mjcollection.onrender.com`.

### Option B — Replit
1. Create a free account at replit.com → "Create Repl" → Node.js.
2. Upload all files from this project.
3. Click **Run**. Replit gives you an instant public URL.

> Note on persistence: free tiers on most hosts use a container that can restart when idle. `data/content.json` will persist between requests while the instance is alive, but a full redeploy/restart on some free tiers can reset the filesystem to the deployed version. For guaranteed long-term persistence, use a host with a persistent disk/volume (e.g. Render's paid persistent disk) — ask if you'd like help wiring that up.

## Security notes
- The admin password is never stored in plain text and never shipped to the browser — only a salted hash lives on the server (`config/admin.json`).
- `/admin` always checks a server-side session cookie before rendering the panel; there is no client-side-only gate to bypass.
- Login attempts are rate-limited (8 tries / 10 minutes per IP).
