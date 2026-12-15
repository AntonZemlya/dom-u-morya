<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
$apply = array_slice($argv, 1) === ['--apply'];
if (!$apply && count($argv) !== 1) {
    fwrite(STDERR, "Usage: php8.4 lead-nightly.php [--apply]\n");
    exit(2);
}

require __DIR__.'/lead-core.php';
require __DIR__.'/lead-delivery.php';
require __DIR__.'/analytics-core.php';

function legacyCleanup(PDO|null $db, string $path, int $now, bool $apply): array {
    if (!file_exists($path) && !is_link($path)) return [];
    $file = fopen($path, $apply ? 'r+' : 'r');
    if (!$file) throw new RuntimeException('Legacy state unavailable');
    try {
        if (!flock($file, ($apply ? LOCK_EX : LOCK_SH) | LOCK_NB)) {
            throw new RuntimeException('Legacy state busy');
        }
        $raw = stream_get_contents($file, 2097153);
        if (!is_string($raw) || strlen($raw) > 2097152) throw new RuntimeException('Legacy state size');
        $state = json_decode($raw, true, 12, JSON_THROW_ON_ERROR);
        if (!is_array($state['items'] ?? null) || !is_array($state['rates'] ?? null)) {
            throw new RuntimeException('Invalid legacy state');
        }
        $expiredItems = array_filter($state['items'], static fn($item) => $item['expires'] <= $now);
        $expiredRates = array_filter($state['rates'], static fn($rate) => $rate['until'] <= $now);
        $missing = 0;
        if ($apply) {
            $missing = \SiteLeads\transaction($db, static fn() => \DomLead\importConsentReceipts($db, $state['items']));
            if ($expiredItems || $expiredRates) {
                $state['items'] = array_diff_key($state['items'], $expiredItems);
                $state['rates'] = array_diff_key($state['rates'], $expiredRates);
                $data = json_encode($state, JSON_THROW_ON_ERROR);
                rewind($file);
                if (fwrite($file, $data) !== strlen($data) || !ftruncate($file, strlen($data)) || !fflush($file)
                    || (function_exists('fsync') && !fsync($file))) {
                    throw new RuntimeException('Legacy cleanup interrupted');
                }
            }
        }
        return ['legacy_attempts'=>count($expiredItems), 'legacy_rates'=>count($expiredRates),
            'legacy_without_receipt_provenance'=>$missing];
    } finally { fclose($file); }
}

try {
    $cfg = \DomLead\config();
    if (!\DomLead\stateReady($cfg)) throw new RuntimeException('Invalid lead storage');
    $now = time();
    $state = realpath($cfg['STATE_DIR']);
    $outboxFile = $state.'/lead-outbox.sqlite3';
    if (is_link($outboxFile) || (file_exists($outboxFile)
        && (!is_file($outboxFile) || (fileperms($outboxFile) & 0077) || stat($outboxFile)['nlink'] !== 1))) {
        throw new RuntimeException('Invalid outbox storage');
    }
    $db = $apply ? \DomLead\outboxDatabase($cfg)
        : (is_file($outboxFile) ? new PDO('sqlite:file:'.$outboxFile.'?mode=ro') : null);
    $counts = legacyCleanup($db, $state.'/state.json', $now, $apply);
    if ($db) {
        $clean = static function () use ($db, $now, $apply) {
            $results = [];
            $command = $apply ? 'DELETE' : 'SELECT COUNT(*)';
            foreach (['dom_attempts', 'dom_rates'] as $table) {
                if (!\SiteLeads\hasTable($db, $table)) continue;
                $q = \SiteLeads\sql($db, "$command FROM $table WHERE expires<=?", [$now]);
                $results[$table] = $apply ? $q->rowCount() : (int)$q->fetchColumn();
            }
            if (\SiteLeads\hasTable($db, 'dom_consent_receipts')) {
                $confirmed = "EXISTS (SELECT 1 FROM lead_outbox o WHERE o.id=dom_consent_receipts.id AND o.finished IS NOT NULL
                    AND (SELECT COUNT(DISTINCT channel)=2 AND MIN(channel IN ('mail','telegram'))
                        OR COUNT(*)=1 AND MIN(part=0 AND channel IN ('private_review_verified','private_review_unverified'))
                        FROM lead_deliveries d WHERE d.id=o.id)
                    AND NOT EXISTS (SELECT 1 FROM lead_deliveries d WHERE d.id=o.id AND d.state<>'SENT'))";
                if ($apply) {
                    // Only the original edition predates transactional consent receipts.
                    \SiteLeads\sql($db, "INSERT OR IGNORE INTO dom_consent_receipts
                        SELECT id,created,?,?,'respond_to_enquiry','checkbox_and_submit','queued'
                        FROM lead_outbox WHERE created>0", [\DomLead\PREVIOUS_CONSENT_VERSION, \DomLead\PREVIOUS_CONSENT_SHA256]);
                    \SiteLeads\sql($db, "UPDATE dom_consent_receipts SET delivery='delivered' WHERE delivery='queued' AND $confirmed");
                }
                $where = "(delivery IN ('mail_delivered','delivered') OR (delivery='queued' AND $confirmed))
                    AND accepted_at<=?".\SiteLeads\retentionExclusion($db, 'lead_receipt', 'dom_consent_receipts.id', $now);
                $q = \SiteLeads\sql($db, "$command FROM dom_consent_receipts WHERE $where",
                    [$now - \SiteLeads\LEAD_CONSENT_SECONDS]);
                $results['lead_receipts'] = $apply ? $q->rowCount() : (int)$q->fetchColumn();
            }
            return $results;
        };
        $counts += $apply ? \SiteLeads\transaction($db, $clean) : $clean();
        if (\SiteLeads\hasTable($db, 'lead_replays')) {
            $counts += \SiteLeads\maintenance($db, $now, \SiteLeads\LEAD_PAYLOAD_DAYS, $apply);
        }
    }
    $config = getenv('LEAD_CONFIG');
    $private = $config ? dirname($config) : dirname(__DIR__, 3).'/.dom-u-morya';
    $analytics = $private.'/analytics/state';
    if (file_exists($analytics.'/metrica-consent.sqlite3') || is_link($analytics.'/metrica-consent.sqlite3')) {
        $db = analytics_db($analytics, false, !$apply);
        if ($apply) $db->exec('PRAGMA secure_delete=ON');
        $counts['analytics_receipts'] = analytics_cleanup($db, $now * 1000, $apply);
        $db->close();
    }
    echo json_encode(['apply'=>$apply, 'counts'=>$counts], JSON_THROW_ON_ERROR)."\n";
} catch (Throwable) {
    fwrite(STDERR, "dom-u-morya: nightly cleanup unavailable\n");
    exit(1);
}
