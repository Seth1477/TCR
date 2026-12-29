'use strict';
// Lead data comes from a public form, so it is only ever added to the page as
// text (never as HTML).
const app = document.getElementById('app');
const state = { meta: null, stage: 'new', search: '', who: 'all', sort: 'recent', findWho: '' };

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) if (kid != null && kid !== false && kid !== '') el.append(kid);
  if (tag === 'select' && props && props.value != null) el.value = props.value;
  return el;
}

class SignInNeeded extends Error {}
async function api(action, data) {
  let res;
  try {
    res = await fetch('/api/crm/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TCR-Admin': '1' }, body: JSON.stringify({ ...data, action }) });
  } catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const out = await res.json().catch(() => ({ error: 'Something went wrong. Try again in a minute.' }));
  if (out.setup) { showSetup(); throw new SignInNeeded(); }
  if (out.signin) { showSignIn(); throw new SignInNeeded(); }
  if (!res.ok) throw new Error(out.error || 'Something went wrong.');
  return out;
}

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, 4000);
}
// Runs a click or submit: blocks double taps, and says what went wrong.
const act = (fn, errEl) => async (e) => {
  if (e) e.preventDefault();
  const btn = e && (e.submitter || e.currentTarget);
  if (btn && 'disabled' in btn) btn.disabled = true;
  if (errEl) errEl.textContent = '';
  try { await fn(e); } catch (err) {
    if (!(err instanceof SignInNeeded)) { if (errEl) errEl.textContent = err.message; else toast(err.message); }
  } finally { if (btn && 'disabled' in btn) btn.disabled = false; }
};

// ------------------------------------------------------------ formatting
const money = (cents) => (cents / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const day = (ymd) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
const when = (iso) => new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' });
const ago = (iso) => { const d = Math.floor((Date.now() - new Date(iso)) / 86400000); return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
const stageLabel = (k) => state.meta.stages.find((s) => s.key === k).label;
const nameOf = (l) => l.name || l.phone || l.email || 'No name';
const ymd = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
const tel = (p) => { const d = p.replace(/\D/g, ''); return `+${d.length === 10 ? '1' : ''}${d}`; };
const data = (form) => Object.fromEntries(new FormData(form).entries());

const callBtn = (phone) => phone && h('a', { class: 'btn', href: `tel:${tel(phone)}` }, 'Call');
const textBtn = (phone, text) => phone && h('a', { class: 'btn btn--plain', href: `sms:${tel(phone)}?&body=${encodeURIComponent(text || '')}` }, 'Text');

const field = (label, name, value, props = {}, hint) => h('label', { class: 'f' }, label, hint && h('small', {}, hint),
  props.rows ? h('textarea', { name, ...props, value: value || '' }) : h('input', { name, value: value || '', ...props }));
const choose = (label, name, value, options) => {
  const list = options.map((o) => (Array.isArray(o) ? o : [o, o]));
  if (value && !list.some(([v]) => v === value)) list.push([value, value]);
  return h('label', { class: 'f' }, label, h('select', { name, value: value || '' }, list.map(([v, t]) => h('option', { value: v }, t))));
};
const check = (label, name, on, hint, props = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: on, ...props }), h('span', {}, label, hint && h('small', {}, hint)));
const serviceOptions = () => [['', 'Not specified'], ...state.meta.services];

// ------------------------------------------------------------ sign in
const gate = (...kids) => app.replaceChildren(h('div', { class: 'gate card' }, h('img', { src: '/images/logo.png', alt: 'TCR Tree, Brush & Concrete Removal' }), kids));

function showSetup() {
  gate(h('h1', {}, 'One step left'),
    h('p', {}, 'The lead system is installed, but no database is connected yet.'),
    h('ol', {}, h('li', {}, 'In Vercel, open the tcr-removal project and go to Storage.'), h('li', {}, 'Create a Neon Postgres database and connect it to the project.'), h('li', {}, 'Redeploy the project, then reload this page.')),
    h('p', { class: 'muted' }, 'Until then the website forms email you exactly as they always have.'));
}

function showSignIn() {
  const err = h('p', { class: 'err' });
  gate(h('h1', {}, 'TCR leads'), h('p', {}, "We'll email a sign-in code to the TCR inbox."), err,
    h('button', { class: 'btn', onclick: act(async () => { const { id } = await api('login_code'); showCode(id); }, err) }, 'Email me a code'));
}

function showCode(id) {
  const err = h('p', { class: 'err' });
  gate(h('h1', {}, 'Enter your code'), h('p', {}, 'Check the TCR inbox for an 8-digit code. It works for 10 minutes.'), err,
    h('form', { onsubmit: act(async (e) => { await api('login', { id, code: data(e.target).code }); await start(); }, err) },
      field('Code', 'code', '', { inputmode: 'numeric', autocomplete: 'one-time-code', required: true, maxlength: 12, autofocus: true }),
      h('div', { class: 'row' }, h('button', { class: 'btn' }, 'Sign in'), h('button', { class: 'link', type: 'button', onclick: showSignIn }, 'Send a new code'))));
}

// ------------------------------------------------------------ frame
function frame(tab, ...kids) {
  const link = (key, label) => h('a', { href: `#${key}`, 'aria-current': tab === key && 'page' }, label);
  app.replaceChildren(
    h('header', { class: 'bar' }, h('div', { class: 'bar__in' },
      h('a', { class: 'bar__name', href: '#today' }, 'TCR Leads'),
      h('nav', { class: 'tabs', 'aria-label': 'Sections' }, link('today', 'Today'), link('leads', 'Leads'), link('customers', 'Customers'), link('messages', 'Messages'), link('settings', 'Settings')),
      h('button', { class: 'btn btn--light', onclick: () => addLead() }, 'Add lead'))),
    h('main', {}, kids));
}

const emailsOff = () => h('div', { class: 'note' }, h('span', {}, 'Automatic customer emails are off. Leads are being saved, but nobody is getting a reply or follow-up from the system.'), h('a', { href: '#settings' }, 'Turn them on'));

