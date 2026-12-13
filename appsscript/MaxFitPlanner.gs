/**
 * ADD as a NEW file "MaxFitPlanner" in the SAME Apps Script project
 * (там уже есть Код.gs, MaxFitCollector.gs, MaxFitOutbox.gs, MaxFitOutboxManual.gs;
 * используется MAXFIT_CONFIG.spreadsheetId из MaxFitCollector.gs).
 *
 * ПЛАНИРОВЩИК БЕЗ LLM, версия v1.2 — с РОТАЦИЕЙ (разнообразием).
 *
 * ЧТО НОВОГО В v1.2 (запрос пользователя 02.12: «тренировки не должны повторяться»):
 *  - Колесо сетки: 3 варианта раскладки групп по дням (A/B/C), неделя =
 *    weekIndex % 3 (weekIndex = недели с понедельника 2026-09-07). Пт всегда
 *    Full body (кондиция/колени/футбол), Пн–Ср циклят Ноги/Грудь/Спину.
 *  - Пулы упражнений: у каждого дня якоря (целе-критичные базовые, не ротируются)
 *    + ротирующиеся слоты (2–3 варианта на слот, выбор детерминированный по
 *    weekIndex) + кор/осанка из ротации. Упражнения и веса различаются по залу
 *    недели (офис Matrix/ZIVA vs дом VanderFit).
 *  - Новые/давно не делавшиеся упражнения: pick:true — в тексте «вес подбери
 *    (RPE 7–8), фактический — в отчёт»; вес зафиксируется из отчёта.
 *  - Исправление v1.1: разминка теперь печатается в тексте (в v1.1 терялась).
 *  - В шапке текста — метка «Ротация недели A/B/C», чтобы смену было видно.
 *
 * ОБНОВЛЕНИЕ С v1.1: заменить КОД этого файла целиком и сохранить; триггер
 * (воскресенье 19:00) пересоздавать НЕ нужно. Проверка: maxfitPlannerDryRun()
 * → в отчёте есть rotation.week_index и rotation.split.
 *
 * Как и в v1.1: воскресенье ~19:00 (триггер) — 1) закрывает прошедшую неделю
 * (статусы по отчётам msg_log, автопарс фактов, exercise_index, weekly_summary,
 * отчёт в outbox на 21:00); 2) планирует следующую неделю (5 текстов в outbox,
 * current_plan, week_plan, daily_log, state). Прогрессия якорей: +2,5 кг, если
 * упражнение было за последние 8 дней. НЕ отправляет сообщения в Telegram,
 * существующие строки outbox не трогает (только append). Идемпотентно.
 * Статус — лист _maxfit_planner_status.
 *
 * ФУНКЦИИ:
 *   installMaxFitPlanner()  — запустить ОДИН раз (создаёт воскресный триггер 19:00).
 *   removeMaxFitPlanner()   — снять триггер и отключить планировщик.
 *   maxfitPlannerDryRun()   — полный расчёт БЕЗ записи; якорь — ближайшее воскресенье.
 *   maxfitPlannerDryRunOn('2026-12-06') — dry-run с явным «виртуальным воскресеньем».
 *   maxfitPlannerWeekly()   — точка входа триггера (только в воскресенье).
 */
var MAXFIT_PLANNER = {
  version: 'planner-v1.2',
  statusSheet: '_maxfit_planner_status',
  weekEpoch: '2026-09-07',              // понедельник «недели A» (weekIndex 0)
  recentDays: 8,                        // окно «было недавно» для шага прогрессии
  progressKg: 2.5,                      // шаг механической прогрессии
  maxTextLength: 4096
};

// --- Колесо сетки (3 недели) ----------------------------------------------------
// Пт всегда Full body (кондиция/колени/футбол); Пн–Ср циклят Ноги/Грудь/Спину,
// Чт — день плеч+осанка+кор с ротируемым содержимым.
var MAXFIT_SPLITS = [
  ['Пн Ноги + ягодицы + колени', 'Вт Грудь + трицепс + кор',
    'Ср Спина + бицепс + осанка', 'Чт Плечи + осанка + кор',
    'Пт Full body + колени + кондиция'],
  ['Пн Спина + бицепс + осанка', 'Вт Ноги + ягодицы + колени',
    'Ср Грудь + трицепс + кор', 'Чт Плечи + осанка + кор',
    'Пт Full body + колени + кондиция'],
  ['Пн Грудь + трицепс + кор', 'Вт Спина + бицепс + осанка',
    'Ср Ноги + ягодицы + колени', 'Чт Плечи + осанка + кор',
    'Пт Full body + колени + кондиция']
];
var MAXFIT_SPLIT_NAMES = ['A', 'B', 'C'];

// --- Локации --------------------------------------------------------------------
var MAXFIT_LOC = {
  'офис': {
    label: 'офис (Matrix/ZIVA)',
    warmup: 'Разминка: дорожка 4 км/ч, уклон 15% 4 мин + мобилизация плеч, ТБС и голеностопа 2 мин',
    finish: 'Финиш: ходьба на дорожке 10 мин, уклон 10–15%',
    min: 50, minFri: 55
  },
  'дом': {
    label: 'дом (VanderFit)',
    warmup: 'Разминка: дорожка 5 мин + мобилизация плеч, ТБС и голеностопа 2 мин',
    finish: 'Финиш: ходьба на дорожке 10 мин, уклон 10%',
    min: 50, minFri: 55
  }
};

