(() => {
  const $ = id => document.getElementById(id), root = document.documentElement;
  const get = (k, d) => { try { return localStorage.getItem('skin.' + k) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem('skin.' + k, v); } catch { return false; } return true; };
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const run = $('btn-run'), toast = $('toast'), dry = $('dry-banner');
  if (!run || !toast || !dry) return;
  const slot = el('span'); run.before(slot);
  const island = el('div', { id: 'island' }), text = el('div', { id: 'isl-text' });
  const proxy = (label, id, cls) => el('button', { textContent: label, className: 'btn ' + cls, onclick: () => $(id).click() });
  const undo = proxy('Undo', 'btn-dry-undo', 'btn-danger-outline'), keep = proxy('Keep', 'btn-dry-keep', 'btn-primary');
  const back = el('button', { textContent: 'Editor', className: 'btn btn-primary', hidden: true, onclick: () => show(0) });
  const outBtn = el('button', { className: 'btn isl-out', hidden: true, onclick: () => show(2) });
  island.append(text, undo, keep, outBtn, run, back);
  const level = () => document.body.classList.contains('out') ? 2 : document.body.classList.contains('half') ? 1 : 0;
  const show = n => {
    n = Math.max(0, Math.min(2, n));
    if (n === 1 && document.body.classList.contains('full')) setFull(false);
    document.body.classList.toggle('out', n === 2); document.body.classList.toggle('half', n === 1);
    document.activeElement?.blur(); sync();
  };
  document.addEventListener('pestle:output', () => { if (level() !== 1) show(2); });
  const full = el('button', { id: 'btn-full', textContent: '⤢', ariaLabel: 'Full screen editor' });
  const setFull = v => { document.body.classList.toggle('full', v); full.textContent = v ? '✕' : '⤢'; full.ariaLabel = v ? 'Exit full screen' : 'Full screen editor'; sync(); };
  full.onclick = () => setFull(!document.body.classList.contains('full'));
  document.querySelector('.editor-shell').append(full);
  window.Capacitor?.Plugins?.App?.addListener('backButton', () => {
    const pal = $('palette');
    if (pal) pal.remove();
    else if (!$('sheet-backdrop').hidden) $('sheet-close').click();
    else if (level()) show(0);
    else if (document.body.classList.contains('full')) setFull(false);
    else if (!$('btn-back').hidden) $('btn-back').click();
    else window.Capacitor.Plugins.App.exitApp();
  });
  const isle = el('div', { id: 'isle' }), dot = el('i'), said = el('span');
  isle.setAttribute('role', 'status'); isle.append(dot, said);
  document.body.append(island, isle);
  let last = '';
  function sync() {
    const on = !$('view-work').hidden, isDry = !dry.hidden && on, note = !on && !toast.hidden;
    const out = document.body.classList.contains('out');
    island.hidden = !on;
    if (note) { said.textContent = toast.textContent; isle.classList.toggle('err', toast.classList.contains('is-err')); dot.textContent = toast.classList.contains('is-err') ? '!' : '✓'; }
    isle.classList.toggle('open', note); document.body.classList.toggle('isl-on', on);
    if (!on && level()) document.body.classList.remove('out', 'half');
    const count = $('res-body').querySelectorAll('.out-card').length;
    const msg = isDry ? ($('dry-title')?.textContent + ' · ' + $('dry-sub')?.textContent)
      : !toast.hidden ? toast.textContent : ($('res-status')?.textContent || 'Ready');
    const err = !toast.hidden && toast.classList.contains('is-err');
    const key = [on, note, out, count, isDry, msg, err].join('|');
    if (key === last) return;
    last = key; text.textContent = msg;
    undo.hidden = keep.hidden = !isDry; run.hidden = isDry || out || note; back.hidden = !out || isDry || note;
    outBtn.hidden = !count || out || isDry || note; outBtn.textContent = `Output · ${count}`;
    island.classList.toggle('dry', isDry); island.classList.toggle('err', err);
    island.classList.remove('pop'); void island.offsetWidth; island.classList.add('pop');
  }
  new MutationObserver(recs => { if (recs.some(r => !island.contains(r.target) && !isle.contains(r.target))) sync(); })
    .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });

  // long-press the island for commands
  let timer;
  let y0 = null, tap = 0;
  text.onpointerdown = e => { y0 = e.clientY; text.setPointerCapture(e.pointerId); timer = setTimeout(() => {
    y0 = null;
    const box = el('div', { id: 'palette', onclick: () => box.remove() });
    ['btn-ed-undo', 'btn-ed-redo', 'btn-ed-format', 'btn-ed-snippets', 'btn-ed-save', 'btn-ed-clear', 'btn-import-data', 'btn-res-export', 'btn-res-expand', 'btn-settings-top'].map($).filter(b => b && !b.hidden).forEach(b =>
      box.append(el('button', { textContent: b.title || b.textContent.trim() || b.ariaLabel, onclick: () => b.click() })));
    box.append(el('button', { textContent: 'Cancel' }));
    document.body.append(box);
  }, 500); };
  text.onpointercancel = () => { clearTimeout(timer); y0 = null; };
  text.onpointerup = e => {
    clearTimeout(timer);
    if (y0 === null || island.classList.contains('note')) return;
    const dy = e.clientY - y0; y0 = null;
    if (dy < -30) show(level() + 1);
    else if (dy > 30) show(level() - 1);
    else if (Date.now() - tap < 350) { tap = 0; show(level() === 2 ? 0 : 2); }
    else tap = Date.now();
  };

  // keyboard focus mode
  let tall = innerHeight;
  visualViewport?.addEventListener('resize', () => {
    tall = Math.max(tall, visualViewport.height);
    document.body.classList.toggle('kb', visualViewport.height < tall - 150 && document.activeElement?.tagName === 'TEXTAREA');
  });

  const apply = {
    theme: v => v === 'classic' ? delete root.dataset.skin : root.dataset.skin = v,
    pos: v => document.body.dataset.pos = v,
    clear: v => island.style.setProperty('--a', (100 - v) + '%'),
    blur: v => island.style.setProperty('--blur', v + 'px'),
    dim: v => root.style.setProperty('--dim', v / 100)
  };
  const box = el('div', { id: 'skin-box' });
  const row = (label, input) => { const l = el('label', { textContent: label }); l.append(input); box.append(l); return input; };
  const select = opts => { const s = el('select'); opts.forEach(([v, t]) => s.add(new Option(t, v))); return s; };
  const range = (min, max) => el('input', { type: 'range', min, max });
  const controls = {
    theme: [row('Look', select([['pure', 'Pure Dark'], ['lab', 'Glass Lab'], ['herbal', 'Herbal Paper'], ['liquid', 'Liquid Glass'], ['classic', 'Classic themes']])), 'pure'],
    pos: [row('Island position', select([['bottom', 'Bottom'], ['left', 'Bottom left'], ['right', 'Bottom right'], ['top', 'Top']])), 'bottom'],
    clear: [row('Island transparency', range(0, 70)), 10],
    blur: [row('Blur', range(0, 30)), 16],
    dim: [row('Background dim', range(35, 80)), 45]
  };
  for (const [k, [input, def]] of Object.entries(controls)) {
    input.value = get(k, def); apply[k](input.value);
    input.oninput = () => { apply[k](input.value); set(k, input.value); };
  }
  const background = url => url ? root.style.setProperty('--img', `url(${url})`) : root.style.removeProperty('--img');
  const file = row('Liquid Glass photo', el('input', { type: 'file', accept: 'image/*' }));
  file.onchange = async () => {
    if (!file.files[0]) return;
    const img = await createImageBitmap(file.files[0]), k = Math.min(1, 1600 / img.height);
    const c = el('canvas', { width: img.width * k, height: img.height * k });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.8);
    background(url); set('img', url);
    controls.theme[0].value = 'liquid'; controls.theme[0].oninput();
  };
  background(get('img', ''));
  $('view-settings')?.prepend(box);
  sync();
})();
