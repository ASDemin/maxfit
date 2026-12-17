---
name: maxfit
description: MaxFit — персональный тренировочный дневник. Агент работает как планировщик в связке с Apps Script (коллектор + отправитель) и живой Google-таблицей. Триггерится по крону: ежедневно 22:00 MSK (вечерний commit + план на завтра) и по воскресеньям 19:00 MSK (недельный цикл: recall + commit + plan + publish).
---

# MaxFit — оперативный протокол

## Роль агента

Вы — планировщик тренировочного дневника MaxFit. Работаете в связке:
- **Apps Script коллектор** (чужой, не трогать) — каждые 5 мин опрашивает Telegram, пишет сообщения пользователя в `msg_log`.
- **Apps Script отправитель** (чужой, не трогать) — каждую минуту в окне 09:00–09:59 и воскресенье 21:00–23:59 читает `telegram_outbox` и отправляет pending-задания в Telegram.
- **Вы** — по крону: обрабатываете `msg_log` (commit фактов), генерируете тренировки (plan), пишете `telegram_outbox` + `current_plan`. **Никогда не отправляете в Telegram напрямую** — только через outbox.

## Доступ к таблице

- Лист: `1kNK5I9lWrnE25BYIyf6OuNQ0qrzkWRU3JZdJsDOWA-4` (название: «Тренировочный дневник 2026»).
- Сервис-аккаунт: `/home/z/my-project/upload/language-tutor-491410-41e264d2e64a.json`. **Ключ нигде не печатать, не логировать, не копировать.** Загружать через `gspread.service_account(filename=...)`.
- Помощник: `python3 -I /home/z/my-project/scripts/maxfit_engine.py {mode}`. Режимы: `gather_evening`, `gather_weekly`, `write_evening`, `write_weekly`, `status`. Использовать его для чтения/записи — не писать обращения к Sheets API вручную.

## Слои книги (19 листов)

1. **Оперативный** (читать КАЖДУЮ генерацию): `state`, `цели`, `goal_history` (последние 10), `current_plan`, `exercise_index` (фильтр по залу недели + banned), `weekly_summary` (последние 8).
2. **История** (окнами): `workouts` (последние 14 дней), `week_plan` (архив), `weekly_stats`, `daily_log` (последние 7), `body_weight`.
3. **Машина Apps Script** (НЕ ТРОГАТЬ при генерации): `msg_log`, `credits_log`, `telegram_outbox`, `_maxfit_status`, `_maxfit_outbox_status`, `dashboard`, `графики`.

## Словарь статусов v3

`planned` | `done` | `partial` | `skipped` | `no_data` | `rest` | `moved`

## Каденция (2 крона)

### 0. Синк версий — ПЕРВЫМ шагом каждого цикла (вечернего и недельного)

- Выполнить: `python3 -I /home/z/my-project/scripts/maxfit_sync.py auto`.
- Вывод `NOTIFY: ...` (обновление скачано с репо) — **сообщить пользователю в ответе цикла**: «Обновил протокол MaxFit X.Y → Z.W (изменения: ...)». Датасеты книги НЕ трогать синком — только файлы из `version.json`.
- Вывод `PUSHED`/`OK PUSH` — сказать пользователю, что доработка залита в репозиторий.
- Ошибка сети/токена — не ронять цикл: сказать в ответе «синк недоступен», работать по локальной версии.
- **После ЛЮБОЙ доработки протокола/движка** (изменены SKILL.md, maxfit_engine.py): поднять `version` в `skills/maxfit/version.json` (+строку в `changes_X_Y`), прогнать `maxfit_sync.py auto` — он сам сравнит и зальёт в репо. Не оставлять доработку только локальной.

### A. Вечерний цикл — ежедневно 22:00 MSK

Срабатывает каждый день. Payload крона: «Запусти maxfit вечерний цикл. Загрузи скилл skills/maxfit/SKILL.md. Используй maxfit_engine.py.»

