/**
 * MaxFitMiniApp.gs v2 — сервер Telegram Mini App (коробка v3.4).
 *
 * ЧТО НОВОГО В v2 (против v1):
 * - spreadsheetId автоматически подхватывается из конфига коллектора
 *   MAXFIT_CONFIG (тот же проект Apps Script) — __FILL_ME__ заполнять не нужно.
 * - Все ответы API — только строки/числа (даты листа конвертируются в
 *   'yyyy-MM-dd'), поэтому google.script.run не падает на сериализации.
 * - Один вход maxfitMiniAppApi(json): read | write; работает и через
 *   google.script.run (страница на /exec), и через fetch с любого хостинга.
 * - PIN-защита: любые read/write требуют PIN (Script Properties,
 *   MAXFIT_MINIAPP_PIN). См. installMaxFitMiniApp / maxfitMiniAppSetPin.
 * - Листы: gym_inventory (фото оснащения) и venues (площадки: дом/офис/…).
 * - Отчёт о тренировке из Mini App пишется в msg_log как обычное сообщение
 *   (processed_by пустой) — вечерний цикл агента коммитит его как
 *   workout_feedback. Mini App не обходит протокол, а кормит агента.
 *
 * УСТАНОВКА (5 минут, всё в одном деплое):
 * 1. В проекте Apps Script (где стоит коллектор) файл MaxFitMiniApp.gs ← этот
 *    код; HTML-файл «MaxFitMiniAppIndex» ← maxfit-miniapp.html из коробки.
 * 2. Запусти installMaxFitMiniApp: создаст листы venues/gym_inventory,
 *    сгенерирует PIN и покажет его в результате выполнения (и в логах).
 * 3. Deploy → New deployment → Web app: Execute as: Me;
 *    Who has access: Anyone with the link. Скопируй URL (…/exec).
 * 4. Вариант А (быстрый): BotFather → /mybots → бот → Bot Settings →
 *    Menu Button → Web App ← URL. Сверху будет серая плашка Google
 *    «Приложение создано…» — её НЕЛЬЗЯ убрать с /exec на бесплатном
 *    аккаунте (только верификация GCP/Workspace).
 *    Вариант Б (без плашки): выложи maxfit-miniapp.html как GitHub Pages
 *    (публичный репозиторий, например maxfit-app) и в шапке файла укажи
 *    var CFG = { api: '<URL>/exec' }; Menu Button ← адрес GitHub Pages.
 *    PIN защищает API: без него /exec отвечает BAD_PIN.
 *    PIN знаешь только ты — ссылку деплоя не публикуй.
 * 5. Открой Mini App из меню бота, введи PIN один раз (запомнится).
 */

var MAXFIT_MINIAPP = {
  spreadsheetId: '',          // пусто = взять из MAXFIT_CONFIG коллектора
  photoFolderName: 'MaxFitPhotos',
  tz: 'Europe/Moscow'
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

/** POST-вход для варианта Б (клиент на GitHub Pages ходит fetch'ем на /exec). */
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

/** Установщик: листы venues + gym_inventory, PIN, статус. Повторный запуск безопасен. */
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
    pin = String(Math.floor(100000 + Math.random() * 900000));
    props.setProperty('MAXFIT_MINIAPP_PIN', pin);
  }
  upsertStatus_(ss, 'miniapp_version', 'box-v3.4');
  upsertStatus_(ss, 'miniapp_installed_at', Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'));
  // стартовые площадки из ротации недели, если venues пуст
  var vsh = ss.getSheetByName('venues');
  if (vsh.getLastRow() < 2) {
    var state = sheetRows_(ss, 'state', 2);
    var cur = '', next = '';
    for (var i = 0; i < state.length; i++) {
      if (state[i][0] === 'current_gym_week') cur = String(state[i][1]);
      if (state[i][0] === 'next_week_gym') next = String(state[i][1]);
    }
    var seed = [];
    if (cur) seed.push([cur, cur.indexOf('дом') === 0 ? 'дом' : 'офис', '', '', '']);
    if (next && next !== cur) seed.push([next, next.indexOf('дом') === 0 ? 'дом' : 'офис', '', '', '']);
    if (seed.length) vsh.getRange(2, 1, seed.length, 5).setValues(seed);
  }
  Logger.log('MaxFit Mini App PIN: ' + pin);
  return {ok: true, created: created, pin: pin, note: 'PIN показан в логах; сменить: maxfitMiniAppSetPin'};
}

