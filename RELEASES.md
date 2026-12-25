# RELEASES - пресс-релизы версий MaxFit

> **Для агентов пользователей коробок**: этот файл лежит в корне
> репозитория - это семантический слой, из него коробки черпают информацию
> об обновлениях и сюда же ходят за новыми версиями. В самой коробке
> релизной информации нет. При обнаружении новой версии (version.json →
> check_url) найдите запись версии ниже, проанализируйте её применительно
> к версии пользователя и перескажите ему своими словами - не переводите
> один в один. Формат записи: «Кратко» - суть для пользователя, «⚠ Ручные
> операции» - что пользователь делает руками ДО обновления (если ничего -
> пишется «нет»), «Служебная информация» - какие файлы менялись (для агента).
> Обновление - только по команде пользователя.
> Записи двуязычные: у каждой версии блок «RU.» и блок «EN.» (записи
> старше 3.16 - только RU). Язык пересказа = язык пользователя:
> русский → блок «RU.», любой другой → блок «EN.».

## [3.19] - 2026-12-26 (вечер)

**RU.**

**Кратко:** две правки по просьбе владельца. Первая: блок «Как
готовить» в развороте блюда переехал после списка покупок - порядок
теперь «Состав → 🛒 Что купить → 👩‍🍳 Как готовить»: сначала видишь
продукты и отмечаешь покупки, потом готовишь по шагам. Вторая: модные
инстаграм-рецепты - каждый день. Раньше правило было «минимум 2 в
неделю»; теперь минимум ОДНО модное блюдо КАЖДЫЙ день, завтрак из
пула - минимум через день (3-4 раза в неделю), максимум 2 модных
блюда в день. Пул recipe_ideas аналитик трендов теперь пополняет не
«1-2 рецепта за цикл», а до запаса на неделю (7+ дней, половина -
завтраки); если пул иссяк - вечерний цикл ставит обычное
разнообразное блюдо и пишет об этом в дневном отчёте.

**Что нового:**
- Фронт (maxfit-miniapp.html v3.25): порядок блоков в развороте блюда.
- Протокол (SKILL.md 4a): ежедневное правило модных рецептов.
- Аналитик трендов (references/trends-analyst.md): квота пополнения
  пула «на неделю вперёд»; STRUCTURE.md, README рус/eng синхронизированы.
- Живой пул владельца пополнен до 12 рецептов (5 завтраков, 3 обеда,
  3 ужина + использованная кесадилья).

**⚠ Ручные операции:** одна, и только если фронт не на GitHub Pages -
замените index.html файлом appsscript/maxfit-miniapp.html (кэш Pages
до 10 минут). Сервер менять НЕ нужно (v3.24 из коробки 3.18 подходит);
кнопка «Обновить» в Telegram или повторное открытие подтянут новый
фронт.

**Служебная информация (агенту):** изменены maxfit-box/SKILL.md (4a),
maxfit-box/references/trends-analyst.md,
maxfit-box/sheet-templates/STRUCTURE.md, maxfit-box/README.md,
maxfit-box/README_eng.md, maxfit-box/appsscript/maxfit-miniapp.html
(v3.25), maxfit-box/CHANGELOG.md, maxfit-box/version.json (3.19),
maxfit-box/maxfit-box.zip. Данные не менялись, миграция не нужна.
Вечернему циклу: при сборке меню D+2 сверяться с used_dates пула;
модное блюдо помечать в тексте «⭐ новое от аналитика» необязательно -
пользователь и так видит название.

**EN.**

**In short:** two owner-requested changes. First: the "How to cook"
block in the dish card moved after the shopping list - the order is
now "Ingredients → 🛒 What to buy → 👩‍🍳 How to cook": you see the
food, tick off purchases, then cook by steps. Second: trendy Instagram
recipes - every day. The rule used to be "at least 2 a week"; now at
least ONE trendy dish EVERY day, a pool breakfast at least every other
day (3-4 times a week), up to 2 trendy dishes a day. The trends
analyst now refills the recipe_ideas pool to a week's stock (7+ days,
half breakfasts) instead of "1-2 recipes per cycle"; if the pool runs
dry, the evening cycle uses a regular varied dish and mentions it in
the daily report.

