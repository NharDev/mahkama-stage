/* global Adpcm */
/** الصوت المباشر عبر الخادم، ومؤثرات القاعة. */
const Voice = (() => {
  let play = null; // { ctx, node }
  let mic = null; // { ctx, stream }
  let hold = 0;
  let allowed = false;
  const heard = new Map(); // رقم الشخص -> آخر لحظة سُمع فيها
  const api = { onframe: null, onlevel: null, get on() { return !!mic; } };

  /** يجب أن تُستدعى من ضغطة، وإلا أبقى المتصفح الصوت متوقفًا. */
  api.unlock = async () => {
    if (!window.AudioWorkletNode) return;
    if (!play) {
      const ctx = new AudioContext({ sampleRate: 16000 });
      play = { ctx, node: null };
      await ctx.audioWorklet.addModule('/js/worklets.js');
      play.node = new AudioWorkletNode(ctx, 'playback', { numberOfInputs: 0, outputChannelCount: [1] });
      play.node.connect(ctx.destination);
    }
    if (play.ctx.state === 'suspended') play.ctx.resume();
  };
  api.locked = () => !play || play.ctx.state !== 'running';

  api.receive = (buffer) => {
    const bytes = new Uint8Array(buffer);
    const num = bytes[0] | (bytes[1] << 8);
    heard.set(num, performance.now());
    if (play && play.node) {
      const pcm = Adpcm.decode(bytes.slice(2));
      play.node.port.postMessage({ id: num, pcm }, [pcm.buffer]);
    }
  };
  api.speaking = (num) => performance.now() - (heard.get(num) || -1e9) < 350;

  api.start = async () => {
    if (mic) return true;
    if (!navigator.mediaDevices || !window.AudioWorkletNode) throw new Error('المايك يحتاج رابط https ومتصفحًا حديثًا.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      throw new Error('لم يُسمح بالمايك. فعّله من إعدادات الموقع في المتصفح.');
    }
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule('/js/worklets.js');
    const low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7200 });
    const node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0 });
    ctx.createMediaStreamSource(stream).connect(low).connect(node);
    node.port.onmessage = ({ data }) => {
      let sum = 0;
      for (let i = 0; i < data.length; i += 2) sum += data[i] * data[i];
      const level = Math.sqrt(sum / (data.length / 2)) / 32768;
      if (level > 0.007) hold = 12;
      const talking = hold > 0 && allowed;
      if (hold) hold--;
      if (talking && api.onframe) api.onframe(Adpcm.encode(data));
      if (api.onlevel) api.onlevel(talking);
    };
    mic = { ctx, stream };
    return true;
  };
  api.stop = () => {
    if (!mic) return;
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.ctx.close();
    mic = null;
    hold = 0;
    if (api.onlevel) api.onlevel(false);
  };
  api.allow = (yes) => { allowed = yes; };
  return api;
})();

const Sfx = (() => {
  let ctx;
  const ready = () => {
    ctx = ctx || new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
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
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + len);
  }
  function knock(at, vol = 0.7) {
    const t = ctx.currentTime + at;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.12, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.012));
    const s = new AudioBufferSourceNode(ctx, { buffer: buf });
    s.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1100, Q: 0.8 })).connect(new GainNode(ctx, { gain: vol })).connect(ctx.destination);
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
  sounds.oath = sounds.summon;
  return { play(k) { if (sounds[k] && navigator.userActivation?.hasBeenActive !== false) { ready(); sounds[k](); } } };
})();
