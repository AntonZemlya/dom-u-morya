#!/usr/bin/env python3
"""Universal domain-scoped release CLI. No SMTP client, no valid POST, no implicit GO."""
import argparse
import base64
import json
import os
import shutil
import re
from pathlib import Path
import shlex
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import quote
from release_core import (DOMAIN, ORIGIN, RUNTIME_FILES, check_plan, canonical, digest,
                          ensure, pack, regular, sha, verify_package, check_export_go, export_destination, certificate_sha256, validate_id,
                          APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256, HTTP_CRITICAL_FILES,
                          http_files, http_profile, ui_path, V2, QA_CHECKS,
                          SHARED_COMPONENT, SHARED_FILES, validate_qa, QA_MODES)
from release_http import ConnectionFailure, HTTPClient, TransportFailure
from release_transport import BOOTSTRAP
import url_matrix

ROOT=Path(__file__).resolve().parent.parent
CORE=ROOT/'ops/release_core.py'
HOST='rehab-profi-jino'


def git(*args):
    return subprocess.check_output(['git',*args],cwd=ROOT,text=True).strip()


def verify_candidate(raw, package_sha):
    """Check the final bytes before any release SSH. Never gate history or rollback."""
    manifest, files = verify_package(raw, package_sha)
    html = files.get('public/consent-personal-data.html')
    php = files.get('public/api/lead-core.php', b'')
    pins = re.findall(rb"(?m)^[ \t]*const[ \t]+CONSENT_SHA256[ \t]*=[ \t]*'([a-f0-9]{64})';[ \t]*$", php)
    ensure(html and pins == [sha(html).encode('ascii')],
           'STOP: compiled consent-personal-data.html does not match the unique CONSENT_SHA256 '
           'in api/lead-core.php. Restore approved bytes for UI changes or review a legal revision. '
           'Do not auto-update the pin.')
    return manifest


def build(commit, output):
    commit=git('rev-parse',commit+'^{commit}')
    ensure(not git('status','--porcelain','--untracked-files=all'), 'Commit reviewed changes before release build')
    # Build a fresh Git snapshot; no source file or ignored dist can contaminate the package.
    with tempfile.TemporaryDirectory(prefix='dom-release-build-') as temporary:
        source=Path(temporary).resolve()
        data=subprocess.check_output(['git','archive','--format=tar',commit],cwd=ROOT)
        import io
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            for m in archive.getmembers():
                ensure(not m.issym() and not m.islnk() and not m.name.startswith('/') and '..' not in Path(m.name).parts, 'Unsafe Git snapshot')
            archive.extractall(source,filter='data')
        (source/'node_modules').symlink_to(ROOT/'node_modules',target_is_directory=True)
        (source/'vendor').symlink_to(ROOT/'vendor',target_is_directory=True)
        env={**os.environ,'BUILD_TARGET':'production','SITE_URL':ORIGIN}
        for args in [['node','scripts/generate-content.mjs','--check'],['node','scripts/build-release.mjs'],['node','scripts/smtp-runtime.mjs']]:
            subprocess.run(args,cwd=source,env=env,check=True,stdout=subprocess.DEVNULL)
        identity=json.loads((source/'api/smtp-manifest.php').read_text().split('return json_decode(',1)[1].split(', true,',1)[0])
        identity=json.loads(identity)['identity']
        allowlist=json.loads(subprocess.check_output(['node','--input-type=module','-e',
            "import {RELEASE_FILES} from './scripts/release-files.mjs';console.log(JSON.stringify([...RELEASE_FILES,'robots.txt','sitemap.xml'].sort()))"],cwd=source))
        files={'public/'+n:regular(source/'dist'/n) for n in allowlist}
        files.update({'private/smtp-runtime/'+identity+'/'+n:regular(source/'.release-output/smtp-runtime'/identity/n) for n in RUNTIME_FILES})
        contracts = load(source/'ops/release-contract.json')
        manifest=dict(schema=V2,commit=commit,tree=git('rev-parse',commit+'^{tree}'),origin=ORIGIN,
                      public_allowlist=allowlist,runtime_identity=identity,contracts=contracts,
                      composer_lock_sha256=sha(regular(source/'composer.lock')),files={n:sha(b) for n,b in sorted(files.items())})
        files['manifest.json']=canonical(manifest);raw=pack(files,{n:0o644 if n.startswith('public/') else 0o600 for n in files})
        ensure(raw==pack(files,{n:0o644 if n.startswith('public/') else 0o600 for n in files}), 'Non-deterministic archive')
        verify_candidate(raw,sha(raw))
        output=output.resolve();output.mkdir(parents=True,exist_ok=True,mode=0o700)
        target=output/(commit+'.tar.gz');target.write_bytes(raw);target.chmod(0o600)
        result = dict(commit=commit,tree=manifest['tree'],sha256=sha(raw),manifest_sha256=digest(manifest),
                      bytes=len(raw),archive=str(target),public_files=len(allowlist))
        (output/'package.json').write_bytes(canonical(result))
        return result


