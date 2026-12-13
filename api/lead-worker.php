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
    exit(\SiteLeads\worker($db, $cfg['STATE_DIR'], 'dom-u-morya', ['smtp_ready' => \DomLead\smtpReady($cfg)] + \DomLead\protection(),
        static fn(array $message): string => \DomLead\smtpTransport($message, $cfg, reportState: true), $argv,
        \DomLead\enabled($cfg) && \SiteLeads\ownerReady($cfg['MAIL_BCC'] ?? null, $cfg['MAIL_TO'] ?? null, $cfg['MAIL_FROM'] ?? null)
            ? static fn(array $message): string => \DomLead\smtpTransport($message, $cfg, controlOnly: true, reportState: true)
            : null));
} catch (\Throwable) {
    fwrite(STDERR, "dom-u-morya: lead worker unavailable\n");
    exit(1);
}
