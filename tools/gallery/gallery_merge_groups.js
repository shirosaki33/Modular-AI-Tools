/* ================================================================
   GALLERY MERGE GROUPS  ("versões alternativas" — só na interface)
   Permite selecionar 2+ imagens e "fundi-las" visualmente: a grade
   passa a mostrar apenas UMA delas (a "principal"), com um selo
   🔗 e setas ◀▶ para pré-visualizar as outras sem sair da grade.
   Na visualização de detalhe, uma pequena tira aparece sobre a
   imagem para trocar rapidamente entre as versões do grupo.

   IMPORTANTE: isso não move, renomeia nem apaga nenhum arquivo.
   Os arquivos de imagem e os .json continuam intactos e separados
   no disco — o agrupamento existe só no arquivo _gallery_merge_groups.json dentro da pasta
   (acompanha a pasta entre navegadores/PCs) e só
   serve para reduzir quantos "cards" aparecem na grade/paginação.
   ================================================================ */

let mergeGroups     = new Map(); // primaryFileName -> [primaryFileName, ...outros membros]
let memberToPrimary = new Map(); // qualquer fileName do grupo -> primaryFileName
let isMergeMode     = false;
let groupActiveIndex = new Map(); // primaryFileName -> índice sendo pré-visualizado (não é salvo, é só de sessão)
let markedPrimaryFile = null; // arquivo marcado com ⭐ durante a seleção, para virar a principal do grupo

/* ----------------------------------------------------------------
   ARMAZENAMENTO — arquivo dentro da própria pasta (como as tags, que
   vivem nos .json). O IndexedDB é separado em cada navegador, então
   ele agora serve apenas como ORIGEM DE MIGRAÇÃO: na primeira vez que
   a pasta é aberta, o que existir no cache do navegador é importado
   para o arquivo e, se a gravação der certo, o registro do IndexedDB
   é apagado (limpo).
   ---------------------------------------------------------------- */
const MERGE_GROUPS_FILE = '_gallery_merge_groups.json';

async function getMergeGroupsFromDB(folderName) {
    try {
        const db = await initDB();
        return await new Promise(r => {
            const tx = db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).get('mergegroups_' + folderName);
            req.onsuccess = () => r(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => r([]);
        });
    } catch (e) { return []; }
}

// Fallback: só usado se não for possível gravar o arquivo na pasta
async function saveMergeGroupsToDB(folderName, groupsArray) {
    const db = await initDB();
    return new Promise(r => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(groupsArray, 'mergegroups_' + folderName);
        tx.oncomplete = r;
    });
}

async function deleteMergeGroupsFromDB(folderName) {
    try {
        const db = await initDB();
        await new Promise(r => {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).delete('mergegroups_' + folderName);
            tx.oncomplete = r;
            tx.onerror = r;
        });
    } catch (e) { console.warn('Could not clean merge groups cache:', e); }
}

// Retorna o array de grupos, ou null se o arquivo não existe / é inválido
async function getMergeGroupsFromFile(dirHandle) {
    try {
        const fh = await dirHandle.getFileHandle(MERGE_GROUPS_FILE);
        const data = JSON.parse(await (await fh.getFile()).text());
        const groups = Array.isArray(data) ? data : (data && data.groups);
        return Array.isArray(groups) ? groups : null;
    } catch (e) {
        return null;
    }
}

// Retorna true se gravou com sucesso
async function saveMergeGroupsToFile(dirHandle, groupsArray) {
    try {
        const fh = await dirHandle.getFileHandle(MERGE_GROUPS_FILE, { create: true });
        const writable = await fh.createWritable();
        await writable.write(JSON.stringify({ version: 1, groups: groupsArray }, null, 2));
        await writable.close();
        return true;
    } catch (e) {
        console.error('Could not save merge groups file:', e);
        return false;
    }
}

async function persistMergeGroups() {
    if (!currentHandle) return;
    const groupsArray = Array.from(mergeGroups.values());
    const ok = await saveMergeGroupsToFile(currentHandle, groupsArray);
    if (ok) {
        await deleteMergeGroupsFromDB(currentHandle.name); // nada de sobra no cache do navegador
    } else {
        await saveMergeGroupsToDB(currentHandle.name, groupsArray); // fallback
        if (typeof showAlert === 'function') showAlert('⚠️ Merges saved only in this browser (could not write file to folder).', 'warn');
    }
}

