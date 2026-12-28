const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const { assert, call, time, crm, admin, fresh, newLead } = require('./setup');
const quotes = require('../api/_lib/quotes');
const page = require('../api/quote');
const upload = require('../api/upload');

const file = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', `${n}.pdf`));
const off = { digest_enabled: false }; // automatic customer emails stay switched off
const dana = { name: 'Dana Fields', email: 'dana@example.test' };
const add = (lead, name = 'quote') => quotes.addFile({ lead_id: lead.id, name: `${name}.pdf`, data: file(name) });
// What the dashboard sends back after a PDF has filled in the form.
const filled = (lead, f, extra = {}) => ({
  lead_id: lead.id, file_id: f.id, summary: f.found.summary, price: String(f.found.subtotal_cents / 100), gst: f.found.gst_cents > 0,
  ref: f.found.ref, valid_until: f.found.valid_until, notes: '', ...extra,
});
const see = (q, query = {}, headers) => call(page, { method: 'GET', query: { t: q.token, ...query }, headers });

test('pdf: reads the price, dates, number, name and summary', async () => {
  await fresh(off);
  const f = await add(await newLead(dana));
  assert.deepEqual([f.found.subtotal_cents, f.found.gst_cents, f.found.total_cents], [210050, 10503, 220553]);
  assert.deepEqual([f.found.valid_until, f.found.ref, f.found.prepared_for[0], f.found.pages], ['2027-01-27', 'TCR-2026-1228', 'Dana Fields', 2]);
  assert.match(f.found.summary, /^Removal of one dead spruce.*New sod is not included\.$/);
  assert.deepEqual([f.name, f.warnings], ['quote.pdf', []]);
});

test('pdf: emailed with its summary attached, viewed, then accepted the usual way', async () => {
  const h = await fresh(off);
  const lead = await newLead(dana);
  const f = await add(lead);
  const q = await quotes.save(filled(lead, f));
  assert.equal(q.total_cents, 220553);
  assert.equal((await see(q, { pdf: '1' })).status, 404, 'the PDF of a draft is private');

  await quotes.send(q.id, { email: true });
  const [m] = h.outbox;
  assert.deepEqual([h.outbox.length, m.to, m.attachments.length, m.attachments[0].filename, m.attachments[0].contentType], [1, 'dana@example.test', 1, 'quote.pdf', 'application/pdf']);
  assert.ok(m.attachments[0].content.equals(file('quote')), 'the very same file');
  for (const s of ['Removal of one dead spruce', 'Total: $2,205.53 (GST included)', 'Wednesday, January 27', 'attached as a PDF', `/quote/${q.token}/`]) assert.ok(m.text.includes(s), s);

  const p = await see(q);
  for (const s of ['Quote TCR-2026-1228', 'Removal of one dead spruce', `href="/quote/${q.token}/pdf/"`, '2 pages', '$2,100.50', '$105.03', 'Accept quote for $2,205.53', 'terms in the quote PDF']) assert.ok(p.body.includes(s), s);
  const doc = await see(q, { pdf: '1' });
  assert.deepEqual([doc.status, doc.headers['content-type'], doc.headers['content-disposition']], [200, 'application/pdf', 'inline; filename="quote.pdf"']);
  assert.ok(doc.body.equals(file('quote')));

  assert.equal((await call(page, { query: { t: q.token }, body: { answer: 'accept', name: 'Dana Fields' } })).status, 303);
  assert.deepEqual([(await crm.getLead(lead.id)).stage, (await crm.getLead(lead.id)).amount_cents], ['accepted', 220553]);
  assert.equal(h.outbox.at(-1).subject, 'Quote accepted: Dana Fields, $2,205.53');
  assert.ok(h.outbox.at(-1).text.includes('TCR-2026-1228'));
  assert.equal((await see(q, { pdf: '1' })).status, 200, 'still there after accepting');
});

test('pdf: the wrong customer or the wrong price has to be checked before it goes out', async () => {
  const h = await fresh(off);
  const lead = await newLead({ name: 'Lee Park', email: 'lee@example.test' });
  const f = await add(lead);
  assert.match(f.warnings.join(), /made out to Dana Fields, but this lead is Lee Park/);
  const q = await quotes.save(filled(lead, f, { price: '1999' }));
  await assert.rejects(quotes.send(q.id, { email: true }), /Check this first.*Dana Fields.*says \$2,205\.53, but the customer would be accepting \$2,098\.95/);
  assert.deepEqual([h.outbox.length, (await quotes.get(q.id)).status], [0, 'draft']);
  await quotes.send(q.id, { email: true, checked: true });
  assert.equal(h.outbox.length, 1);
  const same = await newLead({ name: 'Mrs. D. FIELDS', email: 'd@example.test', phone: '780-555-0199' });
  assert.deepEqual((await add(same)).warnings, [], 'a shared last name is close enough');
});