// ------------------------------------------------------------ today
async function today(quiet) {
  const o = await api('overview');
  if (quiet && !canRefresh('today')) return;
  const at = (k) => o.stages.find((s) => s.stage === k) || { n: 0, cents: 0 };
  const toStage = (key) => ({ href: '#leads', onclick: () => { state.stage = key; state.search = ''; } });
  const count = (key, label) => h('a', toStage(key), h('b', {}, String(at(key).n)), label, at(key).cents ? h('span', { class: 'muted' }, ` · ${money(at(key).cents)}`) : null);
  const ended = ['quiet', 'lost'].filter((k) => at(k).n);
  frame('today',
    h('div', { class: 'head' }, h('h1', {}, new Date(`${o.today}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' }))),
    !o.automation_enabled && emailsOff(),
    o.unpriced.length > 0 && h('div', { class: 'note' }, h('span', {}, `Add the price so Google Ads hears about ${o.unpriced.length === 1 ? 'this sale' : 'these sales'}: `, o.unpriced.slice(0, 5).map((u, i) => [i ? ', ' : '', h('a', { href: `#lead/${u.id}` }, nameOf(u))]))),
    o.failed.length > 0 && h('div', { class: 'note note--bad' }, h('span', {}, `${o.failed.length} ${o.failed.length === 1 ? 'email' : 'emails'} didn't go out this week: `, o.failed.slice(0, 5).map((f, i) => [i ? ', ' : '', h('a', { href: `#lead/${f.lead_id}` }, nameOf(f))]))),
    h('div', { class: 'counts counts--6' }, count('new', 'New'), count('contacted', 'Contacted'), count('quoted', 'Quotes out'), count('accepted', 'Accepted'), count('booked', 'Booked'), count('completed', 'Completed')),
    ended.length > 0 && h('p', { class: 'small muted under' }, 'Not counted above: ', ended.map((k, i) => [i ? ', ' : '', h('a', toStage(k), `${at(k).n} ${stageLabel(k).toLowerCase()}`)])),
    h('section', { class: 'card' }, h('h2', {}, 'Call or text'),
      o.tasks.length ? h('ul', { class: 'list' }, o.tasks.map((t) => h('li', {},
        h('div', { class: 'list__main' }, h('a', { href: `#lead/${t.lead_id}` }, t.title),
          h('div', { class: 'small muted' }, [t.phone, t.city, stageLabel(t.stage)].filter(Boolean).join(' · '), t.due_date < o.today && [' ', h('span', { class: 'tag tag--warn' }, `Since ${day(t.due_date)}`)])),
        h('div', { class: 'row' }, callBtn(t.phone), textBtn(t.phone, t.suggested_text),
          h('button', { class: 'btn btn--plain', onclick: act(async () => { await api('task_done', { id: t.id }); toast('Marked done'); await today(); }) }, 'Done')))))
        : h('p', { class: 'muted' }, "Nobody to call right now. New leads and follow-ups show up here when they're due.")),
    h('section', { class: 'card' }, h('h2', {}, 'Jobs in the next two weeks'),
      o.jobs.length ? h('ul', { class: 'list' }, o.jobs.map((j) => h('li', {},
        h('div', { class: 'list__main' }, h('a', { href: `#lead/${j.id}` }, `${day(j.job_date)}: ${nameOf(j)}`), h('div', { class: 'small muted' }, [j.job_window, j.service, j.address, j.city].filter(Boolean).join(' · '))),
        h('div', { class: 'row' }, callBtn(j.phone)))))
        : h('p', { class: 'muted' }, 'Nothing booked yet.')));
}

// ------------------------------------------------------------ pipeline
async function leads(quiet) {
  const { leads: all } = await api('leads');
  if (quiet && !canRefresh('leads')) return;
  const board = h('div', { class: 'board' });
  const chips = h('div', { class: 'chips' });
  const draw = () => {
    const q = state.search.toLowerCase().trim();
    const qd = q.replace(/\D/g, '');
    const hit = (l) => !q || [l.name, l.email, l.city, l.address, l.service, l.message].some((v) => v.toLowerCase().includes(q)) || (qd.length > 2 && l.phone.replace(/\D/g, '').includes(qd));
    const by = Object.fromEntries(state.meta.stages.map((s) => [s.key, all.filter((l) => l.stage === s.key && hit(l))]));
    // On a phone only one stage shows at a time; jump to one that has a match.
    if (q && !by[state.stage].length) { const s = state.meta.stages.find((x) => by[x.key].length); if (s) state.stage = s.key; }
    chips.replaceChildren(...state.meta.stages.map((s) => h('button', { type: 'button', 'aria-pressed': String(state.stage === s.key), onclick: () => { state.stage = s.key; draw(); } }, `${s.label} ${by[s.key].length}`)));
    board.replaceChildren(...state.meta.stages.map((s) => h('section', { class: `col${state.stage === s.key ? ' is-on' : ''}` },
      h('h2', {}, s.label, h('span', {}, String(by[s.key].length))),
      by[s.key].length ? by[s.key].map((l) => h('a', { class: 'lead', href: `#lead/${l.id}` }, h('b', {}, nameOf(l)),
        h('span', {}, [l.service, l.city].filter(Boolean).join(', ')),
        l.amount_cents != null && h('span', { class: 'lead__money' }, money(l.amount_cents)),
        h('span', {}, s.key === 'booked' && l.job_date ? day(l.job_date) : `Since ${ago(l.stage_at)}`.replace('Since today', 'Today').replace('Since yesterday', 'Yesterday').replace(/^Since (\d+ days ago)/, '$1'))))
        : h('p', { class: 'small muted' }, q ? 'No match' : 'None'))));
  };
  draw();
  frame('leads', h('div', { class: 'head' }, h('h1', {}, 'Leads'),
    h('input', { class: 'search', type: 'search', placeholder: 'Name, phone, city…', 'aria-label': 'Search leads', value: state.search, oninput: (e) => { state.search = e.target.value; draw(); } })), chips, board);
}

// ------------------------------------------------------------ one lead
async function lead(id) {
  const d = await api('lead', { id });
  const l = d.lead;
  const reload = () => lead(id);
  const history = [
    ...d.events.map((e) => ({ at: e.at, el: eventRow(e) })),
    ...d.messages.map((m) => ({ at: m.at, el: messageRow(m) })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  const err = h('p', { class: 'err' });

  frame('leads',
    h('p', { class: 'crumbs' }, h('a', { href: '#leads' }, 'All leads'), h('a', { href: `#customer/${l.id}` }, d.customer_jobs > 1 ? `All ${d.customer_jobs} jobs for this customer` : 'Customer page')),
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, nameOf(l)), h('p', { class: 'muted' }, [l.service, l.city, `asked ${when(l.inquiry_at)}`, l.source].filter(Boolean).join(' · '))),
      h('div', { class: 'row' }, callBtn(l.phone), textBtn(l.phone), l.email && h('a', { class: 'btn btn--plain', href: `mailto:${encodeURIComponent(l.email).replace('%40', '@')}` }, 'Email'))),
    h('section', { class: 'card' }, h('h2', {}, 'Stage'),
      h('div', { class: 'stages' }, state.meta.stages.map((s) => h('button', { class: `btn${s.key === l.stage ? '' : ' btn--plain'}`, 'aria-pressed': String(s.key === l.stage), onclick: () => moveDialog(l, s.key, d.blocked, reload) }, s.label))),
      l.job_date && ['booked', 'completed'].includes(l.stage) && h('p', { style: null, class: 'pre' }, `\nJob: ${day(l.job_date)}${l.job_window ? `, ${l.job_window}` : ''}`),
      l.stage === 'lost' && l.lost_reason && h('p', { class: 'pre' }, `\nWhy: ${l.lost_reason}`),
      adsNote(l)),
    h('div', { class: 'cols' },
      h('div', {},
        quotesCard(l, d.quotes, reload),
        h('section', { class: 'card' }, h('h2', {}, 'Add a note'),
          h('form', { onsubmit: act(async (e) => { await api('note', { id, ...data(e.target) }); await reload(); }) },
            h('label', { class: 'f' }, h('textarea', { name: 'body', required: true, 'aria-label': 'Note', placeholder: 'What was said, gate codes, access, price talked about…' })), h('button', { class: 'btn' }, 'Save note'))),
        h('section', { class: 'card' }, h('h2', {}, 'History'), h('ul', { class: 'time' }, history.map((x) => x.el)))),
      h('div', {},
        h('section', { class: 'card' }, h('h2', {}, 'Coming up'),
          d.tasks.length > 0 && h('ul', { class: 'time' }, d.tasks.map((t) => h('li', {}, h('time', {}, day(t.due_date)), t.title, h('div', { class: 'row' }, t.suggested_text && l.phone && textBtn(l.phone, t.suggested_text),
            h('button', { class: 'btn btn--plain', onclick: act(async () => { await api('task_done', { id: t.id }); await reload(); }) }, 'Done'))))),
          d.upcoming.length > 0 && h('ul', { class: 'time' }, d.upcoming.map((u) => h('li', {}, h('time', {}, day(u.due)), u.label, ' ', h('span', { class: `tag${u.type === 'email' && d.blocked ? ' tag--warn' : ''}` }, u.type === 'task' ? 'Reminder for you' : d.blocked ? "Email, won't send" : 'Email')))),
          !d.tasks.length && !d.upcoming.length && h('p', { class: 'muted' }, 'Nothing scheduled.'),
          d.blocked && h('p', { class: 'small muted' }, `No automatic emails: ${d.blocked.charAt(0).toLowerCase()}${d.blocked.slice(1)}.`),
          !l.opted_out_at && l.email && h('button', { class: 'link', onclick: act(async () => { await api('update', { id, fields: { automation_on: !l.automation_on } }); await reload(); }) }, l.automation_on ? 'Pause emails for this lead' : 'Resume emails for this lead'),
          h('div', {}, h('button', { class: 'link', onclick: () => reminderDialog(l, reload) }, 'Add a reminder'))),
        h('section', { class: 'card' }, h('h2', {}, 'Details'), err,
          h('form', { onsubmit: act(async (e) => { await api('update', { id, fields: data(e.target) }); toast('Saved'); await reload(); }, err) },
            field('Name', 'name', l.name), field('Phone', 'phone', l.phone, { type: 'tel' }), field('Email', 'email', l.email, { type: 'email' }),
            choose('Service', 'service', l.service, serviceOptions()), field('City or area', 'city', l.city), field('Job address', 'address', l.address),
            field('Amount', 'amount', l.amount_cents == null ? '' : (l.amount_cents / 100).toFixed(2), { inputmode: 'decimal', placeholder: '1850' }),
            field('What they need', 'message', l.message, { rows: 4 }),
            l.won_at && field('Sale date', 'won_date', ymd(l.won_at), { type: 'date', required: true }),
            h('button', { class: 'btn' }, 'Save details'))),
        h('button', { class: 'btn btn--bad', onclick: act(async () => {
          if (!confirm(`Delete ${nameOf(l)} and all their history? This can't be undone.`)) return;
          await api('remove', { id }); toast('Lead deleted'); location.hash = '#leads';
        }) }, 'Delete lead'))));
}

// Whether Google Ads will hear about this lead. Only ad clicks can be matched.
function adsNote(l) {
  if (!l.click_id) return null;
  const say = (text) => h('p', { class: 'small muted pre' }, `\n${text}`);
  if (l.click_type !== 'gclid') return say("From a Google ad. This kind of iPhone click can't be matched to a sale.");
  if (!l.won_at) return say('From a Google ad. Move it to Accepted with the price when you win it.');
  if (!l.amount_cents) return say(`From a Google ad, sold ${day(ymd(l.won_at))}. Add the amount below so Google hears about it.`);
  return say(`From a Google ad. This ${money(l.amount_cents)} sale on ${day(ymd(l.won_at))} is in the Google Ads sales file.`);
}

// ------------------------------------------------------------ customers
const tile = (big, label) => h('div', {}, h('b', {}, big), label);
const stageTag = (k) => h('span', { class: `tag${k === 'completed' ? ' tag--good' : ['quiet', 'lost'].includes(k) ? ' tag--off' : ''}` }, stageLabel(k));
const jobs = (n) => `${n} ${n === 1 ? 'job' : 'jobs'}`;
const WHO = [['all', 'Everyone', () => true], ['hired', 'Hired us', (c) => c.won_jobs > 0], ['quoted', 'Quote out', (c) => c.quoted_jobs > 0], ['repeat', 'More than one job', (c) => c.jobs > 1]];
const SORT = { recent: ['Latest activity', (a, b) => new Date(b.last_at) - new Date(a.last_at)], value: ['Most work won', (a, b) => b.won_cents - a.won_cents], name: ['Name', (a, b) => nameOf(a).localeCompare(nameOf(b))] };

async function customers(quiet) {
  const { customers: all } = await api('customers');
  if (quiet && !canRefresh('customers')) return;
  const total = (k) => all.reduce((t, c) => t + c[k], 0);
  const chips = h('div', { class: 'chips chips--on', role: 'group', 'aria-label': 'Show' });
  const list = h('div', {});
  const cell = (label, ...kids) => h('td', { 'data-label': label }, kids);
  const draw = () => {
    const q = state.findWho.toLowerCase().trim();
    const qd = q.replace(/\D/g, '');
    const hit = (c) => !q || [c.name, c.email, c.city, c.address, ...c.services].some((v) => v.toLowerCase().includes(q)) || (qd.length > 2 && c.phone.replace(/\D/g, '').includes(qd));
    const found = all.filter(hit);
    const rows = found.filter(WHO.find(([k]) => k === state.who)[2]).sort(SORT[state.sort][1]);
    chips.replaceChildren(...WHO.map(([k, label, test]) => h('button', { type: 'button', 'aria-pressed': String(state.who === k), onclick: () => { state.who = k; draw(); } }, `${label} ${found.filter(test).length}`)));
    list.replaceChildren(rows.length ? h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ['Customer', 'Jobs', 'Now', 'Work won', 'Quotes out', 'Last activity'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, rows.map((c) => h('tr', {},
        h('td', {}, h('a', { href: `#customer/${c.id}` }, nameOf(c)), h('div', { class: 'small muted' }, [c.name && (c.phone || c.email), c.city].filter(Boolean).join(' · '))),
        cell('Jobs', String(c.jobs)), cell('Now', stageTag(c.stage), c.next_job && h('div', { class: 'small muted' }, day(c.next_job))),
        cell('Work won', c.won_cents ? money(c.won_cents) : '–'), cell('Quotes out', c.quoted_cents ? money(c.quoted_cents) : '–'),
        cell('Last activity', ago(c.last_at).replace(/^./, (x) => x.toUpperCase()))))))
      : h('p', { class: 'card muted' }, all.length ? 'Nobody matches.' : 'No customers yet. Everyone who fills in the website form or is added as a lead shows up here.'));
  };
  draw();
  frame('customers', h('div', { class: 'head' }, h('h1', {}, 'Customers'),
    h('div', { class: 'finders' }, h('input', { class: 'search', type: 'search', placeholder: 'Name, phone, city…', 'aria-label': 'Search customers', value: state.findWho, oninput: (e) => { state.findWho = e.target.value; draw(); } }),
      h('select', { 'aria-label': 'Sort by', value: state.sort, onchange: (e) => { state.sort = e.target.value; draw(); } }, Object.entries(SORT).map(([k, [label]]) => h('option', { value: k }, label))))),
  h('div', { class: 'counts counts--4' }, tile(String(all.length), all.length === 1 ? 'Customer' : 'Customers'), tile(money(total('won_cents')), 'Work won'), tile(money(total('done_cents')), 'Finished'), tile(money(total('quoted_cents')), 'Quotes out')),
  chips, list);
}

async function customer(id) {
  const d = await api('customer', { id });
  const c = d.customer;
  const many = d.leads.length > 1;
  // With several jobs, each line says which job it belongs to.
  const jobName = (l) => [l.service || 'Job', l.address || l.city].filter(Boolean).join(', ');
  const jobLink = (leadId) => many && h('div', { class: 'small' }, h('a', { href: `#lead/${leadId}` }, jobName(d.leads.find((l) => l.id === leadId))));
  const history = [...d.events.map((e) => ({ at: e.at, row: () => eventRow(e, jobLink(e.lead_id)) })), ...d.messages.map((m) => ({ at: m.at, row: () => messageRow(m, jobLink(m.lead_id)) }))]
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  const line = (label, values, link) => values.length > 0 && [h('dt', {}, label), h('dd', {}, values.map((v) => h('div', {}, link ? h('a', { href: link(v) }, v) : v)))];
  const mailto = (e) => `mailto:${encodeURIComponent(e).replace('%40', '@')}`;
  const booked = d.leads.filter((l) => l.stage === 'booked' && l.job_date).sort((a, b) => a.job_date.localeCompare(b.job_date));

  frame('customers',
    h('p', { class: 'crumbs' }, h('a', { href: '#customers' }, 'All customers')),
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, nameOf(c)), h('p', { class: 'muted' }, [c.city, `first contact ${when(c.first_at)}`].filter(Boolean).join(' · '))),
      h('div', { class: 'row' }, callBtn(c.phone), textBtn(c.phone), c.email && h('a', { class: 'btn btn--plain', href: mailto(c.email) }, 'Email'),
        h('button', { class: 'btn btn--plain', onclick: () => addLead({ name: c.name, phone: c.phone, email: c.email, city: c.city, source: 'Repeat customer' }) }, 'New job'))),
    h('div', { class: 'counts counts--4' }, tile(String(c.jobs), c.jobs === 1 ? 'Job' : 'Jobs'), tile(money(c.won_cents), `Work won (${jobs(c.won_jobs)})`), tile(money(c.done_cents), `Finished (${jobs(c.done_jobs)})`), tile(money(c.quoted_cents), `Quotes out (${jobs(c.quoted_jobs)})`)),
    h('div', { class: 'cols' },
      h('div', {},
        h('section', { class: 'card' }, h('h2', {}, 'Jobs'), h('ul', { class: 'list' }, d.leads.map((l) => h('li', {},
          h('div', { class: 'list__main' }, h('a', { href: `#lead/${l.id}` }, jobName(l)),
            h('div', { class: 'small muted' }, [`Asked ${when(l.inquiry_at)}`, l.job_date && ['booked', 'completed'].includes(l.stage) && `job date ${day(l.job_date)}`, l.stage === 'lost' && l.lost_reason].filter(Boolean).join(' · '))),
          h('div', { class: 'row' }, l.amount_cents != null && h('b', {}, money(l.amount_cents)), stageTag(l.stage)))))),
        h('section', { class: 'card' }, h('h2', {}, 'History'), h('ul', { class: 'time' }, history.map((x) => x.row())))),
      h('div', {},
        h('section', { class: 'card' }, h('h2', {}, 'Contact details'), h('dl', { class: 'facts' },
          line('Phone', c.phones, (v) => `tel:${tel(v)}`), line('Email', c.emails, mailto), line('Address', c.addresses)),
        h('p', { class: 'small muted' }, 'To change these, open a job and edit its details.')),
        h('section', { class: 'card' }, h('h2', {}, 'Coming up'),
          booked.length > 0 && h('ul', { class: 'time' }, booked.map((l) => h('li', {}, h('time', {}, day(l.job_date)), h('a', { href: `#lead/${l.id}` }, `Job: ${jobName(l)}`), l.job_window && `, ${l.job_window}`))),
          d.tasks.length > 0 && h('ul', { class: 'time' }, d.tasks.map((t) => h('li', {}, h('time', {}, day(t.due_date)), h('div', {}, t.title), h('div', { class: 'row' }, t.suggested_text && textBtn(c.phone, t.suggested_text),
            h('button', { class: 'btn btn--plain', onclick: act(async () => { await api('task_done', { id: t.id }); toast('Marked done'); await customer(id); }) }, 'Done'))))),
          !booked.length && !d.tasks.length && h('p', { class: 'muted' }, 'Nothing scheduled.')),
        h('section', { class: 'card' }, h('h2', {}, 'Quotes'),
          d.quotes.length ? h('ul', { class: 'time' }, d.quotes.map((q) => {
            const [label, cls] = q.expired ? ['Expired', 'tag--warn'] : QUOTE_TAGS[q.status];
            return h('li', {}, h('div', { class: 'quote__top' }, h('a', { href: `#lead/${q.lead_id}` }, h('b', {}, `${q.number}: ${money(q.total_cents)}`)), h('span', { class: `tag ${cls}` }, label)),
              h('div', { class: 'small muted' }, q.sent_at ? `Sent ${when(q.sent_at)}` : 'Not sent yet'),
              q.file && h('a', { class: 'small', href: `/quote/${q.link.split('/quote/')[1]}pdf/`, target: '_blank', rel: 'noopener' }, q.file.name));
          })) : h('p', { class: 'muted' }, 'No quotes yet. Open a job to send one.')))));
}