/* Junta os grupos do cache do navegador (dbGroups) aos do arquivo (fileGroups).
   O arquivo tem prioridade: um grupo do cache só entra se NENHUM dos seus
   membros já estiver em algum grupo do arquivo. */
function combineMergeGroups(fileGroups, dbGroups) {
    const result = [];
    const used = new Set();
    const add = (group, skipIfUsed) => {
        if (!Array.isArray(group) || group.length < 2) return;
        if (skipIfUsed && group.some(n => used.has(n))) return;
        const clean = group.filter(n => !used.has(n));
        if (clean.length < 2) return;
        clean.forEach(n => used.add(n));
        result.push(clean);
    };
    fileGroups.forEach(g => add(g, false));
    dbGroups.forEach(g => add(g, true));
    return result;
}

/* Chamado sempre que uma pasta/subpasta é carregada (depois de currentFiles
   já estar populado). Fluxo:
   1) lê o arquivo da pasta (se existir);
   2) importa o que houver no cache (IndexedDB) deste navegador e atualiza o arquivo;
   3) se o arquivo foi gravado com sucesso, limpa o IndexedDB.
   Grupos cujos arquivos não existem mais nesta pasta são descartados da memória. */
async function loadMergeGroupsIndex(dirHandle) {
    mergeGroups.clear();
    memberToPrimary.clear();
    groupActiveIndex.clear();
    if (!dirHandle) return;

    const fileGroups = (await getMergeGroupsFromFile(dirHandle)) || [];
    const dbGroups   = await getMergeGroupsFromDB(dirHandle.name);

    let stored = fileGroups;
    if (dbGroups.length > 0) {
        stored = combineMergeGroups(fileGroups, dbGroups);
        const ok = await saveMergeGroupsToFile(dirHandle, stored);
        if (ok) {
            await deleteMergeGroupsFromDB(dirHandle.name);
            if (typeof showAlert === 'function') showAlert('🔗 Merges imported from browser cache into the folder file.', 'success');
        }
        // se falhar, o cache é mantido para tentar de novo na próxima abertura
    }

    stored.forEach(group => {
        if (!Array.isArray(group)) return;
        const valid = group.filter(name => currentFiles.some(f => f.name === name));
        if (valid.length < 2) return; // grupo se desfaz sozinho com menos de 2 membros
        mergeGroups.set(valid[0], valid);
        valid.forEach(name => memberToPrimary.set(name, valid[0]));
    });
}

/* ----------------------------------------------------------------
   FILTRO — usado dentro de getGalleryFilteredFiles (gallery_tag_system.js)
   para que grade, contadores e paginação nunca discordem entre si.
   ---------------------------------------------------------------- */
function getMergeFilteredFiles(files) {
    const arr = files || currentFiles;
    return arr.filter(f => {
        const primary = memberToPrimary.get(f.name);
        return !primary || primary === f.name;
    });
}

/* ----------------------------------------------------------------
   MODO DE SELEÇÃO (grade) — mesmo padrão do modo Tag/Rename
   ---------------------------------------------------------------- */
function enterMergeModeGrid() {
    if (!currentHandle) { showAlert('Load a folder first.', 'warn'); return false; }
    isMergeMode = true;
    markedPrimaryFile = null;
    if (typeof ghClearSel === 'function') ghClearSel('merge-checkbox');
    document.getElementById('btn-merge').classList.add('active');
    showAlert('🔗 Select 2+ cards. The last one you check stays highlighted and becomes the one shown in the grid. Existing merges stay together as one card.', 'info');
    renderGrid();
    return true;
}

function cancelMergeMode() {
    isMergeMode = false;
    markedPrimaryFile = null;
    if (typeof ghClearSel === 'function') ghClearSel('merge-checkbox');
    const btn = document.getElementById('btn-merge');
    if (btn) btn.classList.remove('active');
    const dropdown = document.getElementById('merge-dropdown');
    if (dropdown) dropdown.classList.remove('open');

    const selectionCount = document.getElementById('merge-selection-count');
    if (selectionCount) selectionCount.style.display = 'none';

    if (document.getElementById('grid-view').style.display !== 'none') {
        renderGrid();
    }
}

