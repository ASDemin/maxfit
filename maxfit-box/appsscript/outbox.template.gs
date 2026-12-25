/**
 * MaxFitOutbox v2 (daily_report) - REPLACE the ENTIRE MaxFitOutbox file with
 * this code. Do not replace Код.gs or MaxFitCollector (v1 or v2 both work:
 * this file only uses their MAXFIT_CONFIG, maxfitReadOnlyRequest_,
 * maxfitSheetsRequest_).
 *
 * Already installed? Just save this file. Do NOT run installMaxFitOutbox
 * again - the every-minute trigger and Script Properties stay as they are.
 * Fresh install (new project): run installMaxFitOutbox once.
 *
 * Delivery windows (Europe/Moscow), sender ticks every minute:
 *   09:00-09:59      kind=workout         job_key workout:YYYY-MM-DD
 *   22:30-23:59      kind=daily_report    job_key daily-report:YYYY-MM-DD
 *   Sun 21:00-23:59  kind=weekly_summary  job_key weekly-summary:YYYY-MM-DD
 * Apps Script trigger timing is best effort, not a real-time guarantee.
 */
var MAXFIT_OUTBOX = {
  sheet: 'telegram_outbox',
  statusSheet: '_maxfit_outbox_status',
  version: 'outbox-v2',
  maxSendsPerRun: 5,
  headers: ['job_key', 'kind', 'scheduled_at_msk', 'workout_date', 'text',
    'status', 'telegram_message_id', 'sent_at_utc', 'error_code',
    'attempt_id', 'sending_started_at_utc', 'actual_bot_id']
};

