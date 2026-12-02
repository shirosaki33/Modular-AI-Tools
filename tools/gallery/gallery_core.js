/* ================================================================
   GALLERY CORE
   PNG metadata extraction dispatcher, JSON sidecar save/batch update,
   directory loading & sorting & pagination, image open/close, and
   image zoom & pan. Loaded together with gallery_ui.js — see that
   file's header for why the split exists.
   ================================================================ */

/* ================================================================
   BLOCK 4 — PNG METADATA EXTRACTION  (dispatcher only)
   ================================================================ */

function extractTextFromBytes(buf) {
    // latin1 = 1 byte -> 1 char (igual ao loop antigo, mas sem concatenar byte a byte).
    const raw = new TextDecoder('latin1').decode(new Uint8Array(buf));
    const candidates = [];
    const jsonRe = /\{[\s\S]{10,}/g;
    let m;
    while ((m = jsonRe.exec(raw)) !== null) {
        const start = m.index;
        let depth = 0, inStr = false, esc = false;
        for (let i = start; i < raw.length && i < start + 2000000; i++) {
            const c = raw[i];
            if (esc) { esc = false; continue; }
            if (c === '\\') { esc = true; continue; }
            if (c === '"') { inStr = !inStr; continue; }
            if (inStr) continue;
            if (c === '{') depth++;
            else if (c === '}') {
                depth--;
                if (depth === 0) {
                    const candidate = raw.slice(start, i + 1);
                    if (candidate.includes('class_type') || candidate.includes('sui_image_params') ||
                        candidate.includes('v4_prompt') || candidate.includes('invokeai_metadata') ||
                        candidate.includes('base_model')) {
                        candidates.push(candidate);
                    }
                    break;
                }
            }
        }
        if (candidates.length) break;
    }

    const sdIdx = raw.indexOf('Steps:');
    if (sdIdx !== -1) {
        const win = raw.slice(Math.max(0, sdIdx - 5000), sdIdx + 2000).replace(/\0/g, '');
        candidates.push(win);
    }

    return candidates;
}

/* Each parser is optional and isolated: a missing script or a parser that
   throws on an odd file never stops the next one from trying. */
function _galleryTryParse(name, ...args) {
    const fn = window[name];
    if (typeof fn !== 'function') return null;
    try { return fn(...args) || null; }
    catch (e) { console.warn('[Gallery] ' + name + ' failed:', e); return null; }
}

const _isComfyGraph = j => !!(j && typeof j === 'object' && Object.values(j).some(n => n && n.class_type));

function _galleryParseText(text, json) {
    return _galleryTryParse('parseSwarmUI', text, json)
        || _galleryTryParse('parseInvokeAI', text, json)
        || _galleryTryParse('parseFooocus', text, json)
        || _galleryTryParse('parseNovelAI', text, json)
        || _galleryTryParse('parseStableDiffusion', text);
}

async function extractPNGMetadata(file) {
    const isPng = file.name.match(/\.png$/i);
    if (isPng) {
        if (typeof window.lerChunksPNG !== 'function') return null;
        const chunks = await window.lerChunksPNG(file);
        if (chunks.has('prompt')) {
            const promptStr = chunks.get('prompt');
            const parsed = _galleryTryParse('parseComfyNovelAI', promptStr) || _galleryTryParse('parseComfyJSON', promptStr);
            if (parsed) return parsed;
        }

        let textChunk = chunks.get('parameters') ?? '';
        if (!textChunk) {
            for (const [k, v] of chunks.entries()) {
                if (k === 'prompt' || k === 'workflow') continue;
                if (v.includes('Steps:')          ||
                    v.includes('"v4_prompt"')     ||
                    v.includes('invokeai_metadata') ||
                    v.includes('base_model')      ||
                    v.includes('sui_image_params') ||
                    (k === 'Comment' && v.includes('"uc"'))   // NovelAI V3 and older
                ) {
                    textChunk = v;
                    break;
                }
            }
        }

        if (textChunk) {
            let textChunkJson = null;
            try { textChunkJson = JSON.parse(textChunk); } catch {}
            // NovelAI keeps the real model name in a separate "Source" chunk (the Comment JSON has none)
            if (textChunkJson && typeof textChunkJson === 'object' && !textChunkJson.Source && chunks.get('Source') &&
                (textChunkJson.v4_prompt || textChunkJson.uc !== undefined)) textChunkJson.Source = String(chunks.get('Source'));
            const parsed = _galleryParseText(textChunk, textChunkJson);
            if (parsed) return parsed;
        }

        for (const [k, v] of chunks.entries()) {
            if (k === 'prompt' || k === 'workflow') continue;
            let j = null;
            try { j = JSON.parse(v); } catch {}
            if (_isComfyGraph(j)) {
                const parsed = _galleryTryParse('parseComfyJSON', v);
                if (parsed) return parsed;
            }
        }

        return null;
    }

    if (file.name.match(/\.(jpg|jpeg|webp)$/i)) {
        try {
            const buf = await file.arrayBuffer();
            const candidates = extractTextFromBytes(buf);
            for (const candidate of candidates) {
                let jsonObj = null;
                try { jsonObj = JSON.parse(candidate); } catch {}
                if (_isComfyGraph(jsonObj)) {
                    const parsed = _galleryTryParse('parseComfyNovelAI', jsonObj) || _galleryTryParse('parseComfyJSON', candidate);
                    if (parsed) return parsed;
                }
                const parsed = _galleryParseText(candidate, jsonObj);
                if (parsed) return parsed;
            }
        } catch (e) { console.warn('Non-PNG parser error:', e); }
    }

    return null;
}

/* ================================================================
   BLOCK 5 — JSON SIDECAR (save & batch update)
   ================================================================ */
async function saveSidecarFile() {
    if (!currentHandle) { alert('No directory loaded.'); return; }
    const fname = document.getElementById('file-name').value;
    if (!fname) { alert('No image selected.'); return; }

    const baseName = fname.substring(0, fname.lastIndexOf('.')) || fname;
    const sidecarName = baseName + '.json';
    // The per-image tag field was removed — tagging is now handled entirely by
    // the 🏷️ Tag button (Add/Remove). A regular "Save JSON" just keeps whatever
    // tag is already on record for this file instead of overwriting it.
    const savedTag = (typeof tagsPerFile !== 'undefined' && tagsPerFile.has(fname)) ? tagsPerFile.get(fname) : '';
    
    const lorasArray = Array.from(document.querySelectorAll('.lora-input')).map(inp => inp.value.trim()).filter(v => v !== '');
    const formattedLoras = lorasArray.join(', ');

    const notesArray = Array.from(document.querySelectorAll('.note-block')).map(block => {
        return {
            name: block.querySelector('.note-title-input').value,
            value: block.querySelector('.val-note-input').value
        };
    }).filter(n => n.value.trim() !== '');
    
    const dataObj = {
        file_name:  fname,
        positive:   document.getElementById('val-pos').value,
        negative:   document.getElementById('val-neg').value,
        tag:        savedTag,
        notes:      notesArray, 
        cfg:        document.getElementById('val-cfg').value,
        steps:      document.getElementById('val-steps').value,
        seed:       document.getElementById('val-seed').value,
        sampler:    document.getElementById('val-sampler').value,
        checkpoint: document.getElementById('val-ckpt').value,
        loras:      formattedLoras,
        size:       document.getElementById('val-size').value,
        voice_labels: (typeof ghVoiceLabelsFor === 'function') ? ghVoiceLabelsFor(fname) : undefined,   // voice sample titles / subtitles (omitted when empty)
        display_name: (typeof ghDisplayNameStored === 'function') ? ghDisplayNameStored(fname) : undefined   // name shown in the interface for merged images (the file on disk is renamed)
    };
    
    try {
        const fh = await currentHandle.getFileHandle(sidecarName, { create: true });
        const writable = await fh.createWritable(); await writable.write(JSON.stringify(dataObj, null, 2)); await writable.close();
        
        currentJsonFiles.add(sidecarName);
        if (typeof ghVoiceFlushLabels === 'function') await ghVoiceFlushLabels(fname);   // titles edited on other versions of the same merge group
        
        const btnSave = document.getElementById('btn-save');
        btnSave.textContent = 'Update JSON';
        btnSave.style.background = '#0d2a18';
        btnSave.style.borderColor = '#00aa66';
        btnSave.style.color = '#00ff99';
        
        updateGridCounters();
        
        showAlert(`✅ JSON File saved: ${sidecarName}`, 'success');
        if (typeof tagsPerFile !== 'undefined') {
            tagsPerFile.set(fname, savedTag);
            if (savedTag) allTags.add(savedTag);
            updateTagsDatalist();
        }
    } catch (e) { console.error(e); showAlert('❌ Error saving. Check directory permissions.', 'error'); }
}

/* Botão "Batch Update JSONs": o HTML chamava batchUpdateJSONs(), mas a função
   não existia em nenhum arquivo (o clique dava erro no console).
   Cria o JSON das imagens que não têm e, nas que têm, só PREENCHE campos
   vazios com os metadados da imagem — nunca apaga tag, notas ou o que o
   usuário editou. JSON inválido é deixado como está. */
async function batchUpdateJSONs() {
    if (!currentHandle) { showAlert('Load a folder first.', 'warn'); return; }
    if (!currentFiles.length) { showAlert('❌ No images in this folder.', 'warn'); return; }
    if (!confirm(`Create or update the JSON sidecar of ${currentFiles.length} image(s) in this folder?\n\nMissing JSONs are created from the image metadata. Existing JSONs only get their EMPTY fields filled — tags, notes and edited values are kept.`)) return;

    const FIELD_MAP = { positive: 'pos', negative: 'neg', cfg: 'cfg', steps: 'steps', seed: 'seed', sampler: 'sampler', checkpoint: 'ckpt', loras: 'loras', size: 'size' };
    let created = 0, updated = 0, unchanged = 0, invalid = 0, noMeta = 0;

    for (let i = 0; i < currentFiles.length; i++) {
        const fileItem = currentFiles[i];
        if (i % 10 === 0) showAlert(`Processing batch... ${i + 1} / ${currentFiles.length}`, 'info');
        const baseName = fileItem.name.substring(0, fileItem.name.lastIndexOf('.')) || fileItem.name;
        const sidecarName = baseName + '.json';

        const sc = (typeof readSidecarSafe === 'function') ? await readSidecarSafe(currentHandle, sidecarName) : { exists: false, ok: true, data: {} };
        if (!sc.ok) { invalid++; continue; }

        let meta = null;
        try { meta = await extractPNGMetadata(fileItem.file); } catch (e) {}
        if (meta && !meta.sampler && meta.scheduler) meta.sampler = meta.scheduler;
        if (meta && !meta.ckpt && meta.checkpoint) meta.ckpt = meta.checkpoint;

        const data = sc.data;
        let changed = !sc.exists;
        if (!sc.exists) {
            Object.assign(data, { file_name: fileItem.name, positive: '', negative: '', tag: '', notes: [], cfg: '', steps: '', seed: '', sampler: '', checkpoint: '', loras: '', size: '' });
        }
        if (data.file_name !== fileItem.name) { data.file_name = fileItem.name; changed = true; }
        if (meta) {
            Object.entries(FIELD_MAP).forEach(([jsonKey, metaKey]) => {
                const cur = data[jsonKey];
                const val = meta[metaKey];
                if ((cur === undefined || cur === null || String(cur).trim() === '') && val !== undefined && val !== null && String(val).trim() !== '') {
                    data[jsonKey] = String(val); changed = true;
                }
            });
            if ((!Array.isArray(data.notes) || data.notes.length === 0) && Array.isArray(meta.notes) && meta.notes.length) { data.notes = meta.notes; changed = true; }
        } else if (!sc.exists) {
            noMeta++;
        }

        if (!changed) { unchanged++; continue; }
        try {
            if (typeof writeSidecar === 'function') await writeSidecar(currentHandle, sidecarName, data);
            else {
                const fh = await currentHandle.getFileHandle(sidecarName, { create: true });
                const w = await fh.createWritable(); await w.write(JSON.stringify(data, null, 2)); await w.close();
                currentJsonFiles.add(sidecarName);
            }
            if (sc.exists) updated++; else created++;
        } catch (e) { console.error('Batch JSON failed for', sidecarName, e); }
    }

    updateGridCounters();
    const parts = [`${created} created`, `${updated} updated`, `${unchanged} already complete`];
    if (noMeta) parts.push(`${noMeta} without image metadata (empty JSON created)`);
    if (invalid) parts.push(`${invalid} invalid JSON(s) left untouched`);
    showAlert(`✅ Batch JSON: ${parts.join(' · ')}.`, invalid ? 'warn' : 'success');
}

/* ================================================================
   BLOCK 6 — DIRECTORY LOGIC & SORTING & GRID MODE (RECURSIVE CASCADING)
   ================================================================ */
const dbName    = 'GalleryDB';
const storeName = 'directories';
/* Local copy of the saved directories + their settings (local/dirs_holder.json): see tools/shared/dir_mirror.js */
const ghMirror = (window.DirMirror && !document.getElementById('tl-toast'))      // the Timeline page also loads this file: it has its own copy
    ? DirMirror.setup({ app: 'holder', db: dbName, store: storeName, localOnly: true }) : null;

// LEVEL CONTROL VARIABLES
let rootHandle    = null; 
let currentHandle = null; 
let sub1Handles   = new Map(); 
let sub2Handles   = new Map(); 

let currentFiles  = [];
let currentJsonFiles = new Set(); // Stores the JSON files read in the directory
let sortMode = 1; // 0 = Normal, 1 = A-Z, 2 = Z-A (defaults to alphabetical)
let currentPage = 1;
const PAGE_SIZE_OPTIONS = [25, 50, 75, 100];
let itemsPerPage = 50;

function initDB() { return new Promise((res, rej) => { const req = indexedDB.open(dbName, 1); req.onupgradeneeded = e => e.target.result.createObjectStore(storeName); req.onsuccess = e => res(e.target.result); req.onerror   = e => rej(e.target.error); }); }
async function saveHandle(n, h) { const db = await initDB(); return new Promise(r => { const tx = db.transaction(storeName, 'readwrite'); tx.objectStore(storeName).put(h, n); tx.oncomplete = r; }); }
async function getHandles() { const db = await initDB(); return new Promise(r => { const tx = db.transaction(storeName, 'readonly'); const store = tx.objectStore(storeName); const keysReq = store.getAllKeys(); const valsReq = store.getAll(); tx.oncomplete = () => { const result = []; for (let i = 0; i < keysReq.result.length; i++) { const name = keysReq.result[i]; if (!String(name).startsWith('path_') && !String(name).startsWith('autorename_') && !String(name).startsWith('galleryview_') && !String(name).startsWith('hiddentags_') && !String(name).startsWith('viewcounts_') && !String(name).startsWith('mergegroups_') && name !== SETTINGS_KEY) result.push({ name, handle: valsReq.result[i] }); } r(result); }; }); }
async function deleteHandle(n) { const db = await initDB(); return new Promise(r => { const tx = db.transaction(storeName, 'readwrite'); tx.objectStore(storeName).delete(n); tx.objectStore(storeName).delete('path_' + n); tx.objectStore(storeName).delete('autorename_' + n); tx.objectStore(storeName).delete('galleryview_' + n); tx.objectStore(storeName).delete('hiddentags_' + n); tx.objectStore(storeName).delete('viewcounts_' + n); tx.objectStore(storeName).delete('mergegroups_' + n); tx.oncomplete = r; }); }

/* ---------------------------------------------------------------
   PERSISTED APP SETTINGS (⚙️ menu checkboxes, sorting and grid size)
   Stored in the same IndexedDB, under a reserved key that doesn't
   show up in the directory list (excluded from getHandles above).
   --------------------------------------------------------------- */
const SETTINGS_KEY = '__app_settings__';

async function saveSettingsToDB() {
    try {
        const settings = {
            extraFields:    document.getElementById('toggle-extra-fields').checked,
            filenameField:  document.getElementById('toggle-filename-field').checked,
            pathField:      document.getElementById('toggle-path-field').checked,
            pathIcon:       document.getElementById('toggle-path-icon').checked,
            countField:     document.getElementById('toggle-count-field').checked,
            jsonCountField: document.getElementById('toggle-json-count-field').checked,
            randomButtonEnabled: document.getElementById('toggle-random-button').checked,
            dynamicPages:   ghDynamic,
            sortMode:       sortMode,
            itemsPerPage:   itemsPerPage,
            blockCollapse:  blockCollapsePrefs,
            gridThumbSize:  gridThumbSize,
            viewCountEnabled: viewCountEnabled,
            viewCountPaused:  viewCountPaused,
            viewCountWeeklyResetDay:   viewCountWeeklyResetDay,
            viewCountMonthlyMode:      viewCountMonthlyMode,
            viewCountMonthlyCustomDay: viewCountMonthlyCustomDay
        };
        const db = await initDB();
        await new Promise(r => {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(settings, SETTINGS_KEY);
            tx.oncomplete = r;
        });
    } catch (e) { console.error('Error saving settings:', e); }
}

async function loadSettingsFromDB() {
    try {
        const db = await initDB();
        const settings = await new Promise(r => {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get(SETTINGS_KEY);
            req.onsuccess = () => r(req.result);
            req.onerror = () => r(null);
        });
        if (!settings) return;

        document.getElementById('toggle-extra-fields').checked    = !!settings.extraFields;
        document.getElementById('toggle-filename-field').checked  = settings.filenameField  !== undefined ? !!settings.filenameField  : true;
        document.getElementById('toggle-path-field').checked      = settings.pathField      !== undefined ? !!settings.pathField      : true;
        document.getElementById('toggle-path-icon').checked       = !!settings.pathIcon;
        document.getElementById('toggle-count-field').checked     = settings.countField     !== undefined ? !!settings.countField     : true;
        document.getElementById('toggle-json-count-field').checked = !!settings.jsonCountField;
        document.getElementById('toggle-random-button').checked = settings.randomButtonEnabled !== undefined ? !!settings.randomButtonEnabled : true;
        ghDynamic = settings.dynamicPages !== undefined ? !!settings.dynamicPages : true;
        document.getElementById('toggle-dynamic-pages').checked = ghDynamic;

        if (settings.sortMode === 0 || settings.sortMode === 1 || settings.sortMode === 2) {
            sortMode = settings.sortMode;
            const btnSort = document.getElementById('btn-sort');
            if (btnSort) {
                if (sortMode === 0) btnSort.innerHTML = '🔀 Normal';
                else if (sortMode === 1) btnSort.innerHTML = '⬇️ A-Z';
                else if (sortMode === 2) btnSort.innerHTML = '⬆️ Z-A';
            }
        }
        if (PAGE_SIZE_OPTIONS.includes(settings.itemsPerPage)) {
            itemsPerPage = settings.itemsPerPage;
            const btnPageSize = document.getElementById('btn-page-size');
            if (btnPageSize) btnPageSize.textContent = itemsPerPage + ' grid';
        }
        if (settings.blockCollapse && typeof settings.blockCollapse === 'object') {
            blockCollapsePrefs = settings.blockCollapse;
        }
        if (typeof settings.gridThumbSize === 'number' && settings.gridThumbSize >= 100 && settings.gridThumbSize <= 400) {
            gridThumbSize = settings.gridThumbSize;
            const slider = document.getElementById('grid-thumb-slider');
            if (slider) slider.value = gridThumbSize;
            updateGridThumbSize(gridThumbSize, true);
        }

        if (typeof viewCountEnabled !== 'undefined') {
            viewCountEnabled = settings.viewCountEnabled !== undefined ? !!settings.viewCountEnabled : true;
            viewCountPaused  = !!settings.viewCountPaused;
            viewCountWeeklyResetDay   = (typeof settings.viewCountWeeklyResetDay === 'number') ? settings.viewCountWeeklyResetDay : 0;
            viewCountMonthlyMode      = settings.viewCountMonthlyMode || 'endofmonth';
            viewCountMonthlyCustomDay = (typeof settings.viewCountMonthlyCustomDay === 'number') ? settings.viewCountMonthlyCustomDay : 1;

            const enabledCheckbox = document.getElementById('toggle-viewcount-enabled');
            if (enabledCheckbox) enabledCheckbox.checked = viewCountEnabled;
            const weeklySel = document.getElementById('viewcount-weekly-day');
            if (weeklySel) weeklySel.value = String(viewCountWeeklyResetDay);
            const monthlySel = document.getElementById('viewcount-monthly-mode');
            if (monthlySel) monthlySel.value = viewCountMonthlyMode;
            const customDayInput = document.getElementById('viewcount-monthly-customday');
            if (customDayInput) customDayInput.value = viewCountMonthlyCustomDay;

            if (typeof updateViewCountPauseButtonUI === 'function') updateViewCountPauseButtonUI();
            if (typeof updateViewCountButtonsVisibility === 'function') updateViewCountButtonsVisibility();
            if (typeof updateViewCountSettingsUI === 'function') updateViewCountSettingsUI();
        }
    } catch (e) { console.error('Error loading settings:', e); }
}

window.onload = async () => {
    try {
        await updateSelect();
        const handles = await getHandles();
        if (handles.length > 0) {
            const h = handles[0].handle;
            if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') {
                document.getElementById('dir-list').value = handles[0].name;
                loadGallery(h);
            }
        }
    } catch (e) {}
};

