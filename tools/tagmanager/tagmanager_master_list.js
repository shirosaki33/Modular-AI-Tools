/* =========================================================================
   MASTER TAG LIST / IMAGE FILTERS (extraído de tagmanager_caption_tag.js)
   ---------------------------------------------------------------------
   window.renderMasterTagList (coluna "All Dataset Tags") e todas as
   ações globais em torno dela: pin de tag, favoritos, filtro NL,
   aceitar/rejeitar ghost tag globalmente, aplicar filtros na lista de
   imagens (window.applyFilters), remover/adicionar tags em massa.

   NOTA: window.globalConvertToCustomNL vive em tagmanager_nl_inline_editor.js.
   Todo texto vindo de tags entra no HTML via esc() (window.escHTML).
========================================================================= */

const _mlEsc = (v) => (typeof window.escHTML === 'function' ? window.escHTML(v) : String(v));
function _mlSplitTags(content) {
    return content ? content.split(',').map(t => t.trim()).filter(t => t) : [];
}


window.showOnlyFavoriteTags = false;
window.toggleFavTagsFilter = function() {
    window.showOnlyFavoriteTags = !window.showOnlyFavoriteTags;
    const btn = document.getElementById('btn-filter-fav-tags');
    if (window.showOnlyFavoriteTags) { btn.style.color = '#00ff99'; btn.style.borderColor = '#00aa66'; btn.textContent = '⭐'; }
    else { btn.style.color = '#888'; btn.style.borderColor = '#444'; btn.textContent = '☆'; }
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
};

window.masterNLFilterMode = 'HIDDEN';
window.toggleMasterNLFilter = function() {
    const states = ['HIDDEN', 'EXCLUSIVE', 'ALL'];
    let idx = states.indexOf(window.masterNLFilterMode);
    window.masterNLFilterMode = states[(idx + 1) % states.length];
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
};

window.pinnedMasterTag = window.pinnedMasterTag || null;
window.toggleMasterTagPin = function(tag) {
    window.pinnedMasterTag = (window.pinnedMasterTag === tag) ? null : tag;
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
};

