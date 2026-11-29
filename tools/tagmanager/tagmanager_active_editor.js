/* =========================================================================
   ACTIVE IMAGE EDITOR (extraído de tagmanager_caption_tag.js)
   ---------------------------------------------------------------------
   window.renderEditor (a função que desenha a coluna central "Active
   Image") e todas as ações de tag que giram em torno dela: aceitar/
   rejeitar ghost tags, adicionar, remover, reordenar, filtro Tags/NL.
   Todo texto vindo de tags entra no HTML via esc() (window.escHTML).
========================================================================= */

const _aeEsc = (v) => (typeof window.escHTML === 'function' ? window.escHTML(v) : String(v));

window.showOnlyActiveGhosts = false;
window.toggleActiveGhostFilter = function() {
    window.showOnlyActiveGhosts = !window.showOnlyActiveGhosts;
    const btn = document.getElementById('btn-filter-active-ghosts');
    if (btn) {
        btn.classList.toggle('active', window.showOnlyActiveGhosts);
        btn.style.background = window.showOnlyActiveGhosts ? '#00aa66' : 'transparent';
        btn.style.color = window.showOnlyActiveGhosts ? '#000' : '#00ff99';
    }
    if (typeof window.renderEditor === 'function') window.renderEditor();
}

window.activeTagFilterMode = 'ALL';

// A different dataset was loaded: the Active Image filters (ghost-only, All/Tags/NL, name search) and the
// ghost filter of the All Dataset Tags list must not carry over from the previous dataset.
function _aeResetFiltersForNewDataset() {
    window.showOnlyActiveGhosts = false;
    const gb = document.getElementById('btn-filter-active-ghosts');
    if (gb) { gb.classList.remove('active'); gb.style.background = 'transparent'; gb.style.color = '#00ff99'; }
    window.activeTagFilterMode = 'ALL';
    const fb = document.getElementById('btn-active-tag-filter');
    if (fb) fb.textContent = '🏷️ All';
    window.activeTagNameFilter = '';
    window.activeSelectedGhostTags.clear();
    const inp = document.getElementById('active-add-input');
    if (inp) inp.value = '';
    if (typeof masterSelectedGhostTags !== 'undefined') masterSelectedGhostTags.clear();
    window.showGhostTagsInList = false;
    const mb = document.getElementById('btn-filter-suggest-img');
    if (mb) { mb.classList.remove('active'); mb.style.color = ''; mb.style.borderColor = ''; }
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
}
(function () {
    const hook = () => { if (window.TM && typeof window.TM.on === 'function') { window.TM.on('dataset:loaded', _aeResetFiltersForNewDataset); return true; } return false; };
    if (!hook()) document.addEventListener('DOMContentLoaded', hook);
})();

// Ghost suggestions (💡 Pending Suggestions) of the Active Image can be selected too.
// Plain click = one selection only (normal + ghost cleared); Ctrl / Shift let normal and ghost be mixed.
window.activeSelectedGhostTags = new Set();
let _aeLastGhostIdx = null;
(function () {
    const st = document.createElement('style');
    st.textContent = '.tag-row.ghost.selected-active { background: rgba(0,170,102,0.28); border-style: solid; border-color: #00ff99; }';
    document.head.appendChild(st);
})();
window.acceptSelectedGhostsActive = function() {
    const tags = Array.from(window.activeSelectedGhostTags);
    window.activeSelectedGhostTags.clear();
    tags.forEach(t => window.acceptGhostTagActive(t));
    if (typeof window.renderEditor === 'function') window.renderEditor();
};
window.rejectSelectedGhostsActive = function() {
    const tags = Array.from(window.activeSelectedGhostTags);
    window.activeSelectedGhostTags.clear();
    tags.forEach(t => window.rejectGhostTagActive(t));
    if (typeof window.renderEditor === 'function') window.renderEditor();
};
window.cycleActiveTagFilter = function() {
    const states = ['ALL', 'TAGS', 'NL'];
    const labels = { 'ALL': '🏷️ All', 'TAGS': '🏷️ Tags', 'NL': '📝 NL' };
    let idx = states.indexOf(window.activeTagFilterMode);
    window.activeTagFilterMode = states[(idx + 1) % states.length];
    const btn = document.getElementById('btn-active-tag-filter');
    if (btn) btn.textContent = labels[window.activeTagFilterMode];
    if (typeof window.renderEditor === 'function') window.renderEditor();
};

function _aeSplitTags(content) {
    return content ? content.split(',').map(t => t.trim()).filter(t => t) : [];
}

/* Tudo que depende só da SELEÇÃO de tags (não do conteúdo): barra de ações,
   botões Force NL/Tag, Edit e Replace, e a classe .selected-active das linhas.
   Clicar numa tag chama só isto — antes recriava a lista inteira e rodava
   todos os hooks de render a cada clique. */