async function updateSelect() {
    const list = document.getElementById('dir-list'); list.innerHTML = '<option value="">Select a directory...</option>';
    const handles = await getHandles(); handles.forEach(h => { const opt = document.createElement('option'); opt.value = h.name; opt.textContent = h.name; list.appendChild(opt); });
    if (ghMirror) await ghMirror.fillSelect(list, handles.map(h => h.name));      // directories the browser lost: "↻ name (re-link)"
}

async function addDirectory() { 
    try { 
        const dh = await window.showDirectoryPicker({ mode: 'readwrite' }); 
        // A saved directory with the same name that is ANOTHER folder (or a lost one): replace it and drop its path label.
        const old = (await getHandles()).find(x => x.name === dh.name)?.handle;
        if (old && !(await ghSameFolder(old, dh))) await deleteHandle('path_' + dh.name);
        await saveHandle(dh.name, dh); 
        await updateSelect(); 
        document.getElementById('dir-list').value = dh.name; 
        loadGallery(dh); 
    } catch (e) { if (e.name !== 'AbortError') alert('Permission error.'); } 
}

async function removeDirectory() { 
    if (!rootHandle) return; 
    await deleteHandle(rootHandle.name); 
    
    rootHandle = null; 
    currentHandle = null; 
    currentJsonFiles.clear();

    if (typeof activeGalleryTag !== 'undefined') activeGalleryTag = null;
    if (typeof hiddenGalleryTags !== 'undefined') hiddenGalleryTags.clear();
    if (typeof galleryViewMode !== 'undefined') galleryViewMode = 'solto';
    if (typeof updateViewModeButtonUI === 'function') updateViewModeButtonUI();
    if (typeof renderGallerySidebar === 'function') renderGallerySidebar();
    if (typeof viewCountsData !== 'undefined') viewCountsData = { weekKey: '', counts: {} };
    if (typeof updateViewCountButtonsVisibility === 'function') updateViewCountButtonsVisibility();

    if (typeof ghVoiceClear === 'function') ghVoiceClear();
    if (typeof mergeGroups !== 'undefined') mergeGroups.clear();
    if (typeof memberToPrimary !== 'undefined') memberToPrimary.clear();
    if (typeof groupActiveIndex !== 'undefined') groupActiveIndex.clear();
    if (typeof isMergeMode !== 'undefined') isMergeMode = false;
    if (typeof ghClearSel === 'function') ghClearSel();
    document.getElementById('merge-dropdown')?.classList.remove('open');

    document.getElementById('btn-remove').style.display = 'none'; 
    document.getElementById('btn-path-label').style.display = 'none'; 
    document.getElementById('path-display').textContent = '';
    document.getElementById('btn-autorename').style.display = 'none';
    document.getElementById('autorename-dropdown').classList.remove('open');
    document.getElementById('btn-batch-json').style.display = 'none'; 
    document.getElementById('btn-batch-tag').style.display = 'none'; 
    document.getElementById('btn-merge').style.display = 'none';
    document.getElementById('btn-rename-top').style.display = 'none'; 
    document.getElementById('filter-tag').style.display = 'none'; 
    document.getElementById('btn-refresh').style.display = 'none'; 
    document.getElementById('sub-dir-1').style.display = 'none';
    document.getElementById('sub-dir-2').style.display = 'none';
    
    document.getElementById('grid-view').innerHTML = ''; 
    updateGridCounters();
    backToGrid(); 
    await updateSelect(); 
}

