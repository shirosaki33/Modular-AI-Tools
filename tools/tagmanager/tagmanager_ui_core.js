/* =========================================================================
   UI CORE & SYSTEM LOGIC
   Handles initialization, settings, resizers, file loading, modals.
========================================================================= */

// Folders created by the app itself — never listed as dataset subfolders
// and never scanned for images (batch tagger, recursive mode, etc.).
window.MAT_SYSTEM_DIRS = window.MAT_SYSTEM_DIRS || new Set(['_trash', '_archive', '_rename_cache']);
window.isSystemDirName = function(name) { return window.MAT_SYSTEM_DIRS.has(String(name || '')); };

function _escOpt(text) {
    return typeof window.escHTML === 'function' ? window.escHTML(text) : String(text);
}

window.initSystem = async function() {
    try {
        setupResizers();
        await window.loadSettings();
        await window.updateSelect();
    } catch (e) { console.error('initSystem failed:', e); }
};

window.toggleSearchMode = function(context) {
    if (context === 'active') {
        window.activeSearchMode = !window.activeSearchMode;
        document.getElementById('btn-active-search-toggle').classList.toggle('active', window.activeSearchMode);
        if(typeof window.filterActiveTagsByName === 'function') window.filterActiveTagsByName(window.activeSearchMode ? document.getElementById('active-add-input').value : '');
        window.saveSetting('search-mode-active', window.activeSearchMode);
    } else if (context === 'master') {
        window.masterSearchMode = !window.masterSearchMode;
        document.getElementById('btn-master-search-toggle').classList.toggle('active', window.masterSearchMode);
        if(typeof window.filterMasterTagsByName === 'function') window.filterMasterTagsByName(window.masterSearchMode ? document.getElementById('master-add-input').value : '');
        window.saveSetting('search-mode-master', window.masterSearchMode);
    } else if (context === 'preset') {
        window.presetSearchMode = !window.presetSearchMode;
        document.getElementById('btn-preset-search-toggle').classList.toggle('active', window.presetSearchMode);
        if(typeof window.filterPresetTagsByName === 'function') window.filterPresetTagsByName(window.presetSearchMode ? document.getElementById('preset-add-input').value : '');
        window.saveSetting('search-mode-preset', window.presetSearchMode);
    }
};

window.loadSettings = async function() {
    const lastEdited = await window.getSetting('toggle-last-edited', true);
    const unsavedAlert = await window.getSetting('toggle-unsaved-alert', true);
    const conflictWarn = await window.getSetting('toggle-conflict-warnings', true);
    const helpBtn = await window.getSetting('toggle-help-btn', true);
    const favHighlight = await window.getSetting('toggle-fav-highlight', true);
    const filterHighlight = await window.getSetting('toggle-filter-highlight', true);
    const ghostConvert = await window.getSetting('toggle-ghost-convert', true);

    const autoNl = await window.getSetting('toggle-auto-nl', true);
    const nlThreshold = await window.getSetting('nl-word-threshold', 6);
    window.enableAutoNl = autoNl;
    window.nlWordThreshold = nlThreshold;
    if (document.getElementById('toggle-auto-nl')) document.getElementById('toggle-auto-nl').checked = autoNl;
    if (document.getElementById('nl-word-threshold')) document.getElementById('nl-word-threshold').value = nlThreshold;

    const thumbSize = await window.getSetting('thumb-size', 70);
    const fontSize = await window.getSetting('font-size', 13);

    const colListWidth = await window.getSetting('col-list-width', '350px');
    const colToolsWidth = await window.getSetting('col-tools-width', '350px');
    const colPresetsWidth = await window.getSetting('col-presets-width', '250px');

    const searchModeActive = await window.getSetting('search-mode-active', true);
    const searchModeMaster = await window.getSetting('search-mode-master', true);
    const searchModePreset = await window.getSetting('search-mode-preset', true);
    const autocompleteActive = await window.getSetting('autocomplete-used-only-active', false);
    const autocompleteMaster = await window.getSetting('autocomplete-used-only-master', false);
    const autocompleteReplace = await window.getSetting('autocomplete-used-only-replace', false);

    // "Show Danbooru Counts" não é mais uma opção desligável — sempre ON.
    // Quando e621 também está habilitado, o contador mostrado já é o maior
    // entre as duas fontes (window.pickBestTagCount, tagmanager_e621_core.js).
    window.showDanbooruCounts = true;

    // e621 toggles now live only in the Danbooru panel popout
    // (tagmanager_danbooru_panel.js); the values are still read here so the
    // rest of the app knows the current state at startup.
    const e621Setting = await window.getSetting('toggle-e621', false);
    const e621SfwSetting = await window.getSetting('toggle-e621-sfw', false);
    window.showE621 = e621Setting;
    window.showE621Sfw = e621SfwSetting;
    if (document.getElementById('toggle-e621')) document.getElementById('toggle-e621').checked = e621Setting;
    if (document.getElementById('toggle-e621-sfw')) document.getElementById('toggle-e621-sfw').checked = e621SfwSetting;

    if (document.getElementById('toggle-last-edited')) document.getElementById('toggle-last-edited').checked = lastEdited;
    if (document.getElementById('toggle-unsaved-alert')) document.getElementById('toggle-unsaved-alert').checked = unsavedAlert;
    if (document.getElementById('toggle-conflict-warnings')) document.getElementById('toggle-conflict-warnings').checked = conflictWarn;
    if (document.getElementById('toggle-help-btn')) document.getElementById('toggle-help-btn').checked = helpBtn;
    if (document.getElementById('toggle-fav-highlight')) document.getElementById('toggle-fav-highlight').checked = favHighlight;
    if (document.getElementById('toggle-filter-highlight')) document.getElementById('toggle-filter-highlight').checked = filterHighlight;
    if (document.getElementById('toggle-ghost-convert')) document.getElementById('toggle-ghost-convert').checked = ghostConvert;

    if (document.getElementById('thumb-slider')) document.getElementById('thumb-slider').value = thumbSize;
    if (document.getElementById('font-slider')) document.getElementById('font-slider').value = fontSize;
    window.updateThumbSize(thumbSize, true);
    window.updateEditorFontSize(fontSize, true);

    const colList = document.getElementById('col-list');
    const colTools = document.getElementById('col-tools');
    const colPresets = document.getElementById('col-presets');
    if (colList) colList.style.width = colListWidth;
    if (colTools) colTools.style.width = colToolsWidth;
    if (colPresets) colPresets.style.width = colPresetsWidth;

    window.enableConflictWarnings = conflictWarn;
    window.toggleLastEdited(true);
    window.unsavedAlertEnabled = unsavedAlert;
    window.toggleHelpBtn(true);
    window.toggleFavHighlight(true);
    window.enableFilterHighlight = filterHighlight;
    window.enableGhostConvertIcon = ghostConvert;
    if (typeof window.updateUnsavedChangesUI === 'function') window.updateUnsavedChangesUI();

    window.activeSearchMode = searchModeActive;
    window.masterSearchMode = searchModeMaster;
    window.presetSearchMode = searchModePreset;
    if (document.getElementById('btn-active-search-toggle')) document.getElementById('btn-active-search-toggle').classList.toggle('active', searchModeActive);
    if (document.getElementById('btn-master-search-toggle')) document.getElementById('btn-master-search-toggle').classList.toggle('active', searchModeMaster);
    if (document.getElementById('btn-preset-search-toggle')) document.getElementById('btn-preset-search-toggle').classList.toggle('active', searchModePreset);

    if (window.autocompleteUsedOnly) {
        window.autocompleteUsedOnly.active = autocompleteActive;
        window.autocompleteUsedOnly.master = autocompleteMaster;
        window.autocompleteUsedOnly.replace = autocompleteReplace;
    }
    if (typeof window.applyAutocompleteButtonState === 'function') {
        window.applyAutocompleteButtonState('active');
        window.applyAutocompleteButtonState('master');
        window.applyAutocompleteButtonState('replace');
    }
};

window.bakeDynamicNLs = function() {
    if (typeof datasetConfig !== 'undefined' && typeof masterTagSet !== 'undefined' && typeof window.checkIfNL === 'function') {
        if (!datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};
        let changed = false;
        masterTagSet.forEach(tag => {
            if (window.checkIfNL(tag) && datasetConfig.manualNLRules[tag] === undefined) {
                datasetConfig.manualNLRules[tag] = 'nl';
                changed = true;
            }
        });
        if (changed && typeof window.markDatasetEdited === 'function') window.markDatasetEdited();
    }
};

