/* global Prefs, Voice, dialogs, opened, acts, field, options, btn, esc, $, S, toast, openDialog */
/** نوافذ الإعدادات: الصوت والواجهة. كل تغيير يُطبَّق ويُحفظ فورًا. */
(() => {
  const range = (kind, k, label, min, max, step, unit = '%') => `<label class="range"><span>${label}<output>${Prefs[kind][k]}${unit}</output></span><input type="range" min="${min}" max="${max}" step="${step}" value="${Prefs[kind][k]}" data-pref="${kind}.${k}" data-unit="${unit}"></label>`;
  const check = (kind, k, label) => `<label class="check"><input type="checkbox" data-pref="${kind}.${k}"${Prefs[kind][k] ? ' checked' : ''}> ${label}</label>`;
  const pick = (kind, k, label, o) => field(label, `<select data-pref="${kind}.${k}">${options(o, Prefs[kind][k])}</select>`);
  const head = (on) => `<h2>الإعدادات</h2><div class="switch">${[['sound', 'الصوت والمايك'], ['ui', 'الواجهة']].map(([k, l]) => `<button type="button" data-act="dlg" data-kind="${k}" aria-pressed="${k === on}">${l}</button>`).join('')}</div>`;

  dialogs.sound = () => `${head('sound')}<div class="stack">
    <label>المايك<select data-pref="sound.mic" id="micsel"><option value="">الافتراضي في الجهاز</option></select></label>
    <div class="test"><button type="button" class="ghost" data-act="mictest" id="mictest">جرّب المايك</button><i class="meter"><b id="level"></b><u id="gatemark"></u></i></div>
    <label class="check"><input type="checkbox" id="hearme"> أسمعني صوتي أثناء التجربة (استعمل سماعة)</label>
    ${pick('sound', 'noise', 'عزل الضجيج', { pro: 'متقدم: ذكاء اصطناعي يفصل الكلام عن الضجيج', basic: 'عادي: عزل المتصفح', off: 'بلا عزل' })}
    ${range('sound', 'gate', 'إغلاق المايك عند الهدوء', 0, 100, 5)}
    ${range('sound', 'gain', 'قوة المايك', 20, 250, 10)}
    ${check('sound', 'clear', 'توضيح الكلام وموازنة العالي والمنخفض')}${check('sound', 'agc', 'ضبط مستوى المايك تلقائيًا')}${check('sound', 'echo', 'إزالة الصدى')}
    <h3>السماع</h3>
    ${Voice.canPickOut ? '<label>السماعة<select data-pref="sound.out" id="outsel"><option value="">الافتراضية في الجهاز</option></select></label>' : ''}
    ${range('sound', 'volume', 'صوت الناس', 0, 100, 5)}${range('sound', 'fx', 'أصوات المطرقة والتنبيهات', 0, 100, 5)}
    ${check('sound', 'direct', 'اتصال صوتي مباشر بين الأجهزة، وهو الأسرع')}
    <p class="hint">الاتصال المباشر يكشف عنوان IP للحاضرين. إذا أوقفته يمر صوتك عبر الخادم وقد يتأخر قليلًا، ويُطبَّق ذلك بعد تحديث الصفحة.</p>
    ${btn('resetprefs', null, 'أعد إعدادات الصوت الأصلية', 'link', 'data-kind="sound"')}</div>`;

  const ACCENTS = { '#23a55a': 'أخضر', '#3b82f6': 'أزرق', '#8b5cf6': 'بنفسجي', '#e0862e': 'برتقالي', '#db4d78': 'وردي', '#8d96a3': 'رمادي' };
  dialogs.ui = () => `${head('ui')}<div class="stack">
    ${pick('ui', 'theme', 'السمة', { graphite: 'رمادي داكن', black: 'أسود', light: 'فاتح' })}
    <fieldset class="colors"><legend>لون التمييز</legend>${Object.entries(ACCENTS).map(([c, l]) => `<button type="button" data-act="accent" data-c="${c}" style="background:${c}" aria-label="${l}" aria-pressed="${Prefs.ui.accent === c}"></button>`).join('')}</fieldset>
    ${range('ui', 'zoom', 'حجم الواجهة', 80, 140, 5)}
    ${pick('ui', 'size', 'حجم الصور في القاعة', { small: 'صغير', normal: 'عادي', big: 'كبير' })}
    <h3>لوحة المحادثة</h3><div class="two">${pick('ui', 'side', 'مكانها', { left: 'يسار', right: 'يمين', hidden: 'مخفية' })}${range('ui', 'width', 'عرضها', 260, 520, 10, '')}</div>
    <h3>شريط التمرير</h3><div class="two">${pick('ui', 'bar', 'عرضه', { thin: 'رفيع', normal: 'عادي', wide: 'عريض', none: 'مخفي' })}${pick('ui', 'barcolor', 'لونه', { grey: 'رمادي', accent: 'لون التمييز' })}</div>
    ${check('ui', 'smooth', 'تمرير ناعم')}
    <h3>الحركة</h3>${check('ui', 'motion', 'حركات الانتقال')}${check('ui', 'splash', 'الإعلانات الكبيرة: اعتراض، حكم، نتيجة تصويت')}
    ${btn('resetprefs', null, 'أعد شكل الواجهة الأصلي', 'link', 'data-kind="ui"')}</div>`;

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
  const mark = () => { const m = $('#gatemark'); if (m) { m.hidden = !Prefs.sound.gate; m.style.insetInlineStart = `${Voice.scale(Voice.gateLevel())}%`; } };
  opened.sound = () => { devices(); mark(); };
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
    if (el.type === 'range') $('output', el.parentElement).textContent = v + el.dataset.unit;
    if (kind === 'sound') { Voice.apply(k); if (k === 'gate') mark(); }
  });
  // صوت شخص واحد عندك أنت فقط
  document.addEventListener('input', (e) => { if (e.target.dataset.volume) { Voice.setVolume(e.target.dataset.volume, +e.target.value); $('output', e.target.parentElement).textContent = `${e.target.value}%`; } });
})();
