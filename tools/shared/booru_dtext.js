/* ---------- DText (Danbooru / e621 wiki markup) -> HTML ----------
   One converter for the Tag Manager and the Prompt Helper. Only the drawing is done here: the wikis stay saved
   as the raw text of the site.
   BooruDText.html(text, host)  host = danbooru.donmai.us | e621.net | e926.net (where the links point to) */
(function () {
    'use strict';
    const LINK = 'color:#4db8ff; text-decoration:none; font-weight:bold;';
    const URLS = 'color:#4db8ff; text-decoration:underline;';
    const IMG = 'color:#00ff99; text-decoration:none; font-weight:bold; background:#0d2a18; padding:2px 6px; border-radius:4px; border:1px solid #00aa66; white-space:nowrap;';
    const INLINE = { b: ['<b>', '</b>'], i: ['<i>', '</i>'], u: ['<u>', '</u>'], s: ['<s>', '</s>'], sup: ['<sup>', '</sup>'], sub: ['<sub>', '</sub>'],
        tn: ['<span style="color:#999; font-size:0.9em;">', '</span>'], color: ['', '</span>'] };
    const CELLS = { table: 1, thead: 1, tbody: 1, tr: 1 };
    const COLORS = { artist: '#f2ac08', character: '#33cc33', char: '#33cc33', copyright: '#dd66dd', copy: '#dd66dd', species: '#ed5d1f', spec: '#ed5d1f', lore: '#55aa55', invalid: '#ff5555', meta: '#eeeeee' };
    // "topic #123" -> page of the site
    const IDS = { pool: 'pools', topic: 'forum_topics', forum: 'forum_posts', comment: 'comments', user: 'users', artist: 'artists', wiki: 'wiki_pages', note: 'notes',
        favgroup: 'favorite_groups', alias: 'tag_aliases', implication: 'tag_implications', bur: 'bulk_update_requests', set: 'post_sets' };
    const attr = s => String(s).replace(/"/g, '%22').replace(/'/g, '%27');

    function html(text, host) {
        if (!text) return '';
        host = host || 'danbooru.donmai.us';
        const e6 = /e(621|926)\.net$/.test(host), base = 'https://' + host;
        const kept = [];
        const keep = h => '\u0001' + (kept.push(h) - 1) + '\u0001';   // finished pieces: the next rules do not touch them
        const link = (url, label, style) => keep(`<a href="${attr(url.replace(/^https?/i, x => x.toLowerCase()))}" target="_blank" rel="noopener" style="${style || URLS}">${draw(label)}</a>`);
        const full = u => u.startsWith('/') ? base + u : u;
        const wikiUrl = t => e6 ? `${base}/wiki_pages/show_or_new?title=${t}` : `${base}/wiki_pages/${t}`;
        const plain = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        const slug = s => encodeURIComponent(plain(s).trim().toLowerCase().replace(/[\s_]+/g, '_'));
        // the point / comma / bracket after an address belongs to the sentence
        const cut = u => {
            let end = '';
            for (;;) {
                const m = u.match(/(?:&gt;|&lt;|[.,;:!?'*])$/);
                if (m) { end = m[0] + end; u = u.slice(0, -m[0].length); continue; }
                if (u.endsWith(')') && u.split(')').length > u.split('(').length) { end = ')' + end; u = u.slice(0, -1); continue; }
                return [u, end];
            }
        };

        let s = String(text).replace(/[\u0001\u0002]/g, '').replace(/\r\n?/g, '\n')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        s = s
            .replace(/\[include=[^\]\n]*\]/gi, '')   // shared e621 boxes: their text is not part of the wiki
            .replace(/\[nodtext\]([\s\S]*?)\[\/nodtext\]/gi, (m, a) => keep(a.replace(/\n/g, '<br>')))
            .replace(/\[code[^\]\n]*\]\n?([\s\S]*?)\[\/code\]/gi, (m, a) => keep(`<code style="background:#1c1c1c; padding:1px 5px; border-radius:3px; white-space:pre-wrap;">${a}</code>`))
            .replace(/&lt;(\/?)(b|i|u|s|em|strong)&gt;/gi, (m, c, t) => `[${c}${({ em: 'i', strong: 'b' })[t.toLowerCase()] || t}]`)
            .replace(/&lt;br\s*\/?&gt;|\[br\]/gi, '\n')
            .replace(/&lt;a href="(https?:\/\/[^"\s]+)"[^\n]*?&gt;([^\n]*?)&lt;\/a&gt;/gi, (m, u, l) => link(u, l.trim()))
            // "label":[address]   "label":address   "label":/path   "label":#section
            .replace(/"([^"\n]+)":\s?\[((?:https?:\/\/|\/|#)[^\]\s\u0001]+)\]/gi, (m, a, u) => u[0] === '#' ? a : link(full(u), a))
            .replace(/"([^"\n]+)":\s?((?:https?:\/\/|\/(?!\/))(?:[^\s"\u0001\[\]]|\[\w+\](?=[=\[]))+)/gi, (m, a, u) => { const c = cut(u); return link(full(c[0]), a) + c[1]; })
            .replace(/"([^"\n]+)":#[\w-]+/g, '$1')
            // [address](label)   [label](address)   [address label]   [url=address]label[/url]   [url]address[/url]   <address>
            .replace(/\[(https?:\/\/[^\]\s\u0001]+)\]\(([^)\n]+)\)/gi, (m, u, a) => link(u, a))
            .replace(/\[([^\[\]\n]+)\]\(((?:https?:\/\/|\/)[^\s)\u0001]*(?:\([^\s)\u0001]*\)[^\s)\u0001]*)*)\)/gi, (m, a, u) => link(full(u), a))
            .replace(/\[(https?:\/\/[^\s\]\u0001]+)\s+([^\]\n]+)\]/gi, (m, u, a) => link(u, a))
            .replace(/\[url='?(https?:\/\/[^\]\s\u0001]+?)'?\]([\s\S]*?)\[\/url\]/gi, (m, u, a) => link(u, a))
            .replace(/\[url\]\s*(https?:\/\/[^\[\s\u0001]+)\s*\[\/url\]/gi, (m, u) => link(u, u))
            .replace(/&lt;(https?:\/\/(?:(?!&gt;)[^\s\u0001])+)&gt;/gi, (m, u) => link(u, u))
            // [[tag]]   [[tag|label]]   [[Makima (Chainsaw Man)|]] = "Makima"   [[page#section|label]]
            .replace(/\[ ?\[\s*(\|_\||[^|\]\n]+?)\s*(?:(\|)\s*([^\]\n]*?)\s*)?\] ?\]/g, (m, tag, bar, label) => {
                let sec = '';
                const h = tag.match(/^(.+?)#([\w-]+)$/);
                if (h) { tag = h[1]; sec = h[2]; }
                if (e6 && tag[0] === '#') return label || tag.slice(1).replace(/_/g, ' ');   // section of the same page
                const name = tag.replace(/_/g, ' ');
                const shown = label || (bar ? name.replace(/\s*\([^()]*\)$/, '') || name : name);
                return link(wikiUrl(slug(tag)) + (sec ? '#' + (e6 ? '' : 'dtext-') + sec.toLowerCase() : ''), shown, LINK);
            })
            // {{search}}   {{search|label}}
            .replace(/\{\{ *([^|}\n]+?) *(?:\| *([^}\n]*?) *)?\}\}/g, (m, q, label) => link(`${base}/posts?tags=${encodeURIComponent(plain(q))}`, label || q, LINK))
            .replace(/https?:\/\/[^\s"\u0001\[\]]+/gi, u => { const c = cut(u); return /^https?:\/\/.+/i.test(c[0]) ? link(c[0], c[0]) + c[1] : u; })
            // pictures and numbers
            .replace(/(?:!post *#|\[ *post *# *|\bpost *# *|\bpost:|\bthumb *# *)(\d+)(?: *\])?/gi, (m, n) => link(`${base}/posts/${n}`, `📸 IMG #${n}`, IMG))
            .replace(/(?:!|\bmedia )?\basset *#(\d+)/gi, (m, n) => link(`${base}/media_assets/${n}`, `🖼️ IMG`, IMG))
            .replace(/\b(pool|topic|forum|comment|user|artist|wiki|note|favgroup|alias|implication|bur|set) #(\d+)/gi, (m, t, n) => link(`${base}/${IDS[t.toLowerCase()]}/${n}`, m))
            .replace(/\bpixiv #(\d+)/gi, (m, n) => link(`https://www.pixiv.net/artworks/${n}`, m));

        let out = draw(s, true);
        for (let i = 0; i < 6 && out.includes('\u0001'); i++) out = out.replace(/\u0001(\d+)\u0001/g, (m, n) => kept[n]);
        return out;
    }

    /* Formatting tags, headings, lists, tables. Every tag opened here is closed here, so a wrong text can not break the card. */
    function draw(s, blocks) {
        let out = '';
        const stack = [];
        const has = n => stack.some(x => x.n === n);
        const pop = () => { out += stack.pop().end; };
        const open = (n, a, z, wall) => { out += a; stack.push({ n, end: z, wall: !!wall }); };
        const closeInline = () => { while (stack.length && INLINE[stack[stack.length - 1].n]) pop(); };
        const closeTo = n => {
            for (let i = stack.length - 1; i >= 0; i--) {
                if (stack[i].n === n) { while (stack.length > i) pop(); return; }
                if (stack[i].wall && !CELLS[n] && !/^(t[dh]|quote|details)$/.test(n)) return;
            }
        };
        const B = '\u0002';
        const RE = /\[(\/?)(b|i|u|s|sup|sub|tn|color|spoilers?|quote|expand|section|table|ltable|thead|tbody|body|tr|td|th|hr|center)((?:[=,][^\]\n]*| +\w+=[^\]\n]*)?)\]/gi;
        const inTable = () => stack.length && CELLS[stack[stack.length - 1].n];
        const put = t => { if (!(inTable() && !t.trim())) out += t; };
        const line = t => {
            let last = 0, m;
            const re = new RegExp(RE.source, 'gi');
            while ((m = re.exec(t))) {
                put(t.slice(last, m.index)); last = re.lastIndex;
                const close = !!m[1], arg = m[3].replace(/^[=,]/, '');
                let n = m[2].toLowerCase();
                if (n === 'spoilers') n = 'spoiler';
                if (n === 'ltable') n = 'table';
                if (n === 'body') n = 'tbody';
                if (n === 'expand' || n === 'section') n = 'details';
                if (INLINE[n]) {
                    if (close) { closeTo(n); continue; }
                    let a = INLINE[n][0];
                    if (n === 'color') { const c = arg.trim().toLowerCase(); a = `<span${COLORS[c] || /^(#[0-9a-f]{3,8}|[a-z]+)$/.test(c) ? ` style="color:${COLORS[c] || c}"` : ''}>`; }
                    open(n, a, INLINE[n][1]);
                } else if (!blocks || n === 'center' || n === 'spoiler') {
                    continue;   // spoilers: the text is always shown
                } else if (n === 'hr') {
                    closeInline(); out += `${B}<hr style="border:0; border-top:1px solid #333; margin:8px 0;">${B}`;
                } else if (n === 'quote') {
                    if (close) closeTo(n);
                    else { closeInline(); open(n, `${B}<blockquote style="margin:6px 0; padding:4px 10px; border-left:3px solid #444; color:#bbb;">${B}`, `${B}</blockquote>${B}`, true); }
                } else if (n === 'details') {
                    if (close) { closeTo(n); continue; }
                    closeInline();
                    const opened = /^expanded\b/i.test(arg), title = arg.replace(/^expanded\b[=,]?/i, '').trim();
                    open(n, `${B}<details${opened ? ' open' : ''} style="margin:6px 0; padding:4px 8px; border:1px solid #333; border-radius:4px;"><summary style="cursor:pointer; color:#eee; font-weight:bold;">${title || 'Show'}</summary>${B}`, `${B}</details>${B}`, true);
                } else if (n === 'table') {
                    if (close) closeTo(n);
                    else { closeInline(); open(n, `${B}<table style="border-collapse:collapse; margin:6px 0; font-size:inherit;">${B}`, `${B}</table>${B}`, true); }
                } else if (!has('table')) {
                    out += m[0];
                } else if (close) {
                    closeTo(n);
                } else {
                    const cell = n === 'td' || n === 'th';
                    open(n, `${B}<${n}${cell ? ' style="border:1px solid #333; padding:3px 8px; text-align:left; vertical-align:top;"' : ''}>${B}`, `${B}</${n}>${B}`, true);
                }
            }
            put(t.slice(last));
        };
        if (!blocks) { line(s); while (stack.length) pop(); return out; }

        const block = (n, a, body) => { closeInline(); open(n, B + a, '</div>' + B, true); line(body); closeTo(n); };
        s.split('\n').forEach((t, i) => {
            if (i && !inTable()) out += '\n';
            let m;
            if (!t.trim()) { closeInline(); return; }
            if ((m = t.match(/^\s*h([1-6])(?:#[\w-]+)?\.\s*(.*)$/i))) {
                block('head', '<div style="color:#eee; font-weight:bold; margin-top:12px; margin-bottom:4px; border-bottom:1px solid #333; padding-bottom:4px;">', m[2]);
            } else if ((m = t.match(/^\s*(\*+)\s+(.*)$/))) {
                block('item', `<div style="padding-left:${Math.min(m[1].length, 6) * 14}px; text-indent:-10px;">• `, m[2]);
            } else line(t);
        });
        while (stack.length) pop();
        return out.replace(/[ \n]*\u0002[\u0002 \n]*/g, '').replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n').replace(/\n/g, '<br>');
    }

    window.BooruDText = { html };
})();