/** Смена PIN из редактора Apps Script: maxfitMiniAppSetPin('123456'). */
function maxfitMiniAppSetPin(newPin) {
  var pin = String(newPin || '').replace(/\D/g, '');
  if (pin.length < 4) return {ok: false, reason: 'PIN: 4+ цифры'};
  PropertiesService.getScriptProperties().setProperty('MAXFIT_MINIAPP_PIN', pin);
  return {ok: true, pin: pin};
}

/* ---------------- единый API-вход (работает и run, и fetch) ---------------- */

function maxfitMiniAppApi(reqJson) {
  try {
    var req = JSON.parse(reqJson || '{}');
    var props = PropertiesService.getScriptProperties();
    var pin = String(props.getProperty('MAXFIT_MINIAPP_PIN') || '');
    if (!pin) return JSON.stringify({ok: false, reason: 'PIN_NOT_INSTALLED: запусти installMaxFitMiniApp'});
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

function cell_(v) { // даты листа -> 'yyyy-MM-dd', остальное -> строка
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
  // тексты тренировок: сегодня (или ближайший будущий), завтра
  var outbox = sheetRows_(ss, 'telegram_outbox', 5);
  var todayText = '', tomorrowText = '';
  for (var i = outbox.length - 1; i >= 0; i--) {
    var d = String(outbox[i][3]);
    if (!todayText && d >= today && outbox[i][1] === 'workout') todayText = outbox[i][4];
    if (!tomorrowText && d > today && outbox[i][1] === 'workout') tomorrowText = outbox[i][4];
  }
  var workouts = sheetRows_(ss, 'workouts', 3); // date, gym, group
  return {
    today: today,
    state: state,
    goals: sheetRows_(ss, 'цели', 7).filter(function (r) { return /^\d+$/.test(String(r[0])); }),
    goalHistory: sheetRows_(ss, 'goal_history', 6).slice(-10),
    plan: sheetRows_(ss, 'current_plan', 6).slice(-14),
    weekly: sheetRows_(ss, 'weekly_summary', 6).slice(-8),
    weight: sheetRows_(ss, 'body_weight', 3).slice(-20),
    workoutDays: workouts.map(function (r) { return r[0]; }).filter(function (d, idx, a) { return a.indexOf(d) === idx; }).slice(-60),
    exercises: sheetRows_(ss, 'exercise_index', 9).filter(function (r) { return r[0] && r[0] !== '3.0'; }),
    venues: sheetRows_(ss, 'venues', 5),
    gym: sheetRows_(ss, 'gym_inventory', 6).slice(-10),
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
  return {ok: false, reason: 'UNKNOWN_KIND: ' + p.kind};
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
    if (String(data[i][0]) === name) {
      sh.deleteRow(i + 1);
      return {ok: true};
    }
  }
  return {ok: false, reason: 'площадка не найдена'};
}

/** Смена залов недели из Mini App: state.current_gym_week / next_week_gym. */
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
  var r = JSON.parse(maxfitMiniAppApi(JSON.stringify({fn: 'read', pin: 'wrong'})));
  Logger.log('PIN-защита: ' + (r.reason === 'BAD_PIN' ? 'OK' : 'FAIL ' + r.reason));
  Logger.log('Настоящий PIN — в результате installMaxFitMiniApp / логах запуска.');
}