window.renderMasterTagList = function() {
    const esc = _mlEsc;
    const container = document.getElementById('master-tag-list');
    if(!container) return;
    container.innerHTML = '';

    const presetCol = document.getElementById('col-presets');
    const presetsVisible = presetCol && presetCol.style.display !== 'none';

    let tagCounts = new Map();
    let nlSet = new Set();

    if(typeof imageFiles !== 'undefined') {
        imageFiles.forEach(img => {
            if (img.hidden || img.muted || !img.hasFile || !img.content) return;   // img.muted: color group muted (tagmanager_color_groups.js)
            _mlSplitTags(img.content).forEach(cleanTag => {
                tagCounts.set(cleanTag, (tagCounts.get(cleanTag) || 0) + 1);
                if (window.checkIfNL(cleanTag)) nlSet.add(cleanTag);
            });
        });
    }

    let favTags = new Set(datasetConfig.favoriteTags || []);
    let sortedMasterTags = typeof masterTagSet !== 'undefined' ? Array.from(masterTagSet).sort() : [];

    const masterTagCountBadge = document.getElementById('master-tag-count');
    if (masterTagCountBadge) {
        const totalUniqueTags = sortedMasterTags.filter(t => !nlSet.has(t) && (tagCounts.get(t) || 0) > 0).length;
        masterTagCountBadge.textContent = totalUniqueTags;
    }

    let hasAnyNL = nlSet.size > 0;

    const btnNLFilter = document.getElementById('btn-filter-nl-master');
    if (btnNLFilter) {
        btnNLFilter.style.display = hasAnyNL ? 'inline-block' : 'none';
        if (window.masterNLFilterMode === 'ALL') {
            btnNLFilter.style.color = '#b890ff';
            btnNLFilter.style.borderColor = '#4a2a8c';
            btnNLFilter.title = "Show: All (Tags + NL)";
        } else if (window.masterNLFilterMode === 'HIDDEN') {
            btnNLFilter.style.color = '#888';
            btnNLFilter.style.borderColor = '#444';
            btnNLFilter.title = "Show: Tags Only (Hide NL)";
        } else if (window.masterNLFilterMode === 'EXCLUSIVE') {
            btnNLFilter.style.color = '#00ff99';
            btnNLFilter.style.borderColor = '#00aa66';
            btnNLFilter.title = "Show: NL Only";
        }
    }

    // ATUALIZAÇÃO DO BOTÃO "CONVERT TO NL/TAG" NA BARRA DE AÇÕES MASTER
    const masterConvertBtn = document.querySelector('#master-selection-actions .btn-nl-edit');
    if (masterConvertBtn) {
        masterConvertBtn.style.display = 'block';
        const hasCustom = Array.from(masterSelectedTags).some(t => window.checkIfNL(t));
        if (hasCustom) {
            masterConvertBtn.textContent = '🔄 Force Tag';
            masterConvertBtn.title = 'Treat as normal Tag';
            masterConvertBtn.onclick = window.globalConvertToCustomNL;
        } else {
            masterConvertBtn.textContent = '📝 Force NL';
            masterConvertBtn.title = 'Treat as Natural Language';
            masterConvertBtn.onclick = window.globalConvertToCustomNL;
        }
    }

    if (window.pinnedMasterTag) {
        const pTag = window.pinnedMasterTag;
        const pCount = tagCounts.get(pTag) || 0;
        const pItem = document.createElement('div');
        pItem.className = 'master-tag-item pinned-master-tag-row';
        pItem.style.cssText = 'position:sticky; top:0; z-index:5; border-left:3px solid #4db8ff; background:#0d1b2a;';
        pItem.innerHTML = `
            <div style="display:flex; align-items:center; overflow:hidden; flex:1;">
                <span class="tag-pin active" style="color:#4db8ff; margin-right: 8px; font-size: 14px; cursor: pointer; user-select:none;" title="Unpin this tag">📌</span>
                <span style="color:#555; font-size:10px; font-weight:bold; min-width:22px; text-align:left; margin-right:8px; user-select:none;">${pCount}</span>
                <span class="tag-name" style="color:#4db8ff; font-weight:bold;">${esc(pTag)}</span>
            </div>
        `;
        pItem.querySelector('.tag-pin').onclick = (e) => { e.stopPropagation(); window.toggleMasterTagPin(pTag); };
        container.appendChild(pItem);
    }

    if (!window.showGhostTagsInList) {
        sortedMasterTags.forEach((tag, index) => {
            const count = tagCounts.get(tag) || 0;
            if (count === 0) return;

            const isCustomNL = nlSet.has(tag);

            if (window.masterNLFilterMode === 'HIDDEN' && isCustomNL) return;
            if (window.masterNLFilterMode === 'EXCLUSIVE' && !isCustomNL) return;

            if (window.showOnlyFavoriteTags && !favTags.has(tag)) return;

            const item = document.createElement('div'); item.className = 'master-tag-item';
            item.setAttribute('data-tag-name', tag.toLowerCase());
            if (favTags.has(tag) && window.enableFavHighlight !== false) item.classList.add('glow-favorite');

            let isSelected = masterSelectedTags.has(tag);
            let statusHtml = '';
            let conflictsForThisTag = [];
            let similarsForThisTag = [];

            if (isSelected) {
                item.classList.add('selected-master');
                if (window.enableConflictWarnings && typeof window.checkTagStatusWithActive === 'function') {
                    const status = window.checkTagStatusWithActive(tag);
                    conflictsForThisTag = status.conflicts; similarsForThisTag = status.similars;
                    if (conflictsForThisTag.length > 0) {
                        item.classList.add('conflict');
                        const list = esc(conflictsForThisTag.join(', '));
                        statusHtml += `<span class="conflict-warning" title="Conflict with: ${list}">⚠️ Conflict: ${list}</span>`;
                    } else if (similarsForThisTag.length > 0) {
                        item.classList.add('similar');
                        const list = esc(similarsForThisTag.join(', '));
                        statusHtml += `<span class="similar-warning" title="Similar/Redundant to: ${list}">🟨 Similar: ${list}</span>`;
                    }
                }
            }

            const isPinned = window.pinnedMasterTag === tag;
            const dbCached = window.danbooruCache ? (window.danbooruCache[tag.toLowerCase()] || window.danbooruCache[tag]) : null;
            // Alias (Danbooru, ou e621 se o Danbooru não tiver) — tagmanager_alias_bridge.js.
            const aliasInfo = (!isCustomNL && typeof window.getTagAliasInfo === 'function') ? window.getTagAliasInfo(tag) : null;
            const aliasParts = typeof window.renderTagAliasParts === 'function' ? window.renderTagAliasParts(aliasInfo) : { arrow: '', icon: '', nameAttrs: '', nameClass: '' };
            const isConvertibleAliasMaster = !!(aliasInfo && aliasInfo.convertible);
            const dbAliasArrowHtml = aliasParts.arrow;

            // FEATURE 2: tag "real" (não-alias) mostra os aliases unificados (Danbooru + e621)
            const reverseAliasHtmlMaster = (!isCustomNL && !isConvertibleAliasMaster && typeof window.renderCombinedAliasPreviewHTML === 'function')
                ? window.renderCombinedAliasPreviewHTML(tag.toLowerCase()) : '';

            const e621CachedForCount = window.showE621 && window.e621Cache ? (window.e621Cache[tag.toLowerCase()] || window.e621Cache[tag]) : null;
            const bestCountInfo = (window.showDanbooruCounts && !isCustomNL && typeof window.pickBestTagCount === 'function')
                ? window.pickBestTagCount(dbCached, e621CachedForCount) : null;
            const dbCountHtml = bestCountInfo
                ? (bestCountInfo.count > 0
                    ? `<span style="font-size: 10px; color: #666; margin-right: 8px; user-select: none;" title="${bestCountInfo.source === 'e621' ? 'e621' : 'Danbooru'} count (highest of the two sources)">${window.formatDbCount(bestCountInfo.count)}</span>`
                    : (bestCountInfo.deprecated ? `<span style="font-size: 10px; color: #666; margin-right: 8px; user-select: none;">Deprecated</span>` : ''))
                : '';

            const isAlreadyPreset = !isCustomNL && window._presetTagsSet && window._presetTagsSet.has(tag);
            const ghostIconHtmlMaster = (window.enableGhostConvertIcon !== false && !isCustomNL) ? `<span class="tag-to-ghost" title="Convert to Ghost globally">💡</span>` : '';

            const dbAliasInfoHtml = aliasParts.icon;

            item.innerHTML = `
                <div style="display:flex; align-items:center; overflow:hidden; flex:1;">
                    <span class="tag-pin${isPinned ? ' active' : ''}" style="color: ${isPinned ? '#4db8ff' : '#444'}; margin-right: 8px; font-size: 14px; cursor: pointer; user-select:none;" title="Pin as a mandatory filter">📌</span>
                    <span class="tag-star" style="color: ${favTags.has(tag) ? '#00ff99' : '#444'}; margin-right: 8px; font-size: 14px; cursor: pointer; user-select:none;" title="Favorite/Unfavorite">${favTags.has(tag) ? '⭐' : '☆'}</span>

                    <span style="color:#555; font-size:10px; font-weight:bold; min-width:22px; text-align:left; margin-right:8px; user-select:none;">${count}</span>
                    <span class="tag-name${aliasParts.nameClass}" style="${isCustomNL ? 'color:#b890ff;' : ''}" data-nl-raw="${esc(tag)}"${aliasParts.nameAttrs}>${esc(window.nlDisplay(tag))}</span>
                    ${dbAliasArrowHtml}
                    ${reverseAliasHtmlMaster}
                    ${statusHtml}
                </div>
                <div style="display: flex; align-items: center;">
                    ${dbCountHtml}
                    ${ghostIconHtmlMaster}
                    ${dbAliasInfoHtml}
                    <span class="tag-remove" title="Global Remove">&times;</span>
                </div>
            `;

            if (conflictsForThisTag.length > 0) {
                const warningSpan = item.querySelector('.conflict-warning');
                if(warningSpan) {
                    warningSpan.onmouseenter = () => { conflictsForThisTag.forEach(ct => { const targetRow = document.querySelector(`.tag-row[data-tag-name="${CSS.escape(ct)}"]`); if (targetRow) targetRow.classList.add('glow-conflict'); }); };
                    warningSpan.onmouseleave = () => { conflictsForThisTag.forEach(ct => { const targetRow = document.querySelector(`.tag-row[data-tag-name="${CSS.escape(ct)}"]`); if (targetRow) targetRow.classList.remove('glow-conflict'); }); };
                }
            }

            if (similarsForThisTag.length > 0) {
                const simSpan = item.querySelector('.similar-warning');
                if(simSpan) {
                    simSpan.onmouseenter = () => { similarsForThisTag.forEach(ct => { const targetRow = document.querySelector(`.tag-row[data-tag-name="${CSS.escape(ct)}"]`); if (targetRow) targetRow.classList.add('glow-similar'); }); };
                    simSpan.onmouseleave = () => { similarsForThisTag.forEach(ct => { const targetRow = document.querySelector(`.tag-row[data-tag-name="${CSS.escape(ct)}"]`); if (targetRow) targetRow.classList.remove('glow-similar'); }); };
                }
            }

            const pinEl = item.querySelector('.tag-pin');
            if (pinEl) pinEl.onclick = (e) => { e.stopPropagation(); window.toggleMasterTagPin(tag); };

            const starEl = item.querySelector('.tag-star');
            starEl.onclick = async (e) => {
                e.stopPropagation();
                const currentlyFav = favTags.has(tag);
                if (currentlyFav) favTags.delete(tag); else favTags.add(tag);
                datasetConfig.favoriteTags = Array.from(favTags);
                if (typeof window.markDatasetEdited === 'function') window.markDatasetEdited();
                if (window.showOnlyFavoriteTags && currentlyFav) { item.style.display = 'none'; } else {
                    starEl.textContent = currentlyFav ? '☆' : '⭐'; starEl.style.color = currentlyFav ? '#444' : '#00ff99';
                    if (window.enableFavHighlight !== false && !window.showOnlyFavoriteTags) {
                        if (currentlyFav) item.classList.remove('glow-favorite'); else item.classList.add('glow-favorite');
                    }
                }
                if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
            };

            const presetBtn = item.querySelector('.tag-save-preset');
            if (presetBtn) {
                presetBtn.onclick = (e) => { e.stopPropagation(); if(typeof window.savePresetTag === 'function') { window.savePresetTag(tag); if(typeof window.showAlert === 'function') window.showAlert(`Tag "${tag}" saved to Presets!`, 'success'); } };
            }

            if (aliasInfo && typeof window.bindTagAliasRow === 'function') window.bindTagAliasRow(item, tag, aliasInfo);

            if (!isCustomNL) item.ondblclick = (e) => { e.stopPropagation(); window.addTagToSelected(tag, document.getElementById('master-add-pos') ? document.getElementById('master-add-pos').value : 'bottom'); };

            item.onclick = (e) => {
                if(e.target.classList.contains('tag-remove') || e.target.classList.contains('tag-star') || e.target.classList.contains('tag-save-preset') || e.target.classList.contains('tag-pin') || e.target.classList.contains('conflict-warning') || e.target.classList.contains('similar-warning') || e.target.classList.contains('tag-to-ghost') || e.target.classList.contains('tag-alias-info-icon') || e.target.classList.contains('tag-name-convertible')) {
                    if(e.target.classList.contains('tag-remove')) { e.stopPropagation(); window.globalRemoveTags([tag]); }
                    if(e.target.classList.contains('tag-to-ghost')) { e.stopPropagation(); window.globalConvertTagToGhost(tag); }
                    return;
                }

                if (e.shiftKey && masterSelectedTags.size > 0 && lastSelectedMasterTagIndex !== null) {
                    const start = Math.min(lastSelectedMasterTagIndex, index), end = Math.max(lastSelectedMasterTagIndex, index);
                    masterSelectedTags.clear(); for (let i = start; i <= end; i++) masterSelectedTags.add(sortedMasterTags[i]);
                } else if (e.ctrlKey || e.metaKey) {
                    if (masterSelectedTags.has(tag)) masterSelectedTags.delete(tag); else masterSelectedTags.add(tag);
                    lastSelectedMasterTagIndex = index;
                } else {
                    // plain click: drops EVERY selection, ghost ones included
                    if (!e.shiftKey) { masterSelectedGhostTags.clear(); lastSelectedGhostTagIndex = null; }   // Shift keeps the other kind selected
                    if (masterSelectedTags.has(tag) && masterSelectedTags.size === 1) { masterSelectedTags.clear(); }
                    else { masterSelectedTags.clear(); masterSelectedTags.add(tag); lastSelectedMasterTagIndex = index; }
                }

                window.renderMasterTagList();
                if (typeof window.applyFilters === 'function') window.applyFilters();
                if (typeof window.updateSelectionActions === 'function') window.updateSelectionActions();
                if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
            };
            container.appendChild(item);
        });
    }

    let pendingCounts = new Map();
    if(typeof imageFiles !== 'undefined') {
        imageFiles.forEach(img => {
            if (img.hidden) return;
            if (img.pendingAdd && img.pendingAdd.length) {
                img.pendingAdd.forEach(t => pendingCounts.set(t, (pendingCounts.get(t) || 0) + 1));
            }
        });
    }

    let sortedGhostTags = Array.from(pendingCounts.keys()).sort();

    if (window.showGhostTagsInList && sortedGhostTags.length > 0) {
        const label = document.createElement('div'); label.className = 'ghost-section-label'; label.textContent = '💡 Pending Suggestions';
        container.appendChild(label);

        sortedGhostTags.forEach((tag, gIndex) => {
            const isCustomNL = nlSet.has(tag);
            if (isCustomNL) return;

            const count = pendingCounts.get(tag);
            const item = document.createElement('div');
            item.className = 'master-tag-item ghost';
            if (masterSelectedGhostTags.has(tag)) item.classList.add('selected-master');
            item.innerHTML = `
                <div style="display:flex; align-items:center; overflow:hidden; flex:1;">
                    <span style="color:#00aa66; font-size:10px; font-weight:bold; min-width:22px; text-align:left; margin-right:8px; user-select:none;">${count}</span>
                    <span class="tag-name">${esc(tag)}</span>
                </div>
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span class="tag-ghost-accept" title="Accept globally">✓</span>
                    <span class="tag-ghost-reject" title="Reject globally" style="color: #ff4444; cursor: pointer; font-size: 1.2em; font-weight: bold;">&times;</span>
                </div>
            `;
            item.querySelector('.tag-ghost-accept').onclick = (e) => { e.stopPropagation(); window.acceptGhostTagGlobal(tag); };
            item.querySelector('.tag-ghost-reject').onclick = (e) => { e.stopPropagation(); window.rejectGhostTagGlobal(tag); };
            item.onclick = (e) => {
                if (e.target.classList.contains('tag-ghost-accept')) return;
                if (e.shiftKey && masterSelectedGhostTags.size > 0 && lastSelectedGhostTagIndex !== null) {
                    const start = Math.min(lastSelectedGhostTagIndex, gIndex), end = Math.max(lastSelectedGhostTagIndex, gIndex);
                    masterSelectedGhostTags.clear(); for (let i = start; i <= end; i++) masterSelectedGhostTags.add(sortedGhostTags[i]);
                } else if (e.ctrlKey || e.metaKey) {
                    if (masterSelectedGhostTags.has(tag)) masterSelectedGhostTags.delete(tag); else masterSelectedGhostTags.add(tag);
                    lastSelectedGhostTagIndex = gIndex;
                } else {
                    // plain click: drops EVERY selection, normal tags included
                    if (!e.shiftKey) { masterSelectedTags.clear(); lastSelectedMasterTagIndex = null; }   // Shift keeps the other kind selected
                    if (masterSelectedGhostTags.has(tag) && masterSelectedGhostTags.size === 1) { masterSelectedGhostTags.clear(); }
                    else { masterSelectedGhostTags.clear(); masterSelectedGhostTags.add(tag); lastSelectedGhostTagIndex = gIndex; }
                }
                window.renderMasterTagList();
                if (typeof window.applyFilters === 'function') window.applyFilters();
                if (typeof window.updateSelectionActions === 'function') window.updateSelectionActions();
            };
            container.appendChild(item);
        });
    }

    if (typeof window.updateSuggestFilterVisibility === 'function') window.updateSuggestFilterVisibility();
    if (window.masterSearchMode && typeof window.filterMasterTagsByName === 'function') window.filterMasterTagsByName(document.getElementById('master-add-input') ? document.getElementById('master-add-input').value : '');
}

