-- MS Estética Animal — equipe, responsáveis por atendimento e repasses.
-- Só cria tabelas e colunas: serviços e solicitações existentes são preservados.

CREATE TABLE IF NOT EXISTS collaborators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS collaborator_roles (
  collaborator_id INTEGER NOT NULL REFERENCES collaborators (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('banhista', 'tosador', 'motorista')),
  PRIMARY KEY (collaborator_id, role)
);

-- Funções que executam cada serviço e a regra de repasse de cada uma.
-- commission_value: percentual inteiro (percent) ou centavos (fixed).
CREATE TABLE IF NOT EXISTS service_roles (
  service_id INTEGER NOT NULL REFERENCES services (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('banhista', 'tosador', 'motorista')),
  commission_type TEXT NOT NULL DEFAULT 'percent' CHECK (commission_type IN ('percent', 'fixed')),
  commission_value INTEGER NOT NULL DEFAULT 0 CHECK (commission_value >= 0),
  PRIMARY KEY (service_id, role)
);

-- Regra de repasse da solicitação: copiada do serviço e congelada na conclusão.
CREATE TABLE IF NOT EXISTS booking_roles (
  booking_id INTEGER NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('banhista', 'tosador', 'motorista')),
  commission_type TEXT NOT NULL DEFAULT 'percent' CHECK (commission_type IN ('percent', 'fixed')),
  commission_value INTEGER NOT NULL DEFAULT 0 CHECK (commission_value >= 0),
  PRIMARY KEY (booking_id, role)
);

CREATE TABLE IF NOT EXISTS booking_collaborators (
  booking_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  collaborator_id INTEGER NOT NULL REFERENCES collaborators (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  PRIMARY KEY (booking_id, role, collaborator_id),
  FOREIGN KEY (booking_id, role) REFERENCES booking_roles (booking_id, role) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_booking_collaborators_collaborator
  ON booking_collaborators (collaborator_id, role);

-- Valor final confirmado pela equipe (nulo enquanto não definido) e data da conclusão.
ALTER TABLE bookings ADD COLUMN price_cents INTEGER;
ALTER TABLE bookings ADD COLUMN completed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_bookings_completed ON bookings (completed_at);

-- Funções iniciais do catálogo, com repasse de 0% até ser definido no painel.
INSERT INTO service_roles (service_id, role)
SELECT id, 'motorista' FROM services WHERE is_taxi = 1
UNION ALL
SELECT id, 'tosador' FROM services WHERE is_taxi = 0 AND name LIKE '%tosa%'
UNION ALL
SELECT id, 'banhista' FROM services
 WHERE is_taxi = 0 AND (name LIKE '%banho%' OR name NOT LIKE '%tosa%');

UPDATE bookings SET completed_at = updated_at WHERE status = 'concluido';

INSERT INTO booking_roles (booking_id, role)
SELECT b.id, sr.role
  FROM bookings b
  JOIN service_roles sr ON sr.service_id = b.service_id;

-- Solicitações cujo serviço já saiu do catálogo: função deduzida pelo nome.
INSERT INTO booking_roles (booking_id, role)
SELECT id, CASE WHEN service_name LIKE '%tosa%' THEN 'tosador' ELSE 'banhista' END
  FROM bookings
 WHERE service_id IS NULL;
