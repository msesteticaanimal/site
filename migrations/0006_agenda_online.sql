-- MS Estética Animal — agenda online: clientes/pets por telefone, múltiplos serviços,
-- grade de horários, bloqueios e proteção anti-bot.
-- Só cria tabelas/colunas e adiciona configurações: nenhum dado existente é apagado.

ALTER TABLE bookings ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN phone_normalized TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN pet_species TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN pet_size TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN booking_date TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN booking_time TEXT NOT NULL DEFAULT '';
ALTER TABLE bookings ADD COLUMN source TEXT NOT NULL DEFAULT 'site';

CREATE INDEX IF NOT EXISTS idx_bookings_slot ON bookings (booking_date, booking_time, status);

-- Cadastro do tutor identificado pelo telefone normalizado (DDI + DDD + número).
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_normalized TEXT NOT NULL UNIQUE,
  phone_display TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS pets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  species TEXT NOT NULL DEFAULT '' CHECK (species IN ('', 'cao', 'gato')),
  size TEXT NOT NULL DEFAULT '' CHECK (size IN ('', 'P', 'M', 'G')),
  breed TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_pets_client ON pets (client_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pets_client_name ON pets (client_id, name COLLATE NOCASE);

-- Serviços escolhidos em cada solicitação (uma linha por serviço, na ordem do formulário).
CREATE TABLE IF NOT EXISTS booking_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  service_id INTEGER,
  service_name TEXT NOT NULL,
  category_label TEXT NOT NULL DEFAULT '',
  price_label TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_booking_services_booking
  ON booking_services (booking_id, position, id);

-- Preserva as solicitações antigas como serviço único.
INSERT INTO booking_services (booking_id, service_id, service_name, category_label, price_label, position)
SELECT b.id,
       b.service_id,
       b.service_name,
       COALESCE(s.category_label, ''),
       COALESCE(s.price_label, ''),
       1
  FROM bookings b
  LEFT JOIN services s ON s.id = b.service_id
 WHERE NOT EXISTS (
   SELECT 1 FROM booking_services bs WHERE bs.booking_id = b.id
 );

-- Horário de funcionamento por dia da semana (0 = domingo ... 6 = sábado).
-- capacity é o número de pets que podem iniciar atendimento no mesmo horário.
CREATE TABLE IF NOT EXISTS schedule_hours (
  weekday INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  is_open INTEGER NOT NULL DEFAULT 1,
  open_time TEXT NOT NULL DEFAULT '09:00',
  close_time TEXT NOT NULL DEFAULT '19:00',
  break_start TEXT NOT NULL DEFAULT '12:00',
  break_end TEXT NOT NULL DEFAULT '13:00',
  capacity INTEGER NOT NULL DEFAULT 2 CHECK (capacity >= 1 AND capacity <= 50)
);

INSERT OR IGNORE INTO schedule_hours
  (weekday, is_open, open_time, close_time, break_start, break_end, capacity)
VALUES
  (0, 0, '09:00', '19:00', '12:00', '13:00', 2),
  (1, 1, '09:00', '19:00', '12:00', '13:00', 2),
  (2, 1, '09:00', '19:00', '12:00', '13:00', 2),
  (3, 1, '09:00', '19:00', '12:00', '13:00', 2),
  (4, 1, '09:00', '19:00', '12:00', '13:00', 2),
  (5, 1, '09:00', '19:00', '12:00', '13:00', 2),
  (6, 1, '09:00', '19:00', '12:00', '13:00', 2);

CREATE TABLE IF NOT EXISTS schedule_blocked_dates (
  date TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Desafios de prova de trabalho (uso único) e limites de tentativas anti-bot.
CREATE TABLE IF NOT EXISTS agenda_challenges (
  id TEXT PRIMARY KEY,
  difficulty INTEGER NOT NULL CHECK (difficulty >= 1 AND difficulty <= 8),
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_agenda_challenges_expires ON agenda_challenges (expires_at);

CREATE TABLE IF NOT EXISTS agenda_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('agenda_slot_minutes', '60'),
  ('agenda_min_lead_minutes', '60'),
  ('agenda_max_advance_days', '60'),
  ('agenda_pow_difficulty', '4');