function installMaxFitOutbox() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return {state: 'INSTALLER_BUSY_NOT_RUN'};
  var report = maxfitOutboxReport_('installation');
  try {
    var properties = PropertiesService.getScriptProperties();
    maxfitOutboxIdentity_(properties);
    report.actual_bot_id = MAXFIT_CONFIG.botId;
    var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
    if (!spreadsheet.getSheetByName(MAXFIT_OUTBOX.sheet)) {
      spreadsheet.insertSheet(MAXFIT_OUTBOX.sheet);
      maxfitSheetsRequest_('update', MAXFIT_OUTBOX.sheet + '!A1:L1',
        {values: [MAXFIT_OUTBOX.headers]});
    }
    var rows = maxfitOutboxRead_();
    var triggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
      return trigger.getHandlerFunction() === 'maxfitOutboxTick';
    });
    if (triggers.length > 1) {
      throw new Error('MULTIPLE_OUTBOX_TRIGGERS_REVIEW_REQUIRED');
    }
    properties.setProperty('MAXFIT_OUTBOX_ENABLED', 'true');
    var trigger;
    if (!triggers.length) {
      try {
        trigger = ScriptApp.newTrigger('maxfitOutboxTick')
          .timeBased().everyMinutes(1).create();
      } catch (_) {
        throw new Error('OUTBOX_TRIGGER_CREATE_UNCERTAIN_RECONCILE');
      }
    } else {
      trigger = triggers[0];
    }
    properties.setProperty('MAXFIT_OUTBOX_TRIGGER_ID', trigger.getUniqueId());
    report.state = 'OUTBOX_INSTALLED_NO_MESSAGES_SENT';
    report.trigger_count = 1;
    report.interval_minutes = 1;
    report.pending_jobs = rows.filter(function (row) {
      return row[5] === 'pending';
    }).length;
    maxfitOutboxWriteStatus_(report);
  } catch (error) {
    report.state = 'OUTBOX_INSTALLATION_INCOMPLETE';
    report.error_code = maxfitSafeError_(error);
  } finally {
    lock.releaseLock();
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function previewMaxFitOutbox() {
  var report = maxfitOutboxReport_('preview');
  try {
    maxfitOutboxIdentity_(PropertiesService.getScriptProperties());
    report.actual_bot_id = MAXFIT_CONFIG.botId;
    report.jobs = maxfitOutboxRead_().filter(function (row) {
      return row[5] === 'pending';
    }).slice(0, 10).map(function (row) {
      var issue = maxfitValidateOutboxJob_(row);
      return {job_key: row[0], kind: row[1], scheduled_at_msk: row[2],
        workout_date: row[3], text_length: String(row[4] || '').length,
        validation: issue || 'OK'};
    });
    report.state = 'PREVIEW_NO_MESSAGES_SENT';
  } catch (error) {
    report.state = 'PREVIEW_FAILED';
    report.error_code = maxfitSafeError_(error);
  }
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function maxfitOutboxTick(event) {
  var properties = PropertiesService.getScriptProperties();
  if (properties.getProperty('MAXFIT_OUTBOX_ENABLED') !== 'true') {
    return {state: 'OUTBOX_DISABLED'};
  }
  var now = new Date();
  var localDate = Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd');
  var localHour = Number(Utilities.formatDate(now, 'Europe/Moscow', 'HH'));
  var localMinute = Number(Utilities.formatDate(now, 'Europe/Moscow', 'mm'));
  var weekday = new Date(localDate + 'T12:00:00Z').getUTCDay();
  var sunday = weekday === 0;
  var dailyReportWindow = localHour === 22 && localMinute >= 30 || localHour === 23;
  // Most minute ticks make no network requests. Only the approved delivery
  // windows read Sheets: mornings (workouts), 22:30-23:59 (daily reports),
  // plus Sunday evening for the weekly summary.
  if (localHour !== 9 && !(sunday && localHour >= 21) && !dailyReportWindow) {
    return {state: 'OUTSIDE_DELIVERY_WINDOW_NO_NETWORK'};
  }
  var report = maxfitDispatchOutbox_(now,
    event && event.triggerUid ? 'time_trigger' : 'manual_window_tick');
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function maxfitDispatchOutbox_(now, source) {
  var report = maxfitOutboxReport_(source, now);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    report.state = 'OUTBOX_BUSY_NOT_RUN';
    return report;
  }
  try {
    var properties = PropertiesService.getScriptProperties();
    var token = maxfitOutboxIdentity_(properties);
    report.actual_bot_id = MAXFIT_CONFIG.botId;
    var rows = maxfitOutboxRead_();
    var counts = {};
    rows.forEach(function (row) {
      if (row[0]) counts[String(row[0])] = (counts[String(row[0])] || 0) + 1;
    });
    var today = Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd');
    var localHour = Number(Utilities.formatDate(now, 'Europe/Moscow', 'HH'));
    var localMinute = Number(Utilities.formatDate(now, 'Europe/Moscow', 'mm'));
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var number = i + 2;
      var status = row[5];
      if (status === 'sending') {
        var started = Date.parse(String(row[10] || ''));
        if (!Number.isFinite(started) ||
            now.getTime() - started > 10 * 60 * 1000) {
          maxfitOutboxSetDelivery_(number, [
            'unknown', row[6] || '', row[7] || '',
            'PREVIOUS_SEND_RESULT_UNKNOWN_REVIEW_NO_AUTO_RETRY',
            row[9] || '', row[10] || '', row[11] || ''
          ]);
          report.unknown++;
        }
        continue;
      }
      if (status === 'unknown') {
        report.unknown++;
        continue;
      }
      if (status !== 'pending') continue;
      report.pending_seen++;
      if (row[6] || row[7] || row[9] || row[10]) {
        maxfitOutboxSetDelivery_(number, [
          'unknown', row[6] || '', row[7] || '',
          'PENDING_WITH_ATTEMPT_METADATA_REVIEW_NO_AUTO_RETRY',
          row[9] || '', row[10] || '', row[11] || ''
        ]);
        report.unknown++;
        continue;
      }
      var issue = maxfitValidateOutboxJob_(row);
      if (counts[String(row[0])] !== 1) issue = 'DUPLICATE_JOB_KEY_REVIEW';
      if (issue) {
        maxfitOutboxSetDelivery_(number,
          ['failed', '', '', issue, '', '', '']);
        report.failed++;
        continue;
      }
      var due = Date.parse(String(row[2]));
      if (due > now.getTime()) continue;
      var workout = row[1] === 'workout';
      var isDaily = row[1] === 'daily_report';
      if ((workout && row[3] < today) ||
          (!workout && !isDaily && now.getTime() - due > 48 * 60 * 60 * 1000) ||
          (isDaily && row[3] !== today)) {
        maxfitOutboxSetDelivery_(number,
          ['expired', '', '', 'PAST_DELIVERY_DAY_NOT_SENT', '', '', '']);
        report.expired++;
        continue;
      }
      if (workout && (row[3] !== today || localHour !== 9)) continue;
      if (isDaily && (row[3] !== today ||
          !(localHour === 22 && localMinute >= 30 || localHour === 23))) continue;
      if (report.attempted >= MAXFIT_OUTBOX.maxSendsPerRun) continue;
      var attemptId = Utilities.getUuid();
      var sendingAt = new Date().toISOString();
      // The claim is written AND verified before making the Telegram request.
      maxfitOutboxSetDelivery_(number,
        ['sending', '', '', '', attemptId, sendingAt, MAXFIT_CONFIG.botId]);
      report.attempted++;
      var sent = maxfitOutboxSend_(token, String(row[4]));
      if (sent.state !== 'sent') {
        maxfitOutboxSetDelivery_(number, [
          sent.state, '', '', sent.error_code, attemptId, sendingAt,
          sent.actual_bot_id || MAXFIT_CONFIG.botId
        ]);
        if (sent.state === 'unknown') report.unknown++;
        else report.failed++;
        continue;
      }
      try {
        maxfitOutboxSetDelivery_(number, [
          'sent', String(sent.message_id), new Date().toISOString(), '',
          attemptId, sendingAt, sent.actual_bot_id
        ]);
        report.sent++;
        report.sent_job_keys.push(String(row[0]));
      } catch (_) {
        // Telegram may already have delivered. Leave sending/sent as stored:
        // never reset to pending or send again automatically.
        report.unknown++;
        report.error_code = 'DELIVERY_SENT_RECORD_UNCERTAIN_NO_AUTO_RETRY';
        break;
      }
    }
    report.state = report.unknown ? 'OUTBOX_REVIEW_REQUIRED' :
      report.failed ? 'OUTBOX_JOBS_FAILED_REVIEW' : 'OUTBOX_OK';
  } catch (error) {
    report.state = 'OUTBOX_STOPPED_WITH_ERROR';
    report.error_code = maxfitSafeError_(error);
  }
  try {
    maxfitOutboxWriteStatus_(report);
  } catch (_) {
    report.status_write_failed = true;
  } finally {
    lock.releaseLock();
  }
  return report;
}

function maxfitOutboxReport_(source, now) {
  return {
    checked_at_utc: (now || new Date()).toISOString(),
    state: 'NOT_STARTED', last_run_source: source,
    sender_version: MAXFIT_OUTBOX.version,
    actual_bot_id: '',
    attempted: 0, sent: 0, unknown: 0, failed: 0, expired: 0,
    pending_seen: 0, sent_job_keys: []
  };
}

function maxfitOutboxIdentity_(properties) {
  var token = (properties.getProperty('MAXFIT_TELEGRAM_TOKEN') || '').trim();
  if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('MISSING_OR_MALFORMED_CREDENTIAL');
  }
  var me = maxfitReadOnlyRequest_(token, 'getMe');
  if (!me.ok || !me.result || me.result.is_bot !== true) {
    throw new Error('OUTBOX_IDENTITY_CHECK_FAILED');
  }
  if (String(me.result.id) !== MAXFIT_CONFIG.botId) {
    throw new Error('OUTBOX_WRONG_BOT_STOP');
  }
  return token;
}

