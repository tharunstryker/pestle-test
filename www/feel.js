(() => {
  const $ = id => document.getElementById(id), root = document.documentElement, body = document.body;
  const get = (k, d) => { try { return localStorage.getItem('feel.' + k) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem('feel.' + k, v); } catch { return false; } return true; };
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const native = () => window.Capacitor?.Plugins?.Pestle;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const picker = (opts, value, change) => { const s = el('select'); opts.forEach(([v, t]) => s.add(new Option(t, v))); s.value = value; s.onchange = () => change(s.value); return s; };

  // long-press sheet
  const size = v => { body.dataset.size = v; set('size', v); };
  size(get('size', 'M'));
  window.pestleSheet = (commands, controls) => {
    const sheet = el('div', { className: 'sheet-ios' }), box = el('div', { id: 'palette', onclick: e => { if (e.target === box) box.remove(); } }, sheet);
    const grab = el('div', { className: 'grab' });
    let y = null;
    grab.onpointerdown = e => { y = e.clientY; grab.setPointerCapture(e.pointerId); };
    grab.onpointerup = e => { if (y !== null && e.clientY - y > 40) box.remove(); y = null; };
    sheet.append(grab, el('label', {}, 'Island size', picker([['S', 'Small'], ['M', 'Medium'], ['L', 'Large']], body.dataset.size, size)));
    for (const [name, original] of controls) {
      const copy = original.cloneNode(true);
      copy.value = original.value;
      copy.hidden = false;
      delete copy.dataset.seg;
      copy.oninput = () => { original.value = copy.value; original.oninput(); original.dispatchEvent(new Event('paint')); };
      sheet.append(el('label', {}, name, copy));
    }
    sheet.append(el('div', { className: 'cmds' }, ...commands.map(b => el('button', { textContent: b.title || b.textContent.trim() || b.ariaLabel, onclick: () => { box.remove(); b.click(); } }))));
    body.append(box);
  };

  // popups
  const seen = new Set();
  function popup(title, lines, no, yes, onNo, onYes) {
    const close = fn => { veil.remove(); fn?.(); };
    const veil = el('div', { className: 'veil' }, el('div', { className: 'alert' },
      el('h3', { textContent: title }), ...lines.map(t => el('p', { textContent: t })),
      el('div', { className: 'alert-row' }, el('button', { textContent: no, onclick: () => close(onNo) }), el('button', { textContent: yes, className: 'strong', onclick: () => close(onYes) }))));
    body.append(veil);
  }
  function tip(key, title, lines) {
    if (get('tip.' + key) || seen.has(key)) return;
    seen.add(key);
    popup(title, lines, "Don't show again", 'OK', () => set('tip.' + key, '1'));
  }
  const islandTip = () => { if (!$('view-work').hidden) tip('island', 'Meet your island', ['Swipe up for half-screen output, swipe again for full. Swipe down to go back.', 'Double-tap jumps to Output. Long-press opens size, looks and commands.']); };
  new MutationObserver(islandTip).observe($('view-work'), { attributes: true, attributeFilter: ['hidden'] });
  let owed = false;
  const outputTip = () => { if (owed && $('dry-banner').hidden) { owed = false; tip('output', 'Your output', ['Every run gets its own card. Tap a card to open or close it.', 'Back in the editor, the Output button brings you here.']); } };
  document.addEventListener('pestle:output', () => { owed = true; setTimeout(outputTip, 400); });
  new MutationObserver(outputTip).observe($('dry-banner'), { attributes: true, attributeFilter: ['hidden'] });
  if (!get('setup')) setTimeout(() => popup('Welcome to Pestle', ['Pick one folder for your backups and exports. Pestle only sees that folder.', 'After opening a database you can turn on fingerprint unlock in Settings, under Security.'], 'Later', 'Choose folder', () => set('setup', '1'), () => { set('setup', '1'); $('btn-shelf-folder').click(); }), 600);

  // security
  const secure = v => { set('secure', v ? '1' : ''); native()?.setSecure({ on: v }); };
  if (get('secure')) secure(true);
  const shot = el('input', { type: 'checkbox', checked: !!get('secure'), onchange: () => secure(shot.checked) });
  const bio = $('set-bio-row'), jar = $('set-jar-card');
  const hint = el('small', { className: 'muted-text', textContent: 'Fingerprint unlock appears here once a database is open and your phone has a strong fingerprint set up.' });
  const card = el('section', { className: 'card sec' }, el('h3', { className: 'card-title', textContent: 'Security' }), bio, hint,
    el('label', {}, 'Auto-lock after leaving', picker([['30', '30 seconds'], ['60', '1 minute'], ['300', '5 minutes'], ['0', 'Never']], get('lock', '60'), v => set('lock', v))),
    el('label', {}, 'Block screenshots', shot),
    el('button', { className: 'btn btn-secondary btn-full', textContent: 'Show tips again', onclick: () => { ['tip.island', 'tip.output'].forEach(k => set(k, '')); seen.clear(); } }));
  ($('skin-box') || $('view-settings').firstElementChild).after(card);
  const bioShow = () => { bio.classList.toggle('no-jar', jar.hidden); hint.hidden = !jar.hidden && !bio.hidden; };
  new MutationObserver(bioShow).observe(jar, { attributes: true, subtree: true, attributeFilter: ['hidden'] });
  new MutationObserver(bioShow).observe(bio, { attributes: true, attributeFilter: ['hidden'] });
  bioShow();

  let left = 0, picked = 0;
  document.addEventListener('click', e => { if (e.target.closest('input[type=file], #btn-shelf-folder, #btn-shelf-import, #sheet-body button, .sheet-ios button')) picked = Date.now(); }, true);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { left = Date.now(); return; }
    const limit = Number(get('lock', '60')) * 1000;
    if (!limit || !left || Date.now() - left < limit || left - picked < 4000) return;
    $('palette')?.remove();
    if (!$('sheet-backdrop').hidden) $('sheet-close').click();
    if (!$('dry-banner').hidden) { $('btn-dry-undo').click(); await wait(800); }
    for (let i = 0; i < 3 && !$('btn-back').hidden; i++) { $('btn-back').click(); await wait(400); }
  });

  // text colour follows the photo
  let lastImg = null, light = false;
  function tone() {
    const url = root.style.getPropertyValue('--img').replace(/^url\(["']?|["']?\)$/g, '');
    const apply = () => { root.toggleAttribute('data-bright', !!url && light); };
    if (url === lastImg) return apply();
    lastImg = url; light = false; apply();
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      const g = el('canvas', { width: 32, height: 32 }).getContext('2d');
      g.drawImage(img, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
      light = sum / 1024 / 255 > .55; apply();
    };
    img.src = url;
  }
  new MutationObserver(tone).observe(root, { attributes: true, attributeFilter: ['style'] });
  tone(); islandTip();
})();
