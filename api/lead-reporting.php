<?php
declare(strict_types=1);

namespace SiteLeads;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

const REPORT_SITES = [
    'dom-u-morya' => 'ЖК «Дом у моря»',
    'sadovye-kvartaly' => 'ЖК «Садовые кварталы»',
    'zhk-u' => 'ЖК «Ю»',
    'gardarika-club' => 'ЖК Гардарика Клаб',
];

function reportBoundary(int $now): int
{
    $local = (new DateTimeImmutable('@'.$now))->setTimezone(new DateTimeZone('Europe/Moscow'));
    $boundary = $local->setTime(9, 30);
    return ($local < $boundary ? $boundary->modify('-1 day') : $boundary)->getTimestamp();
}

function reportTime(int $value): string
{
    return (new DateTimeImmutable('@'.$value))->setTimezone(new DateTimeZone('Europe/Moscow'))->format('d.m.Y H:i');
}

function reportingSchema(PDO $db): void
{
    $db->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS report_cursor (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), boundary INTEGER NOT NULL, periods INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS report_mail (
    id TEXT PRIMARY KEY, category TEXT NOT NULL, ts INTEGER NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
    state TEXT NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
SQL);
}

function siteSummary(string $dir, string $queue, int $start, int $end, int $now, array $controls = []): ?array
{
    try {
        $path = $dir.'/lead-journal.sqlite3';
        if (!is_file($path) || !is_file($queue)) {
            return null;
        }
        $log = privateDatabase($path);
        $db = privateDatabase($queue);
        $coverage = sql($log, "SELECT cutoff FROM coverage WHERE kind='journal'")->fetchColumn();
        if ($coverage === false || $start <= (int)$coverage) {
            return null;
        }
        $counts = ['honeypot' => 0, 'captcha_rejected' => 0, 'captcha_required' => 0, 'captcha_unavailable' => 0, 'captcha_legacy_unverified' => 0, 'other_attempts' => 0];
        foreach (sql($log, "SELECT code,COUNT(*) AS total FROM events WHERE ts>=? AND ts<? AND
            ((stage='form' AND code IN ('honeypot','other_attempts')) OR (stage='captcha' AND code IN ('captcha_rejected','captcha_required','captcha_unavailable','captcha_settings_unavailable','captcha_widget_unavailable','captcha_legacy_unverified')))
            GROUP BY code", [$start, $end]) as $row) {
            $code = match ($row['code']) {
                'captcha_settings_unavailable', 'captcha_widget_unavailable' => 'captcha_unavailable',
                default => $row['code'],
            };
            $counts[$code] += (int)$row['total'];
        }
        $accepted = (int)sql($db, 'SELECT COUNT(*) FROM lead_outbox WHERE created>=? AND created<?', [$start, $end])->fetchColumn();
        $delivery = [];
        foreach (['mail', 'telegram'] as $channel) {
            $delivery[$channel] = array_fill_keys(['delivered', 'waiting', 'failed', 'uncertain'], 0);
            foreach (sql($db, "SELECT CASE
                WHEN MAX(d.state='UNCERTAIN') THEN 'uncertain'
                WHEN MAX(d.state='FAILED') THEN 'failed'
                WHEN MAX(d.state<>'SENT') THEN 'waiting'
                ELSE 'delivered' END AS status
                FROM lead_deliveries d JOIN lead_outbox o ON o.id=d.id
                WHERE d.channel=? AND o.created<? GROUP BY o.id
                HAVING (o.created>=? OR MAX(d.state<>'SENT') OR MAX(d.updated>=? AND d.updated<?))",
                [$channel, $end, $start, $start, $end]) as $row) {
                $delivery[$channel][$row['status']]++;
            }
        }
        $health = sql($log, 'SELECT stage,ts,code FROM health')->fetchAll(PDO::FETCH_UNIQUE | PDO::FETCH_ASSOC);
        $viaVps = telegramMode($controls) === 'vps';
        if ($viaVps) {
            $health['telegram'] = null;
            if (($controls['delivery_enabled'] ?? false) === true && ($controls['access_approved'] ?? false) === true
                && relayToken($controls['telegram_target'] ?? null)
                && sql($db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='lead_relay_state'")->fetchColumn()) {
                $health['telegram'] = sql($db, 'SELECT heartbeat AS ts,health AS code FROM lead_relay_state WHERE target=?',
                    [$controls['telegram_target']])->fetch(PDO::FETCH_ASSOC) ?: null;
            }
        }
        $incidents = (int)sql($log, 'SELECT COUNT(*) FROM incidents WHERE active=1')->fetchColumn();
        $technical = (int)sql($log, "SELECT COUNT(*) FROM events WHERE ts>=? AND ts<? AND
            stage IN ('mail','telegram','telegram_check','captcha_probe','smtp_config')
            AND code NOT IN ('confirmed','verified','reachable','ok','relay_verified','relay_cooldown')", [$start, $end])->fetchColumn();
        $check = [];
        $unhealthy = false;
        foreach (['captcha_probe'=>'SmartCaptcha', 'mail'=>'Почта', 'telegram'=>'Telegram', 'maintenance'=>'Очистка'] as $stage => $label) {
            $row = $health[$stage] ?? null;
            $maxAge = $stage === 'maintenance' ? 9000 : 1200;
            if ($stage === 'telegram' && $viaVps) $maxAge = RELAY_FRESH;
            $recent = $row && $row['ts'] >= $now - $maxAge;
            $passed = $recent && in_array($row['code'], ['ok', 'reachable', 'verified', 'relay_verified', 'relay_cooldown'], true);
            $unhealthy = $unhealthy || !$passed;
            $description = !$recent
                ? ($stage === 'telegram' && $viaVps ? 'нет свежего сигнала VPS' : 'нет свежих данных')
                : (!$passed ? match ($row['code']) {
                    'relay_api_unavailable' => 'VPS не получил ответ Telegram API',
                    'relay_group_unavailable' => 'VPS не подтвердил группу или права бота',
                    'relay_storage' => 'очередь VPS требует сверки квитанций',
                    default => 'ошибка',
                } : match ($stage) {
                'captcha_probe' => 'API ответил на диагностический запрос',
                'mail' => 'конфигурация и обработчик доступны',
                'telegram' => match ($row['code']) {
                    'relay_verified' => 'VPS, связь с Jino и права группы подтверждены',
                    'relay_cooldown' => 'VPS и группа доступны, очередь ждёт разрешённого времени отправки',
                    default => 'проверены группа и права',
                },
                default => 'выполнена',
            });
            $check[] = $label.' — '.$description.($recent ? ' ('.reportTime($row['ts']).' МСК)' : '');
        }
        $attention = $unhealthy || $incidents > 0;
        foreach ($delivery as $row) {
            $attention = $attention || $row['waiting'] > 0 || $row['failed'] > 0 || $row['uncertain'] > 0;
        }
        return compact('counts', 'accepted', 'delivery', 'check', 'attention', 'technical');
    } catch (\Throwable) {
        return null;
    }
}

function reportDocument(int $start, int $end, int $number, bool $overdue, array $sites): array
{
    $body = ['Защита форм ЖК', 'Отчёт № '.$number.($overdue ? ' · просроченный запуск' : ''),
        'Период с '.reportTime($start).' до '.reportTime($end).' МСК (верхняя граница не включается).',
        'Состояние доставки и технических проверок указано на момент формирования.'];
    $send = $number <= 3;
    foreach (REPORT_SITES as $site => $title) {
        array_push($body, '', $title);
        $row = $sites[$site] ?? null;
        if ($row === null) {
            array_push($body, 'Данные недоступны. Требуется проверить журнал, сроки хранения и задачу очистки.');
            $send = true;
            continue;
        }
        $c = $row['counts'];
        $blocked = $c['honeypot'] + $c['captcha_rejected'] + $c['captcha_required'] + ($c['other_attempts'] ?? 0);
        $error = $c['captcha_unavailable'] + $row['technical'];
        $unverified = $c['captcha_legacy_unverified'] ?? 0;
        $check = implode('; ', $row['check']).'.';
        if ($row['accepted'] === 0 && $blocked === 0 && $c['captcha_unavailable'] === 0 && $unverified === 0) {
            $body[] = 'За отчётный период попыток отправки не зарегистрировано. Техническая проверка: '.$check;
        } else {
            if ($row['accepted'] > 0 && $blocked === 0 && $error === 0 && !$row['attention']) {
                $body[] = 'Заявки обрабатывались штатно. Блокировок и технических ошибок не зарегистрировано.';
            }
            $body[] = 'Техническая проверка: '.$check;
        }
        array_push($body, 'Уникальные принятые заявки: '.$row['accepted'],
            'Honeypot: '.$c['honeypot'],
            'Проверка SmartCaptcha не пройдена: '.($c['captcha_rejected'] + $c['captcha_required']),
            'Технические ошибки проверки SmartCaptcha: '.$c['captcha_unavailable'],
            'Прочие отклонённые попытки: '.($c['other_attempts'] ?? 0),
            'Прочие технические события: '.$row['technical']);
        if ($unverified > 0) {
            $body[] = 'Запросы без полей SmartCaptcha: '.$unverified;
        }
        foreach (['mail' => 'Почта', 'telegram' => 'Telegram'] as $channel => $label) {
            $d = $row['delivery'][$channel];
            $body[] = $label.' — доставлено '.$d['delivered'].', ожидает '.$d['waiting'].', ошибка '.$d['failed'].', неопределённый результат '.$d['uncertain'].'.';
        }
        $body[] = ($row['attention'] || $error > 0)
            ? 'Требуется проверить отмеченные проверки и незавершённую доставку.'
            : 'По текущим данным вмешательство не требуется.';
        $send = $send || $blocked > 0 || $error > 0 || $row['attention'];
    }
    return ['send' => $send, 'subject' => 'Защита форм ЖК — '.reportTime($end).' МСК', 'body' => implode("\r\n", $body)];
}

function stageReport(PDO $db, int $activation, int $now, callable $collect): void
{
    $end = reportBoundary($now);
    $cursor = sql($db, 'SELECT boundary,periods FROM report_cursor')->fetch(PDO::FETCH_ASSOC);
    $start = $cursor ? (int)$cursor['boundary'] : $activation;
    if ($end <= $start) {
        return;
    }
    $number = (int)($cursor['periods'] ?? 0) + 1;
    $overdue = $now - $end >= 600 || reportBoundary($start) < $end - 86400;
    $report = reportDocument($start, $end, $number, $overdue, $collect($start, $end));
    transaction($db, static function () use ($db, $end, $number, $report, $now) {
        if ($report['send']) {
            reportMail($db, 'daily-'.$end, 'daily', $now, $report['subject'], $report['body']);
        }
        sql($db, 'INSERT OR REPLACE INTO report_cursor VALUES(1,?,?)', [$end, $number]);
    });
}

function reportMail(PDO $db, string $id, string $category, int $now, string $subject, string $body): void
{
    sql($db, "INSERT OR IGNORE INTO report_mail(id,category,ts,subject,body,state,due) VALUES(?,?,?,?,?,'PENDING',?)",
        [$id, $category, $now, $subject, $body, $now]);
}

function stageNotices(PDO $db, array $dirs, int $activation, int $now): void
{
    foreach ($dirs as $site => $dir) {
        try {
            if (!is_file($dir.'/lead-journal.sqlite3')) {
                continue;
            }
            $log = privateDatabase($dir.'/lead-journal.sqlite3');
            $rows = sql($log, 'SELECT seq,ts,stage,code FROM notices WHERE ts>=? ORDER BY seq', [$activation])->fetchAll(PDO::FETCH_ASSOC);
        } catch (\Throwable) {
            continue;
        }
        foreach ($rows as $item) {
            $open = $item['code'] === 'incident';
            $title = $open ? 'Технический сбой формы' : 'Работа формы восстановлена';
            $stage = match ($item['stage']) {
                'captcha','captcha_probe' => 'SmartCaptcha',
                'mail','smtp_config' => 'Почта',
                'telegram','telegram_check' => 'Telegram',
                default => 'Обработка заявок',
            };
            reportMail($db, $site.'-'.$item['seq'], 'incident', $now, $title.' · '.REPORT_SITES[$site],
                $title.' · '.REPORT_SITES[$site]."\r\n".'Время: '.reportTime((int)$item['ts'])." МСК\r\nЭтап: ".$stage.
                "\r\nНомер события: ".$item['seq']);
        }
    }
}

function sendReports(PDO $db, int $now, callable $send): void
{
    sql($db, "UPDATE report_mail SET state='UNCERTAIN' WHERE state='SENDING'");
    $rows = sql($db, "SELECT id,subject,body,attempts FROM report_mail WHERE state='PENDING' AND due<=?
        ORDER BY category='daily',ts,rowid LIMIT 20", [$now])->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as $row) {
        $attempt = $row['attempts'] + 1;
        sql($db, "UPDATE report_mail SET state='SENDING',attempts=? WHERE id=?", [$attempt, $row['id']]);
        try {
            $outcome = $send(['id' => $row['id'], 'subject' => $row['subject'], 'body' => $row['body'], 'replyTo' => '']);
        } catch (\Throwable) {
            $outcome = 'uncertain';
        }
        $state = match ($outcome) {
            'accepted' => 'SENT',
            'failed' => $attempt >= 8 ? 'FAILED' : 'PENDING',
            default => 'UNCERTAIN',
        };
        sql($db, 'UPDATE report_mail SET state=?,due=? WHERE id=?', [$state, $now + min(3600, 60 * 2 ** $attempt), $row['id']]);
    }
    sql($db, "UPDATE report_mail SET subject='',body='' WHERE ts<=? AND state='SENT' AND body<>''", [$now - JOURNAL_DAYS * 86400]);
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}
