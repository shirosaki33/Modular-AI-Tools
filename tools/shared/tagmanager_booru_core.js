/* =========================================================================
   BOORU CORE — implementação única para Danbooru e e621
   ---------------------------------------------------------------------
   window.createBooruClient(cfg) cria um cliente com cache, TTL, alias,
   tags "unknown", wiki e persistência híbrida (arquivo em local/ no
   localhost, IndexedDB/settings online). tagmanager_danbooru_core.js e
   tagmanager_e621_core.js são só a CONFIGURAÇÃO de cada site e expõem as
   mesmas funções globais de antes (dbFetchCountsBatch, e621LookupSingleTag...).

   Precisa carregar ANTES de tagmanager_danbooru_core.js e
   tagmanager_e621_core.js (Tag Manager e Prompt Helper).
   Não depende de tagmanager_globals.js.

   Regras (iguais para os dois sites — antes cada correção só ia para um):
   - Toda escrita/remoção real no cache incrementa window[versionVar]
     (gatilho do índice de aliases em tagmanager_alias_bridge.js).
   - Uma tag só vira "unknown" depois que a API RESPONDEU que ela não
     existe (checagem exata). Erro de rede / HTTP != 200 / 429 NUNCA conta
     como "não existe" e nunca grava aliasChecked/wikiChecked.
   - Toda query enviada à API passa por encodeURIComponent.
   - Com a chave mestra do Tag Interrogator desligada
     (window.danbooruInfoEnabled === false) um lote em andamento para.
========================================================================= */