// --- Пулы упражнений ------------------------------------------------------------
// Формат упражнения: name, sets, reps, office|home (вес на снаряд; dumbbells:2 =
// «на гантель»), weightMode:'bodyweight', pick:true («вес подбери»),
// progressible (якорям: +2,5 кг при выполнении за последние 8 дней), idx (имя
// строки в exercise_index), note. nameHome — другое название для дома.
// Группа = { anchors: не ротируются; slots: [варианты по weekIndex]; core: ротация кор/осанки }.
// Якоря = целе-критичные базовые (цели: % жира / −5 кг / мужское здоровье /
// осанка-мобильность футбол / сухая масса): присед, румынская, hip thrust,
// жим гантелей лёжа, тяга верхнего блока нейтральной, face pull, копенгагенская.
var MAXFIT_POOLS = {
  'офис-дом-общие': null, // (ключ-заглушка не используется; пулы ниже по локациям)
  'офис': {
    'Ноги + ягодицы + колени': {
      anchors: [
        {name: 'Присед со штангой', sets: 4, reps: 8, office: 80, home: 80, progressible: true},
        {name: 'Румынская тяга со штангой', sets: 3, reps: '8–10', office: 70, home: 70, progressible: true},
        {name: 'Ягодичный мост / hip thrust', sets: 3, reps: 12, office: 37.5, home: 70}
      ],
      slots: [
        [
          {name: 'Разгибание ног в тренажёре', idx: 'Разгибание ног', sets: 3, reps: 12, office: 60, home: 45},
          {name: 'Жим ногами в тренажёре', sets: 3, reps: 12, office: 150, home: 150},
          {name: 'Гоблет-присед с паузой', sets: 3, reps: 12, office: 30, home: 28, note: 'как присед с гантелью у груди, пауза 2 сек'}
        ],
        [
          {name: 'Сведение бёдер в тренажёре', sets: 3, reps: 12, office: 45, home: 40},
          {name: 'Сгибание ног в тренажёре', idx: 'Сгибание ног', sets: 3, reps: 12, office: 47.5, home: 45, progressible: true},
          {name: 'Кабельная протяжка между ног (pull-through)', sets: 3, reps: 12, office: 30, home: 30}
        ],
        [
          {name: 'Обратные выпады с гантелями', idx: 'Выпады', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2, note: 'колено по оси стопы'},
          {name: 'Зашагивания на тумбу', idx: 'Зашагивания на тумбу', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2},
          {name: 'Боковые шаги с мини-резиной', sets: 3, reps: '12/сторона', weightMode: 'bodyweight', note: '+ низкий step-down с платформы 10 см по 10/нога'}
        ]
      ],
      core: [
        {name: 'Копенгагенская планка', sets: 2, reps: '20 сек/сторона', weightMode: 'bodyweight', note: 'таз и приводящие — мужское здоровье + футбол'}
      ]
    },
    'Грудь + трицепс + кор': {
      anchors: [
        {name: 'Жим гантелей лёжа, нейтральный хват', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: 10, office: 28, home: 28, dumbbells: 2, progressible: true},
        {name: 'Отжимания на брусьях', sets: 3, reps: 12, weightMode: 'bodyweight'}
      ],
      slots: [
        [
          {name: 'Жим Hammer Strength сидя (лёжа нет)', sets: 3, reps: 10, office: 32.5, home: 30},
          {name: 'Жим гантелей на наклонной', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: 10, office: 24, home: 24, dumbbells: 2},
          {name: 'Жим от груди в тренажёре, нейтральные рукояти', sets: 3, reps: 12, office: 45, home: 45}
        ],
        [
          {name: 'Сведение рук в «бабочке»', sets: 3, reps: 12, office: 60, home: 57.5},
          {name: 'Сведение рук в кроссовере снизу вверх', sets: 3, reps: 12, office: 12.5, home: 12.5, pick: true},
          {name: 'Отжимания от пола', sets: 3, reps: 15, weightMode: 'bodyweight', note: '+повторы к прошлой неделе'}
        ],
        [
          {name: 'Разгибание рук с канатом на верхнем блоке', sets: 3, reps: 12, office: 25, home: 25},
          {name: 'Разгибание одной руки на нижнем блоке поперёк корпуса, нейтральная кисть', sets: 3, reps: '12/рука', office: 14, home: 14},
          {name: 'Отжимания узким хватом', sets: 3, reps: 12, weightMode: 'bodyweight'}
        ]
      ],
      core: [
        {name: 'Dead bug с длинным рычагом', sets: 3, reps: '10/сторона', weightMode: 'bodyweight'},
        {name: 'Кабельный жим одной рукой в полуколене', sets: 3, reps: '10/сторона', office: 10, home: 10, note: 'анти-ротация'},
        {name: 'Подъём коленей в висе с подкручиванием таза', sets: 3, reps: 10, weightMode: 'bodyweight'}
      ]
    },
    'Спина + бицепс + осанка': {
      anchors: [
        {name: 'Тяга верхнего блока к груди, нейтральный хват', sets: 4, reps: 10, office: 50, home: 47.5, progressible: true},
        {name: 'Face pull с канатом', idx: 'Face pull', sets: 3, reps: 12, office: 42.5, home: 32}
      ],
      slots: [
        [
          {name: 'Тяга Hammer Strength с упором грудью', sets: 3, reps: 10, office: '27,5 кг/сторона', home: '25 кг/сторона'},
          {name: 'Тяга одной гантели с опорой рукой на скамью', sets: 3, reps: '10/рука', office: 24, home: 22},
          {name: 'Тяга нижнего блока сидя к поясу, нейтральный хват', sets: 3, reps: 10, office: 45, home: 45}
        ],
        [
          {name: 'Тяга верхнего блока узким нейтральным хватом', sets: 3, reps: 12, office: 45, home: 45},
          {name: 'Тяга верхнего блока одной рукой из полуколена к тазу, нейтральная рукоять', sets: 3, reps: '10/рука', office: 25, home: 25},
          {name: 'Тяга горизонтального блока нейтральным хватом', sets: 3, reps: 10, office: 54.5, home: 50, progressible: true}
        ],
        [
          {name: 'Сгибание EZ на скамье Скотта', idx: 'Бицепс EZ', sets: 3, reps: 10, office: 22.5, home: 25},
          {name: 'Молотковые сгибания гантелей', sets: 3, reps: 10, office: 14, home: 14, dumbbells: 2},
          {name: 'Сгибание рук на нижнем блоке с канатной рукоятью, нейтральный хват', sets: 3, reps: 12, office: 15, home: 15}
        ]
      ],
      core: [
        {name: 'Wall slide у стены', sets: 2, reps: 10, weightMode: 'bodyweight', note: 'предплечья до стены — цель по мобильности'},
        {name: 'Подъём рук лёжа грудью на наклонной скамье, короткая амплитуда', sets: 3, reps: 12, office: 2, home: 2},
        {name: 'Кабельный Y-подъём стоя', sets: 3, reps: 12, office: 3.75, home: 3.75, note: 'комфортная амплитуда'}
      ]
    },
    'Плечи + осанка + кор': {
      anchors: [],
      slots: [
        [
          {name: 'Жим гантелей сидя, нейтральный хват', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: '8–10', office: 22, home: 22, dumbbells: 2, progressible: true},
          {name: 'Жим лэндмайна из полуклена, поочерёдно', sets: 3, reps: '10/рука', office: 10, home: 10},
          {name: 'Подъём гантелей в плоскости лопатки (scaption), большие пальцы вверх', sets: 3, reps: 12, office: 5, home: 5, pick: true, note: 'прогрессируй по 1 кг'}
        ],
        [
          {name: 'Подъём гантелей в стороны', sets: 3, reps: 12, office: 10, home: 10, dumbbells: 2, note: 'можно суперсетом со следующим'},
          {name: 'Подъём руки в сторону на нижнем блоке', sets: 3, reps: '12/рука', office: 5, home: 5},
          {name: 'Тяга гантелей лёжа грудью на наклонной скамье к задней дельте', sets: 3, reps: 12, office: 8, home: 8, pick: true}
        ],
        [
          {name: 'Наружная ротация в кроссовере, локоть у корпуса', sets: 3, reps: '12/сторона', office: 14, home: 12},
          {name: 'Диагональный подъём кабеля снизу вверх из положения на одном колене', sets: 3, reps: '10/сторона', office: 7.5, home: 7.5},
          {name: 'Woodchop сверху вниз', sets: 3, reps: '10/сторона', office: 25, home: 22.5}
        ]
      ],
      core: [
        {name: 'Pallof press в кроссовере', idx: 'Pallof press', sets: 2, reps: '12/сторона', office: 17.5, home: 17.5},
        {name: 'Обратные скручивания', sets: 3, reps: 12, weightMode: 'bodyweight', note: 'подкрут таза — против гиперлордоза'},
        {name: 'Bird-dog с паузой в вытянутом положении', sets: 3, reps: '8/сторона', weightMode: 'bodyweight'}
      ]
    },
    'Full body + колени + кондиция': {
      anchors: [],
      slots: [
        [
          {name: 'Гоблет-присед с паузой', sets: 3, reps: 12, office: 30, home: 28},
          {name: 'Зашагивания на тумбу', idx: 'Зашагивания на тумбу', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2, progressible: true},
          {name: 'Подъём на носок одной ногой с гантелью', sets: 3, reps: '12/нога', office: 15, home: 15, note: 'голеностоп — под футбол'}
        ],
        [
          {name: 'Тяга верхнего блока широким нейтральным хватом', sets: 3, reps: 12, office: 47.5, home: 42.5},
          {name: 'Тяга одной гантели с опорой рукой на скамью', sets: 3, reps: '10/рука', office: 24, home: 22},
          {name: 'Переноска гантели одной рукой (suitcase carry)', sets: 4, reps: '30 м/рука', office: 16, home: 16, note: 'хват + кор'}
        ],
        [
          {name: 'Отжимания от пола', sets: 3, reps: 15, weightMode: 'bodyweight', note: '+повторы к прошлой неделе'},
          {name: 'Отжимания на брусьях', sets: 3, reps: 10, weightMode: 'bodyweight'},
          {name: 'Жим от груди в тренажёре, нейтральные рукояти', sets: 3, reps: 12, office: 45, home: 45}
        ],
        [
          {name: 'Планка / RKC', sets: 2, reps: '30 сек', weightMode: 'bodyweight'},
          {name: 'Фермерская прогулка с гантелями', sets: 4, reps: '30 м', office: 26, home: 26, note: 'в руку'},
          {name: 'Woodchop сверху вниз', sets: 3, reps: '10/сторона', office: 25, home: 22.5}
        ]
      ],
      core: [
        {name: 'Мобилизация голеностопа + запястья', sets: 1, reps: '3 мин', weightMode: 'bodyweight', note: 'футбол + ограничение по запястью'}
      ]
    }
  },
  'дом': {
    'Ноги + ягодицы + колени': {
      anchors: [
        {name: 'Присед со штангой', sets: 4, reps: 8, office: 80, home: 80, progressible: true},
        {name: 'Румынская тяга со штангой', sets: 3, reps: '8–10', office: 70, home: 70, progressible: true},
        {name: 'Ягодичный мост / hip thrust', sets: 3, reps: 12, office: 37.5, home: 70}
      ],
      slots: [
        [
          {name: 'Жим ногами в тренажёре', sets: 3, reps: 12, office: 150, home: 150},
          {name: 'Разгибание ног в тренажёре', idx: 'Разгибание ног', sets: 3, reps: 12, office: 60, home: 45},
          {name: 'Гоблет-присед с паузой', sets: 3, reps: 12, office: 30, home: 28, note: 'как присед с гантелью у груди, пауза 2 сек'}
        ],
        [
          {name: 'Сгибание ног в тренажёре', idx: 'Сгибание ног', sets: 3, reps: 12, office: 47.5, home: 45, progressible: true},
          {name: 'Кабельная протяжка между ног (pull-through)', sets: 3, reps: 12, office: 30, home: 30},
          {name: 'Сведение бёдер в тренажёре', sets: 3, reps: 12, office: 45, home: 40}
        ],
        [
          {name: 'Сплит-присед с гантелями', idx: 'Выпады', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2},
          {name: 'Зашагивания на тумбу', idx: 'Зашагивания на тумбу', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2},
          {name: 'Боковые шаги с мини-резиной', sets: 3, reps: '12/сторона', weightMode: 'bodyweight', note: '+ низкий step-down с платформы 10 см по 10/нога'}
        ]
      ],
      core: [
        {name: 'Копенгагенская планка', sets: 2, reps: '20 сек/сторона', weightMode: 'bodyweight', note: 'таз и приводящие — мужское здоровье + футбол'}
      ]
    },
    'Грудь + трицепс + кор': {
      anchors: [
        {name: 'Жим гантелей лёжа, нейтральный хват', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: 10, office: 28, home: 28, dumbbells: 2, progressible: true},
        {name: 'Отжимания на брусьях', sets: 3, reps: 12, weightMode: 'bodyweight'}
      ],
      slots: [
        [
          {name: 'Жим Hammer Strength сидя (лёжа нет)', sets: 3, reps: 10, office: 32.5, home: 30},
          {name: 'Жим гантелей на наклонной', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: 10, office: 24, home: 24, dumbbells: 2},
          {name: 'Жим от груди в тренажёре, нейтральные рукояти', sets: 3, reps: 12, office: 45, home: 45}
        ],
        [
          {name: 'Сведение рук в «бабочке» Life Fitness', sets: 3, reps: 12, office: 60, home: 57.5},
          {name: 'Сведение рук в кроссовере снизу вверх', sets: 3, reps: 12, office: 12.5, home: 12.5, pick: true},
          {name: 'Отжимания от пола', sets: 3, reps: 15, weightMode: 'bodyweight', note: '+повторы к прошлой неделе'}
        ],
        [
          {name: 'Разгибание рук с канатом на верхнем блоке', sets: 3, reps: 12, office: 25, home: 25},
          {name: 'Разгибание одной руки на нижнем блоке поперёк корпуса, нейтральная кисть', sets: 3, reps: '12/рука', office: 14, home: 14},
          {name: 'Отжимания узким хватом', sets: 3, reps: 12, weightMode: 'bodyweight'}
        ]
      ],
      core: [
        {name: 'Dead bug с длинным рычагом', sets: 3, reps: '10/сторона', weightMode: 'bodyweight'},
        {name: 'Кабельный жим одной рукой в полуколене', sets: 3, reps: '10/сторона', office: 10, home: 10, note: 'анти-ротация'},
        {name: 'Подъём коленей в висе с подкручиванием таза', sets: 3, reps: 10, weightMode: 'bodyweight'}
      ]
    },
    'Спина + бицепс + осанка': {
      anchors: [
        {name: 'Тяга верхнего блока к груди, нейтральный хват', sets: 4, reps: 10, office: 50, home: 47.5, progressible: true},
        {name: 'Face pull с канатом', idx: 'Face pull', sets: 3, reps: 12, office: 42.5, home: 32}
      ],
      slots: [
        [
          {name: 'Тяга Hammer Strength с упором грудью', sets: 3, reps: 10, office: '27,5 кг/сторона', home: '25 кг/сторона'},
          {name: 'Тяга одной гантели с опорой рукой на скамью', sets: 3, reps: '10/рука', office: 24, home: 22},
          {name: 'Тяга нижнего блока сидя к поясу, нейтральный хват', sets: 3, reps: 10, office: 45, home: 45}
        ],
        [
          {name: 'Тяга верхнего блока узким нейтральным хватом', sets: 3, reps: 12, office: 45, home: 45},
          {name: 'Тяга верхнего блока одной рукой из полуколена к тазу, нейтральная рукоять', sets: 3, reps: '10/рука', office: 25, home: 25},
          {name: 'Тяга горизонтального блока нейтральным хватом', sets: 3, reps: 10, office: 54.5, home: 50, progressible: true}
        ],
        [
          {name: 'Молотковые сгибания гантелей', sets: 3, reps: 10, office: 14, home: 14, dumbbells: 2},
          {name: 'Сгибание EZ на скамье Скотта', idx: 'Бицепс EZ', sets: 3, reps: 10, office: 22.5, home: 25},
          {name: 'Сгибание рук на нижнем блоке с канатной рукоятью, нейтральный хват', sets: 3, reps: 12, office: 15, home: 15}
        ]
      ],
      core: [
        {name: 'Wall slide у стены', sets: 2, reps: 10, weightMode: 'bodyweight', note: 'предплечья до стены — цель по мобильности'},
        {name: 'Подъём рук лёжа грудью на наклонной скамье, короткая амплитуда', sets: 3, reps: 12, office: 2, home: 2},
        {name: 'Кабельный Y-подъём стоя', sets: 3, reps: 12, office: 3.75, home: 3.75, note: 'комфортная амплитуда'}
      ]
    },
    'Плечи + осанка + кор': {
      anchors: [],
      slots: [
        [
          {name: 'Жим гантелей сидя, нейтральный хват', idx: 'Жим гантелей лёжа/наклон', sets: 3, reps: '8–10', office: 22, home: 22, dumbbells: 2, progressible: true},
          {name: 'Жим лэндмайна из полуклена, поочерёдно', sets: 3, reps: '10/рука', office: 10, home: 10},
          {name: 'Подъём гантелей в плоскости лопатки (scaption), большие пальцы вверх', sets: 3, reps: 12, office: 5, home: 5, pick: true, note: 'прогрессируй по 1 кг'}
        ],
        [
          {name: 'Подъём гантелей в стороны', sets: 3, reps: 12, office: 10, home: 10, dumbbells: 2, note: 'можно суперсетом со следующим'},
          {name: 'Подъём руки в сторону на нижнем блоке', sets: 3, reps: '12/рука', office: 5, home: 5},
          {name: 'Тяга гантелей лёжа грудью на наклонной скамье к задней дельте', sets: 3, reps: 12, office: 8, home: 8, pick: true}
        ],
        [
          {name: 'Наружная ротация в кроссовере, локоть у корпуса', sets: 3, reps: '12/сторона', office: 14, home: 12},
          {name: 'Диагональный подъём кабеля снизу вверх из положения на одном колене', sets: 3, reps: '10/сторона', office: 7.5, home: 7.5},
          {name: 'Woodchop сверху вниз', sets: 3, reps: '10/сторона', office: 25, home: 22.5}
        ]
      ],
      core: [
        {name: 'Pallof press в кроссовере', idx: 'Pallof press', sets: 2, reps: '12/сторона', office: 17.5, home: 17.5},
        {name: 'Обратные скручивания', sets: 3, reps: 12, weightMode: 'bodyweight', note: 'подкрут таза — против гиперлордоза'},
        {name: 'Bird-dog с паузой в вытянутом положении', sets: 3, reps: '8/сторона', weightMode: 'bodyweight'}
      ]
    },
    'Full body + колени + кондиция': {
      anchors: [],
      slots: [
        [
          {name: 'Зашагивания на тумбу', idx: 'Зашагивания на тумбу', sets: 3, reps: '10/нога', office: 14, home: 12, dumbbells: 2, progressible: true},
          {name: 'Гоблет-присед с паузой', sets: 3, reps: 12, office: 30, home: 28},
          {name: 'Подъём на носок одной ногой с гантелью', sets: 3, reps: '12/нога', office: 15, home: 15, note: 'голеностоп — под футбол'}
        ],
        [
          {name: 'Тяга верхнего блока широким нейтральным хватом', sets: 3, reps: 12, office: 47.5, home: 42.5},
          {name: 'Переноска гантели одной рукой (suitcase carry)', sets: 4, reps: '30 м/рука', office: 16, home: 16, note: 'хват + кор'},
          {name: 'Тяга одной гантели с опорой рукой на скамью', sets: 3, reps: '10/рука', office: 24, home: 22}
        ],
        [
          {name: 'Отжимания от пола', sets: 3, reps: 15, weightMode: 'bodyweight', note: '+повторы к прошлой неделе'},
          {name: 'Отжимания на брусьях', sets: 3, reps: 10, weightMode: 'bodyweight'},
          {name: 'Жим от груди в тренажёре, нейтральные рукояти', sets: 3, reps: 12, office: 45, home: 45}
        ],
        [
          {name: 'Фермерская прогулка с гантелями', sets: 4, reps: '30 м', office: 26, home: 26, note: 'в руку'},
          {name: 'Планка / RKC', sets: 2, reps: '30 сек', weightMode: 'bodyweight'},
          {name: 'Woodchop сверху вниз', sets: 3, reps: '10/сторона', office: 25, home: 22.5}
        ]
      ],
      core: [
        {name: 'Мобилизация голеностопа + запястья', sets: 1, reps: '3 мин', weightMode: 'bodyweight', note: 'футбол + ограничение по запястью'}
      ]
    }
  }
};