/* ⚙️ Clear saved directories: empties the list (browser + local/dirs_holder.json). Files on disk are not touched. */
/* true when the saved handle points to the same folder on disk (a stale or lost handle counts as different) */
async function ghSameFolder(a, b) { if (!a || !b) return false; try { return await a.isSameEntry(b); } catch (e) { return false; } }

async function ghClearSavedDirectories() {
    if (!confirm('Remove ALL saved directories from the list?\n\nYour images and files are not touched. You will need to add the folders again.')) return;
    const keys = (await getHandles()).map(h => h.name);
    if (ghMirror) await ghMirror.clearDirs(keys);
    else for (const k of keys) await deleteHandle(k);
    location.reload();
}

async function loadSelectedDirectory() {
    const name = document.getElementById('dir-list').value; if (!name) return;
    if (name.startsWith('relink:')) {                                  // lost by the browser: pick the folder again, everything saved for it comes back
        const oldKey = name.slice(7);
        const dh = await ghMirror.relink(oldKey);
        if (!dh) { document.getElementById('dir-list').value = ''; return; }
        await saveHandle(oldKey, dh);                                  // same key as before: its path label, auto-rename... come back
        await updateSelect();
        document.getElementById('dir-list').value = oldKey;
        loadGallery(dh);
        return;
    }
    const handles = await getHandles();
    const h = handles.find(x => x.name === name)?.handle;
    if (h) { 
        if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted') await h.requestPermission({ mode: 'readwrite' }); 
        loadGallery(h); 
    }
}

