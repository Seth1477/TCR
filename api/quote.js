// The customer's side of a quote: https://tcrremoval.com/quote/<token>/
// Plain HTML with ordinary forms, so it works in any phone's browser.
const db = require('./_lib/db');
const time = require('./_lib/time');
const auth = require('./_lib/auth');
const crm = require('./_lib/crm');
const quotes = require('./_lib/quotes');
const { esc } = require('./_lib/mail');

// Texting a link makes phones and apps fetch it to draw a preview. That isn't the customer reading it.
const PREVIEW = /bot\b|facebookexternalhit|whatsapp|preview|crawler|spider|slurp/i;

const date = (ymd) => `${time.longDate(ymd)}, ${ymd.slice(0, 4)}`;
const size = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
const pages = (f) => [f.found.pages && `${f.found.pages} page${f.found.pages === 1 ? '' : 's'}`, size(f.size)].filter(Boolean).join(', ');
const money = (c) => (c < 0 ? `-${crm.money(-c)}` : crm.money(c));

const STYLE = `
  body { background: var(--offwhite); }
  .q { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
  .q__top { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 20px; }
  .q__top img { height: 46px; width: auto; }
  .q__top a { font-weight: 700; color: var(--green); white-space: nowrap; }
  .sheet { background: #fff; border: 1px solid var(--light); border-radius: 10px; padding: 32px; margin-bottom: 20px; }
  .sheet h1 { font-size: 2rem; margin-bottom: 4px; }
  .sheet h2 { font-size: 1.45rem; margin-bottom: 12px; }
  .facts { color: var(--muted); font-size: 16px; margin-bottom: 24px; }
  .lines { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  .lines td, .lines th { padding: 14px 0; border-top: 1px solid var(--light); vertical-align: top; text-align: left; font-weight: 500; }
  .lines tr:first-child:not(.sum) td { border-top: 0; }
  .lines td:first-child { white-space: pre-line; overflow-wrap: anywhere; padding-right: 20px; }
  .lines td:last-child { text-align: right; white-space: nowrap; }
  .lines .sum th, .lines .sum td { border-top: 0; padding: 4px 0; color: var(--muted); }
  .lines .sum--first th, .lines .sum--first td { border-top: 2px solid var(--text); padding-top: 14px; }
  .lines .total th, .lines .total td { color: var(--text); font-weight: 700; font-size: 1.3rem; }
  .about { white-space: pre-line; overflow-wrap: anywhere; }
  .pdf { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; margin: 20px 0 8px; }
  .pdf small { color: var(--muted); font-size: 14px; }
  .notes { white-space: pre-line; margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--light); overflow-wrap: anywhere; }
  .band { border-radius: 10px; padding: 16px 20px; margin-bottom: 20px; background: #e4efe1; color: #1a3d18; font-weight: 600; }
  .band--warn { background: #fdf1e0; color: #5c3206; }
  .band--bad { background: #fbeaea; color: #6f1616; }
  .q label { display: block; font-weight: 600; font-size: 16px; margin-bottom: 18px; }
  .q label small { display: block; font-weight: 500; color: var(--muted); font-size: 14px; }
  .q input, .q textarea { display: block; width: 100%; margin-top: 6px; padding: 12px 14px; border: 1.5px solid #c4c9c2; border-radius: 8px; font: inherit; font-size: 16px; font-weight: 500; }
  .q textarea { min-height: 84px; resize: vertical; }
  .q :focus-visible { outline: 3px solid #8fc186; outline-offset: 1px; }
  .q .btn { font-size: 16px; justify-content: center; text-transform: none; letter-spacing: 0; }
  .accept .btn { width: 100%; padding: 16px; }
  .no summary { cursor: pointer; color: var(--muted); font-weight: 600; }
  .no form { margin-top: 18px; }
  .btn--quiet { background: #fff; color: var(--text); border-color: #c4c9c2; }
  .btn--quiet:hover { background: var(--offwhite); }
  .foot { color: var(--muted); font-size: 14px; text-align: center; }
  .foot span:last-child { white-space: nowrap; }
  fieldset { border: 0; padding: 0; min-width: 0; }
  @media (max-width: 520px) { .sheet { padding: 22px 18px; } }
  @media print { body { background: #fff; } .accept, .no { display: none; } .sheet { border: 0; padding: 0; } }`;