def remote(operation, policy, **kwargs):
    request=dict(operation=operation,policy=policy,**kwargs)
    envelope=dict(core=base64.b64encode(CORE.read_bytes()).decode(), request=request)
    # Linux limits each argv element independently. Keep the remote command fixed;
    # neither worker source nor potentially large archive/request bytes belong in argv.
    command='python3 -B -c '+shlex.quote(BOOTSTRAP)
    failure='SSH operation failed or outcome unknown: STOP; inspect status, never automatically replay'
    try:
        result=subprocess.run(['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15',HOST,command],
                              input=canonical(envelope),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=600)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError(failure) from None
    ensure(result.returncode==0, failure)
    try:
        response=json.loads(result.stdout)
    except (ValueError, UnicodeDecodeError):
        raise RuntimeError('Invalid SSH worker response or outcome unknown: STOP; inspect status, never automatically replay') from None
    ensure(isinstance(response,dict) or (response is None and operation=='http-checkpoint'),
           'Invalid SSH worker response: STOP; inspect status, never automatically replay')
    if isinstance(response,dict) and 'operation_error' in response:
        raise RuntimeError(response['operation_error'])
    return response


def verify_catalog_page(body, headers, template_sha, *, require_live=False):
    ensure(headers.get('X-Dom-Catalog-Template') == template_sha and 'no-store' in headers.get('Cache-Control', ''),
           'Catalog route does not match the verified release template or cache policy')
    version = headers.get('X-Dom-Catalog-Snapshot', '')
    status = headers.get('X-Dom-Catalog-Status', '')
    if version == 'bundled':
        ensure(not require_live, 'Publisher catalog unexpectedly fell back to the bundled snapshot')
        ensure(sha(body) == template_sha and status == 'confirmed', 'Bundled catalog differs from package')
        return
    ensure(re.fullmatch('[a-f0-9]{64}', version) and status in ('confirmed', 'unconfirmed'),
           'Catalog snapshot identity missing')
    payload = re.search(rb'<script id="site-data" type="application/json">(.*?)</script>', body, re.S)
    structured = re.search(rb'<script type="application/ld\+json">(.*?)</script>', body, re.S)
    ensure(payload and structured, 'Catalog response did not include the HTML payload and structured data')
    page_data = json.loads(payload[1])
    lots = page_data['apartments']
    cards = re.findall(rb'<article\b[^>]*data-lot-id="([0-9]+)"', body)
    ids = {lot['id'] for lot in lots}
    ensure(page_data['catalog_version'] == version and page_data['catalog_status'] == status and 0 < len(ids) == len(lots) == len(cards)
           and ids == {card.decode() for card in cards}, 'Catalog page does not match its active snapshot')
    graph = json.loads(structured[1])['@graph']
    offers = next(node['offers'] for node in graph if 'offers' in node)
    expected = {lot['id']: lot['price_rub'] for lot in lots if lot['developer_availability'] == 'InStock'}
    actual = {offer['@id'].rsplit('-', 1)[-1]: offer['price'] for offer in offers}
    ensure(len(actual) == len(offers) and actual == expected and (status != 'unconfirmed' or not actual),
           'Catalog availability or prices differ between HTML and SEO')
    return version