window.toggleAutoNl = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-auto-nl');
    if (checkbox) {
        if (!checkbox.checked && window.enableAutoNl !== false) {
            window.bakeDynamicNLs();
        }
        window.enableAutoNl = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-auto-nl', checkbox.checked);
    }
    if (!skipSave) {
        if (typeof window.renderEditor === 'function') window.renderEditor();
        if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
        if (typeof window.applyFilters === 'function') window.applyFilters();
    }
};

window.updateNlWordThreshold = function(val, skipSave = false) {
    const num = parseInt(val);
    if (!isNaN(num) && num > 0) {
        if (num > (window.nlWordThreshold || 6)) {
            window.bakeDynamicNLs();
        }
        window.nlWordThreshold = num;
        if (!skipSave) window.saveSetting('nl-word-threshold', num);
        if (!skipSave) {
            if (typeof window.renderEditor === 'function') window.renderEditor();
            if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
            if (typeof window.applyFilters === 'function') window.applyFilters();
        }
    }
};


let _danbooruSyncActive = false;
window.syncDanbooruTags = async function(tags, force = false) {
    if (!window.showDanbooruCounts || _danbooruSyncActive) return;
    if (typeof window.dbFetchCountsBatch !== 'function') return;
    _danbooruSyncActive = true;
    try {
        const result = await window.dbFetchCountsBatch(tags, force);
        if (result && result.fetched === 0 && force && typeof window.showAlert === 'function') window.showAlert("All dataset tags are up to date in cache!", "info");
        if (typeof window.renderEditor === 'function') window.renderEditor();
        if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    } catch (e) {
        console.error('syncDanbooruTags failed:', e);
    } finally {
        // Always release the lock — before, any exception here blocked every
        // later sync (including the automatic one on folder load) until F5.
        _danbooruSyncActive = false;
    }
};

window.updateThumbSize = function(val, skipSave = false) {
    if (window._thumbSizeRAF) cancelAnimationFrame(window._thumbSizeRAF);
    window._thumbSizeRAF = requestAnimationFrame(() => {
        document.documentElement.style.setProperty('--thumb-size', val + 'px');
        window._thumbSizeRAF = null;
        // Miniatura maior que a gerada: refaz só as visíveis (com atraso, o slider dispara muito).
        clearTimeout(window._thumbRegenTimer);
        window._thumbRegenTimer = setTimeout(() => { if (typeof window.refreshImageThumbsForSize === 'function') window.refreshImageThumbsForSize(); }, 300);
    });
    if (!skipSave) window.saveSetting('thumb-size', val);
};

window.updateEditorFontSize = function(val, skipSave = false) {
    document.documentElement.style.setProperty('--editor-font-size', val + 'px');
    if (!skipSave) window.saveSetting('font-size', val);
};

function setupResizers() {
    let isDraggingLeft = false; let isDraggingRight = false; let isDraggingPresets = false; let rafPending = false;
    let startX = 0; let startWidthList = 0; let startWidthTools = 0; let startWidthPresets = 0;

    const resizerLeft = document.getElementById('resizer-left');
    const resizerRight = document.getElementById('resizer-right');
    const resizerPresets = document.getElementById('resizer-presets');

    const colList = document.getElementById('col-list');
    const colTools = document.getElementById('col-tools');
    const colPresets = document.getElementById('col-presets');

    if(resizerLeft) {
        resizerLeft.addEventListener('mousedown', (e) => {
            isDraggingLeft = true; startX = e.clientX; startWidthList = colList.getBoundingClientRect().width;
            document.body.classList.add('is-resizing');
        });
    }
    if(resizerRight) {
        resizerRight.addEventListener('mousedown', (e) => {
            isDraggingRight = true; startX = e.clientX; startWidthTools = colTools.getBoundingClientRect().width;
            document.body.classList.add('is-resizing');
        });
    }
    if(resizerPresets) {
        resizerPresets.addEventListener('mousedown', (e) => {
            isDraggingPresets = true; startX = e.clientX; startWidthPresets = colPresets.getBoundingClientRect().width;
            document.body.classList.add('is-resizing');
        });
    }

    document.addEventListener('mousemove', (e) => {
        if (!isDraggingLeft && !isDraggingRight && !isDraggingPresets) return;
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            const deltaX = e.clientX - startX;
            if (isDraggingLeft && colList) {
                let newWidth = startWidthList + deltaX;
                if (newWidth < 200) newWidth = 200;
                if (newWidth > window.innerWidth * 0.45) newWidth = window.innerWidth * 0.45;
                colList.style.width = newWidth + 'px';
            }
            if (isDraggingRight && colTools) {
                let newWidth = startWidthTools - deltaX;
                if (newWidth < 200) newWidth = 200;
                colTools.style.width = newWidth + 'px';
            }
            if (isDraggingPresets && colPresets && colTools) {
                let newWidth = startWidthPresets - deltaX;
                if (newWidth < 150) newWidth = 150;
                colPresets.style.width = newWidth + 'px';
            }
            rafPending = false;
        });
    });

    document.addEventListener('mouseup', () => {
        if (isDraggingLeft || isDraggingRight || isDraggingPresets) {
            if (colList && colList.style.width) window.saveSetting('col-list-width', colList.style.width);
            if (colTools && colTools.style.width) window.saveSetting('col-tools-width', colTools.style.width);
            if (colPresets && colPresets.style.width) window.saveSetting('col-presets-width', colPresets.style.width);
        }
        isDraggingLeft = false; isDraggingRight = false; isDraggingPresets = false;
        document.body.classList.remove('is-resizing');
    });
}

window.toggleSettings = () => document.getElementById('settings-dropdown').classList.toggle('open');

window.unsavedAlertEnabled = true;
window.toggleUnsavedAlert = (skipSave = false) => {
    const checkbox = document.getElementById('toggle-unsaved-alert');
    if (checkbox) {
        window.unsavedAlertEnabled = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-unsaved-alert', checkbox.checked);
    }
    if (typeof window.updateUnsavedChangesUI === 'function') window.updateUnsavedChangesUI();
};

window.markDirty = function(imgs) {
    const arr = Array.isArray(imgs) ? imgs : [imgs];
    let changed = false;
    arr.forEach(img => { if (img && !img.dirty) { img.dirty = true; changed = true; } });
    if (changed && typeof window.updateUnsavedChangesUI === 'function') window.updateUnsavedChangesUI();
};

window.markClean = function(imgs) {
    const arr = Array.isArray(imgs) ? imgs : [imgs];
    let changed = false;
    arr.forEach(img => { if (img && img.dirty) { img.dirty = false; changed = true; } });
    if (changed && typeof window.updateUnsavedChangesUI === 'function') window.updateUnsavedChangesUI();
};

window.updateUnsavedChangesUI = function() {
    if (!(window.TM && TM.notice)) return;
    const hasUnsaved = (typeof imageFiles !== 'undefined' ? imageFiles : []).some(img => img.dirty);
    if (!window.unsavedAlertEnabled || !hasUnsaved) {
        TM.notice.hide('unsaved-changes-alert');
        return;
    }
    TM.notice.show('unsaved-changes-alert', { theme: 'warn', order: 0, text: 'You have unsaved changes — remember to save' });
};

// Warn before closing/reloading the tab while there are unsaved captions
// (follows the same "Show Unsaved Changes Alert" setting).
window.addEventListener('beforeunload', (e) => {
    if (!window.unsavedAlertEnabled) return;
    if (!(typeof imageFiles !== 'undefined' ? imageFiles : []).some(img => img.dirty)) return;
    e.preventDefault();
    e.returnValue = '';
});

