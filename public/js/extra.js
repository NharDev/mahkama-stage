/* global CATALOG, Art, Voice, Sfx, Prefs, $, S, store, on, acts, forms, dialogs, opened, btn, esc, icon, seg, options, field, ROLES, say, toast, openDialog, close, enter, connect, home, homeTab, lookPicker, face, wsReady, myLook, setLook, start, chief */
/** الشكل الشخصي، لوحة الأدمن، المحكمة المؤجلة، ومشهد الافتتاح. */

// ------------------------------------------------------------------ الشكل الشخصي

const FRAMES = { '': 'بدون', gold: 'ذهبي', ice: 'جليدي', fire: 'ناري', royal: 'ملكي', rainbow: 'متحرك' };
const NAME_COLORS = ['', '#e9c46a', '#f2a097', '#8fd6ab', '#7cc8ff', '#c7a6ff', '#ff8fc0'];
let draft = null; // { look, color, frame, picUrl للمعاينة, pic: لم يتغير | null | data url }

function styler(p) {
  draft = { name: p.name, look: p.look % Art.COUNT, color: p.color, frame: p.frame, picUrl: p.pic, pic: undefined };
  return `<div class="preview" id="stprev">${stPreview()}</div>
  <fieldset class="look"><legend>الصورة</legend>${Array.from({ length: Art.COUNT }, (_, i) => `<button type="button" data-act="st" data-key="look" data-v="${i}" aria-label="صورة ${i + 1}" aria-pressed="${!p.pic && i === draft.look}">${Art.pfp(i)}</button>`).join('')}</fieldset>
  <label class="filebtn">أو ارفع صورة من جهازك<input type="file" id="stfile" accept="image/*"></label>
  <fieldset class="colors"><legend>لون الاسم</legend>${NAME_COLORS.map((c) => `<button type="button" data-act="st" data-key="color" data-v="${c}" style="background:${c || 'var(--ink)'}" aria-label="${c || 'بلا لون'}" aria-pressed="${c === p.color}"></button>`).join('')}<input type="color" id="stcolor" value="${p.color || '#ffffff'}" aria-label="لون آخر"></fieldset>
  <fieldset class="frames"><legend>إطار الصورة</legend>${Object.entries(FRAMES).map(([k, l]) => `<button type="button" data-act="st" data-key="frame" data-v="${k}" aria-pressed="${k === p.frame}">${l}</button>`).join('')}</fieldset>`;
}
const stPreview = () => `<span class="halo">${face({ look: draft.look, pic: draft.picUrl, frame: draft.frame })}</span><b${draft.color ? ` style="color:${draft.color}"` : ''}>${esc(draft.name)}</b>`;
function stSet(k, v) {
  draft[k] = v;
  if (k === 'look') { draft.pic = null; draft.picUrl = ''; }
  if ($('#stprev')) $('#stprev').innerHTML = stPreview();
  document.querySelectorAll(`[data-act="st"][data-key="${k}"]`).forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === String(v)));
}
acts.st = (d) => stSet(d.key, d.key === 'look' ? +d.v : d.v);
const stData = () => ({ look: draft.look, color: draft.color, frame: draft.frame, ...(draft.pic === undefined ? {} : { pic: draft.pic }) });
document.addEventListener('input', ({ target: e }) => {
  if (e.id === 'stcolor') stSet('color', e.value);
  if (e.id === 'stname') stSet('name', e.value);
});
document.addEventListener('change', async ({ target: e }) => {
  if (e.id !== 'stfile' || !e.files[0]) return;
  try {
    const bmp = await createImageBitmap(e.files[0]);
    const c = Object.assign(document.createElement('canvas'), { width: 192, height: 192 });
    const s = Math.min(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 192, 192);
    const url = c.toDataURL('image/jpeg', 0.82);
    stSet('picUrl', url);
    draft.pic = url;
  } catch { toast('لم نستطع قراءة هذه الصورة، جرّب صورة أخرى.'); }
});
dialogs.me = (p) => (S.me.locked
  ? '<p>شكلك مثبّت من الإدارة.</p>'
  : `${styler(p)}<div class="acts">${btn('savestyle', null, 'احفظ شكلي', 'solid')}</div>`);