window.acceptGhostTagGlobal = function(tag) {
    const affected = [];
    imageFiles.forEach(img => {
        if (img.hidden) return;
        if (img.pendingAdd && img.pendingAdd.includes(tag)) {
            img.pendingAdd = img.pendingAdd.filter(t => t !== tag);
            if (typeof pendingTagsStore !== 'undefined') {
                if (img.pendingAdd.length > 0) pendingTagsStore[img.baseName] = img.pendingAdd; else delete pendingTagsStore[img.baseName];
            }
            affected.push(img);
        }
    });
    window.TM.tags.add(affected, tag, 'bottom');
    // Também conta como mudança as imagens que já tinham a tag (só perderam a sugestão).
    if (typeof window.markDirty === 'function') window.markDirty(affected);
    if(typeof masterSelectedGhostTags !== 'undefined') masterSelectedGhostTags.delete(tag);

    window.TM.tags.refreshViews();
    if (typeof window.savePendingTagsStore === 'function') {
        const handle = window.currentImagesHandle || window.rootHandle;
        window.savePendingTagsStore(handle);
    }
    if(typeof window.showAlert === 'function') window.showAlert(`Tag "${tag}" accepted on ${affected.length} image(s).`, 'success');
}

window.applyFilters = function() {
    if (!window.currentImagesHandle && !window.rootHandle) return;
    imageFiles.forEach(img => {
        if (img.hidden) { if (img.element) img.element.style.display = 'none'; return; }
        let visible = true;
        const tags = _mlSplitTags(img.content);

        if (visible && window.imageNameFilter) {
            const nameLower = (img.name || '').toLowerCase();
            if (!nameLower.includes(window.imageNameFilter)) visible = false;
        }
        // 🌈 group filter (button next to "Filter images by name"): only the images of the chosen color group
        if (visible && window.cgFilterGroup && typeof window.tmImageGroup === 'function' && window.tmImageGroup(img) !== window.cgFilterGroup) visible = false;
        if (visible && window.pinnedMasterTag) {
            if (!tags.includes(window.pinnedMasterTag)) visible = false;
        }

        const totalSelected = masterSelectedTags.size + masterSelectedGhostTags.size;

        if (visible && totalSelected > 0) {
            const pending = img.pendingAdd || [];
            let matchCount = 0;
            for (let ft of masterSelectedTags) { if (tags.includes(ft)) matchCount++; }
            for (let gt of masterSelectedGhostTags) { if (pending.includes(gt)) matchCount++; }

            if (filterMode === 'AND' && matchCount !== totalSelected) visible = false;
            if (filterMode === 'OR' && matchCount === 0) visible = false;
            if (filterMode === 'XOR' && matchCount !== 1) visible = false;
            if (filterMode === 'NOT' && matchCount > 0) visible = false;
        }
        if(img.element) img.element.style.display = visible ? 'flex' : 'none';
    });

    // Imagens que saíram de vista também saem de selectedIndices.
    if (typeof window.pruneSelectionToVisible === 'function') window.pruneSelectionToVisible();
}

