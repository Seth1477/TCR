// Reads the price and key details out of a quote PDF. It looks for the labels
// TCR quotes use (TOTAL, GST, Valid until, PREPARED FOR, PROJECT SUMMARY) and
// their common variations. Anything it can't find is left empty, never guessed.
const time = require('./time');

const MAX_PAGES = 10; // the price is always near the front; the rest is photos

// Text comes out of a PDF as loose pieces. Put them back into lines, each split
// into cells wherever there is a column gap.
async function toLines(data) {
  const { getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(data), { verbosity: 0 }); // a copy: the reader takes over the memory it is given
  try {
    const lines = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      const rows = [];
      for (const i of items) {
        if (!i.str || !i.str.trim()) continue;
        const [x, y] = [i.transform[4], i.transform[5]];
        const size = Math.abs(i.transform[3]) || i.height || 10;
        let row = rows.find((r) => Math.abs(r.y - y) < 3);
        if (!row) rows.push(row = { y, parts: [] });
        row.parts.push({ x, end: x + i.width, size, text: i.str });
      }
      for (const row of rows.sort((a, b) => b.y - a.y)) {
        const cells = [];
        for (const p of row.parts.sort((a, b) => a.x - b.x)) {
          const last = cells.at(-1);
          const gap = last ? p.x - last.end : Infinity;
          if (gap > p.size * 1.2) cells.push({ x: p.x, end: p.end, text: p.text });
          else { last.text += (gap > p.size * 0.15 && !/\s$/.test(last.text) && !/^\s/.test(p.text) ? ' ' : '') + p.text; last.end = p.end; }
        }
        for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
        lines.push({ page: n, y: row.y, cells, text: cells.map((c) => c.text).join(' ') });
      }
    }
    return { lines, pages: doc.numPages };
  } finally {
    await doc.loadingTask?.destroy().catch(() => {});
  }
}

// ---------------------------------------------------------------- pieces

function lastMoney(text) {
  const found = [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)|(?:^|\s)(\d[\d,]*\.\d{2})(?!\d)/g)].map((m) => m[1] || m[2]);
  return found.length ? Math.round(Number(found.at(-1).replace(/,/g, '')) * 100) : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Dates like 03/04/2027 are skipped on purpose: they can be read two ways.