/* Aplica/atualiza o destaque (borda dourada) na imagem atualmente marcada
   como "vai ficar visível" — sem precisar re-renderizar a grade inteira a
   cada clique, só troca a classe nas wrappers existentes. */
function highlightMergePrimaryCandidate() {
    document.querySelectorAll('.grid-item-wrapper').forEach(wrapper => {
        const cb = wrapper.querySelector('.merge-checkbox');
        const isCandidate = !!(cb && markedPrimaryFile && cb.dataset.filename === markedPrimaryFile);
        wrapper.classList.toggle('merge-primary-candidate', isCandidate);
    });
}

function toggleMergeMode() {
    if (document.getElementById('detail-view').style.display === 'flex') {
        showAlert('❌ Go back to the grid to merge images.', 'warn');
        return;
    }

    if (!isMergeMode) {
        if (enterMergeModeGrid()) {
            const dropdown = document.getElementById('merge-dropdown');
            dropdown.classList.add('open');
            renderMergeGroupsList();
            if (typeof updateSelectionCount === 'function') updateSelectionCount('merge-checkbox');
        }
    } else {
        cancelMergeMode();
    }
}

/* ----------------------------------------------------------------
   REGRA DE SELEÇÃO — um merge nunca funde com outro merge:
   · imagem solta primeiro e merge depois: permitido;
   · merge selecionado (primeiro ou depois de soltas) bloqueia qualquer seleção posterior
     (os demais cards ficam escuros e não podem ser marcados).
   ---------------------------------------------------------------- */
function mergeSelectionHasGroup() {
    return [...GH_SEL['merge-checkbox']].some(n => mergeGroups.has(n));
}
function mergeIsLocked(name) {
    if (!isMergeMode) return false;
    if (GH_SEL['merge-checkbox'].has(name)) return false;
    return mergeSelectionHasGroup();
}
function mergeRefreshLocks() {
    const locked = isMergeMode && mergeSelectionHasGroup();
    document.querySelectorAll('.grid-item-wrapper').forEach(w => {
        const cb = w.querySelector('.merge-checkbox');
        if (!cb) return;
        const lock = locked && !cb.checked;
        w.classList.toggle('merge-locked', lock);
        cb.disabled = lock;
    });
}

/* ----------------------------------------------------------------
   CRIAR UM GRUPO a partir dos checkboxes marcados na grade.
   A primeira imagem (respeitando a ordenação atual A-Z/Z-A/Normal)
   vira a "principal" — a que aparece na grade e é aberta ao clicar.
   ---------------------------------------------------------------- */
async function confirmMergeSelected() {
    if (!currentHandle) return;

    const checked = ghSelNames('merge-checkbox');
    if (checked.length < 2) {
        showAlert('❌ Select at least 2 images to merge.', 'warn');
        return;
    }

    if (checked.filter(n => mergeGroups.has(n)).length > 1) { showAlert('❌ A merge cannot be merged with another merge.', 'warn'); return; }

    let ordered = [...checked];
    if (sortMode === 1) ordered.sort((a, b) => a.localeCompare(b));
    else if (sortMode === 2) ordered.sort((a, b) => b.localeCompare(a));

    // Se o usuário marcou (checou) uma imagem por último, ela fica destacada e
    // vira a principal (a que fica visível na grade), independente da ordenação.
    // Sem marcação, cai no padrão antigo: a primeira pela ordenação atual.
    if (markedPrimaryFile && ordered.includes(markedPrimaryFile)) {
        ordered = [markedPrimaryFile, ...ordered.filter(n => n !== markedPrimaryFile)];
    }

    // Os merges existentes ficam compactos na seleção (um card por grupo): marcar o card
    // de um grupo leva TODAS as imagens dele para o novo merge.
    ordered = [...new Set(ordered.flatMap(n => mergeGroups.get(n) || [n]))];

    // Uma imagem só pode pertencer a um grupo por vez: tira cada selecionada
    // de qualquer grupo anterior antes de montar o novo. Guarda um retrato dos grupos
    // afetados para arrumar o que sobrar deles (nova principal, nomes) no final.
    const affected = new Map();                                // old main image -> its members before the change
    ordered.forEach(name => {
        const p = memberToPrimary.get(name);
        if (p && !affected.has(p)) affected.set(p, [...(mergeGroups.get(p) || [])]);
    });
    ordered.forEach(name => removeFromMergeGroup(name, { skipPersist: true }));

    let renamed = 0;
    // Merges that lost images: if their main image left, the next image becomes the main one with its original name and the others follow it.
    // Done first so the numbers freed by the images that left can be reused by the new merge.
    for (const [oldPrimary, oldMembers] of affected) {
        if (!ordered.includes(oldPrimary)) continue;           // main image stayed: nothing to rename
        const left = oldMembers.filter(n => !ordered.includes(n));
        if (left.length === 0) continue;
        const oldBase = oldPrimary.substring(0, oldPrimary.lastIndexOf('.')) || oldPrimary;
        if (left.length === 1) { await restoreOriginalName(left[0]); continue; }
        const np = await restoreOriginalName(memberToPrimary.get(left[0]) || left[0]);
        renamed += await syncMergeFileNames(np, oldBase);
    }

    // A picked image that was a follower in another merge (name_2...) takes its original name back before becoming the main image
    if (displayNames.has(ordered[0])) ordered[0] = await restoreOriginalName(ordered[0]);

    mergeGroups.set(ordered[0], ordered);
    ordered.forEach(name => memberToPrimary.set(name, ordered[0]));
    groupActiveIndex.set(ordered[0], 0);

    renamed += await syncMergeFileNames(ordered[0]);
    await persistMergeGroups();
    showAlert(`🔗 ${ordered.length} images merged — "${ordered[0]}" stays visible in the grid.` + (renamed ? ` ${renamed} file(s) renamed to match.` : ''), 'success');
    cancelMergeMode();
    renderGrid();
}