window.updateSelectionActions = function() {
    const bar = document.getElementById('master-selection-actions');
    const nSel = masterSelectedTags.size, gSel = masterSelectedGhostTags.size;
    if(bar) bar.style.display = (nSel > 0 || gSel > 0) ? 'flex' : 'none';
    // Ghost selection: Accept / Reject buttons; normal-tag buttons hide when only ghosts are selected
    const acc = document.getElementById('btn-master-accept-sel-ghosts');
    const rej = document.getElementById('btn-master-reject-sel-ghosts');
    if (acc) acc.style.display = gSel > 0 ? 'block' : 'none';
    if (rej) rej.style.display = gSel > 0 ? 'block' : 'none';
    if (bar) bar.querySelectorAll('.btn-add-all, .btn-replace, .btn-remove, .btn-nl-edit').forEach(b => {
        b.style.display = (nSel === 0 && gSel > 0) ? 'none' : '';
    });
}

window.acceptSelectedGhostsGlobal = function() {
    const tags = Array.from(masterSelectedGhostTags);
    if (!tags.length) return;
    masterSelectedGhostTags.clear();
    tags.forEach(t => window.acceptGhostTagGlobal(t));
    if (typeof window.updateSelectionActions === 'function') window.updateSelectionActions();
};

window.rejectSelectedGhostsGlobal = function() {
    const tags = Array.from(masterSelectedGhostTags);
    if (!tags.length) return;
    masterSelectedGhostTags.clear();
    tags.forEach(t => window.rejectGhostTagGlobal(t));
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (typeof window.updateSelectionActions === 'function') window.updateSelectionActions();
};

