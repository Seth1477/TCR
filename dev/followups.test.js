const { test } = require('node:test');
const { assert, crm, at, on, fresh, newLead } = require('./setup');

test('quote follow-ups: five touches on the right days, then gone quiet, then two check-ins', async () => {
  const h = await fresh();
  const lead = await newLead();
  await crm.moveLead(lead.id, { stage: 'quoted', amount: '$1,850.50' });
  assert.equal((await crm.getLead(lead.id)).amount_cents, 185050);
  const log = [];
  for (let d = 1; d <= 175; d++) {
    const mails = h.outbox.length;
    const { rows: before } = await h.pg.query('SELECT id FROM tasks');
    await h.day(d);
    for (const m of h.outbox.slice(mails)) log.push(`${d} email ${m.subject}`);
    const { rows: after } = await h.pg.query('SELECT id, title FROM tasks ORDER BY id');
    for (const t of after.slice(before.length)) log.push(`${d} task ${t.title}`);
  }
  assert.deepEqual(log, [
    '2 email Any questions about your quote?',
    '5 task Call Sam Lee about their quote',
    '9 email Want us to save you a spot?',
    '14 task Text Sam Lee about their quote',
    '21 email Should we close out your quote?',
    '58 email Is your tree removal project still on the list?',
    '118 email TCR: brush, trees or concrete to clear out?',
  ]);
  assert.equal((await crm.getLead(lead.id)).stage, 'quiet');
});

test('switching emails on late does not blast old leads', async () => {
  const h = await fresh(null);
  const lead = await newLead();
  await crm.moveLead(lead.id, { stage: 'quoted' });
  at(12); await crm.saveSettings(on);
  await h.day(12);
  assert.equal(h.toCustomer().length, 1); // day 9 step is 3 days late, day 2 is dropped
  await h.day(13); await h.day(14);
  assert.equal(h.toCustomer().length, 1);
});

test('nothing goes out more than six months after they asked', async () => {
  const h = await fresh();
  const lead = await newLead();
  at(170); await crm.moveLead(lead.id, { stage: 'quiet' });
  for (let d = 171; d <= 270; d++) await h.day(d);
  assert.deepEqual(h.toCustomer(), []);
});