**What's new:**
- Front (maxfit-miniapp.html v3.25): block order in the dish card.
- Protocol (SKILL.md 4a): the daily trendy-recipe rule.
- Trends analyst (references/trends-analyst.md): refill quota "a week
  ahead"; STRUCTURE.md, README ru/en synced.
- The owner's live pool refilled to 12 recipes (5 breakfasts, 3
  lunches, 3 dinners + the used quesadilla).

**Manual operations:** one, and only if your front end is NOT on
GitHub Pages - replace index.html with appsscript/maxfit-miniapp.html
(Pages cache up to 10 minutes). The server does NOT need changing
(v3.24 from box 3.18 is fine); the "Refresh" button in Telegram or
reopening the app pulls the new front end.

**Service info:** changed maxfit-box/SKILL.md (4a),
maxfit-box/references/trends-analyst.md,
maxfit-box/sheet-templates/STRUCTURE.md, maxfit-box/README.md,
maxfit-box/README_eng.md, maxfit-box/appsscript/maxfit-miniapp.html
(v3.25), maxfit-box/CHANGELOG.md, maxfit-box/version.json (3.19),
maxfit-box/maxfit-box.zip. No data changes, no migration. Evening
cycle: check used_dates when building the D+2 menu.

## [3.18] - 2026-12-26

**RU.**

**Кратко:** у каждого блюда в Питании теперь есть пошаговый рецепт.
Раньше разворот показывал состав («омлет из 3 яиц, шпинат») и ккал, но
не отвечал на главный вопрос - что ДЕЛАТЬ с продуктами. Теперь в
развороте блюда блок «Как готовить»: 3-6 нумерованных шагов с
конкретикой (температура, время, огонь). Порядок: состав → рецепт →
чек-лист покупок. Рецепты пишет вечерний цикл агента вместе с меню -
вам ничего включать не нужно. Бонус: README коробки приглажен
(«Конструктор питания», «Магазин» - правки владельца) и то же на
английском.

**Что нового:**
- meal_plan: колонка H `recipe` - пошаговый рецепт каждого блюда.
- Протокол (SKILL.md 4a): рецепт обязателен для каждого блюда, 3-6
  шагов, техника - дефолтная (духовка/плита/микроволновка).
- Сервер (maxfit-miniapp.gs v3.24): mealPlan отдаётся с 8 колонками.
- Фронт (maxfit-miniapp.html v3.24): блок «Как готовить» с нумерацией
  в кружках; свой номер строки («1. ») срезается; старый сервер
  (7 колонок) - блока нет, ошибок нет.

**⚠ Ручные операции:** ДВЕ, обе обязательны для работы рецептов.
1. Замените код Apps Script файлом из коробки (appsscript/maxfit-miniapp.gs)
   → Сохранить → Управление развертываниями → Изменить → Новая версия →
   Развернуть (URL /exec не меняется). Без этого сервер не отдаст
   колонку H. 2. Если фронт у вас на GitHub Pages - замените index.html
   файлом appsscript/maxfit-miniapp.html (кэш Pages до 10 минут); если
   фронт в Apps Script - замените HTML-файл проекта тем же файлом.
   Логика и данные не менялись, миграция не нужна. Можно остаться на
   3.17 - просто рецептов не будет видно.

**Служебная информация (агенту):** изменены maxfit-box/SKILL.md (4a),
maxfit-box/sheet-templates/STRUCTURE.md (meal_plan H),
maxfit-box/appsscript/maxfit-miniapp.gs (v3.24: 8 колонок),
maxfit-box/appsscript/maxfit-miniapp.html (v3.24: блок рецепта),
maxfit-box/README.md, maxfit-box/README_eng.md, maxfit-box/CHANGELOG.md,
maxfit-box/version.json (3.18), maxfit-box/maxfit-box.zip. При
обновлении сервера: НОВОЕ развертывание Apps Script обязательно
(правка кода ≠ обновление /exec); лист meal_plan у существующих
инсталляций расширять не нужно - getRange читает H и на 7-колоночной
сетке пустым, но для записи агенту следует расширить сетку до 8
(Формат → столбцы, или движок сам при первой записи).

**EN.**

