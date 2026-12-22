'use strict';
/** يشغّل الخادم ويعيده إن توقف. الخادم يحفظ المحاكم في SNAP ويسترجعها عند عودته، فإعادة التشغيل لا تنهي أي جلسة. */
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

const env = { ...process.env, SNAP: process.env.SNAP || path.join(os.tmpdir(), `mahkama-${process.env.PORT || 7870}.bin`) };
let child;
let stopping = false;
(function start() {
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'inherit', env });
  child.on('exit', (code) => (stopping ? process.exit(code || 0) : setTimeout(start, code ? 1000 : 50)));
})();
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stopping = true; child.kill(sig); });
