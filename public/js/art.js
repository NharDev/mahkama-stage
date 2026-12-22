/** صور PFP الافتراضية (دونات بألوان، والصورة الرمادية المعروفة بألوان) وأيقونات الأزرار. */
const Art = (() => {
  // [التغطية، ظلها، الخلفية]
  const DONUTS = [
    ['#ff8fc0', '#e66ba2', '#ffe3ef'], ['#6b3f2a', '#54301f', '#f4dcc4'], ['#7cc8ff', '#55a9e6', '#dff1ff'], ['#b995ff', '#9a73e6', '#ece2ff'],
    ['#8fdc9c', '#68c078', '#e0f7e3'], ['#ffd257', '#eab52f', '#fff3cc'], ['#fff6ec', '#e8d9c8', '#c9a78a'], ['#ff7d6b', '#e25b49', '#ffe0da']
  ];
  const PEOPLE = [['#c4c9d1', '#eef0f3'], ['#5865c9', '#e6e9ff'], ['#2f9e6b', '#ddf5e9'], ['#d0483e', '#ffe2df'], ['#d08a1d', '#fff0d3'], ['#8a4fc0', '#f0e2fb'], ['#2590a8', '#d9f3f8'], ['#4b5058', '#c9cdd3']];
  const COUNT = DONUTS.length + PEOPLE.length;
  const SPRINKLES = [[50, 21, 20], [68, 27, -40], [79, 44, 75], [76, 63, 20], [62, 77, -30], [43, 79, 40], [27, 69, -60], [21, 50, 10], [29, 31, 50], [40, 27, -70], [71, 52, -20], [34, 62, 80]];
  const COLORS = ['#fff', '#ffd84d', '#58c4ff', '#ff5d8f', '#6fe08a'];

  function donut([top, dark, bg], n) {
    const bits = SPRINKLES.map(([x, y, r], i) => `<rect x="${x - 3.5}" y="${y - 1.3}" width="7" height="2.6" rx="1.3" fill="${COLORS[(i + n) % COLORS.length]}" transform="rotate(${r} ${x} ${y})"/>`).join('');
    return `<rect width="100" height="100" fill="${bg}"/><circle cx="50" cy="52" r="26" fill="none" stroke="#c98744" stroke-width="27"/><circle cx="50" cy="50" r="26" fill="none" stroke="#e3a55f" stroke-width="26"/>
      <path fill-rule="evenodd" d="M50 14c9 0 14 3 20 7s13 9 15 17-1 11 0 17-5 11-10 16-9 12-17 13-10-3-17-1-13-5-18-10-10-10-9-18-2-11 1-18 7-13 14-17 12-6 21-6zm0 23a13 13 0 100 26 13 13 0 000-26z" fill="${top}"/><path d="M50 63a13 13 0 01-13-13 13 13 0 0026 0 13 13 0 01-13 13z" fill="${dark}"/>${bits}`;
  }
  const person = ([bg, fg]) => `<rect width="100" height="100" fill="${bg}"/><circle cx="50" cy="39" r="18" fill="${fg}"/><path d="M14 100c0-24 15-36 36-36s36 12 36 36z" fill="${fg}"/>`;
  function pfp(look, cls = '') {
    const n = look % COUNT;
    return `<svg class="pfp ${cls}" viewBox="0 0 100 100" aria-hidden="true">${n < DONUTS.length ? donut(DONUTS[n], n) : person(PEOPLE[n - DONUTS.length])}</svg>`;
  }

  const I = {
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
    micoff: '<path d="M9 9v2a3 3 0 004.500 2.600M15 11V6a3 3 0 00-5.700-1.300M5 11a7 7 0 0010.500 6M19 11a7 7 0 01-.7 3M12 18v3M4 3l16 18"/>',
    hand: '<path d="M7 12V6.500a1.500 1.500 0 013 0V11V4.500a1.500 1.500 0 013 0V11V5.500a1.500 1.500 0 013 0V12V8.500a1.500 1.500 0 013 0V15a6 6 0 01-6 6h-1a6 6 0 01-5-2.700L4 14.500a1.600 1.600 0 012.600-1.900z"/>',
    object: '<path d="M8 2.500h8L21.500 8v8L16 21.500H8L2.500 16V8z"/><path d="M12 7v6M12 16.500v.1"/>',
    file: '<path d="M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6"/>',
    gavel: '<path d="M13 4l6 6M10 7l6 6M14.500 3L9 8.500M20 8.500L14.500 14M12 10l-8.500 8.500 2 2L14 12M12 21h9"/>',
    quiet: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/>',
    vote: '<path d="M4 12h16v8H4zM8 12V4h8v8M10 8l1.500 1.500L14.500 6.500"/>',
    seal: '<circle cx="12" cy="9" r="6"/><path d="M8.500 14L7 22l5-3 5 3-1.500-8M9.500 9l2 2 3-3.500"/>',
    summon: '<path d="M3 6h18v13H3zM3 7l9 7 9-7"/>',
    leave: '<path d="M10 4H4v16h6M9 12h11M16 8l4 4-4 4"/>',
    chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
    next: '<path d="M14 6l-6 6 6 6"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="1"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    edit: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>',
    copy: '<path d="M9 9h11v11H9zM5 15H4V4h11v1"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    doc: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
    gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.200"/><circle cx="9" cy="17" r="2.200"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM8.500 12l2.500 2.500 4.500-5"/>',
    crown: '<path d="M3 8l4.500 4L12 5l4.500 7L21 8l-2 11H5z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    people: '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-4 3-6 6.500-6s6.500 2 6.500 6M16 5a3.500 3.500 0 010 6.500M18 14.500c2.500.8 3.500 2.800 3.500 5.500"/>'
  };
  const icon = (k) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;
  return { pfp, icon, COUNT };
})();
