'use strict';
/** خادم المحكمة العليا: ملفات الواجهة + WebSocket للحالة وللصوت. المنفذ 7870 أو PORT. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const court = require('./src/court');

const PORT = Number(process.env.PORT || 7870);
const PUBLIC = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.json': 'application/json'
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
  fs.readFile(file, (e, data) => {
    if (e) return send(res, 404, TYPES['.txt'], 'غير موجود');
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return send(res, 200, type, data);
    send(res, 200, type, zlib.gzipSync(data), { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
  });
});

// ------------------------------------------------------------------ الاتصالات

const sockets = new Map(); // code -> Map(playerId -> ws)
const socketsOf = (room) => sockets.get(room.code) || new Map();
const tell = (ws, type, payload) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, payload })); };

/** يرسل ما تجمّع من أحداث، ثم الحالة الجديدة لكل شخص بما يحق له أن يراه. */
function flush(room, stateChanged) {
  const map = socketsOf(room);
  for (const { type, payload, only } of room.out.splice(0)) {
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
    if (other !== ws && other.readyState === 1 && other.bufferedAmount < 48_000 && court.canHear(room, other.player)) other.send(frame);
  }
}

function onMessage(ws, raw) {
  const msg = JSON.parse(raw.toString());
  if (!msg || typeof msg.type !== 'string') return;
  const d = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
  if (msg.type === 'create' || msg.type === 'join') {
    const r = msg.type === 'create' ? court.createRoom(d) : court.joinRoom(d);
    if (r.error) return tell(ws, 'fail', { text: r.error, code: r.code });
    if (ws.room) { const at = detach(ws); if (at && at.player !== r.player) { court.leave(at.room, at.player); flush(at.room, true); } }
    return attach(ws, r.room, r.player);
  }
  const { room, player } = ws;
  if (!room) return;
  if (msg.type === 'leave') {
    detach(ws);
    court.leave(room, player);
    return flush(room, true);
  }
  const r = court.act(room, player, msg.type, d);
  if (r && r.error) tell(ws, 'fail', { text: r.error });
  flush(room, !!(r && r.ok));
}

const wss = new WebSocketServer({ server, maxPayload: 700 * 1024 });
wss.on('connection', (ws) => {
  if (wss.clients.size > 1500) return ws.close(1013);
  ws.alive = true;
  ws.room = ws.player = null;
  const textOk = bucket(30, 6);
  const voiceOk = bucket(60, 30);
  ws.on('error', () => ws.terminate());
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw, isBinary) => {
    try {
      if (isBinary) { if (voiceOk()) relayVoice(ws, raw); return; }
      if (!textOk()) return;
      onMessage(ws, raw);
    } catch (e) {
      if (!(e instanceof SyntaxError)) console.error('WS', e);
    }
  });
  ws.on('close', () => {
    const at = detach(ws);
    if (!at) return;
    court.disconnect(at.room, at.player);
    flush(at.room, true);
  });
});

const timers = [
  setInterval(() => { for (const room of court.rooms.values()) { const c = court.tick(room); if (c || room.out.length) flush(room, c); } }, 1000),
  setInterval(() => wss.clients.forEach((ws) => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 25_000),
  setInterval(court.sweep, 5 * 60_000)
];
server.on('close', () => timers.forEach(clearInterval));

if (require.main === module) server.listen(PORT, () => console.log(`المحكمة العليا تعمل على http://localhost:${PORT}`));
module.exports = { server, wss };