/* Opções de subpasta: nomes de pasta entram como texto (não HTML) e sem
   innerHTML += em loop (que reconstruía o <select> inteiro a cada nome). */
function _fillFolderOptions(sel, names) {
    const frag = document.createDocumentFragment();
    names.sort((a, b) => a.localeCompare(b)).forEach(name => {
        const opt = document.createElement('option');
        opt.value = name; opt.textContent = name;
        frag.appendChild(opt);
    });
    sel.appendChild(frag);
}
function _setHeaderOption(sel, text) {
    sel.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = text;
    sel.appendChild(opt);
}

/* As URLs de miniatura (createObjectURL) da pasta anterior nunca eram
   liberadas — a cada troca de pasta a memória só crescia. */
function _resetCurrentFiles() {
    // Miniaturas leves (tools/shared/thumb_loader.js) da pasta anterior também saem da RAM.
    if (window.ThumbLoader) window.ThumbLoader.clear();
    const main = document.getElementById('main-image');
    if (main) main.removeAttribute('src');
    currentFiles.forEach(f => { try { URL.revokeObjectURL(f.url); } catch (e) {} });
    currentFiles = [];
    const strip = document.getElementById('thumbnail-strip');
    if (strip) strip.innerHTML = '';
}

/* ---------------------------------------------------------------
   PER-FOLDER SCROLL POSITION
   Each folder (root / subfolder / inner folder) remembers where you were in the grid
   (first visible image + offset). Switching to another folder and coming back — or
   refreshing — returns to that spot instead of jumping to the top. Kept in localStorage.
   --------------------------------------------------------------- */
const GH_POS_STORE = 'gh_folder_scroll_pos_v1';
let ghPosKey = null;          // key of the folder currently shown (null while loading = nothing is saved)
let ghPosTimer = null;
let ghPosMap = null;

function ghPosLoad() {
    if (ghPosMap) return ghPosMap;
    try { ghPosMap = JSON.parse(localStorage.getItem(GH_POS_STORE) || '{}') || {}; } catch (e) { ghPosMap = {}; }
    return ghPosMap;
}
function ghPosPersist() {
    try {
        const keys = Object.keys(ghPosMap || {});
        if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(k => delete ghPosMap[k]);   // oldest entries go first
        localStorage.setItem(GH_POS_STORE, JSON.stringify(ghPosMap));
    } catch (e) {}
}
function ghCurrentFolderKey() {
    const s1 = document.getElementById('sub-dir-1'), s2 = document.getElementById('sub-dir-2');
    return [rootHandle ? rootHandle.name : '', s1 && s1.style.display !== 'none' ? s1.value : '', s2 && s2.style.display !== 'none' ? s2.value : ''].join('|');
}
function ghSavePos() {
    if (!ghPosKey) return;
    const grid = document.getElementById('grid-view');
    if (!grid || grid.style.display === 'none') return;      // detail view open: keep the last saved spot
    const a = ghFirstVisibleCard(grid);
    const map = ghPosLoad();
    if (!a || grid.scrollTop < 2) { delete map[ghPosKey]; }   // at the very top: nothing to restore
    else {
        const nameEl = ghList[Number(a.dataset.i)];
        if (!nameEl) return;
        delete map[ghPosKey];                                  // re-insert so the most recently used folders stay last
        map[ghPosKey] = { name: nameEl.name, off: Math.round(grid.getBoundingClientRect().top - a.getBoundingClientRect().top) };
    }
    ghPosPersist();
}
function ghBeginLoad() { ghSavePos(); ghPosKey = null; }      // called first thing when a folder starts loading
function ghRestorePos() {
    const key = ghCurrentFolderKey();
    const saved = ghPosLoad()[key];
    const grid = document.getElementById('grid-view');
    if (saved && grid && ghList.length) {
        const idx = ghList.findIndex(f => f.name === saved.name);
        if (idx >= 0) {
            currentPage = Math.floor(idx / itemsPerPage) + 1;
            renderGrid();
            const card = grid.querySelector('.grid-item-wrapper[data-i="' + idx + '"]');
            if (card) grid.scrollTop += card.getBoundingClientRect().top - grid.getBoundingClientRect().top + (saved.off || 0);
        }
    }
    ghPosKey = key;
}
document.addEventListener('DOMContentLoaded', () => {
    const g = document.getElementById('grid-view');
    if (g) g.addEventListener('scroll', () => { clearTimeout(ghPosTimer); ghPosTimer = setTimeout(ghSavePos, 150); }, { passive: true });
});