function _aeSyncSelectionControls() {
    const activeActions = document.getElementById('active-selection-actions');
    const _gSel = window.activeSelectedGhostTags.size;
    if(activeActions) activeActions.style.display = (activeSelectedTags.size > 0 || _gSel > 0) ? 'flex' : 'none';

    // ATUALIZAÇÃO DO BOTÃO "CONVERT TO NL/TAG" NA BARRA DE AÇÕES ATIVA
    const convertBtn = document.querySelector('#active-selection-actions .btn-nl-edit');
    if (convertBtn) {
        convertBtn.style.display = 'block';
        const hasCustom = Array.from(activeSelectedTags).some(t => window.checkIfNL(t));
        if (hasCustom) {
            convertBtn.textContent = '🔄 Force Tag';
            convertBtn.title = 'Treat as normal Tag';
            convertBtn.onclick = window.convertToCustomNL;
        } else {
            convertBtn.textContent = '📝 Force NL';
            convertBtn.title = 'Treat as Natural Language';
            convertBtn.onclick = window.convertToCustomNL;
        }
    }

    // Botão "✏️ Edit" ao lado do Force Tag: só com UMA tag NL selecionada
    const editNlBtn = document.querySelector('#active-selection-actions .btn-edit-nl');
    if (editNlBtn) {
        const selArr = Array.from(activeSelectedTags);
        editNlBtn.style.display = (selArr.length === 1 && window.checkIfNL(selArr[0])) ? 'block' : 'none';
    }

    // "🧬 Merge to NL": só com 2 ou mais tags selecionadas
    const mergeBtn = document.getElementById('btn-merge-to-nl');
    if (mergeBtn) {
        const selArr = Array.from(activeSelectedTags);
        mergeBtn.style.display = selArr.length >= 2 ? 'block' : 'none';
        mergeBtn.title = `Merge the ${selArr.length} selected tags into ONE natural-language caption (in each image's tag order, at the position of the first one)`;
    }

    const replaceBtn = document.querySelector('#active-selection-actions .btn-replace');
    if (replaceBtn) {
        const hasCustom = Array.from(activeSelectedTags).some(t => window.checkIfNL(t));
        replaceBtn.style.display = hasCustom ? 'none' : 'block';
    }

    // Ghost selection: Accept / Reject buttons; the normal-tag buttons only show when normal tags are selected too
    const accBtn = document.getElementById('btn-accept-sel-ghosts');
    const rejBtn = document.getElementById('btn-reject-sel-ghosts');
    if (accBtn) accBtn.style.display = _gSel > 0 ? 'block' : 'none';
    if (rejBtn) rejBtn.style.display = _gSel > 0 ? 'block' : 'none';
    if (activeSelectedTags.size === 0 && _gSel > 0) {
        ['.btn-replace', '.btn-reorder-tag', '.btn-nl-edit', '.btn-edit-nl', '.btn-remove'].forEach(sel => {
            const b = document.querySelector('#active-selection-actions ' + sel); if (b) b.style.display = 'none';
        });
        const mb = document.getElementById('btn-merge-to-nl'); if (mb) mb.style.display = 'none';
    }
}

function _aeUpdateActiveSelectionUI() {
    const list = document.getElementById('tag-list-vertical');
    if (list) list.querySelectorAll('.tag-row').forEach(row => {
        if (row._tmGhostTag !== undefined) row.classList.toggle('selected-active', window.activeSelectedGhostTags.has(row._tmGhostTag));
        else if (row._tmTag !== undefined) row.classList.toggle('selected-active', activeSelectedTags.has(row._tmTag));
    });
    _aeSyncSelectionControls();
    if (window.TM) window.TM.emit('selection:active', activeSelectedTags);
}

