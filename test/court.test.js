'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { WebSocket } = require('ws');
const court = require('../src/court');
const Adpcm = require('../public/js/adpcm');
const { server, wss } = require('../server');

const dev = (n) => String(n).padStart(32, '0');
function setup(...roles) {
  const { room, player: judge } = court.createRoom({ name: 'القاضي', title: 'قضية', device: dev(0) });
  const people = roles.map((role, i) => court.joinRoom({ code: room.code, name: `شخص${i}`, key: room.keys[role], device: dev(i + 1) }).player);
  return { room, judge, people };
}
const go = (room, p, type, d = {}) => court.act(room, p, type, d);

test('رابط الدور يدخل صاحبه بدوره، والرئيس وحده يدير', () => {
  const { room, judge, people: [law, aud] } = setup('defense', 'audience');
  assert.equal(law.role, 'defense');
  assert.ok(go(room, aud, 'phase', { phase: 'opening' }).error);
  assert.ok(go(room, judge, 'phase', { phase: 'opening' }).ok);
  assert.equal(court.canSpeak(room, aud), false);
  assert.equal(court.view(room, aud).keys, null);
});

test('رفع اليد ثم إعطاء الكلمة', () => {
  const { room, judge, people: [aud] } = setup('witness');
  go(room, judge, 'phase', { phase: 'opening' });
  go(room, aud, 'hand', { kind: 'speak' });
  assert.equal(court.view(room, aud).requests.length, 0);
  go(room, judge, 'request', { id: room.requests[0].id, accept: true, seconds: 60 });
  assert.equal(court.canSpeak(room, aud), true);
  assert.equal(room.requests.length, 0);
  room.floor.get(aud.id).endsAt = Date.now() - 1;
  assert.equal(court.tick(room), true);
  assert.equal(court.canSpeak(room, aud), false);
});

test('الجمهور لا يتكلم في أي مرحلة إلا بعد أن يلبّي الاستدعاء', () => {
  const { room, judge, people: [aud] } = setup('audience');
  go(room, judge, 'open_floor', { on: true });
  for (const phase of ['prep', 'opening', 'recess', 'closed']) { room.phase = phase; assert.equal(court.canSpeak(room, aud), false, phase); }
  room.phase = 'opening';
  go(room, judge, 'open_floor', { on: false });
  assert.ok(go(room, judge, 'floor', { id: aud.id, seconds: 60 }).error);
  go(room, aud, 'hand', { kind: 'speak' });
  go(room, judge, 'request', { id: room.requests[0].id, accept: true, seconds: 60 });
  assert.equal(court.canSpeak(room, aud), false, 'الاستدعاء وحده لا يكفي قبل قبوله');
  go(room, aud, 'answer_summon', { accept: true });
  assert.equal(aud.role, 'witness');
  assert.equal(court.canSpeak(room, aud), true);
});

test('الاعتراض يوقف المتكلم ووقته، والقبول أو الرفض يعيده', () => {
  const { room, judge, people: [pro, def, aud] } = setup('prosecutor', 'defense', 'audience');
  go(room, judge, 'phase', { phase: 'prosecution' });
  assert.equal(court.canSpeak(room, pro), true);
  assert.ok(go(room, aud, 'object', { kind: 'leading' }).error);
  go(room, judge, 'floor', { id: pro.id, seconds: 60 });
  assert.ok(go(room, def, 'object', { kind: 'leading' }).ok);
  assert.equal(court.canSpeak(room, pro), false);
  assert.equal(court.canSpeak(room, def), true);
  const before = room.floor.get(pro.id).endsAt;
  room.pausedAt -= 5000;
  go(room, judge, 'rule', { accept: false });
  assert.ok(room.floor.get(pro.id).endsAt >= before + 5000);
  assert.equal(court.canSpeak(room, pro), true);
  assert.ok(go(room, def, 'object', { kind: 'leading' }).error, 'مهلة بعد الرفض');
});

test('المداولة سرية', () => {
  const { room, judge, people: [jur, def] } = setup('juror', 'defense');
  go(room, judge, 'phase', { phase: 'deliberation' });
  assert.equal(court.canSpeak(room, jur), true);
  assert.equal(court.canHear(room, jur), true);
  assert.equal(court.canHear(room, def), false);
  go(room, jur, 'chat', { ch: 'bench', text: 'سر' });
  assert.equal(court.history(room, def).chat.length, 0);
  assert.equal(go(room, def, 'chat', { ch: 'bench', text: 'x' }), null);
});

