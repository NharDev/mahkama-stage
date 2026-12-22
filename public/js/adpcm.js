/** ضغط IMA ADPCM: كل مقطع مستقل بذاته (4 بايت بداية + نصف بايت لكل عينة). يعمل في كل المتصفحات. */
const Adpcm = (() => {
  const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
  const SHIFT = [-1, -1, -1, -1, 2, 4, 6, 8];
  let carry = 0; // خطوة المشفّر تنتقل بين المقاطع لتبقى الجودة ثابتة

  function next(s, code) {
    const step = STEP[s.i];
    let diff = step >> 3;
    if (code & 4) diff += step;
    if (code & 2) diff += step >> 1;
    if (code & 1) diff += step >> 2;
    s.p = Math.max(-32768, Math.min(32767, s.p + (code & 8 ? -diff : diff)));
    s.i = Math.max(0, Math.min(88, s.i + SHIFT[code & 7]));
  }
  function encode(pcm) {
    const out = new Uint8Array(4 + (pcm.length >> 1));
    const s = { p: pcm[0], i: carry };
    new DataView(out.buffer).setInt16(0, s.p, true);
    out[2] = s.i;
    for (let n = 0; n < pcm.length; n++) {
      let d = pcm[n] - s.p;
      let code = 0;
      if (d < 0) { code = 8; d = -d; }
      let step = STEP[s.i];
      if (d >= step) { code |= 4; d -= step; }
      step >>= 1;
      if (d >= step) { code |= 2; d -= step; }
      step >>= 1;
      if (d >= step) code |= 1;
      next(s, code);
      out[4 + (n >> 1)] |= n & 1 ? code << 4 : code;
    }
    carry = s.i;
    return out;
  }
  function decode(bytes) {
    const s = { p: new DataView(bytes.buffer, bytes.byteOffset).getInt16(0, true), i: Math.min(88, bytes[2]) };
    const out = new Float32Array((bytes.length - 4) * 2);
    for (let n = 0; n < out.length; n++) {
      const b = bytes[4 + (n >> 1)];
      next(s, n & 1 ? b >> 4 : b & 15);
      out[n] = s.p / 32768;
    }
    return out;
  }
  return { encode, decode };
})();
if (typeof module !== 'undefined') module.exports = Adpcm;
