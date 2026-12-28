const { test } = require('node:test');
const { assert, call, time, crm, admin, at, on, fresh, newLead } = require('./setup');
const quotes = require('../api/_lib/quotes');
const page = require('../api/quote');

const items = [{ description: 'Remove dead spruce', amount: '$1,800' }, { description: 'Grind stump', amount: '250.50' }];
const draft = (lead_id, extra = {}) => quotes.save({ lead_id, items, gst: true, notes: '', valid_until: '2027-02-03', ...extra });
const view = (q, headers) => call(page, { method: 'GET', query: { t: q.token }, headers });
const answer = (q, body, headers) => call(page, { query: { t: q.token }, body, headers });
const owner = async (h) => {
  const post = (body) => call(admin, { body, headers: { 'x-tcr-admin': '1' } });
  const { id } = (await post({ action: 'login_code' })).body;
  const cookie = (await post({ action: 'login', id, code: /code is (\d{4} \d{4})/.exec(h.outbox.at(-1).text)[1] })).headers['set-cookie'].split(';')[0];
  return { cookie, 'x-tcr-admin': '1' };
};
const off = { digest_enabled: false }; // automatic customer emails stay switched off

test('quote: price, send, open, accept', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  const q = await draft(lead.id);
  assert.deepEqual([q.subtotal_cents, q.gst_cents, q.total_cents], [205050, 10253, 215303]);
  assert.equal((await view(q)).status, 404, 'a draft is private');

  await quotes.send(q.id, { email: true });
  const [mail] = h.outbox;
  assert.equal(h.outbox.length, 1, 'pressing Send works with automatic emails off, and sends only the quote');
  assert.deepEqual([mail.to, mail.subject, mail.from.address], ['sam@example.test', 'Your TCR quote for your tree removal project', 'owner@example.test']);
  assert.ok(mail.text.includes('Total: $2,153.03 (GST included)') && mail.text.includes(`https://tcrremoval.com/quote/${q.token}/`));
  let l = await crm.getLead(lead.id);
  assert.deepEqual([l.stage, l.amount_cents], ['quoted', 215303]);

  await view(q, { 'user-agent': 'facebookexternalhit/1.1 Facebot Twitterbot/1.0' });
  assert.equal((await quotes.get(q.id)).opened_at, null, 'a link preview is not the customer opening it');
  const seen = await view(q, { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' });
  assert.equal(seen.status, 200);
  for (const s of ['Remove dead spruce', '$1,800.00', '$102.53', 'Accept quote for $2,153.03']) assert.ok(seen.body.includes(s), s);
  assert.ok((await quotes.get(q.id)).opened_at);
  assert.equal((await quotes.get(q.id)).status, 'sent', 'opening the link must not accept it');

  const blank = await answer(q, { answer: 'accept', name: '  ', note: 'Fridays' });
  assert.equal(blank.status, 400);
  assert.ok(blank.body.includes('type your name') && blank.body.includes('Fridays'));

  const ok = await answer(q, { answer: 'accept', name: 'Sam Lee', note: 'Any Friday' });
  assert.deepEqual([ok.status, ok.headers.location], [303, `/quote/${q.token}/`]);
  l = await crm.getLead(lead.id);
  assert.deepEqual([l.stage, l.amount_cents], ['accepted', 215303]);
  const note = h.outbox.at(-1);
  assert.deepEqual([h.outbox.length, note.to, note.subject], [2, 'owner@example.test', 'Quote accepted: Sam Lee, $2,153.03']);
  assert.ok(note.text.includes('Any Friday'));
  assert.deepEqual((await crm.dueTasks(time.today())).map((t) => t.title), ['Set a job date with Sam Lee']);
  const after = await view(q);
  assert.ok(after.body.includes('Quote accepted by Sam Lee') && !after.body.includes('<form'));
});

test('quote: accepting twice, or accepting and declining together, counts once', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  const q = await draft(lead.id);
  await Promise.allSettled([quotes.send(q.id, { email: true }), quotes.send(q.id, { email: true })]);
  assert.equal(h.outbox.length, 1, 'double tap on Send emails once');
  await Promise.all([answer(q, { answer: 'accept', name: 'Sam' }), answer(q, { answer: 'accept', name: 'Sam' }), answer(q, { answer: 'decline' })]);
  assert.equal(h.outbox.length, 2);
  assert.equal((await quotes.get(q.id)).status, 'accepted');
  assert.equal((await crm.getLead(lead.id)).stage, 'accepted');
});

