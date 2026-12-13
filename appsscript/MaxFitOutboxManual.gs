/**
 * ADD as a NEW file "MaxFitOutboxManual" in the SAME Apps Script project
 * (там уже есть Код.gs, MaxFitCollector.gs, MaxFitOutbox.gs).
 *
 * Что делает: ОДНОРАЗОВО отправляет pending-тренировки (kind=workout), у которых
 * workout_date == сегодня, НЕ глядя на окно 09:00–09:59. Нужно, если тренировка
 * была записана в telegram_outbox позже утреннего окна и штатный тик её уже не
 * отправит (на следующий день строка помечается expired).
 *
 * Использует существующие помощники из MaxFitOutbox.gs и конфиг из Код.gs:
 * MAXFIT_CONFIG, maxfitOutboxIdentity_, maxfitOutboxRead_,
 * maxfitValidateOutboxJob_, maxfitOutboxSetDelivery_, maxfitOutboxSend_,
 * MAXFIT_OUTBOX. Логика записи статуса идентична штатному отправителю:
 * claim + verify перед запросом, при отказе Telegram — failed/unknown,
 * без автоповтора. Существующая логика окна не меняется.
 *
 * Как запустить: открыть редактор Apps Script → выбрать функцию
 * maxfitOutboxSendTodayWorkoutsNow → Run. При первом запуске Google попросит
 * авторизацию — одобрить. Результат — JSON в логе выполнения.
 */
function maxfitOutboxSendTodayWorkoutsNow() {
  var properties = PropertiesService.getScriptProperties();
  if (properties.getProperty('MAXFIT_OUTBOX_ENABLED') !== 'true') {
    console.log(JSON.stringify({ state: 'OUTBOX_DISABLED' }, null, 2));
    return { state: 'OUTBOX_DISABLED' };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log(JSON.stringify({ state: 'OUTBOX_BUSY_NOT_RUN' }, null, 2));
    return { state: 'OUTBOX_BUSY_NOT_RUN' };
  }
  var sent = 0, failed = 0, skippedCap = 0;
  try {
    var token = maxfitOutboxIdentity_(properties);
    var now = new Date();
    var today = Utilities.formatDate(now, 'Europe/Moscow', 'yyyy-MM-dd');
    var rows = maxfitOutboxRead_();
    var counts = {};
    rows.forEach(function (row) {
      if (row[0]) counts[String(row[0])] = (counts[String(row[0])] || 0) + 1;
    });
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var number = i + 2;
      if (row[1] !== 'workout' || row[5] !== 'pending' || row[3] !== today) continue;
      var issue = maxfitValidateOutboxJob_(row);
      if (counts[String(row[0])] !== 1) issue = 'DUPLICATE_JOB_KEY_REVIEW';
      if (issue) {
        maxfitOutboxSetDelivery_(number, ['failed', '', '', issue, '', '', '']);
        failed++;
        continue;
      }
      if (sent >= MAXFIT_OUTBOX.maxSendsPerRun) {
        skippedCap++;
        continue;
      }
      var attemptId = Utilities.getUuid();
      var sendingAt = new Date().toISOString();
      maxfitOutboxSetDelivery_(number,
        ['sending', '', '', '', attemptId, sendingAt, MAXFIT_CONFIG.botId]);
      var result = maxfitOutboxSend_(token, String(row[4]));
      if (result.state !== 'sent') {
        maxfitOutboxSetDelivery_(number, [
          result.state, '', '', result.error_code, attemptId, sendingAt,
          result.actual_bot_id || MAXFIT_CONFIG.botId
        ]);
        failed++;
        continue;
      }
      maxfitOutboxSetDelivery_(number, [
        'sent', String(result.message_id), new Date().toISOString(), '',
        attemptId, sendingAt, result.actual_bot_id
      ]);
      sent++;
    }
    var report = {
      state: sent ? 'MANUAL_SEND_OK' :
        failed ? 'MANUAL_SEND_FAILED_REVIEW' : 'NOTHING_TO_SEND_TODAY',
      workout_date: today,
      sent: sent, failed: failed, skipped_daily_cap: skippedCap
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  } catch (error) {
    var report = {
      state: 'MANUAL_SEND_STOPPED_WITH_ERROR',
      sent: sent, failed: failed,
      error_code: String(error && error.message || error)
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    lock.releaseLock();
  }
}