function maxfitOutboxRead_() {
  var values = maxfitSheetsRequest_('get',
    MAXFIT_OUTBOX.sheet + '!A:L', null).values || [];
  if (!values.length || MAXFIT_OUTBOX.headers.some(function (header, i) {
    return values[0][i] !== header;
  })) throw new Error('OUTBOX_HEADERS_MISMATCH_STOP');
  return values.slice(1);
}

function maxfitValidateOutboxJob_(row) {
  if (!row[0] || typeof row[0] !== 'string') return 'INVALID_JOB_KEY';
  if (row[1] !== 'workout' && row[1] !== 'weekly_summary' &&
      row[1] !== 'daily_report') {
    return 'INVALID_JOB_KIND';
  }
  var scheduled = String(row[2] || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+03:00$/.test(scheduled) ||
      !Number.isFinite(Date.parse(scheduled))) return 'INVALID_MOSCOW_DATETIME';
  var roundTrip = Utilities.formatDate(new Date(scheduled),
    'Europe/Moscow', "yyyy-MM-dd'T'HH:mm:ss");
  if (roundTrip !== scheduled.slice(0, 19)) return 'INVALID_CALENDAR_DATETIME';
  if (typeof row[4] !== 'string' || !row[4].trim() || row[4].length > 4096) {
    return 'TEXT_MISSING_OR_TOO_LONG_NO_TRUNCATION';
  }
  if (row[1] === 'workout') {
    if (row[3] !== scheduled.slice(0, 10) ||
        scheduled.slice(11, 19) !== '09:00:00' ||
        row[0] !== 'workout:' + row[3]) {
      return 'WORKOUT_MUST_MATCH_DATE_AND_0900';
    }
  } else if (row[1] === 'weekly_summary') {
    var day = new Date(scheduled.slice(0, 10) + 'T12:00:00Z').getUTCDay();
    if (day !== 0 || scheduled.slice(11, 19) !== '21:00:00') {
      return 'WEEKLY_SUMMARY_MUST_BE_SUNDAY_2100';
    }
    var monday = new Date(scheduled.slice(0, 10) + 'T12:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - 6);
    if (row[0] !== 'weekly-summary:' + monday.toISOString().slice(0, 10)) {
      return 'WEEKLY_SUMMARY_KEY_MUST_MATCH_WEEK_START';
    }
  } else { // daily_report
    if (scheduled.slice(11, 19) !== '22:30:00' ||
        row[0] !== 'daily-report:' + scheduled.slice(0, 10) ||
        row[3] !== scheduled.slice(0, 10)) {
      return 'DAILY_REPORT_MUST_MATCH_DATE_AND_2230';
    }
  }
  return '';
}

function maxfitOutboxSetDelivery_(number, values) {
  var range = MAXFIT_OUTBOX.sheet + '!F' + number + ':L' + number;
  maxfitSheetsRequest_('update', range, {values: [values]});
  var stored = maxfitSheetsRequest_('get', range, null).values || [];
  var actual = stored[0] || [];
  // Sheets omits trailing empty cells, so compare with explicit padding.
  for (var i = 0; i < 7; i++) {
    if (String(actual[i] === undefined ? '' : actual[i]) !== String(values[i])) {
      throw new Error('OUTBOX_DELIVERY_STATE_NOT_VERIFIED_STOP');
    }
  }
}

function maxfitOutboxSend_(token, text) {
  var response;
  try {
    response = UrlFetchApp.fetch(
      'https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'post', contentType: 'application/json',
        payload: JSON.stringify({
          chat_id: MAXFIT_CONFIG.chatId,
          text: text,
          link_preview_options: {is_disabled: true}
        }),
        muteHttpExceptions: true, followRedirects: false,
        validateHttpsCertificates: true
      }
    );
  } catch (_) {
    return {state: 'unknown', error_code: 'TELEGRAM_SEND_TRANSPORT_UNKNOWN'};
  }
  var status = response.getResponseCode();
  var payload;
  try {
    payload = JSON.parse(response.getContentText());
  } catch (_) {
    return {state: 'unknown', error_code: 'TELEGRAM_SEND_NON_JSON_UNKNOWN'};
  }
  if (status >= 500) {
    return {state: 'unknown', error_code: 'TELEGRAM_SEND_SERVER_UNKNOWN_' + status};
  }
  if (status !== 200 || payload.ok !== true) {
    return {state: 'failed', error_code: 'TELEGRAM_SEND_REJECTED_' + status};
  }
  var result = payload.result;
  if (!result || !Number.isSafeInteger(result.message_id) ||
      !result.from || String(result.from.id) !== MAXFIT_CONFIG.botId ||
      !result.chat || String(result.chat.id) !== MAXFIT_CONFIG.chatId) {
    return {state: 'unknown', error_code: 'TELEGRAM_SEND_IDENTITY_UNCONFIRMED'};
  }
  return {state: 'sent', message_id: result.message_id,
    actual_bot_id: String(result.from.id)};
}

