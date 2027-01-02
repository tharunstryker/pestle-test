/* Pestle v1 Application Controller (Phases 0–2) */
(() => {
  const E = window.PestleEngine;
  const P = E.plugin;
  const $ = id => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== null && text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  // ==================== APP STATE ====================
  const THEMES = [
    { id: 'ink', name: 'Ink', swatch: '#0f1916', accent: '#f0b45a' },
    { id: 'obsidian', name: 'Obsidian', swatch: '#090b0d', accent: '#52d1a0' },
    { id: 'paper', name: 'Paper', swatch: '#f3f6f4', accent: '#0f6b57' },
    { id: 'nord', name: 'Nord', swatch: '#1c222d', accent: '#88c0d0' },
    { id: 'amber', name: 'Amber', swatch: '#161310', accent: '#f59e0b' }
  ];

  const BUILTIN_SNIPPETS = [
    { title: 'List all tables', sql: "SELECT name, type FROM sqlite_master\nWHERE type IN ('table', 'view')\n  AND name NOT LIKE 'sqlite_%'\nORDER BY name;" },
    { title: 'Create table template', sql: "CREATE TABLE items (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  name TEXT NOT NULL,\n  category TEXT DEFAULT 'General',\n  created_at TEXT DEFAULT CURRENT_TIMESTAMP\n);" },
    { title: 'Group & count', sql: "SELECT category, COUNT(*) AS total\nFROM items\nGROUP BY category\nORDER BY total DESC;" },
    { title: 'Safe filtered update', sql: "UPDATE items\nSET category = 'Archive'\nWHERE id = 1;" },
    { title: 'Database pragma info', sql: "PRAGMA table_list;\nPRAGMA foreign_keys;" }
  ];

  const state = {
    view: 'shelf',
    prevView: 'work',
    jars: [],
    currentJar: null,
    pendingDryRun: false,
    busy: false,
    bioAvailable: false,
    folder: { configured: false, name: '', rootDocId: '' },
    schema: { tables: [], columnsByTable: {} },
    // Workspace
    tabs: [],
    activeTabId: null,
    keysMode: 'SQL', // 'SQL' | 'SCHEMA'
    lastResults: [],
    editorUndo: [],
    editorRedo: [],
    // Explore
    explore: {
      table: '',
      subtab: 'data',
      columns: [],
      hiddenCols: new Set(),
      rows: [],
      total: 0,
      page: 1,
      pageSize: 50,
      search: '',
      sortCol: '',
      sortDir: 'ASC',
      chipCol: '',
      chipValues: [],
      activeChips: new Set(),
      customFilters: [],
      selectedRowIds: new Set(),
      pkCol: null
    },
    // Files
    files: {
      stack: [], // [{ docId, name }]
      items: [],
      search: ''
    },
    // History
    histTab: 'recent',
    // Settings
    settings: {
      theme: localStorage.getItem('p_theme') || 'ink',
      fontSize: Number(localStorage.getItem('p_size') || 14),
      autoSnapshot: localStorage.getItem('p_autosnap') !== 'false',
      rowLimit: Number(localStorage.getItem('p_rowlimit') || 500)
    }
  };

  let toastTimer = null;
  function toast(msg, type = '') {
    const t = $('toast');
    if (!msg) { t.hidden = true; return; }
    t.textContent = msg;
    t.className = 'toast' + (type === 'err' ? ' is-err' : type === 'ok' ? ' is-ok' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, type === 'err' ? 4200 : 2400);
  }

  const safe = fn => async (...args) => {
    try { return await fn(...args); }
    catch (err) { toast(err?.message || String(err), 'err'); }
  };

  // ==================== SHEET / MODAL SYSTEM ====================
  function openSheet(title, renderFn) {
    $('sheet-title').textContent = title;
    const body = $('sheet-body');
    body.replaceChildren();
    renderFn(body, closeSheet);
    $('sheet-backdrop').hidden = false;
  }
  function closeSheet() {
    $('sheet-backdrop').hidden = true;
    $('sheet-body').replaceChildren();
  }
  $('sheet-close').onclick = closeSheet;
  $('sheet-backdrop').onclick = e => { if (e.target === $('sheet-backdrop')) closeSheet(); };

  // ==================== NAVIGATION ====================
  function setView(view) {
    if (view !== 'settings' && view !== 'plugins') state.prevView = view;
    state.view = view;
    const all = ['shelf', 'work', 'explore', 'files', 'history', 'settings', 'plugins'];
    all.forEach(v => { $('view-' + v).hidden = v !== view; });

    const inDb = !!state.currentJar;
    const onShelf = view === 'shelf';
    const onSettings = view === 'settings';
    const onPlugins = view === 'plugins';

    $('btn-back').hidden = onShelf;
    $('btn-timemachine').hidden = !inDb || onSettings || onPlugins;
    $('btn-db-io').hidden = !inDb || onSettings || onPlugins;
    // Fix bug from alpha: hide Settings gear when already in Settings!
    $('btn-settings-top').hidden = onSettings;
    $('bottom-nav').hidden = !inDb || onSettings || onPlugins;

    if (onShelf) {
      $('topbar-title').textContent = 'Pestle';
      $('topbar-sub').hidden = true;
    } else if (onSettings) {
      $('topbar-title').textContent = 'Settings';
      $('topbar-sub').hidden = !inDb;
      $('topbar-sub').textContent = inDb ? `Active jar: ${state.currentJar}` : '';
    } else if (onPlugins) {
      $('topbar-title').textContent = 'Plugins';
      $('topbar-sub').hidden = true;
    } else {
      $('topbar-title').textContent = state.currentJar || 'Pestle';
      $('topbar-sub').hidden = false;
      $('topbar-sub').textContent = `${state.schema.tables.length} table${state.schema.tables.length === 1 ? '' : 's'} · AES-256`;
    }

    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });

    if (view === 'explore' && inDb) loadExplore();
    if (view === 'files') loadFilesView();
    if (view === 'history') renderHistory();
    if (view === 'settings') renderSettings();
  }

  $('btn-back').onclick = safe(async () => {
    if (state.view === 'plugins') return setView('settings');
    if (state.view === 'settings') {
      return setView(state.currentJar ? (state.prevView || 'work') : 'shelf');
    }
    if (state.pendingDryRun) {
      return toast('Keep or Undo your pending Dry Run before closing the jar.', 'err');
    }
    await closeCurrentJar();
  });

  $('btn-settings-top').onclick = () => setView('settings');
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => setView(btn.dataset.view);
  });

  // ==================== SHELF ====================
  async function loadShelf() {
    const [listRes, folderRes, bioRes] = await Promise.all([
      P.list(),
      P.getFolder().catch(() => ({ configured: false, name: '', rootDocId: '' })),
      P.biometricStatus().catch(() => ({ available: false }))
    ]);
    state.jars = listRes.jars || [];
    state.folder = folderRes;
    state.bioAvailable = !!bioRes.available;
    $('shelf-folder-label').textContent = state.folder.configured ? 'Folder ✓' : 'Set folder';
    renderShelf();
  }

  function renderShelf() {
    const q = ($('shelf-search').value || '').trim().toLowerCase();
    const filtered = state.jars.filter(j => !q || j.name.toLowerCase().includes(q));
    $('shelf-empty').hidden = state.jars.length > 0;
    const grid = $('jars-grid');
    grid.replaceChildren();

    const colors = ['#3ec496', '#8b7ce8', '#4c9ce8', '#e27b9b', '#f0b45a'];
    filtered.forEach((j, idx) => {
      const card = el('div', null, 'jar-card');
      const head = el('div', null, 'jar-card-head');

      const vis = el('div', null, 'jar-visual');
      vis.append(el('div', null, 'jar-lid'));
      const body = el('div', null, 'jar-body');
      const fill = el('div', null, 'jar-fill');
      fill.style.height = Math.min(88, 24 + Math.log2((j.size || 1024) / 1024 + 1) * 9) + '%';
      fill.style.background = colors[idx % colors.length];
      body.append(fill);
      vis.append(body);

      const menuBtn = el('button', '⋮', 'jar-menu-btn');
      menuBtn.setAttribute('aria-label', 'Jar options');
      menuBtn.onclick = e => { e.stopPropagation(); openJarMenu(j); };

      head.append(vis, menuBtn);

      const name = el('div', j.name, 'jar-name');
      const meta = el('div', null, 'jar-meta');
      meta.append(el('span', E.formatBytes(j.size)));
      if (j.modified) meta.append(el('span', '· ' + E.formatRelTime(j.modified)));
      if (j.hasBiometric) meta.append(el('span', '🔒 Bio'));
      if (j.snapshotCount > 0) meta.append(el('span', `⏱ ${j.snapshotCount}`));

      card.append(head, name, meta);
      card.onclick = () => promptUnlockJar(j);
      grid.append(card);
    });
  }

  $('shelf-search').oninput = renderShelf;
  $('btn-shelf-folder').onclick = safe(async () => {
    const f = await P.pickFolder();
    state.folder = f;
    $('shelf-folder-label').textContent = 'Folder ✓';
    toast('Workspace folder saved.', 'ok');
  });

  function promptUnlockJar(jar) {
    openSheet(`Unlock ${jar.name}`, (body, close) => {
      if (jar.hasBiometric && state.bioAvailable) {
        const bioBtn = el('button', 'Unlock with Fingerprint', 'btn btn-primary btn-full');
        bioBtn.onclick = safe(async () => {
          await P.biometricUnlock({ name: jar.name });
          close();
          await enterJar(jar.name);
        });
        body.append(bioBtn);
      }

      const f = el('div', null, 'field');
      f.append(el('label', 'Password'));
      const pw = el('input');
      pw.type = 'password';
      pw.placeholder = E.isDemo && jar.name === 'company_demo' ? 'Type "demo" to preview' : 'Enter jar password';
      f.append(pw);
      body.append(f);

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost');
      cancel.onclick = close;
      const go = el('button', 'Unlock', 'btn btn-primary');
      go.onclick = safe(async () => {
        await P.open({ name: jar.name, password: pw.value });
        close();
        await enterJar(jar.name);
      });
      actions.append(cancel, go);
      body.append(actions);
      setTimeout(() => pw.focus(), 60);
    });
  }

  function openJarMenu(jar) {
    openSheet(jar.name, (body, close) => {
      const list = el('div', null, 'action-list');
      const addAction = (label, fn, danger = false) => {
        const b = el('button', null, 'action-list-btn' + (danger ? ' is-danger' : ''));
        b.append(el('span', label), el('span', '›'));
        b.onclick = safe(async () => { close(); await fn(); });
        list.append(b);
      };
      addAction('Unlock jar', () => promptUnlockJar(jar));
      addAction('Rename jar', () => promptRenameJar(jar.name));
      addAction('Change password (PRAGMA rekey)', () => promptRekeyJar(jar.name));
      addAction('Backup encrypted .db to folder', async () => {
        const r = await P.exportJar({ name: jar.name, mode: 'encrypted' });
        toast(`Saved ${r.fileName}`, 'ok');
      });
      addAction('Export decrypted .db (for PC)', () => promptExportDecrypted(jar.name));
      addAction('Delete jar', () => promptDeleteJar(jar.name), true);
      body.append(list);
    });
  }

  $('btn-new-jar').onclick = () => {
    openSheet('New encrypted jar', (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Jar name (letters, numbers, - or _)'));
      const nameIn = el('input');
      nameIn.placeholder = 'e.g. finance_2026';
      f1.append(nameIn);

      const f2 = el('div', null, 'field');
      f2.append(el('label', 'Encryption password (4+ characters)'));
      const pwIn = el('input');
      pwIn.type = 'password';
      pwIn.placeholder = 'Choose a strong password';
      f2.append(pwIn);

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost');
      cancel.onclick = close;
      const create = el('button', 'Create jar', 'btn btn-primary');
      create.onclick = safe(async () => {
        const name = nameIn.value.trim();
        await P.open({ name, password: pwIn.value, create: true });
        close();
        await enterJar(name);
        toast(`Created encrypted jar "${name}"`, 'ok');
      });
      actions.append(cancel, create);
      body.append(f1, f2, actions);
      setTimeout(() => nameIn.focus(), 60);
    });
  };

  $('btn-import-jar').onclick = () => {
    openSheet('Import SQLite .db to Shelf', (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Jar name on shelf'));
      const nameIn = el('input');
      nameIn.placeholder = 'e.g. imported_db';
      f1.append(nameIn);
      const hint = el('small', 'Use 1-40 letters, numbers, - or _', 'muted-text');
      f1.append(hint);

      const f2 = el('div', null, 'field');
      f2.append(el('label', 'Source file type'));
      const modeSel = el('select');
      modeSel.append(
        new Option('Plain unencrypted SQLite .db (auto-encrypt)', 'plaintext'),
        new Option('Existing Pestle encrypted .db backup', 'encrypted')
      );
      f2.append(modeSel);

      const f3 = el('div', null, 'field');
      f3.append(el('label', 'New password to encrypt this jar'));
      const pwIn = el('input');
      pwIn.type = 'password';
      pwIn.placeholder = '4+ characters';
      f3.append(pwIn);

      modeSel.onchange = () => { f3.hidden = modeSel.value !== 'plaintext'; };

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost');
      cancel.onclick = close;
      const go = el('button', 'Pick .db file', 'btn btn-primary');
      go.onclick = safe(async () => {
        const name = nameIn.value.trim();
        await P.importJar({ name, mode: modeSel.value, password: pwIn.value });
        close();
        await loadShelf();
        toast(`Imported "${name}" onto your shelf.`, 'ok');
      });
      actions.append(cancel, go);
      go.disabled = true;
      nameIn.oninput = () => {
        nameIn.value = nameIn.value.replace(/\s+/g, '_');
        go.disabled = !/^[A-Za-z0-9_-]{1,40}$/.test(nameIn.value);
        hint.hidden = !go.disabled;
      };
      body.append(f1, f2, f3, actions);
    });
  };

  function promptRenameJar(oldName) {
    openSheet(`Rename ${oldName}`, (body, close) => {
      const f = el('div', null, 'field');
      f.append(el('label', 'New jar name'));
      const inp = el('input');
      inp.value = oldName;
      f.append(inp);
      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost');
      cancel.onclick = close;
      const save = el('button', 'Rename', 'btn btn-primary');
      save.onclick = safe(async () => {
        const newName = inp.value.trim();
        await P.renameJar({ oldName, newName });
        if (state.currentJar === oldName) state.currentJar = newName;
        close();
        await loadShelf();
        if (state.currentJar) setView(state.view);
        toast(`Renamed to ${newName}`, 'ok');
      });
      actions.append(cancel, save);
      body.append(f, actions);
    });
  }

  function promptRekeyJar(name) {
    openSheet(`Change password: ${name}`, (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Current password'));
      const oldPw = el('input'); oldPw.type = 'password';
      f1.append(oldPw);

      const f2 = el('div', null, 'field');
      f2.append(el('label', 'New password (4+ chars)'));
      const newPw = el('input'); newPw.type = 'password';
      f2.append(newPw);

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const save = el('button', 'Update password', 'btn btn-primary');
      save.onclick = safe(async () => {
        await P.rekey({ name, oldPassword: oldPw.value, newPassword: newPw.value });
        close();
        await loadShelf();
        toast('Password updated via PRAGMA rekey.', 'ok');
      });
      actions.append(cancel, save);
      body.append(f1, f2, actions);
    });
  }

  function promptExportDecrypted(name) {
    openSheet(`Export Decrypted .db`, (body, close) => {
      body.append(el('p', 'This writes an unencrypted standard SQLite copy into your workspace folder so you can open it on PC (DB Browser, DBeaver, sqlite3).', 'muted-text'));
      const f = el('div', null, 'field');
      f.append(el('label', 'Confirm jar password'));
      const pw = el('input'); pw.type = 'password';
      f.append(pw);
      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const go = el('button', 'Export decrypted', 'btn btn-primary');
      go.onclick = safe(async () => {
        const r = await P.exportJar({ name, mode: 'decrypted', password: pw.value });
        close();
        toast(`Exported ${r.fileName}`, 'ok');
      });
      actions.append(cancel, go);
      body.append(f, actions);
    });
  }

  function promptDeleteJar(name) {
    openSheet(`Delete ${name}`, (body, close) => {
      body.append(el('p', `Type "${name}" below to permanently delete this jar and all its snapshots.`, 'muted-text'));
      const f = el('div', null, 'field');
      const inp = el('input'); inp.placeholder = name;
      f.append(inp);
      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const del = el('button', 'Delete permanently', 'btn btn-danger-outline');
      del.onclick = safe(async () => {
        if (inp.value.trim() !== name) return toast('Name does not match.', 'err');
        await P.remove({ name });
        if (state.currentJar === name) state.currentJar = null;
        close();
        await loadShelf();
        setView('shelf');
        toast(`Deleted ${name}`, 'ok');
      });
      actions.append(cancel, del);
      body.append(f, actions);
    });
  }

  // ==================== ENTER / EXIT JAR ====================
  async function enterJar(name) {
    state.currentJar = name;
    state.pendingDryRun = false;
    $('dry-banner').hidden = true;
    $('btn-run').disabled = false;
    loadTabsForJar(name);
    await refreshSchema();
    setView('work');
    renderResults([], null, 0);
  }

  async function closeCurrentJar() {
    await P.close();
    state.currentJar = null;
    state.pendingDryRun = false;
    $('res-body').replaceChildren();
    $('res-status').textContent = 'Ready';
    await loadShelf();
    setView('shelf');
  }

  async function refreshSchema() {
    if (!state.currentJar) return;
    try {
      const r = await P.run({
        statements: ["SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' AND name <> 'android_metadata' ORDER BY name"],
        hold: false
      });
      const tables = (r.results?.[0]?.rows || []).map(row => row[0]);
      const columnsByTable = {};
      for (const tbl of tables.slice(0, 30)) {
        try {
          const ci = await P.run({ statements: [`PRAGMA table_info(${E.quoteIdent(tbl)})`], hold: false });
          columnsByTable[tbl] = (ci.results?.[0]?.rows || []).map(row => ({
            name: row[1],
            type: row[2] || 'TEXT',
            notnull: !!row[3],
            dflt: row[4],
            pk: !!row[5]
          }));
        } catch {
          columnsByTable[tbl] = [];
        }
      }
      state.schema = { tables, columnsByTable };
      renderSmartKeys();
      if (state.view !== 'shelf' && state.view !== 'settings' && state.view !== 'plugins') {
        $('topbar-sub').textContent = `${tables.length} table${tables.length === 1 ? '' : 's'} · AES-256`;
      }
    } catch {
      state.schema = { tables: [], columnsByTable: {} };
    }
  }

  // ==================== WORKSPACE: TABS & EDITOR ====================
  function tabsStorageKey(jar) { return 'p_tabs_' + jar; }

  function loadTabsForJar(jar) {
    try {
      const saved = JSON.parse(localStorage.getItem(tabsStorageKey(jar)) || 'null');
      if (Array.isArray(saved) && saved.length) {
        state.tabs = saved;
        state.activeTabId = saved[0].id;
      } else {
        throw new Error('init');
      }
    } catch {
      const starter = state.currentJar === 'company_demo'
        ? '-- Try running this query or switch to Explore!\nSELECT * FROM employees LIMIT 20;'
        : '';
      state.tabs = [{ id: 'tab_' + Date.now(), name: 'query_1.sql', content: starter, docId: null, dirty: false }];
      state.activeTabId = state.tabs[0].id;
    }
    renderTabs();
    syncEditorFromTab();
  }

  function saveTabsState() {
    if (!state.currentJar) return;
    localStorage.setItem(tabsStorageKey(state.currentJar), JSON.stringify(state.tabs));
  }

  function activeTab() {
    return state.tabs.find(t => t.id === state.activeTabId) || state.tabs[0];
  }

  function renderTabs() {
    const strip = $('editor-tabs');
    strip.replaceChildren();
    state.tabs.forEach(tab => {
      const btn = el('div', null, 'ed-tab' + (tab.id === state.activeTabId ? ' active' : ''));
      if (tab.dirty) btn.append(el('span', null, 'dirty-dot'));
      btn.append(el('span', tab.name));
      if (state.tabs.length > 1) {
        const x = el('button', '×', 'ed-tab-x');
        x.onclick = e => {
          e.stopPropagation();
          state.tabs = state.tabs.filter(t => t.id !== tab.id);
          if (state.activeTabId === tab.id) state.activeTabId = state.tabs[0].id;
          saveTabsState();
          renderTabs();
          syncEditorFromTab();
        };
        btn.append(x);
      }
      btn.onclick = () => {
        state.activeTabId = tab.id;
        renderTabs();
        syncEditorFromTab();
      };
      strip.append(btn);
    });
  }

  function openSqlInNewTab(name, content, docId = null) {
    const existing = docId ? state.tabs.find(t => t.docId === docId) : null;
    if (existing) {
      state.activeTabId = existing.id;
      existing.content = content;
    } else {
      const tab = { id: 'tab_' + Date.now(), name, content, docId, dirty: false };
      state.tabs.push(tab);
      state.activeTabId = tab.id;
    }
    saveTabsState();
    renderTabs();
    syncEditorFromTab();
    setView('work');
  }

  $('btn-add-tab').onclick = () => {
    const n = state.tabs.length + 1;
    openSqlInNewTab(`query_${n}.sql`, '');
  };

  function syncEditorFromTab() {
    const tab = activeTab();
    const input = $('sql-input');
    input.value = tab?.content || '';
    state.editorUndo = [input.value];
    state.editorRedo = [];
    updateEditorHighlight();
  }

  function updateEditorHighlight() {
    const input = $('sql-input');
    const code = $('sql-highlight').firstElementChild;
    const text = input.value;
    code.innerHTML = E.highlightSQL(text);
    const lines = text.split('\n').length;
    let nums = '';
    for (let i = 1; i <= lines; i++) nums += i + (i < lines ? '\n' : '');
    $('editor-gutter').textContent = nums;
    syncScroll();
  }

  function syncScroll() {
    const input = $('sql-input');
    $('sql-highlight').scrollTop = input.scrollTop;
    $('sql-highlight').scrollLeft = input.scrollLeft;
    $('editor-gutter').scrollTop = input.scrollTop;
  }

  const sqlInput = $('sql-input');
  sqlInput.addEventListener('scroll', syncScroll);
  sqlInput.addEventListener('input', () => {
    const tab = activeTab();
    if (tab) {
      tab.content = sqlInput.value;
      tab.dirty = true;
      saveTabsState();
      renderTabs();
    }
    if (state.editorUndo[state.editorUndo.length - 1] !== sqlInput.value) {
      state.editorUndo.push(sqlInput.value);
      if (state.editorUndo.length > 60) state.editorUndo.shift();
      state.editorRedo = [];
    }
    updateEditorHighlight();
    updateAutocomplete();
  });

  sqlInput.addEventListener('selectionchange', updateRunButtonLabel);
  sqlInput.addEventListener('mouseup', updateRunButtonLabel);
  sqlInput.addEventListener('keyup', updateRunButtonLabel);

  function updateRunButtonLabel() {
    const sel = sqlInput.value.slice(sqlInput.selectionStart, sqlInput.selectionEnd).trim();
    $('btn-run-label').textContent = sel ? 'Run Selection' : 'Run';
  }

  // Schema-aware Autocomplete
  function updateAutocomplete() {
    const box = $('autocomplete-box');
    const pos = sqlInput.selectionStart;
    const before = sqlInput.value.slice(0, pos);
    const match = before.match(/([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z0-9_]*)$/) || before.match(/([A-Za-z_][A-Za-z0-9_]{1,})$/);
    if (!match) { box.hidden = true; return; }

    let items = [];
    let replaceLen = 0;
    if (match[2] !== undefined) {
      // table.col completion
      const tbl = match[1];
      const prefix = match[2].toLowerCase();
      replaceLen = match[2].length;
      const cols = state.schema.columnsByTable[tbl] || [];
      items = cols
        .filter(c => c.name.toLowerCase().startsWith(prefix))
        .map(c => ({ text: c.name, kind: 'COL' }));
    } else {
      const prefix = match[1].toLowerCase();
      replaceLen = match[1].length;
      const tbls = state.schema.tables
        .filter(t => t.toLowerCase().startsWith(prefix) && t.toLowerCase() !== prefix)
        .map(t => ({ text: t, kind: 'TBL' }));
      const cols = [];
      for (const t of state.schema.tables) {
        for (const c of (state.schema.columnsByTable[t] || [])) {
          if (c.name.toLowerCase().startsWith(prefix) && c.name.toLowerCase() !== prefix) {
            cols.push({ text: c.name, kind: 'COL' });
          }
        }
      }
      const kws = [...E.SQL_KEYWORDS]
        .filter(k => k.toLowerCase().startsWith(prefix) && k.toLowerCase() !== prefix)
        .slice(0, 8)
        .map(k => ({ text: k, kind: 'KW' }));
      const seen = new Set();
      items = [...tbls, ...cols, ...kws].filter(i => {
        const k = i.kind + ':' + i.text;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).slice(0, 10);
    }

    if (!items.length) { box.hidden = true; return; }
    box.replaceChildren();
    items.forEach(item => {
      const b = el('button', null, 'ac-item');
      b.onpointerdown = e => e.preventDefault();
      b.append(el('span', item.kind, 'ac-kind'), el('span', item.text));
      b.onclick = () => {
        const start = pos - replaceLen;
        sqlInput.setRangeText(item.text, start, pos, 'end');
        sqlInput.dispatchEvent(new Event('input'));
        box.hidden = true;
      };
      box.append(b);
    });
    box.hidden = false;
  }

  // Editor Toolbar
  $('btn-ed-undo').onclick = () => {
    if (state.editorUndo.length <= 1) return;
    state.editorRedo.push(state.editorUndo.pop());
    sqlInput.value = state.editorUndo[state.editorUndo.length - 1];
    activeTab().content = sqlInput.value;
    updateEditorHighlight();
  };
  $('btn-ed-redo').onclick = () => {
    if (!state.editorRedo.length) return;
    const next = state.editorRedo.pop();
    state.editorUndo.push(next);
    sqlInput.value = next;
    activeTab().content = sqlInput.value;
    updateEditorHighlight();
  };
  $('btn-ed-format').onclick = () => {
    if (!sqlInput.value.trim()) return;
    sqlInput.value = E.formatSQL(sqlInput.value);
    sqlInput.dispatchEvent(new Event('input'));
    toast('Formatted SQL');
  };
  $('btn-ed-clear').onclick = () => {
    sqlInput.value = '';
    sqlInput.dispatchEvent(new Event('input'));
  };
  $('btn-ed-snippets').onclick = () => {
    openSheet('SQL Templates & Snippets', (body, close) => {
      const saved = getSavedSnippets();
      const all = [...saved, ...BUILTIN_SNIPPETS];
      all.forEach(sn => {
        const card = el('div', null, 'hist-card');
        card.append(el('strong', sn.title), el('div', sn.sql, 'hist-sql'));
        const row = el('div', null, 'sheet-actions');
        const ins = el('button', 'Insert in editor', 'btn btn-primary btn-sm');
        ins.onclick = () => {
          sqlInput.value = sn.sql;
          sqlInput.dispatchEvent(new Event('input'));
          close();
        };
        row.append(ins);
        card.append(row);
        body.append(card);
      });
    });
  };
  $('btn-ed-save').onclick = safe(async () => {
    const tab = activeTab();
    if (!tab) return;
    if (!state.folder.configured) {
      const f = await P.pickFolder();
      state.folder = f;
    }
    if (tab.docId) {
      await P.writeFile({ docId: tab.docId, name: tab.name, mime: 'text/plain', content: tab.content });
      tab.dirty = false;
      saveTabsState();
      renderTabs();
      toast(`Saved ${tab.name}`, 'ok');
    } else {
      openSheet('Save .sql file to folder', (body, close) => {
        const f = el('div', null, 'field');
        f.append(el('label', 'Filename'));
        const inp = el('input');
        inp.value = tab.name.endsWith('.sql') ? tab.name : tab.name + '.sql';
        f.append(inp);
        const actions = el('div', null, 'sheet-actions');
        const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
        const save = el('button', 'Save', 'btn btn-primary');
        save.onclick = safe(async () => {
          let fname = inp.value.trim() || 'query.sql';
          if (!fname.endsWith('.sql')) fname += '.sql';
          const res = await P.writeFile({ parentDocId: state.folder.rootDocId, name: fname, mime: 'text/plain', content: tab.content });
          tab.name = fname;
          tab.docId = res.docId;
          tab.dirty = false;
          saveTabsState();
          renderTabs();
          close();
          toast(`Saved ${fname}`, 'ok');
        });
        actions.append(cancel, save);
        body.append(f, actions);
      });
    }
  });

  // Smart Keys Bar
  $('btn-keys-mode').onclick = () => {
    state.keysMode = state.keysMode === 'SQL' ? 'SCHEMA' : 'SQL';
    $('btn-keys-mode').textContent = state.keysMode;
    renderSmartKeys();
  };

  function renderSmartKeys() {
    const wrap = $('smart-keys');
    wrap.replaceChildren();
    const sqlKeys = ['SELECT ', '* ', 'FROM ', 'WHERE ', '= ', '!= ', 'LIKE ', 'IN ()', "''", '(', ')', ', ', ';', 'AND ', 'OR ', 'JOIN ', 'GROUP BY ', 'ORDER BY ', 'LIMIT ', 'IS NULL'];
    let items;
    if (state.keysMode === 'SCHEMA') {
      const colSet = new Set();
      state.schema.tables.forEach(t => (state.schema.columnsByTable[t] || []).forEach(c => colSet.add(c.name)));
      items = [
        ...state.schema.tables.map(t => ({ label: t, insert: t + ' ', isTbl: true })),
        ...[...colSet].slice(0, 20).map(c => ({ label: c, insert: c + ' ', isTbl: false }))
      ];
      if (!items.length) items = [{ label: 'No tables yet', insert: '', isTbl: false }];
    } else {
      items = sqlKeys.map(k => ({ label: k.trim(), insert: k, isTbl: false }));
    }

    items.forEach(k => {
      const b = el('button', k.label, k.isTbl ? 'key-tbl' : '');
      b.onpointerdown = e => e.preventDefault();
      b.onclick = () => {
        if (!k.insert) return;
        const pos = sqlInput.selectionStart;
        sqlInput.setRangeText(k.insert, pos, sqlInput.selectionEnd, 'end');
        if (k.insert === "''" || k.insert === 'IN ()') {
          sqlInput.selectionStart = sqlInput.selectionEnd = sqlInput.selectionStart - 1;
        }
        sqlInput.dispatchEvent(new Event('input'));
      };
      wrap.append(b);
    });
  }

  // ==================== QUERY EXECUTION & DRY RUN ====================
  async function executeSQL(rawSql, forceHold = null, snapLabel = null) {
    if (state.busy) return;
    if (state.pendingDryRun) return toast('Keep or Undo your current Dry Run first.', 'err');

    const statements = E.splitStatements(rawSql);
    if (!statements.length) return toast('Type a SQL query first.', 'err');
    if (statements.some(s => /^(begin|commit|rollback|end|savepoint|release|vacuum|attach|detach)\b/i.test(s))) {
      return toast('Manual transactions, VACUUM and ATTACH are managed automatically by Pestle.', 'err');
    }

    const isWrite = statements.some(s =>
      !/^(select|pragma|explain|values|with)\b/i.test(s) ||
      (/^with\b/i.test(s) && /\b(insert|update|delete)\b/i.test(s))
    );
    const hold = forceHold !== null ? forceHold : (isWrite && $('chk-dryrun').checked);

    state.busy = true;
    $('res-status').textContent = 'Running...';
    try {
      const res = await P.run({
        statements,
        hold,
        limit: state.settings.rowLimit,
        autoSnapshot: isWrite && state.settings.autoSnapshot,
        snapshotLabel: snapLabel || statements[0].slice(0, 48)
      });
      state.lastResults = res.results || [];
      renderResults(state.lastResults, res.changed, res.elapsedMs, rawSql);
      document.dispatchEvent(new Event('pestle:output'));

      if (hold) {
        state.pendingDryRun = true;
        $('dry-banner').hidden = false;
        $('dry-title').textContent = `Dry run: ${res.changed} row(s) affected — not saved yet`;
        $('dry-sub').textContent = statements.length > 1
          ? `${statements.length} statements executed in a held transaction.`
          : statements[0].slice(0, 90);
        $('btn-run').disabled = true;
      } else {
        if (isWrite) await refreshSchema();
        toast(isWrite ? `Saved (${res.changed} row(s) affected)` : `Done in ${res.elapsedMs}ms`, 'ok');
      }

      pushHistory(rawSql, res.elapsedMs, res.results?.[0]?.total ?? res.changed);
      return res;
    } catch (err) {
      $('res-status').textContent = 'Error';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  $('btn-run').onclick = safe(async () => {
    const sel = sqlInput.value.slice(sqlInput.selectionStart, sqlInput.selectionEnd).trim();
    const text = sel || sqlInput.value;
    await executeSQL(text);
  });

  async function settleDryRun(keep) {
    await P.finish({ keep });
    $('res-body').querySelector('summary span')?.append(keep ? ' · kept' : ' · undone');
    $('res-status').textContent = keep ? 'Kept' : 'Undone';
    state.pendingDryRun = false;
    $('dry-banner').hidden = true;
    $('btn-run').disabled = false;
    await refreshSchema();
    if (state.view === 'explore') await loadExploreData();
    toast(keep ? 'Change committed to encrypted jar.' : 'Change undone — zero data modified.', 'ok');
  }

  $('btn-dry-keep').onclick = safe(() => settleDryRun(true));
  $('btn-dry-undo').onclick = safe(() => settleDryRun(false));

  // ==================== DRAGGABLE RESULTS DRAWER ====================
  function renderResults(results, changed, elapsedMs, sql = '') {
    const list = $('res-body');
    if (!results.length && changed == null) {
      list.replaceChildren(el('div', 'Run a query to see its output here.', 'res-placeholder'));
      $('res-status').textContent = 'Ready'; $('res-count').hidden = true; $('res-time').hidden = true; $('res-search-wrap').hidden = true;
      return;
    }
    list.querySelector(':scope > .res-placeholder')?.remove();
    list.querySelectorAll('details').forEach(d => { d.open = false; });
    const body = el('details', null, 'out-card');
    body.open = true;
    const head = el('summary');
    head.append(el('span', sql.trim().replace(/\s+/g, ' ').slice(0, 60)), el('small', results.length ? `${results[0].total} rows · ${elapsedMs} ms` : `${changed} changed · ${elapsedMs} ms`));
    body.append(head);
    list.prepend(body);
    while (list.children.length > 10) list.lastChild.remove();
    $('res-time').hidden = !elapsedMs;
    if (elapsedMs) $('res-time').textContent = `${elapsedMs} ms`;

    if (!results.length) {
      $('res-count').hidden = true;
      $('btn-res-export').hidden = true;
      $('res-search-wrap').hidden = true;
      $('res-status').textContent = changed != null ? `${changed} row(s) affected` : 'Ready';
      body.append(el('div', changed != null ? 'Query executed successfully. No result rows returned.' : 'Run a query to inspect results here. Tap any cell to copy or inspect JSON.', 'res-placeholder'));
      return;
    }

    const first = results[0];
    $('res-status').textContent = results.length > 1 ? `${results.length} result sets` : 'Results';
    $('res-count').hidden = false;
    $('res-count').textContent = first.truncated ? `${first.rows.length} / ${first.total} rows` : `${first.total} rows`;
    $('btn-res-export').hidden = true;
    $('res-search-wrap').hidden = false;
    $('res-search').value = '';

    results.forEach(res => {
      const table = el('table', null, 'data-table');
      const thead = el('thead');
      const trH = el('tr');
      const tbody = el('tbody');
      const rowsCopy = res.rows.map(r => [...r]);

      const fillRows = () => {
        tbody.replaceChildren();
        const q = ($('res-search').value || '').trim().toLowerCase();
        rowsCopy.forEach(r => {
          if (q && !r.some(v => String(v ?? '').toLowerCase().includes(q))) return;
          const tr = el('tr');
          r.forEach((v, ci) => {
            const td = el('td', v === null || v === undefined ? 'NULL' : String(v), v === null ? 'cell-null' : '');
            td.onclick = () => openCellInspector(res.columns[ci], v);
            tr.append(td);
          });
          tbody.append(tr);
        });
      };

      res.columns.forEach((col, ci) => {
        const th = el('th');
        th.append(el('span', col), el('span', '⇅', 'sort-arrow'));
        let dir = 1;
        th.onclick = () => {
          rowsCopy.sort((a, b) => dir * String(a[ci] ?? '').localeCompare(String(b[ci] ?? ''), undefined, { numeric: true }));
          dir = -dir;
          trH.querySelectorAll('th').forEach(x => x.classList.remove('sort-asc', 'sort-desc'));
          th.classList.add(dir < 0 ? 'sort-asc' : 'sort-desc');
          fillRows();
        };
        trH.append(th);
      });
      thead.append(trH);
      table.append(thead, tbody);
      fillRows();
      const save = el('button', 'Export this table', 'mini-btn');
      save.onclick = () => openExportDataSheet('query_result', res.columns, res.rows);
      body.append(save, table);
    });
  }

  $('res-search').oninput = () => {
    const q = ($('res-search').value || '').trim().toLowerCase();
    $('res-body').querySelectorAll('tbody tr').forEach(tr => {
      tr.hidden = !!q && !tr.textContent.toLowerCase().includes(q);
    });
  };

  $('btn-res-export').hidden = true;

  // Draggable Results Handle
  (() => {
    const drawer = $('results-drawer');
    const handle = $('results-handle');
    let startY = 0, startH = 0, dragging = false;

    handle.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      dragging = true;
      startY = e.clientY;
      startH = drawer.getBoundingClientRect().height;
      drawer.classList.remove('is-collapsed', 'is-expanded');
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dy = startY - e.clientY;
      const maxH = $('view-work').getBoundingClientRect().height * 0.78;
      const nextH = Math.max(46, Math.min(maxH, startH + dy));
      drawer.style.height = nextH + 'px';
    });
    handle.addEventListener('pointerup', () => { dragging = false; });

    $('btn-res-expand').onclick = () => {
      drawer.style.height = '';
      if (drawer.classList.contains('is-expanded')) drawer.classList.remove('is-expanded');
      else { drawer.classList.remove('is-collapsed'); drawer.classList.add('is-expanded'); }
    };
  })();

  function openCellInspector(colName, value) {
    openSheet(`Column: ${colName}`, (body, close) => {
      let display = value === null || value === undefined ? 'NULL' : String(value);
      let isJson = false;
      if (typeof value === 'string' && (value.trim().startsWith('{') || value.trim().startsWith('['))) {
        try { display = JSON.stringify(JSON.parse(value), null, 2); isJson = true; } catch {}
      }
      if (isJson) body.append(el('span', 'Formatted JSON', 'pill pill-accent'));
      const pre = el('pre', display, 'ddl-pre');
      pre.style.maxHeight = '45dvh';
      body.append(pre);

      const actions = el('div', null, 'sheet-actions');
      const copyBtn = el('button', 'Copy value', 'btn btn-primary');
      copyBtn.onclick = async () => {
        try { await navigator.clipboard.writeText(display); toast('Copied to clipboard', 'ok'); }
        catch { toast('Copy not available in this WebView', 'err'); }
        close();
      };
      actions.append(copyBtn);
      body.append(actions);
    });
  }

  // ==================== EXPLORE SCREEN (SCREENSHOT-INSPIRED) ====================
  async function loadExplore() {
    await refreshSchema();
    const sel = $('exp-table-select');
    sel.replaceChildren();
    if (!state.schema.tables.length) {
      sel.append(new Option('No tables yet', ''));
      $('exp-grid-wrap').replaceChildren(el('div', 'Create a table with + or import a CSV/JSON file to explore data.', 'res-placeholder'));
      $('exp-chips-bar').hidden = true;
      $('exp-count-badge').textContent = '0';
      return;
    }
    state.schema.tables.forEach(t => sel.append(new Option(t, t)));
    if (!state.explore.table || !state.schema.tables.includes(state.explore.table)) {
      state.explore.table = state.schema.tables[0];
      resetExploreFilters();
    }
    sel.value = state.explore.table;
    if (state.explore.subtab === 'data') await loadExploreData();
    else await loadExploreStructure();
  }

  function resetExploreFilters() {
    state.explore.page = 1;
    state.explore.search = '';
    state.explore.sortCol = '';
    state.explore.sortDir = 'ASC';
    state.explore.activeChips = new Set();
    state.explore.customFilters = [];
    state.explore.selectedRowIds = new Set();
    state.explore.hiddenCols = new Set();
    $('exp-search').value = '';
  }

  $('exp-table-select').onchange = safe(async () => {
    state.explore.table = $('exp-table-select').value;
    resetExploreFilters();
    if (state.explore.subtab === 'data') await loadExploreData();
    else await loadExploreStructure();
  });

  $('exp-tab-data').onclick = safe(async () => {
    state.explore.subtab = 'data';
    $('exp-tab-data').classList.add('active');
    $('exp-tab-struct').classList.remove('active');
    $('exp-data-panel').hidden = false;
    $('exp-struct-panel').hidden = true;
    await loadExploreData();
  });

  $('exp-tab-struct').onclick = safe(async () => {
    state.explore.subtab = 'struct';
    $('exp-tab-struct').classList.add('active');
    $('exp-tab-data').classList.remove('active');
    $('exp-data-panel').hidden = true;
    $('exp-struct-panel').hidden = false;
    await loadExploreStructure();
  });

  function buildExploreWhere() {
    const clauses = [];
    const ex = state.explore;
    if (ex.chipCol && ex.activeChips.size > 0) {
      const vals = [...ex.activeChips].map(E.sqlLiteral).join(', ');
      clauses.push(`${E.quoteIdent(ex.chipCol)} IN (${vals})`);
    }
    for (const f of ex.customFilters) {
      if (f.op === 'IS NULL' || f.op === 'IS NOT NULL') {
        clauses.push(`${E.quoteIdent(f.col)} ${f.op}`);
      } else if (f.op === 'LIKE') {
        clauses.push(`${E.quoteIdent(f.col)} LIKE ${E.sqlLiteral('%' + f.val + '%')}`);
      } else {
        clauses.push(`${E.quoteIdent(f.col)} ${f.op} ${E.sqlLiteral(f.val)}`);
      }
    }
    return clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  }

  async function detectFilterChipColumn(tbl, cols) {
    // Pick first text-like non-PK column with 2..10 distinct values (like "department" in the reference screenshot!)
    const candidates = cols.filter(c => !c.pk && !/email|phone|json|id$|date|time|body|desc/i.test(c.name));
    for (const c of candidates.slice(0, 5)) {
      try {
        const r = await P.run({ statements: [`SELECT DISTINCT ${E.quoteIdent(c.name)} FROM ${E.quoteIdent(tbl)} WHERE ${E.quoteIdent(c.name)} IS NOT NULL LIMIT 12`], hold: false });
        const vals = (r.results?.[0]?.rows || []).map(x => String(x[0])).filter(Boolean);
        if (vals.length >= 2 && vals.length <= 10) {
          return { col: c.name, values: vals };
        }
      } catch {}
    }
    return { col: '', values: [] };
  }

  async function loadExploreData() {
    const ex = state.explore;
    const tbl = ex.table;
    if (!tbl) return;
    const cols = state.schema.columnsByTable[tbl] || [];
    ex.columns = cols;
    ex.pkCol = cols.find(c => c.pk)?.name || cols[0]?.name || null;
    ex.safeKey = cols.filter(c => c.pk).length === 1;

    // Detect categorical filter chip column on table load
    if (!ex.chipCol || !cols.some(c => c.name === ex.chipCol)) {
      const det = await detectFilterChipColumn(tbl, cols);
      ex.chipCol = det.col;
      ex.chipValues = det.values;
    }

    const whereSql = buildExploreWhere();
    const orderSql = ex.sortCol ? ` ORDER BY ${E.quoteIdent(ex.sortCol)} ${ex.sortDir}` : '';
    const offset = (ex.page - 1) * ex.pageSize;

    const [cntRes, dataRes] = await Promise.all([
      P.run({ statements: [`SELECT COUNT(*) AS count FROM ${E.quoteIdent(tbl)}${whereSql}`], hold: false }),
      P.run({ statements: [`SELECT * FROM ${E.quoteIdent(tbl)}${whereSql}${orderSql} LIMIT ${ex.pageSize} OFFSET ${offset}`], hold: false })
    ]);

    ex.total = Number(cntRes.results?.[0]?.rows?.[0]?.[0] || 0);
    const res = dataRes.results?.[0] || { columns: cols.map(c => c.name), rows: [] };
    ex.rows = res.rows;

    renderExploreChips();
    renderExploreGrid(res.columns);
  }

  function renderExploreChips() {
    const ex = state.explore;
    const bar = $('exp-chips-bar');
    bar.replaceChildren();
    const hasAuto = ex.chipCol && ex.chipValues.length > 0;
    const hasCustom = ex.customFilters.length > 0;
    bar.hidden = !hasAuto && !hasCustom;
    if (bar.hidden) return;

    if (hasAuto) {
      bar.append(el('span', `${ex.chipCol} is`, 'chips-label'));
      ex.chipValues.forEach((val, idx) => {
        const chip = el('button', val, `fchip badge-c${idx % 6}` + (ex.activeChips.has(val) ? ' active' : ''));
        chip.onclick = safe(async () => {
          if (ex.activeChips.has(val)) ex.activeChips.delete(val);
          else ex.activeChips.add(val);
          ex.page = 1;
          await loadExploreData();
        });
        bar.append(chip);
      });
    }

    ex.customFilters.forEach((f, idx) => {
      const lbl = f.op.includes('NULL') ? `${f.col} ${f.op} ×` : `${f.col} ${f.op} ${f.val} ×`;
      const chip = el('button', lbl, 'fchip badge-c3 active');
      chip.onclick = safe(async () => {
        ex.customFilters.splice(idx, 1);
        ex.page = 1;
        await loadExploreData();
      });
      bar.append(chip);
    });

    if (ex.activeChips.size > 0 || ex.customFilters.length > 0) {
      const clr = el('button', 'Reset', 'mini-btn');
      clr.onclick = safe(async () => {
        ex.activeChips.clear();
        ex.customFilters = [];
        ex.page = 1;
        await loadExploreData();
      });
      bar.append(clr);
    }
  }

  function renderExploreGrid(colNames) {
    const ex = state.explore;
    const q = (ex.search || '').trim().toLowerCase();
    const visibleRows = ex.rows.filter(r => !q || r.some(v => String(v ?? '').toLowerCase().includes(q)));

    $('exp-count-badge').textContent = String(q ? visibleRows.length : ex.total);
    const totalPages = Math.max(1, Math.ceil(ex.total / ex.pageSize));
    $('exp-page-info').textContent = `${ex.page} / ${totalPages}`;
    $('btn-exp-prev').disabled = ex.page <= 1;
    $('btn-exp-next').disabled = ex.page >= totalPages;

    const visCols = colNames.map((name, idx) => ({ name, idx })).filter(c => !ex.hiddenCols.has(c.name));
    const pkIdx = Math.max(0, colNames.indexOf(ex.pkCol));

    const wrap = $('exp-grid-wrap');
    wrap.replaceChildren();
    if (!visibleRows.length) {
      wrap.append(el('div', 'No matching rows found.', 'res-placeholder'));
      updateBulkBar();
      return;
    }

    const table = el('table', null, 'data-table');
    const thead = el('thead');
    const trH = el('tr');

    // Select-all checkbox
    const thChk = el('th', null, 'cell-chk');
    const allChk = el('input'); allChk.type = 'checkbox';
    allChk.checked = visibleRows.length > 0 && visibleRows.every(r => ex.selectedRowIds.has(String(r[pkIdx])));
    allChk.onchange = () => {
      visibleRows.forEach(r => {
        const key = String(r[pkIdx]);
        if (allChk.checked) ex.selectedRowIds.add(key);
        else ex.selectedRowIds.delete(key);
      });
      renderExploreGrid(colNames);
    };
    thChk.append(allChk);
    trH.append(thChk);

    visCols.forEach(c => {
      const th = el('th');
      if (ex.sortCol === c.name) th.classList.add(ex.sortDir === 'ASC' ? 'sort-asc' : 'sort-desc');
      th.append(el('span', c.name), el('span', ex.sortCol === c.name ? (ex.sortDir === 'ASC' ? '↑' : '↓') : '⇅', 'sort-arrow'));
      th.onclick = safe(async () => {
        if (ex.sortCol === c.name) ex.sortDir = ex.sortDir === 'ASC' ? 'DESC' : 'ASC';
        else { ex.sortCol = c.name; ex.sortDir = 'ASC'; }
        await loadExploreData();
      });
      trH.append(th);
    });
    thead.append(trH);

    const tbody = el('tbody');
    visibleRows.forEach(row => {
      const key = String(row[pkIdx]);
      const isSel = ex.selectedRowIds.has(key);
      const tr = el('tr', null, isSel ? 'is-selected' : '');

      const tdChk = el('td', null, 'cell-chk');
      const chk = el('input'); chk.type = 'checkbox'; chk.checked = isSel;
      chk.onclick = e => e.stopPropagation();
      chk.onchange = () => {
        if (chk.checked) ex.selectedRowIds.add(key);
        else ex.selectedRowIds.delete(key);
        tr.classList.toggle('is-selected', chk.checked);
        updateBulkBar();
      };
      tdChk.append(chk);
      tr.append(tdChk);

      visCols.forEach(c => {
        const val = row[c.idx];
        const td = el('td');
        if (val === null || val === undefined) {
          td.textContent = 'NULL';
          td.className = 'cell-null';
        } else if (c.name === ex.chipCol && ex.chipValues.includes(String(val))) {
          const ci = ex.chipValues.indexOf(String(val));
          td.append(el('span', String(val), `cell-badge badge-c${ci % 6}`));
        } else if (typeof val === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          td.textContent = val;
          td.className = 'cell-email';
        } else {
          td.textContent = String(val);
        }
        td.onclick = () => openRowInspector(colNames, row, pkIdx);
        tr.append(td);
      });
      tbody.append(tr);
    });

    table.append(thead, tbody);
    wrap.append(table);
    updateBulkBar();
  }

  function updateBulkBar() {
    const n = state.explore.selectedRowIds.size;
    $('exp-bulk-bar').hidden = n === 0;
    $('exp-bulk-count').textContent = `${n} row${n === 1 ? '' : 's'} selected`;
  }

  // Row Inspector & Editor Sheet (adapted from screenshot right panel!)
  function openRowInspector(colNames, row, pkIdx) {
    const ex = state.explore;
    const pkCol = colNames[pkIdx];
    const pkVal = row[pkIdx];

    openSheet(`Row Inspector (${ex.table})`, (body, close) => {
      const inputs = {};
      colNames.forEach((col, i) => {
        const meta = ex.columns.find(c => c.name === col) || { type: 'TEXT' };
        const f = el('div', null, 'field');
        const lbl = el('label');
        lbl.append(el('span', col), el('span', meta.type + (meta.pk ? ' · PK' : ''), 'col-type-tag'));
        const isLong = String(row[i] ?? '').length > 50 || String(row[i] ?? '').startsWith('{');
        const inp = el(isLong ? 'textarea' : 'input');
        inp.value = row[i] === null || row[i] === undefined ? '' : String(row[i]);
        inp.placeholder = row[i] === null ? 'NULL' : '';
        inputs[col] = { inp, orig: row[i] };
        f.append(lbl, inp);
        body.append(f);
      });

      const actions = el('div', null, 'sheet-actions');
      const delBtn = el('button', 'Delete row', 'btn btn-danger-outline');
      delBtn.onclick = safe(async () => {
        const where = ex.safeKey ? `${E.quoteIdent(pkCol)} = ${E.sqlLiteral(pkVal)}` : colNames.map(c => inputs[c].orig === null ? `${E.quoteIdent(c)} IS NULL` : `${E.quoteIdent(c)} = ${E.sqlLiteral(inputs[c].orig)}`).join(' AND ');
        const sql = `DELETE FROM ${E.quoteIdent(ex.table)} WHERE ${where};`;
        close();
        setView('work');
        await executeSQL(sql, true, `Delete row from ${ex.table}`);
      });

      const saveBtn = el('button', 'Save (Dry Run)', 'btn btn-primary');
      saveBtn.onclick = safe(async () => {
        const sets = [];
        for (const col of colNames) {
          const { inp, orig } = inputs[col];
          const nextVal = inp.value === '' && orig === null ? null : inp.value;
          if (String(nextVal ?? '') !== String(orig ?? '')) {
            sets.push(`${E.quoteIdent(col)} = ${nextVal === '' ? 'NULL' : E.sqlLiteral(nextVal)}`);
          }
        }
        if (!sets.length) { close(); return toast('No changes made.'); }
        const where = ex.safeKey ? `${E.quoteIdent(pkCol)} = ${E.sqlLiteral(pkVal)}` : colNames.map(c => inputs[c].orig === null ? `${E.quoteIdent(c)} IS NULL` : `${E.quoteIdent(c)} = ${E.sqlLiteral(inputs[c].orig)}`).join(' AND ');
        const sql = `UPDATE ${E.quoteIdent(ex.table)} SET ${sets.join(', ')} WHERE ${where};`;
        close();
        setView('work');
        await executeSQL(sql, true, `Edit row in ${ex.table}`);
      });

      actions.append(delBtn, saveBtn);
      body.append(actions);
    });
  }

  // Explore Toolbar Handlers
  $('exp-search').oninput = () => {
    state.explore.search = $('exp-search').value;
    const cols = state.explore.columns.map(c => c.name);
    renderExploreGrid(cols);
  };
  $('btn-exp-refresh').onclick = safe(loadExploreData);
  $('btn-exp-prev').onclick = safe(async () => { if (state.explore.page > 1) { state.explore.page--; await loadExploreData(); } });
  $('btn-exp-next').onclick = safe(async () => { state.explore.page++; await loadExploreData(); });

  $('btn-exp-export').onclick = () => {
    const ex = state.explore;
    if (!ex.table) return;
    openExportDataSheet(ex.table, ex.columns.map(c => c.name), ex.rows);
  };

  $('btn-exp-filter').onclick = () => {
    const ex = state.explore;
    if (!ex.columns.length) return;
    openSheet('Add Filter', (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Column'));
      const colSel = el('select');
      ex.columns.forEach(c => colSel.append(new Option(c.name, c.name)));
      f1.append(colSel);

      const f2 = el('div', null, 'field');
      f2.append(el('label', 'Operator'));
      const opSel = el('select');
      ['=', '!=', 'LIKE', '>', '<', '>=', '<=', 'IS NULL', 'IS NOT NULL'].forEach(o => opSel.append(new Option(o, o)));
      f2.append(opSel);

      const f3 = el('div', null, 'field');
      f3.append(el('label', 'Value'));
      const valIn = el('input');
      valIn.placeholder = 'Filter value';
      f3.append(valIn);
      opSel.onchange = () => { f3.hidden = opSel.value.includes('NULL'); };

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const add = el('button', 'Apply filter', 'btn btn-primary');
      add.onclick = safe(async () => {
        ex.customFilters.push({ col: colSel.value, op: opSel.value, val: valIn.value });
        ex.page = 1;
        close();
        await loadExploreData();
      });
      actions.append(cancel, add);
      body.append(f1, f2, f3, actions);
    });
  };

  $('btn-exp-cols').onclick = () => {
    const ex = state.explore;
    openSheet('Visible Columns', (body) => {
      ex.columns.forEach(c => {
        const row = el('label', null, 'col-vis-row');
        const left = el('div');
        left.append(el('strong', c.name + ' '), el('span', c.type, 'col-type-tag'));
        const chk = el('input');
        chk.type = 'checkbox';
        chk.checked = !ex.hiddenCols.has(c.name);
        chk.onchange = () => {
          if (chk.checked) ex.hiddenCols.delete(c.name);
          else ex.hiddenCols.add(c.name);
          renderExploreGrid(ex.columns.map(x => x.name));
        };
        row.append(left, chk);
        body.append(row);
      });
    });
  };

  $('btn-bulk-clear').onclick = () => {
    state.explore.selectedRowIds.clear();
    renderExploreGrid(state.explore.columns.map(c => c.name));
  };
  $('btn-bulk-export').onclick = () => {
    const ex = state.explore;
    const cols = ex.columns.map(c => c.name);
    const pkIdx = Math.max(0, cols.indexOf(ex.pkCol));
    const selRows = ex.rows.filter(r => ex.selectedRowIds.has(String(r[pkIdx])));
    openExportDataSheet(`${ex.table}_selected`, cols, selRows);
  };
  $('btn-bulk-delete').onclick = safe(async () => {
    const ex = state.explore;
    if (!ex.selectedRowIds.size || !ex.pkCol) return;
    if (!ex.safeKey) return toast('No single primary key: delete these rows one at a time.', true);
    const vals = [...ex.selectedRowIds].map(E.sqlLiteral).join(', ');
    const sql = `DELETE FROM ${E.quoteIdent(ex.table)} WHERE ${E.quoteIdent(ex.pkCol)} IN (${vals});`;
    ex.selectedRowIds.clear();
    setView('work');
    await executeSQL(sql, true, `Bulk delete from ${ex.table}`);
  });

  $('btn-exp-add-row').onclick = () => {
    const ex = state.explore;
    if (!ex.table || !ex.columns.length) return;
    openSheet(`Add row to ${ex.table}`, (body, close) => {
      const inputs = {};
      ex.columns.forEach(c => {
        const f = el('div', null, 'field');
        const lbl = el('label');
        lbl.append(el('span', c.name), el('span', c.type + (c.pk ? ' · PK (optional)' : ''), 'col-type-tag'));
        const inp = el('input');
        inp.placeholder = c.pk ? 'Auto' : (c.dflt ? `Default: ${c.dflt}` : 'NULL');
        inputs[c.name] = inp;
        f.append(lbl, inp);
        body.append(f);
      });
      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const save = el('button', 'Insert (Dry Run)', 'btn btn-primary');
      save.onclick = safe(async () => {
        const cols = [], vals = [];
        for (const c of ex.columns) {
          const v = inputs[c.name].value;
          if (v === '') continue;
          cols.push(E.quoteIdent(c.name));
          vals.push(/INTEGER|REAL|NUMERIC/i.test(c.type) && /^-?\d+(\.\d+)?$/.test(v) ? v : E.sqlLiteral(v));
        }
        const sql = cols.length
          ? `INSERT INTO ${E.quoteIdent(ex.table)} (${cols.join(', ')}) VALUES (${vals.join(', ')});`
          : `INSERT INTO ${E.quoteIdent(ex.table)} DEFAULT VALUES;`;
        close();
        setView('work');
        await executeSQL(sql, true, `Insert row into ${ex.table}`);
      });
      actions.append(cancel, save);
      body.append(actions);
    });
  };

  $('btn-exp-new-table').onclick = () => {
    openSheet('Quick Table Creator', (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Table name'));
      const tblIn = el('input'); tblIn.placeholder = 'e.g. expenses';
      f1.append(tblIn);

      const f2 = el('div', null, 'field');
      f2.append(el('label', 'Columns (one per line: name TYPE)'));
      const colsIn = el('textarea');
      colsIn.value = 'id INTEGER PRIMARY KEY AUTOINCREMENT\ntitle TEXT NOT NULL\ncategory TEXT\namount REAL';
      f2.append(colsIn);

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const create = el('button', 'Create (Dry Run)', 'btn btn-primary');
      create.onclick = safe(async () => {
        const name = tblIn.value.trim();
        if (!name) return toast('Enter a table name.', 'err');
        const lines = colsIn.value.split('\n').map(l => l.trim()).filter(Boolean);
        const sql = `CREATE TABLE ${E.quoteIdent(name)} (\n  ${lines.join(',\n  ')}\n);`;
        close();
        setView('work');
        await executeSQL(sql, true, `Create table ${name}`);
      });
      actions.append(cancel, create);
      body.append(f1, f2, actions);
    });
  };

  async function loadExploreStructure() {
    const tbl = state.explore.table;
    const panel = $('exp-struct-panel');
    panel.replaceChildren();
    if (!tbl) return;

    const [ddlRes, fkRes, idxRes] = await Promise.all([
      P.run({ statements: [`SELECT sql FROM sqlite_master WHERE name = ${E.sqlLiteral(tbl)}`], hold: false }),
      P.run({ statements: [`PRAGMA foreign_key_list(${E.quoteIdent(tbl)})`], hold: false }).catch(() => ({ results: [] })),
      P.run({ statements: [`PRAGMA index_list(${E.quoteIdent(tbl)})`], hold: false }).catch(() => ({ results: [] }))
    ]);

    const secCols = el('div', null, 'struct-section');
    secCols.append(el('h4', 'Columns'));
    const t = el('table', null, 'data-table');
    const th = el('thead');
    const trH = el('tr');
    ['Column', 'Type', 'Flags', 'Default'].forEach(h => trH.append(el('th', h)));
    th.append(trH);
    const tb = el('tbody');
    (state.schema.columnsByTable[tbl] || []).forEach(c => {
      const tr = el('tr');
      const flags = [c.pk ? 'PK' : '', c.notnull ? 'NOT NULL' : ''].filter(Boolean).join(' · ') || '—';
      tr.append(el('td', c.name), el('td', c.type), el('td', flags), el('td', c.dflt ?? 'NULL', c.dflt == null ? 'cell-null' : ''));
      tb.append(tr);
    });
    t.append(th, tb);
    secCols.append(t);
    panel.append(secCols);

    const fks = fkRes.results?.[0]?.rows || [];
    const secFk = el('div', null, 'struct-section');
    secFk.append(el('h4', `Foreign Keys (${fks.length})`));
    if (!fks.length) secFk.append(el('p', 'No foreign keys defined.', 'muted-text'));
    else fks.forEach(fk => secFk.append(el('div', `${fk[3]} → ${fk[2]}.${fk[4]}`, 'muted-text')));
    panel.append(secFk);

    const idxs = idxRes.results?.[0]?.rows || [];
    const secIdx = el('div', null, 'struct-section');
    secIdx.append(el('h4', `Indexes (${idxs.length})`));
    if (!idxs.length) secIdx.append(el('p', 'No custom indexes.', 'muted-text'));
    else idxs.forEach(ix => secIdx.append(el('div', `${ix[1]} ${ix[2] ? '(UNIQUE)' : ''}`, 'muted-text')));
    panel.append(secIdx);

    const ddl = ddlRes.results?.[0]?.rows?.[0]?.[0] || '-- DDL unavailable';
    const secDdl = el('div', null, 'struct-section');
    secDdl.append(el('h4', 'Table DDL'), el('pre', ddl, 'ddl-pre'));
    panel.append(secDdl);
  }

  // ==================== IMPORT & EXPORT HUB ====================
  $('btn-import-data').onclick = () => openImportIntoDbSheet();
  $('btn-db-io').onclick = () => {
    openSheet('Import & Export', (body, close) => {
      const list = el('div', null, 'action-list');
      const add = (label, fn) => {
        const b = el('button', null, 'action-list-btn');
        b.append(el('span', label), el('span', '›'));
        b.onclick = safe(async () => { close(); await fn(); });
        list.append(b);
      };
      add('Import .csv / .json / .sql into database', () => openImportIntoDbSheet());
      add('Export full database as .sql dump', () => exportFullSqlDump());
      add('Backup encrypted .db to folder', async () => {
        const r = await P.exportJar({ name: state.currentJar, mode: 'encrypted' });
        toast(`Saved ${r.fileName}`, 'ok');
      });
      add('Export decrypted .db (for PC)', () => promptExportDecrypted(state.currentJar));
      body.append(list);
    });
  };

  async function openImportIntoDbSheet(prefilled = null) {
    let fileObj = prefilled;
    if (!fileObj) {
      fileObj = await P.pickFileText();
    }
    const ext = (fileObj.name.split('.').pop() || '').toLowerCase();
    if (ext === 'sql') {
      openSheet(`Import SQL: ${fileObj.name}`, (body, close) => {
        const pre = el('pre', fileObj.content.slice(0, 1200), 'ddl-pre');
        pre.style.maxHeight = '32dvh';
        body.append(pre);
        const actions = el('div', null, 'sheet-actions');
        const openTab = el('button', 'Open in Editor', 'btn btn-secondary');
        openTab.onclick = () => { close(); openSqlInNewTab(fileObj.name, fileObj.content); };
        const runNow = el('button', 'Run (Dry Run)', 'btn btn-primary');
        runNow.onclick = safe(async () => {
          close();
          setView('work');
          await executeSQL(fileObj.content, true, `Import ${fileObj.name}`);
        });
        actions.append(openTab, runNow);
        body.append(actions);
      });
      return;
    }

    let columns = [], dataRows = [];
    if (ext === 'json') {
      const parsed = JSON.parse(fileObj.content);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      if (!arr.length || typeof arr[0] !== 'object') throw new Error('JSON must be an array of objects.');
      const keySet = new Set();
      arr.forEach(o => Object.keys(o || {}).forEach(k => keySet.add(k)));
      columns = [...keySet];
      dataRows = arr.map(o => columns.map(k => {
        const v = o?.[k];
        return (v !== null && typeof v === 'object') ? JSON.stringify(v) : v;
      }));
    } else {
      const parsed = E.parseCSV(fileObj.content);
      if (parsed.length < 2) throw new Error('CSV needs a header row and at least 1 data row.');
      columns = parsed[0];
      dataRows = parsed.slice(1);
    }

    const defaultTable = fileObj.name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_') || 'imported_data';
    openSheet(`Import ${ext.toUpperCase()} (${dataRows.length} rows)`, (body, close) => {
      const f1 = el('div', null, 'field');
      f1.append(el('label', 'Target table name'));
      const tblIn = el('input'); tblIn.value = defaultTable;
      f1.append(tblIn);

      const f2 = el('label', null, 'toggle-row');
      f2.append(el('span', 'Create table if it does not exist'));
      const createChk = el('input'); createChk.type = 'checkbox'; createChk.checked = true;
      f2.append(createChk);

      const preview = el('pre', `Columns: ${columns.join(', ')}\nPreview row 1: ${JSON.stringify(dataRows[0])}`, 'ddl-pre');
      body.append(f1, f2, preview);

      const actions = el('div', null, 'sheet-actions');
      const cancel = el('button', 'Cancel', 'btn btn-ghost'); cancel.onclick = close;
      const go = el('button', `Import ${dataRows.length} rows (Dry Run)`, 'btn btn-primary');
      go.onclick = safe(async () => {
        const stmts = E.buildImportStatements(tblIn.value.trim() || defaultTable, columns, dataRows, createChk.checked);
        close();
        setView('work');
        await executeSQL(stmts.join(';\n'), true, `Import ${fileObj.name}`);
      });
      actions.append(cancel, go);
      body.append(actions);
    });
  }

  function openExportDataSheet(baseName, columns, rows) {
    openSheet(`Export (${rows.length} rows)`, (body, close) => {
      const formats = [
        { id: 'csv', label: 'CSV (.csv)', ext: 'csv', mime: 'text/csv', build: () => E.toCSV(columns, rows) },
        { id: 'json', label: 'JSON (.json)', ext: 'json', mime: 'application/json', build: () => E.toJSON(columns, rows) },
        { id: 'sql', label: 'SQL INSERTs (.sql)', ext: 'sql', mime: 'text/plain', build: () => E.toInsertSQL(baseName, columns, rows) },
        { id: 'md', label: 'Markdown Table (.md)', ext: 'md', mime: 'text/markdown', build: () => E.toMarkdown(columns, rows) }
      ];

      formats.forEach(fmt => {
        const row = el('div', null, 'col-vis-row');
        row.append(el('strong', fmt.label));
        const btns = el('div', null, 'bulk-actions');

        const cp = el('button', 'Copy', 'mini-btn');
        cp.onclick = safe(async () => {
          await navigator.clipboard.writeText(fmt.build());
          toast(`Copied ${fmt.id.toUpperCase()}`, 'ok');
          close();
        });

        const sv = el('button', 'Save to Folder', 'mini-btn');
        sv.onclick = safe(async () => {
          if (!state.folder.configured) state.folder = await P.pickFolder();
          const fname = `${baseName}_${Date.now()}.${fmt.ext}`;
          await P.writeFile({ parentDocId: state.folder.rootDocId, name: fname, mime: fmt.mime, content: fmt.build() });
          toast(`Saved ${fname}`, 'ok');
          close();
        });

        btns.append(cp, sv);
        row.append(btns);
        body.append(row);
      });
    });
  }

  async function exportFullSqlDump() {
    if (!state.folder.configured) state.folder = await P.pickFolder();
    const lines = [`-- Pestle SQL Dump for ${state.currentJar}`, `-- Generated ${new Date().toISOString()}`, ''];
    const master = await P.run({ statements: ["SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name <> 'android_metadata' ORDER BY type DESC, name"], hold: false });
    const objs = master.results?.[0]?.rows || [];
    for (const [type, name, ddl] of objs) {
      lines.push(ddl + ';');
      if (type === 'table') {
        const data = await P.run({ statements: [`SELECT * FROM ${E.quoteIdent(name)}`], hold: false, limit: 5000 });
        const r = data.results?.[0];
        if (r && r.rows.length) {
          lines.push(E.toInsertSQL(name, r.columns, r.rows));
        }
      }
      lines.push('');
    }
    const fname = `${state.currentJar}_dump_${Date.now()}.sql`;
    await P.writeFile({ parentDocId: state.folder.rootDocId, name: fname, mime: 'text/plain', content: lines.join('\n') });
    toast(`Exported ${fname}`, 'ok');
  }

  // ==================== TIME MACHINE (ENCRYPTED SNAPSHOTS) ====================
  $('btn-timemachine').onclick = safe(openTimeMachine);

  async function openTimeMachine() {
    if (!state.currentJar) return;
    const { snapshots } = await P.listSnapshots({ name: state.currentJar });
    openSheet(`Time Machine · ${state.currentJar}`, (body, close) => {
      const topRow = el('div', null, 'sheet-actions');
      const snapBtn = el('button', '+ Create encrypted snapshot', 'btn btn-primary');
      snapBtn.onclick = safe(async () => {
        await P.createSnapshot({ name: state.currentJar, label: 'Manual checkpoint' });
        toast('Encrypted snapshot saved.', 'ok');
        close();
        openTimeMachine();
      });
      topRow.append(snapBtn);
      body.append(topRow);

      if (!snapshots.length) {
        body.append(el('p', 'No snapshots yet. Enable Auto-snapshot in Settings or tap above to save a restore point.', 'muted-text'));
        return;
      }
      snapshots.forEach(s => {
        const card = el('div', null, 'hist-card');
        card.append(el('strong', s.label || 'Snapshot'));
        const foot = el('div', null, 'hist-foot');
        foot.append(el('span', `${new Date(s.timestamp).toLocaleString()} · ${E.formatBytes(s.size)}`));
        const btns = el('div', null, 'bulk-actions');
        const rest = el('button', 'Restore', 'mini-btn');
        rest.onclick = safe(async () => {
          await P.restoreSnapshot({ name: state.currentJar, id: s.id });
          await refreshSchema();
          if (state.view === 'explore') await loadExploreData();
          close();
          toast('Restored jar from encrypted snapshot.', 'ok');
        });
        const del = el('button', '×', 'mini-btn mini-btn-danger');
        del.onclick = safe(async () => {
          await P.deleteSnapshot({ name: state.currentJar, id: s.id });
          close();
          openTimeMachine();
        });
        btns.append(rest, del);
        foot.append(btns);
        card.append(foot);
        body.append(card);
      });
    });
  }

  // ==================== FILES (WORKSPACE FOLDER + BROWSER) ====================
  async function loadFilesView() {
    state.folder = await P.getFolder().catch(() => ({ configured: false }));
    $('files-setup').hidden = state.folder.configured;
    $('files-browser').hidden = !state.folder.configured;
    if (!state.folder.configured) return;
    if (!state.files.stack.length) {
      state.files.stack = [{ docId: state.folder.rootDocId, name: state.folder.name || 'Pestle' }];
    }
    await refreshFilesList();
  }

  async function refreshFilesList() {
    const cur = state.files.stack[state.files.stack.length - 1];
    const r = await P.listDir({ docId: cur.docId });
    state.files.items = r.items || [];
    renderFilesList();
  }

  function renderFilesList() {
    const bc = $('files-breadcrumb');
    bc.replaceChildren();
    state.files.stack.forEach((crumb, idx) => {
      const b = el('button', crumb.name, 'crumb-btn');
      b.onclick = safe(async () => {
        state.files.stack = state.files.stack.slice(0, idx + 1);
        await refreshFilesList();
      });
      bc.append(b);
      if (idx < state.files.stack.length - 1) bc.append(el('span', '/'));
    });

    const q = ($('files-search').value || '').trim().toLowerCase();
    const list = $('files-list');
    list.replaceChildren();
    const items = state.files.items.filter(f => !q || f.name.toLowerCase().includes(q));
    if (!items.length) {
      list.append(el('div', 'This folder is empty.', 'res-placeholder'));
      return;
    }

    items.forEach(item => {
      const row = el('div', null, 'file-row');
      const ext = item.isDir ? 'DIR' : (item.name.split('.').pop() || 'FILE').slice(0, 4);
      const badgeCls = item.isDir ? 'badge-c0' : ext === 'sql' ? 'badge-c1' : ext === 'csv' ? 'badge-c3' : ext === 'json' ? 'badge-c4' : 'badge-c2';
      row.append(el('div', ext, 'file-ext ' + badgeCls));

      const info = el('div', null, 'file-info');
      info.append(el('div', item.name, 'file-name'));
      info.append(el('div', item.isDir ? 'Folder' : `${E.formatBytes(item.size)} · ${E.formatRelTime(item.modified)}`, 'file-meta'));

      const more = el('button', '⋮', 'jar-menu-btn');
      more.onclick = e => { e.stopPropagation(); openFileItemMenu(item); };

      row.append(info, more);
      row.onclick = safe(async () => {
        if (item.isDir) {
          state.files.stack.push({ docId: item.docId, name: item.name });
          await refreshFilesList();
          return;
        }
        const low = item.name.toLowerCase();
        if (low.endsWith('.sql')) {
          const { content } = await P.readFile({ docId: item.docId });
          openSqlInNewTab(item.name, content, item.docId);
        } else if (low.endsWith('.csv') || low.endsWith('.json')) {
          const { content } = await P.readFile({ docId: item.docId });
          await openImportIntoDbSheet({ name: item.name, content });
        } else {
          toast('Tap ⋮ for rename or delete options.');
        }
      });
      list.append(row);
    });
  }

  function openFileItemMenu(item) {
    openSheet(item.name, (body, close) => {
      const list = el('div', null, 'action-list');
      const add = (label, fn, danger = false) => {
        const b = el('button', null, 'action-list-btn' + (danger ? ' is-danger' : ''));
        b.append(el('span', label), el('span', '›'));
        b.onclick = safe(async () => { close(); await fn(); });
        list.append(b);
      };
      if (!item.isDir && item.name.toLowerCase().endsWith('.sql')) {
        add('Open in Workspace tab', async () => {
          const { content } = await P.readFile({ docId: item.docId });
          openSqlInNewTab(item.name, content, item.docId);
        });
      }
      if (!item.isDir && /\.(csv|json|sql)$/i.test(item.name)) {
        add('Import into active database', async () => {
          const { content } = await P.readFile({ docId: item.docId });
          await openImportIntoDbSheet({ name: item.name, content });
        });
      }
      add('Rename', () => {
        openSheet('Rename item', (b2, c2) => {
          const f = el('div', null, 'field');
          const inp = el('input'); inp.value = item.name;
          f.append(inp);
          const acts = el('div', null, 'sheet-actions');
          const ok = el('button', 'Rename', 'btn btn-primary');
          ok.onclick = safe(async () => {
            await P.renameDoc({ docId: item.docId, newName: inp.value.trim() });
            c2();
            await refreshFilesList();
            toast('Renamed.', 'ok');
          });
          acts.append(ok);
          b2.append(f, acts);
        });
      });
      add('Delete', async () => {
        await P.deleteDoc({ docId: item.docId });
        await refreshFilesList();
        toast('Deleted.', 'ok');
      }, true);
      body.append(list);
    });
  }

  $('btn-files-pick').onclick = safe(async () => {
    state.folder = await P.pickFolder();
    state.files.stack = [{ docId: state.folder.rootDocId, name: state.folder.name || 'Pestle' }];
    await loadFilesView();
  });
  $('files-search').oninput = renderFilesList;
  $('btn-files-refresh').onclick = safe(refreshFilesList);
  $('btn-files-new-dir').onclick = () => {
    openSheet('New Folder', (body, close) => {
      const f = el('div', null, 'field');
      const inp = el('input'); inp.placeholder = 'Folder name';
      f.append(inp);
      const acts = el('div', null, 'sheet-actions');
      const go = el('button', 'Create', 'btn btn-primary');
      go.onclick = safe(async () => {
        const cur = state.files.stack[state.files.stack.length - 1];
        await P.createDir({ parentDocId: cur.docId, name: inp.value.trim() });
        close();
        await refreshFilesList();
      });
      acts.append(go);
      body.append(f, acts);
    });
  };
  $('btn-files-new-sql').onclick = () => {
    openSheet('New .sql File', (body, close) => {
      const f = el('div', null, 'field');
      const inp = el('input'); inp.placeholder = 'script.sql';
      f.append(inp);
      const acts = el('div', null, 'sheet-actions');
      const go = el('button', 'Create & Open', 'btn btn-primary');
      go.onclick = safe(async () => {
        let name = inp.value.trim() || 'new_query.sql';
        if (!name.endsWith('.sql')) name += '.sql';
        const cur = state.files.stack[state.files.stack.length - 1];
        const r = await P.writeFile({ parentDocId: cur.docId, name, mime: 'text/plain', content: '-- ' + name + '\n' });
        close();
        openSqlInNewTab(name, '-- ' + name + '\n', r.docId);
      });
      acts.append(go);
      body.append(f, acts);
    });
  };

  // ==================== HISTORY & SNIPPETS ====================
  function histKey() { return 'p_hist_' + (state.currentJar || 'global'); }
  function getHistory() { try { return JSON.parse(localStorage.getItem(histKey()) || '[]'); } catch { return []; } }
  function getSavedSnippets() { try { return JSON.parse(localStorage.getItem('p_snippets') || '[]'); } catch { return []; } }

  function pushHistory(sql, elapsedMs, count) {
    const clean = sql.trim();
    if (!clean) return;
    const list = getHistory().filter(x => x.sql !== clean);
    list.unshift({ sql: clean, ts: Date.now(), elapsedMs, count });
    localStorage.setItem(histKey(), JSON.stringify(list.slice(0, 80)));
  }

  function renderHistory() {
    const q = ($('hist-search').value || '').trim().toLowerCase();
    const wrap = $('hist-list');
    wrap.replaceChildren();

    if (state.histTab === 'recent') {
      const items = getHistory().filter(x => !q || x.sql.toLowerCase().includes(q));
      if (!items.length) return wrap.append(el('div', 'No query history for this jar yet.', 'res-placeholder'));
      items.forEach(item => {
        const card = el('div', null, 'hist-card');
        card.append(el('div', item.sql, 'hist-sql'));
        const foot = el('div', null, 'hist-foot');
        foot.append(el('span', `${E.formatRelTime(item.ts)} · ${item.elapsedMs || 0}ms`));
        const btns = el('div', null, 'bulk-actions');
        const star = el('button', '★ Save', 'mini-btn');
        star.onclick = () => {
          const sn = getSavedSnippets();
          sn.unshift({ title: item.sql.split('\n')[0].slice(0, 36), sql: item.sql });
          localStorage.setItem('p_snippets', JSON.stringify(sn.slice(0, 40)));
          toast('Saved to Snippets', 'ok');
        };
        const load = el('button', 'Load', 'mini-btn');
        load.onclick = () => {
          sqlInput.value = item.sql;
          sqlInput.dispatchEvent(new Event('input'));
          setView('work');
        };
        btns.append(star, load);
        foot.append(btns);
        card.append(foot);
        wrap.append(card);
      });
    } else {
      const all = [...getSavedSnippets(), ...BUILTIN_SNIPPETS].filter(x => !q || x.title.toLowerCase().includes(q) || x.sql.toLowerCase().includes(q));
      all.forEach(sn => {
        const card = el('div', null, 'hist-card');
        card.append(el('strong', sn.title), el('div', sn.sql, 'hist-sql'));
        const foot = el('div', null, 'hist-foot');
        const load = el('button', 'Load in Editor', 'mini-btn');
        load.onclick = () => {
          sqlInput.value = sn.sql;
          sqlInput.dispatchEvent(new Event('input'));
          setView('work');
        };
        foot.append(el('span', 'Snippet'), load);
        card.append(foot);
        wrap.append(card);
      });
    }
  }

  $('hist-tab-recent').onclick = () => {
    state.histTab = 'recent';
    $('hist-tab-recent').classList.add('active');
    $('hist-tab-saved').classList.remove('active');
    renderHistory();
  };
  $('hist-tab-saved').onclick = () => {
    state.histTab = 'saved';
    $('hist-tab-saved').classList.add('active');
    $('hist-tab-recent').classList.remove('active');
    renderHistory();
  };
  $('hist-search').oninput = renderHistory;
  $('btn-hist-clear').onclick = () => {
    if (state.histTab === 'recent') localStorage.removeItem(histKey());
    else localStorage.removeItem('p_snippets');
    renderHistory();
    toast('Cleared.');
  };

  // ==================== SETTINGS ====================
  function applySettings() {
    document.documentElement.dataset.theme = state.settings.theme;
    document.documentElement.style.setProperty('--ed-size', state.settings.fontSize + 'px');
    $('set-size').value = state.settings.fontSize;
    $('set-size-val').textContent = state.settings.fontSize + 'px';
    $('set-autosnap').checked = state.settings.autoSnapshot;
    $('set-rowlimit').value = String(state.settings.rowLimit);
  }

  function renderSettings() {
    const grid = $('theme-grid');
    grid.replaceChildren();
    THEMES.forEach(t => {
      const b = el('button', null, 'theme-opt' + (state.settings.theme === t.id ? ' active' : ''));
      const sw = el('span', null, 'theme-swatch');
      sw.style.background = `linear-gradient(135deg, ${t.swatch} 55%, ${t.accent} 55%)`;
      b.append(sw, el('span', t.name));
      b.onclick = () => {
        state.settings.theme = t.id;
        localStorage.setItem('p_theme', t.id);
        applySettings();
        renderSettings();
      };
      grid.append(b);
    });

    $('set-folder-status').textContent = state.folder.configured
      ? `Active folder: ${state.folder.name}`
      : 'No folder chosen yet. Pick a folder to enable .sql files, exports, and backups.';

    const jarCard = $('set-jar-card');
    jarCard.hidden = !state.currentJar;
    if (state.currentJar) {
      $('set-jar-name').textContent = state.currentJar;
      const jarMeta = state.jars.find(j => j.name === state.currentJar);
      $('set-bio-row').hidden = !state.bioAvailable;
      $('set-bio-toggle').checked = !!jarMeta?.hasBiometric;
    }
  }

  $('set-size').oninput = () => {
    state.settings.fontSize = Number($('set-size').value);
    localStorage.setItem('p_size', String(state.settings.fontSize));
    applySettings();
  };
  $('set-autosnap').onchange = () => {
    state.settings.autoSnapshot = $('set-autosnap').checked;
    localStorage.setItem('p_autosnap', String(state.settings.autoSnapshot));
  };
  $('set-rowlimit').onchange = () => {
    state.settings.rowLimit = Number($('set-rowlimit').value);
    localStorage.setItem('p_rowlimit', String(state.settings.rowLimit));
  };
  $('btn-set-folder').onclick = safe(async () => {
    state.folder = await P.pickFolder();
    renderSettings();
    toast('Workspace folder updated.', 'ok');
  });
  $('set-bio-toggle').onchange = safe(async () => {
    if (!state.currentJar) return;
    if ($('set-bio-toggle').checked) {
      await P.biometricEnable({ name: state.currentJar });
      toast('Fingerprint unlock enabled.', 'ok');
    } else {
      await P.biometricDisable({ name: state.currentJar });
      toast('Fingerprint unlock disabled.');
    }
    await loadShelf();
  });
  $('btn-set-backup').onclick = safe(async () => {
    const r = await P.exportJar({ name: state.currentJar, mode: 'encrypted' });
    toast(`Backup saved: ${r.fileName}`, 'ok');
  });
  $('btn-set-export-plain').onclick = () => promptExportDecrypted(state.currentJar);
  $('btn-set-export-sql').onclick = safe(exportFullSqlDump);
  $('btn-set-rekey').onclick = () => promptRekeyJar(state.currentJar);
  $('btn-set-rename').onclick = () => promptRenameJar(state.currentJar);
  $('btn-set-delete').onclick = () => promptDeleteJar(state.currentJar);
  $('btn-open-plugins').onclick = () => setView('plugins');

  // ==================== BOOT ====================
  applySettings();
  if (E.isDemo) $('demo-badge').hidden = false;
  safe(async () => {
    await loadShelf();
    setView('shelf');
  })();
})();