function eventRow(e, job) {
  const title = { inquiry: e.data && e.data.repeat ? 'Sent the form again' : 'First contact', note: 'Note', stage: '', task: '', quote: '' }[e.kind];
  return h('li', {}, h('time', {}, when(e.at)), job, title && h('b', {}, title), h('div', { class: 'pre' }, e.body || (e.kind === 'inquiry' ? 'No message left.' : '')));
}
function messageRow(m, job) {
  if (m.status === 'skipped') return h('li', { class: 'muted' }, h('time', {}, when(m.at)), job, `Not sent: ${m.subject}. ${m.note}.`);
  return h('li', {}, h('time', {}, when(m.at)), job, h('details', {}, h('summary', {}, `Email: ${m.subject} `, m.status !== 'sent' && h('span', { class: `tag ${m.status === 'failed' ? 'tag--bad' : ''}` }, m.status === 'failed' ? 'Failed' : 'Sending')), m.note && h('p', { class: 'small' }, m.note), h('div', { class: 'pre' }, m.body)));
}

// ------------------------------------------------------------ quotes
const QUOTE_TAGS = { draft: ['Draft', 'tag--warn'], sent: ['Waiting for an answer', ''], accepted: ['Accepted', 'tag--good'], declined: ['Declined', 'tag--bad'], withdrawn: ['Withdrawn', 'tag--off'], replaced: ['Replaced by a newer version', 'tag--off'] };
const signed = (cents) => (cents < 0 ? `-${money(-cents)}` : money(cents));

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { prompt('Copy this link:', text); }
}

