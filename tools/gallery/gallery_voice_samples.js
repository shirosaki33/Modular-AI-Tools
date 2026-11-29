/* ================================================================
   GALLERY VOICE SAMPLES
   Attach audio "voice samples" to an image:
   - "+ Add" copies the chosen audio file into the SAME folder, next to the
     image, named after it:   photo.png  ->  photo.mp3, photo.voice2.mp3, ...
     (anything that matches that pattern is picked up as a sample of the image,
     so samples also survive a reload and travel with the folder)
   - the detail view has a "Voice Samples" block with a player per sample
   - grid cards (and merge-group cards, for the version being shown) get a 🔊
     button: click = play / stop, right-click = next sample
   - "📂 Go to" opens the folder in the file manager with the image selected
     (localhost server only: /api/open_folder in server_max.py)
   Samples follow the image when it is renamed and are removed with it when it
   is deleted from the detail view. Nothing else in the folder is touched.
   ================================================================ */
(function () {
    const AUDIO_RE = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm|wma)$/i;
    const SAMPLE_RE = /^(.*?)(?:\.voice(\d+))?(\.(?:mp3|wav|ogg|oga|flac|m4a|aac|opus|webm|wma))$/i;
    const PICKER_TYPES = [{ description: 'Audio files', accept: { 'audio/*': ['.mp3', '.wav', '.ogg', '.oga', '.flac', '.m4a', '.aac', '.opus', '.webm', '.wma'] } }];

    let voiceIndex = new Map();          // image file name -> [audio file names] (sorted)
    let pending = [];                    // background file moves (rename) still running
    let cardAudio = null, cardAudioUrl = null, cardAudioKey = null;   // the single player used by grid cards
    let detailUrls = [];                 // object URLs of the detail players (revoked on re-render)
    const cardPick = new Map();          // image name -> sample index chosen on the card (right-click)
    const dirtyLabels = new Set();       // images whose labels were edited and not written to their JSON yet
    let voiceLabels = new Map();         // image name -> { "<audio suffix>": { title, subtitle } }  (saved in the image's JSON as "voice_labels")

    /* A label is keyed by what comes after the image's base name (".mp3", ".voice2.wav"), so it survives a rename. */
    const sfx = (img, audio) => audio.slice(baseOf(img).length);
    function getLabel(img, audio) {
        const l = (voiceLabels.get(img) || {})[sfx(img, audio)] || {};
        return { title: l.title || '', subtitle: l.subtitle || '' };
    }
    function setLabel(img, audio, field, val) {
        dirtyLabels.add(img);
        const k = sfx(img, audio);
        const all = voiceLabels.get(img) || {};
        const cur = Object.assign({ title: '', subtitle: '' }, all[k] || {});
        cur[field] = val;
        if (!cur.title.trim() && !cur.subtitle.trim()) delete all[k]; else all[k] = { title: cur.title, subtitle: cur.subtitle };
        if (Object.keys(all).length) voiceLabels.set(img, all); else voiceLabels.delete(img);
    }
    const shownTitle = (img, audio) => getLabel(img, audio).title.trim() || audio;

    const baseOf = n => n.substring(0, n.lastIndexOf('.')) || n;
    const isLocal = () => /^https?:$/.test(location.protocol) && ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
    const alertMsg = (m, t) => { if (typeof showAlert === 'function') showAlert(m, t); };
    const samplesOf = name => voiceIndex.get(name) || [];

    /* Merge groups share their voice samples: every version of the group lists / plays the samples of ALL its members
       (the files stay next to the image they were added to; only the view is shared). */
    const groupPrimary = name => (typeof memberToPrimary !== 'undefined' && memberToPrimary.get(name)) || name;
    function entriesOf(name) {
        const p = groupPrimary(name);
        const members = (p !== name || (typeof mergeGroups !== 'undefined' && mergeGroups.has(name))) && typeof mergeGroups !== 'undefined' ? (mergeGroups.get(p) || [name]) : [name];
        const out = [];
        members.forEach(m => samplesOf(m).forEach(a => out.push({ owner: m, audio: a })));
        return out;
    }

    /* ---------------- index ---------------- */
    async function loadVoiceIndex(dirHandle) {
        stopCardAudio();
        voiceIndex = new Map();
        voiceLabels = new Map();
        cardPick.clear();
        if (!dirHandle) return;
        const baseToImage = new Map();
        (typeof currentFiles !== 'undefined' ? currentFiles : []).forEach(f => {
            const b = baseOf(f.name).toLowerCase();
            if (!baseToImage.has(b)) baseToImage.set(b, f.name);
        });
        const found = [];
        try {
            for await (const entry of dirHandle.values()) {
                if (entry.kind !== 'file' || !AUDIO_RE.test(entry.name)) continue;
                const m = entry.name.match(SAMPLE_RE);
                if (!m) continue;
                const img = baseToImage.get(m[1].toLowerCase());
                if (img) found.push({ img, audio: entry.name, n: m[2] ? parseInt(m[2], 10) : 1 });
            }
        } catch (e) { console.warn('[Voice] could not scan the folder:', e); }
        found.sort((a, b) => a.n - b.n || a.audio.localeCompare(b.audio));
        found.forEach(f => { if (!voiceIndex.has(f.img)) voiceIndex.set(f.img, []); voiceIndex.get(f.img).push(f.audio); });
        for (const img of voiceIndex.keys()) {                 // titles / subtitles live in the image's JSON sidecar
            try {
                const jf = await (await dirHandle.getFileHandle(baseOf(img) + '.json')).getFile();
                const vl = JSON.parse(await jf.text()).voice_labels;
                if (vl && typeof vl === 'object') voiceLabels.set(img, vl);
            } catch (e) {}
        }
    }

    async function exists(name) { try { await currentHandle.getFileHandle(name); return true; } catch (e) { return false; } }

    async function nextSampleName(imageName, ext) {
        const base = baseOf(imageName);
        let name = base + ext;
        if (!(await exists(name)) && !samplesOf(imageName).includes(name)) return name;
        for (let i = 2; i < 1000; i++) {
            name = `${base}.voice${i}${ext}`;
            if (!(await exists(name))) return name;
        }
        throw new Error('too many samples for this image');
    }

    /* ---------------- add ---------------- */
    async function addVoiceSamples(imageName) {
        if (!currentHandle) { alertMsg('Load a folder first.', 'warn'); return; }
        if (!imageName) { alertMsg('Open or pick an image first.', 'warn'); return; }
        if (typeof window.showOpenFilePicker !== 'function') { alertMsg('❌ This browser cannot pick files here (use Chrome / Edge).', 'error'); return; }
        let handles;
        try { handles = await window.showOpenFilePicker({ multiple: true, types: PICKER_TYPES, excludeAcceptAllOption: false }); }
        catch (e) { if (e.name !== 'AbortError') console.error(e); return; }
        if (!handles || !handles.length) return;

        let added = 0, failed = 0;
        for (const h of handles) {
            try {
                const file = await h.getFile();
                const extMatch = file.name.match(/\.[^.]+$/);
                const ext = (extMatch && AUDIO_RE.test(file.name)) ? extMatch[0].toLowerCase() : '.mp3';
                const target = await nextSampleName(imageName, ext);
                const fh = await currentHandle.getFileHandle(target, { create: true });
                const w = await fh.createWritable();
                await w.write(file);
                await w.close();
                if (!voiceIndex.has(imageName)) voiceIndex.set(imageName, []);
                voiceIndex.get(imageName).push(target);
                added++;
            } catch (e) { console.error('[Voice] copy failed:', e); failed++; }
        }
        refreshAll(imageName);
        if (added) alertMsg(`🎙️ ${added} voice sample${added === 1 ? '' : 's'} copied next to the image.` + (failed ? ` ${failed} failed.` : ''), failed ? 'warn' : 'success');
        else alertMsg('❌ Could not copy the audio. Check the folder permission.', 'error');
    }

    async function removeVoiceSample(imageName, audioName) {
        if (!confirm(`Delete this voice sample from the folder?\n${audioName}`)) return;
        try {
            await currentHandle.removeEntry(audioName);
            const lk = sfx(imageName, audioName), la = voiceLabels.get(imageName);
            if (la && la[lk]) { delete la[lk]; if (!Object.keys(la).length) voiceLabels.delete(imageName); }
            voiceIndex.set(imageName, samplesOf(imageName).filter(n => n !== audioName));
            if (!voiceIndex.get(imageName).length) voiceIndex.delete(imageName);
            if (cardAudioKey === imageName + '|' + audioName) stopCardAudio();
            refreshAll(imageName);
            alertMsg('🗑️ Voice sample deleted.', 'success');
        } catch (e) { console.error(e); alertMsg('❌ Could not delete the sample. Check the folder permission.', 'error'); }
    }

    /* ---------------- rename / delete hooks ---------------- */
    function onRename(oldName, newName) {
        const list = samplesOf(oldName);
        if (!list.length || !currentHandle) return;
        const dir = currentHandle, newBase = baseOf(newName);
        const moved = list.map(a => {
            const m = a.match(SAMPLE_RE);
            return m ? newBase + (m[2] ? '.voice' + m[2] : '') + m[3] : a;
        });
        voiceIndex.delete(oldName);
        if (voiceLabels.has(oldName)) { voiceLabels.set(newName, voiceLabels.get(oldName)); voiceLabels.delete(oldName); }
        voiceIndex.set(newName, moved);                      // the index changes now; the files follow in the background
        if (cardPick.has(oldName)) { cardPick.set(newName, cardPick.get(oldName)); cardPick.delete(oldName); }
        const job = (async () => {
            for (let i = 0; i < list.length; i++) {
                if (list[i] === moved[i]) continue;
                try {
                    try { await dir.getFileHandle(moved[i]); console.warn('[Voice] target exists, kept:', moved[i]); moved[i] = list[i]; continue; } catch (e) {}
                    const src = await (await dir.getFileHandle(list[i])).getFile();
                    const fh = await dir.getFileHandle(moved[i], { create: true });
                    const w = await fh.createWritable(); await w.write(src); await w.close();
                    await dir.removeEntry(list[i]);
                } catch (e) { console.warn('[Voice] could not move', list[i], e); moved[i] = list[i]; }
            }
            voiceIndex.set(newName, moved.slice());
        })();
        pending.push(job);
        job.finally(() => { pending = pending.filter(p => p !== job); });
    }

    async function onDelete(imageName) {                      // called by deleteCurrentImage() after the image is gone
        const list = samplesOf(imageName);
        for (const a of list) { try { await currentHandle.removeEntry(a); } catch (e) {} }
        voiceIndex.delete(imageName);
        voiceLabels.delete(imageName);
        cardPick.delete(imageName);
        stopCardAudio();
    }

    /* ---------------- playback ---------------- */
    async function fileUrl(audioName) {
        if (pending.length) await Promise.allSettled(pending);
        const fh = await currentHandle.getFileHandle(audioName);
        return URL.createObjectURL(await fh.getFile());
    }

    function stopCardAudio() {
        if (cardAudio) { try { cardAudio.pause(); } catch (e) {} cardAudio.removeAttribute('src'); }
        if (cardAudioUrl) { try { URL.revokeObjectURL(cardAudioUrl); } catch (e) {} }
        cardAudioUrl = null; cardAudioKey = null;
        document.querySelectorAll('.voice-card-btn.playing').forEach(b => { b.classList.remove('playing'); paintCardBtn(b.closest('.grid-item-wrapper')); });
    }

    function pauseDetailAudios() { document.querySelectorAll('#voice-list audio').forEach(a => { try { a.pause(); } catch (e) {} }); }

    async function toggleCardPlay(wrapper) {
        const name = activeName(wrapper);
        const list = entriesOf(name);
        if (!list.length) return;
        const gk = groupPrimary(name);
        const idx = Math.min(cardPick.get(gk) || 0, list.length - 1);
        const key = list[idx].owner + '|' + list[idx].audio;
        if (cardAudioKey === key) { stopCardAudio(); return; }
        stopCardAudio();
        pauseDetailAudios();
        try {
            cardAudioUrl = await fileUrl(list[idx].audio);
            cardAudioKey = key;
            if (!cardAudio) cardAudio = new Audio();
            cardAudio.src = cardAudioUrl;
            cardAudio.onended = () => stopCardAudio();
            cardAudio.onerror = () => { stopCardAudio(); alertMsg('❌ Could not play ' + list[idx].audio, 'error'); };
            await cardAudio.play();
            document.querySelectorAll('.voice-card-btn').forEach(b => { const w = b.closest('.grid-item-wrapper'); if (w) paintCardBtn(w); });
        } catch (e) { console.warn('[Voice] play failed:', e); stopCardAudio(); }
    }

    function nextCardSample(wrapper) {
        const name = activeName(wrapper);
        const list = entriesOf(name);
        if (list.length < 2) return;
        const gk = groupPrimary(name);
        cardPick.set(gk, ((cardPick.get(gk) || 0) + 1) % list.length);
        stopCardAudio();
        document.querySelectorAll('.grid-item-wrapper').forEach(w => paintCardBtn(w));
    }

    /* ---------------- grid card ---------------- */
    function activeName(wrapper) {                           // merge cards show one version at a time: use the one on screen
        const img = wrapper && wrapper.querySelector('.grid-item');
        return (img && img.dataset.filename) || '';
    }

    function paintCardBtn(wrapper) {
        if (!wrapper) return;
        const box = wrapper.querySelector('.voice-card-actions');
        if (!box) return;
        const name = activeName(wrapper);
        const list = entriesOf(name);
        const btn = box.querySelector('.voice-card-btn');
        if (!list.length) { btn.style.display = 'none'; return; }
        const idx = Math.min(cardPick.get(groupPrimary(name)) || 0, list.length - 1);
        const playing = cardAudioKey === list[idx].owner + '|' + list[idx].audio;
        btn.style.display = 'inline-flex';
        btn.classList.toggle('playing', playing);
        btn.textContent = (playing ? '⏹' : '🔊') + (list.length > 1 ? ` ${idx + 1}/${list.length}` : '');
        const lb = getLabel(list[idx].owner, list[idx].audio);
        btn.title = `${lb.title.trim() || list[idx].audio}${lb.subtitle.trim() ? ' - ' + lb.subtitle.trim() : ''}\nClick: ${playing ? 'stop' : 'play'}` + (list.length > 1 ? ' · Right-click: next sample' : '');
    }

    function setupVoiceCard(wrapper) {
        if (!wrapper || wrapper.querySelector('.voice-card-actions')) return paintCardBtn(wrapper);
        const box = document.createElement('div');
        box.className = 'voice-card-actions';
        const stop = fn => e => { e.stopPropagation(); e.preventDefault(); fn(); };

        const play = document.createElement('button');
        play.type = 'button'; play.className = 'voice-card-btn';
        play.onclick = stop(() => toggleCardPlay(wrapper));
        play.oncontextmenu = stop(() => nextCardSample(wrapper));

        const add = document.createElement('button');
        add.type = 'button'; add.className = 'voice-card-btn vc-hover';
        add.textContent = '🎙️+'; add.title = 'Add a voice sample (the audio is copied next to the image)';
        add.onclick = stop(() => addVoiceSamples(activeName(wrapper)));

        const go = document.createElement('button');
        go.type = 'button'; go.className = 'voice-card-btn vc-hover';
        go.textContent = '📂'; go.title = 'Go to: open the folder with this image selected';
        go.onclick = stop(() => goToImage(activeName(wrapper)));

        box.appendChild(play); box.appendChild(add); box.appendChild(go);
        wrapper.appendChild(box);
        paintCardBtn(wrapper);
    }

    /* ---------------- detail view block ---------------- */
    async function renderDetailVoices(imageName) {
        const list = document.getElementById('voice-list');
        if (!list) return;
        detailUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
        detailUrls = [];
        list.innerHTML = '';
        const names = entriesOf(imageName);
        const count = document.getElementById('voice-count');
        if (count) count.textContent = names.length ? `(${names.length})` : '';
        if (!names.length) {
            list.innerHTML = '<div style="font-size:12px; color:#666; text-align:center; padding:6px;">No voice samples yet. Use “+ Add”.</div>';
            return;
        }
        for (const { owner, audio: audioName } of names) {
            const row = document.createElement('div');
            row.className = 'voice-row';
            const top = document.createElement('div');
            top.className = 'voice-row-top';
            const label = document.createElement('span');
            label.className = 'voice-row-name'; label.textContent = shownTitle(owner, audioName); label.title = audioName + (owner !== imageName ? '  (added to ' + owner + ')' : '');
            const del = document.createElement('button');
            del.type = 'button'; del.className = 'voice-row-del'; del.textContent = '✖'; del.title = 'Delete this sample from the folder';
            del.onclick = () => removeVoiceSample(owner, audioName);
            top.appendChild(label); top.appendChild(del);
            row.appendChild(top);
            const sub = document.createElement('div');           // subtitle, shown under the title (hidden while empty)
            sub.className = 'voice-row-sub'; sub.textContent = getLabel(owner, audioName).subtitle;
            sub.style.display = sub.textContent.trim() ? '' : 'none';
            row.appendChild(sub);
            const edit = document.createElement('div');          // only visible in Edit mode
            edit.className = 'voice-edit';
            const mk = (field, ph) => {
                const inp = document.createElement('input');
                inp.type = 'text'; inp.className = 'voice-label-input'; inp.placeholder = ph;
                inp.value = getLabel(owner, audioName)[field];
                inp.addEventListener('input', () => {
                    setLabel(owner, audioName, field, inp.value);
                    label.textContent = shownTitle(owner, audioName);
                    sub.textContent = getLabel(owner, audioName).subtitle;
                    sub.style.display = sub.textContent.trim() ? '' : 'none';
                });
                return inp;
            };
            edit.appendChild(mk('title', 'Title (default: ' + audioName + ')'));
            edit.appendChild(mk('subtitle', 'Subtitle (optional)'));
            row.appendChild(edit);
            list.appendChild(row);
            try {
                const url = await fileUrl(audioName);
                if (document.getElementById('file-name').value !== imageName) { URL.revokeObjectURL(url); return; }   // another image was opened meanwhile
                detailUrls.push(url);
                const a = document.createElement('audio');
                a.controls = true; a.preload = 'metadata'; a.src = url;
                a.addEventListener('play', () => { stopCardAudio(); list.querySelectorAll('audio').forEach(o => { if (o !== a) o.pause(); }); });
                row.appendChild(a);
            } catch (e) {
                const err = document.createElement('div');
                err.style.cssText = 'font-size:11px; color:#ff8080;'; err.textContent = 'File not found.';
                row.appendChild(err);
            }
        }
    }

    function refreshAll(imageName) {
        document.querySelectorAll('.grid-item-wrapper').forEach(w => paintCardBtn(w));
        const cur = document.getElementById('file-name');
        if (cur && cur.value === imageName && document.getElementById('detail-view').style.display === 'flex') renderDetailVoices(imageName);
    }

    function onDetailOpen(fileName) {
        stopCardAudio();
        pauseDetailAudios();
        renderDetailVoices(fileName);
    }
    function onDetailClose() {
        pauseDetailAudios();
        detailUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
        detailUrls = [];
        const list = document.getElementById('voice-list');
        if (list) list.innerHTML = '';
    }

    /* ---------------- Go to (select the image in the file manager) ---------------- */
    async function resolveRootPath() {
        let root = String((await getPathFromDB(rootHandle.name)) || '').trim().replace(/^"|"$/g, '');
        if (root) return root;
        // No path typed in 📍 Path: find the real folder through a temporary marker file (same trick as the Tag Manager's Go to)
        alertMsg('📍 Looking for this folder on your drives...', 'info');
        const marker = '_tm_locate_' + Date.now().toString(36);
        try {
            const fh = await rootHandle.getFileHandle(marker, { create: true });
            const w = await fh.createWritable(); await w.write('x'); await w.close();
        } catch (e) { return ''; }
        try {
            const r = await fetch('/api/locate_folder', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: rootHandle.name, marker }) });
            const data = await r.json().catch(() => ({}));
            if (data.status === 'success' && data.path) {
                root = data.path;
                await savePathToDB(rootHandle.name, root);   // remembered in 📍 Path for next time (and for the Recycle Bin buttons)
                if (typeof updatePathDisplay === 'function') updatePathDisplay(root);
            }
        } catch (e) { console.warn('[Voice] locate failed:', e); }
        finally { try { await rootHandle.removeEntry(marker); } catch (e) {} }
        return root;
    }

    async function goToImage(imageName) {
        if (!imageName) { alertMsg('Open or pick an image first.', 'warn'); return; }
        if (!isLocal()) { alertMsg('📂 Go to works only on the localhost server (server_max.py).', 'warn'); return; }
        if (!rootHandle || !currentHandle) { alertMsg('Load a folder first.', 'warn'); return; }
        try {
            const root = await resolveRootPath();
            if (!root) { alertMsg('❌ Could not find this folder on disk. Type its real path in 📍 Path first.', 'error'); return; }
            let rel = null;
            try { rel = await rootHandle.resolve(currentHandle); } catch (e) {}
            if (!rel) { alertMsg('❌ Could not work out the sub-folder path.', 'error'); return; }
            const r = await fetch('/api/open_folder', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ root, folder: rel.join('/'), name: imageName })
            });
            const data = await r.json().catch(() => ({}));
            if (r.status === 404) throw new Error('This server does not have this API. Start it with the updated server_max.py.');
            if (!r.ok || data.status === 'error') throw new Error(data.message || ('Server error ' + r.status));
            alertMsg('📂 Opened the folder with the image selected.', 'success');
        } catch (e) { console.error(e); alertMsg('❌ ' + e.message, 'error'); }
    }

    /* ---------------- clear on "Remove Path" ---------------- */
    function clearAll() { stopCardAudio(); voiceIndex = new Map(); voiceLabels = new Map(); cardPick.clear(); onDetailClose(); }

    window.loadVoiceIndex = loadVoiceIndex;
    window.ghSetupVoiceCard = setupVoiceCard;
    window.ghRefreshVoiceCard = paintCardBtn;
    window.ghVoiceRename = onRename;
    window.ghVoiceDelete = onDelete;
    window.ghVoiceDetailOpen = onDetailOpen;
    window.ghVoiceDetailClose = onDetailClose;
    window.ghVoiceClear = clearAll;
    /* Save JSON writes the open image's labels itself; labels edited on OTHER versions of the same merge group go to their own JSON here. */
    window.ghVoiceFlushLabels = async function (savedName) {
        dirtyLabels.delete(savedName);
        for (const img of [...dirtyLabels]) {
            try {
                const jn = baseOf(img) + '.json';
                let data = { file_name: img };
                try { data = JSON.parse(await (await (await currentHandle.getFileHandle(jn)).getFile()).text()); } catch (e) { if (e && e.name !== 'NotFoundError') { if (await exists(jn)) continue; } }
                const l = voiceLabels.get(img);
                if (l && Object.keys(l).length) data.voice_labels = l; else delete data.voice_labels;
                const fh = await currentHandle.getFileHandle(jn, { create: true });
                const w = await fh.createWritable(); await w.write(JSON.stringify(data, null, 2)); await w.close();
                if (typeof currentJsonFiles !== 'undefined') currentJsonFiles.add(jn);
                dirtyLabels.delete(img);
            } catch (e) { console.warn('[Voice] could not save labels of', img, e); }
        }
    };
    window.ghVoiceLabelsFor = img => { const l = voiceLabels.get(img); return l && Object.keys(l).length ? l : undefined; };   // used by Save JSON
    window.ghVoiceAddCurrent = () => addVoiceSamples(document.getElementById('file-name').value);
    window.ghGoToCurrent = () => goToImage(document.getElementById('file-name').value);
})();
