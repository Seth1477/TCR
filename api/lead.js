// Leads from the brush.tcrremoval.com landing page. Its own form handler posts here,
// server to server, after a customer submits. This is no more open than the public
// contact form, so it needs no key: it stores a lead and nothing else, and the
// auto-reply is capped in _lib/crm.js.
const { intake } = require('./_lib/crm');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const b = req.body || {};
  if (b.company) return res.status(200).json({ ok: true });
  if (!b.name || !b.phone) return res.status(400).json({ error: 'Missing required fields' });
  try {
    const { stored } = await intake({
      name: b.name, phone: b.phone, email: b.email, city: b.city, property: b.property, message: b.message,
      service: b.service || 'Brush Removal',
      source: b.gclid ? 'Google Ads (brush page)' : 'Brush landing page',
      click_type: b.gclid ? b.clickType || 'gclid' : '', click_id: b.gclid,
    });
    return res.status(stored ? 200 : 503).json({ ok: stored });
  } catch (err) {
    console.error('Lead not saved:', err);
    return res.status(500).json({ error: 'Lead not saved' });
  }
};
