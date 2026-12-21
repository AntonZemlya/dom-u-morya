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
CATALOG_CONTRACT = dict(format='dom-rpm-catalog/v1', state_schema=1, snapshot_schema=1)
SHARED_COMPONENT = 'lead-report/v1'
SHARED_FILES = {'api/lead-report.php', 'api/lead-reporting.php'}
RELEASE_CONTRACT = dict(catalog=CATALOG_CONTRACT, shared={SHARED_COMPONENT: sorted(SHARED_FILES)})
V2 = 'dom-release/v2'
PHP_PUBLIC = {
    'index.php', 'api/analytics-consent.php', 'api/analytics-core.php', 'api/analytics-document.php',
    'api/catalog-view.php', 'api/catalog-plan.php', 'api/form-status.php', 'api/lead.php', 'api/lead-core.php',
    'api/lead-smtp.php', 'api/lead-delivery.php', 'api/lead-risk.php', 'api/lead-operations.php', 'api/lead-relay.php',
    'api/lead-relay-rpc.php', 'api/lead-worker.php', 'api/lead-nightly.php', 'api/smtp-manifest.php',
    'api/lead-catalog.php',
} | SHARED_FILES
PUBLIC_ROOT_FILES = {
    '.htaccess', 'index.html', 'privacy.html', 'consent-analytics.html', 'consent-personal-data.html',
    'script.js', 'content-model.js', 'styles.css', 'lead-captcha.js', 'robots.txt', 'sitemap.xml',
    'privacy/config.js', 'privacy/core.js', 'privacy/metrica.js', 'privacy/privacy.js', 'privacy/privacy.css',
}
PUBLIC_ASSET = re.compile(
    r'(?:assets|plans)/(?:[a-zA-Z0-9_+.-]+/)*[a-zA-Z0-9_+.-]+\.(?:avif|css|gif|ico|jpe?g|js|pdf|png|svg|ttf|webp|woff2|txt|LICENSE)'
    r'|favicon(?:-[0-9]+x[0-9]+)?\.(?:ico|png)|favicon\.svg|apple-touch-icon\.png'
)
RUN_FILES = {'receipt.json','package.tar.gz','manifest.json','plan.json','backup.tar.gz','backup.json'}
BACKED_UP_PHASES = {'backed_up','publishing','awaiting_http_verify','verified',
                    'needs_rollback','rolling_back','rolled_back','recovery_required'}

HTTP_MATRIX_CASES = {'full': 236, 'compact': 28}
HTTP_PROGRESS_SECONDS = 900
HTTP_BASELINE_SECONDS = 7 * 86400
HTTP_CRITICAL_FILES = ('index.html', 'privacy.html', 'consent-personal-data.html', 'consent-analytics.html')
UI_PATH = re.compile(
    r'assets/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.(?:avif|css|gif|ico|jpe?g|png|svg|ttf|webp|woff2)'
    r'|favicon(?:-[0-9]+x[0-9]+)?\.(?:ico|png)|favicon\.svg|apple-touch-icon\.png'
)


def checksum(value, width=64):
    return isinstance(value, str) and re.fullmatch('[a-f0-9]{%s}' % width, value) is not None


def validate_manifest_contract(manifest):
    ensure(manifest.get('contracts') == RELEASE_CONTRACT and checksum(manifest.get('tree'), 40)
           and checksum(manifest.get('composer_lock_sha256')), 'Invalid or unsupported release contract')
    names = set(manifest['public_allowlist'])
    ensure(CATALOG_RUNTIME_FILES | {'index.html', '.htaccess', 'api/smtp-manifest.php'} | SHARED_FILES <= names,
           'Required application or component files missing')
    unknown = names - PHP_PUBLIC - PUBLIC_ROOT_FILES
    ensure(all(PUBLIC_ASSET.fullmatch(name) for name in unknown),
           'Unknown critical public path: separate policy review required')


def validate_component(component):
    ensure(isinstance(component, dict) and set(component) == {'schema', 'component', 'commit', 'tree', 'files'}
           and component['schema'] == 'dom-component/v1' and component['component'] == SHARED_COMPONENT
           and checksum(component['commit'], 40) and checksum(component['tree'], 40)
           and isinstance(component['files'], dict) and set(component['files']) == SHARED_FILES
           and all(isinstance(row, dict) and set(row) == {'sha256', 'size'} and checksum(row['sha256'])
                   and type(row['size']) is int and row['size'] > 0 for row in component['files'].values()),
           'Invalid shared component evidence')


QA_CHECKS = {
    'fast': set(('toolchain source price-sync-unit catalog-sync-unit syntax performance-assets analytics-unit '
                 'release-contract production-build offline-contract seo legal release-manager').split()),
    'full': set(('php84 analytics-sqlite analytics-browser composer composer-audit smtp-runtime catalog-sync-smtp '
                 'form-smtp rpm-mail lead-delivery lead-reporting notification-presentation chromium ui privacy-banner shared-footer ux-content-001 lightbox-arrows catalog-pdf '
                 'catalog-transfer previews seo-browser performance legacy-fixtures manager-guard-http '
                 'url-redirects-http legacy-security legacy-form-release smtp-package smtp-e2e').split()),
}


# Keep v1 receipts and rollback evidence verifiable. Full includes every fast check.
QA_MODES = {'dom-qa/v1': ('fast', 'full'), 'dom-qa/v2': ('full',)}


def validate_qa(qa, manifest, package_sha):
    ensure(isinstance(qa, dict) and qa.get('schema') in QA_MODES and qa.get('method') == 'local'
           and qa.get('commit') == manifest['commit'] and qa.get('tree') == manifest['tree']
           and qa.get('package_sha256') == package_sha and qa.get('manifest_sha256') == digest(manifest)
           and qa.get('rebuild_sha256') == package_sha and isinstance(qa.get('runs'), dict)
           and set(qa['runs']) == set(QA_MODES[qa['schema']]) | {'worker'}, 'Missing or unbound local QA evidence')
    for mode in QA_MODES[qa['schema']]:
        run = qa['runs'][mode]
        expected = QA_CHECKS['fast'] | QA_CHECKS[mode]
        ensure(run.get('status') == 'PASS' and checksum(run.get('sha256')) and isinstance(run.get('logs'), dict)
               and set(run['logs']) == expected and all(checksum(h) for h in run['logs'].values()),
               'Incomplete local CI evidence: ' + mode)
    worker = qa['runs']['worker']
    ensure(worker.get('status') == 'PASS' and str(worker.get('python')).startswith('3.6.')
           and str(worker.get('php')).startswith('8.4.') and checksum(worker.get('sha256')),
           'Missing target Python 3.6 / PHP 8.4 lifecycle evidence')


ROOT_ICONS = {'favicon.ico', 'favicon.svg', 'favicon.png', 'favicon-16x16.png',
              'favicon-32x32.png', 'apple-touch-icon.png'}
# Only inert, local icon links and robots directives can vary in an approved wrapper.
# Preserve every byte of scripts, styles, external links, body and the legal text.
ICON_LINE = re.compile(rb'<link rel="(?:icon|apple-touch-icon)" href="/?(?:favicon(?:-16x16|-32x32)?\.(?:ico|png|svg)|apple-touch-icon\.png)"(?: (?:type="image/(?:x-icon|png|svg\+xml|vnd\.microsoft\.icon)"|sizes="(?:any|[0-9x ]+)"))*>')
ROBOTS_LINE = re.compile(rb'<meta name="robots" content="(?:noindex|noindex,follow|noindex,nofollow)">')


def edition_bytes(html):
    head, sep, body = html.partition(b'</head>')
    ensure(sep and html.count(b'<head>') == html.count(sep) == 1, 'Invalid consent head')
    lines = []
    after_icon = False
    for line in head.split(b'\n'):
        if ICON_LINE.fullmatch(line):
            after_icon = True
            continue
        if not (after_icon and not line) and not ROBOTS_LINE.fullmatch(line):
            lines.append(line)
        after_icon = False
    # Reconstitute the immutable signed edition, never issue a new approval.
    lines.insert(lines.index(b'<meta charset="utf-8">') + 1, b'<meta name="robots" content="noindex,follow">')
    lines.insert(lines.index(b'<!-- PERFORMANCE:fonts:start -->'), b'<link rel="icon" href="favicon.png">')
    return b'\n'.join(lines) + sep + body


def consent_identity(files):
    html = files.get('public/consent-personal-data.html')
    php = files.get('public/api/lead-core.php', b'')
    pins = re.findall(rb"(?m)^[ \t]*const[ \t]+CONSENT_SHA256[ \t]*=[ \t]*'([a-f0-9]{64})';[ \t]*$", php)
    ensure(html and len(pins) == 1, 'Missing document or unique CONSENT_SHA256')
    if b'CONSENT_MAIN_SHA256' not in php:
        ensure(pins == [sha(html).encode()], 'Legacy document differs from CONSENT_SHA256')
        return None
    content = re.findall(rb"(?m)^const CONSENT_MAIN_SHA256 = '([a-f0-9]{64})';$", php)
    versions = re.findall(rb"(?m)^const CONSENT_VERSION = '(\d{4}-\d{2}-\d{2})';$", php)
    main = re.search(rb'<main\b.*?</main>', html, re.S)
    ensure(main and len(re.findall(rb'<main\b', html, re.I)) == len(re.findall(rb'</main\s*>', html, re.I)) == 1
           and content == [sha(main.group()).encode()] and len(versions) == 1
           and re.findall(rb'<time datetime="([^"]+)">', main.group()) == versions,
           'STOP: consent text, title or edition differs from CONSENT_MAIN_SHA256')
    try:
        approved = sha(html).encode() if sha(html).encode() == pins[0] else sha(edition_bytes(html)).encode()
    except ValueError:
        raise RuntimeError('Unexpected consent template')
    ensure(approved == pins[0], 'STOP: consent wrapper changed outside permitted metadata (CONSENT_SHA256)')
    return versions[0].decode(), pins[0].decode()