window.renderEditor = function() {
    const esc = _aeEsc;
    const topbarSelectFormat = document.getElementById('topbar-save-format');
    const colTools = document.getElementById('col-tools');
    const colPresets = document.getElementById('col-presets');
    const presetsVisible = colPresets && colPresets.style.display !== 'none';

    if (selectedIndices.size === 0) {
        window.sortedActiveTags = [];
        if(topbarSelectFormat) topbarSelectFormat.style.display = 'none';
        if(colTools) colTools.style.display = 'flex';
        if (typeof window.updateActiveSuggestVisibility === 'function') window.updateActiveSuggestVisibility();
        if (typeof window.updateConvertFormatButton === 'function') window.updateConvertFormatButton();
        const activeTagCountBadgeEmpty = document.getElementById('active-tag-count');
        if (activeTagCountBadgeEmpty) activeTagCountBadgeEmpty.textContent = '0';
        window.updateActiveNLBadge();

        const tagListVerticalEmpty = document.getElementById('tag-list-vertical');
        if (tagListVerticalEmpty) tagListVerticalEmpty.innerHTML = '';
        const activeAddContainerEmpty = document.getElementById('active-add-container');
        if (activeAddContainerEmpty) activeAddContainerEmpty.style.display = 'none';
        const activeActionsEmpty = document.getElementById('active-selection-actions');
        if (activeActionsEmpty) activeActionsEmpty.style.display = 'none';
        activeSelectedTags.clear(); window.activeSelectedGhostTags.clear();
        return;
    }

    const imgObj = imageFiles[Array.from(selectedIndices)[0]];
    if (typeof window.updateActiveSuggestVisibility === 'function') window.updateActiveSuggestVisibility();
    if(topbarSelectFormat) topbarSelectFormat.value = imgObj.ext || 'txt';
    let isAnyEmpty = false;
    selectedIndices.forEach(idx => { if (!imageFiles[idx].hasFile) isAnyEmpty = true; });
    // the .txt/.json choice for images with no caption file lives in the 🔄 button of the Active Image panel now; the hidden select only keeps the value
    if(topbarSelectFormat) topbarSelectFormat.style.display = 'none';
    if (typeof window.updateConvertFormatButton === 'function') window.updateConvertFormatButton();

    const tagsContainer = document.getElementById('tags-editor-container');
    const activeAddContainer = document.getElementById('active-add-container');
    const activeActions = document.getElementById('active-selection-actions');

    if(tagsContainer) tagsContainer.style.display = 'flex';
    if(colTools) colTools.style.display = 'flex';

    const tagListVertical = document.getElementById('tag-list-vertical');
    if(!tagListVertical) return;
    tagListVertical.innerHTML = '';

    let datasetTagCounts = new Map();
    if (typeof imageFiles !== 'undefined') {
        imageFiles.forEach(img => {
            if (img.hidden || !img.hasFile || !img.content) return;
            _aeSplitTags(img.content).forEach(cleanTag => {
                datasetTagCounts.set(cleanTag, (datasetTagCounts.get(cleanTag) || 0) + 1);
            });
        });
    }

    let fusedTags = new Set();
    selectedIndices.forEach(idx => {
        _aeSplitTags(imageFiles[idx].content).forEach(t => fusedTags.add(t));
    });

    window.sortedActiveTags = Array.from(fusedTags);
    const activeTagCountBadge = document.getElementById('active-tag-count');
    if (activeTagCountBadge) activeTagCountBadge.textContent = window.sortedActiveTags.length;
    window.updateActiveNLBadge();

    // Temporary Edit Box for Hybrid NL tags
    if (window.nlEditTarget && window.nlEditTarget.scope === 'active') {
        if(activeAddContainer) activeAddContainer.style.display = 'none';
        if(activeActions) activeActions.style.display = 'none';
        const box = buildNLEditBox(window.nlEditTarget.tag, 'active');
        box.classList.add('tag-nl-edit-fullscreen');
        tagListVertical.appendChild(box);
        return;
    }

    if(activeAddContainer) activeAddContainer.style.display = 'flex';

    _aeSyncSelectionControls();

    let favTags = new Set(datasetConfig.favoriteTags || []);

    if (!window.showOnlyActiveGhosts) {
        window.sortedActiveTags.forEach((tag, i) => {
            const isFav = favTags.has(tag);
            const isCustomNL = window.checkIfNL(tag);
            const tagLower = tag.toLowerCase();

            if (window.activeTagFilterMode === 'TAGS' && isCustomNL) return;
            if (window.activeTagFilterMode === 'NL' && !isCustomNL) return;

            let conflictsForThisTag = [];
            let similarsForThisTag = [];
            if (window.enableConflictWarnings) {
                (window.tagConflicts || []).forEach(group => {
                    const groupLower = group.map(g => g.toLowerCase());
                    if (groupLower.includes(tagLower)) {
                        let activeInGroup = groupLower.filter(t => window.sortedActiveTags.some(at => at.toLowerCase() === t));
                        let others = activeInGroup.filter(t => t !== tagLower);
                        if (others.length > 0) conflictsForThisTag.push(...others);
                    }
                });
                (window.tagSimilar || []).forEach(group => {
                    const groupLower = group.map(g => g.toLowerCase());
                    if (groupLower.includes(tagLower)) {
                        let activeInGroup = groupLower.filter(t => window.sortedActiveTags.some(at => at.toLowerCase() === t));
                        let others = activeInGroup.filter(t => t !== tagLower);
                        if (others.length > 0) similarsForThisTag.push(...others);
                    }
                });
            }
            conflictsForThisTag = [...new Set(conflictsForThisTag)];
            similarsForThisTag = [...new Set(similarsForThisTag)];

            const isPinFilterMatch = (window.pinnedMasterTag === tag);
            const isButtonFilterMatch = (typeof filterMode !== 'undefined' && filterMode !== 'NONE' && typeof masterSelectedTags !== 'undefined' && masterSelectedTags.has(tag));
            const isFilterMatch = (isPinFilterMatch || isButtonFilterMatch) && window.enableFilterHighlight !== false;
            const isAlreadyPreset = !isCustomNL && window._presetTagsSet && window._presetTagsSet.has(tag);

            const row = document.createElement('div');
            row.className = 'tag-row'; row.setAttribute('data-tag-name', tagLower);
            row._tmTag = tag;

            if (activeSelectedTags.has(tag)) row.classList.add('selected-active');
            if (isPinFilterMatch || isButtonFilterMatch) row.classList.add('tm-sticky-src');   // stays on top while scrolled away
            if (isFav && window.enableFavHighlight !== false) row.classList.add('glow-favorite');
            if (conflictsForThisTag.length > 0) row.classList.add('conflict');
            if (isFilterMatch) row.classList.add('filter-match');

            let statusHtml = '';
            if (conflictsForThisTag.length > 0) {
                const list = esc(conflictsForThisTag.join(', '));
                statusHtml += `<span class="conflict-warning" title="Conflict with: ${list}">⚠️ Conflict: ${list}</span>`;
            }
            if (similarsForThisTag.length > 0) {
                const list = esc(similarsForThisTag.join(', '));
                statusHtml += `<span class="similar-warning" title="Similar/Redundant to: ${list}">🟨 Similar: ${list}</span>`;
            }

            const textColor = isCustomNL ? '#b890ff' : '#ddd';

            const pencilIcon = isCustomNL ? `<span class="tag-edit-nl" style="margin-right: 8px; font-size: 14px; cursor: pointer; user-select:none;" title="Edit Tag Text">✏️</span>` : '';
            const starIcon = !isCustomNL ? `<span class="tag-star" style="color: ${isFav ? '#00ff99' : '#444'}; margin-right: 8px; font-size: 14px; cursor: pointer; user-select:none;" title="Favorite/Unfavorite">${isFav ? '⭐' : '☆'}</span>` : '';

            const dbCached = window.danbooruCache ? (window.danbooruCache[tagLower] || window.danbooruCache[tag]) : null;
            // Alias (Danbooru, ou e621 se o Danbooru não tiver): seta ➜, ícone de info
            // e nome clicável pra converter globalmente — tagmanager_alias_bridge.js.
            const aliasInfo = (!isCustomNL && typeof window.getTagAliasInfo === 'function') ? window.getTagAliasInfo(tag) : null;
            const aliasParts = typeof window.renderTagAliasParts === 'function' ? window.renderTagAliasParts(aliasInfo) : { arrow: '', icon: '', nameAttrs: '', nameClass: '' };
            const isConvertibleAlias = !!(aliasInfo && aliasInfo.convertible);
            const dbAliasArrowHtml = aliasParts.arrow;
            const dbAliasInfoHtml = aliasParts.icon;

            // FEATURE 2: tag "real" (não-alias) mostra os aliases unificados (Danbooru + e621)
            const reverseAliasHtmlActive = (!isCustomNL && !isConvertibleAlias && typeof window.renderCombinedAliasPreviewHTML === 'function')
                ? window.renderCombinedAliasPreviewHTML(tagLower) : '';

            const e621CachedForCount = window.showE621 && window.e621Cache ? (window.e621Cache[tagLower] || window.e621Cache[tag]) : null;
            const bestCountInfo = (window.showDanbooruCounts && !isCustomNL && typeof window.pickBestTagCount === 'function')
                ? window.pickBestTagCount(dbCached, e621CachedForCount) : null;
            const dbCountHtml = bestCountInfo
                ? (bestCountInfo.count > 0
                    ? `<span style="font-size: 10px; color: #666; margin-right: 8px; user-select: none;" title="${bestCountInfo.source === 'e621' ? 'e621' : 'Danbooru'} count (highest of the two sources)">${window.formatDbCount(bestCountInfo.count)}</span>`
                    : (bestCountInfo.deprecated ? `<span style="font-size: 10px; color: #666; margin-right: 8px; user-select: none;">Deprecated</span>` : ''))
                : '';
            const countInDataset = datasetTagCounts.get(tag) || 0;
            const dsCountHtml = `<span style="color:#555; font-size:10px; font-weight:bold; min-width:20px; text-align:left; margin-right:8px; user-select:none;" title="Times used in current dataset">${countInDataset}</span>`;
            const ghostIconHtml = (window.enableGhostConvertIcon !== false && !isCustomNL) ? `<span class="tag-to-ghost" title="Convert to Ghost/Suggestion Tag">💡</span>` : '';

            row.innerHTML = `<div class="tag-row-left">
                ${starIcon}
                ${dsCountHtml}

                ${pencilIcon}
                <span class="tag-name${aliasParts.nameClass}" style="color: ${textColor};" data-nl-raw="${esc(tag)}"${aliasParts.nameAttrs}>${esc(window.nlDisplay(tag))}</span>
                ${dbAliasArrowHtml}
                ${reverseAliasHtmlActive}
                ${statusHtml}
            </div>
            <div style="display: flex; align-items: center;">
                ${dbCountHtml}
                ${ghostIconHtml}
                ${dbAliasInfoHtml}
                <span class="tag-remove" title="Remove Tag">&times;</span>
            </div>`;

            if (isCustomNL) {
                const pencilEl = row.querySelector('.tag-edit-nl');
                if (pencilEl) {
                    pencilEl.onclick = (e) => {
                        e.stopPropagation();
                        window.nlEditTarget = { scope: 'active', tag: tag };
                        window.renderEditor();
                    };
                }
            }

            if (!isCustomNL) {
                const starEl = row.querySelector('.tag-star');
                starEl.onclick = async (e) => {
                    e.stopPropagation();
                    const currentlyFav = favTags.has(tag);
                    if (currentlyFav) favTags.delete(tag); else favTags.add(tag);
                    datasetConfig.favoriteTags = Array.from(favTags);
                    if (typeof window.markDatasetEdited === 'function') window.markDatasetEdited();
                    starEl.textContent = currentlyFav ? '☆' : '⭐';
                    starEl.style.color = currentlyFav ? '#444' : '#00ff99';
                    if (window.enableFavHighlight !== false) {
                        if (currentlyFav) row.classList.remove('glow-favorite');
                        else row.classList.add('glow-favorite');
                    }
                    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
                };

                const presetBtn = row.querySelector('.tag-save-preset');
                if (presetBtn) {
                    presetBtn.onclick = (e) => {
                        e.stopPropagation();
                        if(typeof window.savePresetTag === 'function') {
                            window.savePresetTag(tag);
                            if(typeof window.showAlert === 'function') window.showAlert(`Tag "${tag}" saved to Presets!`, 'success');
                        }
                    };
                }

                if (aliasInfo && typeof window.bindTagAliasRow === 'function') window.bindTagAliasRow(row, tag, aliasInfo);
            }

            // Drag-to-reorder funciona sempre, mesmo com várias tags/imagens
            // selecionadas (a lista é a FUSÃO das tags; com imagens diferentes
            // o resultado por imagem pode não ficar 100% coerente — mantido de
            // propósito, a pedido do usuário).
            row.draggable = true;
            row.ondragstart = (e) => {
                if(e.target.classList.contains('tag-remove') || e.target.classList.contains('tag-star') || e.target.classList.contains('tag-save-preset') || e.target.classList.contains('tag-edit-nl') || e.target.classList.contains('tag-to-ghost') || e.target.classList.contains('tag-alias-info-icon')) return false;
                e.dataTransfer.setData('text/plain', i); draggedTagIndex = i; row.classList.add('dragging');
            };
            row.ondragend = () => { row.classList.remove('dragging'); draggedTagIndex = null; };
            row.ondragover = (e) => e.preventDefault();
            row.ondrop = (e) => { e.preventDefault(); if (draggedTagIndex !== null && draggedTagIndex !== i && typeof window.reorderTags === 'function') window.reorderTags(draggedTagIndex, i); };

            row.onclick = (e) => {
                if(e.target.classList.contains('tag-remove') || e.target.classList.contains('tag-star') || e.target.classList.contains('tag-save-preset') || e.target.classList.contains('tag-edit-nl') || e.target.classList.contains('tag-to-ghost') || e.target.classList.contains('tag-alias-info-icon') || e.target.classList.contains('tag-name-convertible')) {
                    if(e.target.classList.contains('tag-remove')) { e.stopPropagation(); window.removeTagFromSelected(tag); }
                    if(e.target.classList.contains('tag-to-ghost')) { e.stopPropagation(); window.convertTagToGhost(tag); }
                    return;
                }
                if (e.shiftKey && activeSelectedTags.size > 0 && lastSelectedActiveTagIndex !== null) {
                    const start = Math.min(lastSelectedActiveTagIndex, i), end = Math.max(lastSelectedActiveTagIndex, i);
                    activeSelectedTags.clear(); for (let j = start; j <= end; j++) activeSelectedTags.add(window.sortedActiveTags[j]);
                } else if (e.ctrlKey || e.metaKey) {
                    if (activeSelectedTags.has(tag)) activeSelectedTags.delete(tag); else activeSelectedTags.add(tag);
                    lastSelectedActiveTagIndex = i;
                } else {
                    if (!e.shiftKey) { window.activeSelectedGhostTags.clear(); _aeLastGhostIdx = null; }   // plain click: one selection only
                    if (activeSelectedTags.has(tag) && activeSelectedTags.size === 1) { activeSelectedTags.clear(); }
                    else { activeSelectedTags.clear(); activeSelectedTags.add(tag); lastSelectedActiveTagIndex = i; }
                }
                _aeUpdateActiveSelectionUI();
            };
            tagListVertical.appendChild(row);
        });
    }

    let fusedPending = new Set();
    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (img.pendingAdd && img.pendingAdd.length) {
            img.pendingAdd.forEach(t => { if (!fusedTags.has(t)) fusedPending.add(t); });
        }
    });

    if (fusedPending.size > 0) {
        const label = document.createElement('div'); label.className = 'ghost-section-label'; label.textContent = '💡 Pending Suggestions';
        tagListVertical.appendChild(label);
        let ghostShown = 0;
        const _ghostList = Array.from(fusedPending).sort();
        // forget selected ghosts that are no longer pending for the selected image(s)
        Array.from(window.activeSelectedGhostTags).forEach(t => { if (!fusedPending.has(t)) window.activeSelectedGhostTags.delete(t); });
        _ghostList.forEach((tag, gi) => {
            const isCustomNL = window.checkIfNL(tag);
            // The Tags / NL filter applies to ghost suggestions too
            if (window.activeTagFilterMode === 'TAGS' && isCustomNL) return;
            if (window.activeTagFilterMode === 'NL' && !isCustomNL) return;
            ghostShown++;
            const row = document.createElement('div'); row.className = 'tag-row ghost';
            row.innerHTML = `<div class="tag-row-left"><span class="tag-name" data-nl-raw="${esc(tag)}"${isCustomNL ? ' style="color:#b890ff;"' : ''}>${esc(window.nlDisplay(tag))}</span></div>
            <div style="display: flex; align-items: center; gap: 10px;">
                <span class="tag-ghost-accept" title="Accept suggestion">✓</span>
                <span class="tag-ghost-reject" title="Reject suggestion" style="color: #ff4444; cursor: pointer; font-size: 1.2em; font-weight: bold;">&times;</span>
            </div>`;
            row.querySelector('.tag-ghost-accept').onclick = (e) => { e.stopPropagation(); window.acceptGhostTagActive(tag); };
            row.querySelector('.tag-ghost-reject').onclick = (e) => { e.stopPropagation(); window.rejectGhostTagActive(tag); };
            row._tmGhostTag = tag;
            if (window.activeSelectedGhostTags.has(tag)) row.classList.add('selected-active');
            row.style.cursor = 'pointer';
            row.onclick = (e) => {
                const G = window.activeSelectedGhostTags;
                if (e.shiftKey && G.size > 0 && _aeLastGhostIdx !== null) {
                    const a = Math.min(_aeLastGhostIdx, gi), b = Math.max(_aeLastGhostIdx, gi);
                    G.clear(); for (let j = a; j <= b; j++) G.add(_ghostList[j]);
                } else if (e.ctrlKey || e.metaKey) {
                    if (G.has(tag)) G.delete(tag); else G.add(tag);
                    _aeLastGhostIdx = gi;
                } else {
                    if (!e.shiftKey) { activeSelectedTags.clear(); lastSelectedActiveTagIndex = null; }   // plain click: one selection only
                    if (G.has(tag) && G.size === 1) G.clear();
                    else { G.clear(); G.add(tag); _aeLastGhostIdx = gi; }
                }
                _aeUpdateActiveSelectionUI();
            };
            tagListVertical.appendChild(row);
        });
        if (!ghostShown) label.style.display = 'none';
    }


    // Reaplica o filtro de busca da Active Image depois de qualquer re-render.
    if (window.activeSearchMode && typeof window.filterActiveTagsByName === 'function') {
        window.filterActiveTagsByName(document.getElementById('active-add-input') ? document.getElementById('active-add-input').value : '');
    }
}