function maxfitOutboxWriteStatus_(report) {
  var spreadsheet = SpreadsheetApp.openById(MAXFIT_CONFIG.spreadsheetId);
  if (!spreadsheet.getSheetByName(MAXFIT_OUTBOX.statusSheet)) {
    spreadsheet.insertSheet(MAXFIT_OUTBOX.statusSheet);
  }
  var properties = PropertiesService.getScriptProperties();
  var values = [
    ['key', 'value'],
    ['sender_version', MAXFIT_OUTBOX.version],
    ['state', report.state],
    ['last_run_at', report.checked_at_utc],
    ['last_run_source', report.last_run_source],
    ['actual_bot_id', report.actual_bot_id],
    ['sent_in_last_run', String(report.sent)],
    ['unknown_in_last_run', String(report.unknown)],
    ['failed_in_last_run', String(report.failed)],
    ['expired_in_last_run', String(report.expired)],
    ['last_error_code', report.error_code || ''],
    ['enabled', properties.getProperty('MAXFIT_OUTBOX_ENABLED') || 'false'],
    ['trigger_installed',
      properties.getProperty('MAXFIT_OUTBOX_TRIGGER_ID') ? 'true' : 'false'],
    ['target_workout_time_msk', '09:00'],
    ['window_msk', '09:00-09:59 daily; 22:30-23:59 daily_report; 21:00-23:59 Sunday'],
    ['interval_minutes_in_window', '1']
  ];
  maxfitSheetsRequest_('update',
    MAXFIT_OUTBOX.statusSheet + '!A1:B' + values.length, {values: values});
}