**In short:** every dish in Nutrition now has a step-by-step recipe.
The dish card used to show ingredients ("3-egg omelet, spinach") and
calories but never answered the real question - what to DO with the
food. Now the expanded dish has a "How to cook" block: 3-6 numbered
steps with specifics (temperature, time, heat). Order: ingredients →
recipe → shopping checklist. The evening agent cycle writes the
recipes along with the menu - you enable nothing. Bonus: the kit README
was smoothed over («Nutrition constructor», «Store» - owner's edits)
and the same in English.

**What's new:**
- meal_plan: column H `recipe` - a step-by-step recipe per dish.
- Protocol (SKILL.md 4a): the recipe is mandatory for every dish, 3-6
  steps, default appliances (oven/stove/microwave).
- Server (maxfit-miniapp.gs v3.24): mealPlan is served with 8 columns.
- Front (maxfit-miniapp.html v3.24): a "How to cook" block with
  circled step numbers; a step's own «1. » prefix is stripped; the old
  server (7 columns) - no block, no errors.

**Manual operations:** TWO, both required for recipes to work.
1. Replace the Apps Script code with the kit file
   (appsscript/maxfit-miniapp.gs) → Save → Manage deployments → Edit →
   New version → Deploy (the /exec URL does not change). Without this
   the server will not serve column H. 2. If your front end is on
   GitHub Pages - replace index.html with appsscript/maxfit-miniapp.html
   (Pages cache up to 10 minutes); if the front end is in Apps Script -
   replace the project's HTML file with the same file. Logic and data
   unchanged, no migration. Staying on 3.17 is fine - you just will
   not see recipes.

**Service info:** changed maxfit-box/SKILL.md (4a),
maxfit-box/sheet-templates/STRUCTURE.md (meal_plan H),
maxfit-box/appsscript/maxfit-miniapp.gs (v3.24: 8 columns),
maxfit-box/appsscript/maxfit-miniapp.html (v3.24: recipe block),
maxfit-box/README.md, maxfit-box/README_eng.md, maxfit-box/CHANGELOG.md,
maxfit-box/version.json (3.18), maxfit-box/maxfit-box.zip. When
updating the server: a NEW Apps Script deployment is mandatory (editing
code ≠ updating /exec); no need to widen the meal_plan sheet for
reading - but the agent should extend the grid to 8 columns before its
first write (Format → columns, or the engine does it on first write).

## [3.17] - 2026-12-25

**RU.**

**Кратко:** README по умолчанию теперь на русском: README.md - русский,
README_eng.md - английский, и в корне репозитория, и внутри коробки
(README_rus.md удалён, чтобы не путаться в трёх файлах). Пресс-релизы
(этот файл) двуязычные: у каждой версии блок «RU.» и блок «EN.»; агент
пересказывает релиз на языке пользователя - любой не русский →
английский. About репозиториев: сначала русский, разделитель « | »,
затем английский.

**Что нового:**
- Корневой репо: README.md = русский, README_eng.md = английский.
- Коробка: добавлен README_eng.md - полный перевод README.md; оба
  файла в дереве SKILL.md.
- RELEASES.md: формат «RU./EN.»; EN-блоки добавлены для 3.16 и 3.17.
- version.json: заметка агенту про выбор языка пересказа.
- About maxfit и maxfit-app: русский + « | » + английский.

**⚠ Ручные операции:** нет. Обновление необязательно (документация и
заметки агенту); логика и данные не менялись.

**Служебная информация (агенту):** изменены README.md, README_eng.md
(новый), README_rus.md (удалён), maxfit-box/README_eng.md (новый),
maxfit-box/SKILL.md (дерево + правило языка), maxfit-box/version.json
(3.17), RELEASES.md, CHANGELOG.md, zip. Движок, коллектор, отправитель,
сервер, фронт - не тронуты; миграции нет.

**EN.**

**In short:** the README is Russian by default now: README.md is the
Russian one, README_eng.md is the English one - both at the repo root
and inside the kit (README_rus.md was removed to avoid juggling three
files). Press releases (this file) are bilingual: every version has an
«RU.» block and an «EN.» block; the agent retells a release in the
user's language - anything that is not Russian → English. Repo About
texts: Russian first, then a « | » separator, then English.

**What's new:**
- Root repo: README.md = Russian, README_eng.md = English.
- Kit: README_eng.md added - a full translation of README.md; both
  files are in the SKILL.md tree.
- RELEASES.md: the «RU./EN.» format; EN blocks added for 3.16 and 3.17.
- version.json: a note for agents about the retelling language.
- About of maxfit and maxfit-app: Russian + « | » + English.

**Manual operations:** none. The update is optional (docs and agent
notes); logic and data untouched.

**Service info:** changed README.md, README_eng.md (new), README_rus.md
(removed), maxfit-box/README_eng.md (new), maxfit-box/SKILL.md (tree +
language rule), maxfit-box/version.json (3.17), RELEASES.md,
CHANGELOG.md, zip. Engine, collector, sender, server, front - untouched;
no migration.

## [3.16] - 2026-12-25

**Кратко:** коробка заговорила по-человечески - навсегда. Всё, что вы
видите (сообщения бота, планы, отчёты, подписи в Mini App), теперь
пишется по одному своду: правила хули (первая строка - суть,
разговорное «ты», конкретика, без канцелярита и нейрослопа) плюс
human-scope (начинать с того, где что-то меняется; точные детали;
без разжёванной морали в конце; числа только из таблицы). Свод вшит
в протокол агента (references/style.md) и действует по умолчанию -
вам ничего включать не нужно. Типографика: во всех файлах коробки и
на экранах Mini App длинные тире заменены на короткий дефис. Фронт
v3.23 - только типографика, логика не менялась. Из протокола убран
дубль шага 4a: план питания описывался дважды («на завтра» и «на
послезавтра») - остался единственный, горизонт D+2.

**Что нового:**
- references/style.md: раздел «Качество текста» - правила хули +
  human-scope + запрет длинных тире; охват - все тексты пользователю.
- SKILL.md: прямая проводка «все тексты по style.md», шаг 4a без дубля.
- Фронт v3.23: дефис вместо длинных тире в строках экрана.
- Все файлы коробки: тот же дефис (1759 замен, контроль - ноль).

**Исправлено:** дубль шага 4a в SKILL.md (противоречивые горизонты
питания «завтра» и «послезавтра»).

**⚠ Ручные операции:** если фронт у вас на GitHub Pages - замените
index.html файлом из коробки (appsscript/maxfit-miniapp.html) и
при желании обновите cache-buster в ссылке бота на ?v=323 (не
обязательно: Pages и так отдаёт свежий файл). Если фронт в Apps
Script - замените HTML-файл проекта. Логика и данные не менялись,
миграция не нужна. Обновление необязательно: можно остаться на 3.15.

**Служебная информация (агенту):** изменены references/style.md
(раздел качества), SKILL.md (проводка стиля, слит дубль 4a),
все .md/.py/.gs/.json/.html (дефис вместо длинных тире),
appsscript/maxfit-miniapp.html (фронт v3.23), version.json (3.16),
CHANGELOG.md, maxfit-box.zip. Движок, коллектор, отправитель, сервер
.gs - без изменений логики (только типографика в комментариях);
миграция данных не нужна.

**EN.**

**In short:** the kit now speaks like a human - for good. Everything you
see (bot messages, plans, reports, Mini App captions) is written per one
rulebook: the «khuli» rules (first line = the point, conversational
«you», concrete details, no officialese or AI slop) plus human-scope
(start where something changes; exact details; no chewed-up morals at
the end; numbers only from the sheet). The rulebook is wired into the
agent protocol (references/style.md) and is on by default - you enable
nothing. Typography: all long dashes in kit files and Mini App screens
are replaced with a plain hyphen. Front v3.23 is typography only, no
logic changes. A duplicate step 4a was removed from the protocol: the
meal plan was described twice («for tomorrow» and «for the day after
tomorrow») - only the D+2 horizon remains.

**What's new:**
- references/style.md: a «Text quality» section - khuli rules +
  human-scope + long dashes banned; covers all user-facing text.
- SKILL.md: a direct «all text per style.md» wiring; step 4a
  deduplicated.
- Front v3.23: hyphens instead of long dashes in on-screen strings.
- All kit files: the same hyphen (1759 replacements, zero left).

**Fixed:** duplicate step 4a in SKILL.md (contradictory meal horizons).

**Manual operations:** if your front end is on GitHub Pages - replace
index.html with the file from the kit (appsscript/maxfit-miniapp.html)
and optionally update the cache-buster in the bot link to ?v=323 (not
required: Pages serves the fresh file anyway). If your front end is in
Apps Script - replace the project's HTML file. Logic and data unchanged,
no migration. The update is optional: staying on 3.15 is fine.

**Service info:** see the RU block above - the same file list applies.

## [3.15] - 2026-12-25

**Кратко:** Mini App в коробке догнал живую систему - v3.22. Теперь он
здоровается тремя строками («Привет!» - «Я Макс, твой персональный
фитнес-тренер.» - «Загружаю дневник…»), а дни питания в «Дневнике»
перестали обводиться полосой: сколько съедено от нормы - столько залито
зелёным, буквы на зелёном белые, дальше серые. Меню пишется на
послезавтра: день на покупки. Два блюда в неделю приходят из «модного»
пула аналитика - кесадильи, боулы, авокадо-тосты под вашу цель,
завтраки в приоритете; по субботам аналитик ищет и рецепты, не только
методы. Настройка: агент представляется и первым делом спрашивает, как
вам удобнее - по каждому экрану или списком шагов, и не переходит
дальше без вашего «готово». Плюс раздел про сбой: если агент потерялся,
вы переносите коробку, config и два журнала - и он продолжит с того же
места, потому что всё значимое живёт в Google-книге, а не в чате.
Магазин доставки - только ВкусВилл (упоминания Самоката и Яндекс.Лавки
убраны). README репозитория переписан: основной файл теперь на
английском, русский - вторым (README_rus.md).

**Что нового:**
- Фронт v3.22 + сервер .gs v3.2 (фото профиля, оценки блюд, фикс:
  имена упражнений теперь доезжают до Дневника).
- Движок: режим gather_trends, запись трендов и рецептов, пул рецептов
  в вечернем контексте - повторы не пишутся.
- Листы: recipe_ideas (пул рецептов, даты использования), meal_plan
  с оценками блюд.
- Онбординг: уровень новичок/средний/продвинутый первым вопросом,
  представление агента, шаг не завершён - перехода нет.
- Восстановление после сбоя: протокол переноса и возобновления
  (SKILL.md, README).
- README: английский основной + README_rus.md; тексты без казёнщины.

**Исправлено:** сервер читал журнал тренировок с тремя колонками - имена
упражнений не доезжали до Дневника, и он выглядел «всё красным»; фронт
v3.12 не знал про чек-лист покупок и экран «Атлет».

**⚠ Ручные операции:** если Mini App у вас уже работает на коробочной
версии младше 3.14 - сначала сделайте ручные шаги из записи 3.14 (заменить
код сервера в Apps Script), затем обновите фронт: файл из коробки
`appsscript/maxfit-miniapp.html` целиком в ваш репозиторий фронта как
`index.html` (GitHub Pages) или в HTML-файл проекта Apps Script, и
откройте Mini App заново (смахнуть и открыть). Если фронт у вас на
GitHub Pages - просто замените index.html. Новые установки: всё ставится
сразу, ручных шагов нет.

**Служебная информация (агенту):** изменены appsscript/maxfit-miniapp.html
(фронт v3.22), appsscript/maxfit-miniapp.gs (v3.2), engine/maxfit_engine.py
(gather_trends + рецептные write-ключи), SKILL.md (онбординг, D+2, рецепты,
восстановление, только ВкусВилл), MaxFitSetup.md (уровень компетенции,
представление), README.md (английский, очеловенный), README_rus.md
(русский), references/trends-analyst.md (рецепты),
sheet-templates/STRUCTURE.md (recipe_ideas, meal_plan), version.json
(3.15), CHANGELOG.md. Конфиг пользователя и коллектор/отправитель не
менялись - миграция данных не нужна; лист recipe_ideas создаётся движком
при первом рецепте.

## [3.14] - 2026-12-22 (вечер)

**Кратко:** прогресс тренировки теперь виден отовсюду, а не только на вашем
устройстве: упражнения, которые агент зафиксировал по отчётам, горят зелёным
в «Сегодня». «Финиш» переехал в общий список и считается в кольце прогресса.
Календарь показывает всё одним списком - без отдельного блока «Сделано».
Вместо «Прогресс» - «Дневник» с заливкой дня пропорционально сделанным
упражнениям. Вместо «Ещё» - «Атлет»: ваше фото из Telegram, вес, рост,
талия, возраст и цели в одном месте; профиль больше не «затупливает» при
сохранении.

**Что нового:**
- Факты агента подкрашивают упражнения дня - прогресс переживает чистый
  кэш и новое устройство; 💬 открывает комментарий из отчёта.
- Квадрат активности в Дневнике заливается зелёным по доле выполненного
  (полностью - весь квадрат).
- Атлет: аватар (фото из Telegram, мужская/женская фигурка), параметры
  с предзаполнением, кнопка сохранения отвечает сразу.
- История питания: «сегодня · Завтрак. Овсянка 150 г» - один разделитель.

**Исправлено:** сброс прогресса при открытии после отчёта; поля профиля
были пустыми при повторном открытии; кнопка «Сохранить» не показывала,
что нажалась.

**⚠ Ручные операции:** нет, если фронт уже 3.12+. Если нет - сначала
выполните ручные операции из 3.12 (заменить .gs в Apps Script), затем
обновляйтесь до 3.14 сразу.

**Служебная информация (агенту):** изменён только appsscript/maxfit-miniapp.html
(фронт, v3.14). Сервер .gs не менялся. RELEASES.md переехал из maxfit-box/ в
корень репозитория - сверяйтесь с version.json → releases_url.

## [3.13] - 2026-12-22

**Кратко:** Mini App стал нагляднее - прогресс тренировки больше не
сбрасывается после отправки отчёта, выполненные упражнения в Календаре
подсвечены зелёным (вопросиков больше нет), комментарии к упражнениям
прячутся за значок 💬 (нажми - откроется менюшка), иконка «Сегодня»
изменена с штангиста на 💪, в питании разделитель стал точкой.

**Что нового:**
- Отчёт из «Сегодня» не обнуляет отметки - видно, где вы находитесь.
- Календарь: факт = «сделано» по умолчанию (агент фиксирует только
  выполненное); зелёная подсветка выполненных, красная - «не выполнил».
- 💬 у упражнения - комментарий из вашего отчёта; тап открывает менюшку.

**Исправлено:** сброс прогресса после отчёта; оставшиеся «?» в раскрытом
дне; «30.12.1899» в истории питания; задвоение приёмов пищи.

**⚠ Ручные операции:** нет - если вы уже на 3.12. Если нет: сначала
выполните ручные операции из 3.12 (обновить .gs в Apps Script), затем
обновляйтесь.

**Служебная информация (агенту):** изменён только appsscript/maxfit-miniapp.html
(фронт, v3.13). Сервер .gs не менялся. Обновление бесшовное: замена html
целиком, перезапуск Telegram-клиента (кэш WebView ~10 мин).

## [3.12] - 2026-12-22

**Кратко:** план питания в Mini App (меню на сегодня/завтра, чек-лист
покупок «что купить к завтрашнему дню», «суп на неделю», архив питания);
починены «вопросики» в календаре и дубли еды.

**Что нового:**
- Вкладка «Питание»: «Меню · сегодня» и «Меню · завтра» (завтрак/обед/ужин
  под вашу цель), чек-лист продуктов с отметками, суп на неделе, архив
  внизу.
- Вечерний цикл агента пишет план на завтра в лист meal_plan.

**Исправлено:** «?» в календаре (факты из Telegram-отчётов теперь мапятся
на назначенные упражнения); задвоение приёмов пищи (двойной тап больше не
плодит записи); «30.12.1899» в истории (время отображается как «12:30»).

**⚠ Ручные операции:** ДА - заменить код `MaxFitMiniApp.gs` в Apps Script
на файл из коробки (appsscript/maxfit-miniapp.gs) целиком: без этого
чек-лист покупок не сохраняется, дедуп еды и время «12:30» не заработают.
Затем в Apps Script ничего запускать не нужно.

**Служебная информация (агенту):** изменены appsscript/maxfit-miniapp.html
(фронт v3.12), appsscript/maxfit-miniapp.gs (cell_-фикс, дедуп writeMeal_,
readAll_ mealPlan, writeMealCheck_, installer +meal_plan). В книге
пользователя агент должен создать лист meal_plan (date, meal, text,
products, checked) при первом вечернем цикле.

## [3.11] - 2026-12-21

**Кратко:** маркеры «🆉 новое» в тренировках, бейдж на карточке Mini App,
блок аналитики трендов в недельном отчёте.

**⚠ Ручные операции:** нет (если фронт уже v3.10+).

**Служебная информация (агенту):** см. CHANGELOG 3.10-3.10.1.