window.saveImageToDisk = async function(img) {
    if (!img || !img.parentDirHandle) {
        if (window.showAlert) window.showAlert(`❌ Could not save "${img && img.name ? img.name : 'file'}": no folder handle.`, 'error');
        return false;
    }
    try {
        if ((await img.parentDirHandle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
            const granted = await img.parentDirHandle.requestPermission({ mode: 'readwrite' });
            if (granted !== 'granted') {
                if (window.showAlert) window.showAlert(`❌ Write permission denied for "${img.name}".`, 'error');
                return false;
            }
        }
        const formatToUse = img.ext || 'txt';
        const fileName = formatToUse === 'json' ? img.baseName + '.json' : img.baseName + '.txt';
        // Disco sempre limpo: sem "NL:" nem "，" (ver NLCodec em tagmanager_caption_tag.js).
        const enc = window.NLCodec ? window.NLCodec.encode(img.content) : { text: img.content, map: [] };
        const contentToSave = formatToUse === 'json' ? JSON.stringify({ tags: enc.text }, null, 2) : enc.text;

        const fileHandle = await img.parentDirHandle.getFileHandle(fileName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(contentToSave);
        await writable.close();

        // only the dataset on screen: a background task may be saving images of another dataset
        if (img.parentDirHandle === window.currentImagesHandle && datasetConfig[img.baseName]) datasetConfig[img.baseName].type = 'tags';
        if (window.NLCodec) await window.NLCodec.persistMap(img, enc.map);
        window.markClean(img);
        return true;
    } catch (e) {
        if (window.showAlert) window.showAlert(`❌ Failed to save "${img.name}".`, 'error');
        return false;
    }
};

window.toggleActiveFormat = async function() {
    if (typeof selectedIndices === 'undefined' || selectedIndices.size === 0) return;
    const firstIdx = Array.from(selectedIndices)[0];
    const currentExt = (imageFiles[firstIdx] && imageFiles[firstIdx].ext) || 'txt';
    const newExt = currentExt === 'json' ? 'txt' : 'json';
    const changedImages = [];
    // Images with no caption file yet: nothing to convert, just choose the format the file will be created in
    const allNew = Array.from(selectedIndices).every(i => imageFiles[i] && !imageFiles[i].hasFile);
    if (allNew) {
        selectedIndices.forEach(idx => {
            const img = imageFiles[idx];
            if (!img) return;
            img.ext = newExt;
            datasetConfig[img.baseName] = datasetConfig[img.baseName] || {};
            datasetConfig[img.baseName].ext = newExt;
        });
        const hidden = document.getElementById('topbar-save-format'); if (hidden) hidden.value = newExt;
        window.markDatasetEdited();
        if (typeof window.refreshListStatus === 'function') window.refreshListStatus();
        if (typeof window.renderEditor === 'function') window.renderEditor();
        if (window.showAlert) window.showAlert(`New caption files will be created as .${newExt}.`, 'success');
        return;
    }

    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (!img || !img.hasFile) return;
        if (img.ext !== newExt) changedImages.push(img);
        img.ext = newExt;
        datasetConfig[img.baseName] = datasetConfig[img.baseName] || {};
        datasetConfig[img.baseName].ext = newExt;
    });

    if (changedImages.length > 0) window.markDirty(changedImages);
    window.markDatasetEdited();
    window.updateTagsDatalist();
    if (typeof window.refreshListStatus === 'function') window.refreshListStatus();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (window.showAlert) window.showAlert(`Converted ${changedImages.length} file(s) to .${newExt}.`, "success");
};

window.updateConvertFormatButton = function() {
    const btn = document.getElementById('btn-convert-format');
    if (!btn) return;
    if (typeof selectedIndices === 'undefined' || selectedIndices.size === 0 || typeof imageFiles === 'undefined') {
        btn.style.display = 'none'; return;
    }
    const sel = Array.from(selectedIndices).map(i => imageFiles[i]).filter(Boolean);
    const withFile = sel.filter(img => img.hasFile);
    if (sel.length === 0) { btn.style.display = 'none'; return; }

    if (withFile.length === 0) {
        // No caption file yet: the button shows the format the file will be CREATED in, click to switch it
        const cur = sel[0].ext === 'json' ? 'json' : 'txt';
        const other = cur === 'json' ? 'txt' : 'json';
        btn.textContent = `📄 New .${cur}`;
        btn.title = `${sel.length > 1 ? 'The caption files of the selected images' : 'The caption file of this image'} will be created as .${cur} — click to create ${sel.length > 1 ? 'them' : 'it'} as .${other} instead`;
        btn.style.display = 'inline-block';
        return;
    }
    const currentExt = withFile[0].ext || 'txt';
    const targetExt = currentExt === 'json' ? 'txt' : 'json';
    btn.textContent = withFile.length > 1 ? `🔄 All To .${targetExt}` : `🔄 To .${targetExt}`;
    btn.title = `Convert ${withFile.length} selected image(s) to .${targetExt}`;
    btn.style.display = 'inline-block';
};

window.enableFilterHighlight = true;
window.toggleFilterHighlight = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-filter-highlight');
    if (checkbox) {
        window.enableFilterHighlight = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-filter-highlight', checkbox.checked);
    }
    if (!skipSave && typeof window.renderEditor === 'function') window.renderEditor();
};


window.enableGhostConvertIcon = true;
window.toggleGhostConvert = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-ghost-convert');
    if (checkbox) {
        window.enableGhostConvertIcon = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-ghost-convert', checkbox.checked);
    }
    if (!skipSave) {
        if (typeof window.renderEditor === 'function') window.renderEditor();
        if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    }
};

window.enableFavHighlight = true;
window.toggleFavHighlight = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-fav-highlight');
    if (checkbox) {
        window.enableFavHighlight = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-fav-highlight', checkbox.checked);
    }
    if (!skipSave) {
        if (typeof window.renderEditor === 'function') window.renderEditor();
        if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    }
};

window.toggleHelpBtn = (skipSave = false) => {
    const isChecked = document.getElementById('toggle-help-btn').checked;
    document.getElementById('btn-help').style.display = isChecked ? 'inline-block' : 'none';
    if (!skipSave) window.saveSetting('toggle-help-btn', isChecked);
};

window.enableConflictWarnings = true;
window.toggleConflictWarnings = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-conflict-warnings');
    if (checkbox) {
        window.enableConflictWarnings = checkbox.checked;
        if (!skipSave) window.saveSetting('toggle-conflict-warnings', checkbox.checked);
    }
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.renderPresetTags === 'function') window.renderPresetTags();
};

window.toggleLastEdited = function(skipSave = false) {
    const checkbox = document.getElementById('toggle-last-edited');
    const display = document.getElementById('last-edited-display');
    if (checkbox && display) {
        display.style.display = checkbox.checked ? 'block' : 'none';
        if (!skipSave) window.saveSetting('toggle-last-edited', checkbox.checked);
    }
};

window.updateLastEditedUI = function() {
    const display = document.getElementById('last-edited-display');
    if (display) display.textContent = datasetConfig.lastEdited ? `Last edited: ${datasetConfig.lastEdited}` : "Last edited: Never";
};

// Gravação do _tagger_config.json com debounce (~1 s) — ver TM.scheduleDatasetConfigSave.
window.markDatasetEdited = function() {
    datasetConfig.lastEdited = new Date().toLocaleString();
    window.updateLastEditedUI();
    const handle = window.currentImagesHandle || window.rootHandle;
    if (!handle) return Promise.resolve();
    if (window.TM && typeof window.TM.scheduleDatasetConfigSave === 'function') return window.TM.scheduleDatasetConfigSave(handle, datasetConfig);
    return window.saveDatasetConfig(handle);
};

window.showHelp = () => document.getElementById('modal-help').classList.add('active');
window.closeModal = (id) => document.getElementById(id).classList.remove('active');

window.openModal = function(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('active');
    if (id === 'modal-image' && typeof window.resetImageZoom === 'function') window.resetImageZoom();
};

(function() {
    let scale = 1, tx = 0, ty = 0;
    let isPanning = false, panStartX = 0, panStartY = 0;
    const MIN_ZOOM = 1, MAX_ZOOM = 8;
    function applyTransform() {
        const img = document.getElementById('image-popout');
        const wrapper = document.getElementById('image-zoom-wrapper');
        const display = document.getElementById('zoom-level-display');
        if (img) img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
        if (display) display.textContent = Math.round(scale * 100) + '%';
        if (wrapper) wrapper.classList.toggle('zoomed', scale > 1);
    }
    window.resetImageZoom = function() { scale = 1; tx = 0; ty = 0; applyTransform(); };
    window.zoomImagePopout = function(delta) {
        scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale + delta));
        if (scale === MIN_ZOOM) { tx = 0; ty = 0; }
        applyTransform();
    };
    window.addEventListener('DOMContentLoaded', () => {
        const wrapper = document.getElementById('image-zoom-wrapper');
        const img = document.getElementById('image-popout');
        if (!wrapper || !img) return;
        wrapper.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.3 : -0.3;
            scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale + delta));
            if (scale === MIN_ZOOM) { tx = 0; ty = 0; }
            applyTransform();
        }, { passive: false });
        wrapper.addEventListener('mousedown', (e) => {
            if (scale <= MIN_ZOOM) return;
            isPanning = true; panStartX = e.clientX - tx; panStartY = e.clientY - ty;
            wrapper.classList.add('dragging');
        });
        document.addEventListener('mousemove', (e) => {
            if (!isPanning) return;
            tx = e.clientX - panStartX; ty = e.clientY - panStartY;
            applyTransform();
        });
        document.addEventListener('mouseup', () => { isPanning = false; wrapper.classList.remove('dragging'); });
        img.addEventListener('dblclick', (e) => { e.stopPropagation(); window.resetImageZoom(); });
    });
})();