test('quote: declining stops follow-ups and tells you why; a new version restarts them', async () => {
  const h = await fresh(on);
  const lead = await newLead();
  const q = await draft(lead.id);
  await quotes.send(q.id, { email: true });
  await answer(q, { answer: 'decline', note: 'Too expensive' });
  let l = await crm.getLead(lead.id);
  assert.deepEqual([l.stage, l.lost_reason], ['lost', 'Too expensive']);
  assert.ok(h.outbox.at(-1).text.includes('What they said: Too expensive'));
  const n = h.outbox.length;
  for (let d = 1; d <= 4; d++) await h.day(d);
  assert.equal(h.outbox.length, n);

  const v2 = await quotes.revise(q.id);
  await quotes.save({ id: v2.id, items: [{ description: 'Tree only', amount: '1500' }], gst: false, valid_until: '2027-02-03' });
  await quotes.send(v2.id, { email: true });
  l = await crm.getLead(lead.id);
  assert.deepEqual([l.stage, l.amount_cents], ['quoted', 150000]);
  await h.day(6);
  assert.equal(h.outbox.at(-1).subject, 'Any questions about your quote?');
  assert.ok(h.outbox.at(-1).text.includes(`/quote/${v2.token}/`), 'follow-ups link to the current version');
});

test('quote: sent quotes are locked, and an old version cannot be accepted', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  const q = await draft(lead.id);
  await quotes.send(q.id, { email: false });
  assert.equal(h.outbox.length, 0, 'link only: nothing is emailed');
  await assert.rejects(quotes.save({ id: q.id, items, valid_until: '2027-02-03' }), /new version/);
  await assert.rejects(quotes.remove(q.id), /drafts/);
  at(1);
  const v2 = await quotes.revise(q.id);
  assert.equal((await view(q)).status, 200, 'the old one stays open until the new one goes out');
  await quotes.send(v2.id, { email: false });
  assert.equal((await crm.getLead(lead.id)).stage_at.toISOString(), time.now().toISOString(), 'follow-ups start over');
  assert.equal((await view(q)).status, 410);
  await answer(q, { answer: 'accept', name: 'Sam' });
  assert.equal((await quotes.get(q.id)).status, 'replaced');
  await quotes.withdraw(v2.id);
  assert.equal((await view(v2)).status, 410);
  await answer(v2, { answer: 'accept', name: 'Sam' });
  assert.equal((await quotes.get(v2.id)).status, 'withdrawn');
  assert.equal((await crm.getLead(lead.id)).stage, 'quoted');
});

test('quote: expired quotes cannot be accepted online, and follow-ups drop the dead link', async () => {
  const h = await fresh(on);
  const lead = await newLead();
  const q = await draft(lead.id, { valid_until: '2027-01-08' });
  await quotes.send(q.id, { email: false });
  await h.day(2);
  assert.ok(h.outbox.at(-1).text.includes('/quote/'));
  at(4); assert.ok((await view(q)).body.includes('Accept quote'), 'still open on its last day');
  await h.day(9);
  assert.ok(!h.outbox.at(-1).text.includes('/quote/') && h.outbox.at(-1).subject === 'Want us to save you a spot?');
  const p = await view(q);
  assert.ok(p.body.includes('good until Friday, January 8, 2027') && !p.body.includes('<form'));
  await answer(q, { answer: 'accept', name: 'Sam' });
  assert.equal((await quotes.get(q.id)).status, 'sent');
});

test('quote: a failed email leaves it as a draft', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  const q = await draft(lead.id);
  const err = console.error; console.error = () => {};
  h.control.failNext = 1;
  await assert.rejects(quotes.send(q.id, { email: true }), /still a draft/);
  assert.equal((await crm.getLead(lead.id)).stage, 'new');
  await quotes.send(q.id, { email: true });
  // Your notification failing must not lose the customer's yes.
  h.control.failNext = 1;
  assert.equal((await answer(q, { answer: 'accept', name: 'Sam' })).status, 303);
  console.error = err;
  assert.equal((await crm.getLead(lead.id)).stage, 'accepted');
});

