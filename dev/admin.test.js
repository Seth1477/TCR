const { test } = require('node:test');
const { assert, call, crm, admin, cron, at, on, fresh, newLead } = require('./setup');

test('daily run: daytime only, honours the secret, one summary a day', async () => {
  const h = await fresh({ ...on, digest_enabled: true });
  await newLead().then((l) => crm.runSteps(l, { immediate: true }));
  const n = h.outbox.length;
  at(1, 10); assert.match((await call(cron, { method: 'GET' })).body.skipped, /daytime/);
  at(1);
  process.env.CRON_SECRET = 's3';
  assert.equal((await call(cron, { method: 'GET' })).status, 401);
  assert.equal((await call(cron, { method: 'GET', headers: { authorization: 'Bearer s3' } })).status, 200);
  delete process.env.CRON_SECRET;
  await call(cron, { method: 'GET' });
  const digests = h.outbox.slice(n);
  assert.equal(digests.length, 1);
  assert.equal(digests[0].to, 'owner@example.test');
  assert.ok(digests[0].text.includes('Call Sam Lee about their tree removal request (780-555-0100), overdue'));
});

test('admin: locked without a code, codes expire and run out of tries', async () => {
  const h = await fresh(null);
  await newLead();
  const post = (body, headers = {}) => call(admin, { body, headers: { 'x-tcr-admin': '1', ...headers } });
  assert.equal((await post({ action: 'leads' })).status, 401);
  assert.equal((await post({ action: 'export' }, { cookie: 'tcr_admin=guess' })).status, 401);
  assert.equal((await call(admin, { body: { action: 'leads' } })).status, 403);

  const codeFor = async () => { const { body } = await post({ action: 'login_code' }); return { id: body.id, code: /code is (\d{4} \d{4})/.exec(h.outbox.at(-1).text)[1] }; };
  let c = await codeFor();
  assert.equal(h.outbox.at(-1).to, 'owner@example.test');
  for (let i = 0; i < 5; i++) assert.equal((await post({ action: 'login', id: c.id, code: '00000000' })).status, 401);
  assert.equal((await post({ action: 'login', ...c })).status, 401, 'right code after five wrong tries');
  c = await codeFor(); at(0, 1);
  assert.equal((await post({ action: 'login', ...c })).status, 401, 'expired');
  c = await codeFor();
  const ok = await post({ action: 'login', ...c });
  assert.equal(ok.status, 200);
  assert.match(ok.headers['set-cookie'], /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await post({ action: 'login', ...c })).status, 401, 'code works once');
  const cookie = ok.headers['set-cookie'].split(';')[0];
  const mine = (body) => post(body, { cookie });

  const { body } = await mine({ action: 'leads' });
  assert.equal(body.leads.length, 1);
  assert.ok(!('public_token' in body.leads[0]));
  assert.equal((await mine({ action: 'constructor' })).status, 400);
  const made = await mine({ action: 'create', name: '=cmd()', phone: '780 555 0199', source: 'Phone call' });
  assert.ok((await mine({ action: 'export' })).body.csv.includes(`"'=cmd()"`));
  await mine({ action: 'note', id: made.body.id, body: 'Gate code 12' });
  await mine({ action: 'task_add', id: made.body.id, title: 'Send photos', due_date: '2027-01-04' });
  const o = (await mine({ action: 'overview' })).body;
  assert.ok(o.tasks.some((t) => t.title === 'Send photos'));
  for (const t of o.tasks) await mine({ action: 'task_done', id: t.id });
  assert.equal((await mine({ action: 'overview' })).body.tasks.length, 0);
  const one = (await mine({ action: 'lead', id: made.body.id })).body;
  assert.ok(one.events.some((e) => e.body === 'Gate code 12'));
  assert.equal((await mine({ action: 'update', id: made.body.id, fields: { amount: 'lots' } })).status, 400);
  assert.equal((await mine({ action: 'settings_save', patch: { step: { key: 'quoted_1', days: 3, subject: 'Hi', body: 'Yo {first_name}' } } })).body.steps.find((s) => s.key === 'quoted_1').days, 3);
  assert.equal((await mine({ action: 'settings_save', patch: { step: { key: 'quoted_1', days: 0, subject: 'Hi', body: 'Yo' } } })).status, 400);
  await mine({ action: 'step_test', key: 'completed_thanks' });
  assert.match(h.outbox.at(-1).subject, /^\[Test\]/);
  assert.equal(h.outbox.at(-1).to, 'owner@example.test');
  await mine({ action: 'remove', id: made.body.id });
  assert.equal((await h.leads()).length, 1);
  await mine({ action: 'logout' });
  assert.equal((await mine({ action: 'leads' })).status, 401);
});
