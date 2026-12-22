'use strict';
/** خادم المحكمة العليا: ملفات الواجهة + WebSocket للحالة وللصوت. المنفذ 7870 أو PORT. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const court = require('./src/court');

const gzip = require('util').promisify(zlib.gzip);

const PORT = Number(process.env.PORT || 7870);
const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm'
};
const { ROLES, PHASES, OBJECTIONS, HANDS, DECISIONS } = court;
const CATALOG = `window.CATALOG=${JSON.stringify({ ROLES, PHASES, OBJECTIONS, HANDS, DECISIONS })};`;

function send(res, status, type, body, extra) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-cache', ...extra });
  res.end(body);
}
function origin(req) {
  const host = /^[\w.-]+(:\d+)?$/.test(req.headers.host || '') ? req.headers.host : 'localhost';
  return `${/^(localhost|127\.)/.test(host) ? 'http' : 'https'}://${host}`;
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, TYPES['.txt'], 'Method Not Allowed');
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { return send(res, 400, TYPES['.txt'], 'Bad Request'); }
  if (url === '/healthz') return send(res, 200, TYPES['.json'], JSON.stringify({ ok: true, courts: court.rooms.size }));
  if (url === '/js/catalog.js') return send(res, 200, TYPES['.js'], CATALOG);
  if (url === '/robots.txt') return send(res, 200, TYPES['.txt'], `User-agent: *\nDisallow: /s/\nDisallow: /e/\nSitemap: ${origin(req)}/sitemap.xml\n`);
  if (url === '/sitemap.xml') return send(res, 200, TYPES['.xml'], `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin(req)}/</loc></url></urlset>`);

  const ev = /^\/e\/([A-Z0-9]{5})\/([a-f0-9]{16})$/.exec(url);
  if (ev) {
    const room = court.rooms.get(ev[1]);
    const item = room && room.evidence.find((e) => e.id === ev[2] && e.image);
    if (!item) return send(res, 404, TYPES['.txt'], 'غير موجود');
    return send(res, 200, item.image.type, item.image.data, { 'Cache-Control': 'private, max-age=3600' });
  }

  const file = url === '/' || /^\/s\/[A-Za-z0-9]{1,8}\/?$/.test(url) ? path.join(PUBLIC, 'index.html') : path.join(PUBLIC, url);
  if (url.includes('\0') || !file.startsWith(PUBLIC + path.sep)) return send(res, 404, TYPES['.txt'], 'غير موجود');
  serveFile(req, res, file, url.startsWith('/vendor/') ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {});
});

/** الضغط مرة واحدة لكل ملف وخارج الخيط الرئيسي: ضغط ملف كبير مع كل طلب كان سيوقف الصوت عن كل القاعات. */
const packed = new Map(); // الملف -> { mtime, body: وعد }
async function serveFile(req, res, file, extra) {
  try {
    const { mtimeMs } = await fs.promises.stat(file);
    const ext = path.extname(file);
    const type = TYPES[ext] || 'application/octet-stream';
    if (ext === '.gz' || ext === '.png' || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return send(res, 200, type, await fs.promises.readFile(file), extra);
    let p = packed.get(file);
    if (!p || p.mtime !== mtimeMs) packed.set(file, p = { mtime: mtimeMs, body: fs.promises.readFile(file).then(gzip) });
    send(res, 200, type, await p.body, { ...extra, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
  } catch {
    packed.delete(file);
    send(res, 404, TYPES['.txt'], 'غير موجود');
  }
}

// ------------------------------------------------------------------ الاتصالات

const sockets = new Map(); // code -> Map(playerId -> ws)
const door = new Map(); // رقم طلب الدخول -> ws ينتظر موافقة القاضي
const socketsOf = (room) => sockets.get(room.code) || new Map();
const tell = (ws, type, payload) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, payload })); };

