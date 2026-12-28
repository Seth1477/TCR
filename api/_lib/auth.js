// Sign-in for /admin/. There is no password to leak or forget: a one-time code is
// emailed to the business inbox (GMAIL_USER) and nowhere else.
const crypto = require('crypto');
const db = require('./db');
const time = require('./time');
const mail = require('./mail');

const CODE_MINUTES = 10;
const MAX_TRIES = 5;
const MAX_CODES_PER_HOUR = 10;
const SESSION_DAYS = 60;
const COOKIE = 'tcr_admin';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ago = (ms) => new Date(time.now().getTime() - ms);

async function requestCode() {
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM login_codes WHERE created_at > $1`, [ago(3600000)]);
  if (rows[0].n >= MAX_CODES_PER_HOUR) return null;
  const id = crypto.randomBytes(18).toString('base64url');
  const code = String(crypto.randomInt(0, 1e8)).padStart(8, '0');
  await db.query(`INSERT INTO login_codes (id, code_hash, created_at) VALUES ($1, $2, $3)`, [id, sha(id + code), time.now()]);
  await mail.sendToOwner({
    subject: `Your TCR sign-in code: ${code.slice(0, 4)} ${code.slice(4)}`,
    text: `Your sign-in code is ${code.slice(0, 4)} ${code.slice(4)}\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email and don't share the code with anyone.`,
  });
  return id;
}

async function verifyCode(id, code) {
  // Counting the try in the same statement that reads the code means parallel
  // guesses can't slip past the limit.
  const { rows } = await db.query(
    `UPDATE login_codes SET attempts = attempts + 1 WHERE id = $1 AND attempts < ${MAX_TRIES} AND created_at > $2 RETURNING code_hash`,
    [String(id || ''), ago(CODE_MINUTES * 60000)]);
  const given = sha(String(id) + String(code || '').replace(/\D/g, ''));
  if (!rows[0] || !crypto.timingSafeEqual(Buffer.from(rows[0].code_hash), Buffer.from(given))) return null;
  await db.query(`DELETE FROM login_codes WHERE id = $1`, [id]);
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(`INSERT INTO sessions (token_hash, created_at, expires_at) VALUES ($1, $2, $3)`,
    [sha(token), time.now(), new Date(time.now().getTime() + SESSION_DAYS * 86400000)]);
  return `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Strict`;
}

function tokenFrom(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '');
  return m ? m[1] : '';
}

async function signedIn(req) {
  const token = tokenFrom(req);
  if (!token) return false;
  const { rows } = await db.query(`SELECT 1 FROM sessions WHERE token_hash = $1 AND expires_at > $2`, [sha(token), time.now()]);
  return rows.length > 0;
}

async function signOut(req) {
  await db.query(`DELETE FROM sessions WHERE token_hash = $1`, [sha(tokenFrom(req))]);
  return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

module.exports = { requestCode, verifyCode, signedIn, signOut };
