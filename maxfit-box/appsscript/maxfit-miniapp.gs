/**
 * MaxFitMiniApp.gs v3.2 - сервер Telegram Mini App (коробка v3.18).
 * Наследует v3.1 (код первого входа ботом, смена PIN) + патчи живой версии:
 * - v3.15: fn=avatar - фото профиля атлета из Telegram;
 * - v3.16: kind=meal_rate - отзыв 👍/👎 + комментарий по блюду (meal_plan F,G),
 *          mealPlan читается с 7 колонками;
 * - v3.20: КРИТИЧЕСКИЙ ФИКС - workouts читается с 7 колонками (имена
 *          упражнений доезжали до клиента пустыми → «всё красное»);
 *          7 колонок и у meal_plan (rating/feedback);
 * - v3.24 (коробка v3.18): mealPlan читается с 8 колонками - H:recipe,
 *          пошаговый рецепт блюда для Mini App («Как готовить»).
 * Деплой: заменить ЦЕЛИКОМ код файла в Apps Script → Сохранить →
 * Управление развертываниями → Изменить → Новая версия → Развернуть.
 * URL /exec НЕ меняется.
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
  if (!ss.getSheetByName('meal_plan')) { // v3.12: план питания (агент пишет вечером)
    var m = ss.insertSheet('meal_plan');
    m.getRange(1, 1, 1, 8).setValues([[
      'date', 'meal', 'text', 'products', 'checked', 'rating', 'feedback',
      'recipe']]); // v3.16: F,G; v3.18: H=recipe (пошаговый рецепт)
    m.setFrozenRows(1);
    created.push('meal_plan');
  }
  var props = PropertiesService.getScriptProperties();
  var pin = props.getProperty('MAXFIT_MINIAPP_PIN');
  var stage = props.getProperty('MAXFIT_MINIAPP_PIN_STAGE') || 'initial';
  // Новый 4-значный код, если PIN нет или остался шестизначный (v2) и не менялся
  if (!pin || (stage !== 'custom' && String(pin).replace(/\D/g, '').length !== MAXFIT_MINIAPP.pinLength)) {
    pin = String(Math.floor(1000 + Math.random() * 9000)); // 4 цифры
    props.setProperty('MAXFIT_MINIAPP_PIN', pin);
    props.setProperty('MAXFIT_MINIAPP_PIN_STAGE', 'initial');
    stage = 'initial';
  }
  upsertStatus_(ss, 'miniapp_version', 'box-v3.12');
  upsertStatus_(ss, 'miniapp_installed_at',
    Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'));
  if (stage === 'custom') {
    return {ok: true, created: created,
      note: 'PIN уже сменён - код не нужен, входи со своим PINом.'};
  }
  // ПРЯМАЯ отправка кода ботом (токен и chat_id - в этом же проекте Apps Script)
  var sent = sendPinDirect_(pin);
  return {ok: sent.ok, created: created,
    note: sent.ok ? 'Код первого входа отправлен ботом в Telegram - проверь сообщения.'
      : 'Не отправилось: ' + sent.reason};
}

/** Прямая отправка кода ботом: sendMessage через токен отправителя.
 *  Не через telegram_outbox: отправитель признаёт только workout/daily_report/
 *  weekly_summary и шлёт в окна 09:00/22:30 - код нужен сразу. */
