"""Domain-scoped release engine, stdlib only, compatible with Jino Python 3.6.
Read methods never mkdir/open for write/lock. Write methods require exact plan GO.
"""
import base64
import contextlib
import datetime
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tarfile
import time

DOMAIN = 'zhk-dom-umorya.ru'
ORIGIN = 'https://' + DOMAIN
HOME = '/home/users/j/j84938826'
RUNTIME_FILES = ['LICENSE', 'manifest.json', 'src/Exception.php', 'src/PHPMailer.php', 'src/SMTP.php']
TERMINAL = ['verified', 'rolled_back']
MAX_ARCHIVE = 128 * 1024 * 1024
MAX_EXPANDED = 256 * 1024 * 1024
GUARD = b'# END DOM-U-MORYA PERMANENT DOTFILE GUARD v1'
# Packages accept only the current exact policy. Prior revisions are backup/migration baselines.
LEGACY_HTACCESS_SHA256 = '652ea884d02b2a73b7fa026823c4732fd1ccccba1ba11e1c43ee8c19be0e3ee5'
PREVIOUS_HTACCESS_SHA256 = '86a28fe3e086dc73b1e901277080e79df5fbe0e178fcf5644b5a2c7437f877c7'
APPROVED_HTACCESS_SHA256 = '1412dd94ca93a9942cb0f679472294925496ca12c3e4317484b09e3c5f98504a'
CATALOG_HTACCESS_SHA256 = '4fcb98daec1c53d3b5829a9731c202e614d9d83080e67a784a66014a27eb7758'
CATALOG_PUBLIC_FILES = {'index.php', 'index.html', 'api/catalog-view.php', 'api/catalog-plan.php', 'api/lead-core.php'}
CATALOG_RUNTIME_FILES = (CATALOG_PUBLIC_FILES - {'index.html'}) | {'script.js', 'content-model.js', 'api/lead-catalog.php'}
PUBLISHER_RUNTIME_COMMIT = '4f4d43eaf8b06985d23a1f30842e6b7a7b2f3de6'
PUBLISHER_RUNTIME_PACKAGE = '1de47ea3b7c351bf4c13831bb32c8b4504e66f4c03c4a359fdda8cc277cf07ea'
PUBLISHER_RUNTIME_BASELINE = {
    'api/lead-core.php': '066ddc05c3ab016603401a87e771f69198021785bb4d358063f689e3e7bccb66',
    'script.js': '995baf1bc690f855a48fbe617b2d65920f3a7791dc09da196bf23da6c492eb36',
}
PUBLISHER_RUNTIME_LEGAL = {'privacy.html', 'consent-personal-data.html', 'consent-analytics.html'}
# Consent release changes only the guarded lead application. The archive is
# separately pinned and the two planned legal revisions require their old bytes.
PUBLISHER_CONSENT_COMMIT = 'cab942f4c0c2fafdb173ae11be4778cffbf5b532'
PUBLISHER_CONSENT_PACKAGE = 'fa29097ebe353888533e921197d53038d4254f222c8a4ac0a4dd5259b42b9715'
PUBLISHER_CONSENT_BASELINE = {
    'api/lead-core.php': 'e3db1dd6b48499d4adaad933ce6d8374721ad13d83b5a619867c3dc96a06d81c',
}
PUBLISHER_CONSENT_DOCUMENTS = {
    'privacy.html': '45e2b77b7a8317fe5aa5495c36dc49dd43992b5ce0795c5712ac081dd0c38119',
    'consent-analytics.html': '6954f43e0bc2b516522f848f5f330417619427683f7e42713d77f1655fdac94a',
}
# Exact presentation-only package already reviewed and merged in PR #53.
PUBLISHER_PRESENTATION_COMMIT = '537668620c058ffcf7645bba8b5e636e8b21c02a'
PUBLISHER_PRESENTATION_PACKAGE = 'f55e96a7da186add6919c3fef647667e0664b3e32d4f2fc02f54a43d36787305'
PUBLISHER_PRESENTATION_BASELINE = {
    'api/lead-core.php': '2564d8606d1e238f354572122721f851f71003136db7d32e44071d03ef080c4d',
    'script.js': '4c95d84432c77d651376815b8c54fedca891f621f616ad9588e75ccbf8de653b',
}
RUN_FILES = {'receipt.json','package.tar.gz','manifest.json','plan.json','backup.tar.gz','backup.json'}
BACKED_UP_PHASES = {'backed_up','publishing','awaiting_http_verify','verified',
                    'needs_rollback','rolling_back','rolled_back','recovery_required'}

HTTP_MATRIX_CASES = {'full': 236, 'compact': 28}
HTTP_PROGRESS_SECONDS = 900
HTTP_BASELINE_SECONDS = 7 * 86400
HTTP_CRITICAL_FILES = ('index.html', 'privacy.html', 'consent-personal-data.html', 'consent-analytics.html')
UI_PATH = re.compile(
    r'assets/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.(?:avif|css|gif|ico|jpe?g|png|svg|ttf|webp|woff2)'
    r'|favicon(?:-[0-9]+x[0-9]+)?\.(?:ico|png)|apple-touch-icon\.png'
)


def reviewed_publisher_scope(commit, package_sha):
    pair = (commit, package_sha)
    if pair == (PUBLISHER_RUNTIME_COMMIT, PUBLISHER_RUNTIME_PACKAGE):
        return PUBLISHER_RUNTIME_BASELINE, {}
    if pair == (PUBLISHER_CONSENT_COMMIT, PUBLISHER_CONSENT_PACKAGE):
        return PUBLISHER_CONSENT_BASELINE, PUBLISHER_CONSENT_DOCUMENTS
    if pair == (PUBLISHER_PRESENTATION_COMMIT, PUBLISHER_PRESENTATION_PACKAGE):
        return PUBLISHER_PRESENTATION_BASELINE, {}
    raise RuntimeError('Publisher runtime migration requires the exact reviewed commit and archive')


def reviewed_reporting_overlay(before, current, previous_package, package_sha):
    # Gardarika launch (House PR #52) installed these exact shared report files.
    # Keep the historical receipt intact and require full HTTP verification.
    if (previous_package, package_sha) != (PUBLISHER_CONSENT_PACKAGE, PUBLISHER_PRESENTATION_PACKAGE):
        return False
    pairs = {
        'api/lead-report.php': ('09a868d5ccabaf08f70972bf1d770defad94c8458796deb9416fc3d72482d8f4', 'c570608d24433f9dac3a86919f348a807a947fb499321b9ab15ff19af488d6dc', 3797),
        'api/lead-reporting.php': ('ea1328c1297a77b081134b924e7186702069758c2c97947ab118470ca9c2958d', '07751d2d690051879d748388b667241f0d016beba6ea846408e41c58e41ff45b', 14452),
    }
    normalized = json.loads(json.dumps(current))
    for name, (old_sha, new_sha, size) in pairs.items():
        old = before.get('public', {}).get(name, {})
        new = current.get('public', {}).get(name, {})
        if (old.get('sha256') != old_sha or new.get('sha256') != new_sha or new.get('size') != size
            or any(old.get(k) != new.get(k) for k in ('mode', 'uid', 'gid'))):
            return False
        normalized['public'][name] = old
    return normalized == before


def ui_path(name):
    # privacy/privacy.js manages consent and analytics activation.
    return (name in HTTP_CRITICAL_FILES or name in ('styles.css', 'content-model.js', 'privacy/privacy.css')
            or UI_PATH.fullmatch(name) is not None)


def full_http_evidence(evidence):
    matrix = evidence.get('redirect_matrix') or {}
    return (evidence.get('status') == 'PASS' and evidence.get('public_static_files_verified') is True
            and evidence.get('no_post') is True and matrix.get('status') == 'PASS'
            and matrix.get('cases') == HTTP_MATRIX_CASES['full'])


def http_files(manifest, plan, profile):
    files = {n for n in manifest['public_allowlist'] if not n.startswith('.') and not n.endswith('.php')}
    if profile == 'compact':
        files &= set(HTTP_CRITICAL_FILES) | {change['path'] for change in plan['changes']}
    return sorted(files)