/* ----------------------------------------------------------------
   NOMES NO PC — as imagens de um merge ficam com o mesmo nome-base da principal:
   principal.png, principal_2.png, principal_3.png ... (o JSON e os voice samples
   de cada uma acompanham). A principal nunca é renomeada; nada é sobrescrito.
   ---------------------------------------------------------------- */
/* Nome mostrado na interface: o arquivo no PC passa a se chamar principal_2, principal_3...; a interface continua mostrando
   o nome que o usuário tinha dado (guardado como "display_name" no JSON da imagem). */
let displayNames = new Map();   // nome do arquivo -> nome (sem extensão) mostrado na interface
function ghDisplayBase(fileName) {
    return displayNames.get(fileName) || (fileName.substring(0, fileName.lastIndexOf('.')) || fileName);
}
function ghDisplayNameStored(fileName) { return displayNames.get(fileName); }   // usado pelo Save JSON

async function _readDisplayName(dirHandle, fileName) {
    try {
        const base = fileName.substring(0, fileName.lastIndexOf('.')) || fileName;
        const jf = await (await dirHandle.getFileHandle(base + '.json')).getFile();
        const d = JSON.parse(await jf.text()).display_name;
        return (typeof d === 'string' && d.trim()) ? d : null;
    } catch (e) { return null; }
}

async function _writeDisplayName(fileName, display) {
    const jn = (fileName.substring(0, fileName.lastIndexOf('.')) || fileName) + '.json';
    let data = { file_name: fileName };
    try { data = JSON.parse(await (await (await currentHandle.getFileHandle(jn)).getFile()).text()); }
    catch (e) { if (await _mergeFileExists(jn)) return; }          // JSON existe mas é inválido: não mexe
    data.display_name = display;
    const fh = await currentHandle.getFileHandle(jn, { create: true });
    const w = await fh.createWritable(); await w.write(JSON.stringify(data, null, 2)); await w.close();
    if (typeof currentJsonFiles !== 'undefined') currentJsonFiles.add(jn);
}

async function _mergeFileExists(name) { try { await currentHandle.getFileHandle(name); return true; } catch (e) { return false; } }