function sendPinDirect_(pin) {
  try {
    var token = (PropertiesService.getScriptProperties()
      .getProperty('MAXFIT_TELEGRAM_TOKEN') || '').trim();
    if (!token) return {ok: false, reason: 'нет MAXFIT_TELEGRAM_TOKEN в Script Properties (проект отправителя?)'};
    var chatId;
    try { chatId = MAXFIT_CONFIG.chatId; } catch (e) { chatId = ''; }
    if (!chatId) return {ok: false, reason: 'нет MAXFIT_CONFIG.chatId (конфиг коллектора)'};
    var text = 'MaxFit\n🔐 Mini App: код первого входа ' + pin +
      '\nСкопируй его и открой Mini App (меню бота) - приложение попросит сменить код на твой собственный (4 цифры). Код одноразовый: после смены это сообщение можно удалить.';
    var resp = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({chat_id: chatId, text: text,
        link_preview_options: {is_disabled: true}})
    });
    var body;
    try { body = JSON.parse(resp.getContentText()); } catch (e) { body = null; }
    if (resp.getResponseCode() === 200 && body && body.ok) return {ok: true};
    return {ok: false, reason: 'Telegram вернул ' + resp.getResponseCode()};
  } catch (err) {
    return {ok: false, reason: String(err && err.message || err)};
  }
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
    // v3.5: PIN-гейт снят владельцем - вход без пароля (fn=auth/set-pin
    // оставлены для старых клиентов, всегда ok). PIN остаётся в props,
    // чтобы старые версии приложения не падали.
    if (req.fn === 'auth' || req.fn === 'set-pin') return JSON.stringify({ok: true});
    var ss = SpreadsheetApp.openById(maxfitSid_());
    if (req.fn === 'read') return JSON.stringify({ok: true, data: readAll_(ss)});
    if (req.fn === 'write') return JSON.stringify(write_(ss, req.payload || {}));
    if (req.fn === 'avatar') return JSON.stringify(avatar_(ss)); // v3.15: фото профиля из Telegram
    return JSON.stringify({ok: false, reason: 'UNKNOWN_FN'});
  } catch (err) {
    return JSON.stringify({ok: false, reason: String(err && err.message || err)});
  }
}

/* ---------------- чтение ---------------- */

function cell_(v) {
  // v3.12: «12:30» в ячейке Sheets приходит как Date 1899-12-30T12:30 -
  // это ВРЕМЯ, не дата: отдаём 'HH:mm' строкой, чтобы не печатать «30.12.1899»
  if (v instanceof Date) {
    var hm = Utilities.formatDate(v, MAXFIT_MINIAPP.tz, 'HH:mm');
    var dpart = Utilities.formatDate(v, MAXFIT_MINIAPP.tz, 'yyyy-MM-dd');
    if (dpart === '1899-12-30' || hm === '00:00') {
      return dpart === '1899-12-30' ? hm : dpart;
    }
    return dpart;
  }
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
    if (!todayText && d === today && outbox[i][1] === 'workout') todayText = outbox[i][4];
    if (!tomorrowText && d > today && outbox[i][1] === 'workout') tomorrowText = outbox[i][4];
  }
  // v3.20: 7 колонок - имя упражнения/сеты/повторы/вес нужны истории дня
  // (3 колонки = [зал, группа, null×4] - корень «всё красное» в v3.19)
  var workouts = sheetRows_(ss, 'workouts', 7);
  // history: iso → [{gym, group, exercise, sets, reps, weight}] для «открыть день»
  var history = {};
  workouts.forEach(function (r) {
    var iso = String(r[0]).slice(0, 10);
    if (!history[iso]) history[iso] = [];
    history[iso].push([r[1], r[2], r[3], r[4], r[5], r[6]]);
  });
  // v3.5: тексты тренировок ПО ДАТАМ (workout_date → текст из outbox) -
  // «назначенные упражнения» в раскрытом дне Календаря
  var workoutTexts = {};
  outbox.forEach(function (r) {
    if (r[1] === 'workout') {
      var wd = String(r[3] || '');
      if (wd && !workoutTexts[wd]) workoutTexts[wd] = r[4] || '';
    }
  });
  return {
    today: today,
    state: state,
    goals: sheetRows_(ss, 'цели', 7).filter(function (r) { return /^\d+$/.test(String(r[0])); }),
    plan: sheetRows_(ss, 'current_plan', 6).slice(-14),
    weekly: sheetRows_(ss, 'weekly_summary', 6), // полный - для Архива
    weight: sheetRows_(ss, 'body_weight', 3).slice(-20),
    workoutDays: workouts.map(function (r) { return r[0]; })
      .filter(function (d, idx, a) { return a.indexOf(d) === idx; }).slice(-60),
    exercises: sheetRows_(ss, 'exercise_index', 9)
      .filter(function (r) { return r[0] && r[0] !== '3.0'; }),
    venues: sheetRows_(ss, 'venues', 5),
    gym: sheetRows_(ss, 'gym_inventory', 6).slice(-10),
    food: sheetRows_(ss, 'food_log', 10).slice(-40),
    mealPlan: sheetRows_(ss, 'meal_plan', 8), // v3.18: H=recipe (8 колонок); v3.16: F,G
    history: history,
    workoutTexts: workoutTexts,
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
  if (p.kind === 'day_status') return writeDayStatus_(ss, p);
  if (p.kind === 'meal') return writeMeal_(ss, p);
  if (p.kind === 'meal_delete') return deleteMeal_(ss, p.id || '');
  if (p.kind === 'meal_check') return writeMealCheck_(ss, p);
  if (p.kind === 'meal_rate') return writeMealRate_(ss, p); // v3.16: 👍/👎 по блюду
  return {ok: false, reason: 'UNKNOWN_KIND: ' + p.kind};
}