window.removeSelectedMasterTags = function() {
    if(masterSelectedTags.size === 0) return;
    if(confirm(`Remove ${masterSelectedTags.size} tags globally?`)) window.globalRemoveTags(Array.from(masterSelectedTags));
}

window.addSelectedMasterTagsTo = function(target) {
    if(masterSelectedTags.size === 0) return;
    const pos = document.getElementById('master-add-pos') ? document.getElementById('master-add-pos').value : 'bottom';
    const tagsToAdd = Array.from(masterSelectedTags);
    let targets = [];
    if (target === 'selected') {
        targets = window.TM.tags.selectedImages();
        if(targets.length === 0) { if(typeof window.showAlert === 'function') window.showAlert("No images selected.", "error"); return; }
    } else if (target === 'all') {
        targets = window.TM.tags.visibleImages();
    }
    window.TM.tags.add(targets, tagsToAdd, pos);
    window.TM.tags.refreshViews();
    if(typeof window.showAlert === 'function') window.showAlert(`Added ${tagsToAdd.length} tags to ${targets.length} image(s).`, "success");
}

window.globalRemoveTags = function(tagsToRemove) {
    if(!tagsToRemove || tagsToRemove.length === 0) return;
    const affected = window.TM.tags.remove(window.TM.tags.visibleImages(), tagsToRemove);

    tagsToRemove.forEach(t => {
        if(typeof masterTagSet !== 'undefined') masterTagSet.delete(t);
        if(typeof masterSelectedTags !== 'undefined') masterSelectedTags.delete(t);
    });

    if(typeof window.updateSelectionActions === 'function') window.updateSelectionActions();
    window.TM.tags.refreshViews();
    if(typeof window.showAlert === 'function') window.showAlert(`Removed tags from ${affected.length} image(s).`, 'success');
}

