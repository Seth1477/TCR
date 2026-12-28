// Shared setup for the test files. Run them all with: npm test
const assert = require('assert/strict');
const { start, call } = require('./harness');
const time = require('../api/_lib/time');
const crm = require('../api/_lib/crm');
const contact = require('../api/contact');
const leadApi = require('../api/lead');
const admin = require('../api/crm');
const cron = require('../api/cron');
const unsub = require('../api/unsubscribe');

const D0 = '2027-01-04T17:00:00Z'; // a Monday, 10am in Edmonton
const at = (days, hours = 0) => time.setNow(new Date(Date.parse(D0) + days * 86400000 + hours * 3600000));
const on = { automation_enabled: true, mailing_address: '1 Test Road, Edmonton AB', digest_enabled: false };
const form = { firstName: 'Sam', lastName: 'Lee', phone: '780-555-0100', email: 'sam@example.test', service: 'Tree Removal', city: 'Leduc', message: 'Dead spruce' };

async function fresh(settings = on) {
  const h = await start();
  at(0);
  if (settings) await crm.saveSettings(settings);
  h.toCustomer = () => h.outbox.filter((m) => m.headers).map((m) => m.subject);
  h.leads = async () => (await h.pg.query('SELECT * FROM leads ORDER BY id')).rows;
  h.day = async (n) => { at(n); await crm.runDaily(); };
  return h;
}
const newLead = async (extra = {}) => (await crm.recordLead({ name: 'Sam Lee', phone: '780-555-0100', email: 'sam@example.test', service: 'Tree Removal', ...extra })).lead;

module.exports = { assert, call, time, crm, contact, leadApi, admin, cron, unsub, at, on, form, fresh, newLead };
