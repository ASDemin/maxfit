/**
 * MaxFitMiniApp.gs v3 — сервер Telegram Mini App (коробка v3.5).
 *
 * ЧТО НОВОГО В v3 (против v2):
 * - First-run PIN: installMaxFitMiniApp генерирует стартовый PIN (4 цифры) и
 *   кладёт сообщение с ним в telegram_outbox — бот пришлёт его в Telegram;
 *   владелец копирует и при первом запуске мини-аппа меняет на свой PIN
 *   (4 цифры). PIN больше нигде показывать не нужно.
 * - Вход через привязку: fn='auth' со стартовым PIN; если PIN ещё стартовый
 *   (state miniapp_pin_stage = initial), API требует смену — возвращает
 *   MUST_CHANGE_PIN; set-pin сохраняет новый PIN в Script Properties и
 *   переводит stage в custom. Анализатор запускается один раз — после смены.
 * - API питания: fn=read возвращает food_log (история питания, kcal/белок),
 *   таргеты дня (kcal/белок) из state, fn=write kind=meal добавляет запись
 *   (агент вечером распознаёт фото и уточнит оценки — Mini App не считает
 *   ккал сам и не выдумывает).
 * - state.miniapp_api_url: адрес деплоя /exec — чтобы клиент с GitHub Pages
 *   нашёл API без правки кода (fn='cfg' по GET, без PIN).
 *
 * УСТАНОВКА (вариант Б, без Google-плашки, ~7 минут):
 * 1. Apps Script: MaxFitMiniApp.gs ← этот код; HTML-файл
 *    «MaxFitMiniAppIndex» ← maxfit-miniapp.html из коробки.
 * 2. Запусти installMaxFitMiniApp: создаст листы (venues/gym_inventory
 *    уже есть — проверит), сгенерирует стартовый PIN и положит сообщение
 *    «Mini App: код первого входа NNNN» в outbox (бот пришлёт в 09:00 или
 *    сразу, если отправитель уже в окне).
 * 3. Deploy → New deployment → Web app: Execute as: Me; Who has access:
 *    Anyone with the link. URL (…/exec) выполни в setMiniappApiUrl('…/exec')
 *    (ниже в этом файле) — клиент с GitHub Pages найдёт API автоматически.
 * 4. GitHub: персональный публичный репозиторий (например, maxfit-app):
 *    положи index.html (это maxfit-miniapp.html), config.json
 *    {"api": "…/exec"} и settings.yml с веткой main; включи Pages
 *    (Settings → Pages → Deploy from branch: main, /(root)).
 *    Ссылка вида https://<user>.github.io/maxfit-app/ — её и вписать
 *    в BotFather → /mybots → Bot Settings → Menu Button → Web App.
 * 5. Открой Mini App из меню бота → первый запуск: «Код из Telegram»
 *    (стартовый PIN из сообщения) → «Придумай свой PIN» (4 цифры).
 *    Дальше вход по своему PINу, автологин — PIN хранится в localStorage.
 */

var MAXFIT_MINIAPP = {
  spreadsheetId: '',          // пусто = взять из MAXFIT_CONFIG коллектора
  photoFolderName: 'MaxFitPhotos',
  tz: 'Europe/Moscow',
  pinLength: 4
};

