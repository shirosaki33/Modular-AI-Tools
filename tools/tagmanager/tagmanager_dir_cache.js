/* =========================================================================
   SAVED FOLDER LIST (fast navigation between folders)
   ---------------------------------------------------------------------
   Remembers the subfolder names of every folder you open, so the dropdowns
   appear right away next time; the disk listing then corrects them.
   Saved in local/tagmanager_cache/<root>.json (localhost), written ONCE when
   the page closes (browsing never writes files). Online it is kept only
   while the page is open. Images and captions are not cached.
========================================================================= */
(function () {
    'use strict';
    const isLocal = () => (typeof window.MAT_IS_LOCAL === 'boolean') ? window.MAT_IS_LOCAL
        : ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
    const trees = new Map();                      // root id -> Promise<{ file, folders: {relPath: [names]}, timer }>

    function tree(root) {
        const id = window.rootHandleKey || root.name;
        if (!trees.has(id)) trees.set(id, (async () => {
            const t = { id, file: `local/tagmanager_cache/${id.replace(/[^\w.\- ]+/g, '_')}.json`, folders: {}, timer: null };
            if (isLocal()) try {
                const r = await fetch('/' + encodeURI(t.file) + '?t=' + Date.now(), { cache: 'no-store' });
                if (r.ok && /json/i.test(r.headers.get('content-type') || '')) {
                    const c = await r.json();
                    if (c && c.id === id && c.folders) t.folders = c.folders;
                }
            } catch (e) {}
            return t;
        })());
        return trees.get(id);
    }
    const relOf = async (root, dir) => ((await root.resolve(dir)) || []).join('/');

    /* Saved subfolders of dir as Map(name -> null), or null when unknown. The disk is not touched: the handle of a
       folder is only asked for when it is opened (loadSubDir), and the disk listing replaces this list right after. */
    async function get(root, dir) {
        if (!root || !dir || window.tmDatasetMode) return null;
        const t = await tree(root), names = t.folders[await relOf(root, dir)];
        if (!names) return null;
        return new Map(names.map(n => [n, null]));
    }

    async function set(root, dir, subdirs) {
        if (!root || !dir || window.tmDatasetMode) return;
        try {
            const t = await tree(root), rel = await relOf(root, dir), names = Array.from(subdirs.keys()).sort();
            if (JSON.stringify(t.folders[rel]) === JSON.stringify(names)) return;
            t.folders[rel] = names;
            t.dirty = true;
        } catch (e) { console.warn('[Folder list]', e); }
    }

    window.addEventListener('pagehide', () => {
        if (!isLocal()) return;
        trees.forEach(p => p.then(t => {
            if (!t.dirty) return;
            t.dirty = false;
            const body = JSON.stringify({ file: t.file, data: { id: t.id, folders: t.folders } });
            try { fetch('/api/save_local_cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60 * 1024 }); } catch (e) {}
        }));
    });

    window.tmDirCache = { get, set };
})();
