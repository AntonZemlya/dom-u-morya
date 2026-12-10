<?php
declare(strict_types=1);
require_once __DIR__.'/../api/lead-delivery.php';
function expect(bool $ok): void { if (!$ok) throw new RuntimeException('Presentation regression'); }
$id = 'internal-request-id';
$body = "ЖК · Новая заявка\n10.12.2026, 21:30 МСК\n\nИмя: <a href='bad'>Анна & Иван</a>\nТелефон: +70000000000";
$parts = \SiteLeads\telegramParts(['id'=>$id, 'body'=>$body], 'ЖК');
expect($parts === [$body]);
$html = \SiteLeads\notificationHtml($parts[0]);
expect(str_contains($html, '<b>Имя:</b> &lt;a'));
expect(str_contains($html, '&amp; Иван&lt;/a&gt;'));
expect(!str_contains($html, '<a href') && !str_contains($html, $id));
expect(substr_count($html, 'Новая заявка') === 1);
expect(str_contains($html, "\n10.12.2026, 21:30 МСК\n"));
$long = \SiteLeads\telegramParts(['id'=>$id, 'body'=>str_repeat('😀', 4000)], 'ЖК');
expect(count($long) === 3);
foreach ($long as $part) { expect(mb_strlen(mb_convert_encoding($part, 'UTF-16LE', 'UTF-8'), '8bit') / 2 <= 4096); }
echo "PASS escaped HTML, contacts, single heading, no public ID, long-message boundaries\n";