/** ID книги: свой конфиг → конфиг коллектора (тот же проект) → ошибка. */
function maxfitSid_() {
  var id = MAXFIT_MINIAPP.spreadsheetId;
  if (!id || id === '__FILL_ME__') {
    try { id = MAXFIT_CONFIG.spreadsheetId; } catch (e) { id = ''; }
  }
  if (!id || id === '__FILL_ME__') {
    throw new Error('SPREADSHEET_ID_NOT_SET: заполни MAXFIT_MINIAPP.spreadsheetId');
  }
  return id;
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('MaxFitMiniAppIndex')
    .setTitle('MaxFit')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** POST-вход для клиента на GitHub Pages (fetch на /exec). */
function doPost(e) {
  var raw = '';
  if (e && e.parameter && e.parameter.req) raw = e.parameter.req;
  else if (e && e.postData && e.postData.contents) {
    raw = e.postData.contents;
    if (raw.indexOf('req=') === 0) raw = decodeURIComponent(raw.slice(4));
  }
  return ContentService.createTextOutput(maxfitMiniAppApi(raw))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Установщик: листы, стартовый PIN 4 цифры + сообщение в outbox, статус. */
function installMaxFitMiniApp() {
  var ss = SpreadsheetApp.openById(maxfitSid_());
  var created = [];
  if (!ss.getSheetByName('venues')) {
    var v = ss.insertSheet('venues');
    v.getRange(1, 1, 1, 5).setValues([['name', 'type', 'note', 'photo_url', 'updated']]);
    v.setFrozenRows(1);
    created.push('venues');
  }
  if (!ss.getSheetByName('gym_inventory')) {
    var g = ss.insertSheet('gym_inventory');
    g.getRange(1, 1, 1, 6).setValues([[
      'added_at', 'gym', 'note', 'status', 'photo_url', 'analysis_note']]);
    g.setFrozenRows(1);
    created.push('gym_inventory');
  }
  var props = PropertiesService.getScriptProperties();
  var pin = props.getProperty('MAXFIT_MINIAPP_PIN');
  if (!pin) {
    pin = String(Math.floor(1000 + Math.random() * 9000)); // 4 цифры
    props.setProperty('MAXFIT_MINIAPP_PIN', pin);
    props.setProperty('MAXFIT_MINIAPP_PIN_STAGE', 'initial');
  }
  // сообщение боту: код первого входа (отправитель возьмёт из outbox)
  queuePinMessage_(ss, pin, props.getProperty('MAXFIT_MINIAPP_PIN_STAGE') || 'initial');
  upsertStatus_(ss, 'miniapp_version', 'box-v3.5');
  upsertStatus_(ss, 'miniapp_installed_at',
    Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'));
  Logger.log('installMaxFitMiniApp: PIN отправлен сообщением бота (telegram_outbox).');
  return {ok: true, created: created,
    note: 'Стартовый PIN придёт сообщением бота; при первом запуске App попросит сменить его на твой.'};
}

/** Сообщение с кодом первого входа в outbox (kind=miniapp_pin). */
function queuePinMessage_(ss, pin, stage) {
  var sh = ss.getSheetByName('telegram_outbox');
  if (!sh) throw new Error('нет листа telegram_outbox — сначала поставь коллектор');
  // одноразовость: не класть второй код, пока не сменил PIN
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (data[i][1] === 'miniapp_pin' && data[i][5] !== 'sent') return; // уже ждёт
  }
  if (stage === 'custom') return; // PIN уже сменён — код не нужен
  var now = new Date();
  var text = 'MaxFit\n🔐 Mini App: код первого входа ' + pin +
    '\nСкопируй его и открой Mini App (меню бота) — приложение попросит сменить код на твой собственный. Код одноразовый: после смены это сообщение можно удалить.';
  sh.appendRow(['miniapp_pin:' + now.getTime(), 'miniapp_pin',
    Utilities.formatDate(now, MAXFIT_MINIAPP.tz, "yyyy-MM-dd'T'HH:mm:ss+03:00"),
    '', text, 'pending']);
}

/** Выполни один раз после деплоя: адрес /exec для клиента с GitHub Pages. */
function setMiniappApiUrl(url) {
  var ss = SpreadsheetApp.openById(maxfitSid_());
  upsertState_(ss, 'miniapp_api_url', String(url || ''));
  return {ok: true, miniapp_api_url: url};
}

/* ---------------- единый API-вход ---------------- */

function maxfitMiniAppApi(reqJson) {
  try {
    var req = JSON.parse(reqJson || '{}');
    var props = PropertiesService.getScriptProperties();
    var pin = String(props.getProperty('MAXFIT_MINIAPP_PIN') || '');
    var stage = String(props.getProperty('MAXFIT_MINIAPP_PIN_STAGE') || 'initial');
    if (!pin) return JSON.stringify({ok: false, reason: 'PIN_NOT_INSTALLED: запусти installMaxFitMiniApp'});
    if (req.fn === 'auth') {
      if (String(req.pin || '') !== pin) return JSON.stringify({ok: false, reason: 'BAD_PIN'});
      if (stage === 'initial') return JSON.stringify({ok: false, reason: 'MUST_CHANGE_PIN', change: true});
      return JSON.stringify({ok: true});
    }
    if (req.fn === 'set-pin') {
      if (String(req.pin || '') !== pin) return JSON.stringify({ok: false, reason: 'BAD_PIN'});
      var np = String(req.newPin || '').replace(/\D/g, '');
      if (np.length !== MAXFIT_MINIAPP.pinLength) {
        return JSON.stringify({ok: false, reason: 'PIN_MUST_BE_4_DIGITS'});
      }
      if (np === pin) return JSON.stringify({ok: false, reason: 'Новый PIN совпадает со стартовым'});
      props.setProperty('MAXFIT_MINIAPP_PIN', np);
      props.setProperty('MAXFIT_MINIAPP_PIN_STAGE', 'custom');
      return JSON.stringify({ok: true});
    }
    if (String(req.pin || '') !== pin) return JSON.stringify({ok: false, reason: 'BAD_PIN'});
    var ss = SpreadsheetApp.openById(maxfitSid_());
    if (req.fn === 'read') return JSON.stringify({ok: true, data: readAll_(ss)});
    if (req.fn === 'write') return JSON.stringify(write_(ss, req.payload || {}));
    return JSON.stringify({ok: false, reason: 'UNKNOWN_FN'});
  } catch (err) {
    return JSON.stringify({ok: false, reason: String(err && err.message || err)});
  }
}

/* ---------------- чтение ---------------- */

function cell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, MAXFIT_MINIAPP.tz, 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : v;
}

function sheetRows_(ss, name, cols) {
  var sh = ss.getSheetByName(name);
  if (!sh) return [];
  var n = Math.max(sh.getLastRow() - 1, 0);
  if (n === 0) return [];
  return sh.getRange(2, 1, n, cols).getValues()
    .map(function (r) { return r.map(cell_); })
    .filter(function (r) { return r.join('') !== ''; });
}

function readAll_(ss) {
  var today = Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd');
  var state = {};
  sheetRows_(ss, 'state', 2).forEach(function (r) { state[r[0]] = r[1]; });
  var outbox = sheetRows_(ss, 'telegram_outbox', 5);
  var todayText = '', tomorrowText = '';
  for (var i = outbox.length - 1; i >= 0; i--) {
    var d = String(outbox[i][3]);
    if (!todayText && d >= today && outbox[i][1] === 'workout') todayText = outbox[i][4];
    if (!tomorrowText && d > today && outbox[i][1] === 'workout') tomorrowText = outbox[i][4];
  }
  var workouts = sheetRows_(ss, 'workouts', 3);
  return {
    today: today,
    state: state,
    goals: sheetRows_(ss, 'цели', 7).filter(function (r) { return /^\d+$/.test(String(r[0])); }),
    plan: sheetRows_(ss, 'current_plan', 6).slice(-14),
    weekly: sheetRows_(ss, 'weekly_summary', 6).slice(-8),
    weight: sheetRows_(ss, 'body_weight', 3).slice(-20),
    workoutDays: workouts.map(function (r) { return r[0]; })
      .filter(function (d, idx, a) { return a.indexOf(d) === idx; }).slice(-60),
    exercises: sheetRows_(ss, 'exercise_index', 9)
      .filter(function (r) { return r[0] && r[0] !== '3.0'; }),
    venues: sheetRows_(ss, 'venues', 5),
    gym: sheetRows_(ss, 'gym_inventory', 6).slice(-10),
    food: sheetRows_(ss, 'food_log', 10).slice(-40),
    todayText: todayText,
    tomorrowText: tomorrowText
  };
}

/* ---------------- запись ---------------- */

function write_(ss, p) {
  if (p.kind === 'goals') return writeGoals_(ss, p.goals || []);
  if (p.kind === 'profile') return writeProfile_(ss, p);
  if (p.kind === 'gym_photo') return writeGymPhoto_(ss, p);
  if (p.kind === 'feedback') return writeFeedback_(ss, p.text || '');
  if (p.kind === 'venue_save') return writeVenue_(ss, p);
  if (p.kind === 'venue_delete') return deleteVenue_(ss, p.name || '');
  if (p.kind === 'rotation') return writeRotation_(ss, p);
  if (p.kind === 'meal') return writeMeal_(ss, p);
  if (p.kind === 'meal_delete') return deleteMeal_(ss, p.id || '');
  return {ok: false, reason: 'UNKNOWN_KIND: ' + p.kind};
}

/** Запись о приёме пищи: агрессивных оценок не делаем — агент вечером
 *  распознает фото (если есть) и уточнит kcal/белок в food_log. */
function writeMeal_(ss, p) {
  var sh = ss.getSheetByName('food_log');
  if (!sh) return {ok: false, reason: 'нет листа food_log'};
  var url = '';
  if (p.data) { // фото блюда: в Drive, как gym_photo
    try {
      var blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime || 'image/jpeg',
        'food_' + Date.now() + '.jpg');
      var folders = DriveApp.getFoldersByName(MAXFIT_MINIAPP.photoFolderName);
      var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(MAXFIT_MINIAPP.photoFolderName);
      var file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      url = file.getDownloadUrl();
    } catch (err) {
      return {ok: false, reason: 'фото не сохранилось: ' + err};
    }
  }
  var now = Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'HH:mm');
  var row = [Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd'),
    now, 'miniapp-' + Date.now(), String(p.dish || '').trim(), p.portion_g || '',
    p.kcal || '', p.kcal_range || '', p.protein_g || '', p.fat_g || '', p.carb_g || ''];
  sh.appendRow(row);
  if (url) { // фото — в msg_log на распознавание агентом (как сообщения пользователя)
    var ml = ss.getSheetByName('msg_log');
    if (ml) ml.appendRow([Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'),
      'miniapp-' + Date.now(), 'Фото еды: ' + (p.dish || 'блюдо') + ' (оценки в food_log уточни)',
      '', '', 'из Mini App', url]);
  }
  return {ok: true};
}