/** Смена статуса упражнения из раскрытого дня в Календаре:
 *  находит в workouts строку (date, exercise) и переключает reps-поле,
 *  где агент хранит «сделано»/«не выполнил». */
function writeDayStatus_(ss, p) {
  var sh = ss.getSheetByName('workouts');
  if (!sh) return {ok: false, reason: 'нет листа workouts'};
  var date = String(p.date || '').slice(0, 10);
  var ex = String(p.exercise || '').trim();
  var status = String(p.status || '').trim();
  if (!date || !ex || ['сделано', 'не выполнил'].indexOf(status) === -1) {
    return {ok: false, reason: 'BAD_ARGS: нужны date, exercise, status (сделано|не выполнил)'};
  }
  var last = sh.getLastRow();
  for (var i = last; i >= 2; i--) {
    var rd = String(sh.getRange(i, 1).getDisplayValue()).slice(0, 10);
    if (rd < date) break;            // лист отсортирован по дате вверх
    if (rd !== date) continue;
    var rex = String(sh.getRange(i, 4).getDisplayValue()).trim();
    if (rex === ex) {
      sh.getRange(i, 6).setValue(status);  // колонка reps хранит статус
      return {ok: true, row: i, status: status};
    }
  }
  return {ok: false, reason: 'NOT_FOUND: ' + date + ' / ' + ex};
}

/** Запись о приёме пищи: агрессивных оценок не делаем - агент вечером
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
  var day = Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd');
  var dish = String(p.dish || '').trim();
  // v3.12: дедуп - двойной тап/ретрай не плодит строки (те же день+блюдо за 3 мин)
  var vals = sh.getDataRange().getValues();
  for (var i = Math.max(1, vals.length - 25); i < vals.length; i++) {
    var d0 = vals[i][0], dd = (d0 instanceof Date) ? Utilities.formatDate(d0, MAXFIT_MINIAPP.tz, 'yyyy-MM-dd') : String(d0);
    if (dd === day && String(vals[i][3] || '').trim() === dish) {
      var t0 = vals[i][1], tt = (t0 instanceof Date) ? Utilities.formatDate(t0, MAXFIT_MINIAPP.tz, 'HH:mm') : String(t0);
      var mins = (Number(now.slice(0, 2)) * 60 + Number(now.slice(3))) -
                 (Number(tt.slice(0, 2)) * 60 + Number(tt.slice(3)));
      if (mins >= 0 && mins <= 3) return {ok: true, deduped: true};
    }
  }
  var row = [day, now, 'miniapp-' + Date.now(), dish, p.portion_g || '',
    p.kcal || '', p.kcal_range || '', p.protein_g || '', p.fat_g || '', p.carb_g || ''];
  sh.appendRow(row);
  if (url) { // фото - в msg_log на распознавание агентом (как сообщения пользователя)
    var ml = ss.getSheetByName('msg_log');
    if (ml) ml.appendRow([Utilities.formatDate(new Date(), MAXFIT_MINIAPP.tz, 'yyyy-MM-dd HH:mm'),
      'miniapp-' + Date.now(), 'Фото еды: ' + (p.dish || 'блюдо') + ' (оценки в food_log уточни)',
      '', '', 'из Mini App', url]);
  }
  return {ok: true};
}

// v3.12: чек продуктов из плана - строка products вида «[x] молоко\n[ ] хлеб»
function writeMealCheck_(ss, p) {
  var sh = ss.getSheetByName('meal_plan');
  if (!sh) return {ok: false, reason: 'нет листа meal_plan'};
  var date = String(p.date || '').slice(0, 10);
  var vals = sh.getDataRange().getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    var d0 = vals[i][0], dd = (d0 instanceof Date) ? Utilities.formatDate(d0, MAXFIT_MINIAPP.tz, 'yyyy-MM-dd') : String(d0);
    if (dd === date && String(vals[i][3] || '').trim()) {
      var items = String(vals[i][3]).split('\n').map(function (x) { return x.trim(); });
      var idx = Number(p.item_index || 0);
      if (idx >= 0 && idx < items.length) {
        var cur = /^\[x\]/i.test(items[idx]);
        items[idx] = (p.checked ? '[x] ' : '[ ] ') + items[idx].replace(/^\[[x ]\]\s*/i, '');
        sh.getRange(i + 1, 4).setValue(items.join('\n'));
      }
      return {ok: true};
    }
  }
  return {ok: false, reason: 'план на дату не найден'};
}