/* 💡 "Convert to Ghost globally": remove a tag do conteúdo salvo e a
   transforma numa sugestão-fantasma (pendingAdd) em cada imagem do
   dataset que a tinha. */
window.globalConvertTagToGhost = async function(tagToConvert) {
    if (!tagToConvert || window.checkIfNL(tagToConvert)) return;
    if (typeof imageFiles === 'undefined') return;

    let affectedCount = 0; const modifiedFiles = [];
    imageFiles.forEach(img => {
        if (img.hidden || !img.content) return;
        let tags = _mlSplitTags(img.content);
        if (!tags.includes(tagToConvert)) return;
        img.content = tags.filter(t => t !== tagToConvert).join(', ');

        img.pendingAdd = img.pendingAdd || [];
        if (!img.pendingAdd.includes(tagToConvert)) img.pendingAdd.push(tagToConvert);
        if (typeof pendingTagsStore !== 'undefined') pendingTagsStore[img.baseName] = img.pendingAdd;
        modifiedFiles.push(img); affectedCount++;
    });

    if (affectedCount === 0) {
        if (typeof window.showAlert === 'function') window.showAlert(`Tag "${tagToConvert}" not found as a regular tag in this dataset.`, 'warn');
        return;
    }

    if (typeof window.markDirty === 'function') window.markDirty(modifiedFiles);
    if (typeof masterSelectedTags !== 'undefined') masterSelectedTags.delete(tagToConvert);

    if (typeof window.updateTagsDatalist === 'function') window.updateTagsDatalist();
    if (typeof window.renderImageList === 'function') window.renderImageList();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (typeof window.updateSuggestFilterVisibility === 'function') window.updateSuggestFilterVisibility();

    const handle = window.currentImagesHandle || window.rootHandle;
    if (typeof window.savePendingTagsStore === 'function') await window.savePendingTagsStore(handle);
    if (typeof window.showAlert === 'function') window.showAlert(`Converted "${tagToConvert}" to ghost in ${affectedCount} image(s) (whole dataset).`, 'info');
};

