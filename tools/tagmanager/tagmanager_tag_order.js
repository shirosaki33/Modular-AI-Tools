/* =========================================================================
   TAG ORDER (🔀) — reorders the tags of the captions with RULE SETS you pick
   ---------------------------------------------------------------------
   Replaces the old 🧐 Dataset Evaluator. No model, no server: it only MOVES
   tags inside each caption — never adds, removes or renames one.

   UI
   - 🔀 button next to the thumbnail slider (bottom of the Dataset list) opens
     a small floating panel (drag by the title).
   - Rule set: pick one, edit its group order, 💾 save under a name, 🗑️ delete.
     Nothing runs automatically and the choice is never global: you pick the
     rules each time you apply them, so other models / datasets are untouched.
   - Apply to: the selected images, or all visible images.
   - The preview says how many images will change and shows the first one that does,
     tag by tag in its group; it follows the selection. 🔀 Apply, ↩ undoes the last one.

   - "Show ▲▼ on the tags" (off by default): every tag of the Active Image list gets, left of the
     ☆, a red ▲ / green ▼ with how many places it will go up / down when 🔀 Apply runs with the chosen
     rule set. A tag that stays where it is has no arrow, so after Apply they are all gone.

   RULE SETS = the order of these groups (a group you leave out goes after the
   listed ones, so nothing is lost):
     meta       quality / score / rating / year / period tags (masterpiece, safe,
                year 2025, newest…) + Danbooru "meta" tags (highres, absurdres…)
     count      1girl, 2boys, 1other, multiple girls, no humans…
     character  Danbooru / e621 category "character"
     series     Danbooru / e621 category "copyright"
     artist     tags starting with @  +  category "artist"
     general    everything else (also tags not found on the sites)
     Danbooru / e621 keep hair, clothes, poses… all in ONE category (general), so these
     parts of it are told apart by the words of the tag (see SUBS). A part that a rule set
     does not list simply stays with general, in its current place:
     people (solo, duo…) · species (e621) · body · hair · eyes · face · clothing · pose ·
     framing (view, focus) · background (place, light) · style (medium, coloring)
     nl         natural-language parts (kept in their current order)
   Built in: "Anima" = meta, count, character, series, artist, then general split in its parts
   (people, species, body, hair, eyes, face, clothing, pose, general, framing, background, style), nl
   (Anima model card: [quality/meta/year/safety] [1girl/1boy/1other] [character]
   [series] [artist] [general tags]; the split of general is ours, not from the card).
   "MOSS" = quality, score, meta, year, character, series, artist, general, nl
   (MOSS-Image user guide; no count group, so 1girl… stays in general; safe / nsfw stay in meta).
   quality, score and year are parts of meta: a rule set that does not list them keeps them in meta.
   Inside each group the current order of the
   tags is kept.  Tags are classified with the Danbooru / e621 cache first; only
   tags that are not cached are looked up on the sites.
   MASTER TOKEN: if the FIRST tag of a caption is not a known tag (not a fixed
   rule, not found on Danbooru / e621) it stays first and is never moved.

   STORAGE: 'tag-order-config' = { preset, arrows, presets: [{ name, order: [...] }] }.
========================================================================= */

