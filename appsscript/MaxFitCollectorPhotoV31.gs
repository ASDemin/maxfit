/**
 * MaxFitCollector v3.1 (fault-tolerant photos, self-contained) — REPLACE THE ENTIRE collector file.
 * Обновление с v3: (а) getFile-запросы выполняются собственным хелпером, не
 * maxfitReadOnlyRequest_ из Код.gs — там белый список (getMe/getWebhookInfo),
 * из-за которого фото падали с PHOTO_GETFILE_FAILED; (б) photo_file_id
 * записывается в metadata ВСЕГДА при наличии фото — раньше только при успехе,
 * и провалившееся фото было неповторимо; (в) функция maxfitRetryFailedPhotos()
 * восстанавливает фото по сохранённым photo_file_id.
 * Обновление с v2: полностью замените содержимое файла этим кодом и сохраните.
 * installMaxFitCollector повторно НЕ запускать: триггер, offset и папка живут
 * в Script Properties / Drive и не сбрасываются заменой кода.
 *
 * Что изменилось против v2: сбой сохранения фото (getFile/download/Drive) больше
 * НЕ останавливает пачку. Строка сообщения пишется с пустым photo_url, в note —
 * 'photo_failed:<код>:<update_id>', в metadata — photo_file_id для повторной
 * попытки. Структурные ошибки (токен, чат, заголовки, readback) остаются
 * fail-fast, как в v2. Совместим с outbox v1/v2: используются только общие
 * хелперы и Script Properties.
 */
var MAXFIT_CONFIG = {
  botId: '7675021107',
  chatId: '1041617697',
  spreadsheetId: '1kNK5I9lWrnE25BYIyf6OuNQ0qrzkWRU3JZdJsDOWA-4',
  statusSheet: '_maxfit_status',
  version: 'single-owner-v3.1',
  maxBatches: 4,
  photoFolderName: 'MaxFitPhotos',
  photoShare: true // false = НЕ выдавать публичную ссылку (тогда агент не сможет скачать)
};