acts.savestyle = () => {
  const d = stData();
  const old = store.get('style') || {};
  store.set('style', { color: d.color, frame: d.frame, pic: d.pic === undefined ? old.pic : d.pic });
  setLook(d.look);
  say('style', d);
  close();
};
/** الإدارة غيّرت اسمه أو صورته: يتغير عنده أيضًا وفي زياراته القادمة. */
on.identity = (d) => {
  store.set('name', d.name);
  setLook(d.look % Art.COUNT);
  store.set('style', { color: d.color, frame: d.frame, pic: d.pic });
  toast('حدّثت الإدارة اسمك أو شكلك.');
};

// ------------------------------------------------------------------ لوحة الأدمن

const Admin = { key: store.get('admin'), ok: false, rooms: [], at: null, find: '' };
{
  const m = /^#admin=([\w-]{20,})$/.exec(location.hash);
  if (m) {
    Admin.key = m[1];
    Admin.fresh = true;
    history.replaceState(null, '', location.pathname + location.search);
  }
}
const adminDo = (op, d = {}) => { if (wsReady()) say('admin_do', { op, code: Admin.at && Admin.at.code, id: Admin.at && Admin.at.id, ...d }); };
on.admin = (d) => {
  Admin.ok = d.ok;
  if (!d.ok) { store.del('admin'); Admin.key = null; if (Admin.fresh) toast('رابط الأدمن غير صحيح.'); return; }
  store.set('admin', Admin.key);
  if (Admin.fresh) { Admin.fresh = false; toast('صار هذا الجهاز جهاز الأدمن.'); acts.admin(); }
};
on.admin_list = (d) => { Object.assign(Admin, d); if ($('#admlist')) $('#admlist').innerHTML = adminList(); };
on.admin_ok = (d) => toast(d.text);
acts.admin = () => { Admin.at = null; openDialog('admin'); if (wsReady()) say('admin_list'); else connect(() => say('admin_list')); };
setInterval(() => { if ($('#admlist') && $('#dlg').open) { if (wsReady()) say('admin_list'); } }, 2500);
const admRoom = () => Admin.at && Admin.rooms.find((r) => r.code === Admin.at.code);

