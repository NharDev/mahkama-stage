'use strict';
/**
 * منطق المحكمة العليا: الأدوار، الكلمة، الطلبات، الاعتراضات، الأدلة، التصويت، الأحكام.
 * لا يعرف شيئًا عن الشبكة: كل ما يجب إرساله يوضع في room.out ويرسله server.js.
 */
const crypto = require('crypto');

const ROLES = {
  judge: { label: 'رئيس المحكمة', max: 1 },
  associate: { label: 'عضو الهيئة', max: 4 },
  prosecutor: { label: 'محامي الادعاء', max: 3 },
  plaintiff: { label: 'المدّعي', max: 3 },
  defense: { label: 'محامي الدفاع', max: 3 },
  defendant: { label: 'المتهم', max: 3 },
  witness: { label: 'شاهد', max: 8 },
  juror: { label: 'محلّف', max: 9 },
  clerk: { label: 'كاتب الجلسة', max: 1 },
  bailiff: { label: 'حاجب المحكمة', max: 2 },
  audience: { label: 'جمهور', max: 200 }
};
const PHASES = {
  prep: 'التحضير',
  opening: 'افتتاح الجلسة',
  prosecution: 'مرافعة الادعاء',
  witnesses: 'سماع الشهود',
  defense: 'مرافعة الدفاع',
  lastword: 'الكلمة الأخيرة للمتهم',
  deliberation: 'المداولة السرية',
  verdict: 'النطق بالحكم',
  recess: 'استراحة',
  closed: 'رُفعت الجلسة'
};
const OBJECTIONS = {
  leading: 'سؤال إيحائي',
  irrelevant: 'خارج موضوع الدعوى',
  hearsay: 'كلام منقول عن الغير',
  speculation: 'تخمين بلا دليل',
  repeated: 'سؤال مكرر',
  badgering: 'ضغط على الشاهد',
  evidence: 'دليل غير مقبول',
  other: 'سبب آخر'
};
const HANDS = {
  speak: 'يطلب الكلمة',
  question: 'يريد طرح سؤال',
  order: 'نقطة نظام',
  reply: 'حق الرد',
  role: 'يطلب دورًا'
};
const DECISIONS = { guilty: 'إدانة', acquitted: 'براءة', dismissed: 'رد الدعوى' };
const FREE_PHASES = new Set(['prep', 'recess', 'closed']);
const PANEL = new Set(['judge', 'associate', 'juror']);
const CHANNELS = {
  public: () => true,
  bench: (p) => PANEL.has(p.role),
  prosecution: (p) => p.role === 'prosecutor' || p.role === 'plaintiff',
  defense: (p) => p.role === 'defense' || p.role === 'defendant'
};

const MAX_ROOMS = 500;
const PRESIDENT_GRACE = 90_000;
const SEAT_GRACE = 10 * 60_000;
const MAX_IMAGE = 400 * 1024;
const CHECK_MS = 45_000; // مهلة الرد على «هل أنت هنا؟»
const GONE_MS = 15_000; // انقطاع أطول من هذا يُحسب غيابًا
const WAIT_MS = 3 * 60_000; // أطول انتظار على الباب
const AFK_KICK_MS = 5 * 60_000;

const rooms = new Map();
const now = () => Date.now();
const uid = (n = 6) => crypto.randomBytes(n).toString('hex');
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const err = (error) => ({ error });
const OK = { ok: true };

function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 5 }, () => abc[crypto.randomInt(abc.length)]).join(''); while (rooms.has(code));
  return code;
}
const newKeys = () => Object.fromEntries(Object.keys(ROLES).filter((r) => r !== 'judge').map((r) => [r, uid(5)]));

const lookOf = (n) => (Number.isInteger(n) && n >= 0 && n < 1e6 ? n : crypto.randomInt(1e5));