async function renameImageQuiet(oldName, newName) {
    const oldBase = oldName.substring(0, oldName.lastIndexOf('.')) || oldName;
    const newBase = newName.substring(0, newName.lastIndexOf('.')) || newName;
    const oldHandle = await currentHandle.getFileHandle(oldName);
    const oldFile = await oldHandle.getFile();
    const newHandle = await currentHandle.getFileHandle(newName, { create: true });
    const w = await newHandle.createWritable(); await w.write(await oldFile.arrayBuffer()); await w.close();
    if (typeof gallerySafeMoveSidecar === 'function') { try { await gallerySafeMoveSidecar(currentHandle, oldBase, newBase, newName); } catch (e) { console.warn('Sidecar move failed:', e); } }
    await currentHandle.removeEntry(oldName);

    const i = currentFiles.findIndex(f => f.name === oldName);
    if (i !== -1) {
        if (window.ThumbLoader) window.ThumbLoader.forget(currentFiles[i].url);
        try { URL.revokeObjectURL(currentFiles[i].url); } catch (e) {}
        const nf = await newHandle.getFile();
        currentFiles[i] = { name: newName, url: URL.createObjectURL(nf), file: nf };
    }
    if (typeof tagsPerFile !== 'undefined' && tagsPerFile.has(oldName)) { const t = tagsPerFile.get(oldName); tagsPerFile.delete(oldName); tagsPerFile.set(newName, t); }
    updateMergeGroupFileName(oldName, newName);
    if (typeof renameViewCountEntry === 'function') renameViewCountEntry(oldName, newName);
    if (typeof ghVoiceRename === 'function') ghVoiceRename(oldName, newName);
}

async function syncMergeFileNames(primary, oldBase) {
    const members = mergeGroups.get(primary);
    if (!members || !currentHandle) return 0;
    const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const baseOf = n => n.substring(0, n.lastIndexOf('.')) || n;
    const pBase = baseOf(primary);
    const pat = new RegExp('^' + esc(pBase) + '_(\\d+)\\.[^.]+$', 'i');
    // When the main image was just renamed, the followers (oldBase_N) become newBase_N keeping the same number
    const oldPat = oldBase ? new RegExp('^' + esc(oldBase) + '_(\\d+)\\.[^.]+$', 'i') : null;
    const taken = new Set();                                   // numbers already used by members that are named correctly
    members.forEach(n => { const m = n.match(pat); if (m) taken.add(parseInt(m[1], 10)); });
    let next = 2, count = 0;
    const free = async (target, name, num) => !(await _mergeFileExists(target)) &&
        !(await _mergeFileExists(`${pBase}_${num}.json`) && await _mergeFileExists(baseOf(name) + '.json'));
    for (const name of [...members]) {
        if (name === primary || pat.test(name)) continue;
        const ext = (name.match(/\.[^.]+$/) || [''])[0];
        let target = null;
        const om = oldPat ? name.match(oldPat) : null;
        if (om) {
            const n = parseInt(om[1], 10), cand = `${pBase}_${n}${ext}`;
            if (!taken.has(n) && await free(cand, name, n)) { target = cand; taken.add(n); }
        }
        if (!target) {
            for (;;) {
                while (taken.has(next)) next++;
                const cand = `${pBase}_${next}${ext}`;
                if (await free(cand, name, next)) { target = cand; break; }
                taken.add(next);
            }
            taken.add(next);
        }
        const disp = ghDisplayBase(name);                      // o que a interface já mostra para esta imagem
        try {
            await renameImageQuiet(name, target);
            displayNames.delete(name); displayNames.set(target, disp);
            try { await _writeDisplayName(target, disp); } catch (e) { console.warn('Could not save display name:', e); }
            count++;
        }
        catch (e) { console.error('Merge rename failed for', name, e); }
    }
    return count;
}

/* The main image of a merge was renamed (by hand, batch or auto-rename): the other images follow its new name (newName_2, newName_3...). */
async function mergeFollowPrimaryRename(oldName, newName) {
    if (!mergeGroups.has(newName) || !currentHandle) return 0;
    const oldBase = oldName.substring(0, oldName.lastIndexOf('.')) || oldName;
    return await syncMergeFileNames(newName, oldBase);
}

/* An image that leaves a merge gets its original name back (the one the interface was showing), when that name is free. */
async function _clearDisplayName(fileName) {
    const jn = (fileName.substring(0, fileName.lastIndexOf('.')) || fileName) + '.json';
    try {
        const data = JSON.parse(await (await (await currentHandle.getFileHandle(jn)).getFile()).text());
        delete data.display_name;
        if (Object.keys(data).every(k => k === 'file_name')) {          // the JSON only existed to hold the display name
            await currentHandle.removeEntry(jn);
            if (typeof currentJsonFiles !== 'undefined') currentJsonFiles.delete(jn);
        } else {
            const w = await (await currentHandle.getFileHandle(jn)).createWritable();
            await w.write(JSON.stringify(data, null, 2)); await w.close();
        }
    } catch (e) { /* no JSON or invalid: nothing to clear */ }
}

