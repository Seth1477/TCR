const { test } = require('node:test');
const { assert, call, crm, contact, leadApi, admin, at, form, fresh, on } = require('./setup');

test('contact form: notifies you, stores the lead, replies to the customer', async () => {
  const h = await fresh();
  const r = await call(contact, { body: form });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  const note = h.outbox.find((m) => m.subject === 'New Request - Sam Lee');
  assert.ok(note.text.includes('Service: Tree Removal\nSource: Website contact page\nClickType: none'));
  assert.deepEqual(h.toCustomer(), ['We got your request, Sam']);
  const ack = h.outbox.find((m) => m.headers);
  assert.equal(ack.to, 'sam@example.test');
  assert.ok(ack.text.includes('your tree removal project') && ack.text.includes('1 Test Road') && ack.text.includes('/api/unsubscribe/?t='));
  assert.ok(!/\{\w+\}/.test(ack.text + ack.html));
  const [lead] = await h.leads();
  assert.deepEqual([lead.name, lead.stage, lead.city, lead.message], ['Sam Lee', 'new', 'Leduc', 'Dead spruce']);
  assert.equal((await crm.dueTasks('2027-01-04'))[0].title, 'Call Sam Lee about their tree removal request');
});

test('emails are off by default: lead is stored, customer gets nothing', async () => {
  const h = await fresh(null);
  await call(contact, { body: form });
  await h.day(1); await h.day(2);
  assert.equal((await h.leads()).length, 1);
  assert.deepEqual(h.toCustomer(), []);
  await assert.rejects(crm.saveSettings({ automation_enabled: true }), /mailing address/);
});

test('form still works when the database is down or missing', async () => {
  const h = await fresh();
  const db = require('../api/_lib/db');
  db.useDatabase({ query: async () => { throw new Error('down'); } });
  const err = console.error; console.error = () => {};
  assert.equal((await call(contact, { body: form })).status, 200);
  db.useDatabase(null);
  assert.equal((await call(contact, { body: form })).status, 200);
  assert.equal((await call(leadApi, { body: { name: 'A', phone: '1' } })).status, 503);
  assert.deepEqual((await call(admin, { headers: { 'x-tcr-admin': '1' }, body: { action: 'overview' } })).body, { setup: true });
  console.error = err;
  assert.equal(h.outbox.filter((m) => m.subject === 'New Request - Sam Lee').length, 2);
});

test('form reports failure when the notification to you fails, but the lead is kept', async () => {
  const h = await fresh(null);
  const err = console.error; console.error = () => {};
  h.control.failNext = 1;
  assert.equal((await call(contact, { body: form })).status, 500);
  console.error = err;
  assert.equal((await h.leads()).length, 1);
});

test('bots and incomplete forms are not stored', async () => {
  const h = await fresh();
  assert.equal((await call(contact, { body: { ...form, company: 'x' } })).status, 200);
  assert.equal((await call(contact, { body: { ...form, phone: '' } })).status, 400);
  assert.equal((await call(leadApi, { method: 'GET' })).status, 405);
  assert.equal((await h.leads()).length, 0);
  assert.equal(h.outbox.length, 0);
});

test('landing page leads keep their ad click; sending twice makes one lead', async () => {
  const h = await fresh();
  const body = { name: 'Jo Park', phone: '(780) 555-0111', email: 'jo@example.test', message: 'one', gclid: 'abc123' };
  assert.equal((await call(leadApi, { body })).status, 200);
  await call(leadApi, { body: { ...body, phone: '+1 780 555 0111', message: 'two', email: '' } });
  const leads = await h.leads();
  assert.equal(leads.length, 1);
  assert.deepEqual([leads[0].source, leads[0].click_id, leads[0].click_type, leads[0].service], ['Google Ads (brush page)', 'abc123', 'gclid', 'Brush Removal']);
  assert.equal((await h.pg.query(`SELECT * FROM events WHERE kind = 'inquiry'`)).rows.length, 2);
  assert.equal(h.toCustomer().length, 1);
  at(3); await call(leadApi, { body });
  assert.equal((await h.leads()).length, 2);
});

test('auto-reply cannot be used to spam: names are cleaned and volume is capped', async () => {
  const h = await fresh();
  await call(leadApi, { body: { name: 'http://spam.test click', phone: '1', email: 'v@example.test' } });
  assert.deepEqual(h.toCustomer(), ['We got your request, there']);
  assert.ok(!h.outbox[0].text.includes('spam.test'));
  for (let i = 0; i < 40; i++) await call(leadApi, { body: { name: 'Al', phone: `7805550${200 + i}`, email: `v${i}@example.test` } });
  assert.equal(h.toCustomer().length, 30);
  assert.equal((await h.leads()).length, 41);
});

test('the auto-reply waits: the form is answered first, the reminder is already set', async () => {
  const h = await fresh(on);
  let job;
  crm.useDelay(async (j) => { job = j; });
  assert.equal((await call(contact, { body: form })).status, 200);
  assert.deepEqual(h.toCustomer(), []);
  assert.equal((await h.pg.query('SELECT * FROM tasks')).rows.length, 1);
  await job();
  assert.equal(h.toCustomer().length, 1);
  await job();
  assert.equal(h.toCustomer().length, 1, 'never twice');
});
