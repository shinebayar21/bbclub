'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => (Math.round(n) || 0).toLocaleString('en-US') + '₮';
const qf = n => (Math.round(n * 1000) / 1000).toLocaleString('en-US');
const unit = u => u === 'g' ? 'гр' : 'ш';
const dur = m => m >= 60 ? Math.floor(m / 60) + 'ц ' + (m % 60) + 'м' : m + 'м';
const p2 = n => String(n).padStart(2, '0');
const tm = ts => { const d = new Date(ts); return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const KIND = { counter: 'Ширээгүй борлуулалт', hall: 'Заал', vip: 'VIP өрөө', karaoke: 'Караоке өрөө' };
const CAT = { set: 'Сет', drink: 'Уух юм', food: 'Хоол', tip: 'Tip', other: 'Бусад' };
const ROLE = { director: 'Захирал', senior: 'Кассчин (ахлах)', waiter: 'Зөөгч', cook: 'Гал тогоо', dancer: 'Бүжигчин', other: 'Бусад' };
const RANK = { director: 3, senior: 2, waiter: 1, cook: 1, dancer: 0, other: 0 };
const ECAT = { ads: 'Реклам', salary: 'Цалин / урьдчилгаа', purchase: 'Бараа татан авалт', rent: 'Түрээс', utility: 'Ашиглалтын зардал', repair: 'Засвар', other: 'Бусад' };
const EKIND = { cash: 'Бэлэн мөнгө', transfer: 'Шилжүүлэг', barter: 'Бартер (бараагаар)' };
const MOVE = { in: 'Орлого', out: 'Хорогдол', count: 'Тооллого', barter: 'Бартер', 'barter-undo': 'Бартер буцаалт', void: 'Буцаалт' };
const NAV = [['order', 'Касс', 1], ['kitchen', 'Гал тогоо', 3], ['att', 'Ирц', 2], ['tips', 'Tip', 2], ['exp', 'Зарлага', 2], ['stock', 'Агуулах', 2], ['report', 'Тайлан', 2], ['salary', 'Цалин', 3], ['admin', 'Тохиргоо', 3]];

let me = null, S = null, view = 'floor', cur = null, cart = new Map(), cat = 'all', pollT = null, lastQr = 0, pin = '', es = null, seen = null;
const LIVE = ['kitchen']; // өөрөө шинэчлэгддэг дэлгэцүүд
const isCook = () => me && me.role === 'cook';
const navList = () => isCook() ? [['kitchen', 'Гал тогоо', 1]] : NAV.filter(n => rank() >= n[2]);
// шинэ зүйл ирсэн эсэхийг мэдэх тэмдэглэгээ
const marks = () => ({ qr: Math.max(0, ...S.qr.map(o => o.id)), ready: Math.max(0, ...S.ready.filter(i => rank() >= 2 || i.staff_id === me.id).map(i => i.id)), kitchen: S.prep.kitchen.mx, bar: 0, kc: S.prep.kitchen.cmx, bc: 0, al: [...S.qr, ...S.ready, ...S.nostock].map(x => x.id).join(), so: S.products.filter(p => p.soldout).map(p => p.id).join(), feed: Math.max(0, ...S.feed.map(f => f.id)),
  ns: Math.max(0, ...S.nostock.filter(i => rank() >= 2 || i.staff_id === me.id).map(i => i.id)) });
let F = {}; // харагдацын шүүлтүүр (огноо гэх мэт)
const rank = () => me ? RANK[me.role] || 0 : 0;

async function api(path, body, quiet) {
  const r = await fetch('/api' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { showLogin(); throw new Error('auth'); }
  if (!r.ok) { if (!quiet) toast(j.error || 'Алдаа гарлаа'); throw new Error(j.error || 'error'); }
  return j;
}
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => el.style.display = 'none', 2600); }
function modal(html) { $('#modal').innerHTML = `<div class="modal" onclick="if(event.target===this)closeModal()"><div>${html}</div></div>`; }
function closeModal() { $('#modal').innerHTML = ''; }
let askFn;
function ask(text, fn) { askFn = fn; modal(`<h3>${esc(text)}</h3><div class="btns"><button class="ghost" onclick="closeModal()">Үгүй</button><button class="primary" onclick="closeModal();askFn()">Тийм</button></div>`); }
let actx;
function beep(n = 1) {
  try {
    actx ||= new AudioContext(); actx.resume();
    for (let i = 0; i < n; i++) { const o = actx.createOscillator(), g = actx.createGain(); o.connect(g); g.connect(actx.destination); o.frequency.value = i % 2 ? 1175 : 880; g.gain.value = .25; o.start(actx.currentTime + i * .28); o.stop(actx.currentTime + i * .28 + .2); }
  } catch { }
}
// Дуу болон хөтчийн мэдэгдлийг эхний даралтаар идэвхжүүлнэ (iPad дээр заавал нэг дарсан байх ёстой).
document.addEventListener('pointerdown', () => {
  try { actx ||= new AudioContext(); actx.resume(); } catch { }
  if (window.Notification && Notification.permission === 'default' && me && rank() >= 2) Notification.requestPermission();
  unread = 0; document.title = 'BB club POS';
});
// ----- кассын мэдэгдэл -----
let unread = 0;
const NT = { order: ['🧾', 'Шинэ захиалга'], ready: ['✅', 'Бэлэн боллоо'], nostock: ['❌', 'Гарахгүй'], qr: ['📱', 'QR'] };
function notify(f) {
  const [ic, tt] = NT[f.type] || ['🔔', ''];
  beep(f.type === 'order' ? 1 : 3);
  let box = $('#notes'); if (!box) { box = document.createElement('div'); box.id = 'notes'; document.body.append(box); }
  const el = document.createElement('div'); el.className = 'note n-' + f.type;
  el.innerHTML = `<b>${ic} ${tt} · ${esc(f.place)}</b><div>${esc(f.text)}</div><small>${esc(f.by || '')} ${hms(f.ts)}</small>`;
  el.onclick = () => el.remove(); box.prepend(el); setTimeout(() => el.remove(), 20000);
  if (document.hidden) { unread++; document.title = `(${unread}) 🔔 BB club POS`; }
  try { if (window.Notification && Notification.permission === 'granted' && document.hidden) new Notification(`${tt} · ${f.place}`, { body: f.text + (f.by ? ' — ' + f.by : '') }); } catch { }
}
function feedModal() {
  modal(`<h3>Сүүлийн мэдэгдлүүд</h3>${[...S.feed].reverse().map(f => `<div class="row"><span><b>${(NT[f.type] || ['🔔'])[0]} ${esc(f.place)}</b> ${esc(f.text)}</span><small class="mute nowrap">${esc(f.by || '')} ${hms(f.ts)}</small></div>`).join('') || '<div class="mute">Одоогоор алга</div>'}
    <div class="btns"><button class="ghost" onclick="closeModal()">Хаах</button></div>`);
}

