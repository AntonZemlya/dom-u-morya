"""Disposable Jino-shaped release fixture. Python 3.6 and PHP 8.4, no SSH or delivery."""
import base64
import copy
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile
import time

import release_core as core

ROOT = Path(__file__).resolve().parent.parent
POLICY = dict(keep_verified=2, protect_days=14, reserve_bytes=4096,
              quota_mode='operator_managed', quota_max_age_hours=24)
OLD = 'fixture-original'
WORKER = '''require $argv[1].'/api/catalog-view.php';
$active = DomCatalog\\current();
echo $active['version'], ' ', $active['snapshot']['lots'][0]['price_rub'];
'''


def expect_stop(message, operation):
    try:
        operation()
    except RuntimeError as error:
        assert message.lower() in str(error).lower(), str(error)
    else:
        raise AssertionError('Expected STOP: '+message)


def package(public, runtime, modern=True, version='7.1.1'):
    hashes = {n: core.sha(b) for n, b in runtime.items()}
    descriptor = json.dumps(hashes, separators=(',', ':')).encode()
    identity = core.sha(descriptor)
    runtime = dict(runtime, **{'manifest.json': core.canonical(dict(identity=identity, version=version, files=hashes))})
    files = {'public/'+n: b for n, b in public.items()}
    files.update({'private/smtp-runtime/'+identity+'/'+n: b for n, b in runtime.items()})
    manifest = dict(schema=core.V2 if modern else 'dom-release/v1', commit='a'*40, origin=core.ORIGIN,
                    public_allowlist=sorted(public), runtime_identity=identity,
                    files={n: core.sha(b) for n, b in files.items()})
    if modern:
        manifest.update(tree='b'*40, contracts=copy.deepcopy(core.RELEASE_CONTRACT), composer_lock_sha256='c'*64)
    files['manifest.json'] = core.canonical(manifest)
    return core.pack(files), manifest, files


def fixture_qa(manifest, package_sha):
    # Synthetic engine input only. The CLI separately requires the real CI reports and logs.
    runs = {mode: dict(status='PASS', sha256='d'*64,
                       logs={name: 'e'*64 for name in core.QA_CHECKS['fast'] | core.QA_CHECKS[mode]})
            for mode in core.QA_MODES['dom-qa/v2']}
    runs['worker'] = dict(status='PASS', python='3.6.fixture', php='8.4.fixture', sha256='f'*64)
    return dict(schema='dom-qa/v2', method='local', commit=manifest['commit'], tree=manifest['tree'],
                package_sha256=package_sha, manifest_sha256=core.digest(manifest),
                rebuild_sha256=package_sha, runs=runs)


def component(public, revision):
    return dict(schema='dom-component/v1', component=core.SHARED_COMPONENT, commit=revision*40, tree='b'*40,
                files={n: dict(sha256=core.sha(public[n]), size=len(public[n])) for n in core.SHARED_FILES})


def child_cut(action):
    pid = os.fork()
    if pid == 0:
        action()
        os._exit(99)
    _, status = os.waitpid(pid, 0)
    assert os.WIFEXITED(status) and os.WEXITSTATUS(status) == 79, status


