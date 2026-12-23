/* =========================================================================
   WIKI FULL STORE — "Expand save mode" (Tag Interrogator), localhost only
   ---------------------------------------------------------------------
   Keeps the FULL wiki text (raw DText: text + links) of each tag in its OWN
   file, local/wiki_full.json, so the Danbooru / e621 validation caches
   (local/danbooru_cache.json, local/e621_cache.json) do not grow.
   Those caches are only used to look the tag up; the description comes from
   this file.

   File format: { "danbooru": { "long hair": { "t": "<wiki text>", "ts": 1700000000000 } },
                  "e621":     { ... } }

   With the SQL copy built (index > gear, tools/server/booru_sql.py) only the LIST of saved texts is loaded; a text is
   read when it is needed: await ensure(site, tag) before get(), or await text(site, tag, next) for many of them.

   window.WikiFull.get(site, tag)        -> { text, ts } | null   (text is null while it was not read from the SQL copy)
   window.WikiFull.has(site, tag)        -> boolean
   window.WikiFull.set(site, tag, text)  -> saves (debounced write)
   window.WikiFull.remove(site, tag)
   window.WikiFull.stats()               -> { danbooru: n, e621: n }
   window.WikiFull.load()                -> Promise (reads the file once)

   site: 'danbooru' | 'e621'. Does nothing outside localhost.
   Must load before tagmanager_booru_core.js (it only uses this when present).
========================================================================= */
/* =========================================================================
   BOORU PENDING — what the pages learn while open (localhost only)
   ---------------------------------------------------------------------
   The pages NEVER rewrite the big files (danbooru_cache.json, e621_cache.json,
   wiki_full.json, unknown_tags.json) any more. Each change is appended as one
   small line to local/page_pending.jsonl (POST /api/booru_pending) and moved
   into the big files by the server only when it starts or from the
   "Import downloads" button of the index (same as the auto-fill downloads).
   On load, a page reads that file back, so nothing it learned is lost or
   downloaded again before the import.
   Records: { s: 'danbooru'|'e621', o: 'c'|'cx'|'u'|'w'|'wx', k, e?, v? }
========================================================================= */
/* =========================================================================
   BIG JSON LOADER — reads the big local/*.json files without freezing the page
   ---------------------------------------------------------------------
   danbooru_cache + e621_cache + wiki_full are hundreds of MB: parsing them on the page thread froze the
   whole interface for several seconds on every start. Now a Web Worker downloads and parses the file and
   hands it over in small blocks; the page keeps answering clicks between blocks.
       MATBigJson(url, { prepare, perBlock }, (part, group) => {...}) -> Promise<{ ok, status }>
   prepare: self-contained function run in the worker, json -> { group: object } (default: one group '').
   part: a piece of the group's object. Rejects when the server cannot be reached or the JSON is broken.
   If a worker cannot be created the file is read on the page, as before.
========================================================================= */
(function () {
    if (window.MATBigJson) return;
    const asOne = json => ({ '': json });
    function workerMain(prepare, per) {
        let go = null;
        const next = () => new Promise(r => { go = r; });
        self.onmessage = async ev => {
            if (ev.data === 'next') { if (go) { const g = go; go = null; g(); } return; }
            try {
                const res = await fetch(ev.data.url, { cache: 'no-store' });
                if (!res.ok) { self.postMessage({ done: true, ok: false, status: res.status }); return; }
                const groups = prepare(await res.json());
                for (const g of Object.keys(groups)) {
                    const src = groups[g] || {}, keys = Object.keys(src);
                    for (let i = 0; i < keys.length; i += per) {
                        const part = {};
                        for (let j = i; j < i + per && j < keys.length; j++) part[keys[j]] = src[keys[j]];
                        const ack = next();
                        self.postMessage({ g, text: JSON.stringify(part) });
                        await ack;
                    }
                }
                self.postMessage({ done: true, ok: true, status: res.status });
            } catch (e) { self.postMessage({ done: true, error: String((e && e.message) || e) }); }
        };
    }
    async function onPage(url, prepare, onPart) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return { ok: false, status: res.status };
        const groups = prepare(await res.json());
        Object.keys(groups).forEach(g => onPart(groups[g] || {}, g));
        return { ok: true, status: res.status };
    }
    window.MATBigJson = function (url, opts, onPart) {
        const prepare = (opts && opts.prepare) || asOne, per = (opts && opts.perBlock) || 2500;
        const abs = new URL(url, location.href).href;
        let worker, src;
        try {
            src = URL.createObjectURL(new Blob([`(${workerMain})(${prepare}, ${per});`], { type: 'text/javascript' }));
            worker = new Worker(src);
        } catch (e) { if (src) URL.revokeObjectURL(src); return onPage(abs, prepare, onPart); }
        return new Promise((resolve, reject) => {
            let started = false;
            const end = fn => { worker.terminate(); URL.revokeObjectURL(src); fn(); };
            worker.onmessage = ev => {
                const d = ev.data; started = true;
                if (d.done) { end(() => d.error ? reject(new Error(d.error)) : resolve({ ok: d.ok, status: d.status })); return; }
                try { onPart(JSON.parse(d.text), d.g); } catch (e) { end(() => reject(e)); return; }
                worker.postMessage('next');
            };
            worker.onerror = ev => {
                if (ev && ev.preventDefault) ev.preventDefault();
                end(() => started ? reject(new Error((ev && ev.message) || 'worker error')) : resolve(onPage(abs, prepare, onPart)));
            };
            worker.postMessage({ url: abs });
        });
    };
})();