// ---- quote PDFs
const MAX_PDF = 4 * 1024 * 1024;
const fileSize = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
let dropped = null; // a PDF dropped on the lead's page, on its way to the quote editor

async function uploadPdf(file, leadId) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error("That isn't a PDF. Save the quote as a PDF and try again.");
  if (file.size > MAX_PDF) throw new Error(`That PDF is ${fileSize(file.size)} and the limit is 4 MB. Ask Claude to make the photos in it smaller.`);
  let res;
  try {
    res = await fetch(`/api/upload/?${new URLSearchParams({ lead: leadId, name: file.name })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-TCR-Admin': '1' }, body: file });
  } catch { throw new Error("The PDF didn't upload. Check your connection and try again."); }
  const out = await res.json().catch(() => ({ error: "The PDF didn't upload. Try again in a minute." }));
  if (out.signin) { showSignIn(); throw new SignInNeeded(); }
  if (!res.ok) throw new Error(out.error);
  return out;
}

// A spot to drop a PDF on, or tap to pick one. Missing the box still counts:
// see the page-wide handler below.
function dropZone(title, leadId, done) {
  const label = h('b', {}, title);
  const note = h('small', { role: 'status' }, 'Drag it here, or tap to choose the file. The price and details are filled in for you.');
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', 'aria-label': title, onchange: () => { if (input.files[0]) take(input.files[0]); input.value = ''; } });
  const zone = h('label', { class: 'drop' }, input, label, note);
  let busy = false;
  const take = async (file) => {
    if (busy) return;
    busy = true;
    zone.classList.add('drop--busy');
    note.className = '';
    note.textContent = `Reading ${file.name}…`;
    try { await done(await uploadPdf(file, leadId)); } catch (e) {
      if (!(e instanceof SignInNeeded)) { note.className = 'drop__err'; note.textContent = e.message; }
    } finally { busy = false; zone.classList.remove('drop--busy'); }
  };
  zone.take = take;
  return zone;
}
const hasFile = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
const lit = (on) => document.querySelectorAll('.drop').forEach((z) => z.classList.toggle('drop--over', on));
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (hasFile(e)) { dragDepth++; lit(true); } });
addEventListener('dragleave', (e) => { if (hasFile(e) && --dragDepth <= 0) { dragDepth = 0; lit(false); } });
addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!hasFile(e)) return;
  e.preventDefault(); // otherwise the browser leaves the page to open the file
  dragDepth = 0; lit(false);
  const zone = document.querySelector('.drop');
  if (!zone || document.querySelector('dialog[open]')) return;
  if (e.dataTransfer.files.length > 1) return toast('Drop one PDF at a time.');
  zone.take(e.dataTransfer.files[0]);
});

function quotesCard(l, quotes, reload) {
  const btn = (label, fn, cls = 'btn btn--plain') => h('button', { class: cls, onclick: act(fn) }, label);
  const open = (q, label) => h('a', { class: 'btn btn--plain', href: `/quote/${q.link.split('/quote/')[1]}`, target: '_blank', rel: 'noopener' }, label);
  const row = (q) => {
    const [label, cls] = q.expired ? ['Expired', 'tag--warn'] : QUOTE_TAGS[q.status];
    const live = q.status === 'sent' && !q.expired;
    const facts = [
      q.sent_at ? `Sent ${when(q.sent_at)}` : 'Not sent yet',
      live && (q.opened_at ? `link opened ${when(q.opened_at)}` : 'link not opened yet'),
      ['draft', 'sent'].includes(q.status) && `good until ${day(q.valid_until)}`,
      q.answered_at && `answered ${when(q.answered_at)}`,
    ].filter(Boolean).join(', ');
    return h('li', {}, h('div', { class: 'quote__top' }, h('b', {}, `${q.number}: ${money(q.total_cents)}`), h('span', { class: `tag ${cls}` }, label)),
      h('div', { class: 'small muted' }, facts),
      q.file && h('div', { class: 'small' }, h('a', { href: `/quote/${q.link.split('/quote/')[1]}pdf/`, target: '_blank', rel: 'noopener' }, q.file.name)),
      q.answer_note && h('p', { class: 'pre' }, `${q.status === 'accepted' ? 'Days that work: ' : 'They said: '}${q.answer_note}`),
      h('div', { class: 'row quote__acts' },
        q.status === 'draft' && [h('a', { class: 'btn', href: `#quote/${q.id}` }, 'Finish and send'), btn('Delete', async () => { if (confirm('Delete this draft?')) { await api('quote_delete', { id: q.id }); await reload(); } }, 'btn btn--bad')],
        live && [btn('Copy link', () => copy(q.link, 'Link copied')), textBtn(l.phone, q.text), btn('They said yes', () => acceptDialog(q, reload))],
        q.status !== 'draft' && [
          ['sent', 'accepted', 'declined'].includes(q.status) && open(q, 'View'),
          q.status !== 'replaced' && btn('New version', async () => { const { id } = await api('quote_revise', { id: q.id }); location.hash = `#quote/${id}`; }),
        ],
        q.status === 'sent' && btn('Withdraw', async () => { if (confirm(`Withdraw quote ${q.number}? The customer's link will stop working.`)) { await api('quote_withdraw', { id: q.id }); toast('Quote withdrawn'); await reload(); } }, 'btn btn--bad')));
  };
  return h('section', { class: 'card' },
    h('div', { class: 'head' }, h('h2', {}, 'Quotes'), h('a', { class: 'btn btn--plain', href: `#newquote/${l.id}` }, 'Type a quote instead')),
    dropZone('Drop a quote PDF here', l.id, (file) => { dropped = { lead: l.id, file }; location.hash = `#newquote/${l.id}`; }),
    quotes.length > 0 && h('ul', { class: 'time' }, quotes.map(row)));
}

