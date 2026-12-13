#!/usr/bin/env python3
"""MaxFit engine: helper functions for reading/writing the live sheet.
Used by cron-triggered agent turns and the catch-up script.

CLI:
  python3 -I maxfit_engine.py gather_evening     # JSON to stdout: context for evening cycle
  python3 -I maxfit_engine.py gather_weekly      # JSON to stdout: context for weekly cycle
  python3 -I maxfit_engine.py status             # print machine state
  python3 -I maxfit_engine.py write <file.json>  # apply writes from a JSON spec

Importable: connect(), gather_evening(sh), append_outbox(sh, job), etc.
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

import gspread

SA_KEY = "/home/z/my-project/upload/language-tutor-491410-41e264d2e64a.json"
SHEET_ID = "1kNK5I9lWrnE25BYIyf6OuNQ0qrzkWRU3JZdJsDOWA-4"
MSK = timezone(timedelta(hours=3))

def connect():
    gc = gspread.service_account(filename=SA_KEY)
    return gc.open_by_key(SHEET_ID)

def _vals(sh, name, rng):
    return sh.worksheet(name).get_values(rng)

def now_msk_iso():
    return datetime.now(MSK).strftime("%Y-%m-%dT%H:%M:%S+03:00")

def today_msk():
    return datetime.now(MSK).strftime("%Y-%m-%d")

# ---------------------------------------------------------------- gather
def gather_evening(sh):
    today = today_msk()
    tomorrow = (datetime.now(MSK) + timedelta(days=1)).strftime("%Y-%m-%d")
    # new (unprocessed) msg_log; col G = photo_url (коллектор v2)
    ml = _vals(sh, "msg_log", "A1:G")
    new_msgs = [{"datetime": r[0], "update_id": r[1], "text": r[2],
                 "reply_to": r[3] if len(r) > 3 else "",
                 "processed_by": r[4] if len(r) > 4 else "",
                 "photo_url": r[6] if len(r) > 6 else ""}
                for r in ml[1:] if (len(r) > 4 and not r[4])]
    photo_msgs = [m for m in new_msgs if m["photo_url"]]
    try:
        fl = _vals(sh, "food_log", "A1:J")
        food_today = [r for r in fl[1:] if r and r[0] == today]
    except gspread.WorksheetNotFound:
        food_today = []
    cp = _vals(sh, "current_plan", "A1:F")
    plan_today = [r for r in cp[1:] if r[1] == today]
    plan_tomorrow = [r for r in cp[1:] if r[1] == tomorrow]
    dl = _vals(sh, "daily_log", "A1:K")
    dl_today = [r for r in dl[1:] if r[0] == today]
    wo = _vals(sh, "workouts", "A1:I")
    since = (datetime.now(MSK) - timedelta(days=7)).strftime("%Y-%m-%d")
    recent_facts = [r for r in wo[1:] if r[0] >= since]
    state = dict(_vals(sh, "state", "A1:B")[1:])
    # exercise_index: filter by tomorrow's gym + banned
    gym_tomorrow = state.get("current_gym_week", "")
    ei = _vals(sh, "exercise_index", "A1:I")
    ex_idx = [{"name": r[0], "aliases": r[1], "uses": r[2], "last_weight": r[3],
               "last_date": r[4], "office": r[5], "home": r[6],
               "banned": r[7], "review": r[8]}
              for r in ei[1:] if r[0]]
    return {"today": today, "tomorrow": tomorrow, "gym_tomorrow": gym_tomorrow,
            "new_msgs": new_msgs, "photo_msgs": photo_msgs,
            "plan_today": plan_today, "plan_tomorrow": plan_tomorrow,
            "daily_log_today": dl_today, "recent_facts": recent_facts,
            "food_log_today": food_today,
            "state": state, "exercise_index": ex_idx}

def gather_weekly(sh):
    today = today_msk()
    # current week monday
    now = datetime.now(MSK)
    monday_this = (now - timedelta(days=now.weekday())).strftime("%Y-%m-%d")
    monday_next = (now - timedelta(days=now.weekday()) + timedelta(days=7)).strftime("%Y-%m-%d")
    state = dict(_vals(sh, "state", "A1:B")[1:])
    goals = _vals(sh, "цели", "A1:G")[1:]
    gh = _vals(sh, "goal_history", "A1:F")[1:][-10:]
    wsum = _vals(sh, "weekly_summary", "A1:G")[1:][-8:]
    wo = _vals(sh, "workouts", "A1:I")
    since = (now - timedelta(days=14)).strftime("%Y-%m-%d")
    facts_14d = [r for r in wo[1:] if r[0] >= since]
    cp = _vals(sh, "current_plan", "A1:F")
    plan_this_week = [r for r in cp[1:] if r[0] == monday_this]
    ei = _vals(sh, "exercise_index", "A1:I")
    banned = [{"name": r[0], "reason": r[7]} for r in ei[1:] if r[0] and len(r) > 7 and r[7]]
    wp = _vals(sh, "week_plan", "A1:F")
    recent_rot = {}
    for r in wp[1:]:
        if r[0] >= (now - timedelta(days=21)).strftime("%Y-%m-%d"):
            recent_rot.setdefault(r[0], []).append({"day": r[1], "wd": r[2], "group": r[3], "status": r[4]})
    dl = _vals(sh, "daily_log", "A1:K")
    dl_7d = [r for r in dl[1:] if r[0] >= (now - timedelta(days=7)).strftime("%Y-%m-%d")]
    try:
        fl = _vals(sh, "food_log", "A1:J")
        food_7d = [r for r in fl[1:] if r and r[0] >= (now - timedelta(days=7)).strftime("%Y-%m-%d")]
    except gspread.WorksheetNotFound:
        food_7d = []
    return {"today": today, "monday_this": monday_this, "monday_next": monday_next,
            "state": state, "goals": goals, "goal_history": gh,
            "weekly_summary_last8": wsum, "facts_14d": facts_14d,
            "plan_this_week": plan_this_week, "banned_exercises": banned,
            "recent_rotation": recent_rot, "daily_log_7d": dl_7d,
            "food_log_7d": food_7d}

# ---------------------------------------------------------------- write
def mark_msg_processed(sh, update_ids, marker):
    """Set processed_by (col E) for given update_ids. marker like 'zcode:2026-11-21T22:00'."""
    if not update_ids:
        return 0
    ml = sh.worksheet("msg_log")
    vals = ml.get_values("A2:F")
    id_to_row = {}
    for i, r in enumerate(vals, start=2):
        if r[1]:
            id_to_row[str(r[1])] = i
    n = 0
    for uid in update_ids:
        row = id_to_row.get(str(uid))
        if row:
            ml.update_acell(f"E{row}", marker)
            n += 1
    return n

def update_current_plan_status(sh, day_date, status, note):
    cp = sh.worksheet("current_plan")
    vals = cp.get_values("A2:F")
    for i, r in enumerate(vals, start=2):
        if r[1] == day_date:
            cp.update_acell(f"E{i}", status)
            if note is not None:
                cp.update_acell(f"F{i}", note)
            return True
    return False

def update_daily_log(sh, day_date, fields):
    """fields: dict of {col_letter: value} for columns A-K."""
    dl = sh.worksheet("daily_log")
    vals = dl.get_values("A2:K")
    for i, r in enumerate(vals, start=2):
        if r[0] == day_date:
            for col, val in fields.items():
                dl.update_acell(f"{col}{i}", str(val))
            return True
    return False

def append_daily_log_rows(sh, rows):
    """rows: list of 11-col lists [date, location, sleep_h, sleep_score, wellbeing,
    pain_notes, workout_planned, workout_done, workout_type, feedback, notes].
    Appends only rows whose date is not already present."""
    if not rows:
        return 0
    dl = sh.worksheet("daily_log")
    existing = [r[0] for r in _vals(sh, "daily_log", "A2:A") if r]
    new_rows = [list(r) for r in rows if r[0] not in existing]
    if not new_rows:
        return 0
    dl.append_rows(new_rows, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return len(new_rows)

def append_workouts_facts(sh, facts):
    """facts: list of [date, gym, muscle_group, exercise, sets, reps, weight_kg, superset, note]."""
    if not facts:
        return 0
    wo = sh.worksheet("workouts")
    wo.append_rows(facts, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return len(facts)

def append_outbox(sh, job):
    """job: dict with job_key, kind, scheduled_at_msk, workout_date, text. Idempotent on job_key.
    ВАЖНО (валидатор MaxFitOutbox.gs): для kind=workout ключ обязан быть РОВНО
    'workout:' + workout_date и уникальным на дату (counts===1, строка 283) —
    суффиксы вида '-r2' отбраковываются (WORKOUT_MUST_MATCH_DATE_AND_0900).
    Повторный пуш на ту же дату = перезапись существующей строки, не новый ключ."""
    if not job.get("job_key"):
        raise ValueError("job_key required")
    ob = sh.worksheet("telegram_outbox")
    existing = _vals(sh, "telegram_outbox", "A2:A")
    keys = [r[0] for r in existing if r]
    if job["job_key"] in keys:
        return {"skipped": True, "reason": "job_key exists", "job_key": job["job_key"]}
    row = [job["job_key"], job["kind"], job["scheduled_at_msk"], job.get("workout_date", ""),
           job["text"], "pending", "", "", "", "", "", ""]
    # RAW: при USER_ENTERED Sheets превращает workout_date '2026-12-02' в дату-ячейку,
    # в Apps Script это Date, и валидатор отправителя (строгое строковое сравнение
    # workout_date с датой scheduled_at) отбраковывает строку — см. инцидент 02.12.
    ob.append_rows([row], value_input_option="RAW", insert_data_option="INSERT_ROWS")
    return {"appended": True, "job_key": job["job_key"]}

def append_weekly_summary(sh, row):
    """row: [week_start, planned, done, adherence, top_progress, top_issue, carryover]. Idempotent on week_start."""
    ws = sh.worksheet("weekly_summary")
    existing = _vals(sh, "weekly_summary", "A2:A")
    keys = [r[0] for r in existing if r]
    if row[0] in keys:
        return {"skipped": True, "reason": "week_start exists", "week_start": row[0]}
    ws.append_rows([row], value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return {"appended": True, "week_start": row[0]}

def update_outbox_text(sh, job_key, new_text):
    """Правка ТЕКСТА pending-строки outbox (слой ревью агента поверх планировщика).
    Отправленные/ошибочные строки не трогаем. Возвращает dict с ok."""
    if not new_text or not (1 <= len(new_text) <= 4096):
        return {"ok": False, "reason": "text length must be 1..4096"}
    ob = sh.worksheet("telegram_outbox")
    vals = _vals(sh, "telegram_outbox", "A2:F")
    for i, r in enumerate(vals, start=2):
        if r and r[0] == job_key:
            status = r[5] if len(r) > 5 else ""
            if status != "pending":
                return {"ok": False, "reason": f"status={status}, редактируется только pending"}
            ob.update_acell(f"E{i}", new_text)
            return {"ok": True, "job_key": job_key}
    return {"ok": False, "reason": "job_key not found"}


def update_weekly_summary(sh, week_start, fields):
    """Уточнение существующей строки weekly_summary (ревью агента).
    fields: {planned|done|adherence|top_progress|top_issue|carryover: value}."""
    col_map = {"planned": "B", "done": "C", "adherence": "D",
               "top_progress": "E", "top_issue": "F", "carryover": "G"}
    ws = sh.worksheet("weekly_summary")
    vals = _vals(sh, "weekly_summary", "A2:A")
    for i, r in enumerate(vals, start=2):
        if r and r[0] == week_start:
            n = 0
            for k, v in fields.items():
                if k in col_map:
                    ws.update_acell(f"{col_map[k]}{i}", str(v))
                    n += 1
            return {"ok": True, "week_start": week_start, "updated": n}
    return {"ok": False, "reason": "week_start not found"}


def write_next_week_plan(sh, rows):
    """rows: list of [week_start, day_date, weekday, planned_group, 'planned', note].
    Overwrites current_plan entirely (it's the current+next week operational view)."""
    cp = sh.worksheet("current_plan")
    cp.clear()
    header = ["week_start", "day_date", "weekday", "planned_group", "status", "note"]
    data = [header] + [list(r) for r in rows]
    cp.update(data, "A1", value_input_option="USER_ENTERED")
    return len(rows)

def update_state(sh, key_values):
    """key_values: dict of {key: value}. Updates matching rows in state sheet."""
    st = sh.worksheet("state")
    vals = st.get_values("A2:B")
    key_to_row = {r[0]: i + 2 for i, r in enumerate(vals) if r}
    n = 0
    for k, v in key_values.items():
        row = key_to_row.get(k)
        if row:
            st.update_acell(f"B{row}", str(v))
            n += 1
    return n

def append_credits(sh, event, credits):
    cl = sh.worksheet("credits_log")
    ts = datetime.now(MSK).strftime("%d.%m.%Y %H:%M")
    cl.append_rows([[ts, event, str(credits)]], value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return True

# ---------------------------------------------------------------- photo / food
def fetch_photo(sh, url, update_id, photos_dir="/home/z/my-project/scripts/photos"):
    """Скачивает фото по ссылке Drive (writeback от коллектора v2) в photos_dir.
    Возвращает dict {ok, path, sha256}. Использовать внутри try (урок 02.12:
    повторная обработка не посылать в msg_log повторно, если файл уже скачан)."""
    import hashlib
    import re
    import urllib.request
    os.makedirs(photos_dir, exist_ok=True)
    if not re.match(r"^https://", str(url)):
        return {"ok": False, "reason": "not an https url"}
    fname = os.path.join(photos_dir, f"{update_id}.jpg")
    if os.path.exists(fname) and os.path.getsize(fname) > 0:
        with open(fname, "rb") as f:
            return {"ok": True, "path": fname, "sha256": hashlib.sha256(f.read()).hexdigest(),
                    "cached": True}
    with urllib.request.urlopen(url, timeout=60) as resp, open(fname, "wb") as f:
        f.write(resp.read())
    if os.path.getsize(fname) == 0:
        os.remove(fname)
        return {"ok": False, "reason": "empty file"}
    with open(fname, "rb") as f:
        return {"ok": True, "path": fname, "sha256": hashlib.sha256(f.read()).hexdigest()}


def ensure_food_log(sh):
    """Создаёт лист food_log с заголовками, если его нет. Возвращает worksheet."""
    try:
        return sh.worksheet("food_log")
    except gspread.WorksheetNotFound:
        headers = ["date", "meal_time", "update_id", "dish", "portion_g",
                   "kcal_est", "kcal_range", "protein_g", "fat_g", "carb_g",
                   "confidence", "photo_sha", "note"]
        rows, cols = 400, len(headers)
        ws = sh.add_worksheet(title="food_log", rows=rows, cols=cols)
        ws.append_rows([headers], value_input_option="USER_ENTERED")
        return ws


def append_food_log(sh, rows):
    """rows: list of [date, meal_time, update_id, dish, portion_g, kcal_est,
    kcal_range, protein_g, fat_g, carb_g, confidence, photo_sha, note].
    Idempotent on update_id (не пишем дважды одно фото)."""
    if not rows:
        return {"appended": 0, "skipped": 0}
    ws = ensure_food_log(sh)
    existing = {r[2] for r in ws.get_values("A2:M") if len(r) > 2 and r[2]}
    new_rows = [list(r) for r in rows if str(r[2]) not in existing]
    if not new_rows:
        return {"appended": 0, "skipped": len(rows)}
    ws.append_rows(new_rows, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return {"appended": len(new_rows), "skipped": len(rows) - len(new_rows)}


def append_body_weight(sh, rows):
    """rows: list of [date, weight_kg, note]. Дубли одинаковых строк отбрасываются."""
    if not rows:
        return {"appended": 0}
    bw = sh.worksheet("body_weight")
    existing = {tuple(str(c) for c in r) for r in bw.get_values("A2:C") if r}
    new_rows = [list(r) for r in rows if tuple(str(c) for c in r) not in existing]
    if new_rows:
        bw.append_rows(new_rows, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return {"appended": len(new_rows), "skipped": len(rows) - len(new_rows)}


def append_goal_history(sh, rows):
    """rows: list of [date, goal_id, record_type, title, content, source].
    Журнал: дубли одинаковых строк отбрасываются, остальное append-only."""
    if not rows:
        return {"appended": 0}
    gh = sh.worksheet("goal_history")
    existing = {tuple(str(c) for c in r) for r in gh.get_values("A2:F") if r}
    new_rows = [list(r) for r in rows if tuple(str(c) for c in r) not in existing]
    if new_rows:
        gh.append_rows(new_rows, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return {"appended": len(new_rows), "skipped": len(rows) - len(new_rows)}


# ---------------------------------------------------------------- week rebuild
def archive_week_to_plan(sh, week_start, status_map):
    """Архивация закрывающейся недели: обновляет в week_plan статусы/заметки
    строк данной недели (строки создаёт недельный планировщик; если строки нет —
    добавляет из current_plan). status_map: {day_date: [status, note]}."""
    wp = sh.worksheet("week_plan")
    cp = sh.worksheet("current_plan")
    wp_vals = wp.get_values("A2:F")
    cp_vals = cp.get_values("A2:F")
    updated = 0
    for i, r in enumerate(wp_vals, start=2):
        if r and r[0] == week_start and r[1] in status_map:
            st, note = status_map[r[1]]
            wp.update_acell(f"E{i}", st)
            if note is not None:
                wp.update_acell(f"F{i}", note)
            updated += 1
    # строки недели, которых нет в week_plan (например, планировщик не успел)
    have = {(r[0], r[1]) for r in wp_vals if r}
    missing = []
    for r in cp_vals:
        if r and r[0] == week_start and r[1] in status_map and (r[0], r[1]) not in have:
            st, note = status_map[r[1]]
            missing.append([r[0], r[1], r[2], r[3], st, note])
    if missing:
        wp.append_rows(missing, value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    return {"updated": updated, "appended": len(missing)}


# ---------------------------------------------------------------- write dispatcher
def rebuild_week_plan(sh, rows):
    """Пересборка ОСТАВШИХСЯ дней недели: перезаписывает статусы/группы current_plan
    для дат >= today (учёт пропусков и активности по разделу 9 отчёта от 11.12).
    rows: list of [day_date, weekday, planned_group, status, note]; прошедшие
    дни не трогаем. Возвращает {updated: n}."""
    cp = sh.worksheet("current_plan")
    vals = cp.get_values("A2:F")
    today = today_msk()
    updated = 0
    for i, r in enumerate(vals, start=2):
        if not r or len(r) < 2 or not r[1] or r[1] < today:
            continue
        for nr in rows:
            if nr[0] == r[1]:
                cp.update_acell(f"D{i}", nr[2])   # planned_group
                cp.update_acell(f"E{i}", nr[3])   # status
                cp.update_acell(f"F{i}", nr[4])   # note
                updated += 1
                break
    return {"updated": updated}

# ---------------------------------------------------------------- write dispatcher
def apply_writes(sh, spec):
    """spec: dict with optional keys: mark_processed, plan_status, daily_log, workouts_facts,
    outbox_job(s), outbox_text_updates, weekly_summary_row/update, next_week_plan,
    rebuild_week, food_log_rows, state_updates, credits_event."""
    report = {}
    if "mark_processed" in spec:
        report["marked"] = mark_msg_processed(sh, spec["mark_processed"]["ids"], spec["mark_processed"]["marker"])
    if "plan_status" in spec:
        report["plan_status"] = []
        for ps in spec["plan_status"]:
            report["plan_status"].append({"date": ps["date"], "ok": update_current_plan_status(sh, ps["date"], ps["status"], ps.get("note"))})
    if "daily_log" in spec:
        report["daily_log"] = []
        for dl in spec["daily_log"]:
            report["daily_log"].append({"date": dl["date"], "ok": update_daily_log(sh, dl["date"], dl["fields"])})
    if "daily_log_append" in spec:
        report["daily_log_append"] = append_daily_log_rows(sh, spec["daily_log_append"])
    if "workouts_facts" in spec:
        report["facts"] = append_workouts_facts(sh, spec["workouts_facts"])
    if "outbox_jobs" in spec:
        report["outbox_jobs"] = [append_outbox(sh, j) for j in spec["outbox_jobs"]]
    if "outbox_job" in spec:
        report["outbox"] = append_outbox(sh, spec["outbox_job"])
    if "outbox_text_updates" in spec:
        report["outbox_text_updates"] = [
            update_outbox_text(sh, u["job_key"], u["text"]) for u in spec["outbox_text_updates"]]
    if "weekly_summary_update" in spec:
        wu = spec["weekly_summary_update"]
        report["weekly_summary_update"] = update_weekly_summary(
            sh, wu["week_start"], wu.get("fields", {}))
    if "weekly_summary_row" in spec:
        report["weekly_summary"] = append_weekly_summary(sh, spec["weekly_summary_row"])
    if "next_week_plan" in spec:
        report["next_week_plan"] = write_next_week_plan(sh, spec["next_week_plan"])
    if "state_updates" in spec:
        report["state"] = update_state(sh, spec["state_updates"])
    if "rebuild_week" in spec:
        report["rebuild_week"] = rebuild_week_plan(sh, spec["rebuild_week"])
    if "archive_week" in spec:
        aw = spec["archive_week"]
        report["archive_week"] = archive_week_to_plan(sh, aw["week_start"], aw["status_map"])
    if "body_weight_rows" in spec:
        report["body_weight"] = append_body_weight(sh, spec["body_weight_rows"])
    if "goal_history_rows" in spec:
        report["goal_history"] = append_goal_history(sh, spec["goal_history_rows"])
    if "food_log_rows" in spec:
        report["food_log"] = append_food_log(sh, spec["food_log_rows"])
    if "credits_event" in spec:
        report["credits"] = append_credits(sh, spec["credits_event"]["event"], spec["credits_event"]["credits"])
    return report

def audit_book(sh):
    """Аудит книги: по каждому листу — заголовки, заполненность колонок,
    мёртвые колонки (<=10% заполненных), пустые листы. Возвращает dict."""
    sheets = [s.title for s in sh.worksheets()]
    out = {"sheets": [], "total": len(sheets)}
    system = {"msg_log", "telegram_outbox", "_maxfit_status", "_maxfit_outbox_status",
               "dashboard", "графики", "credits_log"}
    for title in sheets:
        try:
            ws = sh.worksheet(title)
            vals = ws.get_values()
        except Exception as e:  # noqa: BLE001
            out["sheets"].append({"title": title, "error": str(e)})
            continue
        rows_n = len(vals)
        if rows_n <= 1:
            out["sheets"].append({"title": title, "rows": rows_n - 1,
                                   "empty": True, "system": title in system})
            continue
        headers = vals[0]
        ncols = max(len(r) for r in vals)
        fill = [0] * ncols
        for r in vals[1:]:
            for c in range(ncols):
                if c < len(r) and str(r[c]).strip():
                    fill[c] += 1
        data_rows = rows_n - 1
        cols = []
        for c in range(ncols):
            header = headers[c] if c < len(headers) else f"col{c + 1}"
            ratio = fill[c] / data_rows if data_rows else 0
            cols.append({"header": header, "filled": fill[c], "ratio": round(ratio, 3)})
        dead = [c["header"] for c in cols if c["ratio"] <= 0.10]
        out["sheets"].append({"title": title, "rows": data_rows, "cols": len(cols),
                              "dead_columns": dead, "system": title in system,
                              "fill_ratios": {c["header"]: c["ratio"] for c in cols}})
    return out


def food_test(sh):
    """Живой тест food_log: пишет тестовую строку, читает обратно, удаляет её.
    Возвращает отчёт. Никогда не оставляет мусор в книге."""
    ws = ensure_food_log(sh)
    test_row = [today_msk(), "12:00", "foodtest_zcode", "тест (агент, удалить)",
                "", "0", "", "", "", "", "high", "", "engine self-test"]
    ws.append_rows([test_row], value_input_option="USER_ENTERED", insert_data_option="INSERT_ROWS")
    vals = ws.get_values("A2:M")
    found_row = None
    for i, r in enumerate(vals, start=2):
        if len(r) > 2 and str(r[2]) == "foodtest_zcode":
            found_row = i
            break
    if found_row is None:
        return {"ok": False, "reason": "test row not found after append"}
    ws.delete_rows(found_row)
    return {"ok": True, "sheet": "food_log", "created": True, "written_read_deleted": True}


# ---------------------------------------------------------------- verify (Hoole 4.1)
SKILL_PATH = "/home/z/my-project/skills/maxfit/SKILL.md"
LEDGER_PATH = "/home/z/my-project/download/EXPERIENCE_LEDGER.md"
STATE_CURRENT_PATH = "/home/z/my-project/download/_state_current.md"

SKILL_MARKERS = {
    # маркер -> обязательный фрагмент текста в живом SKILL.md (механика v3 и смежные)
    "версия v3 в заголовке": "v3.1, 13.12.2026",
    "механика v3: пересборка обязательна": "пересборка ОБЯЗАТЕЛЬНА",
    "три входа пересборки": "всегда вместе",
    "grillme: раздел существует": "GrillMe: интервью с владельцем",
    "grillme: выключение конфигом": "integration.grillme",
    "фото еды: шаг 4": "fetch_photo",
    "дневной отчёт 22:30": "daily-report:",
    "weekly ключ": "weekly-summary:",
    "идемпотентность msg_log": "processed_by",
    "re-prescribe": "Re-prescribe",
    "стиль TG": "эмодзи",
}


def verify_workspace():
    """Проверка целостности рабочей области перед циклом (Hoole-предложение 4.1,
    закрывает E-13/E-17: откат SKILL.md обнаруживается детерминированно, а не
    «аккуратными формулировками»). Печатает отчёт и возвращает ok=True/False."""
    report = {"checked_at": now_msk_iso(), "skill": {}, "ledger": {}, "state_current": {}}
    ok = True
    try:
        skill = open(SKILL_PATH).read()
    except OSError as e:
        report["skill"] = {"error": str(e)}
        return {"ok": False, **report}
    missing = [name for name, frag in SKILL_MARKERS.items() if frag not in skill]
    report["skill"] = {"path": SKILL_PATH, "lines": skill.count("\n") + 1,
                       "markers_total": len(SKILL_MARKERS),
                       "markers_missing": missing}
    if missing:
        ok = False
    # журнал опыта: формат записей и разделы
    try:
        ledger = open(LEDGER_PATH).read()
        n_entries = sum(1 for line in ledger.splitlines()
                       if line.startswith("exp_id: E-") or
                       (line.startswith("E-") and " | " in line))
        r06 = "schema_version" in ledger and "exp_id" in ledger
        report["ledger"] = {"entries": n_entries, "exp_contract_v1": r06}
        if n_entries < 10 or not r06:
            ok = False
    except OSError as e:
        report["ledger"] = {"error": str(e)}
        ok = False
    # контрольная точка сессии (Hoole 4.3)
    try:
        sc = open(STATE_CURRENT_PATH).read()
        fresh = "checkpoint_date" in sc and sc.count("checkpoint_date") >= 1
        report["state_current"] = {"exists": True, "checkpoint_date_present": fresh,
                                   "lines": sc.count("\n") + 1}
        if not fresh:
            ok = False
    except OSError:
        report["state_current"] = {"exists": False}
        ok = False
    return {"ok": ok, **report}


def verify_cli():
    rep = verify_workspace()
    status = "OK" if rep["ok"] else "FAIL"
    print(f"=== MaxFit workspace verify: {status} ({now_msk_iso()}) ===")
    sk = rep.get("skill", {})
    if "error" in sk:
        print(f"  SKILL.md: НЕ ЧИТАЕТСЯ: {sk['error']}")
    else:
        print(f"  SKILL.md: {sk.get('lines')} строк, маркеров {sk.get('markers_total')}, "
              f"отсутствуют: {sk.get('markers_missing') or 'нет'}")
    lg = rep.get("ledger", {})
    if "error" in lg:
        print(f"  LEDGER: НЕ ЧИТАЕТСЯ: {lg['error']}")
    else:
        print(f"  LEDGER: записей {lg.get('entries')}, exp-контракт v1: "
              f"{'да' if lg.get('exp_contract_v1') else 'НЕТ'}")
    sc = rep.get("state_current", {})
    print(f"  _state_current.md: {'есть' if sc.get('exists') else 'НЕТ'}, "
          f"checkpoint_date: {'да' if sc.get('checkpoint_date_present') else 'нет'}")
    if not rep["ok"]:
        print("  ВЕРДИКТ: запустить цикл НЕЛЬЗЯ — восстановить SKILL/LEDGER из "
              "CHANGELOG (E-13), затем повторить verify.")
    return rep


# ---------------------------------------------------------------- CLI
def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "status"
    if mode == "verify":
        # локальная проверка целостности — книга не нужна (Hoole 4.1, E-13/E-17)
        verify_cli()
        return
    sh = connect()
    if mode == "gather_evening":
        print(json.dumps(gather_evening(sh), ensure_ascii=False, indent=2))
    elif mode == "gather_weekly":
        print(json.dumps(gather_weekly(sh), ensure_ascii=False, indent=2))
    elif mode == "audit":
        print(json.dumps(audit_book(sh), ensure_ascii=False, indent=2))
    elif mode == "food_test":
        print(json.dumps(food_test(sh), ensure_ascii=False, indent=2))
    elif mode == "status":
        st = dict(_vals(sh, "state", "A1:B")[1:])
        ob = _vals(sh, "telegram_outbox", "A2:F")
        pending = [r for r in ob if len(r) > 5 and r[5] == "pending"]
        ml = _vals(sh, "msg_log", "A2:F")
        unproc = sum(1 for r in ml if len(r) > 4 and not r[4])
        cp = _vals(sh, "current_plan", "A2:F")
        print(f"=== MaxFit status ({now_msk_iso()}) ===")
        print(f"  last_workout_date: {st.get('last_workout_date')}")
        print(f"  adherence_4w_avg: {st.get('adherence_4w_avg')}")
        print(f"  current_gym_week: {st.get('current_gym_week')}")
        print(f"  next_week_gym: {st.get('next_week_gym')}")
        print(f"  current_weight_kg: {st.get('current_weight_kg')} (as of {st.get('weight_as_of')})")
        print(f"  msg_log unprocessed: {unproc}")
        print(f"  outbox pending: {len(pending)}")
        for p in pending:
            print(f"    {p[0]} | {p[1]} | {p[2]} | status={p[5]}")
        print(f"  current_plan:")
        for r in cp:
            print(f"    {r[1]} {r[2]:3s} {r[3][:30]:30s} {r[4]}")
    elif mode == "write":
        if len(sys.argv) < 3:
            print("usage: write <file.json>", file=sys.stderr); sys.exit(1)
        with open(sys.argv[2]) as f:
            spec = json.load(f)
        report = apply_writes(sh, spec)
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"unknown mode: {mode}", file=sys.stderr); sys.exit(1)

if __name__ == "__main__":
    main()