/* SQL copy of the databases (optional, tools/server/booru_sql.py): ready() is asked once per page. */
(function () {
    if (window.BooruSql) return;
    const isLocal = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname) && window.location.protocol !== 'file:';
    const check = async () => {
        if (!isLocal) return false;
        try { const r = await fetch('/api/sql/status', { cache: 'no-store' }); return r.ok && (await r.json()).state === 'ready'; } catch (e) { return false; }
    };
    let first = null;
    window.BooruSql = {
        ready: again => again ? check() : (first || (first = check())),
        async post(what, body) {
            const r = await fetch('/api/sql/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }
    };

    /* Click on a yellow "offline · JSON" badge (class .json): offers to build the SQL copy, in the background. */
    const say = (text, type) => { if (typeof window.showAlert === 'function') window.showAlert(text, type); };
    const status = async () => { const r = await fetch('/api/sql/status', { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
    const RELOAD = 'The SQL database is ready. Reload this page to use it?\n\nSave your work first if something is not saved yet.';
    let busy = false;
    async function offerBuild() {
        if (busy) return;
        busy = true;
        try {
            let s = await status();
            if (s.state !== 'ready') {
                if (!s.busy) {
                    if (!confirm('Build SQL database now?\n\nThe tags and wikis are being read from the JSON files. The SQL database makes this page open faster and use much less memory. The JSON files are not changed.\n\nIt runs in the background and you can keep working.')) return;
                    const r = await fetch('/api/sql/build', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'HTTP ' + r.status);
                }
                say('Building the SQL database… you can keep working.', 'info');
                do { await new Promise(r => setTimeout(r, 2000)); s = await status(); } while (s.busy);
                if (s.state !== 'ready') throw new Error(s.error || 'it was not created');
            }
            say('SQL database ready ✓ Reload the page to use it.', 'success');
            if (confirm(RELOAD)) location.reload();
        } catch (e) { say('Could not build the SQL database: ' + (e.message || e), 'error'); }
        finally { busy = false; }
    }
    document.addEventListener('click', e => {
        const b = e.target && e.target.closest && e.target.closest('.offline-badge.json, .dbp-offline.json');
        if (!b || !isLocal) return;
        e.preventDefault(); e.stopPropagation();
        offerBuild();
    }, true);
})();

(function () {
    if (window.BooruPending) return;
    const isLocal = () => (typeof window.MAT_IS_LOCAL === 'boolean') ? window.MAT_IS_LOCAL
        : ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname);
    const KEEPALIVE = 60 * 1024;
    let loadP = null, queue = [], timer = null, sending = false;

    function load() {
        if (!isLocal()) return Promise.resolve([]);
        return loadP || (loadP = (async () => {
            try {
                const r = await fetch('/api/booru_pending', { cache: 'no-store' });
                if (!r.ok) return [];
                const out = [];
                (await r.text()).split('\n').forEach(line => {
                    if (!line) return;
                    try { const o = JSON.parse(line); if (o && o.s && o.o) out.push(o); } catch (e) {}
                });
                return out;
            } catch (e) { return []; }
        })());
    }
    const post = (records, keepalive) => fetch('/api/booru_pending', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records }), keepalive }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); });

    async function pump() {
        timer = null;
        if (sending || !queue.length) return;
        sending = true;
        const recs = queue.splice(0);
        try { await post(recs, false); }
        catch (e) { queue = recs.concat(queue); console.warn('[Booru] Could not save the pending changes, retrying', e); timer = setTimeout(pump, 3000); }
        sending = false;
        if (queue.length && !timer) timer = setTimeout(pump, 300);
    }
    function flushUnload() {
        if (!queue.length) return;
        const recs = queue.splice(0);
        let chunk = [], size = 0;
        const send = () => { if (!chunk.length) return; const body = JSON.stringify({ records: chunk }); try { post(chunk, body.length < KEEPALIVE).catch(() => {}); } catch (e) {} chunk = []; size = 0; };
        for (const r of recs) {
            const n = JSON.stringify(r).length + 1;
            if (size + n > KEEPALIVE - 200) send();
            chunk.push(r); size += n;
        }
        send();
    }
    window.BooruPending = {
        load,
        add(records, unload) {
            if (!isLocal() || !records || !records.length) return;
            queue.push.apply(queue, records);
            if (unload) { flushUnload(); return; }
            if (!timer && !sending) timer = setTimeout(pump, 300);
        }
    };
    window.addEventListener('pagehide', flushUnload);
})();