window.editSelectedNLTag = function() {
    const sel = Array.from(activeSelectedTags);
    if (sel.length !== 1 || !window.checkIfNL(sel[0])) return;
    window.nlEditTarget = { scope: 'active', tag: sel[0] };
    window.renderEditor();
};

window.updateActiveSuggestVisibility = function() {
    const btnDiscard = document.getElementById('btn-discard-active-suggestions');
    const btnFilter = document.getElementById('btn-filter-active-ghosts');
    const anyPending = Array.from(selectedIndices).some(idx => imageFiles[idx] && imageFiles[idx].pendingAdd && imageFiles[idx].pendingAdd.length > 0);
    const anyPendingRemove = Array.from(selectedIndices).some(idx => imageFiles[idx] && imageFiles[idx].pendingRemove && imageFiles[idx].pendingRemove.length > 0);
    if (btnDiscard) btnDiscard.style.display = (anyPending || anyPendingRemove) ? 'inline-flex' : 'none';
    if (btnFilter) {
        btnFilter.style.display = anyPending ? 'inline-flex' : 'none';
        if (!anyPending && window.showOnlyActiveGhosts) {
            window.showOnlyActiveGhosts = false; btnFilter.classList.remove('active');
            btnFilter.style.background = 'transparent'; btnFilter.style.color = '#00ff99';
        }
    }
};