test('التصويت: الأغلبية والثلثان والإجماع والتعادل', () => {
  const run = (rule, picks) => {
    const { room, judge, people } = setup(...picks.map(() => 'juror'));
    go(room, judge, 'vote_open', { kind: 'verdict', who: 'jury', rule });
    people.forEach((p, i) => go(room, p, 'ballot', { choice: picks[i] }));
    assert.equal(room.vote, null, 'يغلق عند اكتمال الأصوات');
    return room.votes[0].result;
  };
  assert.equal(run('majority', [0, 0, 1]).passed, true);
  assert.equal(run('majority', [0, 1, 2]).tie, true);
  assert.equal(run('twothirds', [0, 0, 1]).passed, true);
  assert.equal(run('twothirds', [0, 1, 1]).passed, false);
  assert.equal(run('unanimous', [0, 0, 2]).passed, true);
  assert.equal(run('unanimous', [0, 0, 1]).passed, false);
});

test('الاستدعاء والقَسَم والدليل والحكم', () => {
  const { room, judge, people: [a, d] } = setup('audience', 'defendant');
  go(room, judge, 'summon', { id: a.id, role: 'witness' });
  go(room, a, 'answer_summon', { accept: true });
  assert.equal(a.role, 'witness');
  go(room, judge, 'phase', { phase: 'witnesses' });
  go(room, judge, 'stand', { id: a.id });
  go(room, a, 'oath');
  assert.equal(a.sworn, true);
  go(room, a, 'evidence', { title: 'صورة' });
  assert.equal(court.view(room, d).evidence.length, 0, 'الدليل المعلّق لا يراه غير الرئيس وصاحبه');
  go(room, judge, 'evidence_rule', { id: room.evidence[0].id, accept: true });
  assert.equal(court.view(room, d).evidence[0].no, 1);
  go(room, judge, 'verdict', { id: d.id, decision: 'guilty', sentence: 'غسل الصحون' });
  assert.equal(room.phase, 'verdict');
  assert.equal(room.verdicts[0].label, 'إدانة');
});

test('قضية جديدة في الروم نفسه تصفّر القضية وتبقي الحاضرين', () => {
  const { room, judge, people: [law, def] } = setup('defense', 'defendant');
  go(room, judge, 'phase', { phase: 'defense' });
  go(room, law, 'evidence', { title: 'ورقة' });
  go(room, judge, 'verdict', { id: def.id, decision: 'acquitted' });
  const { code } = room;
  assert.ok(go(room, law, 'new_case', { title: 'س' }).error);
  assert.ok(go(room, judge, 'new_case', { title: 'قضية ثانية', court: 'محكمة الحارة' }).ok);
  assert.deepEqual([room.code, room.title, room.court, room.phase], [code, 'قضية ثانية', 'محكمة الحارة', 'prep']);
  assert.deepEqual([room.evidence.length, room.verdicts.length, room.floor.size, room.players.length], [0, 0, 0, 3]);
  assert.equal(law.role, 'defense');
  go(room, judge, 'new_case', { title: 'ثالثة', reset: true });
  assert.deepEqual([judge.role, law.role, def.role], ['judge', 'audience', 'audience']);
});

test('الحارس: جهاز واحد لكل حساب، والمطرود لا يعود إلا بموافقة', () => {
  const { room, judge, people: [a] } = setup('witness');
  const twin = { code: room.code, name: 'ثاني', device: dev(1) };
  assert.ok(court.joinRoom({ ...twin, look: 'x' }).waiting);
  assert.ok(Number.isInteger(room.waiting[0].look), 'صورة غير صالحة لا تصل إلى القاضي');
  assert.ok(go(room, a, 'admit', { id: room.waiting[0].id, accept: true }).error, 'الموافقة للرئيس وحده');
  go(room, judge, 'admit', { id: room.waiting[0].id, accept: false });
  assert.deepEqual([room.waiting.length, room.players.length], [0, 2]);
  go(room, judge, 'guard', { device: false });
  assert.ok(court.joinRoom(twin).player);
  go(room, judge, 'kick', { id: a.id });
  assert.ok(court.joinRoom({ code: room.code, name: 'متنكر', device: dev(1) }).waiting);
  go(room, judge, 'guard', { everyone: true });
  assert.ok(court.joinRoom({ code: room.code, name: 'جديد', device: dev(9) }).waiting);
  court.disconnect(room, room.players[1]);
  assert.ok(court.joinRoom(twin).returned, 'صاحب المقعد يعود إليه من جهازه');
});

