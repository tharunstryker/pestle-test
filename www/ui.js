(() => {
  const $ = id => document.getElementById(id), box = $('skin-box');
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const look = box.querySelector('select');
  const LOOKS = [['pure', 'Pure Dark'], ['lab', 'Glass Lab'], ['herbal', 'Herbal Paper'], ['liquid', 'Liquid Glass']];
  const PALETTES = [['', 'Default', '#8886', '#ccc'], ['ink', 'Ink', '#101a17', '#f0b65c'], ['obsidian', 'Obsidian', '#0a0c0d', '#52d0a0'], ['paper', 'Paper', '#f3f5f4', '#136a58'], ['nord', 'Nord', '#1d2330', '#88bfd0'], ['amber', 'Amber', '#1a1610', '#f59e0b']];
  const root = document.documentElement;
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch { return false; } return true; };
  let pal = read('ui.pal') || '';
  const setPalette = id => { pal = id; write('ui.pal', id); id ? root.dataset.pal = id : delete root.dataset.pal; mark(); };
  const setLook = id => { look.value = id; look.oninput(); mark(); };
  const looks = el('div', { className: 'looks' }), colours = el('div', { className: 'tiles' });
  const lookCards = LOOKS.map(([id, name]) => {
    const preview = el('span', { className: 'prev prev-' + id }, el('i'), el('i'), el('b', {}, el('em')));
    const card = el('button', { className: 'look', onclick: () => setLook(id) }, preview, name);
    looks.append(card);
    return card;
  });
  const colourTiles = PALETTES.map(([id, name, base, accent]) => {
    const dot = el('i');
    dot.style.background = `linear-gradient(135deg, ${base} 55%, ${accent} 55%)`;
    const tile = el('button', { className: 'tile', onclick: () => setPalette(id) }, dot, name);
    colours.append(tile);
    return tile;
  });
  function mark() {
    lookCards.forEach((b, i) => b.setAttribute('aria-pressed', LOOKS[i][0] === look.value));
    colourTiles.forEach((b, i) => b.setAttribute('aria-pressed', PALETTES[i][0] === pal));
    for (const label of box.querySelectorAll('label')) {
      if (/Background dim|photo/.test(label.textContent)) label.hidden = look.value !== 'liquid';
    }
  }
  look.closest('label').hidden = true;
  box.prepend(el('div', { className: 'group-title', textContent: 'Look' }), looks, el('div', { className: 'group-title', textContent: 'Colours' }), colours);
  box.before(el('h1', { className: 'big-title', textContent: 'Settings' }));
  if (look.value === 'classic') {
    look.value = 'pure';
    look.oninput();
    pal = read('p_theme') || 'ink';
  }
  setPalette(pal);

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
    select.addEventListener('paint', paint);
    select.closest('label').classList.add('stack');
    select.after(bar);
    paint();
  }
  const scan = () => document.querySelectorAll('#skin-box select, .sec select, .sheet-ios select').forEach(segment);
  new MutationObserver(scan).observe(document.body, { childList: true });
  scan();
})();