document.addEventListener('click', (e) => {
    const dropdownSettings = document.getElementById('settings-dropdown');
    const btnSettings = document.getElementById('btn-settings');
    if (dropdownSettings && dropdownSettings.classList.contains('open') && !dropdownSettings.contains(e.target) && !btnSettings.contains(e.target)) dropdownSettings.classList.remove('open');
    const ddReplace = document.getElementById('replace-dropdown');
    if (ddReplace && ddReplace.classList.contains('open') && !ddReplace.contains(e.target) && !e.target.closest('.btn-replace')) ddReplace.classList.remove('open');
    const ddRename = document.getElementById('rename-dropdown');
    if (ddRename && ddRename.classList.contains('open') && !ddRename.contains(e.target) && !e.target.closest('.btn-save-local')) ddRename.classList.remove('open');
    const ddClone = document.getElementById('clone-dropdown');
    if (ddClone && ddClone.classList.contains('open') && !ddClone.contains(e.target) && !e.target.closest('.btn-save-local')) ddClone.classList.remove('open');
});

window.toggleMode = function() {
    document.getElementById('view-auto').classList.add('active');
    if(typeof window.checkBatchReadyState === "function") window.checkBatchReadyState();
};

window.updateBatchUI = function() {
    const modeSelect = document.getElementById('batch-mode-select');
    if (!modeSelect) return;
    const mode = modeSelect.value;
    document.getElementById('batch-tag-settings').style.display = 'none';
    document.getElementById('batch-vlm-settings').style.display = 'none';
    const ollamaBox = document.getElementById('batch-ollama-settings');
    if (ollamaBox) ollamaBox.style.display = 'none';
    if (mode === 'tags') document.getElementById('batch-tag-settings').style.display = 'block';
    else if (mode === 'nl-vlm') document.getElementById('batch-vlm-settings').style.display = 'block';
    else if (mode === 'ollama-vision') {
        if (ollamaBox) ollamaBox.style.display = 'block';
        // Escaneia o Ollama automaticamente ao entrar neste modo (silencioso se já tiver lista)
        if (typeof window.refreshOllamaModels === 'function') window.refreshOllamaModels(true);
    }
    if(typeof window.checkBatchReadyState === 'function') window.checkBatchReadyState();
}

window.updateSelect = async function() {
    const list = document.getElementById('dir-list');
    if (!list) return;
    list.innerHTML = '<option value="">Saved directories...</option>';
    const handles = await window.getHandles();
    handles.forEach(h => {
        const opt = document.createElement('option'); opt.value = h.name; opt.textContent = h.name; list.appendChild(opt);
    });
    if (window.tmDirMirror) await window.tmDirMirror.fillSelect(list, handles.map(h => h.name));   // lost by the browser: "↻ name (re-link)"
}

/* ⚙️ Clear saved directories: empties the list (browser + local/dirs_tagmanager.json). Datasets on disk are not touched. */
window.clearSavedDirectories = async function() {
    if (!confirm('Remove ALL saved directories from the list?\n\nYour datasets and files are not touched. You will need to add the folders again.')) return;
    let keys = [];
    try {
        const db = await window.initDB();
        keys = await new Promise(r => { const q = db.transaction(storeName, 'readonly').objectStore(storeName).getAllKeys(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); });
    } catch (e) {}
    if (window.tmDirMirror) await window.tmDirMirror.clearDirs(keys);
    else for (const k of keys) await window.deleteHandle(k);
    location.reload();
}

function _setSavedFolderButtons(isSaved) {
    document.getElementById('btn-save-folder').style.display = isSaved ? 'none' : 'inline-block';
    document.getElementById('btn-remove').style.display = isSaved ? 'inline-block' : 'none';
}

window.loadTemporaryFolder = async function() {
    try {
        // Dataset mode: the picker opens where the last dataset was picked
        const dh = await window.showDirectoryPicker(window.tmDatasetMode ? { id: 'tm-dataset', mode: 'readwrite' } : { mode: 'readwrite' });
        window.rootHandle = dh;
        // Match by the folder itself (isSameEntry), not by its name — two
        // different folders called "images" are two different entries.
        const savedKey = !window.tmDatasetMode && typeof window.findSavedHandleKey === 'function' ? await window.findSavedHandleKey(dh) : null;
        window.rootHandleKey = savedKey;
        document.getElementById('dir-list').value = savedKey || "";
        _setSavedFolderButtons(!!savedKey);
        document.getElementById('current-folder-display').textContent = `📂 ${dh.name}`;
        window.loadGallery(dh);
    } catch (e) { if (e.name !== 'AbortError') window.showAlert('Permission error.', 'error'); }
}

window.saveFolderToList = async function() {
    if (!window.rootHandle) return;
    let key = typeof window.findSavedHandleKey === 'function' ? await window.findSavedHandleKey(window.rootHandle) : null;
    if (!key) key = typeof window.uniqueHandleKey === 'function' ? await window.uniqueHandleKey(window.rootHandle) : window.rootHandle.name;
    await window.saveHandle(key, window.rootHandle);
    window.rootHandleKey = key;
    await window.updateSelect();
    document.getElementById('dir-list').value = key;
    _setSavedFolderButtons(true);
    window.showAlert(key === window.rootHandle.name ? 'Folder added to saved list!' : `Folder added to saved list as "${key}" (another saved folder has the same name).`, 'success');
}

window.removeDirectory = async function() {
    if (!window.rootHandle) return;
    let key = window.rootHandleKey;
    if (!key && typeof window.findSavedHandleKey === 'function') key = await window.findSavedHandleKey(window.rootHandle);
    await window.deleteHandle(key || window.rootHandle.name);
    window.rootHandleKey = null;
    await window.updateSelect();
    document.getElementById('dir-list').value = "";
    _setSavedFolderButtons(false);
    window.showAlert('Folder removed from saved list.', 'info');
}

window.loadSelectedDirectory = async function() {
    const name = document.getElementById('dir-list').value;
    if (!name) return;
    if (name.startsWith('relink:')) {                  // lost by the browser: pick the folder again under the same key
        const oldKey = name.slice(7);
        const dh = await window.tmDirMirror.relink(oldKey);
        if (!dh) { document.getElementById('dir-list').value = ''; return; }
        await window.saveHandle(oldKey, dh);
        await window.updateSelect();
        document.getElementById('dir-list').value = oldKey;
        window.rootHandle = dh;
        window.rootHandleKey = oldKey;
        _setSavedFolderButtons(true);
        document.getElementById('current-folder-display').textContent = `📂 ${dh.name}`;
        window.loadGallery(dh);
        return;
    }
    const handles = await window.getHandles();
    const h = handles.find(x => x.name === name)?.handle;
    if (h) {
        if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted') await h.requestPermission({ mode: 'readwrite' });
        window.rootHandle = h;
        window.rootHandleKey = name;
        _setSavedFolderButtons(true);
        document.getElementById('current-folder-display').textContent = `📂 ${h.name}`;
        window.loadGallery(h);
    }
}