// v3.16: отзыв по блюду плана - 👍/👎 + комментарий в meal_plan (F, G)
function writeMealRate_(ss, p) {
  var sh = ss.getSheetByName('meal_plan');
  if (!sh) return {ok: false, reason: 'нет листа meal_plan'};
  var date = String(p.date || '').slice(0, 10);
  var meal = String(p.meal || '');
  var vals = sh.getDataRange().getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    var d0 = vals[i][0], dd = (d0 instanceof Date) ? Utilities.formatDate(d0, MAXFIT_MINIAPP.tz, 'yyyy-MM-dd') : String(d0);
    if (dd === date && String(vals[i][1] || '').trim() === meal) {
      if (p.rating) sh.getRange(i + 1, 6).setValue(p.rating);
      if (p.feedback) sh.getRange(i + 1, 7).setValue(String(p.feedback).slice(0, 300));
      return {ok: true};
    }
  }
  return {ok: false, reason: 'блюдо не найдено в плане'};
}

// v3.15: фото профиля атлета из Telegram (getUserPhotos → base64), для аватара Mini App
function avatar_(ss) {
  try {
    var token = (PropertiesService.getScriptProperties()
      .getProperty('MAXFIT_TELEGRAM_TOKEN') || '').trim();
    if (!token) return {ok: false, reason: 'нет MAXFIT_TELEGRAM_TOKEN'};
    var chatId;
    try { chatId = MAXFIT_CONFIG.chatId; } catch (e) { chatId = ''; }
    if (!chatId) return {ok: false, reason: 'нет MAXFIT_CONFIG.chatId'};
    var resp = UrlFetchApp.fetch(
      'https://api.telegram.org/bot' + token + '/getUserProfilePhotos?user_id=' + chatId + '&limit=1',
      {muteHttpExceptions: true});
    var body;
    try { body = JSON.parse(resp.getContentText()); } catch (e) { body = null; }
    if (resp.getResponseCode() !== 200 || !body || !body.ok) {
      return {ok: false, reason: 'getUserProfilePhotos: ' + resp.getResponseCode()};
    }
    var photos = body.result && body.result.photos || [];
    if (!photos.length) return {ok: false, reason: 'фото в Telegram нет'};
    var fileId = photos[0][photos[0].length - 1].file_id; // самое крупное
    var fresp = UrlFetchApp.fetch(
      'https://api.telegram.org/bot' + token + '/getFile?file_id=' + fileId,
      {muteHttpExceptions: true});
    var fbody;
    try { fbody = JSON.parse(fresp.getContentText()); } catch (e) { fbody = null; }
    if (!fbody || !fbody.ok) return {ok: false, reason: 'getFile не удался'};
    var data = UrlFetchApp.fetch(
      'https://api.telegram.org/file/bot' + token + '/' + fbody.result.file_path)
      .getBlob().getBytes();
    return {ok: true, photo: Utilities.base64Encode(data),
      mime: fbody.result.file_path.indexOf('.png') >= 0 ? 'image/png' : 'image/jpeg'};
  } catch (err) {
    return {ok: false, reason: String(err && err.message || err)};
  }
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
  Logger.log('Код первого входа шлётся напрямую ботом при запуске installMaxFitMiniApp.');
}
