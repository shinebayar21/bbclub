'use strict';
// BB club — POS систем. Ажиллуулах: node server.js  (порт 3300)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3300;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUB = path.join(__dirname, 'public');
fs.mkdirSync(DATA, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'bbclub.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS staff(
  id INTEGER PRIMARY KEY, code TEXT, nick TEXT, name TEXT, phone TEXT,
  role TEXT NOT NULL DEFAULT 'other', emp_type TEXT NOT NULL DEFAULT 'core',
  pay_type TEXT NOT NULL DEFAULT 'shift', pay_amount INTEGER NOT NULL DEFAULT 0,
  pin TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, staff_id INTEGER, ts INTEGER);
CREATE TABLE IF NOT EXISTS places(
  id INTEGER PRIMARY KEY, name TEXT, kind TEXT NOT NULL DEFAULT 'hall',
  hourly_rate INTEGER NOT NULL DEFAULT 0, token TEXT, sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock(
  id INTEGER PRIMARY KEY, name TEXT, unit TEXT NOT NULL DEFAULT 'pcs',
  qty REAL NOT NULL DEFAULT 0, low REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock_moves(
  id INTEGER PRIMARY KEY, stock_id INTEGER, qty REAL, type TEXT, ref TEXT, note TEXT, ts INTEGER, by_id INTEGER);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, name TEXT, cat TEXT NOT NULL DEFAULT 'drink', price INTEGER NOT NULL DEFAULT 0,
  stock_id INTEGER, stock_qty REAL NOT NULL DEFAULT 1, qr INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS checks(
  id INTEGER PRIMARY KEY, place_id INTEGER, status TEXT NOT NULL DEFAULT 'open',
  opened_at INTEGER, opened_by INTEGER, closed_at INTEGER, closed_by INTEGER,
  time_start INTEGER, time_accum INTEGER NOT NULL DEFAULT 0, time_charge INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
  pay_cash INTEGER NOT NULL DEFAULT 0, pay_card INTEGER NOT NULL DEFAULT 0, pay_transfer INTEGER NOT NULL DEFAULT 0,
  bdate TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS checks_status ON checks(status, bdate);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, check_id INTEGER, product_id INTEGER, name TEXT, cat TEXT,
  price INTEGER, qty INTEGER, staff_id INTEGER, ts INTEGER, void INTEGER NOT NULL DEFAULT 0,
  void_by INTEGER, src TEXT);
CREATE INDEX IF NOT EXISTS items_check ON items(check_id);
CREATE TABLE IF NOT EXISTS qr_orders(
  id INTEGER PRIMARY KEY, place_id INTEGER, body TEXT, ts INTEGER, status TEXT NOT NULL DEFAULT 'pending', handled_by INTEGER);
CREATE TABLE IF NOT EXISTS tips(
  id INTEGER PRIMARY KEY, staff_id INTEGER, product_id INTEGER, count INTEGER, unit_value INTEGER,
  share_pct INTEGER, amount INTEGER, ts INTEGER, bdate TEXT, by_id INTEGER, note TEXT);
CREATE TABLE IF NOT EXISTS attendance(
  id INTEGER PRIMARY KEY, staff_id INTEGER, bdate TEXT, pay INTEGER NOT NULL DEFAULT 0, note TEXT,
  by_id INTEGER, ts INTEGER, UNIQUE(staff_id, bdate));
CREATE TABLE IF NOT EXISTS expenses(
  id INTEGER PRIMARY KEY, ts INTEGER, bdate TEXT, cat TEXT, kind TEXT, amount INTEGER, note TEXT,
  staff_id INTEGER, by_id INTEGER, barter TEXT);
`);

if (!db.prepare('PRAGMA table_info(items)').all().some(c => c.name === 'ready_at')) {
  db.exec('ALTER TABLE items ADD COLUMN ready_at INTEGER; ALTER TABLE items ADD COLUMN served_at INTEGER; UPDATE items SET ready_at=ts, served_at=ts;');
}
const addCol = (t, col, def, after) => {
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some(c => c.name === col)) { db.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`); if (after) db.exec(after); }
};
addCol('items', 'void_at', 'INTEGER'); addCol('items', 'void_kind', 'TEXT');
addCol('items', 'ack', 'INTEGER NOT NULL DEFAULT 0', 'UPDATE items SET ack=1 WHERE void=1');
addCol('products', 'soldout', 'INTEGER NOT NULL DEFAULT 0');
addCol('attendance', 'status', "TEXT NOT NULL DEFAULT 'present'"); // present ирсэн | sick өвчтэй | leave чөлөөтэй | off амралт
addCol('products', 'set_items', 'TEXT'); addCol('products', 'tip_kind', "TEXT NOT NULL DEFAULT 'dance'"); addCol('items', 'parent_id', 'INTEGER'); addCol('items', 'tip_printed', 'INTEGER NOT NULL DEFAULT 0');
const q = (sql, ...p) => db.prepare(sql).all(...p);
const g = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const setting = (k, d) => { const r = g('SELECT v FROM settings WHERE k=?', k); return r ? r.v : d; };
const setSetting = (k, v) => run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));
if (!setting('secret')) setSetting('secret', crypto.randomBytes(24).toString('hex'));
if (!setting('club')) setSetting('club', 'BB club');
if (!setting('cutoff')) setSetting('cutoff', '8');
if (!setting('tip_share')) setSetting('tip_share', '100');
const SECRET = setting('secret');
const hpin = pin => crypto.createHmac('sha256', SECRET).update(String(pin)).digest('hex');

const int = (v, d = 0) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : d; };
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const pad = n => String(n).padStart(2, '0');
function E(code, msg) { const e = new Error(msg); e.code = code; return e; }

