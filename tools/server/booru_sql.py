"""Modular AI Tools - optional SQL copy of the tag databases (local/booru_sql.db), for fast reading.

The JSON files stay the real database: the auto-fill and the imports only write there. This file is built FROM them with the
"Build SQL database" button of the index. The import (booru_autofill.py) then writes the same changes here too (patch), so it is
not built again every time. It can be deleted at any time.
It holds the tags (danbooru_cache.json, e621_cache.json: one row per tag AND per alias, as the pages keep them in memory) and
the wiki texts (wiki_full.json). The pages ask for what they show instead of loading everything.

Used only while it matches the JSON files (size + date are stored inside). Otherwise the pages read the JSON, as before.
The build runs as a separate process (python booru_sql.py --root <folder>), so the server never freezes.
"""
import argparse
import contextlib
import json
import os
import sqlite3
import sys
import time

DB_NAME = 'booru_sql.db'
SITES = ('danbooru', 'e621')
FILES = ('danbooru_cache.json', 'e621_cache.json', 'wiki_full.json')
SCHEMA = 2
TABLES = '''
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE tags (site INTEGER, k TEXT, n INTEGER, c INTEGER, w TEXT, ts INTEGER, ats INTEGER, wts INTEGER, f INTEGER, a TEXT, x TEXT,
                   PRIMARY KEY (site, k)) WITHOUT ROWID;
CREATE TABLE wiki (site INTEGER, k TEXT, t TEXT, ts INTEGER, f INTEGER);
'''
# made after the rows (faster). They hold everything the list of a page / a search / the aliases of a tag need.
INDEXES = '''
CREATE INDEX wiki_i ON wiki (site, k, ts, f);
CREATE INDEX tags_n ON tags (site, n DESC, k) WHERE n > 0;
CREATE INDEX tags_a ON tags (site, a) WHERE a IS NOT NULL;
'''


def db_path(local):
    return os.path.join(local, DB_NAME)


def signature(local):
    out = []
    for name in FILES:
        try:
            st = os.stat(os.path.join(local, name))
            out.append('{}:{}'.format(st.st_mtime_ns, st.st_size))
        except OSError:
            out.append('-')
    return '|'.join(out)


@contextlib.contextmanager
def _open(path):
    con = sqlite3.connect(path, timeout=20)
    try:
        yield con
    finally:
        con.close()                                         # Windows cannot replace / delete a file that is still open


def info(local):
    """{'ready', 'tags', 'rows', 'built'} or None when there is no file. ready = it matches the JSON files."""
    path = db_path(local)
    if not os.path.isfile(path):
        return None
    try:
        with _open(path) as con:
            m = dict(con.execute('SELECT k, v FROM meta'))
        if int(m['schema']) == SCHEMA:
            return {'ready': m['sig'] == signature(local), 'tags': int(m['tags']), 'rows': int(m['rows']), 'built': int(m['built'])}
    except (sqlite3.Error, KeyError, ValueError):
        pass
    return {'ready': False, 'tags': 0, 'rows': 0, 'built': 0}


# ------------------------------------------------------------------ one tag <-> one row
def _clean(s):
    return s.encode('utf-8', 'replace').decode('utf-8')      # half of an emoji cannot be stored in SQLite


def _decode(k, row):
    n, c, w, ts, ats, wts, f, a, x = row
    if x:
        return json.loads(x)
    e = {}
    if n is not None:
        e['count'] = n
    if c is not None:
        e['category'] = c
    if f & 1:
        e['wikiName'] = k.replace(' ', '_') if w is None else w
    if ts is not None:
        e['ts'] = ts
    if ats is not None:
        e['aliasTs'] = ats
    if wts is not None:
        e['wikiTs'] = wts
    if f & 2:
        e['aliasChecked'] = True
    if f & 4:
        e['wikiChecked'] = True
    if f & 8:
        e['hasWikiInfo'] = bool(f & 16)
    if f & 32:
        e['isDeprecated'] = bool(f & 64)
    if a is not None:
        e['aliasTo'] = a
    return e


def _encode(k, e):
    """Compact columns; an entry that does not fit them exactly is kept whole in x."""
    w = e.get('wikiName')
    f = ((1 if w is not None else 0) | (2 if e.get('aliasChecked') is True else 0) | (4 if e.get('wikiChecked') is True else 0)
         | (8 if 'hasWikiInfo' in e else 0) | (16 if e.get('hasWikiInfo') else 0) | (32 if 'isDeprecated' in e else 0) | (64 if e.get('isDeprecated') else 0))
    a = e.get('aliasTo') or None
    row = (e.get('count'), e.get('category'), None if w == k.replace(' ', '_') else w, e.get('ts'), e.get('aliasTs'), e.get('wikiTs'), f, a, None)
    try:
        if _decode(k, row) == e and all(v is None or isinstance(v, (int, str)) for v in row):
            return row
    except TypeError:
        pass
    n = e.get('count')
    return (n if isinstance(n, int) else None, None, None, None, None, None, f, a if isinstance(a, str) else None, json.dumps(e, ensure_ascii=True))