window.refreshDataset = async function() {
    if (!window.currentImagesHandle && !window.rootHandle) return;
    const selectedBaseNames = Array.from(selectedIndices).map(i => imageFiles[i].baseName);
    // deepest folder level with a value (levels 1..10, see ⚙️ Folder depth)
    let deepest = 0;
    for (let n = 1; n <= window.TM_MAX_FOLDER_DEPTH; n++) {
        const sel = document.getElementById('sub-dir-' + n);
        if (sel && sel.style.display !== 'none' && sel.value) deepest = n;
    }

    try {
        if (deepest > 0) { await window.loadSubDir(deepest); }
        else if (window.rootHandle) { await window.loadGallery(window.rootHandle); }
    } catch (e) {
        console.error('refreshDataset failed:', e);
        if (window.showAlert) window.showAlert('Error updating list: ' + (e.message || e), 'error');
        if (typeof window.renderImageList === 'function') window.renderImageList();
        return;
    }

    selectedIndices.clear();
    imageFiles.forEach((img, i) => { if (selectedBaseNames.includes(img.baseName)) selectedIndices.add(i); });
    if(typeof window.updateListSelectionVisuals === 'function') window.updateListSelectionVisuals();
    if(selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
    window.showAlert(`Refreshed! ${imageFiles.length} images loaded.`);
};

/* Solta TUDO do dataset que está saindo: miniaturas, elementos da lista, o
   zoom aberto e as URLs das imagens. Sem isso a aba mantinha na RAM as imagens
   decodificadas do dataset anterior até fechar. */
function revokeImageFileUrls(files) {
    if (!files) return;
    const list = document.getElementById('image-list');
    if (list) list.textContent = '';
    const pop = document.getElementById('image-popout');
    if (pop) pop.removeAttribute('src');
    if (typeof window.releaseImageThumbs === 'function') window.releaseImageThumbs(files);
    files.forEach(img => {
        if (!img || !img.url) return;
        // a background task (⏳) still uses this image: its URL is freed when the task ends
        if (window.TM && window.TM.tasks && window.TM.tasks.holds(img)) { img._tmUrlOrphan = true; return; }
        try { URL.revokeObjectURL(img.url); } catch (e) {}
    });
}

/* ---------------------------------------------------------------------
   PROCESSAMENTO EM LOTE PARALELO (otimização de performance)
   window.processSingleImage não depende de ordem (imageFiles é
   reordenado por window.finishLoading logo depois), então roda em
   lotes paralelos de tamanho controlado.
--------------------------------------------------------------------- */
window.processImageEntriesBatched = async function(fileEntries, dirHandle, concurrency = 20, isStale = null) {
    let anyConfigNeedsSave = false;
    for (let i = 0; i < fileEntries.length; i += concurrency) {
        if (isStale && isStale()) break;      // another folder was chosen meanwhile
        const chunk = fileEntries.slice(i, i + concurrency);
        const results = await Promise.all(chunk.map(entry => window.processSingleImage(entry, dirHandle, false)));
        if (results.some(r => r)) anyConfigNeedsSave = true;
    }
    return anyConfigNeedsSave;
};

function _fillSubDirSelect(sel, names, headerHtml) {
    if (headerHtml !== undefined) sel.innerHTML = headerHtml;
    const frag = document.createDocumentFragment();
    names.sort((a, b) => a.localeCompare(b)).forEach(name => {
        const opt = document.createElement('option');
        opt.value = name; opt.textContent = name;
        frag.appendChild(opt);
    });
    sel.appendChild(frag);
}

/* ---------- CARREGAR PASTA (raiz ou subpasta nível 1..N) ----------
   (2026-11) Folder depth is a setting (⚙️ > 📂 Folders > Folder depth, 1–10, default 3):
   one dropdown per level, created on demand (#sub-dir-1 … #sub-dir-10).
   window.subHandles[n] = Map(name -> handle) of the folders listed in level n. */
window.TM_MAX_FOLDER_DEPTH = 10;
window.tmFolderDepth = window.tmFolderDepth || 3;
window.subHandles = window.subHandles || [];
(function initSubHandles() {
    for (let n = 1; n <= window.TM_MAX_FOLDER_DEPTH; n++) if (!window.subHandles[n]) window.subHandles[n] = new Map();
    // compat: the old names point at the same maps
    try { sub1Handles = window.subHandles[1]; sub2Handles = window.subHandles[2]; sub3Handles = window.subHandles[3]; } catch (e) {}
    window.sub1Handles = window.subHandles[1]; window.sub2Handles = window.subHandles[2]; window.sub3Handles = window.subHandles[3];
})();
function _subSelect(n, create) {
    let sel = document.getElementById('sub-dir-' + n);
    if (!sel && create) {
        const prev = _subSelect(n - 1, false) || document.getElementById('dir-list');
        sel = document.createElement('select');
        sel.id = 'sub-dir-' + n;
        sel.className = 'folder-select';
        sel.style.display = 'none';
        sel.title = `Folder level ${n}`;
        sel.innerHTML = '<option value="">-- Current Folder --</option>';
        prev.insertAdjacentElement('afterend', sel);
    }
    if (sel && !sel._tmBound) { sel._tmBound = true; sel.onchange = () => window.loadSubDir(n); }
    return sel;
}
// hides and clears every level deeper than n
function _clearLevelsFrom(n) {
    for (let k = n; k <= window.TM_MAX_FOLDER_DEPTH; k++) {
        window.subHandles[k].clear();
        const sel = _subSelect(k, false);
        if (sel) sel.style.display = 'none';
    }
}

/* Folder switching: the subfolder list shows up before the images (from the saved
   list, tagmanager_dir_cache.js) and a newer choice cancels the load in progress.
   Loads run one at a time, so two folders never mix in the image list. */
let _loadSeq = 0, _loadChain = Promise.resolve();
function _loadFolderLevel(targetHandle, level, onSubdirs) {
    const seq = ++_loadSeq;
    const isStale = () => seq !== _loadSeq;
    const depth = Math.max(1, Math.min(window.TM_MAX_FOLDER_DEPTH, window.tmFolderDepth || 3));
    const root = window.rootHandle;
    // names only, started right away: it waits neither for the load in progress nor for the config files
    let listed = false;
    if (onSubdirs && level < depth && window.tmDirCache)
        window.tmDirCache.get(root, targetHandle).then(m => { if (m && m.size && !listed && !isStale()) onSubdirs(m); }).catch(() => {});
    const listing = _listFolder(targetHandle).then(l => {
        listed = true;
        if (!isStale() && level < depth) {
            if (onSubdirs) onSubdirs(l.subdirs);
            if (window.tmDirCache) window.tmDirCache.set(root, targetHandle, l.subdirs);
        }
        return l;
    });
    listing.catch(() => {});              // reported by _readFolderLevel
    const run = _loadChain.then(async () => {
        if (!isStale()) await _readFolderLevel(targetHandle, level, listing, isStale);
    });
    _loadChain = run.catch(() => {});
    return run;
}

// One pass over the names of a folder (no file is opened).
async function _listFolder(dir) {
    const out = { files: [], psds: [], subdirs: new Map() };
    for await (const entry of dir.values()) {
        if (entry.kind === 'file' && entry.name.match(/\.(png|jpg|jpeg|webp)$/i)) out.files.push(entry);
        else if (entry.kind === 'file' && /\.(psd|psb|xcf)$/i.test(entry.name)) out.psds.push(entry);   // PSD / PSB / XCF Import (tagmanager_psd.js)
        else if (entry.kind === 'directory' && !window.isSystemDirName(entry.name)) out.subdirs.set(entry.name, entry);
    }
    return out;
}

async function _readFolderLevel(targetHandle, level, listing, isStale) {
    // Corpo protegido: em caso de erro, avisa e ainda chama finishLoading()
    // para a UI nunca ficar num estado travado/mudo.
    try {
        if (typeof window.saveAllImages === 'function') await window.saveAllImages(true);
        if (window.TM && typeof window.TM.flushDatasetConfig === 'function') await window.TM.flushDatasetConfig();
        window.currentImagesHandle = targetHandle;
        window._tmFolderLoading = true;   // saves done while loading are not "work" (see tagmanager_nav.js)

        await window.loadDatasetConfig(targetHandle);
        await window.loadPendingTagsStore(targetHandle);

        revokeImageFileUrls(imageFiles);
        imageFiles = []; masterTagSet.clear(); masterSelectedTags.clear(); activeSelectedTags.clear(); selectedIndices.clear();

        const { files: fileEntries, psds: psdEntries } = await listing;
        const configNeedsSave = await window.processImageEntriesBatched(fileEntries, targetHandle, 20, isStale);
        if (isStale()) { window._tmFolderLoading = false; return; }
        if (configNeedsSave) await window.saveDatasetConfig(targetHandle);
        if (window.TMPsd && typeof window.TMPsd.setFound === 'function') window.TMPsd.setFound(targetHandle, psdEntries);
    } catch (e) {
        console.error(`Loading folder (level ${level}) failed:`, e);
        if (window.showAlert) window.showAlert((level === 0 ? 'Error loading folder: ' : 'Error loading subfolder: ') + (e.message || e), 'error');
    }
    window._tmFolderLoading = false;
    window.finishLoading();
    if (typeof window.tmOnFolderLoaded === 'function') { try { window.tmOnFolderLoaded(targetHandle, level); } catch (e) {} }
}

function _showSubdirSelect(sel, handlesMap, subdirs, headerHtml) {
    handlesMap.clear();
    subdirs.forEach((h, name) => handlesMap.set(name, h));
    if (!sel) return;
    if (handlesMap.size > 0) {
        // may run twice (saved list, then disk): keep only the first option before refilling
        const header = headerHtml !== undefined ? headerHtml : (sel.options[0] ? sel.options[0].outerHTML : '');
        sel.style.display = 'inline-block';
        _fillSubDirSelect(sel, Array.from(handlesMap.keys()), header);
    } else sel.style.display = 'none';
}

window.loadGallery = async function(dirHandle) {
    // Salva o dataset anterior ANTES de trocar rootHandle (que alguns saves usam).
    try {
        if (typeof window.saveAllImages === 'function') await window.saveAllImages(true);
        if (window.TM && typeof window.TM.flushDatasetConfig === 'function') await window.TM.flushDatasetConfig();
    } catch (e) { console.warn('Saving before folder change failed:', e); }
    window.rootHandle = dirHandle;
    _clearLevelsFrom(1);

    document.getElementById('btn-refresh').style.display = 'inline-block';

    await _loadFolderLevel(dirHandle, 0, subdirs =>
        _showSubdirSelect(_subSelect(1, true), window.subHandles[1], subdirs, '<option value="">-- Root --</option>'));
};

// Level n dropdown changed: open that folder (empty value = the folder of level n-1).
window.loadSubDir = async function(n) {
    const sel = _subSelect(n, false);
    const val = sel ? sel.value : '';
    if (!val) {
        if (n <= 1) { await window.loadGallery(window.rootHandle); return; }
        await window.loadSubDir(n - 1);
        return;
    }
    _clearLevelsFrom(n + 1);
    const next = n + 1 <= window.TM_MAX_FOLDER_DEPTH ? _subSelect(n + 1, true) : null;
    if (next) next.innerHTML = `<option value="">-- [ ${_escOpt(val)} ] --</option>`;
    let target = window.subHandles[n].get(val);
    if (!target) {                        // chosen from the saved list, before the disk listing arrived
        const seq = ++_loadSeq;           // (also cancels the load in progress)
        try {
            target = n > 1 ? window.subHandles[n - 1].get(_subSelect(n - 1, false).value) : window.rootHandle;
            if (!target) throw new Error('parent folder not available');
            target = await target.getDirectoryHandle(val);
        } catch (e) {
            console.warn('Folder not found:', val, e);
            if (seq !== _loadSeq) return;
            if (window.showAlert) window.showAlert(`Folder "${val}" was not found on disk. Refreshing the list…`, 'warn');
            if (n <= 1) await window.loadGallery(window.rootHandle); else { sel.value = ''; await window.loadSubDir(n - 1); }
            return;
        }
        if (seq !== _loadSeq) return;     // another folder was chosen meanwhile
        window.subHandles[n].set(val, target);
    }
    await _loadFolderLevel(target, n, next ? (subdirs => _showSubdirSelect(next, window.subHandles[n + 1], subdirs)) : null);
};
window.loadSubDir1 = () => window.loadSubDir(1);
window.loadSubDir2 = () => window.loadSubDir(2);
window.loadSubDir3 = () => window.loadSubDir(3);

// Path of the folder open now, as the names chosen in each level (used by ⏪ Previous dataset).
window.tmCurrentFolderPath = function () {
    const out = [];
    for (let n = 1; n <= window.TM_MAX_FOLDER_DEPTH; n++) {
        const sel = document.getElementById('sub-dir-' + n);
        if (!sel || sel.style.display === 'none' || !sel.value) break;
        out.push(sel.value);
    }
    return out;
};
// Opens root + path (array of folder names, one per level). Stops at the first name that is missing.
window.tmOpenFolderPath = async function (root, path) {
    if (!root) return false;
    if (root !== window.rootHandle) {
        if ((await root.queryPermission({ mode: 'readwrite' })) !== 'granted') {
            if ((await root.requestPermission({ mode: 'readwrite' })) !== 'granted') return false;
        }
        const savedKey = typeof window.findSavedHandleKey === 'function' ? await window.findSavedHandleKey(root) : null;
        window.rootHandleKey = savedKey;
        const dl = document.getElementById('dir-list');
        if (dl) dl.value = savedKey || '';
        _setSavedFolderButtons(!!savedKey);
        const cfd = document.getElementById('current-folder-display');
        if (cfd) cfd.textContent = `📂 ${root.name}`;
    }
    window._tmSkipHistory = true;
    try {
        if (!path || !path.length) { await window.loadGallery(root); return true; }
        // Straight to the dataset: the folders on the way only have their NAMES listed (for the dropdowns);
        // images, captions and configs are read only in the last one.
        try {
            if (typeof window.saveAllImages === 'function') await window.saveAllImages(true);
            if (window.TM && typeof window.TM.flushDatasetConfig === 'function') await window.TM.flushDatasetConfig();
        } catch (e) { console.warn('Saving before folder change failed:', e); }
        window.rootHandle = root;
        _clearLevelsFrom(1);
        document.getElementById('btn-refresh').style.display = 'inline-block';
        const seq = ++_loadSeq, depth = Math.max(1, Math.min(window.TM_MAX_FOLDER_DEPTH, window.tmFolderDepth || 3));
        let dir = root, opened = 0;
        for (let i = 0; i < path.length && i < depth; i++) {
            let subdirs;
            try { subdirs = (await _listFolder(dir)).subdirs; }
            catch (e) { console.warn('Listing folder failed:', e); break; }
            if (seq !== _loadSeq) return true;             // another folder was chosen meanwhile
            const sel = _subSelect(i + 1, true);
            _showSubdirSelect(sel, window.subHandles[i + 1], subdirs, i ? `<option value="">-- [ ${_escOpt(path[i - 1])} ] --</option>` : '<option value="">-- Root --</option>');
            if (window.tmDirCache) window.tmDirCache.set(root, dir, subdirs);
            if (!subdirs.has(path[i])) break;
            sel.value = path[i];
            dir = subdirs.get(path[i]);
            opened = i + 1;
        }
        if (opened) await window.loadSubDir(opened);
        else await window.loadGallery(root);
        return opened > 0;
    } finally { window._tmSkipHistory = false; }
};

window.detectFormat = function(text) {
    if (!text) return 'tags';
    if (text.includes('\n')) return 'nl';
    if ((text.match(/\./g) || []).length > 0 && (text.match(/,/g) || []).length < (text.match(/\./g) || []).length * 2) return 'nl';
    if (!text.includes(',') && text.split(' ').length > 6) return 'nl';
    return 'tags';
}

// "1girl, solo, She stands in the rain, looking up." -> ['1girl', 'solo']
function _leadingTags(text) {
    const parts = text.split(',').map(p => p.trim());
    const at = parts.findIndex(p => {
        const words = p.split(/\s+/).length;
        return words >= 7 || (words >= 3 && /^[A-Z]/.test(p)) || /[.!?](\s|$)/.test(p);
    });
    return at > 0 ? parts.slice(0, at) : [];
}

window.processSingleImage = async function(entry, parentHandle, configNeedsSave) {
    const file = await entry.getFile();
    const baseName = entry.name.substring(0, entry.name.lastIndexOf('.'));
    let content = ""; let hasFile = false; let ext = "txt";

    try {
        const txtHandle = await parentHandle.getFileHandle(baseName + '.txt');
        content = await (await txtHandle.getFile()).text(); hasFile = true; ext = "txt";
    } catch(e) {}

    if(!hasFile) {
        try {
            const jsonHandle = await parentHandle.getFileHandle(baseName + '.json');
            const jsonObj = JSON.parse(await (await jsonHandle.getFile()).text());
            if(jsonObj.tags) content = jsonObj.tags; else if(jsonObj.caption) content = jsonObj.caption;
            hasFile = true; ext = "json";
        } catch(e) {}
    }

    const cfg = datasetConfig[baseName];
    if (cfg && cfg.ext) ext = cfg.ext;
    if (!datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};

    // NL: o disco é limpo; o mapa do config devolve as tags NL internas.
    // NL Manager: o disco é limpo; _nl_manager.json da pasta diz onde está cada NL.
    const legacyMarkers = !!(window.NLCodec && hasFile && window.NLCodec.hasLegacyMarkers(content));
    let nlRes = null;
    if (window.NLCodec && content) {
        nlRes = await window.NLCodec.decodeFor(parentHandle, baseName, content, cfg && cfg.nl);
        content = nlRes.text;
    }
    const nlResave = legacyMarkers || !!(nlRes && (nlRes.recovered.length || nlRes.fromLegacy));

    // Legado: arquivos do antigo "modo NL" (parágrafo inteiro) viram UMA tag NL.
    // Vírgulas viram "，" para não quebrar o split(',') do modo Tag.
    const legacyNL = !!content.trim() && (
        (cfg && cfg.type === 'nl') ||
        (!cfg && !content.includes('NL:') && window.detectFormat(content) === 'nl')
    );
    if (legacyNL) {
        const flat = content.replace(/\s*[\r\n]+\s*/g, ' ').trim();
        // Dataset mode: the config that says where the NL starts may be out of reach, so the tags before the first sentence stay tags
        const lead = window.tmDatasetMode ? _leadingTags(flat) : [];
        const nl = (lead.length ? flat.split(',').slice(lead.length).join(',') : flat).replace(/,/g, '，').trim();
        content = lead.concat(nl).join(', ');
        datasetConfig.manualNLRules[nl] = 'nl';
    }
    if (!cfg) configNeedsSave = true;

    const type = 'tags'; // modo NL por imagem foi removido: tudo é Tag
    datasetConfig[baseName] = datasetConfig[baseName] || {};
    datasetConfig[baseName].type = legacyNL ? 'nl' : 'tags'; // marcador legado até salvar
    datasetConfig[baseName].ext = ext;

    if (content.trim()) content.split(',').forEach(t => { if (t.trim()) masterTagSet.add(t.trim()); });

    const isHidden = window.hiddenImagesStore.has(baseName);
    imageFiles.push({ handle: entry, parentDirHandle: parentHandle, name: entry.name, baseName: baseName, url: URL.createObjectURL(file), content: content, type: type, hasFile: hasFile, ext: ext, pendingAdd: (pendingTagsStore[baseName] || []).slice(), hidden: isHidden, dirty: window.tmDatasetMode ? legacyMarkers : (legacyNL || nlResave), _nlResave: nlResave, _nlRecovered: nlRes ? nlRes.recovered.length : 0, _nlLost: nlRes ? nlRes.lost : [] });
    return configNeedsSave;
}

window.finishLoading = function() {
    imageFiles.sort((a, b) => {
        const cfgA = datasetConfig[a.baseName];
        const cfgB = datasetConfig[b.baseName];
        const orderA = cfgA && typeof cfgA.order === 'number' ? cfgA.order : null;
        const orderB = cfgB && typeof cfgB.order === 'number' ? cfgB.order : null;
        if (orderA !== null && orderB !== null) return orderA - orderB;
        return a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: 'base'});
    });

    document.getElementById('list-count').textContent = imageFiles.length;

    window.updateLastEditedUI();
    window.updateTagsDatalist();
    if(typeof window.updateUnhideButton === 'function') window.updateUnhideButton();
    if(typeof window.renderImageList === 'function') window.renderImageList();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.checkBatchReadyState === "function") window.checkBatchReadyState();
    if (typeof window.updateUnsavedChangesUI === 'function') window.updateUnsavedChangesUI();

    if (imageFiles.length > 0) {
        document.getElementById('btn-save-all').style.display = 'inline-block';
        document.getElementById('btn-save-active').style.display = 'inline-block';
        const activeFilter = document.getElementById('btn-active-tag-filter');
        if (activeFilter) activeFilter.style.display = 'inline-block';
        if(typeof window.handleListClick === 'function') window.handleListClick(0, false, false);
    } else {
        document.getElementById('btn-save-all').style.display = 'none';
        document.getElementById('btn-save-active').style.display = 'none';
        const activeFilter = document.getElementById('btn-active-tag-filter');
        if (activeFilter) activeFilter.style.display = 'none';
        if (typeof window.renderEditor === 'function') window.renderEditor();
    }

    if (window.showDanbooruCounts && masterTagSet.size > 0) window.syncDanbooruTags(Array.from(masterTagSet));
}