def check_consent_approval(private, identity):
    version, pin = identity
    path = private / ('consent-' + version + '-' + pin + '.sha256')
    ensure(path.is_file() and not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == 0o600
           and path.stat().st_uid == (private/'config.php').stat().st_uid
           and regular(path).strip() == pin.encode(), 'Missing or invalid private consent approval before publish')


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


def temporary_name(name):
    return '.'+name+'.dom-release-tmp'


def safe_temporary(path, modes=(0o600,)):
    item = meta(path)
    ensure(item['uid'] == os.getuid() and item['mode'] in modes,
           'Unsafe interrupted release file')


def atomic(path, data, mode=0o600, original=None):
    real(path)
    temporary = temporary_name(path.name)
    with parent_fd(path) as directory_fd:
        try:
            target=os.stat(path.name,dir_fd=directory_fd,follow_symlinks=False)
            ensure(stat.S_ISREG(target.st_mode) and target.st_nlink==1,'Unsafe replacement target')
        except FileNotFoundError:
            pass
        leftovers = path.with_name(temporary)
        if leftovers.exists() or leftovers.is_symlink():
            safe_temporary(leftovers, modes=(0o600, 0o644, mode))
            safe_unlink(leftovers)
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
    manifest_bytes = files.pop('manifest.json')
    m = json.loads(manifest_bytes)
    ensure(m['schema'] in ('dom-release/v1', V2) and m['origin'] == ORIGIN, 'Wrong package schema/domain')
    ensure(re.fullmatch('[a-f0-9]{40}', m['commit']) is not None, 'Exact Git commit required')
    names = m['public_allowlist']
    ensure(len(names) == len(set(names)) and names == sorted(names), 'Invalid public allowlist')
    for name in names:
        safe_name(name)
        ensure(not any(p.startswith('.') for p in name.split('/')) or name == '.htaccess', 'Dotfile in package')
        ensure(name != 'manifest.json', 'Reserved name')
    if m['schema'] == V2:
        ensure(manifest_bytes == canonical(m) and set(m) == {
            'schema', 'origin', 'commit', 'tree', 'composer_lock_sha256', 'runtime_identity',
            'contracts', 'public_allowlist', 'files'}, 'Non-canonical or incomplete v2 manifest')
        validate_manifest_contract(m)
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

    def catalog_state(self):
        if not self.active_catalog():
            return None
        root = self.private/'catalog-sync-v1'
        state_path = real(root/'state.json')
        st = state_path.lstat()
        ensure(stat.S_IMODE(root.stat().st_mode) == 0o700 and root.stat().st_uid == os.getuid()
               and stat.S_IMODE(st.st_mode) == 0o600 and st.st_uid == os.getuid()
               and st.st_size <= 2 * 1024 * 1024, 'Unsafe catalog state')
        raw = regular(state_path)
        try:
            state = json.loads(raw)
        except ValueError:
            raise RuntimeError('Unsupported catalog state')
        ensure(isinstance(state, dict) and type(state.get('schema')) is int
               and state['schema'] == CATALOG_CONTRACT['state_schema']
               and state.get('publisher_owner', 'legacy') in ('legacy', 'publisher'), 'Unsupported catalog state')
        active = state.get('active')
        ensure(checksum(active), 'Invalid active catalog SHA')
        ensure(not any(state.get(k) for k in ('started_at', 'pending_verification', 'publisher_pending')),
               'Unfinished catalog publication: STOP')
        snapshot = real(root/'snapshots'/(active+'.json'))
        st = snapshot.lstat()
        ensure(stat.S_IMODE(st.st_mode) == 0o600 and st.st_uid == os.getuid()
               and st.st_size <= 8 * 1024 * 1024, 'Unsafe catalog snapshot')
        raw_snapshot = regular(snapshot)
        ensure(sha(raw_snapshot) == active, 'Catalog snapshot checksum mismatch: STOP')
        data = json.loads(raw_snapshot)
        ensure(isinstance(data, dict) and type(data.get('schema')) is int
               and data['schema'] == CATALOG_CONTRACT['snapshot_schema'] and isinstance(data.get('lots'), list)
               and data['lots'], 'Unsupported catalog snapshot')
        return dict(contract=CATALOG_CONTRACT, active_sha256=active, state_sha256=sha(raw))

    def shared_registration(self):
        path = self.root/'shared-report.json'
        if not path.exists():
            return None
        ensure(meta(path)['mode'] == 0o600 and meta(path)['uid'] == os.getuid(), 'Unsafe shared component record')
        record = json.loads(regular(path))
        ensure(record['schema'] == 'dom-baseline-receipt/v2' and record['domain'] == DOMAIN,
               'Invalid shared component record')
        validate_component(record['component'])
        archive = self.root/'shared-receipts'/(digest(record)+'.json')
        ensure(meta(archive)['mode'] == 0o600 and meta(archive)['uid'] == os.getuid()
               and regular(archive) == canonical(record), 'Shared receipt archive mismatch')
        return record

    def shared_readback(self, snapshot, component):
        for name, wanted in component['files'].items():
            actual = snapshot['public'].get(name, {})
            ensure(all(actual.get(key) == value for key, value in wanted.items())
                   and actual.get('mode') == 0o644 and actual.get('uid') == os.getuid()
                   and actual.get('gid') == snapshot['public']['.htaccess']['gid'],
                   'Unregistered shared component bytes or permissions: ' + name)
        return {name: snapshot['public'][name] for name in sorted(SHARED_FILES)}

    def smtp_registration(self):
        path = self.root / 'smtp-registration.json'
        if not path.exists():
            return None
        ensure(meta(path)['mode'] == 0o600 and meta(path)['uid'] == os.getuid(),
               'Unsafe SMTP registration')
        record = json.loads(regular(path))
        ensure(record.get('schema') == 'dom-smtp-registration/v1'
               and checksum(record.get('package_sha256'))
               and checksum(record.get('plan_sha256'))
               and checksum(record.get('old_identity'))
               and checksum(record.get('new_identity'))
               and record['old_identity'] != record['new_identity'],
               'Invalid SMTP registration')
        run = real(self.root / 'smtp-migrations' / validate_id(record['migration_id']))
        ensure(run.is_dir() and stat.S_IMODE(run.stat().st_mode) == 0o700
               and run.stat().st_uid == os.getuid()
               and meta(run / 'receipt.json')['mode'] == 0o600
               and meta(run / 'receipt.json')['uid'] == os.getuid()
               and json.loads(regular(run / 'receipt.json')) == record,
               'SMTP registration archive mismatch')
        return record

    def matches_snapshot(self, before, current, *, shared):
        if shared:
            registered = self.shared_registration()
            ensure(registered, 'Migrate current receipt before planning a manifest release')
            self.shared_readback(current, registered['component'])
            before = dict(before, public={n: m for n, m in before['public'].items() if n not in SHARED_FILES})
            current = dict(current, public={n: m for n, m in current['public'].items() if n not in SHARED_FILES})
        if before == current:
            return True
        registration = self.smtp_registration()
        if registration and before['runtime_identity'] == registration['old_identity'] \
                and current['runtime_identity'] == registration['new_identity']:
            old = registration['old']; new = registration['new']
            ensure(before['config'] == old['config'] and before['runtime'] == old['runtime']
                   and before['public']['api/smtp-manifest.php'] == old['manifest']
                   and current['config'] == new['config'] and current['runtime'] == new['runtime']
                   and current['public']['api/smtp-manifest.php'] == new['manifest'],
                   'Unregistered SMTP drift: STOP')
            current = dict(current, config=old['config'], runtime=old['runtime'],
                           runtime_identity=registration['old_identity'],
                           public=dict(current['public'], **{'api/smtp-manifest.php': old['manifest']}))
        return before == current

    def baseline_plan(self, release_id, component):
        validate_component(component)
        run = self.run(release_id)
        self.verify_record(run)
        receipt = self.receipt(run)
        pointer = json.loads(regular(self.root/'current.json'))
        ensure(receipt['phase'] == 'verified' and pointer == dict(release_id=release_id,
               package_sha256=receipt['package_sha256']), 'Baseline migration requires the current verified release')
        ensure(all(r['phase'] in TERMINAL for r in self.list_backups()), 'Unfinished release: inspect status')
        after = receipt['after']
        smtp = self.smtp_registration()
        identity = (smtp['new_identity'] if smtp and smtp['source_release_id'] == release_id
                    else after['runtime_identity'])
        snapshot = self.snapshot(identity)
        shared = self.shared_readback(snapshot, component)
        ensure(set(after['public']) == set(snapshot['public']), 'Baseline paths differ: STOP')
        normalized = dict(snapshot, public=dict(snapshot['public'], **{n: after['public'][n] for n in SHARED_FILES}))
        ensure(self.matches_snapshot(after, normalized, shared=False),
               'Unregistered application or private drift: STOP')
        registration = self.shared_registration()
        plan = dict(schema='dom-baseline-plan/v2', action='baseline', domain=DOMAIN, release_id=release_id,
                    package_sha256=receipt['package_sha256'], receipt_sha256=digest(receipt),
                    policy_sha256=digest(self.policy), snapshot_sha256=digest(snapshot), snapshot=snapshot,
                    previous_registration_sha256=digest(registration) if registration else None,
                    catalog=self.catalog_state(),
                    changes=[dict(path=n, before=after['public'][n], after=shared[n]) for n in sorted(shared)],
                    component=component)
        plan['sha256'] = digest(plan)
        return dict(plan=plan, go=self.go(plan))

    def adopt_baseline(self, plan, go):
        self.check_plan(plan, 'baseline', go)
        with self.lock(publisher_runtime=plan['catalog'] is not None):
            ensure(self.baseline_plan(plan['release_id'], plan['component'])['plan'] == plan,
                   'Baseline migration plan changed: STOP')
            record = dict(schema='dom-baseline-receipt/v2', domain=DOMAIN,
                          source_release_id=plan['release_id'], source_package_sha256=plan['package_sha256'],
                          source_receipt_sha256=plan['receipt_sha256'], snapshot_sha256=plan['snapshot_sha256'],
                          component=plan['component'], shared={row['path']: row['after'] for row in plan['changes']},
                          catalog=plan['catalog'], plan_sha256=plan['sha256'], go_sha256=sha(go.encode()),
                          previous_registration_sha256=plan['previous_registration_sha256'])
            history = self.root/'shared-receipts'
            mkdir(history)
            archived = history/(digest(record)+'.json')
            if not archived.exists():
                atomic(archived, canonical(record))
            ensure(regular(archived) == canonical(record) and meta(archived)['mode'] == 0o600,
                   'Shared receipt archive mismatch')
            atomic(self.root/'shared-report.json', canonical(record))
        return record

    def preflight(self, manifest, package_bytes=0):
        target_policy = manifest['files'].get('public/.htaccess')
        ensure(target_policy in (APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256), 'Package Apache policy changed: STOP')
        identity = manifest['runtime_identity']
        snapshot = self.snapshot(identity)
        catalog = self.catalog_state()
        if catalog:
            ensure(target_policy == CATALOG_HTACCESS_SHA256 and CATALOG_PUBLIC_FILES <= set(manifest['public_allowlist']),
                   'Active catalog requires all compatible catalog routes')
            ensure(manifest['schema'] == V2 or not self.shared_registration(),
                   'A catalog release requires the current manifest contract')
        registration = None
        if manifest['schema'] == V2:
            validate_manifest_contract(manifest)
            registration = self.shared_registration()
            ensure(registration, 'Migrate current receipt before planning a manifest release')
            self.shared_readback(snapshot, registration['component'])
        # SMTP upgrades require a separate config migration; ordinary releases preserve config.
        ensure(snapshot['public']['api/smtp-manifest.php']['sha256'] == manifest['files']['public/api/smtp-manifest.php'], 'SMTP runtime migration requires separate reviewed scope')
        ensure(all(snapshot['runtime'][n]['sha256'] == manifest['files']['private/smtp-runtime/'+identity+'/'+n] for n in RUNTIME_FILES), 'Installed runtime differs from package')
        inventory = self.list_backups()
        ensure(all(r['phase'] in TERMINAL for r in inventory), 'Unfinished release: inspect status; no new deployment')
        needed = sum(v['size'] for v in snapshot['public'].values())*3 + package_bytes*2 + self.policy['reserve_bytes']
        result = dict(schema=1, domain=DOMAIN, snapshot=snapshot, snapshot_sha256=digest(snapshot),
                      inventory=inventory, capacity=self.capacity(needed))
        if manifest['schema'] == V2:
            result.update(catalog=catalog, shared=registration['component'], registration_sha256=digest(registration))
        return result

    def verification_scope(self, baseline, changes, migration, *, shared=False):
        if not (self.root / 'current.json').exists():
            return dict(profile='full', reason='no_current_receipt')
        pointer = json.loads(regular(self.root / 'current.json'))
        run = self.run(pointer['release_id'])
        self.verify_record(run)
        receipt = self.receipt(run)
        ensure(receipt['phase'] == 'verified' and receipt['package_sha256'] == pointer['package_sha256'],
               'Current verified baseline has drifted: STOP')
        ensure(self.matches_snapshot(receipt['after'], baseline, shared=shared),
               'Current verified baseline has drifted: STOP')
        if receipt['after'] != baseline:
            return dict(profile='full', reason='registered_shared_component_revision')
        if migration or not changes or any(
            not ui_path(change['path']) or change['action'] == 'delete'
            or (change['action'] == 'add' and change['path'] not in ROOT_ICONS and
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

    def plan(self, release_id, manifest, package_sha, package_bytes, *, qa=None):
        validate_id(release_id)
        ensure(not self.run(release_id).exists(), 'Release ID already reserved; use status, never replay')
        modern = manifest['schema'] == V2
        if modern:
            validate_qa(qa, manifest, package_sha)
        before = self.preflight(manifest, package_bytes)
        current = before['snapshot']['public']; wanted = {n:manifest['files']['public/'+n] for n in manifest['public_allowlist']}
        known = set(wanted)
        if self.root.exists() and (self.root/'current.json').exists():
            pointer=json.loads(regular(self.root/'current.json'))
            previous=json.loads(regular(self.run(pointer['release_id'])/'manifest.json'))
            known.update(previous['public_allowlist'])
        ensure(set(current)-known <= {'.envrc'}, 'Unexpected production paths; explicit adoption required')
        kept = {'.envrc'} | (SHARED_FILES if modern else set())
        changes=[]
        for name in sorted((set(current)|set(wanted))-kept):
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
                  http_verification=self.verification_scope(before['snapshot'], changes, migration, shared=modern))
        if modern:
            plan.update(schema='dom-plan/v2', tree=manifest['tree'], manifest_sha256=digest(manifest),
                        catalog=before['catalog'], shared=before['shared'],
                        registration_sha256=before['registration_sha256'], qa=qa,
                        keep=sorted(kept))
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

    def assert_catalog_state(self, expected):
        ensure(self.catalog_state() == expected, 'Catalog changed since plan: create a fresh plan')

    def restore(self, run, receipt, catalog=None):
        self.assert_catalog_state(catalog)
        m,files=self.verify_backup(run);plan=json.loads(regular(run/'plan.json'));baseline=m['baseline']
        current=self.snapshot(baseline['runtime_identity']);self.protect_unchanged(baseline,current)
        expected={n:v['sha256'] for n,v in baseline['public'].items()}
        candidate=json.loads(regular(run/'manifest.json'))
        changed={c['path'] for c in plan['changes']}
        shared = self.shared_registration()
        if shared:
            ensure(not changed & SHARED_FILES, 'Historical rollback changes shared files: separate component recovery required')
            self.shared_readback(current, shared['component'])
        temps = {str(PurePosixPath(n).with_name(temporary_name(PurePosixPath(n).name))): n for n in changed}
        leftovers = set(temps) & set(current['public'])
        for name in sorted(leftovers):
            original_mode = baseline['public'].get(temps[name], {}).get('mode', 0o644)
            safe_temporary(self.doc/name, modes=(0o600, 0o644, original_mode))
            current['public'].pop(name)
        ensure(set(current['public']) <= set(expected)|changed, 'Unexpected public drift blocks rollback')
        for name in set(expected)|set(current['public']):
            if name == '.envrc' or (shared and name in SHARED_FILES):
                continue
            actual=current['public'].get(name);old=baseline['public'].get(name)
            if name in changed and actual != old:
                new = candidate['files'].get('public/'+name)
                ensure((actual is None and (new is None or old is None))
                       or (actual and actual['sha256'] == new and actual['mode'] == 0o644
                           and actual['uid'] == os.getuid()), 'Third-party drift blocks rollback')
            elif name not in changed:
                ensure(actual==old, 'Unscoped drift blocks rollback')
        created = {str(folder) for name in changed for folder in PurePosixPath(name).parents}
        ensure(set(current['directories']) - set(baseline['directories']) <= created,
               'Unexpected directory drift blocks rollback')
        receipt.pop('http_progress', None)
        receipt['phase']='rolling_back';self.save(run,receipt)
        for name in sorted(leftovers):
            safe_unlink(self.doc/name)
        # Restore the previous consumers before removing files the new runtime depends on.
        for name in sorted(changed, key=lambda n: (
                0 if catalog and n in CATALOG_RUNTIME_FILES and n in baseline['public'] else 2 if n == 'index.html' else 1, n)):
            if name in baseline['public']:
                approved_htaccess(files['public/.htaccess'], baseline=True)
                path=real(self.doc/name)
                if not path.parent.exists():path.parent.mkdir(parents=True,mode=0o755)
                atomic(path,files['public/'+name],baseline['public'][name]['mode'],baseline['public'][name])
            elif (self.doc/name).exists():
                real(self.doc/name);regular(self.doc/name);safe_unlink(self.doc/name)
        for name in sorted(current['directories'], key=lambda n: (-n.count('/'), n)):
            if name not in baseline['directories']:
                folder=real(self.doc/name);folder.rmdir();sync_dir(folder.parent)
        restored = self.snapshot(baseline['runtime_identity'])
        ensure(self.matches_snapshot(baseline, restored, shared=bool(shared)), 'Rollback verification failed: STOP')
        self.assert_catalog_state(catalog)
        previous=receipt.get('previous_current')
        if previous and not (self.run(previous['release_id'])/'pruned.json').exists():
            atomic(self.root/'current.json',canonical(previous))
        elif (self.root/'current.json').exists():
            safe_unlink(self.root/'current.json')
        receipt['phase']='rolled_back';self.save(run,receipt)
        return dict(phase='rolled_back',release_id=run.name,mutable_state_restored=False,
                    restored_public={n:v['sha256'] for n,v in restored['public'].items() if n!='.envrc'})

    def expected_public(self, manifest, plan):
        wanted = {name: manifest['files']['public/'+name] for name in manifest['public_allowlist']}
        if manifest['schema'] == V2:
            wanted.update({name: plan['snapshot']['public'][name]['sha256'] for name in SHARED_FILES})
        return wanted

    def prepare_run(self, run, plan, manifest, raw, go):
        # Before the durable rename no public file has changed and the ID is unused.
        # The next approved operation can replace the abandoned private preparation.
        staging = real(self.private/'manager-prepare')
        if staging.exists():
            ensure(staging.is_dir() and stat.S_IMODE(staging.stat().st_mode) == 0o700
                   and staging.stat().st_uid == os.getuid(), 'Unsafe release preparation')
            shutil.rmtree(str(staging))
        mkdir(staging)
        ready = staging/run.name
        mkdir(ready)
        try:
            atomic(ready/'plan.json',canonical(plan))
            atomic(ready/'manifest.json',canonical(manifest))
            atomic(ready/'package.tar.gz',raw)
            r=dict(schema=2 if manifest['schema'] == V2 else 1, release_id=run.name,
                   package_sha256=sha(raw), phase='backed_up', created_unix=int(time.time()),
                   pinned=not self.automatic() and not (self.root/'current.json').exists(), go_sha256=sha(go.encode()))
            if (self.root/'current.json').exists():
                r['previous_current']=json.loads(regular(self.root/'current.json'))
            r['backup_sha256']=self.backup(ready,plan,manifest)
            self.save(ready,r)
            ready.rename(run)
            sync_dir(self.root)
            sync_dir(staging)
            return r
        finally:
            shutil.rmtree(str(staging))

    def apply(self, raw, plan, go):
        self.check_plan(plan,'apply',go)
        manifest,files=verify_package(raw,plan['package_sha256'])
        ensure(manifest['commit']==plan['commit'] and len(raw)==plan['package_bytes'], 'Package changed')
        catalog = plan.get('catalog') if manifest['schema'] == V2 else self.catalog_state()
        with self.lock(publisher_runtime=catalog is not None):
            fresh=self.plan(plan['release_id'],manifest,sha(raw),len(raw),qa=plan.get('qa'))
            fresh_plan = fresh['plan']
            new_fields = {'http_verification', 'quota_evidence_sha256'}
            if manifest['schema'] != V2 and not new_fields.intersection(plan):
                fresh_plan = {k: v for k, v in fresh_plan.items() if k not in new_fields | {'sha256'}}
                fresh_plan['sha256'] = digest(fresh_plan)
            ensure(fresh_plan == plan and fresh['capacity']['ready'], 'Drift or insufficient capacity: create a fresh plan')
            if manifest['schema'] == V2 and b'CONSENT_MAIN_SHA256' in files['public/api/lead-core.php']:
                check_consent_approval(self.private, consent_identity(files))
            run=self.run(plan['release_id'])
            r=self.prepare_run(run, plan, manifest, raw, go)
            ensure(self.snapshot(manifest['runtime_identity'])==plan['snapshot'],'Production drift before publication')
            self.assert_catalog_state(catalog)
            r['phase']='publishing';self.save(run,r)
            try:
                catalog_route = (plan.get('apache_policy_migration') or {}).get('scope') == 'PRICE-SYNC-002'
                def publication_order(change):
                    name = change['path']
                    if change['action'] == 'delete':
                        return 5, name
                    if name == '.htaccess':
                        return 4 if catalog_route else 0, name
                    # The saved SmartCaptcha vault makes the PHP dependencies reachable even before activation.
                    if catalog and name in CATALOG_RUNTIME_FILES:
                        return 2, name
                    return (3 if name == 'index.html' else 1), name
                for change in sorted(plan['changes'], key=publication_order):
                    path=real(self.doc/change['path'])
                    ensure((meta(path) if path.exists() else None)==plan['snapshot']['public'].get(change['path']), 'Scoped target drift during publication')
                    self.publish(change['path'],files.get('public/'+change['path']))
                after=self.snapshot(manifest['runtime_identity']);self.protect_unchanged(plan['snapshot'],after)
                wanted=self.expected_public(manifest,plan)
                ensure({n:v['sha256'] for n,v in after['public'].items() if n!='.envrc'}==wanted,'Publication byte verification failed')
                self.assert_catalog_state(catalog)
                atomic(self.root/'current.json',canonical(dict(release_id=run.name,package_sha256=sha(raw))))
                r['after']=after;r['phase']='awaiting_http_verify';self.save(run,r)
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
        ensure(receipt['phase'] in ('awaiting_http_verify', 'verified')
               and pointer == dict(release_id=run.name, package_sha256=plan['package_sha256'])
               and json.loads(regular(run / 'plan.json')) == plan, 'Current pending release or approved plan mismatch: STOP')
        self.verify_record(run)
        snapshot = self.snapshot(plan['snapshot']['runtime_identity'])
        if receipt['phase'] == 'verified':
            ensure(self.matches_snapshot(receipt['after'], snapshot, shared=plan['schema'] == 'dom-plan/v2'),
                   'Published snapshot drift: STOP')
            return dict(phase='verified', http=receipt['http'])
        ensure(snapshot == receipt['after'], 'Published snapshot drift: STOP')
        progress = receipt.get('http_progress', {})
        age = time.time() - progress.get('started_unix', 0)
        usable = progress.get('files', []) if 0 <= age <= HTTP_PROGRESS_SECONDS else []
        result = dict(phase=receipt['phase'], receipt_sha256=digest(receipt),
                      snapshot_sha256=digest(receipt['after']), checked_files=usable)
        if plan.get('catalog'):
            catalog = self.catalog_state()
            ensure(catalog, 'Live catalog disappeared: STOP')
            result['catalog_snapshot'] = catalog['active_sha256']
        return result

    def checkpoint_http(self, plan, go, state, files):
        with self.lock():
            ensure(state['phase'] == 'awaiting_http_verify' and state == self.http_state(plan, go),
                   'HTTP verification state changed: STOP')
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
        if plan.get('catalog') or 'publisher_runtime_migration' in plan:
            ensure(re.fullmatch('[a-f0-9]{64}', evidence.get('catalog_snapshot') or ''),
                   'Live catalog HTTP evidence required')
        names = http_files(manifest, plan, profile)
        ensure(evidence.get('status') == 'PASS' and evidence.get('package_sha256') == plan['package_sha256']
               and evidence.get('plan_sha256') == plan['sha256'] and evidence.get('snapshot_sha256') == digest(receipt['after'])
               and evidence.get('baseline') == (plan['http_verification']['baseline'] if profile == 'compact' else None)
               and evidence.get('verified_files') == len(names) and evidence.get('public_static_files_verified') is True
               and evidence.get('no_post') is True, 'Incomplete or unbound HTTP verification evidence')

    def attest(self, plan, go, state, evidence):
        with self.lock():
            ensure(state['phase'] == 'awaiting_http_verify' and state == self.http_state(plan, go),
                   'HTTP verification state changed: STOP')
            run = self.run(plan['release_id'])
            receipt = self.receipt(run)
            manifest = json.loads(regular(run / 'manifest.json'))
            self.validate_http_evidence(plan, manifest, receipt, evidence)
            if plan.get('catalog'):
                ensure(evidence.get('catalog_snapshot') == state['catalog_snapshot'],
                       'Catalog advanced during verify: retry verify against the new snapshot')
            receipt.pop('http_progress', None)
            receipt['phase'] = 'verified'
            receipt['http'] = dict(evidence, release_phase='verified')
            self.save(run, receipt)
        result = dict(phase='verified', release_id=run.name)
        if self.automatic():
            result['retention'] = self.rotate(run.name)
        return result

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
        catalog = self.catalog_state()
        if catalog:
            ensure(CATALOG_PUBLIC_FILES <= set(target), 'Rollback target lacks compatible catalog routes')
        shared = self.shared_registration()
        if shared:
            ensure(not any(c['path'] in SHARED_FILES for c in base['changes']),
                   'Historical rollback changes shared files: separate component recovery required')
            self.shared_readback(snapshot, shared['component'])
        plan=dict(schema='dom-plan/v1',action='rollback',domain=DOMAIN,release_id=release_id,package_sha256=r['package_sha256'],
                  receipt_sha256=digest(r),snapshot=snapshot,policy_sha256=digest(self.policy),catalog=catalog)
        plan['sha256']=digest(plan)
        return dict(plan=plan,go=self.go(plan))

    def rollback(self, plan, go):
        self.check_plan(plan,'rollback',go)
        catalog = plan.get('catalog')
        with self.lock(publisher_runtime=catalog is not None):
            ensure(self.rollback_plan(plan['release_id'])['plan']==plan, 'Rollback plan drift')
            run=self.run(plan['release_id']);return self.restore(run,self.receipt(run),catalog)

    def status(self, release_id):
        pointer = self.root/'current.json'
        if release_id is None:
            if not pointer.exists():
                return dict(phase='no_current_release', managed=self.list_backups())
            release_id = json.loads(regular(pointer))['release_id']
        run=self.run(release_id)
        if not run.exists():
            return dict(phase='not_reserved', release_id=release_id)
        r=self.receipt(run)
        result={k:r[k] for k in ['schema','release_id','package_sha256','phase','created_unix','backup_sha256'] if k in r}
        if (run/'pruned.json').exists():
            result['phase']='pruned';result['receipt_phase']=r['phase'];return result
        if r['phase']=='verified':self.verify_record(run)
        current=json.loads(regular(self.root/'current.json')) if (self.root/'current.json').exists() else None
        result['is_current']=bool(current and current['release_id']==release_id)
        if result['is_current'] and r['phase'] in ['verified','awaiting_http_verify']:
            try:
                registration = self.smtp_registration()
                identity = (registration['new_identity'] if registration and
                            registration['source_release_id'] == release_id else
                            r['after']['runtime_identity'])
                current_snapshot = self.snapshot(identity)
                registration = self.shared_registration()
                matches = self.matches_snapshot(r['after'], current_snapshot, shared=registration is not None)
                result['catalog'] = self.catalog_state()
                result['baseline_receipt'] = registration
            except Exception:
                matches = False
            result['current_files_match_receipt']=matches
            if not matches:result['receipt_phase']=r['phase'];result['phase']='drifted'
        if r['schema'] == 2:
            result['receipt'] = {key: r[key] for key in ('schema', 'release_id', 'phase', 'created_unix',
                                 'package_sha256', 'backup_sha256', 'go_sha256', 'http') if key in r}
            plan = json.loads(regular(run/'plan.json'))
            result['receipt'].update({key: plan[key] for key in ('commit', 'tree', 'manifest_sha256', 'catalog', 'shared')})
            result['receipt']['plan_sha256'] = plan['sha256']
            result['receipt']['qa_sha256'] = digest(plan['qa'])
        return result

    def verify_record(self, run):
        # A terminal/verified label is never sufficient evidence of a restore point.
        real(run);ensure(run.is_dir() and stat.S_IMODE(run.stat().st_mode)==0o700, 'Unsafe run directory')
        present={path.name for path in run.iterdir()}
        interrupted_receipt = temporary_name('receipt.json')
        marker_tmp = temporary_name('pruned.json')
        if self.automatic() and marker_tmp in present:
            safe_temporary(run/marker_tmp)
            present.remove(marker_tmp)
        if interrupted_receipt in present:
            safe_temporary(run/interrupted_receipt)
            present.remove(interrupted_receipt)
        ensure(present<=RUN_FILES, 'Unknown run member: STOP')
        for name in present:
            ensure(meta(run/name)['mode']==0o600, 'Run files must be regular private 0600 files')
        ensure({'receipt.json','package.tar.gz','manifest.json','plan.json'}<=present, 'Incomplete release record: STOP')
        receipt=self.receipt(run)
        phase=receipt['phase']
        ensure(receipt['schema'] in (1, 2) and receipt['release_id']==run.name
               and phase in BACKED_UP_PHASES|{'reserved'}, 'Receipt identity/phase mismatch')
        # Existing immutable release records retain their exact v1 policy.
        # This is never used by build/verify/apply for a new package.
        raw=regular(run/'package.tar.gz');manifest,_=verify_package(raw,receipt['package_sha256'],historical=True)
        ensure(json.loads(regular(run/'manifest.json'))==manifest, 'Stored manifest differs from package')
        plan=json.loads(regular(run/'plan.json'));unsigned=dict(plan);supplied=unsigned.pop('sha256')
        modern = manifest['schema'] == V2
        ensure(supplied==digest(unsigned) and plan['schema'] == ('dom-plan/v2' if modern else 'dom-plan/v1')
               and receipt['schema'] == (2 if modern else 1)
               and plan['action']=='apply' and plan['domain']==DOMAIN
               and plan['release_id']==run.name and plan['package_sha256']==receipt['package_sha256']
               and plan['commit']==manifest['commit'] and plan['package_bytes']==len(raw)
               and plan['snapshot_sha256']==digest(plan['snapshot'])
               and plan['snapshot']['runtime_identity']==manifest['runtime_identity']
               and receipt['go_sha256']==sha(self.go(plan).encode()), 'Receipt/plan/package mismatch')
        if modern:
            validate_qa(plan['qa'], manifest, receipt['package_sha256'])
            ensure(plan['manifest_sha256'] == digest(manifest) and plan['tree'] == manifest['tree']
                   and all(row['path'] not in SHARED_FILES for row in plan['changes']), 'Manifest contract record mismatch')
        if phase in BACKED_UP_PHASES or {'backup.json','backup.tar.gz'} & present:
            ensure(RUN_FILES<=present, 'Incomplete backup record: STOP')
            backup,files=self.verify_backup(run)
            ensure(json.loads(regular(run/'backup.json'))['sha256']==receipt.get('backup_sha256'), 'Receipt backup SHA mismatch')
        else:backup=files=None
        if phase in ['verified','awaiting_http_verify']:
            after=receipt['after'];wanted=self.expected_public(manifest,plan)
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
            if run.name in ('lock', 'current.json', 'shared-report.json', 'smtp-registration.json'):
                continue
            if run.name in ('shared-receipts', 'smtp-migrations'):
                ensure(run.is_dir() and stat.S_IMODE(run.stat().st_mode) == 0o700
                       and run.stat().st_uid == os.getuid(), 'Unsafe shared receipt directory')
                continue
            if run.name in {temporary_name(n) for n in ('current.json', 'shared-report.json', 'smtp-registration.json')}:
                safe_temporary(run)
                continue
            ensure(run.is_dir(),'Unknown manager entry: STOP');validate_id(run.name)
            r=self.receipt(run)
            ensure(r['release_id']==run.name,'Receipt identity mismatch')
            if (run/'pruned.json').exists():
                extra = {p.name for p in run.iterdir()} - {'receipt.json', 'pruned.json'}
                if extra:
                    self.remaining(run, extra)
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

    def smtp_migration_plan(self, migration_id, raw, package_sha, qa):
        """Read-only, exact migration of the installed SMTP runtime and its two consumers."""
        validate_id(migration_id)
        manifest, files = verify_package(raw, package_sha)
        ensure(manifest['schema'] == V2, 'SMTP migration requires a v2 package')
        validate_qa(qa, manifest, package_sha)
        ensure(self.smtp_registration() is None, 'SMTP migration already registered')
        pointer = json.loads(regular(self.root / 'current.json'))
        source_id = validate_id(pointer['release_id'])
        source_run = self.run(source_id)
        self.verify_record(source_run)
        receipt = self.receipt(source_run)
        ensure(receipt['phase'] == 'verified' and receipt['package_sha256'] == pointer['package_sha256'],
               'Current verified release required')
        old_id = receipt['after']['runtime_identity']
        new_id = manifest['runtime_identity']
        ensure(old_id != new_id and checksum(old_id) and checksum(new_id), 'Distinct runtime identities required')
        old = self.snapshot(old_id)
        ensure(self.matches_snapshot(receipt['after'], old, shared=True), 'Current release drift: STOP')
        shared = self.shared_registration()
        ensure(shared is not None, 'Existing v2 shared baseline required')
        self.shared_readback(old, shared['component'])
        ensure(all(row['phase'] in TERMINAL for row in self.list_backups()),
               'Unfinished release: STOP')
        old_upstream = json.loads(regular(self.runtime(old_id) / 'manifest.json'))
        new_upstream = json.loads(files['private/smtp-runtime/' + new_id + '/manifest.json'])
        ensure(old_upstream['version'] == '7.1.1' and new_upstream['version'] == '7.4.1',
               'Only reviewed PHPMailer 7.1.1 to 7.4.1 migration is supported')
        target_manifest = files['public/api/smtp-manifest.php']
        ensure(new_id.encode() in target_manifest and old_id.encode() not in target_manifest,
               'Candidate SMTP manifest identity mismatch')
        for name in manifest['public_allowlist']:
            if name in SHARED_FILES or name == 'api/smtp-manifest.php':
                continue
            ensure(old['public'].get(name, {}).get('sha256') == manifest['files']['public/' + name],
                   'SMTP migration package changes unrelated public file: ' + name)
        config = regular(self.private / 'config.php')
        needle = b'/smtp-runtime/' + old_id.encode()
        ensure(config.count(needle) == 1, 'Expected one pinned SMTP_RUNTIME in private config')
        new_config = config.replace(needle, b'/smtp-runtime/' + new_id.encode())
        ensure(sha(config) == old['config']['sha256'], 'Private config changed during plan')
        catalog = self.catalog_state()
        needed = len(raw) * 2 + sum(row['size'] for row in old['public'].values()) + self.policy['reserve_bytes']
        capacity = self.capacity(needed)
        plan = dict(schema='dom-smtp-plan/v1', action='smtp-migrate', domain=DOMAIN,
                    release_id=migration_id, source_release_id=source_id,
                    source_package_sha256=receipt['package_sha256'], source_receipt_sha256=digest(receipt),
                    package_sha256=package_sha, package_bytes=len(raw),
                    commit=manifest['commit'], tree=manifest['tree'], manifest_sha256=digest(manifest),
                    old_identity=old_id, new_identity=new_id, snapshot=old,
                    snapshot_sha256=digest(old), config_after_sha256=sha(new_config),
                    public_manifest_after_sha256=sha(target_manifest),
                    runtime_files={name: manifest['files']['private/smtp-runtime/' + new_id + '/' + name]
                                   for name in RUNTIME_FILES},
                    catalog=catalog, shared_registration_sha256=digest(shared),
                    qa=qa, policy_sha256=digest(self.policy),
                    quota_evidence_sha256=digest(self.policy.get('quota_evidence', {})))
        plan['sha256'] = digest(plan)
        return dict(plan=plan, capacity=capacity, go=self.go(plan))

    def prepare_smtp_run(self, run, plan, raw):
        # A run becomes resumable only once every immutable backup is durable.
        # An interrupted preparation cannot leave a half-created transaction ID.
        mkdir(run.parent)
        staging = run.parent / ('.prepare-' + run.name)
        if staging.exists():
            real(staging)
            expected = {'plan.json', 'package.tar.gz', 'old-config.php', 'old-manifest.php',
                        'receipt.json'} | {'old-runtime/' + name for name in RUNTIME_FILES}
            for path in [staging] + list(staging.rglob('*')):
                real(path)
                name = str(path.relative_to(staging))
                if path.is_dir():
                    ensure(name in ('.', 'old-runtime', 'old-runtime/src')
                           and stat.S_IMODE(path.stat().st_mode) == 0o700
                           and path.stat().st_uid == os.getuid(), 'Unsafe SMTP preparation directory')
                else:
                    ensure(name in expected or name in {
                        str(PurePosixPath(n).with_name(temporary_name(PurePosixPath(n).name)))
                        for n in expected}, 'Unknown SMTP preparation file')
                    safe_temporary(path)
            shutil.rmtree(str(staging))
        mkdir(staging)
        atomic(staging / 'plan.json', canonical(plan))
        atomic(staging / 'package.tar.gz', raw)
        atomic(staging / 'old-config.php', regular(self.private / 'config.php'))
        atomic(staging / 'old-manifest.php', regular(self.doc / 'api/smtp-manifest.php'))
        old_runtime = staging / 'old-runtime'
        mkdir(old_runtime); mkdir(old_runtime / 'src')
        for name in RUNTIME_FILES:
            atomic(old_runtime / name, regular(self.runtime(plan['old_identity']) / name))
        atomic(staging / 'receipt.json', canonical(dict(phase='prepared', plan_sha256=plan['sha256'])))
        staging.rename(run)
        sync_dir(run.parent)

    def smtp_transition_snapshot(self, identity, manifest_bytes):
        snapshot = self.snapshot(identity)
        temporary = 'api/' + temporary_name('smtp-manifest.php')
        if temporary in snapshot['public']:
            path = self.doc / temporary
            safe_temporary(path, modes=(0o644,))
            targets = manifest_bytes if isinstance(manifest_bytes, tuple) else (manifest_bytes,)
            data = regular(path)
            ensure(any(target.startswith(data) for target in targets),
                   'Unexpected SMTP manifest temporary bytes')
            # Only the worker-owned, exact target prefix is recoverable. atomic() removes it.
            snapshot['public'].pop(temporary)
        return snapshot

    def smtp_migration_apply(self, raw, plan, go):
        self.check_plan(plan, 'smtp-migrate', go)
        ensure(plan['schema'] == 'dom-smtp-plan/v1' and sha(raw) == plan['package_sha256'],
               'Wrong SMTP migration package')
        manifest, files = verify_package(raw, plan['package_sha256'])
        validate_qa(plan['qa'], manifest, plan['package_sha256'])
        ensure(manifest['commit'] == plan['commit'] and manifest['tree'] == plan['tree']
               and digest(manifest) == plan['manifest_sha256'] and len(raw) == plan['package_bytes'],
               'SMTP migration candidate changed')
        with self.lock(publisher_runtime=plan['catalog'] is not None):
            run_root = self.root / 'smtp-migrations'
            run = run_root / validate_id(plan['release_id'])
            if not run.exists():
                fresh = self.smtp_migration_plan(plan['release_id'], raw, plan['package_sha256'], plan['qa'])
                ensure(fresh['plan'] == plan and fresh['capacity']['ready'],
                       'SMTP plan drift or insufficient capacity')
                self.prepare_smtp_run(run, plan, raw)
            receipt = json.loads(regular(run / 'receipt.json'))
            ensure(receipt['phase'] in ('prepared', 'registered')
                   and not (run / 'rollback-plan.json').exists(),
                   'SMTP rollback already started or completed; do not replay migration GO')
            ensure(receipt['plan_sha256'] == plan['sha256'], 'SMTP receipt plan mismatch')
            ensure(json.loads(regular(run / 'plan.json')) == plan
                   and sha(regular(run / 'package.tar.gz')) == plan['package_sha256'],
                   'SMTP migration archive differs from approved plan')
            old_config = regular(run / 'old-config.php')
            old_manifest = regular(run / 'old-manifest.php')
            old = plan['snapshot']
            ensure(sha(old_config) == old['config']['sha256']
                   and sha(old_manifest) == old['public']['api/smtp-manifest.php']['sha256'],
                   'SMTP backup SHA mismatch')
            for name in RUNTIME_FILES:
                ensure(sha(regular(run / 'old-runtime' / name)) == old['runtime'][name]['sha256'],
                       'Old runtime backup mismatch')
            target_config = old_config.replace(b'/smtp-runtime/' + plan['old_identity'].encode(),
                                                b'/smtp-runtime/' + plan['new_identity'].encode())
            ensure(sha(target_config) == plan['config_after_sha256'], 'Target config SHA mismatch')
            target_manifest = files['public/api/smtp-manifest.php']
            ensure(sha(target_manifest) == plan['public_manifest_after_sha256'],
                   'Target public SMTP manifest SHA mismatch')
            runtime = self.runtime(plan['new_identity'])
            mkdir(self.private / 'smtp-runtime'); mkdir(runtime); mkdir(runtime / 'src')
            for name in RUNTIME_FILES:
                path = runtime / name
                data = files['private/smtp-runtime/' + plan['new_identity'] + '/' + name]
                ensure(sha(data) == plan['runtime_files'][name], 'Candidate runtime SHA mismatch')
                if path.exists():
                    ensure(meta(path)['sha256'] == sha(data) and meta(path)['mode'] == 0o600,
                           'Pre-existing runtime differs: STOP')
                else:
                    atomic(path, data)
            ensure(json.loads(regular(self.root / 'current.json')) ==
                   dict(release_id=plan['source_release_id'], package_sha256=plan['source_package_sha256']),
                   'Source release changed during SMTP migration')
            ensure(self.catalog_state() == plan['catalog']
                   and digest(self.shared_registration()) == plan['shared_registration_sha256'],
                   'Catalog or shared component changed during SMTP migration')
            live = self.smtp_transition_snapshot(plan['old_identity'], target_manifest)
            ensure(live['directories'] == old['directories'] and live['runtime'] == old['runtime']
                   and {k:v for k,v in live['public'].items() if k != 'api/smtp-manifest.php'} ==
                       {k:v for k,v in old['public'].items() if k != 'api/smtp-manifest.php'},
                   'Unrelated production drift during SMTP migration')
            config_sha = live['config']['sha256']
            manifest_sha = live['public']['api/smtp-manifest.php']['sha256']
            ensure((config_sha, manifest_sha) in (
                (old['config']['sha256'], old['public']['api/smtp-manifest.php']['sha256']),
                (plan['config_after_sha256'], old['public']['api/smtp-manifest.php']['sha256']),
                (plan['config_after_sha256'], plan['public_manifest_after_sha256'])),
                'Unexpected partial SMTP transition: STOP')
            if config_sha == old['config']['sha256']:
                atomic(self.private / 'config.php', target_config, 0o600, old['config'])
            if manifest_sha == old['public']['api/smtp-manifest.php']['sha256'] or \
                    (self.doc / 'api' / temporary_name('smtp-manifest.php')).exists():
                atomic(self.doc / 'api/smtp-manifest.php', target_manifest, 0o644,
                       old['public']['api/smtp-manifest.php'])
            after = self.snapshot(plan['new_identity'])
            ensure(after['config']['sha256'] == plan['config_after_sha256']
                   and after['public']['api/smtp-manifest.php']['sha256'] == plan['public_manifest_after_sha256']
                   and {name: row['sha256'] for name, row in after['runtime'].items()} == plan['runtime_files'],
                   'SMTP migration readback failed')
            record = dict(schema='dom-smtp-registration/v1', phase='registered',
                          migration_id=plan['release_id'], source_release_id=plan['source_release_id'],
                          source_package_sha256=plan['source_package_sha256'],
                          package_sha256=plan['package_sha256'], plan_sha256=plan['sha256'],
                          go_sha256=sha(go.encode()), old_identity=plan['old_identity'],
                          new_identity=plan['new_identity'], catalog=plan['catalog'],
                          old=dict(config=old['config'], runtime=old['runtime'],
                                   manifest=old['public']['api/smtp-manifest.php']),
                          new=dict(config=after['config'], runtime=after['runtime'],
                                   manifest=after['public']['api/smtp-manifest.php']))
            atomic(run / 'receipt.json', canonical(record))
            atomic(self.root / 'smtp-registration.json', canonical(record))
            ensure(self.smtp_registration() == record and self.matches_snapshot(
                   old, after, shared=False), 'SMTP registration readback failed')
            return dict(status='REGISTERED', migration_id=run.name,
                        old_identity=plan['old_identity'], new_identity=plan['new_identity'],
                        package_sha256=plan['package_sha256'], plan_sha256=plan['sha256'],
                        config_preserved_except_runtime=True, public_files_changed=1)

    def smtp_recovery_state(self, migration_id, allow_terminal=False):
        """Read a completed journal and recognize only its exact recoverable states."""
        run = real(self.root / 'smtp-migrations' / validate_id(migration_id))
        ensure(run.is_dir() and stat.S_IMODE(run.stat().st_mode) == 0o700
               and run.stat().st_uid == os.getuid(), 'Private SMTP journal required')
        source = json.loads(regular(run / 'plan.json'))
        unsigned = dict(source); supplied = unsigned.pop('sha256')
        ensure(supplied == digest(unsigned) and source['schema'] == 'dom-smtp-plan/v1'
               and source['domain'] == DOMAIN and source['action'] == 'smtp-migrate'
               and source['release_id'] == migration_id
               and source['snapshot_sha256'] == digest(source['snapshot']),
               'Invalid SMTP source plan')
        raw = regular(run / 'package.tar.gz')
        manifest, files = verify_package(raw, source['package_sha256'])
        validate_qa(source['qa'], manifest, source['package_sha256'])
        ensure(len(raw) == source['package_bytes'] and digest(manifest) == source['manifest_sha256']
               and manifest['commit'] == source['commit'] and manifest['tree'] == source['tree']
               and manifest['runtime_identity'] == source['new_identity']
               and source['snapshot']['runtime_identity'] == source['old_identity'],
               'SMTP journal candidate mismatch')
        pointer = json.loads(regular(self.root / 'current.json'))
        ensure(pointer == dict(release_id=source['source_release_id'],
                               package_sha256=source['source_package_sha256']),
               'A later release exists: rollback its application first')
        source_run = self.run(source['source_release_id'])
        self.verify_record(source_run)
        ensure(digest(self.receipt(source_run)) == source['source_receipt_sha256'],
               'SMTP source receipt changed')
        receipt = json.loads(regular(run / 'receipt.json'))
        phases = ('prepared', 'registered', 'rolled_back') if allow_terminal else ('prepared', 'registered')
        ensure(receipt['phase'] in phases and receipt['plan_sha256'] == source['sha256'],
               'SMTP journal is not recoverable')
        old = source['snapshot']
        old_config = regular(run / 'old-config.php')
        old_manifest = regular(run / 'old-manifest.php')
        ensure(sha(old_config) == old['config']['sha256']
               and sha(old_manifest) == old['public']['api/smtp-manifest.php']['sha256'],
               'SMTP rollback backup mismatch')
        for name in RUNTIME_FILES:
            ensure(sha(regular(run / 'old-runtime' / name)) == old['runtime'][name]['sha256'],
                   'Old runtime backup mismatch')
        needle = b'/smtp-runtime/' + source['old_identity'].encode()
        ensure(old_config.count(needle) == 1, 'Invalid saved SMTP config')
        new_config = old_config.replace(needle, b'/smtp-runtime/' + source['new_identity'].encode())
        new_manifest = files['public/api/smtp-manifest.php']
        ensure(sha(new_config) == source['config_after_sha256']
               and sha(new_manifest) == source['public_manifest_after_sha256'],
               'SMTP rollback target mismatch')
        registration = self.smtp_registration()
        ensure(registration is None or
               (registration['migration_id'] == migration_id
                and registration['plan_sha256'] == source['sha256']),
               'Another SMTP migration is registered')
        rolling_back = (run / 'rollback-plan.json').exists()
        targets = (old_manifest, new_manifest) if rolling_back else (new_manifest,)
        current = self.smtp_transition_snapshot(source['old_identity'], targets)
        shared = self.shared_registration()
        ensure(shared is not None, 'Registered shared baseline required')
        self.shared_readback(current, shared['component'])
        excluded = SHARED_FILES | {'api/smtp-manifest.php'}
        ensure(current['runtime'] == old['runtime'] and current['directories'] == old['directories']
               and {k:v for k,v in current['public'].items() if k not in excluded} ==
                   {k:v for k,v in old['public'].items() if k not in excluded},
               'Unrelated drift during SMTP recovery')
        expected_config = dict(old['config'], sha256=sha(new_config), size=len(new_config))
        expected_manifest = dict(old['public']['api/smtp-manifest.php'],
                                 sha256=sha(new_manifest), size=len(new_manifest))
        ensure(current['config'] in (old['config'], expected_config)
               and current['public']['api/smtp-manifest.php'] in
                   (old['public']['api/smtp-manifest.php'], expected_manifest),
               'Unrecognized SMTP config or manifest metadata')
        config_new = current['config'] == expected_config
        manifest_new = current['public']['api/smtp-manifest.php'] == expected_manifest
        ensure(not (manifest_new and not config_new) or rolling_back,
               'Rollback intermediate state lacks its durable journal')
        if config_new or manifest_new:
            runtime = self.runtime(source['new_identity'])
            ensure(runtime.is_dir() and stat.S_IMODE(runtime.stat().st_mode) == 0o700
                   and runtime.stat().st_uid == os.getuid(), 'Unsafe target SMTP runtime')
            for name in RUNTIME_FILES:
                item = meta(runtime / name)
                ensure(item['sha256'] == source['runtime_files'][name]
                       and item['mode'] == 0o600 and item['uid'] == os.getuid(),
                       'Target SMTP runtime differs from journal')
        transition = {(False, False): 'old', (True, False): 'config_switched',
                      (True, True): 'new', (False, True): 'rollback_config_restored'}[(config_new, manifest_new)]
        temporary = self.doc / 'api' / temporary_name('smtp-manifest.php')
        state = dict(snapshot=current, snapshot_sha256=digest(current),
                     transition=transition, catalog=self.catalog_state(),
                     shared_registration_sha256=digest(shared),
                     migration_receipt_sha256=digest(receipt),
                     registration_sha256=digest(registration) if registration else None,
                     temporary_manifest=meta(temporary) if temporary.exists() else None)
        return run, source, receipt, state, old_config, old_manifest

    def smtp_rollback_plan(self, migration_id):
        run, source, receipt, state, _, _ = self.smtp_recovery_state(migration_id)
        # A fresh plan can recover an interrupted forward switch or rollback after
        # independent RPM/shared publication. Its new GO remains bound to that live state.
        plan = dict(state, schema='dom-smtp-rollback/v1', action='smtp-rollback', domain=DOMAIN,
                    release_id=migration_id, package_sha256=source['package_sha256'],
                    source_plan_sha256=source['sha256'], policy_sha256=digest(self.policy))
        plan['sha256'] = digest(plan)
        return dict(plan=plan, go=self.go(plan))

    def smtp_rollback(self, plan, go):
        self.check_plan(plan, 'smtp-rollback', go)
        ensure(plan['schema'] == 'dom-smtp-rollback/v1', 'Wrong SMTP rollback schema')
        with self.lock(publisher_runtime=plan['catalog'] is not None):
            run = self.root / 'smtp-migrations' / validate_id(plan['release_id'])
            rollback_path = run / 'rollback-plan.json'
            stored = json.loads(regular(rollback_path)) if rollback_path.exists() else None
            if stored != plan:
                ensure(self.smtp_rollback_plan(plan['release_id'])['plan'] == plan,
                       'SMTP rollback plan drift')
                history = run / 'rollback-plans'
                mkdir(history)
                for item in ([stored] if stored is not None else []) + [plan]:
                    unsigned = dict(item); supplied = unsigned.pop('sha256')
                    ensure(supplied == digest(unsigned), 'Invalid previous SMTP rollback plan')
                    archived = history / (supplied + '.json')
                    if not archived.exists():
                        atomic(archived, canonical(item))
                    ensure(regular(archived) == canonical(item), 'SMTP rollback history mismatch')
                atomic(rollback_path, canonical(plan))
            run, source, receipt, state, old_config, old_manifest = self.smtp_recovery_state(
                plan['release_id'], allow_terminal=True)
            ensure(plan['source_plan_sha256'] == source['sha256']
                   and plan['package_sha256'] == source['package_sha256'],
                   'SMTP rollback plan source mismatch')
            ensure(state['catalog'] == plan['catalog'], 'Catalog changed during SMTP rollback')
            ensure(state['shared_registration_sha256'] == plan['shared_registration_sha256'],
                   'Shared component changed during SMTP rollback')
            if receipt['phase'] == 'rolled_back':
                ensure(receipt['rollback_plan_sha256'] == plan['sha256']
                       and receipt['rollback_go_sha256'] == sha(go.encode())
                       and state['transition'] == 'old' and state['registration_sha256'] is None,
                       'Terminal SMTP rollback receipt mismatch')
            else:
                ensure(state['migration_receipt_sha256'] == plan['migration_receipt_sha256'],
                       'SMTP migration receipt changed during rollback')
            # Removing the registration is the final cleanup after both old files are back.
            ensure(state['registration_sha256'] == plan['registration_sha256']
                   or (state['registration_sha256'] is None and state['transition'] == 'old'),
                   'SMTP registration changed during rollback')
            current = state['snapshot']; old = source['snapshot']
            if current['config'] != old['config']:
                atomic(self.private / 'config.php', old_config, 0o600, old['config'])
            temporary = self.doc / 'api' / temporary_name('smtp-manifest.php')
            if current['public']['api/smtp-manifest.php'] != old['public']['api/smtp-manifest.php'] or temporary.exists():
                atomic(self.doc / 'api/smtp-manifest.php', old_manifest, 0o644,
                       old['public']['api/smtp-manifest.php'])
            ensure(self.matches_snapshot(old, self.snapshot(source['old_identity']), shared=True),
                   'SMTP rollback readback failed')
            pointer = self.root / 'smtp-registration.json'
            if pointer.exists():
                record = self.smtp_registration()
                ensure(digest(record) == plan['registration_sha256'],
                       'SMTP registration changed during rollback')
                safe_unlink(pointer)
            receipt['phase'] = 'rolled_back'
            receipt['rollback_plan_sha256'] = plan['sha256']
            receipt['rollback_go_sha256'] = sha(go.encode())
            atomic(run / 'receipt.json', canonical(receipt))
            return dict(status='ROLLED_BACK', migration_id=run.name,
                        old_identity=source['old_identity'], config_preserved=True,
                        mutable_lead_state_untouched=True)

    def automatic(self):
        return self.policy.get('rotation') == 'accepted-pair-v1'

    def remaining(self, run, extra):
        marker = json.loads(regular(run/'pruned.json'))
        ensure(self.automatic() and extra <= RUN_FILES - {'receipt.json'}
               and marker['receipt'] == sha(regular(run/'receipt.json'))
               and all(marker['remaining'][n] == sha(regular(run/n)) for n in extra),
               'Interrupted prune mismatch')

    def pair(self, rows):
        pointer = json.loads(regular(self.root/'current.json'))
        key = pointer['release_id']
        available = {r['release_id'] for r in rows if r['phase'] == 'verified'}
        ensure(key in available and all(r['phase'] in TERMINAL for r in rows), 'Unfinished release')
        current = self.receipt(self.run(key))
        ensure(current['package_sha256'] == pointer['package_sha256']
               and self.status(key)['phase'] == 'verified', 'Active release drift')
        registration = self.smtp_registration()
        migrations = self.root/'smtp-migrations'
        if migrations.exists():
            for journal in migrations.iterdir():
                real(journal)
                record = json.loads(regular(journal/'receipt.json'))
                ensure(record == registration or record.get('phase') == 'rolled_back', 'Unfinished SMTP migration')
        self.rollback_plan(key)  # The current backup is self-contained, including its pre-switch manifest.
        keep = {key}
        previous = current.get('previous_current')
        if previous:
            prior = previous['release_id']
            ensure(prior != key and prior in available, 'Missing verified rollback release')
            before = self.receipt(self.run(prior))
            baseline = json.loads(regular(self.run(key)/'plan.json'))['snapshot']
            ensure(previous['package_sha256'] == before['package_sha256']
                   and self.matches_snapshot(before['after'], baseline, shared=bool(self.shared_registration())),
                   'Rollback baseline drift')
            keep.add(prior)
        else:
            ensure(available == keep, 'Ambiguous baseline')
        return keep

    def rotate(self, release, migration=None):
        try:
            with self.lock(publisher_runtime=self.active_catalog()):
                ensure(json.loads(regular(self.root/'current.json'))['release_id'] == release, 'Active moved')
                plan = self.prune_plan()['plan']
                ensure((migration is None or migration == plan) and plan == self.prune_plan()['plan'], 'Inventory drift')
                targets = {self.run(row['release_id']) for row in plan['candidates']}
                runs = targets | {self.run(row['release_id']) for row in plan['retained']}
                for run in self.root.iterdir():
                    if (run.name not in ('shared-receipts', 'smtp-migrations') and run.is_dir()
                            and (run/'pruned.json').exists() and len(list(run.iterdir())) > 2):
                        targets.add(run)
                        runs.add(run)
                def allocated():
                    return sum(p.lstat().st_blocks * 512 for run in runs for p in run.iterdir())
                before = allocated()
                for run in sorted(targets):
                    ensure(run.name not in {r['release_id'] for r in plan['retained']}, 'Protected restore point')
                    marker = run/'pruned.json'
                    if not marker.exists():
                        names = RUN_FILES - {'receipt.json'}
                        hashes = {n:sha(regular(run/n)) for n in names}
                        atomic(marker, canonical(dict(plan_sha256=plan['sha256'], remaining=hashes,
                               receipt=sha(regular(run/'receipt.json')),
                               package_sha256=self.receipt(run)['package_sha256'])))
                    extra = {p.name for p in run.iterdir()} - {'receipt.json', 'pruned.json'}
                    self.remaining(run, extra)
                    for name in sorted(extra):
                        safe_unlink(run/name)
                    sync_dir(run)
                ensure(not self.prune_plan()['plan']['candidates'], 'Incomplete retirement')
                after = allocated()
                result = 'before={} after={} freed={} rollback=PASS'.format(before, after, max(0,before-after))
        except Exception as exc:
            result = 'WARNING retention '+type(exc).__name__+' rollback=NEEDS_VERIFICATION'
        try:
            atomic(self.private/'retention-site.json', canonical(dict(result=result)))
        except Exception:
            return 'WARNING receipt '+result
        return result

    def prune_plan(self, now=None):
        now=int(time.time()) if now is None else now;rows=self.list_backups()
        if self.automatic():
            keep = self.pair(rows)
            candidates = [r for r in rows if r['release_id'] not in keep]
            plan = dict(schema='dom-prune/v2', domain=DOMAIN, policy_sha256=digest(self.policy),
                        inventory_sha256=digest(rows), candidates=candidates,
                        retained=[r for r in rows if r['release_id'] in keep],
                        reclaim_bytes=sum(r['bytes'] for r in candidates))
            plan['sha256'] = digest(plan)
            return dict(plan=plan, go='GO PRUNE '+DOMAIN+' PLAN '+plan['sha256'])
        verified=sorted([r for r in rows if r['phase']=='verified'],key=lambda r:(r['created_unix'],r['release_id']),reverse=True)
        keep=set(r['release_id'] for r in verified[:self.policy['keep_verified']])
        if (self.root/'current.json').exists():keep.add(json.loads(regular(self.root/'current.json'))['release_id'])
        smtp = self.smtp_registration()
        if smtp:keep.add(smtp['source_release_id'])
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
        if self.automatic():
            ensure(plan['schema'] == 'dom-prune/v2', 'Use migration plan v2')
            pointer = json.loads(regular(self.root/'current.json'))
            return dict(retention=self.rotate(pointer['release_id'], migration=plan))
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


def dispatch(request, home=HOME):
    manager=Manager(home=home, policy=request['policy']);op=request['operation'];p=request.get('plan')
    if op in ('smtp-plan', 'smtp-apply'):
        raw = base64.b64decode(request['payload'])
        if op == 'smtp-plan':
            return manager.smtp_migration_plan(request['release_id'], raw,
                                               request['package_sha256'], request['qa'])
        return manager.smtp_migration_apply(raw, p, request['go'])
    if op == 'smtp-status':
        migration_id = validate_id(request['release_id'])
        run = manager.root / 'smtp-migrations' / migration_id
        if not run.exists():
            return dict(status='NOT_PREPARED', migration_id=migration_id)
        receipt = json.loads(regular(run / 'receipt.json'))
        return dict(status=receipt['phase'].upper(), migration_id=migration_id,
                    plan_sha256=receipt['plan_sha256'],
                    registered=manager.smtp_registration() == receipt)
    if op == 'smtp-rollback-plan':
        return manager.smtp_rollback_plan(request['release_id'])
    if op == 'smtp-rollback':
        return manager.smtp_rollback(p, request['go'])
    if op in ('preflight', 'plan'):
        manifest = request['manifest']
        ensure(manifest['schema'] == V2, 'New releases require a v2 manifest')
        if op == 'preflight':
            return manager.preflight(manifest, request['package_bytes'])
        return manager.plan(request['release_id'], manifest, request['package_sha256'], request['package_bytes'],
                            qa=request.get('qa'))
    if op=='status':return manager.status(request.get('release_id'))
    if op=='baseline-plan':return manager.baseline_plan(request['release_id'], request['component'])
    if op=='baseline':return manager.adopt_baseline(p, request['go'])
    if op=='apply':
        ensure(p['schema'] == 'dom-plan/v2', 'New releases require a v2 plan')
        return manager.apply(base64.b64decode(request['payload']),p,request['go'])
    if op=='http-state':return manager.http_state(p,request['go'])
    if op=='http-checkpoint':return manager.checkpoint_http(p,request['go'],request['state'],request['files'])
    if op=='rotate':
        manager.check_plan(p, 'apply', request['go'])
        ensure(manager.automatic() and manager.http_state(p,request['go'])['phase']=='verified', 'Not confirmed')
        return dict(retention=manager.rotate(p['release_id']))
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
