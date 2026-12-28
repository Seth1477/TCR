const { test } = require('node:test');
const { assert, call, crm, unsub, at, on, fresh, newLead } = require('./setup');

test('follow-ups stop the moment a lead is booked, lost, paused or unsubscribed', async () => {
  for (const stop of ['booked', 'lost', 'pause', 'unsubscribe']) {
    const h = await fresh();
    const lead = await newLead();
    await crm.moveLead(lead.id, { stage: 'quoted' });
    if (stop === 'booked') await crm.moveLead(lead.id, { stage: 'booked', job_date: '2027-02-20', notify: false });
    if (stop === 'lost') await crm.moveLead(lead.id, { stage: 'lost' });
    if (stop === 'pause') await crm.updateLead(lead.id, { automation_on: false });
    if (stop === 'unsubscribe') {
      assert.equal((await call(unsub, { method: 'GET', query: { t: lead.public_token } })).status, 200);
      assert.equal((await crm.getLead(lead.id)).opted_out_at, null, 'opening the link must not unsubscribe');
      assert.equal((await call(unsub, { query: { t: lead.public_token } })).status, 200);
      assert.equal((await call(unsub, { query: { t: 'nope' } })).status, 404);
    }
    for (let d = 1; d <= 25; d++) await h.day(d);
    assert.deepEqual(h.toCustomer(), [], stop);
    if (stop === 'unsubscribe') { const again = await newLead({ phone: '5' }); assert.ok(again.opted_out_at); }
  }
});

test('booking: confirmation, reminder the day before, and a new one if the date moves', async () => {
  const h = await fresh();
  const lead = await newLead();
  await assert.rejects(crm.moveLead(lead.id, { stage: 'booked' }), /job date/);
  await assert.rejects(crm.moveLead(lead.id, { stage: 'booked', job_date: '2026-12-01' }), /past/);
  await crm.moveLead(lead.id, { stage: 'booked', job_date: '2027-01-08' });
  assert.deepEqual(h.toCustomer(), [`You're booked for Friday, January 8`]);
  assert.ok(!h.outbox[0].text.includes('Arrival'), 'no arrival line without an arrival window');
  await crm.moveLead(lead.id, { job_date: '2027-01-12', job_window: '8 to 10 am' });
  assert.ok(h.outbox[1].text.includes('Arrival: 8 to 10 am'));
  for (let d = 1; d <= 10; d++) await h.day(d);
  assert.deepEqual(h.toCustomer().slice(1), [`You're booked for Tuesday, January 12`, 'Reminder: TCR is coming Tuesday, January 12']);
  await crm.moveLead(lead.id, { stage: 'completed' });
  await h.day(11);
  assert.equal(h.toCustomer().at(-1), 'Thanks from TCR');
  assert.ok(!h.outbox.at(-1).text.includes('Google review'), 'review line is left out until the link is set');
});

test('same day twice, and two runs at once, never email twice', async () => {
  const h = await fresh();
  const lead = await newLead();
  await crm.moveLead(lead.id, { stage: 'quoted' });
  at(2);
  await Promise.all([crm.runDaily(), crm.runDaily(), crm.runDaily()]);
  await crm.runDaily();
  assert.equal(h.toCustomer().length, 1);
});

test('a failed email is retried on later days, at most three tries', async () => {
  const h = await fresh();
  const lead = await newLead();
  await crm.moveLead(lead.id, { stage: 'quoted' });
  const err = console.error; console.error = () => {};
  h.control.failNext = 1; await h.day(2);
  assert.equal(h.toCustomer().length, 0);
  await h.day(3);
  assert.deepEqual(h.toCustomer(), ['Any questions about your quote?']);
  h.control.failNext = 99;
  for (const d of [9, 10, 11, 12]) await h.day(d);
  console.error = err;
  assert.equal(h.control.failNext, 96, 'three tries, then it gives up');
});
