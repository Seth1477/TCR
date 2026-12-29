// Everything the /admin/ page does goes through here as { action, ... }.
const db = require('./_lib/db');
const time = require('./_lib/time');
const auth = require('./_lib/auth');
const mail = require('./_lib/mail');
const crm = require('./_lib/crm');
const quotes = require('./_lib/quotes');
const customers = require('./_lib/customers');
const ads = require('./_lib/ads');
const { STAGES, STEPS, SERVICES } = require('./_lib/steps');

// What the browser gets. The unsubscribe token stays on the server.
const view = ({ public_token, phone_digits, ...lead }) => lead;

const actions = {
  async overview() {
    const today = time.today();
    const { rows: stages } = await db.query(
      `SELECT stage, count(*)::int AS n, coalesce(sum(amount_cents), 0)::float8 AS cents FROM leads GROUP BY stage`);
    const { rows: failed } = await db.query(
      `SELECT m.id, m.subject, m.note, m.at, l.id AS lead_id, l.name FROM messages m JOIN leads l ON l.id = m.lead_id
       WHERE m.status = 'failed' AND m.at > $1 ORDER BY m.at DESC LIMIT 20`, [new Date(time.now().getTime() - 7 * 86400000)]);
    const settings = await crm.getSettings();
    return {
      today, stages, failed, automation_enabled: settings.automation_enabled,
      unpriced: await ads.unpriced(),
      tasks: await crm.dueTasks(today), jobs: await crm.comingJobs(today, time.addDays(today, 14)),
    };
  },

  async leads() {
    const { rows } = await db.query(`SELECT ${crm.LEAD} FROM leads ORDER BY stage_at DESC LIMIT 1000`);
    return { leads: rows.map(view) };
  },

  async customers() { return { customers: await customers.list() }; },
  async customer({ id }) {
    const d = await customers.get(id);
    return { ...d, leads: d.leads.map(view) };
  },

  async lead({ id }) {
    const lead = await crm.getLead(id);
    const settings = await crm.getSettings();
    const q = (sql) => db.query(sql, [lead.id]).then((r) => r.rows);
    return {
      lead: view(lead),
      customer_jobs: (await customers.jobsFor(lead.id)).length,
      events: await q(`SELECT id, at, kind, body, data FROM events WHERE lead_id = $1 ORDER BY at DESC, id DESC`),
      messages: await q(`SELECT id, status, subject, body, note, at FROM messages WHERE lead_id = $1 ORDER BY at DESC, id DESC`),
      tasks: await q(`SELECT id, title, suggested_text, due_date::text AS due_date, done_at FROM tasks WHERE lead_id = $1 AND done_at IS NULL ORDER BY due_date, id`),
      upcoming: await crm.upcoming(lead, settings),
      blocked: crm.emailBlock(lead, settings),
      quotes: (await quotes.forLead(lead.id)).map((x) => quotes.view(x, lead)),
    };
  },

  // Everything the quote editor needs: the quote (or the defaults for a new one) and who it's for.
  async quote({ id, lead_id }) {
    const quote = id ? await quotes.get(id) : null;
    const lead = await crm.getLead(quote ? quote.lead_id : lead_id);
    const s = await crm.getSettings();
    return {
      lead: view(lead), quote: quote && quotes.view(quote, lead), sends_from: process.env.GMAIL_USER || '',
      defaults: { gst: s.gst_default, notes: s.quote_notes, valid_until: time.addDays(time.today(), s.quote_days) },
    };
  },
  async quote_save(b) { return { id: (await quotes.save(b)).id }; },
  async quote_send({ id, email, checked }) { await quotes.send(id, { email: email === true, checked: checked === true }); return {}; },
  async quote_revise({ id }) { return { id: (await quotes.revise(id)).id }; },
  async quote_withdraw({ id }) { await quotes.withdraw(id); return {}; },
  async quote_delete({ id }) { await quotes.remove(id); return {}; },
  // For when they say yes on the phone instead of using the link.
  async quote_accepted({ id, note }) {
    const q = await quotes.get(id);
    const lead = await crm.getLead(q.lead_id);
    if (!(await quotes.answer(q.token, { accept: true, name: lead.name || 'Customer', note, byOwner: true }))) throw new crm.UserError('Only a quote that is waiting for an answer can be marked accepted.');
    return {};
  },

  async create(b) {
    const { lead, repeat } = await crm.recordLead({ ...b, source: b.source || 'Added by hand' });
    if (!repeat) await crm.runSteps(lead, { immediate: true, notify: b.notify === true });
    return { id: lead.id, repeat };
  },

  async update({ id, fields }) { return { lead: view(await crm.updateLead(id, fields || {})) }; },
  async move(b) { return { lead: view(await crm.moveLead(b.id, b)) }; },

  async remove({ id }) {
    const lead = await crm.getLead(id);
    await db.query(`DELETE FROM leads WHERE id = $1`, [lead.id]);
    return {};
  },

  async note({ id, body }) {
    const lead = await crm.getLead(id);
    const text = crm.block(body);
    if (!text) throw new crm.UserError('Write something first.');
    await crm.logEvent(lead.id, 'note', text);
    return {};
  },

  async task_add({ id, title, due_date }) {
    const lead = await crm.getLead(id);
    if (!crm.line(title)) throw new crm.UserError('What should you be reminded about?');
    if (!time.isDate(String(due_date))) throw new crm.UserError('Pick a date for the reminder.');
    await db.query(`INSERT INTO tasks (lead_id, dedupe, title, due_date, created_at) VALUES ($1, $2, $3, $4::date, $5)`,
      [lead.id, `manual:${require('crypto').randomUUID()}`, crm.line(title), due_date, time.now()]);
    return {};
  },

  async task_done({ id }) {
    const { rows } = await db.query(`UPDATE tasks SET done_at = $2 WHERE id = $1 AND done_at IS NULL RETURNING lead_id, title`, [Number(id) || 0, time.now()]);
    if (rows[0]) await crm.logEvent(rows[0].lead_id, 'task', `Done: ${rows[0].title}`);
    return {};
  },

  async settings() {
    const settings = await crm.getSettings();
    return {
      settings: { ...settings, steps: undefined }, sends_from: process.env.GMAIL_USER || '',
      steps: crm.stepsFor(settings).map((s) => ({ ...s, changed: Boolean(settings.steps[s.key]) })),
      ads: await ads.status(),
    };
  },
  // The password is only ever shown here, once. A new one replaces the old.
  async ads_login() { return ads.newLogin(); },
  async settings_save({ patch }) { await crm.saveSettings(patch || {}); return actions.settings(); },

  // Sends one message to the business inbox so the wording can be checked for real.
  async step_test({ key }) {
    const settings = await crm.getSettings();
    const step = crm.stepsFor(settings).find((s) => s.key === key && s.type !== 'task');
    if (!step) throw new crm.UserError('Unknown message.');
    const sample = { name: 'Sam Example', service: 'Tree Removal', city: 'Sherwood Park', address: '123 Example Street', amount_cents: 185000,
      job_date: time.addDays(time.today(), 1), job_window: '8 to 10 am', phone: '', email: '' };
    const vars = crm.variables(sample, settings, { token: 'example', summary: 'This is where the summary from your PDF goes.', file_id: 1, gst: settings.gst_default, total_cents: 185000, valid_until: time.addDays(time.today(), settings.quote_days) });
    await mail.sendToCustomer({ to: process.env.GMAIL_USER, subject: `[Test] ${crm.renderSubject(step.subject, vars)}`, text: crm.render(step.body, vars), settings, token: 'test' });
    return { to: process.env.GMAIL_USER };
  },

  async export() {
    const { rows } = await db.query(`SELECT ${crm.LEAD} FROM leads ORDER BY id`);
    const cols = ['id', 'inquiry_at', 'name', 'phone', 'email', 'city', 'address', 'service', 'property', 'message', 'source', 'stage', 'amount', 'job_date', 'job_window', 'sale_date', 'lost_reason', 'click_type', 'click_id'];
    // A leading = + - @ would run as a formula when the file is opened in Excel.
    const cell = (v) => { const s = String(v == null ? '' : v); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const body = rows.map((l) => cols.map((c) => cell(c === 'inquiry_at' ? time.localDate(l.inquiry_at) : c === 'amount' ? (l.amount_cents == null ? '' : (l.amount_cents / 100).toFixed(2)) : c === 'sale_date' ? (l.won_at ? time.localDate(l.won_at) : '') : l[c])).join(','));
    return { csv: [cols.join(','), ...body].join('\r\n') };
  },
};

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  // A custom header can't be sent cross-site without permission, so no other
  // website can drive this API through a signed-in browser.
  if (req.headers['x-tcr-admin'] !== '1') return res.status(403).json({ error: 'Not allowed' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (!db.configured()) return res.status(200).json({ setup: true });
    if (body.action === 'login_code') {
      const id = await auth.requestCode();
      return id ? res.status(200).json({ id }) : res.status(429).json({ error: 'Too many codes requested. Try again in an hour.' });
    }
    if (body.action === 'login') {
      const cookie = await auth.verifyCode(body.id, body.code);
      if (!cookie) return res.status(401).json({ error: "That code didn't work. Check it, or get a new one." });
      res.setHeader('Set-Cookie', cookie);
      return res.status(200).json({ ok: true });
    }
    if (!(await auth.signedIn(req))) return res.status(401).json({ signin: true, error: 'Please sign in.' });
    if (body.action === 'logout') {
      res.setHeader('Set-Cookie', await auth.signOut(req));
      return res.status(200).json({ ok: true });
    }
    if (body.action === 'hello') return res.status(200).json({ stages: STAGES, services: SERVICES, first_emails: Object.fromEntries(STEPS.filter((s) => s.type === 'email' && s.from === 'stage' && s.days === 0).map((s) => [s.stage, s.label])) });
    if (!Object.hasOwn(actions, body.action)) return res.status(400).json({ error: 'Unknown action.' });
    return res.status(200).json(await actions[body.action](body));
  } catch (err) {
    if (err instanceof crm.UserError) return res.status(400).json({ error: err.message });
    console.error(`CRM action ${body.action} failed:`, err);
    return res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  }
};
