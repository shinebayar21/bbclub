'use strict';
// Туршилтын өгөгдлөөр дүүргэх:  node seed-demo.js --force
// АНХААР: захирлаас бусад бүх ажилтан, цэс, агуулах, тооцоо, ирц, tip, зарлагыг устгаад шинээр үүсгэнэ.
// Серверийг зогсоосон үед ажиллуулна. Туршилтын PIN-үүд data\demo-login.txt файлд бичигдэнэ.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const db = new DatabaseSync(path.join(DATA, 'bbclub.db'));
const q = (s, ...p) => db.prepare(s).all(...p), g = (s, ...p) => db.prepare(s).get(...p);
const run = (s, ...p) => Number(db.prepare(s).run(...p).lastInsertRowid);
if (!process.argv.includes('--force')) { console.log('Одоо байгаа өгөгдлийг устгана. Зөвшөөрч байвал:  node seed-demo.js --force'); process.exit(1); }

const set = k => (g('SELECT v FROM settings WHERE k=?', k) || {}).v;
const hpin = pin => crypto.createHmac('sha256', set('secret')).update(String(pin)).digest('hex');
const CUT = Number(set('cutoff') || 8), SHARE = Number(set('tip_share') || 100);
const pad = n => String(n).padStart(2, '0');
const bdate = ts => { const d = new Date(ts - CUT * 3600e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = a => a[rnd(0, a.length - 1)];
const chance = p => Math.random() < p;
const MIN = 60000, now = Date.now();

db.exec('BEGIN IMMEDIATE');
for (const t of ['items', 'checks', 'qr_orders', 'tips', 'attendance', 'expenses', 'stock_moves', 'stock', 'products']) db.exec('DELETE FROM ' + t);
db.exec(`DELETE FROM sessions WHERE staff_id IN (SELECT id FROM staff WHERE role<>'director'); DELETE FROM staff WHERE role<>'director';`);
const director = g(`SELECT id FROM staff WHERE role='director' ORDER BY id`).id;

// ---------- ажилчид ----------
const pins = new Set(), logins = [];
const newPin = () => { for (;;) { const p = String(crypto.randomInt(1000, 10000)); if (!pins.has(p) && !g('SELECT id FROM staff WHERE pin=?', hpin(p))) { pins.add(p); return p; } } };
function staff(nick, code, name, phone, role, emp, pay_type, pay, login) {
  const pin = login ? newPin() : null;
  if (pin) logins.push(`${nick} (${code}) — ${role}: ${pin}`);
  return run('INSERT INTO staff(code,nick,name,phone,role,emp_type,pay_type,pay_amount,pin,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    code, nick, name, phone, role, emp, pay_type, pay, pin ? hpin(pin) : null, now - 40 * 864e5);
}
const seniors = [staff('Тэмүүлэн', 'S01', 'Бат-Эрдэнийн Тэмүүлэн', '99110001', 'senior', 'core', 'month', 1800000, 1),
  staff('Номин', 'S02', 'Ганболдын Номин', '99110002', 'senior', 'shift', 'shift', 80000, 1)];
const waiters = [staff('Билгүүн', 'W01', 'Доржийн Билгүүн', '88110003', 'waiter', 'core', 'shift', 50000, 1),
  staff('Анужин', 'W02', 'Энхбаярын Анужин', '88110004', 'waiter', 'core', 'shift', 50000, 1),
  staff('Тэргэл', 'W03', 'Пүрэвийн Тэргэл', '88110005', 'waiter', 'shift', 'shift', 50000, 1)];
const cook = staff('Баяраа', 'K01', 'Цэрэнгийн Баярмаа', '95110006', 'cook', 'core', 'month', 1500000, 1);
const dancers = [['Луна', 'B01', 'Отгонбаярын Мишээл'], ['Анжел', 'B02', 'Батын Сувд'], ['Мия', 'B03', 'Гантулгын Марал'], ['Кристал', 'B04', 'Эрдэнийн Хулан'],
  ['Жасмин', 'B05', 'Мөнхийн Сондор'], ['Никки', 'B06', 'Болдын Номундарь'], ['Вики', 'B07', 'Түвшингийн Ариунзул']]
  .map(([n, c, r], i) => staff(n, c, r, '8011' + pad(i + 10) + '07', 'dancer', i < 4 ? 'core' : 'shift', 'shift', i < 4 ? 50000 : 40000, 0));
const others = [staff('DJ Mako', 'O01', 'Сүхбатын Мандах', '99110020', 'other', 'shift', 'shift', 70000, 0),
  staff('Ганаа', 'O02', 'Лхагвын Ганбаатар (хамгаалагч)', '99110021', 'other', 'core', 'month', 1200000, 0),
  staff('Оюунаа', 'O03', 'Дашийн Оюунчимэг (цэвэрлэгч)', '99110022', 'other', 'core', 'month', 900000, 0)];
const allStaff = [...seniors, ...waiters, cook, ...dancers, ...others];

// ---------- агуулах, цэс ----------
const ST = {}, used = {};
const stock = (key, name, unit, low) => { ST[key] = { id: run('INSERT INTO stock(name,unit,qty,low) VALUES(?,?,0,?)', name, unit, low), low, name, unit }; used[key] = 0; };
stock('sengur', 'Сэнгүр шар айраг', 'pcs', 48); stock('heineken', 'Heineken', 'pcs', 24); stock('chinggis', 'Чингис архи', 'g', 3000);
stock('jameson', 'Jameson виски', 'g', 2100); stock('jd', "Jack Daniel's виски", 'g', 2100); stock('tequila', 'Текила', 'g', 1400);
stock('champ', 'Шампанск (лонх)', 'pcs', 6); stock('wine', 'Улаан дарс (лонх)', 'pcs', 6); stock('cola', 'Кола', 'pcs', 24);
stock('water', 'Ус', 'pcs', 24); stock('redbull', 'Red Bull', 'pcs', 24); stock('juice', 'Жүүс', 'pcs', 12);
stock('chicken', 'Тахианы далавч', 'g', 3000); stock('beef', 'Үхрийн мах', 'g', 3000); stock('potato', 'Төмс', 'g', 5000);
stock('fruit', 'Жимс', 'g', 4000); stock('cheese', 'Бяслаг', 'g', 1500); stock('nuts', 'Самар', 'g', 1500);
const PR = []; let sort = 0;
const prod = (name, cat, price, sk, sq, w, maxq = 1) => PR.push({ id: run('INSERT INTO products(name,cat,price,stock_id,stock_qty,sort) VALUES(?,?,?,?,?,?)', name, cat, price, sk ? ST[sk].id : null, sq || 1, ++sort), name, cat, price, sk, sq: sq || 1, w, maxq });
prod('Сэнгүр', 'drink', 12000, 'sengur', 1, 20, 6); prod('Heineken', 'drink', 15000, 'heineken', 1, 12, 5);
prod('Чингис 50гр', 'drink', 8000, 'chinggis', 50, 10, 6); prod('Чингис лонх 0.5', 'drink', 80000, 'chinggis', 500, 5);
prod('Jameson 50гр', 'drink', 18000, 'jameson', 50, 7, 4); prod('Jameson лонх 0.7', 'drink', 230000, 'jameson', 700, 2);
prod("Jack Daniel's 50гр", 'drink', 20000, 'jd', 50, 5, 4); prod("Jack Daniel's лонх 0.7", 'drink', 260000, 'jd', 700, 2);
prod('Текила шот', 'drink', 15000, 'tequila', 50, 5, 6); prod('Шампанск лонх', 'drink', 150000, 'champ', 1, 2);
prod('Улаан дарс лонх', 'drink', 120000, 'wine', 1, 2); prod('BB Special коктейль', 'drink', 25000, null, 1, 6, 3);
prod('Red Bull', 'drink', 12000, 'redbull', 1, 6, 4); prod('Кола', 'drink', 5000, 'cola', 1, 9, 4);
prod('Жүүс', 'drink', 6000, 'juice', 1, 4, 3); prod('Ус', 'drink', 3000, 'water', 1, 7, 4);
prod('Жимсний таваг', 'food', 45000, 'fruit', 600, 6); prod('Махан таваг', 'food', 65000, 'beef', 400, 5);
prod('Тахианы далавч', 'food', 28000, 'chicken', 300, 6, 2); prod('Шарсан төмс', 'food', 15000, 'potato', 250, 7, 2);
prod('Бяслагны таваг', 'food', 38000, 'cheese', 200, 3); prod('Самрын таваг', 'food', 18000, 'nuts', 150, 5, 2);
prod('Пицца', 'food', 35000, null, 1, 3);
prod('Бүжгийн tip', 'tip', 10000, null, 1, 0); prod('VIP бүжгийн tip', 'tip', 50000, null, 1, 0); prod('Энгийн tip', 'tip', 5000, null, 1, 0);
db.exec(`UPDATE products SET tip_kind='normal' WHERE name='Энгийн tip'`);
prod('Кальян', 'other', 60000, null, 1, 3); prod('Тамхи', 'other', 12000, null, 1, 3);
const P = name => PR.find(p => p.name === name);
// сетүүд: хэд хэдэн зүйл нэг үнээр
const mkSet = (name, price, parts, w) => {
  const set = parts.map(([n, qty]) => [P(n), qty]);
  PR.push({ id: run(`INSERT INTO products(name,cat,price,stock_qty,sort,set_items) VALUES(?,'set',?,1,?,?)`, name, price, -10 + PR.length, JSON.stringify(set.map(([p, qty]) => ({ product_id: p.id, qty })))), name, cat: 'set', price, sk: null, sq: 1, w, maxq: 1, set });
};
mkSet('VIP сет', 350000, [["Jack Daniel's лонх 0.7", 1], ['Red Bull', 4], ['Жимсний таваг', 1], ['Бяслагны таваг', 1]], 2);
mkSet('Пати сет', 160000, [['Чингис лонх 0.5', 1], ['Сэнгүр', 6], ['Кола', 2], ['Самрын таваг', 1]], 3);
mkSet('Шар айрагны сет', 75000, [['Сэнгүр', 5], ['Шарсан төмс', 1], ['Тахианы далавч', 1]], 3);
const menuPool = PR.flatMap(p => Array(p.w).fill(p));
const TIP = P('Бүжгийн tip'), VTIP = P('VIP бүжгийн tip'), NTIP = P('Энгийн tip');

const places = q('SELECT * FROM places WHERE active=1 ORDER BY sort,id');
const PL = name => places.find(p => p.name === name);
const timeCharge = (min, rate) => Math.ceil(min * rate / 60 / 100) * 100;

function addItem(check, p, qty, ts, by, o = {}) {
  const id = run('INSERT INTO items(check_id,product_id,name,cat,price,qty,staff_id,ts,src,ready_at,served_at,void,void_by,void_at,void_kind,ack) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    check, p.id, p.name, p.cat, p.price, qty, by, ts, o.src || 'staff', o.pending ? null : o.ready ?? ts + 4 * MIN, o.pending || o.unserved ? null : ts + 6 * MIN,
    o.void ? 1 : 0, o.void ? o.void : null, o.void ? ts + 3 * MIN : null, o.void ? 'cancel' : null, o.void ? 1 : 0);
  if (p.sk && !o.void) { used[p.sk] += p.sq * qty; run('INSERT INTO stock_moves(stock_id,qty,type,ref,note,ts,by_id) VALUES(?,?,?,?,?,?,?)', ST[p.sk].id, -p.sq * qty, 'sale', 'check:' + check, p.name, ts, by); }
  for (const [cp, n] of p.set || []) { // сетийн бүрдэл: үнэгүй мөр, үлдэгдэл хасна
    run('INSERT INTO items(check_id,product_id,name,cat,price,qty,staff_id,ts,src,ready_at,served_at,void,void_by,void_at,void_kind,ack,parent_id) VALUES(?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?)',
      check, cp.id, '↳ ' + cp.name, cp.cat, n * qty, by, ts, 'staff', o.pending ? null : ts + 4 * MIN, o.pending ? null : ts + 6 * MIN, o.void ? 1 : 0, o.void ? o.void : null, o.void ? ts + 3 * MIN : null, o.void ? 'cancel' : null, o.void ? 1 : 0, id);
    if (cp.sk && !o.void) { used[cp.sk] += cp.sq * n * qty; run('INSERT INTO stock_moves(stock_id,qty,type,ref,note,ts,by_id) VALUES(?,?,?,?,?,?,?)', ST[cp.sk].id, -cp.sq * n * qty, 'sale', 'check:' + check, p.name + ': ' + cp.name, ts, by); }
  }
  return o.void ? 0 : p.price * qty;
}

// ---------- 14 хоногийн түүх + өнөөдөр ----------
const today = bdate(now), [ty, tm, td] = today.split('-').map(Number);
const dayStart = k => new Date(ty, tm - 1, td - k, 20, 0, 0).getTime(); // k өдрийн өмнөх орой 20:00
let nChecks = 0;
for (let k = 14; k >= 0; k--) {
  const start = dayStart(k), bd = bdate(start + MIN), dow = new Date(start).getDay(), weekend = dow === 5 || dow === 6;
  const span = k ? 7 * 60 : Math.floor((now - start) / MIN) - 70; // өнөөдөр бол одоогоос 70 минутын өмнө хүртэл
  const senior = seniors[k % 3 === 0 ? 1 : 0];
  // ирц
  const here = allStaff.filter(id => chance(g('SELECT pay_type FROM staff WHERE id=?', id).pay_type === 'month' ? .96 : .82) || id === senior);
  for (const id of here) {
    const s = g('SELECT pay_type,pay_amount FROM staff WHERE id=?', id);
    run('INSERT INTO attendance(staff_id,bdate,pay,note,by_id,ts) VALUES(?,?,?,?,?,?)', id, bd, s.pay_type === 'shift' ? s.pay_amount : 0, '', senior, start - 20 * MIN);
  }
  const wOn = waiters.filter(w => here.includes(w)); if (!wOn.length) wOn.push(waiters[0]);
  const dOn = dancers.filter(d => here.includes(d));
  let tipSold = 0, vtipSold = 0, ntipSold = 0;
  if (span > 30) {
    for (let n = weekend ? rnd(22, 30) : rnd(11, 18), i = 0; i < n; i++) {
      const pl = pick(places), w = pick(wOn), opened = start + rnd(0, Math.max(1, span - 20)) * MIN, stay = rnd(35, 170);
      const closed = Math.min(opened + stay * MIN, k ? opened + stay * MIN : now - 15 * MIN);
      const check = run(`INSERT INTO checks(place_id,status,opened_at,opened_by,time_start,bdate) VALUES(?,'paid',?,?,?,?)`, pl.id, opened, w, pl.hourly_rate ? opened : null, bd);
      let sum = 0;
      for (let l = rnd(2, pl.kind === 'hall' ? 5 : 7); l > 0; l--) {
        const p = pick(menuPool);
        sum += addItem(check, p, rnd(1, p.maxq), opened + rnd(1, Math.max(2, stay - 15)) * MIN, w, { void: chance(.015) ? senior : 0 });
      }
      if (chance(pl.kind === 'hall' ? .45 : .7)) { const c = rnd(1, pl.kind === 'hall' ? 6 : 12); tipSold += c; sum += addItem(check, TIP, c, opened + rnd(10, 30) * MIN, w); }
      if (pl.kind !== 'hall' && chance(.3)) { const c = rnd(1, 3); vtipSold += c; sum += addItem(check, VTIP, c, opened + rnd(15, 40) * MIN, w); }
      if (chance(.3)) { const c = rnd(1, 4); ntipSold += c; sum += addItem(check, NTIP, c, opened + rnd(20, 30) * MIN, w); } // зөөгчид өгөх энгийн tip
      const time = pl.hourly_rate ? timeCharge(Math.round((closed - opened) / MIN), pl.hourly_rate) : 0;
      const disc = chance(.08) ? pick([5000, 10000, 20000]) : 0, total = Math.max(0, sum + time - disc), r = Math.random();
      let cash = 0, card = 0, tr = 0;
      if (r < .42) cash = total; else if (r < .78) card = total; else if (r < .94) tr = total; else { cash = Math.round(total * .4 / 1000) * 1000; card = total - cash; }
      run('UPDATE checks SET closed_at=?, closed_by=?, time_charge=?, discount=?, total=?, pay_cash=?, pay_card=?, pay_transfer=?, bdate=? WHERE id=?',
        closed, senior, time, Math.min(disc, sum + time), total, cash, card, tr, bdate(closed), check);
      nChecks++;
    }
  }
  // tip тасалбар хураалт: өмнөх өдрүүдэд бараг бүгд, өнөөдөр хагас нь
  const part = (total, people, prod) => {
    let left = Math.floor(total * (k ? rnd(92, 100) : 55) / 100);
    const list = [...people].sort(() => Math.random() - .5);
    list.forEach((id, i) => {
      const c = i === list.length - 1 ? left : Math.min(left, rnd(0, Math.ceil(left / (list.length - i) * 1.8)));
      if (c > 0) { left -= c; run('INSERT INTO tips(staff_id,product_id,count,unit_value,share_pct,amount,ts,bdate,by_id,note) VALUES(?,?,?,?,?,?,?,?,?,?)',
        id, prod.id, c, prod.price, SHARE, Math.round(c * prod.price * SHARE / 100), k ? start + rnd(420, 470) * MIN : now - rnd(5, 40) * MIN, bd, senior, ''); }
    });
  };
  if (dOn.length) { part(tipSold, dOn, TIP); part(vtipSold, dOn.slice(0, 2), VTIP); }
  part(ntipSold, wOn, NTIP);
  // хүнсний өдөр тутмын худалдан авалт
  if (k % 3 === 1) run('INSERT INTO expenses(ts,bdate,cat,kind,amount,note,by_id) VALUES(?,?,?,?,?,?,?)', start - 90 * MIN, bdate(start - 90 * MIN), 'purchase', 'cash', rnd(22, 42) * 10000, 'Хүнс: мах, жимс, ногоо (зах)', senior);
}

// ---------- зарлага ----------
const exp = (k, cat, kind, amount, note, staff_id = null, barter = null) => {
  const ts = dayStart(k) - rnd(60, 300) * MIN;
  const id = run('INSERT INTO expenses(ts,bdate,cat,kind,amount,note,staff_id,by_id,barter) VALUES(?,?,?,?,?,?,?,?,?)', ts, bdate(ts), cat, kind, amount, note, staff_id, kind === 'transfer' ? director : seniors[0], barter ? JSON.stringify(barter) : null);
  for (const l of barter || []) { used[l.key] += l.qty; run('INSERT INTO stock_moves(stock_id,qty,type,ref,note,ts,by_id) VALUES(?,?,?,?,?,?,?)', l.stock_id, -l.qty, 'barter', 'exp:' + id, note, ts, seniors[0]); }
};
const bl = (key, qty) => ({ key, stock_id: ST[key].id, name: ST[key].name, unit: ST[key].unit, qty });
exp(14, 'purchase', 'transfer', 7400000, 'Нийлүүлэгч: архи, виски, шар айраг, ундаа');
exp(12, 'rent', 'transfer', 8000000, '12-р сарын түрээс');
exp(11, 'ads', 'transfer', 350000, 'Facebook / Instagram boost');
exp(9, 'utility', 'transfer', 680000, 'Цахилгаан, ус, интернэт');
exp(8, 'ads', 'barter', 460000, 'Инфлюенсер реклам — 2 лонх Jameson өгсөн', null, [bl('jameson', 1400)]);
exp(7, 'repair', 'cash', 180000, 'Караоке 2 микрофон засвар');
exp(6, 'purchase', 'transfer', 3900000, 'Нийлүүлэгч: шар айраг, Red Bull, шампанск');
exp(5, 'salary', 'cash', 200000, 'Урьдчилгаа', waiters[0]);
exp(4, 'ads', 'cash', 250000, 'Флаер хэвлэл, тараалт');
exp(3, 'salary', 'cash', 150000, 'Урьдчилгаа', dancers[0]);
exp(3, 'ads', 'barter', 300000, 'Радио реклам — 2 шампанск өгсөн', null, [bl('champ', 2)]);
exp(2, 'salary', 'cash', 300000, 'Урьдчилгаа', seniors[1]);
exp(1, 'other', 'cash', 95000, 'Цэвэрлэгээний материал, салфетка');
exp(1, 'salary', 'cash', 100000, 'Урьдчилгаа', dancers[2]);

// ---------- өнөөдрийн нээлттэй тооцоонууд (касс, гал тогоо, баарны дэлгэцэнд харагдана) ----------
const sn = seniors[0], [w1, w2, w3] = waiters;
const open = (place, minsAgo, by) => { const pl = PL(place), t = now - minsAgo * MIN; return run(`INSERT INTO checks(place_id,status,opened_at,opened_by,time_start,bdate) VALUES(?,'open',?,?,?,?)`, pl.id, t, by, pl.hourly_rate ? t : null, bdate(t)); };
let c = open('Ширээ 2', 42, w1);
addItem(c, P('Сэнгүр'), 4, now - 41 * MIN, w1); addItem(c, TIP, 3, now - 30 * MIN, w1);
addItem(c, P('Махан таваг'), 1, now - 6 * MIN, w1, { pending: 1 }); addItem(c, P('Jameson 50гр'), 2, now - 2 * MIN, w1, { pending: 1 });
c = open('Ширээ 5', 35, w2);
addItem(c, P('Heineken'), 3, now - 34 * MIN, w2); addItem(c, P('Тахианы далавч'), 2, now - 17 * MIN, w2, { pending: 1 });
addItem(c, P('Шарсан төмс'), 1, now - 17 * MIN, w2, { ready: now - 1 * MIN, unserved: 1 }); addItem(c, P('BB Special коктейль'), 2, now - 90000, w2, { pending: 1 });
c = open('VIP 1', 55, w3);
addItem(c, P("Jack Daniel's лонх 0.7"), 1, now - 54 * MIN, w3); addItem(c, P('Шампанск лонх'), 1, now - 50 * MIN, w3); addItem(c, P('Red Bull'), 4, now - 50 * MIN, w3);
addItem(c, P('Жимсний таваг'), 1, now - 48 * MIN, w3); addItem(c, VTIP, 2, now - 25 * MIN, w3); addItem(c, TIP, 10, now - 20 * MIN, w3);
addItem(c, P('Бяслагны таваг'), 1, now - 4 * MIN, w3, { pending: 1 }); addItem(c, P('Пати сет'), 1, now - 3 * MIN, w3, { pending: 1 });
c = open('Караоке 1', 26, w2);
addItem(c, P('Сэнгүр'), 6, now - 25 * MIN, w2); addItem(c, P('Чингис лонх 0.5'), 1, now - 25 * MIN, w2); addItem(c, P('Кола'), 2, now - 25 * MIN, w2);
addItem(c, P('Самрын таваг'), 2, now - 70000, w2, { pending: 1 }); addItem(c, P('Пицца'), 1, now - 70000, w2, { pending: 1 });
c = open('Ширээ 8', 12, w1);
addItem(c, P('Текила шот'), 4, now - 11 * MIN, sn); addItem(c, P('Ус'), 2, now - 11 * MIN, sn);
const qrLines = [['Heineken', 2], ['Кола', 2], ['Бүжгийн tip', 2]].map(([n, qty]) => ({ product_id: P(n).id, name: n, price: P(n).price, qty }));
run('INSERT INTO qr_orders(place_id,body,ts) VALUES(?,?,?)', PL('Ширээ 7').id, JSON.stringify(qrLines), now - 40000);

// ---------- агуулахын орлого, эцсийн үлдэгдэл ----------
const LOW = ['redbull', 'chicken']; // жишээ болгож доод хэмжээнээс бага үлдээнэ
for (const [key, s] of Object.entries(ST)) {
  const step = s.unit === 'g' ? 100 : 1, round = v => Math.ceil(v / step) * step;
  const remain = round(LOW.includes(key) ? s.low * .4 : s.low * (1.6 + Math.random() * 2.5));
  const first = round(used[key] * .6 + s.low), second = round(used[key] + remain - first);
  run('INSERT INTO stock_moves(stock_id,qty,type,note,ts,by_id) VALUES(?,?,?,?,?,?)', s.id, first, 'in', 'Нийлүүлэгчээс', dayStart(14) - 240 * MIN, seniors[0]);
  if (second > 0) run('INSERT INTO stock_moves(stock_id,qty,type,note,ts,by_id) VALUES(?,?,?,?,?,?)', s.id, second, 'in', 'Нийлүүлэгчээс', dayStart(6) - 200 * MIN, seniors[0]);
  run('UPDATE stock SET qty=? WHERE id=?', Math.round((first + Math.max(0, second) - used[key]) * 1000) / 1000, s.id);
}
run('INSERT INTO stock_moves(stock_id,qty,type,note,ts,by_id) VALUES(?,?,?,?,?,?)', ST.sengur.id, -3, 'out', 'Хагарсан', dayStart(2) + 200 * MIN, seniors[1]);
run('UPDATE stock SET qty=qty-3 WHERE id=?', ST.sengur.id);
db.exec('COMMIT');

fs.writeFileSync(path.join(DATA, 'demo-login.txt'), 'BB club POS — туршилтын ажилчдын PIN\n(захирлын PIN: admin-login.txt)\n\n' + logins.join('\n') + '\n\nБүжигчид, DJ, хамгаалагч, цэвэрлэгч нэвтрэхгүй тул PIN-гүй.\n');
console.log(`Бэлэн: ${allStaff.length} ажилтан, ${PR.length} цэс, ${Object.keys(ST).length} бараа, ${nChecks} төлөгдсөн тооцоо, 5 нээлттэй тооцоо. PIN-үүд: ${path.join(DATA, 'demo-login.txt')}`);