window.loadDatasetConfig = async function(dirHandle) {
    try {
        const configHandle = await dirHandle.getFileHandle('_tagger_config.json');
        const file = await configHandle.getFile();
        datasetConfig = JSON.parse(await file.text());
        if (!datasetConfig.manualNLRules) datasetConfig.manualNLRules = {};
    } catch(e) { datasetConfig = { manualNLRules: {} }; }
    window.updateLastEditedUI();
}

window.saveDatasetConfig = async function(dirHandle, cfg, files) {
    if (!dirHandle) return;
    try {
        // only created once the dataset has a tag (see TM.configWriteAllowed)
        if (window.TM && typeof window.TM.configWriteAllowed === 'function' && !(await window.TM.configWriteAllowed(dirHandle, files))) return;
        const configHandle = await dirHandle.getFileHandle('_tagger_config.json', { create: true });
        const writable = await configHandle.createWritable();
        const data = cfg || datasetConfig;   // cfg: config of another dataset (background task)
        await writable.write(JSON.stringify(data, null, 2));
        await writable.close();
    } catch(e) { console.warn('[Dataset config] could not be saved:', e); }
}

window.loadPendingTagsStore = async function(dirHandle) {
    try {
        const h = await dirHandle.getFileHandle('_pending_tags.json');
        const file = await h.getFile();
        pendingTagsStore = JSON.parse(await file.text());
    } catch(e) { pendingTagsStore = {}; }
}