window.acceptGhostTagActive = function(tag) {
    // Only the selected images that actually have this ghost pending receive the tag
    const affected = [];
    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (img && img.pendingAdd && img.pendingAdd.includes(tag)) {
            img.pendingAdd = img.pendingAdd.filter(t => t !== tag);
            if (typeof pendingTagsStore !== 'undefined') {
                if (img.pendingAdd.length > 0) pendingTagsStore[img.baseName] = img.pendingAdd;
                else delete pendingTagsStore[img.baseName];
            }
            affected.push(img);
        }
    });
    if (affected.length > 0) {
        const pos = document.getElementById('active-add-pos') ? document.getElementById('active-add-pos').value : 'bottom';
        window.TM.tags.add(affected, tag, pos);
        if (typeof window.markDirty === 'function') window.markDirty(affected);
        _aeRefreshAfterTagChange();
    }
    if (typeof window.savePendingTagsStore === 'function') {
        const handle = window.currentImagesHandle || window.rootHandle;
        window.savePendingTagsStore(handle);
    }
}

function _aeRefreshAfterTagChange() {
    window.TM.tags.refreshViews();
}

window.removeTagFromSelected = function(tagToRemove) {
    window.TM.tags.remove(window.TM.tags.selectedImages(), tagToRemove);
    _aeRefreshAfterTagChange();
}

window.convertTagToGhost = async function(tagToConvert) {
    if (!tagToConvert || window.checkIfNL(tagToConvert)) return;
    let affectedCount = 0; const modifiedFiles = [];
    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (!img.content) return;
        let tags = _aeSplitTags(img.content);
        if (!tags.includes(tagToConvert)) return;
        img.content = tags.filter(t => t !== tagToConvert).join(', ');

        img.pendingAdd = img.pendingAdd || [];
        if (!img.pendingAdd.includes(tagToConvert)) img.pendingAdd.push(tagToConvert);
        if (typeof pendingTagsStore !== 'undefined') pendingTagsStore[img.baseName] = img.pendingAdd;
        modifiedFiles.push(img); affectedCount++;
    });
    if (affectedCount === 0) return;
    if (typeof window.markDirty === 'function') window.markDirty(modifiedFiles);
    activeSelectedTags.delete(tagToConvert);
    _aeRefreshAfterTagChange();
    if (typeof window.updateActiveSuggestVisibility === 'function') window.updateActiveSuggestVisibility();
    const handle = window.currentImagesHandle || window.rootHandle;
    if (typeof window.savePendingTagsStore === 'function') await window.savePendingTagsStore(handle);
    if (typeof window.showAlert === 'function') window.showAlert(`Converted "${tagToConvert}" to ghost in ${affectedCount} image(s).`, 'info');
};

