const crypto = require('crypto');
const db = require('./db');
const time = require('./time');
const mail = require('./mail');
const { STAGES, WON, STEPS, SERVICE_WORDS, QUIET_AFTER_LAST_STEP, AUTO_QUIET_STAGES } = require('./steps');

const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const LEAD = `id, created_at, updated_at, inquiry_at, name, phone, phone_digits, email, city, address, service, property,
  message, source, click_type, click_id, stage, stage_at, stage_seq, amount_cents, job_date::text AS job_date, job_window,
  lost_reason, automation_on, opted_out_at, public_token, won_at`;

// CASL: someone who asked for a quote can be emailed about it for six months.
const CONSENT_DAYS = 180;
// How late a step may still go out. Stops a burst of stale messages when emails
// are switched on, or when a lead has been sitting untouched for weeks.
const GRACE_DAYS = 3;
const MAX_ATTEMPTS = 3;
const MAX_ACKS_PER_HOUR = 30;
// An auto-reply that lands the instant a form is sent reads like a robot.
const ACK_DELAY_MS = 30000;

// Runs a job after the delay without holding up the form: Vercel keeps the
// function alive once the response has gone. Anywhere else (tests, the local
// server) it runs straight away.
let later = async (job) => {
  if (!process.env.VERCEL) return job();
  const { waitUntil } = require('@vercel/functions');
  waitUntil(new Promise((resolve) => setTimeout(resolve, ACK_DELAY_MS)).then(job)
    .catch((err) => console.error('Delayed auto-reply failed:', err)));
};

class UserError extends Error {}

