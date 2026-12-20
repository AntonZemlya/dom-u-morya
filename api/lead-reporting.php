<?php
declare(strict_types=1);

namespace SiteLeads;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

const REPORT_REVIEW_CHANNELS = ['private_review_verified','private_review_unverified'];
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
            ((stage='form' AND code IN ('honeypot','other_attempts','trap_missing','trap_invalid')) OR (stage='captcha' AND code IN ('captcha_rejected','captcha_required','captcha_unavailable','captcha_settings_unavailable','captcha_widget_unavailable','captcha_legacy_unverified')))
            GROUP BY code", [$start, $end]) as $row) {
            $code = match ($row['code']) {
                'captcha_settings_unavailable', 'captcha_widget_unavailable' => 'captcha_unavailable',
                'trap_missing', 'trap_invalid' => 'other_attempts',
                default => $row['code'],
            };
            $counts[$code] += (int)$row['total'];
        }
        // Период определяет запись очереди. Журнал может пополниться уже после 09:30.
        $proofs = sql($log, "SELECT id, CASE WHEN MIN(code)=MAX(code) THEN MIN(code) END
            FROM events WHERE stage='accepted_captcha' GROUP BY id")->fetchAll(PDO::FETCH_KEY_PAIR);
        $captcha = array_fill_keys(['verified', 'technical', 'legacy', 'unknown'], 0);
        $routes = array_fill_keys(['normal', ...REPORT_REVIEW_CHANNELS], 0);
        foreach (sql($db, "SELECT o.id, d.channel FROM lead_outbox o LEFT JOIN lead_deliveries d
            ON d.id=o.id AND d.channel IN ('private_review_verified','private_review_unverified') AND d.part=0
            WHERE o.created>=? AND o.created<?", [$start, $end]) as $lead) {
            $routes[$lead['channel'] ?? 'normal']++;
            $kind = match ($proofs[$lead['id']] ?? null) {
                'verified' => 'verified',
                'captcha_unavailable', 'captcha_settings_unavailable', 'captcha_widget_unavailable' => 'technical',
                'captcha_legacy_unverified' => 'legacy',
                default => 'unknown',
            };
            $captcha[$kind]++;
        }
        $accepted = array_sum($captcha);
        $delivery = [];
        $statusById = [];
        foreach (['mail', 'telegram', ...REPORT_REVIEW_CHANNELS] as $channel) {
            $delivery[$channel] = array_fill_keys(['delivered', 'waiting', 'failed', 'uncertain'], 0);
            foreach (sql($db, "SELECT o.id, CASE
                WHEN MAX(d.state='UNCERTAIN') THEN 'uncertain'
                WHEN MAX(d.state='FAILED') THEN 'failed'
                WHEN MAX(d.state<>'SENT') THEN 'waiting'
                ELSE 'delivered' END AS status
                FROM lead_deliveries d JOIN lead_outbox o ON o.id=d.id
                WHERE d.channel=? AND o.created<? GROUP BY o.id
                HAVING (o.created>=? OR MAX(d.state<>'SENT') OR MAX(d.updated>=? AND d.updated<?))",
                [$channel, $end, $start, $start, $end]) as $row) {
                $statusById[$channel][$row['id']] = $row['status'];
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
        $labels = ['private_review_verified'=>'Проверка с подтверждённой капчей',
            'private_review_unverified'=>'Проверка без подтверждения капчи', 'owner_config'=>'Адрес владельца',
            'captcha'=>'SmartCaptcha', 'captcha_probe'=>'SmartCaptcha', 'smtp_config'=>'Настройки почты',
            'mail'=>'Почта', 'telegram_check'=>'Связь с Telegram', 'telegram'=>'Telegram', 'maintenance'=>'Очистка'];
        $problems = [];
        foreach (sql($log, 'SELECT stage FROM incidents WHERE active=1') as $incident) {
            $problems[] = ($labels[$incident['stage']] ?? 'Неизвестный этап').' — активный инцидент';
        }
        $errors = sql($log, "SELECT stage, id, COUNT(*) AS total, MAX(ts) AS latest FROM events WHERE ts>=? AND ts<? AND
            stage IN ('mail','telegram','telegram_check','captcha_probe','smtp_config','private_review_verified','private_review_unverified','owner_config')
            AND code NOT IN ('confirmed','verified','reachable','ok','relay_verified','relay_cooldown')
            GROUP BY stage,id", [$start, $end])->fetchAll(PDO::FETCH_ASSOC);
        $healthOwner = sql($log, "SELECT MAX(ts) FROM events WHERE stage='owner_config' AND code='ok'")->fetchColumn();
        $unavailable = (int)sql($log, "SELECT COUNT(DISTINCT id) FROM events
            WHERE stage='risk' AND code='risk_unavailable' AND ts>=? AND ts<?", [$start,$end])->fetchColumn();
        $technical = array_sum(array_column($errors, 'total')) + $unavailable;
        $passedAt = [];
        $check = [];
        foreach (['captcha_probe'=>'SmartCaptcha', 'mail'=>'Почта', 'telegram'=>'Telegram', 'maintenance'=>'Очистка'] as $stage => $label) {
            $row = $health[$stage] ?? null;
            $maxAge = in_array($stage, ['maintenance','captcha_probe'], true) ? 2100 : 1200;
            if ($stage === 'telegram' && $viaVps) $maxAge = RELAY_FRESH;
            $recent = $row && $row['ts'] <= $now && $row['ts'] >= $now - $maxAge;
            $passed = $recent && match ($stage) {
                'telegram' => $viaVps ? in_array($row['code'], ['relay_verified','relay_cooldown'], true) : $row['code'] === 'verified',
                'captcha_probe' => $row['code'] === 'reachable',
                default => $row['code'] === 'ok',
            };
            if ($passed) $passedAt[$stage] = $row['ts'];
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
            if (!$passed) $problems[] = $label.' — '.$description;
            $check[] = $label.' — '.$description.($recent ? ' ('.reportTime($row['ts']).' МСК)' : '');
        }
        foreach ($delivery as $channel => $row) {
            if ($row['waiting'] || $row['failed'] || $row['uncertain']) {
                $problems[] = $labels[$channel].' — незавершённая доставка';
            }
        }
        $recovered = [];
        $passedAt['owner_config'] = (int)$healthOwner;
        foreach ($errors as $error) {
            $stage = $error['stage'];
            $probe = match ($stage) {
                'telegram_check' => 'telegram', 'smtp_config' => 'mail', default => $stage,
            };
            if (isset($delivery[$stage])) {
                $status = $statusById[$stage][$error['id']] ?? null;
                if ($status === null) $problems[] = $labels[$stage].' — нет данных о результате доставки';
                if ($status !== 'delivered') continue;
            } elseif (($passedAt[$probe] ?? 0) <= $error['latest']) {
                $problems[] = $labels[$stage].' — восстановление не подтверждено';
                continue;
            }
            $recovered[$stage] = ($recovered[$stage] ?? 0) + $error['total'];
        }
        foreach ($recovered as $stage => $total) $recovered[$stage] = $labels[$stage].' снова работает. Неудачных попыток — '.$total.'.';
        $problems = array_unique($problems);
        $attention = (bool)$problems;
        return compact('unavailable', 'routes', 'counts', 'accepted', 'captcha', 'delivery', 'check', 'attention', 'technical', 'problems', 'recovered');
    } catch (\Throwable) {
        return null;
    }
}

function reportDocument(int $start, int $end, int $number, bool $overdue, array $sites): array
{
    $send = $number <= 3;
    $accepted = $review = $blocked = $missing = 0;
    $issues = $details = [];
    foreach (REPORT_SITES as $site => $title) {
        $row = $sites[$site] ?? null;
        if ($row === null) {
            $issues[] = $title.' — данные недоступны. Проверьте журнал и сбор отчёта.';
            $missing++;
            $send = true;
            continue;
        }
        $c = $row['counts'];
        $rejected = $c['captcha_rejected'] + $c['captcha_required'];
        $denied = $c['honeypot'] + $rejected + ($c['other_attempts'] ?? 0);
        $send = $send || $denied > 0 || $c['captcha_unavailable'] > 0 || $row['technical'] > 0 || $row['attention'];
        $accepted += $row['accepted'];
        $blocked += $denied;
        $with = $row['routes']['private_review_verified'] ?? 0;
        $without = $row['routes']['private_review_unverified'] ?? 0;
        $review += $with + $without;

        $sent = [];
        $alerts = array_filter($row['problems'] ?? [], static fn($p) => !str_ends_with($p, ' — незавершённая доставка'));
        foreach (['mail'=>'Почта', 'telegram'=>'Telegram', 'private_review_verified'=>'Почта владельца с капчей',
                  'private_review_unverified'=>'Почта владельца без капчи'] as $channel => $label) {
            $d = $row['delivery'][$channel] ?? [];
            if (!empty($d['delivered'])) $sent[] = $label.' — '.$d['delivered'];
            foreach (['waiting'=>'в очереди', 'failed'=>'не доставлено', 'uncertain'=>'доставка не подтверждена'] as $key => $status) {
                if (!empty($d[$key])) $alerts[] = $label.' — '.$status.' '.$d[$key];
            }
        }
        if ($row['attention'] && !$alerts) $alerts = ['проверьте журнал работы формы'];
        if ($alerts) $issues[] = $title.' · '.implode('. ', $alerts).'.';

        $notes = [];
        foreach (['принято'=>$row['accepted'], 'на проверку с капчей'=>$with, 'на проверку без капчи'=>$without,
                  'нет результата капчи'=>$row['captcha']['unknown'] ?? 0, 'запросов со старой формы'=>$c['captcha_legacy_unverified'] ?? 0,
                  'заполнено скрытое поле'=>$c['honeypot'], 'не прошли капчу'=>$rejected,
                  'других отклонений'=>$c['other_attempts'] ?? 0, 'ошибок проверки капчи'=>$c['captcha_unavailable'],
                  'не удалось сверить с отметками спама'=>$row['unavailable'] ?? 0] as $label => $n) {
            if ($n) $notes[] = $label.' '.$n;
        }
        if ($notes) $details[] = $title.' · '.implode(' · ', $notes);
        if ($sent) $details[] = $title.' · Доставлено · '.implode(' · ', $sent);
        foreach ($row['recovered'] ?? [] as $event) {
            $details[] = $title.' · '.$event;
        }
    }
    $status = $issues ? 'Требуется проверка' : ($review ? 'Проверьте заявки в почте' : 'Действий не требуется');
    $summary = 'Принято заявок — '.$accepted.' · Из них на проверку — '.$review.' · Отклонено попыток — '.$blocked;
    if ($missing) $summary = 'По доступным данным · '.$summary;
    $period = 'Период с '.reportTime($start).' до '.reportTime($end).' МСК'.($overdue ? ' · просроченный запуск' : '');
    $body = [$status, ...$issues, $summary, ...$details, $period];
    return ['send'=>$send, 'subject'=>'Защита форм ЖК · '.$status.' · '.substr(reportTime($end), 0, 10),
        'body'=>implode("\r\n", $body)];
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
            [$stage, $action] = match ($item['stage']) {
                'mail' => ['Задержка писем с заявками', 'Проверьте Telegram. Письма могут прийти позже.'],
                'smtp_config' => ['Недоступны настройки почты', 'Проверьте почтовый обработчик на Jino.'],
                'private_review_verified','private_review_unverified','owner_config' =>
                    ['Проблема с письмами на проверку', 'Проверьте доставку на почту владельца.'],
                'captcha','captcha_probe' => ['Сбой проверки капчи', 'Проверьте письма с непроверенными заявками.'],
                'telegram','telegram_check' => ['Проблема с Telegram', 'Проверьте почту и связь с Telegram.'],
                default => ['Проблема с обработкой заявок', 'Проверьте журнал обработки заявок.'],
            };
            $title = ($open ? '' : 'Проблема устранена · ').$stage.' · '.REPORT_SITES[$site];
            $body = $title."\r\n".reportTime((int)$item['ts'])." МСК\r\n".
                ($open ? $action : 'Сервис снова доступен.')."\r\nСобытие № ".$item['seq'];
            reportMail($db, $site.'-'.$item['seq'], 'incident', $now, $title, $body);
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