window.removeSelectedActiveTags = function() {
    if (activeSelectedTags.size === 0) return;
    const tagsToRemove = Array.from(activeSelectedTags);
    window.TM.tags.remove(window.TM.tags.selectedImages().filter(img => img.hasFile), tagsToRemove);
    activeSelectedTags.clear();
    _aeRefreshAfterTagChange();
}

window.clearActiveSelection = function() { activeSelectedTags.clear(); window.activeSelectedGhostTags.clear(); if(typeof window.renderEditor === 'function') window.renderEditor(); }

/* newTag pode ser uma tag ou uma lista (inlineAdd manda várias de uma vez:
   1 refresh em vez de 1 por tag). */
window.addTagToSelected = function(newTag, position = 'bottom') {
    const tags = (Array.isArray(newTag) ? newTag : [newTag]).map(t => String(t || '').trim()).filter(t => t);
    if (!tags.length) return;
    window.TM.tags.add(window.TM.tags.selectedImages(), tags, position);
    _aeRefreshAfterTagChange();
}

window.addEmptyNLTag = function() {
    if (typeof selectedIndices === 'undefined' || selectedIndices.size === 0) return;
    const tag = 'NL:';
    if (!datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};
    datasetConfig.manualNLRules[tag] = 'nl';
    window.addTagToSelected(tag, 'top');
    window.nlEditTarget = { scope: 'active', tag: tag };
    window.renderEditor();
};

window.addTagToAllImages = function(newTag, position = 'bottom') {
    const tags = (Array.isArray(newTag) ? newTag : [newTag]).map(t => String(t || '').trim()).filter(t => t);
    if (!tags.length) return;
    window.TM.tags.add(window.TM.tags.visibleImages(), tags, position);
    _aeRefreshAfterTagChange();
}

window.reorderTags = function(fromIndex, toIndex) {
    const imgs = window.TM.tags.selectedImages();
    imgs.forEach(img => {
        const tags = window.TM.tags.get(img);
        tags.splice(toIndex, 0, tags.splice(fromIndex, 1)[0]);
        window.TM.tags.set(img, tags.filter(t => t !== undefined));
    });
    if(typeof window.markDirty === 'function') window.markDirty(imgs);
    if(typeof window.renderEditor === 'function') window.renderEditor();
}

window.inlineAdd = function(source) {
    const input = document.getElementById(`${source}-add-input`);
    const pos = document.getElementById(`${source}-add-pos`).value;
    const rawText = input.value.trim();
    if(!rawText) return;
    let tagsToAdd = rawText.includes(',') ? rawText.split(',').map(t => t.trim()).filter(t => t) : [rawText];
    if(tagsToAdd.length === 0) return;
    // 'top' com várias tags: mantém a ordem digitada no topo.
    if (source === 'master') window.addTagToAllImages(tagsToAdd, pos);
    else window.addTagToSelected(tagsToAdd, pos);
    input.value = '';
    if (source === 'active' && window.activeSearchMode && typeof window.filterActiveTagsByName === 'function') window.filterActiveTagsByName('');
    if (source === 'master' && window.masterSearchMode && typeof window.filterMasterTagsByName === 'function') window.filterMasterTagsByName('');
}

;
/* =========================================================================
   NL BADGE (ao lado do contador da Active Image)
   Selo roxo no mesmo estilo do selo de modo do título (run-mode-badge).
   Aparece quando a imagem selecionada tem NL; o tooltip mostra a(s) NL(s).
   Só informativo (sem clique).
========================================================================= */
(function () {
    const st = document.createElement('style');
    st.textContent = `
        #active-nl-badge { display:none; margin-top:0; color:#b890ff; border-color:#4a2a8c; background:#1e1238; cursor:help; }
        #btn-nl-clean-commas { display:none; margin-left:4px; font-size:10px; padding:1px 7px; border-radius:10px; font-weight:bold; cursor:pointer; background:#1e1238; color:#d4b8ff; border:1px solid #7a4ad8; }
        #btn-nl-clean-commas:hover { background:#2f1a5c; color:#fff; }
        #btn-merge-to-nl { background:#2f1a5c; border-color:#7a4ad8; color:#d4b8ff; }
    `;
    document.head.appendChild(st);
})();

function _aeNLText(tag) {
    return String(tag || '').replace(/^NL:/i, '').replace(/，/g, ',').trim();
}