def verification_profile(plan, manifest):
    scope = plan.get('http_verification', {})
    if http_profile(plan) != 'compact':
        reason = 'publication_scope' if scope.get('profile') == 'compact' else scope.get('reason', 'legacy_plan')
        return 'full', reason
    base = scope['baseline']['commit']
    try:
        subprocess.run(['git', 'merge-base', '--is-ancestor', base, manifest['commit']],
                       cwd=ROOT, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        changed = subprocess.check_output(['git', 'diff', '--name-only', '--no-renames', '-z', base,
                                           manifest['commit'], '--'], cwd=ROOT, stderr=subprocess.DEVNULL,
                                          timeout=10).decode().split('\0')
    except (OSError, UnicodeError, subprocess.SubprocessError):
        return 'full', 'source_history_unavailable'
    # The publication allowlist is already checked against the exact deployed diff.
    ui_sources = {'data/news.json', 'data/media.json', 'data/media-provenance.json', 'data/performance-assets.json',
                  'scripts/content-files.mjs', 'scripts/release-files.mjs', 'templates/footer.html'}
    if any(not ui_path(name) and name not in ui_sources and not name.startswith('tests/')
           for name in changed if name):
        return 'full', 'source_scope'
    return 'compact', 'verified_ui_scope'


class HTTPVerificationError(RuntimeError):
    def __init__(self, cause, report, checked_files):
        self.report = report
        self.checked_files = checked_files
        self.transport_failure = isinstance(cause, TransportFailure)
        kind = 'transport' if self.transport_failure else getattr(cause, 'kind', 'contract')
        report.update(status='STOP', failure_kind=kind, error=str(cause))
        super().__init__('HTTP verification STOP: ' + json.dumps(report, sort_keys=True))


def http_verify(manifest, package_sha, *, plan=None, state=None, client=None, require_live=False):
    plan, state = plan or {}, state or {}
    preflight = package_sha == 'baseline'
    profile, reason = ('preflight', 'current_site') if preflight else verification_profile(plan, manifest)
    client = client or HTTPClient(profile)
    expected_files = http_files(manifest, plan, profile)
    resumed = set(expected_files) & set(state.get('checked_files', []))
    verified = set(resumed)
    fresh = set()
    redirects = None
    matrix_cases = 0
    policy = manifest['files'].get('public/.htaccess')
    require_live = require_live or bool(plan.get('catalog')) or 'publisher_runtime_migration' in plan
    catalog_snapshot = None
    approved_policy = policy in (APPROVED_HTACCESS_SHA256, CATALOG_HTACCESS_SHA256)
    baseline = plan['http_verification']['baseline'] if profile == 'compact' else None

    def report():
        result = dict(profile=profile, profile_reason=reason, baseline=baseline, package_sha256=package_sha,
                    plan_sha256=plan.get('sha256'), snapshot_sha256=state.get('snapshot_sha256'),
                    verified_files=len(verified), freshly_verified_files=len(fresh), resumed_files=len(resumed),
                    files_covered_by_baseline=len(http_files(manifest, plan, 'full')) - len(expected_files),
                    verified_route_cases=matrix_cases, redirect_matrix=redirects,
                    duration_seconds=round(time.monotonic() - client.started, 3), no_post=True,
                    release_phase=state.get('phase'), **client.statistics)
        if require_live:
            result['catalog_snapshot'] = catalog_snapshot
        return result

    def record_case():
        nonlocal matrix_cases
        matrix_cases += 1

    def get(path, expected=(200,), body_limit=None):
        return client.fetch(ORIGIN + path, expected=expected, body_limit=body_limit)

    try:
        with client.deadline():
            if preflight or not approved_policy:
                for path in ['/.envrc', '/.htaccess', '/.git/config', '/api/lead-core.php', '/api/lead-smtp.php']:
                    get(path, (403, 404))
                get('/api/lead.php', (405,))
            if policy == CATALOG_HTACCESS_SHA256:
                for path in ['/api/catalog-view.php', '/api/catalog-plan.php']:
                    get(path, (403, 404))
            _, headers, body = get('/api/form-status.php', body_limit=16385)
            ensure(len(body) <= 16384, 'Unexpected form readiness response size')
            status = json.loads(body)
            ensure(status.get('enabled') is True and status.get('ready') is True
                   and 'no-store' in headers.get('Cache-Control', ''), 'Form readiness failed')

            paths = [n for n in HTTP_CRITICAL_FILES if n in expected_files]
            paths += sorted(set(expected_files) - set(paths) - resumed)
            for name in paths:
                _, headers, body = get('/' + ('' if name == 'index.html' else quote(name)), body_limit=-1)
                target_sha = manifest['files']['public/' + name]
                if name == 'index.html' and policy == CATALOG_HTACCESS_SHA256:
                    catalog_snapshot = verify_catalog_page(body, headers, target_sha, require_live=require_live)
                else:
                    ensure(sha(body) == target_sha, 'HTTP public SHA mismatch: ' + name)
                fresh.add(name)
                verified.add(name)
            if approved_policy and not preflight:
                matrix = url_matrix.check(client=client, compact=profile == 'compact', fail_fast=True,
                                          case_passed=record_case)
                ensure(matrix['status'] == 'PASS', 'URL redirect matrix failed')
                redirects = dict(status='PASS', cases=matrix_cases, evidence_sha256=digest(matrix))
    except (RuntimeError, ValueError, KeyError, StopIteration, AttributeError) as error:
        raise HTTPVerificationError(error, report(), sorted(fresh - set(HTTP_CRITICAL_FILES))) from None
    return dict(status='PASS', public_static_files_verified=True, form_status={'enabled': True, 'ready': True},
                **report())


def http_preflight(snapshot, *, require_live=False):
    manifest = {'public_allowlist': ['index.html', 'script.js'],
                'files': {'public/' + n: snapshot['public'][n]['sha256'] for n in ['index.html', 'script.js', '.htaccess']
                          if n in snapshot['public']}}
    return http_verify(manifest, 'baseline', require_live=require_live)


def finish_release_http(policy, manifest, plan, go, output=None):
    state = remote('http-state', policy, plan=plan, go=go)
    if state['phase'] == 'verified':
        result = dict(phase='verified', release_id=plan['release_id'], http=state['http'])
        if policy.get('rotation') == 'accepted-pair-v1':
            result.update(remote('rotate', policy, plan=plan, go=go))
        return result
    try:
        evidence = http_verify(manifest, plan['package_sha256'], plan=plan, state=state)
    except HTTPVerificationError as error:
        if error.transport_failure and error.checked_files:
            try:
                remote('http-checkpoint', policy, plan=plan, go=go, state=state, files=error.checked_files)
                error.report['checkpoint_files_saved'] = len(error.checked_files)
            except RuntimeError as checkpoint_error:
                error.report['checkpoint_error'] = str(checkpoint_error)
        if output:
            Path(output).write_bytes(canonical(error.report))
        raise RuntimeError('HTTP verification STOP: ' + json.dumps(error.report, sort_keys=True)) from None

    try:
        result = remote('attest', policy, plan=plan, go=go, state=state, evidence=evidence)
    except RuntimeError as error:
        evidence.update(status='STOP', failure_kind='attestation', release_phase='unknown', error=str(error))
        if output:
            Path(output).write_bytes(canonical(evidence))
        raise RuntimeError('HTTP attestation STOP: ' + json.dumps(evidence, sort_keys=True)) from None
    return dict(result, http=dict(evidence, release_phase=result['phase']))


def load(path):
    return json.loads(Path(path).read_text())


def component_at(commit):
    commit = git('rev-parse', commit+'^{commit}')
    descriptor = 'ops/release-contract.json'
    if git_object_exists(commit+':'+descriptor):
        contracts = json.loads(git('show', commit+':'+descriptor))
        ensure(contracts['shared'].get(SHARED_COMPONENT) == sorted(SHARED_FILES),
               'Shared component uses a different release contract')
    files = {}
    for name in sorted(SHARED_FILES):
        data = subprocess.check_output(['git', 'show', commit+':'+name], cwd=ROOT)
        files[name] = dict(sha256=sha(data), size=len(data))
    return dict(schema='dom-component/v1', component=SHARED_COMPONENT, commit=commit,
                tree=git('rev-parse', commit+'^{tree}'), files=files)


def git_object_exists(ref):
    return subprocess.run(['git', 'cat-file', '-e', ref], cwd=ROOT, stderr=subprocess.DEVNULL).returncode == 0


def ci_evidence(directory, mode):
    report_path = directory/'report.json'
    report = load(report_path)
    checks = report['checks']
    expected = QA_CHECKS['fast'] | QA_CHECKS[mode]
    ensure(report['mode'] == mode and report['complete'] is True and report['status'] == 'PASS'
           and len(checks) == len(expected) and {c['id'] for c in checks} == expected
           and all(c['required'] is True and c['status'] == 'PASS' for c in checks),
           'Local CI report is incomplete: '+mode)
    return dict(status='PASS', sha256=sha(regular(report_path)),
                logs={name: sha(regular(directory/(name+'.log'))) for name in sorted(expected)})


def worker_evidence(directory):
    report_path = directory/'worker.log'
    report = load(report_path)
    ensure(report.get('status') == 'PASS', 'Target worker lifecycle is incomplete')
    return dict(status='PASS', sha256=sha(regular(report_path)), python=report['python'], php=report['php'])


def local_qa(commit, output):
    # The test runner and the reproducible build must use the exact same checkout.
    output = output.resolve()
    commit = git('rev-parse', commit+'^{commit}')
    ensure(commit == git('rev-parse', 'HEAD') and not git('status', '--porcelain', '--untracked-files=all'),
           'Run local QA on the clean checkout of the exact candidate commit')
    target_python = os.environ.get('RELEASE_PYTHON36_BIN')
    php = os.environ.get('PHP84_BIN', 'php')
    ensure(target_python, 'Set RELEASE_PYTHON36_BIN to the Python 3.6 interpreter')
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    # A failed rerun must never leave a previous PASS at this path.
    report_path = output/'qa.json'
    if report_path.exists():
        report_path.unlink()
    # Fail before the browser suite. The independent post-test rebuild still has to match.
    package = build(commit, output)
    schema = 'dom-qa/v2'
    runs = {}
    for mode in QA_MODES[schema]:
        subprocess.run(['npm', 'run', 'ci:'+mode], cwd=ROOT, check=True, stdout=sys.stderr)
        source = ROOT/'.test-output/ci'/mode
        evidence = output/mode
        evidence.mkdir(exist_ok=True, mode=0o700)
        for name in ['report.json'] + [check+'.log' for check in sorted(QA_CHECKS['fast'] | QA_CHECKS[mode])]:
            shutil.copyfile(source/name, evidence/name)
        runs[mode] = ci_evidence(evidence, mode)
    worker = subprocess.check_output([target_python, '-B', 'ops/release_worker_fixture.py', php], cwd=ROOT)
    (output/'worker.log').write_bytes(worker)
    runs['worker'] = worker_evidence(output)
    ensure(git('rev-parse', 'HEAD') == commit, 'Checkout advanced during local QA')
    with tempfile.TemporaryDirectory() as temporary:
        rebuilt = build(commit, Path(temporary))
    manifest, _ = verify_package(regular(Path(package['archive'])), package['sha256'])
    qa = dict(schema=schema, method='local', commit=commit, tree=package['tree'],
              package_sha256=package['sha256'], manifest_sha256=package['manifest_sha256'],
              rebuild_sha256=rebuilt['sha256'], runs=runs)
    validate_qa(qa, manifest, package['sha256'])
    report_path.write_bytes(canonical(qa))
    return dict(package, qa=str(report_path), qa_sha256=digest(qa))


def read_qa(path, manifest, package_sha):
    ensure(path, '--qa required (run release qa on the exact candidate first)')
    path = Path(path).resolve()
    qa = load(path)
    validate_qa(qa, manifest, package_sha)
    runs = {mode: ci_evidence(path.parent/mode, mode) for mode in QA_MODES[qa['schema']]}
    runs['worker'] = worker_evidence(path.parent)
    ensure(runs == qa['runs'], 'Local QA report or log SHA mismatch')
    return qa


def export_command(policy, release_id, backup_sha, certificate, output, plan, go):
    target=Path(output).resolve();destination=str(target)
    ensure(target.suffix=='.cms' and not target.exists(), 'New .cms destination required')
    cert=Path(certificate).read_bytes()
    check_export_go(plan,go,release_id,backup_sha,cert,destination) # No SSH without a matching separate GO.
    encrypted=remote('export',policy,release_id=release_id,backup_sha256=backup_sha,
                     certificate=base64.b64encode(cert).decode(),destination=destination,plan=plan,go=go)
    raw=base64.b64decode(encrypted.pop('ciphertext'))
    ensure(sha(raw)==encrypted['sha256'] and encrypted['backup_sha256']==backup_sha
           and encrypted['certificate_sha256']==plan['certificate_sha256']
           and encrypted['destination']==destination and encrypted['export_plan_sha256']==plan['sha256'],
           'Encrypted export receipt differs from approved plan')
    fd=os.open(str(target),os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as f:
        f.write(raw);f.flush();os.fsync(f.fileno())
    return dict(encrypted,path=str(target))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('group',choices=['release','backup'])
    p.add_argument('command')
    p.add_argument('--commit',default='HEAD');p.add_argument('--archive');p.add_argument('--sha')
    p.add_argument('--release-id');p.add_argument('--plan');p.add_argument('--output');p.add_argument('--go')
    p.add_argument('--policy',default=str(ROOT/'ops/release-policy.json'));p.add_argument('--quota-evidence')
    p.add_argument('--dry-run',action='store_true');p.add_argument('--certificate');p.add_argument('--destination')
    p.add_argument('--qa')
    a=p.parse_args();policy=load(a.policy)
    ensure(policy['keep_verified']>=2 and policy['protect_days']>=0 and policy['reserve_bytes']>=0
           and policy.get('quota_mode','required') in ('required','operator_managed'),'Unsafe retention policy')
    if a.quota_evidence:policy['quota_evidence']=load(a.quota_evidence)
    if a.group=='release' and a.command=='build':result=build(a.commit,Path(a.output or ROOT/'.release-output/universal'))
    elif a.group=='release' and a.command=='qa':
        result=local_qa(a.commit,Path(a.output or ROOT/'.release-output/qa'))
    elif a.group=='release' and a.command in ('smtp-plan', 'smtp-apply'):
        ensure(a.archive and a.sha and a.qa, 'SMTP migration requires --archive --sha --qa')
        raw=Path(a.archive).read_bytes();manifest=verify_candidate(raw,a.sha)
        ensure(manifest['schema']==V2, 'SMTP migration requires v2 package')
        qa=read_qa(a.qa,manifest,a.sha)
        if a.command=='smtp-plan':
            ensure(a.release_id, 'SMTP migration requires --release-id')
            result=remote('smtp-plan',policy,release_id=a.release_id,
                          payload=base64.b64encode(raw).decode(),package_sha256=a.sha,qa=qa)
            result['http']=http_preflight(result['plan']['snapshot'],require_live=bool(result['plan']['catalog']))
        else:
            ensure(a.plan and a.go, 'SMTP migration requires reviewed --plan and exact --go')
            plan=load(a.plan)['plan'];check_plan(plan,'smtp-migrate',a.go,policy)
            ensure(plan['schema']=='dom-smtp-plan/v1' and plan['qa']==qa
                   and plan['package_sha256']==a.sha, 'SMTP plan/package/QA mismatch')
            state=remote('smtp-status',policy,release_id=plan['release_id'])
            if state['status']=='NOT_PREPARED':
                http_preflight(plan['snapshot'],require_live=bool(plan['catalog']))
            else:
                ensure(state['status'] in ('PREPARED','REGISTERED')
                       and state['plan_sha256']==plan['sha256'],
                       'SMTP recovery requires the same active plan; inspect smtp-status')
            # A prepared transaction may have the approved intermediate config/manifest pair.
            # The worker validates that exact state under locks before completing it; readiness
            # is checked afterwards so an interrupted switch cannot block its own recovery.
            result=remote('smtp-apply',policy,payload=base64.b64encode(raw).decode(),plan=plan,go=a.go)
            result['http']=http_preflight(plan['snapshot'],require_live=bool(plan['catalog']))
    elif a.group=='release' and a.command=='smtp-status':
        ensure(a.release_id, 'SMTP migration status requires --release-id')
        result=remote('smtp-status',policy,release_id=a.release_id)
    elif a.group=='release' and a.command in ('smtp-rollback-plan','smtp-rollback'):
        if a.command=='smtp-rollback-plan' or not a.go:
            ensure(not a.go, 'SMTP rollback plan is read-only; use smtp-rollback to apply')
            ensure(a.release_id, 'SMTP rollback plan requires --release-id')
            result=remote('smtp-rollback-plan',policy,release_id=a.release_id)
        else:
            ensure(a.plan, 'SMTP rollback requires reviewed --plan and exact --go')
            plan=load(a.plan)['plan'];check_plan(plan,'smtp-rollback',a.go,policy)
            result=remote('smtp-rollback',policy,plan=plan,go=a.go)
    elif a.group=='release' and (a.command in ('preflight','plan','apply') or (a.command=='verify' and not a.plan)):
        ensure(a.archive and a.sha,'--archive and exact --sha required')
        raw=Path(a.archive).read_bytes();manifest=verify_candidate(raw,a.sha)
        ensure(manifest['schema'] == V2, 'New releases require a v2 manifest')
        # Independently compare package scope to its Git commit's explicit allowlist.
        # Full authority is the clean deterministic rebuild for this exact commit.
        if a.command=='verify':
            with tempfile.TemporaryDirectory() as tmp:
                rebuilt=build(manifest['commit'],Path(tmp));ensure(rebuilt['sha256']==a.sha,'Archive does not match reproducible commit build')
            result=dict(status='PASS',sha256=a.sha,commit=manifest['commit'],tree=manifest['tree'],manifest_sha256=digest(manifest))
        elif a.command=='preflight':
            result = remote('preflight', policy, manifest=manifest, package_bytes=len(raw))
            result['http'] = http_preflight(result['snapshot'], require_live=bool(result['catalog']))
        elif a.command=='plan':
            ensure(a.release_id, '--release-id required')
            qa = read_qa(a.qa, manifest, a.sha)
            result = remote('plan', policy, release_id=a.release_id, manifest=manifest, package_sha256=a.sha,
                            package_bytes=len(raw), qa=qa)
            plan = result['plan']
            profile, reason = verification_profile(plan, manifest)
            result.update(http_profile=profile, http_profile_reason=reason,
                          http=http_preflight(plan['snapshot'], require_live=bool(plan['catalog'])))
        else:
            ensure(a.plan and a.go, 'Review plan and obtain exact owner GO first')
            plan = load(a.plan)['plan']
            check_plan(plan, 'apply', a.go, policy)
            ensure(plan['package_sha256'] == a.sha and plan['qa'] == read_qa(a.qa, manifest, a.sha),
                   'Wrong package or QA for approved plan')
            http_preflight(plan['snapshot'], require_live=bool(plan['catalog']))
            result = remote('apply', policy, payload=base64.b64encode(raw).decode(), plan=plan, go=a.go)
    elif a.group=='release' and a.command in ('verify','finalize'):
        ensure(a.plan and a.archive and a.sha and a.go, '--plan --archive --sha --go required')
        plan = load(a.plan)['plan']
        if policy.get('quota_mode','required') == 'required' or plan.get('quota_evidence_sha256') not in (None,digest({})):
            ensure(a.quota_evidence, 'Finalize requires the original --quota-evidence file '
                   '(quota evidence SHA-256 {}, policy SHA-256 {}): STOP'.format(
                       plan.get('quota_evidence_sha256', 'not recorded in this plan'), plan['policy_sha256']))
        check_plan(plan, 'apply', a.go, policy)
        manifest, _ = verify_package(Path(a.archive).read_bytes(), a.sha, historical=True)
        ensure(plan['package_sha256'] == a.sha, 'Wrong package for finalization')
        result = finish_release_http(policy, manifest, plan, a.go, a.output)
    elif a.group=='release' and a.command=='status':result=remote('status',policy,release_id=a.release_id)
    elif a.group=='release' and a.command=='baseline':
        if not a.go:
            ensure(a.release_id and a.commit != 'HEAD', '--release-id and exact reviewed component --commit required')
            result = remote('baseline-plan', policy, release_id=a.release_id, component=component_at(a.commit))
            result['http'] = http_preflight(result['plan']['snapshot'], require_live=bool(result['plan']['catalog']))
        else:
            ensure(a.plan, '--plan required')
            plan = load(a.plan)['plan']
            check_plan(plan, 'baseline', a.go, policy)
            ensure(component_at(plan['component']['commit']) == plan['component'], 'Shared component source changed')
            http_preflight(plan['snapshot'], require_live=bool(plan['catalog']))
            result = remote('baseline', policy, plan=plan, go=a.go)
    elif a.group=='release' and a.command=='rollback':
        if a.dry_run or not a.go:result=remote('rollback-plan',policy,release_id=a.release_id)
        else:
            ensure(a.plan,'--plan required')
            plan = load(a.plan)['plan']
            result = remote('rollback',policy,plan=plan,go=a.go)
            http_verify({'public_allowlist':sorted(result['restored_public']),
                         'files':{'public/'+n:h for n,h in result['restored_public'].items()}}, plan['package_sha256'],
                        require_live=bool(plan.get('catalog')))
    elif a.group=='backup' and a.command=='list':result=remote('list',policy)
    elif a.group=='backup' and a.command=='verify':result=remote('verify-backup',policy,release_id=a.release_id)
    elif a.group=='backup' and a.command=='prune':
        if a.dry_run or not a.go:result=remote('prune-plan',policy)
        else:
            ensure(a.plan,'--plan required');result=remote('prune',policy,plan=load(a.plan)['plan'],go=a.go)
    elif a.group=='backup' and a.command=='export-plan':
        ensure(a.destination and a.certificate and a.release_id and a.sha,'--destination --certificate --release-id --sha required')
        destination=export_destination(str(Path(a.destination).resolve()));validate_id(a.release_id)
        cert=Path(a.certificate).read_bytes();certificate_sha256(cert) # Never upload a key/bundle as a public certificate.
        result=remote('export-plan',policy,release_id=a.release_id,backup_sha256=a.sha,
                      certificate=base64.b64encode(cert).decode(),destination=destination)
    elif a.group=='backup' and a.command=='export':
        ensure(a.output and a.certificate and a.release_id and a.sha and a.plan and a.go,
               'Export requires --output --certificate --release-id --sha --plan and separate exact --go')
        result=export_command(policy,a.release_id,a.sha,a.certificate,a.output,load(a.plan)['plan'],a.go)
    else:raise RuntimeError('Unknown command')
    if a.output and not (a.group=='release' and a.command in ('build','qa')) and not a.command=='export':
        Path(a.output).write_bytes(canonical(result))
    print(json.dumps(result,indent=2,sort_keys=True))


if __name__=='__main__':
    try:main()
    except Exception as error:
        print(str(error),file=sys.stderr);sys.exit(1)
