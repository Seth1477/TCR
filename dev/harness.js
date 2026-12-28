// A throwaway Postgres in memory, and email that is captured instead of sent.
const { PGlite } = require('@electric-sql/pglite');
const db = require('../api/_lib/db');
const mail = require('../api/_lib/mail');

process.env.GMAIL_USER = 'owner@example.test';
process.env.GMAIL_PASS = 'not-a-real-password';

let pg = null; // starting Postgres is the slow part, so each test file reuses one

async function start() {
  if (pg) await pg.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  else pg = new PGlite();
  db.useDatabase({ query: (t, p) => pg.query(t, p) });
  const outbox = [];
  const control = { failNext: 0 };
  const capture = async (m) => {
    if (control.failNext > 0) { control.failNext--; throw new Error('Simulated mail failure'); }
    outbox.push(m);
  };
  mail.useTransport(capture);
  // contact.js talks to nodemailer directly, so catch that too.
  require('nodemailer').createTransport = () => ({ sendMail: capture });
  return { pg, outbox, control };
}

// Enough of Vercel's request/response to run the api/ functions.
async function call(handler, { method = 'POST', body, headers = {}, query = {} } = {}) {
  const out = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(k, v) { out.headers[k.toLowerCase()] = v; return res; },
    status(s) { out.status = s; return res; },
    json(b) { out.body = JSON.parse(JSON.stringify(b)); return res; },
    send(b) { out.body = b; return res; },
    end() { out.body = ''; return res; },
  };
  await handler({ method, body, headers, query }, res);
  return out;
}

module.exports = { start, call };