/** معرّف مؤقت من خمسة أرقام، لا يتكرر بين الموجودين في الموقع الآن، ويزول بمغادرة القاعة. */
function tempId() {
  let t;
  do t = String(crypto.randomInt(10000, 100000)); while ([...rooms.values()].some((r) => r.players.some((p) => p.tid === t)));
  return t;
}
const FRAMES = new Set(['', 'gold', 'ice', 'fire', 'royal', 'rainbow']);
/** الشكل: لون الاسم والإطار والصورة المرفوعة. ما كان ناقصًا أو غير صالح يبقى كما هو. */
function restyle(p, d) {
  if (Number.isInteger(d.look) && d.look >= 0 && d.look < 1e6) p.look = d.look;
  if (d.color === '' || /^#[0-9a-f]{6}$/i.test(d.color)) p.color = d.color;
  if (FRAMES.has(d.frame)) p.frame = d.frame;
  if (d.pic === null) p.pic = null;
  else if (typeof d.pic === 'string' && d.pic.length < 90_000) {
    const m = /^data:image\/(jpeg|webp|png);base64,([A-Za-z0-9+/=]+)$/.exec(d.pic);
    if (m) p.pic = { type: `image/${m[1]}`, data: Buffer.from(m[2], 'base64'), v: uid(4) };
  }
}

function addPlayer(room, name, look, role) {
  const p = {
    id: uid(5), tid: tempId(), color: '', frame: '', title: '', pic: null, locked: false, num: room.nextNum++, token: uid(16), name, role,
    look: lookOf(look),
    device: '', seenAt: now(), check: 0, afk: 0, gone: false, net: 0,
    connected: true, goneAt: 0, mic: false, silenced: false, warnings: 0, sworn: false, summon: null, objectAt: 0
  };
  room.players.push(p);
  return p;
}

function createRoom(d) {
  if (rooms.size >= MAX_ROOMS) return err('كل القاعات مشغولة الآن، جرّب بعد قليل.');
  const name = clean(d.name, 24);
  if (!name) return err('اكتب اسمك أولًا.');
  const room = {
    code: newCode(),
    court: clean(d.court, 40) || 'المحكمة العليا',
    title: clean(d.title, 80) || 'قضية بلا عنوان',
    charge: clean(d.charge, 160),
    caseNo: `${crypto.randomInt(100, 999)}/${new Date().getFullYear()}`,
    phase: 'prep', beforeRecess: null, openedAt: 0,
    players: [], nextNum: 1, later: '', keys: newKeys(), locked: false,
    openFloor: false, silence: false, pausedAt: 0, floor: new Map(),
    stand: null, requests: [], objection: null, evidence: [], shown: null,
    vote: null, votes: [], verdicts: [], log: [], chat: [],
    // الحارس: حساب واحد لكل جهاز، موافقة على كل دخول، دقائق الخمول قبل السؤال، إخراج من يبقى AFK
    guard: { device: true, everyone: false, idle: 10, kick: false }, waiting: [], barred: new Set(), roll: null,
    activeAt: now(), out: []
  };
  rooms.set(room.code, room);
  const player = addPlayer(room, name, d.look, 'judge');
  player.device = deviceOf(d);
  restyle(player, d);
  log(room, 'court', `فُتحت القاعة برئاسة ${name}`);
  return { room, player };
}

const deviceOf = (d) => (/^[a-f0-9]{32}$/.test(d.device) ? d.device : '');

/** هل يمكن أن يجلس صاحب هذا الطلب الآن، وفي أي دور؟ */
function seatFor(room, d) {
  let role = 'audience';
  const invited = d.key && Object.keys(room.keys).find((r) => room.keys[r] === d.key);
  if (room.locked && !invited) return err('أبواب القاعة مغلقة، والدخول برابط استدعاء فقط.');
  if (invited && countRole(room, invited) < ROLES[invited].max) role = invited;
  if (countRole(room, role) >= ROLES[role].max) return err('القاعة ممتلئة.');
  if (room.players.some((p) => p.name === d.name)) return err('هذا الاسم مستخدم في القاعة، اختر اسمًا آخر.');
  return { role };
}
function sit(room, d, role) {
  const player = addPlayer(room, d.name, d.look, role);
  player.device = d.device;
  restyle(player, d.style || {});
  log(room, 'join', `دخل ${d.name} القاعة: ${ROLES[role].label}`);
  return player;
}
function comeBack(room, p, d) {
  Object.assign(p, { hold: 0, mic: d.mic === true, connected: true, goneAt: 0, gone: false, net: 0 });
  here(p);
  return { room, player: p, returned: true };
}

/**
 * موعد محجوز: كل بياناته في الرابط [العنوان، التهمة، القاضي، الوقت بالثواني، بصمة سر القاضي].
 * القاضي يفتح القاعة متى شاء، وإن تأخر عشر دقائق عن الموعد فتحها أول الواصلين.
 */
function joinLater(d) {
  let v;
  try { v = JSON.parse(Buffer.from(String(d.later).slice(0, 2000), 'base64url').toString('utf8')); } catch { v = null; }
  if (!Array.isArray(v) || !clean(v[0], 80) || !(v[3] > 0) || !/^[a-f0-9]{16}$/.test(v[4])) return err('رابط الموعد غير صحيح.');
  const id = crypto.createHash('sha256').update(String(d.later)).digest('hex');
  const open = [...rooms.values()].find((r) => r.later === id);
  if (open) return joinRoom({ ...d, later: null, code: open.code });
  const host = crypto.createHash('sha256').update(String(d.host || '')).digest('hex').startsWith(v[4]);
  if (!host && now() < v[3] * 1000 + 10 * 60_000) return { error: 'القاضي لم يفتح القاعة بعد.', code: 'not_open' };
  const r = createRoom({ ...d, title: v[0], charge: v[1] });
  if (r.room) r.room.later = id;
  return r;
}

function joinRoom(d) {
  if (d.later) return joinLater(d);
  const room = rooms.get(clean(d.code, 8).toUpperCase());
  if (!room) return { error: 'لا توجد محكمة بهذا الرمز.', code: 'no_room' };
  if (d.token) {
    const back = room.players.find((p) => p.token === d.token);
    if (back) return comeBack(room, back, d);
  }
  const name = clean(d.name, 24);
  if (!name) return { error: 'اكتب اسمك أولًا.', code: 'need_name' };
  const device = deviceOf(d);
  const twins = device ? room.players.filter((p) => p.device === device) : [];
  // نفس الجهاز ونفس الاسم والمقعد فارغ: هو نفسه عاد
  const mine = twins.find((p) => !p.connected && p.name === name);
  if (mine) return comeBack(room, mine, d);
  const ask = { name, look: lookOf(d.look), key: d.key, device, style: { color: d.color, frame: d.frame, pic: d.pic } };
  const s = seatFor(room, ask);
  if (s.error) return s;
  let why = '';
  if (device && room.barred.has(device)) why = 'أُخرج من هذه القاعة سابقًا';
  else if (room.guard.device && twins.length) why = `نفس جهاز ${twins[0].name}`;
  else if (room.guard.device && !device) why = 'جهازه غير معروف';
  else if (room.guard.everyone) why = 'الدخول بموافقتك';
  if (!why) return { room, player: sit(room, ask, s.role) };
  if (room.waiting.length >= 20 || (device && room.waiting.filter((w) => w.device === device).length >= 2)) return err('طلبات الدخول كثيرة الآن، انتظر رد القاضي.');
  const w = { ...ask, id: uid(5), role: s.role, why, at: now() };
  room.waiting.push(w);
  const chief = president(room);
  if (chief) emit(room, 'fx', { kind: 'knock', name, why }, chief.id);
  return { room, waiting: w.id };
}

const countRole = (room, role) => room.players.filter((p) => p.role === role).length;
const byId = (room, id) => room.players.find((p) => p.id === id);
const president = (room) => room.players.find((p) => p.role === 'judge');

// ------------------------------------------------------------------ رسائل للخارج

function emit(room, type, payload, only) {
  room.out.push({ type, payload, only });
}
function log(room, kind, text) {
  const entry = { id: uid(4), at: now(), kind, text };
  room.log.push(entry);
  if (room.log.length > 400) room.log.shift();
  emit(room, 'log', entry);
}
const history = (room, p) => ({ log: room.log, chat: room.chat.filter((m) => CHANNELS[m.ch](p)) });

// ------------------------------------------------------------------ الحارس

function here(p) { p.seenAt = now(); p.check = 0; p.afk = 0; }

/** غائب أو لا يرد: لا يحجز الكلمة ولا الطابور ولا يعطّل اعتراضًا أو تصويتًا. */
function standAside(room, p) {
  if (p.role !== 'judge') room.floor.delete(p.id);
  room.requests = room.requests.filter((r) => r.by !== p.id);
  if (room.objection && room.objection.by === p.id) { room.objection = null; syncPause(room); }
  if (room.vote) {
    room.vote.voters = room.vote.voters.filter((id) => id !== p.id || room.vote.ballots.has(id));
    maybeCloseVote(room);
  }
}
function askHere(room, p) {
  p.check = now() + CHECK_MS;
  emit(room, 'fx', { kind: 'check' }, p.id);
}
function refuse(room, w, text) {
  room.waiting = room.waiting.filter((x) => x !== w);
  emit(room, '_door', { id: w.id, text });
}
function cancelWait(room, id) { room.waiting = room.waiting.filter((w) => w.id !== id); }

function patrol(room, t) {
  let changed = false;
  for (const w of [...room.waiting]) if (t - w.at > WAIT_MS) { refuse(room, w, 'لم يرد القاضي على طلبك. جرّب مرة ثانية.'); changed = true; }
  for (const p of [...room.players]) {
    if (!p.connected) {
      if (!p.gone && t - p.goneAt > GONE_MS) {
        p.gone = true;
        standAside(room, p);
        log(room, 'guard', `${p.name} غير متصل`);
        changed = true;
      }
    } else if (p.check && t >= p.check) {
      p.check = 0;
      p.afk = t;
      standAside(room, p);
      log(room, 'guard', `${p.name} لا يرد (AFK)`);
      changed = true;
    } else if (!p.check && !p.afk && room.guard.idle && t - p.seenAt > room.guard.idle * 60_000) {
      askHere(room, p);
      changed = true;
    } else if (p.afk && room.guard.kick && p.role !== 'judge' && t - p.afk > AFK_KICK_MS) {
      expel(room, p, 'بقي AFK', false);
      changed = true;
    }
  }
  if (room.roll) {
    const list = room.roll.map((id) => byId(room, id)).filter(Boolean);
    if (!list.some((p) => p.connected && p.check)) {
      const absent = list.filter((p) => !p.connected || p.afk).map((p) => p.name);
      room.roll = null;
      log(room, 'guard', `انتهى التفقّد: ردّ ${list.length - absent.length} من ${list.length}${absent.length ? `. لم يرد: ${absent.join('، ')}` : ''}`);
      const chief = president(room);
      if (chief) emit(room, 'note', { text: absent.length ? `لم يرد: ${absent.join('، ')}` : 'كل الحاضرين ردّوا.' }, chief.id);
      changed = true;
    }
  }
  return changed;
}

// ------------------------------------------------------------------ من يتكلم ومن يسمع

function canSpeak(room, p) {
  // hold: الخادم أُعيد للتو والمتكلم في طريق عودته، فلا نقطع صوته المباشر
  if (!p || !(p.connected || p.hold > now())) return false;
  if (p.role === 'judge') return true;
  if (p.role === 'audience') return false; // الجمهور يستمع، ولا يتكلم إلا بعد أن يلبّي استدعاء
  if (p.silenced || p.afk || room.silence) return false;
  if (room.objection) return room.objection.by === p.id;
  if (room.phase === 'deliberation') return PANEL.has(p.role);
  if (FREE_PHASES.has(room.phase) || room.openFloor || p.role === 'associate') return true;
  return room.floor.has(p.id);
}
const canHear = (room, listener) => room.phase !== 'deliberation' || PANEL.has(listener.role);

/** الأطراف بلا محامٍ يعترضون بأنفسهم. */
function canObject(room, p) {
  if (FREE_PHASES.has(room.phase) || room.phase === 'deliberation' || room.objection || p.silenced) return false;
  if (p.role === 'prosecutor' || p.role === 'defense') return true;
  const absent = (role) => !room.players.some((x) => x.role === role && x.connected);
  return (p.role === 'plaintiff' && absent('prosecutor')) || (p.role === 'defendant' && absent('defense'));
}

/** وقت الكلمة يتوقف أثناء الاعتراض أو الصمت ثم يكمل من حيث توقف. */
function syncPause(room) {
  const shouldPause = !!room.objection || room.silence;
  if (shouldPause && !room.pausedAt) room.pausedAt = now();
  else if (!shouldPause && room.pausedAt) {
    const gap = now() - room.pausedAt;
    for (const f of room.floor.values()) if (f.endsAt) f.endsAt += gap;
    room.pausedAt = 0;
  }
}
function giveFloor(room, p, seconds) {
  const s = Number(seconds);
  const base = room.pausedAt || now();
  room.floor.set(p.id, { endsAt: s > 0 ? base + Math.min(s, 3600) * 1000 : null });
  room.requests = room.requests.filter((r) => r.by !== p.id);
}

function setRole(room, p, role) {
  if (p.role === role) return OK;
  if (countRole(room, role) >= ROLES[role].max) return err(`لا يوجد مقعد فارغ لدور: ${ROLES[role].label}.`);
  p.role = role;
  p.summon = null;
  p.sworn = false;
  room.floor.delete(p.id);
  if (room.stand === p.id) room.stand = null;
  if (room.objection && room.objection.by === p.id) { room.objection = null; syncPause(room); }
  room.requests = room.requests.filter((r) => r.by !== p.id);
  emit(room, 'history', history(room, p), p.id);
  return OK;
}

function handOver(room, next, reason) {
  const old = president(room);
  if (old) old.role = countRole(room, 'associate') < ROLES.associate.max ? 'associate' : 'audience';
  next.role = 'judge';
  next.summon = null;
  next.silenced = false;
  room.floor.delete(next.id);
  if (room.stand === next.id) room.stand = null;
  if (room.objection && room.objection.by === next.id) { room.objection = null; syncPause(room); }
  room.requests = room.requests.filter((r) => r.by !== next.id);
  log(room, 'court', `${next.name} يتولى رئاسة المحكمة${reason ? ` (${reason})` : ''}`);
  for (const p of [old, next]) if (p) emit(room, 'history', history(room, p), p.id);
}

function removePlayer(room, p) {
  room.players = room.players.filter((x) => x !== p);
  room.floor.delete(p.id);
  room.requests = room.requests.filter((r) => r.by !== p.id);
  if (room.stand === p.id) room.stand = null;
  if (room.objection && room.objection.by === p.id) room.objection = null;
  syncPause(room);
  if (room.vote) {
    room.vote.voters = room.vote.voters.filter((id) => id !== p.id || room.vote.ballots.has(id));
    maybeCloseVote(room);
  }
  if (p.role === 'judge') {
    const next = successor(room);
    if (next) handOver(room, next, 'غاب الرئيس');
  }
  if (!room.players.length) {
    for (const w of [...room.waiting]) refuse(room, w, 'انتهت الجلسة.');
    rooms.delete(room.code);
  }
}
function successor(room) {
  const here = room.players.filter((p) => p.connected && p.role !== 'judge');
  return here.find((p) => p.role === 'associate') || here[0];
}

// ------------------------------------------------------------------ التصويت

function tally(vote) {
  const counts = vote.options.map(() => 0);
  for (const c of vote.ballots.values()) counts[c] += 1;
  const res = { counts, cast: vote.ballots.size, passed: false, tie: false, winner: null };
  if (vote.kind === 'custom') {
    const top = Math.max(...counts);
    const tops = counts.flatMap((c, i) => (c === top ? [i] : []));
    res.tie = top > 0 && tops.length > 1;
    if (top > 0 && tops.length === 1) { res.winner = tops[0]; res.passed = true; }
    return res;
  }
  // الخيار الثالث امتناع ولا يدخل في حساب النسبة
  const [yes, no] = counts;
  const valid = yes + no;
  if (valid) {
    if (vote.rule === 'unanimous') res.passed = no === 0;
    else if (vote.rule === 'twothirds') res.passed = yes * 3 >= valid * 2;
    else { res.passed = yes > no; res.tie = yes === no; }
    if (!res.tie) res.winner = res.passed ? 0 : 1;
  }
  return res;
}
function closeVote(room) {
  const v = room.vote;
  if (!v) return;
  const result = tally(v);
  const done = {
    id: v.id, kind: v.kind, question: v.question, options: v.options, rule: v.rule, secret: v.secret, result,
    names: v.secret ? null : [...v.ballots].map(([id, c]) => ({ name: v.names.get(id), choice: c }))
  };
  room.votes.push(done);
  room.vote = null;
  let line = 'لم يصوّت أحد';
  if (result.cast) {
    if (result.tie) line = 'تعادل، والقرار لرئيس المحكمة';
    else if (v.kind === 'custom') line = `الفائز: ${v.options[result.winner]}`;
    else line = result.passed ? `النتيجة: ${v.options[0]}` : `لم يتحقق النصاب لصالح: ${v.options[0]}`;
  }
  done.line = line;
  log(room, 'vote', `انتهى التصويت «${v.question}» (${v.options.map((o, i) => `${o} ${result.counts[i]}`).join('، ')}). ${line}`);
  emit(room, 'fx', { kind: 'vote_result', vote: done });
}
function maybeCloseVote(room) {
  if (room.vote && room.vote.voters.every((id) => room.vote.ballots.has(id))) closeVote(room);
}

// ------------------------------------------------------------------ أوامر رئيس المحكمة

const presidentActs = {
  phase(room, p, d) {
    if (!has(PHASES, d.phase) || d.phase === room.phase) return null;
    const from = room.phase;
    if (d.phase === 'recess') room.beforeRecess = from;
    room.phase = d.phase;
    room.floor.clear();
    room.objection = null;
    room.silence = false;
    room.openFloor = false;
    room.stand = null;
    room.pausedAt = 0;
    if (!room.openedAt && !FREE_PHASES.has(d.phase)) room.openedAt = now();
    const speakers = { prosecution: 'prosecutor', defense: 'defense', lastword: 'defendant' }[d.phase];
    if (speakers) {
      let list = room.players.filter((x) => x.role === speakers);
      if (!list.length && d.phase === 'prosecution') list = room.players.filter((x) => x.role === 'plaintiff');
      if (!list.length && d.phase === 'defense') list = room.players.filter((x) => x.role === 'defendant');
      list.forEach((x) => giveFloor(room, x, 0));
    }
    if (d.phase === 'closed' && room.vote) closeVote(room);
    log(room, 'phase', from === 'recess' && d.phase === room.beforeRecess ? `استؤنفت الجلسة: ${PHASES[d.phase]}` : PHASES[d.phase]);
    emit(room, 'fx', { kind: from === 'prep' && d.phase === 'opening' ? 'opening' : 'phase', label: PHASES[d.phase] });
    return OK;
  },
  gavel(room) {
    emit(room, 'fx', { kind: 'gavel' });
    return null;
  },
  silence(room, p, d) {
    room.silence = d.on === true;
    syncPause(room);
    if (room.silence) { log(room, 'court', 'أمر الرئيس بالصمت في القاعة'); emit(room, 'fx', { kind: 'gavel' }); }
    return OK;
  },
  open_floor(room, p, d) {
    room.openFloor = d.on === true;
    return OK;
  },
  lock(room, p, d) {
    room.locked = d.on === true;
    log(room, 'court', room.locked ? 'أُغلقت أبواب القاعة' : 'فُتحت أبواب القاعة');
    return OK;
  },
  guard(room, p, d) {
    const g = room.guard;
    for (const k of ['device', 'everyone', 'kick']) if (typeof d[k] === 'boolean') g[k] = d[k];
    if ([0, 3, 5, 10, 20].includes(d.idle)) g.idle = d.idle;
    return OK;
  },
  admit(room, p, d) {
    const w = room.waiting.find((x) => x.id === d.id);
    if (!w) return null;
    if (d.accept !== true) { refuse(room, w, 'لم يوافق القاضي على دخولك.'); return OK; }
    const s = seatFor(room, w);
    if (s.error) { refuse(room, w, s.error); return s; }
    room.waiting = room.waiting.filter((x) => x !== w);
    room.barred.delete(w.device);
    emit(room, '_door', { id: w.id, player: sit(room, w, s.role) });
    return OK;
  },
  /** تفقّد: يُسأل كل حاضر «هل أنت هنا؟»، ومن لا يرد يُسجَّل AFK. */
  roll(room) {
    if (room.roll) return err('التفقّد جارٍ الآن.');
    const list = room.players.filter((x) => x.role !== 'judge');
    if (!list.length) return err('لا أحد في القاعة غيرك.');
    list.filter((x) => x.connected && !x.afk).forEach((x) => askHere(room, x));
    room.roll = list.map((x) => x.id);
    log(room, 'guard', 'بدأ الرئيس تفقّد الحضور');
    return OK;
  },
  new_keys(room) {
    room.keys = newKeys();
    return OK;
  },
  edit_case(room, p, d) {
    room.court = clean(d.court, 40) || room.court;
    room.title = clean(d.title, 80) || room.title;
    room.charge = clean(d.charge, 160);
    log(room, 'court', `عدّل الرئيس بيانات القضية: ${room.court}، ${room.title}`);
    return OK;
  },
  /** قضية جديدة في الروم نفسه: يبقى الحاضرون والرمز والمحادثة، ويُصفّر كل ما يخص القضية السابقة. */
  new_case(room, p, d) {
    const title = clean(d.title, 80);
    if (!title) return err('اكتب عنوان القضية الجديدة.');
    Object.assign(room, {
      court: clean(d.court, 40) || room.court, title, charge: clean(d.charge, 160),
      caseNo: `${crypto.randomInt(100, 999)}/${new Date().getFullYear()}`,
      phase: 'prep', beforeRecess: null, openedAt: 0, openFloor: false, silence: false, pausedAt: 0,
      stand: null, requests: [], objection: null, evidence: [], shown: null, vote: null, votes: [], verdicts: []
    });
    room.floor.clear();
    for (const x of room.players) {
      if (d.reset && x.role !== 'judge') setRole(room, x, 'audience');
      Object.assign(x, { summon: null, sworn: false, silenced: false, warnings: 0, objectAt: 0 });
    }
    log(room, 'phase', `قضية جديدة: ${title}`);
    emit(room, 'fx', { kind: 'phase', label: title });
    return OK;
  },
  floor(room, p, d) {
    const t = byId(room, d.id);
    if (!t || t.role === 'judge') return null;
    if (d.on === false) { room.floor.delete(t.id); return OK; }
    if (t.role === 'audience') return err('الجمهور لا يتكلم. أرسل له استدعاءً أولًا.');
    if (d.solo === true) room.floor.clear();
    t.silenced = false;
    giveFloor(room, t, d.seconds);
    log(room, 'floor', `الكلمة لـ ${t.name}`);
    return OK;
  },
  request(room, p, d) {
    const r = room.requests.find((x) => x.id === d.id);
    if (!r) return null;
    const t = byId(room, r.by);
    room.requests = room.requests.filter((x) => x !== r);
    if (!t) return OK;
    if (d.accept !== true) { emit(room, 'note', { text: 'لم يقبل الرئيس طلبك الآن.' }, t.id); return OK; }
    if (r.kind === 'role') {
      const res = setRole(room, t, r.role);
      if (res.error) return res;
      log(room, 'role', `${t.name}: ${ROLES[r.role].label}`);
      return OK;
    }
    // قبول يد من الجمهور استدعاءٌ له شاهدًا، ويأخذ الكلمة حين يلبّيه
    if (t.role === 'audience') return presidentActs.summon(room, p, { id: t.id, role: 'witness', note: HANDS[r.kind], seconds: d.seconds });
    t.silenced = false;
    giveFloor(room, t, d.seconds);
    log(room, 'floor', `الكلمة لـ ${t.name} (${HANDS[r.kind]})`);
    emit(room, 'note', { text: 'الكلمة لك الآن.' }, t.id);
    return OK;
  },
  clear_hands(room) {
    room.requests = [];
    return OK;
  },
  role(room, p, d) {
    const t = byId(room, d.id);
    if (!t || !has(ROLES, d.role) || d.role === 'judge' || t.role === 'judge') return null;
    const res = setRole(room, t, d.role);
    if (res.ok) log(room, 'role', `${t.name}: ${ROLES[d.role].label}`);
    return res;
  },
  summon(room, p, d) {
    const t = byId(room, d.id);
    if (!t || !has(ROLES, d.role) || d.role === 'judge' || t.role === 'judge') return null;
    if (d.role === 'audience') return err('اختر دورًا في القضية للاستدعاء.');
    if (t.role !== d.role && countRole(room, d.role) >= ROLES[d.role].max) return err('لا يوجد مقعد فارغ لهذا الدور.');
    t.summon = { role: d.role, note: clean(d.note, 160), seconds: Number(d.seconds) || 0 };
    log(room, 'role', `أرسلت المحكمة استدعاءً إلى ${t.name}: ${ROLES[d.role].label}`);
    emit(room, 'fx', { kind: 'summon' }, t.id);
    return OK;
  },
  silence_one: (room, p, d) => silenceOne(room, d),
  warn(room, p, d) {
    const t = byId(room, d.id);
    if (!t || t.role === 'judge') return null;
    t.warnings += 1;
    log(room, 'warn', `إنذار ${t.warnings} من 3 إلى ${t.name}${d.note ? `: ${clean(d.note, 100)}` : ''}`);
    if (t.warnings >= 3) return expel(room, t, 'ثلاثة إنذارات');
    emit(room, 'fx', { kind: 'warn', count: t.warnings }, t.id);
    return OK;
  },
  kick(room, p, d) {
    const t = byId(room, d.id);
    return t && t.role !== 'judge' ? expel(room, t, 'بأمر الرئيس') : null;
  },
  hand_over(room, p, d) {
    const t = byId(room, d.id);
    if (!t || t === p) return null;
    if (!t.connected) return err('هذا الشخص غير متصل الآن.');
    handOver(room, t);
    return OK;
  },
  stand(room, p, d) {
    if (!d.id) {
      if (room.stand) room.floor.delete(room.stand);
      room.stand = null;
      return OK;
    }
    const t = byId(room, d.id);
    if (!t || t.role !== 'witness') return null;
    if (room.stand && room.stand !== t.id) room.floor.delete(room.stand);
    room.stand = t.id;
    giveFloor(room, t, 0);
    log(room, 'witness', `مثل الشاهد ${t.name} أمام المحكمة`);
    if (!t.sworn) emit(room, 'fx', { kind: 'oath' }, t.id);
    return OK;
  },
  rule(room, p, d) {
    const o = room.objection;
    if (!o) return null;
    const accepted = d.accept === true;
    const by = byId(room, o.by);
    if (accepted && d.cut === true) room.floor.clear();
    room.objection = null;
    syncPause(room);
    log(room, 'objection', `${accepted ? 'قُبل' : 'رُفض'} اعتراض ${o.name} (${o.label})`);
    emit(room, 'fx', { kind: 'ruling', accepted, name: o.name, reason: o.label });
    if (by) by.objectAt = now() + (accepted ? 0 : 10_000);
    return OK;
  },
  evidence_rule(room, p, d) {
    const e = room.evidence.find((x) => x.id === d.id && x.status === 'pending');
    if (!e) return null;
    e.status = d.accept === true ? 'accepted' : 'rejected';
    if (e.status === 'accepted') {
      e.no = 1 + Math.max(0, ...room.evidence.map((x) => x.no || 0));
      room.shown = e.id;
    }
    log(room, 'evidence', e.status === 'accepted' ? `قُبل الدليل رقم ${e.no}: ${e.title}` : `رُفض الدليل: ${e.title}`);
    return OK;
  },
  show: (room, p, d) => showEvidence(room, d),
  vote_open(room, p, d) {
    if (room.vote) return err('يوجد تصويت مفتوح الآن.');
    const kind = ['verdict', 'motion', 'custom'].includes(d.kind) ? d.kind : 'motion';
    let question = clean(d.question, 140);
    let options = ['موافق', 'غير موافق', 'ممتنع'];
    if (kind === 'verdict') {
      question = question || 'هل المتهم مذنب؟';
      options = ['مذنب', 'غير مذنب', 'ممتنع'];
    } else if (kind === 'custom') {
      options = [...new Set((Array.isArray(d.options) ? d.options : []).map((o) => clean(o, 40)).filter(Boolean))].slice(0, 6);
      if (options.length < 2) return err('اكتب خيارين مختلفين على الأقل.');
    }
    if (!question) return err('اكتب سؤال التصويت.');
    const groups = {
      jury: (x) => x.role === 'juror',
      bench: (x) => x.role === 'judge' || x.role === 'associate',
      panel: (x) => PANEL.has(x.role),
      all: () => true
    };
    const who = has(groups, d.who) ? d.who : 'panel';
    const voters = room.players.filter((x) => x.connected && groups[who](x));
    if (!voters.length) return err('لا يوجد أحد من هذه الفئة في القاعة ليصوّت.');
    const seconds = Math.min(600, Math.max(15, Number(d.seconds) || 60));
    room.vote = {
      id: uid(4), kind, question, options, who, secret: d.secret === true,
      rule: ['majority', 'twothirds', 'unanimous'].includes(d.rule) ? d.rule : 'majority',
      endsAt: now() + seconds * 1000, voters: voters.map((x) => x.id),
      names: new Map(voters.map((x) => [x.id, x.name])), ballots: new Map()
    };
    log(room, 'vote', `فُتح التصويت: ${question}`);
    emit(room, 'fx', { kind: 'vote_open' });
    return OK;
  },
  vote_close(room) {
    if (!room.vote) return null;
    closeVote(room);
    return OK;
  },
  verdict(room, p, d) {
    if (!has(DECISIONS, d.decision)) return err('اختر منطوق الحكم.');
    const t = byId(room, d.id);
    const name = t ? t.name : clean(d.name, 40);
    if (!name) return err('حدّد المحكوم في القضية.');
    if (room.verdicts.length >= 20) return err('وصلت الجلسة لأقصى عدد من الأحكام.');
    const v = {
      id: uid(4), at: now(), playerId: t ? t.id : null, name, decision: d.decision, label: DECISIONS[d.decision],
      sentence: d.decision === 'guilty' ? clean(d.sentence, 300) : '', reasons: clean(d.reasons, 600), judge: p.name
    };
    room.verdicts.push(v);
    if (room.phase !== 'verdict' && room.phase !== 'closed') presidentActs.phase(room, p, { phase: 'verdict' });
    log(room, 'verdict', `حكمت المحكمة: ${v.label}، ${name}${v.sentence ? `. العقوبة: ${v.sentence}` : ''}`);
    emit(room, 'fx', { kind: 'verdict', verdict: v });
    return OK;
  }
};

function silenceOne(room, d) {
  const t = byId(room, d.id);
  if (!t || t.role === 'judge') return null;
  t.silenced = d.on === true;
  if (t.silenced) room.floor.delete(t.id);
  emit(room, 'note', { text: t.silenced ? 'كتمت المحكمة صوتك.' : 'أُلغي كتم صوتك.' }, t.id);
  return OK;
}
function showEvidence(room, d) {
  if (!d.id) { room.shown = null; return OK; }
  const e = room.evidence.find((x) => x.id === d.id && x.status === 'accepted');
  if (!e) return null;
  room.shown = e.id;
  return OK;
}
function expel(room, t, why, bar = true) {
  if (bar && t.device) room.barred.add(t.device);
  log(room, 'warn', `أُخرج ${t.name} من القاعة (${why})`);
  emit(room, 'kicked', { why }, t.id);
  removePlayer(room, t);
  return { ok: true, expelled: t.id };
}

// ------------------------------------------------------------------ أوامر الجميع

const playerActs = {
  /** حركة على الجهاز. الكلام في المايك يكفي وحده جوابًا على سؤال الحارس. */
  alive(room, p, d) {
    if (d.talk !== true || !(p.check || p.afk)) return null;
    here(p);
    return OK;
  },
  here(room, p) {
    if (!p.check && !p.afk) return null;
    if (p.afk) log(room, 'guard', `عاد ${p.name}`);
    here(p);
    return OK;
  },
  mic(room, p, d) {
    if (p.mic === (d.on === true)) return null;
    p.mic = d.on === true;
    return OK;
  },
  style(room, p, d) {
    if (p.locked) return err('شكلك مثبّت من الإدارة.');
    restyle(p, d);
    return OK;
  },
  hand(room, p, d) {
    const mine = room.requests.find((r) => r.by === p.id);
    if (d.on === false) {
      if (!mine) return null;
      room.requests = room.requests.filter((r) => r !== mine);
      return OK;
    }
    if (p.role === 'judge' || !has(HANDS, d.kind)) return null;
    if (d.kind === 'role' && (!has(ROLES, d.role) || d.role === 'judge' || d.role === p.role)) return null;
    if (mine) room.requests = room.requests.filter((r) => r !== mine);
    room.requests.push({ id: uid(4), by: p.id, kind: d.kind, role: d.kind === 'role' ? d.role : null, note: clean(d.note, 120), at: now() });
    // نقطة النظام تتقدم الطابور
    room.requests.sort((a, b) => (b.kind === 'order') - (a.kind === 'order') || a.at - b.at);
    const chief = president(room);
    if (chief) emit(room, 'fx', { kind: 'hand' }, chief.id);
    return OK;
  },
  object(room, p, d) {
    if (!has(OBJECTIONS, d.kind)) return null;
    if (!canObject(room, p)) return err('لا يمكنك الاعتراض الآن.');
    if (now() < p.objectAt) return err('انتظر ثوانٍ قبل اعتراض جديد.');
    const note = clean(d.note, 120);
    const label = d.kind === 'other' && note ? note : OBJECTIONS[d.kind];
    room.objection = { id: uid(4), by: p.id, name: p.name, role: p.role, label, note: d.kind === 'other' ? '' : note, at: now() };
    syncPause(room);
    log(room, 'objection', `اعترض ${p.name}: ${label}`);
    emit(room, 'fx', { kind: 'objection', name: p.name, reason: label });
    return OK;
  },
  withdraw(room, p) {
    if (!room.objection || room.objection.by !== p.id) return null;
    room.objection = null;
    p.objectAt = now() + 10_000;
    syncPause(room);
    log(room, 'objection', `سحب ${p.name} اعتراضه`);
    return OK;
  },
  answer_summon(room, p, d) {
    if (!p.summon) return null;
    const { role, seconds } = p.summon;
    const called = p.role === 'audience' && role !== 'juror';
    p.summon = null;
    if (d.accept !== true) { log(room, 'role', `اعتذر ${p.name} عن الاستدعاء`); return OK; }
    const res = setRole(room, p, role);
    if (res.ok && called && !FREE_PHASES.has(room.phase) && room.phase !== 'deliberation') giveFloor(room, p, seconds);
    if (res.ok) log(room, 'role', `لبّى ${p.name} الاستدعاء: ${ROLES[role].label}`);
    return res;
  },
  oath(room, p) {
    if (p.role !== 'witness' || p.sworn) return null;
    p.sworn = true;
    log(room, 'witness', `أدى الشاهد ${p.name} اليمين`);
    return OK;
  },
  evidence(room, p, d) {
    if (!['judge', 'associate', 'prosecutor', 'plaintiff', 'defense', 'defendant', 'witness', 'clerk'].includes(p.role)) return err('تقديم الأدلة لأطراف القضية فقط.');
    const title = clean(d.title, 60);
    if (!title) return err('اكتب عنوان الدليل.');
    if (room.evidence.length >= 40) return err('امتلأ ملف الأدلة.');
    if (room.evidence.filter((e) => e.by === p.id && e.status === 'pending').length >= 3) return err('لديك أدلة تنتظر قرار الرئيس.');
    let image = null;
    if (d.image) {
      const m = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(d.image));
      if (!m) return err('صيغة الصورة غير مدعومة.');
      const data = Buffer.from(m[2], 'base64');
      if (!data.length || data.length > MAX_IMAGE) return err('الصورة كبيرة جدًا.');
      image = { type: `image/${m[1]}`, data };
    }
    const e = { id: uid(8), by: p.id, name: p.name, role: p.role, title, desc: clean(d.desc, 400), image, status: 'pending', no: 0, at: now() };
    room.evidence.push(e);
    log(room, 'evidence', `قدّم ${p.name} دليلًا: ${title}`);
    if (p.role === 'judge') return presidentActs.evidence_rule(room, p, { id: e.id, accept: true });
    const chief = president(room);
    if (chief) emit(room, 'fx', { kind: 'hand' }, chief.id);
    return OK;
  },
  ballot(room, p, d) {
    const v = room.vote;
    if (!v || !v.voters.includes(p.id)) return null;
    if (!Number.isInteger(d.choice) || d.choice < 0 || d.choice >= v.options.length) return null;
    v.ballots.set(p.id, d.choice);
    maybeCloseVote(room);
    return OK;
  },
  chat(room, p, d) {
    const text = clean(d.text, 400);
    const ch = has(CHANNELS, d.ch) ? d.ch : 'public';
    if (!text || !CHANNELS[ch](p)) return null;
    if (p.silenced && ch === 'public') return err('كتمت المحكمة صوتك.');
    const m = { id: uid(4), at: now(), ch, by: p.id, name: p.name, role: p.role, text };
    room.chat.push(m);
    if (room.chat.length > 300) room.chat.shift();
    emit(room, 'chat', m, (x) => CHANNELS[ch](x));
    return null;
  }
};