const acceptDialog = (q, done) => dialog(`Mark ${q.number} as accepted`, 'Mark accepted', [h('p', { class: 'muted' }, 'Use this when they say yes by phone, text or in person.'), h('p', {}, '\u00a0'), field('Days that work for them', 'note', '', {}, 'Optional.')],
  async (form) => { await api('quote_accepted', { id: q.id, ...data(form) }); toast('Quote accepted'); await done(); });

async function quoteEditor(id, leadId) {
  const d = await api('quote', id ? { id } : { lead_id: leadId });
  const l = d.lead;
  if (d.quote && d.quote.status !== 'draft') { location.replace(`#lead/${l.id}`); return; }
  const q = d.quote || { ...d.defaults, items: [{ description: '', amount_cents: null }] };
  const err = h('p', { class: 'err', role: 'alert' });
  const lines = h('div', {});
  let pdf = q.file ? { id: q.file_id, ...q.file } : null;
  const totals = h('dl', { class: 'sums', 'aria-live': 'polite' });
  const cents = (v) => { const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : 0; };

  const addLine = (item, focus) => {
    const row = h('div', { class: 'qline' },
      h('textarea', { rows: 2, maxlength: 400, 'aria-label': 'Description', placeholder: 'Remove dead spruce beside garage, haul away', value: item.description }),
      h('input', { inputmode: 'decimal', 'aria-label': 'Price', placeholder: '0.00', value: item.amount_cents == null ? '' : (item.amount_cents / 100).toFixed(2), oninput: sum }),
      h('button', { class: 'btn btn--plain', type: 'button', 'aria-label': 'Remove this line', onclick: () => { row.remove(); if (!lines.children.length) addLine({ description: '' }); sum(); } }, 'Remove'));
    lines.append(row);
    if (focus) row.firstChild.focus();
  };
  const read = (form) => ({
    id, lead_id: l.id, ...(pdf && { file_id: pdf.id, summary: form.elements.summary.value, price: form.elements.price.value, ref: form.elements.ref.value }), gst: form.elements.gst.checked, valid_until: form.elements.valid_until.value, notes: form.elements.notes.value,
    items: [...lines.children].map((r) => ({ description: r.querySelector('textarea').value, amount: r.querySelector('input').value })),
  });
  function sum() {
    const subtotal = pdf ? cents(form.elements.price.value) : [...lines.children].reduce((t, r) => t + cents(r.querySelector('input').value), 0);
    const f = pdf && pdf.found;
    // Same rule as the server: the price on the PDF brings its own GST, to the cent.
    const same = f && f.total_cents != null && subtotal === f.subtotal_cents && form.elements.gst.checked === f.gst_cents > 0;
    const gst = same ? f.gst_cents : form.elements.gst.checked ? Math.round(subtotal * 0.05) : 0;
    const off = f && f.total_cents != null && subtotal + gst !== f.total_cents;
    match.textContent = off ? `The PDF says ${money(f.total_cents)}.` : f && f.total_cents != null ? 'Matches the PDF.' : '';
    match.className = off ? 'err' : 'small muted';
    totals.replaceChildren(...[gst && ['Subtotal', subtotal], gst && ['GST (5%)', gst], ['Total', subtotal + gst]].filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, signed(v))]));
  }
  const save = async () => {
    const out = await api('quote_save', read(form));
    if (!id) { id = out.id; history.replaceState(null, '', `#quote/${id}`); }
  };
  // A new tab has to open during the tap itself or phones block it, so it opens
  // blank and is pointed at the preview once the draft is saved. If the browser
  // blocks new tabs altogether, the preview opens in this one.
  const preview = act(async () => {
    const tab = window.open('', '_blank');
    try { await save(); const { quote } = await api('quote', { id }); const url = `/quote/${quote.link.split('/quote/')[1]}`; if (tab) { tab.opener = null; tab.location = url; } else location.assign(url); } catch (e) { if (tab) tab.close(); throw e; }
  }, err);

  const match = h('p', { class: 'small muted' });
  const attached = h('section', { class: 'card' });
  const byHand = h('div', {}, h('h2', {}, 'Work and price'), lines,
    h('button', { class: 'btn btn--plain', type: 'button', onclick: () => addLine({ description: '' }, true) }, 'Add a line'));
  const fromPdf = h('div', {}, h('h2', {}, 'Summary and price'),
    field('Summary', 'summary', q.summary, { rows: 6, maxlength: 2000 }, 'Goes in the email and above the Accept button.'),
    h('div', { class: 'two' },
      field('Price before GST', 'price', pdf && q.items[0].amount_cents != null ? (q.items[0].amount_cents / 100).toFixed(2) : '', { inputmode: 'decimal', placeholder: '0.00', oninput: () => sum() }),
      field('Quote number', 'ref', q.ref, { maxlength: 40 })));

  // Takes a PDF that has just been read and fills in the form from it.
  const usePdf = (file) => {
    pdf = file;
    const f = file.found;
    const e = form.elements;
    e.summary.value = f.summary || '';
    e.price.value = f.subtotal_cents == null ? '' : (f.subtotal_cents / 100).toFixed(2);
    e.ref.value = f.ref || '';
    if (f.total_cents != null) e.gst.checked = f.gst_cents > 0;
    if (f.valid_until) e.valid_until.value = f.valid_until;
    show();
    const missing = [f.total_cents == null && 'the price', !f.summary && 'a summary', !f.valid_until && 'a "good until" date'].filter(Boolean);
    toast(missing.length ? `PDF added. I couldn't find ${missing.join(' or ')}.` : 'PDF added. Check the details below.');
  };
  // Shows either the PDF's fields or the typed lines, never both.
  const show = () => {
    byHand.hidden = Boolean(pdf);
    fromPdf.hidden = !pdf;
    const look = (pdf && pdf.warnings) || [];
    attached.replaceChildren(h('h2', {}, 'Quote PDF'), pdf
      ? h('div', { class: 'pdfrow' }, h('div', {}, h('b', {}, pdf.name), h('small', {}, [pdf.found.pages && `${pdf.found.pages} page${pdf.found.pages === 1 ? '' : 's'}`, fileSize(pdf.size)].filter(Boolean).join(', '))),
        h('button', { class: 'btn btn--plain', type: 'button', onclick: () => { pdf = null; show(); } }, 'Remove'))
      : '',
    ...look.map((w) => h('p', { class: 'warnline' }, w)),
    dropZone(pdf ? 'Drop a different PDF to replace it' : 'Drop a quote PDF here', l.id, usePdf));
    sum();
  };

  const form = h('form', { onsubmit: act(async () => { await save(); await sendDialog(id, l, d.sends_from); }, err) },
    attached,
    h('section', { class: 'card' }, byHand, fromPdf,
      h('div', { class: 'qtotal' }, check('Add 5% GST', 'gst', q.gst, 'Only if TCR is registered for GST. Set the usual choice in Settings.', { onchange: () => sum() }), h('div', { class: 'qsums' }, totals, match))),
    h('section', { class: 'card' },
      field('Notes for the customer', 'notes', q.notes, { rows: 4, placeholder: "What's included, what isn't, access, how and when you get paid…" }, 'Optional. Shown under the total.'),
      field('Good until', 'valid_until', q.valid_until, { type: 'date', required: true })),
    err,
    h('div', { class: 'row' }, h('button', { class: 'btn' }, 'Send quote…'), h('button', { class: 'btn btn--plain', type: 'button', onclick: preview }, 'Preview'),
      h('button', { class: 'btn btn--plain', type: 'button', onclick: act(async () => { await save(); toast('Draft saved'); location.hash = `#lead/${l.id}`; }, err) }, 'Save draft')));
  (pdf ? [{ description: '', amount_cents: null }] : q.items).forEach((i) => addLine(i));
  if (pdf) pdf.warnings = q.warnings;
  show();
  frame('leads', h('p', {}, h('a', { href: `#lead/${l.id}` }, `Back to ${nameOf(l)}`)),
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, d.quote ? `Quote ${d.quote.number}` : 'New quote'), h('p', { class: 'muted' }, [nameOf(l), l.service, l.address, l.city].filter(Boolean).join(' · ')))), form);
  if (dropped && dropped.lead === l.id && !id) usePdf(dropped.file);
  dropped = null;
}