function findDate(text) {
  const ymd = (y, m, d) => { const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; return time.isDate(s) ? s : null; };
  let m = /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/.exec(text);
  if (m) return ymd(m[1], m[2], m[3]);
  const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  m = new RegExp(`\\b${month}[\\s-]+(\\d{1,2})(?:st|nd|rd|th)?,?[\\s-]+(20\\d\\d)`, 'i').exec(text);
  if (m) return ymd(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]);
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${month},?[\\s-]+(20\\d\\d)`, 'i').exec(text);
  if (m) return ymd(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]);
  return null;
}

const isHeading = (text) => /[A-Z]{3}/.test(text) && text === text.toUpperCase() && text.length < 60 && !/\$/.test(text);

function section(lines, title) {
  const start = lines.findIndex((l) => title.test(l.text.replace(/:$/, '')));
  if (start < 0) return [];
  const out = [];
  for (const l of lines.slice(start + 1)) {
    const bullet = /^[•●▪◦*–-]$/.test(l.cells[0].text);
    const cells = bullet ? l.cells.slice(1) : l.cells;
    if (l.page !== lines[start].page || cells.length !== 1 || isHeading(cells[0].text) || lastMoney(cells[0].text) != null) break; // the next section, or a price table
    out.push(cells[0].text.replace(/^[•●▪◦]\s*/, ''));
  }
  return out;
}

// The block of text under a heading, staying in that heading's column.
function under(lines, title) {
  for (let i = 0; i < lines.length; i++) {
    const c = lines[i].cells.findIndex((cell) => title.test(cell.text));
    if (c < 0) continue;
    const cell = lines[i].cells[c];
    const inline = cell.text.replace(title, '').replace(/^[\s:]+/, '') || (/:$/.test(cell.text) && lines[i].cells[c + 1] ? lines[i].cells[c + 1].text : '');
    if (inline) return [inline];
    const out = [];
    let y = lines[i].y;
    for (const l of lines.slice(i + 1)) {
      const next = l.page === lines[i].page && y - l.y < 24 && l.cells.find((k) => Math.abs(k.x - cell.x) < 12);
      if (!next || isHeading(next.text)) break;
      out.push(next.text);
      y = l.y;
    }
    if (out.length) return out;
  }
  return [];
}

// ---------------------------------------------------------------- the quote

function understand(lines, pages) {
  const text = lines.map((l) => l.text).join('\n');
  // The amount beside a label, or on the line right below it.
  const amounts = (label) => lines.flatMap((l, i) => {
    if (!label.test(l.text)) return [];
    const cents = lastMoney(l.text) ?? (l.cells.length === 1 && l.text.length < 30 && lines[i + 1] ? lastMoney(lines[i + 1].text) : null);
    return cents == null ? [] : [cents];
  });

  const grand = amounts(/^(grand total|total (due|payable|price|cost|amount)|total,? \(?(incl|with|after))/i);
  const totals = [...new Set(grand.length ? grand : amounts(/^(project |quote |quotation |estimated |contract )?total\b(?!s? (before|excl|days|hours|area|length|weight|distance))/i))];
  const gst = amounts(/^(plus |add )?(5% )?(gst|g\.s\.t\.|hst|tax)\b/i).at(-1) ?? null;
  const before = amounts(/^(sub-?\s?total|lump sum|total before|total excl)/i).at(-1) ?? null;

  const out = { pages, total_cents: null, subtotal_cents: null, gst_cents: null, all_totals: totals, gst_extra: false };
  if (totals.length) out.total_cents = totals.at(-1);
  else if (before != null) out.total_cents = before + (gst || 0);
  if (out.total_cents != null) {
    out.gst_cents = gst != null && gst < out.total_cents ? gst : 0;
    out.subtotal_cents = out.total_cents - out.gst_cents;
    // "TOTAL $1,000" followed by "GST $50" means the total was before tax.
    if (before != null && before === out.total_cents && gst) { out.subtotal_cents = before; out.gst_cents = gst; out.total_cents = before + gst; }
    out.gst_extra = !out.gst_cents && /\+\s?gst|plus gst|gst (is |will be )?(extra|additional|not included)|(before|excluding|excl\.?) gst/i.test(text);
  }

  const until = lines.find((l) => /(valid|good|open) (until|through|till|to)\b|expir(es|y)/i.test(l.text) && findDate(l.text));
  out.valid_until = until ? findDate(until.text) : null;
  if (!out.valid_until) {
    const days = /(?:valid|good|open) for (?:\w+ \()?(\d{1,3})\)? days/i.exec(text);
    const dated = lines.map((l) => (/\bdate\b/i.test(l.text) ? findDate(l.text) : null)).find(Boolean);
    if (days && dated) out.valid_until = time.addDays(dated, Number(days[1]));
  }

  const ref = /\b(?:quote|quotation|estimate|proposal)\s*(?:#|no\.?|number)\s*:?\s*([A-Z0-9][A-Z0-9-]{1,30})\b/i.exec(text) || /\bquote\s+((?:[A-Z]{2,6}-)?\d[A-Z0-9-]{3,30})\b/i.exec(text);
  out.ref = ref ? ref[1] : '';
  out.prepared_for = under(lines, /^(prepared for|quote for|customer|client|bill to)\b/i).slice(0, 6);
  const summary = section(lines, /^((project|quote|job|work) )?(summary|overview|description)$/i);
  const scope = summary.length ? [] : section(lines, /^scope( of work)?$/i);
  // A summary is one paragraph. A scope is a list, so each finished sentence gets its own line.
  out.summary = (summary.length ? summary.join(' ') : scope.join(' ').replace(/([.;]) (?=[A-Z])/g, '$1\n')).slice(0, 1500).trim();
  return out;
}

async function read(data) {
  const { lines, pages } = await toLines(data);
  return understand(lines, pages);
}

module.exports = { read };
