const { test } = require('node:test');
const { assert, call, crm, admin, at, on, fresh, newLead } = require('./setup');
const feed = require('../api/ads-feed');
const ads = require('../api/_lib/ads');

const get = (user, password) => call(feed, { method: 'GET', headers: password ? { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` } : {} });

test('sales file: locked until a login exists, lists only priced ad sales', async () => {
  await fresh(on);
  assert.equal((await get('googleads', 'guess')).status, 401);
  const login = await ads.newLogin();
  assert.equal((await get('googleads', 'guess')).status, 401);
  assert.equal((await get('someone', login.password)).status, 401);
  assert.equal((await get()).status, 401);
  const empty = (await get('googleads', login.password)).body.trim().split('\r\n');
  assert.equal(empty.length, 2, 'a file with no sales still has a row for Google to read');
  assert.match(empty[1], /^SAMPLE_ROW_NOT_A_REAL_CLICK,Closed Sale,/);
  assert.equal((await ads.status()).ready, 0);

  const ad = (n, extra) => newLead({ name: `Ad ${n}`, phone: `780555020${n}`, email: `ad${n}@example.test`, click_type: 'gclid', click_id: `click-${n}`, ...extra });
  const sold = await ad(1);
  const unpriced = await ad(2);
  const lost = await ad(3);
  const iphone = await ad(4, { click_type: 'wbraid' });
  const organic = await newLead({ name: 'Org', phone: '7805550300', email: 'org@example.test' });
  for (const l of [sold, lost, iphone, organic]) await crm.moveLead(l.id, { stage: 'accepted', amount: '1850', notify: false });
  await crm.moveLead(unpriced.id, { stage: 'accepted', notify: false });
  const when = (await crm.getLead(sold.id)).won_at;

  at(1);
  await crm.moveLead(sold.id, { stage: 'completed', notify: false });
  assert.deepEqual((await crm.getLead(sold.id)).won_at, when, 'finishing the job keeps the sale date');
  await crm.moveLead(lost.id, { stage: 'lost' });
  assert.equal((await crm.getLead(lost.id)).won_at, null);

  const out = await get('googleads', login.password);
  assert.equal(out.status, 200);
  assert.deepEqual(out.body.trim().split('\r\n'), [
    'Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency',
    `click-1,Closed Sale,${ads.stamp(when)},1850.00,CAD`,
  ]);
  assert.deepEqual((await ads.unpriced()).map((u) => u.id), [unpriced.id]);
  assert.equal((await ads.status()).ready, 1);
  assert.ok((await ads.status()).last_fetch);
  await assert.rejects(crm.moveLead(sold.id, { stage: 'completed', won_date: '2099-01-01' }), /future/);
});

test('sales file times are Edmonton time with the offset', () => {
  assert.equal(ads.stamp('2027-01-04T20:05:00Z'), '2027-01-04T13:05:00-07:00');
  assert.equal(ads.stamp('2027-07-04T20:05:00Z'), '2027-07-04T14:05:00-06:00');
});