function deleteMeal_(ss, id) {
  var sh = ss.getSheetByName('food_log');
  if (!sh) return {ok: false, reason: 'нет листа food_log'};
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][2]) === String(id)) { sh.deleteRow(i + 1); return {ok: true}; }
  }
  return {ok: false, reason: 'запись не найдена'};
}

function writeGoals_(ss, goals) {
  var sh = ss.getSheetByName('цели');
  var data = sh.getDataRange().getValues();
  var header = data[0];
  var keep = data.slice(1).filter(function (r) { return !/^\d+$/.test(String(r[0])); });
  var rowsNew = goals.map(function (g) {
    return [String(g[0] || ''), String(g[1] || ''), String(g[2] || ''), String(g[3] || ''),
            String(g[4] || ''), String(g[5] || ''), String(g[6] || '')];
  });
  sh.clearContents();
  sh.getRange(1, 1, 1, header.length).setValues([header]);
  if (keep.length) sh.getRange(2, 1, keep.length, header.length).setValues(keep);
  if (rowsNew.length) sh.getRange(sh.getLastRow() + 1, 1, rowsNew.length, header.length).setValues(rowsNew);
  var gh = ss.getSheetByName('goal_history');
  if (gh) gh.appendRow([Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd'),
    'цель', '', '', 'правка из Mini App', 'miniapp']);
  return {ok: true};
}