window.savePendingTagsStore = async function(dirHandle, store) {
    if (!dirHandle) return;
    const ps = store || pendingTagsStore;   // store: pending suggestions of another dataset (background task)
    try {
        Object.keys(ps).forEach(k => {
            if (!ps[k] || ps[k].length === 0) delete ps[k];
        });
        if (Object.keys(ps).length === 0) {
            try { await dirHandle.removeEntry('_pending_tags.json'); } catch(e) {}
            return;
        }
        const h = await dirHandle.getFileHandle('_pending_tags.json', { create: true });
        const writable = await h.createWritable();
        await writable.write(JSON.stringify(ps, null, 2));
        await writable.close();
    } catch(e) {}
}

window.updateSelectedConfig = async function() {
    if (selectedIndices.size === 0) return;
    const newExt = document.getElementById('topbar-save-format').value;
    const changedImages = [];

    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (img.ext !== newExt) changedImages.push(img);
        img.ext = newExt;
        datasetConfig[img.baseName] = datasetConfig[img.baseName] || {};
        datasetConfig[img.baseName].ext = newExt;
    });

    if (changedImages.length > 0) window.markDirty(changedImages);
    window.markDatasetEdited();
    window.updateTagsDatalist();
    if(typeof window.refreshListStatus === 'function') window.refreshListStatus();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    window.showAlert("Configuration saved to catalog!", "success");
}

window.updateTagsDatalist = function() {
    const datalist = document.getElementById('all-tags-list');
    if(!datalist) return;
    datalist.innerHTML = '';
    const frag = document.createDocumentFragment();
    Array.from(masterTagSet).sort().forEach(tag => {
        const opt = document.createElement('option');
        opt.value = tag;
        frag.appendChild(opt);
    });
    datalist.appendChild(frag);
};

window.openReplaceTagModal = function(scope) {
    replaceScope = scope;
    const selectedSet = scope === 'active' ? activeSelectedTags : masterSelectedTags;
    if (selectedSet.size === 0) { window.showAlert("Select a tag first!", "warn"); return; }

    window._replaceOldTags = Array.from(selectedSet);

    document.getElementById('replace-scope').textContent = scope === 'active' ? 'Active Image' : 'All Dataset';
    document.getElementById('replace-old-tag').value = window._replaceOldTags.length > 1
        ? `${window._replaceOldTags.length} tags: ${window._replaceOldTags.join(', ')}`
        : window._replaceOldTags[0];
    document.getElementById('replace-new-tag').value = '';
    document.getElementById('replace-dropdown').classList.add('open');
    document.getElementById('replace-new-tag').focus();
}

window.confirmReplaceTag = async function() {
    const oldTags = (window._replaceOldTags && window._replaceOldTags.length)
        ? window._replaceOldTags
        : [document.getElementById('replace-old-tag').value.trim()].filter(t => t);
    const newTag = document.getElementById('replace-new-tag').value.trim();
    if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
    document.getElementById('replace-dropdown').classList.remove('open');

    if (!newTag || oldTags.length === 0) return;
    if (oldTags.length === 1 && oldTags[0] === newTag) return;

    const oldTagsSet = new Set(oldTags);
    let replacedCount = 0;
    let indicesToProcess = replaceScope === 'active' ? Array.from(selectedIndices) : imageFiles.map((_, i) => i);
    let modifiedFiles = [];

    for (const idx of indicesToProcess) {
        const img = imageFiles[idx];
        if (img.hidden) continue;
        if (img.content) {
            let tags = img.content.split(',').map(t => t.trim()).filter(t => t);
            const hasAny = tags.some(t => oldTagsSet.has(t));
            if (hasAny) {
                tags = tags.map(t => oldTagsSet.has(t) ? newTag : t);
                tags = [...new Set(tags)];
                img.content = tags.join(', ');
                img.hasFile = true;
                modifiedFiles.push(img);
                replacedCount++;
            }
        }
    }

    if (replacedCount === 0) {
        window.showAlert(`Tag(s) "${oldTags.join(', ')}" not found.`, "warn");
        return;
    }

    if (datasetConfig && datasetConfig.manualNLRules) {
        oldTags.forEach(oldTag => {
            if (datasetConfig.manualNLRules[oldTag] !== undefined) {
                datasetConfig.manualNLRules[newTag] = datasetConfig.manualNLRules[oldTag];
                delete datasetConfig.manualNLRules[oldTag];
            }
        });
    }

    window.markDirty(modifiedFiles);
    masterTagSet.clear();
    imageFiles.forEach(img => {
        if (img.content) img.content.split(',').forEach(t => { if(t.trim()) masterTagSet.add(t.trim()); });
    });
    window.updateTagsDatalist();

    if (replaceScope === 'active') { oldTags.forEach(t => activeSelectedTags.delete(t)); activeSelectedTags.add(newTag); }
    if (replaceScope === 'master') { oldTags.forEach(t => masterSelectedTags.delete(t)); masterSelectedTags.add(newTag); }

    const safeRender = (fn) => { try { if (typeof fn === 'function') fn(); } catch(e){} };
    safeRender(window.renderImageList); safeRender(window.renderMasterTagList); safeRender(window.renderEditor); safeRender(window.applyFilters);
    window.markDatasetEdited();
    window.showAlert(`Tag(s) replaced in ${replacedCount} image(s).`, "success");
}

