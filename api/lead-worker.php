<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('display_errors', '0');
ini_set('log_errors', '0');
umask(0077);
try {
    require __DIR__.'/lead-core.php';
    require __DIR__.'/lead-smtp.php';
    $cfg = \DomLead\config();
    $db = \DomLead\outboxDatabase($cfg);
    if (($argv[1] ?? '') === 'mail') require_once __DIR__.'/lead-risk.php';
    exit(\SiteLeads\worker($db, $cfg['STATE_DIR'], 'dom-u-morya', ['smtp_ready' => \DomLead\smtpReady($cfg)] + \DomLead\protection(),
        static fn(array $message): string => \DomLead\smtpTransport($message, $cfg, reportState: true), $argv,
        ($argv[1] ?? '') === 'mail' && \DomLead\controlReady($cfg)
            && \SiteLeads\ownerReady($cfg['CONTROL_MAILBOX_VERIFIED'], $cfg['MAIL_TO'], \DomLead\MAIL_FROM, $cfg['STATE_DIR'])
            ? static fn(array $message): string => \DomLead\smtpTransport($message, $cfg, controlOnly: true, reportState: true)
            : null));
} catch (\Throwable) {
    fwrite(STDERR, "dom-u-morya: lead worker unavailable\n");
    exit(1);
}