// Ажлын өдөр: шөнө дундаас хойшхи борлуулалт өмнөх өдөртөө тооцогдоно (cutoff цаг хүртэл).
function bdate(ts = Date.now()) {
  const d = new Date(ts - num(setting('cutoff', '8'), 8) * 3600e3);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

const RANK = { director: 3, senior: 2, waiter: 1, cook: 1, dancer: 0, other: 0 };
const STATION = { kitchen: 'food' }; // зөвхөн хоол гал тогооны дэлгэцээр дамжина; уух юм, бусад нь шууд гарсанд тооцогдоно
db.exec(`UPDATE items SET ready_at=ts, served_at=ts WHERE cat<>'food' AND ready_at IS NULL`);
// гал тогооны дэлгэц: зөвхөн тогооч, захирал
const kitchenOnly = c => { if (c.me.role !== 'cook' && c.rank < 3) throw E(403, 'Гал тогооны дэлгэц зөвхөн тогооч, захиралд'); };
const CATS = ['drink', 'food', 'tip', 'other', 'set'];
const KINDS = ['hall', 'vip', 'karaoke', 'counter'];
const EXP_CATS = ['ads', 'salary', 'purchase', 'rent', 'utility', 'repair', 'other'];

// ---------- анхны өгөгдөл ----------
if (!g('SELECT id FROM staff LIMIT 1')) {
  const pin = String(crypto.randomInt(1000, 10000));
  run(`INSERT INTO staff(code,nick,name,phone,role,emp_type,pay_type,pay_amount,pin,created_at)
       VALUES('D1','Захирал','Захирал','','director','core','month',0,?,?)`, hpin(pin), Date.now());
  fs.writeFileSync(path.join(DATA, 'admin-login.txt'), `BB club POS\nЗахирлын код: D1   PIN: ${pin}\n(Тохиргоо > Ажилчид хэсгээс солино)\n`);
  const tok = () => crypto.randomBytes(8).toString('hex');
  let s = 0;
  for (let i = 1; i <= 8; i++) run('INSERT INTO places(name,kind,hourly_rate,token,sort) VALUES(?,?,?,?,?)', 'Ширээ ' + i, 'hall', 0, tok(), ++s);
  for (let i = 1; i <= 2; i++) run('INSERT INTO places(name,kind,hourly_rate,token,sort) VALUES(?,?,?,?,?)', 'VIP ' + i, 'vip', 100000, tok(), ++s);
  for (let i = 1; i <= 3; i++) run('INSERT INTO places(name,kind,hourly_rate,token,sort) VALUES(?,?,?,?,?)', 'Караоке ' + i, 'karaoke', i === 3 ? 0 : 50000, tok(), ++s);
  const st = (name, unit, qty, low) => Number(run('INSERT INTO stock(name,unit,qty,low) VALUES(?,?,?,?)', name, unit, qty, low).lastInsertRowid);
  const pr = (name, cat, price, sid, sq) => run('INSERT INTO products(name,cat,price,stock_id,stock_qty,sort) VALUES(?,?,?,?,?,?)', name, cat, price, sid ?? null, sq ?? 1, ++s);
  const beer = st('Шар айраг (лонх)', 'pcs', 48, 12), vodka = st('Архи', 'g', 5000, 1000), whisky = st('Виски', 'g', 2100, 700), cola = st('Кола', 'pcs', 24, 6);
  pr('Шар айраг', 'drink', 12000, beer, 1); pr('Архи 50гр', 'drink', 8000, vodka, 50); pr('Архи лонх 0.5', 'drink', 70000, vodka, 500);
  pr('Виски 50гр', 'drink', 18000, whisky, 50); pr('Виски лонх 0.7', 'drink', 220000, whisky, 700); pr('Кола', 'drink', 5000, cola, 1);
  pr('Жимсний таваг', 'food', 45000); pr('Махан таваг', 'food', 60000); pr('Шарсан төмс', 'food', 15000);
  pr('Tip тасалбар', 'tip', 10000);
}

// Ширээгүй борлуулалт (баар дээр зогсоо зочин, касс шууд зарах) — нэг "лангуу" байр, олон тооцоо зэрэг нээж болно.
if (!g(`SELECT id FROM places WHERE kind='counter'`)) run(`INSERT INTO places(name,kind,hourly_rate,token,sort) VALUES('Баар','counter',0,?,-1)`, crypto.randomBytes(8).toString('hex'));

// ---------- туслах функцууд ----------
// Кассын дэлгэцэнд очих мэдэгдлүүд (сүүлийн 60). id нь цаг дээр суурилсан тул сервер дахин асахад давхцахгүй.
const feed = []; let feedId = Date.now();
function note(type, place, text, by) {
  feed.push({ id: ++feedId, ts: Date.now(), type, place, text, by_id: by ? by.id : null, by: by ? by.nick : null });
  if (feed.length > 60) feed.shift();
}
function stockMove(stock_id, qty, type, ref, note, by) {
  if (!stock_id || !qty) return;
  run('UPDATE stock SET qty=ROUND(qty+?,3) WHERE id=?', qty, stock_id);
  run('INSERT INTO stock_moves(stock_id,qty,type,ref,note,ts,by_id) VALUES(?,?,?,?,?,?,?)', stock_id, qty, type, ref ?? null, note ?? null, Date.now(), by ?? null);
}
function accrued(time_start, rate, now = Date.now()) {
  if (!time_start || !rate) return 0;
  const min = Math.max(1, Math.ceil((now - time_start) / 60000));
  return Math.ceil(min * rate / 60 / 100) * 100;
}
function checkView(id) {
  const c = g(`SELECT c.*, p.name place_name, p.kind, p.hourly_rate FROM checks c JOIN places p ON p.id=c.place_id WHERE c.id=?`, id);
  if (!c) throw E(404, 'Тооцоо олдсонгүй');
  c.items = q(`SELECT i.id,i.product_id,i.parent_id,i.tip_printed,i.name,i.cat,i.price,i.qty,i.ts,i.void,i.src,s.nick staff
               FROM items i LEFT JOIN staff s ON s.id=i.staff_id WHERE i.check_id=? ORDER BY i.id`, id);
  c.items_total = c.items.reduce((a, i) => a + (i.void ? 0 : i.price * i.qty), 0);
  if (c.status === 'open') {
    c.time_now = c.time_accum + accrued(c.time_start, c.hourly_rate);
    c.minutes = c.time_start ? Math.max(1, Math.ceil((Date.now() - c.time_start) / 60000)) : 0;
  } else { c.time_now = c.time_charge; c.minutes = 0; }
  return c;
}
function openCheck(place_id, by, check_id) {
  const p = g('SELECT * FROM places WHERE id=? AND active=1', place_id);
  if (!p) throw E(404, 'Ширээ олдсонгүй');
  if (p.kind === 'counter') { // лангуу: check_id өгвөл тэр тооцоонд нэмнэ, үгүй бол шинэ тооцоо
    if (check_id) {
      if (!g(`SELECT id FROM checks WHERE id=? AND place_id=? AND status='open'`, check_id, place_id)) throw E(400, 'Энэ тооцоо хаагдсан байна');
      return check_id;
    }
  } else {
    const ex = g(`SELECT id FROM checks WHERE place_id=? AND status='open'`, place_id);
    if (ex) return ex.id;
  }
  const now = Date.now();
  return Number(run(`INSERT INTO checks(place_id,status,opened_at,opened_by,time_start,bdate) VALUES(?,'open',?,?,?,?)`,
    place_id, now, by ?? null, p.hourly_rate > 0 ? now : null, bdate(now)).lastInsertRowid);
}
function setParts(p) {
  if (p.cat !== 'set' || !p.set_items) return [];
  return JSON.parse(p.set_items).map(s => [g(`SELECT * FROM products WHERE id=? AND active=1 AND cat<>'set'`, s.product_id), s.qty]).filter(x => x[0]);
}
const setDesc = p => setParts(p).map(([cp, n]) => n + '× ' + cp.name).join(', ');
function addItems(check_id, items, by, src) {
  const added = [];
  if (!Array.isArray(items)) return added;
  for (const it of items.slice(0, 60)) {
    const qty = int(it.qty);
    if (qty < 1 || qty > 99) continue;
    const p = g('SELECT * FROM products WHERE id=? AND active=1', int(it.product_id));
    if (!p) continue;
    if (p.soldout) { if (src === 'staff') throw E(400, p.name + ' — одоо гарахгүй'); continue; }
    const comps = setParts(p);
    const bad = comps.find(([cp]) => cp.soldout);
    if (bad) { if (src === 'staff') throw E(400, `${p.name}: ${bad[0].name} одоо гарахгүй`); continue; }
    const pid = Number(run('INSERT INTO items(check_id,product_id,name,cat,price,qty,staff_id,ts,src) VALUES(?,?,?,?,?,?,?,?,?)',
      check_id, p.id, p.name, p.cat, p.price, qty, by ?? null, Date.now(), src).lastInsertRowid);
    if (p.stock_id) stockMove(p.stock_id, -p.stock_qty * qty, 'sale', 'check:' + check_id, p.name, by);
    for (const [cp, n] of comps) { // сетийн бүрдэл: үнэгүй мөр болж орно (үлдэгдэл хасна, гал тогоо/баар харна)
      run('INSERT INTO items(check_id,product_id,name,cat,price,qty,staff_id,ts,src,parent_id) VALUES(?,?,?,?,0,?,?,?,?,?)',
        check_id, cp.id, '↳ ' + cp.name, cp.cat, n * qty, by ?? null, Date.now(), src, pid);
      if (cp.stock_id) stockMove(cp.stock_id, -cp.stock_qty * n * qty, 'sale', 'check:' + check_id, p.name + ': ' + cp.name, by);
    }
    added.push(qty + '× ' + p.name);
  }
  run(`UPDATE items SET ready_at=ts, served_at=ts WHERE check_id=? AND cat<>'food' AND ready_at IS NULL`, check_id);
  return added;
}
// kind: 'cancel' = зөөгч/касс талаас буцаасан (гал тогоо, баар харна), 'nostock' = гал тогоо "байхгүй" гэсэн (зөөгч харна)
function voidItem(item, by, kind = 'cancel') {
  if (item.void) return;
  const seen = kind === 'cancel' && !Object.values(STATION).includes(item.cat) ? 1 : 0;
  run('UPDATE items SET void=1, void_by=?, void_at=?, void_kind=?, ack=? WHERE id=?', by, Date.now(), kind, seen, item.id);
  const p = g('SELECT stock_id, stock_qty FROM products WHERE id=?', item.product_id);
  if (p && p.stock_id) stockMove(p.stock_id, p.stock_qty * item.qty, 'void', 'check:' + item.check_id, item.name, by);
  for (const ch of q('SELECT * FROM items WHERE parent_id=? AND void=0', item.id)) voidItem(ch, by, kind); // сетийг буцаавал бүрдэл нь дагаж буцна
}
function lanUrl() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list) if (a.family === 'IPv4' && !a.internal) return `http://${a.address}:${PORT}`;
  return `http://localhost:${PORT}`;
}
const staffPublic = s => ({ id: s.id, code: s.code, nick: s.nick, name: s.name, phone: s.phone, role: s.role, emp_type: s.emp_type,
  pay_type: s.pay_type, pay_amount: s.pay_amount, active: s.active, has_pin: s.pin ? 1 : 0 });