// --- Установка / снятие ---------------------------------------------------------
function installMaxFitPlanner() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return {state: 'INSTALLER_BUSY_NOT_RUN'};
  var report = {tool: MAXFIT_PLANNER.version, state: 'NOT_STARTED'};
  try {
    var properties = PropertiesService.getScriptProperties();
    var triggers = ScriptApp.getProjectTriggers().filter(function (t) {
      return t.getHandlerFunction() === 'maxfitPlannerWeekly';
    });
    if (triggers.length > 1) throw new Error('MULTIPLE_PLANNER_TRIGGERS_REVIEW_REQUIRED');
    properties.setProperty('MAXFIT_PLANNER_ENABLED', 'true');
    if (!triggers.length) {
      ScriptApp.newTrigger('maxfitPlannerWeekly')
        .timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(19).create();
      report.trigger_created = true;
    } else {
      report.trigger_created = false;
      report.trigger_note = 'уже существовал';
    }
    report.state = 'PLANNER_INSTALLED';
    maxfitPlannerStatusWrite_({state: 'INSTALL_CHECK_NO_RUN',
      checked_at_utc: new Date().toISOString(), note: 'installMaxFitPlanner выполнен'});
  } catch (error) {
    report.state = 'INSTALL_FAILED';
    report.error = String(error && error.message || error);
  } finally {
    lock.releaseLock();
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function removeMaxFitPlanner() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'maxfitPlannerWeekly') {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  PropertiesService.getScriptProperties().setProperty('MAXFIT_PLANNER_ENABLED', 'false');
  maxfitPlannerStatusWrite_({state: 'PLANNER_REMOVED',
    checked_at_utc: new Date().toISOString()});
  var report = {state: 'PLANNER_REMOVED', triggers_removed: removed};
  console.log(JSON.stringify(report, null, 2));
  return report;
}

