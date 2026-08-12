// M&J COLLECTION - static site + admin CMS backend
// Zero external dependencies: uses only Node.js built-in modules.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const ADMIN_DIR = path.join(ROOT, 'admin');
const DATA_FILE = path.join(ROOT, 'data', 'content.json');
const CONFIG_FILE = path.join(ROOT, 'config', 'admin.json');
const PORT = process.env.PORT || 3000;

// ---------- helpers ----------
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function writeJson(file, obj) {
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}
function sendJson(res, statusCode, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  }, extraHeaders || {}));
  res.end(body);
}
function sendFile(res, filePath, statusCode) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.ico': 'image/x-icon',
    };
    res.writeHead(statusCode || 200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
}
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    const max = limit || 8 * 1024 * 1024; // 8MB max (covers small base64 images)
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// ---------- password hashing (scrypt) ----------
function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, useSalt, 64).toString('hex');
  return { salt: useSalt, hash };
}
function verifyPassword(password, salt, hash) {
  const attempt = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(attempt, 'hex'), Buffer.from(hash, 'hex'));
}

// ---------- sessions (in-memory) ----------
const SESSIONS = new Map(); // sessionId -> expiresAt (ms)
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
function createSession() {
  const id = crypto.randomBytes(32).toString('hex');
  SESSIONS.set(id, Date.now() + SESSION_TTL_MS);
  return id;
}
function isValidSession(id) {
  if (!id) return false;
  const exp = SESSIONS.get(id);
  if (!exp) return false;
  if (Date.now() > exp) {
    SESSIONS.delete(id);
    return false;
  }
  return true;
}
function destroySession(id) {
  SESSIONS.delete(id);
}

// ---------- basic login rate limiting ----------
const LOGIN_ATTEMPTS = new Map(); // ip -> { count, first }
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 10 * 60 * 1000;
function isLocked(ip) {
  const rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > WINDOW_MS) {
    LOGIN_ATTEMPTS.delete(ip);
    return false;
  }
  return rec.count >= MAX_ATTEMPTS;
}
function recordFailure(ip) {
  const rec = LOGIN_ATTEMPTS.get(ip);
  if (!rec || Date.now() - rec.first > WINDOW_MS) {
    LOGIN_ATTEMPTS.set(ip, { count: 1, first: Date.now() });
  } else {
    rec.count += 1;
  }
}
function clearFailures(ip) {
  LOGIN_ATTEMPTS.delete(ip);
}

// ---------- ensure config exists (first run) ----------
function ensureAdminConfig() {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  if (!fs.existsSync(CONFIG_FILE)) {
    const initialPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    const { salt, hash } = hashPassword(initialPassword);
    writeJson(CONFIG_FILE, { salt, hash });
    console.log('================================================');
    console.log(' No admin password found. Generated one for you:');
    console.log(' ADMIN PASSWORD:', initialPassword);
    console.log(' (stored as a salted hash in config/admin.json)');
    console.log(' Change it any time with:');
    console.log('   node scripts/set-admin-password.js "newPassword"');
    console.log('================================================');
  }
}
ensureAdminConfig();

// ---------- request handler ----------
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(u.pathname);
    const cookies = parseCookies(req);
    const ip = req.socket.remoteAddress || 'unknown';

    // ---- Public content API (read-only) ----
    if (pathname === '/api/content' && req.method === 'GET') {
      const content = readJson(DATA_FILE);
      sendJson(res, 200, content);
      return;
    }

    // ---- Admin auth API ----
    if (pathname === '/api/admin/login' && req.method === 'POST') {
      if (isLocked(ip)) {
        sendJson(res, 429, { error: 'Too many attempts. Try again later.' });
        return;
      }
      const body = await readBody(req);
      let parsed;
      try { parsed = JSON.parse(body); } catch (e) { parsed = {}; }
      const password = parsed.password || '';
      const cfg = readJson(CONFIG_FILE);
      if (password && verifyPassword(password, cfg.salt, cfg.hash)) {
        clearFailures(ip);
        const sid = createSession();
        sendJson(res, 200, { ok: true }, {
          'Set-Cookie': `mj_admin_session=${sid}; HttpOnly; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Strict`,
        });
      } else {
        recordFailure(ip);
        sendJson(res, 401, { error: 'Invalid password' });
      }
      return;
    }

    if (pathname === '/api/admin/logout' && req.method === 'POST') {
      destroySession(cookies.mj_admin_session);
      sendJson(res, 200, { ok: true }, {
        'Set-Cookie': 'mj_admin_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict',
      });
      return;
    }

    // ---- Protected admin content API ----
    if (pathname === '/api/admin/content') {
      if (!isValidSession(cookies.mj_admin_session)) {
        sendJson(res, 401, { error: 'Not authenticated' });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, readJson(DATA_FILE));
        return;
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        let parsed;
        try { parsed = JSON.parse(body); } catch (e) {
          sendJson(res, 400, { error: 'Invalid JSON' });
          return;
        }
        const current = readJson(DATA_FILE);
        const updated = Object.assign({}, current, parsed);
        writeJson(DATA_FILE, updated);
        sendJson(res, 200, { ok: true, content: updated });
        return;
      }
    }

    if (pathname === '/api/admin/whoami' && req.method === 'GET') {
      sendJson(res, 200, { authenticated: isValidSession(cookies.mj_admin_session) });
      return;
    }

    // ---- Admin panel pages (server-guarded, not client-side only) ----
    if (pathname === '/admin' || pathname === '/admin/') {
      if (!isValidSession(cookies.mj_admin_session)) {
        res.writeHead(302, { Location: '/admin/login' });
        res.end();
        return;
      }
      sendFile(res, path.join(ADMIN_DIR, 'index.html'));
      return;
    }
    if (pathname === '/admin/login') {
      if (isValidSession(cookies.mj_admin_session)) {
        res.writeHead(302, { Location: '/admin' });
        res.end();
        return;
      }
      sendFile(res, path.join(ADMIN_DIR, 'login.html'));
      return;
    }

    // ---- Static public site ----
    if (req.method === 'GET') {
      let rel = pathname === '/' ? '/index.html' : pathname;
      const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!filePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403); res.end('Forbidden'); return;
      }
      sendFile(res, filePath);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Server error' }));
  }
});

server.listen(PORT, () => {
  console.log('M&J COLLECTION server running on port ' + PORT);
});
