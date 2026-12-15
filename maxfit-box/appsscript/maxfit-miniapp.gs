/**
 * MaxFitMiniApp.gs — серверная часть Telegram Mini App (Шаблон коробки v3.3).
 *
 * ЧТО ЭТО: Mini App открывается из меню твоего Telegram-бота (BotFather →
 * /mybots → Edit Bot → Menu Button). Хостинг — Google Apps Script Web App из
 * ТОГО ЖЕ проекта Apps Script, где коллектор и отправитель. Секретов в коде
 * нет: web app исполняется от твоего аккаунта, доступ — Only yourself.
 *
 * УСТАНОВКА (один раз, ~10 минут):
 * 1. В проекте Apps Script (где стоит MaxFitCollector) создай файл
 *    «MaxFitMiniApp.gs» и вставь этот код; в HTML-файл «MaxFitMiniAppIndex»
 *    вставь maxfit-miniapp.html (Файл → Создать → HTML, имя MaxFitMiniAppIndex).
 * 2. Запусти installMaxFitMiniApp один раз: создаст лист gym_inventory
 *    (added_at, gym, note, status, photo_url, analysis_note).
 * 3. Deploy → New deployment → тип Web app:
 *      Execute as: Me;  Who has access: Only yourself.
 *    Скопируй URL (…/exec). Открой его в браузере один раз и разреши доступ.
 * 4. BotFather → /mybots → твой бот → Bot Settings → Menu Button →
 *    Web App → вставь URL. Кнопка меню появится у бота.
 *
 * ДАННЫЕ: пишет в те же листы книги, что и агент (цели, body_weight, state,
 * gym_inventory). Агент применяет записи вечерним циклом: фото зала
 * (status=new) он распознаёт и вносит в exercise_index до следующей
 * тренировки — см. SKILL.md, шаг 4.5.
 */

var MAXFIT_MINIAPP = {
  spreadsheetId: '__FILL_ME__',   // ID твоей Google-книги
  photoFolderName: 'MaxFitPhotos' // та же папка, что у коллектора
};

/** Точка входа web app: раздаёт HTML Mini App. */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('MaxFitMiniAppIndex')
    .setTitle('MaxFit')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Установщик: лист gym_inventory + контрольная строка в _maxfit_status. */
function installMaxFitMiniApp() {
  var ss = SpreadsheetApp.openById(MAXFIT_MINIAPP.spreadsheetId);
  var sh = ss.getSheetByName('gym_inventory');
  if (!sh) {
    sh = ss.insertSheet('gym_inventory');
    sh.getRange(1, 1, 1, 6).setValues([[
      'added_at', 'gym', 'note', 'status', 'photo_url', 'analysis_note']]);
    sh.setFrozenRows(1);
  }
  var st = ss.getSheetByName('_maxfit_status');
  if (st) {
    st.appendRow(['miniapp_version', 'box-v3.3']);
    st.appendRow(['miniapp_installed_at', Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd HH:mm')]);
  }
  return {ok: true, sheet: 'gym_inventory'};
}

/** Чтение всех экранов одним вызовом (google.script.run не переносит map). */
function maxfitMiniAppRead() {
  var ss = SpreadsheetApp.openById(MAXFIT_MINIAPP.spreadsheetId);
  function rows(name, cols) {
    var sh = ss.getSheetByName(name);
    if (!sh) return [];
    return sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 0), cols).getValues()
      .filter(function (r) { return r.join('') !== ''; });
  }
  var state = {};
  var stRows = rows('state', 2);
  for (var i = 0; i < stRows.length; i++) state[String(stRows[i][0])] = String(stRows[i][1]);
  var plan = rows('current_plan', 6);
  var weight = rows('body_weight', 3);
  return {
    goals: rows('цели', 7).filter(function (r) { return String(r[0]).match(/^\d+$/); }),
    state: state,
    plan: plan.slice(-12),
    weekly: rows('weekly_summary', 6).slice(-8),
    weight: weight.slice(-12),
    gym: rows('gym_inventory', 6).slice(-20)
  };
}