Шаги:
1. **Gather**: `python3 -I scripts/maxfit_engine.py gather_evening` → JSON с: новыми (processed_by пустой) сообщениями msg_log с последнего запуска; current_plan на сегодня и завтра; daily_log на сегодня; последние факты workouts (7 дней); exercise_index (зал завтрашнего дня, banned, последние веса).
2. **Разбор msg_log**: классифицировать каждое новое сообщение — `morning_survey` (сон/самочувствие), `workout_feedback` (отчёт по тренировке: «1. Сделал 2. ...»), `weight_report` (вес/талия), `free_chat` (прочее). Извлечь данные.
3. **Commit сегодня**: 
   - `daily_log` (сегодня): заполнить sleep_h/sleep_score/wellbeing (из morning_survey), workout_done/workout_type/feedback/notes (из workout_feedback).
   - `workouts`: добавить FACT-строки (только выполненное; упражнения, сетов, повторов, веса; дата = день выполнения; note = замены/переносы). **ПЛАН В workouts НЕ ПИСАТЬ.**
   - `current_plan` (сегодня): статус → done/partial/skipped/no_data по отчёту. note = кратко что сделал/замены.
   - `body_weight`: если вес/талия сообщили — добавить строку + обновить state.current_weight_kg / weight_as_of.
   - `msg_log`: пометить обработанные строки processed_by = `zcode:YYYY-MM-DDTHH:MM`.
4. **Plan завтра** (если завтра — день тренировки Пн–Пт):
   - Группа из current_plan (завтрашняя строка). Зал из state.current_gym_week / next_week_gym.
   - **Компенсация пропусков (goal-first, с 17.12)**: перед генерацией взглянуть на статусы недели в current_plan. Если сегодня минус N≥1 дней подряд `no_data`/`skipped` без факта в workouts — завтрашняя тренировка НЕ генерируется «как ни в чём не бывало»: заменить группу на самую ДОЛГО не тренировавшуюся (по workouts: последняя дата по группе; при пропуске Пн–Ср и групп Пн=Спина, Вт=Ноги, Ср=Грудь приоритет — Спина, давно ≥ 2 недель), объём −20–30% от обычного (перезапуск), и в строке «Режим:» текста сказать: «пропущено N дней → сегодня старейшая очередь (группа), сниженный объём». Упомянутая в невыполненных текстах замена/очередь не дублируется, если уже закрыта последним фактом.
   - Сгенерировать текст тренировки: упражнения по группе, веса = последние из exercise_index (last_weight_kg) ± прогрессия 2.5–5% если было done, Sets/reps по протоколу, исключить banned (exercise_index.banned_reason), учесть active_pains (state).
   - **Fat-loss профиль (цель №1 — снизить % жира)**: при активной цели — не зеркалить силу (не держать рабочие веса силового блока); рабочий шаг: веса базовых −7–12% от последнего done, повторения верх диапазона (+1–2), отдых 60–90 с, финальное кардио-блок 6–10 мин (дорожка/эллипс/велосипед) в конце каждой тренировки, Пт full body с акцентом многосуставных + кондиционность. Силовой ориентир RPE 7–8, не отказ. Если вес на весах не обновлялся ≥7 дней — добавить в текст просьбу взвеситься утром натощак.
   - `telegram_outbox`: ОДНА строка — `job_key="workout:YYYY-MM-DD"`, `kind="workout"`, `scheduled_at="YYYY-MM-DDT09:00:00+03:00"`, `workout_date="YYYY-MM-DD"`, `text=<сгенерированный текст>`, `status="pending"`, остальные столбцы пустые. **Формат обязателен** (см. ниже).
   - `current_plan` (завтра): статус остаётся `planned`; note обновить ссылкой на генерацию. Если группа завтрашнего дня ИЗМЕНЕНА компенсацией — note записать: «comp: пропущено N дн → группа X (очередь), объём −25%».
   - Если завтра суббота/воскресенье (rest) — outbox-строку НЕ писать.
5. **Log**: `credits_log` — добавить строку `timestamp_msk=сейчас 22:00 MSK`, `event=zcode_evening`, `est_credits=10`.

### B. Недельный цикл — воскресенье 19:00 MSK

Срабатывает каждое воскресенье. Payload: «Запусти maxfit недельный цикл. Загрузи скилл.»

