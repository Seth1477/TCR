const db = require('./_lib/db');
const { unsubscribe } = require('./_lib/crm');

const page = (title, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex"><title>${title} | TCR</title><link rel="stylesheet" href="/css/style.css"></head>
<body><div class="container" style="max-width:560px;padding-top:80px;padding-bottom:80px;">
<img src="/images/logo.png" alt="TCR Tree, Brush &amp; Concrete Removal" style="height:52px;width:auto;margin-bottom:32px;">
<h1 style="font-size:2rem;margin-bottom:12px;">${title}</h1>${body}</div></body></html>`;

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  // Opening the link only shows a button. Mail scanners open links on their own,
  // and they shouldn't be able to unsubscribe someone.
  if (req.method !== 'POST') {
    return res.status(200).send(page('Stop emails from TCR?', `
      <p style="margin-bottom:24px;">You won't get any more automatic emails from us. You can still call or text 587-570-5523 any time.</p>
      <form method="POST"><button class="btn btn--green" type="submit">Stop these emails</button></form>`));
  }
  try {
    const token = [].concat((req.query || {}).t || '')[0];
    const ok = db.configured() && (await unsubscribe(token));
    if (!ok) return res.status(404).send(page('That link didn\'t work', `<p>Email <a href="mailto:tcrremoval@gmail.com" style="color:var(--green);font-weight:600;">tcrremoval@gmail.com</a> and we'll take you off the list ourselves.</p>`));
    return res.status(200).send(page('You\'re unsubscribed', `<p>You won't get any more automatic emails from TCR.</p>`));
  } catch (err) {
    console.error('Unsubscribe failed:', err);
    return res.status(500).send(page('Something went wrong', `<p>Please try again, or email <a href="mailto:tcrremoval@gmail.com" style="color:var(--green);font-weight:600;">tcrremoval@gmail.com</a> and we'll take you off the list ourselves.</p>`));
  }
};