window.updateActiveNLBadge = function () {
    let badge = document.getElementById('active-nl-badge');
    const count = document.getElementById('active-tag-count');
    if (!badge && count) {
        badge = document.createElement('span');
        badge.id = 'active-nl-badge';
        badge.className = 'run-mode-badge';
        count.insertAdjacentElement('afterend', badge);
    }
    if (!badge) return;
    let cleanBtn = document.getElementById('btn-nl-clean-commas');
    if (!cleanBtn) {
        cleanBtn = document.createElement('button');
        cleanBtn.id = 'btn-nl-clean-commas';
        cleanBtn.textContent = '🧹 Clean ,';
        cleanBtn.onclick = () => window.cleanCommasFromSelectedNL();
        badge.insertAdjacentElement('afterend', cleanBtn);
    }
    const sel = (typeof selectedIndices !== 'undefined') ? Array.from(selectedIndices).map(i => imageFiles[i]).filter(Boolean) : [];
    const perImage = sel.map(img => ({ img, nls: _aeSplitTags(img.content).filter(t => window.checkIfNL(t)) })).filter(x => x.nls.length);
    if (!perImage.length) { badge.style.display = 'none'; cleanBtn.style.display = 'none'; return; }
    const withCommas = perImage.reduce((n, x) => n + x.nls.filter(t => /[，,]/.test(t)).length, 0);
    cleanBtn.style.display = withCommas ? 'inline-block' : 'none';
    cleanBtn.title = `Remove the commas from ${withCommas} NL caption(s) of the selected image(s) — the sentence stays one NL, words are kept`;

    const total = perImage.reduce((n, x) => n + x.nls.length, 0);
    badge.style.display = 'inline-block';
    badge.textContent = total > 1 ? `📝 NL ×${total}` : '📝 NL';
    const cut = t => { const s = _aeNLText(t); return s.length > 140 ? s.slice(0, 140) + '…' : s; };
    let tip;
    if (sel.length === 1) {
        const x = perImage[0];
        tip = `This image contains ${x.nls.length} natural-language caption${x.nls.length > 1 ? 's' : ''} (NL):\n`
            + x.nls.map((t, i) => `${i + 1}. "${cut(t)}" — ${_aeNLText(t).split(/\s+/).filter(Boolean).length} words`).join('\n');
    } else {
        tip = `${perImage.length} of ${sel.length} selected images contain NL (${total} total):\n`
            + perImage.slice(0, 8).map(x => `• ${x.img.name}: "${cut(x.nls[0])}"${x.nls.length > 1 ? ` (+${x.nls.length - 1})` : ''}`).join('\n')
            + (perImage.length > 8 ? `\n… and ${perImage.length - 8} more` : '');
    }
    badge.title = tip + '\n\nSaved as plain text on disk (no "NL:" marker).';
};

/* 🧹 Clean , — tira as vírgulas de dentro das NLs das imagens selecionadas
   ("a girl standing， smiling" -> "a girl standing smiling"). */
window.cleanCommasFromSelectedNL = function () {
    const imgs = window.TM.tags.selectedImages();
    if (typeof datasetConfig !== 'undefined' && !datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};
    let changed = 0;
    const modified = [];
    imgs.forEach(img => {
        const tags = window.TM.tags.get(img);
        let touched = false;
        const next = tags.map(t => {
            if (!window.checkIfNL(t) || !/[，,]/.test(t)) return t;
            const clean = t.replace(/^\s*NL:\s*/i, '').replace(/\s*[，,]\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
            if (!clean || clean === t) return t;
            if (typeof datasetConfig !== 'undefined') {
                datasetConfig.manualNLRules[clean] = 'nl';
            }
            if (activeSelectedTags.has(t)) { activeSelectedTags.delete(t); activeSelectedTags.add(clean); }
            touched = true; changed++;
            return clean;
        });
        if (touched) { window.TM.tags.set(img, [...new Set(next)]); modified.push(img); }
    });
    if (!modified.length) return;
    if (typeof window.markDirty === 'function') window.markDirty(modified);
    if (typeof window.markDatasetEdited === 'function') window.markDatasetEdited();
    if (typeof masterTagSet !== 'undefined') {
        masterTagSet.clear();
        imageFiles.forEach(img => _aeSplitTags(img.content).forEach(t => masterTagSet.add(t)));
    }
    _aeRefreshAfterTagChange();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.showAlert === 'function') window.showAlert(`🧹 Removed the commas from ${changed} NL caption(s) in ${modified.length} image(s). Remember to save.`, 'success');
};

/* =========================================================================
   🧬 MERGE TO NL — funde as tags selecionadas numa NL só
   Em cada imagem selecionada: pega as tags escolhidas NA ORDEM em que estão
   naquela imagem, junta com ", " (vírgulas internas viram "，"), coloca a NL
   no lugar da primeira e remove as outras. NLs já existentes entram com o
   texto delas (sem duplicar o "NL:").
========================================================================= */
window.mergeSelectedToNL = function () {
    const chosen = Array.from(activeSelectedTags);
    if (chosen.length < 2) return;
    const chosenSet = new Set(chosen);
    const imgs = window.TM.tags.selectedImages().filter(img => img.hasFile || img.content);
    if (typeof datasetConfig !== 'undefined' && !datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};

    const created = new Set();
    const modified = [];
    imgs.forEach(img => {
        const tags = window.TM.tags.get(img);
        const picked = tags.filter(t => chosenSet.has(t));
        if (picked.length < 2) return; // nesta imagem só 1 das tags existe: nada pra fundir
        const body = picked.map(t => t.replace(/^NL:/i, '').trim()).filter(Boolean).join(', ').replace(/,/g, '，');
        if (!body) return;
        const nlTag = body; // sem "NL:" — a NL é marcada pela regra manualNLRules
        const firstIdx = tags.findIndex(t => chosenSet.has(t));
        const next = [];
        tags.forEach((t, i) => {
            if (i === firstIdx) { if (!next.includes(nlTag)) next.push(nlTag); }
            else if (!chosenSet.has(t) && t !== nlTag) next.push(t);
        });
        window.TM.tags.set(img, next);
        if (typeof datasetConfig !== 'undefined') datasetConfig.manualNLRules[nlTag] = 'nl';
        created.add(nlTag);
        modified.push(img);
    });
    if (!modified.length) return;

    if (typeof window.markDirty === 'function') window.markDirty(modified);
    if (typeof window.markDatasetEdited === 'function') window.markDatasetEdited();
    activeSelectedTags.clear();
    created.forEach(t => activeSelectedTags.add(t));
    if (typeof masterTagSet !== 'undefined') {
        masterTagSet.clear();
        imageFiles.forEach(img => _aeSplitTags(img.content).forEach(t => masterTagSet.add(t)));
    }
    _aeRefreshAfterTagChange();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.showAlert === 'function') {
        window.showAlert(`🧬 Merged ${chosen.length} tag(s) into NL in ${modified.length} image(s)${created.size > 1 ? ` (${created.size} different results, by each image's tag order)` : ''}. Remember to save.`, 'success');
    }
};

window.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
        const anchor = document.querySelector('#active-selection-actions .btn-nl-edit');
        if (!anchor || document.getElementById('btn-merge-to-nl')) return;
        const b = document.createElement('button');
        b.id = 'btn-merge-to-nl';
        b.className = 'btn-multi';
        b.textContent = '🧬 Merge to NL';
        b.style.display = 'none';
        b.onclick = () => window.mergeSelectedToNL();
        anchor.insertAdjacentElement('afterend', b);
    }, 0);
});


