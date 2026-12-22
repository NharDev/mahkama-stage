'use strict';
/** التحديث وإعادة التشغيل والأدمن والموعد، بخوادم حقيقية في عمليات منفصلة. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { WebSocket } = require('ws');

const ROOT = path.join(__dirname, '..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ADMIN = 'test-admin-key';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await wait(60); } throw new Error('لم يحدث المتوقع: ' + f); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const procs = [];
async function serve(file, port, env = {}) {
  const p = spawn(process.execPath, [path.join(ROOT, file)], { env: { ...process.env, PORT: port, ADMIN_HASH: sha(ADMIN), HANDOFF_KEY: '', SNAP: '', ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
  procs.push(p);
  await until(() => fetch(`http://localhost:${port}/healthz`).then((r) => r.ok).catch(() => false));
  return p;
}
function client(port, first) {
  const c = { msgs: [], closed: 0 };
  const ws = new WebSocket(`ws://localhost:${port}`);
  c.say = (type, payload = {}) => ws.send(JSON.stringify({ type, payload }));
  c.last = (type) => c.msgs.findLast((m) => m.type === type)?.payload;
  ws.on('message', (raw, bin) => { if (!bin) { const m = JSON.parse(raw); c.msgs.push(m); if (m.type === 'state') c.S = m.payload; } });
  ws.on('close', (code) => { c.closed = code; });
  ws.on('error', () => {});
  ws.on('open', () => c.say(...first));
  return c;
}
const dev = (n) => String(n).padStart(32, '0');
const me = (c) => c.S.players.find((p) => p.id === c.S.me.id);
// على ويندوز لا يموت الابن مع أبيه
const kill = (p) => (process.platform === 'win32' ? spawnSync('taskkill', ['/pid', p.pid, '/T', '/F']) : p.kill());
test.after(() => procs.forEach(kill));

async function session(port) {
  const j = client(port, ['create', { name: 'القاضي', title: 'قضية حية', device: dev(1) }]);
  await until(() => j.S);
  const w = client(port, ['join', { code: j.S.code, name: 'شاهد', key: j.S.keys.witness, device: dev(2), pic: PNG, color: '#ff0000', frame: 'gold' }]);
  await until(() => w.S);
  j.say('phase', { phase: 'witnesses' });
  j.say('floor', { id: w.S.me.id, seconds: 600 });
  w.say('evidence', { title: 'صورة', image: PNG });
  w.say('chat', { text: 'مرحبا' });
  j.say('vote_open', { kind: 'motion', question: 'س؟', who: 'all', seconds: 600 });
  await until(() => w.S.vote && w.S.me.speak);
  w.say('ballot', { choice: 0 });
  await until(() => w.S.me.ballot === 0);
  return { j, w };
}
async function resumed(port, j, w) {
  const back = (c, n) => client(port, ['join', { ...c.last('joined'), device: dev(n) }]);
  const j2 = back(j, 1);
  const w2 = back(w, 2);
  await until(() => j2.S && w2.S && j2.S.players.every((p) => p.on));
  assert.deepEqual([me(j2).role, me(w2).role, w2.S.phase, w2.S.title], ['judge', 'witness', 'witnesses', 'قضية حية']);
  assert.ok(w2.S.me.speak, 'الكلمة ما زالت له');
  assert.equal(w2.S.me.ballot, 0);
  assert.equal(w2.last('history').chat[0].text, 'مرحبا');
  assert.equal(me(w2).tid, me(w).tid);
  const e = w2.S.evidence[0];
  assert.equal((await fetch(`http://localhost:${port}/e/${w2.S.code}/${e.id}`)).status, 200);
  assert.equal((await fetch(`http://localhost:${port}${me(w2).pic}`)).status, 200);
  return { j: j2, w: w2 };
}

test('نشر نسخة جديدة: المحكمة تنتقل كاملة ومن يصل مبكرًا ينتظرها', async () => {
  const env = { HANDOFF_KEY: 'k'.repeat(32), RENDER_EXTERNAL_URL: 'http://localhost:7892' };
  await serve('server.js', 7891, env);
  // النسخة الجديدة ترى القديمة وقت الإقلاع لأن الرابط العام ما زال عندها
  const front = require('http').createServer((q, s) => fetch(`http://localhost:7891${q.url}`).then((r) => r.text()).then((t) => s.end(t)));
  await new Promise((r) => front.listen(7892, r));
  const { j, w } = await session(7891);
  const newer = spawn(process.execPath, ['-e', `
    const http=require('http');const L=http.Server.prototype.listen;process.env.PORT=7893;
    const m=require('./src/move');const {server}=require('./server');L.call(server,7893,()=>m.listen());`], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
  procs.push(newer);
  await until(() => fetch('http://localhost:7893/healthz').then((r) => r.ok).catch(() => false));
  await wait(600);
  const early = client(7893, ['join', { ...w.last('joined'), device: dev(2) }]);
  await until(() => early.last('note'));
  assert.equal(early.S, undefined);
  // الآن يتحول الرابط العام إلى النسخة الجديدة
  await new Promise((r) => { front.close(r); front.closeAllConnections(); });
  const proxy = require('http').createServer((q, s) => { const o = require('http').request({ port: 7893, path: q.url, method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); }); q.pipe(o); });
  await new Promise((r) => proxy.listen(7892, r));
  const bad = await fetch('http://localhost:7892/_handoff', { method: 'POST', body: 'x', headers: { 'x-at': String(Date.now()), 'x-from': 'a', 'x-sig': 'f'.repeat(64) } });
  assert.equal(bad.status, 403, 'بلا توقيع صحيح لا يُقبل شيء');
  await until(() => j.closed === 4001 && w.closed === 4001);
  await until(() => early.S);
  await resumed(7893, j, w);
  proxy.close();
  proxy.closeAllConnections();
});

test('إعادة التشغيل من لوحة الأدمن وحده: المحكمة تعود', async () => {
  const snap = path.join(os.tmpdir(), `mahkama-test-${process.pid}.bin`);
  const p = await serve('run.js', 7894, { SNAP: snap });
  const first = await session(7894);
  const bad = client(7894, ['admin', { key: 'x' }]);
  await until(() => bad.last('admin'));
  assert.equal(bad.last('admin').ok, false);
  bad.say('admin_do', { op: 'restart' });
  bad.say('admin_list');
  const a = client(7894, ['admin', { key: ADMIN }]);
  await until(() => a.last('admin'));
  assert.equal(bad.last('admin_list'), undefined);
  const t0 = Date.now();
  a.say('admin_do', { op: 'restart' });
  await until(() => first.j.closed === 4001);
  await wait(300);
  await until(() => fetch('http://localhost:7894/healthz').then((r) => r.ok).catch(() => false));
  const down = Date.now() - t0;
  await resumed(7894, first.j, first.w);
  assert.ok(down < 5000, `استغرق ${down}`);
  kill(p);
  fs.rmSync(snap, { force: true });
});

test('الأدمن يغيّر الاسم والشكل عند الجميع، والموعد لا يفتحه إلا القاضي', async () => {
  await serve('server.js', 7895);
  const { j, w } = await session(7895);
  const a = client(7895, ['admin', { key: ADMIN }]);
  await until(() => a.last('admin'));
  const id = w.S.me.id;
  a.say('admin_do', { op: 'edit', code: j.S.code, id, name: 'اسم جديد', title: 'النجم', color: '#00ff00', frame: 'fire', look: 3, pic: null, lock: true });
  await until(() => j.S.players.some((p) => p.name === 'اسم جديد' && p.title === 'النجم' && p.color === '#00ff00' && p.frame === 'fire' && !p.pic));
  assert.equal(w.last('identity').name, 'اسم جديد', 'يصل إلى جهازه ليحفظه');
  assert.equal(j.last('history').chat[0].name, 'اسم جديد');
  w.say('style', { color: '#123456' });
  await until(() => w.last('fail'));
  assert.equal(me(j).color, '');
  a.say('admin_do', { op: 'edit', code: j.S.code, id, name: 'القاضي' });
  await until(() => a.last('fail'));

  const host = 'secret';
  const later = (at) => Buffer.from(JSON.stringify(['قضية بكرا', 'تهمة', 'آدم', Math.round(at / 1000), sha(host).slice(0, 16)])).toString('base64url');
  const soon = later(Date.now() + 5000);
  const guest = client(7895, ['join', { later: soon, name: 'ضيف', device: dev(5) }]);
  await until(() => guest.last('fail'));
  const judge = client(7895, ['join', { later: soon, host, name: 'آدم', device: dev(6) }]);
  await until(() => judge.S);
  assert.deepEqual([me(judge).role, judge.S.title, judge.S.charge], ['judge', 'قضية بكرا', 'تهمة']);
  guest.say('join', { later: soon, name: 'ضيف', device: dev(5) });
  await until(() => guest.S);
  assert.deepEqual([guest.S.code, me(guest).role], [judge.S.code, 'audience']);
  const lateOne = client(7895, ['join', { later: later(Date.now() - 11 * 60_000), name: 'أول واصل', device: dev(7) }]);
  await until(() => lateOne.S);
  assert.equal(me(lateOne).role, 'judge', 'تأخر القاضي عشر دقائق');
  assert.match(await fetch(`http://localhost:7895/c/${soon}`).then((r) => r.text()), /og:title" content="قضية بكرا"/);
});
