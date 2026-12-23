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
        post_count: parseInt(t.post_count) || 0,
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
    const askDb = (opts) => (typeof window.dbSearchTagMatches === 'function' && dbPer > 0) ? window.dbSearchTagMatches(val, useE6 ? dbPer + 4 : total + 2, opts).catch(() => []) : Promise.resolve([]);
    const askE6 = (opts) => useE6 ? window.e621SearchTagMatches(val, e6Per + 4, opts).catch(() => []) : Promise.resolve([]);
    // opts.localOnly = só o cache (arquivos), sem rede; senão a busca completa (cache + sites).
    const [dbRaw, e6Raw] = await Promise.all([askDb(opts), askE6(opts)]);

    // SQL copy: the colors and icons below read the cache of both sites for each of these tags
    const names = (dbRaw || []).concat(e6Raw || []).map(t => String(t.name || '').replace(/_/g, ' ').toLowerCase());
    await Promise.all([window.danbooruClient, useE6 && window.e621Client].map(c => c && c.need ? c.need(names) : null));

    const dbList = [];
    const dbKeys = new Set();
    (dbRaw || []).forEach(t => {
        const x = _acNormalize(t, 'danbooru', dbKeys);
        if (!_acValid(x) || dbKeys.has(x.key)) return;
        dbKeys.add(x.key); dbList.push(x);
    });
    dbList.sort((a, b) => b.post_count - a.post_count);

    const e6List = [];
    const e6Keys = new Set();
    (e6Raw || []).forEach(t => {
        const x = _acNormalize(t, 'e621', dbKeys);
        if (!_acValid(x) || e6Keys.has(x.key)) return;
        e6Keys.add(x.key);
        const dbTwin = dbList.find(d => d.key === x.key);
        if (dbTwin) { if (!dbTwin.sources.includes('e621')) dbTwin.sources.push('e621'); return; }
        // Existe no Danbooru (cache confirmado) mas não veio na busca: continua no bloco e621, cor azul.
        if (typeof window.getTagSource === 'function' && window.getTagSource(x.key) === 'danbooru') x.sources.unshift('danbooru');
        e6List.push(x);
    });
    e6List.sort((a, b) => b.post_count - a.post_count);

    if (!useE6) return dbList.slice(0, total);

    let dbTake = Math.min(dbPer, dbList.length);
    let e6Take = Math.min(e6Per, e6List.length);
    // Backfill: o site que tem mais completa o que faltou no outro (só se ele não estiver em 0).
    if (dbTake < dbPer && e6Per > 0) e6Take = Math.min(e6List.length, total - dbTake);
    if (e6Take < e6Per && dbPer > 0) dbTake = Math.min(dbList.length, total - e6Take);
    return dbList.slice(0, dbTake).concat(e6List.slice(0, e6Take));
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

/* Cor da linha: azul se existe no Danbooru, rosa se só no e621. */
window.suggestionColor = function (t) {
    return _acColor(t.sources && t.sources.includes('danbooru') ? 'danbooru' : 'e621');
};

/* Divisória fina entre o bloco Danbooru e o bloco e621. */
window.makeSuggestionDivider = function (label) {
    const d = document.createElement('div');
    d.className = 'db-sugg-divider';
    d.textContent = label;
    return d;
};