const shell = (title, body, settings) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)} | TCR Tree, Brush &amp; Concrete Removal</title>
<link rel="icon" type="image/png" sizes="32x32" href="/images/favicon-32.png">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:wght@600;700&display=swap">
<link rel="stylesheet" href="/css/style.css"><style>${STYLE}</style></head>
<body><div class="q"><header class="q__top"><img src="/images/logo.png" alt="TCR Tree, Brush &amp; Concrete Removal"><a href="tel:+1${esc(settings.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''))}">${esc(settings.phone)}</a></header>
${body}
<p class="foot">${['TCR Tree, Brush & Concrete Removal', settings.mailing_address || 'Edmonton, AB', settings.phone].map((t) => `<span>${esc(t)}</span>`).join(' · ')}</p></div></body></html>`;

const problem = (title, text, settings) => shell(title, `<main class="sheet"><h1>${esc(title)}</h1><p>${esc(text)}</p></main>`, settings);

function quotePage(q, lead, settings, { owner, error, typed = {} }) {
  const first = crm.variables(lead, settings).first_name;
  const closed = quotes.expired(q);
  const open = q.status === 'sent' && !closed;
  const answered = q.answered_at ? date(time.localDate(q.answered_at)) : '';
  const band = {
    draft: '<p class="band band--warn">Draft preview. Only you can see this until you send it.</p>',
    accepted: `<p class="band" role="status">Quote accepted${q.answered_name ? ` by ${esc(q.answered_name)}` : ''} on ${answered}. Thank you! We'll be in touch to set a date.</p>`,
    declined: `<p class="band band--warn" role="status">This quote was declined on ${answered}. Changed your mind? Call or text ${esc(settings.phone)}.</p>`,
  }[q.status] || (closed ? `<p class="band band--warn">This quote was good until ${date(q.valid_until)}. Call or text ${esc(settings.phone)} and we'll update it for you.</p>` : '');
  const preview = owner && q.status === 'sent' ? "<p class=\"band band--warn\">You're signed in, so the buttons are switched off. This is what your customer sees.</p>" : '';
  const row = (l) => `<tr><td>${esc(l.description)}</td><td>${money(l.amount_cents)}</td></tr>`;
  const sum = (label, cents, cls) => `<tr class="sum ${cls}"><th scope="row">${label}</th><td>${money(cents)}</td></tr>`;
  const gstLabel = `GST (5%)${settings.gst_number ? ` <small>No. ${esc(settings.gst_number)}</small>` : ''}`;
  const facts = [
    `Prepared for ${esc(lead.name || 'you')}`,
    lead.address || lead.city ? esc([lead.address, lead.city].filter(Boolean).join(', ')) : '',
    `${q.sent_at ? `Sent ${date(time.localDate(q.sent_at))}. ` : ''}Good until ${date(q.valid_until)}.`,
  ].filter(Boolean).join('<br>');
  const off = owner || q.status === 'draft' ? ' disabled' : '';

  return shell(`Quote ${quotes.number(q)}`, `${preview}${band}${error ? `<p class="band band--bad" role="alert">${esc(error)}</p>` : ''}
<main>
<section class="sheet">
  <h1>Quote ${quotes.number(q)}</h1>
  <p class="facts">${facts}</p>
  ${q.file ? `<div class="about">${esc(q.summary)}</div>
  <div class="pdf"><a class="btn btn--quiet" href="/quote/${q.token}/pdf/" target="_blank" rel="noopener">Open the full quote (PDF)</a><small>${pages(q.file)}</small></div>` : ''}
  <table class="lines">
    ${q.file ? '' : q.items.map(row).join('\n    ')}
    ${q.gst ? sum('Subtotal', q.subtotal_cents, 'sum--first') + sum(gstLabel, q.gst_cents, '') : ''}
    ${sum('Total', q.total_cents, `total${q.gst ? '' : ' sum--first'}`)}
  </table>
  ${q.notes ? `<div class="notes">${esc(q.notes)}</div>` : ''}
</section>
${open || q.status === 'draft' ? `<section class="sheet accept">
  <h2>Ready to go ahead${first === 'there' ? '' : `, ${esc(first)}`}?</h2>
  <form method="POST"><fieldset${off}>
    <input type="hidden" name="answer" value="accept">
    <label>Your full name<input name="name" autocomplete="name" required maxlength="120" value="${esc(typed.name || '')}"></label>
    <label>Days that work for you <small>Optional. We'll confirm the date with you.</small><textarea name="note" maxlength="1000">${esc(typed.note || '')}</textarea></label>
    <button class="btn btn--green" type="submit">Accept quote for ${money(q.total_cents)}</button>
  </fieldset></form>
  <p style="margin:14px 0 0;font-size:14px;color:var(--muted);">You won't be charged now. By accepting, you're giving TCR the go-ahead for ${q.file ? 'the work, price and terms in the quote PDF' : 'the work and price above'}.</p>
</section>
<details class="sheet no"><summary>Not going ahead, or want something changed?</summary>
  <p style="margin-top:14px;">For changes, call or text ${esc(settings.phone)} and we'll send you a new version. If you've decided against it, let us know here.</p>
  <form method="POST"><fieldset${off}>
    <input type="hidden" name="answer" value="decline">
    <label>What made you decide? <small>Optional, but it helps us.</small><textarea name="note" maxlength="1000"></textarea></label>
    <button class="btn btn--quiet" type="submit">Decline this quote</button>
  </fieldset></form>
</details>` : ''}
</main>`, settings);
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  let settings = { phone: '587-570-5523', mailing_address: '', gst_number: '' };
  const missing = () => res.status(404).send(problem("That link didn't work", `Check that you have the whole link, or call or text ${settings.phone} and we'll send it again.`, settings));
  try {
    if (!db.configured()) return missing();
    settings = await crm.getSettings();
    const token = [].concat((req.query || {}).t || '')[0];
    const q = await quotes.byToken(token);
    if (!q) return missing();
    const owner = await auth.signedIn(req);
    // A draft doesn't exist as far as anyone else is concerned.
    if (q.status === 'draft' && !owner) return missing();
    if (q.status === 'replaced') return res.status(410).send(problem('There is a newer version of this quote', `We sent you an updated quote that replaces this one. Can't find it? Call or text ${settings.phone}.`, settings));
    if (q.status === 'withdrawn') return res.status(410).send(problem('This quote is no longer open', `Call or text ${settings.phone} and we'll sort out a new one for you.`, settings));

    if ((req.query || {}).pdf) {
      if (!q.file_id) return missing();
      const file = await quotes.fileData(q.file_id);
      // The page's strict rules would stop some browsers' own PDF viewers.
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="${file.name}"`);
      return res.status(200).send(file.data);
    }

    const lead = await crm.getLead(q.lead_id);
    if (req.method !== 'POST') {
      if (!owner && q.status === 'sent' && req.method === 'GET' && !PREVIEW.test(req.headers['user-agent'] || '')) await quotes.markOpened(q);
      return res.status(200).send(quotePage(q, lead, settings, { owner }));
    }
    // You accept on a customer's behalf from the dashboard, not by clicking around their page.
    if (owner) return res.status(403).send(quotePage(q, lead, settings, { owner }));
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.answer !== 'accept' && body.answer !== 'decline') return res.status(400).send(quotePage(q, lead, settings, { error: "That didn't go through. Please try again." }));
    try {
      await quotes.answer(token, { accept: body.answer === 'accept', name: body.name, note: body.note });
    } catch (err) {
      if (!(err instanceof crm.UserError)) throw err;
      return res.status(400).send(quotePage(q, lead, settings, { error: err.message, typed: body }));
    }
    // Back to the page itself, which now shows the answer. Reloading can't send it twice.
    res.setHeader('Location', `/quote/${q.token}/`);
    return res.status(303).end();
  } catch (err) {
    console.error('Quote page failed:', err);
    return res.status(500).send(problem('Something went wrong', `Please try again in a minute, or call or text ${settings.phone}.`, settings));
  }
};
