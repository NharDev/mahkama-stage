/** التقاط المايك وتحويله إلى 16 كيلوهرتز في مقاطع من 40 مللي ثانية. */
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.pos = 0;
    this.last = 0;
    this.buf = new Int16Array(640);
    this.n = 0;
  }
  process(inputs) {
    const x = inputs[0][0];
    if (!x) return true;
    // pos موضع العينة التالية، و -1 تعني آخر عينة من الدفعة السابقة
    while (this.pos < x.length - 1) {
      const i = Math.floor(this.pos);
      const a = i < 0 ? this.last : x[i];
      const v = a + (x[i + 1] - a) * (this.pos - i);
      this.buf[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.n === 640) {
        this.port.postMessage(this.buf.slice());
        this.n = 0;
      }
      this.pos += this.step;
    }
    this.pos -= x.length;
    this.last = x[x.length - 1];
    return true;
  }
}

/** بوابة: تسكت المايك بنعومة عندما يهبط الصوت عن الحد، وتفتح بسرعة مع أول كلمة. */
class Gate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.min = 0;
    this.env = 0;
    this.hold = 0;
    this.g = 1;
    this.port.onmessage = ({ data }) => { this.min = data; };
  }
  process([input], [output]) {
    const x = input[0];
    const y = output[0];
    if (!x) return true;
    for (let i = 0; i < x.length; i++) {
      this.env = Math.max(Math.abs(x[i]), this.env * 0.9995);
      // بعد الفتح تكفي نصف القوة للبقاء، كي لا تُقص أواخر الكلمات
      if (this.env > (this.hold ? this.min * 0.5 : this.min)) this.hold = sampleRate * 0.3;
      else if (this.hold > 0) this.hold--;
      const want = !this.min || this.hold > 0 ? 1 : 0;
      this.g += (want - this.g) * (want > this.g ? 0.01 : 0.0004);
      y[i] = x[i] * this.g;
    }
    return true;
  }
}

/** أعلى مستوى كل 50 مللي ثانية، لمقياس الإعدادات. */
class Meter extends AudioWorkletProcessor {
  constructor() { super(); this.peak = 0; this.n = 0; }
  process([input]) {
    if (input[0]) for (const s of input[0]) this.peak = Math.max(this.peak, Math.abs(s));
    this.n += 128;
    if (this.n >= sampleRate / 20) { this.port.postMessage(this.peak); this.peak = 0; this.n = 0; }
    return true;
  }
}
registerProcessor('gate', Gate);
registerProcessor('meter', Meter);

/** تشغيل كل المتكلمين معًا، ولكل واحد مخزن صغير يمتص تقطع الشبكة. */
class Playback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = new Map();
    this.port.onmessage = ({ data }) => {
      let v = this.voices.get(data.id);
      if (!v) this.voices.set(data.id, v = { q: [], at: 0, size: 0, on: false, idle: 0, want: 1920, dry: false });
      // انقطع ثم عاد بسرعة: الشبكة متقطعة، فنكبّر المخزن حتى 400 مللي ثانية
      if (v.dry && v.idle < 40) v.want = Math.min(6400, v.want + 960);
      v.dry = false;
      v.q.push(data.pcm);
      v.size += data.pcm.length;
      v.idle = 0;
      while (v.size > v.want + 6400) { // تأخر كثيرًا: نلحق بالحاضر
        const drop = v.q.shift();
        v.size -= drop.length - v.at;
        v.at = 0;
      }
    };
  }
  process(_, outputs) {
    const out = outputs[0][0];
    for (const [id, v] of this.voices) {
      if (!v.on) {
        if (v.size >= v.want || (v.size && v.idle > 55)) v.on = true;
        else { if (++v.idle > 2000) this.voices.delete(id); continue; }
      }
      for (let n = 0; n < out.length; n++) {
        if (!v.q.length) { v.on = false; v.idle = 0; v.dry = true; break; }
        out[n] += v.q[0][v.at++];
        v.size--;
        if (v.at >= v.q[0].length) { v.q.shift(); v.at = 0; }
      }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
registerProcessor('playback', Playback);
