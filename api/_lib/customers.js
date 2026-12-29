// A customer is every lead that shares a phone number or an email address. It is
// worked out from the leads each time, so there is no second list to keep in step:
// fix a phone number on a lead and it moves to the right customer by itself.
const db = require('./db');
const time = require('./time');
const crm = require('./crm');
const quotes = require('./quotes');

const WON = ['accepted', 'booked', 'completed'];

const keysOf = (l) => [
  l.phone_digits.length >= 7 && `p:${l.phone_digits}`,
  l.email && `e:${l.email.toLowerCase()}`,
].filter(Boolean);

// Groups leads into customers. Links carry through: if A shares a phone with B and
// B shares an email with C, all three are one customer.
function group(leads) {
  const parent = new Map(leads.map((l) => [l.id, l.id]));
  const find = (id) => { while (parent.get(id) !== id) id = parent.get(id); return id; };
  const owner = new Map();
  for (const l of leads) {
    for (const key of keysOf(l)) {
      if (owner.has(key)) parent.set(find(l.id), find(owner.get(key)));
      else owner.set(key, l.id);
    }
  }
  const groups = new Map();
  for (const l of leads) {
    const root = find(l.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(l);
  }
  return [...groups.values()];
}

const sum = (leads) => leads.reduce((t, l) => t + (l.amount_cents || 0), 0);
const distinct = (values) => [...new Set(values.filter(Boolean))];

// `leads` is one customer's leads, newest request first.
function summarize(leads, today) {
  const latest = (k) => (leads.find((l) => l[k]) || {})[k] || '';
  const won = leads.filter((l) => WON.includes(l.stage));
  const out = leads.filter((l) => l.stage === 'quoted');
  const done = leads.filter((l) => l.stage === 'completed');
  const active = leads.reduce((a, b) => (new Date(b.stage_at) > new Date(a.stage_at) ? b : a));
  return {
    id: Math.min(...leads.map((l) => l.id)), // stays the same as new jobs come in
    name: latest('name'), phone: latest('phone'), email: latest('email'), city: latest('city'), address: latest('address'),
    services: distinct(leads.map((l) => l.service)), stage: active.stage,
    jobs: leads.length, won_jobs: won.length, won_cents: sum(won), done_jobs: done.length, done_cents: sum(done),
    quoted_jobs: out.length, quoted_cents: sum(out),
    next_job: leads.filter((l) => l.stage === 'booked' && l.job_date >= today).map((l) => l.job_date).sort()[0] || null,
    first_at: leads.map((l) => l.created_at).reduce((a, b) => (new Date(b) < new Date(a) ? b : a)),
    last_at: leads.map((l) => l.last_at).reduce((a, b) => (new Date(b) > new Date(a) ? b : a)),
  };
}

async function allGroups() {
  const { rows } = await db.query(
    `SELECT id, created_at, name, phone, phone_digits, email, city, address, service, stage, stage_at, amount_cents, job_date::text AS job_date,
       GREATEST(inquiry_at, stage_at, (SELECT max(e.at) FROM events e WHERE e.lead_id = leads.id)) AS last_at
     FROM leads ORDER BY inquiry_at DESC, id DESC`);
  return group(rows);
}

async function list() {
  const today = time.today();
  return (await allGroups()).map((g) => summarize(g, today)).sort((a, b) => new Date(b.last_at) - new Date(a.last_at));
}

const jobsFor = async (leadId) => (await allGroups()).find((g) => g.some((l) => l.id === leadId)) || [];

// `id` can be any of the customer's leads, so a link keeps working after a delete or a merge.
async function get(id) {
  const lead = await crm.getLead(id);
  const mine = await jobsFor(lead.id);
  const ids = mine.map((l) => l.id);
  const q = (sql) => db.query(sql, [ids]).then((r) => r.rows);
  const [leads, events, messages, tasks] = await Promise.all([
    q(`SELECT ${crm.LEAD} FROM leads WHERE id = ANY($1::int[]) ORDER BY inquiry_at DESC, id DESC`),
    q(`SELECT id, lead_id, at, kind, body, data FROM events WHERE lead_id = ANY($1::int[]) ORDER BY at DESC, id DESC`),
    q(`SELECT id, lead_id, status, subject, body, note, at FROM messages WHERE lead_id = ANY($1::int[]) ORDER BY at DESC, id DESC`),
    q(`SELECT id, lead_id, title, suggested_text, due_date::text AS due_date FROM tasks WHERE lead_id = ANY($1::int[]) AND done_at IS NULL ORDER BY due_date, id`),
  ]);
  const sent = [];
  for (const l of leads) for (const x of await quotes.forLead(l.id)) sent.push(quotes.view(x, l));
  return {
    customer: { ...summarize(mine, time.today()), phones: [...new Map(mine.filter((l) => l.phone).reverse().map((l) => [l.phone_digits, l.phone])).values()].reverse(), emails: distinct(mine.map((l) => l.email)), addresses: distinct(mine.filter((l) => l.address).map((l) => [l.address, l.city].filter(Boolean).join(', '))) },
    leads, events, messages, tasks, quotes: sent.sort((a, b) => b.id - a.id),
  };
}

module.exports = { list, get, jobsFor, group };