async function restoreOriginalName(name) {
    const disp = displayNames.get(name);
    if (!disp || !currentHandle) return name;
    const ext = (name.match(/\.[^.]+$/) || [''])[0];
    const target = disp + ext;
    if (target !== name) {
        const oldBase = name.substring(0, name.lastIndexOf('.')) || name;
        if (/[\\/:*?"<>|]/.test(target) || await _mergeFileExists(target) ||
            (await _mergeFileExists(disp + '.json') && await _mergeFileExists(oldBase + '.json'))) return name;
        try { await renameImageQuiet(name, target); }
        catch (e) { console.error('Could not restore original name for', name, e); return name; }
    }
    displayNames.delete(name);
    await _clearDisplayName(target);
    return target;
}

/* ----------------------------------------------------------------
   LISTA DE GRUPOS EXISTENTES — fica escondida atrás do botão
   "📂 Manage Groups (N)" dentro do popup, para não ficar acumulando
   e ocupando espaço visualmente. Só monta as linhas quando aberta.
   ---------------------------------------------------------------- */
function toggleMergeGroupsList() {
    const list = document.getElementById('merge-groups-list');
    if (!list) return;
    const isOpen = list.style.display === 'flex';
    list.style.display = isOpen ? 'none' : 'flex';
    if (!isOpen) renderMergeGroupsList();
}

function renderMergeGroupsList() {
    const btn = document.getElementById('btn-manage-merge-groups');
    if (btn) btn.textContent = `📂 Manage Groups (${mergeGroups.size})`;

    const container = document.getElementById('merge-groups-list');
    if (!container) return;
    if (container.style.display !== 'flex') return; // colapsada: não monta o conteúdo à toa

    container.innerHTML = '';

    if (mergeGroups.size === 0) {
        container.innerHTML = '<span style="font-size:11px; color:#666; text-align:center;">No groups yet in this folder.</span>';
        return;
    }

    mergeGroups.forEach((members, primary) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:6px; background:#111; border:1px solid #262626; border-radius:6px; padding:6px 8px;';

        const label = document.createElement('span');
        const nameOnly = ghDisplayBase(primary);
        label.textContent = `🔗 ${nameOnly} (+${members.length - 1})`;
        label.title = members.join(', ');
        label.style.cssText = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; font-size:11px; color:#ccc;';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.textContent = '✖';
        delBtn.title = 'Ungroup (files are not affected)';
        delBtn.style.cssText = 'background:none; border:none; color:#ff6060; cursor:pointer; font-size:12px; padding:2px 5px; flex-shrink:0;';
        delBtn.onclick = () => ungroupMerge(primary);

        row.appendChild(label);
        row.appendChild(delBtn);
        container.appendChild(row);
    });
}

async function ungroupMerge(primary) {
    const members = mergeGroups.get(primary) || [];
    members.forEach(m => memberToPrimary.delete(m));
    mergeGroups.delete(primary);
    groupActiveIndex.delete(primary);

    await persistMergeGroups();
    renderMergeGroupsList();
    renderGrid();
    showAlert('🔗 Group removed (images preserved).', 'success');
}

/* ----------------------------------------------------------------
   MANTER SINCRONIZADO com rename/auto-rename/delete
   ---------------------------------------------------------------- */

// Chamado por gallery_file_manager.js e gallery_auto_rename.js sempre
// que um arquivo do grupo é renomeado (a imagem principal ou uma alternativa).
function updateMergeGroupFileName(oldName, newName) {
    const primary = memberToPrimary.get(oldName);
    if (!primary) return;

    if (primary === oldName) {
        // Renomeando a própria imagem principal: o grupo migra para a nova chave
        const members = mergeGroups.get(primary) || [];
        mergeGroups.delete(primary);
        const updated = members.map(m => (m === oldName ? newName : m));
        mergeGroups.set(newName, updated);
        updated.forEach(m => memberToPrimary.set(m, newName));
    } else {
        const members = (mergeGroups.get(primary) || []).map(m => (m === oldName ? newName : m));
        mergeGroups.set(primary, members);
        memberToPrimary.delete(oldName);
        memberToPrimary.set(newName, primary);
    }

    if (groupActiveIndex.has(oldName)) {
        groupActiveIndex.set(newName, groupActiveIndex.get(oldName));
        groupActiveIndex.delete(oldName);
    }

    persistMergeGroups();
}

