// Quotes: priced by you in /admin/, accepted or declined by the customer at
// /quote/<token>/. No payments are taken anywhere in here.
const crypto = require('crypto');
const db = require('./db');
const time = require('./time');
const mail = require('./mail');
const crm = require('./crm');
const { UserError, line, block, money } = crm;

const GST_RATE = 0.05;
const MAX_ITEMS = 30;
const QUOTE = `id, lead_id, token, status, items, notes, gst, subtotal_cents, gst_cents, total_cents, valid_until::text AS valid_until,
  replaces_id, created_at, sent_at, opened_at, answered_at, answered_name, answer_note`;

const number = (q) => `#${1000 + q.id}`;
const expired = (q) => q.status === 'sent' && q.valid_until < time.today();

async function get(id) {
  const { rows } = await db.query(`SELECT ${QUOTE} FROM quotes WHERE id = $1`, [Number(id) || 0]);
  if (!rows[0]) throw new UserError('That quote no longer exists.');
  return rows[0];
}
async function byToken(token) {
  const { rows } = await db.query(`SELECT ${QUOTE} FROM quotes WHERE token = $1`, [String(token || '')]);
  return rows[0] || null;
}
async function forLead(leadId) {
  const { rows } = await db.query(`SELECT ${QUOTE} FROM quotes WHERE lead_id = $1 ORDER BY id DESC`, [leadId]);
  return rows;
}