test('quote: extra work on a booked job leaves the booking alone', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  await crm.moveLead(lead.id, { stage: 'booked', job_date: '2027-01-20', amount: '900' });
  const q = await draft(lead.id);
  await quotes.send(q.id, { email: true });
  await answer(q, { answer: 'accept', name: 'Sam' });
  const l = await crm.getLead(lead.id);
  assert.deepEqual([l.stage, l.amount_cents, l.job_date], ['booked', 90000, '2027-01-20']);
  assert.ok((await crm.dueTasks(time.today())).some((t) => t.title.includes('accepted extra work')));
  assert.equal(h.outbox.length, 2);
});

test('quote: bad prices are refused, discounts work, text is escaped', async () => {
  await fresh(off);
  const lead = await newLead({ name: '<b>Sam</b> Lee' });
  const bad = (i, m) => assert.rejects(draft(lead.id, { items: i }), m);
  await bad([], /at least one/);
  await bad([{ description: 'x', amount: 'lots' }], /Enter a price/);
  await bad([{ description: '', amount: '5' }], /description/);
  await bad([{ description: 'x', amount: '0' }], /more than zero/);
  await assert.rejects(draft(lead.id, { valid_until: '2026-12-01' }), /past/);
  const q = await draft(lead.id, { items: [{ description: '<script>x</script>', amount: '1000' }, { description: 'Discount', amount: '-100' }], notes: '<img src=x>' });
  assert.equal(q.total_cents, 94500);
  await quotes.send(q.id, { email: false });
  const { body } = await view(q);
  assert.ok(body.includes('-$100.00') && body.includes('&lt;script&gt;') && !/<script|<img src=x|<b>Sam/.test(body));
});

test('quote: you can preview drafts and record a yes, but not click Accept as the customer', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  const me = await owner(h);
  const act = (body) => call(admin, { body, headers: me });
  const { id } = (await act({ action: 'quote_save', lead_id: lead.id, items, gst: false, valid_until: '2027-02-03' })).body;
  const q = await quotes.get(id);
  const p = await view(q, me);
  assert.ok(p.status === 200 && p.body.includes('Only you can see this') && p.body.includes('fieldset disabled'));
  await act({ action: 'quote_send', id, email: false });
  await view(q, me);
  assert.equal((await quotes.get(id)).opened_at, null, "your own visits don't count as opened");
  assert.equal((await answer(q, { answer: 'accept', name: 'Me' }, me)).status, 403);
  const l = (await act({ action: 'lead', id: lead.id })).body;
  assert.ok(l.quotes[0].number === '#1001' && !('token' in l.quotes[0]) && l.quotes[0].text.includes('/quote/'));
  const n = h.outbox.length;
  assert.equal((await act({ action: 'quote_accepted', id, note: 'Mondays' })).status, 200);
  assert.equal((await crm.getLead(lead.id)).stage, 'accepted');
  assert.equal(h.outbox.length, n, 'no email to you about something you just did');
  assert.equal((await act({ action: 'quote_accepted', id })).status, 400);
  for (const a of ['quote', 'quote_save', 'quote_send', 'quote_revise', 'quote_withdraw', 'quote_delete', 'quote_accepted']) {
    assert.equal((await call(admin, { body: { action: a, id }, headers: { 'x-tcr-admin': '1' } })).status, 401, a);
  }
  await act({ action: 'step_test', key: 'quote_email' });
  assert.equal(h.outbox.at(-1).to, 'owner@example.test');
});

test('a database from before quotes existed is upgraded in place', async () => {
  const h = await fresh(off);
  const lead = await newLead();
  await h.pg.exec(`DROP TABLE quotes; UPDATE settings SET value = '1' WHERE key = 'schema_version'`);
  const db = require('../api/_lib/db');
  db.useDatabase({ query: (t, p) => h.pg.query(t, p) });
  await Promise.all([draft(lead.id), draft(lead.id)]);
  assert.equal((await quotes.forLead(lead.id)).length, 2);
  assert.equal((await crm.getLead(lead.id)).name, 'Sam Lee');
});
