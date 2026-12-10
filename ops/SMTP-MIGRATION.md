# SMTP-SECURITY-001 — отдельная миграция House

Область: только приватный PHPMailer 7.1.1 → 7.4.1, значение `SMTP_RUNTIME` в
существующем закрытом `config.php` и `api/smtp-manifest.php`. Действующая политика
manifest v2, заявки, SQLite, spool, relay, RPM, Cron и прочие публичные файлы
остаются на месте. Исторические архивы и квитанции не меняются. Обычный
`release plan` продолжает отклонять неподтверждённую замену SMTP manifest.

## До GO

1. На точном HEAD выполнить `release qa` по [RELEASE-RUNBOOK](RELEASE-RUNBOOK.md),
   включая `ci:fast`, `ci:full`, Python 3.6 worker, два одинаковых архива и
   подлинный `qa.json`. Проверить `composer audit --locked` и PHP 8.4.
2. Read-only `release status` и `release smtp-status --release-id smtp-security-001`:
   текущий release должен быть `verified`, старый runtime и config совпадать с
   квитанцией, активная регистрация миграции отсутствовать. Зафиксировать состояние
   каталога RPM и общей отчётности. Обычный контроль квоты остаётся у владельца.
3. Сформировать read-only план:

```sh
python3 -B ops/release_manager.py release smtp-plan \
  --release-id smtp-security-001 --archive "$archive" --sha "$sha" \
  --qa "$qa" --output "$out/smtp-plan.json"
```

План привязан к commit/tree, QA, SHA пакета, исходной квитанции, обеим runtime
identity, хешам старой и новой конфигурации, публичному SMTP manifest, состоянию
RPM и регистрации общего компонента. Никакие значения или адреса из config не
выводятся. Сравнить `plan` и текущий readback, получить независимую приёмку и
точный `GO SMTP-MIGRATE` из плана. Не отправлять письмо в QA.

## После точного GO

```sh
python3 -B ops/release_manager.py release smtp-apply \
  --archive "$archive" --sha "$sha" --qa "$qa" \
  --plan "$out/smtp-plan.json" --go "$approved_smtp_go"
python3 -B ops/release_manager.py release smtp-status \
  --release-id smtp-security-001
python3 -B ops/release_manager.py release status
```

Менеджер под существующими блокировками RPM и сайта сохраняет старый config,
manifest и runtime в закрытом журнале, готовит новый runtime в отдельном
приватном каталоге, затем последовательно переключает `SMTP_RUNTIME` и
публичный manifest. Проверяются SHA, права и состояние до и после. Если процесс
оборвался между двумя атомарными заменами, повторить **тот же** `smtp-apply` с
тем же пакетом, планом и GO только после `smtp-status`: команда принимает лишь
проверенные старое/промежуточное/новое состояния. На промежуточной паре
config/manifest форма может кратко вернуть `503`; заявки и очередь не удаляются.
Неподтверждённое расхождение — STOP, без автоматического повтора отправки.

Регистрация нового SMTP baseline хранится отдельно от прежней квитанции.
Следующий обычный manifest v2 plan должен быть корректным `noop`, если иных
изменений приложения нет. Сверить публичный `form-status` GET, защиту приватных
путей и сохранность очередей/отчётности. Реальную доставку выполнять только по
отдельному точному GO; SMTP acceptance не равна доставке в оба ящика.

Для возврата до следующего выпуска получить отдельный read-only
`release smtp-rollback-plan --release-id smtp-security-001 --output "$out/smtp-rollback.json"`, проверить план и
получить его точный `GO SMTP-ROLLBACK`. Затем выполнить
`release smtp-rollback --plan "$out/smtp-rollback.json" --go "$approved_rollback_go"`.
Откат возвращает старые config и manifest по сохранённым байтам и metadata,
оставляет новый runtime в приватном архиве и не восстанавливает старую SQLite:
новые заявки и RPM остаются действующими. После следующего обычного релиза
сначала откатывают его по штатному плану; миграция сама запрещает возврат при
другом active release.