// ---------- API ----------
const routes = [];
const on = (m, p, rank, fn) => routes.push({ m, re: new RegExp('^' + p.replace(/:\w+/g, '(\\d+)') + '$'), rank, fn });
const fails = new Map();

on('POST', '/api/login', -1, c => {
  const ip = c.req.socket.remoteAddress || '?';
  const f = fails.get(ip) || { n: 0, until: 0 };
  if (Date.now() < f.until) throw E(429, 'Олон удаа буруу оруулсан. 1 минут хүлээнэ үү');
  // нэвтрэх: ажилтны код (эсвэл нэрвтрэх нэр) + PIN. Дан PIN-ээр нэвтрэхгүй.
  const who = str(c.b.code, 60).toLowerCase(), ph = hpin(str(c.b.pin, 12));
  const fk = 'u:' + who, fu = fails.get(fk) || { n: 0, until: 0 };
  if (Date.now() < fu.until) throw E(429, 'Олон удаа буруу оруулсан. 5 минут хүлээнэ үү');
  const s = who ? q('SELECT * FROM staff WHERE active=1 AND pin IS NOT NULL').find(x => RANK[x.role] >= 1 && x.pin === ph &&
    (String(x.code).toLowerCase() === who || String(x.nick).toLowerCase() === who)) : null;
  if (!s) {
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 60000; }
    fails.set(ip, f);
    if (who) { fu.n++; if (fu.n >= 5) { fu.n = 0; fu.until = Date.now() + 300000; } fails.set(fk, fu); }
    if (fails.size > 5000) fails.clear();
    throw E(401, 'Код эсвэл PIN буруу байна');
  }
  fails.delete(ip); fails.delete(fk);
  const token = crypto.randomBytes(24).toString('hex');
  run('INSERT INTO sessions(token,staff_id,ts) VALUES(?,?,?)', token, s.id, Date.now());
  run('DELETE FROM sessions WHERE ts<?', Date.now() - 180 * 864e5);
  c.res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${180 * 86400}`);
  return { ok: 1 };
});
on('POST', '/api/logout', 1, c => { run('DELETE FROM sessions WHERE token=?', c.sid); return { ok: 1 }; });

on('GET', '/api/state', 1, c => {
  const places = q(`SELECT p.id,p.name,p.kind,p.hourly_rate,c.id check_id,c.opened_at,c.time_start,c.time_accum,
      (SELECT COALESCE(SUM(price*qty),0) FROM items WHERE check_id=c.id AND void=0) items_total
    FROM places p LEFT JOIN checks c ON c.place_id=p.id AND c.status='open'
    WHERE p.active=1 ORDER BY CASE p.kind WHEN 'counter' THEN -1 WHEN 'hall' THEN 0 WHEN 'vip' THEN 1 ELSE 2 END, p.sort, p.id, c.id`);
  for (const p of places) {
    p.time_now = p.check_id ? p.time_accum + accrued(p.time_start, p.hourly_rate) : 0;
    p.minutes = p.time_start ? Math.max(1, Math.ceil((Date.now() - p.time_start) / 60000)) : 0;
  }
  const products = q(`SELECT p.id,p.name,p.cat,p.price,p.soldout,p.set_items,p.tip_kind,p.stock_id,p.stock_qty,s.qty remain FROM products p
    LEFT JOIN stock s ON s.id=p.stock_id WHERE p.active=1 ORDER BY p.sort,p.id`);
  for (const p of products) {
    if (p.cat === 'set') { const parts = setParts(p); p.desc = parts.map(([cp, n]) => n + '× ' + cp.name).join(', '); if (parts.some(([cp]) => cp.soldout)) p.soldout = 1; }
    delete p.set_items;
  }
  const qr = q(`SELECT o.id,o.place_id,o.body,o.ts,p.name place_name FROM qr_orders o JOIN places p ON p.id=o.place_id
    WHERE o.status='pending' ORDER BY o.id`).map(o => ({ ...o, body: JSON.parse(o.body) }));
  const ready = q(`SELECT i.id,i.name,i.qty,i.cat,i.staff_id,p.name place_name FROM items i JOIN checks c ON c.id=i.check_id JOIN places p ON p.id=c.place_id
    WHERE i.void=0 AND i.ready_at IS NOT NULL AND i.served_at IS NULL AND c.status<>'void' ORDER BY i.ready_at`);
  const pend = cat => {
    const a = g(`SELECT COUNT(*) n, COALESCE(MAX(i.id),0) mx FROM items i JOIN checks c ON c.id=i.check_id WHERE i.void=0 AND i.cat=? AND i.ready_at IS NULL AND c.status<>'void'`, cat);
    const b = g(`SELECT COUNT(*) n, COALESCE(MAX(void_at),0) mx FROM items WHERE void=1 AND void_kind='cancel' AND ack=0 AND cat=?`, cat);
    return { n: a.n + b.n, mx: a.mx, cmx: b.mx };
  };
  const nostock = q(`SELECT i.id,i.name,i.qty,i.staff_id,p.name place_name FROM items i JOIN checks c ON c.id=i.check_id JOIN places p ON p.id=c.place_id
    WHERE i.void=1 AND i.void_kind='nostock' AND i.ack=0 ORDER BY i.id`);
  return { me: staffPublic(c.me), club: setting('club'), paper: setting('paper', '80'), bdate: bdate(), places, products, qr, ready, nostock, feed: c.rank >= 2 ? feed.slice(-40) : [], prep: { kitchen: pend('food'), bar: pend('drink') } };
});

// ----- гал тогоо / баарны дэлгэц -----
on('GET', '/api/prep', 1, c => {
  kitchenOnly(c);
  const cat = STATION[c.qs.get('station')];
  if (!cat) throw E(400, 'Буруу хэсэг');
  const sel = `SELECT i.id,i.name,i.qty,i.ts,i.src,i.void_at,i.ready_at,p.name place_name,p.id place_id,s.nick staff FROM items i JOIN checks c ON c.id=i.check_id
    JOIN places p ON p.id=c.place_id LEFT JOIN staff s ON s.id=i.staff_id WHERE i.cat=? AND `;
  return { now: Date.now(),
    items: q(sel + `i.void=0 AND i.ready_at IS NULL AND c.status<>'void' ORDER BY i.id`, cat),
    cancels: q(sel + `i.void=1 AND i.void_kind='cancel' AND i.ack=0 ORDER BY i.void_at`, cat), // зөөгч талаас буцаасан
    done: q(sel + `i.void=0 AND i.ready_at>? AND c.status<>'void' ORDER BY i.ready_at DESC LIMIT 12`, cat, Date.now() - 30 * 60000), // андуурч дарсныг буцаахад
    products: q('SELECT id,name,soldout FROM products WHERE cat=? AND active=1 ORDER BY sort,id', cat) };
});
on('POST', '/api/prep/ack', 1, c => { for (const id of idList(c.b)) run('UPDATE items SET ack=1 WHERE id=? AND void=1', id); return { ok: 1 }; });
on('POST', '/api/prep/nostock', 1, c => { // гал тогоо: энэ зүйл гарахгүй
  kitchenOnly(c);
  const it = g('SELECT * FROM items WHERE id=? AND void=0 AND ready_at IS NULL', int(c.b.id));
  if (!it) throw E(404, 'Захиалга олдсонгүй');
  voidItem(it, c.me.id, 'nostock');
  run('UPDATE products SET soldout=1 WHERE id=?', it.product_id);
  note('nostock', g('SELECT p.name FROM checks c JOIN places p ON p.id=c.place_id WHERE c.id=?', it.check_id).name, it.qty + '× ' + it.name, c.me);
  return { ok: 1 };
});
on('POST', '/api/prep/soldout', 1, c => { kitchenOnly(c); run('UPDATE products SET soldout=? WHERE id=?', c.b.soldout ? 1 : 0, int(c.b.product_id)); return { ok: 1 }; });
const idList = b => (Array.isArray(b.ids) ? b.ids : []).slice(0, 200).map(x => int(x)).filter(x => x > 0);
on('POST', '/api/prep/ready', 1, c => {
  kitchenOnly(c);
  const by = {};
  for (const id of idList(c.b)) {
    if (!run('UPDATE items SET ready_at=? WHERE id=? AND ready_at IS NULL AND void=0', Date.now(), id).changes) continue;
    const r = g('SELECT i.name,i.qty,p.name place FROM items i JOIN checks c ON c.id=i.check_id JOIN places p ON p.id=c.place_id WHERE i.id=?', id);
    (by[r.place] ||= []).push(r.qty + '× ' + r.name);
  }
  for (const [pl, l] of Object.entries(by)) note('ready', pl, l.join(', '), c.me);
  return { ok: 1 };
});
on('POST', '/api/prep/unready', 1, c => { kitchenOnly(c); for (const id of idList(c.b)) run('UPDATE items SET ready_at=NULL WHERE id=? AND served_at IS NULL AND void=0', id); return { ok: 1 }; });
on('POST', '/api/prep/served', 1, c => { for (const id of idList(c.b)) run('UPDATE items SET served_at=? WHERE id=? AND ready_at IS NOT NULL AND served_at IS NULL', Date.now(), id); return { ok: 1 }; });

on('GET', '/api/checks/:id', 1, c => checkView(c.p[0]));
on('POST', '/api/places/:id/order', 1, c => {
  const id = openCheck(c.p[0], c.me.id, int(c.b.check_id));
  const added = addItems(id, c.b.items, c.me.id, 'staff'), v = checkView(id);
  if (added.length) note('order', v.place_name, added.join(', '), c.me);
  return v;
});
on('POST', '/api/items/:id/void', 2, c => {
  const it = g('SELECT i.*, c.status FROM items i JOIN checks c ON c.id=i.check_id WHERE i.id=?', c.p[0]);
  if (!it) throw E(404, 'Олдсонгүй');
  if (it.status !== 'open') throw E(400, 'Хаагдсан тооцоо');
  voidItem(it, c.me.id);
  return checkView(it.check_id);
});
on('POST', '/api/checks/:id/void', 1, c => {
  const ch = checkView(c.p[0]);
  if (ch.status !== 'open') throw E(400, 'Хаагдсан тооцоо');
  const live = ch.items.filter(i => !i.void);
  if (live.length && c.rank < 2) throw E(403, 'Захиалгатай тооцоог ахлах ажилтан цуцална');
  for (const i of live) voidItem({ ...i, check_id: ch.id }, c.me.id);
  run(`UPDATE checks SET status='void', closed_at=?, closed_by=?, note=? WHERE id=?`, Date.now(), c.me.id, str(c.b.note), ch.id);
  return { ok: 1 };
});
on('POST', '/api/checks/:id/move', 1, c => {
  const ch = checkView(c.p[0]);
  if (ch.status !== 'open') throw E(400, 'Хаагдсан тооцоо');
  const to = g('SELECT * FROM places WHERE id=? AND active=1', int(c.b.place_id));
  if (!to) throw E(404, 'Ширээ олдсонгүй');
  if (to.kind !== 'counter' && g(`SELECT id FROM checks WHERE place_id=? AND status='open'`, to.id)) throw E(400, 'Тэр ширээ завгүй байна');
  run('UPDATE checks SET place_id=?, time_accum=?, time_start=? WHERE id=?', to.id, ch.time_now, to.hourly_rate > 0 ? Date.now() : null, ch.id);
  return checkView(ch.id);
});
on('POST', '/api/checks/:id/pay', 2, c => {
  const ch = checkView(c.p[0]);
  if (ch.status !== 'open') throw E(400, 'Хаагдсан тооцоо');
  const time = c.b.time_charge == null ? ch.time_now : Math.max(0, int(c.b.time_charge));
  const discount = Math.max(0, int(c.b.discount));
  if (discount > ch.items_total + time) throw E(400, 'Хөнгөлөлт их байна');
  const total = ch.items_total + time - discount;
  const cash = Math.max(0, int(c.b.cash)), card = Math.max(0, int(c.b.card)), transfer = Math.max(0, int(c.b.transfer));
  if (cash + card + transfer !== total) throw E(400, `Төлбөрийн дүн таарахгүй байна (төлөх: ${total})`);
  const now = Date.now();
  run(`UPDATE checks SET status='paid', closed_at=?, closed_by=?, time_charge=?, discount=?, total=?, pay_cash=?, pay_card=?, pay_transfer=?, bdate=? WHERE id=?`,
    now, c.me.id, time, discount, total, cash, card, transfer, bdate(now), ch.id);
  return checkView(ch.id);
});

// Tip тасалбар хэвлэх: нэг тасалбар нэг л удаа хэвлэгдэнэ (дахин хэвлэх нь зөвхөн ахлах/захирал)
on('POST', '/api/checks/:id/tipprint', 1, c => {
  const ch = checkView(c.p[0]);
  if (ch.status === 'void') throw E(400, 'Цуцлагдсан тооцоо');
  const again = !!c.b.again;
  if (again && c.rank < 2) throw E(403, 'Дахин хэвлэхийг ахлах ажилтан хийнэ');
  const tickets = ch.items.filter(i => i.cat === 'tip' && !i.void && (again || !i.tip_printed)).map(i => ({ id: i.id, name: i.name.replace(/^↳ /, ''), price: i.price, qty: i.qty,
    value: i.price || (g('SELECT price FROM products WHERE id=?', i.product_id) || { price: 0 }).price }));
  if (!tickets.length) throw E(400, 'Хэвлээгүй tip тасалбар алга');
  for (const t of tickets) run('UPDATE items SET tip_printed=1 WHERE id=?', t.id);
  return { id: ch.id, place: ch.place_name, tickets };
});

// ----- QR цэс (зочин, нэвтрэлтгүй) -----
// Нэг л QR цэс: хаяг нь хэзээ ч солигдохгүй (/menu.html). Зочин цэсээ үзнэ; захиалах бол ширээгээ өөрөө сонгоно.
const qrOrdering = () => setting('qr_order', '1') === '1';
on('GET', '/api/qr/menu', -1, () => ({
  club: setting('club'), ordering: qrOrdering(),
  places: qrOrdering() ? q(`SELECT id,name FROM places WHERE active=1 AND kind<>'counter' ORDER BY CASE kind WHEN 'hall' THEN 0 WHEN 'vip' THEN 1 ELSE 2 END, sort, id`) : [],
  products: q('SELECT id,name,cat,price,set_items FROM products WHERE active=1 AND qr=1 AND soldout=0 ORDER BY sort,id')
    .filter(x => !setParts(x).some(([cp]) => cp.soldout)).map(x => ({ id: x.id, name: x.name, cat: x.cat, price: x.price, desc: setDesc(x) })),
}));
on('POST', '/api/qr/order', -1, c => {
  if (!qrOrdering()) throw E(403, 'Захиалгаа зөөгчид хэлнэ үү');
  const p = g(`SELECT * FROM places WHERE id=? AND active=1 AND kind<>'counter'`, int(c.b.place_id));
  if (!p) throw E(400, 'Ширээгээ сонгоно уу');
  if (g(`SELECT COUNT(*) n FROM qr_orders WHERE status='pending'`).n >= 30) throw E(429, 'Түр хүлээгээд дахин оролдоно уу');
  if (g(`SELECT COUNT(*) n FROM qr_orders WHERE place_id=? AND status='pending'`, p.id).n >= 3)
    throw E(429, 'Таны өмнөх хүсэлтийг зөөгч хараахан аваагүй байна. Түр хүлээнэ үү');
  const lines = [];
  if (!c.b.call) {
    for (const it of (Array.isArray(c.b.items) ? c.b.items : []).slice(0, 30)) {
      const qty = int(it.qty); if (qty < 1 || qty > 20) continue;
      const pr = g('SELECT id,name,price FROM products WHERE id=? AND active=1 AND qr=1 AND soldout=0', int(it.product_id));
      if (pr) lines.push({ product_id: pr.id, name: pr.name, price: pr.price, qty });
    }
    if (!lines.length) throw E(400, 'Захиалга хоосон байна');
  }
  run('INSERT INTO qr_orders(place_id,body,ts) VALUES(?,?,?)', p.id, JSON.stringify(lines), Date.now());
  note('qr', p.name, lines.length ? lines.map(l => l.qty + '× ' + l.name).join(', ') : 'Зөөгч дуудаж байна', null);
  return { ok: 1 };
});
on('POST', '/api/qr/:id/accept', 1, c => {
  const o = g(`SELECT * FROM qr_orders WHERE id=? AND status='pending'`, c.p[0]);
  if (!o) throw E(404, 'Хүсэлт аль хэдийн шийдэгдсэн');
  const lines = JSON.parse(o.body);
  if (lines.length) {
    const added = addItems(openCheck(o.place_id, c.me.id), lines, c.me.id, 'qr');
    if (added.length) note('order', g('SELECT name FROM places WHERE id=?', o.place_id).name, added.join(', ') + ' (QR)', c.me);
  }
  run(`UPDATE qr_orders SET status='accepted', handled_by=? WHERE id=?`, c.me.id, o.id);
  return { ok: 1 };
});
on('POST', '/api/qr/:id/reject', 1, c => {
  run(`UPDATE qr_orders SET status='rejected', handled_by=? WHERE id=? AND status='pending'`, c.me.id, c.p[0]);
  return { ok: 1 };
});

// ----- ажилчид -----
on('GET', '/api/staff', 2, c => q('SELECT * FROM staff ORDER BY active DESC, role, nick').map(staffPublic)
  .map(s => c.rank >= 3 ? s : { id: s.id, code: s.code, nick: s.nick, role: s.role, pay_type: s.pay_type, pay_amount: s.pay_amount, active: s.active }));
on('POST', '/api/staff', 3, c => {
  const b = c.b, id = int(b.id);
  const role = RANK[b.role] !== undefined ? b.role : 'other';
  const v = { code: str(b.code, 20), nick: str(b.nick, 60), name: str(b.name, 100), phone: str(b.phone, 30), role,
    emp_type: b.emp_type === 'shift' ? 'shift' : 'core', pay_type: b.pay_type === 'month' ? 'month' : 'shift',
    pay_amount: Math.max(0, int(b.pay_amount)), active: b.active === 0 || b.active === false ? 0 : 1 };
  if (!v.nick) throw E(400, 'Нэрвтрэх нэр оруулна уу');
  if (RANK[v.role] >= 1) {
    if (!v.code) throw E(400, 'Нэвтрэх ажилтанд код хэрэгтэй');
    if (q('SELECT id,code FROM staff WHERE id<>?', id || 0).some(x => String(x.code).toLowerCase() === v.code.toLowerCase())) throw E(400, 'Энэ код өөр ажилтанд байна');
  }
  const pin = str(b.pin, 12);
  let ph = null;
  if (pin) {
    if (!/^\d{4}$/.test(pin)) throw E(400, 'PIN 4 оронтой тоо байна');
    ph = hpin(pin);
    if (g('SELECT id FROM staff WHERE pin=? AND id<>?', ph, id)) throw E(400, 'Энэ PIN өөр ажилтанд байна');
  }
  if (id) {
    const old = g('SELECT * FROM staff WHERE id=?', id);
    if (!old) throw E(404, 'Олдсонгүй');
    if (old.role === 'director' && old.active && (v.role !== 'director' || !v.active) &&
      g(`SELECT COUNT(*) n FROM staff WHERE role='director' AND active=1`).n <= 1) throw E(400, 'Сүүлчийн захирлыг хасаж болохгүй');
    if (RANK[v.role] >= 1 && !ph && !old.pin) throw E(400, 'Нэвтрэх ажилтанд PIN хэрэгтэй');
    run('UPDATE staff SET code=?,nick=?,name=?,phone=?,role=?,emp_type=?,pay_type=?,pay_amount=?,active=?,pin=COALESCE(?,pin) WHERE id=?',
      v.code, v.nick, v.name, v.phone, v.role, v.emp_type, v.pay_type, v.pay_amount, v.active, ph, id);
    if (!v.active || ph) run('DELETE FROM sessions WHERE staff_id=? AND token<>?', id, c.sid);
  } else {
    if (RANK[v.role] >= 1 && !ph) throw E(400, 'Нэвтрэх ажилтанд PIN хэрэгтэй');
    run('INSERT INTO staff(code,nick,name,phone,role,emp_type,pay_type,pay_amount,active,pin,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      v.code, v.nick, v.name, v.phone, v.role, v.emp_type, v.pay_type, v.pay_amount, v.active, ph, Date.now());
  }
  return { ok: 1 };
});

// ----- ширээ / өрөө, цэс, агуулах -----
on('GET', '/api/places', 3, () => q('SELECT * FROM places ORDER BY active DESC, sort, id'));
on('POST', '/api/places', 3, c => {
  const b = c.b, id = int(b.id), name = str(b.name, 60);
  if (!name) throw E(400, 'Нэр оруулна уу');
  const kind = KINDS.includes(b.kind) ? b.kind : 'hall', rate = Math.max(0, int(b.hourly_rate)), act = b.active === 0 || b.active === false ? 0 : 1;
  if (id) {
    if (!act && g(`SELECT id FROM checks WHERE place_id=? AND status='open'`, id)) throw E(400, 'Нээлттэй тооцоотой байна');
    run('UPDATE places SET name=?,kind=?,hourly_rate=?,sort=?,active=? WHERE id=?', name, kind, rate, int(b.sort), act, id);
  } else run('INSERT INTO places(name,kind,hourly_rate,sort,active,token) VALUES(?,?,?,?,?,?)', name, kind, rate, int(b.sort), act, crypto.randomBytes(8).toString('hex'));
  return { ok: 1 };
});
on('GET', '/api/products', 3, () => q('SELECT * FROM products ORDER BY active DESC, cat, sort, id'));
on('POST', '/api/products', 3, c => {
  const b = c.b, id = int(b.id), name = str(b.name, 80);
  if (!name) throw E(400, 'Нэр оруулна уу');
  const cat = CATS.includes(b.cat) ? b.cat : 'other', price = Math.max(0, int(b.price));
  const sid = int(b.stock_id) && g('SELECT id FROM stock WHERE id=?', int(b.stock_id)) ? int(b.stock_id) : null;
  const sq = Math.max(0, num(b.stock_qty, 1)) || 1, qr = b.qr === 0 || b.qr === false ? 0 : 1, act = b.active === 0 || b.active === false ? 0 : 1;
  // сет: бусад цэсний зүйлсээс бүрдэнэ. Зарахад бүрдэл бүрийн үлдэгдэл хасагдаж, хоол нь гал тогоо руу очно.
  let set = null;
  if (cat === 'set') {
    set = [];
    for (const l of (Array.isArray(b.set_items) ? b.set_items : []).slice(0, 12)) {
      const cp = g(`SELECT id FROM products WHERE id=? AND cat<>'set'`, int(l.product_id)), n = int(l.qty);
      if (cp && n > 0 && n <= 99) set.push({ product_id: cp.id, qty: n });
    }
    if (!set.length) throw E(400, 'Сетэд орох зүйлсээ сонгоно уу');
  }
  const v = [name, cat, price, set ? null : sid, sq, qr, int(b.sort), act, set ? JSON.stringify(set) : null, b.tip_kind === 'normal' ? 'normal' : 'dance'];
  if (id) run('UPDATE products SET name=?,cat=?,price=?,stock_id=?,stock_qty=?,qr=?,sort=?,active=?,set_items=?,tip_kind=? WHERE id=?', ...v, id);
  else run('INSERT INTO products(name,cat,price,stock_id,stock_qty,qr,sort,active,set_items,tip_kind) VALUES(?,?,?,?,?,?,?,?,?,?)', ...v);
  return { ok: 1 };
});
on('GET', '/api/stock', 2, () => ({
  stock: q('SELECT * FROM stock ORDER BY active DESC, name'),
  moves: q(`SELECT m.id,m.qty,m.type,m.note,m.ts,s.name,s.unit,st.nick by_nick FROM stock_moves m JOIN stock s ON s.id=m.stock_id
            LEFT JOIN staff st ON st.id=m.by_id WHERE m.type<>'sale' ORDER BY m.id DESC LIMIT 60`),
}));
on('POST', '/api/stock', 3, c => {
  const b = c.b, id = int(b.id), name = str(b.name, 80);
  if (!name) throw E(400, 'Нэр оруулна уу');
  const unit = b.unit === 'g' ? 'g' : 'pcs', low = Math.max(0, num(b.low)), act = b.active === 0 || b.active === false ? 0 : 1;
  if (id) run('UPDATE stock SET name=?,unit=?,low=?,active=? WHERE id=?', name, unit, low, act, id);
  else {
    const nid = Number(run('INSERT INTO stock(name,unit,low,active) VALUES(?,?,?,?)', name, unit, low, act).lastInsertRowid);
    if (num(b.qty) > 0) stockMove(nid, num(b.qty), 'in', null, 'Эхний үлдэгдэл', c.me.id);
  }
  return { ok: 1 };
});
on('POST', '/api/stock/:id/move', 2, c => {
  const s = g('SELECT * FROM stock WHERE id=?', c.p[0]);
  if (!s) throw E(404, 'Олдсонгүй');
  const qty = num(c.b.qty), note = str(c.b.note), type = c.b.type;
  if (type === 'in') {
    if (qty <= 0) throw E(400, 'Тоо хэмжээ оруулна уу');
    stockMove(s.id, qty, 'in', null, note, c.me.id);
    const cost = Math.max(0, int(c.b.cost));
    if (cost > 0) run('INSERT INTO expenses(ts,bdate,cat,kind,amount,note,by_id) VALUES(?,?,?,?,?,?,?)', Date.now(), bdate(), 'purchase',
      c.b.pay_kind === 'transfer' ? 'transfer' : 'cash', cost, `${s.name} ${qty}${s.unit === 'g' ? 'гр' : 'ш'}${note ? ' — ' + note : ''}`, c.me.id);
  } else if (type === 'out') {
    if (qty <= 0) throw E(400, 'Тоо хэмжээ оруулна уу');
    stockMove(s.id, -qty, 'out', null, note || 'Хорогдол', c.me.id);
  } else if (type === 'count') {
    if (qty < 0) throw E(400, 'Тоо хэмжээ буруу');
    const diff = Math.round((qty - s.qty) * 1000) / 1000;
    if (diff) stockMove(s.id, diff, 'count', null, note || 'Тооллого', c.me.id);
  } else throw E(400, 'Төрөл буруу');
  return { ok: 1 };
});

// ----- ирц -----
function seniorDate(c, d) {
  d = isDate(d) ? d : bdate();
  if (c.rank < 3 && d !== bdate() && d !== bdate(Date.now() - 864e5)) throw E(403, 'Ахлах ажилтан зөвхөн өнөөдөр, өчигдрийг засна');
  return d;
}
on('GET', '/api/attendance', 2, c => {
  const d = seniorDate(c, c.qs.get('bdate'));
  return { bdate: d, rows: q(`SELECT s.id staff_id,s.code,s.nick,s.role,s.emp_type,s.pay_type,s.pay_amount,a.id att_id,a.pay,a.note
    FROM staff s LEFT JOIN attendance a ON a.staff_id=s.id AND a.bdate=? AND a.status='present' WHERE s.active=1 OR a.id IS NOT NULL ORDER BY s.role, s.nick`, d) };
});
on('POST', '/api/attendance', 2, c => {
  const d = seniorDate(c, c.b.bdate);
  const s = g('SELECT * FROM staff WHERE id=?', int(c.b.staff_id));
  if (!s) throw E(404, 'Ажилтан олдсонгүй');
  const status = ['present', 'sick', 'leave', 'off'].includes(c.b.status) ? c.b.status : c.b.present ? 'present' : '';
  if (status) {
    // зөвхөн ирсэн өдөрт ээлжийн төлбөр бодогдоно; өвчтэй, чөлөөтэй, амралт нь тэмдэглэгээ төдий
    const pay = status === 'present' && s.pay_type === 'shift' ? Math.max(0, c.b.pay == null ? s.pay_amount : int(c.b.pay)) : 0;
    run(`INSERT INTO attendance(staff_id,bdate,pay,note,by_id,ts,status) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(staff_id,bdate) DO UPDATE SET pay=excluded.pay, note=excluded.note, by_id=excluded.by_id, status=excluded.status`,
      s.id, d, pay, str(c.b.note), c.me.id, Date.now(), status);
  } else run('DELETE FROM attendance WHERE staff_id=? AND bdate=?', s.id, d);
  return { ok: 1 };
});

// ----- tip -----
// Tip тасалбар: бүжгийн (dance) ба энгийн (normal) гэж тасалбар бүрээр, төрөл бүрээр тооцно.
function tipStats() {
  const list = q(`SELECT p.id,p.name,p.price,p.tip_kind kind,p.active,
    (SELECT COALESCE(SUM(i.qty),0) FROM items i JOIN checks c ON c.id=i.check_id WHERE i.product_id=p.id AND i.void=0 AND c.status<>'void') sold,
    (SELECT COALESCE(SUM(count),0) FROM tips t WHERE t.product_id=p.id) redeemed,
    (SELECT COALESCE(SUM(amount),0) FROM tips t WHERE t.product_id=p.id) redeemed_amount
    FROM products p WHERE p.cat='tip' ORDER BY p.sort,p.id`);
  const sum = k => {
    const l = k ? list.filter(x => x.kind === k) : list, s = l.reduce((a, x) => a + x.sold, 0), r = l.reduce((a, x) => a + x.redeemed, 0);
    return { sold: s, sold_amount: l.reduce((a, x) => a + x.sold * x.price, 0), redeemed: r, redeemed_amount: l.reduce((a, x) => a + x.redeemed_amount, 0), outstanding: s - r };
  };
  return { ...sum(), dance: sum('dance'), normal: sum('normal'), list };
}
on('GET', '/api/tips', 2, c => {
  const d = seniorDate(c, c.qs.get('bdate'));
  return { bdate: d, share: int(setting('tip_share', '100'), 100), stats: tipStats(),
    products: q(`SELECT id,name,price,tip_kind kind FROM products WHERE cat='tip' AND active=1 ORDER BY sort,id`),
    rows: q(`SELECT t.*, s.nick, s.code, b.nick by_nick, p.name product, p.tip_kind kind FROM tips t JOIN staff s ON s.id=t.staff_id
             LEFT JOIN staff b ON b.id=t.by_id LEFT JOIN products p ON p.id=t.product_id WHERE t.bdate=? ORDER BY t.id DESC`, d) };
});
on('POST', '/api/tips', 2, c => {
  const d = seniorDate(c, c.b.bdate);
  const s = g('SELECT id FROM staff WHERE id=? AND active=1', int(c.b.staff_id));
  if (!s) throw E(400, 'Ажилтан сонгоно уу');
  const p = g(`SELECT * FROM products WHERE id=? AND cat='tip'`, int(c.b.product_id));
  if (!p) throw E(400, 'Tip тасалбарын төрөл сонгоно уу');
  const count = int(c.b.count);
  if (count < 1 || count > 10000) throw E(400, 'Тасалбарын тоо буруу');
  const share = Math.min(100, Math.max(0, int(setting('tip_share', '100'), 100)));
  run('INSERT INTO tips(staff_id,product_id,count,unit_value,share_pct,amount,ts,bdate,by_id,note) VALUES(?,?,?,?,?,?,?,?,?,?)',
    s.id, p.id, count, p.price, share, Math.round(count * p.price * share / 100), Date.now(), d, c.me.id, str(c.b.note));
  return { ok: 1, stats: tipStats() };
});
on('POST', '/api/tips/:id/delete', 2, c => {
  const t = g('SELECT * FROM tips WHERE id=?', c.p[0]);
  if (!t) throw E(404, 'Олдсонгүй');
  seniorDate(c, t.bdate);
  run('DELETE FROM tips WHERE id=?', t.id);
  return { ok: 1 };
});

// ----- зарлага -----
function range(c) {
  const today = bdate();
  if (c.rank < 3) return [today, today];
  const f = isDate(c.qs.get('from')) ? c.qs.get('from') : today, t = isDate(c.qs.get('to')) ? c.qs.get('to') : f;
  return f <= t ? [f, t] : [t, f];
}
on('GET', '/api/expenses', 2, c => {
  const [f, t] = range(c);
  return { from: f, to: t, rows: q(`SELECT e.*, s.nick staff_nick, b.nick by_nick FROM expenses e LEFT JOIN staff s ON s.id=e.staff_id
    LEFT JOIN staff b ON b.id=e.by_id WHERE e.bdate BETWEEN ? AND ? ORDER BY e.id DESC`, f, t).map(e => ({ ...e, barter: e.barter ? JSON.parse(e.barter) : null })) };
});
on('POST', '/api/expenses', 2, c => {
  const b = c.b, cat = EXP_CATS.includes(b.cat) ? b.cat : 'other', kind = ['cash', 'transfer', 'barter'].includes(b.kind) ? b.kind : 'cash';
  const amount = Math.max(0, int(b.amount));
  if (!amount) throw E(400, kind === 'barter' ? 'Барааны үнэлгээг мөнгөөр оруулна уу' : 'Дүн оруулна уу');
  const staff_id = int(b.staff_id) || null;
  if (cat === 'salary' && !staff_id) throw E(400, 'Ажилтан сонгоно уу');
  let lines = null;
  if (kind === 'barter') {
    lines = [];
    for (const l of (Array.isArray(b.barter) ? b.barter : []).slice(0, 20)) {
      const s = g('SELECT * FROM stock WHERE id=?', int(l.stock_id)), qty = num(l.qty);
      if (s && qty > 0) lines.push({ stock_id: s.id, name: s.name, unit: s.unit, qty });
    }
    if (!lines.length) throw E(400, 'Бартерт өгөх бараа сонгоно уу');
  }
  const id = Number(run('INSERT INTO expenses(ts,bdate,cat,kind,amount,note,staff_id,by_id,barter) VALUES(?,?,?,?,?,?,?,?,?)',
    Date.now(), bdate(), cat, kind, amount, str(b.note, 300), staff_id, c.me.id, lines ? JSON.stringify(lines) : null).lastInsertRowid);
  if (lines) for (const l of lines) stockMove(l.stock_id, -l.qty, 'barter', 'exp:' + id, str(b.note), c.me.id);
  return { ok: 1 };
});
on('POST', '/api/expenses/:id/delete', 2, c => {
  const e = g('SELECT * FROM expenses WHERE id=?', c.p[0]);
  if (!e) throw E(404, 'Олдсонгүй');
  if (c.rank < 3 && e.bdate !== bdate()) throw E(403, 'Зөвхөн өнөөдрийн зарлагыг устгана');
  if (e.barter) for (const l of JSON.parse(e.barter)) stockMove(l.stock_id, l.qty, 'barter-undo', 'exp:' + e.id, null, c.me.id);
  run('DELETE FROM expenses WHERE id=?', e.id);
  return { ok: 1 };
});

// ----- тайлан -----
on('GET', '/api/report', 2, c => {
  const [f, t] = range(c);
  const P = `c.status='paid' AND c.bdate BETWEEN ? AND ?`;
  const sales = g(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(pay_cash),0) cash, COALESCE(SUM(pay_card),0) card,
    COALESCE(SUM(pay_transfer),0) transfer, COALESCE(SUM(discount),0) discount, COALESCE(SUM(time_charge),0) time FROM checks c WHERE ${P}`, f, t);
  const exp = g(`SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(CASE kind WHEN 'cash' THEN amount END),0) cash,
    COALESCE(SUM(CASE kind WHEN 'transfer' THEN amount END),0) transfer, COALESCE(SUM(CASE kind WHEN 'barter' THEN amount END),0) barter
    FROM expenses WHERE bdate BETWEEN ? AND ?`, f, t);
  const open = g(`SELECT COUNT(*) n FROM checks WHERE status='open'`);
  return {
    from: f, to: t, sales, exp, open: open.n,
    by_cat: q(`SELECT i.cat, SUM(i.qty) qty, SUM(i.qty*i.price) amount FROM items i JOIN checks c ON c.id=i.check_id WHERE i.void=0 AND ${P} GROUP BY i.cat`, f, t),
    top: q(`SELECT i.name, SUM(i.qty) qty, SUM(i.qty*i.price) amount FROM items i JOIN checks c ON c.id=i.check_id WHERE i.void=0 AND ${P} GROUP BY i.name ORDER BY amount DESC LIMIT 40`, f, t),
    by_staff: q(`SELECT COALESCE(s.nick,'QR / бусад') nick, SUM(i.qty*i.price) amount FROM items i JOIN checks c ON c.id=i.check_id LEFT JOIN staff s ON s.id=i.staff_id
                 WHERE i.void=0 AND ${P} GROUP BY i.staff_id ORDER BY amount DESC`, f, t),
    exp_by_cat: q(`SELECT cat, kind, SUM(amount) amount FROM expenses WHERE bdate BETWEEN ? AND ? GROUP BY cat, kind ORDER BY amount DESC`, f, t),
    tips_redeemed: g(`SELECT COALESCE(SUM(count),0) n, COALESCE(SUM(amount),0) amount FROM tips WHERE bdate BETWEEN ? AND ?`, f, t),
    tip_stats: tipStats(),
    shift_pay: g(`SELECT COUNT(*) n, COALESCE(SUM(pay),0) amount FROM attendance WHERE status='present' AND bdate BETWEEN ? AND ?`, f, t),
    voids: g(`SELECT COUNT(*) n, COALESCE(SUM(i.qty*i.price),0) amount FROM items i JOIN checks c ON c.id=i.check_id WHERE i.void=1 AND c.bdate BETWEEN ? AND ?`, f, t),
    checks: q(`SELECT c.id,c.closed_at,c.total,c.pay_cash,c.pay_card,c.pay_transfer,c.discount,c.time_charge,p.name place,s.nick by_nick
               FROM checks c JOIN places p ON p.id=c.place_id LEFT JOIN staff s ON s.id=c.closed_by WHERE ${P} ORDER BY c.id DESC LIMIT 500`, f, t),
    low_stock: q('SELECT name,unit,qty,low FROM stock WHERE active=1 AND qty<=low ORDER BY name'),
  };
});
on('GET', '/api/salary', 3, c => {
  const m = /^\d{4}-\d{2}$/.test(c.qs.get('month') || '') ? c.qs.get('month') : bdate().slice(0, 7);
  const like = m + '-%';
  const rows = q(`SELECT s.id,s.code,s.nick,s.name,s.role,s.pay_type,s.pay_amount,s.active,
      (SELECT COUNT(*) FROM attendance a WHERE a.staff_id=s.id AND a.status='present' AND a.bdate LIKE ?) days,
      (SELECT COALESCE(SUM(pay),0) FROM attendance a WHERE a.staff_id=s.id AND a.bdate LIKE ?) shift_pay,
      (SELECT COALESCE(SUM(count),0) FROM tips t WHERE t.staff_id=s.id AND t.bdate LIKE ?) tip_count,
      (SELECT COALESCE(SUM(amount),0) FROM tips t WHERE t.staff_id=s.id AND t.bdate LIKE ?) tips,
      (SELECT COALESCE(SUM(t.amount),0) FROM tips t JOIN products p ON p.id=t.product_id WHERE t.staff_id=s.id AND p.tip_kind='normal' AND t.bdate LIKE ?) tips_normal,
      (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.staff_id=s.id AND e.cat='salary' AND e.bdate LIKE ?) paid
    FROM staff s ORDER BY s.role, s.nick`, like, like, like, like, like, like)
    .map(r => { const base = r.pay_type === 'month' ? r.pay_amount : r.shift_pay; return { ...r, base, tips_dance: r.tips - r.tips_normal, total: base + r.tips, balance: base + r.tips - r.paid }; })
    .filter(r => r.active || r.days || r.tips || r.paid);
  return { month: m, rows };
});

