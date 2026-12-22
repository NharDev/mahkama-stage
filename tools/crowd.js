'use strict';
/**
 * حضور تجريبي لاختبار الجلسة وحدك:  node tools/crowd.js ABCDE [http://localhost:7870]
 * يدخلون كجمهور ويطلب كل واحد دورًا، ويقبلون الاستدعاء ويؤدون اليمين ويصوّتون عشوائيًا.
 */
const { WebSocket } = require('ws');
const [code, base = 'http://localhost:7870'] = process.argv.slice(2);
if (!code) { console.log('اكتب رمز الجلسة بعد الأمر.'); process.exit(1); }
const people = [
  ['سامي', 'prosecutor'], ['ليان', 'defense'], ['كرم', 'defendant'], ['أبو يزن', 'plaintiff'], ['نور', 'witness'], ['هادي', 'witness'],
  ['رنا', 'juror'], ['مجد', 'juror'], ['تالا', 'juror'], ['يوسف', 'associate'], ['جود', 'clerk'], ['عمر', 'bailiff'], ['ديما', 'audience'], ['آدم س', 'audience'], ['ملك', 'audience']
];
people.forEach(([name, role], i) => setTimeout(() => {
  const ws = new WebSocket(base.replace(/^http/, 'ws'));
  const say = (type, payload = {}) => ws.send(JSON.stringify({ type, payload }));
  let voted = null;
  let asked = false;
  ws.on('open', () => say('join', { device: require('crypto').randomBytes(16).toString('hex'), code, name, look: (i * 7919 + 1234) % 8400 }));
  ws.on('message', (raw, bin) => {
    if (bin) return;
    const { type, payload: s } = JSON.parse(raw);
    if (type === 'fail') console.log(name, s.text);
    if (type === 'fx' && s.kind === 'oath') say('oath');
    if (type !== 'state') return;
    if (!asked && role !== 'audience') { asked = true; say('hand', { kind: 'role', role }); }
    if (s.me.summon) say('answer_summon', { accept: true });
    if (s.me.canVote && s.vote.id !== voted) { voted = s.vote.id; setTimeout(() => say('ballot', { choice: Math.random() < 0.65 ? 0 : 1 }), 1500 + Math.random() * 4000); }
  });
}, i * 120));
