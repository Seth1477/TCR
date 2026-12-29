// Postgres access. Works with whatever connection string Vercel's Storage tab
// adds to the project. With no database connected, configured() is false and the
// rest of the site carries on exactly as it did before the CRM existed.
let pool = null;
let override = null; // local dev and tests plug in an in-memory database here
let ready = null;

const url = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const configured = () => Boolean(override || url());

function raw(text, params) {
  if (override) return override.query(text, params);
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: url(), max: 3, connectionTimeoutMillis: 8000, idleTimeoutMillis: 10000 });
    pool.on('error', (err) => console.error('Database connection dropped:', err.message));
  }
  return pool.query(text, params);
}

const SCHEMA_VERSION = 4; // raise this whenever something is added to SCHEMA
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    inquiry_at TIMESTAMPTZ NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    phone_digits TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    service TEXT NOT NULL DEFAULT '',
    property TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    click_type TEXT NOT NULL DEFAULT '',
    click_id TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT 'new',
    stage_at TIMESTAMPTZ NOT NULL,
    stage_seq INTEGER NOT NULL DEFAULT 1,
    amount_cents INTEGER,
    job_date DATE,
    job_window TEXT NOT NULL DEFAULT '',
    lost_reason TEXT NOT NULL DEFAULT '',
    automation_on BOOLEAN NOT NULL DEFAULT TRUE,
    opted_out_at TIMESTAMPTZ,
    public_token TEXT NOT NULL UNIQUE
  )`,
  `CREATE INDEX IF NOT EXISTS leads_stage ON leads (stage)`,
  `CREATE INDEX IF NOT EXISTS leads_email ON leads (lower(email))`,
  `CREATE INDEX IF NOT EXISTS leads_phone ON leads (phone_digits)`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    at TIMESTAMPTZ NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    data JSONB
  )`,
  `CREATE INDEX IF NOT EXISTS events_lead ON events (lead_id, at)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    step_key TEXT NOT NULL,
    dedupe TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 1,
    to_email TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    at TIMESTAMPTZ NOT NULL,
    UNIQUE (lead_id, dedupe)
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    step_key TEXT,
    dedupe TEXT NOT NULL,
    title TEXT NOT NULL,
    suggested_text TEXT NOT NULL DEFAULT '',
    due_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    done_at TIMESTAMPTZ,
    UNIQUE (lead_id, dedupe)
  )`,
  // A quote never changes once it has been sent, so what the customer accepts is
  // exactly what they saw. Changes go out as a new version (replaces_id).
  `CREATE TABLE IF NOT EXISTS quotes (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'draft',
    items JSONB NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    gst BOOLEAN NOT NULL DEFAULT FALSE,
    subtotal_cents INTEGER NOT NULL,
    gst_cents INTEGER NOT NULL,
    total_cents INTEGER NOT NULL,
    valid_until DATE NOT NULL,
    replaces_id INTEGER REFERENCES quotes(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ,
    opened_at TIMESTAMPTZ,
    answered_at TIMESTAMPTZ,
    answered_name TEXT NOT NULL DEFAULT '',
    answer_note TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS quotes_lead ON quotes (lead_id)`,
  // Quote PDFs. A file is never changed after it is stored; a new PDF is a new row.
  `CREATE TABLE IF NOT EXISTS quote_files (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    data BYTEA NOT NULL,
    found JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS quote_files_lead ON quote_files (lead_id)`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS file_id INTEGER REFERENCES quote_files(id)`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS ref TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''`,
  // When they said yes. Google Ads is told about the sale with this time.
  `ALTER TABLE leads ADD COLUMN IF NOT EXISTS won_at TIMESTAMPTZ`,
  `UPDATE leads SET won_at = stage_at WHERE won_at IS NULL AND stage IN ('accepted', 'booked', 'completed')`,
  `CREATE TABLE IF NOT EXISTS login_codes (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
  )`,
];

async function migrate() {
  try {
    const { rows } = await raw(`SELECT value FROM settings WHERE key = 'schema_version'`);
    if (rows[0] && Number(rows[0].value) >= SCHEMA_VERSION) return;
  } catch (err) {
    if (err.code !== '42P01') throw err; // anything except "table doesn't exist yet"
  }
  // Two first visitors can race to create the tables; the loser just tries again.
  for (let attempt = 1; ; attempt++) {
    try {
      for (const sql of SCHEMA) await raw(sql);
      await raw(
        `INSERT INTO settings (key, value) VALUES ('schema_version', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify(SCHEMA_VERSION)]
      );
      return;
    } catch (err) {
      if (attempt >= 3 || !['23505', '42P07', '42710'].includes(err.code)) throw err;
    }
  }
}

async function query(text, params) {
  if (!ready) ready = migrate().catch((err) => { ready = null; throw err; });
  await ready;
  return raw(text, params);
}

module.exports = {
  configured,
  query,
  useDatabase(db) { override = db; ready = null; },
};