(function () {
    if (window.WikiFull) return;

    const FILE = 'local/wiki_full.json';
    const SITES = ['danbooru', 'e621'];
    const isLocal = () => (typeof window.MAT_IS_LOCAL === 'boolean')
        ? window.MAT_IS_LOCAL
        : ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname);
    const norm = t => String(t || '').trim().toLowerCase().replace(/_/g, ' ');

    const data = {};
    SITES.forEach(s => { data[s] = {}; });
    let loadPromise = null;
    let loadOk = false;          // false until the file was read (or confirmed missing): never overwrite a file we could not read
    let saveTimer = null;
    let dirty = false;
    const snap = {};             // site -> Map(tag -> entry already saved): only what differs is sent

    /* SQL copy: entries come without their text: { ts, m, b: broken summary, n: 1 = text not read yet }. An entry with `n` is
       never sent to the server, so a missing text can not replace a saved one. */
    let sql = false, sqlOff = false;
    const PER_INDEX = 8000;
    const stubs = json => {                                                             // runs in the worker
        const out = {};
        ['danbooru', 'e621'].forEach(s => {
            const o = out[s] = {};
            (json[s] || []).forEach(r => { const e = o[r[0]] = { ts: r[1], n: 1 }; if (r[2] & 1) e.m = 's'; if (r[2] & 2) e.b = 1; });
        });
        return out;
    };
    const sqlReady = async again => !sqlOff && window.BooruSql.ready(again);
    const sqlTexts = (site, keys) => window.BooruSql.post('wiki_texts', { site, keys });
    /* The SQL copy went away while the page was open (removed in the index): read the JSON file, as without it. */
    async function leaveSql() {
        if (!sql) return loadPromise;
        sql = false; sqlOff = true; loadOk = false; loadPromise = null; ahead.clear();
        SITES.forEach(s => { for (const k in data[s]) if (data[s][k].n) delete data[s][k]; });
        return load();
    }
    const ahead = new Map();     // "site|tag" -> text read in advance by text()

    const bySite = json => ({ danbooru: json && json.danbooru, e621: json && json.e621 });   // runs in the worker

    async function load() {
        if (!isLocal()) return;
        if (loadPromise) return loadPromise;
        loadPromise = (async () => {
            try {
                const disk = {}, saved = {};
                const clear = () => SITES.forEach(s => { disk[s] = {}; saved[s] = new Map(); });
                const take = (part, s) => {
                    if (!disk[s]) return;
                    for (const k in part) { disk[s][k] = part[k]; saved[s].set(k, part[k]); }
                };
                clear();
                let res = null;
                if (await sqlReady()) {
                    try { res = await window.MATBigJson('/api/sql/wiki_index', { prepare: stubs, perBlock: PER_INDEX }, take); } catch (e) {}
                    sql = !!(res && res.ok);
                    if (!sql) { res = null; clear(); }
                }
                if (!res) res = await window.MATBigJson('/' + FILE + '?t=' + Date.now(), { prepare: bySite, perBlock: 1000 }, take);
                if (res.ok || res.status === 404) {                              // 404 = no file yet: nothing to lose
                    // texts learned before the import (local/page_pending.jsonl) are applied on top of the file
                    const pending = window.BooruPending ? await window.BooruPending.load() : [];
                    SITES.forEach(s => {
                        const d = disk[s];
                        pending.forEach(r => { if (r.s !== s) return; if (r.o === 'w' && r.e) { d[r.k] = r.e; saved[s].set(r.k, r.e); } else if (r.o === 'wx') { delete d[r.k]; saved[s].delete(r.k); } });
                        snap[s] = saved[s];                              // what is already saved (file + pending)
                        // what was saved in memory before the file finished loading wins
                        data[s] = Object.assign(d, data[s]);
                    });
                    loadOk = true;
                }
            } catch (e) { /* server not reachable: loadOk stays false */ }
            if (!loadOk) loadPromise = null;   // allow another attempt
        })();
        return loadPromise;
    }

    /* Only ONE write in flight; while it runs, further requests just set `again` and the file is serialized again
       when it ends. The body (the whole file, can be 100 MB) is built when the write starts — never queued as a copy:
       the old code queued one full copy per request and ran out of memory when the disk was slower than the requests. */
    let inFlight = false, again = false;
    /* Localhost: only the texts that changed since the last save are sent, as pending lines (see BooruPending);
       wiki_full.json itself is rewritten only by the server's import. */
    function write(unload) {
        if (!loadOk) return;   // the file could not be read: writing now could erase what is saved
        if (window.BooruPending) {
            const recs = [];
            SITES.forEach(s => {
                const m = snap[s] || (snap[s] = new Map()), d = data[s];
                for (const k in d) if (m.get(k) !== d[k] && !d[k].n) { recs.push({ s, o: 'w', k, e: d[k] }); m.set(k, d[k]); }
                for (const k of m.keys()) if (!(k in d)) { recs.push({ s, o: 'wx', k }); m.delete(k); }
            });
            window.BooruPending.add(recs, unload);
            return;
        }
        if (sql) return;   // the texts are not all in memory: the whole file can not be written from here
        const serialize = () => {
            try { return JSON.stringify({ file: FILE, data }); }
            catch (e) { console.warn('[WikiFull] Could not serialize', FILE, e); return null; }   // e.g. string too long: keep running
        };
        if (unload) {
            const body = serialize();
            if (body) { try { fetch('/api/save_local_cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60 * 1024 }); } catch (e) {} }
            return;
        }
        if (inFlight) { again = true; return; }
        inFlight = true;
        const send = async () => {
            try {
                if (window.BooruSync) await window.BooruSync.ensure();   // the server's auto-fill lets go of the file + newer texts on disk are merged first
                const body = serialize();
                if (body) await fetch('/api/save_local_cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
                if (body && window.BooruSync) window.BooruSync.wrote(FILE);
            } catch (e) { console.warn('[WikiFull] Could not save', FILE, e); }
        };
        const done = () => { inFlight = false; if (again) { again = false; write(false); } };
        const q = (typeof window._queueLocalCacheWrite === 'function') ? window._queueLocalCacheWrite(send) : send();
        Promise.resolve(q).then(done, done);
    }

    /* Debounced write. During a long Fill wiki a new text arrives every ~0.4 s, so a plain debounce never fired and
       NOTHING reached the disk until the very end (a crash lost the whole run). MAX_WAIT forces a write at least every
       2 minutes while data keeps arriving; flushNow() writes right away (used before a cooldown/standby). */
    const MAX_WAIT = 120000;
    let dirtySince = 0;
    function schedule() {
        if (window.BooruSync) window.BooruSync.touch();
        dirty = true;
        if (!dirtySince) dirtySince = Date.now();
        clearTimeout(saveTimer);
        const wait = Math.max(0, Math.min(1500, MAX_WAIT - (Date.now() - dirtySince)));
        saveTimer = setTimeout(() => { saveTimer = null; dirty = false; dirtySince = 0; write(false); }, wait);
    }
    function flush(unload) {
        if (!dirty) return;
        clearTimeout(saveTimer); saveTimer = null; dirty = false; dirtySince = 0;
        write(unload);
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(false); });
    window.addEventListener('pagehide', () => flush(true));

    /* Summaries saved by the old cleaner lost the linked words ("Common settings are ] or ]."). They count as
       missing, so the next read / scan / Fill wiki downloads them again with the new cleaner. */
    function brokenSummary(e) {
        if (e && e.n) return !!e.b;
        return e && e.m === 's' && /(^|[\s(])\](?=[\s.,;:!?)]|$)|\[\s*\]/.test(String(e.t || ''));
    }

    /* The server's auto-fill may have saved new texts since this page loaded the file: take what is missing here (or newer),
       never replace a full text by a short one, never remove anything. */
    async function pullFromDisk() {
        if (sql && !(await sqlReady(true))) return leaveSql();
        const from = sql ? '/api/sql/wiki_index' : '/' + FILE + '?t=' + Date.now();
        await window.MATBigJson(from, sql ? { prepare: stubs, perBlock: PER_INDEX } : { prepare: bySite, perBlock: 1000 }, (disk, s) => {
            const mem = data[s];
            if (!mem) return;
            Object.keys(disk).forEach(k => {
                const d = disk[k], m = mem[k];
                if (!d || typeof d !== 'object') return;
                if (!m || ((d.ts || 0) > (m.ts || 0) && !(m.m !== 's' && d.m === 's'))) { mem[k] = d; if (snap[s]) snap[s].set(k, d); }
            });
        });
    }

    window.WikiFull = {
        load,
        pullFromDisk,
        flushNow() { flush(false); },
        ready() { return loadOk; },
        /* Where the saved texts are being read from (color of the "offline" badges: green = SQL, yellow = JSON) */
        source() { return sql ? 'sql' : 'json'; },
        /* Wiki save mode (window.danbooruWikiMode): 'off' | 'short' (800 chars, default) | 'full' */
        mode() { return ['off', 'short', 'full'].includes(window.danbooruWikiMode) ? window.danbooruWikiMode : 'short'; },
        /* Reads the text from the SQL copy when it is not in memory yet: call it before get() to show a wiki. */
        async ensure(site, tag) {
            const k = norm(tag), e = data[site] && data[site][k];
            if (!e || !e.n) return;
            try {
                const t = (await sqlTexts(site, [k]))[k];
                if (data[site][k] !== e || !t) return;
                const full = { t, ts: e.ts };
                if (e.m) full.m = e.m;
                data[site][k] = full;
                if (snap[site]) snap[site].set(k, full);
            } catch (err) { await leaveSql(); }
        },
        /* Text of one tag without keeping it in memory. next = () => tags that will be asked after it (read together). */
        async text(site, tag, next) {
            const k = norm(tag);
            let e = data[site] && data[site][k];
            if (e && e.n) {
                const id = x => site + '|' + x;
                if (!ahead.has(id(k))) {
                    const keys = [k];
                    for (const x of (next ? next() : [])) { const n = norm(x); if (keys.length >= 300) break; if (n !== k && data[site][n] && data[site][n].n) keys.push(n); }
                    try {
                        const got = await sqlTexts(site, keys);
                        ahead.clear();
                        keys.forEach(x => ahead.set(id(x), got[x] || null));
                    } catch (err) { await leaveSql(); }
                }
                e = data[site][k];
                if (e && e.n) return ahead.get(id(k)) || null;
            }
            return e ? e.t : null;
        },
        /* { text, ts, full } — full=false means the 800-char summary (entries without "m" are full texts from the first version) */
        get(site, tag) {
            const e = data[site] && data[site][norm(tag)];
            // old summary with "are ]": still shown (offline), but counts as missing for scans and is replaced when the site answers
            return e ? { text: e.n ? null : e.t, ts: e.ts, full: e.m !== 's', broken: brokenSummary(e) } : null;
        },
        /* needFull: only counts if the saved text is the complete one */
        has(site, tag, needFull) {
            const e = data[site] && data[site][norm(tag)];
            if (e && brokenSummary(e)) return false;
            return !!e && (!needFull || e.m !== 's');
        },
        set(site, tag, text, ts, full) {
            if (!isLocal() || !data[site] || !text || !String(text).trim()) return false;
            const e = { t: String(text).trim(), ts: ts || Date.now() };
            if (full === false) e.m = 's';
            data[site][norm(tag)] = e;
            schedule();
            return true;
        },
        remove(site, tag) {
            if (!data[site] || !data[site][norm(tag)]) return;
            delete data[site][norm(tag)];
            schedule();
        },
        /* Tags saved in the file for a site (needFull: only the ones with the complete text). */
        keys(site, needFull) {
            const d = data[site] || {};
            return Object.keys(d).filter(k => !brokenSummary(d[k]) && (!needFull || d[k].m !== 's'));
        },
        stats() { return { danbooru: Object.keys(data.danbooru).length, e621: Object.keys(data.e621).length }; }
    };

    if (isLocal()) {
        const start = () => window.MATBootGate ? window.MATBootGate.then(load) : load();   // Tag Manager's Dataset mode: waits for the first click
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
        else start();
    }
})();
