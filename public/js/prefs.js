/** تفضيلات هذا الجهاز (الصوت والواجهة) ورقمه. كلها محفوظة محليًا في المتصفح. */
const Prefs = (() => {
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* التخزين مقفل */ } };
  const DEFAULTS = {
    sound: { mic: '', out: '', noise: 'pro', echo: true, agc: true, clear: true, gate: 25, gain: 100, volume: 100, fx: 100, direct: true },
    ui: { theme: 'graphite', accent: '#23a55a', zoom: innerWidth >= 1900 ? 110 : 100, size: 'normal', side: 'left', width: 330, bar: 'thin', barcolor: 'grey', smooth: true, splash: true, motion: true }
  };
  const fill = (kind) => {
    const saved = read(kind) || {};
    return Object.fromEntries(Object.entries(DEFAULTS[kind]).map(([k, d]) => [k, typeof saved[k] === typeof d ? saved[k] : d]));
  };
  const api = { sound: fill('sound'), ui: fill('ui') };

  let device = read('device');
  if (!/^[a-f0-9]{32}$/.test(device)) {
    device = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    write('device', device);
  }
  api.device = device;

  api.set = (kind, k, v) => { api[kind][k] = v; write(kind, api[kind]); if (kind === 'ui') api.paint(); };
  api.reset = (kind) => { api[kind] = { ...DEFAULTS[kind] }; write(kind, api[kind]); if (kind === 'ui') api.paint(); };
  api.paint = () => {
    const h = document.documentElement;
    const u = api.ui;
    for (const k of ['theme', 'size', 'side', 'bar', 'barcolor']) h.dataset[k] = u[k];
    h.dataset.smooth = u.smooth ? '1' : '0';
    h.dataset.motion = u.motion ? '1' : '0';
    if (/^#[0-9a-f]{6}$/i.test(u.accent)) h.style.setProperty('--go', u.accent);
    h.style.setProperty('--zoom', Math.min(140, Math.max(80, u.zoom)) / 100);
    h.style.setProperty('--side', `${Math.min(520, Math.max(260, u.width))}px`);
  };
  api.paint();
  return api;
})();
