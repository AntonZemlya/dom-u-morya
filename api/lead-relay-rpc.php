<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli' || ($_SERVER['SSH_ORIGINAL_COMMAND'] ?? '') !== 'lead-telegram-v1') {
    http_response_code(404);
    exit(1);
}
ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
require __DIR__.'/lead-core.php';
require_once __DIR__.'/lead-delivery.php';
require_once __DIR__.'/lead-operations.php';
\SiteLeads\relayEntry('dom-u-morya', static function (bool $readOnly): array {
    $cfg = \DomLead\config();
    $db = $readOnly ? null : \DomLead\outboxDatabase($cfg);
    return [$db, $cfg['STATE_DIR'], \DomLead\protection()];
});