def http_profile(plan, *, historical=False):
    profile = plan.get('http_verification', {}).get('profile', 'full')
    # Plans already published under an older classification can still finalize with full.
    if profile == 'compact' and not historical and any(not ui_path(change['path']) for change in plan['changes']):
        return 'full'
    return profile


def ensure(ok, message):
    if not ok:
        raise RuntimeError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True) + '\n').encode()


def digest(value):
    return sha(canonical(value))


def plan_go(plan):
    return 'GO '+plan['action'].upper()+' '+DOMAIN+' '+plan['release_id']+' '+plan['package_sha256']+' PLAN '+plan['sha256']


def check_plan(plan, action, go, policy):
    clone = dict(plan)
    supplied = clone.pop('sha256')
    ensure(supplied == digest(clone) and plan['domain'] == DOMAIN and plan['action'] == action, 'Plan identity mismatch')
    ensure(plan['policy_sha256'] == digest(policy),
           'Policy SHA mismatch: use the exact policy and --quota-evidence from the approved plan '
           '(policy SHA-256 {}, quota evidence SHA-256 {}): STOP'.format(
               plan['policy_sha256'], plan.get('quota_evidence_sha256', 'not recorded in this plan')))
    ensure(go == plan_go(plan), 'Exact owner GO required')


def real(path):
    path = Path(path)
    ensure(path.is_absolute() and path.resolve() == path and not path.is_symlink(), 'Symlink or non-canonical path: STOP')
    return path


def safe_name(name):
    ensure(isinstance(name, str) and name and '\\' not in name and '\x00' not in name
           and not name.startswith('/') and str(PurePosixPath(name)) == name
           and all(p not in ['', '.', '..'] for p in name.split('/')), 'Unsafe archive path')
    return name


def regular(path):
    real(path)
    s = path.lstat()
    ensure(stat.S_ISREG(s.st_mode) and s.st_nlink == 1, 'Expected regular single-link file')
    return path.read_bytes()


def meta(path):
    data = regular(path)
    s = path.stat()
    return dict(sha256=sha(data), size=len(data), mode=stat.S_IMODE(s.st_mode),
                uid=s.st_uid, gid=s.st_gid, mtime_ns=s.st_mtime_ns)


def stable_meta(path):
    return {k: v for k, v in meta(path).items() if k != 'mtime_ns'}


def sync_dir(path):
    fd = os.open(str(path), os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


@contextlib.contextmanager
def parent_fd(path):
    # Walk every ancestor with openat/O_NOFOLLOW; a concurrent symlink swap cannot
    # redirect a write into another domain between path validation and replacement.
    path=Path(path)
    ensure(path.is_absolute(), 'Absolute target required')
    fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY)
    try:
        for part in path.parent.parts[1:]:
            child=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
            os.close(fd);fd=child
        yield fd
    finally:
        os.close(fd)


def safe_unlink(path):
    with parent_fd(path) as fd:
        s=os.stat(path.name,dir_fd=fd,follow_symlinks=False)
        ensure(stat.S_ISREG(s.st_mode) and s.st_nlink==1,'Unsafe unlink target')
        os.unlink(path.name,dir_fd=fd);os.fsync(fd)


def atomic(path, data, mode=0o600, original=None):
    real(path)
    temporary='.'+path.name+'.manager-'+os.urandom(8).hex()
    with parent_fd(path) as directory_fd:
        try:
            target=os.stat(path.name,dir_fd=directory_fd,follow_symlinks=False)
            ensure(stat.S_ISREG(target.st_mode) and target.st_nlink==1,'Unsafe replacement target')
        except FileNotFoundError:
            pass
        fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode,dir_fd=directory_fd)
        try:
            with os.fdopen(fd,'wb') as target:
                os.fchmod(target.fileno(),mode)
                target.write(data);target.flush();os.fsync(target.fileno())
                if original:
                    os.fchown(target.fileno(),original['uid'],original['gid'])
                    os.utime(target.fileno(),ns=(original['mtime_ns'],original['mtime_ns']))
            os.replace(temporary,path.name,src_dir_fd=directory_fd,dst_dir_fd=directory_fd)
            os.fsync(directory_fd)
        finally:
            try:os.unlink(temporary,dir_fd=directory_fd)
            except FileNotFoundError:pass


def mkdir(path):
    real(path)
    if not path.exists():
        with parent_fd(path) as fd:
            os.mkdir(path.name,mode=0o700,dir_fd=fd);os.fsync(fd)
    ensure(path.is_dir() and stat.S_IMODE(path.stat().st_mode) == 0o700, 'Private directory permissions must be 0700')


def pack(files, modes=None):
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode='wb', filename='', mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.USTAR_FORMAT) as archive:
            for name, data in sorted(files.items()):
                safe_name(name)
                member = tarfile.TarInfo(name); member.size = len(data)
                member.mode = (modes or {}).get(name, 0o600); member.mtime = 0
                archive.addfile(member, io.BytesIO(data))
    return out.getvalue()


def unpack(raw):
    ensure(len(raw) <= MAX_ARCHIVE, 'Archive exceeds size budget')
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        total = 0
        for member in archive:
            safe_name(member.name)
            ensure(member.isfile() and not member.pax_headers and member.name not in files, 'Unsafe/duplicate archive member')
            total += member.size
            ensure(len(files) < 2000 and 0 <= member.size <= 64*1024*1024 and total <= MAX_EXPANDED, 'Expanded archive exceeds budget')
            files[member.name] = archive.extractfile(member).read()
    return files


def verify_package(raw, expected_sha, historical=False):
    ensure(re.fullmatch('[a-f0-9]{64}', expected_sha or '') and sha(raw) == expected_sha, 'Package SHA mismatch')
    files = unpack(raw)
    m = json.loads(files.pop('manifest.json'))
    ensure(m['schema'] == 'dom-release/v1' and m['origin'] == ORIGIN, 'Wrong package schema/domain')
    ensure(re.fullmatch('[a-f0-9]{40}', m['commit']) is not None, 'Exact Git commit required')
    names = m['public_allowlist']
    ensure(len(names) == len(set(names)) and names == sorted(names), 'Invalid public allowlist')
    for name in names:
        safe_name(name)
        ensure(not any(p.startswith('.') for p in name.split('/')) or name == '.htaccess', 'Dotfile in package')
        ensure(name != 'manifest.json', 'Reserved name')
    identity = m['runtime_identity']
    ensure(re.fullmatch('[a-f0-9]{64}', identity) is not None, 'Invalid runtime identity')
    expected = set('public/' + n for n in names) | set('private/smtp-runtime/' + identity + '/' + n for n in RUNTIME_FILES)
    ensure(set(files) == set(m['files']) == expected, 'Package allowlist mismatch')
    ensure(all(sha(b) == m['files'][n] for n, b in files.items()), 'Package member SHA mismatch')
    approved_htaccess(files.get('public/.htaccess', b''), baseline=historical)
    if m['files'].get('public/.htaccess') == CATALOG_HTACCESS_SHA256:
        ensure(CATALOG_PUBLIC_FILES <= set(names), 'Catalog route requires the complete compatible application')
    upstream = json.loads(files['private/smtp-runtime/' + identity + '/manifest.json'])
    ensure(upstream['identity'] == identity and set(upstream['files']) == set(RUNTIME_FILES)-{'manifest.json'}, 'Runtime manifest mismatch')
    ensure(sha(json.dumps(upstream['files'], separators=(',', ':')).encode()) == identity, 'Runtime identity mismatch')
    ensure(all(sha(files['private/smtp-runtime/' + identity + '/' + n]) == h for n, h in upstream['files'].items()), 'Runtime source mismatch')
    return m, files


def approved_htaccess(data, baseline=False):
    accepted = [APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256]
    if baseline: accepted.extend([LEGACY_HTACCESS_SHA256, PREVIOUS_HTACCESS_SHA256])
    ensure(sha(data) in accepted,
           'Apache policy differs from the accepted exact revision; separate security scope required')


