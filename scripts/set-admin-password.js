// Usage: node scripts/set-admin-password.js "yourNewPassword"
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const password = process.argv[2];
if (!password || password.length < 6) {
  console.error('Please provide a password with at least 6 characters.');
  console.error('Usage: node scripts/set-admin-password.js "yourNewPassword"');
  process.exit(1);
}

const CONFIG_FILE = path.join(__dirname, '..', 'config', 'admin.json');
fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });

const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 64).toString('hex');
fs.writeFileSync(CONFIG_FILE, JSON.stringify({ salt, hash }, null, 2), 'utf8');

console.log('Admin password updated successfully.');
