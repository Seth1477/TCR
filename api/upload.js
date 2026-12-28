// Takes a quote PDF dropped into /admin/ and sends back what it says.
// The file is the whole request body; the lead and file name are in the address.
const db = require('./_lib/db');
const auth = require('./_lib/auth');
const crm = require('./_lib/crm');
const quotes = require('./_lib/quotes');

async function fileFrom(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (req.body instanceof Uint8Array) return Buffer.from(req.body);
  const parts = [];
  if (req.readable) for await (const c of req) parts.push(c);
  return Buffer.concat(parts);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (req.headers['x-tcr-admin'] !== '1') return res.status(403).json({ error: 'Not allowed' }); // see api/crm.js
  try {
    if (!db.configured()) return res.status(200).json({ setup: true });
    if (!(await auth.signedIn(req))) return res.status(401).json({ signin: true, error: 'Please sign in.' });
    const { lead, name } = req.query || {};
    return res.status(200).json(await quotes.addFile({ lead_id: lead, name, data: await fileFrom(req) }));
  } catch (err) {
    if (err instanceof crm.UserError) return res.status(400).json({ error: err.message });
    console.error('Quote upload failed:', err);
    return res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  }
};
