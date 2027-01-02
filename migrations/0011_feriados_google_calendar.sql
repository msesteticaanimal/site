-- MS Estética Animal — bloqueio automático de feriados e integração opcional com o Google Agenda.
-- Preserva os bloqueios manuais já existentes em schedule_blocked_dates.

ALTER TABLE schedule_blocked_dates ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual';

-- Desbloqueios de emergência: uma data de feriado listada aqui deixa de ser bloqueada
-- automaticamente e não volta a ser bloqueada nas próximas consultas.
CREATE TABLE IF NOT EXISTS schedule_holiday_exceptions (
  date TEXT PRIMARY KEY,
  holiday_name TEXT NOT NULL DEFAULT '',
  holiday_scope TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Estado dos eventos espelhados no Google Agenda (um registro por solicitação).
CREATE TABLE IF NOT EXISTS booking_calendar_events (
  booking_id INTEGER PRIMARY KEY REFERENCES bookings (id) ON DELETE CASCADE,
  google_event_id TEXT NOT NULL DEFAULT '',
  calendar_id TEXT NOT NULL DEFAULT '',
  sync_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT NOT NULL DEFAULT '',
  synced_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_booking_calendar_events_status
  ON booking_calendar_events (sync_status, updated_at DESC);
