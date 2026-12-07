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

   window.WikiFull.get(site, tag)        -> { text, ts } | null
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

    async function load() {
        if (!isLocal()) return;
        if (loadPromise) return loadPromise;
        loadPromise = (async () => {
            try {
                const res = await fetch('/' + FILE + '?t=' + Date.now(), { cache: 'no-store' });
                let disk = null;
                if (res.ok) { disk = await res.json(); loadOk = true; }
                else if (res.status === 404) { disk = {}; loadOk = true; }   // no file yet: nothing to lose
                if (loadOk) {
                    // texts learned before the import (local/page_pending.jsonl) are applied on top of the file
                    const pending = window.BooruPending ? await window.BooruPending.load() : [];
                    SITES.forEach(s => {
                        const d = Object.assign({}, (disk && disk[s]) || {});
                        pending.forEach(r => { if (r.s !== s) return; if (r.o === 'w' && r.e) d[r.k] = r.e; else if (r.o === 'wx') delete d[r.k]; });
                        snap[s] = new Map(Object.entries(d));            // what is already saved (file + pending)
                        // what was saved in memory before the file finished loading wins
                        data[s] = Object.assign(d, data[s]);
                    });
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
                for (const k in d) if (m.get(k) !== d[k]) { recs.push({ s, o: 'w', k, e: d[k] }); m.set(k, d[k]); }
                for (const k of m.keys()) if (!(k in d)) { recs.push({ s, o: 'wx', k }); m.delete(k); }
            });
            window.BooruPending.add(recs, unload);
            return;
        }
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
        return e && e.m === 's' && /(^|[\s(])\](?=[\s.,;:!?)]|$)|\[\s*\]/.test(String(e.t || ''));
    }

    /* The server's auto-fill may have saved new texts since this page loaded the file: take what is missing here (or newer),
       never replace a full text by a short one, never remove anything. */
    async function pullFromDisk() {
        const res = await fetch('/' + FILE + '?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        SITES.forEach(s => {
            const disk = (json && json[s]) || {}, mem = data[s];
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
        /* Wiki save mode (window.danbooruWikiMode): 'off' | 'short' (800 chars, default) | 'full' */
        mode() { return ['off', 'short', 'full'].includes(window.danbooruWikiMode) ? window.danbooruWikiMode : 'short'; },
        /* { text, ts, full } — full=false means the 800-char summary (entries without "m" are full texts from the first version) */
        get(site, tag) {
            const e = data[site] && data[site][norm(tag)];
            // old summary with "are ]": still shown (offline), but counts as missing for scans and is replaced when the site answers
            return e ? { text: e.t, ts: e.ts, full: e.m !== 's', broken: brokenSummary(e) } : null;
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
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => load());
        else load();
    }
})();