window.rejectGhostTagActive = function(tag) {
    let modifiedFiles = [];
    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (img.pendingAdd && img.pendingAdd.includes(tag)) {
            img.pendingAdd = img.pendingAdd.filter(t => t !== tag);
            if (typeof pendingTagsStore !== 'undefined') {
                if (img.pendingAdd.length > 0) pendingTagsStore[img.baseName] = img.pendingAdd; else delete pendingTagsStore[img.baseName];
            }
            modifiedFiles.push(img);
        }
    });
    if (modifiedFiles.length > 0 && typeof window.markDirty === 'function') window.markDirty(modifiedFiles);
    if (typeof window.savePendingTagsStore === 'function') {
        const handle = window.currentImagesHandle || window.rootHandle;
        window.savePendingTagsStore(handle);
    }
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
};

window.rejectGhostTagGlobal = function(tag) {
    let count = 0; const affected = [];
    imageFiles.forEach(img => {
        if (img.hidden) return;
        if (img.pendingAdd && img.pendingAdd.includes(tag)) {
            img.pendingAdd = img.pendingAdd.filter(t => t !== tag);
            if (typeof pendingTagsStore !== 'undefined') {
                if (img.pendingAdd.length > 0) pendingTagsStore[img.baseName] = img.pendingAdd; else delete pendingTagsStore[img.baseName];
            }
            affected.push(img); count++;
        }
    });
    if (typeof window.markDirty === 'function') window.markDirty(affected);
    if (typeof masterSelectedGhostTags !== 'undefined') masterSelectedGhostTags.delete(tag);
    if (typeof window.renderImageList === 'function') window.renderImageList();
    window.renderMasterTagList();
    if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();

    if (typeof window.savePendingTagsStore === 'function') {
        const handle = window.currentImagesHandle || window.rootHandle;
        window.savePendingTagsStore(handle);
    }
    if(typeof window.showAlert === 'function') window.showAlert(`Rejected "${tag}" on ${count} image(s).`, 'info');
};
