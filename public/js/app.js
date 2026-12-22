/* global CATALOG, Art, Voice, Sfx, Prefs */
const { ROLES, PHASES, OBJECTIONS, HANDS, DECISIONS } = CATALOG;
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = Art.icon;
const ORDER = ['opening', 'prosecution', 'witnesses', 'defense', 'lastword', 'deliberation', 'verdict', 'closed'];
const CH = { public: 'القاعة', bench: 'هيئة المحكمة', prosecution: 'فريق الادعاء', defense: 'فريق الدفاع' };
const NET = ['اتصال جيد', 'اتصال متوسط', 'اتصال ضعيف'];
const RULES = { majority: 'أغلبية', twothirds: 'ثلثان', unanimous: 'إجماع' };
const WHO = { panel: 'هيئة المحكمة والمحلّفون', jury: 'المحلّفون فقط', bench: 'القضاة فقط', all: 'كل من في القاعة' };

let ws;
let S = null; // آخر حالة من الخادم
let skew = 0;
let logs = [];
let chats = [];
let tab = 'chat';
let unread = 0;
let session = null; // { code, token }
let wantMic = false;
let selfTalking = false;
let retry = 0;
let waiting = null; // { code, court } على الباب بانتظار القاضي
let beatAt = 0;
const store = {
  get: (k, s = localStorage) => { try { return JSON.parse(s.getItem(k)); } catch { return null; } },
  set: (k, v, s = localStorage) => { try { s.setItem(k, JSON.stringify(v)); } catch { /* التخزين مقفل */ } },
  del: (k, s = localStorage) => { try { s.removeItem(k); } catch { /* التخزين مقفل */ } }
};
let myLook = store.get('look');
if (!Number.isInteger(myLook) || myLook < 0 || myLook >= Art.COUNT) myLook = Math.floor(Math.random() * 8);

const say = (type, payload = {}) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, payload })); else toast('انقطع الاتصال، نحاول الآن.'); };
const chief = () => S && S.me.role === 'judge';
const byId = (id) => S.players.find((p) => p.id === id);
const clock = (at) => new Date(at).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function toast(text) {
  const t = document.createElement('div');
  t.textContent = text;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 3800);
}
/** يحدّث الجزء فقط إذا تغير، ويحافظ على التركيز لمستخدمي لوحة المفاتيح. */
function paint(el, html) {
  if (el._html === html) return;
  const a = document.activeElement;
  const key = el.contains(a) && a.dataset.k;
  const x = [...el.querySelectorAll('[data-scroll]')].map((n) => n.scrollLeft);
  el._html = html;
  el.innerHTML = html;
  el.querySelectorAll('[data-scroll]').forEach((n, i) => { n.scrollLeft = x[i] || 0; });
  if (key) $(`[data-k="${CSS.escape(key)}"]`, el)?.focus();
}
const btn = (act, ic, label, cls = '', data = '') => `<button type="button" class="${cls}" data-act="${act}" data-k="${act}" aria-label="${label}" ${data}>${ic ? icon(ic) : ''}<span>${label}</span></button>`;

// ------------------------------------------------------------------ الاتصال

function connect(then) {
  beatAt = 0;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { retry = 0; then && then(); };
  ws.onmessage = ({ data }) => {
    if (typeof data !== 'string') return Voice.receive(data);
    const { type, payload } = JSON.parse(data);
    if (on[type]) on[type](payload);
  };
  ws.onclose = () => {
    if (waiting) { const { code } = waiting; waiting = null; home(code); return toast('انقطع الاتصال أثناء الانتظار، جرّب مرة ثانية.'); }
    if (!session) return;
    document.body.classList.add('offline');
    setTimeout(() => connect(() => say('join', { code: session.code, token: session.token, device: Prefs.device })), Math.min(8000, 700 * 2 ** retry++));
  };
}
/** نبضة من جهة المتصفح: إذا لم يرد الخادم 15 ثانية فالاتصال ميت ولو بدا مفتوحًا، فنعيده. */
setInterval(() => {
  if (!ws || ws.readyState !== 1 || !(session || waiting)) return;
  if (!beatAt) { beatAt = Date.now(); ws.send('{"type":"beat"}'); } else if (Date.now() - beatAt > 15_000) lost();
}, 5000);
function lost() {
  if (!ws || ws.readyState > 1) return;
  const dead = ws;
  const { onclose } = dead;
  dead.onclose = dead.onmessage = null;
  dead.close();
  onclose();
}
addEventListener('offline', lost);