// --- Точки входа ----------------------------------------------------------------
function maxfitPlannerWeekly() {
  return maxfitPlannerRun_(false, null);
}

// Полный расчёт БЕЗ записи. Якорь — ближайшее воскресенье, поэтому результат
// показывает ровно то, что будет записано в ближайший воскресный запуск.
function maxfitPlannerDryRun() {
  return maxfitPlannerRun_(true, null);
}

// Dry-run с явным «виртуальным воскресеньем» (ISO yyyy-mm-dd).
function maxfitPlannerDryRunOn(iso) {
  return maxfitPlannerRun_(true, String(iso));
}

function maxfitPlannerRun_(dryRun, virtualToday) {
  var properties = PropertiesService.getScriptProperties();
  if (properties.getProperty('MAXFIT_PLANNER_ENABLED') !== 'true' && !dryRun) {
    return {state: 'PLANNER_DISABLED'};
  }
  var now = new Date();
  var realToday = Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd');
  var dow = new Date(realToday + 'T12:00:00Z').getUTCDay();
  if (!dryRun && dow !== 0) {
    return {state: 'NOT_SUNDAY_ABORTED', today: realToday};
  }
  var todayIso = virtualToday || (dryRun ? maxfitPlannerNextSunday_(realToday) : realToday);
  var report = {tool: MAXFIT_PLANNER.version, state: 'NOT_STARTED', dry_run: dryRun,
    real_today: realToday, today: todayIso, warnings: [], facts_parsed: 0,
    messages_processed: 0, workouts_planned: 0, skipped_existing_jobs: 0};
  var lock = LockService.getScriptLock();
  if (!dryRun && !lock.tryLock(2000)) {
    report.state = 'PLANNER_BUSY_NOT_RUN';
    return report;
  }
  try {
    var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
    var sheets = {
      state: spreadsheet.getSheetByName('state'),
      currentPlan: spreadsheet.getSheetByName('current_plan'),
      weekPlan: spreadsheet.getSheetByName('week_plan'),
      weeklySummary: spreadsheet.getSheetByName('weekly_summary'),
      msgLog: spreadsheet.getSheetByName('msg_log'),
      outbox: spreadsheet.getSheetByName('telegram_outbox'),
      exerciseIndex: spreadsheet.getSheetByName('exercise_index'),
      dailyLog: spreadsheet.getSheetByName('daily_log'),
      workouts: spreadsheet.getSheetByName('workouts'),
      credits: spreadsheet.getSheetByName('credits_log')
    };
    var data = maxfitPlannerRead_(sheets, todayIso);
    var mondayClosed = maxfitIsoAdd_(todayIso, -6);
    var mondayNext = maxfitIsoAdd_(todayIso, 1);
    report.monday_closed = mondayClosed;
    report.monday_next = mondayNext;

    // Следующая неделя: локация + вариант колеса (нужно и для отчёта, и для плана).
    var nextRaw = data.stateMap['next_week_gym'] ||
      data.stateMap['current_gym_week'] || 'офис';
    var nextLocation = nextRaw.indexOf('дом') === 0 ? 'дом' : 'офис';
    var locationLabel = MAXFIT_LOC[nextLocation].label;
    var weekIndex = maxfitPlannerWeekIndex_(mondayNext);
    var splitIdx = ((weekIndex % MAXFIT_SPLITS.length) + MAXFIT_SPLITS.length) % MAXFIT_SPLITS.length;
    var groups = MAXFIT_SPLITS[splitIdx];
    data.weekIndex = weekIndex;
    report.next_week_location = nextLocation;
    report.rotation = {week_index: weekIndex, split: MAXFIT_SPLIT_NAMES[splitIdx],
      note: 'колесо 3 недель: сетка Пн–Ср циклится, упражнения — из пулов по залу'};
    var preview = maxfitPlannerPreview_(mondayNext, locationLabel, groups);

    // Фаза 1: закрыть прошедшую неделю (если ещё не закрыта).
    if (data.summaryWeekStarts.indexOf(mondayClosed) === -1) {
      maxfitPlannerCloseWeek_(sheets, data, mondayClosed, todayIso, report, dryRun, preview);
    } else {
      report.close_week = 'SKIPPED_ALREADY_SUMMARIZED';
    }
    if (typeof report.closed_done !== 'number') {
      report.closed_done = data.summaryDone.length ?
        data.summaryDone[data.summaryDone.length - 1] : 0;
    }

    // Фаза 2: план на следующую неделю (если current_plan ещё не перезаписан).
    if (data.currentPlanWeekStart !== mondayNext) {
      maxfitPlannerPlanWeek_(sheets, data, mondayNext, todayIso, report, dryRun,
        nextLocation, locationLabel, weekIndex, groups);
    } else {
      report.plan_week = 'SKIPPED_ALREADY_PLANNED';
    }
    report.state = report.warnings.length ? 'PLANNER_DONE_WITH_WARNINGS' : 'PLANNER_OK';
    if (!dryRun) {
      maxfitPlannerStatusWrite_(report);
      maxfitPlannerAppendRow_(sheets.credits,
        [[maxfitPlannerStampMsk_(now), 'apps_script_weekly_plan', '0']]);
    }
  } catch (error) {
    report.state = 'PLANNER_STOPPED_WITH_ERROR';
    report.error = String(error && error.message || error);
    if (!dryRun) maxfitPlannerStatusWrite_(report);
  } finally {
    if (!dryRun) lock.releaseLock();
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

// --- Чтение ---------------------------------------------------------------------
// ВАЖНО: getValues() возвращает Date-объекты для ячеек, которые Sheets распарсил
// как даты/время. Всё приводим к строкам (ISO для дат, dd.MM.yyyy HH:mm для msg_log),
// иначе сравнения с '2026-11-23' молча не срабатывают.
function maxfitPlannerIso_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Moscow', 'yyyy-MM-dd');
  return String(v || '').trim();
}

function maxfitPlannerMsgStamp_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Moscow', 'dd.MM.yyyy HH:mm');
  return String(v || '').trim();
}