def run(home, php, output=None):
    manager = core.Manager(home, POLICY)
    public = {n: (ROOT/n).read_bytes() for n in
              core.CATALOG_RUNTIME_FILES | set(core.HTTP_CRITICAL_FILES) | {'.htaccess', 'api/smtp-manifest.php'} | core.SHARED_FILES}
    # This isolated fixture uses source HTML without the generated production SEO block.
    # Give the fixture its own matching edition and private approval, never modify the checkout.
    fixture_pin = core.sha(public['consent-personal-data.html'])
    public['api/lead-core.php'] = re.sub(
        rb"(?m)^const CONSENT_SHA256 = '[0-9a-f]{64}';",
        ("const CONSENT_SHA256 = '%s';" % fixture_pin).encode(), public['api/lead-core.php'])
    current = dict(public, **{'index.html': b'legacy index'})
    runtime = {name: b'fixture' for name in core.RUNTIME_FILES if name != 'manifest.json'}
    runtime_id = core.sha(json.dumps({n: core.sha(b) for n, b in runtime.items()}, separators=(',', ':')).encode())
    current['api/smtp-manifest.php'] = b'<?php /* fixture ' + runtime_id.encode() + b' */ return [];'
    raw, manifest, members = package(current, runtime, modern=False)
    doc = manager.doc
    doc.mkdir(parents=True)
    (doc/'api').mkdir()
    manager.private.mkdir(mode=0o700)
    for name, body in current.items():
        core.atomic(doc/name, body, 0o644)
    core.atomic(doc/'.envrc', b'unchanged repository fixture settings', 0o644)
    fixture_config = b"<?php return ['SMTP_RUNTIME'=>__DIR__.'/smtp-runtime/" + runtime_id.encode() + b"'];"
    core.atomic(manager.private/'config.php', fixture_config)
    for name, body in members.items():
        if name.startswith('private/'):
            path = manager.private/name[8:]
            path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
            core.atomic(path, body)
    (manager.private/'smtp-runtime').chmod(0o700)
    state_path = manager.private/'lead-state.sqlite3'
    def sql(statement):
        return subprocess.check_output([php, '-n', '-r',
            'echo (new SQLite3($argv[1]))->querySingle($argv[2]);', str(state_path), statement]).strip()

    sql('CREATE TABLE requests (id INTEGER PRIMARY KEY)')
    sql('CREATE TABLE delivery_queue (id INTEGER PRIMARY KEY)')
    state_path.chmod(0o600)
    core.atomic(manager.private/'telegram-relay-queue.json', b'{"queued":[1]}')

    def request(operation, **fields):
        return core.dispatch(dict(operation=operation, policy=POLICY, **fields), home=home)

    def attest(review, candidate, accept=True):
        plan, go = review['plan'], review['go']
        phase = request('http-state', plan=plan, go=go)
        evidence = dict(status='PASS' if accept else 'FAIL', package_sha256=plan['package_sha256'], profile='full',
                        plan_sha256=plan['sha256'], snapshot_sha256=phase['snapshot_sha256'], baseline=None,
                        verified_files=len(core.http_files(candidate, plan, 'full')), public_static_files_verified=True,
                        redirect_matrix=dict(status='PASS', cases=236), no_post=True)
        if 'catalog_snapshot' in phase:
            evidence['catalog_snapshot'] = phase['catalog_snapshot']
        return request('attest', plan=plan, go=go, state=phase, evidence=evidence)

    # Reproduce the verified v1 record and confirm it is unchanged after migration.
    old_plan = manager.plan(OLD, dict(manifest, files=dict(manifest['files'])), core.sha(raw), len(raw))
    assert old_plan['plan']['action'] == 'noop'
    legacy = dict(current, **{'index.html': b'previous website'})
    core.atomic(doc/'index.html', legacy['index.html'], 0o644)
    old_plan = manager.plan(OLD, manifest, core.sha(raw), len(raw))
    manager.apply(raw, old_plan['plan'], old_plan['go'])
    attest(old_plan, manifest)
    old_record = {p.name: core.sha(p.read_bytes()) for p in manager.run(OLD).iterdir()}

    rpm = manager.private/'catalog-sync-v1'
    rpm.mkdir(mode=0o700)
    (rpm/'snapshots').mkdir(mode=0o700)
    (rpm/'media').mkdir(mode=0o700)
    core.atomic(rpm/'sync.lock', b'')
    core.atomic(rpm/'media/plan.svg', b'fixture publisher media')

    def update_catalog(price, schema=1):
        content = core.canonical(dict(schema=schema, lots=[dict(id='fixture', price_rub=price)]))
        active = core.sha(content)
        core.atomic(rpm/'snapshots'/(active+'.json'), content)
        now = int(time.time())
        core.atomic(rpm/'state.json', core.canonical(dict(schema=1, active=active, publisher_owner='publisher',
                                                        source_ok=True, checked_at=now, published_checked_at=now)))
        return active

    def php_catalog(active, price):
        proof = subprocess.check_output([php, '-n', '-r', WORKER, str(doc)])
        assert proof.decode() == '{} {}'.format(active, price), proof

    update_catalog(100)
    installed = component(current, 'a')

    def adopt(release_id, registered):
        return request('baseline-plan', release_id=release_id, component=registered)

    adoption = adopt(OLD, installed)
    migration = request('baseline', **adoption)
    assert migration['source_release_id'] == OLD
    expect_stop('plan changed', lambda: request('baseline', **adoption))
    assert old_record == {p.name: core.sha(p.read_bytes()) for p in manager.run(OLD).iterdir()}

    def candidate_plan(release_id, public_files=None):
        data = current if public_files is None else public_files
        packed, candidate, _ = package(data, runtime)
        package_sha = core.sha(packed)
        qa = fixture_qa(candidate, package_sha)
        return packed, candidate, request('plan', release_id=release_id, manifest=candidate,
                                          package_sha256=package_sha, package_bytes=len(packed), qa=qa)

    def apply(packed, review):
        return request('apply', payload=base64.b64encode(packed).decode(), **{
            key: review[key] for key in ('plan', 'go')})

    candidate = dict(current, **{'index.html': b'static text revision'})
    packed, manifest, review = candidate_plan('static-text', candidate)
    assert [row['path'] for row in review['plan']['changes']] == ['index.html']
    assert review['plan']['http_verification']['profile'] == 'compact'
    active = update_catalog(200)
    expect_stop('fresh plan', lambda: apply(packed, review))
    assert request('status', release_id='static-text')['phase'] == 'not_reserved'
    _, _, review = candidate_plan('static-text', candidate)
    with manager.file_lock(rpm/'sync.lock', create=False, busy='fixture'):
        expect_stop('Concurrent catalog publication', lambda: apply(packed, review))
    expect_stop('private consent approval', lambda: apply(packed, review))
    assert request('status', release_id='static-text')['phase'] == 'not_reserved'
    version, pin = core.consent_identity({'public/' + k: v for k,v in current.items()})
    core.atomic(manager.private/('consent-' + version + '-' + pin + '.sha256'), pin.encode())
    apply(packed, review)
    php_catalog(active, 200)
    expect_stop('already reserved', lambda: apply(packed, review))
    expect_stop('Incomplete or unbound HTTP', lambda: attest(review, manifest, accept=False))
    assert request('status', release_id='static-text')['phase'] == 'awaiting_http_verify'
    active = update_catalog(300)  # A newer compatible catalog is allowed at verify.
    php_catalog(active, 300)
    assert attest(review, manifest)['phase'] == 'verified'
    assert request('http-state', plan=review['plan'], go=review['go'])['phase'] == 'verified'
    static_status = request('status', release_id='static-text')
    assert static_status['receipt']['catalog']['active_sha256'] != active
    assert static_status['receipt']['http']['catalog_snapshot'] == active

    # Shared component updates are independently installed, read back and explicitly adopted.
    for name in core.SHARED_FILES:
        core.atomic(doc/name, current[name]+b'\n/* shared revision */\n', 0o644)
    present = {name: (doc/name).read_bytes() for name in core.SHARED_FILES}
    compatible = dict(candidate, **{'api/lead-core.php': candidate['api/lead-core.php']+b'\n',
                                    'script.js': candidate['script.js']+b'\n'})
    expect_stop('Unregistered shared component', lambda: candidate_plan('before-adoption', compatible))
    expect_stop('Unregistered shared component', lambda: adopt('static-text', installed))
    request('baseline', **adopt('static-text', component(present, 'e')))
    raw, runtime_manifest, runtime_plan = candidate_plan('compatible-runtime', compatible)
    assert {row['path'] for row in runtime_plan['plan']['changes']} == {'script.js', 'api/lead-core.php'}
    assert runtime_plan['plan']['http_verification']['profile'] == 'full'

    update_catalog(350, schema=2)
    expect_stop('Unsupported catalog snapshot', lambda: candidate_plan('wrong-schema', compatible))
    update_catalog(300)
    new_files = dict(compatible, **{'api/unknown.php': b'unknown executable'})
    expect_stop('Unknown critical public path', lambda: candidate_plan('unknown-critical', new_files))
    _, bad_manifest, bad_files = package(compatible, runtime)
    bad_manifest['files']['public/script.js'] = '0'*64
    bad_files['manifest.json'] = core.canonical(bad_manifest)
    bad_raw = core.pack(bad_files)
    expect_stop('Package member SHA mismatch', lambda: core.verify_package(bad_raw, core.sha(bad_raw)))
    external = doc/'unexpected.txt'
    core.atomic(external, b'unknown live path', 0o644)
    expect_stop('Unexpected production paths', lambda: candidate_plan('unknown-live', compatible))
    external.unlink()

    raw, runtime_manifest, runtime_plan = candidate_plan('compatible-runtime', compatible)
    replace = os.replace

    def interrupt_publish():
        def interrupt(src, dst, **kwargs):
            if dst == 'script.js' and os.fstat(kwargs['dst_dir_fd']).st_ino == doc.stat().st_ino:
                os._exit(79)
            return replace(src, dst, **kwargs)
        os.replace = interrupt
        apply(raw, runtime_plan)

    child_cut(interrupt_publish)
    assert request('status', release_id='compatible-runtime')['phase'] == 'publishing'
    assert (doc/core.temporary_name('script.js')).is_file()
    active = update_catalog(400)
    sql('INSERT INTO requests VALUES (1)')
    sql('INSERT INTO delivery_queue VALUES (1)')
    core.atomic(manager.private/'telegram-relay-queue.json', b'{"queued":[1,2]}')
    rollback = request('rollback-plan', release_id='compatible-runtime')
    applied = request('rollback', **rollback)
    assert applied['phase'] == 'rolled_back' and applied['mutable_state_restored'] is False
    php_catalog(active, 400)
    assert (doc/'script.js').read_bytes() == current['script.js']
    assert not (doc/core.temporary_name('script.js')).exists()
    assert all((doc/n).read_bytes() == present[n] for n in core.SHARED_FILES)
    assert (manager.private/'telegram-relay-queue.json').read_bytes() == b'{"queued":[1,2]}'
    assert (manager.private/'config.php').read_bytes() == fixture_config
    assert (rpm/'media/plan.svg').read_bytes() == b'fixture publisher media'
    assert (doc/'.envrc').read_bytes() == b'unchanged repository fixture settings'
    assert sql('SELECT id FROM requests') == b'1'
    assert sql('SELECT id FROM delivery_queue') == b'1'
    assert request('status')['release_id'] == 'static-text'
    assert old_record == {p.name: core.sha(p.read_bytes()) for p in manager.run(OLD).iterdir()}

    # Kill the preparation before the atomic reservation and retry the original plan.
    raw, runtime_manifest, runtime_plan = candidate_plan('after-recovery', compatible)
    backup = core.Manager.backup

    def interrupt_backup():
        def interrupt(self, *args):
            backup(self, *args)
            os._exit(79)
        core.Manager.backup = interrupt
        apply(raw, runtime_plan)

    child_cut(interrupt_backup)
    assert request('status', release_id='after-recovery')['phase'] == 'not_reserved'
    apply(raw, runtime_plan)
    attest(runtime_plan, runtime_manifest)
    app = request('status')['receipt']
    assert app['phase'] == 'verified'
    advance = update_catalog(500)
    php_catalog(advance, 500)
    rollback = request('rollback-plan', release_id='after-recovery')
    request('rollback', **rollback)
    php_catalog(advance, 500)

    # Exercise the separate SMTP migration on the actual Python 3.6 worker, including
    # abrupt process exits. No mock QA validator or shared-component reader is used.
    smtp_public = {n: (doc/n).read_bytes() for n in manager.snapshot(runtime_id)['public'] if n != '.envrc'}
    smtp_runtime = {n: b'updated smtp fixture ' + n.encode() for n in core.RUNTIME_FILES if n != 'manifest.json'}
    smtp_id = core.sha(json.dumps({n: core.sha(b) for n, b in smtp_runtime.items()}, separators=(',', ':')).encode())
    smtp_public['api/smtp-manifest.php'] = b'<?php /* fixture ' + smtp_id.encode() + b' */ return [];'
    smtp_raw, smtp_manifest, _ = package(smtp_public, smtp_runtime, version='7.4.1')
    smtp_sha = core.sha(smtp_raw)
    smtp_qa = fixture_qa(smtp_manifest, smtp_sha)
    smtp_review = request('smtp-plan', release_id='smtp-security-fixture',
                          payload=base64.b64encode(smtp_raw).decode(),
                          package_sha256=smtp_sha, qa=smtp_qa)
    def smtp_apply():
        return request('smtp-apply', payload=base64.b64encode(smtp_raw).decode(),
                       plan=smtp_review['plan'], go=smtp_review['go'])
    atomic = core.atomic
    def interrupt_smtp_preparation():
        def interrupt(path, *args, **kwargs):
            if path.name == 'old-config.php':
                os._exit(79)
            return atomic(path, *args, **kwargs)
        core.atomic = interrupt
        smtp_apply()
    child_cut(interrupt_smtp_preparation)
    assert request('smtp-status', release_id='smtp-security-fixture')['status'] == 'NOT_PREPARED'
    assert (manager.private/'config.php').read_bytes() == fixture_config
    def interrupt_smtp_manifest(action):
        def interrupt(src, dst, **kwargs):
            if dst == 'smtp-manifest.php':
                os._exit(79)
            return replace(src, dst, **kwargs)
        os.replace = interrupt
        action()
    child_cut(lambda: interrupt_smtp_manifest(smtp_apply))
    temporary = doc/'api'/core.temporary_name('smtp-manifest.php')
    assert temporary.exists()
    assert request('smtp-status', release_id='smtp-security-fixture')['status'] == 'PREPARED'
    assert smtp_apply()['status'] == 'REGISTERED'
    assert not temporary.exists()
    assert request('status')['phase'] == 'verified'
    noop = request('plan', release_id='smtp-followup', manifest=smtp_manifest,
                   package_sha256=smtp_sha, package_bytes=len(smtp_raw), qa=smtp_qa)
    assert noop['plan']['action'] == 'noop'
    # Subsequent compatible catalog and shared-report publication must not make
    # the isolated library rollback impossible or restore their older state.
    update_catalog(600)
    for name in core.SHARED_FILES:
        core.atomic(doc/name, (doc/name).read_bytes()+b'\n/* after SMTP */\n', 0o644)
    smtp_shared = {name: (doc/name).read_bytes() for name in core.SHARED_FILES}
    request('baseline', **adopt('static-text', component(smtp_shared, 'f')))
    smtp_rollback = request('smtp-rollback-plan', release_id='smtp-security-fixture')
    update_catalog(700)
    expect_stop('plan drift', lambda: request('smtp-rollback', **smtp_rollback))
    smtp_rollback = request('smtp-rollback-plan', release_id='smtp-security-fixture')
    active_before_rollback = manager.catalog_state()
    child_cut(lambda: interrupt_smtp_manifest(lambda: request('smtp-rollback', **smtp_rollback)))
    assert temporary.exists()
    assert request('smtp-rollback', **smtp_rollback)['status'] == 'ROLLED_BACK'
    assert not temporary.exists()
    expect_stop('rollback already', smtp_apply)
    assert manager.catalog_state() == active_before_rollback
    assert (manager.private/'config.php').read_bytes() == fixture_config
    assert all((doc/name).read_bytes() == smtp_shared[name] for name in core.SHARED_FILES)
    assert (manager.private/'telegram-relay-queue.json').read_bytes() == b'{"queued":[1,2]}'
    assert sql('SELECT id FROM requests') == b'1'
    assert sql('SELECT id FROM delivery_queue') == b'1'
    assert request('status')['phase'] == 'verified'

    def smtp_new_plan(migration_id):
        return request('smtp-plan', release_id=migration_id,
                       payload=base64.b64encode(smtp_raw).decode(),
                       package_sha256=smtp_sha, qa=smtp_qa)
    def smtp_apply_review(review):
        return request('smtp-apply', payload=base64.b64encode(smtp_raw).decode(),
                       plan=review['plan'], go=review['go'])
    # Forward interruption leaves no active registration. RPM can legitimately
    # advance before the operator returns; only a newly approved recovery may proceed.
    forward = smtp_new_plan('smtp-recover-forward')
    child_cut(lambda: interrupt_smtp_manifest(lambda: smtp_apply_review(forward)))
    update_catalog(800)
    expect_stop('Catalog or shared component changed', lambda: smtp_apply_review(forward))
    assert manager.smtp_registration() is None
    recovery = request('smtp-rollback-plan', release_id='smtp-recover-forward')
    assert recovery['plan']['transition'] == 'config_switched'
    latest = manager.catalog_state()
    assert request('smtp-rollback', **recovery)['status'] == 'ROLLED_BACK'
    assert manager.catalog_state() == latest
    # A rollback can also be interrupted before its second file rename. A fresh
    # recovery plan supersedes, and archives, the stale plan without restoring RPM.
    forward = smtp_new_plan('smtp-recover-rollback')
    smtp_apply_review(forward)
    first_rollback = request('smtp-rollback-plan', release_id='smtp-recover-rollback')
    child_cut(lambda: interrupt_smtp_manifest(lambda: request('smtp-rollback', **first_rollback)))
    update_catalog(900)
    expect_stop('Catalog changed during SMTP rollback', lambda: request('smtp-rollback', **first_rollback))
    recovery = request('smtp-rollback-plan', release_id='smtp-recover-rollback')
    assert recovery['plan']['transition'] == 'rollback_config_restored'
    assert recovery['go'] != first_rollback['go']
    latest = manager.catalog_state()
    assert request('smtp-rollback', **recovery)['status'] == 'ROLLED_BACK'
    assert manager.catalog_state() == latest
    history = manager.root/'smtp-migrations'/'smtp-recover-rollback'/'rollback-plans'
    assert json.loads((history/(first_rollback['plan']['sha256']+'.json')).read_bytes()) == first_rollback['plan']
    assert json.loads((history/(recovery['plan']['sha256']+'.json')).read_bytes()) == recovery['plan']
    assert (manager.private/'config.php').read_bytes() == fixture_config
    assert all((doc/name).read_bytes() == smtp_shared[name] for name in core.SHARED_FILES)
    assert (manager.private/'telegram-relay-queue.json').read_bytes() == b'{"queued":[1,2]}'
    assert sql('SELECT id FROM requests') == b'1'
    assert sql('SELECT id FROM delivery_queue') == b'1'
    assert request('status')['phase'] == 'verified'
    if output:
        evidence = dict(synthetic=True, plan={k: review['plan'][k] for k in (
            'schema', 'release_id', 'commit', 'tree', 'package_sha256', 'manifest_sha256', 'catalog', 'shared',
            'changes', 'keep', 'http_verification', 'sha256')}, release_receipt=static_status['receipt'],
            migration_receipt=migration)
        output.write_bytes(core.canonical(evidence))