test('الحارس: من لا يرد يصبح AFK ويترك الكلمة والتصويت، والتفقّد يعدّ الحاضرين', () => {
  const { room, judge, people: [a, b] } = setup('witness', 'juror');
  go(room, judge, 'phase', { phase: 'opening' });
  go(room, judge, 'floor', { id: a.id });
  go(room, judge, 'vote_open', { kind: 'motion', question: 'س', who: 'all' });
  a.seenAt -= 11 * 60_000;
  court.tick(room);
  assert.ok(a.check, 'يُسأل أولًا');
  assert.equal(court.canSpeak(room, a), true);
  a.check = 1;
  court.tick(room);
  assert.ok(a.afk);
  assert.deepEqual([court.canSpeak(room, a), room.floor.has(a.id), room.vote.voters.includes(a.id)], [false, false, false]);
  go(room, a, 'here');
  assert.equal(a.afk, 0);
  assert.ok(go(room, judge, 'roll').ok);
  go(room, a, 'alive', { talk: true });
  b.check = 1;
  room.out.length = 0;
  court.tick(room);
  assert.equal(room.roll, null);
  assert.ok(room.out.some((o) => o.type === 'note' && o.payload.text.includes(b.name) && !o.payload.text.includes(a.name)));
});

test('ثلاثة إنذارات تخرج صاحبها، وغياب الرئيس ينقل الرئاسة', () => {
  const { room, judge, people: [a, b] } = setup('audience', 'associate');
  for (let i = 0; i < 3; i++) go(room, judge, 'warn', { id: a.id });
  assert.equal(room.players.includes(a), false);
  court.disconnect(room, judge);
  judge.goneAt -= 100_000;
  court.tick(room);
  assert.equal(b.role, 'judge');
  assert.equal(judge.role, 'associate');
});

test('ضغط الصوت يحافظ على الموجة', () => {
  const pcm = Int16Array.from({ length: 640 }, (_, i) => Math.sin(i / 8) * 9000);
  Adpcm.encode(pcm);
  const back = Adpcm.decode(Adpcm.encode(pcm));
  let e = 0;
  back.forEach((v, i) => { e += (v * 32768 - pcm[i]) ** 2; });
  assert.ok(Math.sqrt(e / 640) < 600);
});

test('الخادم لا يمرر صوت من لا يملك الكلمة', async () => {
  await new Promise((r) => server.listen(0, r));
  const connect = () => new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${server.address().port}`);
    ws.frames = 0;
    ws.on('message', (raw, bin) => {
      if (bin) { ws.frames++; return; }
      const m = JSON.parse(raw);
      if (m.type === 'state') ws.state = m.payload;
      if (m.type === 'joined') ws.code = m.payload.code;
    });
    ws.say = (type, payload) => ws.send(JSON.stringify({ type, payload }));
    ws.on('open', () => resolve(ws));
  });
  const wait = () => new Promise((r) => setTimeout(r, 80));
  const [j, a, b] = await Promise.all([connect(), connect(), connect()]);
  j.say('create', { name: 'رئيس' });
  await wait();
  a.say('join', { code: j.code, name: 'أ', device: dev(1) });
  b.say('join', { code: j.code, name: 'ب', device: dev(2) });
  await wait();
  j.say('role', { id: a.state.me.id, role: 'witness' });
  a.say('mic', { on: true });
  await wait();
  a.send(Buffer.alloc(324));
  await wait();
  assert.equal(j.frames + b.frames, 0, 'لا تمرير إلا لمن طُلب له');
  for (const p of a.state.players) if (p.id !== a.state.me.id) a.say('relay', { to: p.id, on: true });
  await wait();
  a.send(Buffer.alloc(324));
  await wait();
  assert.deepEqual([j.frames, b.frames, a.frames], [1, 1, 0]);
  j.say('phase', { phase: 'opening' });
  await wait();
  a.send(Buffer.alloc(324));
  await wait();
  assert.deepEqual([j.frames, b.frames], [1, 1], 'لا كلمة له بعد الافتتاح');
  j.say('floor', { id: a.state.me.id });
  await wait();
  a.send(Buffer.alloc(324));
  await wait();
  assert.deepEqual([j.frames, b.frames], [2, 2]);
  // نفس الجهاز يقف على الباب حتى يقرر القاضي
  const c = await connect();
  c.say('join', { code: j.code, name: 'ثالث', device: dev(2) });
  await wait();
  assert.equal(c.code, undefined);
  assert.equal(a.state.waiting.length, 0, 'لا يرى الطلب إلا القاضي');
  assert.equal(j.state.waiting[0].why, 'نفس جهاز ب');
  j.say('admit', { id: j.state.waiting[0].id, accept: true });
  await wait();
  assert.equal(c.code, j.code);
  assert.equal(j.state.players.length, 4);
  const e = await connect();
  e.say('join', { code: j.code, name: 'رابع', device: dev(2) });
  await wait();
  e.terminate();
  await wait();
  assert.equal(j.state.waiting.length, 0, 'من انصرف يختفي طلبه');
  wss.clients.forEach((c) => c.terminate());
  await new Promise((r) => server.close(r));
});
