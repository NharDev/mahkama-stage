/* global Adpcm, Prefs */
/**
 * صوت القاعة. الأساس WebRTC: كل متكلم يرسل مباشرة إلى كل مستمع (Opus).
 * إذا منعت شبكة أحدهم الاتصال المباشر، يمر صوته إليه عبر الخادم.
 */
const Voice = (() => {
  const RTC = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  const relayOnly = /[?&]relay\b/.test(location.search) || !Prefs.sound.direct;
  const volumes = new Map(); // المتكلم -> صوته عندي من 0 إلى 100
  const nums = new Map(); // رقم الشخص -> معرّفه
  const sends = new Map(); // المستمع -> { pc, sid, sender, timer, relay, early }
  const gets = new Map(); // المتكلم -> { pc, sid, audio, early }
  const heard = new Map(); // رقم الشخص -> آخر لحظة سُمع فيها عبر الخادم
  let play = null; // { ctx, node } للطريق الاحتياطي
  let mic = null; // { ctx, stream, track }
  let room = null;
  let hold = 0;
  let blocked = false;
  const api = { onframe: null, onlevel: null, signal: null, relay: null, get on() { return !!mic; } };

  // ---------------------------------------------------------------- الاستماع

  /** يجب أن تُستدعى من ضغطة، وإلا أبقى المتصفح الصوت متوقفًا. */
  api.unlock = async () => {
    blocked = false;
    api.preload();
    for (const g of gets.values()) playAudio(g.audio);
    if (!window.AudioWorkletNode) return;
    if (!play) {
      const ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'balanced' });
      play = { ctx, node: null };
      await ctx.audioWorklet.addModule('/js/worklets.js');
      play.node = new AudioWorkletNode(ctx, 'playback', { numberOfInputs: 0, outputChannelCount: [1] });
      play.node.connect(ctx.destination);
      setOut();
    }
    if (play.ctx.state === 'suspended') play.ctx.resume();
  };
  api.locked = () => blocked || !play || play.ctx.state !== 'running';
  const playAudio = (a) => a.play().catch((e) => { if (e.name === 'NotAllowedError') blocked = true; });

  api.receive = (buffer) => {
    const bytes = new Uint8Array(buffer);
    const num = bytes[0] | (bytes[1] << 8);
    if (play && play.node) {
      const pcm = Adpcm.decode(bytes.slice(2));
      let sum = 0;
      for (let i = 0; i < pcm.length; i += 4) sum += pcm[i] * pcm[i];
      if (Math.sqrt(sum / (pcm.length / 4)) > 0.004) heard.set(num, performance.now());
      const vol = volumeOf(nums.get(num));
      if (vol !== 1) for (let i = 0; i < pcm.length; i++) pcm[i] *= vol;
      play.node.port.postMessage({ id: num, pcm }, [pcm.buffer]);
    }
  };
  api.speaking = (num, id) => {
    if (performance.now() - (heard.get(num) || -1e9) < 350) return true;
    const g = gets.get(id);
    if (!g || g.audio.muted) return false;
    const src = g.pc.getReceivers()[0]?.getSynchronizationSources?.()[0];
    return !!src && src.audioLevel > 0.012 && performance.timeOrigin + performance.now() - src.timestamp < 1500;
  };

  // ---------------------------------------------------------------- الاتصال المباشر

  function closeSend(id) {
    const s = sends.get(id);
    if (!s) return;
    sends.delete(id);
    clearTimeout(s.timer);
    s.pc.close();
    if (s.relay) api.relay(id, false);
  }
  function closeGet(id) {
    const g = gets.get(id);
    if (!g) return;
    gets.delete(id);
    g.pc.close();
    g.audio.srcObject = null;
    g.audio.remove();
  }
  function setRelay(id, s, on) {
    if (s.relay === on || sends.get(id) !== s) return;
    s.relay = on;
    api.relay(id, on);
  }
  const canHear = (p) => room.phase !== 'deliberation' || ['judge', 'associate', 'juror'].includes(p.role);

  async function openSend(id, retry = 0) {
    const pc = new RTCPeerConnection(RTC);
    const s = { pc, sid: Math.random().toString(36).slice(2), relay: false, early: [], timer: 0 };
    sends.set(id, s);
    if (relayOnly) return setRelay(id, s, true);
    s.timer = setTimeout(() => setRelay(id, s, true), 4000);
    const tr = pc.addTransceiver(mic.track, { direction: 'sendonly', streams: [mic.out], sendEncodings: [{ maxBitrate: 64_000, priority: 'high', networkPriority: 'high' }] });
    s.sender = tr.sender;
    // RED يرسل كل مقطع مرتين، فإذا ضاعت حزمة في الشبكة لا يضيع معها حرف
    const codecs = RTCRtpSender.getCapabilities?.('audio')?.codecs;
    const red = codecs?.filter((c) => c.mimeType === 'audio/red') || [];
    if (red.length && tr.setCodecPreferences) try { tr.setCodecPreferences([...red, ...codecs.filter((c) => !red.includes(c))]); } catch { /* يبقى Opus وحده */ }
    applySend(id, s);
    pc.onicecandidate = (e) => { if (e.candidate) api.signal(id, { sid: s.sid, side: 'get', candidate: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (sends.get(id) !== s) return;
      if (pc.connectionState === 'connected') { clearTimeout(s.timer); setRelay(id, s, false); }
      if (pc.connectionState === 'disconnected') s.timer = setTimeout(() => setRelay(id, s, true), 1500);
      if (pc.connectionState === 'failed') {
        setRelay(id, s, true);
        // محاولة ثانية وثالثة في الخلفية بينما الصوت يمر عبر الخادم
        if (retry < 2) setTimeout(() => { if (sends.get(id) === s && mic) { closeSend(id); openSend(id, retry + 1).catch(() => {}); } }, 5000);
      }
    };
    await pc.setLocalDescription(await pc.createOffer());
    api.signal(id, { sid: s.sid, side: 'get', description: pc.localDescription });
  }
  /** في المداولة السرية لا يُرسل الصوت أصلًا إلى من هو خارج الهيئة. */
  function applySend(id, s) {
    const p = room && room.players.find((x) => x.id === id);
    const track = p && canHear(p) ? mic.track : null;
    if (s.sender && s.sender.track !== track) s.sender.replaceTrack(track).catch(() => {});
  }

  async function addIce(x, candidate) {
    if (x.pc.remoteDescription) await x.pc.addIceCandidate(candidate); else x.early.push(candidate);
  }
  async function flushIce(x) { for (const c of x.early.splice(0)) await x.pc.addIceCandidate(c); }

  api.onsignal = async ({ from, data }) => {
    try {
      if (data.side === 'send') {
        const s = sends.get(from);
        if (!s || s.sid !== data.sid) return;
        if (data.description) { await s.pc.setRemoteDescription(data.description); await flushIce(s); } else await addIce(s, data.candidate);
        return;
      }
      if (relayOnly) return; // لا نرد على الاتصال المباشر، فيحوّل الطرف الآخر صوته إلى الخادم
      if (data.description) {
        closeGet(from);
        const pc = new RTCPeerConnection(RTC);
        const audio = document.createElement('audio');
        audio.autoplay = true;
        document.body.append(audio);
        const g = { pc, sid: data.sid, audio, early: [] };
        gets.set(from, g);
        sink(audio);
        applyGet(from, g);
        pc.ontrack = (e) => {
          // مخزن 120 مللي ثانية يمتص تأخر الحزم بدل أن يقطع الكلام
          if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 120; audio.srcObject = new MediaStream([e.track]); playAudio(audio); };
        pc.onicecandidate = (e) => { if (e.candidate) api.signal(from, { sid: g.sid, side: 'send', candidate: e.candidate }); };
        await pc.setRemoteDescription(data.description);
        await flushIce(g);
        await pc.setLocalDescription(await pc.createAnswer());
        api.signal(from, { sid: g.sid, side: 'send', description: pc.localDescription });
      } else {
        const g = gets.get(from);
        if (g && g.sid === data.sid) await addIce(g, data.candidate);
      }
    } catch (e) { console.warn('voice', e); }
  };
  /** المستمع نفسه يسكت من لا يملك الكلمة، فلا يعتمد الكتم على جهاز المتكلم. */
  function applyGet(id, g) {
    const p = room && room.players.find((x) => x.id === id);
    g.audio.muted = !(p && p.speak && room.me.hear);
    g.audio.volume = volumeOf(id);
  }
  const volumeOf = (id) => (Prefs.sound.volume / 100) * ((volumes.get(id) ?? 100) / 100);
  api.volume = (id) => volumes.get(id) ?? 100;
  api.setVolume = (id, vol) => { volumes.set(id, vol); if (gets.has(id)) applyGet(id, gets.get(id)); };

  /** مع كل حالة جديدة: من يتكلم، ومن يجب أن يكون متصلًا بمن. */
  api.sync = (state) => {
    room = state;
    for (const p of state.players) nums.set(p.num, p.id);
    // من انقطع عن الخادم قد يبقى صوته المباشر موصولًا، فلا نغلقه ما دام مقعده محفوظًا
    const seats = new Map(state.players.map((p) => [p.id, p]));
    const here = new Map(state.players.filter((p) => p.on && p.id !== state.me.id).map((p) => [p.id, p]));
    for (const [id, g] of [...gets]) { const p = seats.get(id); if (p && (p.mic || !p.on)) applyGet(id, g); else closeGet(id); }
    for (const id of [...sends.keys()]) if (!mic || !seats.has(id)) closeSend(id);
    if (!mic) return;
    mic.track.enabled = state.me.speak;
    if (!state.players.some((p) => p.id === state.me.id && p.mic)) return;
    for (const id of here.keys()) {
      const s = sends.get(id);
      if (s) applySend(id, s); else openSend(id).catch((e) => console.warn('voice', e));
    }
  };
  /** شخص أعاد فتح صفحته: اتصالاته القديمة ماتت. */
  api.reset = (id) => { closeSend(id); closeGet(id); };
  /** اتصال جديد بالخادم: نخبره من جديد بمن يحتاج صوتنا عبره. */
  api.rejoin = () => { for (const [id, s] of sends) if (s.relay) api.relay(id, true); };
  api.route = (id) => (gets.get(id)?.pc.connectionState === 'connected' ? 'صوته يصلك باتصال مباشر.' : performance.now() - (heard.get([...nums].find(([, x]) => x === id)?.[0]) || -1e9) < 60_000 ? 'صوته يصلك عبر الخادم لأن شبكة أحدكما تمنع الاتصال المباشر، وقد يتأخر.' : '');
  api.stats = () => ({ engine: mic && mic.engine, sends: [...sends.values()].map((s) => [s.pc.connectionState, s.relay]), gets: [...gets.values()].map((g) => [g.pc.connectionState, g.audio.muted]) });

  // ---------------------------------------------------------------- المايك
  // العزل الذكي: المايك ← DeepFilterNet3 ← WebRTC. غيره: مسار المتصفح كما هو، بلا أي معالجة منا.
  // جُرّبت بوابة هدوء وضاغط ومعادل صوت هنا فقصّت الحروف، فلا تُعدها بلا قياس.

  const DFN = '/vendor/dfn-0.2.0/';
  let brain = null; // وعد بمكتبة العزل بعد تنزيلها (نحو 11 ميغابايت، مرة واحدة ثم من ذاكرة المتصفح)
  let brainReady = false;
  let tooSlow = false;
  api.preload = () => {
    if (Prefs.sound.noise !== 'pro' || tooSlow || !window.AudioWorkletNode) return null;
    brain = brain || Promise.all([
      import(`${DFN}deepfilternet.js`),
      ...['df_bg.wasm', 'DeepFilterNet3_onnx.tar.gz'].map((f) => fetch(`${DFN}assets/deepfilternet/${f}`).then((r) => { if (!r.ok) throw new Error(f); return r.arrayBuffer(); }))
    ]).then(([m]) => { brainReady = true; return m; });
    brain.catch(() => { brain = null; });
    return brain;
  };
  api.scale = (level) => Math.max(0, Math.min(100, ((20 * Math.log10(Math.max(level, 1e-5)) + 70) / 60) * 100));

  async function grab(deviceId) {
    const c = Prefs.sound;
    const audio = { channelCount: 1, echoCancellation: c.echo, autoGainControl: c.agc, noiseSuppression: c.noise === 'basic' || (c.noise === 'pro' && !brainReady) };
    if (deviceId) audio.deviceId = { exact: deviceId };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio });
    } catch (e) {
      if (deviceId && e.name !== 'NotAllowedError') { api.onnotice?.('المايك الذي اخترته غير متاح، فاستعملنا الافتراضي.'); return grab(''); }
      if (e.name === 'NotAllowedError') throw new Error('لم يُسمح بالمايك. فعّله من إعدادات الموقع في المتصفح.');
      if (e.name === 'NotFoundError') throw new Error('لا يوجد مايك موصول بالجهاز.');
      throw new Error('المايك مشغول في برنامج آخر أو لا يعمل.');
    }
  }
  async function build() {
    if (!navigator.mediaDevices || !window.AudioWorkletNode) throw new Error('المايك يحتاج رابط https ومتصفحًا حديثًا.');
    const c = Prefs.sound;
    const stream = await grab(c.mic);
    // مخزن أكبر قليلًا: جهاز مشغول بلعبة لا يُسقط أجزاءً من الكلام
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0.04 });
    const g = { ctx, stream, monitor: null };
    try {
      await ctx.audioWorklet.addModule('/js/worklets.js');
      let end = ctx.createMediaStreamSource(stream);
      let clean = false;
      if (c.noise === 'pro' && brainReady) {
        try {
          const { createDeepFilterNetAudioWorklet } = await brain;
          const df = await createDeepFilterNetAudioWorklet(ctx, {
            speechAttenuationDb: 25, pauseAttenuationDb: 45,
            onOverload: () => { if (g !== mic && g !== probe) return; tooSlow = true; brainReady = false; api.onnotice?.('جهازك مشغول الآن، فحوّلنا إلى عزل المتصفح كي لا يتقطع صوتك.'); api.apply('noise'); }
          });
          end = end.connect(df.node);
          await df.ready;
          clean = true;
        } catch (e) {
          console.warn('dfn', e);
          brainReady = false;
          tooSlow = true;
          await stream.getAudioTracks()[0].applyConstraints({ noiseSuppression: true, echoCancellation: c.echo, autoGainControl: c.agc }).catch(() => {});
          end = ctx.createMediaStreamSource(stream);
        }
      } else if (c.noise === 'pro' && !tooSlow) {
        // لا ننتظر التنزيل: نبدأ بعزل المتصفح ثم ننتقل وحدنا
        api.preload()?.then(() => { if (g === mic || g === probe) api.apply('noise'); }).catch(() => {});
      }
      g.gain = new GainNode(ctx, { gain: c.gain / 100 });
      end = end.connect(g.gain);
      if (c.gain > 100) end = end.connect(new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.1 }));
      g.end = end;
      if (clean || c.gain !== 100) {
        const dest = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1 });
        end.connect(dest);
        g.out = dest.stream;
      } else g.out = new MediaStream([stream.getAudioTracks()[0].clone()]);
      g.track = g.out.getAudioTracks()[0];
      g.track.contentHint = 'speech';
      g.engine = clean ? 'dfn3' : 'browser';
      const meter = new AudioWorkletNode(ctx, 'meter', { numberOfOutputs: 0 });
      g.gain.connect(meter);
      meter.port.onmessage = ({ data }) => { if (g === (mic || probe)) api.onmeter?.(data); };
      const low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7200 });
      const node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0 });
      end.connect(low).connect(node);
      node.port.onmessage = ({ data }) => { if (g === mic) onFrame(data); };
      stream.getAudioTracks()[0].onended = () => { if (g === mic) { api.onnotice?.('انفصل المايك، نعيد وصله.'); api.apply('mic'); } };
      return g;
    } catch (e) { dispose(g); throw e; }
  }
  function dispose(g) {
    g.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    g.out?.getTracks().forEach((t) => t.stop());
    g.ctx.close().catch(() => {});
  }
  function onFrame(data) {
    let sum = 0;
    for (let i = 0; i < data.length; i += 2) sum += data[i] * data[i];
    const level = Math.sqrt(sum / (data.length / 2)) / 32768;
    if (level > 0.004) hold = 6;
    const live = mic.track.enabled;
    // الطريق الاحتياطي يرسل كل شيء ما دامت الكلمة له، كي لا يضيع أول حرف
    if (live && [...sends.values()].some((s) => s.relay)) api.onframe(Adpcm.encode(data));
    if (api.onlevel) api.onlevel(live && hold > 0);
    if (hold) hold--;
  }

  // التشغيل وتغيير الإعدادات بالدور، كي لا يُفتح مايكان معًا
  let probe = null; // تجربة المايك من الإعدادات وهو مغلق في القاعة
  let line = Promise.resolve();
  const inLine = (fn) => { const r = line.then(fn); line = r.catch(() => {}); return r; };
  let wanted = false;
  api.start = () => {
    wanted = true;
    return inLine(async () => {
      if (mic) return true;
      if (probe) { dispose(probe); probe = null; }
      let g;
      try { g = await build(); } catch (e) { wanted = false; throw e; }
      if (!wanted) { dispose(g); return false; }
      mic = g;
      mic.track.enabled = !!(room && room.me.speak);
      return true;
    });
  };
  async function rebuild() {
    const old = mic || probe;
    if (!old) return;
    const live = old === mic;
    const next = await build();
    if (old !== (live ? mic : probe)) return dispose(next); // أُغلق المايك أثناء التجهيز
    if (live) {
      next.track.enabled = old.track.enabled;
      mic = next;
      for (const [id, s] of sends) applySend(id, s);
    } else probe = next;
    if (old.monitor) api.monitor(true);
    dispose(old);
  }
  /** يطبّق إعدادًا تغيّر: بعضها يتحرك مباشرة، وبعضها يحتاج إعادة فتح المايك. */
  api.apply = (k) => {
    const g = mic || probe;
    if (g) { g.gain.gain.setTargetAtTime(Prefs.sound.gain / 100, g.ctx.currentTime, 0.02); }
    for (const [id, x] of gets) applyGet(id, x);
    if (k === 'out' || k === 'all') setOut();
    if (k === 'noise') api.preload();
    if (['mic', 'noise', 'echo', 'agc', 'boost', 'all'].includes(k)) inLine(rebuild).catch((e) => api.onnotice?.(e.message));
  };
  api.canPickOut = 'setSinkId' in HTMLMediaElement.prototype;
  function setOut() {
    const id = Prefs.sound.out;
    for (const g of gets.values()) sink(g.audio);
    if (play && play.ctx.setSinkId) play.ctx.setSinkId(id).catch(() => {});
  }
  const sink = (a) => { if (api.canPickOut) a.setSinkId(Prefs.sound.out).catch(() => a.setSinkId('').catch(() => {})); };
  api.devices = async () => (navigator.mediaDevices?.enumerateDevices ? navigator.mediaDevices.enumerateDevices().catch(() => []) : []);
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { setOut(); api.ondevices?.(); });
  Object.defineProperty(api, 'testing', { get: () => !!probe || !!(mic && mic.tested) });
  api.test = (on) => inLine(async () => {
    if (!on) {
      api.monitor(false);
      if (mic) mic.tested = false;
      if (probe) { dispose(probe); probe = null; }
      return false;
    }
    if (mic) mic.tested = true; else if (!probe) probe = await build();
    return true;
  });
  api.monitor = (on) => {
    const g = mic || probe;
    if (!g) return;
    if (on && api.testing && !g.monitor) { g.monitor = new GainNode(g.ctx, { gain: 1 }); g.end.connect(g.monitor).connect(g.ctx.destination); }
    if (!on && g.monitor) { g.monitor.disconnect(); g.end.disconnect(g.monitor); g.monitor = null; }
  };

  api.stop = () => {
    for (const id of [...sends.keys()]) closeSend(id);
    wanted = false;
    if (!mic) return;
    dispose(mic);
    mic = null;
    hold = 0;
    if (api.onlevel) api.onlevel(false);
  };
  api.quit = () => { api.stop(); api.test(false); for (const id of [...gets.keys()]) closeGet(id); room = null; };
  return api;
})();