(function () {
    if (typeof window.createBooruClient === 'function') return;

    /* Cor por ORIGEM da tag (autocompletes do Tag Manager, Tag Interrogator e Prompt Helper). */
    window.TAG_SOURCE_COLORS = window.TAG_SOURCE_COLORS || { danbooru: '#4db8ff', e621: '#f48fb1', unknown: '#8a8a8a' };

    const DAY = 24 * 60 * 60 * 1000;
    const TTL = { count: 15 * DAY, wiki: 30 * DAY, alias: 15 * DAY, prune: 180 * DAY };
    const KEEPALIVE_MAX = 60 * 1024;
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    function isLocalHost() {
        if (typeof window.MAT_IS_LOCAL === 'boolean') return window.MAT_IS_LOCAL;
        return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(window.location.hostname);
    }
    window._booruIsLocalHost = isLocalHost;

    /* BOORU SYNC (replaces the old "page is open" presence): the server's background auto-fill (booru_autofill.py) keeps
       working while a page is merely OPEN. A page only steps in when it really USES tags — a lookup, a fill, a change
       that has to be saved — by calling BooruSync.touch(): the worker then saves, lets go of the files and stays away
       while the page keeps using them (until ~20 s after the last use). Because the worker may have saved new tags
       since this page loaded its copy, before the page writes a file it MERGES what is on disk into memory
       (newer entry wins; nothing is ever removed), so a long-open page never wipes the worker's progress.
       Does nothing outside localhost. */
    (function sync() {
        if (!isLocalHost() || window.BooruSync) return;
        const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
        const loadedAt = Date.now(), parts = new Map();   // file -> { pull: async fn, seen: server mtime of the copy in memory }
        let lastRun = 0, chain = Promise.resolve();
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        const state = async () => { try { const r = await fetch('/api/booru_presence', { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; } };
        async function run() {
            lastRun = Date.now();
            try { await fetch('/api/booru_presence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, state: 'use' }) }); } catch (e) { return; }
            let st = await state();
            for (let i = 0; st && st.worker === 'working' && i < 24; i++) { await sleep(500); st = await state(); }   // the worker saves and lets go within ~2 s
            if (!st || !st.mtimes) return;
            for (const [file, part] of parts) {
                const m = st.mtimes[file];
                if (!m) continue;
                if (part.seen === m) continue;
                if (part.seen != null || m > loadedAt) { try { await part.pull(); } catch (e) { console.warn('[Booru] Could not merge', file, e); continue; } }
                part.seen = m;
            }
        }
        window.BooruSync = {
            register(file, pull) { if (!parts.has(file)) parts.set(file, { pull, seen: null }); },
            touch() { if (Date.now() - lastRun < 5000) return chain; chain = chain.then(run, run); return chain; },
            ensure() { if (Date.now() - lastRun < 1500) return chain; chain = chain.then(run, run); return chain; },
            async wrote(file) { const part = parts.get(file), st = await state(); if (part && st && st.mtimes && st.mtimes[file]) part.seen = st.mtimes[file]; }
        };
        // the unknown-tags list is shared by both sites: only keys that are missing here are taken from disk
        window.BooruSync.register('local/unknown_tags.json', async () => {
            const res = await fetch('/local/unknown_tags.json?t=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) return;
            const json = await res.json(), mem = window.unknownTagsCache = window.unknownTagsCache || {};
            Object.keys(json).forEach(k => { if (!mem[k]) mem[k] = json[k]; });
        });
        if (window.WikiFull && typeof window.WikiFull.pullFromDisk === 'function') window.BooruSync.register('local/wiki_full.json', () => window.WikiFull.pullFromDisk());
    })();
    const syncTouch = () => { if (window.BooruSync) window.BooruSync.touch(); };

    function queueLocalWrite(fn) {
        if (typeof window._queueLocalCacheWrite === 'function') return window._queueLocalCacheWrite(fn);
        return Promise.resolve().then(fn).catch(() => {});
    }

    /* One write in flight per file; while it runs, newer requests REPLACE the pending one (newest wins) and the body is
       built only when the write actually starts. Before, every request built its own copy of the whole file (tens of MB)
       and queued it: when the disk/server was slower than the requests (Auto-fill when idle, Fill wiki), the queue kept
       piling up full copies in memory until the page ran out of memory. `data` may be a function that returns the data. */
    const _wPending = new Map(), _wBusy = new Set(), _wWaiters = new Map();
    function postLocalCache(file, data) {
        _wPending.set(file, data);
        return new Promise(resolve => {
            if (!_wWaiters.has(file)) _wWaiters.set(file, []);
            _wWaiters.get(file).push(resolve);
            pumpLocalCache(file);
        });
    }
    function pumpLocalCache(file) {
        if (_wBusy.has(file) || !_wPending.has(file)) return;
        _wBusy.add(file);
        const src = _wPending.get(file); _wPending.delete(file);
        const waiters = _wWaiters.get(file) || []; _wWaiters.set(file, []);
        queueLocalWrite(async () => {
            try {
                if (window.BooruSync) await window.BooruSync.ensure();   // the worker lets go of the files + newer data on disk is merged first
                const body = JSON.stringify({ file, data: typeof src === 'function' ? src() : src });
                await fetch('/api/save_local_cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
                if (window.BooruSync) window.BooruSync.wrote(file);
            } catch (e) { console.warn('[Booru] Could not save', file, e); }
        }).finally(() => { _wBusy.delete(file); waiters.forEach(r => r()); pumpLocalCache(file); });
    }

    // Ao fechar a aba: keepalive só para corpos pequenos (limite de 64 KB do navegador).
    function postLocalCacheOnUnload(file, data) {
        const body = JSON.stringify({ file, data });
        try {
            fetch('/api/save_local_cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < KEEPALIVE_MAX });
        } catch (e) {}
    }

    const tagsArray = data => Array.isArray(data) ? data : ((data && data.tags) || []);
    const toKey = t => String(t || '').trim().toLowerCase().replace(/_/g, ' ');
    const toApi = t => String(t || '').trim().toLowerCase().replace(/ /g, '_');
    const wildcard = q => encodeURIComponent('*' + toApi(q) + '*');
    /* Summary (💾 Wiki text = Short): only the tag DESCRIPTION, up to 800 characters.
       DText links are resolved to their words first ([[long hair]] -> long hair,
       [[long_hair|long]] -> long, "text":url -> text, {{search}} -> search) and only
       then the markup is removed — the old version deleted everything inside [...]
       and left "are ]" / "use ]" in the text. Everything from the first section
       heading on (h4. See also, External links, Related tags…) is dropped, and so are
       post / image embeds, tables, [expand] blocks and bare URLs. */
    const cleanWiki = body => {
        let s = String(body || '').replace(/\r\n?/g, '\n');
        // description = text before the first heading (if the wiki starts with a heading, the block after it)
        const parts = s.split(/^\s*h[1-6](?:#[\w-]+)?\.\s.*$/m);
        s = (parts[0] && parts[0].trim()) ? parts[0] : (parts.find(p => p && p.trim()) || '');
        s = s
            .replace(/\[expand(?:=[^\]]*)?\][\s\S]*?\[\/expand\]/gi, ' ')
            .replace(/\[table\][\s\S]*?\[\/table\]/gi, ' ')
            .replace(/^\s*[*#]*\s*!(?:post|asset)\s*#\d+.*$/gim, '')           // image embeds
            .replace(/!(?:post|asset)\s*#\d+/gi, '')
            .replace(/\bthumb\s*#\d+/gi, '')                                  // e621 image embeds
            .replace(/\[\[([^\]|]+)\|([^\]]*)\]\]/g, (m, a, b) => (b.trim() ? b : a.replace(/_/g, ' ')))   // [[tag|text]] / [[tag|]]
            .replace(/\[\[([^\]]+)\]\]/g, (m, a) => a.replace(/_/g, ' '))       // [[tag]] (shown with spaces)
            .replace(/\{\{([^}|]+)(?:\|([^}]*))?\}\}/g, (m, a, b) => (b && b.trim() ? b : a))
            .replace(/"([^"\n]+)":\[[^\]\s]+\]/g, '$1')                        // "text":[url]
            .replace(/"([^"\n]+)":(?:https?:\/\/|\/|#)[^\s<>"]*[^\s<>".,;:!?)]/g, '$1')   // "text":url
            .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
            .replace(/<https?:\/\/[^>]+>/g, '')
            .replace(/https?:\/\/\S+/g, '')
            .replace(/\b(?:post|pool|topic|comment|forum|user|artist|wiki|favgroup|note|alias|implication|BUR)\s*#\d+/gi, '')
            .replace(/\[\/?(?:b|i|u|s|tn|code|nodtext|spoilers?|quote|br|center|section)[^\]]*\]/gi, '')
            .replace(/\[(?:\/)?[a-z]+(?:=[^\]]*)?\]/gi, '')                    // any other [tag] left
            .replace(/^\s*[*#]+\s*$/gm, '')
            .replace(/[ \t]+/g, ' ')
            .replace(/ +([,.;:!?)])/g, '$1')
            .replace(/\( *\)/g, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        if (s.length <= 800) return s;
        const cut = s.slice(0, 800);
        const sp = cut.lastIndexOf(' ');
        return (sp > 600 ? cut.slice(0, sp) : cut).trim() + '...';
    };
    window.TMCleanWikiSummary = cleanWiki;

    /* ---------- TAGS DESCONHECIDAS (lista compartilhada pelos dois sites) ----------
       window.unknownTagsCache[key] = { ts, danbooru?, dbVerified?, e621?, e621Verified? } */
    window.unknownTagsCache = window.unknownTagsCache || {};
    window.unknownTagsLoaded = window.unknownTagsLoaded || false;
    let _unknownLoadPromise = null;

    window.loadUnknownTags = async function () {
        if (window.unknownTagsLoaded) return;
        if (_unknownLoadPromise) return _unknownLoadPromise;
        _unknownLoadPromise = (async () => {
            if (isLocalHost()) {
                try {
                    const res = await fetch('/local/unknown_tags.json?t=' + Date.now(), { cache: 'no-store' });
                    if (res.ok) window.unknownTagsCache = Object.assign(window.unknownTagsCache, await res.json());
                } catch (e) {}
                // unknown flags learned before the import (local/page_pending.jsonl)
                if (window.BooruPending) (await window.BooruPending.load()).forEach(r => { if (r.o === 'u' && r.k) applyUnknownFlag(r.s, r.k, !!r.v); });
            } else if (typeof window.getSetting === 'function') {
                const stored = await window.getSetting('unknown_tags_cache', null);
                if (stored) window.unknownTagsCache = Object.assign(window.unknownTagsCache, stored);
            }
            window.unknownTagsLoaded = true;
        })();
        return _unknownLoadPromise;
    };

    const UNKNOWN_FLAGS = { danbooru: ['danbooru', 'dbVerified'], e621: ['e621', 'e621Verified'] };
    function applyUnknownFlag(site, key, on) {
        const f = UNKNOWN_FLAGS[site]; if (!f) return;
        const mem = window.unknownTagsCache;
        if (on) { const e = mem[key] = mem[key] || { ts: Date.now() }; e[f[0]] = true; e[f[1]] = true; }
        else { const e = mem[key]; if (!e) return; delete e[f[0]]; delete e[f[1]]; if (!Object.keys(e).some(k => k !== 'ts')) delete mem[key]; }
    }
    // localhost: unknown-tag changes are sent as pending lines (BooruPending), never as the whole file
    const _unknownOps = [];
    function noteUnknown(site, key, on) { if (isLocalHost() && window.BooruPending) _unknownOps.push({ s: site, o: 'u', k: key, v: !!on }); }

    let _unknownSaveTimer = null;
    window.saveUnknownTags = async function (unload) {
        if (isLocalHost() && window.BooruPending) { window.BooruPending.add(_unknownOps.splice(0), unload); return; }
        if (isLocalHost()) {
            await postLocalCache('local/unknown_tags.json', window.unknownTagsCache);
        } else if (typeof window.saveSetting === 'function') {
            await window.saveSetting('unknown_tags_cache', window.unknownTagsCache);
        }
    };
    // Vários markUnknown seguidos num lote viram 1 gravação só.
    function scheduleUnknownSave() {
        clearTimeout(_unknownSaveTimer);
        syncTouch();
        _unknownSaveTimer = setTimeout(() => { _unknownSaveTimer = null; window.saveUnknownTags(); }, 800);
    }
    const flushUnknown = (unload) => {
        if (!_unknownSaveTimer) return;
        clearTimeout(_unknownSaveTimer); _unknownSaveTimer = null;
        if (unload && isLocalHost() && window.BooruPending) window.saveUnknownTags(true);
        else if (unload && isLocalHost()) postLocalCacheOnUnload('local/unknown_tags.json', window.unknownTagsCache);
        else window.saveUnknownTags();
    };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushUnknown(false); });
    window.addEventListener('pagehide', () => flushUnknown(true));

    /* =====================================================================
       FACTORY
       cfg = {
         id, label,                     'danbooru' / 'Danbooru'
         host: () => 'danbooru.donmai.us',
         cacheVar, versionVar,          'danbooruCache', '_danbooruCacheVersion'
         localModeVar,                  'isDanbooruLocalMode'
         localFile, settingKey,         'local/danbooru_cache.json', 'danbooru_tag_cache'
         unknownFlag, verifiedFlag,     'danbooru', 'dbVerified'
         migrationKey,                  setting key da migração única dos unknown antigos
         cancelVar,                     '_dbBackgroundScanCancelled'
         batchCounts,                   true = search[name_comma] em lotes de 50
         delays: { batch, single, alias, exists, wiki }
       }
    ===================================================================== */
    window.createBooruClient = function (cfg) {
        const D = Object.assign({ batch: 800, single: 350, alias: 350, exists: 350, wiki: 350 }, cfg.delays || {});
        const host = () => cfg.host();
        const cache = () => sql ? store : (window[cfg.cacheVar] = window[cfg.cacheVar] || {});
        /* ---------- SQL COPY (optional: index > gear, tools/server/booru_sql.py) ----------
           With it the cache starts empty and holds only the tags that were needed:
             - await need(keys): brings them (+ the main tag of an alias + the aliases of the tag). Every function that decides
               something from the cache ("is it saved?") waits for it first;
             - the rest of the app reads window.danbooruCache[tag] while drawing. That object is a Proxy: the first read of a tag
               asks for it in the background, and "booru-cache-loaded" tells the lists to draw again when it arrived;
             - goFull(): loads the whole JSON file, as without SQL (Fill wiki goes over every saved tag; also when SQL fails). */
        let sql = false, store = null, fullP = null;
        const asked = new Map();         // key -> true | Promise (being read)
        const fromDisk = new Set();      // keys whose saved entry is already in `store`
        const gone = new Set();          // deleted here: the saved one must not come back
        const lazy = new Set();
        let lazyTimer = null;
        const askable = k => typeof k === 'string' && k !== '' && k.length <= 150 && !k.startsWith('nl:') && !k.startsWith('NL:');
        const ownStamp = e => Math.max((e && e.ts) || 0, (e && e.wikiTs) || 0, (e && e.aliasTs) || 0);
        // Joins saved entries with what this page learned meanwhile. Returns true when something new came in.
        function absorb(rows) {
            let n = 0;
            for (const k in rows) {
                const d = rows[k];
                if (!d || typeof d !== 'object' || gone.has(k)) continue;
                const m = store[k];
                if (!m) { store[k] = d; snap.set(k, d); }
                else if (fromDisk.has(k)) { if (ownStamp(d) <= ownStamp(m)) continue; store[k] = d; snap.set(k, d); }
                else {
                    const wasSaved = snap.get(k) === m;
                    store[k] = ownStamp(m) >= ownStamp(d) ? Object.assign({}, d, m) : d;
                    snap.set(k, wasSaved ? store[k] : d);          // not saved yet: still different from the saved one, so it is sent
                }
                fromDisk.add(k); n++;
            }
            if (n) keepIndex();
            return n > 0;
        }
        async function need(keys) {
            if (!sql) return false;
            if (fullP) return fullP;
            const wait = new Set(), fresh = [];
            for (const k of keys) {
                if (!askable(k)) continue;
                const a = asked.get(k);
                if (a === undefined) { fresh.push(k); asked.set(k, null); } else if (a !== true && a) wait.add(a);
            }
            for (let i = 0; i < fresh.length; i += 2000) {
                const part = fresh.slice(i, i + 2000);
                const p = window.BooruSql.post('tags', { site: cfg.id, keys: part }).then(rows => {
                    part.forEach(k => asked.set(k, true));
                    return sql ? absorb(rows) : false;
                });
                part.forEach(k => asked.set(k, p));
                wait.add(p);
            }
            if (!wait.size) return false;
            try { return (await Promise.all(wait)).some(Boolean); }
            catch (e) { console.warn(`[${cfg.label}] The SQL copy did not answer: reading ${cfg.localFile}`, e); return goFull(); }
        }
        const announce = () => { try { window.dispatchEvent(new CustomEvent('booru-cache-loaded', { detail: { id: cfg.id } })); } catch (e) {} };
        function askLater(k) {
            if (!askable(k) || asked.has(k)) return;
            lazy.add(k);
            if (!lazyTimer) lazyTimer = setTimeout(() => {
                lazyTimer = null;
                const ks = [...lazy]; lazy.clear();
                need(ks).then(news => { if (news) announce(); }).catch(() => {});
            }, 10);
        }
        function goFull() {
            if (!sql) return Promise.resolve(false);
            return fullP || (fullP = (async () => {
                await readCacheFile(part => {
                    for (const k in part) if (part[k] && part[k].count === 0 && part[k].aliasChecked && !part[k].aliasTo && !part[k].wikiName) delete part[k];
                    absorb(part);
                });
                sql = false;
                window[cfg.cacheVar] = store;
                sidx = null; bump(); announce();
                return true;
            })().finally(() => { fullP = null; }));
        }
        function startSql() {
            store = Object.assign({}, window[cfg.cacheVar]);
            snap = new Map();
            sql = true;
            window[cfg.cacheVar] = new Proxy(store, {
                get(t, k) { if (sql && typeof k === 'string') askLater(k); return t[k]; },
                deleteProperty(t, k) { forget(k); return delete t[k]; }
            });
        }
        // a deletion is told to the server even when the saved entry was never read here
        const forget = k => { if (sql) { gone.add(k); if (!snap.has(k)) snap.set(k, null); } };
        const bump = () => { window[cfg.versionVar] = (window[cfg.versionVar] || 0) + 1; };
        /* ---------- SEARCH INDEX (autocomplete) ----------
           The autocomplete used to walk EVERY tag of the cache on each keystroke (Object.entries of 300k+ entries, twice per
           keystroke, on the page thread) = the typing froze. Now: the keys sorted by post count (most used first), built once;
           a search stops as soon as it has `limit` hits. Tags added/changed later go to `extra` (always checked).
           The index is rebuilt only when the cache object was replaced or changed in a way the helpers below do not follow. */
        let sidx = null;   // { ref, ver, keys, extra }
        const searchIndex = () => {
            const c = cache(), ver = window[cfg.versionVar] || 0;
            if (sql) return sidx && sidx.sql ? sidx : (sidx = { sql: true, keys: [], extra: new Set() });   // the search runs on the server: only what is new here is looked at
            if (sidx && sidx.ref === c && sidx.ver === ver) return sidx;
            const names = [];
            for (const k in c) { const e = c[k]; if (e && (e.count || 0) > 0) names.push(k); }
            let keys;
            const SH = 2097152;                                   // 2^21: room for index in the low part, count in the high part
            if (names.length < SH) {                               // native numeric sort of packed numbers: far faster than a comparator
                const v = new Float64Array(names.length);
                for (let i = 0; i < names.length; i++) v[i] = c[names[i]].count * SH + i;
                v.sort();
                keys = new Array(names.length);
                for (let j = names.length - 1, o = 0; j >= 0; j--, o++) keys[o] = names[v[j] % SH];
            } else keys = names.sort((a, b) => (c[b].count || 0) - (c[a].count || 0));
            sidx = { ref: c, ver, keys, extra: new Set() };
            return sidx;
        };
        // bump() that keeps the index valid (only for changes the index follows: put / deletions / the ones that call indexAdd)
        const keepIndex = () => { const ok = sidx && sidx.ver === (window[cfg.versionVar] || 0); bump(); if (ok) sidx.ver = window[cfg.versionVar]; };
        const indexAdd = (key) => { if (sidx) sidx.extra.add(key); };
        const isLocalMode = () => !!window[cfg.localModeVar];
        const enabled = () => window.danbooruInfoEnabled !== false;
        const cancelled = () => !!window[cfg.cancelVar] || !enabled();
        // "Expand save mode" (Tag Interrogator option, localhost only): the FULL wiki text of each tag (raw DText =
        // text + links) goes to its OWN file (tagmanager_wiki_full.js -> local/wiki_full.json), NOT into this cache.
        // This cache only says whether the tag has a wiki; the text is looked up in that file.
        // Wiki texts (localhost): mode 'off' | 'short' (800 chars) | 'full' — all stored in local/wiki_full.json, never in this cache.
        // Outside localhost there is no file, so the short `description` stays inside the cache entry (memory/localStorage).
        const useFile = () => isLocalMode() && !!window.WikiFull;
        const wikiMode = () => window.WikiFull ? window.WikiFull.mode() : 'short';
        const storeOn = () => useFile() && enabled() && wikiMode() !== 'off';
        const fullOn = () => storeOn() && wikiMode() === 'full';
        const textMissing = key => !window.WikiFull.has(cfg.id, key, fullOn());
        const put = (key, patch) => { cache()[key] = Object.assign({}, cache()[key] || {}, patch); keepIndex(); indexAdd(key); return cache()[key]; };
        const log = (...a) => console.log(`[${cfg.label}]`, ...a);

        /* ---------- COOLDOWN / STANDBY (rate limit guard) ----------
           When the API refuses a request (HTTP 429 / 403 / 502 / 503 / 504 / 52x, a network error, or the status gate in
           booru_status.js blocking the call) a long run (Fill wiki, wiki scan, recursive Fill wiki) does NOT keep asking
           and does NOT skip the tag: it goes on STANDBY, the counter freezes, it waits 1 min (2nd refusal in a row: 1.5 min,
           3rd and later: 2 min — or the server's Retry-After, up to 5 min), saves what it already has, re-checks the site and then
           asks for the SAME tag again. A successful answer resets the escalation.
           Override with window.BooruCooldown = { first: ms, step: ms, max: ms }.
           The panel listens to the "booru-standby" event ({ id, label, active, secondsLeft, totalSeconds, hits, status }). */
        const COOL_DEFAULT = { first: 60000, step: 30000, max: 120000, retryAfterMax: 300000, hardFailLimit: 5 };
        const cool = () => Object.assign({}, COOL_DEFAULT, window.BooruCooldown || {});
        let coolHits = 0;          // standbys in a row without a good answer in between
        let hardFails = 0;         // answers in a row that were errors but NOT a refusal (HTTP 500, broken body...)
        let limitSeen = null;      // set by the request helpers when the API refused: { status, retryAfter(ms) }
        const isLimitStatus = s => s === 429 || s === 403 || s === 502 || s === 503 || s === 504 || (s >= 520 && s <= 530);
        function noteOk() { coolHits = 0; hardFails = 0; }
        function noteRefused(status, res) {
            let ra = 0;
            try { ra = res && res.headers ? (parseInt(res.headers.get('Retry-After'), 10) || 0) * 1000 : 0; } catch (e) {}
            limitSeen = { status: status || 0, retryAfter: ra };
        }
        function noteBadAnswer(status, res) {
            if (isLimitStatus(status)) { noteRefused(status, res); return true; }
            if (++hardFails >= cool().hardFailLimit) { hardFails = 0; noteRefused(status, res); return true; }
            return false;
        }
        const takeRefusal = () => { const r = limitSeen; limitSeen = null; return r; };
        function emitStandby(detail) {
            try { window.dispatchEvent(new CustomEvent('booru-standby', { detail: Object.assign({ id: cfg.id, label: cfg.label }, detail) })); } catch (e) {}
        }
        // Waits out the cooldown. Returns false when the run was cancelled meanwhile.
        async function standby(hit) {
            hit = hit || { status: 0, retryAfter: 0 };
            const c = cool();
            coolHits++;
            let ms = Math.min(c.first + c.step * (coolHits - 1), c.max);
            if (hit.retryAfter) ms = Math.min(Math.max(ms, hit.retryAfter), c.retryAfterMax);
            const until = Date.now() + ms, totalSeconds = Math.round(ms / 1000);
            console.log(`[${cfg.label}] API refused the request${hit.status ? ' (HTTP ' + hit.status + ')' : ''} — standby for ${totalSeconds}s, then the same tag is asked again.`);
            emitStandby({ active: true, secondsLeft: totalSeconds, totalSeconds, hits: coolHits, status: hit.status });
            // save what was downloaded so far before waiting (a crash or a closed tab during the wait loses nothing)
            try { await persist(); if (window.WikiFull && window.WikiFull.flushNow) window.WikiFull.flushNow(); } catch (e) {}
            while (Date.now() < until) {
                if (cancelled()) break;
                emitStandby({ active: true, secondsLeft: Math.max(0, Math.ceil((until - Date.now()) / 1000)), totalSeconds, hits: coolHits, status: hit.status });
                await sleep(500);
            }
            // the request gate (booru_status.js) blocks every call while the site is not Online: check it again now
            if (!cancelled() && window.BooruStatus && typeof window.BooruStatus.recheck === 'function') {
                try { await window.BooruStatus.recheck(cfg.id); } catch (e) {}
            }
            emitStandby({ active: false, secondsLeft: 0, totalSeconds, hits: coolHits, status: hit.status });
            return !cancelled();
        }

        let queue = Promise.resolve();
        let queued = 0;     // batches waiting or running (the idle auto-fill only works when this is 0)
        function queueBatch(fn) {
            syncTouch();
            queued++;
            const run = () => fn().catch(e => { console.warn(`[${cfg.label} API]`, e); }).finally(() => { queued--; });
            queue = queue.then(run, run);
            return queue;
        }

        /* ---------- unknown ---------- */
        function isUnknown(key) {
            const e = window.unknownTagsCache[key];
            return !!(e && e[cfg.unknownFlag]);
        }
        function markUnknown(key) {
            const e = window.unknownTagsCache[key] = window.unknownTagsCache[key] || { ts: Date.now() };
            e[cfg.unknownFlag] = true;
            e[cfg.verifiedFlag] = true;
            noteUnknown(cfg.id, key, true);
            forget(key);
            delete cache()[key];
            keepIndex();
            scheduleUnknownSave();
        }
        function unmarkUnknown(key) {
            const e = window.unknownTagsCache[key];
            if (!e) return;
            delete e[cfg.unknownFlag];
            delete e[cfg.verifiedFlag];
            noteUnknown(cfg.id, key, false);
            if (!Object.keys(e).some(k => k !== 'ts')) delete window.unknownTagsCache[key];
            keepIndex();
            scheduleUnknownSave();
        }

        /* ---------- ON-DISK FORMAT ----------
           In memory every alias is its own entry ({ aliasTo, ... }) — that is what the rest of the app reads.
           On disk (and in the settings store) the aliases are folded into their MAIN tag:
               "public restroom": { count, category, wikiName, ..., "aliases": ["restroom", "..."], "aliasesTs": 1787... }
           which is far smaller (an alias used to repeat count, category, three timestamps...).
           An alias whose main tag is not in the cache yet stays as a flat entry. Old flat files load fine and are
           rewritten in the new format on the next save. */
        const isRealMain = e => !!(e && !e.aliasTo && e.count !== undefined && e.wikiName);
        function pack(c) {
            const out = {}, groups = {};
            for (const key of Object.keys(c)) {
                const e = c[key];
                if (!e || typeof e !== 'object') { out[key] = e; continue; }
                const t = e.aliasTo ? toKey(e.aliasTo) : null;
                if (t && t !== key && isRealMain(c[t])) { (groups[t] = groups[t] || []).push([key, e]); continue; }
                const copy = Object.assign({}, e);
                if (copy.aliasTo === null) delete copy.aliasTo;           // "no alias" is the default
                if (copy.isDeprecated === false) delete copy.isDeprecated;
                out[key] = copy;
            }
            for (const t of Object.keys(groups)) {
                const main = out[t] || (out[t] = Object.assign({}, c[t]));
                main.aliases = groups[t].map(([k]) => k);
                main.aliasesTs = Math.min.apply(null, groups[t].map(([, e]) => e.aliasTs || e.ts || Date.now()));
            }
            return out;
        }
        // returns the same object, expanded; `flat` = how many old-format alias entries it already held
        function unpack(json) {
            for (const key of Object.keys(json)) {
                const e = json[key];
                if (!e || typeof e !== 'object' || !Array.isArray(e.aliases)) continue;
                for (const name of e.aliases) {
                    if (json[name]) continue;
                    json[name] = { count: e.count, category: e.category, wikiName: e.wikiName, aliasTo: key, aliasChecked: true, aliasTs: e.aliasesTs || e.ts, isDeprecated: true, ts: e.ts };
                }
                delete e.aliases; delete e.aliasesTs;
            }
            return json;
        }
        // Only aliases that pack() can really fold count: an alias whose main tag is missing stays flat on disk, and
        // counting it rewrote the whole cache (tens of MB) on every page load.
        const hasFlatAliases = c => Object.keys(c).some(k => {
            const t = c[k] && c[k].aliasTo ? toKey(c[k].aliasTo) : null;
            return !!(t && t !== k && isRealMain(c[t]));
        });

        /* ---------- persistência ----------
           Localhost: the cache file is NEVER rewritten by the page. Only the entries that changed since the last save
           (compared by reference: every change makes a new entry object) are sent as pending lines (BooruPending);
           the server moves them into the file when it starts or from the index button. */
        let persistTimer = null;
        let snap = null;                 // Map(key -> entry already saved: file + pending lines)
        const touched = new Set();       // entries changed in place (same object)
        const takeSnapshot = () => { snap = new Map(); const c = cache(); for (const k in c) snap.set(k, c[k]); };
        function pendingRecords() {
            if (!snap) return [];
            const c = cache(), out = [];
            for (const k in c) {
                const e = c[k];
                if (snap.get(k) !== e || touched.has(k)) { if (e && typeof e === 'object') out.push({ s: cfg.id, o: 'c', k, e }); snap.set(k, e); }
            }
            for (const k of snap.keys()) if (!(k in c)) { out.push({ s: cfg.id, o: 'cx', k }); snap.delete(k); }
            touched.clear();
            return out;
        }
        async function persist(unload = false) {
            if (isLocalMode() && window.BooruPending) {
                window.BooruPending.add(pendingRecords(), unload);
                return;
            }
            if (isLocalMode()) {
                if (unload) postLocalCacheOnUnload(cfg.localFile, pack(cache()));
                else await postLocalCache(cfg.localFile, () => pack(cache()));
            } else if (typeof window.saveSetting === 'function') {
                await window.saveSetting(cfg.settingKey, pack(cache()));
            }
        }
        function schedulePersist() {
            syncTouch();
            clearTimeout(persistTimer);
            persistTimer = setTimeout(() => { persistTimer = null; persist(); }, 800);
        }
        function flushPersist(unload = false) {
            if (!persistTimer) return;
            clearTimeout(persistTimer); persistTimer = null;
            persist(unload);
        }
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPersist(false); });
        window.addEventListener('pagehide', () => flushPersist(true));
        window.addEventListener('beforeunload', () => flushPersist(true));

        /* ---------- API básica ---------- */
        function rowPatch(row, now) {
            return {
                count: parseInt(row.post_count) || 0,
                category: row.category,
                wikiName: row.name,
                isDeprecated: !!row.is_deprecated,
                ts: now
            };
        }

        // { ok:false } = erro | { ok:true, row:null } = não existe | { ok:true, row }
        async function fetchRow(tagName) {
            const wanted = toApi(tagName);
            try {
                const res = await fetch(`https://${host()}/tags.json?search[name]=${encodeURIComponent(wanted)}&limit=1`);
                if (!res.ok) { noteBadAnswer(res.status, res); return { ok: false, status: res.status }; }
                const arr = tagsArray(await res.json());
                const row = arr.find(r => String(r.name || '').toLowerCase() === wanted) || null;
                noteOk();
                return { ok: true, row };
            } catch (e) {
                noteRefused(0);
                return { ok: false };
            }
        }

        // { ok:false } = erro | { ok:true, aliasTo:null|string }
        async function fetchAlias(tagName) {
            const url = `https://${host()}/tag_aliases.json?search[antecedent_name]=${encodeURIComponent(toApi(tagName))}&search[status]=active&limit=1`;
            try {
                const res = await fetch(url);
                if (!res.ok) {
                    console.warn(`[${cfg.label} Alias] HTTP error`, res.status, res.statusText, 'for', url);
                    noteBadAnswer(res.status, res);
                    return { ok: false };
                }
                const data = await res.json();
                const arr = Array.isArray(data) ? data : [];
                noteOk();
                return { ok: true, aliasTo: (arr[0] && arr[0].consequent_name) ? arr[0].consequent_name.replace(/_/g, ' ') : null };
            } catch (e) {
                noteRefused(0);
                return { ok: false };
            }
        }

        function getCachedTag(tag) {
            const key = (tag || '').toLowerCase();
            if (sql) askLater(key);
            if (isUnknown(key)) {
                return { count: 0, category: 0, isDeprecated: false, aliasChecked: true, wikiChecked: true, hasWikiInfo: false, ts: Date.now(), wikiTs: Date.now() };
            }
            return cache()[key] || null;
        }

        async function resolveAlias(tagName) {
            const key = tagName.toLowerCase();
            await need([key]);
            const cached = cache()[key];
            if (cached && cached.aliasChecked && (Date.now() - (cached.aliasTs || 0)) < TTL.alias) return cached.aliasTo || null;
            const r = await fetchAlias(tagName);
            if (!r.ok) return (cached && cached.aliasTo) || null; // erro: NÃO grava aliasChecked
            put(key, { aliasChecked: true, aliasTs: Date.now(), aliasTo: r.aliasTo });
            return r.aliasTo;
        }

        /* Infos de 1 tag (usa o cache dentro do TTL).
           strict=false: em erro devolve o que estiver no cache (ou null).
           strict=true:  em erro devolve null; tag inexistente -> { count:0, notFound:true }. */
        async function fetchSingleTagInfo(tagName, force = false, strict = false) {
            const key = tagName.toLowerCase();
            await need([key, toKey(tagName)]);
            if (isUnknown(key) && !force) return { count: 0, category: 0 };
            const cached = cache()[key];
            if (!force && cached && cached.count !== undefined && (Date.now() - (cached.ts || 0)) < TTL.count) return cached;
            const r = await fetchRow(tagName);
            if (!r.ok) return strict ? null : (cached || null);
            if (r.row) return put(key, rowPatch(r.row, Date.now()));
            return strict ? { count: 0, category: 0, notFound: true } : (cached || null);
        }

        // true = existe (cache atualizado) | false = API confirmou que não existe | null = não deu pra saber
        async function tagExists(tagName) {
            await need([toKey(tagName)]);
            const r = await fetchRow(tagName);
            if (!r.ok) return null;
            if (!r.row) return false;
            put(toKey(tagName), rowPatch(r.row, Date.now()));
            return true;
        }

        /* Resolve as tags com 0 posts: alias -> conta da tag destino;
           sem alias -> checagem exata antes de marcar como unknown. */
        async function resolveZeroCountTags(zeroTags, force, onProgress, base, grand) {
            let idx = 0;
            for (const tag of zeroTags) {
                if (cancelled()) break;
                if (onProgress) onProgress(Math.min(grand, base + idx), grand);
                idx++;
                const key = tag.toLowerCase();
                const already = cache()[key];
                if (already && already.aliasChecked && !force) continue;

                const r = await fetchAlias(tag);
                await sleep(D.alias);
                if (!r.ok) continue; // erro de rede/API: tenta no próximo scan
                const now = Date.now();
                if (r.aliasTo) {
                    const info = await fetchSingleTagInfo(r.aliasTo, force);
                    put(key, {
                        count: (info && info.count) || 0,
                        category: (info && info.category) || 0,
                        aliasTo: r.aliasTo, aliasChecked: true, aliasTs: now, isDeprecated: true, ts: now
                    });
                    await sleep(D.single);
                } else {
                    const exists = await tagExists(tag);
                    await sleep(D.exists);
                    if (exists === false) markUnknown(key);
                    else if (exists === true) put(key, { aliasTo: null, aliasChecked: true, aliasTs: now });
                }
            }
        }

        /* ---------- LOTE: contagem + categoria ---------- */
        // Site offline / having issues: nothing is scanned or requested (the status is checked first, see booru_status.js).
        async function siteUp() { return !window.BooruStatus || await window.BooruStatus.ensure(cfg.id); }
        function fetchCountsBatch(tags, force = false, onProgress) {
            return queueBatch(async () => {
                await ready();          // never ask the site for what the cache file (still loading) already has
                await need(tags.filter(Boolean).map(t => t.toLowerCase()));
                if (!(await siteUp())) return { fetched: 0, offline: true };
                const now = Date.now();
                const toFetch = tags.filter(t => {
                    if (!t || t.startsWith('NL:')) return false;
                    const key = t.toLowerCase();
                    if (isUnknown(key) && !force) return false;
                    const c = cache()[key];
                    if (force || !c || c.count === undefined) return true;
                    if (c.count === 0 && !c.wikiName && !c.aliasTo) return true; // placeholder nunca confirmado
                    if (!c.aliasChecked) return true;
                    return (now - (c.ts || 0)) > TTL.count;
                });
                if (toFetch.length === 0) return { fetched: 0 };

                let fetched = 0;
                const zero = [];

                if (cfg.batchCounts) {
                    for (let i = 0; i < toFetch.length; i += 50) {
                        if (cancelled()) break;
                        if (onProgress) onProgress(i, toFetch.length);
                        const chunk = toFetch.slice(i, i + 50);
                        const query = chunk.map(t => encodeURIComponent(toApi(t))).join(',');
                        try {
                            // limit = tamanho do lote (sem ele o Danbooru devolve só 20).
                            const res = await fetch(`https://${host()}/tags.json?search[name_comma]=${query}&limit=${chunk.length}`);
                            if (res.ok) {
                                const found = new Map(), rows = tagsArray(await res.json());
                                await need(rows.map(row => toKey(row.name)));
                                rows.forEach(row => {
                                    const key = toKey(row.name);
                                    found.set(key, parseInt(row.post_count) || 0);
                                    put(key, rowPatch(row, now));
                                });
                                chunk.forEach(t => {
                                    const key = t.toLowerCase();
                                    const count = found.get(key) || 0;
                                    if (!found.has(key)) put(key, { count: 0, ts: now });
                                    if (count === 0) zero.push(t);
                                    else put(key, { aliasTo: null, aliasChecked: true, aliasTs: now });
                                });
                                fetched += chunk.length;
                            }
                        } catch (e) {}
                        await sleep(D.batch);
                    }
                } else {
                    let n = 0;
                    for (const tag of toFetch) {
                        if (cancelled()) break;
                        if (onProgress) onProgress(n++, toFetch.length);
                        const info = await fetchSingleTagInfo(tag, force, true);
                        await sleep(D.single);
                        if (info === null) continue; // erro: tenta no próximo scan
                        if ((info.count || 0) === 0) zero.push(tag);
                        else put(tag.toLowerCase(), { aliasTo: null, aliasChecked: true, aliasTs: Date.now() });
                        fetched++;
                    }
                }

                // progress continues over the tags with 0 posts (alias / exact-name checks), which is most of the time for rechecks
                await resolveZeroCountTags(zero, force, onProgress, toFetch.length - zero.length, toFetch.length);
                if (onProgress && !cancelled()) onProgress(toFetch.length, toFetch.length);
                schedulePersist();
                return { fetched };
            });
        }

        // Saves one wiki result: the short info goes to the cache; with Expand save mode ON the full text goes to wiki_full.json.
        const lastBody = new Map();   // key -> raw DText of the last wiki downloaded (memory only; used by the recursive mode)
        function applyWiki(key, w, now) {
            if (w && w.full) { if (lastBody.size > 300) lastBody.clear(); lastBody.set(key, w.full); }
            if (!useFile()) {
                put(key, { wikiChecked: true, wikiTs: now, hasWikiInfo: w.hasWikiInfo, description: w.description });
                return;
            }
            // Localhost: the cache keeps only the flags; the text goes to wiki_full.json according to the mode.
            put(key, { wikiChecked: true, wikiTs: now, hasWikiInfo: w.hasWikiInfo });
            delete cache()[key].description;
            if (!storeOn()) return;
            if (!w.hasWikiInfo) { window.WikiFull.remove(cfg.id, key); return; }
            if (fullOn()) { if (w.full) window.WikiFull.set(cfg.id, key, w.full, now, true); }
            else {
                const cur = window.WikiFull.get(cfg.id, key);
                if (!cur || !cur.full) window.WikiFull.set(cfg.id, key, w.description, now, false);   // a saved full text is never downgraded (old broken summaries are replaced)
            }
        }

        /* Saves the full wiki text of a tag that is already in the cache (used by the Tag Interrogator after a live read). */
        function saveWikiFull(rawTag, body) {
            if (!storeOn() || !body || !String(body).trim()) return false;
            const key = toKey(rawTag);
            if (!cache()[key]) return false;
            if (fullOn()) return window.WikiFull.set(cfg.id, key, body, Date.now(), true);
            const cur = window.WikiFull.get(cfg.id, key);
            if (cur && !cur.broken) return false;           // an old broken summary is replaced
            return window.WikiFull.set(cfg.id, key, cleanWiki(body), Date.now(), false);
        }

        /* ---------- wiki de 1 tag ----------
           { ok:false } = erro | { ok:true, hasWikiInfo, description } */
        async function fetchWiki(wikiName) {
            try {
                // e621 dropped /wiki_pages/<name>.json ("old_api"): its wiki is found by searching the title
                const isE = /e(621|926)\.net/.test(host());
                const res = await fetch(isE ? `https://${host()}/wiki_pages.json?search[title]=${encodeURIComponent(wikiName)}&limit=1`
                                            : `https://${host()}/wiki_pages/${encodeURIComponent(wikiName)}.json`);
                if (res.status === 404) { noteOk(); return { ok: true, hasWikiInfo: false, description: '' }; }
                if (!res.ok) { noteBadAnswer(res.status, res); return { ok: false, status: res.status }; }
                let data = await res.json();
                if (isE) data = Array.isArray(data) ? (data[0] || null) : data;
                noteOk();
                if (data && data.body && data.body.trim()) return { ok: true, hasWikiInfo: true, description: cleanWiki(data.body), full: String(data.body).trim() };
                return { ok: true, hasWikiInfo: false, description: '' };
            } catch (e) {
                noteRefused(0);   // network error, status gate closed, or a body that is not JSON (error page)
                return { ok: false };
            }
        }

        /* ---------- LOTE: descrição da wiki ---------- */
        function fetchWikiBatch(tags, force = false, onEachTag, onProgress) {
            return queueBatch(async () => {
                await ready();
                await need(tags.filter(Boolean).map(t => t.toLowerCase()));
                if (storeOn()) { try { await window.WikiFull.load(); } catch (e) {} }
                if (!(await siteUp())) return { fetched: 0, found: 0, offline: true };
                const now = Date.now();
                const toFetch = tags.filter(t => {
                    if (!t || t.startsWith('NL:')) return false;
                    const key = t.toLowerCase();
                    if (isUnknown(key) && !force) return false;
                    const c = cache()[key];
                    if (force || !c || !c.wikiChecked) return true;
                    if (storeOn() && c.hasWikiInfo && textMissing(key)) return true;   // wiki text not saved yet (or only the summary while mode = full)
                    return (now - (c.wikiTs || 0)) > TTL.wiki;
                });
                if (toFetch.length === 0) return { fetched: 0, found: 0 };

                let processed = 0, found = 0, sincePersist = 0, lastPersist = Date.now();
                for (const tag of toFetch) {
                    if (cancelled()) break;
                    try {
                        const key = tag.toLowerCase();
                        const wikiName = (cache()[key] && cache()[key].wikiName) || toApi(tag);
                        // Ask again for the SAME tag until the API answers (cooldown between refusals, see standby()).
                        let w;
                        for (;;) {
                            limitSeen = null;
                            w = await fetchWiki(wikiName);
                            if (w.ok || !limitSeen) break;
                            if (!(await standby(takeRefusal()))) break;
                        }
                        if (cancelled() && !w.ok) break;
                        // Só grava wikiChecked quando a API respondeu de verdade (OK ou 404).
                        if (w.ok) { applyWiki(key, w, Date.now()); sincePersist++; }
                        if (w.hasWikiInfo) found++;
                        processed++;
                        if (onEachTag) onEachTag(key, !!w.hasWikiInfo);
                        if (onProgress) onProgress(processed, toFetch.length, found);
                    } catch (e) {
                        console.warn(`[${cfg.label}] Fill wiki: skipped "${tag}" after an error`, e);   // one bad tag never ends the whole run
                        processed++;
                        if (onProgress) onProgress(processed, toFetch.length, found);
                    }
                    // checkpoint: only when something changed, and not on every few tags (the whole cache file is rewritten each time)
                    if (sincePersist >= 150 || (sincePersist > 0 && Date.now() - lastPersist > 90000)) {
                        await persist(); sincePersist = 0; lastPersist = Date.now();
                    }

                    await sleep(D.wiki);
                }
                await persist();
                return { fetched: processed, found };
            });
        }

        /* ---------- WIKI RECURSIVA ----------
           Wiki texts (DText) link to other tags: [[long hair]], [[long hair|label]], "label":/wiki_pages/long_hair.
           extractWikiLinks() returns those tag names; wikiRecursive() follows them: a linked tag that is already saved
           (with its wiki info) is NOT downloaded again — only its own links are followed when its full text is saved —
           and a linked tag that is not saved yet is downloaded (count, category, wiki + text) and followed in turn. */
        function extractWikiLinks(body) {
            const out = new Set(), s = String(body || '');
            const add = (n) => {
                n = String(n || '').trim();
                try { n = decodeURIComponent(n); } catch (e) {}
                n = n.replace(/#.*$/, '').trim();
                if (!n || n.length > 80 || /[:{}<>\/?]/.test(n) || /^\d+$/.test(n)) return;   // namespaces (help:, howto:), URLs, ids
                out.add(toKey(n));
            };
            for (const m of s.matchAll(/\[\[([^\]\n]+?)\]\]/g)) add(m[1].split('|')[0]);
            for (const m of s.matchAll(/\/wiki_pages\/([^\s)\]"'<>?#]+)/g)) add(m[1]);
            return out;
        }

        function fullTextTags() {
            return window.WikiFull ? window.WikiFull.keys(cfg.id, true) : [];
        }

        function wikiRecursive(seeds, opts) {
            opts = opts || {};
            return queueBatch(async () => {
                const maxDepth = Math.max(0, opts.depth == null ? 3 : opts.depth), maxNew = opts.maxNew || Infinity;   // no limit by default: it runs until every link is resolved (the Stop button cancels)
                const visited = new Set(), q = [];
                (seeds || []).forEach(t => {
                    const k = toKey(t);
                    if (!k || k.startsWith('nl:') || visited.has(k)) return;
                    visited.add(k); q.push({ k, d: 0, seed: true });
                });
                const fullOf = async (k) => {
                    const e = window.WikiFull && window.WikiFull.get(cfg.id, k);
                    return e && e.full ? window.WikiFull.text(cfg.id, k, () => q.slice(0, 600).map(x => x.k)) : null;
                };
                let done = 0, requests = 0, added = 0;
                const now = Date.now();
                while (q.length) {
                    if (cancelled()) break;
                    const { k, d, seed } = q.shift();
                    let body = null, requested = false;
                    if (sql && !asked.has(k)) await need([k].concat(q.slice(0, 1000).map(x => x.k)));
                    const c = cache()[k];
                    if (seed) {
                        const needs = !isUnknown(k) && (!c || !c.wikiChecked || (storeOn() && c.hasWikiInfo && textMissing(k)) || (now - (c.wikiTs || 0)) > TTL.wiki);
                        if (needs) {
                            limitSeen = null;
                            const w = await fetchWiki((c && c.wikiName) || toApi(k));
                            if (!w.ok && limitSeen) {            // refused: standby, then the same tag again (not counted yet)
                                if (!(await standby(takeRefusal()))) break;
                                q.unshift({ k, d, seed }); continue;
                            }
                            requested = true;
                            if (w.ok) applyWiki(k, w, now);
                            body = w.full || null;
                        } else body = await fullOf(k);
                    } else if (isUnknown(k)) {
                        body = null;
                    } else if (c && c.wikiChecked && !(storeOn() && c.hasWikiInfo && textMissing(k))) {
                        body = await fullOf(k);   // already saved: nothing to download, just follow its links
                    } else if (added < maxNew) {
                        limitSeen = null;
                        await lookupSingleTag(k);
                        if (limitSeen) {                          // refused somewhere inside the lookup: standby, then the same tag again
                            if (!(await standby(takeRefusal()))) break;
                            q.unshift({ k, d, seed }); continue;
                        }
                        requested = true;
                        if (isUnknown(k)) unmarkUnknown(k);   // a wiki link to something that is not a tag: do not flag it as an unknown tag
                        else if (cache()[k]) added++;
                        body = lastBody.get(k) || null;
                    }
                    lastBody.delete(k);
                    if (body && d < maxDepth) {
                        extractWikiLinks(body).forEach(n => { if (n !== k && !visited.has(n)) { visited.add(n); q.push({ k: n, d: d + 1 }); } });
                    }
                    done++;
                    if (opts.onProgress) opts.onProgress(done, done + q.length, added);
                    if (requested) {
                        requests++;
                        if (requests % 150 === 0) await persist();
                        await sleep(D.wiki);
                    }
                }
                await persist();
                return { processed: done, requests, added };
            });
        }

        /* ---------- BUSCA MANUAL (1 tag) ---------- */
        async function lookupSingleTag(rawTag) {
            const tag = toApi(rawTag);
            const key = toKey(rawTag);
            const now = Date.now();
            await need([key]);

            if (isUnknown(key)) {
                // A lista de unknown pode estar errada — confirma ao vivo antes.
                const exists = await tagExists(key);
                if (exists === true) unmarkUnknown(key);
                else return { count: 0, category: 0, wikiName: key, hasWikiInfo: false, description: `Unknown custom tag (not on ${cfg.label}).` };
            }

            const cached = cache()[key];
            const fakeZero = !!(cached && cached.count === 0 && !cached.wikiName && !cached.aliasTo);
            const needsBasic = !cached || cached.count === undefined || fakeZero || (now - (cached.ts || 0)) > TTL.count;
            const needsWiki = !cached || !cached.wikiChecked || (now - (cached.wikiTs || 0)) > TTL.wiki ||
                (storeOn() && !!cached.hasWikiInfo && textMissing(key));

            if (needsBasic) {
                const r = await fetchRow(tag);
                if (!r.ok) return cache()[key] || null; // erro da API: não conclui nada
                if (r.row) {
                    put(key, rowPatch(r.row, now));
                } else {
                    const a = await fetchAlias(key);
                    if (!a.ok) return cache()[key] || null;
                    if (a.aliasTo) {
                        const info = await fetchSingleTagInfo(a.aliasTo);
                        put(key, {
                            count: (info && info.count) || 0,
                            category: (info && info.category) || 0,
                            wikiName: (info && info.wikiName) || toApi(a.aliasTo),
                            aliasTo: a.aliasTo, aliasChecked: true, aliasTs: now, isDeprecated: true, ts: now
                        });
                    } else {
                        markUnknown(key); // a API respondeu: não existe e não é alias
                        return null;
                    }
                }
            }

            if (needsWiki && cache()[key]) {
                const w = await fetchWiki(cache()[key].wikiName || tag);
                if (w.ok) applyWiki(key, w, now);
            }

            schedulePersist();
            return cache()[key] || null;
        }

        /* ---------- AUTOCOMPLETE ----------
           Só devolve tags CONFIRMADAS no site (post_count > 0, ou alias cuja
           tag principal tem posts). Placeholders "count 0" que o scan em lote
           grava para tags do dataset que não existem no site NUNCA aparecem
           aqui (era isso que mostrava tags desconhecidas em azul com "0").
           A API é consultada uma vez por termo a cada 10 min (memo em memória);
           dentro dessa janela o cache local responde sozinho. O autocomplete pede
           primeiro opts.localOnly (instantâneo) e só depois a busca completa. */
        const SEARCH_MEMO_TTL = 10 * 60 * 1000;
        const searchMemo = new Map();   // query -> ts da última consulta à API

        function confirmedEntry(key, entry) {
            if (!entry || isUnknown(key)) return false;
            if (entry.aliasTo) return (entry.count || 0) > 0;
            return (entry.count || 0) > 0;
        }

        async function searchTagMatches(query, limit = 6, opts) {
            const now = Date.now();
            const queryLower = String(query || '').trim().toLowerCase().replace(/_/g, ' ');
            if (!queryLower) return [];
            const localResults = [];
            const c = cache(), ix = searchIndex(), seenLocal = new Set();
            const consider = (key) => {
                if (!key.includes(queryLower) || seenLocal.has(key)) return false;
                const entry = c[key];
                if (!confirmedEntry(key, entry)) return false;
                seenLocal.add(key);
                localResults.push({
                    name: key, post_count: entry.count || 0, category: entry.category || 0,
                    isAlias: !!entry.aliasTo, aliasTo: entry.aliasTo || null, isDeprecated: !!entry.isDeprecated
                });
                return true;
            };
            // opts.ranked (suggestion lists): 0 = the name starts with the text, 1 = a word of it does, 2 = the text is inside it
            const ranked = !!(opts && opts.ranked);
            const tier = name => !ranked || name.startsWith(queryLower) ? 0 : name.includes(' ' + queryLower) ? 1 : 2;
            const byRank = (a, b) => tier(a.name) - tier(b.name) || b.post_count - a.post_count || !!a.isAlias - !!b.isAlias;   // same count: the real tag before its aliases
            // most used first: the first `limit` hits are already the answer, no need to look at the rest
            for (let i = 0, hits = 0, best = 0, ks = ix.keys; i < ks.length && (ranked ? best < limit && !(hits >= limit && i > 60000) : hits < limit); i++) {
                if (consider(ks[i])) { hits++; if (ks[i].startsWith(queryLower)) best++; }
            }
            if (sql) {
                let rows = [];
                try { rows = await window.BooruSql.post('search', { site: cfg.id, text: queryLower, limit: limit + 10, ranked }); }   // a few more: the ones marked unknown are left out
                catch (e) { await goFull(); return searchTagMatches(query, limit, opts); }
                for (const [name, count, category, aliasTo, isDeprecated] of rows) {
                    if (seenLocal.has(name) || gone.has(name)) continue;
                    if (store[name]) { consider(name); continue; }        // the entry in memory may be newer
                    if (isUnknown(name)) continue;
                    seenLocal.add(name);
                    localResults.push({ name, post_count: count, category, isAlias: !!aliasTo, aliasTo, isDeprecated });
                }
            }
            ix.extra.forEach(consider);                          // tags added after the index was built
            localResults.sort(byRank);

            // opts.localOnly: instant answer from the cache (file), no network. The caller then runs
            // the normal search in the background to complete the list with tags the cache doesn't know yet.
            if (opts && opts.localOnly) return localResults.slice(0, limit);
            const memoTs = searchMemo.get(queryLower) || 0;
            if (localResults.length >= limit && (now - memoTs) < SEARCH_MEMO_TTL) return localResults.slice(0, limit);
            if (!enabled()) return localResults.slice(0, limit);

            const wc = wildcard(query);
            let directRaw = [], directOk = false;
            try {
                // hide_empty: o site não devolve tags com 0 posts.
                const res = await fetch(`https://${host()}/tags.json?search[name_matches]=${wc}&search[hide_empty]=true&search[order]=count&limit=${limit}`);
                if (res.ok) { directRaw = tagsArray(await res.json()); directOk = true; }
            } catch (e) {}

            const aliasMap = new Map();
            try {
                const res = await fetch(`https://${host()}/tag_aliases.json?search[antecedent_name_matches]=${wc}&search[status]=active&limit=${Math.max(limit * 2, 12)}`);
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data)) data.forEach(a => { if (a.antecedent_name) aliasMap.set(a.antecedent_name, a.consequent_name); });
                }
            } catch (e) {}
            if (directOk) searchMemo.set(queryLower, now);

            if (sql) await need([...directRaw.map(t => toKey(t.name)), ...[...aliasMap.keys()].map(toKey)]);
            const results = [...localResults];
            const seen = new Set(localResults.map(r => r.name));
            const pushAlias = async (key, consequent) => {
                const to = consequent.replace(/_/g, ' ');
                const info = await fetchSingleTagInfo(to);
                const count = (info && info.count) || 0, category = (info && info.category) || 0;
                put(key, { count, category, aliasTo: to, aliasChecked: true, aliasTs: now, isDeprecated: true, ts: now });
                if (count > 0) results.push({ name: key, post_count: count, category, isAlias: true, aliasTo: to, isDeprecated: true });
            };

            for (const t of directRaw) {
                const key = toKey(t.name);
                if (seen.has(key)) continue;
                seen.add(key);
                const aliasTo = aliasMap.get(t.name);
                if (aliasTo) {
                    await pushAlias(key, aliasTo);
                } else {
                    put(key, Object.assign(rowPatch(t, now), { aliasTo: null, aliasChecked: true, aliasTs: now }));
                    const count = parseInt(t.post_count) || 0;
                    if (count > 0) results.push({ name: key, post_count: count, category: t.category, isAlias: false, isDeprecated: !!t.is_deprecated });
                }
            }
            // Aliases que não vieram na busca direta: no máximo `limit` (cada um pode custar 1 requisição).
            let extraAliases = 0;
            for (const [antecedent, consequent] of aliasMap.entries()) {
                if (extraAliases >= limit) break;
                const key = toKey(antecedent);
                if (seen.has(key)) continue;
                seen.add(key);
                extraAliases++;
                await pushAlias(key, consequent);
            }

            const dedup = new Map();
            for (const r of results) {
                const k = r.name.toLowerCase();
                const ex = dedup.get(k);
                if (!ex || (r.isAlias && !ex.isAlias)) dedup.set(k, r);
            }
            const out = Array.from(dedup.values()).sort(byRank);
            if (out.length > 0) schedulePersist();
            return out.slice(0, limit);
        }

        /* ---------- MANUTENÇÃO ---------- */
        // Online: o cache vive no blob de settings (regravado inteiro) — remove entradas paradas há 180+ dias.
        function pruneOnline() {
            if (isLocalMode()) return;
            const now = Date.now();
            let removed = 0;
            Object.keys(cache()).forEach(key => {
                const e = cache()[key] || {};
                const last = Math.max(e.ts || 0, e.wikiTs || 0, e.aliasTs || 0);
                if (last && (now - last) > TTL.prune) { delete cache()[key]; removed++; }
            });
            if (removed > 0) { keepIndex(); schedulePersist(); log(`Maintenance prune (IndexedDB): removed ${removed} entr(ies) with no activity for 180+ days.`); }
        }

        // Migração única: unknown antigos (sem o selo verifiedFlag) voltam a ser checados.
        async function migrateLegacyUnknown() {
            if (!cfg.migrationKey || typeof window.getSetting !== 'function' || typeof window.saveSetting !== 'function') return;
            try {
                if (await window.getSetting(cfg.migrationKey, false)) return;
                let released = 0;
                Object.keys(window.unknownTagsCache).forEach(k => {
                    const e = window.unknownTagsCache[k];
                    if (e && e[cfg.unknownFlag] && !e[cfg.verifiedFlag]) {
                        noteUnknown(cfg.id, k, false);
                        delete e[cfg.unknownFlag];
                        if (!Object.keys(e).some(x => x !== 'ts')) delete window.unknownTagsCache[k];
                        released++;
                    }
                });
                if (released > 0) { keepIndex(); await window.saveUnknownTags(); }
                await window.saveSetting(cfg.migrationKey, true);
                log(`Migration: ${released} old "unknown" tag(s) released to be checked again.`);
            } catch (e) {
                console.warn(`[${cfg.label}] Unknown-tags migration failed`, e);
            }
        }

        /* ---------- BOOT ---------- */
        // The cache file arrives in blocks (MATBigJson, tagmanager_wiki_full.js): the page never freezes while it loads.
        const readCacheFile = onPart => window.MATBigJson('/' + cfg.localFile + '?t=' + Date.now(),
            { prepare: new Function('json', `const unpack = ${unpack}; return { '': unpack(json) };`) }, onPart);
        const stampOf = e => Math.max(e.ts || 0, e.wikiTs || 0, e.aliasTs || 0);
        let bootP = null;
        const boot = () => bootP || (bootP = doBoot());
        const ready = () => bootP ? bootP.catch(() => {}) : (window.MATBootGate ? window.MATBootGate.then(boot).catch(() => {}) : Promise.resolve());
        async function doBoot() {
            if (isLocalHost()) {
                window[cfg.localModeVar] = true;
                let needsSync = false;
                if (window.BooruSync) window.BooruSync.register(cfg.localFile, async () => {   // worker saved newer tags while this page was open
                    await ready();
                    if (sql) { const ks = [...asked.keys()]; asked.clear(); if (await need(ks)) announce(); return; }
                    let n = 0;
                    await readCacheFile(disk => {
                        const mem = cache();
                        Object.keys(disk).forEach(k => {
                            const d = disk[k], m = mem[k];
                            if (d && typeof d === 'object' && (!m || stampOf(d) > stampOf(m))) { mem[k] = d; if (snap) snap.set(k, d); n++; indexAdd(k); }
                        });
                    });
                    if (n) keepIndex();
                });
                await window.loadUnknownTags();
                const oldStore = typeof window.getSetting === 'function' ? await window.getSetting(cfg.settingKey, null) : null;
                if (!(oldStore && Object.keys(oldStore).length) && window.BooruSql && await window.BooruSql.ready()) {
                    startSql();
                    const learned = {};
                    // what the pages learned and was not imported yet (local/page_pending.jsonl)
                    if (window.BooruPending) (await window.BooruPending.load()).forEach(r => {
                        if (r.s !== cfg.id || !r.k) return;
                        if (r.o === 'c' && r.e) { gone.delete(r.k); const m = store[r.k]; if (!m || ownStamp(r.e) >= ownStamp(m)) { store[r.k] = learned[r.k] = r.e; snap.set(r.k, r.e); } }
                        else if (r.o === 'cx') { gone.add(r.k); delete store[r.k]; snap.delete(r.k); }
                    });
                    searchIndex(); Object.keys(learned).forEach(indexAdd);
                    bump();
                    await migrateLegacyUnknown();
                    return;
                }
                const mem = cache();
                const saved = new Map();   // what is already saved: only what differs from it is sent later
                // an entry learned while the file was still loading only gives way to a newer one
                const take = (k, e) => { saved.set(k, e); const m = mem[k]; if (!m || !(stampOf(m) > stampOf(e || {}))) mem[k] = e; };
                // Folded aliases -> one entry per alias in memory (done in the worker); "count 0, never confirmed" entries are
                // dropped (memory only: the server does the same when it imports). Then the pending lines are applied on top.
                // `wikiFull` used to be written inside this cache: move it to wiki_full.json so this file stays small.
                try {
                    await readCacheFile(part => {
                        for (const key in part) {
                            const e = part[key];
                            if (e && e.count === 0 && e.aliasChecked && !e.aliasTo && !e.wikiName) continue;
                            if (e && e.wikiFull && window.WikiFull) {
                                window.WikiFull.set(cfg.id, key, e.wikiFull, e.wikiFullTs);
                                delete e.wikiFull; delete e.wikiFullTs; touched.add(key); needsSync = true;
                            }
                            take(key, e);
                        }
                    });
                } catch (e) { console.warn(`[${cfg.label}] Could not read ${cfg.localFile}`, e); }
                if (window.BooruPending) {
                    (await window.BooruPending.load()).forEach(r => {
                        if (r.s !== cfg.id || !r.k) return;
                        if (r.o === 'c' && r.e) take(r.k, r.e); else if (r.o === 'cx') { delete mem[r.k]; saved.delete(r.k); }
                    });
                }

                // Dados antigos que ficaram no IndexedDB antes do modo local existir.
                if (typeof window.getSetting === 'function') {
                    const old = await window.getSetting(cfg.settingKey, null);
                    if (old && Object.keys(old).length > 0) {
                        Object.keys(old).forEach(k => { if (!mem[k]) mem[k] = old[k]; });
                        needsSync = true;
                        if (typeof window.saveSetting === 'function') await window.saveSetting(cfg.settingKey, {});
                    }
                }

                snap = saved;
                bump();
                setTimeout(() => { try { searchIndex(); } catch (e) {} }, 1500);   // build the search index while idle, not on the first keystroke
                if (needsSync) await persist();
            } else {
                window[cfg.localModeVar] = false;
                await window.loadUnknownTags();
                if (typeof window.getSetting === 'function') {
                    window[cfg.cacheVar] = unpack(await window.getSetting(cfg.settingKey, window[cfg.cacheVar] || {}));
                    bump();
                    pruneOnline();
                }
            }
            await migrateLegacyUnknown();
        }

        /* 📚 Fill wiki, step 1: move the `description` (800-char summary) still stored in this cache into
           local/wiki_full.json (as a short entry, unless a text is already there) and drop it from the cache. */
        async function migrateDescriptions() {
            if (!useFile()) return { moved: 0, cleaned: 0, ok: false };
            await goFull();                                // Fill wiki goes over every saved tag (the list is made right after this)
            try { await window.WikiFull.load(); } catch (e) {}
            if (!window.WikiFull.ready()) return { moved: 0, cleaned: 0, ok: false };   // file unreadable: do not touch anything
            let moved = 0, cleaned = 0;
            const c = cache();
            for (const key of Object.keys(c)) {
                const e = c[key];
                if (!e || e.description === undefined || key.startsWith('NL:')) continue;
                if (e.hasWikiInfo && e.description && !window.WikiFull.has(cfg.id, key)) {
                    window.WikiFull.set(cfg.id, key, e.description, e.wikiTs || e.ts, false); moved++;
                }
                delete e.description; touched.add(key); cleaned++;
            }
            if (cleaned) { bump(); await persist(); }
            return { moved, cleaned, ok: true };
        }

        /* 📚 Fill wiki, step 2: saved tags whose wiki text is missing (or only the summary while mode = full)
           or whose wiki check is older than the wiki TTL (30 days). */
        function wikiFillList() {
            if (!storeOn()) return [];
            const now = Date.now();
            return Object.keys(cache()).filter(k => {
                if (!k || k.startsWith('NL:')) return false;
                const e = cache()[k];
                if (!e || !e.hasWikiInfo) return false;
                return textMissing(k) || (now - (e.wikiTs || 0)) > TTL.wiki;
            });
        }

        /* Idle auto-fill: which of these tags still lack info (counts, wiki flag, wiki text) or have outdated info. */
        function missingInfo(tags) {
            const now = Date.now();
            return (tags || []).filter(t => {
                if (!t || String(t).startsWith('NL:')) return false;
                const key = String(t).toLowerCase();
                if (isUnknown(key)) return false;
                const c = cache()[key];
                if (!c || c.count === undefined || (now - (c.ts || 0)) > TTL.count) return true;
                if (!c.wikiChecked || (now - (c.wikiTs || 0)) > TTL.wiki) return true;
                return storeOn() && !!c.hasWikiInfo && textMissing(key);
            });
        }

        /* Idle auto-fill: one page of the site's tag list, most used first. Every tag that is NOT in the cache yet is added
           (count, category, name) — its wiki is filled in afterwards. { ok, n, added, end } */
        async function crawlPage(page, limit = 100) {
            try {
                const res = await fetch(`https://${host()}/tags.json?search[order]=count&search[hide_empty]=true&limit=${limit}&page=${page}`);
                if (res.status === 410 || res.status === 404) return { ok: true, n: 0, added: 0, end: true };
                if (!res.ok) return { ok: false, status: res.status };
                const rows = tagsArray(await res.json());
                const now = Date.now();
                await need(rows.filter(r => r && r.name).map(r => toKey(r.name)));
                let added = 0;
                for (const row of rows) {
                    if (!row || !row.name || !(parseInt(row.post_count) > 0)) continue;
                    const key = toKey(row.name);
                    if (cache()[key] || isUnknown(key)) continue;
                    cache()[key] = Object.assign(rowPatch(row, now), { aliasTo: null, aliasChecked: true, aliasTs: now }); added++; indexAdd(key);   // it is listed with posts: a real tag, not an alias
                }
                if (added) { keepIndex(); schedulePersist(); }
                return { ok: true, n: rows.length, added, end: rows.length < limit };
            } catch (e) {
                return { ok: false };
            }
        }

        const client = {
            id: cfg.id, label: cfg.label, host, cache, bump, need, usesSql: () => sql,
            isUnknown, markUnknown, unmarkUnknown,
            getCachedTag, resolveAlias, fetchSingleTagInfo, tagExists,
            fetchCountsBatch, fetchWikiBatch, wikiRecursive, fullTextTags, extractWikiLinks, lookupSingleTag, searchTagMatches, saveWikiFull, migrateDescriptions, wikiFillList, missingInfo, crawlPage, isBusy: () => queued > 0,
            persist, schedulePersist, flushPersist, boot, ready
        };
        if (cfg.autoBoot !== false) window.addEventListener('DOMContentLoaded', () => window.MATBootGate ? window.MATBootGate.then(boot) : boot());   // MATBootGate: Tag Manager's Dataset mode waits for the first click
        return client;
    };
})();