function adminList() {
  const q = Admin.find.trim().replace(/^#/, '').toLowerCase();
  const rooms = Admin.rooms.map((r) => ({ ...r, hit: r.players.filter((p) => !q || p.tid.includes(q) || p.name.toLowerCase().includes(q)) })).filter((r) => r.hit.length || r.code.toLowerCase().includes(q));
  return rooms.length ? rooms.map((r) => `<section class="admroom"><div class="linkrow"><b>${esc(r.title)}</b><small dir="ltr">${r.code}</small><small>${r.phase}</small>${btn('admroom', null, 'إدارة', 'ghost', `data-code="${r.code}"`)}</div>
    ${r.hit.map((p) => `<button type="button" class="row${p.on ? '' : ' away'}" data-act="admperson" data-code="${r.code}" data-id="${p.id}"><span class="face">${face(p)}</span><span class="nm"><b${p.color ? ` style="color:${p.color}"` : ''}>${esc(p.name)}</b><small>${ROLES[p.role].label}</small></span><small dir="ltr">#${p.tid}</small></button>`).join('')}</section>`).join('') : '<p class="none">لا أحد مطابق الآن.</p>';
}
dialogs.admin = () => `<h2>لوحة الأدمن</h2><div class="stack"><input id="admfind" value="${esc(Admin.find)}" placeholder="ابحث بالاسم أو المعرّف المؤقت أو رمز الجلسة" aria-label="بحث">
  <div id="admlist">${adminList()}</div>
  <details><summary>الموقع كله</summary><div class="stack"><form data-form="admsay" class="inline"><input name="text" required maxlength="160" placeholder="إعلان يظهر لكل المحاكم" aria-label="إعلان"><button class="solid">أرسل</button></form>
  ${btn('admrestart', null, 'أعد تشغيل الخادم مع حفظ المحاكم', 'ghost wide')}<p class="hint">ينقطع الاتصال ثانيتين تقريبًا ثم يعود الجميع إلى مقاعدهم.</p></div></details></div>`;
document.addEventListener('input', ({ target: e }) => { if (e.id === 'admfind') { Admin.find = e.value; $('#admlist').innerHTML = adminList(); } });
acts.admperson = (d) => { Admin.at = { code: d.code, id: d.id }; openDialog('admperson'); };
acts.admroom = (d) => { Admin.at = { code: d.code }; openDialog('admroom'); };
dialogs.admperson = () => {
  const r = admRoom();
  const p = r && r.players.find((x) => x.id === Admin.at.id);
  if (!p) return `<h2>غادر القاعة</h2>${btn('admin', null, 'ارجع', 'ghost')}`;
  return `<h2>${esc(p.name)}</h2><p>المعرّف المؤقت <b dir="ltr">#${p.tid}</b>، في «${esc(r.title)}»</p><form data-form="admedit">
    <div class="two">${field('الاسم', `<input id="stname" name="name" required maxlength="24" value="${esc(p.name)}">`)}${field('لقب تحت الاسم', `<input name="title" maxlength="24" value="${esc(p.title)}">`)}</div>
    ${styler(p)}
    ${p.role === 'judge' ? '' : field('الدور', `<select name="role">${options(Object.fromEntries(Object.entries(ROLES).filter(([k]) => k !== 'judge').map(([k, v]) => [k, v.label])), p.role)}</select>`)}
    <label class="check"><input type="checkbox" name="lock"${p.locked ? ' checked' : ''}> ثبّت الشكل فلا يقدر يغيّره</label>
    <button class="solid wide">طبّق عند الجميع</button></form>
    <div class="acts">${p.role === 'judge' ? '' : btn('admdo', null, 'اجعله القاضي', 'ghost', 'data-op="judge"')}${btn('admdo', null, 'أخرجه', 'no', 'data-op="kick"')}${btn('admin', null, 'ارجع', 'ghost')}</div>`;
};
dialogs.admroom = () => {
  const r = admRoom();
  if (!r) return `<h2>انتهت الجلسة</h2>${btn('admin', null, 'ارجع', 'ghost')}`;
  return `<h2>${esc(r.title)}</h2><p>الرمز <b dir="ltr">${r.code}</b>، ${r.phase}</p><form data-form="admcase">${field('اسم المحكمة', `<input name="court" maxlength="40" value="${esc(r.court)}">`)}${field('عنوان القضية', `<input name="title" maxlength="80" value="${esc(r.title)}">`)}${field('التهمة', `<input name="charge" maxlength="160" value="${esc(r.charge)}">`)}<button class="solid wide">احفظ</button></form>
    <form data-form="admsay" class="inline"><input name="text" required maxlength="160" placeholder="إعلان لهذه القاعة" aria-label="إعلان"><button class="ghost">أرسل</button></form>
    <div class="acts">${btn('admdo', null, 'أنهِ الجلسة للجميع', 'no', 'data-op="close"')}${btn('admin', null, 'ارجع', 'ghost')}</div>`;
};
acts.admdo = (d) => { adminDo(d.op); acts.admin(); };
acts.admrestart = () => { adminDo('restart'); close(); };
forms.admedit = (f) => { adminDo('edit', { name: f.name, title: f.title, role: f.role, lock: !!f.lock, ...stData() }); acts.admin(); };
forms.admcase = (f) => { adminDo('case', f); acts.admin(); };
forms.admsay = (f, form) => { adminDo('say', { ...f, code: Admin.at && Admin.at.code }); form.reset(); };

// ------------------------------------------------------------------ مشهد الافتتاح

let cutEnd = null;
function cutscene({ title, court, cast = [], last = 'بدأت الجلسة' }) {
  if (cutEnd) cutEnd();
  const el = $('#cut');
  const still = !Prefs.ui.motion || matchMedia('(prefers-reduced-motion:reduce)').matches;
  const castAt = 2.6;
  const endAt = castAt + cast.length * 0.55 + (cast.length ? 1.2 : 0.4);
  el.innerHTML = `<div class="beam"></div><div class="door r"></div><div class="door l"></div>
    <div class="cutbody"><p class="c1">${esc(court)}</p><h2 class="c2">${esc(title)}</h2>
    ${cast.length ? `<ul>${cast.map((p, i) => `<li style="--d:${castAt + i * 0.55}s"><span class="halo">${face(p)}</span><b>${esc(p.name)}</b><small>${ROLES[p.role].label}</small></li>`).join('')}</ul>` : ''}
    <strong style="--d:${endAt}s">${esc(last)}</strong></div>${btn('cutskip', null, 'تخطَّ', 'link cutskip')}`;
  el.hidden = false;
  el.showPopover?.();
  const timers = still ? [] : [setTimeout(() => Sfx.play('doors'), 500), ...cast.map((_, i) => setTimeout(() => Sfx.play('step'), (castAt + i * 0.55) * 1000)), setTimeout(() => Sfx.play('verdict'), endAt * 1000)];
  return new Promise((done) => {
    cutEnd = () => { cutEnd = null; timers.forEach(clearTimeout); if (el.matches(':popover-open')) el.hidePopover(); el.hidden = true; el.innerHTML = ''; done(); };
    timers.push(setTimeout(() => cutEnd && cutEnd(), still ? 2600 : (endAt + 2) * 1000));
  });
}
acts.cutskip = () => cutEnd && cutEnd();
splash.opening = () => {
  const order = ['judge', 'prosecutor', 'plaintiff', 'defense', 'defendant'];
  cutscene({ title: S.title, court: S.court, cast: order.flatMap((r) => S.players.filter((p) => p.role === r && p.on).slice(0, 2)).slice(0, 6) });
};
splash.announce = (d) => show(`<p>إعلان من الإدارة</p><b>${esc(d.text)}</b>`, 'result', 6000);

// ------------------------------------------------------------------ محكمة لوقت لاحق
// كل بيانات الموعد داخل الرابط نفسه، فلا يضيع لو نام الخادم أو تحدّث.

const b64 = { enc: (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), dec: (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))) };
const hex = (u) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('');
const myLater = () => (store.get('later') || []).filter((x) => x.at > Date.now() - 6 * 3600_000);
const localISO = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function laterForm(me) {
  const quick = [[10, 'بعد 10 دقائق'], [60, 'بعد ساعة'], [180, 'بعد 3 ساعات'], [1440, 'بكرا بنفس الوقت']];
  const mine = myLater();
  return `<form data-form="later">${me}<label>عنوان القضية<input name="title" required maxlength="80" placeholder="قضية سرقة الشاحن"></label><label>التهمة (اختياري)<input name="charge" maxlength="120"></label>
    <label>الموعد<input type="datetime-local" name="at" id="laterat" required value="${localISO(Date.now() + 3600_000)}"></label><div class="chips">${quick.map(([m, l]) => `<button type="button" class="ghost" data-act="lateradd" data-m="${m}">${l}</button>`).join('')}</div>
    <button class="solid wide">احجز الموعد وانسخ الرابط</button></form>
    ${mine.length ? `<div class="mylater"><h2>محاكمك القادمة</h2>${mine.map((x) => `<div class="linkrow"><b>${esc(x.title)}</b><small>${whenText(x.at)}</small><button type="button" class="ghost" data-act="lateropen" data-p="${x.p}">افتح</button></div>`).join('')}</div>` : ''}`;
}
const whenText = (at) => new Date(at).toLocaleString('ar', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
acts.lateradd = (d) => { $('#laterat').value = localISO(Date.now() + d.m * 60_000); };
acts.lateropen = (d) => { history.replaceState(null, '', `/c/${d.p}`); home(); };
forms.later = async (f) => {
  const at = new Date(f.at).getTime();
  if (!(at > Date.now())) return toast('اختر موعدًا في المستقبل.');
  store.set('name', f.name);
  const host = hex(crypto.getRandomValues(new Uint8Array(16)));
  const k = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(host))).slice(0, 16);
  const p = b64.enc(JSON.stringify([f.title.trim(), f.charge.trim(), f.name.trim(), Math.round(at / 1000), k]));
  store.set('later', [...myLater(), { p, host, at, title: f.title.trim() }]);
  history.replaceState(null, '', `/c/${p}`);
  home();
  acts.latercopy();
};
acts.latercopy = async () => { try { await navigator.clipboard.writeText(location.href); toast('نُسخ رابط الموعد، أرسله لأصحابك.'); } catch { prompt('انسخ الرابط', location.href); } };

