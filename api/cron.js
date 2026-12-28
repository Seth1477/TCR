// Runs once a day (see "crons" in vercel.json): follow-ups, reminders, morning summary.
const db = require('./_lib/db');
const time = require('./_lib/time');
const { runDaily } = require('./_lib/crm');

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Not allowed' });
  if (!db.configured()) return res.status(200).json({ ok: true, skipped: 'no database connected' });
  // Running it twice is harmless (every message is sent at most once), but nobody
  // should be able to set off customer emails in the middle of the night.
  const hour = time.localHour(time.now());
  if (hour < 7 || hour >= 20) return res.status(200).json({ ok: true, skipped: 'outside daytime hours' });
  try {
    await runDaily();
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Daily run failed:', err);
    return res.status(500).json({ error: 'Daily run failed' });
  }
};