/** يرسل ما تجمّع من أحداث، ثم الحالة الجديدة لكل شخص بما يحق له أن يراه. */
function flush(room, stateChanged) {
  const map = socketsOf(room);
  for (const { type, payload, only } of room.out.splice(0)) {
    if (type === '_door') {
      const ws = door.get(payload.id);
      door.delete(payload.id);
      if (ws) ws.waiting = null;
      if (!payload.player) tell(ws, 'refused', { text: payload.text });
      else if (ws && ws.readyState === 1) attach(ws, room, payload.player);
      else court.leave(room, payload.player);
      continue;
    }
    if (typeof only === 'string') {
      const ws = map.get(only);
      tell(ws, type, payload);
      if (type === 'kicked' && ws) { map.delete(only); ws.room = ws.player = null; }
    } else {
      for (const ws of map.values()) if (!only || only(ws.player)) tell(ws, type, payload);
    }
  }
  if (stateChanged) for (const ws of map.values()) tell(ws, 'state', court.view(room, ws.player));
}

function attach(ws, room, player) {
  if (!sockets.has(room.code)) sockets.set(room.code, new Map());
  const map = sockets.get(room.code);
  ws.relay = new Set();
  for (const [id, other] of map) if (id !== player.id) { other.relay.delete(player.id); tell(other, 'peer_reset', { id: player.id }); }
  const old = map.get(player.id);
  if (old && old !== ws) { old.room = old.player = null; tell(old, 'replaced', {}); old.close(4000); }
  map.set(player.id, ws);
  ws.room = room;
  ws.player = player;
  tell(ws, 'joined', { code: room.code, token: player.token });
  room.out = room.out.filter((o) => o.type !== 'log'); // السجل كله يصله في history
  tell(ws, 'history', court.history(room, player));
  for (const [id, other] of map) if (id !== player.id) tell(other, 'log', room.log.at(-1));
  flush(room, true);
}
function leaveDoor(ws) {
  if (!ws.waiting) return;
  const { room, id } = ws.waiting;
  ws.waiting = null;
  door.delete(id);
  court.cancelWait(room, id);
  flush(room, true);
}
function detach(ws) {
  const { room, player } = ws;
  ws.room = ws.player = null;
  if (!room) return null;
  const map = socketsOf(room);
  if (map.get(player.id) !== ws) return null;
  map.delete(player.id);
  if (!map.size) sockets.delete(room.code);
  return { room, player };
}