/** نخبر الحارس أن صاحب الجهاز يتحرك أو يتكلم. */
let aliveAt = 0;
function active(talk) {
  if (!S || Date.now() - aliveAt < 10_000 || !ws || ws.readyState !== 1) return;
  aliveAt = Date.now();
  ws.send(JSON.stringify({ type: 'alive', payload: { talk } }));
}
for (const k of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(k, () => active(false), { passive: true });

function enter(type, payload) {
  Voice.unlock().catch(() => {});
  const go = () => say(type, { ...payload, device: Prefs.device });
  if (ws && ws.readyState === 1) go(); else connect(go);
}
function quit(text) {
  session = null;
  if ($('#check').open) $('#check').close();
  S = null;
  wantMic = false;
  Voice.quit();
  store.del('session', sessionStorage);
  if ($('#dlg').open) $('#dlg').close();
  $('#splash').hidden = true;
  history.replaceState(null, '', '/');
  document.body.classList.remove('offline');
  home();
  if (text) toast(text);
}

const on = {
  beat() { beatAt = 0; },
  waiting(d) { waiting = d; home(); },
  refused(d) { const { code } = waiting || {}; waiting = null; home(code); toast(d.text); },
  joined(d) {
    waiting = null;
    session = d;
    document.body.classList.remove('offline');
    store.set('session', d, sessionStorage);
    store.set('seat', d);
    history.replaceState(null, '', `/s/${d.code}`);
    if (wantMic) say('mic', { on: true });
  },
  state(s) {
    const first = !S;
    S = s;
    skew = s.now - Date.now();
    if (first) { $('#home').hidden = true; $('#home').innerHTML = ''; $('#room').hidden = false; if (chief()) tab = 'people'; }
    Voice.sync(s);
    render();
    if (first && chief() && s.players.length === 1) openDialog('invite');
  },
  history(h) { logs = h.log; chats = h.chat; if (S) panel(); },
  log(e) { logs.push(e); if (S && tab === 'log') panel(); },
  chat(m) {
    chats.push(m);
    if (tab !== 'chat' || !$('#side').getClientRects().length) unread++;
    if (S) { panel(); tabs(); bar(); }
  },
  rtc: (d) => Voice.onsignal(d),
  peer_reset: (d) => { Voice.reset(d.id); if (S) Voice.sync(S); },
  note: (d) => toast(d.text),
  fail(d) {
    toast(d.text);
    if (d.code === 'no_room' || d.code === 'need_name') {
      const code = session && session.code;
      if (session) quit();
      store.del('seat');
      if (d.code === 'need_name' && code) home(code);
    }
  },
  fx(d) { Sfx.play(d.kind); if (d.kind === 'knock') toast(`${d.name} يحاول الدخول (${d.why})`); if (splash[d.kind] && (Prefs.ui.splash || d.kind === 'warn')) splash[d.kind](d); if (d.kind === 'oath') openDialog('oath'); },
  kicked: (d) => quit(`أُخرجت من القاعة: ${d.why}`),
  replaced: () => quit('فُتحت الجلسة من نافذة أخرى.')
};

// ------------------------------------------------------------------ اللحظات الكبيرة

let splashTimer;
function show(html, cls, ms) {
  const el = $('#splash');
  el.className = cls;
  el.innerHTML = html;
  el.hidden = false;
  clearTimeout(splashTimer);
  splashTimer = setTimeout(() => { el.hidden = true; }, ms);
}
const splash = {
  objection: (d) => show(`<b>اعتراض!</b><p>${esc(d.name)}: ${esc(d.reason)}</p>`, 'objection', 1900),
  ruling: (d) => show(`<b>${d.accepted ? 'الاعتراض مقبول' : 'الاعتراض مرفوض'}</b><p>${esc(d.name)}: ${esc(d.reason)}</p>`, d.accepted ? 'yes' : 'no', 1900),
  phase: (d) => show(`<b>${esc(d.label)}</b>`, 'phase', 1500),
  warn: (d) => show(`<b>إنذار من المحكمة</b><p>الإنذار ${d.count} من 3. الثالث يخرجك من القاعة.</p>`, 'no', 3000),
  vote_result: ({ vote }) => show(`<p>${esc(vote.question)}</p><b>${esc(vote.line)}</b>${bars(vote)}`, 'result', 5500),
  verdict: ({ verdict: v }) => show(`<p>حكمت المحكمة على ${esc(v.name)}</p><b>${esc(v.label)}</b>${v.sentence ? `<p>العقوبة: ${esc(v.sentence)}</p>` : ''}`, `verdict ${v.decision}`, 7000)
};
function bars(v) {
  const max = Math.max(1, v.result.cast);
  return `<ul class="bars">${v.options.map((o, i) => `<li><span>${esc(o)}</span><i style="--w:${(v.result.counts[i] / max) * 100}%"></i><em>${v.result.counts[i]}</em>${v.names ? `<small>${esc(v.names.filter((n) => n.choice === i).map((n) => n.name).join('، '))}</small>` : ''}</li>`).join('')}</ul>`;
}

// ------------------------------------------------------------------ الصفحة الأولى

function lookPicker() {
  return `<fieldset class="look"><legend>صورتك</legend>${Array.from({ length: Art.COUNT }, (_, i) => `<button type="button" data-act="look" data-n="${i}" aria-label="صورة ${i + 1}" aria-pressed="${i === myLook}">${Art.pfp(i)}</button>`).join('')}</fieldset>`;
}
function home(code = (/^\/s\/([A-Za-z0-9]+)/.exec(location.pathname) || [])[1]) {
  $('#room').hidden = true;
  const el = $('#home');
  el.hidden = false;
  if (waiting) {
    el.innerHTML = `<div class="intro"><h1>${esc(waiting.court)}</h1><p>أنت على باب القاعة. وصل طلبك إلى القاضي، وتدخل فور موافقته.</p></div><div class="desk">${btn('cancel_wait', null, 'ألغِ الطلب', 'ghost')}</div>`;
    return;
  }
  const key = new URLSearchParams(location.search).get('k') || '';
  const seat = store.get('seat');
  const name = esc(store.get('name') || '');
  const me = `<label>اسمك في القاعة<input name="name" required maxlength="24" autocomplete="nickname" value="${name}"></label>${lookPicker()}`;
  const back = seat && (!code || seat.code === code) ? `<button type="button" class="ghost wide" data-act="resume">ارجع إلى مقعدك في الجلسة ${esc(seat.code)}</button>` : '';
  el.innerHTML = `<div class="intro"><h1>المحكمة العليا</h1><p>${code ? 'وصلك استدعاء. اكتب اسمك وادخل القاعة.' : 'قاضٍ واحد يدير الجلسة، والباقون محامون وموكّلون وشهود ومحلّفون. كلام بالصوت، واعتراضات، وتصويت، وحكم.'}</p></div>
  <div class="desk">${code
    ? `<form data-form="join"><h2>الدخول إلى الجلسة ${esc(code.toUpperCase())}</h2><input type="hidden" name="code" value="${esc(code)}"><input type="hidden" name="key" value="${esc(key)}">${me}<button class="solid wide">ادخل القاعة</button>${back}<button type="button" class="link" data-act="fresh">أريد فتح محكمة جديدة</button></form>`
    : `<form data-form="create"><h2>افتح محكمة، وأنت القاضي</h2>${me}<label>عنوان القضية<input name="title" maxlength="80" placeholder="قضية سرقة الشاحن"></label><label>التهمة<input name="charge" maxlength="160" placeholder="أخذ الشاحن ولم يُعِده منذ شهر"></label><button class="solid wide">افتح الجلسة</button></form>
      <form data-form="code"><h2>عندك رمز؟</h2><label>رمز الجلسة<input name="code" required maxlength="5" minlength="5" autocapitalize="characters" autocomplete="off" dir="ltr" class="code"></label><button class="ghost wide">ادخل بالرمز</button>${back}</form>`}</div><div class="foot">${btn('dlg', 'gear', 'إعدادات المايك والواجهة', 'link', 'data-kind="sound"')}</div>`;
}

// ------------------------------------------------------------------ القاعة

function render() {
  document.body.dataset.phase = S.phase;
  top_();
  nowLine();
  queue();
  scene();
  tabs();
  panel();
  bar();
  live();
  const c = $('#check');
  const ask = S.me.check || S.me.afk;
  document.title = ask ? 'هل أنت هنا؟' : `${S.title} | ${S.court}`;
  if (ask) {
    paint(c, `<h2>هل أنت هنا؟</h2><p>${S.me.afk ? 'سجّلك الحارس AFK لأنك لم ترد، فسُحبت منك الكلمة.' : `يتفقّد الحارس الحضور. إذا لم ترد خلال <time data-end="${S.me.check}" data-free="1"></time> تُسجَّل AFK.`}</p>${btn('here', null, S.me.afk ? 'رجعت' : 'أنا هنا', 'solid wide')}`);
    if (!c.open) c.showModal();
  } else if (c.open) c.close();
  const d = $('#dlg');
  if (S.me.summon && !(d.open && d.dataset.kind === 'summoned')) openDialog('summoned');
  else if (!S.me.summon && d.dataset.kind === 'summoned' && d.open) d.close();
}

function top_() {
  const c = chief();
  paint($('#top'), `<div class="brand"><div><h1>${esc(S.court)}</h1><p>${esc(S.title)} <span>رقم ${esc(S.caseNo)}</span></p></div></div>
  <div class="tools"><b class="phase">${S.phase !== 'prep' && S.phase !== 'closed' ? '<i></i>' : ''}${PHASES[S.phase]}</b>
  ${c ? btn('dlg', 'edit', 'القضية', 'ghost', 'data-kind="case"') : ''}${btn('dlg', 'summon', c ? 'استدعاء' : 'دعوة', c ? 'solid' : 'ghost', 'data-kind="invite"')}${btn('dlg', 'gear', 'الإعدادات', 'ghost', 'data-kind="sound"')}${btn('dlg', 'leave', 'خروج', 'ghost', 'data-kind="leave"')}</div>`);
}

function nowLine() {
  let text;
  let extra = '';
  let cls = '';
  const holders = S.players.filter((p) => p.floor);
  if (S.objection) {
    cls = 'alert';
    text = `<b>اعتراض من ${esc(S.objection.name)}: ${esc(S.objection.label)}</b>${S.objection.note ? ` <span>${esc(S.objection.note)}</span>` : ''}`;
    if (chief()) extra = btn('rule', null, 'مقبول', 'yes', 'data-v="1"') + btn('rule', null, 'مقبول مع سحب الكلمة', 'yes', 'data-v="1" data-cut="1"') + btn('rule', null, 'مرفوض', 'no');
    else if (S.objection.by === S.me.id) extra = btn('withdraw', null, 'اسحب اعتراضي', 'ghost');
    else text += ' <span>القرار لرئيس المحكمة.</span>';
  } else if (S.silence) { cls = 'alert'; text = '<b>صمت في القاعة</b> <span>الكلام للرئيس وحده.</span>'; }
  else if (S.phase === 'prep') text = '<b>لم تبدأ الجلسة بعد.</b> <span>خذوا مقاعدكم، والمايكات مفتوحة للجميع.</span>';
  else if (S.phase === 'recess') text = '<b>استراحة.</b> <span>المايكات مفتوحة للجميع.</span>';
  else if (S.phase === 'closed') text = '<b>رُفعت الجلسة.</b> <span>شكرًا لحضوركم.</span>';
  else if (S.phase === 'deliberation') text = S.me.hear ? '<b>مداولة سرية.</b> <span>لا يسمعكم إلا القضاة والمحلّفون.</span>' : '<b>هيئة المحكمة تتداول سرًا.</b> <span>انتظروا العودة إلى القاعة.</span>';
  else if (S.openFloor) text = '<b>الكلام مفتوح للجميع.</b>';
  else if (holders.length) text = `الكلمة الآن لـ ${holders.map((p) => `<b>${esc(p.name)}</b>${p.floor.endsAt ? ` <time data-end="${p.floor.endsAt}"></time>` : ''}`).join(' و')}`;
  else text = `الكلمة الآن لـ <b>رئيس المحكمة</b>${chief() ? ' <span>اضغط على أي شخص لإعطائه الكلمة.</span>' : ' <span>ارفع يدك لتطلب الكلام.</span>'}`;
  const v = S.vote;
  const vote = v ? `<div class="ballot"><p>تصويت: <b>${esc(v.question)}</b> <span>${RULES[v.rule]}، ${v.secret ? 'سري' : 'علني'}، صوّت ${v.cast} من ${v.total}</span> <time data-end="${v.endsAt}" data-free="1"></time></p><div>${S.me.canVote ? v.options.map((o, i) => `<button type="button" data-act="ballot" data-k="b${i}" data-i="${i}" class="${S.me.ballot === i ? 'solid' : 'ghost'}" aria-pressed="${S.me.ballot === i}">${esc(o)}</button>`).join('') : '<span>لست من المصوّتين.</span>'}${chief() ? btn('vote_close', null, 'أنهِ التصويت', 'link') : ''}</div></div>` : '';
  const sound = Voice.locked() ? btn('unlock', null, 'شغّل صوت القاعة', 'solid') : '';
  paint($('#now'), `<div class="line ${cls}"><p>${text}</p><div>${extra}${sound}</div></div>${vote}`);
}

function queue() {
  if (!chief()) return paint($('#queue'), '');
  const door = S.waiting.map((w) => `<li class="door"><div class="face">${Art.pfp(w.look)}</div><p><b>${esc(w.name)}</b> يحاول الدخول<span>${esc(w.why)}، ${ROLES[w.role].label}</span></p><div>${btn('admit', null, 'وافق', 'yes', `data-id="${w.id}" data-v="1"`)}${btn('admit', null, 'ارفض', 'no', `data-id="${w.id}"`)}</div></li>`);
  const reqs = S.requests.map((r) => {
    const p = byId(r.by);
    if (!p) return '';
    const what = r.kind === 'role' ? `يطلب أن يكون: ${ROLES[r.role].label}` : HANDS[r.kind];
    const yes = r.kind === 'role' ? btn('req', null, 'وافق', 'yes', `data-id="${r.id}"`) : [[60, 'دقيقة'], [180, '3 دقائق'], [0, 'بلا وقت']].map(([s, l]) => btn('req', null, l, 'yes', `data-id="${r.id}" data-s="${s}"`)).join('');
    return `<li><div class="face">${Art.pfp(p.look)}</div><p><b>${esc(p.name)}</b> ${what}${r.note ? `<span>${esc(r.note)}</span>` : ''}</p><div>${yes}${btn('req_no', null, 'لاحقًا', 'ghost', `data-id="${r.id}"`)}</div></li>`;
  });
  const ev = S.evidence.filter((e) => e.status === 'pending').map((e) => `<li><div class="face">${e.image ? `<img src="/e/${S.code}/${e.id}" alt="">` : icon('file')}</div><p><b>${esc(e.name)}</b> يقدّم دليلًا<span>${esc(e.title)}</span></p><div>${btn('see', null, 'عاين', 'ghost', `data-id="${e.id}"`)}${btn('ev_rule', null, 'اقبله', 'yes', `data-id="${e.id}" data-v="1"`)}${btn('ev_rule', null, 'ارفضه', 'no', `data-id="${e.id}"`)}</div></li>`);
  paint($('#queue'), door.length + reqs.length + ev.length ? `<ul data-scroll>${door.concat(reqs, ev).join('')}</ul>` : '');
}

function seat(p) {
  const badge = p.silenced ? `<i class="bad" title="مكتوم">${icon('quiet')}</i>` : p.hand ? `<i class="up" title="${HANDS[p.hand]}">${icon('hand')}</i>` : p.mic ? `<i title="المايك مفتوح">${icon('mic')}</i>` : '';
  const v = S.verdicts.findLast((x) => x.playerId === p.id);
  return `<button type="button" class="seat ${p.role}${p.on && !p.afk ? '' : ' away'}${p.speak && !p.silenced ? ' can' : ''}" data-act="person" data-id="${p.id}" data-k="p${p.id}" data-num="${p.num}">
    <span class="halo">${Art.pfp(p.look)}${badge}${v ? `<em class="stamp ${v.decision}">${v.label}</em>` : ''}</span>
    <span class="plate"><b>${esc(p.name)}${p.id === S.me.id ? ' (أنت)' : ''}</b><small>${ROLES[p.role].label}${p.sworn ? '، أقسم' : ''}${p.summoned ? '، وصله استدعاء' : ''}${p.on ? (p.afk ? '، AFK' : '') : '، غير متصل'}</small></span></button>`;
}
function group(title, people, role) {
  const add = role && chief() && people.length < ROLES[role].max;
  if (!people.length && !add) return '';
  return `<section class="group"><h3>${title}</h3><div class="seats">${people.map(seat).join('')}${add ? `<button type="button" class="seat add" data-act="dlg" data-kind="invite" data-role="${role}" data-k="v${role}"><span class="halo">${icon('plus')}</span><span class="plate"><b>استدعِ</b><small>${ROLES[role].label}</small></span></button>` : ''}</div></section>`;
}
function scene() {
  const of = (...r) => S.players.filter((p) => r.includes(p.role)).sort((a, b) => r.indexOf(a.role) - r.indexOf(b.role));
  const stand = S.stand && byId(S.stand);
  const ex = S.evidence.find((e) => e.id === S.shown);
  const missing = (a, b) => (of(a).length ? b : a);
  const aud = of('audience');
  const exhibit = ex ? `<figure class="exhibit">${ex.image ? `<img src="/e/${S.code}/${ex.id}" alt="${esc(ex.title)}" data-act="see" data-id="${ex.id}">` : ''}<figcaption><b>الدليل رقم ${ex.no}: ${esc(ex.title)}</b><small>قدّمه ${esc(ex.name)}</small>${ex.desc ? `<p>${esc(ex.desc)}</p>` : ''}${chief() || S.me.role === 'clerk' ? btn('hide_ev', null, 'أخفِ الدليل', 'ghost') : ''}</figcaption></figure>` : '';
  paint($('#scene'), `${exhibit}<div class="stage">
    ${group('القضاة', of('judge', 'associate'), 'associate')}
    ${stand ? group('الشاهد أمام المحكمة', [stand]) : ''}
    ${group('الادعاء', of('prosecutor', 'plaintiff'), missing('prosecutor', 'plaintiff'))}
    ${group('الدفاع', of('defense', 'defendant'), missing('defense', 'defendant'))}
    ${group('الشهود', of('witness').filter((p) => p !== stand), 'witness')}
    ${group('المحلّفون', of('juror'), 'juror')}
    ${group('موظفو المحكمة', of('clerk', 'bailiff'), missing('clerk', 'bailiff'))}
  </div><section class="group crowd"><h3>الجمهور (${aud.length})</h3><div class="seats">${aud.length ? aud.map(seat).join('') : '<p>من يدخل برمز الجلسة يظهر هنا.</p>'}</div></section>`);
}

function tabs() {
  const n = S.players.filter((p) => p.on).length;
  const ev = S.evidence.filter((e) => e.status === 'accepted').length;
  const list = [['chat', 'المحادثة', unread], ['people', 'الحضور', n], ['evidence', 'الأدلة', ev], ['log', 'المحضر', 0]];
  paint($('#tabs'), list.map(([k, l, c]) => `<button type="button" data-act="tab" data-tab="${k}" data-k="t${k}" aria-pressed="${tab === k}">${l}${c ? ` <em>${c}</em>` : ''}</button>`).join('') + btn('side', 'x', 'أغلق', 'closer'));
  const sel = $('#chatch');
  const html = S.me.channels.map((c) => `<option value="${c}">${CH[c]}</option>`).join('');
  if (sel._html !== html) { const old = sel.value; sel._html = html; sel.innerHTML = html; if (S.me.channels.includes(old)) sel.value = old; }
  sel.hidden = S.me.channels.length < 2;
  $('#chatform').hidden = tab !== 'chat';
}
function panel() {
  const el = $('#panel');
  const stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60 || el.dataset.tab !== tab;
  let html = '';
  // لا نعيد الرسم والقاضي يختار رتبة، كي لا تُغلق القائمة في وجهه
  if (tab === 'people' && el.dataset.tab === tab && el.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  if (tab === 'chat') {
    html = chats.length ? chats.map((m) => `<article class="msg ch-${m.ch}"><b class="r-${m.role}">${esc(m.name)}</b><small>${ROLES[m.role].label}${m.ch !== 'public' ? `، ${CH[m.ch]}` : ''}، ${clock(m.at)}</small><p>${esc(m.text)}</p></article>`).join('') : '<p class="none">لا رسائل بعد. المحامي وموكّله لهما قناة خاصة لا يراها الطرف الآخر.</p>';
  } else if (tab === 'log') {
    html = logs.map((e) => `<div class="entry k-${e.kind}"><time>${clock(e.at)}</time><p>${esc(e.text)}</p></div>`).join('');
  } else if (tab === 'evidence') {
    const can = chief() || S.me.role === 'clerk';
    html = S.evidence.length ? S.evidence.map((e) => `<article class="ev">${e.image ? `<img src="/e/${S.code}/${e.id}" alt="" data-act="see" data-id="${e.id}">` : ''}<div><b>${e.no ? `رقم ${e.no}: ` : ''}${esc(e.title)}</b><small>${esc(e.name)}، ${ROLES[e.role].label}${{ pending: '، ينتظر القرار', rejected: '، مرفوض', accepted: '' }[e.status]}</small>${e.desc ? `<p>${esc(e.desc)}</p>` : ''}${can && e.status === 'accepted' ? (S.shown === e.id ? btn('hide_ev', null, 'أخفِه', 'ghost') : btn('show_ev', null, 'اعرضه في القاعة', 'ghost', `data-id="${e.id}"`)) : ''}</div></article>`).join('') : '<p class="none">لا أدلة مقبولة بعد.</p>';
  } else {
    html = (chief() ? `<div class="two">${btn('roll', 'people', S.rolling ? 'التفقّد جارٍ' : 'تفقّد الحضور', 'ghost', S.rolling ? 'disabled' : '')}${btn('dlg', 'shield', 'الحارس', 'ghost', 'data-kind="guard"')}</div>` : '') + Object.keys(ROLES).map((r) => {
      const l = S.players.filter((p) => p.role === r);
      return l.length ? `<h4>${ROLES[r].label}</h4>${l.map((p) => `<div class="pair"><button type="button" class="row${p.on && !p.afk ? '' : ' away'}" data-act="person" data-id="${p.id}" data-k="r${p.id}" data-num="${p.num}"><span class="face">${Art.pfp(p.look)}</span><span class="nm"><b>${esc(p.name)}</b><small>${[p.on ? (p.afk ? 'AFK' : '') : 'غير متصل', p.twin ? 'جهاز مشترك' : '', p.warnings ? `إنذارات: ${p.warnings}` : ''].filter(Boolean).join('، ')}</small></span>${p.silenced ? icon('quiet') : p.hand ? icon('hand') : p.mic ? icon('mic') : ''}${p.on ? `<i class="net n${p.net}" role="img" aria-label="${NET[p.net]}" title="${NET[p.net]}"></i>` : ''}</button>${chief() && r !== 'judge' ? `<select data-change="setrole" data-id="${p.id}" aria-label="رتبة ${esc(p.name)}">${options(roleNames(), r)}</select>` : ''}</div>`).join('')}` : '';
    }).join('');
  }
  paint(el, html);
  el.dataset.tab = tab;
  if (stick && (tab === 'chat' || tab === 'log')) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
}

function bar() {
  const me = byId(S.me.id);
  const c = chief();
  const next = ORDER[ORDER.indexOf(S.phase) + 1];
  const paused = S.phase === 'recess';
  const nx = paused ? S.beforeRecess : next;
  const orders = c ? `<div class="orders">
    ${nx ? btn('phase', 'next', S.phase === 'prep' ? 'ابدأ الجلسة' : paused ? 'استأنف الجلسة' : nx === 'closed' ? 'ارفع الجلسة' : `التالي: ${PHASES[nx]}`, 'solid', `data-p="${nx}"`) : ''}
    ${btn('gavel', 'gavel', 'المطرقة')}${btn('silence', 'quiet', S.silence ? 'ألغِ الصمت' : 'صمت', S.silence ? 'active' : '')}
    ${btn('dlg', 'vote', 'تصويت', '', 'data-kind="vote"')}${btn('dlg', 'seal', 'الحكم', '', 'data-kind="verdict"')}${btn('dlg', 'people', 'إدارة الجلسة', '', 'data-kind="manage"')}</div>` : '';
  const mic = Voice.on
    ? btn('mic', 'mic', S.me.speak ? 'المايك مفتوح' : 'بانتظار الكلمة', S.me.speak ? 'live' : 'wait')
    : btn('mic', 'micoff', 'افتح المايك', S.me.speak ? 'solid' : '');
  const parts = ['judge', 'associate', 'prosecutor', 'plaintiff', 'defense', 'defendant', 'witness', 'clerk'];
  const side = ['prosecutor', 'plaintiff', 'defense', 'defendant'].includes(S.me.role);
  paint($('#bar'), `${orders}<div class="mine">${mic}
    ${c ? '' : btn('hand', 'hand', me.hand ? 'أنزل يدك' : 'ارفع يدك', me.hand ? 'active' : '')}
    ${side ? btn('dlg', 'object', 'اعتراض', 'objectbtn', `data-kind="object" ${S.me.object ? '' : 'disabled'}`) : ''}
    ${parts.includes(S.me.role) ? btn('dlg', 'file', 'قدّم دليلًا', '', 'data-kind="evidence"') : ''}
    ${S.verdicts.length ? btn('dlg', 'doc', 'وثيقة الحكم', '', 'data-kind="doc"') : ''}
    ${btn('side', 'chat', unread ? `المحادثة (${unread})` : 'المحادثة', 'sider')}</div>`);
}

/** ما يتغير بين رسائل الخادم: العدّادات وهالة المتكلم. */
function live() {
  if (!S) return;
  const t = Date.now() + skew;
  document.querySelectorAll('[data-end]').forEach((e) => {
    const left = +e.dataset.end - (S.pausedAt && !e.dataset.free ? S.pausedAt : t);
    e.textContent = mmss(left);
    e.classList.toggle('hot', left < 10_000);
  });
  document.querySelectorAll('[data-num]').forEach((e) => {
    const mine = e.dataset.id === S.me.id;
    e.classList.toggle('talking', mine ? selfTalking : Voice.speaking(+e.dataset.num, e.dataset.id));
  });
}
setInterval(live, 150);

// ------------------------------------------------------------------ النوافذ

const field = (label, html) => `<label>${label}${html}</label>`;
const options = (o, sel) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');
const roleNames = (skip = []) => Object.fromEntries(Object.entries(ROLES).filter(([k]) => k !== 'judge' && !skip.includes(k)).map(([k, r]) => [k, r.label]));
const linkOf = (role) => `${location.origin}/s/${S.code}${role ? `?k=${S.keys[role]}` : ''}`;

const opened = {}; // ما يُنفَّذ بعد فتح نافذة معينة
const dialogs = {
  guard() {
    const g = S.guard;
    const box = (k, l) => `<label class="check"><input type="checkbox" data-guard="${k}"${g[k] ? ' checked' : ''}> ${l}</label>`;
    return `<h2>الحارس</h2><p>يعمل وحده طوال الجلسة، وتُحفظ خياراتك فورًا.</p><div class="stack"><h3>الباب</h3>${box('device', 'حساب واحد لكل جهاز، وما زاد يحتاج موافقتك')}${box('everyone', 'كل من يدخل يحتاج موافقتك')}<p class="hint">من تطرده لا يعود من جهازه إلا بموافقتك. من يستعمل متصفحًا آخر أو وضعًا خفيًا يظهر كجهاز جديد.</p>
    <h3>الحضور</h3>${field('اسأل «هل أنت هنا؟» بعد خمول', `<select data-guard="idle">${options({ 3: '3 دقائق', 5: '5 دقائق', 10: '10 دقائق', 20: '20 دقيقة', 0: 'لا تسأل' }, String(g.idle))}</select>`)}${box('kick', 'أخرج من يبقى AFK خمس دقائق')}<p class="hint">من لا يرد خلال 45 ثانية يُسجَّل AFK وتُسحب منه الكلمة، ولا يعطّل التصويت.</p></div>`;
  },
  invite({ role } = {}) {
    if (!chief()) return `<h2>ادعُ أصحابك</h2><p>من يدخل بهذا الرابط يجلس مع الجمهور، والقاضي يعطيه دورًا.</p><div class="linkrow"><b>الجمهور</b>${btn('copy', 'copy', 'انسخ الرابط', 'solid')}</div><p class="codeline">رمز الجلسة <b dir="ltr">${S.code}</b></p>`;
    const present = S.players.filter((p) => p.role !== 'judge' && p.on);
    const rows = Object.entries(roleNames(['audience'])).sort(([a], [b]) => (b === role) - (a === role));
    return `<h2>استدعاء إلى المحكمة</h2><p class="codeline">رمز الجلسة <b dir="ltr">${S.code}</b> ${btn('copy', 'copy', 'انسخ رابط الجمهور', 'ghost')}</p>
    <h3>أرسل رابطًا يُجلس صاحبه في دوره مباشرة</h3><div class="links">${rows.map(([r, l]) => `<div class="linkrow${r === role ? ' hit' : ''}"><b>${l}</b><small>${S.players.filter((p) => p.role === r).length} من ${ROLES[r].max}</small>${btn('copy', 'copy', 'انسخ', 'ghost', `data-role="${r}"`)}</div>`).join('')}</div>
    ${present.length ? `<h3>أو استدعِ شخصًا موجودًا في القاعة</h3><form data-form="summon">${field('الشخص', `<select name="id">${present.map((p) => `<option value="${p.id}">${esc(p.name)} (${ROLES[p.role].label})</option>`).join('')}</select>`)}${field('الدور', `<select name="role">${options(roleNames(), role || 'witness')}</select>`)}${field('نص الاستدعاء', '<input name="note" maxlength="160" placeholder="اختياري">')}<button class="solid wide">أرسل الاستدعاء</button></form>` : ''}`;
  },
  summoned: () => `<div class="paper"><h2>أمر استدعاء</h2><p>تستدعيك ${esc(S.court)} للمثول في القضية رقم ${esc(S.caseNo)} «${esc(S.title)}» بصفة</p><strong>${ROLES[S.me.summon.role].label}</strong>${S.me.summon.note ? `<p>${esc(S.me.summon.note)}</p>` : ''}</div><div class="acts">${btn('answer', null, 'حاضر، أقبل', 'solid', 'data-v="1"')}${btn('answer', null, 'أعتذر', 'ghost')}</div>`,
  oath: () => `<div class="paper"><h2>اليمين</h2><p>أقسم أن أقول الحق، كل الحق، ولا شيء غير الحق.</p></div><div class="acts">${btn('oath', null, 'أقسم', 'solid')}</div>`,
  object: () => `<h2>ما سبب الاعتراض؟</h2><p>يتوقف المتكلم ووقته حتى يقرر القاضي.</p><div class="grid">${Object.entries(OBJECTIONS).filter(([k]) => k !== 'other').map(([k, l]) => btn('object', null, l, 'ghost', `data-kind2="${k}"`)).join('')}</div><form data-form="object">${field('سبب آخر', '<input name="note" required maxlength="120">')}<button class="no wide">اعترض بهذا السبب</button></form>`,
  hand: () => `<h2>ماذا تطلب؟</h2><form data-form="hand">${field('ملاحظة للقاضي', '<input name="note" maxlength="120" placeholder="اختياري">')}<div class="grid">${Object.entries(HANDS).filter(([k]) => k !== 'role').map(([k, l]) => `<button name="kind" value="${k}" class="ghost">${l}</button>`).join('')}</div>${field('أو اطلب دورًا في القضية', `<select name="role">${options(roleNames([S.me.role]))}</select>`)}<button name="kind" value="role" class="ghost wide">اطلب هذا الدور</button></form>`,
  evidence: () => `<h2>قدّم دليلًا</h2><form data-form="evidence">${field('عنوان الدليل', '<input name="title" required maxlength="60">')}${field('شرح قصير', '<textarea name="desc" maxlength="400" rows="3"></textarea>')}${field('صورة', '<input type="file" name="file" accept="image/*">')}<button class="solid wide">${chief() ? 'أضفه واعرضه' : 'قدّمه للقاضي'}</button></form>`,
  case: () => `<h2>بيانات القضية</h2><form data-form="case">${field('اسم المحكمة', `<input name="court" maxlength="40" value="${esc(S.court)}">`)}${field('عنوان القضية', `<input name="title" maxlength="80" value="${esc(S.title)}">`)}${field('التهمة', `<textarea name="charge" maxlength="160" rows="2">${esc(S.charge)}</textarea>`)}<button class="solid wide">احفظ التعديل</button></form>
    <h3>قضية جديدة في الروم نفسه</h3><form data-form="newcase">${field('عنوان القضية الجديدة', '<input name="title" required maxlength="80">')}${field('التهمة', '<input name="charge" maxlength="160">')}<label class="check"><input type="checkbox" name="reset"> أرجع الجميع إلى الجمهور لأوزّع الرتب من جديد</label><p class="hint">يبقى الحاضرون والرمز كما هم، وتُمسح أدلة القضية الحالية وتصويتاتها وأحكامها.</p><button class="ghost wide">ابدأ القضية الجديدة</button></form>`,
  vote: () => `<h2>افتح تصويتًا</h2><form data-form="vote">
    ${field('النوع', '<select name="kind" data-change="votekind"><option value="verdict">إدانة: مذنب أو غير مذنب</option><option value="motion">قرار: موافق أو غير موافق</option><option value="custom">خيارات تكتبها أنت</option></select>')}
    ${field('السؤال', '<input name="question" maxlength="140" value="هل المتهم مذنب؟">')}
    <div id="customopts" hidden>${field('الخيارات، كل خيار في سطر', '<textarea name="options" rows="4"></textarea>')}</div>
    ${field('من يصوّت', `<select name="who">${options(WHO)}</select>`)}
    <div class="two">${field('يلزم للإقرار', `<select name="rule">${options(RULES)}</select>`)}${field('المدة', '<select name="seconds"><option value="30">30 ثانية</option><option value="60" selected>دقيقة</option><option value="180">3 دقائق</option></select>')}</div>
    <label class="check"><input type="checkbox" name="secret"> تصويت سري، لا تظهر الأسماء</label><button class="solid wide">ابدأ التصويت</button></form>`,
  verdict() {
    const d = S.players.filter((p) => p.role === 'defendant');
    const last = S.votes.findLast((v) => v.kind === 'verdict');
    return `<h2>النطق بالحكم</h2>${last ? `<p>آخر تصويت: ${esc(last.line)}</p>` : ''}<form data-form="verdict">
    ${d.length ? field('المحكوم', `<select name="id">${d.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`) : field('اسم المحكوم', '<input name="name" required maxlength="40">')}
    <fieldset class="seg"><legend>منطوق الحكم</legend>${Object.entries(DECISIONS).map(([k, l]) => `<label class="${k}"><input type="radio" name="decision" value="${k}" required data-change="decision"><span>${l}</span></label>`).join('')}</fieldset>
    <div id="sentence" hidden>${field('العقوبة', '<input name="sentence" maxlength="300">')}</div>${field('أسباب الحكم', '<textarea name="reasons" maxlength="600" rows="3"></textarea>')}<button class="solid wide">اضرب المطرقة وانطق بالحكم</button></form>`;
  },
  manage: () => `<h2>إدارة الجلسة</h2><h3>انتقل إلى مرحلة</h3><div class="grid">${['opening', 'prosecution', 'witnesses', 'defense', 'lastword', 'deliberation', 'verdict', 'recess', 'closed'].map((k) => btn('phase', null, PHASES[k], S.phase === k ? 'solid' : 'ghost', `data-p="${k}"`)).join('')}</div>
    <h3>القاعة</h3><div class="grid">${btn('open_floor', null, S.openFloor ? 'أعد الكلام بإذن' : 'افتح الكلام للجميع', S.openFloor ? 'active' : 'ghost')}${btn('lock', 'lock', S.locked ? 'افتح الأبواب' : 'أغلق الأبواب', S.locked ? 'active' : 'ghost')}${btn('clear_hands', null, 'أنزل كل الأيدي', 'ghost')}${btn('new_keys', null, 'أبطل روابط الأدوار القديمة', 'ghost')}</div>`,
  person({ id }) {
    const p = byId(id);
    if (!p) return '<p>غادر القاعة.</p>';
    const head = `<div class="who"><span class="face">${Art.pfp(p.look)}</span><div><h2>${esc(p.name)}</h2><p>${ROLES[p.role].label}${p.warnings ? `، إنذارات: ${p.warnings} من 3` : ''}</p></div></div>`;
    const d = `data-id="${p.id}"`;
    if (p.id === S.me.id) return `${head}${lookPicker()}<div class="acts">${btn('savelook', null, 'احفظ الشكل', 'solid')}</div>`;
    if (S.me.role === 'bailiff' && !['judge', 'associate', 'bailiff'].includes(p.role)) return `${head}<div class="grid">${btn('silence_one', null, p.silenced ? 'ألغِ الكتم' : 'اكتمه', 'ghost', `${d} data-v="${p.silenced ? '' : 1}"`)}</div>`;
    const vol = `<label class="range"><span>صوته عندك أنت<output>${Voice.volume(p.id)}%</output></span><input type="range" min="0" max="100" step="5" value="${Voice.volume(p.id)}" data-volume="${p.id}"></label>`;
    if (!chief()) return head + vol;
    return `${head}${vol}<h3>الكلمة</h3><div class="grid">${p.floor ? btn('floor_off', null, 'اسحب الكلمة', 'no', d) : ''}${[[60, 'دقيقة'], [180, '3 دقائق'], [0, 'بلا وقت']].map(([s, l]) => btn('floor', null, l, 'yes', `${d} data-s="${s}"`)).join('')}${btn('floor', null, 'له وحده', 'ghost', `${d} data-s="0" data-solo="1"`)}</div>
    ${p.role === 'witness' ? `<h3>الشهادة</h3><div class="grid">${S.stand === p.id ? btn('stand', null, 'انتهت شهادته', 'ghost') : btn('stand', null, 'نادِه إلى المنصة', 'solid', d)}</div>` : ''}
    <h3>الدور</h3><form data-form="role"><input type="hidden" name="id" value="${p.id}"><select name="role" aria-label="الدور">${options(roleNames(), p.role)}</select><div class="acts"><button name="how" value="set" class="solid">عيّنه الآن</button><button name="how" value="summon" class="ghost">أرسل استدعاء</button></div></form>
    <h3>النظام</h3><div class="grid">${btn('silence_one', null, p.silenced ? 'ألغِ الكتم' : 'اكتمه', 'ghost', `${d} data-v="${p.silenced ? '' : 1}"`)}${btn('warn', null, p.warnings === 2 ? 'إنذار ثالث وإخراج' : 'وجّه إنذارًا', 'ghost', d)}${btn('kick', null, 'أخرجه من القاعة', 'no', d)}${btn('hand_over', null, 'سلّمه الرئاسة', 'ghost', d)}</div>`;
  },
  see({ id }) {
    const e = S.evidence.find((x) => x.id === id);
    return e ? `<h2>${esc(e.title)}</h2>${e.image ? `<img class="big" src="/e/${S.code}/${e.id}" alt="${esc(e.title)}">` : ''}<p>${esc(e.desc) || 'بلا شرح.'}</p><p><small>قدّمه ${esc(e.name)}، ${ROLES[e.role].label}</small></p>` : '<p>لم يعد الدليل متاحًا.</p>';
  },
  doc: () => `<div class="paper" id="doc"><h2>${esc(S.court)}</h2><p>القضية رقم ${esc(S.caseNo)}، «${esc(S.title)}»</p>${S.charge ? `<p>التهمة: ${esc(S.charge)}</p>` : ''}${S.verdicts.map((v) => `<section><p>في حق ${esc(v.name)} حكمت المحكمة بـ</p><strong>${v.label}</strong>${v.sentence ? `<p>العقوبة: ${esc(v.sentence)}</p>` : ''}${v.reasons ? `<p>الأسباب: ${esc(v.reasons)}</p>` : ''}<p>رئيس المحكمة: ${esc(v.judge)}، ${new Date(v.at).toLocaleDateString('ar')}</p></section>`).join('')}<small>وثيقة لعب بين الأصدقاء، بلا أي أثر قانوني.</small></div><div class="acts">${btn('print', null, 'اطبع أو احفظ PDF', 'solid')}</div>`,
  leave: () => `<h2>تغادر القاعة؟</h2><p>${chief() ? 'تنتقل الرئاسة إلى عضو الهيئة أو أقدم الحاضرين.' : 'يصبح مقعدك فارغًا.'}</p><div class="acts">${btn('leave', null, 'غادر', 'no')}${btn('close', null, 'ابقَ', 'ghost')}</div>`
};
let dlgArgs = {};
function openDialog(kind, args = {}) {
  const d = $('#dlg');
  if (Voice.testing) Voice.test(false);
  dlgArgs = args;
  d.dataset.kind = kind;
  const must = kind === 'summoned' || kind === 'oath';
  d.innerHTML = (must ? '' : `<button type="button" class="closex" data-act="close" aria-label="أغلق">${icon('x')}</button>`) + dialogs[kind](args);
  if (!d.open) d.showModal();
  d.scrollTo({ top: 0, behavior: 'instant' });
  if (opened[kind]) opened[kind]();
}
$('#dlg').addEventListener('close', () => { if (Voice.testing) Voice.test(false); });
$('#check').addEventListener('cancel', (e) => e.preventDefault());
$('#dlg').addEventListener('cancel', (e) => { if (['summoned', 'oath'].includes(e.target.dataset.kind)) e.preventDefault(); });
$('#dlg').addEventListener('click', (e) => { if (e.target === e.currentTarget && !['summoned', 'oath'].includes(e.target.dataset.kind)) e.target.close(); });
const close = () => $('#dlg').close();

// ------------------------------------------------------------------ الأفعال

async function shrink(file) {
  const bmp = await createImageBitmap(file);
  for (const [side, q] of [[1280, 0.8], [1000, 0.7], [720, 0.6]]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 500_000) return url;
  }
  throw new Error('big');
}
async function toggleMic() {
  if (Voice.on) { wantMic = false; Voice.stop(); say('mic', { on: false }); return bar(); }
  try {
    await Voice.unlock();
    await Voice.start();
    if (!S || !Voice.on) return Voice.stop();
    wantMic = true;
    say('mic', { on: true });
    render();
    if (!S.me.speak) toast('المايك جاهز، ويُسمع صوتك عندما تأخذ الكلمة.');
  } catch (e) { toast(e.message); }
}
const send = (type, f = () => ({})) => (d) => { say(type, f(d)); if ($('#dlg').open) close(); };
const idv = (d) => ({ id: d.id, on: !!d.v });
const acts = {
  dlg: (d) => openDialog(d.kind, d),
  person: (d) => openDialog('person', d),
  see: (d) => openDialog('see', d),
  close,
  here: () => say('here'),
  roll: () => say('roll'),
  admit: (d) => say('admit', { id: d.id, accept: !!d.v }),
  cancel_wait() { const { code } = waiting; waiting = null; say('cancel_wait'); home(code); },
  tab(d) { tab = d.tab; if (tab === 'chat') unread = 0; tabs(); panel(); bar(); },
  side() { document.body.classList.toggle('sideopen'); if (document.body.classList.contains('sideopen')) acts.tab({ tab: 'chat' }); },
  mic: toggleMic,
  unlock: () => Voice.unlock().then(nowLine),
  hand() { if (byId(S.me.id).hand) say('hand', { on: false }); else openDialog('hand'); },
  object: send('object', (d) => ({ kind: d.kind2 })),
  withdraw: send('withdraw'),
  rule: (d) => say('rule', { accept: !!d.v, cut: !!d.cut }),
  req: (d) => say('request', { id: d.id, accept: true, seconds: +d.s || 0 }),
  req_no: (d) => say('request', { id: d.id, accept: false }),
  ev_rule: (d) => say('evidence_rule', { id: d.id, accept: !!d.v }),
  show_ev: (d) => say('show', { id: d.id }),
  hide_ev: () => say('show'),
  ballot: (d) => say('ballot', { choice: +d.i }),
  vote_close: () => say('vote_close'),
  phase: send('phase', (d) => ({ phase: d.p })),
  gavel: () => say('gavel'),
  silence: () => say('silence', { on: !S.silence }),
  open_floor: send('open_floor', () => ({ on: !S.openFloor })),
  lock: send('lock', () => ({ on: !S.locked })),
  clear_hands: send('clear_hands'),
  new_keys: send('new_keys'),
  floor: send('floor', (d) => ({ id: d.id, seconds: +d.s, solo: !!d.solo })),
  floor_off: send('floor', (d) => ({ id: d.id, on: false })),
  stand: send('stand', (d) => ({ id: d.id })),
  silence_one: send('silence_one', idv),
  warn: send('warn', idv),
  kick: send('kick', idv),
  hand_over: send('hand_over', idv),
  answer: send('answer_summon', (d) => ({ accept: !!d.v })),
  oath: send('oath'),
  print: () => print(),
  leave() { say('leave'); store.del('seat'); quit(); },
  async copy(d) {
    const url = linkOf(d.role);
    try { await navigator.clipboard.writeText(url); toast(`نُسخ رابط ${d.role ? ROLES[d.role].label : 'الجمهور'}.`); } catch { prompt('انسخ الرابط', url); }
  },
  look(d) {
    myLook = +d.n;
    store.set('look', myLook);
    document.querySelectorAll('.look button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.n === myLook));
  },
  savelook: send('look', () => ({ look: myLook })),
  resume() { const s = store.get('seat'); if (s) { session = s; enter('join', s); } },
  fresh() { history.replaceState(null, '', '/'); home(); }
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && acts[b.dataset.act]) acts[b.dataset.act](b.dataset);
});
document.addEventListener('change', (e) => {
  const kind = e.target.dataset.change;
  const g = e.target.dataset.guard;
  if (g) say('guard', { [g]: g === 'idle' ? +e.target.value : e.target.checked });
  if (kind === 'votekind') {
    $('#customopts').hidden = e.target.value !== 'custom';
    e.target.form.question.value = e.target.value === 'verdict' ? 'هل المتهم مذنب؟' : '';
  }
  if (kind === 'setrole') {
    const role = e.target.value;
    const { id } = e.target.dataset;
    e.target.value = (byId(id) || {}).role;
    e.target.blur();
    say('role', { id, role });
  }
  if (kind === 'decision') $('#sentence').hidden = e.target.value !== 'guilty';
});

$('#panel').addEventListener('focusout', () => setTimeout(() => { if (S) panel(); }));

const forms = {
  create(f) { store.set('name', f.name); enter('create', { ...f, look: myLook }); },
  join(f) { store.set('name', f.name); enter('join', { ...f, look: myLook }); },
  code(f) { history.replaceState(null, '', `/s/${encodeURIComponent(f.code.toUpperCase())}`); home(); },
  chat(f, form) {
    const text = $('#chattext').value.trim();
    if (text) say('chat', { text, ch: $('#chatch').value });
    form.reset();
    $('#chatch').value = f.ch || $('#chatch').value;
  },
  summon(f) { say('summon', f); close(); },
  role(f) { say(f.how === 'summon' ? 'summon' : 'role', f); close(); },
  object(f) { say('object', { kind: 'other', note: f.note }); close(); },
  hand(f) { say('hand', f); close(); },
  case(f) { say('edit_case', f); close(); },
  newcase(f) { say('new_case', { ...f, reset: !!f.reset }); close(); },
  vote(f) { say('vote_open', { ...f, secret: !!f.secret, options: (f.options || '').split('\n') }); close(); },
  verdict(f) { say('verdict', f); close(); },
  async evidence(f) {
    let image = null;
    if (f.file && f.file.size) {
      try { image = await shrink(f.file); } catch { return toast('لم نستطع قراءة هذه الصورة، جرّب صورة أخرى.'); }
    }
    say('evidence', { title: f.title, desc: f.desc, image });
    close();
  }
};
document.addEventListener('submit', (e) => {
  const kind = e.target.dataset.form;
  if (!kind) return;
  e.preventDefault();
  const ch = $('#chatch').value;
  const f = Object.fromEntries(new FormData(e.target, e.submitter));
  forms[kind](kind === 'chat' ? { ch } : f, e.target);
});

Voice.onframe = (bytes) => { if (ws && ws.readyState === 1 && ws.bufferedAmount < 32_000) ws.send(bytes); };
Voice.signal = (to, data) => { if (ws && ws.readyState === 1) say('rtc', { to, data }); };
Voice.relay = (to, on) => { if (ws && ws.readyState === 1) say('relay', { to, on }); };
Voice.onlevel = (t) => { selfTalking = t; if (t) active(true); };

// ------------------------------------------------------------------ البداية

const saved = store.get('session', sessionStorage);
if (saved && location.pathname.toUpperCase() === `/S/${saved.code}`) {
  session = saved;
  connect(() => say('join', { ...saved, device: Prefs.device }));
} else home();
