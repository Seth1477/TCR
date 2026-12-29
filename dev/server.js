// Local preview: node dev/server.js  →  http://localhost:3000
// Sign-in codes and customer emails are printed here, never sent.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { start, call } = require('./harness');

const root = path.join(__dirname, '..');
const port = Number(process.env.PORT) || 3000;
let outbox;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.xml': 'application/xml', '.txt': 'text/plain' };
const adminHeaders = require('../vercel.json').headers[0].headers;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const quote = /^\/quote\/([^/]+)\/(pdf\/)?$/.exec(u.pathname); // same as "rewrites" in vercel.json
  if (quote) { u.pathname = '/api/quote'; u.searchParams.set('t', quote[1]); if (quote[2]) u.searchParams.set('pdf', '1'); }
  if (u.pathname === '/ads/sales.csv') u.pathname = '/api/ads-feed';
  const api = /^\/api\/([a-z-]+)\/?$/.exec(u.pathname);
  if (api && fs.existsSync(path.join(root, 'api', `${api[1]}.js`))) {
    const parts = [];
    for await (const c of req) parts.push(c);
    const raw = Buffer.concat(parts);
    let body = {};
    try { body = /octet-stream/.test(req.headers['content-type'] || '') ? raw : /json/.test(req.headers['content-type'] || '') ? JSON.parse(String(raw) || '{}') : Object.fromEntries(new URLSearchParams(String(raw))); } catch { /* bad body */ }
    const before = outbox.length;
    const out = await call(require(`../api/${api[1]}`), { method: req.method, body, headers: req.headers, query: Object.fromEntries(u.searchParams) });
    for (const m of outbox.slice(before)) console.log(`[mail] to ${m.to}: ${m.subject}${(m.attachments || []).map((a) => ` [${a.filename}, ${a.content.length} bytes]`).join('')}`);
    const isText = typeof out.body === 'string' || Buffer.isBuffer(out.body);
    res.writeHead(out.status, { 'content-type': 'application/json', ...out.headers });
    return res.end(isText ? out.body : JSON.stringify(out.body));
  }
  let file = path.join(root, decodeURIComponent(u.pathname));
  if (!file.startsWith(root) || /[\\/](api|dev|node_modules|\.\w+)([\\/]|$)/.test(file.slice(root.length))) { res.writeHead(404); return res.end('Not found'); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!u.pathname.endsWith('/')) { res.writeHead(308, { location: `${u.pathname}/` }); return res.end(); }
    file = path.join(file, 'index.html');
  }
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' };
  if (u.pathname.startsWith('/admin/')) for (const h of adminHeaders) headers[h.key] = h.value;
  res.writeHead(200, headers);
  // Leave Google Analytics out locally, so testing never shows up as real visits or leads.
  if (file.endsWith('.html')) return res.end(fs.readFileSync(file, 'utf8').replace(/<script[^>]*googletagmanager[^>]*><\/script>/g, ''));
  fs.createReadStream(file).pipe(res);
});

start().then((h) => { outbox = h.outbox; server.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`)); });
