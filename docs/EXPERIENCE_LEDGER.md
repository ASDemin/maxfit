# MaxFit — Experience Ledger (exp-контракт v1 по Hoole)

schema_version: 1
Формат записи (поля фиксированы, порядок неизменен, значения — словарь владельца):

```text
exp_id: E-NNN
date: YYYY-MM-DD
project/task: <контекст>
record_type: <цель | факт | решение | отказ | гипотеза | инцидент>
situation: <что было, одна строка>
action: <что сделали, одна строка>
observed_result: <наблюдаемый результат, одна строка>
lesson: <урок одной канонической фразой>
status: candidate → verified | rule | hypothesis | rejected
evidence_ref: <файл/раздел/лист книги, где это видно>
```

Правила ведения: запись создаётся только при различии в исходах (пустых
«всё ок» нет); повтор — ссылкой на существующий exp_id, не дублем; verified —
только после прогона/сверки с evidence; not_run не пишется как verified;
урок — одна фраза, применимая к другим случаям; конфиденциальная специфика
(токены, id) в журнал не переносится.

---

```text
exp_id: E-1
date: 2026-11-21
project/task: запуск v1 (архитектура «агент + таблица + Apps Script»)
record_type: факт
situation: авто-опрос Telegram каждые 5 мин и outbox-доставка заработали без прямого доступа агента к токену
action: доставка построена только через outbox с валидатором; агент никогда не шлёт в Telegram сам
observed_result: две недели доставки без единого прямого вызова API бота агентом
lesson: Доставка — только через outbox с валидатором; у агента нет и не должно быть токена бота.
status: rule
evidence_ref: SKILL.md «Роль агента»; telegram_outbox (лист книги)

exp_id: E-2
date: 2026-11-24
project/task: weekly setup
record_type: инцидент
situation: генерация текстов тренировок на всю неделю перегружала контекст и устаревала к середине недели
action: тексты генерирует только вечерний цикл накануне дня; в current_plan — только группы и статусы
observed_result: объём контекста вечернего цикла стабилен; тексты всегда свежие
lesson: Тексты тренировок — накануне вечером, план недели — только группы/статусы.
status: rule
evidence_ref: SKILL.md шаг 6 раздела A; current_plan (лист книги)

exp_id: E-3
date: 2026-12-02
project/task: push-today fix/fix2
record_type: инцидент
situation: отправка «сегодняшней» тренировки падала дважды: USER_ENTERED превращал дату в Date-объект, а ключ с суффиксом -r2 нарушал «один workout на дату»
action: outbox пишется только RAW; повторный пуш = перезапись строки; перед пушем симулировать проверки валидатора локально
observed_result: после фикса повторные пуши перезаписывают строку, доставка в 09:00 стабильно уходит
lesson: Писать outbox только RAW; повтор на дату — перезапись, суффиксы ключей запрещены.
status: verified
evidence_ref: scripts/maxfit_engine.py append_outbox; telegram_outbox 30.11–02.12

exp_id: E-4
date: 2026-12-02
project/task: variety-rebuild
record_type: отказ
situation: забракованная 30.11 вариация «присед в Смите» вернулась в план 02.12 — отказы нигде не хранились, кроме текста history
action: отвергнутое хранится адресуемо (причина + условие пересмотра); генерация сверяется со списком отказов
observed_result: с 02.12 забракованные упражнения не возвращаются в планы
lesson: Отказы хранить адресуемо с причиной; при генерации сверяться с ними.
status: rule
evidence_ref: exercise_index.banned_reason; SKILL.md шаг 6

exp_id: E-5
date: 2026-12-11
project/task: аудит книги
record_type: факт
situation: колонки daily_log.sleep_h/sleep_score заполнены на 4–9% — пользователь почти не шлёт сон текстом
action: не полагаться на эти колонки в gather; сузить чтение до заполненных колонок
observed_result: вечерний gather не тратит контекст на пустые поля сна
lesson: Не строить логику на колонках с заполненностью <10% без отдельного источника данных.
status: hypothesis
evidence_ref: scripts/maxfit_engine.py audit; daily_log

exp_id: E-6
date: 2026-12-11
project/task: анализ 4 внешних скиллов
record_type: решение
situation: GitHub-скиллы не имеют состояния; MaxFit архитектурно зрелее, но слабее в методических правилах
action: методику перенести текстом в SKILL (прогрессия +2,5/+5 после 2 сессий, re-prescribe), инфраструктуру не копировать
observed_result: методические правила применяются при каждой генерации без внешних зависимостей
lesson: Методику из внешних скиллов переносить текстом в свой протокол, инфраструктуру — не трогать.
status: verified
evidence_ref: SKILL.md «Plan завтра», «Re-prescribe»

exp_id: E-7
date: 2026-12-11
project/task: фото-пайплайн
record_type: инцидент
situation: коллектор v1 терял фото на входе (маркер «[фото]», file_id не сохранялся) — до анализа это не выглядело проблемой
action: любой входящий контент либо сохраняется, либо явно маркируется как потерянный
observed_result: после v2 все фото попадают на Drive и в msg_log.photo_url
lesson: «Получено ботом» ≠ «доступно аналитике»: вход либо сохранён, либо помечен как потерянный.
status: rule
evidence_ref: MaxFitCollectorPhoto.gs maxfitSavePhoto_

exp_id: E-8
date: 2026-12-11
project/task: VLM-калории
record_type: гипотеза
situation: оценка ккал по фото объективно ±30–50% (объём порции, скрытые жиры, ракурс)
action: калории из фото — всегда диапазон + confidence; якорь правды — динамика веса; при low-confidence — вопрос пользователю
observed_result: food_log хранит kcal_range и confidence; расхождения решаются калибровочным вопросом, не молчаливой правкой
lesson: Точечные числа из вероятностной оценки создают ложную точность — выдавать диапазон и уверенность.
status: rule
evidence_ref: SKILL.md «Питание»; food_log

exp_id: E-9
date: 2026-12-11 (обновлено 11.12.2)
project/task: интеграция grill-me
record_type: решение
situation: репозиторий mattpocock/skills оказался дисциплиной «relentless interview», а не опросником в Telegram — ожидания не подтвердились
action: применять grill-me там, где агенту не хватает данных о человеке: онбординг целей и re-prescribe; вопросы — в дневном отчёте, ≤2 за сообщение
observed_result: ветки интервью закрываются без спама; цель формулируется и подтверждается владельцем
lesson: Внешний скилл подключать по его реальной семантике, а не по ожидаемому названию.
status: verified
evidence_ref: SKILL.md «GrillMe»; integrations/grillme/README.md

exp_id: E-10
date: 2026-12-11
project/task: телеграм-стиль
record_type: решение
situation: разбор 3 telegram-скиллов показал: «живые» сообщения — эмодзи-карточки, короткие строки, подсказки; Markdown бот не рендерит
action: plain text, 3–8 эмодзи, подсказки ≤1 предложения в скобках, первая строка = суть
observed_result: стиль закреплён в SKILL v2 и выдерживается во всех текстах outbox
lesson: Писать боту в его жанре: карточки и plain text, без Markdown-разметки.
status: verified
evidence_ref: SKILL.md «Стиль»; telegram_outbox (тексты)

exp_id: E-11
date: 2026-12-11
project/task: коробка maxfit-box
record_type: решение
situation: обезличивание выявило разбросанные идентификаторы (botId, chatId, spreadsheetId, ключ, имя зала)
action: коробка читает только config пользователя; в файлах коробки — ноль персональных данных
observed_result: grep-проверки коробки чисты; инвентарь зала — параметр конфига
lesson: Тиражируемый скилл не содержит персональных данных — всё через config пользователя.
status: rule
evidence_ref: maxfit-box.zip (grep чист); config/maxfit_config.template.json

exp_id: E-12
date: 2026-12-11
project/task: чейнджлог+леджер
record_type: решение
situation: уроки жили в свободном тексте history.md и воспроизводились «если агент вспомнит»
action: CHANGELOG — что менялось, LEDGER — почему; новая сессия читает их первыми
observed_result: сессии после перерыва восстанавливают контекст из файлов, а не из переписки
lesson: Память проекта — в CHANGELOG+LEDGER, не в пересказе переписки.
status: rule
evidence_ref: download/CHANGELOG.md; download/history.md

exp_id: E-13
date: 2026-12-11 (спринт-2)
project/task: целостность рабочей области
record_type: инцидент
situation: SKILL.md v2 оказался откатнут к v1 к следующему сообщению владельца (движок, CHANGELOG, коробка уцелели)
action: состояние протокола сверяется с CHANGELOG по маркеру версии в начале спринта; откат восстанавливается из описания
observed_result: оба отката (спринт-1/2) восстановлены из CHANGELOG за один шаг
lesson: Файлы рабочей области могут откатиться — сверять версию по маркеру, не доверять памяти.
status: verified
evidence_ref: download/CHANGELOG.md (спринт-1/2); E-17

exp_id: E-14
date: 2026-12-11 (обновлено 12.12, спринт-3)
project/task: механика пересборки
record_type: решение
situation: редакция v2 («остаток недели идёт по своим группам, как будто пропуска не было») отвергнута владельцем — пропуск обязан учитываться
action: пересборка ОБЯЗАТЕЛЬНА при любом не-по-плану дне; входы — пропуски + активность прошлых периодов (~10 дней) + цели; «+1 упр.» — опция
observed_result: живой прогон 12.12: спина (с 02.12) — первая в пн 14.12, плечи (с 26.11) — чт 17.12, свежие группы — по ротации
lesson: Пропуск меняет план: состав остатка недели пересобирается под цель, а не игнорируется и не «догоняется».
status: verified
evidence_ref: SKILL.md «механика v3»; current_plan 14–18.12; week_plan 07.12

exp_id: E-15
date: 2026-12-12
project/task: рамка Hoole 1.8
record_type: факт
situation: присланный hoolekit 1.8-HOOLE — реальный канон (HU/OL/EV, P1–P10, R01–R12); прежние «соответствия Hoole» были самооценкой
action: аудит по HooleReady-процедуре: сетка R01–R12 → pass 6 / gap 4 / n_a 2; предложения 4.1–4.4
observed_result: отчёт HooleReadyReport_maxfit.md с цитатами и вариантами; решение по apply — за владельцем
lesson: Соответствие рамке мерить каноном и сеткой, а не самооценкой.
status: verified
evidence_ref: download/HooleReadyReport_maxfit.md; hoolekit 1.8 (вложение)

exp_id: E-16
date: 2026-12-12
project/task: гигиена токенов
record_type: инцидент
situation: патрон GitHub в чате оказался невалидным и был скомпрометирован самим фактом публикации в переписке
action: секреты в чат не принимаются; операции с аккаунтами — только свежим личным каналом; в ответе — инструкция ротации
observed_result: владелец выдал свежий патрон личным сообщением в TG боту; агент забрал его из msg_log, не печатая
lesson: Секрет из переписки скомпрометирован по определению — принимать только свежий личный канал и не печатать.
status: rule
evidence_ref: msg_log 13.12 (update 22104832); scripts/fetch_gh_token.py

exp_id: E-17
date: 2026-12-12
project/task: целостность рабочей области
record_type: инцидент
situation: SKILL.md откатился к v1 ВТОРОЙ раз подряд при переработке песочницы (движок и журналы уцелели)
action: валидатор verify в движке (Hoole 4.1): маркер версии + grep ключевых механик в начале каждого цикла; цикл не стартует при FAIL
observed_result: повторный откат будет пойман детерминированно до генерации, не «аккуратными формулировками»
lesson: Дважды повторившийся gap закрывается валидатором в коде, а не третьим напоминанием в тексте.
status: verified
evidence_ref: scripts/maxfit_engine.py verify_workspace; download/CHANGELOG.md (спринт-4)

exp_id: E-18
date: 2026-12-13
project/task: Hoole 4.2/4.4 — формат журнала
record_type: решение
situation: LEDGER вёл записи таблицей со свободными колонками — читаемо, но не машиночитаемо и не дифф-сравнимо
action: перевод записей E-1…E-17 в exp-контракт v1 (фиксированные поля, record_type, статусы словаря владельца, evidence_ref)
observed_result: записи парсятся построчно; валидатор движка проверяет schema_version и число записей
lesson: Журнал — контракт с фиксированными полями, если его читает не только человек.
status: verified
evidence_ref: download/EXPERIENCE_LEDGER.md (exp v1); maxfit_engine.py verify_workspace

exp_id: E-19
date: 2026-12-13
project/task: спринт-4, запуск валидатора
record_type: инцидент
situation: в первый день работы verify обнаружил третий откат SKILL.md v3→v1 (после E-13 и E-17)
action: восстановление v3 по протоколу из CHANGELOG, повторный verify → OK
observed_result: инцидент того же класса закрыт за один шаг детерминированно, без ручного сравнения
lesson: Валидатор окупается в первый же день, если класс ошибки повторяется.
status: verified
evidence_ref: maxfit_engine.py verify_workspace (прогон 13.12); CHANGELOG спринт-4

exp_id: E-20
date: 2026-12-13
project/task: спринт-5, фото-конвейер v3.1
record_type: инцидент
situation: фото от 12.12 упало с PHOTO_GETFILE_FAILED: v3-коллектор звал getFile через maxfitReadOnlyRequest_ из Код.gs, где белый список getMe/getWebhookInfo; плюс photo_file_id писался в metadata только при успехе — сбойное фото терялось навсегда
action: v3.1: собственный getFile-хелпер maxfitGetFile_, photo_file_id в metadata всегда, функция maxfitRetryFailedPhotos для восстановления по сохранённым file_id
observed_result: getFile больше не зависит от чужого белого списка; провалившееся фото остаётся повторимым, пока Telegram хранит файл (упрощ. до 24 ч)
lesson: Переиспользование чужого хелпера с непроверенным контрактом — скрытая зависимость; критичные для восстановления поля пиши всегда, а не только при успехе.
status: verified
evidence_ref: download/MaxFitCollectorPhotoV31.gs (maxfitGetFile_, maxfitRetryFailedPhotos); msg_log 22104831

exp_id: E-21
date: 2026-12-13
project/task: спринт-5, репозиторий GitHub
record_type: факт
situation: проект жил разрозненно в песочнице (skills/, scripts/, download/) без версии и бэкапа; патрон от 12.34 был read-only (403 на создание/пуш)
action: владелец прислал классический PAT в личный канал TG (update_id 22104833), создан приватный репозиторий ASDemin/maxfit, собран чистый экспорт без секретов (.env, SA-ключ, фото, кэши), запушен
observed_result: репозиторий создан и заполнен; токен нигде не напечатан и в репозиторий не попал
lesson: Секрет — одноразовая курьерская доставка в личный канал, использование — только в память процесса, хранение — никогда (E-16 подтверждён).
status: verified
evidence_ref: github.com/ASDemin/maxfit (приватный); scripts/test_gh_tokens.py, scripts/create_gh_repo.py, scripts/push_maxfit_repo.py
```

