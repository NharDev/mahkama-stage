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

/** تشغيل كل المتكلمين معًا، ولكل واحد مخزن صغير يمتص تقطع الشبكة. */
class Playback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = new Map();
    this.port.onmessage = ({ data }) => {
      let v = this.voices.get(data.id);
      if (!v) this.voices.set(data.id, v = { q: [], at: 0, size: 0, on: false, idle: 0 });
      v.q.push(data.pcm);
      v.size += data.pcm.length;
      v.idle = 0;
      while (v.size > 9600) { // أكثر من 600 مللي ثانية تأخير: نلحق بالحاضر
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
        if (v.size >= 1920 || (v.size && v.idle > 15)) v.on = true;
        else { if (++v.idle > 2000) this.voices.delete(id); continue; }
      }
      for (let n = 0; n < out.length; n++) {
        if (!v.q.length) { v.on = false; v.idle = 0; break; }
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