const Sfx = (() => {
  let ctx;
  let master;
  const ready = () => {
    ctx = ctx || new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    master = master || new GainNode(ctx);
    master.connect(ctx.destination);
    master.gain.value = Prefs.sound.fx / 100;
    return ctx;
  };
  function tone(freq, at, len, vol, type = 'sine', to = freq) {
    const t = ctx.currentTime + at;
    const o = new OscillatorNode(ctx, { type, frequency: freq });
    const g = new GainNode(ctx, { gain: 0 });
    o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + len);
  }
  function knock(at, vol = 0.7) {
    const t = ctx.currentTime + at;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.12, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.012));
    const s = new AudioBufferSourceNode(ctx, { buffer: buf });
    s.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1100, Q: 0.8 })).connect(new GainNode(ctx, { gain: vol })).connect(master);
    s.start(t);
    tone(210, at, 0.16, vol * 0.8, 'triangle', 110);
  }
  const sounds = {
    gavel() { knock(0); knock(0.27); knock(0.54, 0.9); },
    phase() { knock(0, 0.5); },
    objection() { knock(0, 0.9); tone(196, 0, 0.5, 0.18, 'sawtooth', 185); tone(233, 0, 0.5, 0.14, 'sawtooth', 220); },
    ruling() { knock(0, 0.9); },
    verdict() { knock(0); knock(0.35); knock(0.7, 1); tone(98, 0.8, 2.2, 0.25, 'triangle'); tone(147, 0.8, 2.2, 0.16, 'triangle'); },
    hand() { tone(660, 0, 0.12, 0.1); tone(880, 0.09, 0.16, 0.1); },
    summon() { tone(523, 0, 0.25, 0.14); tone(392, 0.2, 0.4, 0.14); },
    vote_open() { tone(440, 0, 0.18, 0.12); tone(587, 0.15, 0.3, 0.12); },
    vote_result() { tone(392, 0, 0.3, 0.12); tone(494, 0.12, 0.3, 0.12); tone(587, 0.24, 0.5, 0.12); },
    timeup() { tone(740, 0, 0.14, 0.12); tone(740, 0.2, 0.14, 0.12); },
    warn() { tone(180, 0, 0.4, 0.22, 'square', 150); }
  };
  sounds.tick = () => { tone(70, 0, 0.22, 0.5, 'sine', 45); tone(1500, 0, 0.04, 0.05, 'square'); };
  sounds.step = () => { knock(0, 0.35); tone(110, 0, 0.5, 0.2, 'triangle', 80); };
  sounds.doors = () => { tone(48, 0, 2.2, 0.5, 'sine', 70); tone(73, 0.3, 2.4, 0.16, 'sawtooth', 98); tone(147, 1.1, 2, 0.12, 'triangle', 196); tone(220, 1.5, 2, 0.08, 'triangle', 294); };
  sounds.oath = sounds.summon;
  sounds.announce = sounds.summon;
  sounds.check = () => { sounds.timeup(); };
  sounds.knock = () => { knock(0, 0.6); knock(0.18, 0.6); };
  return { play(k) { if (sounds[k] && navigator.userActivation?.hasBeenActive !== false) { ready(); sounds[k](); } } };
})();