// нэг ажилтны нэг сарын ирц + цалингийн задаргаа
on('GET', '/api/staffmonth', 2, c => {
  const s = g('SELECT id,code,nick,role,emp_type,pay_type,pay_amount FROM staff WHERE id=?', int(c.qs.get('staff_id')));
  if (!s) throw E(404, 'Ажилтан олдсонгүй');
  const m = /^\d{4}-\d{2}$/.test(c.qs.get('month') || '') ? c.qs.get('month') : bdate().slice(0, 7), like = m + '-%';
  const marks = q('SELECT bdate,pay,note,status FROM attendance WHERE staff_id=? AND bdate LIKE ? ORDER BY bdate', s.id, like), days = marks.filter(x => x.status === 'present');
  const cnt = k => marks.filter(x => x.status === k).length;
  const tips = q(`SELECT t.bdate,t.count,t.amount,p.name product,p.tip_kind kind FROM tips t LEFT JOIN products p ON p.id=t.product_id WHERE t.staff_id=? AND t.bdate LIKE ? ORDER BY t.id`, s.id, like);
  const paid = q(`SELECT bdate,amount,kind,note FROM expenses WHERE staff_id=? AND cat='salary' AND bdate LIKE ? ORDER BY id`, s.id, like);
  const add = (l, k) => l.reduce((a, x) => a + x[k], 0);
  const shift_pay = add(days, 'pay'), base = s.pay_type === 'month' ? s.pay_amount : shift_pay;
  const tn = add(tips.filter(t => t.kind === 'normal'), 'amount'), td = add(tips, 'amount') - tn, pd = add(paid, 'amount');
  return { staff: s, month: m, today: bdate(), days: marks, tips, paid, sum: { sick: cnt('sick'), leave: cnt('leave'), off: cnt('off'), days: days.length, shift_pay, base, tips_dance: td, tips_normal: tn, total: base + td + tn, paid: pd, balance: base + td + tn - pd } };
});