// Chamado por gallery_ui.js (deleteCurrentImage) e internamente por
// confirmMergeSelected() para tirar um arquivo de qualquer grupo existente.
// Se a imagem principal for removida, a próxima da lista assume o posto.
function removeFromMergeGroup(fileName, opts) {
    opts = opts || {};
    const primary = memberToPrimary.get(fileName);
    if (!primary) return;

    let members = (mergeGroups.get(primary) || []).filter(m => m !== fileName);
    memberToPrimary.delete(fileName);

    if (members.length < 2) {
        members.forEach(m => memberToPrimary.delete(m));
        mergeGroups.delete(primary);
        groupActiveIndex.delete(primary);
    } else if (primary === fileName) {
        const newPrimary = members[0];
        mergeGroups.delete(primary);
        mergeGroups.set(newPrimary, members);
        members.forEach(m => memberToPrimary.set(m, newPrimary));
        groupActiveIndex.delete(primary);
    } else {
        mergeGroups.set(primary, members);
    }

    if (!opts.skipPersist) persistMergeGroups();
}

/* ----------------------------------------------------------------
   GRADE — selo 🔗 posição/total e setas ◀▶ de pré-visualização
   (troca só a miniatura exibida; não abre nem altera nenhum arquivo)
   ---------------------------------------------------------------- */
function setupMergeGroupUI(wrapper, img, label, primaryName) {
    if (!groupActiveIndex.has(primaryName)) groupActiveIndex.set(primaryName, 0);

    const badge = document.createElement('div');
    badge.className = 'merge-badge';
    wrapper.appendChild(badge);

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'merge-nav-btn prev';
    prevBtn.textContent = '◀';
    prevBtn.title = 'Previous version (preview only)';
    prevBtn.onclick = (e) => { e.stopPropagation(); cycleMergeGroup(primaryName, -1, img, badge, label); };

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'merge-nav-btn next';
    nextBtn.textContent = '▶';
    nextBtn.title = 'Next version (preview only)';
    nextBtn.onclick = (e) => { e.stopPropagation(); cycleMergeGroup(primaryName, 1, img, badge, label); };

    wrapper.appendChild(prevBtn);
    wrapper.appendChild(nextBtn);

    paintMergeGroupUI(primaryName, img, badge, label);
}

function paintMergeGroupUI(primaryName, img, badge, label) {
    const members = mergeGroups.get(primaryName);
    if (!members) return;

    const idx = groupActiveIndex.get(primaryName) || 0;
    const activeName = members[idx];
    const fileItem = currentFiles.find(f => f.name === activeName);

    if (fileItem) {
        // Goes through the ThumbLoader block system (same as the grid cards). Setting img.src directly was undone by it
        // (it kept restoring the first version's thumbnail), so only the 🔗 number changed when the arrows were clicked.
        if (typeof ghAttachThumb === 'function') ghAttachThumb(img, fileItem.url);
        else img.src = fileItem.url;
        img.dataset.filename = activeName;
        img.onclick = () => openDetailView(fileItem.url, activeName);
    }

    badge.textContent = `🔗 ${idx + 1}/${members.length}`;
    badge.title = `Alternate versions: ${members.join(', ')}`;
    if (typeof ghRefreshVoiceCard === 'function' && img.closest) ghRefreshVoiceCard(img.closest('.grid-item-wrapper'));   // 🔊 follows the version being shown

    if (label) {
        const nameOnly = (typeof ghDisplayBase === 'function') ? ghDisplayBase(activeName) : (activeName.substring(0, activeName.lastIndexOf('.')) || activeName);
        label.textContent = nameOnly;
        label.title = nameOnly;
    }
}

/* Mantém a grade em sincronia com QUALQUER versão que acabou de ser aberta —
   seja pelo próprio card da grade, pela tira de versões no detalhe, ou pela
   tira de miniaturas normal do rodapé. Sem isso, o selo de visualizações
   (👁️ semanal / 🗓️ mensal) ficava "preso" mostrando a contagem de uma versão
   diferente da que o usuário realmente abriu, porque updateViewCountBadge()
   só encontra o elemento na grade se o data-filename dele já bater com o
   arquivo aberto. Chamado no início de openDetailView(), antes de contar a
   visualização. */