// --- LOAD LEVEL 1 (ROOT) ---
async function loadGallery(dirHandle) {
    ghBeginLoad();
    currentPage = 1;
    rootHandle = dirHandle; 
    currentHandle = dirHandle; 
    _resetCurrentFiles();
    currentJsonFiles.clear();
    
    document.getElementById('btn-remove').style.display = 'inline-block';
    if (document.getElementById('toggle-path-icon').checked) {
        document.getElementById('btn-path-label').style.display = 'inline-block';
    }
    if (typeof loadSavedPathDisplay === 'function') loadSavedPathDisplay(dirHandle);
    document.getElementById('btn-autorename').style.display = 'inline-block';
    document.getElementById('btn-batch-json').style.display = 'inline-block';
    document.getElementById('btn-batch-tag').style.display = 'inline-block';
    document.getElementById('btn-merge').style.display = 'inline-block';
    document.getElementById('btn-rename-top').style.display = 'inline-block';
    document.getElementById('btn-refresh').style.display = 'inline-block';
    document.getElementById('filter-tag').style.display = 'inline-block'; 
    document.getElementById('filter-tag').value = ''; 
    
    const sel1 = document.getElementById('sub-dir-1');
    const sel2 = document.getElementById('sub-dir-2');
    sel1.style.display = 'none';
    sel2.style.display = 'none';
    sub1Handles.clear();
    
    for await (const entry of dirHandle.values()) {
        if (entry.kind === 'file') {
            if (entry.name.match(/\.(png|jpg|jpeg|webp)$/i)) {
                const file = await entry.getFile();
                const url  = URL.createObjectURL(file);
                currentFiles.push({ name: entry.name, url, file });
            } else if (entry.name.match(/\.json$/i)) {
                currentJsonFiles.add(entry.name);
            }
        } else if (entry.kind === 'directory') {
            sub1Handles.set(entry.name, entry);
        }
    }
    
    if (sub1Handles.size > 0) {
        sel1.style.display = 'inline-block';
        _setHeaderOption(sel1, '-- Root --');
        _fillFolderOptions(sel1, Array.from(sub1Handles.keys()));
    }

    // Índices da pasta ANTES do auto-rename: assim o rename atualiza tags, grupos e
    // contagens desta pasta (antes atualizava os da pasta anterior, ainda em memória).
    if (typeof loadTagsIndex === 'function') await loadTagsIndex(currentHandle);
    if (typeof loadMergeGroupsIndex === 'function') await loadMergeGroupsIndex(currentHandle);
    if (typeof loadViewCountsIndex === 'function') await loadViewCountsIndex(currentHandle);
    if (typeof loadVoiceIndex === 'function') await loadVoiceIndex(currentHandle);
    if (typeof syncAllMergeFileNames === 'function') await syncAllMergeFileNames();   // old merges get the shared names too
    if (typeof autoRenameNewFiles === 'function') await autoRenameNewFiles(currentHandle);
    if (typeof updateViewCountButtonsVisibility === 'function') updateViewCountButtonsVisibility();
    renderGrid(); backToGrid(); ghRestorePos();
}

// --- LOAD LEVEL 2 (IMMEDIATE SUBFOLDERS) ---
window.loadSubDir1 = async function() {
    ghBeginLoad();
    currentPage = 1;
    const val = document.getElementById('sub-dir-1').value;
    const sel2 = document.getElementById('sub-dir-2');

    if (!val) {
        await loadGallery(rootHandle);
        return;
    }

    currentHandle = sub1Handles.get(val);
    sub2Handles.clear();
    sel2.style.display = 'none';
    _setHeaderOption(sel2, `-- [ ${val} ] --`);

    showAlert('Reading subfolders... please wait.', 'info');
    _resetCurrentFiles();
    currentJsonFiles.clear();
    
    await scanFlattened(currentHandle, "", true, 0);

    if (sub2Handles.size > 0) {
        sel2.style.display = 'inline-block';
        _fillFolderOptions(sel2, Array.from(sub2Handles.keys()));
    }

    // Índices da pasta ANTES do auto-rename: assim o rename atualiza tags, grupos e
    // contagens desta pasta (antes atualizava os da pasta anterior, ainda em memória).
    if (typeof loadTagsIndex === 'function') await loadTagsIndex(currentHandle);
    if (typeof loadMergeGroupsIndex === 'function') await loadMergeGroupsIndex(currentHandle);
    if (typeof loadViewCountsIndex === 'function') await loadViewCountsIndex(currentHandle);
    if (typeof loadVoiceIndex === 'function') await loadVoiceIndex(currentHandle);
    if (typeof syncAllMergeFileNames === 'function') await syncAllMergeFileNames();   // old merges get the shared names too
    if (typeof autoRenameNewFiles === 'function') await autoRenameNewFiles(currentHandle);
    if (typeof updateViewCountButtonsVisibility === 'function') updateViewCountButtonsVisibility();
    renderGrid(); backToGrid(); ghRestorePos();
    showAlert(null); 
};

// --- LOAD LEVEL 3 (RECURSION INTO THE SELECTED FOLDER) ---
window.loadSubDir2 = async function() {
    ghBeginLoad();
    currentPage = 1;
    const val = document.getElementById('sub-dir-2').value;

    if (!val) {
        const val1 = document.getElementById('sub-dir-1').value;
        if (!val1) { await loadGallery(rootHandle); return; }
        currentHandle = sub1Handles.get(val1);
    } else {
        currentHandle = sub2Handles.get(val);
    }
    if (!currentHandle) { await loadGallery(rootHandle); return; }

    showAlert('Loading images...', 'info');
    _resetCurrentFiles();
    currentJsonFiles.clear();
    
    for await (const entry of currentHandle.values()) {
        if (entry.kind === 'file') {
            if (entry.name.match(/\.(png|jpg|jpeg|webp)$/i)) {
                const file = await entry.getFile();
                const url  = URL.createObjectURL(file);
                currentFiles.push({ name: entry.name, url, file });
            } else if (entry.name.match(/\.json$/i)) {
                currentJsonFiles.add(entry.name);
            }
        }
    }

    // Índices da pasta ANTES do auto-rename: assim o rename atualiza tags, grupos e
    // contagens desta pasta (antes atualizava os da pasta anterior, ainda em memória).
    if (typeof loadTagsIndex === 'function') await loadTagsIndex(currentHandle);
    if (typeof loadMergeGroupsIndex === 'function') await loadMergeGroupsIndex(currentHandle);
    if (typeof loadViewCountsIndex === 'function') await loadViewCountsIndex(currentHandle);
    if (typeof loadVoiceIndex === 'function') await loadVoiceIndex(currentHandle);
    if (typeof syncAllMergeFileNames === 'function') await syncAllMergeFileNames();   // old merges get the shared names too
    if (typeof autoRenameNewFiles === 'function') await autoRenameNewFiles(currentHandle);
    if (typeof updateViewCountButtonsVisibility === 'function') updateViewCountButtonsVisibility();
    renderGrid(); backToGrid(); ghRestorePos();
    showAlert(null);
};

window.refreshCurrentFolder = async function() {
    const val2 = document.getElementById('sub-dir-2').value;
    const val1 = document.getElementById('sub-dir-1').value;

    if (val2 && document.getElementById('sub-dir-2').style.display !== 'none') { 
        await loadSubDir2(); 
    } else if (val1 && document.getElementById('sub-dir-1').style.display !== 'none') { 
        await loadSubDir1(); 
    } else { 
        await loadSelectedDirectory(); 
    }
};

async function scanFlattened(dirHandle, pathPrefix, isFirstLevel, depth = 0) {
    if (depth > 10) return; 
    
    for await (const entry of dirHandle.values()) {
        if (entry.kind === 'directory') {
            const fullPath = pathPrefix ? pathPrefix + '/' + entry.name : entry.name;
            sub2Handles.set(fullPath, entry);
            await scanFlattened(entry, fullPath, false, depth + 1);
            
        } else if (isFirstLevel && entry.kind === 'file') {
            if (entry.name.match(/\.(png|jpg|jpeg|webp)$/i)) {
                const file = await entry.getFile();
                const url  = URL.createObjectURL(file);
                currentFiles.push({ name: entry.name, url, file });
            } else if (entry.name.match(/\.json$/i)) {
                currentJsonFiles.add(entry.name);
            }
        }
    }
}

function toggleSort() {
    sortMode = (sortMode + 1) % 3; const btn = document.getElementById('btn-sort');
    if (sortMode === 0) btn.innerHTML = '🔀 Normal'; else if (sortMode === 1) btn.innerHTML = '⬇️ A-Z';
    else if (sortMode === 2) btn.innerHTML = '⬆️ Z-A';
    renderGrid();
    saveSettingsToDB();
}

/* Cards keep a stable height before their thumbnail loads (placeholder = last known ratio), so the
   dynamic page loader measures real page heights instead of "empty" cards. */
let ghRatio = 2 / 3;
function ghBlocksRoot() {
    // Preview blocks: one block = one page of the page-size button (itemsPerPage).
    const g = document.getElementById('grid-view');
    if (g && window.ThumbLoader && window.ThumbLoader.blocks) window.ThumbLoader.blocks(g, { size: () => itemsPerPage });
    return g;
}
function ghAttachThumb(img, url) {
    img.style.aspectRatio = String(ghRatio);
    if (window.ThumbLoader) window.ThumbLoader.attach(img, url, { root: ghBlocksRoot(), onSize: (w, h) => { if (w && h) { ghRatio = w / h; img.style.aspectRatio = w + ' / ' + h; } } });
    else img.src = url;
}

