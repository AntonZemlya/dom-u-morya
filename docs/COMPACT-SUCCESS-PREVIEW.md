# Compact success preview · 10.12.2026

Owner approved the four-card visual reference in chat. Uniform success copy: «Спасибо! Заявка принята», «Наш специалист свяжется с вами в ближайшее время.», action «Хорошо». Compact natural height, no form inputs or previous request heading in accepted state. Preserve each project’s palette/fonts. Local preview only; no production authorization for this iteration.

Internal acceptance, retry/dedup, consent, mail/Telegram payloads remain unchanged. The local visual fixture must never send real email/Telegram or contact production APIs.

Local preview infrastructure: sibling `local-preview/server.py`; binds only 127.0.0.1. Ports Ю 4189, Садовые 4187, Дом 4191, Гардарика 8412. `?preview=success` demonstrates the real success component through a synthetic local response. Never package this server with production.