// ---------- нэвтрэх ----------
function showLogin() {
  clearInterval(pollT); if (es) { es.close(); es = null; } me = null; pin = ''; closeModal(); document.body.className = '';
  app.innerHTML = `<div class="login"><h1 class="neon">${esc(S?.club || 'BB club')}</h1><input id="lcode" class="lcode" placeholder="Код (жишээ: W01)" autocomplete="username" autocapitalize="characters" value="${esc(localStorage.bbcode || '')}">
    <div class="mute">Кодоо бичээд PIN-ээ оруулна уу</div>
    <div class="dots">${[0, 1, 2, 3].map(i => `<i id="d${i}"></i>`).join('')}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button onclick="key('${n}')">${n}</button>`).join('')}<span></span><button onclick="key('0')">0</button><button onclick="key('x')">⌫</button></div></div>`;
}
async function key(k) {
  if (me) return;
  if (k === 'x') pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
  [0, 1, 2, 3].forEach(i => $('#d' + i)?.classList.toggle('on', i < pin.length));
  if (pin.length === 4) {
    const p = pin; pin = '';
    const code = ($('#lcode')?.value || '').trim();
    if (!code) { [0, 1, 2, 3].forEach(i => $('#d' + i)?.classList.remove('on')); $('#lcode')?.focus(); return toast('Эхлээд кодоо бичнэ үү'); }
    try { await api('/login', { code, pin: p }); localStorage.bbcode = code; await boot(); } catch { [0, 1, 2, 3].forEach(i => $('#d' + i)?.classList.remove('on')); }
  }
}
document.addEventListener('keydown', e => { if (e.target?.id === 'lcode') return; if (!me && /^\d$/.test(e.key)) key(e.key); else if (!me && e.key === 'Backspace') key('x'); });
async function logout() { await api('/logout', {}); S = null; showLogin(); }

async function boot() {
  try { S = await api('/state', null, true); } catch { return showLogin(); }
  me = S.me; seen = marks();
  if (isCook()) { view = 'kitchen'; render(); } else newSale(); // нэвтэрмэгц шууд зарах дэлгэц
  clearInterval(pollT);
  pollT = setInterval(poll, 15000); // нөөц; үндсэндээ доорх шууд холболтоор шинэчлэгдэнэ
  if (es) es.close();
  es = new EventSource('/api/events');
  es.onmessage = poll;
  es.onopen = poll; // холболт сэргэх бүрт алдсанаа нөхнө
  keepAwake();
}
async function poll() {
  if (!me) return;
  try { S = await api('/state', null, true); } catch { return; }
  const m = marks();
  if (rank() >= 2) S.feed.filter(f => f.id > seen.feed && f.by_id !== me.id).forEach(notify); // касс: бусдын хийсэн бүхэн мэдэгдэнэ
  else if (!isCook() && m.qr > seen.qr) { beep(); toast('📱 QR захиалга ирлээ'); }
  else if (!isCook() && m.ready > seen.ready) { beep(); toast('✅ Захиалга бэлэн боллоо'); }
  else if (!isCook() && m.ns > seen.ns) { beep(); toast('❌ Гал тогоо: захиалсан зүйл гарахгүй'); }
  else if ((isCook() || view === 'kitchen') && m.kc > seen.kc) { beep(); toast('↩ Буцаалт ирлээ'); }
  else if (view === 'bar' && m.bc > seen.bc) { beep(); toast('↩ Буцаалт ирлээ'); }
  else if ((isCook() || view === 'kitchen') && m.kitchen > seen.kitchen) { beep(); toast('🍽 Шинэ захиалга'); }
  else if (view === 'bar' && m.bar > seen.bar) { beep(); toast('🍸 Шинэ захиалга'); }
  // гал тогоо / баар цэсээ өөрчилбөл зарах дэлгэц тэр дороо шинэчлэгдэнэ
  const soChanged = m.so !== seen.so, alChanged = m.al !== seen.al; // кассын дээрх мэдэгдлийн мөр өөрчлөгдсөн
  if (soChanged && !isCook()) {
    const was = new Set(seen.so.split(',')), nw = S.products.filter(p => p.soldout && !was.has(String(p.id)));
    for (const p of nw) cart.delete(p.id);
    toast(nw.length ? '🚫 Гарахгүй боллоо: ' + nw.map(p => p.name).join(', ') : '✓ Цэс шинэчлэгдлээ — дахин гарна');
  }
  seen = m;
  if ((LIVE.includes(view) || (view === 'order' && (soChanged || alChanged))) && !$('#modal').innerHTML) render(); else header();
}
// Гал тогооны iPad унтахгүй байлгах (https эсвэл localhost дээр л ажиллана)
function keepAwake() { try { navigator.wakeLock?.request('screen').catch(() => { }); } catch { } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) { keepAwake(); poll(); } });
async function refresh() { S = await api('/state'); }

// ---------- ерөнхий хүрээ ----------
function header() {
  const el = $('header'); if (!el) return;
  el.innerHTML = `<span class="brand neon">${esc(S.club)}</span><nav>${navList().map(n =>
    `<button class="${view === n[0] ? 'on' : ''}" onclick="go('${n[0]}')">${n[1]}${badge(n[0])}</button>`).join('')}</nav>
    ${rank() >= 2 ? '<button class="ghost" onclick="feedModal()">🔔</button>' : ''}<span class="mute">${esc(me.nick)} · ${ROLE[me.role]}</span><button class="ghost" onclick="logout()">Гарах</button>`;
}
function badge(v) { const n = v === 'order' ? S.qr.length + S.ready.length + S.nostock.length : S.prep[v] ? S.prep[v].n : 0; return n ? `<span class="badge">${n}</span>` : ''; }
function go(v) { if (v === 'order') return newSale(); view = v; cur = null; render(); }
// Гурван өөр төрх: касс/ширээ/баар = баарны өнгө, гал тогоо = гал тогооны дэлгэц, бусад (тайлан, тохиргоо) = оффис
const theme = () => view === 'kitchen' ? 'kds' : ['order', 'floor', 'bar'].includes(view) ? '' : 'office';
const VIEWS = {};
async function render() {
  if (!me) return;
  if (!$('header')) app.innerHTML = '<header></header><main></main>';
  document.body.className = theme();
  header();
  try { $('main').innerHTML = await VIEWS[view](); } catch (e) { if (e.message !== 'auth') console.error(e); }
  if (F.focus) { const el = $('#' + F.focus); F.focus = null; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } } // хайлтын талбарт бичиж байхад курсор алдагдахгүй
}
const dateBar = (extra = '') => rank() >= 3
  ? `<div class="bar"><input type="date" value="${F.from}" onchange="F.from=this.value;render()"><span>—</span><input type="date" value="${F.to}" onchange="F.to=this.value;render()">${extra}</div>`
  : `<div class="bar"><b>Өнөөдөр: ${S.bdate}</b>${extra}</div>`;
function initF() { if (!F.from) { F.from = F.to = S.bdate; F.day = S.bdate; F.month = S.bdate.slice(0, 7); F.tab = 'staff'; } }

// Кассын дэлгэцийн дээр гарах мөрүүд: QR хүсэлт, гал тогооноос "бэлэн", "гарахгүй"
function alertsHtml() {
  let h = S.qr.map(o => `<div class="qrbox"><b>📱 ${esc(o.place_name)}</b><span class="grow">${o.body.length ? o.body.map(l => esc(l.name) + ' ×' + l.qty).join(', ') : '🔔 Зөөгч дуудаж байна'}</span>
    <button class="gold" onclick="qrAct(${o.id},'accept')">${o.body.length ? 'Захиалгад нэмэх' : 'Ок'}</button>${o.body.length ? `<button class="ghost" onclick="qrAct(${o.id},'reject')">Татгалзах</button>` : ''}</div>`).join('');
  h += S.nostock.map(i => `<div class="qrbox cancelbox"><b>❌ ${esc(i.place_name)}</b><span class="grow"><b>${esc(i.name)} ×${i.qty}</b> — ГАРАХГҮЙ. Тооцооноос хасагдсан, зочинд хэлнэ үү.</span>
    <button class="danger" onclick="prepAct('ack',[${i.id}])">Ойлголоо</button></div>`).join('');
  const by = {};
  for (const i of S.ready) (by[i.place_name] ||= []).push(i);
  return h + Object.entries(by).map(([pl, list]) => `<div class="qrbox readybox"><b>✅ ${esc(pl)}</b><span class="grow">${list.map(i => esc(i.name.replace(/^↳ /, '')) + ' ×' + i.qty).join(', ')} — гал тогооноос бэлэн боллоо</span>
    <button class="primary" onclick="prepAct('served',[${list.map(i => i.id)}])">Хүргэлээ</button></div>`).join('');
}
// ---------- ширээ ----------
VIEWS.floor = async () => {
  if (view === 'floor') S = await api('/state');
  let h = S.qr.map(o => `<div class="qrbox"><b>📱 ${esc(o.place_name)}</b><span class="grow">${o.body.length ? o.body.map(l => esc(l.name) + ' ×' + l.qty).join(', ') : '🔔 Зөөгч дуудаж байна'}</span>
    <button class="gold" onclick="qrAct(${o.id},'accept')">${o.body.length ? 'Захиалгад нэмэх' : 'Ок'}</button>${o.body.length ? `<button class="ghost" onclick="qrAct(${o.id},'reject')">Татгалзах</button>` : ''}</div>`).join('');
  h += S.nostock.map(i => `<div class="qrbox cancelbox"><b>❌ ${esc(i.place_name)}</b><span class="grow"><b>${esc(i.name)} ×${i.qty}</b> — ГАРАХГҮЙ. Тооцооноос хасагдсан, зочинд хэлнэ үү.</span>
    <button class="danger" onclick="prepAct('ack',[${i.id}])">Ойлголоо</button></div>`).join('');
  const byPlace = {};
  for (const i of S.ready) (byPlace[i.place_name] ||= []).push(i);
  h += Object.entries(byPlace).map(([pl, list]) => `<div class="qrbox readybox"><b>✅ ${esc(pl)}</b><span class="grow">${list.map(i => esc(i.name) + ' ×' + i.qty).join(', ')} — бэлэн боллоо</span>
    <button class="primary" onclick="prepAct('served',[${list.map(i => i.id)}])">Хүргэлээ</button></div>`).join('');
  // ширээгүй борлуулалт: баар дээр зогсоо зочин, касс шууд зарах
  const ctr = S.places.filter(p => p.kind === 'counter');
  if (ctr.length) h += `<div class="sect">Ширээгүй борлуулалт</div><div class="tiles"><button class="tile quick" onclick="quickSale(${ctr[0].id})"><b>⚡ Шууд зарах</b><small>ширээгүй зочин</small></button>
    ${ctr.filter(p => p.check_id).map(p => `<button class="tile busy" onclick="openCheckId(${p.check_id})"><b>${esc(p.name)} #${p.check_id}</b><span>${fmt(p.items_total)}</span><small>төлөгдөөгүй</small></button>`).join('')}</div>`;
  for (const k of Object.keys(KIND)) {
    const list = S.places.filter(p => p.kind === k);
    if (!list.length || k === 'counter') continue;
    h += `<div class="sect">${KIND[k]}</div><div class="tiles">${list.map(p => `<button class="tile ${k} ${p.check_id ? 'busy' : ''}" onclick="openPlace(${p.id})"><b>${esc(p.name)}</b>
      ${p.check_id ? `<span>${fmt(p.items_total + p.time_now)}</span>${p.minutes ? `<small>⏱ ${dur(p.minutes)}</small>` : ''}` : `<small>${p.hourly_rate ? fmt(p.hourly_rate) + '/цаг' : 'сул'}</small>`}</button>`).join('')}</div>`;
  }
  return h;
};
async function prepAct(act, ids) { await api('/prep/' + act, { ids }); await refresh(); render(); }
// гал тогоо / баар: бэлдэх захиалгууд ширээгээр
let skew = 0, ktab = 'orders';
const hms = ts => { const d = new Date(ts); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
const ago = ts => { const s = Math.max(0, Math.floor((Date.now() - skew - ts) / 1000)); return (s >= 3600 ? Math.floor(s / 3600) + ':' + p2(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + p2(s % 60); };
setInterval(() => document.querySelectorAll('[data-ts]').forEach(el => { el.textContent = ago(+el.dataset.ts); }), 1000);
async function station(name, title) {
  const d = await api('/prep?station=' + name), by = new Map();
  skew = Date.now() - d.now;
  for (const i of d.items) { if (!by.has(i.place_id)) by.set(i.place_id, []); by.get(i.place_id).push(i); }
  // хоёр хуудас: ирсэн захиалга / өнөөдөр юу гарах, юу гарахгүйг тэмдэглэх
  const off = d.products.filter(p => p.soldout);
  const tabs = `<div class="bar"><h2 class="neon" style="margin:0">${title}</h2><div class="tabs ktabs"><button class="${ktab === 'orders' ? 'on' : ''}" onclick="ktab='orders';render()">Захиалга · ${d.items.length}</button>
    <button class="${ktab === 'menu' ? 'on' : ''}" onclick="ktab='menu';render()">Гарах / гарахгүй${off.length ? ` · <b>${off.length} гарахгүй</b>` : ''}</button></div></div>`;
  if (ktab === 'menu') return tabs + `<p class="mute">Дарж солино. "ГАРАХГҮЙ" болгосон зүйл зөөгч, кассын дэлгэц дээр тэр дороо хаагдаж, захиалж болохгүй болно. QR цэсэнд ч харагдахгүй.</p>
    <div class="avail2">${d.products.map(p => `<button class="av ${p.soldout ? 'off' : 'on'}" onclick="soldout(${p.id},${p.soldout ? 0 : 1})"><span>${esc(p.name)}</span><b>${p.soldout ? '✕ ГАРАХГҮЙ' : '✓ ГАРНА'}</b></button>`).join('')}</div>
    ${off.length ? `<button class="primary" style="margin-top:14px;padding:14px 22px" onclick="allOn([${off.map(p => p.id)}])">Бүгдийг "гарна" болгох</button>` : ''}`;
  return tabs + (off.length ? `<div class="qrbox offstrip"><span class="grow">🚫 Гарахгүй: <b>${off.map(p => esc(p.name)).join(', ')}</b></span><button onclick="ktab='menu';render()">Засах</button></div>` : '') +
    d.cancels.map(i => `<div class="qrbox cancelbox"><b>↩ БУЦААЛТ · ${esc(i.place_name)}</b><span class="grow"><b>${i.qty} ×</b> ${esc(i.name)}
      <small class="mute"> захиалсан ${hms(i.ts)} · буцаасан ${hms(i.void_at)}${i.ready_at ? ' · аль хэдийн гаргасан' : ''}</small></span>
      <button class="danger" onclick="prepAct('ack',[${i.id}])">Ойлголоо</button></div>`).join('') +
    (d.items.length ? `<div class="tickets">${[...by.values()].map(list => `<div class="ticket ${(w => w >= 15 ? 'late' : w >= 8 ? 'warn' : '')((Date.now() - skew - list[0].ts) / 60000)}">
      <div class="thead"><b>${esc(list[0].place_name)}</b><span>${hms(list[0].ts)} · <b data-ts="${list[0].ts}">${ago(list[0].ts)}</b></span></div>
      ${list.map(i => `<div class="tline"><span><b>${i.qty} ×</b> ${esc(i.name)}<br><small class="mute">${hms(i.ts)} ${i.src === 'qr' ? '📱' : ''}${esc(i.staff || '')}</small></span>
        <span class="nowrap"><button class="danger" onclick="noStock(${i.id})">Гарахгүй</button> <button class="gold" onclick="prepAct('ready',[${i.id}])">Гаргалаа</button></span></div>`).join('')}
      <button class="primary" style="width:100%;padding:16px;font-size:19px;margin-top:8px" onclick="prepAct('ready',[${list.map(i => i.id)}])">ЗАХИАЛГА ГАРГАЛАА</button></div>`).join('')}</div>`
      : '<div class="card mute" style="text-align:center;padding:40px">Бэлдэх захиалга алга</div>') +
    (d.done.length ? `<div class="card" style="margin-top:14px"><h3>Сүүлд гаргасан</h3>${d.done.map(i => `<div class="row"><span><b>${esc(i.place_name)}</b> · ${i.qty} × ${esc(i.name)} <small class="mute">${hms(i.ready_at)}</small></span>
      <button onclick="prepAct('unready',[${i.id}])">Буцааж оруулах</button></div>`).join('')}</div>` : '') +
    '';
}
async function allOn(ids) { for (const id of ids) await api('/prep/soldout', { product_id: id, soldout: 0 }); await refresh(); render(); }
function noStock(id) { ask('Энэ зүйл гарахгүй юу? Захиалгаас хасагдаж, зөөгчид мэдэгдэнэ. Цэсэнд "гарахгүй" болно.', async () => { await api('/prep/nostock', { id }); await refresh(); render(); }); }
async function soldout(product_id, v) { await api('/prep/soldout', { product_id, soldout: v }); await refresh(); render(); }
VIEWS.kitchen = () => station('kitchen', 'Гал тогоо');
VIEWS.bar = () => station('bar', 'Баар');
async function qrAct(id, act) { await api(`/qr/${id}/${act}`, {}); toast(act === 'accept' ? 'Захиалгад нэмэгдлээ' : 'Татгалзлаа'); render(); }
// ----- касс: хаана зарахаа сонгох -----
const blank = p => ({ status: 'new', kind: p.kind, place_id: p.id, place_name: p.name, hourly_rate: p.hourly_rate, items: [], items_total: 0, time_now: 0, minutes: 0 });
const counter = () => S.places.find(p => p.kind === 'counter');
// Шинэ борлуулалт: ширээ сонгоогүй, шууд бараагаа дарж эхэлнэ
function newSale() {
  cart = new Map();
  if (!counter()) { view = 'floor'; return render(); }
  cur = blank(counter()); view = 'order'; render();
}
function quickSale() { newSale(); }
async function openCheckId(id, keep) { if (!keep) cart = new Map(); cur = await api('/checks/' + id); closeModal(); view = 'order'; render(); }
async function openPlace(id, keep) {
  const p = S.places.find(x => x.id === id);
  if (!keep) cart = new Map();
  const enter = async fn => { cur = await fn(); closeModal(); view = 'order'; render(); };
  if (p.check_id) return enter(() => api('/checks/' + p.check_id));
  if (p.hourly_rate > 0) return ask(`${p.name} — цаг эхлүүлэх үү? (${fmt(p.hourly_rate)}/цаг)`, () => enter(() => api(`/places/${id}/order`, { items: [] })));
  enter(async () => blank(p));
}
// сонгосон бараагаа хадгалаад ширээ / тооцоогоо солино
function pickPlace() {
  const ctr = S.places.filter(p => p.kind === 'counter');
  let h = `<h3>Хаана зарах вэ?</h3><div class="tiles"><button class="tile quick" style="height:76px" onclick="cur=blank(counter());closeModal();render()"><b>⚡ Шууд зарах</b><small>ширээгүй</small></button>
    ${ctr.filter(p => p.check_id).map(p => `<button class="tile busy" style="height:76px" onclick="openCheckId(${p.check_id},1)"><b>${esc(p.name)} #${p.check_id}</b><span>${fmt(p.items_total)}</span></button>`).join('')}</div>`;
  for (const k of ['hall', 'vip', 'karaoke']) {
    const list = S.places.filter(p => p.kind === k);
    if (list.length) h += `<div class="sect">${KIND[k]}</div><div class="tiles">${list.map(p => `<button class="tile ${p.check_id ? 'busy' : ''}" style="height:76px" onclick="openPlace(${p.id},1)"><b>${esc(p.name)}</b>
      ${p.check_id ? `<span>${fmt(p.items_total + p.time_now)}</span>` : `<small>${p.hourly_rate ? fmt(p.hourly_rate) + '/цаг' : 'сул'}</small>`}</button>`).join('')}</div>`;
  }
  modal(h + '<div class="btns"><button class="ghost" onclick="closeModal()">Болих</button></div>');
  document.querySelector('.modal>div').style.maxWidth = '720px';
}

// ---------- захиалга ----------
// Касс: зүүн талд бараа (дармагц нэмэгдэнэ), баруун талд тооцооны хуудас, доор нь ТӨЛӨХ
VIEWS.order = async () => {
  const c = cur, cats = Object.keys(CAT).filter(k => S.products.some(p => p.cat === k));
  if (cat !== 'all' && !cats.includes(cat)) cat = 'all';
  let n = 0, sum = 0;
  const news = [...cart].map(([id, qty]) => {
    const p = S.products.find(x => x.id === id); n += qty; sum += p.price * qty;
    return `<div class="tl new"><span class="tn">${esc(p.name)}<small>${fmt(p.price)}</small></span><span class="qty"><button onclick="cartAdd(${id},-1)">−</button><b>${qty}</b><button onclick="cartAdd(${id},1)">+</button></span><b class="ta">${fmt(p.price * qty)}</b></div>`;
  }).join('');
  const live = c.items.filter(i => !i.void), total = c.items_total + c.time_now + sum, cashier = rank() >= 2, isCtr = c.kind === 'counter';
  const dest = isCtr ? (c.id ? `${esc(c.place_name)} #${c.id}` : '⚡ Шууд зарах') : esc(c.place_name);
  return alertsHtml() + `<div class="pos">
  <section class="pos-menu">
    <div class="cats"><button class="${cat === 'all' ? 'on' : ''}" onclick="cat='all';render()">Бүгд</button>${cats.map(k => `<button class="${k === cat ? 'on' : ''}" onclick="cat='${k}';render()">${CAT[k]}</button>`).join('')}</div>
    <div class="prods">${S.products.filter(p => cat === 'all' || p.cat === cat).map(p => `<button class="prod c-${p.cat} ${cart.has(p.id) ? 'sel' : ''} ${p.soldout ? 'so' : ''}" ${p.soldout ? 'disabled' : `onclick="cartAdd(${p.id},1)"`}>
      <span class="pn">${esc(p.name)}${p.desc ? `<small class="pd">${esc(p.desc)}</small>` : ''}</span><b class="pp">${p.soldout ? 'ГАРАХГҮЙ' : fmt(p.price)}</b>
      ${p.stock_id && p.remain < p.stock_qty ? '<span class="out">үлдэгдэл дууссан</span>' : ''}${cart.has(p.id) ? `<span class="n">${cart.get(p.id)}</span>` : ''}</button>`).join('')}</div>
  </section>
  <aside class="pos-ticket">
    <button class="dest" onclick="pickPlace()"><span><small>Хаана</small><b>${dest}</b></span><span class="chg">Ширээ сонгох ▾</span></button>
    <div class="tlines">
      ${c.items.map(i => `<div class="tl ${i.void ? 'void' : 'sent'} ${i.parent_id ? 'child' : ''}"><span class="tn">${i.qty} × ${esc(i.name)}${i.src === 'qr' ? ' 📱' : ''}</span><b class="ta">${i.parent_id ? '' : fmt(i.price * i.qty)}</b>
        ${!i.void && !i.parent_id && cashier && c.status === 'open' ? `<button class="x" onclick="voidItem(${i.id})">✕</button>` : ''}</div>`).join('')}
      ${c.time_now ? `<div class="tl sent"><span class="tn">⏱ Өрөөний цаг${c.minutes ? ' (' + dur(c.minutes) + ')' : ''}</span><b class="ta">${fmt(c.time_now)}</b></div>` : ''}
      ${news ? (live.length ? '<div class="tsep">шинээр нэмж буй</div>' : '') + news : ''}
      ${!news && !live.length && !c.time_now ? `<div class="thint">${window.DANCER ? DANCER() : ''}Зүүн талаас бараан дээр дарж нэмнэ.<br>Үнэ нь товч бүр дээр бичээтэй.</div>` : ''}
    </div>
    <div class="tsum"><span>НИЙТ</span><b>${fmt(total)}</b></div>
    <div class="tbtns">
      ${cashier ? `<button class="hold" ${n ? '' : 'disabled'} onclick="sendCart()">${isCtr ? 'Түр хадгалах' : 'Захиалах'}</button><button class="paybtn" ${n || c.id ? '' : 'disabled'} onclick="payNow()">ТӨЛӨХ<small>${fmt(total)}</small></button>`
        : `<button class="paybtn" ${n ? '' : 'disabled'} onclick="sendCart()">ЗАХИАЛАХ<small>${n} зүйл · ${fmt(sum)}</small></button>`}
    </div>
    <div class="tmore">
      ${n ? '<button onclick="cart=new Map();render()">Сонголт арилгах</button>' : ''}
      ${c.id && c.status === 'open' ? `<button class="pre" onclick="printBill()">🖨 Урьдчилж хэвлэх</button>${tipBtn(c)}<button onclick="moveModal()">Шилжүүлэх</button>${cashier || !live.length ? '<button class="danger" onclick="voidCheck()">Цуцлах</button>' : ''}` : ''}
      ${c.id || n ? '<button onclick="newSale()">Шинэ борлуулалт</button>' : ''}
    </div>
  </aside></div>`;
};
function cartAdd(id, d) { const q = (cart.get(id) || 0) + d; if (q <= 0) cart.delete(id); else cart.set(id, Math.min(99, q)); render(); }
async function sendCart(thenPay) {
  const items = [...cart].map(([product_id, qty]) => ({ product_id, qty }));
  cur = await api(`/places/${cur.place_id}/order`, { items, check_id: cur.id || 0 });
  cart = new Map(); await refresh();
  if (thenPay) { await render(); return payModal(); }
  toast(`${cur.place_name}${cur.kind === 'counter' ? ' #' + cur.id : ''} — захиалга орлоо ✓`);
  newSale();
}
function payNow() { if (cart.size) sendCart(1); else if (cur.id) payModal(); }
function voidItem(id) { ask('Энэ мөрийг буцаах уу?', async () => { cur = await api(`/items/${id}/void`, {}); await refresh(); render(); }); }
function voidCheck() { ask('Тооцоог бүхэлд нь цуцлах уу?', async () => { await api(`/checks/${cur.id}/void`, {}); toast('Цуцлагдлаа'); newSale(); }); }
function moveModal() {
  const free = S.places.filter(p => !p.check_id);
  modal(`<h3>Аль ширээ рүү шилжүүлэх вэ?</h3><div class="tiles">${free.map(p => `<button class="tile" style="height:70px" onclick="moveTo(${p.id})"><b>${esc(p.name)}</b></button>`).join('') || '<span class="mute">Сул ширээ алга</span>'}</div>
    <div class="btns"><button class="ghost" onclick="closeModal()">Болих</button></div>`);
}
async function moveTo(id) { cur = await api(`/checks/${cur.id}/move`, { place_id: id }); closeModal(); await refresh(); render(); }

