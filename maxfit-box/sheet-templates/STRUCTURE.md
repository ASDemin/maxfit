# Структура Google-книги MaxFit Box

Создай новую Google-книгу с листами и заголовками ниже (строка 1 каждого
листа = заголовки). Порядок листов не важен. Примеры заполнения - в
квадратных скобках; копировать примеры не обязательно.

## Оперативные листы

- **state**: добавь `kcal_target`, `protein_target` (таргеты питания, считает агент) и `miniapp_api_url` (адрес деплоя /exec)
- **state** (A:key, B:value): current_gym_week [gym_a], next_week_gym [home],
  current_weight_kg, weight_as_of, last_workout_date, adherence_4w_avg,
  active_pains, goals_snapshot_date, week_rotation_index [1], deload_week [none]
- **цели** (A:приоритет, B:цель, C:значение, D:дедлайн, E:статус, F:note,
  G:updated): [1, %жира, −5 пп, 2027-06-01, active, , 2026-12-11]
- **goal_history** (A:date, B:goal, C:old_value, D:new_value, E:reason, F:who)
- **current_plan** (A:week_start, B:day_date, C:weekday, D:planned_group,
  E:status, F:note): статусы planned|done|partial|skipped|no_data|rest|moved
- **exercise_index** (A:name, B:aliases, C:uses, D:last_weight_kg, E:last_date,
  F:gym_a, G:home, H:banned, I:review): banned = причина или пусто; review =
  условие пересмотра
- **weekly_summary** (A:week_start, B:planned, C:done, D:adherence,
  E:top_progress, F:top_issue, G:carryover)
- **food_log** (A:date, B:meal_time, C:update_id, D:dish, E:portion_g,
  F:kcal_est, G:kcal_range, H:protein_g, I:fat_g, J:carb_g, K:confidence,
  L:photo_sha, M:note): создаётся движком автоматически

- **trend_research** (A:added_at, B:method, C:description, D:source_url,
  E:source_title, F:checked, G:evidence, H:status, I:goal_fit, J:applied_at,
  K:applied_in, L:review_note): методы от аналитика трендов (субботний
  цикл). Статусы candidate/verified/rejected/implemented/retired; лист
  создаёт движок автоматически

- **recipe_ideas** (A:added_at, B:meal, C:name, D:text, E:ingredients,
  F:kcal, G:protein, H:source_url, I:source_name, J:used_dates): пул модных
  ПП-рецептов (кесадильи, боулы, авокадо-тосты…) от аналитика трендов.
  meal = breakfast (приоритет) / dinner / lunch; text - готовая строка для
  meal_plan с граммами и «(~N ккал, Б Nг)»; used_dates заполняет вечерний
  цикл при включении в меню (v3.19: минимум 1 блюдо из пула КАЖДЫЙ день,
  завтрак - минимум через день, максимум 2 в день). Лист создаёт
  движок автоматически
- **meal_plan** (A:date, B:meal, C:text, D:products, E:checked, F:rating,
  G:feedback, H:recipe): меню на послезавтра (D+2) пишет вечерний цикл;
  products - чек-лист покупок «[ ] продукт N г»; rating/feedback - 👍/👎
  из Mini App; recipe (v3.18) - пошаговый рецепт блюда: шаги через
  перевод строки («1. Взбить яйца …\n2. …»), пишет вечерний цикл вместе
  с меню, читает Mini App (Питание → разворот блюда → «Как готовить»).
  meal = breakfast/lunch/dinner/soup (суп - на субботу)

## История

- **workouts** (A:date, B:gym, C:muscle_group, D:exercise, E:sets, F:reps,
  G:weight_kg, H:superset, I:note): ТОЛЬКО факты, планы не писать
- **week_plan** (A:week_start, B:day_date, C:weekday, D:planned_group,
  E:status, F:note): архив недельных планов
- **weekly_stats** (A:week_start, B:workouts, C:avg_sleep, D:avg_wellbeing,
  E:weight_avg, F:adherence, G:kcal_avg)
- **daily_log** (A:date, B:location, C:sleep_h, D:sleep_score, E:wellbeing,
  F:pain_notes, G:workout_planned, H:workout_done, I:workout_type,
  J:feedback, K:notes)
- **body_weight** (A:date, B:weight_kg, C:waist_cm)
- **gym_inventory** (A:added_at, B:gym, C:note, D:status, E:photo_url,
  F:analysis_note): фото оснащения зала из Mini App; status new → analyzed
  (агент распознал и внёс в exercise_index) / failed (причина в
  analysis_note). Лист создаёт installMaxFitMiniApp - руками не создавайте
- **telegram_outbox**: kind может быть `workout`, `daily_report`, `weekly_summary`, `miniapp_pin` (код первого входа Mini App; окно отправки - как у workout)
- **venues** (A:name, B:type, C:note, D:photo_url, E:updated): площадки
  занятий пользователя (дом / офис / клуб…). Несколько, по желанию;
  корректируются в Mini App, хранятся до удаления. Лист создаёт
  installMaxFitMiniApp

## Машина Apps Script (создают установщики, руками не трогать)

- **msg_log** (A:datetime_msk, B:update_id, C:text, D:reply_to, E:processed_by,
  F:note, G:photo_url) - создаёт installMaxFitCollector
- **telegram_outbox** (A:job_key, B:kind, C:scheduled_at_msk, D:workout_date,
  E:text, F:status, G:telegram_message_id, H:sent_at_utc, I:error_code,
  J:attempt_id, K:sending_started_at_utc, L:actual_bot_id) - создаёт
  installMaxFitOutbox
- **credits_log** (A:timestamp_msk, B:event, C:est_credits) - журнал запусков
- **_maxfit_status**, **_maxfit_outbox_status** (A:key, B:value) - статус
  машин
- **README_архитектура** (A:section, B:text) - заметки о книге