const line = (v, max = 200) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const block = (v, max = 5000) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const isEmail = (v) => /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\].]+(\.[^\s@<>"(),;:\\[\].]+)+$/.test(v) && v.length <= 200;
const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

// ---------------------------------------------------------------- settings

const DEFAULTS = {
  automation_enabled: false, // nothing goes to a customer until this is switched on in /admin/
  digest_enabled: true,
  sender_name: 'TCR Tree, Brush & Concrete Removal',
  sign_off: 'The TCR Team',
  phone: '780-951-0017',
  mailing_address: '',
  review_link: '',
  gst_default: false, // whether new quotes start with 5% GST ticked
  gst_number: '',
  quote_days: 30, // how long a quote stays open
  quote_notes: '', // starting text for the notes on every new quote
  steps: {},
};

async function getSettings() {
  const { rows } = await db.query(`SELECT value FROM settings WHERE key = 'crm'`);
  return { ...DEFAULTS, ...(rows[0] ? rows[0].value : {}) };
}

function stepsFor(settings) {
  return STEPS.map((s) => ({ ...s, enabled: true, ...(settings.steps[s.key] || {}) }));
}

async function saveSettings(patch) {
  const next = await getSettings();
  for (const k of ['sender_name', 'sign_off', 'phone', 'mailing_address', 'review_link', 'gst_number']) {
    if (k in patch) next[k] = line(patch[k]);
  }
  if ('quote_notes' in patch) next.quote_notes = block(patch.quote_notes);
  if ('quote_days' in patch) {
    const n = Number(patch.quote_days);
    if (!(Number.isInteger(n) && n >= 1 && n <= 365)) throw new UserError('Quotes can stay open from 1 to 365 days.');
    next.quote_days = n;
  }
  if (next.review_link && !/^https:\/\/\S+$/.test(next.review_link)) throw new UserError('The review link should start with https://');
  if (!next.sender_name) next.sender_name = DEFAULTS.sender_name;
  for (const k of ['automation_enabled', 'digest_enabled', 'gst_default']) if (k in patch) next[k] = patch[k] === true;
  if (patch.step) {
    const base = STEPS.find((s) => s.key === patch.step.key);
    if (!base) throw new UserError('Unknown message.');
    if (patch.step.reset) {
      next.steps = { ...next.steps };
      delete next.steps[base.key];
    } else {
      const days = Number(patch.step.days);
      const fixedTiming = base.days <= 0;
      if (!fixedTiming && !(Number.isInteger(days) && days >= 1 && days <= 365)) throw new UserError('Days must be a whole number from 1 to 365.');
      const subject = line(patch.step.subject);
      const body = block(patch.step.body);
      if (!subject || !body) throw new UserError('The message needs a subject and some text.');
      next.steps = { ...next.steps, [base.key]: { enabled: patch.step.enabled !== false, days: fixedTiming ? base.days : days, subject, body } };
    }
  }
  if (next.automation_enabled && !next.mailing_address) {
    throw new UserError("Add your mailing address first. Canada's anti-spam law requires it on every automated email.");
  }
  await db.query(
    `INSERT INTO settings (key, value) VALUES ('crm', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(next)]
  );
  return next;
}

// ---------------------------------------------------------------- templates

// The name goes into an email we send automatically, so anything that isn't
// plausibly a first name is dropped. Otherwise a bot could type a link into the
// name box and have us deliver it to a stranger.
function firstName(name) {
  const first = line(name).split(' ')[0];
  return /^[\p{L}][\p{L}'’-]{0,29}$/u.test(first) ? first : 'there';
}

const money = (cents) => (cents / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
const quoteLink = (quote) => `${mail.siteUrl()}/quote/${quote.token}/`;

function variables(lead, settings, quote) {
  return {
    first_name: firstName(lead.name),
    name: lead.name || lead.phone || lead.email || 'this lead',
    service: SERVICE_WORDS[lead.service] || 'removal',
    city: lead.city,
    address: lead.address,
    amount: lead.amount_cents == null ? '' : money(lead.amount_cents),
    quote_link: quote ? quoteLink(quote) : '',
    quote_total: quote ? `${money(quote.total_cents)}${quote.gst ? ' (GST included)' : ''}` : '',
    valid_until: quote ? time.longDate(quote.valid_until) : '',
    quote_summary: (quote && quote.summary) || '',
    quote_pdf: quote && quote.file_id ? 'The full quote is attached as a PDF.' : '',
    job_date: lead.job_date ? time.longDate(lead.job_date) : '',
    job_window: lead.job_window,
    phone: settings.phone,
    review_link: settings.review_link,
    sign_off: settings.sign_off,
  };
}

// A line that needs something we don't have (no arrival window yet, no review
// link set up) is left out rather than sent with a hole in it.
function render(template, vars) {
  const fill = (s) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return template
    .split('\n')
    .filter((l) => ![...l.matchAll(/\{(\w+)\}/g)].some(([, k]) => k in vars && !vars[k]))
    .map(fill)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const renderSubject = (template, vars) => line(template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)));

// ---------------------------------------------------------------- leads

async function logEvent(leadId, kind, body, data) {
  await db.query(`INSERT INTO events (lead_id, at, kind, body, data) VALUES ($1, $2, $3, $4, $5::jsonb)`, [
    leadId, time.now(), kind, body || '', data ? JSON.stringify(data) : null,
  ]);
}

async function getLead(id) {
  const { rows } = await db.query(`SELECT ${LEAD} FROM leads WHERE id = $1`, [Number(id) || 0]);
  if (!rows[0]) throw new UserError('That lead no longer exists.');
  return rows[0];
}

function clean(input) {
  const email = line(input.email).toLowerCase();
  return {
    name: line(input.name, 120),
    phone: line(input.phone, 40),
    phone_digits: digits(input.phone).slice(0, 20),
    email: isEmail(email) ? email : '',
    city: line(input.city),
    address: line(input.address),
    service: line(input.service, 80),
    property: line(input.property, 80),
    message: block(input.message),
    source: line(input.source, 80),
    click_type: line(input.click_type, 20),
    click_id: line(input.click_id, 500),
  };
}

// Stores an inquiry. Someone who sends the form twice in a day gets one lead with
// both messages on its timeline, not two leads and two auto-replies.
async function recordLead(input) {
  const f = clean(input);
  if (!f.name && !f.phone && !f.email) throw new UserError('A lead needs a name, a phone number or an email.');
  const at = time.now();
  const dayAgo = new Date(at.getTime() - 86400000);

  const { rows: open } = await db.query(
    `SELECT id FROM leads WHERE stage = 'new' AND inquiry_at > $1
       AND (($2 <> '' AND lower(email) = $2) OR ($3 <> '' AND phone_digits = $3))
     ORDER BY id DESC LIMIT 1`,
    [dayAgo, f.email, f.phone_digits]
  );
  if (open[0]) {
    const id = open[0].id;
    await db.query(
      `UPDATE leads SET updated_at = $2, inquiry_at = $2,
         email = CASE WHEN email = '' THEN $3 ELSE email END,
         city = CASE WHEN city = '' THEN $4 ELSE city END,
         service = CASE WHEN service = '' THEN $5 ELSE service END,
         click_type = CASE WHEN click_id = '' THEN $6 ELSE click_type END,
         click_id = CASE WHEN click_id = '' THEN $7 ELSE click_id END
       WHERE id = $1`,
      [id, at, f.email, f.city, f.service, f.click_type, f.click_id]
    );
    await logEvent(id, 'inquiry', f.message, { ...f, repeat: true });
    return { lead: await getLead(id), repeat: true };
  }

  const { rows } = await db.query(
    `INSERT INTO leads (created_at, updated_at, inquiry_at, stage_at, name, phone, phone_digits, email, city, address, service,
       property, message, source, click_type, click_id, public_token, opted_out_at)
     VALUES ($1, $1, $1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
       (SELECT max(opted_out_at) FROM leads WHERE $5 <> '' AND lower(email) = $5))
     RETURNING ${LEAD}`,
    [at, f.name, f.phone, f.phone_digits, f.email, f.city, f.address, f.service, f.property, f.message, f.source,
      f.click_type, f.click_id, crypto.randomBytes(18).toString('base64url')]
  );
  await logEvent(rows[0].id, 'inquiry', f.message, f);
  if (line(input.email) && !f.email) await logEvent(rows[0].id, 'note', `They typed "${line(input.email)}" as their email, which isn't a working address.`);
  return { lead: rows[0], repeat: false };
}

// Website forms come in here: store it, set up the call reminder, send the auto-reply.
async function intake(input) {
  if (!db.configured()) return { stored: false };
  const { lead, repeat } = await recordLead(input);
  if (!repeat) {
    // Your call reminder is set up now. The customer's reply waits a moment, and
    // the lead is read again first in case it was changed or deleted meanwhile.
    await runSteps(lead, { immediate: true, emails: false });
    await later(async () => {
      const current = await getLead(lead.id);
      if (current.stage === 'new') await runSteps(current, { immediate: true });
    });
  }
  return { stored: true, id: lead.id, repeat };
}

async function updateLead(id, input) {
  const before = await getLead(id);
  const f = clean({ ...before, ...input });
  if (input.email && !f.email) throw new UserError("That email address doesn't look right.");
  if (!f.name && !f.phone && !f.email) throw new UserError('A lead needs a name, a phone number or an email.');
  const saleDate = line(input.won_date);
  if (saleDate && !(time.isDate(saleDate) && saleDate <= time.today())) throw new UserError("The sale date can't be in the future.");
  if (saleDate && before.won_at) await db.query(`UPDATE leads SET won_at = $2 WHERE id = $1`, [before.id, wonAt(before, before.stage, saleDate, time.now())]);
  await db.query(
    `UPDATE leads SET updated_at = $2, name = $3, phone = $4, phone_digits = $5, email = $6, city = $7, address = $8, service = $9,
       message = $10, amount_cents = $11, automation_on = $12 WHERE id = $1`,
    [before.id, time.now(), f.name, f.phone, f.phone_digits, f.email, f.city, f.address, f.service, f.message,
      'amount' in input ? parseAmount(input.amount) : before.amount_cents,
      'automation_on' in input ? input.automation_on === true : before.automation_on]
  );
  if ('automation_on' in input && (input.automation_on === true) !== before.automation_on) {
    await logEvent(before.id, 'note', input.automation_on ? 'Automatic emails resumed' : 'Automatic emails paused');
  }
  return getLead(id);
}

function parseAmount(v) {
  const s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
  if (!s) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) throw new UserError('Enter the amount as a number, like 1850 or 1850.50.');
  return Math.round(Number(s) * 100);
}

// The moment of the sale: set when a lead is first won, kept as it moves from
// accepted to booked to completed, and cleared if it turns out not to be a sale.
// A date picked by hand is taken as midday, but never before they first asked.
function wonAt(lead, stage, saleDate, at) {
  if (!WON.includes(stage)) return null;
  if (!saleDate || (lead.won_at && saleDate === time.localDate(lead.won_at))) return lead.won_at || at;
  if (saleDate === time.localDate(at)) return at;
  const midday = new Date(`${saleDate}T19:00:00Z`);
  const asked = new Date(new Date(lead.inquiry_at).getTime() + 60000);
  return midday > asked ? midday : asked;
}

// Moves a lead to a stage (or changes the date on a booked job), closes reminders
// left over from the old stage, then runs whatever the new stage does right away.
async function moveLead(id, input) {
  const lead = await getLead(id);
  const stage = input.stage || lead.stage;
  if (!STAGE_LABEL[stage]) throw new UserError('Unknown stage.');
  const jobDate = 'job_date' in input ? line(input.job_date) : lead.job_date || '';
  const jobWindow = 'job_window' in input ? line(input.job_window, 60) : lead.job_window;
  if (jobDate && !time.isDate(jobDate)) throw new UserError('Pick a valid job date.');
  if (stage === 'booked' && !jobDate) throw new UserError('Pick the job date to book this one.');
  if (stage === 'booked' && jobDate < time.today()) throw new UserError('That job date is in the past.');

  const saleDate = line(input.won_date);
  if (saleDate && !(time.isDate(saleDate) && saleDate <= time.today())) throw new UserError("The sale date can't be in the future.");

  const moved = stage !== lead.stage;
  // Sending a new version of a quote starts its follow-ups over from day one.
  const entered = moved || input.restart === true;
  const at = time.now();
  await db.query(
    `UPDATE leads SET stage = $2, stage_at = $3, stage_seq = stage_seq + $4, updated_at = $5, job_date = $6::date, job_window = $7,
       amount_cents = $8, lost_reason = $9, won_at = $10 WHERE id = $1`,
    [lead.id, stage, entered ? at : lead.stage_at, entered ? 1 : 0, at, jobDate || null, jobWindow,
      'amount' in input ? parseAmount(input.amount) : lead.amount_cents,
      stage === 'lost' ? line(input.lost_reason) : '', wonAt(lead, stage, saleDate, at)]
  );
  if (entered) {
    await db.query(`UPDATE tasks SET done_at = $2 WHERE lead_id = $1 AND step_key IS NOT NULL AND done_at IS NULL`, [lead.id, at]);
  }
  if (moved) {
    const detail = stage === 'booked' ? ` for ${time.longDate(jobDate)}` : stage === 'lost' && input.lost_reason ? `: ${line(input.lost_reason)}` : '';
    await logEvent(lead.id, 'stage', `Moved from ${STAGE_LABEL[lead.stage]} to ${STAGE_LABEL[stage]}${detail}`);
  } else if (jobDate !== (lead.job_date || '') || jobWindow !== lead.job_window) {
    await logEvent(lead.id, 'stage', `Job ${jobDate ? `set for ${time.longDate(jobDate)}` : 'date cleared'}${jobWindow ? `, ${jobWindow}` : ''}`);
  }
  const next = await getLead(lead.id);
  await runSteps(next, { immediate: true, notify: input.notify !== false });
  return next;
}

// ---------------------------------------------------------------- automation

const localDay = (d) => time.localDate(d);

// Re-booking a job for another day counts as a new confirmation and reminder.
const dedupeKey = (lead, step) => `${lead.stage_seq}:${step.key}${lead.stage === 'booked' ? `:${lead.job_date}:${lead.job_window}` : ''}`;

function dueDate(lead, step) {
  if (step.from === 'job') return lead.job_date ? time.addDays(lead.job_date, step.days) : null;
  return time.addDays(localDay(lead.stage_at), step.days);
}

// Why this lead can't be emailed right now, or '' if it can.
function emailBlock(lead, settings) {
  if (!settings.automation_enabled) return 'Automatic emails are switched off';
  if (!lead.email) return 'No email address';
  if (lead.opted_out_at) return 'Customer unsubscribed';
  if (!lead.automation_on) return 'Paused for this lead';
  return '';
}

const outOfConsent = (lead) =>
  !['accepted', 'booked', 'completed'].includes(lead.stage) && time.daysBetween(localDay(lead.inquiry_at), time.today()) > CONSENT_DAYS;

async function markSkipped(lead, step, note) {
  await db.query(
    `INSERT INTO messages (lead_id, step_key, dedupe, status, subject, note, at) VALUES ($1, $2, $3, 'skipped', $4, $5, $6)
     ON CONFLICT (lead_id, dedupe) DO NOTHING`,
    [lead.id, step.key, dedupeKey(lead, step), step.label, note, time.now()]
  );
}

// Claims the message in the database before sending, so two runs at the same time
// can never email the customer twice.
async function deliver(lead, step, settings) {
  const vars = variables(lead, settings, await currentQuote(lead.id));
  const subject = renderSubject(step.subject, vars);
  const text = render(step.body, vars);
  const { rows } = await db.query(
    `INSERT INTO messages (lead_id, step_key, dedupe, status, to_email, subject, body, at)
     VALUES ($1, $2, $3, 'sending', $4, $5, $6, $7)
     ON CONFLICT (lead_id, dedupe) DO UPDATE SET status = 'sending', attempts = messages.attempts + 1, to_email = EXCLUDED.to_email,
       subject = EXCLUDED.subject, body = EXCLUDED.body, at = EXCLUDED.at, note = ''
       WHERE messages.status = 'failed' AND messages.attempts < ${MAX_ATTEMPTS}
     RETURNING id`,
    [lead.id, step.key, dedupeKey(lead, step), lead.email, subject, text, time.now()]
  );
  if (!rows[0]) return null;
  try {
    await mail.sendToCustomer({ to: lead.email, subject, text, settings, token: lead.public_token });
    await db.query(`UPDATE messages SET status = 'sent' WHERE id = $1`, [rows[0].id]);
    return { ok: true, subject };
  } catch (err) {
    console.error(`Automated email failed for lead ${lead.id}:`, err.message);
    await db.query(`UPDATE messages SET status = 'failed', note = $2 WHERE id = $1`, [rows[0].id, line(err.message, 300)]);
    return { ok: false, subject };
  }
}

// The quote to link to in messages: the newest one they can still act on or have accepted.
async function currentQuote(leadId) {
  const { rows } = await db.query(
    `SELECT token, gst, total_cents, valid_until::text AS valid_until FROM quotes
     WHERE lead_id = $1 AND (status = 'accepted' OR (status = 'sent' AND valid_until >= $2::date)) ORDER BY id DESC LIMIT 1`,
    [leadId, time.today()]);
  return rows[0] || null;
}

// Runs every step that is due for one lead. `immediate` is the moment a lead comes
// in or changes stage; otherwise this is the daily run.
async function runSteps(lead, { immediate = false, notify = true, settings, emails: sendEmails = true } = {}) {
  settings = settings || (await getSettings());
  const today = time.today();
  const steps = stepsFor(settings).filter((s) => s.stage === lead.stage && s.enabled);
  const done = { emails: [], tasks: 0 };

  for (const step of steps.filter((s) => s.type === 'task')) {
    const due = dueDate(lead, step);
    if (!due || due > today || time.daysBetween(due, today) > GRACE_DAYS) continue;
    const vars = variables(lead, settings, await currentQuote(lead.id));
    const { rows } = await db.query(
      `INSERT INTO tasks (lead_id, step_key, dedupe, title, suggested_text, due_date, created_at) VALUES ($1, $2, $3, $4, $5, $6::date, $7)
       ON CONFLICT (lead_id, dedupe) DO NOTHING RETURNING id`,
      [lead.id, step.key, dedupeKey(lead, step), renderSubject(step.subject, vars), render(step.body, vars), due, time.now()]
    );
    done.tasks += rows.length;
  }

  const emails = steps.filter((s) => s.type === 'email');
  if (!sendEmails || !emails.length) return done;
  const instant = (s) => s.from === 'stage' && s.days === 0;
  if (immediate && !notify) {
    for (const step of emails.filter(instant)) await markSkipped(lead, step, 'You chose not to send it');
    return done;
  }
  if (emailBlock(lead, settings)) return done;

  const { rows: log } = await db.query(`SELECT dedupe, status, attempts, at FROM messages WHERE lead_id = $1`, [lead.id]);
  const seen = Object.fromEntries(log.map((m) => [m.dedupe, m]));
  // One automatic email per lead per day, however the timing works out.
  const emailedToday = log.some((m) => m.status === 'sent' && localDay(m.at) === today);

  for (const step of emails) {
    const prior = seen[dedupeKey(lead, step)];
    if (prior && !(prior.status === 'failed' && prior.attempts < MAX_ATTEMPTS)) continue;
    if (immediate) {
      if (!instant(step)) continue;
      if (step.key === 'new_ack' && !(await ackAllowed(lead))) {
        await markSkipped(lead, step, 'Too many auto-replies in a short time');
        continue;
      }
    } else {
      const due = dueDate(lead, step);
      if (!due || due > today) continue;
      const late = time.daysBetween(due, today);
      const grace = step.from === 'job' ? 0 : instant(step) ? 1 : GRACE_DAYS;
      if (late > grace) {
        await markSkipped(lead, step, 'Its day had already passed');
        continue;
      }
      if (outOfConsent(lead)) {
        await markSkipped(lead, step, 'More than six months since they contacted you');
        continue;
      }
      if (emailedToday) continue;
    }
    const sent = await deliver(lead, step, settings);
    if (sent) done.emails.push({ ...sent, lead });
    break;
  }
  return done;
}

// The auto-reply goes to whatever address was typed into a public form, so cap it.
async function ackAllowed(lead) {
  const at = time.now().getTime();
  const { rows } = await db.query(
    `SELECT count(*) FILTER (WHERE at > $1)::int AS hour, count(*) FILTER (WHERE to_email = $3)::int AS same
     FROM messages WHERE step_key = 'new_ack' AND status IN ('sent', 'sending') AND at > $2`,
    [new Date(at - 3600000), new Date(at - 86400000), lead.email]
  );
  return rows[0].hour < MAX_ACKS_PER_HOUR && rows[0].same === 0;
}

// What is still to come for a lead, shown on its page.
async function upcoming(lead, settings) {
  const { rows } = await db.query(
    `SELECT dedupe FROM messages WHERE lead_id = $1 UNION SELECT dedupe FROM tasks WHERE lead_id = $1`, [lead.id]);
  const seen = new Set(rows.map((r) => r.dedupe));
  const today = time.today();
  return stepsFor(settings)
    .filter((s) => s.stage === lead.stage && s.type !== 'quote' && s.enabled && !seen.has(dedupeKey(lead, s)))
    .map((s) => ({ key: s.key, type: s.type, label: s.label, due: dueDate(lead, s) }))
    .filter((s) => s.due && s.due >= today)
    .sort((a, b) => a.due.localeCompare(b.due));
}

// Once a day: due reminders and emails, quiet leads, and your morning summary.
async function runDaily() {
  const settings = await getSettings();
  const today = time.today();
  const at = time.now();
  // A run that died mid-send leaves a message in "sending". We can't tell whether
  // it went out, so it is flagged for you instead of being sent again.
  await db.query(
    `UPDATE messages SET status = 'failed', attempts = ${MAX_ATTEMPTS}, note = 'Interrupted. It may or may not have been delivered.'
     WHERE status = 'sending' AND at < $1`, [new Date(at.getTime() - 600000)]);
  await db.query(`DELETE FROM login_codes WHERE created_at < $1`, [new Date(at.getTime() - 86400000)]);
  await db.query(`DELETE FROM sessions WHERE expires_at < $1`, [at]);

  const { rows: leads } = await db.query(`SELECT ${LEAD} FROM leads WHERE stage <> 'lost' ORDER BY stage_at DESC LIMIT 2000`);
  const sent = [];
  const steps = stepsFor(settings);
  const started = Date.now();
  for (let lead of leads) {
    if (Date.now() - started > 40000) break; // leave time for the summary; the rest go tomorrow
    try {
      if (settings.automation_enabled && AUTO_QUIET_STAGES.includes(lead.stage)) {
        const last = Math.max(0, ...steps.filter((s) => s.stage === lead.stage && s.enabled).map((s) => s.days));
        if (time.daysBetween(localDay(lead.stage_at), today) >= last + QUIET_AFTER_LAST_STEP) {
          lead = await moveLead(lead.id, { stage: 'quiet' });
        }
      }
      sent.push(...(await runSteps(lead, { settings })).emails);
    } catch (err) {
      console.error(`Daily run failed for lead ${lead.id}:`, err);
    }
  }
  if (settings.digest_enabled) await sendDigest(today, sent);
  return { sent: sent.filter((s) => s.ok).length };
}

async function dueTasks(today) {
  const { rows } = await db.query(
    `SELECT t.id, t.title, t.suggested_text, t.due_date::text AS due_date, l.id AS lead_id, l.name, l.phone, l.email, l.service, l.city, l.stage
     FROM tasks t JOIN leads l ON l.id = t.lead_id WHERE t.done_at IS NULL AND t.due_date <= $1::date ORDER BY t.due_date, t.id LIMIT 200`, [today]);
  return rows;
}
async function comingJobs(from, to) {
  const { rows } = await db.query(
    `SELECT id, name, phone, city, address, service, job_date::text AS job_date, job_window FROM leads
     WHERE stage = 'booked' AND job_date BETWEEN $1::date AND $2::date ORDER BY leads.job_date, id`, [from, to]);
  return rows;
}

async function sendDigest(today, sent) {
  // Claim today first so a second run on the same day can't send it twice.
  const { rows } = await db.query(
    `INSERT INTO settings (key, value) VALUES ('last_digest', to_jsonb($1::text))
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value <> EXCLUDED.value RETURNING key`, [today]);
  if (!rows[0]) return;
  const tasks = await dueTasks(today);
  const jobs = await comingJobs(today, time.addDays(today, 1));
  const failed = sent.filter((s) => !s.ok);
  const ok = sent.filter((s) => s.ok);
  if (!tasks.length && !jobs.length && !sent.length) return;
  const who = (l) => [l.name || 'No name', l.phone, l.city].filter(Boolean).join(', ');
  const section = (title, rows) => (rows.length ? [`${title}\n${rows.map((r) => `- ${r}`).join('\n')}`] : []);
  const text = [
    ...section('CALL OR TEXT TODAY', tasks.map((t) => `${t.title}${t.phone ? ` (${t.phone})` : ''}${t.due_date < today ? ', overdue' : ''}`)),
    ...section('JOBS TODAY AND TOMORROW', jobs.map((j) => `${j.job_date === today ? 'Today' : 'Tomorrow'}${j.job_window ? ` ${j.job_window}` : ''}: ${who(j)}`)),
    ...section('EMAILED AUTOMATICALLY THIS MORNING', ok.map((s) => `${s.lead.name || s.lead.email}: "${s.subject}"`)),
    ...section('EMAILS THAT FAILED', failed.map((s) => `${s.lead.name || s.lead.email}: "${s.subject}"`)),
    `Open your leads: ${mail.siteUrl()}/admin/`,
  ].join('\n\n');
  const n = tasks.length;
  await mail.sendToOwner({ subject: n ? `TCR today: ${n} ${n === 1 ? 'call' : 'calls'} to make` : 'TCR today', text });
}

async function unsubscribe(token) {
  const { rows } = await db.query(`SELECT id, email FROM leads WHERE public_token = $1`, [String(token || '')]);
  if (!rows[0]) return false;
  const { rows: changed } = await db.query(
    `UPDATE leads SET opted_out_at = $1 WHERE opted_out_at IS NULL AND (id = $2 OR ($3 <> '' AND lower(email) = $3)) RETURNING id`,
    [time.now(), rows[0].id, rows[0].email.toLowerCase()]);
  for (const l of changed) await logEvent(l.id, 'stage', 'Customer unsubscribed from automatic emails');
  return true;
}

module.exports = {
  UserError, LEAD, line, block, isEmail, money, quoteLink, intake, recordLead, updateLead, moveLead, getLead, logEvent, runSteps, runDaily, upcoming, getSettings,
  saveSettings, useDelay(fn) { later = fn; }, stepsFor, variables, render, renderSubject, emailBlock, dueTasks, comingJobs, unsubscribe,
};
