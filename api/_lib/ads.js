// Tells Google Ads which ad clicks became sales. Google collects a file of them
// once a day (Data Manager, HTTPS source), so the ads learn what a sale is worth.
// The file holds click IDs, prices and times: no names, phones or emails.
const crypto = require('crypto');
const db = require('./db');
const time = require('./time');
const mail = require('./mail');
const { WON } = require('./steps');

const CONVERSION = 'Closed Sale'; // must match the conversion action's name in Google Ads
const CLICK_DAYS = 90; // Google ignores sales older than this after the click
const USER = 'googleads';
// Google can't set up or read a file with no rows in it, so until there is a real
// sale it carries this one. The click ID isn't real, so Google can't count it.
const SAMPLE = 'SAMPLE_ROW_NOT_A_REAL_CLICK';

const hash = (v) => crypto.createHash('sha256').update(String(v)).digest();

// 2027-01-04T13:05:00-07:00, in Edmonton time.
function stamp(date) {
  const d = new Date(date);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const local = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const offset = Math.round((Date.parse(`${local}Z`) - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const two = (n) => String(n).padStart(2, '0');
  return `${local}${offset < 0 ? '-' : '+'}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
}

async function sales() {
  const { rows } = await db.query(
    `SELECT click_id, won_at, amount_cents FROM leads
     WHERE click_type = 'gclid' AND click_id <> '' AND stage = ANY($1::text[]) AND amount_cents > 0 AND won_at > $2
     ORDER BY won_at, id`,
    [WON, new Date(time.now().getTime() - CLICK_DAYS * 86400000)]);
  return rows;
}

async function csv() {
  const cell = (v) => (/^[\w.:+-]*$/.test(v) || v === CONVERSION ? v : '');
  const lines = (await sales())
    .filter((r) => cell(r.click_id))
    .map((r) => [r.click_id, CONVERSION, stamp(r.won_at), (r.amount_cents / 100).toFixed(2), 'CAD'].join(','));
  if (!lines.length) lines.push([SAMPLE, CONVERSION, stamp(time.now()), '1.00', 'CAD'].join(','));
  return ['Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency', ...lines].join('\r\n') + '\r\n';
}

async function read(key) {
  const { rows } = await db.query(`SELECT value FROM settings WHERE key = $1`, [key]);
  return rows[0] ? rows[0].value : null;
}
const write = (key, value) => db.query(
  `INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  [key, JSON.stringify(value)]);

async function newLogin() {
  const password = crypto.randomBytes(18).toString('base64url');
  await write('ads_feed', { hash: hash(password).toString('hex') });
  return { url: `${mail.siteUrl()}/ads/sales.csv`, user: USER, password };
}

// Checks an "Authorization: Basic ..." header. No login made yet means nobody gets in.
async function allowed(header) {
  const saved = await read('ads_feed');
  const given = /^Basic (\S+)$/i.exec(header || '');
  if (!saved || !given) return false;
  const [user, ...rest] = Buffer.from(given[1], 'base64').toString('utf8').split(':');
  return crypto.timingSafeEqual(hash(rest.join(':')), Buffer.from(saved.hash, 'hex')) && user === USER;
}

const fetched = () => write('ads_fetch', time.now().toISOString());

async function status() {
  return { created: Boolean(await read('ads_feed')), ready: (await sales()).length, last_fetch: await read('ads_fetch') };
}

// Sales from an ad that Google can't be told about until they have a price.
async function unpriced() {
  const { rows } = await db.query(
    `SELECT id, name, phone, email FROM leads WHERE click_type = 'gclid' AND click_id <> '' AND stage = ANY($1::text[])
       AND coalesce(amount_cents, 0) = 0 ORDER BY won_at DESC LIMIT 20`, [WON]);
  return rows;
}

module.exports = { csv, newLogin, allowed, fetched, status, unpriced, stamp };