// All sums are done here in whole cents. What the browser shows is only a preview.
function price(items, gst) {
  const clean = (Array.isArray(items) ? items : [])
    .map((i) => ({ description: block(i && i.description, 400), amount: String((i && i.amount) ?? '').replace(/[$,\s]/g, '') }))
    .filter((i) => i.description || i.amount);
  if (!clean.length) throw new UserError('Add at least one line with a price.');
  if (clean.length > MAX_ITEMS) throw new UserError(`A quote can have up to ${MAX_ITEMS} lines.`);
  const lines = clean.map((i) => {
    if (!i.description) throw new UserError('Every line needs a description.');
    if (!/^-?\d{1,7}(\.\d{1,2})?$/.test(i.amount)) throw new UserError(`Enter a price for "${line(i.description, 40)}", like 1850 or 1850.50.`);
    return { description: i.description, amount_cents: Math.round(Number(i.amount) * 100) };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.amount_cents, 0);
  if (subtotal <= 0) throw new UserError('The total has to be more than zero.');
  if (subtotal > 1e9) throw new UserError('That total is too large.');
  const tax = gst ? Math.round(subtotal * GST_RATE) : 0;
  return { lines, subtotal, tax, total: subtotal + tax };
}

async function save(input) {
  const gst = input.gst === true;
  const p = price(input.items, gst);
  const until = line(input.valid_until);
  if (!time.isDate(until)) throw new UserError('Pick the date this quote is good until.');
  if (until < time.today()) throw new UserError('The "good until" date is in the past.');
  const values = [JSON.stringify(p.lines), block(input.notes), gst, p.subtotal, p.tax, p.total, until, time.now()];
  if (input.id) {
    const { rows } = await db.query(
      `UPDATE quotes SET items = $1::jsonb, notes = $2, gst = $3, subtotal_cents = $4, gst_cents = $5, total_cents = $6, valid_until = $7::date,
         updated_at = $8 WHERE id = $9 AND status = 'draft' RETURNING ${QUOTE}`, [...values, Number(input.id) || 0]);
    if (!rows[0]) throw new UserError("This quote has already been sent, so it can't be changed. Make a new version instead.");
    return rows[0];
  }
  const lead = await crm.getLead(input.lead_id);
  const { rows } = await db.query(
    `INSERT INTO quotes (items, notes, gst, subtotal_cents, gst_cents, total_cents, valid_until, created_at, updated_at, lead_id, token)
     VALUES ($1::jsonb, $2, $3, $4, $5, $6, $7::date, $8, $8, $9, $10) RETURNING ${QUOTE}`,
    [...values, lead.id, crypto.randomBytes(18).toString('base64url')]);
  return rows[0];
}

// A new draft with the same contents. The old quote stays open until this one is sent.
async function revise(id) {
  const old = await get(id);
  if (old.status === 'draft') throw new UserError('This quote is still a draft. You can edit it directly.');
  const settings = await crm.getSettings();
  const at = time.now();
  const { rows } = await db.query(
    `INSERT INTO quotes (lead_id, token, items, notes, gst, subtotal_cents, gst_cents, total_cents, valid_until, replaces_id, created_at, updated_at)
     SELECT lead_id, $2, items, notes, gst, subtotal_cents, gst_cents, total_cents, $3::date, id, $4, $4 FROM quotes WHERE id = $1 RETURNING ${QUOTE}`,
    [old.id, crypto.randomBytes(18).toString('base64url'), time.addDays(time.today(), settings.quote_days), at]);
  return rows[0];
}

async function remove(id) {
  const { rows } = await db.query(`DELETE FROM quotes WHERE id = $1 AND status = 'draft' RETURNING id`, [Number(id) || 0]);
  if (!rows[0]) throw new UserError('Only drafts can be deleted. Withdraw a quote that has been sent.');
}

async function withdraw(id) {
  const { rows } = await db.query(`UPDATE quotes SET status = 'withdrawn', updated_at = $2 WHERE id = $1 AND status = 'sent' RETURNING ${QUOTE}`, [Number(id) || 0, time.now()]);
  if (!rows[0]) throw new UserError('Only a quote that is waiting for an answer can be withdrawn.');
  await crm.logEvent(rows[0].lead_id, 'quote', `Quote ${number(rows[0])} withdrawn`);
}

// Opens the link for the customer, and emails it to them if asked to. Either the
// whole thing works or the quote goes back to being a draft.
async function send(id, { email }) {
  const draft = await get(id);
  const lead = await crm.getLead(draft.lead_id);
  if (draft.status !== 'draft') throw new UserError('This quote has already been sent.');
  if (draft.valid_until < time.today()) throw new UserError('The "good until" date has passed. Pick a new one first.');
  if (email && !lead.email) throw new UserError('Add an email address to this lead first, or send the link by text.');

  // Only one of two quick taps on Send gets past this line.
  const { rows } = await db.query(`UPDATE quotes SET status = 'sent', sent_at = $2 WHERE id = $1 AND status = 'draft' RETURNING ${QUOTE}`, [draft.id, time.now()]);
  if (!rows[0]) throw new UserError('This quote has already been sent.');
  const quote = rows[0];
  if (email) {
    const settings = await crm.getSettings();
    const step = crm.stepsFor(settings).find((s) => s.key === 'quote_email');
    const vars = crm.variables(lead, settings, quote);
    const subject = crm.renderSubject(step.subject, vars);
    let text = crm.render(step.body, vars);
    // However the wording has been edited, the customer always gets the link.
    if (!text.includes(vars.quote_link)) text += `\n\nSee and accept your quote: ${vars.quote_link}`;
    try {
      await mail.sendQuote({ to: lead.email, subject, text, settings });
    } catch (err) {
      console.error(`Quote ${quote.id} email failed:`, err.message);
      await db.query(`UPDATE quotes SET status = 'draft', sent_at = NULL WHERE id = $1 AND status = 'sent'`, [quote.id]);
      throw new UserError("The email didn't go out, so the quote is still a draft. Try again, or send the link by text.");
    }
  }
  if (quote.replaces_id) await db.query(`UPDATE quotes SET status = 'replaced', updated_at = $2 WHERE id = $1 AND status = 'sent'`, [quote.replaces_id, time.now()]);
  await crm.logEvent(lead.id, 'quote', `Quote ${number(quote)} for ${money(quote.total_cents)} ${email ? `emailed to ${lead.email}` : 'made ready to text'}`);
  // A booked job stays booked: this is a quote for something extra.
  if (lead.stage !== 'booked') await crm.moveLead(lead.id, { stage: 'quoted', amount: (quote.total_cents / 100).toFixed(2), restart: true });
  return quote;
}

// The customer's answer. Works once: whoever answers first settles it.
async function answer(token, { accept, name, note, byOwner = false }) {
  const who = line(name, 120);
  if (accept && !who) throw new UserError('Please type your name to accept the quote.');
  const { rows } = await db.query(
    `UPDATE quotes SET status = $2, answered_at = $3, answered_name = $4, answer_note = $5
     WHERE token = $1 AND status = 'sent' AND ($6 OR valid_until >= $7::date) RETURNING ${QUOTE}`,
    [String(token || ''), accept ? 'accepted' : 'declined', time.now(), who, block(note, 1000), byOwner, time.today()]);
  const quote = rows[0];
  if (!quote) return null;

  const lead = await crm.getLead(quote.lead_id);
  // The answer is already saved. If filing it on the lead goes wrong, you still
  // get the email below and the customer still sees that it worked.
  try {
    const said = quote.answer_note ? `\n${accept ? 'Days that work' : 'Reason'}: ${quote.answer_note}` : '';
    await crm.logEvent(lead.id, 'quote', byOwner
      ? `Quote ${number(quote)} for ${money(quote.total_cents)} marked accepted by you${said}`
      : `Quote ${number(quote)} for ${money(quote.total_cents)} ${accept ? `accepted online by ${who}` : 'declined online'}${said}`);

    if (accept) {
      if (lead.stage === 'booked') {
        await db.query(`INSERT INTO tasks (lead_id, dedupe, title, due_date, created_at) VALUES ($1, $2, $3, $4::date, $5) ON CONFLICT (lead_id, dedupe) DO NOTHING`,
          [lead.id, `quote:${quote.id}`, line(`${lead.name || 'Customer'} accepted extra work, quote ${number(quote)}`), time.today(), time.now()]);
      } else {
        await crm.moveLead(lead.id, { stage: 'accepted', amount: (quote.total_cents / 100).toFixed(2), restart: true });
      }
    } else if (lead.stage === 'quoted' && !(await forLead(lead.id)).some((q) => q.status === 'sent' && !expired(q))) {
      // Stops the follow-ups. Sending a new version brings the lead back.
      await crm.moveLead(lead.id, { stage: 'lost', lost_reason: line(quote.answer_note) || 'Declined the quote' });
    }
  } catch (err) {
    console.error(`Quote ${quote.id} was answered but lead ${lead.id} was not updated:`, err);
  }

  if (!byOwner) {
    const person = lead.name || who || lead.phone || lead.email;
    await mail.sendToOwner({
      subject: accept ? `Quote accepted: ${line(person, 80)}, ${money(quote.total_cents)}` : `Quote declined: ${line(person, 80)}`,
      text: [
        `${person} ${accept ? 'accepted' : 'declined'} quote ${number(quote)} for ${money(quote.total_cents)}.`,
        accept && `Name they typed: ${who}`,
        quote.answer_note && `${accept ? 'Days that work for them' : 'What they said'}: ${quote.answer_note}`,
        lead.phone && `Phone: ${lead.phone}`,
        accept ? 'Next step: set a job date.' : "If it's worth another try, open the lead and send a new version.",
        `Open the lead: ${mail.siteUrl()}/admin/#lead/${lead.id}`,
      ].filter(Boolean).join('\n\n'),
    }).catch((err) => console.error('Could not email you about a quote answer:', err.message)); // it is saved either way
  }
  return quote;
}

const markOpened = (q) => db.query(`UPDATE quotes SET opened_at = $2 WHERE id = $1 AND opened_at IS NULL`, [q.id, time.now()]);

// What the dashboard gets for each quote.
function view(q, lead) {
  const { token, ...rest } = q;
  const first = crm.variables(lead, { phone: '', review_link: '', sign_off: '' }).first_name;
  const link = crm.quoteLink(q);
  return { ...rest, number: number(q), expired: expired(q), link, text: `Hi ${first}, it's TCR Removal. Here's your quote. You can look it over and accept it online: ${link}` };
}

module.exports = { get, byToken, forLead, save, revise, remove, withdraw, send, answer, markOpened, view, number, expired };