---

## Производные правила (сводка для быстрой загрузки контекста)

1. Доставка — только через telegram_outbox, формат валидатора, RAW, один ключ на дату (E-1, E-3).
2. Тексты тренировок — накануне вечером, не недельным пакетом (E-2).
3. Отказы адресуемо хранить, при генерации сверяться (E-4).
4. Фото еды: диапазон ккал + confidence, якорь — вес (E-8); потерянный вход — баг, а не норма (E-7).
5. Методика из внешних скиллов — текстом в SKILL.md, не кодом (E-6).
6. Стиль TG-сообщений — «карточки» с эмодзи, без Markdown (E-10).
7. Коробка = ноль персональных данных, всё в конфиге (E-11).
8. После спринта: CHANGELOG + LEDGER обновлены (E-12).
9. Начало спринта: verify (маркер версии + маркеры механик) — не доверять памяти о файлах (E-13, E-17).
10. Пересборка остатка недели обязательна при любом не-по-плану дне: входы = пропуски + активность прошлых периодов + цели; добавление объёма сверх пересборки — опция (E-14, v3).
11. Внешние скиллы подключать по их реальной семантике (grill-me = интервью), а не по ожидаемому названию (E-9).
12. Секреты в чате не принимаются и не используются: доступы к аккаунтам — только свежим личным каналом (E-16).
13. Соответствие Hoole мерить каноном из hoolekit (R01–R12), а не самооценкой; gap «повторял дважды» приоритетнее новых фич (E-15).
14. Журнал опыта ведётся в exp-контракте v1: фиксированные поля, record_type, статусы словаря, evidence_ref (E-18).
