const { test } = require('node:test');
const { assert, call, crm, admin, at, fresh, newLead } = require('./setup');

async function signedIn(h) {
  const post = (body, headers = {}) => call(admin, { body, headers: { 'x-tcr-admin': '1', ...headers } });
  const { body } = await post({ action: 'login_code' });
  const ok = await post({ action: 'login', id: body.id, code: /code is (\d{4} \d{4})/.exec(h.outbox.at(-1).text)[1] });
  const cookie = ok.headers['set-cookie'].split(';')[0];
  return { post, mine: (b) => post(b, { cookie }) };
}

test('customers: grouped by phone or email, with the right totals', async () => {
  const h = await fresh();
  const { post, mine } = await signedIn(h);
  const add = async (days, extra, moves = []) => { at(days); const l = await newLead(extra); for (const m of moves) await crm.moveLead(l.id, { notify: false, ...m }); return l.id; };
  const a = await add(0, { name: 'Pat Roy', phone: '780-555-0111', email: 'pat@example.test', address: '1 Elm St', city: 'Leduc' }, [{ stage: 'completed', amount: '1000' }]);
  const b = await add(2, { name: 'Pat Roy', phone: '+1 (780) 555-0111', email: '', service: 'Brush Removal' }, [{ stage: 'booked', job_date: '2027-01-10', amount: '500.50' }]);
  const c = await add(4, { name: 'P. Roy', phone: '587-555-0122', email: 'PAT@example.test' }, [{ stage: 'quoted', amount: '750' }]);
  const d = await add(5, { name: 'Pat Roy', phone: '', email: '' });
  const e = await add(5, { name: 'Another', phone: '', email: '' }, [{ stage: 'lost', amount: '99' }]);

  assert.equal((await post({ action: 'customers' })).status, 401);
  const { customers } = (await mine({ action: 'customers' })).body;
  assert.deepEqual(customers.map((x) => [x.id, x.jobs]).sort((x, y) => x[0] - y[0]), [[a, 3], [d, 1], [e, 1]], 'a shared name alone is not a match');
  const pat = customers.find((x) => x.id === a);
  assert.deepEqual([pat.won_cents, pat.won_jobs, pat.done_cents, pat.quoted_cents, pat.quoted_jobs], [150050, 2, 100000, 75000, 1]);
  assert.deepEqual([pat.name, pat.phone, pat.city, pat.address, pat.next_job, pat.stage], ['P. Roy', '587-555-0122', 'Leduc', '1 Elm St', '2027-01-10', 'quoted']);
  assert.equal(customers.find((x) => x.id === e).won_cents, 0, 'lost work is not counted');

  // Any of their jobs opens the same page.
  await mine({ action: 'note', id: b, body: 'Gate code 12' });
  for (const id of [a, b, c]) {
    const one = (await mine({ action: 'customer', id })).body;
    assert.equal(one.customer.id, a);
    assert.deepEqual(one.leads.map((l) => l.id), [c, b, a]);
    assert.deepEqual(one.customer.phones, ['587-555-0122', '+1 (780) 555-0111'], 'one number typed two ways is listed once');
    assert.ok(one.events.some((x) => x.body === 'Gate code 12' && x.lead_id === b));
    assert.ok(!JSON.stringify(one.leads).includes('public_token'));
  }
  assert.equal((await mine({ action: 'lead', id: b })).body.customer_jobs, 3);

  // Fixing a phone number moves the job to the right customer.
  await mine({ action: 'update', id: d, fields: { phone: '5875550122' } });
  assert.equal((await mine({ action: 'customer', id: d })).body.leads.length, 4);
  await mine({ action: 'remove', id: a });
  assert.equal((await mine({ action: 'customer', id: a })).status, 400);
  assert.equal((await mine({ action: 'customer', id: c })).status, 200);
});

test('today: finished work is part of the counts', async () => {
  const h = await fresh();
  const { mine } = await signedIn(h);
  assert.deepEqual((await mine({ action: 'customers' })).body.customers, []);
  const l = await newLead();
  await crm.moveLead(l.id, { stage: 'completed', amount: '13125', notify: false });
  assert.deepEqual((await mine({ action: 'overview' })).body.stages, [{ stage: 'completed', n: 1, cents: 1312500 }]);
});
