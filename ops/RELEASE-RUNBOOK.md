# Штатный выпуск «Дом у моря»

Для `zhk-dom-umorya.ru` используется существующий SSH alias `rehab-profi-jino`.
Команды `status`, `plan` и `baseline` без GO только читают сервер. Каждый GO на
запись владелец подтверждает отдельно по строке из соответствующего плана.
Изменение SHA плана требует нового GO.

## Обычный выпуск

В чистой рабочей копии точного коммита кандидата установите зависимости по
[CI](CI.md). Нужны PHP 8.4 (CLI и CGI), Python 3.6 для теста серверного worker,
Node 22, отдельный Chromium Playwright и локальная публичная фикстура Метрики.
Укажите пути к установленным инструментам и фикстуре. Отдельных Actions для
выпуска не требуется.

```sh
export PHP84_BIN=/absolute/path/to/php8.4
export PHP84_CGI_BIN=/absolute/path/to/php-cgi8.4
export RELEASE_PYTHON36_BIN=/absolute/path/to/python3.6
export METRICA_VENDOR_FIXTURE=/absolute/path/to/vendor-tag.js
umask 077
rel() { python3 -B ops/release_manager.py release "$@"; }
out=.release-output/$(git rev-parse --short HEAD)
id=release-YYYYMMDD-N

# Сборка и проверка согласия → ci:full (включает ci:fast) → lifecycle на целевом Python/PHP → повторная сборка.
# dom-qa/v2 сохраняет полный набор логов и worker. Старые отчёты v1 по-прежнему требуют оба прогона.
# Сверяем весь main, включая дату и заголовок. Для редакции 16.12.2026 разрешены
# изменения локальных иконок и robots в head. Подлинность остальной разметки проверяем
# по утверждённой версии. Старый PHP требует точного совпадения всего HTML.
# Перед записью проверяем закрытое подтверждение. Его отсутствие останавливает выпуск.
# Никогда не обновляйте подтверждение автоматически и не меняйте старые квитанции.
# Эта проверка не заменяет проверку разрешения на сервере и enabled + ready после выпуска.
rel qa --commit "$(git rev-parse HEAD)" --output "$out"
archive=$(jq -er '.archive' "$out/package.json")
sha=$(jq -er '.sha256' "$out/package.json")

rel status
rel plan --release-id "$id" --archive "$archive" --sha "$sha" \
  --qa "$out/qa.json" --output "$out/plan.json"

# Только после получения точного GO APPLY на этот план.
rel apply --archive "$archive" --sha "$sha" --qa "$out/qa.json" \
  --plan "$out/plan.json" --go "$approved_apply_go"

rel verify --archive "$archive" --sha "$sha" --plan "$out/plan.json" \
  --go "$approved_apply_go" --output "$out/http.json"
rel status --release-id "$id" --output "$out/receipt.json"
```

Успешный `qa` сохраняет отчёт ci:full и все его логи, версии worker/PHP и SHA-256
пакета, manifest, commit и tree. Plan и apply проверяют привязку и SHA логов.
Для отдельной проверки воспроизводимости можно запустить
`rel verify --archive "$archive" --sha "$sha"` без `--plan`. Если дерево после
merge изменилось, проведите QA на коммите, который собираетесь выпустить.

