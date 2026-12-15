"""Loopback HTTP tests of the three protected form handlers, with no external requests."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from uuid import uuid4
from zipfile import ZipFile

OFFLINE = False
ROOT = Path(__file__).resolve().parents[1]
SITES = {
    'house': 'zhk-dom-umorya.ru',
    'garden': 'zhk-sadovye-kvartaly.ru',
    'yu': 'zhk-u.ru',
}
RELAY_SITES = {'house': 'dom-u-morya', 'garden': 'sadovye-kvartaly', 'yu': 'zhk-u'}
RELAY_TARGET = hashlib.sha256(b'lead-telegram-target-v1\nfixturebot\n-123456').hexdigest()


def private_file(path, content):
    path.write_text(content)
    path.chmod(0o600)


def fixture_token(site):
    return 'fixture-valid:' + SITES[site] + ':' + uuid4().hex


@contextmanager
def receiver(site, repo, root):
    root.mkdir(mode=0o700)
    private = root/'private'
    private.mkdir(mode=0o700)
    state = private/'state'
    state.mkdir(mode=0o700)
    risk = (root.parent if site == 'garden' else root)/'.realty-lead-protection'
    risk.mkdir(mode=0o700, exist_ok=True)
    active = risk/'active'
    active.mkdir(mode=0o700, exist_ok=True)
    secret = os.urandom(32)
    (active/'key.bin').write_bytes(secret)
    (active/'key.bin').chmod(0o600)
    data = dict(schema='realty-lead-risk/v1', key_id='fixture', created_at=1, entries=[])
    raw = json.dumps(data, separators=(',', ':')).replace('/', '\\/').encode()
    data['mac'] = hmac.new(secret, b'lead-risk/registry/v1\0'+raw, 'sha256').hexdigest()
    private_file(active/'registry.json', json.dumps(data, separators=(',', ':')).replace('/', '\\/')+'\n')
    port = 8000
    if not OFFLINE:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    env = dict(os.environ, LEAD_FIXTURE_DIR=str(private), PHP_CLI_SERVER_WORKERS='3')
    env.update(SK_PREVIEW_PRIVATE=str(private), SK_PREVIEW_ORIGIN=origin, ZHK_U_PREVIEW_ORIGIN=origin)
    route = []
    public = repo
    endpoint = '/api/lead.php'
    common = dict(name='Синтетический контакт', phone='+70000000000', consent=True)
    if site == 'house':
        cfg = {
            'FORM_ENABLED': True, 'SMTP_TRANSPORT_VERIFIED': True, 'ACCEPT_UNTESTED_MAIN': True,
            'HMAC_SECRET': 'fixture-hmac-' * 4, 'STATE_DIR': str(state), 'ORIGIN': origin,
            'LEGAL_APPROVED': '2026-12-16',
        }
        cfg_code = '<?php $c=json_decode('+json.dumps(json.dumps(cfg))+',true);'
        cfg_code += """require_once getenv('QA_REPO').'/api/lead-core.php';