function payModal() {
  const c = cur;
  modal(`<h3>Тооцоо — ${esc(c.place_name)}</h3>
    <div class="row"><span>Захиалга</span><b>${fmt(c.items_total)}</b></div>
    ${c.time_now || c.hourly_rate ? `<label>Өрөөний цагийн төлбөр ${c.minutes ? '(' + dur(c.minutes) + ')' : ''}<input id="pTime" type="number" inputmode="numeric" value="${c.time_now}" oninput="payCalc()"></label>` : ''}
    <label>Хөнгөлөлт (₮)<input id="pDisc" type="number" inputmode="numeric" value="" placeholder="0" oninput="payCalc()"></label>
    <div class="row big"><span>Төлөх дүн</span><b class="goldt" id="pDue"></b></div>
    <div class="paybtns"><button class="gold" onclick="pay('cash')">Бэлэн</button><button class="primary" onclick="pay('card')">Карт</button><button class="primary" onclick="pay('transfer')">Шилжүүлэг</button></div>
    <details><summary class="mute">Хувааж төлөх / хариулт бодох</summary>
      <label>Бэлэн<input id="pCash" type="number" inputmode="numeric" placeholder="0"></label>
      <label>Карт<input id="pCard" type="number" inputmode="numeric" placeholder="0"></label>
      <label>Шилжүүлэг<input id="pTr" type="number" inputmode="numeric" placeholder="0"></label>
      <button class="primary" style="width:100%" onclick="pay('split')">Хувааж төлөх</button>
      <label>Зочноос авсан бэлэн мөнгө<input type="number" inputmode="numeric" oninput="$('#pChange').textContent=fmt(Math.max(0,this.value-payDue()))"></label>
      <div class="row"><span>Хариулт</span><b id="pChange">0₮</b></div>
    </details>
    <div class="btns"><button class="ghost" onclick="closeModal()">Болих</button></div>`);
  payCalc();
}
const payTime = () => $('#pTime') ? Math.max(0, +$('#pTime').value || 0) : cur.time_now;
const payDue = () => cur.items_total + payTime() - Math.max(0, +$('#pDisc').value || 0);
function payCalc() { $('#pDue').textContent = fmt(payDue()); }
async function pay(kind) {
  const due = payDue(), b = { time_charge: payTime(), discount: Math.max(0, +$('#pDisc').value || 0), cash: 0, card: 0, transfer: 0 };
  if (due < 0) return toast('Хөнгөлөлт их байна');
  if (kind === 'split') { b.cash = +$('#pCash').value || 0; b.card = +$('#pCard').value || 0; b.transfer = +$('#pTr').value || 0; }
  else b[kind] = due;
  const paid = await api(`/checks/${cur.id}/pay`, b);
  closeModal(); toast('Төлөгдлөө ✓ ' + fmt(paid.total));
  newSale(); // дараагийн зочинд бэлэн
  afterPay(paid);
}
// ----- хэвлэх: 80мм эсвэл 58мм цаас (Тохиргоо › Ерөнхий) -----
function printDoc(body) {
  const small = S.paper === '58', w = window.open('', '_blank', 'width=400,height=640');
  if (!w) return toast('Хэвлэх цонх нээгдсэнгүй — хөтчийн popup-ыг зөвшөөрнө үү');
  w.document.write(`<meta charset="utf-8"><title>Хэвлэх</title><style>@page{size:${small ? 58 : 80}mm auto;margin:0}
    body{font:${small ? 11 : 13}px/1.3 "Consolas","Courier New",monospace;width:${small ? 48 : 72}mm;margin:0 auto;padding:${small ? 2 : 3}mm;color:#000}
    h2{text-align:center;margin:4px 0;font-size:${small ? 15 : 18}px}table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}
    hr{border:0;border-top:1px dashed #000;margin:4px 0}.c{text-align:center}.big{font-size:${small ? 14 : 17}px;font-weight:bold}.ch td{padding-left:8px;font-size:90%}
    .tk{page-break-after:always;break-after:page;text-align:center;border:2px dashed #000;padding:6px 2px;margin-bottom:6px}.tk .v{font-size:${small ? 24 : 30}px;font-weight:bold}.tk .t{font-size:${small ? 17 : 21}px;font-weight:bold;letter-spacing:.2em}</style>${body}`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 250);
}
// Тооцооны баримт: tip тасалбар орохгүй (tip тусдаа хэвлэгдэнэ)
function printBill(c = cur) {
  const paid = c.status === 'paid', items = c.items.filter(i => !i.void && i.cat !== 'tip');
  const tipSum = c.items.filter(i => !i.void && i.cat === 'tip').reduce((a, i) => a + i.price * i.qty, 0);
  const rows = items.map(i => `<tr class="${i.parent_id ? 'ch' : ''}"><td>${i.qty} × ${esc(i.name)}</td><td class="r">${i.parent_id ? '' : fmt(i.price * i.qty)}</td></tr>`).join('');
  const total = (paid ? c.total : c.items_total + c.time_now) - tipSum;
  printDoc(`<h2>${esc(S.club)}</h2><div class="c">${paid ? 'ТӨЛБӨРИЙН БАРИМТ' : 'УРЬДЧИЛСАН ТООЦОО'}</div>
    <div>${esc(c.place_name)} · №${c.id || ''}</div><div>${tm(Date.now())} · ${esc(me.nick)}</div><hr><table>${rows}
    ${c.time_now ? `<tr><td>Өрөөний цаг${c.minutes ? ' (' + dur(c.minutes) + ')' : ''}</td><td class="r">${fmt(c.time_now)}</td></tr>` : ''}
    ${paid && c.discount ? `<tr><td>Хөнгөлөлт</td><td class="r">-${fmt(c.discount)}</td></tr>` : ''}</table><hr>
    <table><tr class="big"><td>НИЙТ</td><td class="r">${fmt(total)}</td></tr></table>
    <p class="c">${paid ? 'Төлөгдсөн. Баярлалаа!' : 'Төлбөрөө зөөгчид өгнө үү'}</p>`);
}
// Tip тасалбар: ширхэг бүр тусдаа тасалбар болж хэвлэгдэнэ
async function printTips(c = cur, again) {
  const d = await api(`/checks/${c.id}/tipprint`, { again: again ? 1 : 0 });
  let n = 0;
  const one = t => `<div class="tk"><div>${esc(S.club)}</div><div class="t">TIP</div><div>${esc(t.name)}</div><div class="v">${fmt(t.value)}</div><div>№ ${d.id}-${t.id}-${++n} · ${tm(Date.now())}</div></div>`;
  printDoc(d.tickets.map(t => Array.from({ length: t.qty }, () => one(t)).join('')).join(''));
  if (cur && cur.id === c.id && cur.status === 'open') { cur = await api('/checks/' + c.id); render(); }
}
function tipBtn(c, cls = '') {
  const live = c.items.filter(i => !i.void && i.cat === 'tip'), todo = live.filter(i => !i.tip_printed).reduce((a, i) => a + i.qty, 0);
  if (todo) return `<button class="${cls}" onclick="printTips()">Tip хэвлэх (${todo})</button>`;
  return live.length && rank() >= 2 ? `<button class="${cls}" onclick="ask('Tip тасалбарыг ДАХИН хэвлэх үү? Өмнөх нь хүчинтэй хэвээр тул давхардахаас болгоомжил.',()=>printTips(cur,1))">Tip дахин хэвлэх</button>` : '';
}
// төлбөрийн дараа: баримт, tip тасалбараа хэвлэх
function afterPay(paid) {
  const todo = paid.items.filter(i => !i.void && i.cat === 'tip' && !i.tip_printed).reduce((a, i) => a + i.qty, 0);
  window._paid = paid;
  modal(`<h3>Төлөгдлөө ✓ ${fmt(paid.total)}</h3><div class="paybtns" style="grid-template-columns:1fr${todo ? ' 1fr' : ''}"><button class="primary" onclick="printBill(_paid)">Баримт хэвлэх</button>
    ${todo ? `<button class="gold" onclick="printTips(_paid);this.disabled=true">Tip хэвлэх (${todo})</button>` : ''}</div><div class="btns"><button class="ghost" onclick="closeModal()">Хаах</button></div>`);
}