function maxfitPlannerRead_(sheets, todayIso) {
  var read = function (sheet) {
    return sheet.getLastRow() > 0 ? sheet.getDataRange().getValues() : [];
  };
  var data = {todayIso: todayIso,
    exerciseIndex: read(sheets.exerciseIndex),
    stateRows: read(sheets.state)};
  data.stateMap = {};
  data.stateRows.slice(1).forEach(function (r) {
    if (r[0]) data.stateMap[String(r[0]).trim()] = String(r[1]).trim();
  });
  var ws = read(sheets.weeklySummary);
  data.summaryWeekStarts = [];
  data.summaryDone = [];
  ws.slice(1).forEach(function (r) {
    var wk = maxfitPlannerIso_(r[0]);
    if (wk) {
      data.summaryWeekStarts.push(wk);
      data.summaryDone.push(parseFloat(String(r[2]).replace(',', '.')) || 0);
    }
  });
  var cp = read(sheets.currentPlan);
  data.currentPlanRows = cp.slice(1).map(function (r) {
    return {week: maxfitPlannerIso_(r[0]), day: maxfitPlannerIso_(r[1]),
      wd: String(r[2] || '').trim(), group: String(r[3] || '').trim(),
      status: String(r[4] || '').trim()};
  });
  data.currentPlanWeekStart = data.currentPlanRows.length ?
    data.currentPlanRows[0].week : '';
  var wp = read(sheets.weekPlan);
  data.weekPlanRows = wp.slice(1).map(function (r) {
    return {week: maxfitPlannerIso_(r[0]), day: maxfitPlannerIso_(r[1]),
      wd: String(r[2] || '').trim(), group: String(r[3] || '').trim(),
      status: String(r[4] || '').trim()};
  });
  data.weekPlanDates = {};
  data.weekPlanRows.forEach(function (r) { if (r.week) data.weekPlanDates[r.week] = true; });
  data.msgLogRows = read(sheets.msgLog).slice(1).map(function (r, i) {
    return {row: i + 2, stamp: maxfitPlannerMsgStamp_(r[0]),
      text: String(r[2] || ''), processed: String(r[4] || '').trim()};
  });
  data.outboxKeys = {};
  read(sheets.outbox).slice(1).forEach(function (r) {
    if (r[0]) data.outboxKeys[String(r[0]).trim()] = String(r[5] || '').trim();
  });
  data.exerciseMap = {};
  data.exerciseIndex.slice(1).forEach(function (r, i) {
    var name = String(r[0] || '').trim();
    if (name && /^[A-Za-zА-Яа-яЁё]/.test(name)) {
      data.exerciseMap[maxfitPlannerNorm_(name)] = {
        row: i + 2, canonical: name,
        lastWeight: parseFloat(String(r[3]).replace(',', '.')) || null,
        lastDate: maxfitPlannerIso_(r[4]), banned: String(r[7] || '')
      };
    }
  });
  data.dailyLogDates = {};
  read(sheets.dailyLog).slice(1).forEach(function (r) {
    var d = maxfitPlannerIso_(r[0]);
    if (d) data.dailyLogDates[d] = true;
  });
  return data;
}