function writeProfile_(ss, p) {
  var today = Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd');
  if (p.weight_kg) {
    var bw = ss.getSheetByName('body_weight');
    if (bw) bw.appendRow([today, Number(p.weight_kg), p.waist_cm ? Number(p.waist_cm) : '', 'Mini App']);
    upsertState_(ss, 'current_weight_kg', String(p.weight_kg));
    upsertState_(ss, 'weight_as_of', today);
  }
  if (p.age_years) upsertState_(ss, 'age_years', String(p.age_years));
  if (p.height_cm) upsertState_(ss, 'height_cm', String(p.height_cm));
  return {ok: true};
}

function writeGymPhoto_(ss, p) {
  var sh = ss.getSheetByName('gym_inventory');
  if (!sh) return {ok: false, reason: 'нет листа gym_inventory: запусти installMaxFitMiniApp'};
  var url = '';
  try {
    var blob = Utilities.newBlob(Utilities.base64Decode(p.data || ''), p.mime || 'image/jpeg',
      'gym_' + Date.now() + '.jpg');
    var folders = DriveApp.getFoldersByName(MAXFIT_MINIAPP.photoFolderName);
    var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(MAXFIT_MINIAPP.photoFolderName);
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    url = file.getDownloadUrl();
  } catch (err) {
    return {ok: false, reason: 'фото не сохранилось: ' + err};
  }
  sh.appendRow([Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd'),
    p.gym || '', p.note || '', 'new', url, '']);
  return {ok: true};
}