return $c+['MAIL_FROM'=>DomLead\\MAIL_FROM,'MAIL_TO'=>DomLead\\MAIL_TO,'MAIL_BCC'=>DomLead\\MAIL_BCC,
'LEGAL_MAIL_TO'=>DomLead\\MAIL_TO,'LEGAL_MAIL_BCC'=>DomLead\\MAIL_BCC,
'CONTROL_MAILBOX_VERIFIED'=>DomLead\\MAIL_BCC,'OWNER_CONFIRMED_TO'=>DomLead\\MAIL_TO];"""
        private_file(private/'config.php', cfg_code)
        env.update(LEAD_CONFIG=str(private/'config.php'), QA_REPO=str(repo))
        relay = repo/'api/lead-relay-rpc.php'
        db_file = state/'lead-outbox.sqlite3'
        sample = common | dict(consentVersion='2026-12-16', website='', lotId='22825', lotPrice=7117760,
                               planView='furnished', requestKind='calc', email='synthetic@example.invalid',
                               channel='Telegram', callTime='12-15', calculation=dict(price=7117760, downPct=20,
                               term=20, rate=6, program='family'))
        settings_url = '/api/form-status.php'
    elif site == 'garden':
        public = repo/'dist'
        env['SK_PREVIEW_PUBLIC'] = str(public)
        route = [str(repo/'server/local-router.php')]
        private_file(private/'config.php', "<?php return ['secret'=>str_repeat('a',64),'lead_enabled'=>true];")
        runtime = root/'releases'/'fixture'/'server'
        shutil.copytree(repo/'server', runtime)
        relay = runtime/'lead-relay-rpc.php'
        db_file = private/'leads.sqlite3'
        raw = (public/'assets/lots/lots.json').read_bytes()
        lots = [dict(id=row['id'], price=row['price']) for row in json.loads(raw)[:2]]
        sample = common | dict(consentVersion='sk-lead-2026-11-18', website='', lots=lots,
                               catalog=hashlib.sha256(raw).hexdigest(), house='2.5', finance=dict(
                                   mode='bank', calculated=True, price=6000000, down=1200000, years=20, rate=3, monthly=26621))
        settings_url = endpoint+'?captcha=1'
    else:
        endpoint = '/api/leads.php'
        bundle = root/'preview.zip'
        subprocess.run([sys.executable, repo/'scripts/package.py', 'preview', bundle], check=True, stdout=subprocess.DEVNULL)
        with ZipFile(bundle) as archive:
            archive.extractall(root)
        public = root/'public'
        route = [str(repo/'ops/preview-router.php')]
        (private/'catalog').mkdir(mode=0o700)
        seed = private/'catalog/inventory.json'
        (private/'catalog-seed.json').rename(seed)
        seed.chmod(0o600)
        contract_path = next((private/'runtime').glob('*/contract.json'))
        contract = json.loads(contract_path.read_text())
        relay = contract_path.with_name('lead-relay-rpc.php')
        private_file(private/'config.php', "<?php return ['key'=>str_repeat('a',64),'receipt_days'=>1];")
        db_file = state/'leads.sqlite3'
        lots = [{k: row[k] for k in ('id', 'price')} for row in json.loads(seed.read_bytes())['units'][:2]]
        sample = common | dict(company='', items=lots, calculation=dict(mode='mortgage', price=6000000, down=1200000, years=20, rate=3),
                               catalog=hashlib.sha256(seed.read_bytes()).hexdigest(),
                               consentSha=contract['lead_consent']['sha256'])
        settings_url = endpoint+'?captcha=1'
    private_file(private/'lead-controls.json', json.dumps({
        'active': True, 'delivery_enabled': True, 'access_approved': True,
        'telegram_transport': 'vps', 'telegram_target': RELAY_TARGET,
    }))
    vault = subprocess.check_output(['php', '-r',
        r'require $argv[1]; echo \SiteLeads\encryptSecrets($argv[2], '
        '["site_key"=>"ysc1_fixture_public","server_key"=>"ysc2_fixture_private"]);',
        str(ROOT/'api/lead-delivery.php'), str(private)], text=True, env=env)
    private_file(private/'lead-protection.json', vault)
    if site == 'garden':
        router = root/'router.php'
        fixture = str(ROOT/'tests/lead-captcha-fixture.php')
        router.write_text(f"<?php require_once {json.dumps(fixture)}; return require {json.dumps(route[0])};")
        route = [str(router)]
    if OFFLINE:
        def request(path, payload=None, key=None):
            key = key or str(uuid4())
            if payload and site == 'yu':
                payload = {'requestId':key} | payload
            entry = {'house':repo/path.split('?')[0].lstrip('/'), 'garden':repo/'server/local-router.php',
                     'yu':relay.with_name('index.php')}[site]
            output = subprocess.check_output(['php','-d','disable_functions=mail,curl_init,fsockopen,stream_socket_client',
                ROOT/'tests/offline-request.php',site,entry,path,origin,key],env=env,text=True,
                input='' if payload is None else json.dumps(payload))
            body, status = output.rsplit('\n',1)
            return int(status), json.loads(body)
        assert request(settings_url)[1]['siteKey'] == 'ysc1_fixture_public'
        yield request, endpoint, sample, db_file, origin, relay, env
        return
    with (root/'php.log').open('w+') as log:
        proc = subprocess.Popen(['php', '-d', f'auto_prepend_file={ROOT}/tests/lead-captcha-fixture.php',
                                 '-d', 'disable_functions=mail', '-S', f'127.0.0.1:{port}', '-t', public, *route],
                                stdout=log, stderr=log, env=env, start_new_session=True)
        try:
            def request(path, payload=None, key=None):
                key = key or str(uuid4())
                headers = {'Origin':origin, 'Content-Type':'application/json', 'X-Lead-Request':'1', 'X-SK-Request':'1',
                           'Idempotency-Key':key}
                if payload and site == 'yu':
                    payload = {'requestId':key} | payload
                try:
                    res = urllib.request.urlopen(urllib.request.Request(origin+path,
                        json.dumps(payload).encode() if payload is not None else None, headers), timeout=10)
                except urllib.error.HTTPError as error:
                    res = error
                with res:
                    return res.status, json.load(res)
            for _ in range(100):
                try:
                    code, config = request(settings_url)
                    assert code == 200 and config['siteKey'] == 'ysc1_fixture_public', (site, config)
                    assert 'fixture_private' not in json.dumps(config)
                    break
                except urllib.error.URLError:
                    time.sleep(.05)
            else:
                raise RuntimeError('Preview did not start')
            yield request, endpoint, sample, db_file, origin, relay, env
        except BaseException:
            log.seek(0)
            print(log.read(), file=sys.stderr)
            raise
        finally:
            import signal
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(timeout=10)


def check_relay(site, path, env, db_file, lead_id, outbound):
    def rpc(op, **fields):
        command = ['php', path]
        wire = dict(v=1, site=RELAY_SITES[site], owner='a'*32, target=RELAY_TARGET, op=op, **fields)
        result = subprocess.run(command, input=json.dumps(wire), text=True, capture_output=True,
                                env=env | {'SSH_ORIGINAL_COMMAND': 'lead-telegram-v1'}, timeout=6)
        assert result.returncode == 0 and not result.stderr, (site, op, result.returncode)
        response = json.loads(result.stdout)
        assert response.get('ok') is True, (site, op, response.get('error'))
        return response['result']

    denied = subprocess.run(['php', path], text=True, capture_output=True,
                            env=env | {'SSH_ORIGINAL_COMMAND': 'unapproved'}, timeout=6)
    assert denied.returncode != 0 and not denied.stdout
    def worker(action):
        return subprocess.run(['php', '-d', 'disable_functions=curl_init,mail', path.with_name('lead-worker.php'), action],
                              env=env, text=True, capture_output=True, timeout=6).returncode

    controls = Path(env['LEAD_FIXTURE_DIR'])/'lead-controls.json'
    flags = json.loads(controls.read_text())
    assert rpc('status') == {'enabled': True, 'mode': 'vps'}
    assert worker('telegram') == 0
    for part, text in enumerate(outbound['telegram']):
        job = rpc('claim')['job']
        assert job['text'] == text and job['id'] == lead_id and job['part'] == part
        assert job['digest'] == hashlib.sha256(text.encode()).hexdigest()
        key = {field: job[field] for field in ('fence', 'operation', 'digest')}
        assert rpc('start', **key) == {'started': True}
        if part == 0:
            private_file(controls, json.dumps(flags | {'telegram_transport': 'direct'}))
            assert worker('telegram') == 0  # The durable VPS binding still excludes direct delivery.
            private_file(controls, json.dumps(flags | {'delivery_enabled': False}))
            assert worker('relay-disarm') == 1
            private_file(controls, json.dumps(flags))
        receipt = key | dict(outcome='SENT', code='confirmed', message_id=str(part+10), retry=0)
        assert rpc('receipt', **receipt) == rpc('receipt', **receipt) == {'received': True}
    assert rpc('claim') == {'job': None}
    private_file(controls, json.dumps(flags | {'delivery_enabled': False}))
    assert worker('relay-disarm') == 0
    private_file(controls, json.dumps(flags))
    with sqlite3.connect(db_file) as state:
        rows = state.execute("SELECT channel,state,attempts FROM lead_deliveries ORDER BY channel,part").fetchall()
        assert rows == [('mail','PENDING',0)] + [('telegram','SENT',1)]*len(outbound['telegram']), rows


def run(site, repo, root, samples, browser):
    with receiver(site, repo, root) as (request, endpoint, sample, db_file, origin, relay, env):
        trap = 'company' if site == 'yu' else 'website'
        assert request(endpoint, sample | {trap: 'synthetic autofill'} )[0] == 422
        for invalid in [{}, {k:v for k,v in sample.items() if k != trap}, sample | {trap:None}, sample | {trap:[]}]:
            assert request(endpoint, invalid)[0] == 422
        with sqlite3.connect(db_file.parent/'lead-journal.sqlite3') as log:
            assert dict(log.execute("SELECT code,COUNT(*) FROM events WHERE stage='form' GROUP BY code")) == {
                'honeypot':1, 'trap_missing':2, 'trap_invalid':2}
        with sqlite3.connect(db_file) as state:
            assert not state.execute('SELECT 1 FROM lead_outbox').fetchone()
        for proof, code in [
            ({'captchaToken':'fixture-invalid', 'captchaFallback':'widget'}, 'captcha_rejected'),
            ({'captchaToken':'fixture-expired'}, 'captcha_rejected'),
            ({'captchaToken':'fixture-bot-rejected'}, 'captcha_rejected'),
            ({'captchaToken': fixture_token(site).replace(SITES[site], 'wrong.example.invalid')}, 'captcha_rejected'),
            ({'captchaToken':''}, 'captcha_required'),
            ({'captchaToken':None}, 'captcha_required'),
            ({'captchaFallback':None}, 'captcha_required'),
            ({'captchaFallback':'unexpected'}, 'captcha_required'),
        ]:
            response = request(endpoint, sample | proof)
            assert response[0] == 422 and response[1].get('error', response[1].get('code')) == code, response
        assert request(endpoint, sample | {'consent': False})[0] == 422
        assert request(endpoint, sample | {'consent': False, 'captchaFallback':'widget'})[0] == 422
        assert request(endpoint, sample | {trap: 'synthetic autofill', 'captchaFallback':'widget'})[0] == 422
        token = fixture_token(site)
        payload = sample | {'captchaToken':token}
        key = str(uuid4())
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda _: request(endpoint, payload, key), range(2)))
        assert all(status in (200, 201, 202) and result['delivery'] == 'pending' for status, result in replies), replies
        assert sorted(result['duplicate'] for _, result in replies) == [False, True]
        assert replies[0][1]['id'] == replies[1][1]['id']
        with sqlite3.connect(db_file.parent/'lead-journal.sqlite3') as log:
            assert log.execute("SELECT id,code FROM events WHERE stage='accepted_captcha'").fetchall() == [
                (replies[0][1]['id'], 'verified')]
        assert request(endpoint, sample, key)[1]['duplicate'] is True
        assert request(endpoint, payload | {'name':'Другой синтетический контакт'}, key)[0] == 409
        assert request(endpoint, payload | {'name':'Другой синтетический контакт'})[0] == 422
        with sqlite3.connect(db_file) as state:
            rows = state.execute('SELECT payload FROM lead_outbox').fetchall()
            assert len(rows) == 1
            outbound = json.loads(rows[0][0])
        telegram = ''.join((part.split('\n\n',1)[1] if len(outbound['telegram']) > 1 else part) for part in outbound['telegram'])
        assert telegram == outbound['mail']['body'].replace('\r\n', '\n')
        for keyword in ['Телефон', 'Синтетический', sample['phone'], 'Квартир' if site != 'yu' else 'корпус']:
            assert keyword.lower() in telegram.lower(), (site, keyword)
        check_relay(site, relay, env, db_file, replies[0][1]['id'], outbound)
        # Проверяем отказ реестра и неизменность маршрута после восстановления.
        registry = (db_file.parent.parent.parent/'.realty-lead-protection/active/registry.json')
        saved = registry.read_bytes()
        registry.write_bytes(b'{}')
        candidate = sample | {'captchaToken':fixture_token(site), 'name':'Проверка реестра'}
        private_key = str(uuid4())
        code, result = request(endpoint, candidate, private_key)
        assert code in (200, 201, 202) and result['delivery'] == 'pending'
        assert not any(word in json.dumps(result) for word in ('review','risk','owner','digest'))
        registry.write_bytes(saved)
        assert request(endpoint, candidate, private_key)[1]['duplicate'] is True
        with sqlite3.connect(db_file) as state:
            assert state.execute("SELECT channel,state FROM lead_deliveries WHERE id=?", (result['id'],)).fetchall() == [
                ('private_review_verified','PENDING')]
            review = json.loads(state.execute("SELECT payload FROM lead_outbox WHERE id=?", (result['id'],)).fetchone()[0])
            assert review['reason'] == 'risk_unavailable' and 'mail' not in review and 'telegram' not in review
            owner = review['owner']
            assert owner['replyTo'] == '' and 'сомнительная' in owner['subject']
            header, original = owner['body'].split('\r\n\r\n', 1)
            assert result['id'] in header and owner['subject'] in header
            expected = outbound['mail']['body'].replace(sample['name'], candidate['name'])
            # Время приёма двух разных заявок может попасть в соседние минуты.
            lines = expected.splitlines(keepends=True)
            assert lines[1].strip().endswith(' МСК') and original.splitlines()[1].endswith(' МСК')
            lines[1] = original.splitlines(keepends=True)[1]
            assert original == ''.join(lines)
            details = {'house':['22825', sample.get('email'), 'Семейная ипотека', 'Telegram', '12:00–15:00'],
                       'garden':['Подборка квартир', 'Госпрограмма ПСБ', 'Платёж в месяц'],
                       'yu':['Пример ипотеки', 'ставка', 'платёж']}[site]
            assert all(value in original for value in details), site
        if samples:
            (samples/f'telegram-{site}.txt').write_text('\n\n'.join(outbound['telegram'])+'\n')
        print(f'PASS {site}: explicit rejection and existing validation, protected queue, Telegram/mail parity and VPS receipts')

    with receiver(site, repo, root.with_name(root.name+'-api-fallback')) as (request, endpoint, sample, db_file, _, _, _):
        for fault in ('fixture-outage', 'fixture-http5xx', 'fixture-malformed'):
            payload = sample | {'captchaToken': fault, 'name': 'Проверка службы '+fault}
            key = str(uuid4())
            status, reply = request(endpoint, payload, key)
            assert status in (200, 201, 202) and reply['delivery'] == 'pending' and not reply['duplicate'], (site, fault, reply)
            assert request(endpoint, payload | {'captchaFallback':'widget'}, key)[1]['id'] == reply['id']
            with sqlite3.connect(db_file) as state:
                assert state.execute('SELECT COUNT(*) FROM lead_outbox WHERE id=?', (reply['id'],)).fetchone() == (1,)
                assert state.execute("SELECT channel,state FROM lead_deliveries WHERE id=?", (reply['id'],)).fetchall() == [
                    ('private_review_unverified','PENDING')]
        journal = db_file.parent/'lead-journal.sqlite3'
        with sqlite3.connect(journal) as log:
            assert log.execute("SELECT COUNT(*) FROM events WHERE stage='captcha' AND code='captcha_unavailable'").fetchone() == (3,)

    with receiver(site, repo, root.with_name(root.name+'-storage')) as (request, endpoint, sample, db_file, _, _, env):
        status, reply = request(endpoint, sample | {'captchaFallback':'settings'})
        assert status in (200, 201, 202) and reply['delivery'] == 'pending'
        journal = db_file.parent/'lead-journal.sqlite3'
        with sqlite3.connect(journal) as log:
            assert log.execute("SELECT COUNT(*) FROM events WHERE stage='captcha' AND code='captcha_settings_unavailable'").fetchone() == (1,)
        legacy = sample | {'name': 'Проверка старой вкладки'}
        legacy_key = str(uuid4())
        status, first = request(endpoint, legacy, legacy_key)
        assert status in (200, 201, 202) and first['delivery'] == 'pending' and not first['duplicate'], (site, status, first)
        _, duplicate = request(endpoint, legacy, legacy_key)
        assert duplicate['id'] == first['id'] and duplicate['duplicate'] is True
        assert request(endpoint, legacy | {'name':'Другие данные старой вкладки'}, legacy_key)[0] == 409
        with sqlite3.connect(journal) as log:
            assert log.execute("SELECT COUNT(*) FROM events WHERE stage='captcha' AND code='captcha_legacy_unverified'").fetchone() == (1,)
            assert dict(log.execute("SELECT id,code FROM events WHERE stage='accepted_captcha'")) == {
                reply['id']:'captcha_settings_unavailable', first['id']:'captcha_legacy_unverified'}
        with sqlite3.connect(db_file) as state:
            assert state.execute('SELECT COUNT(*) FROM lead_outbox WHERE id=?', (first['id'],)).fetchone() == (1,)
            assert state.execute("SELECT DISTINCT channel FROM lead_deliveries WHERE id=? AND state='PENDING' ORDER BY channel",
                                 (first['id'],)).fetchall() == [('private_review_unverified',)]
            state.execute("CREATE TRIGGER broken_storage BEFORE INSERT ON lead_outbox BEGIN SELECT RAISE(ABORT,'fixture'); END")
        payload = sample | {'name':'Проверка недоступной записи'}
        key = str(uuid4())
        assert request(endpoint, payload, key)[0] >= 500
        with sqlite3.connect(db_file) as state:
            assert state.execute('SELECT COUNT(*) FROM lead_outbox').fetchone() == (2,)
            state.execute('DROP TRIGGER broken_storage')
        journal.chmod(0o644)
        private_file(Path(env['LEAD_FIXTURE_DIR'])/'lead-protection.json', '{')
        status, reply = request(endpoint, payload, key)
        assert status in (200, 201, 202) and reply['delivery'] == 'pending' and not reply['duplicate'], (site, reply)
        with sqlite3.connect(db_file) as state:
            assert state.execute('SELECT COUNT(*) FROM lead_outbox').fetchone() == (3,)
        assert request(endpoint, payload, key)[1]['duplicate'] is True
    print(f'PASS {site}: DNS/timeout, HTTP 5xx, malformed API, old tab without captcha fields, durable receipt and replay')

    if browser:
        for index, modes in enumerate((('normal', 'network', 'loss'), ('widget', 'module', 'settings'), ('silent',))):
            with receiver(site, repo, root.with_name(root.name+f'-browser-{index}')) as (_, _, _, _, origin, _, _):
                subprocess.run(['node', ROOT/'tests/lead-protection-browser.cjs', site, origin, SITES[site], *modes], check=True)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--garden', required=True, type=Path)
    args.add_argument('--yu', required=True, type=Path)
    args.add_argument('--samples', type=Path)
    args.add_argument('--browser', action='store_true')
    args.add_argument('--offline', action='store_true')
    ns = args.parse_args()
    OFFLINE = ns.offline
    if OFFLINE and ns.browser:
        args.error('Browser tests require loopback')
    if ns.samples:
        ns.samples.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='lead-qa-') as temp:
        for site, repo in [('house', ROOT), ('garden', ns.garden), ('yu', ns.yu)]:
            run(site, repo.resolve(), Path(temp).resolve()/site, ns.samples, ns.browser)