Изучите `plan.changes` с SHA до и после, `plan.catalog`, `plan.shared`,
`plan.qa`, `capacity.ready` и `http.status`. `action=noop` не выдаёт GO и не
создаёт релиз. Идентификатор после резервирования закрепляется за одной попыткой.
Сохраните пакет, QA с каталогами логов, план, полученный GO и квитанцию вместе.
Успех означает `phase=verified` с HTTP PASS. Баланс аккаунта Jino владелец
контролирует в панели. Менеджер проверяет свободное место и резервирует прежнюю
версию. [Решение по квоте](https://github.com/AntonZemlya/realty-price-manager/issues/21#issuecomment-7551220086)

## Что сохраняется

| Область | Проверка и запись |
| --- | --- |
| Файлы приложения | Manifest фиксирует состав и SHA. Неизвестный критический путь, чужой drift, другая редакция Apache guard или SMTP runtime останавливают обычный релиз. |
| Каталог RPM | Контракт `dom-rpm-catalog/v1` определяет schema состояния и снимка. План фиксирует оба SHA. Apply берёт lock RPM, затем lock сайта и пересчитывает план до любой публикации. При новом снимке повторите plan и получите GO на новый SHA. Ни снимки, ни media, ни журналы RPM не входят в пакет или откат. |
| Общая отчётность | Два PHP-файла `lead-report/v1` проверяются по зарегистрированному исходнику и правам. Пакет хранит копии для воспроизводимой QA. Apply и rollback сохраняют установленную редакцию. |
| Заявки, очереди, настройки | SQLite, spool и состояние relay остаются в приватных каталогах. `.envrc`, конфиг `0600` и установленный SMTP runtime проверяются и сохраняются. Обычный rollback не восстанавливает их из резервного архива. Действует [политика хранения](RETENTION.md). |

Публикация идёт атомарными заменами отдельных файлов из сохранённого закрытого
журнала. На короткое время возможна смесь редакций, поэтому удаление старых
ресурсов после переименования лучше проводить следующим релизом. Прямая запись
через панель или FTP обходит блокировки менеджера. Проверка только GET/HEAD
сверяет SHA статики, шаблон и свежий живой каталог, маршруты, защиту private и
готовность формы. PHP, новые маршруты и изменения безопасности требуют full.
Compact возможен для совместимого UI при недавней полной проверке и проверенной
истории Git.

## Миграция действующей квитанции и общие компоненты

Один раз перед первым v2 планом зарегистрируйте фактический baseline. Для
первоначальной миграции источники известны из квитанций. Начните со `status` и
сверьте идентификатор. Если текущий подтверждённый релиз или отчётность успели
поменяться, используйте фактический ID и точный проверенный commit компонента.

```sh
rel status
mkdir -p .release-output
rel baseline --release-id lead-presentation-20261210 \
  --commit 37ddbea3ba5419a3161f089ed7c000e908a495b1 \
  --output .release-output/baseline-plan.json

# Только после отдельного точного GO BASELINE на этот план.
rel baseline --plan .release-output/baseline-plan.json --go "$approved_baseline_go" \
  --output .release-output/baseline-receipt.json
rel status --release-id lead-presentation-20261210
```

Сверьте исходную квитанцию, readback двух файлов, их SHA и права, полное
совпадение остальных файлов и `http.status`. Миграция хранит отдельную квитанцию
`dom-baseline-receipt/v2` со ссылками на исходную квитанцию и пакет. Исторический
архив, план, квитанция и резервная копия остаются как были. Публичные файлы она
не публикует. После отдельной установки следующей проверенной версии отчётности
повторите ту же команду `baseline` с текущим release ID и новым commit компонента.
Неподтверждённое расхождение блокирует релиз. Перед первым следующим сайтом
проверьте план и квитанцию миграции отдельно. [Последний релиз приложения](https://github.com/AntonZemlya/dom-u-morya/pull/53#issuecomment-7598829485) · [Релиз общей отчётности](https://github.com/AntonZemlya/gardarika-club/issues/1#issuecomment-7588463532)

## Прерванный выпуск

Сначала `rel status --release-id "$id"`. При `not_reserved` публичной записи
ещё не было. Повторите исходный apply с тем же точным GO, если план ещё актуален.
При `awaiting_http_verify` или HTTP FAIL повторите только `verify` с исходными
архивом, планом, политикой и GO. При `backed_up`, `publishing`, `rolling_back`
или `recovery_required` используйте отдельный план и GO отката. Каталог мог
продвинуться после выпуска. Откат планируется на его текущем состоянии.
Команды и проверка резервов описаны в [RECOVERY.md](RECOVERY.md).

При verified проверить поле retention и [квитанцию ротации](RETENTION.md). При WARNING не повторять apply, после устранения причины повторить verify.
