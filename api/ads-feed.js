// The daily file Google Ads collects, at /ads/sales.csv. Needs the login made in
// Settings on the /admin/ page.
const db = require('./_lib/db');
const ads = require('./_lib/ads');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).send('Method not allowed');
  try {
    if (!db.configured() || !(await ads.allowed(req.headers.authorization))) {
      res.setHeader('WWW-Authenticate', 'Basic realm="TCR sales"');
      return res.status(401).send('Sign-in needed');
    }
    const body = await ads.csv();
    await ads.fetched();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.status(200).send(body);
  } catch (err) {
    console.error('Ads sales file failed:', err);
    return res.status(500).send('Something went wrong');
  }
};