(function injectAcStyle() {
    if (document.getElementById('ac-split-style')) return;
    const st = document.createElement('style');
    st.id = 'ac-split-style';
    st.textContent = `.db-sugg-divider{font-size:9px;font-weight:bold;letter-spacing:.6px;text-transform:uppercase;color:#666;padding:3px 8px 2px;border-top:1px solid #2a2a2a;pointer-events:none;user-select:none;}
.db-sugg-divider:first-child{border-top:none;}
.db-sugg-item.ac-unknown{opacity:.75;}`;
    (document.head || document.documentElement).appendChild(st);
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

    /* Tags já usadas no dataset. notFoundHeader = true quando é o fallback
       (nenhum site achou nada): aí as desconhecidas aparecem em cinza. */
    function renderUsedOnlySuggestions(query, notFoundHeader = false) {
        const matches = getUsedTagSuggestions(query);
        suggBox.innerHTML = '';
        if (matches.length === 0) { suggBox.style.display = 'none'; return; }
        if (notFoundHeader) suggBox.appendChild(window.makeSuggestionDivider('Not found on Danbooru / e621 — dataset tags'));
        matches.forEach(([tag, count]) => {
            const div = document.createElement('div'); div.className = 'db-sugg-item';
            const source = window.getTagSource(tag);
            if (source === 'unknown') div.classList.add('ac-unknown');
            const color = _acColor(source);
            div.innerHTML = `<span style="color:${color}; font-weight:bold;">${esc(tag)}</span><span style="color:#666;" title="Images in this dataset using this tag">${count}×</span>`;
            div.onclick = () => { input.value = tag; suggBox.style.display = 'none'; input.focus(); };
            suggBox.appendChild(div);
        });
        suggBox.style.display = 'block';
    }

    /* ❓ Danbooru / ❔ e621 / ⁉️ both: the same wiki icon the tag lists have, one per suggestion. Tags whose wiki is known to be
       empty get the icon dimmed (the popout then says "Wiki of this tag is empty"); wiki not checked yet counts as "may have one". */
    function wikiIconFor(t) {
        const name = String((t.isAlias && t.aliasTo) ? t.aliasTo : t.name).replace(/_/g, ' ').toLowerCase();
        const sites = [];
        if (window.danbooruInfoShowIcons !== false && t.sources.includes('danbooru') && !(t.isAlias && t.aliasSource === 'danbooru')) sites.push('danbooru');   // a Danbooru alias already has its own ❓
        if (window.showE621 && t.sources.includes('e621')) sites.push('e621');
        if (!sites.length) return null;
        const state = (s) => {
            const c = s === 'danbooru' ? (window.dbGetCachedTag && window.dbGetCachedTag(name)) : (window.e621GetCachedTag && window.e621GetCachedTag(name));
            return (c && c.wikiChecked && !c.hasWikiInfo) ? 'empty' : 'yes';
        };
        const withWiki = sites.filter(s => state(s) === 'yes');
        const empty = !withWiki.length;
        const use = empty ? sites : withWiki;
        const icon = document.createElement('span');
        icon.dataset.wikiIcon = '1';
        if (use.length > 1) {
            icon.className = 'tag-both-info'; icon.textContent = '⁉️';
            icon.title = empty ? 'The wiki of this tag is empty on Danbooru and e621' : 'Info found on Danbooru AND e621 — click to see both side by side';
            icon.onclick = (e) => { e.stopPropagation(); if (window.openBothTagInfoPopout) window.openBothTagInfoPopout(name); else if (window.openTagInterrogatorFor) window.openTagInterrogatorFor(name); };
        } else if (use[0] === 'danbooru') {
            icon.className = 'tag-db-info'; icon.textContent = '❓';
            icon.title = empty ? 'The wiki of this tag is empty on Danbooru' : 'View Danbooru info for this tag';
            icon.onclick = (e) => { e.stopPropagation(); if (window.openDanbooruTagInfoPopout) window.openDanbooruTagInfoPopout(name); };
        } else {
            icon.className = 'tag-e621-info'; icon.textContent = '❔';
            icon.title = empty ? 'The wiki of this tag is empty on e621' : 'View e621 info for this tag';
            icon.onclick = (e) => { e.stopPropagation(); if (window.openE621TagInfoPopout) window.openE621TagInfoPopout(name); };
        }
        if (empty) icon.style.opacity = '0.4';
        return icon;
    }

    function renderBooruItem(t) {
        const div = document.createElement('div'); div.className = 'db-sugg-item';
        const color = window.suggestionColor(t);
        const displayName = t.name;
        const aliasToSpaced = t.isAlias && t.aliasTo ? t.aliasTo : '';

        // Seta ➜ do alias sempre dourada (classe .db-alias-arrow) = "tem substituição para a tag principal".
        const arrowHtml = t.isAlias ? ` <span class="db-alias-arrow">➜ ${esc(aliasToSpaced)}</span>` : '';
        const infoHtml = (t.isAlias && t.aliasSource === 'danbooru') ? `<span class="tag-alias-info-icon" title="View info about the original tag">❓</span>` : '';
        const countHtml = (t.isAlias && t.isDeprecated) ? '<span class="db-dep-badge" title="Deprecated tag: it was merged into / replaced by the tag after the ➜ arrow.">deprecated</span>' : (t.post_count > 0 ? Number(t.post_count).toLocaleString() : 'Alias');   // alias: "deprecated" instead of the counter
        const bothTitle = t.sources.length > 1 ? ' title="Found on Danbooru and e621"' : '';

        div.innerHTML = `<span style="color:${color}; font-weight:bold;"${bothTitle}>${esc(displayName)}${arrowHtml}</span>
            <div style="display:flex; align-items:center; gap:5px;">${infoHtml}<span style="color:#666;">${countHtml}</span></div>`;

        const keepAlias = (t.aliasSource === 'e621' ? window.e621AliasClickBehavior : window.aliasClickBehavior) === 'keep';
        div.onclick = () => {
            input.value = (t.isAlias && aliasToSpaced && !keepAlias) ? aliasToSpaced : displayName;
            suggBox.style.display = 'none'; input.focus();
        };
        const wikiIcon = wikiIconFor(t);
        if (wikiIcon) { const right = div.querySelector('div'); right.insertBefore(wikiIcon, right.firstChild); }
        const infoIcon = div.querySelector('.tag-alias-info-icon');
        if (infoIcon) infoIcon.onclick = (ev) => {
            ev.stopPropagation();
            if (typeof window.openDanbooruTagInfoPopout === 'function') window.openDanbooruTagInfoPopout(aliasToSpaced, displayName);
        };
        return div;
    }

    /* Desenha a lista de sugestões (Danbooru, e621 e, por último, 1 desconhecida do dataset). */
    function renderBooruList(list, rawVal) {
        suggBox.innerHTML = '';
        // Última linha: até 1 tag do dataset que não existe em nenhum dos dois sites (cinza).
        const shown = new Set(list.map(t => t.key));
        const unknownTail = getUsedTagSuggestions(rawVal)
            .filter(([tag]) => !shown.has(tag.toLowerCase().replace(/_/g, ' ')) && window.getTagSource(tag) === 'unknown')
            .slice(0, window.AUTOCOMPLETE_UNKNOWN_MAX || 1);
        const hasBoth = list.some(t => t.group === 'danbooru') && list.some(t => t.group === 'e621');
        let lastGroup = null;
        list.forEach(t => {
            if (hasBoth && t.group !== lastGroup) {
                suggBox.appendChild(window.makeSuggestionDivider(t.group === 'danbooru' ? 'Danbooru' : 'e621'));
                lastGroup = t.group;
            }
            suggBox.appendChild(renderBooruItem(t));
        });
        if (unknownTail.length) {
            suggBox.appendChild(window.makeSuggestionDivider('Unknown — dataset'));
            unknownTail.forEach(([tag, count]) => {
                const div = document.createElement('div'); div.className = 'db-sugg-item ac-unknown';
                div.innerHTML = `<span style="color:${_acColor('unknown')}; font-weight:bold;">${esc(tag)}</span><span style="color:#666;" title="Images in this dataset using this tag">${count}×</span>`;
                div.onclick = () => { input.value = tag; suggBox.style.display = 'none'; input.focus(); };
                suggBox.appendChild(div);
            });
        }
        suggBox.style.display = 'block';
    }
    const listSig = (list) => list.map(t => t.group + ':' + t.key).join('|');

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

                if (list.length === 0) { if (shownSig === null) renderUsedOnlySuggestions(rawVal, true); return; }
                if (listSig(list) === shownSig) return;
                renderBooruList(list, rawVal);
            } catch(err) {}
        }, 400);
    });

    document.addEventListener('click', (e) => { if(!wrapper.contains(e.target)) suggBox.style.display = 'none'; });
}
