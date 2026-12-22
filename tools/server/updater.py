"""Modular AI Tools - "Check update" button of the index.

check(root)  downloads the current version of the GitHub repository (one zip) and compares it, file by file, with this folder.
apply(root)  writes the files that differ, taken from the SAME zip that was checked. The replaced files are copied to
             backup_update/<date_time>/ first; if one file cannot be written, everything is put back.

Same rules as "Modular AI Tools - Updater.bat": local/ and models/ are never touched, line endings are ignored in the
comparison, tools (.html) that are not installed here are left out, and so are the files only they need.
"""
import io
import os
import re
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.request
import zipfile

REPO = 'shirosaki33/Modular-AI-Tools'
ZIP_URL = 'https://github.com/{}/archive/HEAD.zip'.format(REPO)
TEXT_EXT = {'.html', '.htm', '.js', '.mjs', '.css', '.py', '.bat', '.cmd', '.txt', '.md', '.svg', '.xml', '.yml', '.yaml'}
MAX_ZIP = 300 * 1024 * 1024
# cmd.exe reads a running .bat from the disk line by line: replacing it under a running server could break the window
LAUNCHERS = {'modular ai tools localhost.bat', 'modular ai tools localhost chrome.bat'}

_lock = threading.Lock()
_ready = {'files': None, 'version': ''}      # what the last check found: {path: new content}


def _excluded(p):
    l = p.lower()
    return (l.startswith(('local/', 'models/', '.git', 'backup_')) or l.endswith(('.bak', '.zip', '.tmp'))
            or '..' in l.split('/') or l.startswith('/') or ':' in l or '\\' in l)


def _is_text(p):
    return os.path.splitext(p)[1].lower() in TEXT_EXT


def _norm(p, data):
    return data.replace(b'\r\n', b'\n') if _is_text(p) else data


def _local(root, p):
    return os.path.join(root, *p.split('/'))


def _read(path):
    try:
        with open(path, 'rb') as f:
            return f.read()
    except FileNotFoundError:
        return None


def _fetch(context=None):
    req = urllib.request.Request(ZIP_URL, headers={'User-Agent': 'ModularAITools-Updater', 'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=60, context=context) as r:
        return r.read(MAX_ZIP + 1)


def _curl():
    """The curl of Windows 10/11 checks certificates the way Windows does (it fetches a missing issuer by itself)."""
    system = os.path.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'curl.exe')
    return system if os.path.isfile(system) else shutil.which('curl')


def _fetch_curl(exe):
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, 'repo.zip')
        r = subprocess.run([exe, '--fail', '--location', '--silent', '--show-error', '--max-time', '180',
                            '--user-agent', 'ModularAITools-Updater', '--output', out, ZIP_URL], capture_output=True, timeout=200)
        if r.returncode:
            raise IOError(r.stderr.decode('utf-8', 'replace').strip() or 'curl failed ({})'.format(r.returncode))
        with open(out, 'rb') as f:
            return f.read(MAX_ZIP + 1)


def _download():
    """Python first. Some Windows installs cannot verify GitHub's certificate from Python (CERTIFICATE_VERIFY_FAILED):
    then Windows' curl is used, or the certificate list of the "certifi" package. The certificate is always verified."""
    try:
        data = _fetch()
    except OSError as e:
        if not isinstance(getattr(e, 'reason', e), ssl.SSLCertVerificationError):
            raise
        exe = _curl()
        if exe:
            data = _fetch_curl(exe)
        else:
            try:
                import certifi
            except ImportError:
                raise e
            data = _fetch(ssl.create_default_context(cafile=certifi.where()))
    if len(data) > MAX_ZIP:
        raise IOError('the download is larger than expected')
    return data


def _repo_files(raw):
    """({path: content}, short commit id). GitHub puts everything inside one folder and the commit id in the zip comment."""
    out = {}
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        version = z.comment.decode('ascii', 'ignore')[:7]
        for i in z.infolist():
            p = i.filename.split('/', 1)[1] if '/' in i.filename else ''
            if p and not i.is_dir() and not _excluded(p):
                out[p] = z.read(i)
    if 'index.html' not in out or 'tools/server/server_max.py' not in out:
        raise IOError('the downloaded repository is not complete')
    return out, version


def compare(root, repo):
    """(changed, new, launchers): paths that differ, paths missing here but needed, launcher .bat files that differ."""
    changed, launchers, have, missing = [], [], [], []
    for p, data in repo.items():
        mine = _read(_local(root, p))
        if mine is None:
            if '/' in p:                                    # a missing file of the main folder is a tool (or a readme) not installed here
                missing.append(p)
            continue
        have.append(p)
        if _norm(p, mine) != _norm(p, data):
            (launchers if p.lower() in LAUNCHERS else changed).append(p)
    # a missing script is only needed when a file that is installed here mentions it
    new, queue = [], [p for p in have if _is_text(p)]
    while queue and missing:
        text = repo[queue.pop()].decode('utf-8', 'replace')
        for p in list(missing):
            name = p.rsplit('/', 1)[1]
            stem = name[:-3] if name.endswith('.py') else ''
            if name in text or (stem and re.search(r'(?m)^[ \t]*(?:from|import)[ \t]+' + re.escape(stem) + r'\b', text)):
                missing.remove(p)
                new.append(p)
                if _is_text(p):
                    queue.append(p)
    return sorted(changed), sorted(new), sorted(launchers)


def check(root):
    with _lock:
        _ready['files'] = None
        repo, version = _repo_files(_download())
        changed, new, launchers = compare(root, repo)
        _ready.update(files={p: repo[p] for p in changed + new}, version=version)
        return {'status': 'success', 'version': version, 'changed': changed, 'new': new, 'launchers': launchers,
                'up_to_date': not (changed or new or launchers)}


def apply(root):
    with _lock:
        files = _ready['files']
        if not files:
            raise ValueError('Nothing to update: press "Check update" first.')
        for p, data in files.items():                       # a broken script must never replace the server that runs now
            if p.endswith('.py'):
                compile(data, p, 'exec')
        backup = os.path.join(root, 'backup_update', time.strftime('%Y%m%d_%H%M%S'))
        done = []                                           # (path, existed)
        try:
            for p, data in files.items():
                dst = _local(root, p)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                existed = os.path.isfile(dst)
                if existed:
                    bak = _local(backup, p)
                    os.makedirs(os.path.dirname(bak), exist_ok=True)
                    shutil.copy2(dst, bak)
                if p.lower().endswith(('.bat', '.cmd')):    # cmd needs Windows line endings
                    data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
                tmp = dst + '.update.tmp'
                with open(tmp, 'wb') as f:
                    f.write(data)
                done.append((p, existed))
                os.replace(tmp, dst)
        except Exception:
            for p, existed in done:
                try:
                    if existed:
                        shutil.copy2(_local(backup, p), _local(root, p))
                    elif os.path.isfile(_local(root, p)):
                        os.remove(_local(root, p))
                except OSError:
                    pass
                try:
                    os.remove(_local(root, p) + '.update.tmp')
                except OSError:
                    pass
            raise
        _ready['files'] = None
        return {'status': 'success', 'updated': len(files), 'backup': os.path.relpath(backup, root) if os.path.isdir(backup) else ''}
