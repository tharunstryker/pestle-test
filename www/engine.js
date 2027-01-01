/* Pestle Engine Adapter + SQL/CSV/JSON Utilities + In-Browser Demo Fallback */
(() => {
  const native = window.Capacitor?.Plugins?.Pestle || null;

  // ==================== SQL & DATA UTILITIES ====================
  const SQL_KEYWORDS = new Set([
    'SELECT','FROM','WHERE','INSERT','INTO','VALUES','UPDATE','SET','DELETE','CREATE','TABLE','VIEW',
    'INDEX','DROP','ALTER','ADD','COLUMN','RENAME','TO','JOIN','LEFT','RIGHT','INNER','OUTER','CROSS',
    'ON','AS','AND','OR','NOT','IN','IS','NULL','LIKE','GLOB','BETWEEN','EXISTS','CASE','WHEN','THEN',
    'ELSE','END','GROUP','BY','HAVING','ORDER','ASC','DESC','LIMIT','OFFSET','DISTINCT','UNION','ALL',
    'EXCEPT','INTERSECT','WITH','RECURSIVE','PRIMARY','KEY','FOREIGN','REFERENCES','UNIQUE','CHECK',
    'DEFAULT','AUTOINCREMENT','CONSTRAINT','PRAGMA','EXPLAIN','QUERY','PLAN','REPLACE','RETURNING',
    'INTEGER','TEXT','REAL','BLOB','NUMERIC','BOOLEAN','DATETIME','IF','TEMP','TEMPORARY','WITHOUT','ROWID'
  ]);

  const SQL_FUNCS = new Set([
    'COUNT','SUM','AVG','MIN','MAX','COALESCE','IFNULL','NULLIF','LENGTH','LOWER','UPPER','TRIM',
    'SUBSTR','SUBSTRING','REPLACE','INSTR','ABS','ROUND','RANDOM','DATE','TIME','DATETIME','STRFTIME',
    'JULIANDAY','TYPEOF','GROUP_CONCAT','JSON','JSON_EXTRACT','JSON_ARRAY','JSON_OBJECT','CAST','PRINTF'
  ]);

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlightSQL(sql) {
    if (!sql) return '\n';
    const re = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(sql)) !== null) {
      if (m.index > last) out += escHtml(sql.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith('--') || tok.startsWith('/*')) {
        out += `<span class="tok-cmt">${escHtml(tok)}</span>`;
      } else if (tok.startsWith("'") || tok.startsWith('"')) {
        out += `<span class="tok-str">${escHtml(tok)}</span>`;
      } else if (/^\d/.test(tok)) {
        out += `<span class="tok-num">${escHtml(tok)}</span>`;
      } else {
        const up = tok.toUpperCase();
        if (SQL_KEYWORDS.has(up)) out += `<span class="tok-kw">${escHtml(tok)}</span>`;
        else if (SQL_FUNCS.has(up)) out += `<span class="tok-fn">${escHtml(tok)}</span>`;
        else out += escHtml(tok);
      }
      last = re.lastIndex;
    }
    if (last < sql.length) out += escHtml(sql.slice(last));
    return out + (sql.endsWith('\n') ? ' ' : '');
  }

  function splitStatements(sql) {
    const parts = sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|;|\w+|[\s\S]/g) || [];
    const out = [''];
    let depth = 0, body = false;
    for (const p of parts) {
      const trigger = /^\s*create\s+(temp\s+|temporary\s+)?trigger\b/i.test(out[out.length - 1]);
      if (trigger && /^(begin|case)$/i.test(p)) { depth++; body = body || /^begin$/i.test(p); }
      if (trigger && /^end$/i.test(p)) depth--;
      if (p === ';' && (!trigger || (body && depth === 0))) { out.push(''); depth = 0; body = false; }
      else out[out.length - 1] += (p.startsWith('--') || p.startsWith('/*')) ? ' ' : p;
    }
    return out.map(s => s.trim()).filter(Boolean);
  }

  function formatSQL(sql) {
    const clauses = /\b(SELECT|FROM|WHERE|LEFT JOIN|RIGHT JOIN|INNER JOIN|JOIN|GROUP BY|HAVING|ORDER BY|LIMIT|OFFSET|VALUES|SET|UNION ALL|UNION|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE)\b/gi;
    return sql
      .replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, ' ')
      .replace(clauses, m => '\n' + m.toUpperCase())
      .replace(/,\s*/g, ',\n  ')
      .trim();
  }

  function quoteIdent(name) {
    return '"' + String(name).replace(/"/g, '""') + '"';
  }

  function sqlLiteral(v) {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return "'" + String(v).replace(/'/g, "''") + "'";
  }

  // RFC-4180 CSV parser
  function parseCSV(text) {
    const rows = [];
    let row = [], cell = '', inQuotes = false;
    const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else cell += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else cell += ch;
      }
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim() !== ''));
  }

  function inferColumnType(values) {
    let hasInt = false, hasReal = false;
    for (const v of values) {
      if (v === null || v === undefined || String(v).trim() === '') continue;
      const str = String(v).trim();
      if (/^-?\d+$/.test(str)) hasInt = true;
      else if (/^-?\d+\.\d+$/.test(str)) hasReal = true;
      else return 'TEXT';
    }
    if (hasReal) return 'REAL';
    if (hasInt) return 'INTEGER';
    return 'TEXT';
  }

  function toCSV(columns, rows) {
    const esc = v => {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [columns.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\n');
  }

  function toJSON(columns, rows) {
    const arr = rows.map(r => {
      const obj = {};
      columns.forEach((c, i) => { obj[c] = r[i] === undefined ? null : r[i]; });
      return obj;
    });
    return JSON.stringify(arr, null, 2);
  }

  function toInsertSQL(tableName, columns, rows) {
    const tbl = quoteIdent(tableName || 'exported_table');
    const cols = columns.map(quoteIdent).join(', ');
    return rows.map(r => `INSERT INTO ${tbl} (${cols}) VALUES (${r.map(sqlLiteral).join(', ')});`).join('\n');
  }

  function toMarkdown(columns, rows) {
    const esc = v => String(v ?? 'NULL').replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const head = '| ' + columns.map(esc).join(' | ') + ' |';
    const sep = '| ' + columns.map(() => '---').join(' | ') + ' |';
    const body = rows.map(r => '| ' + r.map(esc).join(' | ') + ' |');
    return [head, sep, ...body].join('\n');
  }

  function buildImportStatements(tableName, columns, dataRows, createTable) {
    const stmts = [];
    const safeTbl = quoteIdent(tableName);
    const safeCols = columns.map((c, idx) => (c && String(c).trim()) ? String(c).trim() : `col_${idx + 1}`);
    if (createTable) {
      const colDefs = safeCols.map((c, i) => {
        const sample = dataRows.slice(0, 50).map(r => r[i]);
        return `${quoteIdent(c)} ${inferColumnType(sample)}`;
      });
      stmts.push(`CREATE TABLE IF NOT EXISTS ${safeTbl} (${colDefs.join(', ')})`);
    }
    const colList = safeCols.map(quoteIdent).join(', ');
    for (const r of dataRows) {
      const vals = safeCols.map((_, i) => {
        const raw = r[i];
        if (raw === null || raw === undefined || raw === '') return 'NULL';
        if (typeof raw === 'number') return String(raw);
        if (/^-?\d+(\.\d+)?$/.test(String(raw).trim())) return String(raw).trim();
        return sqlLiteral(raw);
      });
      stmts.push(`INSERT INTO ${safeTbl} (${colList}) VALUES (${vals.join(', ')})`);
    }
    return stmts;
  }

  function formatBytes(b) {
    if (!b || b < 1024) return (b || 0) + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatRelTime(ts) {
    if (!ts) return '';
    const diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
    if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
    return new Date(ts).toLocaleDateString();
  }

  // ==================== IN-BROWSER DEMO ENGINE (FOR PREVIEWING WITHOUT APK) ====================
  function createDemoPlugin() {
    const STORAGE_KEY = 'pestle_demo_state_v1';
    const defaultState = {
      folderConfigured: true,
      folderName: 'Documents/Pestle',
      files: [
        { docId: 'f_dir_1', parent: 'root', name: 'queries', isDir: true, size: 0, modified: Date.now() - 86400000 },
        { docId: 'f_sql_1', parent: 'root', name: 'team_report.sql', isDir: false, size: 142, modified: Date.now() - 3600000, content: '-- Department headcount & salary summary\nSELECT department, COUNT(*) AS people\nFROM employees\nGROUP BY department\nORDER BY people DESC;' },
        { docId: 'f_csv_1', parent: 'root', name: 'new_hires.csv', isDir: false, size: 120, modified: Date.now() - 7200000, content: 'fullname,email,department,phone\nAarav Nair,aarav@example.com,Engineering,9840123456\nMeera Iyer,meera@example.com,Sales,9840654321' },
        { docId: 'f_sql_2', parent: 'f_dir_1', name: 'cleanup.sql', isDir: false, size: 65, modified: Date.now() - 9000000, content: 'SELECT * FROM employees WHERE department = \'HR\';' }
      ],
      jars: {
        company_demo: {
          password: 'demo',
          hasBiometric: true,
          modified: Date.now() - 1800000,
          snapshots: [
            { id: 'snap_seed', label: 'Initial seed', timestamp: Date.now() - 7200000, size: 16384 }
          ],
          tables: {
            employees: {
              columns: [
                { name: 'id', type: 'INTEGER', pk: 1, notnull: 1, dflt: null },
                { name: 'fullname', type: 'TEXT', pk: 0, notnull: 1, dflt: null },
                { name: 'email', type: 'TEXT', pk: 0, notnull: 0, dflt: null },
                { name: 'department', type: 'TEXT', pk: 0, notnull: 0, dflt: "'General'" },
                { name: 'phone', type: 'TEXT', pk: 0, notnull: 0, dflt: null },
                { name: 'meta_json', type: 'TEXT', pk: 0, notnull: 0, dflt: null }
              ],
              rows: [
                [1, 'Maria Gerhold', 'maria81@example.com', 'Sales', '3241244324', '{"tier":"gold","active":true}'],
                [2, 'Fermin Schumm', 'fermin.schumm51@example.com', 'Sales', '3241244399', '{"tier":"silver","active":true}'],
                [3, 'Jalyn Labadie', 'jalyn44@example.com', 'Accounting', '3241244412', '{"tier":"gold","active":true}'],
                [4, 'Garrick Wunsch', 'garrick77@example.com', 'HR', '3241244501', '{"tier":"standard","active":true}'],
                [5, 'Candace Kunze', 'candace.k@example.com', 'HR', '3241244588', '{"tier":"standard","active":false}'],
                [6, 'Rohan Verma', 'rohan.v@example.com', 'Shipping', '9840112233', '{"tier":"gold","active":true}'],
                [7, 'Divya Menon', 'divya.m@example.com', 'Accounting', '9840998877', '{"tier":"silver","active":true}'],
                [8, 'Karthik Subramanian', 'karthik.s@example.com', 'Shipping', '9840776655', '{"tier":"gold","active":true}']
              ]
            },
            notes: {
              columns: [
                { name: 'id', type: 'INTEGER', pk: 1, notnull: 1, dflt: null },
                { name: 'title', type: 'TEXT', pk: 0, notnull: 1, dflt: null },
                { name: 'status', type: 'TEXT', pk: 0, notnull: 0, dflt: "'Open'" }
              ],
              rows: [
                [1, 'Test SQLCipher backup', 'Done'],
                [2, 'Verify CSV import', 'Open'],
                [3, 'Check Time Machine restore', 'In Progress']
              ]
            }
          }
        }
      }
    };

    let state;
    try { state = JSON.parse(localStorage.getItem(STORAGE_KEY)) || structuredClone(defaultState); }
    catch { state = structuredClone(defaultState); }
    const persist = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

    let activeJar = null;
    let heldBackup = null;

    function cloneTables(t) { return JSON.parse(JSON.stringify(t)); }

    function runDemoSingle(jar, sql) {
      const s = sql.trim();
      const up = s.toUpperCase();

      // sqlite_master queries
      if (/FROM\s+SQLITE_MASTER/i.test(s)) {
        const rows = Object.keys(jar.tables).sort().map(name => {
          const t = jar.tables[name];
          const ddl = `CREATE TABLE "${name}" (${t.columns.map(c => `"${c.name}" ${c.type}${c.pk ? ' PRIMARY KEY' : ''}${c.notnull ? ' NOT NULL' : ''}`).join(', ')})`;
          return ['table', name, name, 2, ddl];
        });
        if (/SELECT\s+NAME\b/i.test(s)) return { result: { columns: ['name'], rows: rows.map(r => [r[1]]), total: rows.length, truncated: false }, changed: 0 };
        if (/SELECT\s+SQL\b/i.test(s)) {
          const m = s.match(/name\s*=\s*'([^']+)'/i);
          const filtered = m ? rows.filter(r => r[1] === m[1]) : rows;
          return { result: { columns: ['sql'], rows: filtered.map(r => [r[4]]), total: filtered.length, truncated: false }, changed: 0 };
        }
        return { result: { columns: ['type', 'name', 'tbl_name', 'rootpage', 'sql'], rows, total: rows.length, truncated: false }, changed: 0 };
      }

      // PRAGMA table_info
      const pInfo = s.match(/^PRAGMA\s+table_info\s*\(\s*["']?([^"')]+)["']?\s*\)/i);
      if (pInfo) {
        const t = jar.tables[pInfo[1]];
        if (!t) return { result: { columns: ['cid','name','type','notnull','dflt_value','pk'], rows: [], total: 0, truncated: false }, changed: 0 };
        const rows = t.columns.map((c, i) => [i, c.name, c.type, c.notnull || 0, c.dflt, c.pk || 0]);
        return { result: { columns: ['cid','name','type','notnull','dflt_value','pk'], rows, total: rows.length, truncated: false }, changed: 0 };
      }
      if (/^PRAGMA\s+(foreign_key_list|index_list)/i.test(s)) {
        return { result: { columns: ['id','seq','table','from','to'], rows: [], total: 0, truncated: false }, changed: 0 };
      }

      // CREATE TABLE
      const ct = s.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z0-9_]+)["`]?\s*\(([\s\S]+)\)$/i);
      if (ct) {
        const name = ct[1];
        if (!jar.tables[name]) {
          const defs = ct[2].split(',').map(x => x.trim()).filter(Boolean);
          const cols = defs.map(d => {
            const parts = d.split(/\s+/);
            return {
              name: parts[0].replace(/^["`]|["`]$/g, ''),
              type: (parts[1] || 'TEXT').toUpperCase(),
              pk: /PRIMARY\s+KEY/i.test(d) ? 1 : 0,
              notnull: /NOT\s+NULL/i.test(d) ? 1 : 0,
              dflt: null
            };
          });
          jar.tables[name] = { columns: cols, rows: [] };
        }
        return { result: null, changed: 0 };
      }

      // DROP TABLE
      const dt = s.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`]?([A-Za-z0-9_]+)["`]?/i);
      if (dt) {
        delete jar.tables[dt[1]];
        return { result: null, changed: 1 };
      }

      // INSERT
      const ins = s.match(/^INSERT\s+INTO\s+["`]?([A-Za-z0-9_]+)["`]?\s*(?:\(([^)]+)\))?\s*VALUES\s*\(([\s\S]+)\)$/i);
      if (ins) {
        const t = jar.tables[ins[1]];
        if (!t) throw new Error(`No such table: ${ins[1]}`);
        const targetCols = ins[2] ? ins[2].split(',').map(c => c.trim().replace(/^["`]|["`]$/g, '')) : t.columns.map(c => c.name);
        const vals = parseCSV(ins[3])[0].map(v => {
          const tr = v.trim();
          if (tr.toUpperCase() === 'NULL') return null;
          if (tr.startsWith("'") && tr.endsWith("'")) return tr.slice(1, -1).replace(/''/g, "'");
          if (/^-?\d+(\.\d+)?$/.test(tr)) return Number(tr);
          return tr;
        });
        const newRow = t.columns.map(c => {
          const idx = targetCols.indexOf(c.name);
          if (idx >= 0) return vals[idx];
          if (c.pk) return (t.rows.reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0)) + 1;
          return null;
        });
        t.rows.push(newRow);
        return { result: null, changed: 1 };
      }

      // UPDATE ... WHERE
      const upd = s.match(/^UPDATE\s+["`]?([A-Za-z0-9_]+)["`]?\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+))?$/i);
      if (upd) {
        const t = jar.tables[upd[1]];
        if (!t) throw new Error(`No such table: ${upd[1]}`);
        const assigns = upd[2].split(/,(?=(?:[^']*'[^']*')*[^']*$)/).map(p => {
          const eq = p.indexOf('=');
          const col = p.slice(0, eq).trim().replace(/^["`]|["`]$/g, '');
          const raw = p.slice(eq + 1).trim();
          let val = raw;
          if (raw.toUpperCase() === 'NULL') val = null;
          else if (raw.startsWith("'") && raw.endsWith("'")) val = raw.slice(1, -1).replace(/''/g, "'");
          else if (/^-?\d+(\.\d+)?$/.test(raw)) val = Number(raw);
          return [col, val];
        });
        let changed = 0;
        for (const r of t.rows) {
          if (!upd[3] || matchSimpleWhere(t, r, upd[3])) {
            for (const [col, val] of assigns) {
              const ci = t.columns.findIndex(c => c.name === col);
              if (ci >= 0) r[ci] = val;
            }
            changed++;
          }
        }
        return { result: null, changed };
      }

      // DELETE FROM ... WHERE
      const del = s.match(/^DELETE\s+FROM\s+["`]?([A-Za-z0-9_]+)["`]?(?:\s+WHERE\s+([\s\S]+))?$/i);
      if (del) {
        const t = jar.tables[del[1]];
        if (!t) throw new Error(`No such table: ${del[1]}`);
        const before = t.rows.length;
        if (!del[2]) t.rows = [];
        else t.rows = t.rows.filter(r => !matchSimpleWhere(t, r, del[2]));
        return { result: null, changed: before - t.rows.length };
      }

      // SELECT COUNT(*)
      const cnt = s.match(/^SELECT\s+COUNT\s*\(\s*\*\s*\)(?:\s+AS\s+\w+)?\s+FROM\s+["`]?([A-Za-z0-9_]+)["`]?(?:\s+WHERE\s+([\s\S]+))?/i);
      if (cnt) {
        const t = jar.tables[cnt[1]];
        if (!t) throw new Error(`No such table: ${cnt[1]}`);
        const rows = cnt[2] ? t.rows.filter(r => matchSimpleWhere(t, r, cnt[2])) : t.rows;
        return { result: { columns: ['count'], rows: [[rows.length]], total: 1, truncated: false }, changed: 0 };
      }

      // SELECT DISTINCT col
      const dist = s.match(/^SELECT\s+DISTINCT\s+["`]?([A-Za-z0-9_]+)["`]?\s+FROM\s+["`]?([A-Za-z0-9_]+)["`]?/i);
      if (dist) {
        const t = jar.tables[dist[2]];
        if (!t) throw new Error(`No such table: ${dist[2]}`);
        const ci = t.columns.findIndex(c => c.name === dist[1]);
        const vals = [...new Set(t.rows.map(r => r[ci]).filter(v => v !== null && v !== ''))].sort();
        return { result: { columns: [dist[1]], rows: vals.map(v => [v]), total: vals.length, truncated: false }, changed: 0 };
      }

      // Basic SELECT ... FROM table
      const sel = s.match(/^SELECT\s+([\s\S]+?)\s+FROM\s+["`]?([A-Za-z0-9_]+)["`]?(?:\s+WHERE\s+([\s\S]+?))?(?:\s+GROUP\s+BY\s+["`]?([A-Za-z0-9_]+)["`]?)?(?:\s+ORDER\s+BY\s+["`]?([A-Za-z0-9_]+)["`]?(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\d+))?(?:\s+OFFSET\s+(\d+))?$/i);
      if (sel) {
        const t = jar.tables[sel[2]];
        if (!t) throw new Error(`No such table: ${sel[2]}`);
        let rows = t.rows.map(r => [...r]);
        if (sel[3]) rows = rows.filter(r => matchSimpleWhere(t, r, sel[3]));

        if (sel[4]) {
          const gi = t.columns.findIndex(c => c.name.toLowerCase() === sel[4].toLowerCase());
          const map = new Map();
          for (const r of rows) {
            const k = r[gi] ?? 'NULL';
            map.set(k, (map.get(k) || 0) + 1);
          }
          let gRows = [...map.entries()];
          if (sel[6]?.toUpperCase() === 'DESC') gRows.sort((a, b) => b[1] - a[1]);
          return { result: { columns: [sel[4], 'count'], rows: gRows, total: gRows.length, truncated: false }, changed: 0 };
        }

        if (sel[5]) {
          const oi = t.columns.findIndex(c => c.name.toLowerCase() === sel[5].toLowerCase());
          if (oi >= 0) {
            const dir = sel[6]?.toUpperCase() === 'DESC' ? -1 : 1;
            rows.sort((a, b) => dir * String(a[oi] ?? '').localeCompare(String(b[oi] ?? ''), undefined, { numeric: true }));
          }
        }
        const total = rows.length;
        const off = sel[8] ? Number(sel[8]) : 0;
        const lim = sel[7] ? Number(sel[7]) : 500;
        rows = rows.slice(off, off + lim);

        const colSpec = sel[1].trim();
        let cols = t.columns.map(c => c.name);
        let outRows = rows;
        if (colSpec !== '*' && !colSpec.includes('rowid')) {
          const wanted = colSpec.split(',').map(c => c.trim().replace(/^["`]|["`]$/g, ''));
          cols = wanted;
          outRows = rows.map(r => wanted.map(w => {
            const ci = t.columns.findIndex(c => c.name.toLowerCase() === w.toLowerCase());
            return ci >= 0 ? r[ci] : null;
          }));
        }
        return { result: { columns: cols, rows: outRows, total, truncated: total > outRows.length }, changed: 0 };
      }

      if (up.startsWith('SELECT')) {
        return { result: { columns: ['result'], rows: [['OK (Demo mode — full SQLite runs on Android APK)']], total: 1, truncated: false }, changed: 0 };
      }
      return { result: null, changed: 0 };
    }

    function matchSimpleWhere(t, row, whereSql) {
      const clauses = whereSql.split(/\s+AND\s+/i);
      for (const cl of clauses) {
        const c = cl.trim().replace(/^\(|\)$/g, '');
        let m;
        if ((m = c.match(/^["`]?([A-Za-z0-9_]+)["`]?\s+IS\s+NULL$/i))) {
          const ci = t.columns.findIndex(x => x.name === m[1]);
          if (ci >= 0 && row[ci] !== null && row[ci] !== '') return false;
        } else if ((m = c.match(/^["`]?([A-Za-z0-9_]+)["`]?\s+IS\s+NOT\s+NULL$/i))) {
          const ci = t.columns.findIndex(x => x.name === m[1]);
          if (ci >= 0 && (row[ci] === null || row[ci] === '')) return false;
        } else if ((m = c.match(/^["`]?([A-Za-z0-9_]+)["`]?\s+IN\s*\(([^)]+)\)$/i))) {
          const ci = t.columns.findIndex(x => x.name === m[1]);
          const list = m[2].split(',').map(x => x.trim().replace(/^'|'$/g, '').replace(/''/g, "'"));
          if (ci >= 0 && !list.includes(String(row[ci] ?? ''))) return false;
        } else if ((m = c.match(/^["`]?([A-Za-z0-9_]+)["`]?\s+LIKE\s+'([^']*)'$/i))) {
          const ci = t.columns.findIndex(x => x.name === m[1]);
          const pat = m[2].replace(/%/g, '').toLowerCase();
          if (ci >= 0 && !String(row[ci] ?? '').toLowerCase().includes(pat)) return false;
        } else if ((m = c.match(/^["`]?([A-Za-z0-9_]+)["`]?\s*(=|!=|<>|>|<|>=|<=)\s*('(?:[^']|'')*'|-?\d+(?:\.\d+)?)$/))) {
          const ci = t.columns.findIndex(x => x.name === m[1]);
          const op = m[2];
          const raw = m[3].startsWith("'") ? m[3].slice(1, -1).replace(/''/g, "'") : Number(m[3]);
          const v = row[ci];
          if (op === '=' && String(v) !== String(raw)) return false;
          if ((op === '!=' || op === '<>') && String(v) === String(raw)) return false;
          if (op === '>' && !(Number(v) > Number(raw))) return false;
          if (op === '<' && !(Number(v) < Number(raw))) return false;
          if (op === '>=' && !(Number(v) >= Number(raw))) return false;
          if (op === '<=' && !(Number(v) <= Number(raw))) return false;
        }
      }
      return true;
    }

    return {
      isDemo: true,
      async list() {
        const jars = Object.entries(state.jars).map(([name, j]) => ({
          name,
          size: JSON.stringify(j.tables).length * 4 + 8192,
          modified: j.modified || Date.now(),
          hasBiometric: !!j.hasBiometric,
          snapshotCount: (j.snapshots || []).length
        }));
        return { jars };
      },
      async open({ name, password, create }) {
        if (!password || password.length < 4) throw new Error('Password needs 4 or more characters.');
        if (create) {
          if (state.jars[name]) throw new Error('A jar with that name is already on the shelf.');
          state.jars[name] = { password, hasBiometric: false, modified: Date.now(), snapshots: [], tables: {} };
          persist();
        } else {
          const j = state.jars[name];
          if (!j) throw new Error('Database jar not found.');
          if (j.password !== password) throw new Error('Wrong password (in Demo mode, company_demo password is "demo").');
        }
        activeJar = name;
        heldBackup = null;
        return { name };
      },
      async close() { activeJar = null; heldBackup = null; },
      async renameJar({ oldName, newName }) {
        if (state.jars[newName]) throw new Error('Target name already exists.');
        state.jars[newName] = state.jars[oldName];
        delete state.jars[oldName];
        if (activeJar === oldName) activeJar = newName;
        persist();
        return { name: newName };
      },
      async rekey({ name, oldPassword, newPassword }) {
        const j = state.jars[name];
        if (!j || j.password !== oldPassword) throw new Error('Current password is incorrect.');
        j.password = newPassword;
        persist();
      },
      async remove({ name }) {
        delete state.jars[name];
        if (activeJar === name) activeJar = null;
        persist();
      },
      async run({ statements, hold, autoSnapshot, snapshotLabel }) {
        const t0 = performance.now();
        const jar = state.jars[activeJar];
        if (!jar) throw new Error('No database open.');
        if (heldBackup) throw new Error('Keep or Undo the pending Dry Run first.');
        const before = cloneTables(jar.tables);
        if (hold && autoSnapshot) {
          jar.snapshots = jar.snapshots || [];
          jar.snapshots.unshift({ id: 'snap_' + Date.now(), label: snapshotLabel || 'Auto snapshot', timestamp: Date.now(), size: JSON.stringify(before).length * 4, data: before });
          jar.snapshots = jar.snapshots.slice(0, 25);
        }
        const results = [];
        let changed = 0;
        try {
          for (const st of statements) {
            const r = runDemoSingle(jar, st);
            if (r.result) results.push(r.result);
            changed += r.changed;
          }
          if (hold) heldBackup = before;
          else { jar.modified = Date.now(); persist(); }
          return { results, changed, elapsedMs: Math.max(1, Math.round(performance.now() - t0)) };
        } catch (e) {
          jar.tables = before;
          throw e;
        }
      },
      async finish({ keep }) {
        const jar = state.jars[activeJar];
        if (jar && heldBackup) {
          if (!keep) jar.tables = heldBackup;
          else jar.modified = Date.now();
          heldBackup = null;
          persist();
        }
      },
      async createSnapshot({ name, label }) {
        const jar = state.jars[name || activeJar];
        const snap = { id: 'snap_' + Date.now(), label: label || 'Manual checkpoint', timestamp: Date.now(), size: JSON.stringify(jar.tables).length * 4, data: cloneTables(jar.tables) };
        jar.snapshots = jar.snapshots || [];
        jar.snapshots.unshift(snap);
        persist();
        return snap;
      },
      async listSnapshots({ name }) {
        const jar = state.jars[name || activeJar];
        return { snapshots: (jar?.snapshots || []).map(({ id, label, timestamp, size }) => ({ id, label, timestamp, size })) };
      },
      async restoreSnapshot({ name, id }) {
        const jar = state.jars[name || activeJar];
        const snap = (jar?.snapshots || []).find(s => s.id === id);
        if (snap?.data) jar.tables = cloneTables(snap.data);
        persist();
      },
      async deleteSnapshot({ name, id }) {
        const jar = state.jars[name || activeJar];
        jar.snapshots = (jar.snapshots || []).filter(s => s.id !== id);
        persist();
      },
      async biometricStatus() { return { available: true, code: 0 }; },
      async biometricEnable({ name }) { state.jars[name || activeJar].hasBiometric = true; persist(); return { enabled: true }; },
      async biometricDisable({ name }) { state.jars[name || activeJar].hasBiometric = false; persist(); },
      async biometricUnlock({ name }) { activeJar = name; return { name }; },
      async importJar({ name, mode, password }) {
        if (state.jars[name]) throw new Error('Jar name already exists.');
        state.jars[name] = { password: password || 'demo', hasBiometric: false, modified: Date.now(), snapshots: [], tables: {} };
        persist();
        return { name, mode };
      },
      async exportJar({ name, mode }) {
        const fileName = `${name}-${mode}-${Date.now()}.db`;
        state.files.push({ docId: 'f_' + Date.now(), parent: 'root', name: fileName, isDir: false, size: 16384, modified: Date.now(), content: '' });
        persist();
        return { fileName, mode };
      },
      async pickFileText() {
        return new Promise((res, rej) => {
          const inp = document.createElement('input');
          inp.type = 'file';
          inp.accept = '.sql,.csv,.json,.txt';
          inp.onchange = async () => {
            const f = inp.files?.[0];
            if (!f) return rej(new Error('No file chosen.'));
            res({ name: f.name, content: await f.text(), uri: f.name });
          };
          inp.click();
        });
      },
      async pickFolder() { state.folderConfigured = true; persist(); return { configured: true, name: state.folderName, rootDocId: 'root' }; },
      async getFolder() { return { configured: state.folderConfigured, name: state.folderName, rootDocId: 'root' }; },
      async listDir({ docId }) {
        const parent = docId || 'root';
        const items = state.files.filter(f => f.parent === parent);
        items.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
        return { docId: parent, items };
      },
      async readFile({ docId }) {
        const f = state.files.find(x => x.docId === docId);
        return { docId, content: f ? f.content || '' : '' };
      },
      async writeFile({ parentDocId, docId, name, content }) {
        let f = docId ? state.files.find(x => x.docId === docId) : null;
        if (f) { f.content = content; f.size = content.length; f.modified = Date.now(); }
        else {
          f = { docId: 'f_' + Date.now() + Math.random().toString(16).slice(2, 5), parent: parentDocId || 'root', name, isDir: false, size: content.length, modified: Date.now(), content };
          state.files.push(f);
        }
        persist();
        return { docId: f.docId, name: f.name };
      },
      async createDir({ parentDocId, name }) {
        const d = { docId: 'd_' + Date.now(), parent: parentDocId || 'root', name, isDir: true, size: 0, modified: Date.now() };
        state.files.push(d);
        persist();
        return { docId: d.docId, name };
      },
      async renameDoc({ docId, newName }) {
        const f = state.files.find(x => x.docId === docId);
        if (f) f.name = newName;
        persist();
        return { docId };
      },
      async deleteDoc({ docId }) {
        state.files = state.files.filter(x => x.docId !== docId && x.parent !== docId);
        persist();
      }
    };
  }

  window.PestleEngine = {
    plugin: native || createDemoPlugin(),
    isDemo: !native,
    SQL_KEYWORDS,
    SQL_FUNCS,
    escHtml,
    highlightSQL,
    splitStatements,
    formatSQL,
    quoteIdent,
    sqlLiteral,
    parseCSV,
    inferColumnType,
    toCSV,
    toJSON,
    toInsertSQL,
    toMarkdown,
    buildImportStatements,
    formatBytes,
    formatRelTime
  };
})();