test('pdf: says so when it cannot be sure, and refuses files that are no use', async () => {
  await fresh(off);
  const lead = await newLead(dana);
  const two = await add(lead, 'options');
  assert.match(two.warnings.join(), /more than one total \(\$1,200\.00, \$1,650\.00\).*GST is extra/);
  const scan = await add(lead, 'scan');
  assert.deepEqual([scan.found.total_cents, scan.found.summary], [null, '']);
  assert.match(scan.warnings.join(), /couldn't find a total/);
  await assert.rejects(add(lead, 'locked'), /password/);
  const bad = (data, m) => assert.rejects(quotes.addFile({ lead_id: lead.id, name: 'x.pdf', data }), m);
  await bad(Buffer.from('<html>hello'), /isn't a PDF/);
  await bad(Buffer.alloc(0), /empty/);
  await bad(Buffer.concat([file('scan'), Buffer.alloc(4 * 1024 * 1024)]), /over 4 MB/);
  const err = console.error; console.error = () => {};
  const broken = await quotes.addFile({ lead_id: lead.id, name: '../../evil"\r\n.pdf', data: Buffer.from('%PDF-1.4 rubbish') });
  console.error = err;
  assert.ok(broken.found.total_cents == null && /couldn't find a total/.test(broken.warnings.join()));
  assert.ok(!/["\r\n/\\]/.test(broken.name), broken.name);
  await assert.rejects(quotes.save(filled(lead, scan, { price: '500', valid_until: '2027-02-01' })), /summary/);
  const q = await quotes.save(filled(lead, scan, { price: '500', gst: true, summary: 'Old patio', valid_until: '2027-02-01' }));
  assert.equal(q.total_cents, 52500);
});

test('pdf: new versions, swapping back to typed lines, and clean-up', async () => {
  const h = await fresh(off);
  const lead = await newLead(dana);
  const other = await newLead({ name: 'Lee Park', email: 'lee@example.test', phone: '780-555-0111' });
  const f = await add(lead);
  await assert.rejects(quotes.save(filled(other, f)), /no longer here/, "one customer's PDF can't go on another's quote");
  const q = await quotes.save(filled(lead, f));
  await quotes.send(q.id, { email: false });
  const v2 = await quotes.revise(q.id);
  assert.deepEqual([v2.file_id, v2.ref, v2.file.name], [f.id, 'TCR-2026-1228', 'quote.pdf']);
  const typed = await quotes.save({ id: v2.id, lead_id: lead.id, items: [{ description: 'Tree only', amount: '900' }], valid_until: '2027-02-01' });
  assert.deepEqual([typed.file_id, typed.file, typed.ref, quotes.number(typed)], [null, null, '', '#1002']);

  const loose = await add(lead);
  time.setNow(new Date(time.now().getTime() + 2 * 86400000));
  await add(lead);
  const ids = (await h.pg.query('SELECT id FROM quote_files ORDER BY id')).rows.map((r) => r.id);
  assert.ok(ids.includes(f.id) && !ids.includes(loose.id), 'only unused PDFs are cleared out');
});

test('pdf: uploading needs a signed-in owner', async () => {
  const h = await fresh(off);
  const lead = await newLead(dana);
  const query = { lead: String(lead.id), name: 'Backyard quote.pdf' };
  const send = (headers, body = file('quote')) => call(upload, { body, query, headers });
  assert.equal((await send({})).status, 403);
  assert.equal((await send({ 'x-tcr-admin': '1' })).status, 401);
  assert.equal((await h.pg.query('SELECT count(*)::int AS n FROM quote_files')).rows[0].n, 0);

  const act = (body, headers) => call(admin, { body, headers: { 'x-tcr-admin': '1', ...headers } });
  const { id } = (await act({ action: 'login_code' })).body;
  const cookie = (await act({ action: 'login', id, code: /code is (\d{4} \d{4})/.exec(h.outbox.at(-1).text)[1] })).headers['set-cookie'].split(';')[0];
  const me = { cookie, 'x-tcr-admin': '1' };
  const ok = await send(me);
  assert.deepEqual([ok.status, ok.body.name, ok.body.found.total_cents], [200, 'Backyard quote.pdf', 220553]);
  assert.ok(!('data' in ok.body));
  assert.equal((await send(me, Buffer.from('nope'))).status, 400);

  const saved = (await act({ action: 'quote_save', ...filled(lead, ok.body) }, me)).body;
  const view = (await act({ action: 'quote', id: saved.id }, me)).body.quote;
  assert.deepEqual([view.number, view.warnings, view.file.name], ['TCR-2026-1228', [], 'Backyard quote.pdf']);
  await act({ action: 'step_test', key: 'quote_email' }, me);
  assert.ok(h.outbox.at(-1).text.includes('attached as a PDF'));

  assert.equal((await act({ action: 'remove', id: lead.id }, me)).status, 200);
  assert.equal((await h.pg.query('SELECT count(*)::int AS n FROM quote_files')).rows[0].n, 0, 'deleting a lead deletes its PDFs');
});

test('pdf: a database from before PDFs keeps its quotes', async () => {
  const h = await fresh(off);
  const lead = await newLead(dana);
  const q = await quotes.save({ lead_id: lead.id, items: [{ description: 'Tree', amount: '700' }], valid_until: '2027-02-01' });
  await h.pg.exec(`ALTER TABLE quotes DROP COLUMN file_id, DROP COLUMN ref, DROP COLUMN summary; DROP TABLE quote_files; UPDATE settings SET value = '2' WHERE key = 'schema_version'`);
  require('../api/_lib/db').useDatabase({ query: (t, p) => h.pg.query(t, p) });
  assert.deepEqual([(await quotes.get(q.id)).total_cents, (await quotes.get(q.id)).file], [70000, null]);
  assert.ok((await add(lead)).id);
});