async function sendDialog(id, l, from) {
  const { quote: q } = await api('quote', { id });
  const checked = q.warnings.length > 0;
  // Anything that doesn't add up has to be ticked off before the quote can go out.
  const look = checked && h('div', { class: 'lookfirst' }, h('b', {}, 'Check this first'), q.warnings.map((w) => h('p', {}, w)), check("I've checked, send it anyway", 'checked', false, null, { required: true }));
  const back = (msg) => { toast(msg); location.hash = `#lead/${l.id}`; };
  const byText = async () => { await api('quote_send', { id, email: false, checked }); back(l.phone ? 'Ready. Tap Text to send the link.' : 'Ready. Copy the link to send it.'); };
  if (!l.email) {
    return dialog('Send this quote', 'Get the link', [look, h('p', {}, 'This lead has no email address. You can text them the link from your phone.'), h('p', {}, '\u00a0'), h('p', { class: 'muted' }, 'Once the link is live the quote is locked. To change it, make a new version.'), h('p', {}, '\u00a0')], byText);
  }
  dialog('Send this quote', 'Send', [
    look,
    h('label', { class: 'check' }, h('input', { type: 'radio', name: 'how', value: 'email', checked: true }), h('span', {}, `Email it to ${l.email}`, h('small', {}, `Comes from ${from || 'the TCR inbox'}${q.file ? ', with the summary and the PDF attached' : ''}. You can text the link as well.`))),
    h('label', { class: 'check' }, h('input', { type: 'radio', name: 'how', value: 'text' }), h('span', {}, "Don't email, just give me the link", h('small', {}, 'To text it or send it yourself.'))),
    h('p', { class: 'muted' }, 'Once sent, the quote is locked. To change it, make a new version.'), h('p', {}, '\u00a0'),
  ], async (form) => {
    if (data(form).how === 'text') return byText();
    await api('quote_send', { id, email: true, checked });
    back(`Quote emailed to ${l.email}`);
  });
}