/** Записи Mini App: goals / profile / gym_photo. Вход — JSON-строка. */
function maxfitMiniAppWrite(payloadJson) {
  var p = JSON.parse(payloadJson || '{}');
  var ss = SpreadsheetApp.openById(MAXFIT_MINIAPP.spreadsheetId);

  if (p.kind === 'goals') {
    var sh = ss.getSheetByName('цели');
    var data = sh.getDataRange().getValues();
    var header = data[0];
    var keep = data.slice(1).filter(function (r) { return !String(r[0]).match(/^\d+$/); });
    var rowsNew = p.goals.map(function (g) {
      return [String(g[0]), String(g[1] || ''), String(g[2] || ''), String(g[3] || ''),
              String(g[4] || ''), String(g[5] || ''), String(g[6] || '')];
    });
    sh.clearContents();
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    if (keep.length) sh.getRange(sh.getLastRow() + 1, 1, keep.length, header.length).setValues(keep);
    if (rowsNew.length) sh.getRange(sh.getLastRow() + 1, 1, rowsNew.length, header.length).setValues(rowsNew);
    var gh = ss.getSheetByName('goal_history');
    if (gh) gh.appendRow([Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd'),
      '—', 'цель', 'правка из Mini App', 'правка из Mini App', 'miniapp']);
    return {ok: true};
  }

  if (p.kind === 'profile') {
    var today = Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd');
    if (p.weight_kg) {
      var bw = ss.getSheetByName('body_weight');
      bw.appendRow([today, Number(p.weight_kg), p.waist_cm ? Number(p.waist_cm) : '', 'Mini App']);
      var st = ss.getSheetByName('state');
      var kv = st.getDataRange().getValues();
      for (var i = 1; i < kv.length; i++) {
        if (kv[i][0] === 'current_weight_kg') st.getRange(i + 1, 2).setValue(p.weight_kg);
        if (kv[i][0] === 'weight_as_of') st.getRange(i + 1, 2).setValue(today);
        if (kv[i][0] === 'age_years' && p.age_years) st.getRange(i + 1, 2).setValue(p.age_years);
        if (kv[i][0] === 'height_cm' && p.height_cm) st.getRange(i + 1, 2).setValue(p.height_cm);
      }
    }
    return {ok: true};
  }

  if (p.kind === 'gym_photo') {
    var sh2 = ss.getSheetByName('gym_inventory');
    if (!sh2) return {ok: false, reason: 'лист gym_inventory не создан: запусти installMaxFitMiniApp'};
    // Фото (base64) -> Blob -> папка коллектора -> публичная ссылка
    var url = '';
    try {
      var blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime || 'image/jpeg',
                                   'gym_' + Date.now() + '.jpg');
      var folders = DriveApp.getFoldersByName(MAXFIT_MINIAPP.photoFolderName);
      var folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(MAXFIT_MINIAPP.photoFolderName);
      var file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      url = file.getDownloadUrl();
    } catch (err) {
      return {ok: false, reason: 'не сохранилось фото: ' + err};
    }
    sh2.appendRow([Utilities.formatDate(new Date(), 'Europe/Moscow', 'yyyy-MM-dd'),
      p.gym || '', p.note || '', 'new', url, '']);
    return {ok: true};
  }

  return {ok: false, reason: 'неизвестный kind: ' + p.kind};
}

/** Диагностика из редактора Apps Script: Run → лог в консоль. */
function maxfitMiniAppSelfTest() {
  var r = maxfitMiniAppRead();
  console.log(JSON.stringify({
    goals: r.goals.length, plan: r.plan.length, weekly: r.weekly.length,
    weight: r.weight.length, gym: r.gym.length, state_keys: Object.keys(r.state).length
  }));
}