def certificate_sha256(certificate):
    ensure(isinstance(certificate,bytes) and len(certificate) <= 4096
           and re.fullmatch(rb'\s*-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*',certificate),
           'Exactly one public X.509 certificate required')
    result = subprocess.run(['openssl','x509','-inform','PEM','-outform','DER'],
                            input=certificate,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15)
    ensure(result.returncode == 0 and result.stdout, 'Invalid recipient certificate')
    return sha(result.stdout)


def export_destination(destination):
    ensure(isinstance(destination,str) and destination.startswith('/')
           and not any(c in destination for c in ['\\','\x00','\n','\r'])
           and str(PurePosixPath(destination)) == destination
           and '..' not in PurePosixPath(destination).parts
           and destination.endswith('.cms'), 'Canonical absolute .cms destination required')
    return destination


def export_go(plan):
    return ('GO EXPORT '+DOMAIN+' '+plan['release_id']+' BACKUP '+plan['backup_sha256']
            +' CERT '+plan['certificate_sha256']+' DEST '+sha(plan['destination'].encode())
            +' PLAN '+plan['sha256'])


def check_export_go(plan, go, release_id, backup_sha, certificate, destination):
    # This gate is shared by CLI and worker and runs before opening the backup.
    ensure(isinstance(plan,dict), 'Reviewed export plan required')
    expected_keys={'schema','action','domain','release_id','backup_sha256',
                   'certificate_sha256','destination','sha256'}
    ensure(set(plan)==expected_keys, 'Export plan schema mismatch')
    unsigned=dict(plan); supplied=unsigned.pop('sha256')
    ensure(supplied==digest(unsigned) and plan['schema']=='dom-export/v1'
           and plan['action']=='export' and plan['domain']==DOMAIN, 'Export plan identity mismatch')
    ensure(validate_id(release_id)==plan['release_id']
           and re.fullmatch('[a-f0-9]{64}',backup_sha or '')
           and backup_sha==plan['backup_sha256'], 'Export backup identity mismatch')
    ensure(export_destination(destination)==plan['destination'], 'Export destination differs from approved plan')
    ensure(go==export_go(plan), 'Separate exact owner EXPORT GO required')
    ensure(certificate_sha256(certificate)==plan['certificate_sha256'], 'Export recipient differs from approved plan')


def validate_id(value):
    ensure(re.fullmatch('[a-z0-9][a-z0-9-]{2,63}', value or '') is not None, 'Invalid release ID')
    return value