function ghBuildCard(fileItem, idx) {
        const wrapper = document.createElement('div');
        wrapper.className = 'grid-item-wrapper';

        const img = document.createElement('img');
        img.decoding = 'async';
        img.className = 'grid-item'; img.dataset.filename = fileItem.name;
        // Miniatura reduzida (não a imagem original decodificada) — tools/shared/thumb_loader.js
        ghAttachThumb(img, fileItem.url);
        
        const label = document.createElement('div');
        label.className = 'grid-item-label';
		const nameOnly = (typeof ghDisplayBase === 'function') ? ghDisplayBase(fileItem.name) : (fileItem.name.substring(0, fileItem.name.lastIndexOf('.')) || fileItem.name);
        label.textContent = nameOnly; 
        label.title = nameOnly;
		
		// label.textContent = fileItem.name;
        // label.title = fileItem.name; 
        
        const inSelectionMode = (typeof isTagMode !== 'undefined' && isTagMode) || (typeof isRenameMode !== 'undefined' && isRenameMode) || (typeof isMergeMode !== 'undefined' && isMergeMode);

        if (inSelectionMode) {
            img.onclick = () => { const cb = wrapper.querySelector('input[type="checkbox"]'); cb.checked = !cb.checked; cb.dispatchEvent(new Event('change', { bubbles: true })); };
            const cb = document.createElement('input'); 
            cb.type = 'checkbox'; 
            cb.className = isRenameMode ? 'rename-checkbox' : (isMergeMode ? 'merge-checkbox' : 'tag-checkbox'); 
            cb.dataset.filename = fileItem.name;
            if (typeof GH_SEL !== 'undefined' && GH_SEL[cb.className] && GH_SEL[cb.className].has(fileItem.name)) cb.checked = true;
            wrapper.appendChild(img); wrapper.appendChild(cb);

            // Modo Merge: a última imagem marcada fica destacada (borda dourada)
            // e é ela que vira a "principal" do grupo — sem precisar de um botão à parte.
            if (isMergeMode && typeof markedPrimaryFile !== 'undefined' && markedPrimaryFile === fileItem.name) {
                wrapper.classList.add('merge-primary-candidate');
            }
        } else {
            img.onclick = () => openDetailView(fileItem.url, fileItem.name);
            wrapper.appendChild(img);

            // Grupo de "versões alternativas" (só na interface — ver gallery_merge_groups.js):
            // apenas o item principal chega até aqui (os demais membros já foram
            // removidos de arrRender por getGalleryFilteredFiles); isso adiciona o
            // selo e as setas de pré-visualização por cima da miniatura.
            const groupMembers = (typeof mergeGroups !== 'undefined') ? mergeGroups.get(fileItem.name) : null;
            if (groupMembers && groupMembers.length > 1 && typeof setupMergeGroupUI === 'function') {
                wrapper.classList.add('merge-group-item');
                wrapper.dataset.primary = fileItem.name;
                setupMergeGroupUI(wrapper, img, label, fileItem.name);
            }
            if (typeof ghSetupVoiceCard === 'function') ghSetupVoiceCard(wrapper);   // 🔊 voice samples (after the merge UI: it shows the version on screen)
        }
        
        wrapper.appendChild(label);
    wrapper.dataset.i = idx;
    return wrapper;
}

/* ---------------------------------------------------------------
   DYNAMIC PAGE CHANGE (infinite scroll)
   Pages are added/removed around the viewport while scrolling, so there
   is no need to click the page buttons and the DOM/RAM stay small.
   --------------------------------------------------------------- */
let ghDynamic = true;
let ghList = [], ghWinStart = 0, ghWinEnd = 0, ghDynRAF = null;

function ghInSelectionMode() {
    return (typeof isTagMode !== 'undefined' && isTagMode) || (typeof isRenameMode !== 'undefined' && isRenameMode) || (typeof isMergeMode !== 'undefined' && isMergeMode);
}
function ghIsDynamic() { return ghDynamic; }   // selection modes work with the dynamic loader too (the selection is kept by name, see GH_SEL)

/* [start, end) of the items kept in the DOM while `page` is the current one */
function ghWindowFor(page, total) {
    const pages = Math.max(1, Math.ceil(total / itemsPerPage));
    const lo = ghIsDynamic() ? Math.max(1, page - 1) : page;
    const hi = ghIsDynamic() ? Math.min(pages, page + 1) : page;
    return [(lo - 1) * itemsPerPage, Math.min(total, hi * itemsPerPage)];
}

function ghFirstVisibleCard(grid) {
    const top = grid.getBoundingClientRect().top + 1;
    for (const c of grid.querySelectorAll('.grid-item-wrapper')) {
        if (c.style.display === 'none') continue;
        if (c.getBoundingClientRect().bottom > top) return c;
    }
    return null;
}

/* Grid thumbnails belong to the block system (ThumbLoader.blocks): they are released by themselves when their cards
   leave the DOM. Calling ThumbLoader.forget(url) here would also drop the detail strip's thumbnails (same url). */
function ghForgetThumbs(from, to) {}

function ghDynamicStep() {
    ghDynRAF = null;
    const grid = document.getElementById('grid-view');
    if (!ghIsDynamic() || !currentHandle || !grid || grid.style.display === 'none' || ghList.length <= itemsPerPage) return;
    const ipp = itemsPerPage, total = ghList.length, vh = grid.clientHeight;
    if (!vh) return;
    const anchor = ghFirstVisibleCard(grid);
    if (!anchor) return;
    const aIdx = Number(anchor.dataset.i);

    let rowLast = anchor;                                    // a page can start mid-row: judge the page by the last card of the top row
    const t0 = anchor.getBoundingClientRect().top;
    for (let n = anchor.nextElementSibling; n && n.style.display !== 'none' && Math.abs(n.getBoundingClientRect().top - t0) < 2; n = n.nextElementSibling) rowLast = n;
    let page = Math.floor(Number(rowLast.dataset.i) / ipp) + 1;
    if (ghWinEnd >= total && grid.scrollTop + vh >= grid.scrollHeight - 2) page = Math.ceil(total / ipp);   // bottom of the list = last page
    if (page !== currentPage) { currentPage = page; updatePaginationControls(); }

    const nearBottom = grid.scrollTop + vh > grid.scrollHeight - vh * 1.5 && ghWinEnd < total;
    const nearTop = grid.scrollTop < vh * 1.5 && ghWinStart > 0;
    if (!nearBottom && !nearTop) return;

    const before = anchor.getBoundingClientRect().top;
    const pageH = grid.scrollHeight / Math.max(1, ghWinEnd - ghWinStart) * ipp;     // rough height of one page
    const canTrim = grid.scrollHeight - pageH >= vh * 4;
    const dropRange = (from, to) => {
        grid.querySelectorAll('.grid-item-wrapper').forEach(c => { const i = Number(c.dataset.i); if (i >= from && i < to) c.remove(); });
        ghForgetThumbs(from, to);
    };

    if (nearBottom) {
        const to = Math.min(total, ghWinEnd + ipp);
        const frag = document.createDocumentFragment();
        for (let i = ghWinEnd; i < to; i++) frag.appendChild(ghBuildCard(ghList[i], i));
        grid.appendChild(frag);
        ghWinEnd = to;
        if (canTrim && ghWinEnd - ghWinStart > 3 * ipp && aIdx >= ghWinStart + ipp) { dropRange(ghWinStart, ghWinStart + ipp); ghWinStart += ipp; }
    } else {
        const from = Math.max(0, ghWinStart - ipp);
        const frag = document.createDocumentFragment();
        for (let i = from; i < ghWinStart; i++) frag.appendChild(ghBuildCard(ghList[i], i));
        grid.insertBefore(frag, grid.firstChild);
        ghWinStart = from;
        const boundary = Math.floor((ghWinEnd - 1) / ipp) * ipp;
        if (canTrim && ghWinEnd - ghWinStart > 3 * ipp && aIdx < boundary) { dropRange(boundary, ghWinEnd); ghWinEnd = boundary; }
    }
    grid.scrollTop += anchor.getBoundingClientRect().top - before;                   // keep what the user is looking at in place
    if (typeof renderAllViewCountBadges === 'function') renderAllViewCountBadges();
    if (typeof filterGallery === 'function') filterGallery();
    ghScheduleDynamic();
}
function ghScheduleDynamic() { if (ghDynRAF === null) ghDynRAF = requestAnimationFrame(ghDynamicStep); }

