/* =========================================================================
   DANBOORU / E621 AUTOCOMPLETE
   ---------------------------------------------------------------------
   Caixinha de sugestões que aparece ao digitar num input de tag
   (active/master/preset/replace). As duas fontes são consultadas pelas
   funções dos cores (window.dbSearchTagMatches / window.e621SearchTagMatches),
   que já usam o cache compartilhado e resolvem aliases.

   CORES: só 3, uma por origem (window.TAG_SOURCE_COLORS, booru_core):
   - Danbooru (azul)  — também quando a tag existe nos dois sites
   - e621 / e926 (rosa)
   - desconhecida (cinza) — não existe em nenhum dos dois (ex.: tag só do dataset)

   ORDEM: 5 do Danbooru primeiro, depois 5 do e621 (ver fetchBooruSuggestions),
   e por último 1 tag desconhecida do dataset (cinza), se houver.
   CACHE PRIMEIRO: as tags já conhecidas aparecem NA HORA, direto dos arquivos
   de cache; a busca nos sites roda em segundo plano e só atualiza a lista se
   trouxer tags novas (sem esperar por ela).
   Tags com 0 posts / sem link só aparecem (em cinza) como a última sugestão
   (ou no fallback, quando nenhum dos dois sites achou nada).

   Chave mestra: com "Enable Tag Interrogator" desligado
   (window.danbooruInfoEnabled === false) NENHUMA consulta à API é feita.
   Todo texto vindo da API/tags entra no HTML via esc().
========================================================================= */

const _acEsc = (v) => (typeof window.escHTML === 'function' ? window.escHTML(v) : String(v));

window.addEventListener('DOMContentLoaded', () => {
    setupDanbooruAutocomplete('active-add-input'); setupDanbooruAutocomplete('master-add-input');
    setupDanbooruAutocomplete('preset-add-input'); setupDanbooruAutocomplete('replace-new-tag', 'down');
});

window.autocompleteUsedOnly = { active: false, master: false, replace: false };
const AUTOCOMPLETE_SCOPE_BY_INPUT = { 'active-add-input': 'active', 'master-add-input': 'master', 'replace-new-tag': 'replace' };

window.applyAutocompleteButtonState = function(scope) {
    const btn = document.getElementById(`btn-${scope}-autocomplete-mode`);
    if (!btn) return;
    if (window.autocompleteUsedOnly[scope]) {
        btn.textContent = '📦'; btn.classList.add('active');
        btn.title = 'Autocomplete: showing only tags already used in this dataset';
    } else {
        btn.textContent = '🌐'; btn.classList.remove('active');
        btn.title = 'Autocomplete: showing Danbooru / e621 suggestions';
    }
};

window.toggleAutocompleteMode = function(scope) {
    window.autocompleteUsedOnly[scope] = !window.autocompleteUsedOnly[scope];
    window.applyAutocompleteButtonState(scope);
    if (typeof window.saveSetting === 'function') window.saveSetting('autocomplete-used-only-' + scope, window.autocompleteUsedOnly[scope]);
};

/* ---------- ORIGEM DE UMA TAG (só olha os caches, sem rede) ---------- */
const _acKnown = (e) => !!(e && (e.count > 0 || e.aliasTo || e.wikiName));

window.getTagSource = function (tag) {
    const key = String(tag || '').trim().replace(/_/g, ' ').toLowerCase();
    if (!key) return 'unknown';
    const dbUnknown = typeof window.isTagUnknownDb === 'function' && window.isTagUnknownDb(key);
    const e6Unknown = typeof window.isTagUnknownE621 === 'function' && window.isTagUnknownE621(key);
    if (!dbUnknown && _acKnown(window.danbooruCache && window.danbooruCache[key])) return 'danbooru';
    if (window.showE621 && !e6Unknown && _acKnown(window.e621Cache && window.e621Cache[key])) return 'e621';
    return 'unknown';
};

function _acColor(source) {
    const c = window.TAG_SOURCE_COLORS || { danbooru: '#4db8ff', e621: '#f48fb1', unknown: '#8a8a8a' };
    return c[source] || c.unknown;
}

/* Counts of every tag used in the dataset. Rebuilt at most once per 2 s: it used to be rebuilt on every keystroke (and twice per
   keystroke), splitting the text of EVERY image each time. */