class Manager:
    def __init__(self, home=HOME, policy=None):
        self.home = real(Path(home))
        self.doc = real(self.home / 'domains' / DOMAIN)
        self.private = real(self.home / '.dom-u-morya')
        self.root = real(self.private / 'manager-v1')
        self.policy = policy
        ensure(isinstance(policy,dict) and policy.get('keep_verified',0)>=2 and policy.get('protect_days',-1)>=0 and policy.get('reserve_bytes',-1)>=0
               and policy.get('quota_mode','required') in ('required','operator_managed'), 'Unsafe policy')

    def runtime(self, identity):
        return real(self.private / 'smtp-runtime' / identity)

    def snapshot(self, identity):
        ensure(self.doc.is_dir() and self.private.is_dir(), 'Existing protected site required')
        ensure(stat.S_IMODE(self.private.stat().st_mode) == 0o700, 'Private root must be 0700')
        public = {}; directories = {}
        for path in sorted(self.doc.rglob('*')):
            real(path)
            name = str(path.relative_to(self.doc))
            if path.is_dir():
                s=path.stat();directories[name] = dict(mode=stat.S_IMODE(s.st_mode), uid=s.st_uid, gid=s.st_gid)
            else:
                public[name] = meta(path)
        ensure(all(n in public for n in ['.envrc', '.htaccess', 'index.html']), 'Protected baseline required')
        approved_htaccess(regular(self.doc / '.htaccess'), baseline=True)
        config = meta(self.private / 'config.php')
        ensure(config['mode'] == 0o600, 'Config must be 0600')
        runtime = {n: meta(self.runtime(identity) / n) for n in RUNTIME_FILES}
        ensure(all(v['mode'] == 0o600 for v in runtime.values()), 'Runtime must be private')
        ensure(all(v['uid'] == os.getuid() for v in list(public.values()) + [config] + list(runtime.values())), 'Foreign file owner: STOP')
        return dict(public=public, directories=directories, config=config, runtime=runtime, runtime_identity=identity)

    def capacity(self, required):
        # The hosting-account quota is not the server filesystem capacity.
        # Legacy policies still require panel evidence; operator-managed mode makes it optional.
        p = self.policy
        mode = p.get('quota_mode', 'required')
        quota = p.get('quota_evidence', {})
        age = time.time() - quota.get('observed_unix', 0)
        confirmed = 0 <= age <= p['quota_max_age_hours']*3600 and quota.get('source') == 'Jino panel' and quota.get('limit_bytes', 0) > 0
        allocated = 0
        for directory, dirs, files in os.walk(str(self.home), followlinks=False):
            for name in files:
                s = (Path(directory)/name).lstat(); allocated += max(s.st_blocks*512, s.st_size)
        fsfree = shutil.disk_usage(str(self.private)).free
        free = max(0, quota.get('limit_bytes', 0) - max(allocated, quota.get('used_bytes', 0)))
        quota_ok = (confirmed and free >= required) if mode == 'required' else (not confirmed or free >= required)
        return dict(quota_mode=mode, quota_confirmed=confirmed, account_used_bytes=allocated,
                    quota_free_bytes=free if confirmed else None,
                    filesystem_free_bytes=fsfree, required_bytes=required,
                    ready=quota_ok and fsfree >= required)

    def run(self, release_id):
        return real(self.root / validate_id(release_id))

    def receipt(self, run):
        return json.loads(regular(run / 'receipt.json'))

    def save(self, run, receipt):
        atomic(run / 'receipt.json', canonical(receipt))

    @contextlib.contextmanager
    def file_lock(self, path, *, create, busy):
        lock = real(path)
        with parent_fd(lock) as directory_fd:
            fd = os.open(lock.name, os.O_RDWR | os.O_NOFOLLOW | (os.O_CREAT if create else 0),
                         0o600, dir_fd=directory_fd)
        try:
            st = os.fstat(fd)
            ensure(stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode) == 0o600
                   and st.st_uid == os.getuid() and st.st_nlink == 1, 'Unsafe lock')
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RuntimeError(busy)
            yield
        finally:
            os.close(fd)

    @contextlib.contextmanager
    def lock(self, publisher_runtime=False):
        with contextlib.ExitStack() as locks:
            if publisher_runtime:
                # Match the publisher's acquisition order. Its existing lock is never created here.
                locks.enter_context(self.file_lock(self.private/'catalog-sync-v1'/'sync.lock',
                    create=False, busy='Concurrent catalog publication: STOP'))
            mkdir(self.root)
            locks.enter_context(self.file_lock(self.root/'lock', create=True, busy='Concurrent manager operation: STOP'))
            yield

    def active_catalog(self):
        state = real(self.private / 'catalog-sync-v1' / 'state.json')
        return state.exists()

    def publisher_runtime_state(self):
        root = self.private/'catalog-sync-v1'
        state_path = real(root/'state.json')
        st = state_path.lstat()
        ensure(stat.S_IMODE(st.st_mode) == 0o600 and st.st_uid == os.getuid()
               and st.st_size <= 2 * 1024 * 1024, 'Unsafe publisher catalog state')
        raw = regular(state_path)
        state = json.loads(raw)
        ensure(isinstance(state, dict) and state.get('schema') == 1 and state.get('publisher_owner') == 'publisher',
               'Publisher catalog state required')
        sha256 = state.get('active')
        ensure(isinstance(sha256, str) and re.fullmatch('[a-f0-9]{64}', sha256), 'Invalid active catalog SHA')
        ensure(not any(state.get(k) for k in ('started_at', 'pending_verification', 'publisher_pending')),
               'Unfinished catalog publication: STOP')
        snapshot = real(root/'snapshots'/(sha256+'.json'))
        st = snapshot.lstat()
        ensure(stat.S_IMODE(st.st_mode) == 0o600 and st.st_uid == os.getuid()
               and st.st_size <= 8 * 1024 * 1024 and sha(regular(snapshot)) == sha256,
               'Publisher catalog snapshot mismatch: STOP')
        return dict(active_sha256=sha256, state_sha256=sha(raw))

    def guard_catalog_target(self, target, current, *, runtime_changes=()):
        if not self.active_catalog():
            return
        ensure(CATALOG_PUBLIC_FILES <= set(target), 'Active catalog requires all catalog routes')
        try:
            state = json.loads(regular(self.private / 'catalog-sync-v1' / 'state.json'))
            ensure(isinstance(state, dict) and state.get('schema') == 1
                   and re.fullmatch(r'[a-f0-9]{64}', state.get('active', ''))
                   and state.get('publisher_owner', 'legacy') in ('legacy', 'publisher'), 'Unrecognized catalog state: STOP')
            publisher_owned = state.get('publisher_owner') == 'publisher'
        except (ValueError, AttributeError):
            raise RuntimeError('Unrecognized catalog state: STOP')
        if publisher_owned:
            unchanged = CATALOG_RUNTIME_FILES - set(runtime_changes)
            ensure(all(name in current and target.get(name) == current[name]['sha256'] for name in unchanged),
                   'Publisher catalog runtime requires a separate reviewed migration')

    def preflight(self, manifest, package_bytes=0, *, publisher_runtime=False, package_sha=None):
        target_policy = manifest['files'].get('public/.htaccess')
        ensure(target_policy in (APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256), 'Package Apache policy changed: STOP')
        identity=manifest['runtime_identity']; snapshot=self.snapshot(identity)
        current = snapshot['public']
        target = {n:manifest['files'].get('public/'+n) for n in manifest['public_allowlist']}
        catalog = None
        runtime_changes = {}
        if publisher_runtime:
            runtime_changes, documents = reviewed_publisher_scope(manifest['commit'], package_sha)
            ensure(target_policy == current['.htaccess']['sha256'] == CATALOG_HTACCESS_SHA256,
                   'Publisher runtime migration requires the existing catalog policy')
            ensure(all(current.get(n, {}).get('sha256') == old and target.get(n) not in (None, old)
                       for n, old in runtime_changes.items()), 'Publisher runtime baseline changed: STOP')
            ensure(all(n in current and target.get(n) == current[n]['sha256'] for n in PUBLISHER_RUNTIME_LEGAL - set(documents)),
                   'Publisher runtime migration must preserve the legal documents')
            ensure(all(current.get(n, {}).get('sha256') == old and target.get(n) not in (None, old)
                       for n, old in documents.items()), 'Consent document baseline changed: STOP')
            catalog = self.publisher_runtime_state()
        if self.active_catalog():
            ensure(target_policy == CATALOG_HTACCESS_SHA256, 'Active catalog requires all catalog routes')
            self.guard_catalog_target(target, current, runtime_changes=runtime_changes)
        # SMTP upgrades require a separate config migration; ordinary releases preserve config.
        ensure(snapshot['public']['api/smtp-manifest.php']['sha256'] == manifest['files']['public/api/smtp-manifest.php'], 'SMTP runtime migration requires separate reviewed scope')
        ensure(all(snapshot['runtime'][n]['sha256'] == manifest['files']['private/smtp-runtime/'+identity+'/'+n] for n in RUNTIME_FILES), 'Installed runtime differs from package')
        inventory = self.list_backups()
        ensure(all(r['phase'] in TERMINAL for r in inventory), 'Unfinished release: inspect status; no new deployment')
        needed = sum(v['size'] for v in snapshot['public'].values())*3 + package_bytes*2 + self.policy['reserve_bytes']
        result = dict(schema=1, domain=DOMAIN, snapshot=snapshot, snapshot_sha256=digest(snapshot),
                      inventory=inventory, capacity=self.capacity(needed))
        if catalog:
            result['publisher_runtime_migration'] = catalog
        return result

    def verification_scope(self, baseline, changes, migration, package_sha=None):
        if not (self.root / 'current.json').exists():
            return dict(profile='full', reason='no_current_receipt')
        pointer = json.loads(regular(self.root / 'current.json'))
        run = self.run(pointer['release_id'])
        self.verify_record(run)
        receipt = self.receipt(run)
        ensure(receipt['phase'] == 'verified' and receipt['package_sha256'] == pointer['package_sha256'],
               'Current verified baseline has drifted: STOP')
        if receipt['after'] != baseline:
            ensure(reviewed_reporting_overlay(receipt['after'], baseline, receipt['package_sha256'], package_sha),
                   'Current verified baseline has drifted: STOP')
            return dict(profile='full', reason='reviewed_gardarika_reporting_overlay')
        if migration or not changes or any(
            not ui_path(change['path']) or change['action'] == 'delete'
            or (change['action'] == 'add' and
                (not change['path'].startswith('assets/')
                 or str(PurePosixPath(change['path']).parent) not in baseline['directories']))
            for change in changes
        ):
            return dict(profile='full', reason='publication_scope')
        old_http = receipt['http']
        old_plan = json.loads(regular(run / 'plan.json'))
        prior_scope = old_plan.get('http_verification', {})
        full_since = None
        if full_http_evidence(old_http):
            full_since = receipt['created_unix']
        elif old_http.get('profile') == http_profile(old_plan) == 'compact':
            full_since = prior_scope['baseline'].get('full_verified_since')
        if (full_since is None or not 0 <= time.time() - full_since <= HTTP_BASELINE_SECONDS
                or not set(HTTP_CRITICAL_FILES) <= set(baseline['public'])):
            return dict(profile='full', reason='baseline_http_evidence_unavailable')
        return dict(profile='compact', reason='verified_ui_scope',
                    baseline=dict(release_id=run.name, package_sha256=pointer['package_sha256'],
                                  receipt_sha256=digest(receipt), snapshot_sha256=digest(baseline),
                                  commit=old_plan['commit'], full_verified_since=full_since))

    def plan(self, release_id, manifest, package_sha, package_bytes, *, publisher_runtime=False):
        validate_id(release_id)
        ensure(not self.run(release_id).exists(), 'Release ID already reserved; use status, never replay')
        before = self.preflight(manifest, package_bytes, publisher_runtime=publisher_runtime, package_sha=package_sha)
        current = before['snapshot']['public']; wanted = {n:manifest['files']['public/'+n] for n in manifest['public_allowlist']}
        known = set(wanted)
        if self.root.exists() and (self.root/'current.json').exists():
            pointer=json.loads(regular(self.root/'current.json'))
            previous=json.loads(regular(self.run(pointer['release_id'])/'manifest.json'))
            known.update(previous['public_allowlist'])
        ensure(set(current)-known <= {'.envrc'}, 'Unexpected production paths; explicit adoption required')
        changes=[]
        for name in sorted((set(current)|set(wanted))-{'.envrc'}):
            old=current.get(name); new=wanted.get(name)
            if (old or {}).get('sha256') != new or (new and old and old['mode'] != 0o644):
                changes.append(dict(path=name, action='delete' if new is None else 'add' if old is None else 'replace',
                                    before_sha256=(old or {}).get('sha256'), after_sha256=new))
        migration = None
        baseline_policy = current['.htaccess']['sha256']
        target_policy = wanted['.htaccess']
        if baseline_policy == CATALOG_HTACCESS_SHA256:
            ensure(target_policy == baseline_policy, 'Live catalog requires a catalog-compatible release')
        elif target_policy == CATALOG_HTACCESS_SHA256:
            ensure(baseline_policy == APPROVED_HTACCESS_SHA256 and CATALOG_PUBLIC_FILES <= set(wanted),
                   'Catalog route requires the exact v3 baseline and compatible package')
            migration = dict(scope='PRICE-SYNC-002', from_sha256=baseline_policy, to_sha256=target_policy)
        elif baseline_policy != APPROVED_HTACCESS_SHA256:
            ensure(current['.htaccess']['sha256'] in [LEGACY_HTACCESS_SHA256, PREVIOUS_HTACCESS_SHA256]
                   and len(changes) == 1 and changes[0]['path'] == '.htaccess'
                   and changes[0]['action'] == 'replace',
                   'Apache policy migration permits only the exact .htaccess replacement')
            migration = dict(scope='PAGESPEED-MOBILE-001' if current['.htaccess']['sha256'] == PREVIOUS_HTACCESS_SHA256 else 'SEO-REDIRECT-001',
                             from_sha256=current['.htaccess']['sha256'],
                             to_sha256=APPROVED_HTACCESS_SHA256)
        plan=dict(schema='dom-plan/v1', action='apply' if changes else 'noop', domain=DOMAIN, release_id=release_id,
                  commit=manifest['commit'], package_sha256=package_sha, package_bytes=package_bytes,
                  snapshot=before['snapshot'], snapshot_sha256=before['snapshot_sha256'], changes=changes,
                  policy_sha256=digest(self.policy), inventory_sha256=digest(before['inventory']),
                  apache_policy_migration=migration,
                  quota_evidence_sha256=digest(self.policy.get('quota_evidence', {})),
                  http_verification=self.verification_scope(before['snapshot'], changes, migration, package_sha))
        if publisher_runtime:
            plan['publisher_runtime_migration'] = before['publisher_runtime_migration']
        plan['sha256']=digest(plan)
        return dict(plan=plan, capacity=before['capacity'], go=self.go(plan) if changes else None)

    def go(self, plan):
        return plan_go(plan)

    def check_plan(self, plan, action, go):
        check_plan(plan, action, go, self.policy)

    def backup(self, run, plan, manifest):
        baseline=plan['snapshot']; files={}; modes={}
        for name, v in baseline['public'].items():
            files['public/'+name]=regular(self.doc/name); modes['public/'+name]=v['mode']
        files['private/config.php']=regular(self.private/'config.php')
        for name in RUNTIME_FILES:
            files['private/smtp-runtime/'+manifest['runtime_identity']+'/'+name]=regular(self.runtime(manifest['runtime_identity'])/name)
        metadata=dict(schema='dom-backup/v1', release_id=plan['release_id'], package_sha256=plan['package_sha256'],
                      baseline=baseline, files={n:sha(b) for n,b in files.items()})
        files['backup-manifest.json']=canonical(metadata)
        raw=pack(files,modes); atomic(run/'backup.tar.gz',raw)
        atomic(run/'backup.json',canonical(dict(sha256=sha(raw), bytes=len(raw))))
        self.verify_backup(run)
        self.rehearse_backup(run)
        ensure(self.snapshot(manifest['runtime_identity']) == baseline, 'Baseline changed while backing up: STOP')
        return sha(raw)

    def verify_backup(self, run):
        metadata=json.loads(regular(run/'backup.json'));raw=regular(run/'backup.tar.gz')
        ensure(sha(raw) == metadata['sha256'] and len(raw) == metadata['bytes'], 'Backup SHA mismatch')
        files=unpack(raw);m=json.loads(files.pop('backup-manifest.json'))
        ensure(m['schema']=='dom-backup/v1' and m['release_id']==run.name, 'Backup identity mismatch')
        plan=json.loads(regular(run/'plan.json'))
        ensure(m['baseline']==plan['snapshot'] and m['package_sha256']==plan['package_sha256'], 'Backup baseline mismatch')
        ensure(set(files)==set(m['files']) and all(sha(b)==m['files'][n] for n,b in files.items()), 'Backup contents mismatch')
        expected={'public/'+n:v['sha256'] for n,v in m['baseline']['public'].items()}
        expected['private/config.php']=m['baseline']['config']['sha256']
        expected.update({'private/smtp-runtime/'+m['baseline']['runtime_identity']+'/'+n:v['sha256'] for n,v in m['baseline']['runtime'].items()})
        ensure(m['files']==expected, 'Backup scope mismatch')
        approved_htaccess(files.get('public/.htaccess',b''), baseline=True)
        with tarfile.open(fileobj=io.BytesIO(raw),mode='r:gz') as archive:
            for member in archive.getmembers():
                old=m['baseline']['public'].get(member.name[7:]) if member.name.startswith('public/') else None
                ensure(member.mode == (old['mode'] if old else 0o600), 'Backup permission mismatch')
        # A real independent unpack/byte/mode rehearsal in the authorized private run directory
        # is not needed here: pure archive verification is read-only; restore tests do it locally.
        return m, files

    def rehearse_backup(self, run):
        # Authorized preparation only. verify/preflight/list remain strictly read-only.
        m, files = self.verify_backup(run)
        rehearsal = run / 'restore-rehearsal'
        ensure(not rehearsal.exists(), 'Restore rehearsal path already exists')
        mkdir(rehearsal)
        try:
            for name, data in files.items():
                path = rehearsal / name
                path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                expected = m['baseline']['public'].get(name[7:]) if name.startswith('public/') else None
                mode = expected['mode'] if expected else 0o600
                atomic(path, data, mode)
                ensure(regular(path) == data and stat.S_IMODE(path.stat().st_mode) == mode, 'Restore rehearsal failed')
        finally:
            shutil.rmtree(str(rehearsal))
        return dict(files=len(files), isolated_rehearsal=True, production_restore=False)

    def export_plan(self, release_id, backup_sha, certificate, destination):
        # Read metadata only. No archive reads or ciphertext without a separate GO.
        validate_id(release_id); export_destination(destination)
        ensure(re.fullmatch('[a-f0-9]{64}',backup_sha or ''), 'Exact backup SHA required')
        fingerprint=certificate_sha256(certificate)
        run=self.run(release_id);metadata=json.loads(regular(run/'backup.json'));receipt=self.receipt(run)
        ensure(metadata['sha256']==backup_sha==receipt.get('backup_sha256')
               and receipt['release_id']==release_id, 'Export backup metadata mismatch')
        plan=dict(schema='dom-export/v1',action='export',domain=DOMAIN,release_id=release_id,
                  backup_sha256=backup_sha,certificate_sha256=fingerprint,destination=destination)
        plan['sha256']=digest(plan)
        return dict(plan=plan,go=export_go(plan))

    def encrypted_backup(self, release_id, backup_sha, certificate, destination, plan, go):
        check_export_go(plan,go,release_id,backup_sha,certificate,destination)
        run=self.run(release_id)
        self.verify_record(run) # Complete inventory + archive checks only AFTER the authorization gate.
        ensure(self.receipt(run)['backup_sha256']==backup_sha, 'Approved export backup changed')
        raw=regular(run/'backup.tar.gz')
        ensure(sha(raw)==backup_sha, 'Approved export backup SHA mismatch')
        read_fd, write_fd = os.pipe()
        try:
            os.write(write_fd, certificate); os.close(write_fd); write_fd = None
            result = subprocess.run(['openssl','cms','-encrypt','-binary','-aes-256-cbc','-outform','DER','/dev/fd/'+str(read_fd)],
                                    input=raw,stdout=subprocess.PIPE,stderr=subprocess.PIPE,pass_fds=(read_fd,),timeout=120)
            ensure(result.returncode == 0 and result.stdout, 'CMS encryption failed; no plaintext fallback')
        finally:
            os.close(read_fd)
            if write_fd is not None: os.close(write_fd)
        ensure(regular(run/'backup.tar.gz') == raw, 'Backup changed during encrypted export')
        return dict(status='EXPORTED_ENCRYPTED',ciphertext=base64.b64encode(result.stdout).decode(),
                    sha256=sha(result.stdout),backup_sha256=backup_sha,restore_verified=False,
                    certificate_sha256=plan['certificate_sha256'],destination=destination,
                    export_plan_sha256=plan['sha256'],go_sha256=sha(go.encode()))

    def protect_unchanged(self, baseline, current):
        ensure(current['config']==baseline['config'] and current['runtime']==baseline['runtime']
               and current['public']['.envrc']==baseline['public']['.envrc'], 'Protected config/runtime/.envrc drift: STOP')

    def publish(self, name, data):
        path=real(self.doc/name)
        parent=path.parent; missing=[]
        while not parent.exists():
            missing.append(parent);parent=parent.parent
        for folder in reversed(missing):
            real(folder)
            with parent_fd(folder) as fd:
                os.mkdir(folder.name,mode=0o755,dir_fd=fd);os.fsync(fd)
        if data is None:
            regular(path);safe_unlink(path)
        else:
            atomic(path,data,0o644)

    def assert_publisher_runtime_state(self, expected):
        if expected is not None:
            ensure(self.publisher_runtime_state() == expected, 'Publisher catalog state changed: STOP')

    def restore(self, run, receipt, catalog=None):
        self.assert_publisher_runtime_state(catalog)
        m,files=self.verify_backup(run);plan=json.loads(regular(run/'plan.json'));baseline=m['baseline']
        current=self.snapshot(baseline['runtime_identity']);self.protect_unchanged(baseline,current)
        expected={n:v['sha256'] for n,v in baseline['public'].items()}
        candidate=json.loads(regular(run/'manifest.json'))
        changed={c['path'] for c in plan['changes']}
        ensure(set(current['public']) <= set(expected)|changed, 'Unexpected public drift blocks rollback')
        for name in set(expected)|set(current['public']):
            if name=='.envrc':continue
            actual=current['public'].get(name);old=baseline['public'].get(name)
            if name in changed:
                ensure((actual or {}).get('sha256') in [(old or {}).get('sha256'),candidate['files'].get('public/'+name)], 'Third-party drift blocks rollback')
            else:
                ensure(actual==old, 'Unscoped drift blocks rollback')
        receipt.pop('http_progress', None)
        receipt['phase']='rolling_back';self.save(run,receipt)
        # Restore the previous consumers before removing files the new runtime depends on.
        for name in sorted(changed, key=lambda n: (
                0 if catalog and n in PUBLISHER_RUNTIME_BASELINE else 2 if n == 'index.html' else 1, n)):
            if name in baseline['public']:
                approved_htaccess(files['public/.htaccess'], baseline=True)
                path=real(self.doc/name)
                if not path.parent.exists():path.parent.mkdir(parents=True,mode=0o755)
                atomic(path,files['public/'+name],baseline['public'][name]['mode'],baseline['public'][name])
            elif (self.doc/name).exists():
                real(self.doc/name);regular(self.doc/name);safe_unlink(self.doc/name)
        for name in sorted(current['directories'],key=lambda n:(-n.count('/'),n),reverse=False):
            if name not in baseline['directories']:
                folder=real(self.doc/name);folder.rmdir();sync_dir(folder.parent)
        ensure(self.snapshot(baseline['runtime_identity'])==baseline, 'Rollback verification failed: STOP')
        self.assert_publisher_runtime_state(catalog)
        receipt['phase']='rolled_back';self.save(run,receipt)
        previous=receipt.get('previous_current')
        if previous and not (self.run(previous['release_id'])/'pruned.json').exists():atomic(self.root/'current.json',canonical(previous))
        elif (self.root/'current.json').exists():safe_unlink(self.root/'current.json')
        return dict(phase='rolled_back',release_id=run.name,mutable_state_restored=False,restored_public={n:v['sha256'] for n,v in baseline['public'].items() if n!='.envrc'})

    def apply(self, raw, plan, go):
        self.check_plan(plan,'apply',go)
        manifest,files=verify_package(raw,plan['package_sha256'])
        ensure(manifest['commit']==plan['commit'] and len(raw)==plan['package_bytes'], 'Package changed')
        catalog = plan.get('publisher_runtime_migration')
        with self.lock(publisher_runtime=catalog is not None):
            fresh=self.plan(plan['release_id'],manifest,sha(raw),len(raw),publisher_runtime=catalog is not None)
            fresh_plan = fresh['plan']
            new_fields = {'http_verification', 'quota_evidence_sha256'}
            if not new_fields.intersection(plan):
                # An already approved v1 plan predates automatic HTTP profiles.
                fresh_plan = {k: v for k, v in fresh_plan.items() if k not in new_fields | {'sha256'}}
                fresh_plan['sha256'] = digest(fresh_plan)
            ensure(fresh_plan == plan and fresh['capacity']['ready'], 'Drift or insufficient capacity under the approved quota policy: STOP')
            run=self.run(plan['release_id']);mkdir(run) # ID reservation is durable and never reused.
            atomic(run/'plan.json',canonical(plan));atomic(run/'manifest.json',canonical(manifest));atomic(run/'package.tar.gz',raw)
            r=dict(schema=1, release_id=run.name, package_sha256=sha(raw), phase='reserved',created_unix=int(time.time()),
                   pinned=not (self.root/'current.json').exists(), go_sha256=sha(go.encode()))
            if (self.root/'current.json').exists():r['previous_current']=json.loads(regular(self.root/'current.json'))
            self.save(run,r)
            r['backup_sha256']=self.backup(run,plan,manifest);r['phase']='backed_up';self.save(run,r)
            ensure(self.snapshot(manifest['runtime_identity'])==plan['snapshot'],'Production drift before publication')
            self.assert_publisher_runtime_state(catalog)
            r['phase']='publishing';self.save(run,r)
            try:
                catalog_route = (plan.get('apache_policy_migration') or {}).get('scope') == 'PRICE-SYNC-002'
                def publication_order(change):
                    name = change['path']
                    if name == '.htaccess':
                        return 4 if catalog_route else 0, name
                    # The saved SmartCaptcha vault makes the PHP dependencies reachable even before activation.
                    if catalog and name in PUBLISHER_RUNTIME_BASELINE:
                        return 2, name
                    return (3 if name == 'index.html' else 1), name
                for change in sorted(plan['changes'], key=publication_order):
                    path=real(self.doc/change['path'])
                    ensure((meta(path) if path.exists() else None)==plan['snapshot']['public'].get(change['path']), 'Scoped target drift during publication')
                    self.publish(change['path'],files.get('public/'+change['path']))
                after=self.snapshot(manifest['runtime_identity']);self.protect_unchanged(plan['snapshot'],after)
                wanted={n:manifest['files']['public/'+n] for n in manifest['public_allowlist']}
                ensure({n:v['sha256'] for n,v in after['public'].items() if n!='.envrc'}==wanted,'Publication byte verification failed')
                self.assert_publisher_runtime_state(catalog)
                r['after']=after;r['phase']='awaiting_http_verify';self.save(run,r)
                atomic(self.root/'current.json',canonical(dict(release_id=run.name,package_sha256=sha(raw))))
            except Exception:
                r['phase']='needs_rollback';self.save(run,r)
                try:self.restore(run,r,catalog)
                except Exception:
                    r['phase']='recovery_required';self.save(run,r)
                raise RuntimeError('Publication failed; inspect status/receipt before any further action')
            return dict(phase=r['phase'],release_id=run.name,backup_sha256=r['backup_sha256'])

    def http_state(self, plan, go):
        self.check_plan(plan, 'apply', go)
        run = self.run(plan['release_id'])
        receipt = self.receipt(run)
        pointer = json.loads(regular(self.root / 'current.json'))
        ensure(receipt['phase'] == 'awaiting_http_verify'
               and pointer == dict(release_id=run.name, package_sha256=plan['package_sha256'])
               and json.loads(regular(run / 'plan.json')) == plan, 'Current pending release or approved plan mismatch: STOP')
        self.verify_record(run)
        ensure(self.snapshot(plan['snapshot']['runtime_identity']) == receipt['after'], 'Published snapshot drift: STOP')
        progress = receipt.get('http_progress', {})
        age = time.time() - progress.get('started_unix', 0)
        usable = progress.get('files', []) if 0 <= age <= HTTP_PROGRESS_SECONDS else []
        return dict(phase=receipt['phase'], receipt_sha256=digest(receipt),
                    snapshot_sha256=digest(receipt['after']), checked_files=usable)

    def checkpoint_http(self, plan, go, state, files):
        with self.lock():
            ensure(state == self.http_state(plan, go), 'HTTP verification state changed: STOP')
            run = self.run(plan['release_id'])
            manifest = json.loads(regular(run / 'manifest.json'))
            ensure(files and set(files) <= set(http_files(manifest, plan, 'full')) - set(HTTP_CRITICAL_FILES),
                   'Invalid HTTP checkpoint scope: STOP')
            receipt = self.receipt(run)
            started = receipt['http_progress']['started_unix'] if state['checked_files'] else int(time.time())
            receipt['http_progress'] = dict(started_unix=started, files=sorted(set(files) | set(state['checked_files'])))
            self.save(run, receipt)

    def validate_http_evidence(self, plan, manifest, receipt, evidence, *, historical=False):
        profile = evidence.get('profile')
        allowed = http_profile(plan, historical=historical)
        ensure(profile == 'full' or profile == allowed == 'compact', 'HTTP verification profile mismatch')
        matrix = evidence.get('redirect_matrix') or {}
        policy = manifest['files']['public/.htaccess']
        if policy in (APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256):
            ensure(matrix.get('status') == 'PASS' and matrix.get('cases') == HTTP_MATRIX_CASES[profile],
                   'Incomplete HTTP route coverage')
        if 'publisher_runtime_migration' in plan:
            ensure(re.fullmatch('[a-f0-9]{64}', evidence.get('catalog_snapshot') or ''),
                   'Live catalog HTTP evidence required for publisher runtime migration')
        names = http_files(manifest, plan, profile)
        ensure(evidence.get('status') == 'PASS' and evidence.get('package_sha256') == plan['package_sha256']
               and evidence.get('plan_sha256') == plan['sha256'] and evidence.get('snapshot_sha256') == digest(receipt['after'])
               and evidence.get('baseline') == (plan['http_verification']['baseline'] if profile == 'compact' else None)
               and evidence.get('verified_files') == len(names) and evidence.get('public_static_files_verified') is True
               and evidence.get('no_post') is True, 'Incomplete or unbound HTTP verification evidence')

    def attest(self, plan, go, state, evidence):
        with self.lock():
            ensure(state == self.http_state(plan, go), 'HTTP verification state changed: STOP')
            run = self.run(plan['release_id'])
            receipt = self.receipt(run)
            manifest = json.loads(regular(run / 'manifest.json'))
            self.validate_http_evidence(plan, manifest, receipt, evidence)
            receipt.pop('http_progress', None)
            receipt['phase'] = 'verified'
            receipt['http'] = dict(evidence, release_phase='verified')
            self.save(run, receipt)
        return dict(phase='verified', release_id=run.name)

    def rollback_plan(self, release_id):
        run=self.run(release_id);r=self.receipt(run)
        self.verify_backup(run)
        ensure(r['phase'] in ['verified','awaiting_http_verify','publishing','needs_rollback','recovery_required','rolling_back','backed_up'], 'Rollback phase invalid')
        if (self.root/'current.json').exists():
            current=json.loads(regular(self.root/'current.json'))
            ensure(current['release_id']==release_id or r['phase'] in ['publishing','needs_rollback','recovery_required','rolling_back','backed_up'], 'A later release exists: rollback latest first')
        base=json.loads(regular(run/'plan.json'))
        ensure(not self.active_catalog() or base['snapshot']['public']['.htaccess']['sha256'] == CATALOG_HTACCESS_SHA256,
               'Active catalog requires catalog-compatible rollback; stop the catalog separately before legacy recovery')
        snapshot = self.snapshot(base['snapshot']['runtime_identity'])
        target = {n:v['sha256'] for n,v in base['snapshot']['public'].items()}
        publisher_runtime = 'publisher_runtime_migration' in base
        runtime_changes, documents = reviewed_publisher_scope(base['commit'], r['package_sha256']) if publisher_runtime else ({}, {})
        self.guard_catalog_target(target, snapshot['public'], runtime_changes=runtime_changes)
        plan=dict(schema='dom-plan/v1',action='rollback',domain=DOMAIN,release_id=release_id,package_sha256=r['package_sha256'],
                  receipt_sha256=digest(r),snapshot=snapshot,policy_sha256=digest(self.policy))
        if publisher_runtime:
            self.verify_record(run)
            ensure(all(target.get(n) == old for n, old in {**runtime_changes, **documents}.items()),
                   'Publisher runtime rollback requires the exact reviewed migration')
            # Plan against the live publisher state, which may have advanced since the release.
            plan['publisher_runtime_migration'] = self.publisher_runtime_state()
        plan['sha256']=digest(plan)
        return dict(plan=plan,go=self.go(plan))

    def rollback(self, plan, go):
        self.check_plan(plan,'rollback',go)
        catalog = plan.get('publisher_runtime_migration')
        with self.lock(publisher_runtime=catalog is not None):
            ensure(self.rollback_plan(plan['release_id'])['plan']==plan, 'Rollback plan drift')
            run=self.run(plan['release_id']);return self.restore(run,self.receipt(run),catalog)

    def status(self, release_id):
        run=self.run(release_id);r=self.receipt(run)
        result={k:r[k] for k in ['schema','release_id','package_sha256','phase','created_unix','backup_sha256'] if k in r}
        if (run/'pruned.json').exists():
            result['phase']='pruned';result['receipt_phase']=r['phase'];return result
        if r['phase']=='verified':self.verify_record(run)
        current=json.loads(regular(self.root/'current.json')) if (self.root/'current.json').exists() else None
        result['is_current']=bool(current and current['release_id']==release_id)
        if result['is_current'] and r['phase'] in ['verified','awaiting_http_verify']:
            try:matches=self.snapshot(r['after']['runtime_identity'])==r['after']
            except Exception:matches=False
            result['current_files_match_receipt']=matches
            if not matches:result['receipt_phase']=r['phase'];result['phase']='drifted'
        return result

    def verify_record(self, run):
        # A terminal/verified label is never sufficient evidence of a restore point.
        real(run);ensure(run.is_dir() and stat.S_IMODE(run.stat().st_mode)==0o700, 'Unsafe run directory')
        present={path.name for path in run.iterdir()}
        ensure(present<=RUN_FILES, 'Unknown run member: STOP')
        for path in run.iterdir():
            ensure(meta(path)['mode']==0o600, 'Run files must be regular private 0600 files')
        ensure({'receipt.json','package.tar.gz','manifest.json','plan.json'}<=present, 'Incomplete release record: STOP')
        receipt=self.receipt(run)
        phase=receipt['phase']
        ensure(receipt['schema']==1 and receipt['release_id']==run.name
               and phase in BACKED_UP_PHASES|{'reserved'}, 'Receipt identity/phase mismatch')
        # Existing immutable release records retain their exact v1 policy.
        # This is never used by build/verify/apply for a new package.
        raw=regular(run/'package.tar.gz');manifest,_=verify_package(raw,receipt['package_sha256'],historical=True)
        ensure(json.loads(regular(run/'manifest.json'))==manifest, 'Stored manifest differs from package')
        plan=json.loads(regular(run/'plan.json'));unsigned=dict(plan);supplied=unsigned.pop('sha256')
        ensure(supplied==digest(unsigned) and plan['schema']=='dom-plan/v1'
               and plan['action']=='apply' and plan['domain']==DOMAIN
               and plan['release_id']==run.name and plan['package_sha256']==receipt['package_sha256']
               and plan['commit']==manifest['commit'] and plan['package_bytes']==len(raw)
               and plan['snapshot_sha256']==digest(plan['snapshot'])
               and plan['snapshot']['runtime_identity']==manifest['runtime_identity']
               and receipt['go_sha256']==sha(self.go(plan).encode()), 'Receipt/plan/package mismatch')
        if phase in BACKED_UP_PHASES or {'backup.json','backup.tar.gz'} & present:
            ensure(RUN_FILES<=present, 'Incomplete backup record: STOP')
            backup,files=self.verify_backup(run)
            ensure(json.loads(regular(run/'backup.json'))['sha256']==receipt.get('backup_sha256'), 'Receipt backup SHA mismatch')
        else:backup=files=None
        if phase in ['verified','awaiting_http_verify']:
            after=receipt['after'];wanted={n:manifest['files']['public/'+n] for n in manifest['public_allowlist']}
            ensure({n:v['sha256'] for n,v in after['public'].items() if n!='.envrc'}==wanted, 'Receipt after-state differs from manifest')
            ensure(after['runtime_identity']==manifest['runtime_identity'], 'Receipt runtime identity mismatch')
            self.protect_unchanged(plan['snapshot'],after)
        if 'http_progress' in receipt:
            progress = receipt['http_progress']
            names = progress['files']
            ensure(phase == 'awaiting_http_verify' and type(progress['started_unix']) is int
                   and names and names == sorted(set(names))
                   and set(names) <= set(http_files(manifest, plan, 'full')) - set(HTTP_CRITICAL_FILES),
                   'Invalid HTTP checkpoint')
        if phase=='verified':
            if 'profile' in receipt['http']:
                self.validate_http_evidence(plan, manifest, receipt, receipt['http'], historical=True)
            ensure(receipt['http']['status']=='PASS' and receipt['http']['package_sha256']==receipt['package_sha256'], 'Verified HTTP evidence mismatch')
        return backup,files

    def list_backups(self):
        if not self.root.exists():return []
        real(self.root);rows=[]
        for run in sorted(self.root.iterdir()):
            real(run)
            if run.name in ['lock','current.json']:continue
            ensure(run.is_dir(),'Unknown manager entry: STOP');validate_id(run.name)
            r=self.receipt(run)
            ensure(r['release_id']==run.name,'Receipt identity mismatch')
            if (run/'pruned.json').exists():
                ensure({p.name for p in run.iterdir()}=={'receipt.json','pruned.json'}, 'Pruned tombstone mismatch')
                tombstone=json.loads(regular(run/'pruned.json'))
                ensure(tombstone['package_sha256']==r['package_sha256']
                       and re.fullmatch('[a-f0-9]{64}',tombstone['plan_sha256']), 'Pruned receipt mismatch')
                continue
            backup,_=self.verify_record(run)
            config_fingerprint=None if backup is None else digest(dict(config=backup['baseline']['config']['sha256'],runtime={n:v['sha256'] for n,v in backup['baseline']['runtime'].items()}))
            rows.append(dict(release_id=run.name,path=str(run),bytes=sum(p.stat().st_size for p in run.iterdir()),phase=r['phase'],pinned=r['pinned'],
                             created_unix=r['created_unix'],config_fingerprint=config_fingerprint,inventory_sha256=digest({p.name:meta(p) for p in sorted(run.iterdir())})))
        return rows

    def historical_backups(self):
        # Inventory only. These paths are never accepted by prune/apply/rollback.
        rows=[]
        for folder in ['backups','releases','form-004','security']:
            root=real(self.private/folder)
            if not root.exists():continue
            for path in sorted(root.rglob('*')):
                real(path)
                if path.is_file() and path.name.endswith(('.tar','.tar.gz','.tgz','.zip')):
                    data=regular(path);s=path.stat()
                    rows.append(dict(path=str(path),bytes=len(data),sha256=sha(data),mode=stat.S_IMODE(s.st_mode),
                                     modified_unix=int(s.st_mtime),classification='legacy-preserved',verified_for_manager=False))
        return rows

    def prune_plan(self, now=None):
        now=int(time.time()) if now is None else now;rows=self.list_backups()
        verified=sorted([r for r in rows if r['phase']=='verified'],key=lambda r:(r['created_unix'],r['release_id']),reverse=True)
        keep=set(r['release_id'] for r in verified[:self.policy['keep_verified']])
        if (self.root/'current.json').exists():keep.add(json.loads(regular(self.root/'current.json'))['release_id'])
        config_seen=set()
        for row in verified:
            if row['config_fingerprint'] not in config_seen:
                keep.add(row['release_id']);config_seen.add(row['config_fingerprint'])
        # Pending releases may rely on an earlier point; protect the whole chain conservatively.
        pending=any(r['phase'] not in TERMINAL for r in rows)
        for release_id in list(keep):
            previous=self.receipt(self.run(release_id)).get('previous_current')
            if previous:keep.add(previous['release_id'])
        candidates=[];retained=[]
        for row in rows:
            age=max(0,now-row['created_unix']);reason=[]
            if row['release_id'] in keep:reason.append('latest verified/current')
            if row['pinned']:reason.append('pinned known-good baseline')
            if age<self.policy['protect_days']*86400:reason.append('protective period')
            if pending:reason.append('unfinished release dependency')
            if row['phase']!='verified':reason.append('not a verified alternative')
            if len(verified)<self.policy['keep_verified']+1:reason.append('insufficient verified alternatives')
            row=dict(row,age_days=age//86400,rollback_dependency=bool(reason),verified_alternatives=sorted(keep))
            if reason:retained.append(dict(row,reasons=reason))
            else:candidates.append(dict(row,reason='superseded verified point; protected alternatives available'))
        plan=dict(schema='dom-prune/v1',domain=DOMAIN,policy_sha256=digest(self.policy),inventory_sha256=digest(rows),
                  candidates=candidates,retained=retained,reclaim_bytes=sum(r['bytes'] for r in candidates))
        plan['sha256']=digest(plan)
        return dict(plan=plan,go='GO PRUNE '+DOMAIN+' PLAN '+plan['sha256'])

    def prune(self, plan, go):
        clone=dict(plan);s=clone.pop('sha256')
        ensure(digest(clone)==s and go=='GO PRUNE '+DOMAIN+' PLAN '+s,'Exact prune GO required')
        with self.lock():
            ensure(self.prune_plan()['plan']==plan,'Inventory/policy changed: STOP')
            # Revalidate the entire inventory before the first deletion, then keep replay tombstones.
            for row in plan['candidates']:
                run=self.run(row['release_id']);r=self.receipt(run)
                atomic(run/'pruned.json',canonical(dict(plan_sha256=s,package_sha256=r['package_sha256'])))
                for path in sorted(run.iterdir()):
                    if path.name not in ['receipt.json','pruned.json']:
                        regular(path);safe_unlink(path)
                sync_dir(run)
        return dict(phase='pruned',release_ids=[r['release_id'] for r in plan['candidates']])


def dispatch(request):
    manager=Manager(policy=request['policy']);op=request['operation'];p=request.get('plan')
    if op=='preflight':return manager.preflight(request['manifest'],request['package_bytes'],
        publisher_runtime=request.get('publisher_runtime',False),package_sha=request.get('package_sha256'))
    if op=='plan':return manager.plan(request['release_id'],request['manifest'],request['package_sha256'],request['package_bytes'],
        publisher_runtime=request.get('publisher_runtime',False))
    if op=='status':return manager.status(request['release_id'])
    if op=='apply':return manager.apply(base64.b64decode(request['payload']),p,request['go'])
    if op=='http-state':return manager.http_state(p,request['go'])
    if op=='http-checkpoint':return manager.checkpoint_http(p,request['go'],request['state'],request['files'])
    if op=='attest':return manager.attest(p,request['go'],request['state'],request['evidence'])
    if op=='rollback-plan':return manager.rollback_plan(request['release_id'])
    if op=='rollback':return manager.rollback(p,request['go'])
    if op=='list':return dict(managed=manager.list_backups(),legacy=manager.historical_backups())
    if op=='verify-backup':
        run=manager.run(request['release_id']);m,_=manager.verify_record(run)
        ensure(m is not None,'No verified backup available')
        return dict(status='PASS',release_id=run.name,backup_sha256=manager.receipt(run)['backup_sha256'],files=len(m['files']),production_restore_performed=False)
    if op=='export-plan':return manager.export_plan(request['release_id'],request['backup_sha256'],base64.b64decode(request['certificate']),request['destination'])
    if op=='export':return manager.encrypted_backup(request['release_id'],request['backup_sha256'],base64.b64decode(request['certificate']),request['destination'],p,request.get('go'))
    if op=='prune-plan':return manager.prune_plan()
    if op=='prune':return manager.prune(p,request['go'])
    raise RuntimeError('Unknown operation')