def transport_fixture():
    # The target interpreter executes the exact production bootstrap. Neither
    # a >128 KiB worker nor a >128 KiB request is placed in a command argument.
    from release_transport import BOOTSTRAP
    source = b'def dispatch(request):\n    return request\n' + b'# worker padding\n' * 9000
    request = dict(operation='fixture', payload='private fixture data\n' * 9000,
                   policy={'fixture': True}, go='GO fixture', qa={'nested': ['value', True, None]})
    assert len(source) > 128 * 1024 and len(core.canonical(request)) > 128 * 1024
    command = [sys.executable, '-B', '-c', BOOTSTRAP]
    assert all(len(value.encode()) < 4096 for value in command)
    envelope = dict(core=base64.b64encode(source).decode(), request=request)
    response = subprocess.check_output(command, input=core.canonical(envelope))
    assert json.loads(response) == request
    error_source = b"def dispatch(request):\n    raise RuntimeError('fixture worker STOP')\n"
    envelope['core'] = base64.b64encode(error_source).decode()
    response = subprocess.check_output(command, input=core.canonical(envelope))
    assert json.loads(response) == {'operation_error': 'fixture worker STOP'}


if __name__ == '__main__':
    php_bin = sys.argv[1]
    php_version = subprocess.check_output([php_bin, '-n', '-r', 'echo PHP_VERSION;']).decode()
    assert php_version.startswith('8.4.'), php_version
    transport_fixture()
    with tempfile.TemporaryDirectory(prefix='dom-release-worker-') as directory:
        run(Path(directory).resolve(), php_bin, Path(sys.argv[2]) if len(sys.argv) > 2 else None)
    print(json.dumps(dict(status='PASS', python=platform.python_version(), php=php_version,
                          scenarios=['v1-adoption', 'static', 'runtime', 'shared', 'rpm-race',
                                     'manifest-integrity', 'unknown-drift', 'replay', 'hard-interrupt',
                                     'verify-failure', 'rollback', 'request-and-queue-preserved',
                                     'smtp-prepare-interrupt', 'smtp-switch-interrupt', 'smtp-noop',
                                     'smtp-shared-adoption', 'smtp-rollback-rpm-race',
                                     'smtp-rollback-interrupt', 'smtp-rollback-preserves-state',
                                     'smtp-replay-rejected', 'smtp-recovery-forward-after-rpm',
                                     'smtp-recovery-rollback-after-rpm', 'stdin-transport-large-payload',
                                     'stdin-transport-worker-error'])))