def _never_confirmed(e):
    return e.get('count') == 0 and e.get('aliasChecked') and not e.get('aliasTo') and not e.get('wikiName')      # dropped by the pages too


def _tag_rows(site, cache):
    """Rows of a cache already expanded with unpack() (one entry per alias)."""
    for k, e in cache.items():
        if isinstance(e, dict) and not _never_confirmed(e):
            yield (site, _clean(k)) + _encode(k, e)


def _wiki_row(site, k, e, broken):
    return (site, _clean(k), _clean(str(e['t'])), int(e.get('ts') or 0), (1 if e.get('m') == 's' else 0) | (2 if broken(e) else 0))


# ------------------------------------------------------------------ reading (the pages)
_COLS = 'n, c, w, ts, ats, wts, f, a, x'


def wiki_index(local):
    """Everything about the saved texts except the text: {site: [[tag, ts, flags]]}. flags: 1 = short summary, 2 = broken summary."""
    out = {s: [] for s in SITES}
    with _open(db_path(local)) as con:
        for site, k, ts, f in con.execute('SELECT site, k, ts, f FROM wiki INDEXED BY wiki_i'):
            out[SITES[site]].append((k, ts, f))
    return out


def wiki_texts(local, site, keys):
    n, out = SITES.index(site), {}
    with _open(db_path(local)) as con:
        for k in keys:
            row = con.execute('SELECT t FROM wiki WHERE site = ? AND k = ?', (n, k)).fetchone()
            if row:
                out[k] = row[0]
    return out


def tags(local, site, keys):
    """{tag: entry} of the tags asked, the main tag of the ones that are an alias, and the aliases that point to them."""
    s, out = SITES.index(site), {}
    with _open(db_path(local)) as con:
        def one(k):
            if k not in out:
                row = con.execute('SELECT {} FROM tags WHERE site = ? AND k = ?'.format(_COLS), (s, k)).fetchone()
                if row:
                    out[k] = _decode(k, row)
            return out.get(k)
        for k in keys:
            e = one(k)
            if e and e.get('aliasTo'):
                one(str(e['aliasTo']).lower().replace('_', ' '))
            for row in con.execute('SELECT k, {} FROM tags INDEXED BY tags_a WHERE site = ? AND a = ?'.format(_COLS), (s, k)):
                out.setdefault(row[0], _decode(row[0], row[1:]))
    return out


def search(local, site, text, limit, ranked=False):
    """Tags with posts whose name contains `text`: [[tag, count, category, alias of, deprecated]]. Most used first; ranked = the names that start
    with the text first, then the ones with a word that starts with it, then the rest (each group: most used first)."""
    s = SITES.index(site)
    with _open(db_path(local)) as con:
        names = []
        if ranked:
            names = [r[0] for r in con.execute('SELECT k FROM tags WHERE site = ? AND k >= ? AND k < ? AND n > 0 ORDER BY n DESC LIMIT ?', (s, text, text + '\U0010ffff', limit))]
            if len(names) < limit // 2:                     # few: one pass over the names that have the text further in
                part = text if len(text) >= 3 else ' ' + text
                more = [r[0] for r in con.execute('SELECT k FROM tags INDEXED BY tags_n WHERE site = ? AND n > 0 AND instr(k, ?) > 0 ORDER BY n DESC LIMIT ?', (s, part, limit * 10))]
                more = [k for k in more if not k.startswith(text)]
                names += sorted(more, key=lambda k: ' ' + text not in k)
            names = names[:limit]
        names = names if ranked else [r[0] for r in con.execute('SELECT k FROM tags INDEXED BY tags_n WHERE site = ? AND n > 0 AND instr(k, ?) > 0 ORDER BY n DESC LIMIT ?', (s, text, limit))]
        out = []
        for k in names:
            e = _decode(k, con.execute('SELECT {} FROM tags WHERE site = ? AND k = ?'.format(_COLS), (s, k)).fetchone())
            out.append((k, e.get('count') or 0, e.get('category') or 0, e.get('aliasTo') or None, bool(e.get('isDeprecated'))))
        return out


def remove(local):
    for p in (db_path(local), db_path(local) + '-journal', db_path(local) + '.tmp', db_path(local) + '.tmp-journal'):
        for left in range(20, -1, -1):
            try:
                os.remove(p)
                break
            except FileNotFoundError:
                break
            except PermissionError:                         # a page is reading it right now
                if not left:
                    raise
                time.sleep(0.1)


# ------------------------------------------------------------------ writing
def _finish(con, sig):
    values = {'schema': SCHEMA, 'sig': sig, 'built': int(time.time() * 1000), 'tags': con.execute('SELECT count(*) FROM tags').fetchone()[0],
              'rows': con.execute('SELECT count(*) FROM wiki').fetchone()[0]}
    con.executemany('INSERT OR REPLACE INTO meta VALUES (?, ?)', [(k, str(v)) for k, v in values.items()])
    con.commit()