// ------------------------------------------------------------ dialogs
function dialog(title, submitLabel, fields, onSubmit) {
  const err = h('p', { class: 'err' });
  const box = h('dialog', { 'aria-label': title, onclose: () => box.remove() },
    h('h2', {}, title), err,
    h('form', { onsubmit: act(async (e) => { await onSubmit(e.target); box.close(); }, err) }, fields,
      h('div', { class: 'row' }, h('button', { class: 'btn' }, submitLabel), h('button', { class: 'btn btn--plain', type: 'button', onclick: () => box.close() }, 'Cancel'))));
  document.body.append(box);
  box.showModal();
}

function moveDialog(l, stage, blocked, done) {
  const same = stage === l.stage;
  if (same && stage !== 'booked') return;
  const emailName = state.meta.first_emails[stage];
  const sale = ['accepted', 'booked', 'completed'].includes(stage);
  const price = (sale || stage === 'quoted') && field('Amount', 'amount', l.amount_cents == null ? '' : (l.amount_cents / 100).toFixed(2), { inputmode: 'decimal', placeholder: '1850', required: sale }, sale ? 'The sale price. Google Ads learns from this.' : 'Optional. Only you see this.');
  const amount = price && [price, sale && field('Sale date', 'won_date', l.won_at ? ymd(l.won_at) : ymd(Date.now()), { type: 'date', required: true, max: ymd(Date.now()) }, 'The day they said yes.')];
  const extra = stage === 'booked' ? [h('div', { class: 'two' }, field('Job date', 'job_date', l.job_date, { type: 'date', required: true }), field('Arrival window', 'job_window', l.job_window, { placeholder: '8 to 10 am' })), amount]
    : stage === 'lost' ? field('Why did we lose it?', 'lost_reason', '', { placeholder: 'Price, timing, went with someone else…' }) : amount;
  const send = emailName && (blocked ? h('p', { class: 'small muted pre' }, `The "${emailName}" email won't go out: ${blocked.charAt(0).toLowerCase()}${blocked.slice(1)}.\n\n`) : check(`Email them now: "${emailName}"`, 'notify', true));
  dialog(same ? 'Change the booking' : `Move to ${stageLabel(stage)}`, same ? 'Save' : 'Move', [extra, send], async (form) => {
    const f = data(form);
    await api('move', { id: l.id, stage, ...f, notify: Boolean(f.notify) });
    toast(same ? 'Booking updated' : `Moved to ${stageLabel(stage)}`);
    await done();
  });
}

const reminderDialog = (l, done) => dialog('Add a reminder', 'Add reminder', [field('Remind me to', 'title', '', { required: true, placeholder: 'Call back after 4 pm' }), field('On', 'due_date', '', { type: 'date', required: true })],
  async (form) => { await api('task_add', { id: l.id, ...data(form) }); await done(); });

const addLead = (c) => dialog(c ? `New job for ${nameOf(c)}` : 'Add a lead', c ? 'Add job' : 'Add lead', [
  h('div', { class: 'two' }, field('Name', 'name', c && c.name, { required: true }), field('Phone', 'phone', c && c.phone, { type: 'tel' }), field('Email', 'email', c && c.email, { type: 'email' }), field('City or area', 'city', c && c.city),
    choose('Service', 'service', '', serviceOptions()), choose('How did they reach you?', 'source', c ? c.source : 'Phone call', ['Phone call', 'Text message', 'Referral', 'Repeat customer', 'Facebook', 'Google Business Profile', 'Other'])),
  field('What they need', 'message', '', { rows: 3 }),
  check('Email them the "We got your request" reply', 'notify', false, 'Only works if you added an email address and automatic emails are on.'),
], async (form) => {
  const f = data(form);
  const { id, repeat } = await api('create', { ...f, notify: Boolean(f.notify) });
  toast(repeat ? 'Added to the lead they already have' : c ? 'Job added' : 'Lead added');
  location.hash = `#lead/${id}`;
});

// ------------------------------------------------------------ messages
async function messages() {
  const { settings, steps } = await api('settings');
  const intro = { new: 'When a request comes in', contacted: "You've been in touch, no quote yet", quoted: 'Waiting on their answer', accepted: 'They said yes, no date yet', booked: 'Job is on the calendar', completed: 'Job is done', quiet: 'They stopped answering' };
  const timing = (s) => (s.type === 'quote' ? 'When you send a quote' : s.from === 'job' ? 'The day before the job' : s.days === 0 ? 'Right away' : `Day ${s.days}`);
  frame('messages', h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Messages'), h('p', { class: 'muted' }, 'What happens by itself at each stage. Days are counted from when the lead entered the stage.'))),
    !settings.automation_enabled && emailsOff(),
    state.meta.stages.filter((g) => steps.some((s) => s.stage === g.key)).map((g) => h('section', { class: 'card' }, h('h2', {}, g.label), h('p', { class: 'muted small' }, intro[g.key]),
      steps.filter((s) => s.stage === g.key).map((s) => {
        const err = h('p', { class: 'err' });
        const save = (step, msg) => act(async () => { await api('settings_save', { patch: { step } }); toast(msg); await messages(); }, err);
        return h('details', { class: 'step', 'data-type': s.type }, h('summary', {}, h('span', { class: 'muted' }, timing(s)), h('span', {}, s.label), h('span', { class: `tag${s.enabled ? '' : ' tag--warn'}` }, s.enabled ? ({ task: 'Reminder for you', quote: 'You press Send', email: 'Email' })[s.type] : 'Off')),
          h('form', { onsubmit: (e) => { e.preventDefault(); const f = data(e.target); return save({ key: s.key, enabled: Boolean(f.enabled), days: Number(f.days || s.days), subject: f.subject, body: f.body }, 'Message saved')(e); } }, err,
            s.type === 'quote' ? h('input', { type: 'hidden', name: 'enabled', value: 'on' }) : check(s.type === 'task' ? 'Remind me' : 'Send this email', 'enabled', s.enabled),
            s.days > 0 && field('Days after entering this stage', 'days', String(s.days), { type: 'number', min: 1, max: 365, required: true }),
            field(s.type === 'task' ? 'Reminder' : 'Subject', 'subject', s.subject, { required: true }),
            field(s.type === 'task' ? 'Text message to send from your phone' : 'Message', 'body', s.body, { rows: 8, required: true }, 'Words in {brackets} are filled in for each customer. A line is left out if there is nothing to fill in.'),
            h('p', { class: 'small muted' }, 'You can use {first_name}, {service}, {city}, {address}, {amount}, {job_date}, {job_window}, {phone}, {quote_link}, {quote_total}, {quote_summary}, {quote_pdf}, {valid_until}, {review_link} and {sign_off}.'),
            h('p', {}, '\u00a0'),
            h('div', { class: 'row' }, h('button', { class: 'btn' }, 'Save'),
              s.type !== 'task' && h('button', { class: 'btn btn--plain', type: 'button', onclick: act(async () => { const { to } = await api('step_test', { key: s.key }); toast(`Sent to ${to}`); }, err) }, 'Send me the saved version'),
              s.changed && h('button', { class: 'link', type: 'button', onclick: save({ key: s.key, reset: true }, 'Back to the original') }, 'Use the original wording'))));
      }))));
}