function ghOnDynamicToggle() {
    ghDynamic = document.getElementById('toggle-dynamic-pages').checked;
    saveSettingsToDB();
    const grid = document.getElementById('grid-view');
    if (currentHandle && grid && grid.style.display !== 'none') {
        const a = ghFirstVisibleCard(grid);
        if (a) currentPage = Math.floor(Number(a.dataset.i) / itemsPerPage) + 1;
        grid.scrollTop = 0;
        renderGrid();
    }
}
document.addEventListener('DOMContentLoaded', () => {
    const g = document.getElementById('grid-view');
    if (g) g.addEventListener('scroll', ghScheduleDynamic, { passive: true });
});

function renderGrid() {
    const grid = document.getElementById('grid-view');
    grid.innerHTML = '';
    
    let arrRender = [...currentFiles];
    if (sortMode === 1) arrRender.sort((a,b) => a.name.localeCompare(b.name));
    else if (sortMode === 2) arrRender.sort((a,b) => b.name.localeCompare(a.name));

    // --- TAGS VIEW: filters by the tag/gallery currently active in the sidebar ---
    // (shared with updateGridCounters/updatePaginationControls/changePage so they
    // never disagree with what's actually being rendered here)
    if (typeof getGalleryFilteredFiles === 'function') {
        arrRender = getGalleryFilteredFiles(arrRender);
    }

    // --- PAGINATION / DYNAMIC WINDOW ---------------------------------
    // Dynamic mode keeps the previous, current and next page in the DOM and
    // swaps pages while scrolling (see ghDynamicStep). Selection modes (tag,
    // rename, merge) stay on a single fixed page, as before.
    const totalItems = arrRender.length;
    ghList = arrRender;
    let start = 0, end = totalItems;
    if (totalItems > itemsPerPage) {
        const totalPages = Math.ceil(totalItems / itemsPerPage);
        if (currentPage > totalPages) currentPage = totalPages;
        if (currentPage < 1) currentPage = 1;
        [start, end] = ghWindowFor(currentPage, totalItems);
    } else {
        currentPage = 1; // Reset if the folder is small
    }
    ghWinStart = start; ghWinEnd = end;
    // -----------------------------------------------------------------

    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) frag.appendChild(ghBuildCard(arrRender[i], i));
    grid.appendChild(frag);

    const pageStart = (currentPage - 1) * itemsPerPage;
    if (pageStart > start) {                       // dynamic: previous page sits above, begin at the current one
        const card = grid.querySelector(`.grid-item-wrapper[data-i="${pageStart}"]`);
        if (card) grid.scrollTop += card.getBoundingClientRect().top - grid.getBoundingClientRect().top;
    }

    updateGridCounters();
    updatePaginationControls(); // Refresh the page button display
    if (typeof renderAllViewCountBadges === 'function') renderAllViewCountBadges();
    if (typeof filterGallery === 'function') filterGallery(); 
}

function updatePaginationControls() {
    const container = document.getElementById('pagination-controls');
    if (!container) return;

    const inGridMode = !!currentHandle && document.getElementById('grid-view').style.display !== 'none';

    // 🎲 Random button lives in this same centered bar (bottom-middle, same
    // row as the "grid size" button on the left and the img/JSON counters on
    // the right), independent of whether pagination itself is needed.
    const showRandom = (typeof updateRandomButtonVisibility === 'function') ? updateRandomButtonVisibility(inGridMode) : false;

    const prevBtn  = document.getElementById('btn-page-prev');
    const nextBtn  = document.getElementById('btn-page-next');
    const pageInfo = document.getElementById('page-info');

    // Count only what's actually visible right now (a hidden/filtered gallery
    // tag must not keep pagination "alive" for pages that have no images left)
    const visibleCount = (typeof getGalleryFilteredFiles === 'function') ? getGalleryFilteredFiles().length : currentFiles.length;

    // Conditions: needs a loaded folder, must be in grid mode, and MORE than the page size in images total
    const needsPagination = inGridMode && visibleCount > itemsPerPage;

    if (!needsPagination) {
        if (prevBtn)  prevBtn.style.display  = 'none';
        if (nextBtn)  nextBtn.style.display  = 'none';
        if (pageInfo) pageInfo.style.display = 'none';

        // The bar itself stays up only if the Random button still needs it.
        container.style.display = showRandom ? 'flex' : 'none';
        return;
    }

    if (prevBtn)  prevBtn.style.display  = 'inline-block';
    if (nextBtn)  nextBtn.style.display  = 'inline-block';
    if (pageInfo) pageInfo.style.display = 'inline-block';

    container.style.display = 'flex';
    const totalPages = Math.ceil(visibleCount / itemsPerPage);
    document.getElementById('page-info').textContent = `Page ${currentPage} of ${totalPages}`;
    
    prevBtn.disabled = (currentPage === 1);
    nextBtn.disabled = (currentPage === totalPages);
    
    prevBtn.style.opacity = (currentPage === 1) ? "0.4" : "1";
    prevBtn.style.cursor = (currentPage === 1) ? "default" : "pointer";
    nextBtn.style.opacity = (currentPage === totalPages) ? "0.4" : "1";
    nextBtn.style.cursor = (currentPage === totalPages) ? "default" : "pointer";
}

function toggleItemsPerPage() {
    const idx = PAGE_SIZE_OPTIONS.indexOf(itemsPerPage);
    itemsPerPage = PAGE_SIZE_OPTIONS[(idx + 1) % PAGE_SIZE_OPTIONS.length];
    currentPage = 1;
    const btn = document.getElementById('btn-page-size');
    if (btn) btn.textContent = itemsPerPage + ' grid';
    document.getElementById('grid-view').scrollTop = 0;
    renderGrid();
    saveSettingsToDB();
}

function changePage(direction) {
    const visibleCount = (typeof getGalleryFilteredFiles === 'function') ? getGalleryFilteredFiles().length : currentFiles.length;
    const totalPages = Math.ceil(visibleCount / itemsPerPage);
    currentPage += direction;
    
    if (currentPage < 1) currentPage = 1;
    if (currentPage > totalPages) currentPage = totalPages;
    
    // Scroll the grid back to the top when changing pages
    document.getElementById('grid-view').scrollTop = 0;
    
    renderGrid();
}

/* ================================================================
   BLOCK 7 — IMAGE OPEN
   ================================================================ */
let detailSessionId = 0; 