// --- Фаза 1: закрыть неделю -----------------------------------------------------
function maxfitPlannerCloseWeek_(sheets, data, mondayClosed, todayIso, report, dryRun, preview) {
  var weekDays = {};
  data.weekPlanRows.forEach(function (r) {
    if (r.week === mondayClosed && maxfitPlannerIsPlannedDay_(r.wd)) {
      weekDays[r.day] = {weekday: r.wd, group: r.group};
    }
  });
  if (!Object.keys(weekDays).length) {
    // Архив мог не вестись — берём дни из current_plan (все Пн–Пт, независимо от статуса).
    data.currentPlanRows.forEach(function (r) {
      if (r.week === mondayClosed && maxfitPlannerIsPlannedDay_(r.wd)) {
        weekDays[r.day] = {weekday: r.wd, group: r.group};
      }
    });
  }
  if (!Object.keys(weekDays).length) {
    throw new Error('NO_PLAN_ROWS_FOR_WEEK_' + mondayClosed);
  }
  var location = data.stateMap['current_gym_week'] || 'офис';
  var gymShort = location.indexOf('дом') === 0 ? 'дом' : 'офис';

  // Отчёты из msg_log: после 12:00 — отчёт за тот же день, до 12:00 — за предыдущий.
  var factRows = [];
  var statuses = {};   // dayIso -> 'done' | 'no_data'
  var parsedBy = 'apps-script:' + todayIso;
  data.msgLogRows.forEach(function (m) {
    if (m.processed !== '') return;   // уже обработано коллектором/агентом
    var mm = m.stamp.match(/^(\d{2})\.(\d{2})\.(\d{4}) (\d{1,2}):(\d{2})$/);
    if (!mm) return;
    var msgIso = mm[3] + '-' + mm[2] + '-' + mm[1];
    var dayIso = maxfitIsoAdd_(msgIso, Number(mm[4]) < 12 ? -1 : 0);
    if (!weekDays[dayIso]) return;    // не день тренировки этой недели
    var facts = maxfitPlannerParseFacts_(m.text);
    if (facts.length) {
      statuses[dayIso] = 'done';
      facts.forEach(function (f) {
        factRows.push([dayIso, gymShort, weekDays[dayIso].group, f.name,
          f.sets === '' ? '' : Number(f.sets),
          f.reps === '' ? '' : Number(f.reps),
          f.kg === '' ? '' : Number(f.kg),
          '', 'автопарс из отчёта (проверить)']);
      });
      maxfitPlannerMarkProcessed_(sheets.msgLog, m.row, parsedBy, dryRun);
      report.messages_processed++;
    } else if (/сделал/i.test(m.text)) {
      statuses[dayIso] = 'done';
      maxfitPlannerMarkProcessed_(sheets.msgLog, m.row, parsedBy + '-short', dryRun);
      report.messages_processed++;
      report.warnings.push('отчёт ' + dayIso + ' без распознаваемых весов — факт-строки не записаны');
    }
    // Опросы, вес, свободный чат остаются необработанными — разберёт агент при ревью.
  });
  Object.keys(weekDays).forEach(function (dayIso) {
    if (!statuses[dayIso] && dayIso < todayIso) statuses[dayIso] = 'no_data';
  });

  var planned = Object.keys(weekDays).length;
  var done = 0;
  Object.keys(statuses).forEach(function (d) {
    if (statuses[d] === 'done') done++;
  });
  var adherence = planned ? Math.round(100 * done / planned) + '%' : '0%';
  // top_progress считаем ДО обновления exercise_index (иначе «было» = «стало»).
  var topProgress = maxfitPlannerTopProgress_(data, factRows);
  var noReportDays = Object.keys(statuses).filter(function (d) {
    return statuses[d] === 'no_data';
  }).length;
  var topIssue = noReportDays ? noReportDays + ' дн. без отчёта (сон/вес — при ревью)' : '—';

  if (factRows.length && !dryRun) {
    // Числовые колонки E,F,G (сеты/повторы/вес) — числами; дата и текст — как текст.
    maxfitPlannerAppendRow_(sheets.workouts, factRows, [5, 6, 7]);
    maxfitPlannerUpdateExerciseIndex_(sheets, data, factRows, todayIso);
  }
  report.facts_parsed = factRows.length;
  var doneDays = Object.keys(statuses).filter(function (d) {
    return statuses[d] === 'done';
  }).sort();
  if (doneDays.length) report.last_done_day = doneDays[doneDays.length - 1];
  report.closed_done = done;

  var summaryRow = [mondayClosed, String(planned), String(done), adherence,
    topProgress, topIssue, ''];
  if (!dryRun) maxfitPlannerAppendRow_(sheets.weeklySummary, [summaryRow]);
  report.summary_written = mondayClosed;

  var summaryMsg = 'MaxFit\nНедельный отчёт ' + maxfitPlannerRuRange_(mondayClosed, 6) +
    ': ' + done + '/' + planned + ' (' + adherence + ')\n' +
    'Прогресс: ' + topProgress + '\nПроблема: ' + topIssue + '\n\n' + preview +
    '\n\nСтатусы/факты — предварительные; сон, вес и замены разберу при ревью. Поправить план — просто напиши.';
  if (summaryMsg.length > MAXFIT_PLANNER.maxTextLength) {
    summaryMsg = summaryMsg.slice(0, MAXFIT_PLANNER.maxTextLength - 1);
    report.warnings.push('текст weekly_summary обрезан');
  }
  maxfitPlannerQueue_(sheets, data, {
    jobKey: 'weekly-summary:' + mondayClosed, kind: 'weekly_summary',
    scheduled: todayIso + 'T21:00:00+03:00', workoutDate: '', text: summaryMsg
  }, report, dryRun);

  // Архив недели — только если для этой недели ещё нет строк в week_plan
  // (иначе при повторных прогонах задвоится).
  if (!data.weekPlanDates[mondayClosed] && !dryRun) {
    var archiveRows = Object.keys(weekDays).sort().map(function (dayIso) {
      return [mondayClosed, dayIso, weekDays[dayIso].weekday, weekDays[dayIso].group,
        statuses[dayIso] || 'no_data', 'закрыто планировщиком ' + todayIso];
    });
    maxfitPlannerAppendRow_(sheets.weekPlan, archiveRows);
  }
  report.closed_days = Object.keys(statuses).length;
}

// --- Фаза 2: план на следующую неделю -------------------------------------------
function maxfitPlannerPlanWeek_(sheets, data, mondayNext, todayIso, report, dryRun,
    nextLocation, locationLabel, weekIndex, groups) {
  var locCfg = MAXFIT_LOC[nextLocation];
  if (!locCfg) throw new Error('NO_LOCATION_' + nextLocation);
  var wd = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'];
  var planRows = [], archiveRows = [], dailyRows = [];
  for (var i = 0; i < 5; i++) {
    var dayIso = maxfitIsoAdd_(mondayNext, i);
    var group = groups[i].slice(3).trim();
    planRows.push([mondayNext, dayIso, wd[i], group, 'planned',
      'автогенерация ' + MAXFIT_PLANNER.version + ' (ротация ' +
      MAXFIT_SPLIT_NAMES[weekIndex % MAXFIT_SPLITS.length] + ') ' + todayIso +
      '; правки — по запросу агента']);
    archiveRows.push([mondayNext, dayIso, wd[i], group, 'planned',
      'план ' + MAXFIT_PLANNER.version + ', ротация ' + MAXFIT_SPLIT_NAMES[weekIndex % MAXFIT_SPLITS.length]]);
    if (!data.dailyLogDates[dayIso]) {
      dailyRows.push([dayIso, locationLabel, '', '', '', '', group, '', '', '',
        'программа ' + MAXFIT_PLANNER.version]);
    }
    var items = maxfitPlannerAssemble_(nextLocation, group, weekIndex, i);
    var minutes = i === 4 ? locCfg.minFri : locCfg.min;
    var text = maxfitPlannerBuildText_(group, dayIso, locCfg, minutes, items, data, report);
    maxfitPlannerQueue_(sheets, data, {
      jobKey: 'workout:' + dayIso, kind: 'workout',
      scheduled: dayIso + 'T09:00:00+03:00', workoutDate: dayIso, text: text
    }, report, dryRun);
    report.workouts_planned++;
  }
  if (!dryRun) {
    maxfitPlannerRewriteCurrentPlan_(sheets.currentPlan, planRows);
    if (!data.weekPlanDates[mondayNext] && archiveRows.length) {
      maxfitPlannerAppendRow_(sheets.weekPlan, archiveRows);
    }
    if (dailyRows.length) maxfitPlannerAppendRow_(sheets.dailyLog, dailyRows);
    var updates = {
      current_gym_week: locationLabel,
      next_week_gym: nextLocation === 'дом' ? MAXFIT_LOC['офис'].label : MAXFIT_LOC['дом'].label,
      planned_days_next_week: '5',
      last_plan_version: MAXFIT_PLANNER.version + '-' + todayIso,
      goals_snapshot_date: todayIso
    };
    if (report.last_done_day && (!data.stateMap['last_workout_date'] ||
        report.last_done_day > data.stateMap['last_workout_date'])) {
      updates.last_workout_date = report.last_done_day;
    }
    maxfitPlannerSetState_(sheets.state, data, updates);
    // adherence_4w_avg: последние 4 недельных итога (включая только что закрытый).
    var doneSeries;
    if (report.close_week === 'SKIPPED_ALREADY_SUMMARIZED') {
      doneSeries = data.summaryDone.slice(-4);
    } else {
      doneSeries = data.summaryDone.slice(-3).concat([report.closed_done || 0]);
    }
    if (doneSeries.length) {
      var avg = doneSeries.reduce(function (a, b) { return a + b; }, 0) / doneSeries.length;
      maxfitPlannerSetState_(sheets.state, data,
        {adherence_4w_avg: String(Math.round(avg * 10) / 10)});
    }
  }
}