/** دلو رموز: يسمح بدفعة ثم معدل ثابت. */
function bucket(size, rate) {
  let tokens = size;
  let at = Date.now();
  return () => {
    const t = Date.now();
    tokens = Math.min(size, tokens + ((t - at) / 1000) * rate);
    at = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

/** مقطع صوت: يمر فقط إذا كان للمتكلم حق الكلام الآن، وفي المداولة لا يصل إلا لهيئة المحكمة. */
function relayVoice(ws, data) {
  const { room, player } = ws;
  if (!room || !player.mic || data.length < 5 || data.length > 420 || !court.canSpeak(room, player)) return;
  const frame = Buffer.allocUnsafe(data.length + 2);
  frame.writeUInt16LE(player.num & 0xffff, 0);
  data.copy(frame, 2);
  for (const other of socketsOf(room).values()) {
    if (other !== ws && ws.relay.has(other.player.id) && other.readyState === 1 && other.bufferedAmount < 48_000 && court.canHear(room, other.player)) other.send(frame);
  }
}

function onMessage(ws, raw) {
  const msg = JSON.parse(raw.toString());
  if (!msg || typeof msg.type !== 'string') return;
  const d = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
  if (msg.type === 'beat') return tell(ws, 'beat', {});
  if (msg.type === 'cancel_wait') return leaveDoor(ws);
  if (msg.type === 'create' || msg.type === 'join') {
    leaveDoor(ws);
    const r = msg.type === 'create' ? court.createRoom(d) : court.joinRoom(d);
    if (r.error) return tell(ws, 'fail', { text: r.error, code: r.code });
    if (ws.room) { const at = detach(ws); if (at && at.player !== r.player) { court.leave(at.room, at.player); flush(at.room, true); } }
    if (r.waiting) {
      ws.waiting = { room: r.room, id: r.waiting };
      door.set(r.waiting, ws);
      tell(ws, 'waiting', { code: r.room.code, court: r.room.court });
      return flush(r.room, true);
    }
    return attach(ws, r.room, r.player);
  }
  const { room, player } = ws;
  if (!room) return;
  if (msg.type === 'leave') {
    detach(ws);
    court.leave(room, player);
    return flush(room, true);
  }
  // تعارف جهازين لاتصال الصوت المباشر: نمرر الرسالة كما هي داخل القاعة نفسها فقط
  if (msg.type === 'rtc') return tell(socketsOf(room).get(d.to), 'rtc', { from: player.id, data: d.data && typeof d.data === 'object' ? d.data : {} });
  if (msg.type === 'relay') { if (d.on === true && socketsOf(room).has(d.to)) ws.relay.add(d.to); else ws.relay.delete(d.to); return; }
  const r = court.act(room, player, msg.type, d);
  if (r && r.error) tell(ws, 'fail', { text: r.error });
  flush(room, !!(r && r.ok));
}

const wss = new WebSocketServer({ server, maxPayload: 700 * 1024 });
wss.on('connection', (ws) => {
  if (wss.clients.size > 1500) return ws.close(1013);
  ws.pongAt = ws.pingAt = Date.now();
  ws.waiting = null;
  ws.room = ws.player = null;
  ws.relay = new Set();
  const rtcOk = bucket(600, 60);
  const textOk = bucket(30, 6);
  const voiceOk = bucket(60, 30);
  ws.on('error', () => ws.terminate());
  ws.on('pong', () => {
    ws.pongAt = Date.now();
    const rtt = ws.pongAt - ws.pingAt;
    setNet(ws, rtt < 180 ? 0 : rtt < 450 ? 1 : 2);
  });
  ws.on('message', (raw, isBinary) => {
    try {
      if (isBinary) { if (voiceOk()) relayVoice(ws, raw); return; }
      if (!(/^\{"type":"(rtc|relay)"/.test(raw.toString('utf8', 0, 20)) ? raw.length < 16_000 && rtcOk() : textOk())) return;
      onMessage(ws, raw);
    } catch (e) {
      if (!(e instanceof SyntaxError)) console.error('WS', e);
    }
  });
  ws.on('close', () => {
    leaveDoor(ws);
    const at = detach(ws);
    if (!at) return;
    court.disconnect(at.room, at.player);
    flush(at.room, true);
  });
});

/** جودة اتصال الشخص كما يراها الخادم: 0 جيدة، 1 متوسطة، 2 ضعيفة. */
function setNet(ws, net) {
  if (!ws.player || ws.player.net === net) return;
  ws.player.net = net;
  flush(ws.room, true);
}

const timers = [
  setInterval(() => { for (const room of court.rooms.values()) { const c = court.tick(room); if (c || room.out.length) flush(room, c); } }, 1000),
  // نبض كل 8 ثوانٍ: من لا يرد 24 ثانية يُعد أوفلاين فعلًا، ولو بقي اتصاله مفتوحًا شكليًا
  setInterval(() => wss.clients.forEach((ws) => {
    const quiet = Date.now() - ws.pongAt;
    if (quiet > 24_000) return ws.terminate();
    if (quiet > 12_000) setNet(ws, 2);
    ws.pingAt = Date.now();
    ws.ping();
  }), 8000),
  setInterval(court.sweep, 5 * 60_000)
];
server.on('close', () => timers.forEach(clearInterval));

if (require.main === module) server.listen(PORT, () => console.log(`المحكمة العليا تعمل على http://localhost:${PORT}`));
module.exports = { server, wss };
