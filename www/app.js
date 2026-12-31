const $ = id => document.getElementById(id);
const P = window.Capacitor?.Plugins?.Pestle;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const say = t => $('msg').textContent = t || '';
const act = fn => async (...a) => { try { say(); await fn(...a); } catch (e) { say(e.message); } };
let current = null, pending = false, busy = false;

function ask(title, needName, needPw) {
  $('asktitle').textContent = title; $('name').value = $('pw').value = '';
  $('name').hidden = !needName; $('pw').hidden = !needPw; $('ask').returnValue = '';
  $('ask').showModal();
  return new Promise(res => $('ask').onclose = () => res($('ask').returnValue === 'yes' ? { name: $('name').value.trim(), password: $('pw').value } : null));
}
function show(view, title) {
  ['shelf', 'work', 'settings'].forEach(v => $(v).hidden = v !== view);
  $('title').textContent = title; $('back').hidden = view === 'shelf';
}
async function shelf() {
  if (pending) await settle(false);
  current = null; await P.close(); show('shelf', 'Pestle');
  const { jars } = await P.list();
  $('jars').replaceChildren(...jars.map((j, i) => {
    const b = el('button', null, 'jar'), glass = el('span', null, 'glass'), fill = el('i');
    fill.style.height = Math.min(90, 20 + Math.log2(j.size / 1024 + 1) * 8) + '%';
    fill.style.background = ['#4fae87', '#9a7fdc', '#4c92d6', '#d97b8f'][i % 4];
    glass.append(fill); b.append(glass, j.name);
    b.onclick = act(() => open(j.name));
    return b;
  }));
  if (!jars.length) say('Your shelf is empty. Create a database to start.');
}
async function open(name) {
  const a = await ask('Unlock ' + name, false, true);
  if (!a) return;
  await P.open({ name, password: a.password });
  enter(name);
}
function enter(name) {
  current = name; show('work', name); $('out').replaceChildren(); $('find').hidden = true;
  $('sql').value = localStorage.getItem('draft.' + name) || '';
  keys().catch(e => say(e.message));
}
async function keys() {
  const { results } = await P.run({ statements: ["SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' AND name <> 'android_metadata' ORDER BY name"], hold: false });
  const names = results[0].rows.map(r => r[0]);
  $('keys').replaceChildren(...['SELECT ', '* ', 'FROM ', ...names, 'WHERE ', 'ORDER BY ', '(', ')', "'", ', ', '= ', ';'].map(k => {
    const b = el('button', k.trim());
    b.onpointerdown = e => e.preventDefault();
    b.onclick = () => { $('sql').setRangeText(k, $('sql').selectionStart, $('sql').selectionEnd, 'end'); $('sql').oninput(); };
    return b;
  }));
  return names;
}
// split on semicolons outside strings, identifiers and comments
function split(sql) {
  const parts = sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|;|[\s\S]/g) || [];
  const out = ['']; 
  for (const p of parts) {
    if (p === ';') out.push('');
    else out[out.length - 1] += p.startsWith('--') || p.startsWith('/*') ? ' ' : p;
  }
  return out.map(s => s.trim()).filter(Boolean);
}
function render(results) {
  $('out').replaceChildren();
  $('find').hidden = !results.length; $('find').value = '';
  for (const { columns, rows, total } of results) {
    const wrap = el('div', null, 'scroll'), t = el('table'), head = t.insertRow(), body = t.createTBody();
    const fill = () => body.replaceChildren(...rows.map(r => {
      const tr = el('tr'); r.forEach(v => tr.append(el('td', v ?? 'NULL', v === null ? 'null' : ''))); return tr;
    }));
    columns.forEach((c, i) => {
      const th = el('th', c); let dir = 1;
      th.onclick = () => { rows.sort((x, y) => dir * String(x[i] ?? '').localeCompare(String(y[i] ?? ''), undefined, { numeric: true })); dir = -dir; fill(); $('find').oninput(); };
      head.append(th);
    });
    fill(); wrap.append(t);
    $('out').append(wrap, el('p', total > rows.length ? `${total} rows, showing ${rows.length}` : `${total} rows`));
  }
}
async function run() {
  if (busy || pending) return;
  const t = $('sql'), text = t.value.slice(t.selectionStart, t.selectionEnd).trim() || t.value;
  const statements = split(text);
  if (!statements.length) return say('Type a query first.');
  if (statements.some(s => /^(begin|commit|rollback|end|savepoint|release|vacuum|attach|detach|create\s+(temp\s+)?trigger)\b/i.test(s)))
    return say('Transactions, triggers, VACUUM and ATTACH are not supported yet.');
  const writes = statements.some(s => !/^(select|pragma|explain|values|with)\b/i.test(s) || (/^with\b/i.test(s) && /\b(insert|update|delete)\b/i.test(s)));
  busy = true; $('out').replaceChildren(); $('find').hidden = true;
  try {
    const r = await P.run({ statements, hold: writes });
    render(r.results);
    pending = writes; $('dry').hidden = !writes; $('run').disabled = writes;
    if (writes) $('drytext').textContent = `Dry run: ${r.changed} row(s) affected. Not saved yet.`;
    else say('Done.');
    const h = JSON.parse(localStorage.getItem('history') || '[]');
    localStorage.setItem('history', JSON.stringify([text, ...h.filter(x => x !== text)].slice(0, 30)));
  } finally { busy = false; }
}
async function settle(keep) {
  await P.finish({ keep });
  pending = false; $('dry').hidden = true; $('run').disabled = false;
  say(keep ? 'Saved.' : 'Undone.');
  if (current) await keys();
}
function list(items) {
  $('find').hidden = true;
  $('out').replaceChildren(...items.map(([label, sql]) => { const b = el('button', label, 'item'); b.onclick = () => { $('sql').value = sql; $('sql').oninput(); }; return b; }));
  if (!items.length) $('out').textContent = 'Nothing here yet.';
}
if (!P) say('Pestle needs the Android app. The database engine is not available in a browser.');
else {
  $('sql').oninput = () => localStorage.setItem('draft.' + current, $('sql').value);
  $('run').onclick = act(run);
  $('keep').onclick = act(() => settle(true));
  $('undo').onclick = act(() => settle(false));
  $('back').onclick = act(shelf);
  $('new').onclick = act(async () => {
    const a = await ask('New database', true, true);
    if (a) { await P.open({ ...a, create: true }); enter(a.name); }
  });
  $('import').onclick = act(async () => {
    const a = await ask('Name for the imported database', true, false);
    if (a) { await P.importJar({ name: a.name }); await shelf(); }
  });
  $('tables').onclick = act(async () => { if (!pending) list((await keys()).map(n => [n, `SELECT * FROM "${n.replaceAll('"', '""')}" LIMIT 100;`])); });
  $('history').onclick = () => list(JSON.parse(localStorage.getItem('history') || '[]').map(s => [s, s]));
  $('find').oninput = () => { const q = $('find').value.toLowerCase(); $('out').querySelectorAll('tbody tr').forEach(r => r.hidden = !r.textContent.toLowerCase().includes(q)); };
  $('folder').onclick = act(async () => { await P.pickFolder(); say('Backup folder saved.'); });
  $('gear').onclick = act(async () => {
    if (pending) return say('Keep or Undo the change first.');
    const name = current;
    show('settings', 'Settings');
    $('back').hidden = false;
    let extra = $('jaractions'); extra?.remove();
    if (!name) return;
    extra = el('div', null, 'row'); extra.id = 'jaractions';
    const save = el('button', 'Back up ' + name), del = el('button', 'Delete ' + name);
    save.onclick = act(async () => { await P.backup({ name }); await shelf(); say('Backup saved.'); });
    del.onclick = act(async () => {
      const a = await ask(`Type ${name} to delete it`, true, false);
      if (a?.name !== name) return say('Not deleted.');
      await P.remove({ name }); await shelf();
    });
    extra.append(save, del); $('settings').append(extra);
  });
  for (const id of ['theme', 'size']) {
    const apply = () => id === 'theme' ? document.documentElement.dataset.theme = $(id).value : document.documentElement.style.setProperty('--size', $(id).value + 'px');
    $(id).value = localStorage.getItem(id) || $(id).value; apply();
    $(id).oninput = () => { apply(); localStorage.setItem(id, $(id).value); };
  }
  act(shelf)();
}