function syncMergeActivePreview(fileName) {
    const primary = memberToPrimary.get(fileName);
    if (!primary) return;

    const members = mergeGroups.get(primary);
    if (!members) return;

    const idx = members.indexOf(fileName);
    if (idx === -1) return;

    groupActiveIndex.set(primary, idx);

    const wrapper = document.querySelector(`.grid-item-wrapper[data-primary="${CSS.escape(primary)}"]`);
    if (!wrapper) return; // grupo não está renderizado agora (ex: página diferente) — nada a sincronizar visualmente

    const img = wrapper.querySelector('.grid-item');
    const badge = wrapper.querySelector('.merge-badge');
    const label = wrapper.querySelector('.grid-item-label');
    if (img && badge) paintMergeGroupUI(primary, img, badge, label);
}

/* Soma as visualizações (semanal/mensal) de TODOS os membros do grupo — usado
   pelo selo da grade, para que abrir qualquer versão alternativa conte para
   o mesmo card, e não fique "perdido" em contadores individuais separados.
   Ver gallery_view_counter.js: renderAllViewCountBadges()/updateViewCountBadge(). */
function getMergeGroupViewCounts(primaryName) {
    const members = mergeGroups.get(primaryName);
    if (!members) return { week: 0, month: 0 };

    let week = 0, month = 0;
    members.forEach(name => {
        const c = (typeof getImageViewCounts === 'function') ? getImageViewCounts(name) : { week: 0, month: 0 };
        week += c.week;
        month += c.month;
    });
    return { week, month };
}

function cycleMergeGroup(primaryName, dir, img, badge, label) {
    const members = mergeGroups.get(primaryName);
    if (!members || members.length === 0) return;

    let idx = groupActiveIndex.get(primaryName) || 0;
    idx = (idx + dir + members.length) % members.length;
    groupActiveIndex.set(primaryName, idx);

    paintMergeGroupUI(primaryName, img, badge, label);
    // Reaproveita o selo de contagem de visualizações já existente na wrapper,
    // repintando-o para o arquivo que ficou ativo depois do ciclo.
    if (typeof renderAllViewCountBadges === 'function') renderAllViewCountBadges();
}

/* ----------------------------------------------------------------
   DETALHE — tira de miniaturas com as versões do grupo, sobre a imagem
   ---------------------------------------------------------------- */
function renderMergeVersionStrip(fileName) {
    const strip = document.getElementById('merge-version-strip');
    if (!strip) return;

    const primary = memberToPrimary.get(fileName);
    const members = primary ? mergeGroups.get(primary) : null;

    if (!members || members.length < 2) {
        strip.classList.remove('active');
        strip.innerHTML = '';
        return;
    }

    strip.innerHTML = '';
    members.forEach(name => {
        const fi = currentFiles.find(f => f.name === name);
        if (!fi) return;
        const t = document.createElement('img');
        t.src = fi.url;
        t.className = 'merge-version-thumb' + (name === fileName ? ' active' : '');
        t.title = name;
        t.onclick = () => openDetailView(fi.url, name);
        strip.appendChild(t);
    });
    strip.classList.add('active');
}

/* Pastas abertas com merges antigos (feitos antes do renomeio automático): ajusta os nomes de todos os grupos. Chamado pelo
   gallery_core.js depois que tags, grupos, contagens e voice samples da pasta já foram carregados (e antes do auto-rename). */
async function syncAllMergeFileNames() {
    displayNames = new Map();
    if (!currentHandle || mergeGroups.size === 0) return 0;
    for (const members of mergeGroups.values()) {
        for (const n of members) { const d = await _readDisplayName(currentHandle, n); if (d) displayNames.set(n, d); }
    }
    let total = 0;
    for (const primary of [...mergeGroups.keys()]) {
        try { total += await syncMergeFileNames(primary); } catch (e) { console.warn('Merge name sync failed for', primary, e); }
    }
    if (total && typeof showAlert === 'function') showAlert(`🔗 ${total} merged image(s) renamed to match their group's main image.`, 'success');
    return total;
}