def _read(local, name):
    try:
        with open(os.path.join(local, name), 'r', encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}


def build(local):
    """Full build in a temporary file that replaces the old one at the end. Returns a text for the log."""
    from booru_autofill import broken_summary, unpack
    sig = signature(local)
    if not sig.strip('-|'):
        raise ValueError('there are no tag databases in local/ yet')
    path = db_path(local)
    tmp = path + '.tmp'
    for p in (tmp, tmp + '-journal'):
        if os.path.exists(p):
            os.remove(p)
    with _open(tmp) as con:
        con.execute('PRAGMA journal_mode = OFF')            # a temporary file: when it fails it is simply built again
        con.execute('PRAGMA synchronous = OFF')
        con.execute('PRAGMA cache_size = -64000')
        con.executescript(TABLES)
        for s, site in enumerate(SITES):
            cache = unpack(_read(local, FILES[s]))
            con.executemany('INSERT OR REPLACE INTO tags VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', sorted(_tag_rows(s, cache), key=lambda r: r[1]))
            del cache
        wiki = _read(local, FILES[2])
        for s, site in enumerate(SITES):
            con.executemany('INSERT INTO wiki VALUES (?, ?, ?, ?, ?)',
                            [_wiki_row(s, k, e, broken_summary) for k, e in sorted((wiki.get(site) or {}).items()) if isinstance(e, dict) and e.get('t')])
        con.executescript(INDEXES)
        if signature(local) != sig:
            raise ValueError('the JSON files changed while they were being read')
        _finish(con, sig)
    for left in range(20, -1, -1):
        try:
            os.replace(tmp, path)
            break
        except PermissionError:
            if not left:
                raise
            time.sleep(0.1)
    i = info(local)
    return 'built: {:,} tags, {:,} wiki texts'.format(i['tags'], i['rows'])


def patch(local, caches, wiki, changed):
    """After an import: writes only what changed. caches / wiki = the data in memory that was just saved; changed = {'danbooru': set, 'e621': set,
    'w:danbooru': set, 'w:e621': set}. Call it only when the SQL file matched the JSON files before they were written. All or nothing."""
    from booru_autofill import broken_summary, is_real_main, to_key, unpack
    total = 0
    with _open(db_path(local)) as con:
        for s, site in enumerate(SITES):
            cache = caches[site]
            # an alias is stored inside its main tag and takes the data of it: the whole family is written again
            mains, keys = set(), set(changed[site])
            for k in changed[site]:
                e = cache.get(k)
                mains.add(k)
                if isinstance(e, dict) and e.get('aliasTo'):
                    mains.add(to_key(e['aliasTo']))
                old = con.execute('SELECT a FROM tags WHERE site = ? AND k = ?', (s, _clean(k))).fetchone()
                if old and old[0]:
                    mains.add(to_key(old[0]))
            family = {m: [] for m in mains}
            for m in mains:
                family[m] = [r[0] for r in con.execute('SELECT k FROM tags INDEXED BY tags_a WHERE site = ? AND a = ?', (s, _clean(m)))]
            for k in changed[site]:
                e = cache.get(k)
                if isinstance(e, dict) and e.get('aliasTo') and k not in family[to_key(e['aliasTo'])]:
                    family[to_key(e['aliasTo'])].append(k)
            out = {}
            for m, names in family.items():
                keys.add(m)
                keys.update(names)
                e = cache.get(m)
                if not is_real_main(e):
                    continue
                al = [k for k in names if isinstance(cache.get(k), dict) and cache[k].get('aliasTo') and to_key(cache[k]['aliasTo']) == m and k != m]
                if al:
                    main = dict(e, aliases=al, aliasesTs=min((cache[k].get('aliasTs') or cache[k].get('ts') or 0) for k in al))
                    out.update(unpack({m: main}))
            for k in keys:
                if k not in out and isinstance(cache.get(k), dict):
                    out[k] = dict(cache[k])
            for e in out.values():                          # what the JSON file does not keep (see pack())
                if e.get('aliasTo', 1) is None:
                    del e['aliasTo']
                if e.get('isDeprecated') is False:
                    del e['isDeprecated']
            con.executemany('DELETE FROM tags WHERE site = ? AND k = ?', [(s, _clean(k)) for k in keys])
            con.executemany('INSERT OR REPLACE INTO tags VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', _tag_rows(s, out))
            texts, wk = wiki.get(site) or {}, changed['w:' + site]
            con.executemany('DELETE FROM wiki WHERE site = ? AND k = ?', [(s, _clean(k)) for k in wk])
            con.executemany('INSERT INTO wiki VALUES (?, ?, ?, ?, ?)', [_wiki_row(s, k, texts[k], broken_summary) for k in wk if (texts.get(k) or {}).get('t')])
            total += len(keys) + len(wk)
        _finish(con, signature(local))
    return total


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    try:
        print(build(os.path.join(os.path.abspath(ap.parse_args().root), 'local')), flush=True)
    except Exception as err:
        print('{}'.format(err), flush=True)
        sys.exit(1)