async function openDetailView(url, fileName) {
    const currentSession = ++detailSessionId;

    // Switching between versions of the SAME merge group while already in the
    // detail view must not count as a new view (the group shares one counter).
    let sameGroupSwitch = false;
    try {
        const dv = document.getElementById('detail-view');
        if (dv && dv.style.display === 'flex' && typeof memberToPrimary !== 'undefined') {
            const prevName = document.getElementById('file-name').value;
            const pp = memberToPrimary.get(prevName);
            sameGroupSwitch = !!pp && pp === memberToPrimary.get(fileName);
        }
    } catch (e) { sameGroupSwitch = false; }

    if (isEditing) toggleManualEdit();
    if (typeof isTagMode !== 'undefined' && isTagMode) cancelBatchTags();
    if (typeof isMergeMode !== 'undefined' && isMergeMode) cancelMergeMode();

    document.getElementById('grid-view').style.display = 'none';
    document.getElementById('detail-view').style.display = 'flex';
    document.getElementById('right-col').style.display = 'flex';
    document.getElementById('resizer-right').style.display = 'flex'; 
    document.getElementById('main-image').src = url;
    document.getElementById('file-name').value = fileName;
    if (typeof syncMergeActivePreview === 'function') syncMergeActivePreview(fileName);
    if (typeof renderMergeVersionStrip === 'function') renderMergeVersionStrip(fileName);
    if (typeof ghVoiceDetailOpen === 'function') ghVoiceDetailOpen(fileName);
    if (!sameGroupSwitch && typeof registerImageView === 'function') registerImageView(fileName);
    if (typeof resetImageZoom === 'function') resetImageZoom(); // start every image at 100%, no leftover pan
    showAlert(null);
    updateGridCounters(); // Hide the counter since we left the grid
    updatePaginationControls(); // Hide pagination in detail mode

    // === SAVE/UPDATE BUTTON LOGIC ===
    const baseName = fileName.substring(0, fileName.lastIndexOf('.')) || fileName;
    const btnSave = document.getElementById('btn-save');
    if (currentJsonFiles.has(baseName + '.json')) {
        btnSave.textContent = 'Update JSON';
        btnSave.style.background = '#0d2a18';
        btnSave.style.borderColor = '#00aa66';
        btnSave.style.color = '#00ff99';
    } else {
        btnSave.textContent = 'Save JSON';
        btnSave.style.background = '';
        btnSave.style.borderColor = '';
        btnSave.style.color = '';
    }
    // ======================================

    const strip = document.getElementById('thumbnail-strip');
    // Merge groups: the bottom preview shows only the main image of each group (the other versions are reached from the strip over the image).
    const stripCount = (typeof getMergeFilteredFiles === 'function') ? getMergeFilteredFiles(currentFiles).length : currentFiles.length;
    const stripActiveName = (typeof memberToPrimary !== 'undefined' && memberToPrimary.get(fileName)) || fileName;   // a non-main version highlights its group's thumbnail
    if (strip.children.length === 0 || strip.children.length !== stripCount) {
        strip.innerHTML = '';
        let arrThumb = (typeof getMergeFilteredFiles === 'function') ? getMergeFilteredFiles(currentFiles) : [...currentFiles];
        if (sortMode === 1) arrThumb.sort((a,b) => a.name.localeCompare(b.name));
        else if (sortMode === 2) arrThumb.sort((a,b) => b.name.localeCompare(a.name));
        
        let stripPos = 0;
        // Strip previews also load by blocks (same size as the page-size button); horizontal or vertical layout is auto-detected.
        if (window.ThumbLoader && window.ThumbLoader.blocks) window.ThumbLoader.blocks(strip, { size: () => itemsPerPage });
        arrThumb.forEach(fileItem => {
            const term = document.getElementById('filter-tag').value.toLowerCase().trim();
            if (term !== '' && !fileItem.name.toLowerCase().includes(term)) return;
            
            const img = document.createElement('img'); 
            img.decoding = 'async';
            img.className = 'thumb';
            if (window.ThumbLoader) window.ThumbLoader.attach(img, fileItem.url, { root: strip, index: stripPos++ }); else img.src = fileItem.url;
            img.dataset.name = fileItem.name;
            if (fileItem.name === stripActiveName) img.classList.add('active');
            img.onclick = () => openDetailView(fileItem.url, fileItem.name); 
            strip.appendChild(img);
        });
    } else {
        Array.from(strip.children).forEach(img => {
            if (img.dataset.name === stripActiveName) {
                img.classList.add('active');
                img.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
            } else {
                img.classList.remove('active');
            }
        });
    }

    fillFields(null);

    try {
        const jh = await currentHandle.getFileHandle(baseName + '.json'); const jf = await jh.getFile(); const jd = JSON.parse(await jf.text());
        if (currentSession !== detailSessionId) return; 
        
        fillFields({ pos: jd.positive ?? '', neg: jd.negative ?? '', tag: jd.tag ?? '', notes: jd.notes ?? (jd.note ? [jd.note] : []), cfg: jd.cfg ?? '', steps: jd.steps ?? '', seed: jd.seed ?? '', sampler: jd.sampler ?? '', ckpt: jd.checkpoint ?? '', loras: jd.loras ?? '', size: jd.size ?? '', source: 'json' });
        showAlert('✔ Metadata loaded from sidecar JSON.', 'success'); return; 
    } catch {}

    const fileItem = currentFiles.find(a => a.url === url);
    if (fileItem?.file) {
        try {
            const meta = await extractPNGMetadata(fileItem.file);
            if (currentSession !== detailSessionId) return; 

            if (meta) { 
                fillFields({ pos: meta.pos ?? '', neg: meta.neg ?? '', tag: '', notes: meta.notes ?? [], cfg: meta.cfg ?? '', steps: meta.steps ?? '', seed: meta.seed ?? '', sampler: meta.sampler ?? meta.scheduler ?? '', ckpt: meta.ckpt ?? meta.checkpoint ?? '', loras: meta.loras ?? '', size: meta.size ?? '', source: meta.source });
                showAlert(`✔ Metadata extracted from PNG.`, 'info'); return; 
            }
        } catch (e) { console.warn('PNG parser error:', e); }
    }

    if (currentSession !== detailSessionId) return;
    showAlert('⚠️ Metadata not found. Fill manually or generate a JSON sidecar.', 'error');
}

function backToGrid() {
    if (isEditing) toggleManualEdit();
    if (typeof isTagMode !== 'undefined' && isTagMode) cancelBatchTags();
    if (typeof isMergeMode !== 'undefined' && isMergeMode) cancelMergeMode();
    const mvs = document.getElementById('merge-version-strip');
    if (mvs) { mvs.classList.remove('active'); mvs.innerHTML = ''; }
    if (typeof ghVoiceDetailClose === 'function') ghVoiceDetailClose();
    document.getElementById('detail-view').style.display = 'none';
    document.getElementById('right-col').style.display = 'none';
    document.getElementById('resizer-right').style.display = 'none'; 
    document.getElementById('grid-view').style.display = 'grid'; 
    updateGridCounters(); // Re-enable the counter when returning to the grid
    updatePaginationControls(); // Re-enable pagination when returning to the grid
    if (typeof filterGallery === 'function') filterGallery(); 
}

/* ================================================================
   BLOCK 8 — IMAGE ZOOM & PAN (detail view)
   Adapted from the zoom system the user provided: scroll wheel zooms
   in/out (100%–800%), and dragging pans around once zoomed in. Runs
   isolated in its own closure so it doesn't leak state anywhere else.
   Reset to 100% happens in openDetailView() whenever an image opens.
   ================================================================ */
(function () {
    let scale = 1, tx = 0, ty = 0;
    let isPanning = false, panStartX = 0, panStartY = 0;
    const MIN_ZOOM = 1, MAX_ZOOM = 8;

    function applyTransform() {
        const img = document.getElementById('main-image');
        const wrapper = document.getElementById('main-image-container');
        const display = document.getElementById('zoom-level-display');

        if (img) img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
        if (display) display.textContent = Math.round(scale * 100) + '%';
        if (wrapper) wrapper.classList.toggle('zoomed', scale > 1);
    }

    window.resetImageZoom = function () {
        scale = 1; tx = 0; ty = 0;
        applyTransform();
    };

    window.zoomImagePopout = function (delta) {
        scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale + delta));
        if (scale === MIN_ZOOM) { tx = 0; ty = 0; } // snap back to centered when fully zoomed out
        applyTransform();
    };

    window.addEventListener('DOMContentLoaded', () => {
        const wrapper = document.getElementById('main-image-container');
        if (!wrapper) return;

        wrapper.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.3 : -0.3;
            scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale + delta));
            if (scale === MIN_ZOOM) { tx = 0; ty = 0; }
            applyTransform();
        }, { passive: false });

        wrapper.addEventListener('mousedown', (e) => {
            if (scale <= MIN_ZOOM) return;               // nothing to pan at 100%
            if (e.target.closest('button')) return;       // don't hijack clicks on close/layout/zoom buttons
            isPanning = true;
            panStartX = e.clientX - tx;
            panStartY = e.clientY - ty;
            wrapper.classList.add('dragging');
        });

        document.addEventListener('mousemove', (e) => {
            if (!isPanning) return;
            tx = e.clientX - panStartX;
            ty = e.clientY - panStartY;
            applyTransform();
        });

        document.addEventListener('mouseup', () => {
            isPanning = false;
            wrapper.classList.remove('dragging');
        });
    });
})();