// --- Сборка дня из пулов --------------------------------------------------------
// Якоря + по одному варианту из каждого слота (детерминированно по weekIndex,
// сдвиг dayIdx+slotIdx разводит дни) + кор/осанка из ротации.
function maxfitPlannerAssemble_(location, groupKey, weekIndex, dayIdx) {
  var pool = MAXFIT_POOLS[location] && MAXFIT_POOLS[location][groupKey];
  if (!pool) throw new Error('NO_POOL_' + location + ':' + groupKey);
  var items = (pool.anchors || []).slice();
  (pool.slots || []).forEach(function (opts, s) {
    if (opts && opts.length) {
      items.push(opts[((weekIndex + dayIdx + s) % opts.length + opts.length) % opts.length]);
    }
  });
  var cores = pool.core || [];
  if (cores.length) items.push(cores[weekIndex % cores.length]);
  return items;
}

// --- Текст тренировки -----------------------------------------------------------
function maxfitPlannerBuildText_(group, dayIso, locCfg, minutes, items, data, report) {
  var locKey = locCfg.label.indexOf('дом') === 0 ? 'home' : 'office';
  var splitName = MAXFIT_SPLIT_NAMES[data.weekIndex % MAXFIT_SPLITS.length];
  var lines = ['MaxFit',
    maxfitPlannerRuDay_(dayIso) + ' — ' + group,
    locCfg.label + ' (~' + minutes + ' мин)',
    'Приоритет: % жира → −5 кг → мужское здоровье / осанка / мобильность для футбола → сухая масса.',
    'Ротация недели ' + splitName + ': сетка и часть упражнений меняются по колесу 3 недель.', ''];
  // Пункт 1 — разминка (в v1.1 терялась, исправлено).
  lines.push('1. ' + locCfg.warmup);
  lines.push('   7 мин');
  items.forEach(function (it, idx) {
    var displayName = (locKey === 'home' && it.nameHome) ? it.nameHome : it.name;
    var note = it.note ? ' (' + it.note + ')' : '';
    lines.push((idx + 2) + '. ' + displayName + note);
    if (it.weightMode === 'bodyweight') {
      lines.push('   ' + it.sets + ' × ' + it.reps + '; вес тела');
      return;
    }
    if (it.pick) {
      lines.push('   ' + it.sets + ' × ' + it.reps + '; вес подбери (RPE 7–8), фактический — в отчёт');
      return;
    }
    var base = it[locKey];
    var info = maxfitPlannerIndexInfo_(data, it.idx || it.name);
    var extra = '';
    var weight = base;
    // «(было …)» показываем ТОЛЬКО при шаге прогрессии вверх: в exercise_index
    // веса офиса и дома смешаны, сравнение на ровном месте вводит в заблуждение.
    if (it.progressible && typeof base === 'number' && info &&
        maxfitPlannerRecent_(data, info)) {
      weight = base + MAXFIT_PLANNER.progressKg;
      if (info.lastDate) {
        extra = ' (было ' + (typeof info.lastWeight === 'number' ?
          maxfitPlannerFmtKg_(info.lastWeight) : '—') + ' ' +
          maxfitPlannerRuDate_(info.lastDate) + ') — шаг вверх';
      } else {
        extra = ' — шаг вверх';
      }
    }
    if (typeof weight === 'number') {
      lines.push('   ' + it.sets + ' × ' + it.reps + '; ' + maxfitPlannerFmtKg_(weight) +
        ' кг' + (it.dumbbells ? ' ×' + it.dumbbells : '') + extra);
    } else {
      // строка-вес вида «27,5 кг/сторона» — выводим как есть
      lines.push('   ' + it.sets + ' × ' + it.reps + '; ' + weight + extra);
    }
  });
  lines.push('', locCfg.finish, 'Отдых 3–4 мин. Отчёт: номера + тяжело/легко + замены.');
  var text = lines.join('\n');
  if (text.length > MAXFIT_PLANNER.maxTextLength) {
    report.warnings.push('текст ' + dayIso + ' длиннее 4096 — обрезан');
    text = text.slice(0, MAXFIT_PLANNER.maxTextLength - 1);
  }
  return text;
}

// --- Помощники ------------------------------------------------------------------
function maxfitPlannerWeekIndex_(mondayIso) {
  var a = new Date(MAXFIT_PLANNER.weekEpoch + 'T12:00:00Z');
  var b = new Date(mondayIso + 'T12:00:00Z');
  return Math.round((b - a) / (7 * 24 * 60 * 60 * 1000));
}

function maxfitPlannerNorm_(s) {
  return String(s).toLowerCase().replace(/ё/g, 'е')
    .replace(/[«»(),.;:–—]/g, ' ').replace(/\s+/g, ' ').trim();
}

function maxfitPlannerIndexInfo_(data, name) {
  return data.exerciseMap[maxfitPlannerNorm_(name)] || null;
}

// Поиск для названий из отчётов пользователя: точное совпадение, иначе по первым
// трём словам (берём запись с самой свежей датой).
function maxfitPlannerIndexInfoLoose_(data, name) {
  var key = maxfitPlannerNorm_(name);
  var hit = data.exerciseMap[key];
  if (hit) return hit;
  var prefix = key.split(' ').slice(0, 3).join(' ');
  if (prefix.length < 6) return null;
  Object.keys(data.exerciseMap).forEach(function (k) {
    if (k.indexOf(prefix) === 0) {
      var cand = data.exerciseMap[k];
      if (!hit || (cand.lastDate || '') > (hit.lastDate || '')) hit = cand;
    }
  });
  return hit || null;
}

function maxfitPlannerRecent_(data, info) {
  if (!info || !info.lastDate || !data.todayIso) return false;
  return info.lastDate >= maxfitIsoAdd_(data.todayIso, -MAXFIT_PLANNER.recentDays);
}

function maxfitPlannerFmtKg_(v) {
  if (typeof v === 'number') return String(Math.round(v * 10) / 10).replace('.', ',');
  return String(v);
}

function maxfitPlannerRuDate_(iso) {
  var p = String(iso).split('-');
  return p.length === 3 ? p[2] + '.' + p[1] : '';
}

function maxfitPlannerRuDay_(iso) {
  var names = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var d = new Date(iso + 'T12:00:00Z');
  var p = iso.split('-');
  return names[d.getUTCDay()] + ' ' + p[2] + '.' + p[1] + '.' + p[0];
}

function maxfitPlannerRuRange_(mondayIso, days) {
  var p = mondayIso.split('-');
  var pe = maxfitIsoAdd_(mondayIso, days).split('-');
  return p[2] + '.' + p[1] + '–' + pe[2] + '.' + pe[1];
}

function maxfitIsoAdd_(iso, n) {
  var d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return Utilities.formatDate(d, 'Europe/Moscow', 'yyyy-MM-dd');
}

function maxfitPlannerNextSunday_(todayIso) {
  var d = new Date(todayIso + 'T12:00:00Z');
  return maxfitIsoAdd_(todayIso, (7 - d.getUTCDay()) % 7);
}

function maxfitPlannerStampMsk_(now) {
  return Utilities.formatDate(now, 'Europe/Moscow', 'dd.MM.yyyy HH:mm');
}

function maxfitPlannerIsPlannedDay_(wd) {
  return wd === 'Пн' || wd === 'Вт' || wd === 'Ср' || wd === 'Чт' || wd === 'Пт';
}

function maxfitPlannerPreview_(mondayNext, locationLabel, groups) {
  var wd = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'];
  var lines = groups.map(function (g, i) {
    return '• ' + wd[i] + ' — ' + g.slice(3).trim();
  });
  return 'План на ' + maxfitPlannerRuRange_(mondayNext, 4) + ' (' + locationLabel + '):\n' +
    lines.join('\n');
}