let _acUsedCache = null;
function _acUsedCounts() {
    const files = (typeof imageFiles !== 'undefined') ? imageFiles : [];
    const now = Date.now();
    if (_acUsedCache && _acUsedCache.files === files && _acUsedCache.n === files.length && now - _acUsedCache.ts < 2000) return _acUsedCache.list;
    const counts = new Map();
    files.forEach(img => {
        if (img.hidden || !img.content) return;
        img.content.split(',').forEach(t => {
            const cleanTag = t.trim();
            if (!cleanTag) return;
            counts.set(cleanTag, (counts.get(cleanTag) || 0) + 1);
        });
    });
    const list = Array.from(counts.entries()).map(([tag, n]) => [tag, n, tag.toLowerCase()]).sort((a, b) => b[1] - a[1]);
    _acUsedCache = { files, n: files.length, ts: now, list };
    return list;
}
function getUsedTagSuggestions(query) {
    const out = [];
    for (const [tag, n, low] of _acUsedCounts()) {
        if (low.includes(query)) { out.push([tag, n]); if (out.length >= 8) break; }   // sorted by use: the first 8 hits are the answer
    }
    return out;
}

/* =========================================================================
   SUGESTÕES DIVIDIDAS: N Danbooru + N e621 (window.fetchBooruSuggestions)
   (N de cada site vem do Tag Interrogator > Settings; padrão 5 / 5)
   ---------------------------------------------------------------------
   - One row per tag, same list as the ComfyUI node (ComfyUI-Shiro-autocomplete): an alias is shown in the row of its main tag
     ("main ← alias"), and each site that has the tag gives its own counter (d / e). Names that START with the text come first.
   - Danbooru SEMPRE primeiro (mesmo com menos posts que as do e621).
   - O bloco e621 só mostra tags que NÃO estão no bloco Danbooru; uma tag
     do e621 que também existe no Danbooru fica azul (Danbooru manda).
   - Se um site trouxer menos de 4, o outro completa até 8 no total.
   - Sem e621 ligado (showE621 = false): até 8 do Danbooru.
   - Só entram tags confirmadas (post_count > 0 ou alias com destino
     válido). Nada com "0" e sem link aparece aqui — tags desconhecidas
     só aparecem no fallback (cinza) quando nenhum site achou nada.
   Usado também pelo autocomplete do Tag Interrogator (danbooru_panel).
========================================================================= */
window.AUTOCOMPLETE_PER_SOURCE = window.AUTOCOMPLETE_PER_SOURCE || 5;
// How many suggestions each site shows (🏷️ Tag Interrogator > Settings: "Autocomplete: Danbooru / e621"). Default 5 / 5.
window.AUTOCOMPLETE_DB_COUNT = window.AUTOCOMPLETE_DB_COUNT || 5;
window.AUTOCOMPLETE_E6_COUNT = window.AUTOCOMPLETE_E6_COUNT || 5;
(async function _acLoadCounts() {
    const load = async () => {
        if (typeof window.getSetting !== 'function') return;
        try {
            const a = parseInt(await window.getSetting('autocomplete-count-danbooru', 5), 10);
            const b = parseInt(await window.getSetting('autocomplete-count-e621', 5), 10);
            if (a >= 0 && a <= 50) window.AUTOCOMPLETE_DB_COUNT = a;
            if (b >= 0 && b <= 50) window.AUTOCOMPLETE_E6_COUNT = b;
        } catch (e) {}
        // kept in sync with Prompt Helper (same suggestions there)
        if (window.SharedSettings) {
            [['autocomplete-count-danbooru', 'AUTOCOMPLETE_DB_COUNT', 'dbpAcCountDb'], ['autocomplete-count-e621', 'AUTOCOMPLETE_E6_COUNT', 'dbpAcCountE6']].forEach(([k, g, id]) => {
                try {
                    window.SharedSettings.register(k, v => {
                        const n = parseInt(v, 10);
                        if (!(n >= 0 && n <= 50)) return;
                        window[g] = n;
                        const el = document.getElementById(id); if (el) el.value = n;
                        if (typeof window.saveSetting === 'function') window.saveSetting(k, n);
                    }, { own: () => window[g] });
                } catch (e) {}
            });
        }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
window.AUTOCOMPLETE_UNKNOWN_MAX = 1;   // desconhecidas do dataset, sempre por último

function _acNormalize(t, source, dbMainKeys) {
    const name = String(t.name || '').replace(/_/g, ' ');
    const key = name.toLowerCase();
    // e621 alias segue a "Main alias source" (padrão: Danbooru manda).
    const dbMain = source === 'e621' && (dbMainKeys.has(key) || (window.isDanbooruMainTag ? window.isDanbooruMainTag(key) : false));
    const useAlias = !!t.isAlias && !!t.aliasTo && (source !== 'e621' || !window.allowE621Alias || window.allowE621Alias(dbMain));
    return {
        name, key,
        post_count: parseInt(t.post_count) || 0, category: t.category || 0,
        isAlias: useAlias,
        aliasTo: useAlias ? String(t.aliasTo).replace(/_/g, ' ') : null,
        aliasSource: useAlias ? source : null,
        isDeprecated: useAlias && !!t.isDeprecated,
        group: source,
        sources: [source]
    };
}

function _acValid(x) { return x && x.name && (x.post_count > 0 || (x.isAlias && x.aliasTo)); }

window.fetchBooruSuggestions = async function (val, perSource, opts) {
    const clampN = n => Math.max(0, Math.min(50, parseInt(n, 10) || 0));
    const dbPer = perSource ? clampN(perSource) : clampN(window.AUTOCOMPLETE_DB_COUNT != null ? window.AUTOCOMPLETE_DB_COUNT : 5);
    const e6Per = perSource ? clampN(perSource) : clampN(window.AUTOCOMPLETE_E6_COUNT != null ? window.AUTOCOMPLETE_E6_COUNT : 5);
    const useE6 = !!window.showE621 && typeof window.e621SearchTagMatches === 'function' && e6Per > 0;
    const total = useE6 ? dbPer + e6Per : Math.max(dbPer, 1);
    if (!useE6 && dbPer === 0) return [];
    // Pede um pouco mais de cada: tags repetidas entre os sites são descartadas do bloco e621.
    const askDb = (opts) => (typeof window.dbSearchTagMatches === 'function' && dbPer > 0) ? window.dbSearchTagMatches(val, total * 2, opts).catch(() => []) : Promise.resolve([]);
    const askE6 = (opts) => useE6 ? window.e621SearchTagMatches(val, total * 2, opts).catch(() => []) : Promise.resolve([]);
    opts = Object.assign({}, opts, { ranked: true });
    // opts.localOnly = só o cache (arquivos), sem rede; senão a busca completa (cache + sites).
    const [dbRaw, e6Raw] = await Promise.all([askDb(opts), askE6(opts)]);

    // SQL copy: the colors and icons below read the cache of both sites for each of these tags
    const names = (dbRaw || []).concat(e6Raw || []).map(t => String(t.name || '').replace(/_/g, ' ').toLowerCase());
    await Promise.all([window.danbooruClient, useE6 && window.e621Client].map(c => c && c.need ? c.need(names) : null));

    const q = String(val).toLowerCase().replace(/_/g, ' ');
    // 0 = the name (or an alias) starts with the text, 1 = a word of it does, 2 = the text is inside; each group: most posts first
    const tierOf = x => x.key.startsWith(q) ? 0 : x.key.includes(' ' + q) ? 1 : 2;
    const order = (a, b) => a.tier - b.tier || b.post_count - a.post_count || a.isAlias - b.isAlias;
    const dbKeys = new Set();
    const listOf = (raw, source) => {
        const rows = new Map();
        (raw || []).map(t => _acNormalize(t, source, dbKeys)).filter(_acValid).map(x => Object.assign(x, { tier: tierOf(x), main: x.isAlias ? x.aliasTo : x.name }))
            .sort(order).forEach(x => { const k = x.main.toLowerCase(); if (!rows.has(k)) rows.set(k, x); });      // the main tag and its aliases = one row
        return rows;
    };
    (dbRaw || []).forEach(t => { if (!t.isAlias) dbKeys.add(String(t.name || '').replace(/_/g, ' ').toLowerCase()); });
    const dbRows = listOf(dbRaw, 'danbooru'), e6Rows = listOf(e6Raw, 'e621');
    const mains = [...new Set([...dbRows.keys(), ...e6Rows.keys()])];
    await Promise.all([window.danbooruClient, useE6 && window.e621Client].map(c => c && c.need ? c.need(mains) : null));
    // counter and category of the tag on one site; null when that site does not have it
    const on = (site, key) => {
        const e = site === 'danbooru' ? (window.dbGetCachedTag && window.dbGetCachedTag(key)) : (useE6 && window.e621GetCachedTag && window.e621GetCachedTag(key));
        return e && !e.aliasTo && e.count > 0 ? e : null;
    };
    // what the typed name itself is on each site: { dep: main tag } = deprecated there, { n: posts } = a normal tag there
    const rawOf = { danbooru: new Map(), e621: new Map() };
    [['danbooru', dbRaw], ['e621', e6Raw]].forEach(([s, raw]) => (raw || []).forEach(t => rawOf[s].set(String(t.name || '').replace(/_/g, ' ').toLowerCase(), t)));
    const stateOn = (site, name) => {
        const r = rawOf[site].get(name), get = site === 'danbooru' ? window.dbGetCachedTag : (useE6 ? window.e621GetCachedTag : null), c = get && get(name);
        const to = (r && r.isAlias && r.aliasTo) || (c && c.aliasTo);
        if (to) return { dep: String(to).replace(/_/g, ' ') };
        const n = (c && c.count) || (r && parseInt(r.post_count, 10)) || 0;
        return n > 0 ? { n } : null;
    };
    const finish = (x, key) => {
        x.on = { danbooru: stateOn('danbooru', x.key), e621: stateOn('e621', x.key) };
        x.depSig = ['danbooru', 'e621'].map(s => x.on[s] ? x.on[s].dep || x.on[s].n : '').join('/');
        const d = on('danbooru', key), e = on('e621', key), own = x.group;
        x.d = d ? d.count : own === 'danbooru' ? x.post_count : null;
        x.e = e ? e.count : own === 'e621' ? x.post_count : null;
        // tag whose wiki each site shows (null = the site does not have it) and whether that wiki is known to be empty
        x.wikiTag = {}; x.noWiki = {};
        [['danbooru', x.d, window.dbGetCachedTag], ['e621', x.e, window.e621GetCachedTag]].forEach(([s, n, get]) => {
            const o = x.on[s], tag = o ? (o.dep || x.key).toLowerCase() : n != null ? key : null, c = tag && get && get(tag);
            x.wikiTag[s] = tag;
            x.noWiki[s] = !!(c && c.wikiChecked && !c.hasWikiInfo);
        });
        x.catSite = x.d != null ? 'danbooru' : 'e621';
        x.cat = ((x.catSite === 'danbooru' ? d : e) || x).category || 0;
        x.sources = ['danbooru', 'e621'].filter(s => x[s === 'danbooru' ? 'd' : 'e'] != null);
        return x;
    };
    const dbList = [...dbRows].map(([k, x]) => finish(x, k)), e6List = [...e6Rows].filter(([k]) => !dbRows.has(k)).map(([k, x]) => finish(x, k));
    if (!useE6) return dbList.slice(0, total);

    let dbTake = Math.min(dbPer, dbList.length);
    let e6Take = Math.min(e6Per, e6List.length);
    // Backfill: o site que tem mais completa o que faltou no outro (só se ele não estiver em 0).
    if (dbTake < dbPer && e6Per > 0) e6Take = Math.min(e6List.length, total - dbTake);
    if (e6Take < e6Per && dbPer > 0) dbTake = Math.min(dbList.length, total - e6Take);
    return dbList.slice(0, dbTake).concat(e6List.slice(0, e6Take)).sort((a, b) => (a.d == null) - (b.d == null));   // Danbooru rows first
};

/* =========================================================================
   AUTO-ENRIQUECIMENTO: as tags que o autocomplete mostrou entram na fila de
   download. A busca já grava as tags novas nos arquivos de cache; aqui
   completa o que ainda falta delas (contagem/categoria e wiki + texto da
   description, conforme 💾 Wiki text). Alias → enriquece a tag principal.
   Usa a fila compartilhada dos cores (não atropela scans / Fill wiki) e
   cada tag só é enviada uma vez por sessão.
========================================================================= */
const _acEnriched = new Set();
window.enrichBooruSuggestions = function (list) {
    if (window.danbooruInfoEnabled === false || !Array.isArray(list) || !list.length) return;
    const sites = {
        danbooru: { names: new Set(), missing: 'dbMissingInfo', counts: 'dbFetchCountsBatch', wiki: 'dbFetchWikiBatch' },
        e621: { names: new Set(), missing: 'e621MissingInfo', counts: 'e621FetchCountsBatch', wiki: 'e621FetchWikiBatch' }
    };
    list.forEach(t => {
        const name = String((t.isAlias && t.aliasTo) ? t.aliasTo : t.name).replace(/_/g, ' ').toLowerCase();
        const where = t.isAlias ? [t.aliasSource || t.group] : (t.sources && t.sources.length ? t.sources : [t.group]);
        where.forEach(s => { if (sites[s]) sites[s].names.add(name); });
    });
    Object.keys(sites).forEach(s => {
        const cfg = sites[s];
        if (!cfg.names.size || (s === 'e621' && !window.showE621)) return;
        if (typeof window[cfg.missing] !== 'function' || typeof window[cfg.wiki] !== 'function') return;
        const fresh = [...cfg.names].filter(n => !_acEnriched.has(s + '|' + n)).slice(0, 12);
        const need = window[cfg.missing](fresh);
        fresh.forEach(n => _acEnriched.add(s + '|' + n));
        if (!need.length) return;
        (async () => {
            try {
                if (typeof window[cfg.counts] === 'function') await window[cfg.counts](need);
                await window[cfg.wiki](need);
            } catch (e) {}
        })();
    });
};

/* =========================================================================
   LIST (window.BooruSuggest) — same look as the ComfyUI node, used by the Tag Manager inputs, the Tag Interrogator and Prompt Helper
     rows(box, list, { pick(text, row), wiki(site, tag, alias?), keep(row)?, tail? })   draws the list
     keys(area, box)   ↑ ↓ move · Tab / Enter use the highlighted one · Esc closes. Nothing is highlighted until ↑ ↓ is used, so
                       Enter keeps doing what the input always did with the typed text (Tab uses the first one).
========================================================================= */
(function () {
    const CAT = { danbooru: { 0: '#4ea1ff', 1: '#ff5a5a', 3: '#d36bff', 4: '#3ddc6b', 5: '#ffa83d' },
                  e621: { 0: '#4ea1ff', 1: '#ff5a5a', 3: '#d36bff', 4: '#3ddc6b', 5: '#ffa83d', 6: '#aaaaaa', 7: '#ffa83d', 8: '#88ffdd' } };
    const BADGE = { danbooru: { t: 'D', c: '#3a7bd5', n: 'Danbooru' }, e621: { t: 'e621', c: '#e75fa8', n: 'e621' } };
    const st = document.createElement('style');
    st.textContent = `.db-autocomplete.ac-list{background:#1b1b1f;border:1px solid #444;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.5);max-height:320px;min-width:max(100%,260px);max-width:460px;width:max-content;font:13px/1.3 system-ui,sans-serif;text-align:left;}
.ac-list .ac-row{display:flex;gap:8px;align-items:baseline;padding:4px 8px;cursor:pointer;white-space:nowrap;}
.ac-list .ac-row.sel{background:#33415c;}
.ac-list .ac-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;}
.ac-list .ac-from{color:#999;font-size:11px;}
.ac-list .ac-to{color:#e6c200;font-size:11px;}
.ac-list .ac-n{color:#fff;border-radius:3px;padding:0 5px;font-size:10.5px;text-decoration:none;white-space:nowrap;}
.ac-list a.ac-n:hover{filter:brightness(1.2);}`;
    (document.head || document.documentElement).appendChild(st);
    const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
    const url = (site, tag) => {
        const t = encodeURIComponent(tag.trim().replace(/ /g, '_'));
        return site === 'danbooru' ? `https://danbooru.donmai.us/wiki_pages/${t}` : `https://${window.showE621Sfw ? 'e926.net' : 'e621.net'}/wiki_pages/show_or_new?title=${t}`;
    };
    const span = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
    const select = (box, row) => { box.querySelectorAll('.ac-row.sel').forEach(r => r.classList.remove('sel')); if (row) row.classList.add('sel'); };
    function row(box, name, color, pick) {
        const r = document.createElement('div'); r.className = 'ac-row';
        const n = span('ac-name', name); n.style.color = color; r.appendChild(n);
        r.addEventListener('mousemove', () => { if (!r.classList.contains('sel')) select(box, r); });
        r.onclick = pick;
        box.appendChild(r);
        return r;
    }
    window.BooruSuggest = {
        rows(box, list, o) {
            box.classList.add('ac-list'); box.innerHTML = ''; box.scrollTop = 0;
            list.forEach(t => {
                const keep = t.isAlias && o.keep && o.keep(t);           // "click on an alias keeps the alias" (Tag Interrogator option)
                const shown = keep ? t.name : t.main;
                const r = row(box, shown, (CAT[t.catSite] || {})[t.cat] || '#ddd', () => o.pick(shown, t));
                if (t.isAlias) r.firstChild.appendChild(keep ? span('ac-to', ` → ${t.main}`) : span('ac-from', ` ← ${t.name}`));
                r.title = t.isAlias ? `${t.name} → ${t.main}` : shown;
                // each site says what the name is there: "deprecated" (replaced by another tag) or its counter
                [['danbooru', t.d], ['e621', t.e]].forEach(([site, mainCount]) => {
                    const own = t.on && t.on[site], tag = t.isAlias ? t.name : t.main;
                    if (own && own.dep) {
                        const d = span('db-dep-badge', `${BADGE[site].t} deprecated`);
                        d.title = `"${t.name}" is deprecated on ${BADGE[site].n}: it was replaced by "${own.dep}". Click to see its info.`;
                        d.style.cssText = `cursor:pointer; text-transform:none; border-color:${BADGE[site].c};`;
                        d.addEventListener('click', e => { e.stopPropagation(); o.wiki(site, own.dep, t.name, t); });
                        r.appendChild(d);
                        return;
                    }
                    const count = t.isAlias ? (own ? own.n : null) : mainCount;
                    if (count == null) return;
                    const a = document.createElement('a'), b = BADGE[site];
                    a.className = 'ac-n'; a.style.background = b.c; a.href = url(site, tag); a.target = '_blank'; a.rel = 'noopener noreferrer';
                    a.textContent = `${b.t} ${fmt(count)}`;
                    a.title = `${b.n}: ${Number(count).toLocaleString()} posts${t.isAlias ? ` of "${t.name}", still in use there` : ''} — ${t.noWiki[site] ? 'the wiki of this tag is empty' : 'click to see its info'} (Ctrl+click: open the site)`;
                    if (t.noWiki[site]) a.style.opacity = '0.4';
                    a.addEventListener('click', e => { e.stopPropagation(); if (!e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); o.wiki(site, tag, null, t); } });
                    r.appendChild(a);
                });
            });
            // tags of the dataset that no site has: gray, always last
            (o.tail || []).forEach(([tag, count]) => {
                const r = row(box, tag, o.tailColor ? o.tailColor(tag) : '#8a8a8a', () => o.pick(tag, null));
                const n = span('ac-n', `${count}×`); n.style.background = '#444'; n.title = 'Images in this dataset using this tag'; r.appendChild(n);
            });
            box.style.display = box.children.length ? 'block' : 'none';
            // a list wider than the space on its right moves to the left instead of being cut by the panel
            box.style.left = '';
            let p = box.parentElement;
            while (p && p !== document.body && getComputedStyle(p).overflowX === 'visible') p = p.parentElement;
            const over = box.getBoundingClientRect().right - Math.min(p ? p.getBoundingClientRect().right : innerWidth, innerWidth) + 6;
            if (over > 0) box.style.left = (box.offsetLeft - over) + 'px';
        },
        keys(area, box) {
            area.addEventListener('keydown', e => {
                if (box.style.display === 'none' || !box.children.length || e.isComposing) return;
                const all = [...box.querySelectorAll('.ac-row')], at = all.findIndex(r => r.classList.contains('sel') && r.dataset.key);
                const stop = () => { e.preventDefault(); e.stopPropagation(); };
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    const to = all[e.key === 'ArrowDown' ? (at + 1) % all.length : (at <= 0 ? all.length : at) - 1];
                    all.forEach(r => delete r.dataset.key); to.dataset.key = '1'; select(box, to); to.scrollIntoView({ block: 'nearest' }); stop();
                } else if (e.key === 'Enter' && at >= 0 && !e.ctrlKey && !e.metaKey) { all[at].click(); stop(); }
                else if (e.key === 'Tab' && !e.shiftKey) { all[Math.max(at, 0)].click(); stop(); }
                else if (e.key === 'Escape') { box.style.display = 'none'; stop(); }
            }, true);
        }
    };
})();

function setupDanbooruAutocomplete(inputId, direction = 'up') {
    const esc = _acEsc;
    const input = document.getElementById(inputId);
    if(!input) return;
    const wrapper = document.createElement('div');
    wrapper.style.position = 'relative'; wrapper.style.flex = 'none';
    input.parentNode.insertBefore(wrapper, input); wrapper.appendChild(input);
    const suggBox = document.createElement('div');
    suggBox.className = direction === 'down' ? 'db-autocomplete direction-down' : 'db-autocomplete';
    suggBox.style.display = 'none'; wrapper.appendChild(suggBox);

    window.BooruSuggest.keys(wrapper, suggBox);
    const pick = (text) => { input.value = text; suggBox.style.display = 'none'; input.focus(); };
    const openWiki = (site, tag, alias, row) => {
        // both sites side by side when both have a wiki; only one of them has it (the other is gray or does not have the tag) = that one alone
        const has = row && window.showE621 ? ['danbooru', 'e621'].filter(s => row.wikiTag[s] && !row.noWiki[s]) : [site];
        if (has.length < 2) {
            if (has.length) site = has[0];
            if (row && row.wikiTag[site]) { tag = row.wikiTag[site]; alias = row.on[site] && row.on[site].dep ? row.name : null; }
            const one = site === 'danbooru' ? window.openDanbooruTagInfoPopout : window.openE621TagInfoPopout;
            if (typeof one === 'function') one(tag.toLowerCase(), alias);
            return;
        }
        window.openBothTagInfoPopout(alias || tag, alias ? tag : null);
    };
    // Tags already used in the dataset (📦 mode, or when no site found anything): gray = not on Danbooru / e621
    function renderUsedOnlySuggestions(query) {
        window.BooruSuggest.rows(suggBox, [], { pick, tail: getUsedTagSuggestions(query), tailColor: tag => _acColor(window.getTagSource(tag)) });
    }
    function renderBooruList(list, rawVal) {
        const shown = new Set(list.flatMap(t => [t.key, t.main.toLowerCase()]));
        const tail = getUsedTagSuggestions(rawVal)
            .filter(([tag]) => !shown.has(tag.toLowerCase().replace(/_/g, ' ')) && window.getTagSource(tag) === 'unknown')
            .slice(0, window.AUTOCOMPLETE_UNKNOWN_MAX || 1);
        window.BooruSuggest.rows(suggBox, list, { pick, tail, wiki: openWiki,
            keep: t => (t.aliasSource === 'e621' ? window.e621AliasClickBehavior : window.aliasClickBehavior) === 'keep' });
    }
    const listSig = (list) => list.map(t => t.key + ':' + t.main + ':' + t.d + ':' + t.e + ':' + t.depSig).join('|');

    let timeout = null;
    let token = 0;
    input.addEventListener('input', (e) => {
        clearTimeout(timeout);
        const rawVal = e.target.value.trim().toLowerCase();
        if(rawVal.length < 2) { suggBox.style.display = 'none'; return; }
        const scope = AUTOCOMPLETE_SCOPE_BY_INPUT[inputId];
        if (window.danbooruInfoEnabled === false || (scope && window.autocompleteUsedOnly[scope])) { renderUsedOnlySuggestions(rawVal); return; }

        const val = rawVal.replace(/ /g, '_');
        const myToken = ++token;
        let shownSig = null;

        // 1) Cache local: aparece na hora, sem esperar debounce nem rede.
        window.fetchBooruSuggestions(val, undefined, { localOnly: true }).then(local => {
            if (myToken !== token || window.danbooruInfoEnabled === false) return;
            if (local.length === 0) return;   // nada local: espera a busca nos sites
            shownSig = listSig(local);
            renderBooruList(local, rawVal);
        }).catch(() => {});

        // 2) Sites em segundo plano: só redesenha se trouxer algo diferente do que já está na tela.
        timeout = setTimeout(async () => {
            try {
                const list = await window.fetchBooruSuggestions(val);
                if (myToken !== token) return; // resposta velha (o usuário continuou digitando)

                // O usuário pode ter desligado a chave mestra enquanto a busca rodava.
                if (window.danbooruInfoEnabled === false) { suggBox.style.display = 'none'; return; }
                window.enrichBooruSuggestions(list);   // new / incomplete tags → saved in the cache files, with wiki text

                if (list.length === 0) { if (shownSig === null) renderUsedOnlySuggestions(rawVal); return; }
                if (listSig(list) === shownSig) return;
                renderBooruList(list, rawVal);
            } catch(err) {}
        }, 400);
    });

    document.addEventListener('click', (e) => { if(!wrapper.contains(e.target)) suggBox.style.display = 'none'; });
}