(function () {
    'use strict';

    const CFG_KEY = 'tag-order-config';
    const $ = id => document.getElementById(id);
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const alert_ = (msg, type) => { if (typeof window.showAlert === 'function') window.showAlert(msg, type || 'info'); };

    const G_META = 0, G_COUNT = 1, G_CHAR = 2, G_SERIES = 3, G_ARTIST = 4, G_GENERAL = 5, G_NL = 6,
        G_PEOPLE = 7, G_SPECIES = 8, G_BODY = 9, G_HAIR = 10, G_EYES = 11, G_FACE = 12, G_CLOTHING = 13, G_POSE = 14, G_FRAMING = 15, G_BACK = 16, G_STYLE = 17,
        G_QUALITY = 18, G_SCORE = 19, G_YEAR = 20;                        // optional parts of meta
    const GROUP_NAMES = { meta: G_META, count: G_COUNT, character: G_CHAR, series: G_SERIES, artist: G_ARTIST, general: G_GENERAL, nl: G_NL,
        people: G_PEOPLE, species: G_SPECIES, body: G_BODY, hair: G_HAIR, eyes: G_EYES, face: G_FACE, clothing: G_CLOTHING, pose: G_POSE, framing: G_FRAMING, background: G_BACK, style: G_STYLE,
        quality: G_QUALITY, score: G_SCORE, year: G_YEAR };
    const DEFAULT_SET = 'Anima';
    const BUILTIN = {
        // main groups: Anima model card. The split of general (people … style) is our own choice: the card leaves that order free.
        'Anima': ['meta', 'count', 'character', 'series', 'artist', 'people', 'species', 'body', 'hair', 'eyes', 'face', 'clothing', 'pose', 'general', 'framing', 'background', 'style', 'nl'],
        // MOSS-Image user guide: Quality, Score, Meta, Year, Character, Series, Artist, General (1girl… is general there)
        'MOSS': ['quality', 'score', 'meta', 'year', 'character', 'series', 'artist', 'general', 'nl'] };
    const QUALITY_RE = /^(masterpiece|best quality|good quality|normal quality|low quality|worst quality)$/i;
    const SCORE_RE = /^score[ _]\d+([ _]up)?$/i;
    const YEAR_RE = /^(newest|recent|mid|early|old|year[ _]\d{4})$/i;
    const META_RE = /^(masterpiece|best quality|good quality|normal quality|low quality|worst quality|score[ _]\d+([ _]up)?|safe|sensitive|nsfw|explicit|newest|recent|mid|early|old|year[ _]\d{4}|absurdres|incredibly absurdres|highres|lowres)$/i;
    const COUNT_RE = /^(\d+\+?\s?(girls?|boys?|others?)|multiple (girls|boys|others)|no humans)$/i;

    /* Parts of "general": [group, test], the FIRST match wins. Words are matched at the END of the tag ("black pants" -> pants)
       unless the rule starts with ^. Text in parentheses is ignored: "hatching (texture)" -> hatching. */
    const ends = w => new RegExp(`(^|[ -])(${w})$`), whole = w => new RegExp(`^(${w})$`), starts = w => new RegExp(`^(${w})( |-|$)`);
    const SUBS = [
        // exceptions first (their last word would send them elsewhere), with the e621 spellings
        [G_GENERAL, whole('star|cum .*|.* penetrat.*|penis in .*|.* outline')],
        [G_BODY, whole('(pubic|facial|body|armpit|female pubic|male pubic) hair|nipple outline|mole under (eye|mouth)|(leg|head|foot|hand|arm) markings|head tuft|finger claws|flat chested')],
        [G_HAIR, whole('hair .*|crossed bangs|eyes visible through hair|short hair with long locks')],
        [G_EYES, whole('eyes closed|closed eyes')],
        [G_FACE, whole('mouth closed|mouth open')],
        [G_CLOTHING, whole('thigh highs|fully clothed|clothed (female|male|anthro)|nude (female|male|anthro)|halterneck|highleg|highleg .*|bow ribbon')],
        [G_POSE, whole('own hands together|ass up|smiling at viewer|eye contact')],
        [G_SPECIES, whole('(female|male|muscular|overweight|young|mature) anthro')],
        [G_PEOPLE, whole('solo|solo focus|duo|trio|group|couple|male focus|female focus|hetero|yuri|yaoi|siblings|sisters|brothers|twins|crowd|male|female|males|females|boy|girl|ambiguous gender|intersex|futanari|femboy|gynomorph|andromorph|height difference|size difference|age difference|interracial')],
        [G_SPECIES, whole('anthro|furry|furry female|furry male|feral|biped|quadruped|humanoid|kemono|taur|not furry')],
        [G_FRAMING, ends('focus|out of frame|view|viewpoint|perspective|angle|shot|close-up|depth of field|bokeh|fisheye|foreshortening|vignetting|multiple views|cropped|letterboxed|border|chromatic aberration')],
        [G_FRAMING, whole('full body|upper body|lower body|cowboy shot|portrait|headshot|bust|profile|in profile|pov|male pov|female pov|blurry|blurry foreground|from (side|above|below|behind|back|front|outside)|viewed from .*|straight-on|sideways|motion blur|film grain|lens flare|cropped (legs|torso|arms|head|shoulders)|out-of-frame censoring|different reflection')],
        [G_STYLE, ends('style|coloring|colouring|screencap|screenshot|media|hatching|crosshatching|lineart|line art|sketch|parody|shading|theme|palette|gradient|outline|painting|pixel art|artwork')],
        [G_STYLE, whole('monochrome|greyscale|grayscale|spot color|limited palette|chibi|realistic|photorealistic|3d|comic|manga|4koma|retro artstyle|flat color|no lineart|halftone|screentones|watercolor|cel shading|sepia|high contrast|colorful|partially colored|ukiyo-e|cartoon|toon|pixel art')],
        [G_BACK, ends('background|backdrop|bg|sky|skies|interior|scenery|landscape|cityscape|sunlight|moonlight|lighting|light rays|backlighting|weather')],
        [G_BACK, whole('outdoors|outside|indoors|inside|day|night|sunset|sunrise|dusk|dawn|evening|twilight|clouds?|sun|moon|full moon|stars|starry sky|rain|snow|snowing|fog|mist|shade|shadow|dark|silhouette|trees?|bush|bushes|grass|forest|nature|foliage|plants?|water|ocean|sea|lake|river|beach|sand|mountains?|hills?|fields?|city|town|street|road|alley|buildings?|house|room|bedroom|bathroom|kitchen|classroom|office|hallway|stairs|rooftop|balcony|window|windows|door|doorway|wall|floor|wooden floor|tiles|tile floor|ceiling|curtains|fence|bridge|train station|shop|restaurant|cafe|bar|park|garden|shrine|ruins|vending machine|sparkle|light particles|bed|couch|sofa|chair|table|desk|bench|furniture|power lines|utility pole|lamppost|cherry blossoms|falling petals')],
        [G_POSE, starts('looking|facing|holding|hands?|own hands|arms?|legs?|knees?|feet|foot|fingers?|head|lying|on|sitting|standing|kneeling|squatting|crouching|leaning|bent|walking|running|jumping|flying|floating|falling|stretching|reaching|pointing|waving|carrying|hugging|grabbing|touching|covering|adjusting|lifting|raised|raising|outstretched|spread|crossed|clenched|all|leg|knee|top-down|contrapposto|arched|against|over|under|another\'s|interlocked|midair|spreading|presenting')],
        [G_POSE, whole('pose|posing|action|dynamic pose|fighting stance|battoujutsu stance|v|peace sign|double v|thumbs up|salute|seiza|wariza|indian style|crossed legs|hug|embrace|back turned|thinking|sleeping|dancing|eating|drinking|reading|smoking|fetal position|cheek rest|chin rest|gesture|gestures|akimbo|legs|crawling|princess carry|cuddling|hair flip|selfie|wading|swimming|bathing|showering|t-pose|a-pose')],
        [G_EYES, ends('eyes?|pupils?|sclera|irises|iris|eyelashes|heterochromia|eye reflection|sanpaku|tsurime|tareme|jitome')],
        [G_CLOTHING, starts('no (bra|panties|shoes|socks|pants|shirt|gloves|legwear|headwear|hat)')],
        [G_CLOTHING, ends('animal ears hood|bra straps?')],
        [G_CLOTHING, whole('nude|naked|completely nude|completely naked|mostly nude|topless|bottomless|barefoot|bare feet|clothed|casual|formal|cosplay|undressing|see-through|shirt tucked in|tucked in|sleeveless|strapless|off[ -]shoulder|single bare shoulder|frills|frilled|lace|plaid|striped|floral print|fur trim|zettai ryouiki|midriff|underboob cutout|playboy bunny|maid|nurse|buttons|zipper|sideless outfit|torn clothes|wet clothes|partially clothed|partially nude|absolute territory')],
        [G_HAIR, starts('hair|ahoge|bangs|sidelocks|braids?|twintails|ponytail')],
        [G_HAIR, ends('hair|bangs|ponytails?|twintails|twin tails|braids?|sidelocks|ahoge|bun|buns|double bun|drills|twin drills|bob cut|hime cut|pixie cut|undercut|mohawk|side up|two side up|one side up|hairstyle|forelocks|intakes|highlights|dreadlocks|updo|blonde|streaks|cornrows|afro|bald')],
        [G_FACE, ends('smile|smiling|smirk|grin|frown|pout|blush|blushing|mouth|lips|lipstick|teeth|teeth only|fangs?|tongue|tongue out|tears|crying|expression|expressionless|eyebrows|nose|makeup|make-up|eyeshadow|eyeliner|mascara|freckles|beard|mustache|goatee|stubble|facial hair|whiskers|snout|muzzle|beak|forehead|cheeks|saliva|drooling|face|ahegao|naughty face|scowl|glare|stare|wink|winking|sweatdrops?|jaw|stickers|eyepatch marks|facial marks?|facial markings?')],
        [G_FACE, whole('happy|sad|angry|embarrassed|surprised|scared|serious|annoyed|bored|nervous|shy|sleepy|tired|laughing|screaming|shouting|seductive|smug|confused|worried|evil|crazy|one eye closed|closed eyes|half-closed eyes|sweat|:d|:o|:3|:p|;d|:q|;\\)|:\\)|\\^ \\^|> <|>:\\)|>:\\(|d:|xd|\\+ \\+|o o|@ @|3:|:<|:>|:t|:/')],
        [G_CLOTHING, ends('shirts?|t-shirt|blouse|tops?|crop top|camisole|sweater|sweatshirt|hoodie|cardigan|vest|waistcoat|jackets?|blazer|coats?|trench coat|parka|robe|cloak|cape|capelet|poncho|shawl|dress|sundress|minidress|gown|skirts?|miniskirt|pants|trousers|jeans|denim|leggings|shorts|overalls|jumpsuit|bodysuit|leotard|romper|suit|suits|business suit|tuxedo|uniform|serafuku|gakuran|kimono|yukata|hakama|haori|cheongsam|qipao|hanbok|costume|outfit|clothes|clothing|attire|armor|armour|swimsuit|swimwear|bikini|one-piece|trunks|underwear|undergarments|lingerie|bra|panties|panty|thong|boxers|briefs|fundoshi|sarashi|corset|bustier|garter belt|garter straps|garters?|babydoll|nightgown|pajamas|pyjamas|nightie|apron|socks|kneehighs|stockings|thighhighs|pantyhose|tights|fishnets|legwear|legwarmers|shoes?|footwear|boots|sneakers|loafers|heels|sandals|slippers|flip-flops|geta|mary janes|gloves|gauntlets?|mittens|handwear|armwear|headwear|headgear|eyewear|facewear|neckwear|topwear|bottomwear|hats?|cap|beret|beanie|helmet|hood|hood up|hood down|crown|tiara|headband|hairband|headdress|headpiece|veil|headphones|earphones|scarf|necktie|tie|bowtie|bow|bows|ribbons?|neckerchief|ascot|choker|collar|collars|necklace|pendant|earrings?|jewelry|bracelets?|bangle|ring|rings|anklet|belts?|sash|obi|buckle|suspenders|harness|straps?|pocket|pockets|sleeves?|cuffs|cutout|neckline|turtleneck|hem|glasses|sunglasses|goggles|monocle|eyepatch|mask|bandages?|bandaid|badge|brooch|gem|epaulettes|hairclip|hairpin|scrunchie|print|bag|backpack|handbag|wristwatch|watch|accessory|lift|pull|unbuttoned|open jacket')],
        [G_BODY, starts('dark-skinned|light-skinned|muscular|plump|curvy|slim|slender|pregnant|animal ear|bare|body|pubic')],
        [G_BODY, ends('breasts?|cleavage|sideboob|underboob|nipples?|areolae?|pecs|pectorals|chest|abs|navel|midriff|stomach|belly|waist|hips|thighs?|ass|butt|groin|crotch|back|shoulders?|collarbones?|neck|armpits?|skin|muscles?|mole|moles|scars?|tattoos?|piercings?|markings?|ears?|tails?|wings?|horns?|antlers|halo|claws?|paws?|pawpads|hooves|fur|scales|feathers?|tufts?|fingernails|nails|nail polish|toenails|toes|soles|veins?|pussy|vulva|penis|testicles|balls|anus|genitals|genitalia|cameltoe|bulge|body|bodies|cleft of venus|dimples of venus|thigh gap|skindentation|flat chest|wide hips|loli|shota|mature female|mature male|child|aged up|aged down|tall|short|chubby|overweight|fat|muscular|petite|pregnant|legs|arms|feet|hands|torso')]
    ];
    const subCache = new Map();
    function subGroup(key) {                                            // part of general of a tag; G_GENERAL when no rule knows it
        let g = subCache.get(key);
        if (g === undefined) {
            const k = key.replace(/\s*\([^)]*\)$/, '').trim() || key;
            const hit = SUBS.find(r => r[1].test(k));
            subCache.set(key, g = hit ? hit[0] : G_GENERAL);
        }
        return g;
    }

    let cfg = { preset: DEFAULT_SET, presets: [], arrows: false };
    let busy = false, lastApply = null, previewSeq = 0;

    /* ---------- STYLES ---------- */
    const style = document.createElement('style');
    style.textContent = `
        #btn-tag-order { flex-shrink:0; background:transparent; border:1px solid #444; color:#aaa; border-radius:6px; padding:2px 8px; font-size:14px; cursor:pointer; line-height:20px; margin-left:4px; }
        #btn-tag-order:hover, #btn-tag-order.open { color:#fff; border-color:#00ff99; }
        #to-panel { position:fixed; z-index:9000; display:none; flex-direction:column; width:400px; max-width:calc(100vw - 20px); background:#121212; border:1px solid #1d6e4a; border-radius:10px;
            box-shadow:0 10px 36px rgba(0,0,0,.85); font-size:12px; color:#ddd; }
        #to-panel.open { display:flex; }
        .to-head { display:flex; align-items:center; gap:8px; padding:8px 10px; background:#0d2719; border-bottom:1px solid #1d5c3d; cursor:move; user-select:none; border-radius:10px 10px 0 0; }
        .to-title { font-weight:bold; color:#8fffc9; font-size:13px; flex:1; }
        .to-x { background:transparent; border:none; color:#888; cursor:pointer; font-size:14px; line-height:1; } .to-x:hover { color:#ff5555; }
        .to-body { display:flex; flex-direction:column; gap:7px; padding:10px; }
        .to-row { display:flex; align-items:center; gap:6px; }
        .to-lbl { flex:0 0 70px; color:#8fffc9; font-weight:bold; font-size:11px; }
        .to-row input[type=text], .to-row select { flex:1; min-width:0; font-size:11px; background:#161616; color:#eee; border:1px solid #333; border-radius:4px; padding:3px 5px; }
        .to-row label { display:flex; align-items:center; gap:5px; cursor:pointer; }
        .to-row input[type=radio] { margin:0; accent-color:#00ff99; }
        .to-mini { background:#161616; border:1px solid #444; color:#aaa; border-radius:4px; padding:3px 9px; cursor:pointer; font-size:11px; }
        .to-mini:hover:not(:disabled) { color:#fff; border-color:#888; } .to-mini:disabled { opacity:.4; cursor:default; }
        .to-go { background:#1d6e4a; color:#fff; border:none; border-radius:6px; padding:5px 14px; font-weight:bold; cursor:pointer; }
        .to-go:disabled { opacity:.5; cursor:default; }
        .to-hint { color:#666; font-size:10px; line-height:1.4; }
        .to-prev { background:#0d0d0d; border:1px solid #2a2a2a; border-radius:6px; padding:6px 8px; font-size:11px; line-height:1.5; max-height:220px; overflow-y:auto; word-break:break-word; }
        .to-prev b { color:#8fffc9; } .to-prev .to-old { color:#888; } .to-sum { margin-bottom:3px; }
        .to-move { flex:0 0 34px; margin-right:6px; font-size:11px; font-weight:bold; white-space:nowrap; user-select:none; font-variant-numeric:tabular-nums; }
        .to-up { color:#ff5555; } .to-down { color:#00ff99; }
        .to-grp { display:flex; gap:6px; } .to-grp > b { flex:0 0 62px; font-size:10px; line-height:1.65; } .to-grp > span { min-width:0; }
    `;
    document.head.appendChild(style);

    /* ---------- PERSISTENCE ---------- */
    async function loadCfg() {
        if (typeof window.getSetting !== 'function') return;
        try {
            const c = await window.getSetting(CFG_KEY, null);
            if (c && typeof c === 'object') cfg = { preset: c.preset || DEFAULT_SET, presets: Array.isArray(c.presets) ? c.presets : [], arrows: !!c.arrows };
            if (!allOrders()[cfg.preset]) cfg.preset = DEFAULT_SET;      // the saved rule set no longer exists
        } catch (e) { /* defaults */ }
    }
    const saveCfg = () => { if (typeof window.saveSetting === 'function') window.saveSetting(CFG_KEY, cfg); };

    /* ---------- RULE SETS ---------- */
    function allOrders() {
        const o = Object.assign({}, BUILTIN);
        cfg.presets.forEach(p => { if (p && p.name && Array.isArray(p.order) && !BUILTIN[p.name]) o[p.name] = p.order; });
        return o;
    }
    // group -> position. Groups missing from a rule set go after the listed ones (a tag is never lost).
    function rankFor(name) {
        const listed = (allOrders()[name] || BUILTIN[DEFAULT_SET]).map(s => GROUP_NAMES[s]).filter(v => v != null);
        const full = [], seen = new Set();
        listed.concat([G_META, G_CHAR, G_SERIES, G_ARTIST, G_GENERAL, G_NL]).forEach(g => { if (!seen.has(g)) { seen.add(g); full.push(g); } });
        const rank = []; full.forEach((g, i) => { rank[g] = i; });
        for (let g = G_PEOPLE; g <= G_STYLE; g++) if (rank[g] === undefined) rank[g] = rank[G_GENERAL];   // not listed: stays inside general
        if (rank[G_COUNT] === undefined) rank[G_COUNT] = rank[G_GENERAL];                           // same for count
        [G_QUALITY, G_SCORE, G_YEAR].forEach(g => { if (rank[g] === undefined) rank[g] = rank[G_META]; });   // not listed: stays inside meta
        return rank;
    }

    /* ---------- CLASSIFICATION ---------- */
    const isNLTag = t => /^NL:/i.test(t) || !!(window.checkIfNL && window.checkIfNL(t));
    const tagKey = t => t.trim().toLowerCase().replace(/_/g, ' ');
    const isE621 = c => /e621/i.test(String(c.id || c.label || ''));
    // Danbooru: 1 artist · 3 copyright · 4 character · 5 meta.   e621: 1 artist · 3 copyright · 4 character · 5 species · 7 meta.
    function catToGroup(cat, e621) {
        if (cat === 1) return G_ARTIST;
        if (cat === 3) return G_SERIES;
        if (cat === 4) return G_CHAR;
        if (cat === (e621 ? 7 : 5)) return G_META;
        if (e621 && cat === 5) return G_SPECIES;
        return G_GENERAL;
    }
    function fixedGroup(key) {
        if (key.startsWith('@')) return G_ARTIST;
        if (QUALITY_RE.test(key)) return G_QUALITY;
        if (SCORE_RE.test(key)) return G_SCORE;
        if (YEAR_RE.test(key)) return G_YEAR;
        if (META_RE.test(key)) return G_META;
        if (COUNT_RE.test(key)) return G_COUNT;
        return null;
    }
    // A saved entry counts as a real tag when it has posts, a category, or is an alias / deprecated tag of the site.
    function groupFromInfo(info, client) {
        if (!info || info.notFound) return null;
        if (!(info.count > 0) && !info.category && !info.aliasTo && !info.isDeprecated) return null;
        return catToGroup(info.category || 0, isE621(client));
    }
    const notOnSites = new Set();                                      // both sites answered "no such tag": not asked again in this session
    const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
    // Distinct tag keys -> group. Saved tags first (JSON or SQL copy), the sites only for what is not saved.
    async function groupsFor(keys) {
        const clients = [window.danbooruClient, window.e621Client].filter(Boolean);
        const map = new Map(), pending = [], ask = [];
        keys.forEach(k => { const g = fixedGroup(k); if (g == null) ask.push(k); else map.set(k, g); });
        // With the SQL copy the cache starts empty: bring all the tags at once before reading it.
        await Promise.all(clients.map(c => c.need ? withTimeout(Promise.resolve(c.need(ask)).catch(() => null), 15000) : null));
        ask.forEach(k => {
            for (const c of clients) {
                let g = null;
                try { g = groupFromInfo(c.getCachedTag(k), c); } catch (e) { /* next */ }
                if (g === G_GENERAL && !isE621(c) && subGroup(k) === G_GENERAL) {      // only general on Danbooru: e621 may know it as a species
                    try { if (groupFromInfo(window.e621Client.getCachedTag(k), window.e621Client) === G_SPECIES) g = G_SPECIES; } catch (e) { /* stays general */ }
                }
                if (g != null) { map.set(k, g); return; }
            }
            if (!notOnSites.has(k)) pending.push(k);
        });
        let next = 0;
        const worker = async () => {
            while (next < pending.length) {
                const k = pending[next++];
                let answered = 0;
                for (const c of clients) {
                    let info = null;
                    try { info = await withTimeout(c.fetchSingleTagInfo(k, false, true), 8000); } catch (e) { /* next site */ }
                    if (info) answered++;
                    const g = groupFromInfo(info, c);
                    if (g != null) { map.set(k, g); break; }
                }
                if (!map.has(k) && clients.length && answered === clients.length) notOnSites.add(k);
            }
        };
        await Promise.all([worker(), worker()]);
        return map;
    }
    const splitTags = content => String(content || '').split(',').map(t => t.trim()).filter(Boolean);
    // -> [{ t, g }] in the new order; g = 'token' for a first tag that is not a known tag (master / trigger token): it never moves.
    function arrange(content, groups, rank) {
        const parts = splitTags(content), head = [];
        if (parts.length && !isNLTag(parts[0]) && !groups.has(tagKey(parts[0]))) head.push({ t: parts.shift(), g: 'token' });
        const items = parts.map((t, i) => ({ t, i, g: isNLTag(t) ? G_NL : (groups.get(tagKey(t)) ?? G_GENERAL) }));
        items.forEach(x => { if (x.g === G_GENERAL) x.g = subGroup(tagKey(x.t)); if (rank[x.g] === rank[G_GENERAL]) x.g = G_GENERAL; if (rank[x.g] === rank[G_META]) x.g = G_META; });
        items.sort((a, b) => rank[a.g] - rank[b.g] || a.i - b.i);     // stable: keeps the current order inside each group
        return head.concat(items);
    }
    // -> { changes: [{ img, before, after }] (only images whose order changes), first: the arranged tags to show in the preview }
    async function plan(imgs) {
        const keys = new Set();
        imgs.forEach(i => splitTags(i.content).filter(t => !isNLTag(t)).forEach(t => keys.add(tagKey(t))));
        const groups = await groupsFor(Array.from(keys));
        const rank = rankFor(cfg.preset), changes = [];
        let show = null;
        imgs.forEach(img => {
            const items = arrange(img.content, groups, rank), after = items.map(x => x.t).join(', ');
            const moved = after !== splitTags(img.content).join(', ');  // spacing alone is not a change
            if (moved) changes.push({ img, before: img.content, after });
            if (!show || (moved && !show.moved)) show = { img, items, moved };
        });
        return { changes, show };
    }

    /* ---------- TARGETS / APPLY / UNDO ---------- */
    const hasTags = i => i && i.content && String(i.content).replace(/[\s,]/g, '') !== '';
    const selectedImgs = () => (window.TM && window.TM.tags ? window.TM.tags.selectedImages() : []).filter(hasTags);
    const visibleImgs = () => (window.TM && window.TM.tags ? window.TM.tags.visibleImages() : []).filter(hasTags);
    const scope = () => { const r = document.querySelector('input[name=to-scope]:checked'); return r ? r.value : 'selected'; };
    const targets = () => scope() === 'all' ? visibleImgs() : selectedImgs();

    function commit(list, field) {                                      // list: [{ img, before, after }]; writes img.content = x[field]
        const imgs = list.map(x => { x.img.content = x[field]; return x.img; });
        if (typeof window.markDirty === 'function') window.markDirty(imgs);
        if (window.TM && window.TM.emit) window.TM.emit('tags:changed', imgs);
        if (window.TM && window.TM.tags && window.TM.tags.refreshViews) window.TM.tags.refreshViews();
    }
    async function apply() {
        if (busy) return;
        const imgs = targets();
        if (!imgs.length) { alert_(scope() === 'all' ? 'No image with tags in the list.' : 'Select image(s) with tags in the list first.', 'info'); return; }
        if (scope() === 'all' && imgs.length > 1 && !confirm(`Reorder the tags of all ${imgs.length} visible image(s) with "${cfg.preset}"?`)) return;
        busy = true; syncButtons();
        try {
            const before = new Map(imgs.map(i => [i, i.content]));
            const list = (await plan(imgs)).changes.filter(x => x.img.content === before.get(x.img) && (typeof imageFiles === 'undefined' || imageFiles.includes(x.img)));   // edited / closed meanwhile: left alone
            if (!list.length) { alert_(`Nothing to move: the ${imgs.length} image(s) are already in "${cfg.preset}" order.`, 'info'); return; }
            commit(list, 'after');
            lastApply = list;
            alert_(`"${cfg.preset}" order applied to ${list.length} of ${imgs.length} image(s). Remember to save.`, 'success');
            updatePreview();
        } catch (e) {
            console.warn('[TagOrder]', e);
            alert_('Could not reorder: ' + (e.message || e), 'error');
        } finally { busy = false; syncButtons(); }
    }
    function undo() {
        if (!lastApply || !lastApply.length) return;
        const list = lastApply.filter(x => typeof imageFiles === 'undefined' || imageFiles.includes(x.img));   // skip images of a dataset that was closed
        lastApply = null; syncButtons();
        if (!list.length) { alert_('Nothing to undo (the dataset changed).', 'info'); return; }
        commit(list, 'before');
        alert_(`Order restored on ${list.length} image(s).`, 'success');
        updatePreview();
    }

    /* ---------- PANEL ---------- */
    function syncButtons() {
        const g = $('to-go'), u = $('to-undo');
        if (g) { g.disabled = busy; g.textContent = busy ? '…' : '🔀 Apply'; }
        if (u) u.disabled = busy || !lastApply;
    }
    function fillRules() {
        const sel = $('to-sel');
        if (!sel) return;
        const orders = allOrders();
        if (!orders[cfg.preset]) cfg.preset = DEFAULT_SET;
        sel.innerHTML = Object.keys(orders).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
        sel.value = cfg.preset;
        $('to-name').value = cfg.preset;
        $('to-list').value = orders[cfg.preset].join(', ');
        $('to-del').disabled = !!BUILTIN[cfg.preset];
    }
    function saveRules() {
        const name = $('to-name').value.trim();
        const list = $('to-list').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        const bad = list.filter(s => GROUP_NAMES[s] === undefined);
        if (!name) { alert_('Give the rule set a name.', 'warn'); return; }
        if (BUILTIN[name]) { alert_(`"${name}" is built in and cannot be changed — use another name.`, 'warn'); return; }
        if (!list.length || bad.length) { alert_(bad.length ? `Unknown group(s): ${bad.join(', ')}. Use: ${Object.keys(GROUP_NAMES).join(', ')}.` : 'List the groups in the order you want.', 'warn'); return; }
        cfg.presets = cfg.presets.filter(p => p.name !== name).concat([{ name, order: list }]);
        cfg.preset = name;
        saveCfg(); fillRules(); updatePreview();
        alert_(`Rule set "${name}" saved.`, 'success');
    }
    function deleteRules() {
        if (BUILTIN[cfg.preset] || !confirm(`Delete the rule set "${cfg.preset}"?`)) return;
        cfg.presets = cfg.presets.filter(p => p.name !== cfg.preset);
        cfg.preset = DEFAULT_SET;
        saveCfg(); fillRules(); updatePreview();
    }
    function refreshCounts() {
        if (!$('to-n-sel')) return;
        $('to-n-sel').textContent = selectedImgs().length;
        $('to-n-all').textContent = visibleImgs().length;
    }
    const LABELS = { token: 'token', [G_META]: 'meta', [G_COUNT]: 'count', [G_CHAR]: 'character', [G_SERIES]: 'series', [G_ARTIST]: 'artist', [G_GENERAL]: 'general', [G_NL]: 'nl', [G_PEOPLE]: 'people', [G_SPECIES]: 'species', [G_BODY]: 'body', [G_HAIR]: 'hair', [G_EYES]: 'eyes', [G_FACE]: 'face', [G_CLOTHING]: 'clothing', [G_POSE]: 'pose', [G_FRAMING]: 'framing', [G_BACK]: 'background', [G_STYLE]: 'style', [G_QUALITY]: 'quality', [G_SCORE]: 'score', [G_YEAR]: 'year' };
    /* ---------- ▲▼ ON THE TAGS OF THE ACTIVE IMAGE LIST ---------- */
    let moveSeq = 0;
    async function markMoves() {
        const seq = ++moveSeq, list = $('tag-list-vertical'), sum = $('to-move-sum');
        const clear = () => { if (list) list.querySelectorAll('.to-move').forEach(e => e.remove()); if (sum) sum.textContent = ''; };
        if (!cfg.arrows || !list) { clear(); return; }
        const imgs = selectedImgs();
        if (!imgs.length) { clear(); return; }
        const moves = new Map();
        try {
            // The list shows the tags of the selected images joined, first image first: compare that list before / after.
            const after = new Map((await plan(imgs)).changes.map(x => [x.img, x.after]));
            if (seq !== moveSeq) return;
            const now = new Set(), then = new Set();
            imgs.forEach(i => { splitTags(i.content).forEach(t => now.add(t)); splitTags(after.has(i) ? after.get(i) : i.content).forEach(t => then.add(t)); });
            const pos = new Map(Array.from(now).map((t, i) => [t, i]));
            Array.from(then).forEach((t, i) => moves.set(t, pos.get(t) - i));      // > 0 goes up, < 0 goes down
        } catch (e) { console.warn('[TagOrder] arrows', e); if (seq === moveSeq) clear(); return; }
        list.querySelectorAll('.tag-row').forEach(row => {
            const left = row.querySelector('.tag-row-left');
            if (!left || row._tmTag === undefined || row.classList.contains('ghost')) return;
            let el = left.querySelector('.to-move');
            const n = moves.get(row._tmTag) || 0;
            if (!n) { if (el) el.remove(); return; }                      // nothing to show: the row stays as it is
            if (!el) { el = document.createElement('span'); left.prepend(el); }
            el.className = 'to-move ' + (n > 0 ? 'to-up' : 'to-down');
            el.textContent = n > 0 ? `▲ ${n}` : `▼ ${-n}`;
            el.title = `Tag order "${cfg.preset}": goes ${n > 0 ? 'up' : 'down'} ${Math.abs(n)} place(s)`;
        });
        if (sum) {
            const v = Array.from(moves.values()), up = v.filter(n => n > 0).length, down = v.filter(n => n < 0).length;
            sum.innerHTML = up || down ? `<span class="to-up">▲ ${up}</span> <span class="to-down">▼ ${down}</span> tag(s)` : 'nothing to move';
        }
    }
    let prevTimer = null;
    function queuePreview() {                                           // selection / tags changed while the panel is open
        const p = $('to-panel');
        if (!p || !p.classList.contains('open')) return;
        clearTimeout(prevTimer);
        prevTimer = setTimeout(updatePreview, 150);
    }
    async function updatePreview() {
        const box = $('to-prev');
        if (!box) return;
        markMoves();
        refreshCounts();
        const seq = ++previewSeq, imgs = targets();
        if (!imgs.length) { box.innerHTML = '<span class="to-old">Select image(s) with tags to see a preview.</span>'; return; }
        const wait = setTimeout(() => { if (seq === previewSeq) box.innerHTML = '<span class="to-old">Checking the tags…</span>'; }, 300);
        try {
            const { changes, show } = await plan(imgs);
            if (seq !== previewSeq) return;
            const rows = [];
            show.items.forEach(x => { const r = rows[rows.length - 1]; if (r && r.g === x.g) r.t.push(x.t); else rows.push({ g: x.g, t: [x.t] }); });
            box.innerHTML = `<div class="to-sum">${changes.length ? `<b>${changes.length} of ${imgs.length}</b> image(s) will change` : `Nothing to move: ${imgs.length} image(s) already in "${esc(cfg.preset)}" order`}</div>`
                + `<div class="to-old">${esc(show.img.name || '')}${show.moved ? ' — new order' : ''}</div>`
                + rows.map(r => `<div class="to-grp"><b>${LABELS[r.g]}</b><span>${esc(r.t.join(', '))}</span></div>`).join('');
        } catch (e) { console.warn('[TagOrder] preview', e); if (seq === previewSeq) box.textContent = 'Could not check the tags: ' + (e.message || e); }
        finally { clearTimeout(wait); }
    }
    function build() {
        if ($('to-panel')) return;
        const p = document.createElement('div');
        p.id = 'to-panel';
        p.innerHTML = `
            <div class="to-head" id="to-head"><span class="to-title">🔀 Tag order</span><button class="to-x" id="to-close" title="Close">✕</button></div>
            <div class="to-body">
                <div class="to-row"><span class="to-lbl">Rule set</span><select id="to-sel"></select></div>
                <div class="to-row"><span class="to-lbl">Name</span><input type="text" id="to-name" spellcheck="false" placeholder="name of the rule set"></div>
                <div class="to-row"><span class="to-lbl">Group order</span><input type="text" id="to-list" spellcheck="false" placeholder="meta, count, character, series, artist, general, nl"></div>
                <div class="to-row"><span class="to-lbl"></span><button class="to-mini" id="to-save" title="Save under this name (a new name makes a new rule set)">💾 Save</button><button class="to-mini" id="to-del" title="Delete this rule set (Anima and MOSS are built in)">🗑️ Delete</button></div>
                <div class="to-hint">groups: meta · count (1girl…) · character · series · artist · general · nl (natural language). Optional parts of meta: quality · score · year. Optional parts of general: count · people · species · body · hair · eyes · face · clothing · pose · framing · background · style — a part left out stays in general.<br>Anima: the main groups follow the official model card; the order of the parts of general is our own choice (the card leaves it free).</div>
                <div class="to-row"><span class="to-lbl">Apply to</span>
                    <label><input type="radio" name="to-scope" value="selected" checked> Selected (<span id="to-n-sel">0</span>)</label>
                    <label><input type="radio" name="to-scope" value="all"> All visible (<span id="to-n-all">0</span>)</label></div>
                <div class="to-row"><span class="to-lbl">Arrows</span>
                    <label title="In the Active Image list, left of the star: how many places each tag will go up (red) or down (green) when you apply"><input type="checkbox" id="to-arrows" style="margin:0;accent-color:#00ff99;"> Show <span class="to-up">▲</span><span class="to-down">▼</span> on the tags</label><span id="to-move-sum" style="margin-left:auto;font-size:11px;color:#888;"></span></div>
                <div class="to-prev" id="to-prev"></div>
                <div class="to-row"><button class="to-go" id="to-go">🔀 Apply</button><button class="to-mini" id="to-undo" disabled title="Undo the last apply">↩ Undo</button></div>
            </div>`;
        document.body.appendChild(p);
        $('to-close').onclick = () => toggle(false);
        $('to-sel').onchange = () => { cfg.preset = $('to-sel').value; saveCfg(); fillRules(); updatePreview(); };
        $('to-arrows').checked = cfg.arrows;
        $('to-arrows').onchange = () => { cfg.arrows = $('to-arrows').checked; saveCfg(); markMoves(); };
        $('to-save').onclick = saveRules;
        $('to-del').onclick = deleteRules;
        $('to-go').onclick = apply;
        $('to-undo').onclick = undo;
        p.querySelectorAll('input[name=to-scope]').forEach(r => r.onchange = updatePreview);
        ['to-name', 'to-list'].forEach(id => { $(id).addEventListener('keydown', e => e.stopPropagation()); $(id).addEventListener('keyup', e => e.stopPropagation()); });
        $('to-head').addEventListener('mousedown', e => {                 // drag by the title bar
            if (e.target.closest('button')) return;
            const r = p.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
            const move = ev => { p.style.left = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - ox)) + 'px'; p.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - oy)) + 'px'; p.style.right = 'auto'; p.style.bottom = 'auto'; };
            const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
            document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
            e.preventDefault();
        });
        p.style.right = '16px'; p.style.bottom = '16px';
    }
    function toggle(on) {
        build();
        const p = $('to-panel');
        const open = on == null ? !p.classList.contains('open') : on;
        p.classList.toggle('open', open);
        const b = $('btn-tag-order'); if (b) b.classList.toggle('open', open);
        if (open) {
            fillRules(); syncButtons();
            const sel = selectedImgs().length;
            const r = document.querySelector(`input[name=to-scope][value=${sel ? 'selected' : 'all'}]`); if (r) r.checked = true;
            updatePreview();
        }
    }
    window.toggleTagOrder = toggle;

    /* ---------- BUTTON NEXT TO THE THUMB SLIDER ---------- */
    function injectButton() {
        if ($('btn-tag-order')) return true;
        const slider = $('thumb-slider');
        if (!slider || !slider.parentElement) return false;
        const row = slider.parentElement;
        // The 🖼️ icon on the right of the slider is removed to make room (as before).
        const last = row.lastElementChild;
        if (last && last !== slider && last.tagName === 'SPAN' && last.textContent.trim() === '🖼️') last.remove();
        const btn = document.createElement('button');
        btn.id = 'btn-tag-order';
        btn.textContent = '🔀';
        btn.title = 'Tag order — reorder the tags of the captions with a rule set you pick (Anima, MOSS).';
        btn.onclick = () => toggle();
        row.appendChild(btn);
        return true;
    }

    /* ---------- BOOT ---------- */
    window.addEventListener('DOMContentLoaded', async () => {
        await loadCfg();
        let tries = 0;
        const t = setInterval(() => { if (injectButton() || ++tries > 40) clearInterval(t); }, 50);
        if (window.TM && typeof window.TM.on === 'function') {
            window.TM.on('dataset:loaded', () => { lastApply = null; syncButtons(); });
            ['render:list', 'render:editor', 'tags:changed'].forEach(ev => window.TM.on(ev, queuePreview));
            window.TM.on('render:editor', markMoves);                    // also with the panel closed
        }
    });
})();