// ---------- маягт ----------
let formFields, formSave;
function formModal(title, fields, v, save) {
  formFields = fields; formSave = save;
  modal(`<h3>${esc(title)}</h3>` + fields.map(f => {
    const val = v[f.k] ?? f.def ?? '';
    if (f.type === 'select') return `<label>${f.label}<select id="f_${f.k}">${f.opts.map(([a, b]) => `<option value="${esc(a)}" ${String(a) === String(val) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`;
    if (f.type === 'check') return `<label class="chk"><input type="checkbox" id="f_${f.k}" ${val ? 'checked' : ''}>${f.label}</label>`;
    return `<label>${f.label}<input id="f_${f.k}" ${f.type === 'number' ? 'type="number" inputmode="decimal"' : 'type="text"'} value="${esc(val)}" placeholder="${esc(f.ph || '')}"></label>`;
  }).join('') + `<div class="btns"><button class="ghost" onclick="closeModal()">Болих</button><button class="primary" onclick="formSubmit()">Хадгалах</button></div>`);
}
async function formSubmit() {
  const o = {};
  for (const f of formFields) { const el = $('#f_' + f.k); o[f.k] = f.type === 'check' ? (el.checked ? 1 : 0) : f.type === 'number' ? Number(el.value || 0) : el.value; }
  await formSave(o); closeModal(); render();
}

// ---------- ирц ----------
// Хоёр харагдац: ажилтнаа сонгоход тухайн сарын бүх ирц + цалингийн бодолт, эсвэл нэг өдрийн бүх ажилтан.
const WD = ['Да', 'Мя', 'Лх', 'Пү', 'Ба', 'Бя', 'Ня'];
VIEWS.att = async () => {
  initF(); F.atab ||= 'staff';
  const tabs = `<div class="bar"><h2 style="margin:0">Ирц</h2><div class="tabs" style="margin:0"><button class="${F.atab === 'staff' ? 'on' : ''}" onclick="F.atab='staff';render()">Ажилтнаар (сараар)</button><button class="${F.atab === 'day' ? 'on' : ''}" onclick="F.atab='day';render()">Өдрөөр</button></div>`;
  if (F.atab === 'day') {
    const d = await api('/attendance?bdate=' + F.day), here = d.rows.filter(r => r.att_id);
    return tabs + `<input type="date" value="${d.bdate}" onchange="F.day=this.value;render()"><span class="grow"></span><span>Ирсэн: <b>${here.length}</b> · Ээлжийн цалин: <b class="goldt">${fmt(here.reduce((a, r) => a + r.pay, 0))}</b></span></div>
    <div class="card scroll"><table><tr><th>Ажилтан</th><th>Үүрэг</th><th>Цалин</th><th>Ээлжийн төлбөр</th><th>Ирсэн</th></tr>
    ${d.rows.map(r => `<tr><td><b>${esc(r.nick)}</b> <span class="mute">${esc(r.code || '')}</span></td><td>${ROLE[r.role]}</td>
      <td>${r.pay_type === 'month' ? 'Сарын ' + fmt(r.pay_amount) : 'Ээлжийн'}</td>
      <td>${r.pay_type === 'shift' ? `<input id="ap${r.staff_id}" type="number" inputmode="numeric" style="width:120px" value="${r.att_id ? r.pay : r.pay_amount}" ${r.att_id ? `onchange="attSet(${r.staff_id},1)"` : ''}>` : '—'}</td>
      <td><button class="switch ${r.att_id ? 'on' : ''}" onclick="attSet(${r.staff_id},${r.att_id ? 0 : 1})"></button></td></tr>`).join('')}</table></div>`;
  }
  const staff = (await api('/staff')).filter(s => s.active);
  if (!staff.some(s => s.id === F.sid)) F.sid = (staff.find(s => s.role !== 'director') || staff[0]).id;
  const d = await api(`/staffmonth?staff_id=${F.sid}&month=${F.month}`), s = d.staff, sm = d.sum;
  const [y, m] = d.month.split('-').map(Number), last = new Date(y, m, 0).getDate(), off = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const rec = Object.fromEntries(d.days.map(x => [x.bdate, x]));
  let cells = WD.map(w => `<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(off);
  for (let i = 1; i <= last; i++) {
    const bd = `${d.month}-${p2(i)}`, r = rec[bd], fut = bd > d.today;
    cells += `<button class="day ${r ? 'st-' + r.status : ''} ${bd === d.today ? 'today' : ''}" ${fut ? 'disabled' : `onclick="attDay('${bd}','${r ? r.status : ''}',${r ? r.pay : s.pay_amount},${s.pay_type === 'shift' ? 1 : 0})"`}><span>${i}</span>${r ? (r.status === 'present' ? `<b>✓</b>${s.pay_type === 'shift' ? `<small>${fmt(r.pay)}</small>` : ''}` : `<small><b>${AST[r.status][0]}</b></small>`) : ''}</button>`;
  }
  const line = (l, v, cls = '') => `<div class="row"><span>${l}</span><b class="${cls}">${v}</b></div>`;
  return tabs + `<input type="month" value="${d.month}" onchange="F.month=this.value;render()"></div>
  <div class="split">
    <div class="card slist">${staff.map(x => `<button class="${x.id === F.sid ? 'on' : ''}" onclick="F.sid=${x.id};render()"><b>${esc(x.nick)}</b> <span class="mute">${esc(x.code || '')}</span><small>${ROLE[x.role]}</small></button>`).join('')}</div>
    <div>
      <div class="card"><h3>${esc(s.nick)} <span class="mute">${esc(s.code || '')} · ${ROLE[s.role]} · ${s.pay_type === 'month' ? 'сарын ' + fmt(s.pay_amount) : 'ээлж тутам ' + fmt(s.pay_amount)}</span></h3>
        <div class="cal">${cells}</div><p class="mute">Өдөр дээр дарж сонгоно: <span class="lg st-present">Ирсэн</span><span class="lg st-sick">Өвчтэй</span><span class="lg st-leave">Чөлөөтэй</span><span class="lg st-off">Амралт</span></p></div>
      <div class="cols">
        <div class="card"><h3>${d.month} — цалингийн бодолт</h3>
          ${line('Ирсэн өдөр', sm.days + ' өдөр')}${line('Өвчтэй / чөлөөтэй / амралт', `${sm.sick} / ${sm.leave} / ${sm.off}`)}
          ${s.pay_type === 'month' ? line('Үндсэн цалин (сарын)', fmt(sm.base)) : line(`Ээлжийн цалин (${sm.days} ээлж)`, fmt(sm.base))}
          ${line('Бүжгийн tip', fmt(sm.tips_dance))}${line('Энгийн tip', fmt(sm.tips_normal))}
          ${line('Нийт бодогдсон', fmt(sm.total))}${line('Олгосон (урьдчилгаа, цалин)', '− ' + fmt(sm.paid))}
          <div class="row big"><span>Олгох үлдэгдэл</span><b class="goldt">${fmt(sm.balance)}</b></div></div>
        <div class="card scroll"><h3>Tip хураалт</h3>${tbl(['Өдөр', 'Төрөл', 'Тоо', 'Дүн'], d.tips.map(t => [t.bdate.slice(5), TK[t.kind] || '', t.count, fmt(t.amount)]))}
          <h3 style="margin-top:12px">Олгосон</h3>${tbl(['Өдөр', 'Тайлбар', 'Дүн'], d.paid.map(p => [p.bdate.slice(5), esc(p.note || '') + ' · ' + EKIND[p.kind], fmt(p.amount)]))}</div>
      </div>
    </div>
  </div>`;
};
async function attSet(id, present) {
  const el = $('#ap' + id);
  await api('/attendance', { staff_id: id, bdate: F.day, present, pay: el ? +el.value || 0 : null }); render();
}
const AST = { present: ['Ирсэн', '✓'], sick: ['Өвчтэй', '🤒'], leave: ['Чөлөөтэй', '📝'], off: ['Амралт', '🏖'] };
function attDay(bd, cur, pay, shift) {
  modal(`<h3>${bd} — ирц</h3>${shift ? `<label>Ээлжийн төлбөр (ирсэн бол)<input id="adPay" type="number" inputmode="numeric" value="${pay}"></label>` : ''}
    <div class="astat">${Object.entries(AST).map(([k, v]) => `<button class="st-${k} ${cur === k ? 'cur' : ''}" onclick="attMark('${bd}','${k}')">${v[1]} ${v[0]}</button>`).join('')}</div>
    <div class="bar" style="margin-top:10px">${cur ? `<button class="ghost" onclick="attMark('${bd}','')">Тэмдэглэгээг арилгах</button>` : ''}<span class="grow"></span><button class="ghost" onclick="closeModal()">Болих</button></div>`);
}
async function attMark(bd, status) {
  const el = $('#adPay');
  await api('/attendance', { staff_id: F.sid, bdate: bd, status, present: 0, pay: el ? +el.value || 0 : null }); closeModal(); render();
}

// ---------- tip ----------
const TK = { dance: 'Бүжгийн tip', normal: 'Энгийн tip' };
VIEWS.tips = async () => {
  initF();
  const [d, staff] = await Promise.all([api('/tips?bdate=' + F.day), api('/staff')]);
  const st = d.stats, list = staff.filter(s => s.active).sort((a, b) => (a.role === 'dancer' ? 0 : 1) - (b.role === 'dancer' ? 0 : 1));
  const grp = (k, x) => `<div class="stat"><small>${TK[k]}</small><b>${x.sold}</b> зарагдсан · <b>${x.redeemed}</b> хураасан · <b class="${x.outstanding < 0 ? 'bad' : 'goldt'}">${x.outstanding}</b> үлдсэн</div>`;
  return `<div class="bar"><h2 style="margin:0">Tip тасалбар</h2><input type="date" value="${d.bdate}" onchange="F.day=this.value;render()"><span class="grow"></span><span class="mute">Ажилтанд ногдох хувь: ${d.share}%</span></div>
  <div class="stats" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">${grp('dance', st.dance)}${grp('normal', st.normal)}</div>
  ${st.list.some(x => x.sold < x.redeemed) ? '<div class="card bad">⚠ Зарагдсанаас олон тасалбар хураагдсан төрөл байна — шалгана уу.</div>' : ''}
  <div class="cols">
  <div class="card"><h3>Тасалбар хүлээж авах</h3>
    ${d.products.length ? `<label>Ажилтан<select id="tStaff"><option value="">— сонгох —</option>${list.map(s => `<option value="${s.id}">${esc(s.nick)} ${esc(s.code || '')} · ${ROLE[s.role]}</option>`).join('')}</select></label>
    <label>Тасалбар<select id="tProd">${d.products.map(p => `<option value="${p.id}">${TK[p.kind]} — ${esc(p.name)} (${fmt(p.price)})</option>`).join('')}</select></label>
    <label>Тоо ширхэг<input id="tCount" type="number" inputmode="numeric"></label><button class="primary" onclick="tipAdd()">Бүртгэх</button>`
      : '<div class="mute">Цэсэнд "Tip" ангиллын бараа алга. Тохиргоо › Цэс хэсэгт нэмнэ үү.</div>'}</div>
  <div class="card scroll"><h3>Тасалбарын төрлөөр (нийт)</h3>${tbl(['Тасалбар', 'Төрөл', 'Үнэ', 'Зарагдсан', 'Хураасан', 'Үлдсэн'], st.list.filter(x => x.active || x.sold).map(x => [esc(x.name), TK[x.kind], fmt(x.price), x.sold, x.redeemed, `<b class="${x.sold - x.redeemed < 0 ? 'bad' : ''}">${x.sold - x.redeemed}</b>`]))}</div>
  </div>
  <div class="card scroll"><h3>${d.bdate} — хүлээж авсан</h3><table><tr><th>Ажилтан</th><th>Төрөл</th><th>Тасалбар</th><th class="right">Тоо</th><th class="right">Цалинд нэмэгдэх</th><th>Бүртгэсэн</th><th></th></tr>
  ${d.rows.map(r => `<tr><td><b>${esc(r.nick)}</b> <span class="mute">${esc(r.code || '')}</span></td><td>${TK[r.kind] || ''}</td><td>${esc(r.product || '')} ${fmt(r.unit_value)}</td><td class="right">${r.count}</td>
    <td class="right goldt">${fmt(r.amount)}</td><td class="mute">${esc(r.by_nick || '')} ${tm(r.ts)}</td><td><button class="danger sm" onclick="tipDel(${r.id})">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="mute">Бүртгэл алга</td></tr>'}
  ${d.rows.length ? `<tr><td colspan="3"><b>Нийт</b></td><td class="right"><b>${d.rows.reduce((a, r) => a + r.count, 0)}</b></td><td class="right"><b>${fmt(d.rows.reduce((a, r) => a + r.amount, 0))}</b></td><td colspan="2"></td></tr>` : ''}</table></div>`;
};
async function tipAdd() {
  await api('/tips', { staff_id: +$('#tStaff').value, product_id: +$('#tProd').value, count: +$('#tCount').value, bdate: F.day });
  toast('Бүртгэгдлээ ✓'); render();
}
function tipDel(id) { ask('Энэ бүртгэлийг устгах уу?', async () => { await api(`/tips/${id}/delete`, {}); render(); }); }

// ---------- зарлага ----------
let expStock = [], expStaff = [];
VIEWS.exp = async () => {
  initF();
  const d = await api(`/expenses?from=${F.from}&to=${F.to}`), pg = pager('exp', d.rows, 20);
  return dateBar('<span class="grow"></span><button class="primary" onclick="expModal()">+ Зарлага гаргах</button>') +
    `<div class="card scroll"><table><tr><th>Огноо</th><th>Ангилал</th><th>Төрөл</th><th class="right">Дүн</th><th>Тайлбар</th><th>Бүртгэсэн</th><th></th></tr>
  ${pg.rows.map(e => `<tr><td class="nowrap">${tm(e.ts)}</td><td>${ECAT[e.cat] || e.cat}${e.staff_nick ? ' · ' + esc(e.staff_nick) : ''}</td><td>${EKIND[e.kind]}</td><td class="right"><b>${fmt(e.amount)}</b></td>
    <td>${esc(e.note || '')}${e.barter ? '<div class="mute">' + e.barter.map(l => esc(l.name) + ' ' + qf(l.qty) + unit(l.unit)).join(', ') + '</div>' : ''}</td><td class="mute">${esc(e.by_nick || '')}</td>
    <td><button class="danger" onclick="expDel(${e.id})">✕</button></td></tr>`).join('') || '<tr><td colspan="7" class="mute">Зарлага алга</td></tr>'}
  <tr><td colspan="3"><b>Нийт</b></td><td class="right"><b class="goldt">${fmt(d.rows.reduce((a, e) => a + e.amount, 0))}</b></td><td colspan="3"></td></tr></table>${pg.html}</div>`;
};
async function expModal(pre = {}) {
  [expStock, expStaff] = await Promise.all([api('/stock').then(r => r.stock.filter(s => s.active)), api('/staff').then(r => r.filter(s => s.active))]);
  const sel = `<option value="">— бараа —</option>` + expStock.map(s => `<option value="${s.id}">${esc(s.name)} (${qf(s.qty)}${unit(s.unit)})</option>`).join('');
  modal(`<h3>Зарлага гаргах</h3>
    <label>Ангилал<select id="eCat" onchange="expShow()">${Object.entries(ECAT).map(([k, v]) => `<option value="${k}" ${pre.cat === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label id="eStaffL">Ажилтан<select id="eStaff"><option value="">— сонгох —</option>${expStaff.map(s => `<option value="${s.id}" ${pre.staff_id === s.id ? 'selected' : ''}>${esc(s.nick)} ${esc(s.code || '')}</option>`).join('')}</select></label>
    <label>Төлсөн хэлбэр<select id="eKind" onchange="expShow()">${Object.entries(EKIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <div id="eBarter"><div class="mute" style="font-size:14px">Өгсөн бараа (агуулахаас хасагдана)</div>
      ${[0, 1, 2, 3].map(i => `<div class="bar" style="margin:6px 0"><select id="eb${i}" class="grow">${sel}</select><input id="eq${i}" type="number" inputmode="decimal" placeholder="хэмжээ" style="width:110px"></div>`).join('')}</div>
    <label><span id="eAmtL">Дүн (₮)</span><input id="eAmt" type="number" inputmode="numeric" value="${pre.amount > 0 ? pre.amount : ''}"></label>
    <label>Тайлбар<input id="eNote" placeholder="Жишээ: Facebook реклам"></label>
    <div class="btns"><button class="ghost" onclick="closeModal()">Болих</button><button class="primary" onclick="expSave()">Хадгалах</button></div>`);
  expShow();
}
function expShow() {
  const barter = $('#eKind').value === 'barter';
  $('#eStaffL').style.display = $('#eCat').value === 'salary' ? '' : 'none';
  $('#eBarter').style.display = barter ? '' : 'none';
  $('#eAmtL').textContent = barter ? 'Барааны үнэлгээ (₮)' : 'Дүн (₮)';
}
async function expSave() {
  const barter = [0, 1, 2, 3].map(i => ({ stock_id: +$('#eb' + i).value, qty: +$('#eq' + i).value })).filter(l => l.stock_id && l.qty > 0);
  await api('/expenses', { cat: $('#eCat').value, kind: $('#eKind').value, amount: +$('#eAmt').value, note: $('#eNote').value, staff_id: +$('#eStaff').value || null, barter });
  closeModal(); toast('Зарлага бүртгэгдлээ ✓'); render();
}
function expDel(id) { ask('Зарлагыг устгах уу? (бартерын бараа агуулахад буцна)', async () => { await api(`/expenses/${id}/delete`, {}); render(); }); }

// ---------- агуулах ----------
// хуудаслалт: урт жагсаалтыг хуудас хуудсаар
const PG = {};
function pager(key, list, size = 20) {
  const pages = Math.max(1, Math.ceil(list.length / size)), p = PG[key] = Math.min(PG[key] || 1, pages);
  return { rows: list.slice((p - 1) * size, p * size), html: pages > 1 ? `<div class="pager"><button ${p <= 1 ? 'disabled' : ''} onclick="PG['${key}']=${p - 1};render()">‹ Өмнөх</button><span>${p} / ${pages} хуудас · нийт ${list.length}</span><button ${p >= pages ? 'disabled' : ''} onclick="PG['${key}']=${p + 1};render()">Дараах ›</button></div>` : '' };
}
let stockList = [];
VIEWS.stock = async () => {
  initF(); F.stab ||= 'list'; F.sq ||= '';
  const d = await api('/stock'); stockList = d.stock;
  const low = d.stock.filter(s => s.active && s.qty <= s.low).length;
  const head = `<div class="bar"><h2 style="margin:0">Агуулах</h2><div class="tabs" style="margin:0"><button class="${F.stab === 'list' ? 'on' : ''}" onclick="F.stab='list';render()">Үлдэгдэл</button><button class="${F.stab === 'moves' ? 'on' : ''}" onclick="F.stab='moves';render()">Хөдөлгөөн</button></div>`;
  if (F.stab === 'moves') {
    const pg = pager('moves', d.moves, 20);
    return head + `</div><div class="card scroll"><table class="dense"><tr><th>Огноо</th><th>Бараа</th><th>Төрөл</th><th class="right">Хэмжээ</th><th>Тайлбар</th><th>Хэн</th></tr>
    ${pg.rows.map(m => `<tr><td class="nowrap">${tm(m.ts)}</td><td>${esc(m.name)}</td><td>${MOVE[m.type] || m.type}</td><td class="right ${m.qty < 0 ? 'bad' : 'ok'}">${m.qty > 0 ? '+' : ''}${qf(m.qty)} ${unit(m.unit)}</td><td>${esc(m.note || '')}</td><td class="mute">${esc(m.by_nick || '')}</td></tr>`).join('')}</table>${pg.html}</div>`;
  }
  const sq = F.sq.trim().toLowerCase();
  const list = d.stock.filter(s => (!sq || s.name.toLowerCase().includes(sq)) && (!F.slow || (s.active && s.qty <= s.low)));
  const pg = pager('stock', list, 15);
  return head + `<input id="sq" placeholder="Хайх..." value="${esc(F.sq)}" style="width:180px" oninput="F.sq=this.value;PG.stock=1;F.focus='sq';render()">
    <label class="chk" style="margin:0"><input type="checkbox" ${F.slow ? 'checked' : ''} onchange="F.slow=this.checked;PG.stock=1;render()">Зөвхөн дуусаж буй (${low})</label>
    <span class="grow"></span>${rank() >= 3 ? '<button class="primary" onclick="stockEdit(0)">+ Бараа нэмэх</button>' : ''}</div>
  <div class="card scroll"><table class="dense"><tr><th>Бараа</th><th>Нэгж</th><th class="right">Үлдэгдэл</th><th class="right">Доод хэмжээ</th><th>Төлөв</th><th class="right">Үйлдэл</th></tr>
  ${pg.rows.map(s => `<tr class="${s.active ? '' : 'off'}"><td><b>${esc(s.name)}</b></td><td class="mute">${s.unit === 'g' ? 'грамм' : 'ширхэг'}</td>
    <td class="right nowrap"><b>${qf(s.qty)}</b> ${unit(s.unit)}</td><td class="right mute">${qf(s.low)}</td>
    <td>${!s.active ? '<span class="chip">идэвхгүй</span>' : s.qty <= 0 ? '<span class="chip red">дууссан</span>' : s.qty <= s.low ? '<span class="chip red">дуусаж байна</span>' : '<span class="chip green">хэвийн</span>'}</td>
    <td class="right nowrap"><button class="sm" onclick="stockMove(${s.id},'in')">+ Орлого</button> <button class="sm" onclick="stockMove(${s.id},'out')">− Хорогдол</button> <button class="sm" onclick="stockMove(${s.id},'count')">Тооллого</button>${rank() >= 3 ? ` <button class="sm" onclick="stockEdit(${s.id})">Засах</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="mute">Олдсонгүй</td></tr>'}</table>${pg.html}</div>`;
};
function stockEdit(id) {
  const s = stockList.find(x => x.id === id) || { active: 1, unit: 'pcs' };
  formModal(id ? 'Бараа засах' : 'Шинэ бараа', [{ k: 'name', label: 'Нэр' }, { k: 'unit', label: 'Хэмжих нэгж', type: 'select', opts: [['pcs', 'Ширхэг'], ['g', 'Грамм']] },
    ...(id ? [] : [{ k: 'qty', label: 'Эхний үлдэгдэл', type: 'number' }]), { k: 'low', label: 'Доод хэмжээ (үүнээс багасвал улаан болно)', type: 'number' }, { k: 'active', label: 'Идэвхтэй', type: 'check' }],
    s, o => api('/stock', { ...o, id }));
}
function stockMove(id, type) {
  const s = stockList.find(x => x.id === id), u = unit(s.unit);
  const fields = type === 'in' ? [{ k: 'qty', label: `Орж ирсэн хэмжээ (${u})`, type: 'number' }, { k: 'cost', label: 'Нийт төлсөн үнэ ₮ (оруулбал зарлагад бичигдэнэ)', type: 'number' },
    { k: 'pay_kind', label: 'Төлсөн хэлбэр', type: 'select', opts: [['cash', 'Бэлэн'], ['transfer', 'Шилжүүлэг']] }, { k: 'note', label: 'Тайлбар' }]
    : type === 'out' ? [{ k: 'qty', label: `Хасах хэмжээ (${u})`, type: 'number' }, { k: 'note', label: 'Шалтгаан', ph: 'Хагарсан, асгарсан...' }]
      : [{ k: 'qty', label: `Тоолсон бодит үлдэгдэл (${u}) — одоо ${qf(s.qty)}`, type: 'number' }, { k: 'note', label: 'Тайлбар' }];
  formModal(`${s.name} — ${MOVE[type]}`, fields, { qty: '', cost: '' }, o => api(`/stock/${id}/move`, { ...o, type }));
}

// ---------- тайлан ----------
const tbl = (head, rows) => `<table><tr>${head.map((h, i) => `<th class="${i ? 'right' : ''}">${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${i ? 'right' : ''}">${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}" class="mute">—</td></tr>`}</table>`;
VIEWS.report = async () => {
  initF();
  const r = await api(`/report?from=${F.from}&to=${F.to}`), s = r.sales, e = r.exp;
  const cpg = pager('chk', r.checks, 15);
  const stat = (l, v, c = '') => `<div class="stat"><small>${l}</small><b class="${c}">${v}</b></div>`;
  return dateBar() + `<div class="stats">
    ${stat('Борлуулалт', fmt(s.total), 'goldt')}${stat('Тооцооны тоо', s.n)}${stat('Бэлнээр', fmt(s.cash))}${stat('Картаар', fmt(s.card))}${stat('Шилжүүлгээр', fmt(s.transfer))}
    ${stat('Өрөөний цагийн орлого', fmt(s.time))}${stat('Хөнгөлөлт', fmt(s.discount))}${stat('Зарлага (нийт)', fmt(e.total), 'bad')}${stat('Зөрүү (орлого − зарлага)', fmt(s.total - e.total), s.total - e.total >= 0 ? 'ok' : 'bad')}
    ${stat('Кассад байх бэлэн мөнгө', fmt(s.cash - e.cash), 'goldt')}${stat('Нээлттэй тооцоо', r.open)}${stat('Буцаасан мөр', r.voids.n + ' · ' + fmt(r.voids.amount))}</div>
  <div class="cols">
    <div class="card scroll"><h3>Ангиллаар</h3>${tbl(['Ангилал', 'Тоо', 'Дүн'], r.by_cat.map(c => [CAT[c.cat] || c.cat, c.qty, fmt(c.amount)]))}</div>
    <div class="card scroll"><h3>Tip тасалбар</h3>${tbl(['', 'Тоо', 'Дүн'], [['Энэ хугацаанд хураасан (цалинд нэмэгдэх)', r.tips_redeemed.n, fmt(r.tips_redeemed.amount)],
      ['Нийт зарагдсан (бүх цаг үе)', r.tip_stats.sold, fmt(r.tip_stats.sold_amount)], ['Нийт хураасан (бүх цаг үе)', r.tip_stats.redeemed, fmt(r.tip_stats.redeemed_amount)], ['Хураагаагүй үлдсэн', r.tip_stats.outstanding, '']])}
      <p class="mute">Ээлжийн цалин (ирцээр): ${r.shift_pay.n} ээлж · ${fmt(r.shift_pay.amount)}</p></div>
    <div class="card scroll"><h3>Зарлага</h3>${tbl(['Ангилал', 'Хэлбэр', 'Дүн'], r.exp_by_cat.map(x => [ECAT[x.cat] || x.cat, EKIND[x.kind], fmt(x.amount)]))}</div>
    <div class="card scroll"><h3>Зөөгчөөр (захиалга авсан)</h3>${tbl(['Ажилтан', 'Дүн'], r.by_staff.map(x => [esc(x.nick), fmt(x.amount)]))}</div>
    <div class="card scroll"><h3>Бараагаар</h3>${tbl(['Бараа', 'Тоо', 'Дүн'], r.top.map(x => [esc(x.name), x.qty, fmt(x.amount)]))}</div>
    <div class="card scroll"><h3>Дуусаж буй бараа</h3>${tbl(['Бараа', 'Үлдэгдэл'], r.low_stock.map(x => [esc(x.name), `<span class="bad">${qf(x.qty)} ${unit(x.unit)}</span>`]))}</div>
  </div>
  <div class="card scroll"><h3>Тооцоонууд</h3>${tbl(['№ · Ширээ', 'Хаасан', 'Бэлэн', 'Карт', 'Шилжүүлэг', 'Хөнгөлөлт', 'Нийт'],
    cpg.rows.map(c => [`#${c.id} · ${esc(c.place)}`, `${tm(c.closed_at)} ${esc(c.by_nick || '')}`, fmt(c.pay_cash), fmt(c.pay_card), fmt(c.pay_transfer), fmt(c.discount), `<b>${fmt(c.total)}</b>`]))}${cpg.html}</div>`;
};

// ---------- цалин ----------
VIEWS.salary = async () => {
  initF();
  const d = await api('/salary?month=' + F.month), sum = k => d.rows.reduce((a, r) => a + r[k], 0);
  return `<div class="bar"><h2 style="margin:0">Цалин</h2><input type="month" value="${d.month}" onchange="F.month=this.value;render()"></div>
  <div class="card scroll"><table><tr><th>Ажилтан</th><th>Үүрэг</th><th class="right">Ирц</th><th class="right">Үндсэн цалин</th><th class="right">Tip</th><th class="right">Нийт</th><th class="right">Олгосон</th><th class="right">Үлдэгдэл</th><th></th></tr>
  ${d.rows.map(r => `<tr><td><b>${esc(r.nick)}</b> <span class="mute">${esc(r.code || '')}</span></td><td>${ROLE[r.role]}</td><td class="right">${r.days} өдөр</td>
    <td class="right">${fmt(r.base)} <span class="mute">${r.pay_type === 'month' ? 'сар' : 'ээлж'}</span></td><td class="right">${fmt(r.tips)}<div class="mute" style="font-size:11px">бүжиг ${fmt(r.tips_dance)} · энгийн ${fmt(r.tips_normal)}</div></td>
    <td class="right"><b>${fmt(r.total)}</b></td><td class="right">${fmt(r.paid)}</td><td class="right"><b class="${r.balance > 0 ? 'goldt' : ''}">${fmt(r.balance)}</b></td>
    <td><button class="gold" onclick="expModal({cat:'salary',staff_id:${r.id},amount:${r.balance}})">Олгох</button></td></tr>`).join('')}
  <tr><td colspan="3"><b>Нийт</b></td><td class="right"><b>${fmt(sum('base'))}</b></td><td class="right"><b>${fmt(sum('tips'))}</b></td><td class="right"><b>${fmt(sum('total'))}</b></td><td class="right"><b>${fmt(sum('paid'))}</b></td><td class="right"><b>${fmt(sum('balance'))}</b></td><td></td></tr></table></div>
  <p class="mute">Ээлжийн ажилтны цалин = ирцээр бүртгэсэн ээлжийн төлбөрийн нийлбэр. Сарын цалинтай ажилтанд сарын дүн нь бүтнээр тооцогдоно. "Олгох" дарахад зарлагад "Цалин / урьдчилгаа" болж бичигдэнэ.</p>`;
};

// ---------- тохиргоо ----------
let adm = {};
VIEWS.admin = async () => {
  initF();
  const tabs = [['staff', 'Ажилчид'], ['menu', 'Цэс'], ['places', 'Ширээ / өрөө'], ['qr', 'QR код'], ['gen', 'Ерөнхий']];
  let h = `<div class="tabs">${tabs.map(t => `<button class="${F.tab === t[0] ? 'on' : ''}" onclick="F.tab='${t[0]}';render()">${t[1]}</button>`).join('')}</div>`;
  if (F.tab === 'staff') {
    adm.staff = await api('/staff');
    h += `<div class="bar"><span class="grow mute">Мөрөн дээр дарж засна</span><button class="primary" onclick="staffEdit(0)">+ Ажилтан нэмэх</button></div><div class="card scroll"><table>
      <tr><th>Нэрвтрэх нэр</th><th>Код</th><th>Нэр</th><th>Утас</th><th>Үүрэг</th><th>Төрөл</th><th class="right">Цалин</th><th>PIN</th></tr>
      ${adm.staff.map(s => `<tr class="click ${s.active ? '' : 'off'}" onclick="staffEdit(${s.id})"><td><b>${esc(s.nick)}</b></td><td>${esc(s.code)}</td><td>${esc(s.name)}</td><td>${esc(s.phone)}</td><td>${ROLE[s.role]}</td>
        <td>${s.emp_type === 'shift' ? 'Ээлжийн' : 'Үндсэн'}</td><td class="right">${fmt(s.pay_amount)} / ${s.pay_type === 'month' ? 'сар' : 'ээлж'}</td><td>${s.has_pin ? '✓' : '—'}</td></tr>`).join('')}</table></div>`;
  } else if (F.tab === 'menu') {
    [adm.products, adm.stock] = await Promise.all([api('/products'), api('/stock').then(r => r.stock)]);
    h += `<div class="bar"><span class="grow mute">Мөрөн дээр дарж засна</span><button class="gold" onclick="setEdit(0)">+ Сет нэмэх</button><button class="primary" onclick="prodEdit(0)">+ Цэсэнд нэмэх</button></div><div class="card scroll"><table>
      <tr><th>Нэр</th><th>Ангилал</th><th class="right">Үнэ</th><th>Агуулахаас хасах</th><th>QR цэс</th></tr>
      ${adm.products.map(p => { const s = adm.stock.find(x => x.id === p.stock_id); return `<tr class="click ${p.active ? '' : 'off'}" onclick="${p.cat === 'set' ? 'setEdit' : 'prodEdit'}(${p.id})"><td><b>${esc(p.name)}</b></td><td>${CAT[p.cat]}${p.cat === 'tip' ? ' · ' + TK[p.tip_kind] : ''}</td><td class="right">${fmt(p.price)}</td>
        <td>${p.cat === 'set' ? setText(p) : s ? esc(s.name) + ' − ' + qf(p.stock_qty) + unit(s.unit) : '<span class="mute">—</span>'}</td><td>${p.qr ? '✓' : '—'}</td></tr>`; }).join('')}</table></div>`;
  } else if (F.tab === 'places') {
    adm.places = await api('/places');
    h += `<div class="bar"><span class="grow mute">Мөрөн дээр дарж засна</span><button class="primary" onclick="placeEdit(0)">+ Ширээ / өрөө нэмэх</button></div><div class="card scroll"><table>
      <tr><th>Нэр</th><th>Төрөл</th><th class="right">Цагийн үнэ</th><th class="right">Эрэмбэ</th></tr>
      ${adm.places.map(p => `<tr class="click ${p.active ? '' : 'off'}" onclick="placeEdit(${p.id})"><td><b>${esc(p.name)}</b></td><td>${KIND[p.kind]}</td><td class="right">${p.hourly_rate ? fmt(p.hourly_rate) : '—'}</td><td class="right">${p.sort}</td></tr>`).join('')}</table></div>`;
  } else if (F.tab === 'qr') {
    const st = await api('/settings'), base = st.base_url || (/localhost|127\.0\.0\.1/.test(location.host) ? st.lan : location.origin), url = base + '/menu.html';
    const q = qrcode(0, 'M'); q.addData(url); q.make();
    h += `<div class="card" style="max-width:560px"><h3>QR цэс — ганц код, бүх ширээнд адилхан</h3>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><div id="qr1" style="width:190px;background:#fff;padding:8px;border:1px solid var(--line);border-radius:8px">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>
      <div style="flex:1;min-width:220px"><p>Зочин хаанаас ч уншуулаад цэсээ үзнэ. Хэвлээд ширээ бүр дээр тавина. Ширээ нэмж, хассан ч энэ код <b>солигдохгүй</b>.</p>
        <p class="mute" style="word-break:break-all">Хаяг: ${esc(url)}<br>Хаягаа сольвол (Ерөнхий хэсэгт) код өөрчлөгдөнө — хэвлэхээсээ өмнө эцсийн хаягаа тавиарай.</p>
        <p>${st.qr_order ? 'Зочин цэснээс сонгоод ширээгээ зааж захиалга илгээж болно (зөөгч баталгаажуулна).' : 'Зөвхөн үзэх горим: зочин захиалга илгээхгүй.'} <span class="mute">Ерөнхий хэсэгт солино.</span></p>
        <div class="bar"><label style="margin:0">Нэг хуудсанд<select id="qrN" style="width:auto;margin-left:6px"><option>1</option><option>4</option><option selected>9</option><option>12</option></select></label><button class="primary" onclick="printQr()">Хэвлэх</button></div></div></div></div>`;
  } else {
    const st = adm.set = await api('/settings');
    h += `<div class="card" style="max-width:520px"><label>Клубын нэр<input id="sClub" value="${esc(st.club)}"></label>
      <label>Ажлын өдөр солигдох цаг (шөнө дундаас хойшхи борлуулалт энэ цаг хүртэл өмнөх өдөртөө орно)<input id="sCut" type="number" value="${st.cutoff}"></label>
      <label>Tip-ээс ажилтанд ногдох хувь (%)<input id="sTip" type="number" value="${st.tip_share}"></label>
      <label>QR цэсний үндсэн хаяг (хоосон бол дотоод сүлжээний хаяг: ${esc(st.lan)})<input id="sBase" value="${esc(st.base_url)}" placeholder="https://..."></label>
      <label class="chk"><input type="checkbox" id="sQrOrd" ${st.qr_order ? 'checked' : ''}>QR цэснээс зочин захиалга илгээж болно (унтраавал зөвхөн цэс үзнэ)</label>
      <label>Баримтын цаасны өргөн<select id="sPaper"><option value="80" ${st.paper === '80' ? 'selected' : ''}>80 мм (том)</option><option value="58" ${st.paper === '58' ? 'selected' : ''}>58 мм (жижиг)</option></select></label>
      <button class="primary" onclick="setSave()">Хадгалах</button></div>`;
  }
  return h;
};
function staffEdit(id) {
  const s = adm.staff.find(x => x.id === id) || { active: 1, role: 'waiter', emp_type: 'core', pay_type: 'shift' };
  formModal(id ? 'Ажилтан засах' : 'Шинэ ажилтан', [{ k: 'nick', label: 'Нэрвтрэх нэр' }, { k: 'code', label: 'Код', ph: 'B07' }, { k: 'name', label: 'Жинхэнэ нэр' }, { k: 'phone', label: 'Утас' },
    { k: 'role', label: 'Үүрэг', type: 'select', opts: Object.entries(ROLE) }, { k: 'emp_type', label: 'Төрөл', type: 'select', opts: [['core', 'Үндсэн ажилтан'], ['shift', 'Ээлжийн ажилтан']] },
    { k: 'pay_type', label: 'Цалингийн хэлбэр', type: 'select', opts: [['shift', 'Ээлж тутамд'], ['month', 'Сараар']] }, { k: 'pay_amount', label: 'Цалингийн дүн (₮) — нэг ээлж эсвэл нэг сар', type: 'number' },
    { k: 'pin', label: `PIN (4 оронтой) — захирал, ахлах, зөөгч нэвтрэхэд${id ? '. Солихгүй бол хоосон орхино' : ''}` }, { k: 'active', label: 'Идэвхтэй (ажиллаж байгаа)', type: 'check' }],
    s, o => api('/staff', { ...o, id }));
}
function prodEdit(id) {
  const p = adm.products.find(x => x.id === id) || { active: 1, qr: 1, cat: 'drink', stock_qty: 1 };
  formModal(id ? 'Цэс засах' : 'Цэсэнд нэмэх', [{ k: 'name', label: 'Нэр' }, { k: 'cat', label: 'Ангилал', type: 'select', opts: Object.entries(CAT).filter(e => e[0] !== 'set') }, { k: 'tip_kind', label: 'Tip-ийн төрөл (зөвхөн Tip ангилалд хамаарна)', type: 'select', opts: Object.entries(TK) }, { k: 'price', label: 'Үнэ (₮)', type: 'number' },
    { k: 'stock_id', label: 'Агуулахын аль бараанаас хасах вэ', type: 'select', opts: [['', '— хасахгүй —'], ...adm.stock.filter(s => s.active).map(s => [s.id, `${s.name} (${unit(s.unit)})`])] },
    { k: 'stock_qty', label: 'Нэг зарахад хасагдах хэмжээ (ширхэг эсвэл грамм)', type: 'number' }, { k: 'sort', label: 'Эрэмбэ', type: 'number' },
    { k: 'qr', label: 'QR цэсэнд харуулах', type: 'check' }, { k: 'active', label: 'Идэвхтэй', type: 'check' }], p, o => api('/products', { ...o, id }).then(refresh));
}
// ----- сет: хэд хэдэн зүйлийг нэг үнээр -----
const setParts = p => { try { return JSON.parse(p.set_items || '[]'); } catch { return []; } };
const setText = p => setParts(p).map(l => l.qty + '× ' + esc((adm.products.find(x => x.id === l.product_id) || {}).name || '?')).join(', ');
function setEdit(id) {
  const p = adm.products.find(x => x.id === id) || { active: 1, qr: 1 }, parts = setParts(p);
  const opts = sel => '<option value="">— сонгох —</option>' + adm.products.filter(x => x.cat !== 'set' && (x.active || x.id === sel)).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)} (${fmt(x.price)})</option>`).join('');
  modal(`<h3>${id ? 'Сет засах' : 'Шинэ сет'}</h3>
    <label>Сетийн нэр<input id="stName" value="${esc(p.name || '')}" placeholder="VIP сет"></label>
    <label>Сетийн үнэ (₮)<input id="stPrice" type="number" inputmode="numeric" value="${p.price || ''}" oninput="setCalc()"></label>
    <div class="mute" style="font-size:13px">Сетэд орох зүйлс (зарахад тус бүрийн үлдэгдэл хасагдана)</div>
    ${[0, 1, 2, 3, 4, 5, 6, 7].map(i => `<div class="bar" style="margin:5px 0"><select id="sp${i}" class="grow" onchange="setCalc()">${opts(parts[i] ? parts[i].product_id : 0)}</select><input id="sn${i}" type="number" inputmode="numeric" style="width:80px" placeholder="тоо" value="${parts[i] ? parts[i].qty : ''}" oninput="setCalc()"></div>`).join('')}
    <div class="row"><span>Тус тусдаа авбал</span><b id="stSum"></b></div>
    <label class="chk"><input type="checkbox" id="stQr" ${p.qr ? 'checked' : ''}>QR цэсэнд харуулах</label>
    <label class="chk"><input type="checkbox" id="stAct" ${p.active ? 'checked' : ''}>Идэвхтэй</label>
    <div class="btns"><button class="ghost" onclick="closeModal()">Болих</button><button class="primary" onclick="setSaveP(${id})">Хадгалах</button></div>`);
  setCalc();
}
const setRows = () => [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ product_id: +$('#sp' + i).value, qty: +$('#sn' + i).value || ($('#sp' + i).value ? 1 : 0) })).filter(l => l.product_id && l.qty > 0);
function setCalc() {
  const sum = setRows().reduce((a, l) => a + (adm.products.find(x => x.id === l.product_id) || { price: 0 }).price * l.qty, 0), pr = +$('#stPrice').value || 0;
  $('#stSum').textContent = fmt(sum) + (pr && sum > pr ? ` · хэмнэлт ${fmt(sum - pr)}` : '');
}
async function setSaveP(id) {
  const old = adm.products.find(x => x.id === id);
  await api('/products', { id, name: $('#stName').value, cat: 'set', price: +$('#stPrice').value, set_items: setRows(), qr: $('#stQr').checked ? 1 : 0, active: $('#stAct').checked ? 1 : 0, sort: old ? old.sort : -1 });
  closeModal(); await refresh(); render();
}
function placeEdit(id) {
  const p = adm.places.find(x => x.id === id) || { active: 1, kind: 'hall' };
  formModal(id ? 'Ширээ / өрөө засах' : 'Шинэ ширээ / өрөө', [{ k: 'name', label: 'Нэр' }, { k: 'kind', label: 'Төрөл', type: 'select', opts: Object.entries(KIND) },
    { k: 'hourly_rate', label: 'Цагийн үнэ ₮ (цагийн төлбөргүй бол 0)', type: 'number' }, { k: 'sort', label: 'Эрэмбэ', type: 'number' }, { k: 'active', label: 'Идэвхтэй', type: 'check' }],
    p, o => api('/places', { ...o, id }).then(refresh));
}
async function setSave() { await api('/settings', { club: $('#sClub').value, cutoff: +$('#sCut').value, tip_share: +$('#sTip').value, base_url: $('#sBase').value, paper: $('#sPaper').value, qr_order: $('#sQrOrd').checked ? 1 : 0 }); await refresh(); toast('Хадгаллаа ✓'); render(); }
function printQr() {
  const n = +$('#qrN').value || 9, cols = n === 1 ? 1 : n === 4 ? 2 : 3, w = window.open('', '_blank');
  if (!w) return toast('Хэвлэх цонх нээгдсэнгүй');
  const one = `<div><b class="t">${esc(S.club)}</b>${$('#qr1').innerHTML}<b>ЦЭС · MENU</b><small>Утасныхаа камераар уншуулна уу</small></div>`;
  w.document.write(`<meta charset="utf-8"><title>QR цэс</title><style>@page{margin:8mm}body{font-family:sans-serif;margin:0}.qrs{display:grid;grid-template-columns:repeat(${cols},1fr);gap:6mm}
    .qrs>div{border:1px dashed #999;border-radius:4mm;padding:${n === 1 ? 14 : 4}mm;text-align:center;break-inside:avoid;display:flex;flex-direction:column;gap:2mm;font-size:${n === 1 ? 26 : 15}px}
    .t{font-size:${n === 1 ? 44 : 20}px;letter-spacing:.1em}small{font-size:${n === 1 ? 18 : 11}px;color:#444}svg{width:100%;height:auto}</style><div class="qrs">${one.repeat(n)}</div>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

boot();