/** الحاجب يكتم الجمهور والأطراف، والكاتب يعرض الأدلة المقبولة. */
const helperActs = {
  bailiff: { silence_one: (room, p, d) => (['judge', 'associate', 'bailiff'].includes((byId(room, d.id) || {}).role) ? null : silenceOne(room, d)) },
  clerk: { show: (room, p, d) => showEvidence(room, d) }
};

function act(room, p, type, d) {
  room.activeAt = now();
  p.seenAt = now();
  if (has(playerActs, type)) return playerActs[type](room, p, d);
  if (!has(presidentActs, type)) return null;
  if (p.role === 'judge') return presidentActs[type](room, p, d);
  if (has(helperActs, p.role) && has(helperActs[p.role], type)) return helperActs[p.role][type](room, p, d);
  return err('هذا الإجراء لرئيس المحكمة فقط.');
}

// ------------------------------------------------------------------ الإدارة

const picUrl = (room, p) => (p.pic ? `/p/${room.code}/${p.id}/${p.pic.v}` : '');
const adminList = () => [...rooms.values()].map((r) => ({
  code: r.code, title: r.title, court: r.court, charge: r.charge, phase: PHASES[r.phase],
  players: r.players.map((p) => ({ id: p.id, tid: p.tid, name: p.name, role: p.role, look: p.look, color: p.color, frame: p.frame, title: p.title, pic: picUrl(r, p), locked: p.locked, on: p.connected }))
}));
const adminActs = {
  edit(room, t, d) {
    const name = clean(d.name, 24) || t.name;
    if (room.players.some((p) => p !== t && p.name === name)) return err('هذا الاسم مستخدم في القاعة.');
    if (d.role && d.role !== t.role && t.role !== 'judge') { const r = presidentActs.role(room, null, { id: t.id, role: d.role }); if (r && r.error) return r; }
    if (name !== t.name) {
      log(room, 'court', `غيّرت الإدارة اسم ${t.name} إلى ${name}`);
      t.name = name;
      for (const x of room.chat.concat(room.evidence)) if (x.by === t.id) x.name = name;
      for (const v of room.verdicts) if (v.playerId === t.id) v.name = name;
      if (room.objection && room.objection.by === t.id) room.objection.name = name;
      if (room.vote && room.vote.names.has(t.id)) room.vote.names.set(t.id, name);
      for (const p of room.players) emit(room, 'history', history(room, p), p.id);
    }
    restyle(t, d);
    t.title = clean(d.title, 24);
    t.locked = d.lock === true;
    emit(room, 'identity', { name, look: t.look, color: t.color, frame: t.frame, pic: t.pic ? `data:${t.pic.type};base64,${t.pic.data.toString('base64')}` : null }, t.id);
    return OK;
  },
  kick: (room, t) => expel(room, t, 'بقرار الإدارة'),
  judge(room, t) {
    if (t.role === 'judge' || !t.connected) return err('هذا الشخص غير متصل أو هو القاضي أصلًا.');
    handOver(room, t, 'بقرار الإدارة');
    return OK;
  }
};
function adminDo(room, op, d) {
  if (op === 'case') return presidentActs.edit_case(room, null, d);
  if (op === 'say') { const text = clean(d.text, 160); if (text) emit(room, 'fx', { kind: 'announce', text }); return OK; }
  if (op === 'close') {
    for (const p of room.players) emit(room, 'kicked', { why: 'أنهت الإدارة الجلسة' }, p.id);
    for (const w of [...room.waiting]) refuse(room, w, 'انتهت الجلسة.');
    room.players = [];
    rooms.delete(room.code);
    return OK;
  }
  const t = byId(room, d.id);
  return t && has(adminActs, op) ? adminActs[op](room, t, d) : err('لم يعد هذا الشخص في القاعة.');
}