function installMaxFitCollector() {
  var installLock = LockService.getUserLock();
  if (!installLock.tryLock(1000)) {
    var busy = {state: 'INSTALLER_BUSY_NOT_RUN'};
    console.log(JSON.stringify(busy, null, 2));
    return busy;
  }
  var properties = PropertiesService.getScriptProperties();
  var previousEnabled = properties.getProperty('MAXFIT_COLLECTOR_ENABLED');
  var report;
  try {
    // --- v2 миграция: колонка G = photo_url ---
    var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
    var msgSheet = spreadsheet.getSheetByName('msg_log');
    if (!msgSheet) throw new Error('MSG_LOG_MISSING_STOP');
    var headerRow = maxfitSheetsRequest_('get', 'msg_log!A1:G1', null).values || [];
    var headers = headerRow.length ? headerRow[0] : [];
    if (headers.length >= 7 && headers[6] === 'photo_url') {
      // уже мигрировано
    } else if (headers.length === 6) {
      maxfitSheetsRequest_('update', 'msg_log!G1:G1', {values: [['photo_url']]});
    } else {
      throw new Error('MSG_LOG_HEADERS_UNEXPECTED_STOP');
    }
    // --- v2 миграция: папка фото ---
    maxfitPhotoFolder_(true);
    var triggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
      return trigger.getHandlerFunction() === 'maxfitScheduledTick';
    });
    if (triggers.length > 1) {
      throw new Error('MULTIPLE_MAXFIT_TRIGGERS_REVIEW_REQUIRED');
    }
    properties.setProperty('MAXFIT_COLLECTOR_ENABLED', 'true');
    report = maxfitRun_({advance: true, source: 'installation'});
    if (report.state !== 'OK_CAUGHT_UP' &&
        report.state !== 'OK_BACKLOG_REMAINS') {
      if (previousEnabled === null) {
        properties.deleteProperty('MAXFIT_COLLECTOR_ENABLED');
      } else {
        properties.setProperty('MAXFIT_COLLECTOR_ENABLED', previousEnabled);
      }
      report.installation = 'NOT_INSTALLED_COLLECTION_FAILED';
    } else {
      var trigger;
      if (!triggers.length) {
        try {
          trigger = ScriptApp.newTrigger('maxfitScheduledTick')
            .timeBased().everyMinutes(5).create();
        } catch (_) {
          // Creation may have succeeded remotely. Do not retry automatically.
          throw new Error('TRIGGER_CREATE_UNCERTAIN_RERUN_INSTALLER_TO_RECONCILE');
        }
      } else {
        trigger = triggers[0];
      }
      properties.setProperty('MAXFIT_TRIGGER_ID', trigger.getUniqueId());
      report.initial_collection_state = report.state;
      report.state = 'INSTALLED_WAITING_FOR_TRIGGER_RUN';
      report.interval_minutes = 5;
      report.trigger_count = 1;
      report.last_run_source = 'installation';
      maxfitWriteStatus_(properties, report);
    }
  } catch (error) {
    report = report || maxfitNewReport_('installation');
    report.error_code = maxfitSafeError_(error);
    report.state = 'INSTALLATION_INCOMPLETE_CHECK_STATUS';
  } finally {
    installLock.releaseLock();
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function maxfitScheduledTick(event) {
  var report;
  if (PropertiesService.getScriptProperties()
    .getProperty('MAXFIT_COLLECTOR_ENABLED') !== 'true') {
    report = maxfitNewReport_('disabled');
    report.state = 'DISABLED_NO_POLLING';
  } else {
    report = maxfitRun_({
      advance: true,
      source: event && event.triggerUid ? 'time_trigger' : 'manual_checkpoint'
    });
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function collectMaxFitOnce() {
  var report = maxfitRun_({advance: false, source: 'manual_noack'});
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function maxfitNewReport_(source) {
  return {
    checked_at_utc: new Date().toISOString(),
    state: 'NOT_STARTED',
    expected_bot_id: MAXFIT_CONFIG.botId,
    last_run_source: source,
    collector_version: MAXFIT_CONFIG.version,
    acknowledged_previously_saved: false,
    saved: 0,
    already_saved: 0,
    other_events_accounted: 0,
    saved_update_ids: [],
    photos_saved: 0,
    photo_reused: 0,
    photos_failed: 0,
    manual_recovery_candidates: 0,
    backlog_remaining: null
  };
}

function maxfitPhotoFolder_(createIfMissing) {
  var it = DriveApp.getFoldersByName(MAXFIT_CONFIG.photoFolderName);
  if (it.hasNext()) return it.next();
  if (!createIfMissing) throw new Error('PHOTO_FOLDER_MISSING_STOP');
  return DriveApp.createFolder(MAXFIT_CONFIG.photoFolderName);
}

/**
 * Собственный getFile-хелпер v3.1. НЕ зависит от maxfitReadOnlyRequest_ из Код.gs:
 * тот имеет белый список (getMe/getWebhookInfo) и возвращает METHOD_NOT_ALLOWED
 * на getFile — фото падали с PHOTO_GETFILE_FAILED. Токен не логируется никогда.
 */
function maxfitGetFile_(token, fileId) {
  var url = 'https://api.telegram.org/bot' + token + '/getFile?file_id=' +
    encodeURIComponent(fileId);
  var response;
  try {
    response = UrlFetchApp.fetch(url, {
      method: 'get', muteHttpExceptions: true, followRedirects: false,
      validateHttpsCertificates: true
    });
  } catch (_) {
    return {failed: 'PHOTO_GETFILE_FAILED'};
  }
  var payload;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (_) {
    return {failed: 'PHOTO_GETFILE_FAILED'};
  }
  if (response.getResponseCode() !== 200 || !payload.ok || !payload.result ||
      !payload.result.file_path) {
    return {failed: 'PHOTO_GETFILE_FAILED'};
  }
  return {file_path: payload.result.file_path};
}

/**
 * Сохраняет ОДНО фото (максимальный размер из message.photo) на Drive.
 * Идемпотентно по имени файла 'photo_<update_id>_<message_id>.jpg'.
 * Возвращает download-ссылку для агента. Любая ошибка -> throw (fail-fast).
 */
function maxfitSavePhoto_(token, updateId, message, report) {
  var sizes = message.photo || [];
  if (!sizes.length) throw new Error('PHOTO_SAVE_FAILED_STOP');
  var best = sizes[sizes.length - 1]; // Telegram присылает по возрастанию
  var fileName = 'photo_' + updateId + '_' + message.message_id + '.jpg';
  var folder = maxfitPhotoFolder_(false);
  var existing = folder.getFilesByName(fileName);
  if (existing.hasNext()) {
    report.photo_reused++;
    return 'https://drive.google.com/uc?export=download&id=' + existing.next().getId();
  }
  var info = maxfitGetFile_(token, best.file_id);
  if (info.failed) return info;
  // ВНИМАНИЕ: URL содержит токен — никогда не логировать его.
  var fileUrl = 'https://api.telegram.org/file/bot' + token + '/' + info.file_path;
  var blob;
  try {
    var response = UrlFetchApp.fetch(fileUrl, {
      method: 'get', muteHttpExceptions: true, followRedirects: false,
      validateHttpsCertificates: true
    });
    if (response.getResponseCode() !== 200) throw new Error('PHOTO_DOWNLOAD_FAILED_SOFT');
    blob = response.getBlob();
    if (!blob || blob.getBytes().length === 0) throw new Error('PHOTO_EMPTY_BLOB_SOFT');
  } catch (error) {
    var code = error && error.message && /^PHOTO_/.test(error.message) ?
      error.message : 'PHOTO_DOWNLOAD_FAILED_SOFT';
    return {failed: code.replace('_SOFT', '')};
  }
  var file;
  try {
    file = folder.createFile(blob);
  } catch (_) {
    return {failed: 'PHOTO_DRIVE_WRITE_FAILED'};
  }
  file.setName(fileName);
  if (MAXFIT_CONFIG.photoShare) {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  }
  report.photos_saved++;
  return 'https://drive.google.com/uc?export=download&id=' + file.getId();
}

function maxfitRun_(options) {
  var report = maxfitNewReport_(options.source);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    report.state = 'BUSY_NOT_RUN';
    return report;
  }
  var properties = PropertiesService.getScriptProperties();
  try {
    var token = (properties.getProperty('MAXFIT_TELEGRAM_TOKEN') || '').trim();
    if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
      throw new Error('MISSING_OR_MALFORMED_CREDENTIAL');
    }
    if (typeof maxfitReadOnlyRequest_ !== 'function') {
      throw new Error('KEEP_EXISTING_DIAGNOSTIC_CODE_IN_THIS_PROJECT');
    }
    var me = maxfitReadOnlyRequest_(token, 'getMe');
    if (!me.ok || !me.result || me.result.is_bot !== true) {
      throw new Error('IDENTITY_CHECK_FAILED');
    }
    report.actual_bot_id = String(me.result.id);
    if (report.actual_bot_id !== MAXFIT_CONFIG.botId) {
      throw new Error('WRONG_BOT_STOP');
    }
    var webhook = maxfitReadOnlyRequest_(token, 'getWebhookInfo');
    if (!webhook.ok || !webhook.result ||
        typeof webhook.result.url !== 'string') {
      throw new Error('WEBHOOK_CHECK_FAILED');
    }
    if (webhook.result.url) throw new Error('WEBHOOK_PRESENT_STOP');
    report.pending_before = webhook.result.pending_update_count;

    var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
    if (!spreadsheet.getSheetByName('msg_log')) {
      throw new Error('MSG_LOG_MISSING_STOP');
    }
    var existing = maxfitSheetsRequest_('get', 'msg_log!A:G', null).values || [];
    var headers = ['datetime_msk', 'update_id', 'text', 'reply_to', 'processed_by',
                   'note', 'photo_url'];
    if (!existing.length || headers.some(function (name, index) {
      return existing[0][index] !== name;
    })) throw new Error('MSG_LOG_HEADERS_MISMATCH_RUN_INSTALLER');
    var known = {};
    existing.slice(1).forEach(function (row) {
      if (row[1] !== undefined) known[String(row[1])] = true;
    });

    var offset = null;
    if (options.advance) {
      var storedOffset = properties.getProperty('MAXFIT_NEXT_OFFSET');
      if (storedOffset !== null) {
        if (!/^\d+$/.test(storedOffset) ||
            !Number.isSafeInteger(Number(storedOffset)) ||
            Number(storedOffset) <= 0) {
          throw new Error('INVALID_STORED_OFFSET_STOP');
        }
        offset = Number(storedOffset);
      }
    }
    report.batches_read = 0;
    var limit = options.advance ? MAXFIT_CONFIG.maxBatches : 1;
    for (var batch = 0; batch < limit; batch++) {
      // A positive cursor only refers to a batch durably saved on a previous
      // iteration/run. It is never derived from manual recovery identifiers.
      var updates = maxfitGetUpdates_(token, offset);
      report.batches_read++;
      if (offset !== null) report.acknowledged_previously_saved = true;
      if (!updates.length) {
        report.backlog_remaining = false;
        break;
      }
      var maxId = -1;
      var seenInBatch = {};
      updates.forEach(function (update) {
        if (!Number.isSafeInteger(update.update_id) || update.update_id < 0 ||
            (offset !== null && update.update_id < offset) ||
            seenInBatch[String(update.update_id)]) {
          throw new Error('INVALID_UPDATE_ID_STOP');
        }
        seenInBatch[String(update.update_id)] = true;
        maxId = Math.max(maxId, update.update_id);
      });
      var rows = maxfitBuildRows_(token, updates, existing, known, report);
      if (rows.length) {
        report.write_in_progress = true;
        var appended = maxfitSheetsRequest_('append', 'msg_log!A1',
          {majorDimension: 'ROWS', values: rows});
        var range = appended.updates && appended.updates.updatedRange;
        if (!range || !/^'?msg_log'?!A\d+:G\d+$/.test(range)) {
          throw new Error('APPEND_RESULT_UNVERIFIED_CHECK_SHEET');
        }
        var readBack = maxfitSheetsRequest_('get', range, null).values || [];
        if (JSON.stringify(readBack) !== JSON.stringify(rows)) {
          throw new Error('APPEND_READBACK_MISMATCH_CHECK_SHEET');
        }
        report.write_in_progress = false;
        report.saved += rows.length;
        report.saved_range = range;
        existing = existing.concat(rows);
      }
      report.backlog_remaining = true;
      if (!options.advance) break;
      if (report.last_verified_update_id !== undefined) {
        properties.setProperty('MAXFIT_LAST_SAVED_UPDATE_ID',
          String(report.last_verified_update_id));
      }
      // All events in this batch have now either been stored, found already
      // stored, or explicitly counted as outside the authorised chat.
      // Persist BEFORE the next HTTP request acknowledges the batch.
      offset = maxId + 1;
      properties.setProperty('MAXFIT_NEXT_OFFSET', String(offset));
      report.next_offset = offset;
    }
    if (options.advance) {
      report.state = report.backlog_remaining ?
        'OK_BACKLOG_REMAINS' : 'OK_CAUGHT_UP';
      properties.setProperty('MAXFIT_LAST_SUCCESSFUL_POLL_AT',
        new Date().toISOString());
    } else {
      report.state = report.saved ?
        'SAVED_AND_VERIFIED_NOT_ACKNOWLEDGED' :
        'NO_NEW_MATCHING_UPDATES_NOT_ACKNOWLEDGED';
      // A non-acknowledging preview is not proof that the queue is drained.
      report.backlog_remaining = null;
    }
  } catch (error) {
    report.error_code = maxfitSafeError_(error);
    report.state = report.write_in_progress ?
      'WRITE_RESULT_UNCERTAIN_NO_CHECKPOINT_ADVANCE' : 'STOPPED_WITH_ERROR';
  }
  try {
    maxfitWriteStatus_(properties, report);
  } catch (_) {
    report.status_write_failed = true;
    if (report.state === 'OK_CAUGHT_UP' ||
        report.state === 'OK_BACKLOG_REMAINS') {
      report.collection_state = report.state;
      report.state = 'DATA_OK_STATUS_WRITE_FAILED';
    }
  } finally {
    lock.releaseLock();
  }
  return report;
}

function maxfitBuildRows_(token, updates, existing, known, report) {
  var rows = [];
  updates.forEach(function (update) {
    var message = update.message || update.edited_message;
    if (!message || !message.chat ||
        String(message.chat.id) !== MAXFIT_CONFIG.chatId) {
      report.other_events_accounted++;
      return;
    }
    var id = String(update.update_id);
    report.last_verified_update_id = Math.max(
      report.last_verified_update_id === undefined ? -1 :
        report.last_verified_update_id, update.update_id
    );
    if (known[id]) {
      report.already_saved++;
      return;
    }
    if (!Number.isSafeInteger(message.date) || message.date <= 0 ||
        !Number.isSafeInteger(message.message_id)) {
      throw new Error('INVALID_MESSAGE_METADATA_STOP');
    }
    // --- v3: фото сохраняем до строки; сбой фото НЕ роняет пачку ---
    var photoUrl = '';
    var photoFailed = '';
    if (message.photo && message.photo.length) {
      var saved = maxfitSavePhoto_(token, id, message, report);
      if (saved && saved.failed) {
        photoFailed = saved.failed + ':' + id;
        report.photos_failed++;
      } else {
        photoUrl = saved;
      }
    }
    var text = typeof message.text === 'string' ? message.text :
      typeof message.caption === 'string' ? message.caption :
      message.photo ? '[фото]' :
      message.voice ? '[голосовое сообщение]' :
      message.video ? '[видео]' :
      message.document ? '[документ]' : '[сообщение без текста]';
    if (text.length > 49000) throw new Error('MESSAGE_TOO_LONG_NO_TRUNCATION');
    var edited = !!update.edited_message;
    var parent = message.reply_to_message;
    var reply = parent && parent.from && parent.from.is_bot === true ?
      String(parent.text || parent.caption || '').slice(0, 120) : '';
    if (edited) reply = reply ? 'edited; ' + reply : 'edited';
    var datetime = Utilities.formatDate(new Date(message.date * 1000),
      'Europe/Moscow', 'dd.MM.yyyy HH:mm');
    var metadata = {
      source: 'daily_collector',
      collector_version: MAXFIT_CONFIG.version,
      bot_id: report.actual_bot_id,
      chat_id: String(message.chat.id),
      message_id: message.message_id,
      event_type: edited ? 'edited_message' : 'message',
      edit_date: message.edit_date || null,
      ingested_at: report.checked_at_utc
    };
    if (photoUrl && message.photo && message.photo.length) {
      var best = message.photo[message.photo.length - 1];
      metadata.photo_file_id = best.file_id;
      metadata.photo_width = best.width;
      metadata.photo_height = best.height;
    }
    // --- v3.1: photo_file_id пишется ВСЕГДА при наличии фото, даже при сбое ---
    if (message.photo && message.photo.length) {
      var bestAny = message.photo[message.photo.length - 1];
      if (!metadata.photo_file_id) metadata.photo_file_id = bestAny.file_id;
      if (!metadata.photo_width) metadata.photo_width = bestAny.width;
      if (!metadata.photo_height) metadata.photo_height = bestAny.height;
    }
    var manual = existing.slice(1).filter(function (row) {
      return String(row[1] || '').indexOf('manual_recovery_') === 0 &&
        String(row[0] || '').slice(0, 10) === datetime.slice(0, 10) &&
        row[2] === text;
    });
    if (manual.length) {
      metadata.manual_recovery_candidates = manual.map(function (row) {
        return String(row[1]);
      });
      metadata.requires_reconciliation = true;
      report.manual_recovery_candidates++;
    }
    rows.push([datetime, id, text, reply,
      photoFailed ? 'photo_failed:' + photoFailed : '',
      JSON.stringify(metadata), photoUrl]);
    known[id] = true;
    report.saved_update_ids.push(update.update_id);
  });
  return rows;
}

function maxfitGetUpdates_(token, offset) {
  var url = 'https://api.telegram.org/bot' + token +
    '/getUpdates?limit=100&timeout=0';
  if (offset !== null) {
    if (!Number.isSafeInteger(offset) || offset <= 0) {
      throw new Error('INVALID_REQUEST_OFFSET_STOP');
    }
    url += '&offset=' + offset;
  }
  var response;
  try {
    response = UrlFetchApp.fetch(url, {
      method: 'get', muteHttpExceptions: true, followRedirects: false,
      validateHttpsCertificates: true
    });
  } catch (_) {
    throw new Error('TELEGRAM_FETCH_FAILED_DETAILS_WITHHELD');
  }
  var payload;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (_) {
    throw new Error('TELEGRAM_NON_JSON_RESPONSE');
  }
  if (response.getResponseCode() !== 200 || payload.ok !== true) {
    throw new Error('TELEGRAM_API_REJECTED_' + response.getResponseCode());
  }
  if (!Array.isArray(payload.result)) throw new Error('INVALID_UPDATES_RESULT');
  return payload.result;
}

function maxfitSheetsRequest_(action, range, body) {
  var url = 'https://sheets.googleapis.com/v4/spreadsheets/' +
    encodeURIComponent(MAXFIT_CONFIG.spreadsheetId) +
    '/values/' + encodeURIComponent(range);
  var method = 'get';
  if (action === 'append') {
    url += ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
    method = 'post';
  } else if (action === 'update') {
    url += '?valueInputOption=RAW';
    method = 'put';
  } else if (action !== 'get') {
    throw new Error('SHEETS_METHOD_NOT_ALLOWED');
  }
  var options = {
    method: method,
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
    muteHttpExceptions: true, followRedirects: false,
    validateHttpsCertificates: true
  };
  if (body !== null) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  var response;
  try {
    response = UrlFetchApp.fetch(url, options);
  } catch (_) {
    throw new Error('SHEETS_FETCH_FAILED_DETAILS_WITHHELD');
  }
  if (response.getResponseCode() < 200 ||
      response.getResponseCode() >= 300) {
    throw new Error('SHEETS_HTTP_' + response.getResponseCode());
  }
  try {
    return JSON.parse(response.getContentText());
  } catch (_) {
    throw new Error('SHEETS_NON_JSON_RESPONSE');
  }
}

function maxfitWriteStatus_(properties, report) {
  var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
  if (!spreadsheet.getSheetByName(MAXFIT_CONFIG.statusSheet)) {
    spreadsheet.insertSheet(MAXFIT_CONFIG.statusSheet);
  }
  var values = [
    ['key', 'value'],
    ['collector_version', MAXFIT_CONFIG.version],
    ['state', report.state],
    ['actual_bot_id', report.actual_bot_id || ''],
    ['last_run_at', report.checked_at_utc],
    ['last_run_source', report.last_run_source],
    ['last_successful_poll_at',
      properties.getProperty('MAXFIT_LAST_SUCCESSFUL_POLL_AT') || ''],
    ['last_saved_update_id',
      properties.getProperty('MAXFIT_LAST_SAVED_UPDATE_ID') || ''],
    ['next_offset', properties.getProperty('MAXFIT_NEXT_OFFSET') || ''],
    ['backlog_remaining', report.backlog_remaining === null ? 'unknown' :
      String(report.backlog_remaining)],
    ['last_error_code', report.error_code || ''],
    ['saved_in_last_run', String(report.saved)],
    ['already_saved_in_last_run', String(report.already_saved)],
    ['photos_saved_in_last_run', String(report.photos_saved || 0)],
    ['photos_reused_in_last_run', String(report.photo_reused || 0)],
    ['other_events_accounted', String(report.other_events_accounted)],
    ['autocollect_enabled',
      properties.getProperty('MAXFIT_COLLECTOR_ENABLED') || 'false'],
    ['trigger_installed',
      properties.getProperty('MAXFIT_TRIGGER_ID') ? 'true' : 'false'],
    ['photo_folder', MAXFIT_CONFIG.photoFolderName],
    ['interval_minutes', '5']
  ];
  maxfitSheetsRequest_('update',
    MAXFIT_CONFIG.statusSheet + '!A1:B' + values.length,
    {majorDimension: 'ROWS', values: values});
}

function maxfitSafeError_(error) {
  var message = error && error.message;
  return typeof message === 'string' &&
    /^[A-Z][A-Z0-9_]{2,100}$/.test(message) ?
    message : 'UNEXPECTED_ERROR_DETAILS_WITHHELD';
}

/**
 * v3.1: повторная попытка сохранить провалившиеся фото. Читает msg_log,
 * находит строки с note='photo_failed:*', достаёт photo_file_id из metadata,
 * качает и пишет ссылку в G, зачищает note. Запускать вручную после замены
 * файла: maxfitRetryFailedPhotos(). Фото без photo_file_id (сбитые v3 до
 * v3.1) неповторимы — Telegram не отдаёт их повторно, getUpdates ушёл вперёд.
 */
function maxfitRetryFailedPhotos() {
  var report = {checked_at_utc: new Date().toISOString(),
    retried: 0, recovered: 0, unrecoverable: 0, state: 'RETRY_RUN'};
  var properties = PropertiesService.getScriptProperties();
  var token = (properties.getProperty('MAXFIT_TELEGRAM_TOKEN') || '').trim();
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    report.state = 'MISSING_OR_MALFORMED_CREDENTIAL';
    return report;
  }
  var rows = maxfitSheetsRequest_('get', 'msg_log!A2:G', null).values || [];
  var folder = maxfitPhotoFolder_(false);
  rows.forEach(function (row, index) {
    if (index >= rows.length) return;
    var note = String(row[4] || ''); // E: processed_by-колонка, сюда пишет photo_failed
    if (note.indexOf('photo_failed:') !== 0) return;
    report.retried++;
    var updateId = String(row[1] || '');
    var md = {};
    try { md = JSON.parse(row[5] || '{}'); } catch (_) {} // F: metadata JSON
    var fileId = md.photo_file_id;
    if (!fileId) { report.unrecoverable++; return; }
    var fileName = 'photo_' + updateId + '_' + (md.message_id || 'x') + '.jpg';
    var info = maxfitGetFile_(token, fileId);
    if (info.failed) { report.unrecoverable++; return; }
    var fileUrl = 'https://api.telegram.org/file/bot' + token + '/' + info.file_path;
    try {
      var response = UrlFetchApp.fetch(fileUrl, {
        method: 'get', muteHttpExceptions: true, followRedirects: false,
        validateHttpsCertificates: true
      });
      if (response.getResponseCode() !== 200) throw new Error('PHOTO_DOWNLOAD_FAILED');
      var file = folder.createFile(response.getBlob());
      file.setName(fileName);
      if (MAXFIT_CONFIG.photoShare) {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      }
      var url = 'https://drive.google.com/uc?export=download&id=' + file.getId();
      var rowNum = index + 2; // строка листа (A2:G + смещение)
      maxfitSheetsRequest_('update', 'msg_log!G' + rowNum + ':G' + rowNum,
        {values: [[url]]});
      maxfitSheetsRequest_('update', 'msg_log!F' + rowNum + ':F' + rowNum,
        {values: [['photo_recovered:' + note.replace('photo_failed:', '')]]});
      report.recovered++;
    } catch (_) {
      report.unrecoverable++;
    }
  });
  report.state = report.recovered ? 'RETRY_DONE' :
    (report.retried ? 'RETRY_NO_LUCK' : 'NOTHING_TO_RETRY');
  console.log(JSON.stringify(report, null, 2));
  return report;
}