window.setLogic = function(mode) {
    const btn = document.getElementById('btn-logic-' + mode);
    if (btn && btn.classList.contains('active')) {
        btn.classList.remove('active'); window.filterMode = 'NONE';
    } else {
        document.querySelectorAll('.logic-btn').forEach(b => b.classList.remove('active'));
        if(btn) btn.classList.add('active');
        window.filterMode = mode;
    }
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
};

window.applyTagNameFilterToDOM = function() {
    const container = document.getElementById('master-tag-list');
    if (!container) return;
    container.querySelectorAll('.master-tag-item').forEach(item => {
        if (item.classList.contains('pinned-master-tag-row')) { item.style.display = 'flex'; return; }
        const nameEl = item.querySelector('.tag-name');
        const text = (nameEl ? nameEl.textContent : item.textContent).toLowerCase();
        item.style.display = (!window.tagNameFilter || text.includes(window.tagNameFilter)) ? 'flex' : 'none';
    });
}
window.filterMasterTagsByName = function(val) {
    window.tagNameFilter = (val || '').trim().toLowerCase();
    window.applyTagNameFilterToDOM();
};

window.filterActiveTagsByName = function(val) {
    window.activeTagNameFilter = (val || '').trim().toLowerCase();
    const container = document.getElementById('tag-list-vertical');
    if (!container) return;
    // The name search also filters ghost suggestions (💡); their section label hides when none match
    let ghostVisible = 0;
    container.querySelectorAll('.tag-row').forEach(row => {
        const nameEl = row.querySelector('.tag-name');
        const text = (nameEl ? nameEl.textContent : row.textContent).toLowerCase();
        const show = !window.activeTagNameFilter || text.includes(window.activeTagNameFilter);
        row.style.display = show ? 'flex' : 'none';
        if (show && row.classList.contains('ghost')) ghostVisible++;
    });
    const ghostLabel = container.querySelector('.ghost-section-label');
    if (ghostLabel && container.querySelector('.tag-row.ghost')) ghostLabel.style.display = ghostVisible ? '' : 'none';
};

window.toggleSuggestFilterImg = function() {
    window.showGhostTagsInList = !window.showGhostTagsInList;
    masterSelectedTags.clear(); masterSelectedGhostTags.clear(); window.filterMode = 'NONE';
    document.querySelectorAll('.logic-btn').forEach(b => b.classList.remove('active'));
    if (typeof updateSelectionActions === 'function') updateSelectionActions();

    const btn = document.getElementById('btn-filter-suggest-img');
    if (btn) {
        btn.classList.toggle('active', window.showGhostTagsInList);
        if (window.showGhostTagsInList) { btn.style.color = '#00ff99'; btn.style.borderColor = '#00aa66'; }
        else { btn.style.color = ''; btn.style.borderColor = ''; }
    }
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.applyFilters === 'function') window.applyFilters();
};

window.updateSuggestFilterVisibility = function() {
    const btn = document.getElementById('btn-filter-suggest-img');
    const discardBtn = document.getElementById('btn-discard-suggestions');
    const anyPending = imageFiles.some(img => img.pendingAdd && img.pendingAdd.length > 0 && !img.hidden);
    if (btn) {
        if (!anyPending && window.showGhostTagsInList) {
            window.showGhostTagsInList = false; btn.classList.remove('active'); btn.style.color = ''; btn.style.borderColor = '';
        }
        btn.style.display = anyPending ? 'inline-flex' : 'none';
    }
    if (discardBtn) discardBtn.style.display = anyPending ? 'inline-flex' : 'none';
};

function _imgHasPendingAny(img) {
    return !!img && ((img.pendingAdd && img.pendingAdd.length > 0) || (img.pendingRemove && img.pendingRemove.length > 0));
}

// Descarta TUDO de uma vez: sugestões 💡 (positivas) e 🚫 (não detectadas pelo tagger).
window.discardActiveSuggestions = async function() {
    if (typeof selectedIndices === 'undefined' || selectedIndices.size === 0) return;
    if (!Array.from(selectedIndices).some(idx => _imgHasPendingAny(imageFiles[idx]))) return;
    if (!confirm("Discard ALL pending suggestions (new tags 💡 and not-detected tags 🚫) for the selected image(s)? This cannot be undone.")) return;

    selectedIndices.forEach(idx => {
        const img = imageFiles[idx];
        if (img) {
            img.pendingAdd = [];
            img.pendingRemove = [];
            if (typeof pendingTagsStore !== 'undefined') delete pendingTagsStore[img.baseName];
            if (window.pendingRemoveStore) delete window.pendingRemoveStore[img.baseName];
        }
    });

    const handle = window.currentImagesHandle || window.rootHandle;
    if (typeof window.savePendingTagsStore === 'function') await window.savePendingTagsStore(handle);
    if (typeof window.renderImageList === 'function') window.renderImageList();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.updateActiveSuggestVisibility === 'function') window.updateActiveSuggestVisibility();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    if (window.showAlert) window.showAlert("Pending suggestions discarded for the selected image(s).", "success");
};

window.discardAllSuggestions = async function() {
    if (!imageFiles.some(img => !img.hidden && _imgHasPendingAny(img))) return;
    if (!confirm("Discard ALL pending suggestions (new tags 💡 and not-detected tags 🚫)? This cannot be undone.")) return;

    imageFiles.forEach(img => { if (!img.hidden) { img.pendingAdd = []; img.pendingRemove = []; } });
    pendingTagsStore = {};
    window.pendingRemoveStore = {};
    imageFiles.forEach(img => {
        if (img.pendingAdd && img.pendingAdd.length > 0) pendingTagsStore[img.baseName] = img.pendingAdd;
        if (img.pendingRemove && img.pendingRemove.length > 0) window.pendingRemoveStore[img.baseName] = img.pendingRemove;
    });
    masterSelectedGhostTags.clear();
    if (window.masterSelectedPendingRemove) window.masterSelectedPendingRemove.clear();

    const handle = window.currentImagesHandle || window.rootHandle;
    if (typeof window.savePendingTagsStore === 'function') await window.savePendingTagsStore(handle);
    window.showGhostTagsInList = false;

    if (typeof window.renderImageList === 'function') window.renderImageList();
    if (typeof window.renderMasterTagList === 'function') window.renderMasterTagList();
    if (typeof selectedIndices !== 'undefined' && selectedIndices.size > 0 && typeof window.renderEditor === 'function') window.renderEditor();
    if (typeof window.applyFilters === 'function') window.applyFilters();
    window.showAlert("All pending suggestions discarded.", "success");
};

/* ---------------------------------------------------------------------
   GUARDA DE VISIBILIDADE DA SELEÇÃO
   window.pruneSelectionToVisible() tira da seleção qualquer imagem hidden
   ou com display:none no DOM. É chamada no final de window.applyFilters(),
   por onde todos os filtros passam.
--------------------------------------------------------------------- */
window.pruneSelectionToVisible = function() {
    if (typeof selectedIndices === 'undefined' || selectedIndices.size === 0) return false;
    let changed = false;
    Array.from(selectedIndices).forEach(idx => {
        const img = imageFiles[idx];
        const isVisible = img && !img.hidden && img.element && img.element.style.display !== 'none';
        if (!isVisible) { selectedIndices.delete(idx); changed = true; }
    });
    if (changed) {
        activeSelectedTags.clear();
        if (typeof window.updateListSelectionVisuals === 'function') window.updateListSelectionVisuals();
        if (typeof window.renderEditor === 'function') window.renderEditor();
    }
    return changed;
};