/* =========================================================================
   ↕️ REORDER TAG — moves the selected tag(s) to a line number (line 1 = top).
   With several images selected each image gets the tag(s) at that line (or
   at its end when the image has fewer tags).
========================================================================= */
window.reorderSelectedActiveTag = function () {
    if (activeSelectedTags.size === 0) return;
    const sel = Array.from(activeSelectedTags);
    const list = window.sortedActiveTags || [];
    const cur = list.indexOf(sel[0]) + 1;
    const label = sel.length === 1 ? `"${window.nlDisplay ? window.nlDisplay(sel[0]) : sel[0]}"` : `${sel.length} tags`;
    const ans = prompt(`Reorder tag — new line for ${label} (1 = top, ${list.length} = bottom).\nCurrent line: ${cur || '?'}`, String(cur || 1));
    if (ans === null) return;
    let pos = parseInt(String(ans).trim(), 10);
    if (!isFinite(pos)) { if (window.showAlert) window.showAlert('Type a line number (1 = top).', 'warn'); return; }
    const imgs = window.TM.tags.selectedImages().filter(img => img.hasFile || img.content);
    const selSet = new Set(sel);
    const changed = [];
    imgs.forEach(img => {
        const tags = window.TM.tags.get(img);
        const moving = tags.filter(t => selSet.has(t));          // keeps their current order
        if (!moving.length) return;
        const rest = tags.filter(t => !selSet.has(t));
        const at = Math.max(0, Math.min(rest.length, pos - 1));
        const out = rest.slice(0, at).concat(moving, rest.slice(at));
        if (out.join('\u0001') === tags.join('\u0001')) return;
        window.TM.tags.set(img, out);
        changed.push(img);
    });
    if (!changed.length) return;
    if (typeof window.markDirty === 'function') window.markDirty(changed);
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (window.showAlert) window.showAlert(`Moved ${label} to line ${Math.max(1, pos)} in ${changed.length} image(s). Remember to save.`, 'success');
};

/* =========================================================================
   STICKY PIN / FILTER TAG — when a tag is pinned (📌) or used by a filter
   button in All Dataset Tags, its row in Active Image stays visible at the
   top of the list while its real line is scrolled out of view. As soon as
   the real line is visible again the copy disappears (the tag stays where it
   is, as before). Click the copy to jump to the real line.
========================================================================= */
(function () {
    const st = document.createElement('style');
    st.textContent = `
        #active-sticky-strip { display:none; flex-shrink:0; border-bottom:2px solid #2a5a8c; background:#0d1520; box-shadow:0 3px 8px rgba(0,0,0,.5); max-height:40%; overflow-y:auto; }
        #active-sticky-strip .tag-row { cursor:pointer; }
        #active-sticky-strip .tag-row::after { content:'📌'; font-size:.8em; margin-left:6px; opacity:.7; }
        #active-sticky-strip .tag-row .tag-remove, #active-sticky-strip .tag-row .tag-star, #active-sticky-strip .tag-row .tag-save-preset,
        #active-sticky-strip .tag-row .tag-to-ghost, #active-sticky-strip .tag-row .tag-edit-nl { pointer-events:none; opacity:.35; }
        .tag-row.tm-sticky-flash { animation: tmStickyFlash .9s ease-out; }
        @keyframes tmStickyFlash { 0% { box-shadow: inset 0 0 0 2px #4db8ff; } 100% { box-shadow: inset 0 0 0 0 transparent; } }`;
    document.head.appendChild(st);

    let raf = null;
    function strip() {
        let s = document.getElementById('active-sticky-strip');
        const list = document.getElementById('tag-list-vertical');
        if (!s && list && list.parentNode) {
            s = document.createElement('div');
            s.id = 'active-sticky-strip';
            list.parentNode.insertBefore(s, list);
        }
        return s;
    }
    function update() {
        raf = null;
        const list = document.getElementById('tag-list-vertical');
        const s = strip();
        if (!list || !s) return;
        const srcs = Array.from(list.querySelectorAll('.tag-row.tm-sticky-src'));
        const lr = list.getBoundingClientRect();
        const hiddenRows = srcs.filter(r => {
            if (r.style.display === 'none' || r.offsetParent === null) return false;
            const b = r.getBoundingClientRect();
            return b.bottom <= lr.top + 1 || b.top >= lr.bottom - 1;      // real line out of view
        });
        const key = hiddenRows.map(r => r.getAttribute('data-tag-name')).join('\u0001');
        if (s._key === key && s.childNodes.length === hiddenRows.length) { s.style.display = hiddenRows.length ? 'block' : 'none'; return; }
        s._key = key;
        s.innerHTML = '';
        hiddenRows.forEach(orig => {
            const c = orig.cloneNode(true);
            c.classList.remove('tm-sticky-src', 'dragging');
            c.draggable = false;
            c.removeAttribute('data-tag-name');
            c.title = 'Pinned / filtered tag — click to go to its line';
            c.onclick = (e) => {
                e.preventDefault(); e.stopPropagation();
                const lb = list.getBoundingClientRect(), ob = orig.getBoundingClientRect();
                list.scrollTop += (ob.top - lb.top) - (lb.height - ob.height) / 2;
                orig.classList.remove('tm-sticky-flash'); void orig.offsetWidth; orig.classList.add('tm-sticky-flash');
            };
            s.appendChild(c);
        });
        s.style.display = hiddenRows.length ? 'block' : 'none';
    }
    function schedule() { if (!raf) raf = requestAnimationFrame(update); }
    function hook() {
        const list = document.getElementById('tag-list-vertical');
        if (!list || list.__stickyHooked) return;
        list.__stickyHooked = true;
        list.addEventListener('scroll', schedule, { passive: true });
        window.addEventListener('resize', schedule);
    }
    window.addEventListener('DOMContentLoaded', () => {
        hook();
        if (window.TM && typeof window.TM.on === 'function') {
            window.TM.on('render:editor', () => { hook(); schedule(); });
            window.TM.on('render:master', schedule);
            window.TM.on('filters:applied', schedule);
        }
    });
    window.tmUpdateActiveSticky = schedule;
})();