// Среди всех «N x M» в строке берём последнюю пару, похожую на сеты×повторы
// (сеты ≤ 10, повторы ≤ 50): в отчётах вида «Жим гантелей 28×2: 3 х 10»
// первая пара — это вес на гантель, а не сеты.
function maxfitPlannerPickSetsReps_(rest) {
  var re = /(\d+)\s*[x×х]\s*(\d+)/gi;
  var cands = [];
  var mm;
  while ((mm = re.exec(rest)) !== null) cands.push(mm);
  if (!cands.length) return null;
  for (var i = cands.length - 1; i >= 0; i--) {
    if (Number(cands[i][1]) <= 10 && Number(cands[i][2]) <= 50) return cands[i];
  }
  return cands[cands.length - 1];
}

// Парс фактов из отчёта: строки вида «2. Жим гантелей 28: 3 x 10; 28 кг».
// Возвращает [{name, sets, reps, kg}] — только уверенные совпадения.
function maxfitPlannerParseFacts_(text) {
  var facts = [];
  String(text).split(/\r?\n/).forEach(function (line) {
    var m = line.match(/^\s*(\d{1,2})\.\s*(.+)$/);
    if (!m) return;
    var rest = m[2];
    var setsReps = maxfitPlannerPickSetsReps_(rest);
    var kg = rest.match(/(\d+(?:[.,]\d+)?)\s*кг/i);
    if (!setsReps && !kg) return;
    var name = rest.split(/(\d+\s*[x×х]\s*\d+)|(\d+(?:[.,]\d+)?)\s*кг/i)[0];
    name = name.replace(/[;:,.\s–—]+$/, '').trim();
    if (name.length < 3) return;
    facts.push({
      name: name,
      sets: setsReps ? setsReps[1] : '',
      reps: setsReps ? setsReps[2] : '',
      kg: kg ? kg[1].replace(',', '.') : ''
    });
  });
  return facts;
}

function maxfitPlannerMarkProcessed_(sheet, rowNumber, marker, dryRun) {
  if (dryRun) return;
  sheet.getRange('E' + rowNumber).setValue(marker);
}

function maxfitPlannerUpdateExerciseIndex_(sheets, data, factRows, todayIso) {
  var sheet = sheets.exerciseIndex;
  factRows.forEach(function (f) {
    var info = maxfitPlannerIndexInfoLoose_(data, f[3]);
    var kg = parseFloat(String(f[6]).replace(',', '.'));
    var kgVal = isFinite(kg) && kg > 0 ? kg : null;
    if (info) {
      if (kgVal !== null) sheet.getRange('D' + info.row).setValue(kgVal);
      sheet.getRange('E' + info.row).setValue(f[0]);
      sheet.getRange('C' + info.row).setValue(Number(data.exerciseIndex[info.row - 2][2] || 0) + 1);
    } else {
      // Новое упражнение: banned_reason оставляем пустым, пометка — в needs_review.
      maxfitPlannerAppendRow_(sheet,
        [[f[3], '', '1', kgVal === null ? '' : kgVal, f[0], '', '', '',
          'новое из отчёта (проверить)']], [4]);
    }
  });
}

function maxfitPlannerTopProgress_(data, factRows) {
  // Лучший прогресс недели: максимальный прирост против предыдущего веса в index.
  var best = null;
  factRows.forEach(function (f) {
    var kg = parseFloat(String(f[6]).replace(',', '.'));
    if (!isFinite(kg) || kg <= 0) return;
    var info = maxfitPlannerIndexInfoLoose_(data, f[3]);
    var prev = info && typeof info.lastWeight === 'number' ? info.lastWeight : null;
    if (prev !== null && kg > prev) {
      if (!best || kg - prev > best.diff) {
        best = {name: f[3], kg: kg, prev: prev, diff: kg - prev};
      }
    }
  });
  if (best) {
    return maxfitPlannerFmtKg_(best.kg) + ' кг в «' + best.name + '» (было ' +
      maxfitPlannerFmtKg_(best.prev) + ')';
  }
  var heavy = null;
  factRows.forEach(function (f) {
    var kg = parseFloat(String(f[6]).replace(',', '.'));
    if (isFinite(kg) && (!heavy || kg > heavy.kg)) heavy = {name: f[3], kg: kg};
  });
  return heavy ? 'тяжелейший подход: ' + heavy.name + ' ' +
    maxfitPlannerFmtKg_(heavy.kg) + ' кг' : '—';
}

// --- Запись ---------------------------------------------------------------------
function maxfitPlannerQueue_(sheets, data, job, report, dryRun) {
  if (data.outboxKeys[job.jobKey]) {
    report.skipped_existing_jobs++;
    report.warnings.push('job_key уже существует, пропущен: ' + job.jobKey);
    return;
  }
  if (job.kind === 'workout') {
    if (job.workoutDate !== job.scheduled.slice(0, 10) ||
        job.scheduled.slice(11, 19) !== '09:00:00') {
      throw new Error('WORKOUT_VALIDATION_' + job.jobKey);
    }
  }
  if (dryRun) {
    report.queued_preview = report.queued_preview || [];
    report.queued_preview.push({job_key: job.jobKey, chars: job.text.length,
      head: job.text.split('\n').slice(0, 3).join(' | ')});
    return;
  }
  var row = [job.jobKey, job.kind, job.scheduled, job.workoutDate, job.text,
    'pending', '', '', '', '', '', ''];
  maxfitPlannerAppendRow_(sheets.outbox, [row]);
  data.outboxKeys[job.jobKey] = 'pending';
}

// Append: по умолчанию вся строка как ТЕКСТ (иначе Sheets конвертирует ISO-даты
// в Date и ломает сравнения). numericCols — 1-номера колонок, которые остаются
// числовыми (например сеты/повторы/вес в workouts).
function maxfitPlannerAppendRow_(sheet, rows, numericCols) {
  var first = sheet.getLastRow() + 1;
  var width = rows[0].length;
  var range = sheet.getRange(first, 1, rows.length, width);
  range.setNumberFormat('@');
  (numericCols || []).forEach(function (c) {
    sheet.getRange(first, c, rows.length, 1).setNumberFormat('General');
  });
  range.setValues(rows);
}

function maxfitPlannerRewriteCurrentPlan_(sheet, planRows) {
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, 6).clearContent();
  var range = sheet.getRange(2, 1, planRows.length, 6);
  range.setNumberFormat('@');
  range.setValues(planRows);
}

function maxfitPlannerSetState_(sheet, data, updates) {
  var map = {};
  data.stateRows.slice(1).forEach(function (r, i) {
    if (r[0]) map[String(r[0]).trim()] = i + 2;
  });
  Object.keys(updates).forEach(function (key) {
    if (map[key]) {
      sheet.getRange('B' + map[key]).setValue(String(updates[key]));
    } else {
      maxfitPlannerAppendRow_(sheet, [[key, String(updates[key])]]);
    }
    data.stateMap[key] = String(updates[key]);
  });
}

function maxfitPlannerStatusWrite_(report) {
  var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
  var sheet = spreadsheet.getSheetByName(MAXFIT_PLANNER.statusSheet);
  if (!sheet) sheet = spreadsheet.insertSheet(MAXFIT_PLANNER.statusSheet);
  var rot = report.rotation || {};
  var values = [
    ['key', 'value'],
    ['planner_version', MAXFIT_PLANNER.version],
    ['state', report.state],
    ['checked_at_utc', report.checked_at_utc || new Date().toISOString()],
    ['today', report.today || ''],
    ['closed_week', report.monday_closed || ''],
    ['planned_week', report.monday_next || ''],
    ['next_week_location', report.next_week_location || ''],
    ['rotation_week_index', rot.week_index !== undefined ? String(rot.week_index) : ''],
    ['rotation_split', rot.split || ''],
    ['messages_processed', String(report.messages_processed || 0)],
    ['facts_parsed', String(report.facts_parsed || 0)],
    ['workouts_planned', String(report.workouts_planned || 0)],
    ['skipped_existing_jobs', String(report.skipped_existing_jobs || 0)],
    ['warnings', (report.warnings || []).join(' | ')]
  ];
  sheet.getRange(1, 1, values.length, 2).setValues(values);
}