// ------------------------------------------------------------ settings
async function settings() {
  const { settings: s, sends_from, ads: adsFeed } = await api('settings');
  const err = h('p', { class: 'err' });
  frame('settings', h('div', { class: 'head' }, h('h1', {}, 'Settings')),
    h('section', { class: 'card' }, h('form', { class: 'step', onsubmit: act(async (e) => {
      const f = data(e.target);
      await api('settings_save', { patch: { ...f, automation_enabled: Boolean(f.automation_enabled), digest_enabled: Boolean(f.digest_enabled), gst_default: Boolean(f.gst_default) } });
      toast('Settings saved'); await settings();
    }, err) }, err,
    check('Send automatic emails to customers', 'automation_enabled', s.automation_enabled, `They come from ${sends_from || 'the TCR inbox'}. Read through Messages before you turn this on.`),
    check('Email me a summary each morning', 'digest_enabled', s.digest_enabled, "Who to call, today's jobs and what went out. Skipped when there's nothing to report."),
    field('Mailing address', 'mailing_address', s.mailing_address, { autocomplete: 'street-address' }, "Shown at the bottom of every automatic email. Canada's anti-spam law requires it. A PO box is fine."),
    field('Google review link', 'review_link', s.review_link, { type: 'url', placeholder: 'https://g.page/r/…' }, 'Added to the thank-you email. Leave it empty to leave that line out.'),
    field('Sender name', 'sender_name', s.sender_name), field('Phone number in messages', 'phone', s.phone), field('Sign-off', 'sign_off', s.sign_off),
    h('h2', { class: 'gap' }, 'Quotes'),
    check('Add 5% GST to new quotes', 'gst_default', s.gst_default, 'Only if TCR is registered for GST. You can change it on each quote.'),
    field('GST number', 'gst_number', s.gst_number, {}, 'Shown beside the GST on quotes.'),
    field('Quotes stay open for this many days', 'quote_days', String(s.quote_days), { type: 'number', min: 1, max: 365, required: true }),
    field('Notes on every new quote', 'quote_notes', s.quote_notes, { rows: 4 }, 'A starting point you can edit each time.'),
    h('button', { class: 'btn' }, 'Save settings'))),
    adsCard(adsFeed),
    h('section', { class: 'card' }, h('h2', {}, 'Your data'), h('div', { class: 'row' },
      h('button', { class: 'btn btn--plain', onclick: act(async () => {
        const { csv } = await api('export');
        const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv' })), download: 'tcr-leads.csv' });
        a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }) }, 'Download all leads (CSV)'),
      h('button', { class: 'btn btn--plain', onclick: act(async () => { await api('logout'); showSignIn(); }) }, 'Sign out'))));
}

function adsCard(feed) {
  const err = h('p', { class: 'err' });
  const shown = h('div', {});
  const make = act(async () => {
    if (feed.created && !confirm('Make a new password? Google Ads stops getting sales until you enter the new one there.')) return;
    const login = await api('ads_login');
    feed.created = true;
    shown.replaceChildren(
      h('dl', { class: 'facts' }, [['File address', login.url], ['Username', login.user], ['Password', login.password]].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v, ' ', h('button', { class: 'link', type: 'button', onclick: () => copy(v, `${k} copied`) }, 'Copy'))])),
      h('p', { class: 'small muted' }, "Copy the password now. It isn't shown again."));
  }, err);
  return h('section', { class: 'card' }, h('h2', {}, 'Google Ads sales'),
    h('p', {}, `${feed.ready} ${feed.ready === 1 ? 'sale is' : 'sales are'} in the sales file. Google Ads can collect it every day.`),
    h('p', { class: 'small muted' }, feed.last_fetch ? `Last collected ${when(feed.last_fetch)}.` : 'Nothing has collected it yet.'),
    err, h('div', { class: 'row' }, h('button', { class: 'btn btn--plain', type: 'button', onclick: make }, feed.created ? 'New password' : 'Create the login for Google Ads')), shown);
}

// ------------------------------------------------------------ routing
const pageNow = () => location.hash.slice(1).split('/')[0] || 'today';
const canRefresh = (page) => pageNow() === page && !document.querySelector('dialog[open]');
async function route() {
  const [page, id] = location.hash.slice(1).split('/');
  const pages = { today: () => today(), leads: () => leads(), customers: () => customers(), customer: () => customer(Number(id)), messages, settings, lead: () => lead(Number(id)), quote: () => quoteEditor(Number(id)), newquote: () => quoteEditor(null, Number(id)) };
  try { await (pages[page] || pages.today)(); window.scrollTo(0, 0); } catch (err) {
    if (err instanceof SignInNeeded) return;
    frame(page, h('div', { class: 'note note--bad' }, h('span', {}, err.message), h('button', { class: 'btn btn--plain', onclick: route }, 'Try again')));
  }
}
async function start() {
  try { state.meta = await api('hello'); } catch (err) {
    if (!(err instanceof SignInNeeded)) gate(h('h1', {}, 'TCR leads'), h('p', { class: 'err' }, err.message), h('button', { class: 'btn', onclick: start }, 'Try again'));
    return;
  }
  await route();
}
// Coming back to the tab brings the numbers up to date, and so does clicking the
// section you're already in. No timer: it would keep the free database awake all day.
let checked = 0;
async function freshen() {
  const page = { today, leads, customers }[pageNow()];
  if (!page || !state.meta || document.hidden || Date.now() - checked < 5000 || !canRefresh(pageNow())) return;
  checked = Date.now();
  try { await page(true); } catch { /* offline for a moment: keep showing what's there */ }
}
document.addEventListener('visibilitychange', freshen);
window.addEventListener('focus', freshen);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (a && a.getAttribute('href') === location.hash && state.meta) { e.preventDefault(); route(); }
});
window.addEventListener('hashchange', () => { document.querySelectorAll('dialog').forEach((d) => d.close()); if (state.meta) route(); });
start();