let L = null; // الموعد المفتوح: { p, title, charge, judge, at, host, ready, state }
let laterSkew = 0;
function laterPage(p) {
  if (!L || L.p !== p) {
    try {
      const [title, charge, judge, at, k] = JSON.parse(b64.dec(p));
      if (!title || !(at > 0) || !k) throw 0;
      L = { p, title, charge, judge, at: at * 1000, host: (myLater().find((x) => x.p === p) || {}).host || '', ready: false, state: 'count' };
    } catch { L = null; history.replaceState(null, '', '/'); toast('رابط الموعد ناقص أو غير صحيح.'); return false; }
    // يوقظ الخادم مبكرًا، ونأخذ منه الوقت الصحيح لو كانت ساعة الجهاز خاطئة
    const t0 = Date.now();
    fetch('/healthz').then((r) => r.json()).then((d) => { if (d.now) laterSkew = d.now - (t0 + Date.now()) / 2; }).catch(() => {});
  }
  document.title = `${L.title} | موعد المحكمة`;
  drawLater();
  return true;
}
function drawLater() {
  lastSec = -1;
  const over = L.state !== 'count';
  const units = [['d', 'يوم'], ['h', 'ساعة'], ['m', 'دقيقة'], ['s', 'ثانية']];
  const seat = L.ready
    ? `<p class="booked">${over ? 'أنت على الباب، تدخل فور فتح القاعة.' : `مقعدك محجوز يا ${esc(store.get('name'))}. ابقَ في الصفحة وتدخل وحدك عند الموعد.`}</p>`
    : `<form data-form="laterseat"><label>اسمك في القاعة<input name="name" required maxlength="24" autocomplete="nickname" value="${esc(store.get('name') || '')}"></label>${lookPicker()}<button class="solid wide">${over ? 'ادخل القاعة' : 'احجز مقعدي'}</button></form>`;
  $('#home').innerHTML = `<section class="later"><p class="lcourt">المحكمة العليا</p><h1>${esc(L.title)}</h1>${L.charge ? `<p>${esc(L.charge)}</p>` : ''}
    <p class="lwhen">${whenText(L.at)}، برئاسة ${esc(L.judge)}</p>
    ${over ? `<p class="lopen">${L.host ? 'حان الموعد' : 'حان الموعد، بانتظار القاضي'}</p>` : `<div class="count" role="timer">${units.map(([k, l]) => `<div data-u="${k}"><b>00</b><small>${l}</small></div>`).join('')}</div>`}
    <div class="desk">${seat}${L.host && !over ? btn('laternow', null, 'ابدأ الآن قبل الموعد', 'ghost wide') : ''}${btn('latercopy', 'copy', 'انسخ رابط الموعد', 'link')}<button type="button" class="link" data-act="fresh">الصفحة الرئيسية</button></div></section>`;
  tickLater();
}
forms.laterseat = (f) => { store.set('name', f.name); L.ready = true; Voice.unlock().catch(() => {}); if (L.state === 'count') drawLater(); else enterLater(); };
acts.laternow = () => { if (!store.get('name')) return toast('اكتب اسمك أولًا.'); L.ready = true; goLater(); };
const onLater = () => L && !S && !$('#home').hidden && location.pathname.startsWith('/c/');
let lastSec = -1;
function tickLater() {
  if (!onLater() || L.state !== 'count') return;
  const left = Math.max(0, Math.ceil((L.at - Date.now() - laterSkew) / 1000));
  if (left === lastSec) return;
  lastSec = left;
  const v = { d: Math.floor(left / 86400), h: Math.floor(left / 3600) % 24, m: Math.floor(left / 60) % 60, s: left % 60 };
  for (const [k, n] of Object.entries(v)) {
    const box = $(`.count [data-u="${k}"]`);
    if (!box) continue;
    if (k === 'd') box.hidden = !n;
    const text = String(n).padStart(2, '0');
    const b = $('b', box);
    if (b.textContent !== text) { b.textContent = text; b.getAnimations().forEach((a) => a.cancel()); if (Prefs.ui.motion) b.animate([{ transform: 'translateY(-.22em)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'ease-out' }); }
  }
  const big = $('#last');
  if (left <= 10 && left > 0) {
    big.hidden = false;
    big.innerHTML = `<b>${left}</b>`;
    Sfx.play('tick');
  } else big.hidden = true;
  if (!left) goLater();
}
async function goLater() {
  $('#last').hidden = true;
  L.state = 'cut';
  await cutscene({ title: L.title, court: 'المحكمة العليا', last: 'حان موعد المحكمة' });
  L.state = 'open';
  if (L.ready) { drawLater(); enterLater(); } else drawLater();
}
function enterLater() {
  if (!L || S) return;
  enter('join', { later: L.p, host: L.host, name: store.get('name'), ...myCard() });
}
/** القاضي لم يفتح القاعة بعد: نعيد المحاولة وحدنا. */
function laterNotOpen() {
  if (!L) return;
  if ($('.booked') === null) drawLater();
  setTimeout(() => { if (onLater() && L.ready) enterLater(); }, 4000);
}
setInterval(tickLater, 200);
setInterval(() => { if (onLater()) fetch('/healthz').catch(() => {}); }, 5 * 60_000);
const myCard = () => { const s = store.get('style') || {}; return { look: myLook, color: s.color, frame: s.frame, pic: s.pic }; };

start();
if (Admin.key && !wsReady()) { if (!S && Admin.fresh) connect(); }