function disconnect(room, p) {
  p.connected = false;
  p.goneAt = now();
  p.mic = false;
  p.check = 0;
  p.afk = 0;
  // صاحب اعتراض انقطع لا يوقف الجلسة
  if (room.objection && room.objection.by === p.id) { room.objection = null; syncPause(room); }
}
function leave(room, p) {
  log(room, 'join', `غادر ${p.name} القاعة`);
  removePlayer(room, p);
}

/** نبضة كل ثانية. ترجع true إذا تغيرت الحالة. */
function tick(room) {
  const t = now();
  let changed = patrol(room, t);
  if (!room.pausedAt) {
    for (const [id, f] of room.floor) {
      if (f.endsAt && f.endsAt <= t) {
        room.floor.delete(id);
        const p = byId(room, id);
        if (p) { log(room, 'floor', `انتهى وقت ${p.name}`); emit(room, 'fx', { kind: 'timeup', name: p.name }); }
        changed = true;
      }
    }
  }
  if (room.vote && room.vote.endsAt <= t) { closeVote(room); changed = true; }
  const chief = president(room);
  if (chief && !chief.connected && t - chief.goneAt > PRESIDENT_GRACE) {
    const next = successor(room);
    if (next) { handOver(room, next, 'غاب الرئيس'); changed = true; }
  }
  for (const p of [...room.players]) {
    if (!p.connected && t - p.goneAt > SEAT_GRACE) { removePlayer(room, p); changed = true; }
  }
  return changed;
}