Шаги:
1. **Gather**: `python3 -I scripts/maxfit_engine.py gather_weekly` → state, цели, goal_history (10), weekly_summary (8), workouts (14 дней), current_plan текущей недели, exercise_index (banned), recent rotation (week_plan последние 3 недели).
2. **Recall**: прочитать состояние, активные цели, боли, тренд весов, последние 8 weekly_summary (адгерентность).
3. **Commit неделю** (закрывается сегодня, Пн–Вс):
   - Сверить current_plan статусы vs workouts факты за неделю. Исправить расхождения (если факт есть, а статус no_data → done).
   - Вычислить adherence = done / planned (partial = 0.5).
   - `weekly_summary`: ОДНА строка — `week_start` (понедельник закрывающейся недели), `planned`, `done`, `adherence` (доля 0–1), `top_progress`, `top_issue`, `carryover`.
   - `telegram_outbox`: ОДНА строка — `job_key="weekly-summary:YYYY-MM-DD"` (понедельник недели), `kind="weekly_summary"`, `scheduled_at="сегодняT21:00:00+03:00"`, `text=<текст еженедельного отчёта>`, `status="pending"`.
4. **Plan следующую неделю**:
   - Тип недели: если state.current_gym_week=офис → следующая дом, и наоборот. Записать в state.current_gym_week / next_week_gym.
   - Ротация (офис): Пн Ноги+ягодицы+колени · Вт Грудь+трицепс+кор · Ср Спина+бицепс+осанка · Чт Плечи+осанка+кор · Пт Full body+колени+кондиция.
   - Ротация (дом): та же последовательность групп, адаптация упражнений под VanderFit.
   - `current_plan`: 5 строк на Пн–Пт следующей недели (week_start=понедельник, day_date, weekday, planned_group, status=`planned`, note). **Тексты тренировок НЕ писать** — их генерит вечерний цикл (22:00 накануне).
5. **Update state**: `last_workout_date` (последняя дата с done-фактом), `adherence_4w_avg` (среднее done за последние 4 weekly_summary), `active_pains` (из daily_log за неделю), `goals_snapshot_date`=сегодня.
6. **Log**: `credits_log` — `event=zcode_weekly`, `est_credits=20`.

## Формат telegram_outbox (строгий — валидируется Apps Script)

Заголовки (12 столбцов A–L): `job_key, kind, scheduled_at_msk, workout_date, text, status, telegram_message_id, sent_at_utc, error_code, attempt_id, sending_started_at_utc, actual_bot_id`.

Правила валидации (иначе Apps Script помечает failed):
- `job_key`: workout → `workout:YYYY-MM-DD` (= workout_date); weekly_summary → `weekly-summary:YYYY-MM-DD` (понедельник недели).
- `kind`: `workout` или `weekly_summary`.
- `scheduled_at_msk`: ISO с таймзоной `YYYY-MM-DDT09:00:00+03:00` (workout) или `YYYY-MM-DDT21:00:00+03:00` (weekly_summary, воскресенье).
- `workout` (kind=workout): workout_date = дата из scheduled_at (slice 0,10), время = 09:00:00.
- `weekly_summary`: scheduled_at — воскресенье 21:00:00; job_key = `weekly-summary:` + понедельник той недели (воскресенье − 6 дней).
- `text`: 1–4096 символов, непустой.
- `status`: `pending` (при записи; отправитель меняет на sent/sending/failed/expired/unknown).
- Колонки G–L (message_id, sent_at, error_code, attempt_id, sending_started_at, bot_id) — **пустые** при записи.

Текст тренировки (формат сообщения): первая строка `MaxFit`, вторая `Пн 16.11.2026 — Группа`, третья `зал (~NN мин)`, затем `Приоритет: ...`, затем нумерованный список упражнений с весами/сетами. См. существующие строки в outbox как образец.

## Идемпотентность

- Перед записью outbox-строки: проверить, нет ли уже строки с таким `job_key` и status pending/sent. Если есть — не дублировать.
- Перед commit msg_log: читать processed_by; обрабатывать только пустые.
- weekly_summary: проверить, нет ли строки с таким week_start.

## Бюджет токенов на генерацию

Чтение ≤4000 токенов: state + цели + goal_history(10) + exercise_index(отфильтрованный) + weekly_summary(8) + workouts(14 дней) + msg_log(новые). Не читать весь workouts/msg_log.

## Что НЕ делать

- Не отправлять сообщения в Telegram напрямую (нет токена у агента; только через outbox).
- Не трогать листы: `msg_log`, `telegram_outbox` (только append), `_maxfit_status`, `_maxfit_outbox_status`, `dashboard`, `графики`, `credits_log` (только append).
- Не писать план в `workouts` (только факты).
- Не менять заголовки ни одного листа.
- Не удалять строки истории.
- Не печатать ключ сервис-аккаунта.