/** Отчёт из Mini App = сообщение в msg_log (вечерний цикл агента закоммитит). */
function writeFeedback_(ss, text) {
  if (!text || !text.trim()) return {ok: false, reason: 'пустой отчёт'};
  var ml = ss.getSheetByName('msg_log');
  if (!ml) return {ok: false, reason: 'нет листа msg_log'};
  ml.appendRow([Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'),
    'miniapp-' + Date.now(), text.trim(), '', '', 'из Mini App', '']);
  return {ok: true};
}

function writeVenue_(ss, p) {
  var sh = ss.getSheetByName('venues');
  if (!sh) return {ok: false, reason: 'нет листа venues: запусти installMaxFitMiniApp'};
  var name = String(p.name || '').trim();
  if (!name) return {ok: false, reason: 'пустое название'};
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === name) {
      sh.getRange(i + 1, 2, 1, 3).setValues([[p.type || data[i][1], p.note || '', data[i][3] || '']]);
      return {ok: true};
    }
  }
  sh.appendRow([name, p.type || '', p.note || '', '', '']);
  return {ok: true};
}

function deleteVenue_(ss, name) {
  var sh = ss.getSheetByName('venues');
  if (!sh) return {ok: false, reason: 'нет листа venues'};
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === name) { sh.deleteRow(i + 1); return {ok: true}; }
  }
  return {ok: false, reason: 'площадка не найдена'};
}

function writeRotation_(ss, p) {
  if (p.current) upsertState_(ss, 'current_gym_week', String(p.current));
  if (p.next) upsertState_(ss, 'next_week_gym', String(p.next));
  return {ok: true};
}

function upsertState_(ss, key, value) {
  var sh = ss.getSheetByName('state');
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

function upsertStatus_(ss, key, value) {
  var sh = ss.getSheetByName('_maxfit_status');
  if (!sh) return;
  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

/** Диагностика из редактора: Run → смотреть лог. */
function maxfitMiniAppSelfTest() {
  var r = JSON.parse(maxfitMiniAppApi(JSON.stringify({fn: 'auth', pin: 'wrong'})));
  Logger.log('PIN-защита: ' + (r.reason === 'BAD_PIN' ? 'OK' : 'FAIL ' + r.reason));
  Logger.log('Стартовый PIN придёт сообщением бота (outbox kind=miniapp_pin).');
}