function view(room, me) {
  const isChief = me.role === 'judge';
  const v = room.vote;
  return {
    now: now(), code: room.code, court: room.court, title: room.title, charge: room.charge, caseNo: room.caseNo,
    phase: room.phase, beforeRecess: room.beforeRecess, openedAt: room.openedAt, locked: room.locked,
    openFloor: room.openFloor, silence: room.silence, pausedAt: room.pausedAt, stand: room.stand,
    objection: room.objection, shown: room.shown,
    players: room.players.map((p) => ({
      id: p.id, tid: p.tid, num: p.num, name: p.name, role: p.role, look: p.look, color: p.color, frame: p.frame, title: p.title, pic: picUrl(room, p), on: p.connected, mic: p.mic,
      speak: canSpeak(room, p), floor: room.floor.get(p.id) || null, silenced: p.silenced, warnings: p.warnings,
      afk: !!p.afk, net: p.net, twin: isChief && !!p.device && room.players.some((x) => x !== p && x.device === p.device),
      sworn: p.sworn, summoned: !!p.summon, hand: (room.requests.find((r) => r.by === p.id) || {}).kind || null
    })),
    requests: isChief ? room.requests : [],
    guard: isChief ? room.guard : null, rolling: isChief && !!room.roll,
    waiting: isChief ? room.waiting.map((w) => ({ id: w.id, name: w.name, look: w.look, role: w.role, why: w.why })) : [],
    evidence: room.evidence
      .filter((e) => e.status === 'accepted' || isChief || e.by === me.id)
      .map((e) => ({ id: e.id, name: e.name, role: e.role, title: e.title, desc: e.desc, status: e.status, no: e.no, at: e.at, image: !!e.image })),
    vote: v && { id: v.id, kind: v.kind, question: v.question, options: v.options, secret: v.secret, rule: v.rule, who: v.who, endsAt: v.endsAt, cast: v.ballots.size, total: v.voters.length },
    votes: room.votes, verdicts: room.verdicts, keys: isChief ? room.keys : null,
    me: {
      id: me.id, role: me.role, locked: me.locked, summon: me.summon, check: me.check, afk: !!me.afk, speak: canSpeak(room, me), object: canObject(room, me),
      hear: canHear(room, me), channels: Object.keys(CHANNELS).filter((c) => CHANNELS[c](me)),
      canVote: !!v && v.voters.includes(me.id), ballot: v && v.ballots.has(me.id) ? v.ballots.get(me.id) : null
    }
  };
}

function sweep() {
  const t = now();
  for (const room of rooms.values()) {
    if (!room.players.some((p) => p.connected) && t - room.activeAt > 30 * 60_000) rooms.delete(room.code);
  }
}

module.exports = { rooms, ROLES, PHASES, OBJECTIONS, HANDS, DECISIONS, createRoom, joinRoom, cancelWait, act, disconnect, leave, tick, view, history, canSpeak, canHear, sweep, adminList, adminDo };