// ----- тохиргоо -----
on('GET', '/api/settings', 3, () => ({ club: setting('club'), cutoff: int(setting('cutoff'), 8), tip_share: int(setting('tip_share'), 100),
  base_url: setting('base_url', ''), qr_order: qrOrdering() ? 1 : 0, paper: setting('paper', '80'), lan: lanUrl(), places: q(`SELECT id,name,kind,token FROM places WHERE active=1 AND kind<>'counter' ORDER BY sort,id`) }));
on('POST', '/api/settings', 3, c => {
  const b = c.b;
  if (str(b.club, 60)) setSetting('club', str(b.club, 60));
  setSetting('cutoff', Math.min(12, Math.max(0, int(b.cutoff, 8))));
  setSetting('tip_share', Math.min(100, Math.max(0, int(b.tip_share, 100))));
  setSetting('base_url', str(b.base_url, 200).replace(/\/+$/, ''));
  setSetting('paper', b.paper === '58' ? '58' : '80');
  setSetting('qr_order', b.qr_order === 0 || b.qr_order === false ? '0' : '1');
  return { ok: 1 };
});

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', d => { n += d.length; if (n > 1e6) { reject(E(413, 'Хэт том')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(E(400, 'JSON буруу')); } });
    req.on('error', reject);
  });
}
// Шууд холболт (SSE): аль нэг төхөөрөмж дээр өөрчлөлт гармагц бусад бүх дэлгэц шинэчлэгдэнэ.
const live = new Set();
function broadcast() { for (const r of live) r.write('data: x\n\n'); }
setInterval(() => { for (const r of live) r.write(': ping\n\n'); }, 25000).unref();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/events') {
        const s0 = (/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1];
        if (!s0 || !g('SELECT 1 x FROM sessions WHERE token=?', s0)) return send(401, { error: 'Нэвтэрнэ үү' });
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(': ok\n\n'); live.add(res); req.on('close', () => live.delete(res));
        return;
      }
      let m;
      const r = routes.find(r => r.m === req.method && (m = r.re.exec(url.pathname)));
      if (!r) return send(404, { error: 'Олдсонгүй' });
      const sid = (/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1];
      const me = sid ? g('SELECT s.* FROM sessions x JOIN staff s ON s.id=x.staff_id WHERE x.token=? AND s.active=1', sid) : null;
      const rank = me ? RANK[me.role] || 0 : -1;
      if (r.rank >= 1 && !me) return send(401, { error: 'Нэвтэрнэ үү' });
      if (rank < r.rank) return send(403, { error: 'Эрх хүрэхгүй' });
      const c = { req, res, me, rank, sid, qs: url.searchParams, p: m.slice(1).map(Number), b: req.method === 'POST' ? await readBody(req) : {} };
      if (!c.b || typeof c.b !== 'object') c.b = {};
      if (req.method !== 'POST') return send(200, r.fn(c));
      const out = tx(() => r.fn(c));
      send(200, out);
      if (url.pathname !== '/api/login') broadcast();
      return;
    }
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    if (url.pathname === '/vendor/qrcode.js') return sendFile(res, path.join(__dirname, 'node_modules', 'qrcode-generator', 'dist', 'qrcode.js'));
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(PUB, rel);
    if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
    sendFile(res, file);
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    send(typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Серверийн алдаа' });
  }
});
server.listen(PORT, () => {
  console.log(`BB club POS: http://localhost:${PORT}   (сүлжээнд: ${lanUrl()})`);
  const f = path.join(DATA, 'admin-login.txt');
  if (fs.existsSync(f)) console.log('Захирлын PIN: ' + f);
});
