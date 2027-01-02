(() => {
  const $ = id => document.getElementById(id), box = $('skin-box');
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const look = box.querySelector('select');
  const THEMES = [['Ink', '#101a17', '#f0b65c', 0], ['Obsidian', '#0a0c0d', '#52d0a0', 1], ['Paper', '#f3f5f4', '#136a58', 2], ['Nord', '#1d2330', '#88bfd0', 3], ['Amber', '#1a1610', '#f59e0b', 4],
    ['Dark', '#000', '#a8ff60', 'pure'], ['Lab', '#0e2228', '#5ff0c0', 'lab'], ['Herbal', '#f4eee2', '#3f6b45', 'herbal'], ['Glass', '#8a7d74', '#101735', 'liquid']];
  const grid = el('div', { className: 'tiles' });
  let classic = 0;
  try { classic = Math.max(0, ['ink', 'obsidian', 'paper', 'nord', 'amber'].indexOf(localStorage.getItem('p_theme'))); } catch { classic = 0; }
  const choose = id => {
    const old = typeof id === 'number';
    look.value = old ? 'classic' : id;
    look.oninput();
    if (old) { classic = id; $('theme-grid').children[id]?.click(); }
    mark();
  };
  const tiles = THEMES.map(([name, base, accent, id]) => {
    const dot = el('i');
    dot.style.background = `linear-gradient(135deg, ${base} 55%, ${accent} 55%)`;
    const b = el('button', { className: 'tile', onclick: () => choose(id) }, dot, name);
    grid.append(b);
    return b;
  });
  function mark() {
    const current = look.value === 'classic' ? classic : look.value;
    tiles.forEach((b, i) => b.setAttribute('aria-pressed', THEMES[i][3] === current));
    for (const label of box.querySelectorAll('label')) {
      if (/Blur|Background dim|photo/.test(label.textContent)) label.hidden = look.value !== 'liquid';
    }
  }
  look.closest('label').hidden = true;
  box.prepend(el('div', { className: 'group-title', textContent: 'Theme' }), grid);
  box.before(el('h1', { className: 'big-title', textContent: 'Settings' }));
  mark();

  // segmented buttons instead of the system drop-down list
  function segment(select) {
    if (select === look || select.dataset.seg) return;
    select.dataset.seg = '1';
    const bar = el('div', { className: 'seg' });
    const paint = () => [...bar.children].forEach((b, i) => b.setAttribute('aria-pressed', select.options[i].value === select.value));
    for (const option of select.options) {
      bar.append(el('button', { type: 'button', textContent: option.text.replace(/^Bottom (.)/, (_, c) => c.toUpperCase()).replace(/ seconds?| minutes?/, m => m.includes('sec') ? 's' : 'm'), onclick: e => {
        e.preventDefault();
        select.value = option.value;
        (select.oninput || select.onchange)?.call(select);
        paint();
      } }));
    }
    select.hidden = true;
    select.closest('label').classList.add('stack');
    select.after(bar);
    paint();
  }
  const scan = () => document.querySelectorAll('#skin-box select, .sec select, .sheet-ios select').forEach(segment);
  new MutationObserver(scan).observe(document.body, { childList: true });
  scan();
})();
