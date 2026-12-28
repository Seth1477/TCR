const nodemailer = require('nodemailer');

let override = null; // tests and local dev capture mail here instead of sending it
let transport = null;

const esc = (v) =>
  String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function send(mail) {
  if (override) return override(mail);
  if (!transport) {
    transport = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS },
    });
  }
  return transport.sendMail(mail);
}

const siteUrl = () => (process.env.SITE_URL || 'https://tcrremoval.com').replace(/\/+$/, '');
const ownerEmail = () => process.env.GMAIL_USER;

// Escape first, then turn bare web addresses into links.
const toHtml = (text) =>
  esc(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;">${p
      .replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#2e5c28;">${u}</a>`)
      .replace(/\n/g, '<br>')}</p>`)
    .join('');

const shell = (inner, footer) => `<div style="background:#f0f0f0;padding:24px 12px;font-family:Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e2e2;">
    <div style="background:#1a3d18;padding:18px 28px;color:#fff;font-size:18px;font-weight:bold;">TCR Tree, Brush &amp; Concrete Removal</div>
    <div style="padding:28px;color:#1c1c1c;font-size:16px;line-height:1.55;">${inner}</div>
    <div style="padding:16px 28px;border-top:1px solid #e2e2e2;color:#6b7280;font-size:12px;line-height:1.5;">${footer}</div>
  </div>
</div>`;

// A quote the customer asked for, sent by you pressing Send.
function sendQuote({ to, subject, text, settings, file }) {
  const id = ['TCR Tree, Brush & Concrete Removal', settings.mailing_address, settings.phone].filter(Boolean).join(' · ');
  return send({
    from: { name: settings.sender_name, address: ownerEmail() },
    to,
    replyTo: ownerEmail(),
    subject,
    text: `${text}\n\n--\n${id}`,
    html: shell(toHtml(text), esc(id)),
    ...(file && { attachments: [{ filename: file.name, content: file.data, contentType: 'application/pdf' }] }),
  });
}

// Every automated customer email says who it's from, gives a mailing address and
// has a working unsubscribe link. Canada's anti-spam law (CASL) requires all three.
function sendToCustomer({ to, subject, text, settings, token }) {
  const unsubscribe = `${siteUrl()}/api/unsubscribe/?t=${encodeURIComponent(token)}`;
  const id = [`TCR Tree, Brush & Concrete Removal`, settings.mailing_address, settings.phone].filter(Boolean).join(' · ');
  const why = `You're getting this because you asked TCR about a project.`;
  return send({
    from: { name: settings.sender_name, address: ownerEmail() },
    to,
    replyTo: ownerEmail(),
    subject,
    text: `${text}\n\n--\n${id}\n${why}\nStop these emails: ${unsubscribe}`,
    html: shell(toHtml(text), `${esc(id)}<br>${why} <a href="${esc(unsubscribe)}" style="color:#6b7280;">Stop these emails</a>`),
    headers: {
      'List-Unsubscribe': `<${unsubscribe}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
}

function sendToOwner({ subject, text }) {
  return send({
    from: { name: 'TCR Leads', address: ownerEmail() },
    to: ownerEmail(),
    subject,
    text,
    html: shell(toHtml(text), 'Sent by the lead system on tcrremoval.com'),
  });
}

module.exports = { esc, send, sendQuote, sendToCustomer, sendToOwner, siteUrl, useTransport(fn) { override = fn; } };
