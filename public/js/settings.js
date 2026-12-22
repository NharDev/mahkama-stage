/* global Prefs, Voice, dialogs, opened, acts, seg, slider, btn, esc, $, toast, openDialog */
/** نوافذ الإعدادات: الصوت والواجهة. كل تغيير يُطبَّق ويُحفظ فورًا. */
(() => {
  const range = (kind, k, label, min, max, step, unit = '%') => slider(label, Prefs[kind][k], min, max, step, unit, `data-pref="${kind}.${k}"`);
  const check = (kind, k, label) => `<label class="check"><input type="checkbox" data-pref="${kind}.${k}"${Prefs[kind][k] ? ' checked' : ''}> ${label}</label>`;
  const pick = (kind, k, label, o) => seg(label, k, o, Prefs[kind][k], `data-pref="${kind}.${k}"`);
  const head = (on) => `<h2>الإعدادات</h2><div class="switch">${[['sound', 'الصوت'], ['ui', 'الواجهة']].map(([k, l]) => `<button type="button" data-act="dlg" data-kind="${k}" aria-pressed="${k === on}">${l}</button>`).join('')}</div>`;

  dialogs.sound = () => `${head('sound')}<div class="stack">
    <label>المايك<select data-pref="sound.mic" id="micsel"><option value="">الافتراضي في الجهاز</option></select></label>
    <div class="test"><button type="button" class="ghost" data-act="mictest" id="mictest">جرّب المايك</button><i class="meter"><b id="level"></b></i></div>
    ${pick('sound', 'noise', 'عزل الضجيج', { pro: 'ذكي', basic: 'عادي', off: 'بدون' })}
    ${range('sound', 'gain', 'قوة المايك', 20, 250, 10)}
    ${Voice.canPickOut ? '<label>السماعة<select data-pref="sound.out" id="outsel"><option value="">الافتراضية في الجهاز</option></select></label>' : ''}
    ${range('sound', 'volume', 'صوت الناس', 0, 100, 5)}
    <details><summary>خيارات أكثر</summary><div class="stack">
    ${range('sound', 'fx', 'أصوات المطرقة والتنبيهات', 0, 100, 5)}
    <label class="check"><input type="checkbox" id="hearme"> أسمعني صوتي أثناء التجربة</label>
    ${check('sound', 'echo', 'إزالة الصدى (أوقفها مع السماعات ليصير صوتك أوضح)')}${check('sound', 'agc', 'ضبط مستوى المايك تلقائيًا')}${check('sound', 'direct', 'اتصال مباشر بين الأجهزة')}
    <p class="hint">الاتصال المباشر أسرع لكنه يكشف عنوان IP للحاضرين. إذا أوقفته يمر صوتك عبر الخادم بعد تحديث الصفحة.</p>
    ${btn('resetprefs', null, 'أعد إعدادات الصوت الأصلية', 'link', 'data-kind="sound"')}</div></details></div>`;

  const ACCENTS = { '#23a55a': 'أخضر', '#3b82f6': 'أزرق', '#8b5cf6': 'بنفسجي', '#e0862e': 'برتقالي', '#db4d78': 'وردي', '#8d96a3': 'رمادي' };
  dialogs.ui = () => `${head('ui')}<div class="stack">
    ${pick('ui', 'theme', 'السمة', { graphite: 'رمادي', black: 'أسود', light: 'فاتح' })}
    <fieldset class="colors"><legend>لون التمييز</legend>${Object.entries(ACCENTS).map(([c, l]) => `<button type="button" data-act="accent" data-c="${c}" style="background:${c}" aria-label="${l}" aria-pressed="${Prefs.ui.accent === c}"></button>`).join('')}</fieldset>
    ${range('ui', 'zoom', 'حجم الواجهة', 80, 140, 5)}
    ${pick('ui', 'size', 'حجم الصور في القاعة', { small: 'صغير', normal: 'عادي', big: 'كبير' })}
    ${pick('ui', 'side', 'لوحة المحادثة', { right: 'يمين', left: 'يسار', hidden: 'مخفية' })}
    <details><summary>خيارات أكثر</summary><div class="stack">
    ${range('ui', 'width', 'عرض لوحة المحادثة', 260, 520, 10, '')}
    ${pick('ui', 'bar', 'شريط التمرير', { thin: 'رفيع', normal: 'عادي', wide: 'عريض', none: 'مخفي' })}${pick('ui', 'barcolor', 'لون شريط التمرير', { grey: 'رمادي', accent: 'لون التمييز' })}
    ${check('ui', 'smooth', 'تمرير ناعم')}${check('ui', 'motion', 'حركات الانتقال')}${check('ui', 'splash', 'الإعلانات الكبيرة: اعتراض، حكم، تصويت')}
    ${btn('resetprefs', null, 'أعد شكل الواجهة الأصلي', 'link', 'data-kind="ui"')}</div></details></div>`;

  // ---------------------------------------------------------------- قائمة الأجهزة ومقياس المستوى

  async function devices() {
    const list = await Voice.devices();
    for (const [sel, kind, k] of [['#micsel', 'audioinput', 'mic'], ['#outsel', 'audiooutput', 'out']]) {
      const el = $(sel);
      if (!el) continue;
      const found = list.filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId));
      el.innerHTML = el.options[0].outerHTML + found.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || `جهاز ${i + 1}`)}</option>`).join('');
      el.value = found.some((d) => d.deviceId === Prefs.sound[k]) ? Prefs.sound[k] : '';
    }
  }
  opened.sound = devices;
  Voice.onmeter = (level) => { const b = $('#level'); if (b) b.style.width = `${Voice.scale(level)}%`; };
  Voice.ondevices = () => { if ($('#micsel')) devices(); };
  Voice.onnotice = toast;

  acts.mictest = async () => {
    const b = $('#mictest');
    try {
      const on = await Voice.test(!Voice.testing);
      b.textContent = on ? 'أوقف التجربة' : 'جرّب المايك';
      b.classList.toggle('active', on);
      if (on) { Voice.monitor($('#hearme').checked); devices(); } else Voice.onmeter(0);
    } catch (e) { toast(e.message); }
  };
  acts.accent = (d) => { Prefs.set('ui', 'accent', d.c); document.querySelectorAll('.colors button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === d.c)); };
  acts.resetprefs = (d) => { Prefs.reset(d.kind); if (d.kind === 'sound') Voice.apply('all'); openDialog(d.kind); };

  document.addEventListener('input', (e) => {
    if (e.target.id === 'hearme') return Voice.monitor(e.target.checked);
    const key = e.target.dataset.pref;
    if (!key) return;
    const [kind, k] = key.split('.');
    const el = e.target;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
    Prefs.set(kind, k, v);
    if (kind === 'sound') Voice.apply(k);
  });
  // صوت شخص واحد عندك أنت فقط
  document.addEventListener('input', (e) => { if (e.target.dataset.volume) Voice.setVolume(e.target.dataset.volume, +e.target.value); });
})();
