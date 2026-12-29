-- MS Estética Animal — schema inicial (Cloudflare D1)

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category_label TEXT NOT NULL DEFAULT '',
  categories TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '[]',
  price_label TEXT NOT NULL DEFAULT '',
  badge TEXT NOT NULL DEFAULT '',
  featured INTEGER NOT NULL DEFAULT 0,
  is_taxi INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_services_active ON services (active, sort_order);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL DEFAULT 100000,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_admin ON sessions (admin_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tutor_name TEXT NOT NULL,
  pet_name TEXT NOT NULL,
  pet_type TEXT NOT NULL,
  service_id INTEGER REFERENCES services (id) ON DELETE SET NULL,
  service_name TEXT NOT NULL,
  preferred_period TEXT NOT NULL DEFAULT '',
  pet_breed TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  distance_km REAL,
  billed_distance_km REAL,
  duration_min INTEGER,
  estimated_price_cents INTEGER,
  quote_json TEXT,
  status TEXT NOT NULL DEFAULT 'novo',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_created ON bookings (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings (status);

CREATE TABLE IF NOT EXISTS geo_cache (
  query_key TEXT PRIMARY KEY,
  query_text TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS route_cache (
  route_key TEXT PRIMARY KEY,
  origin_lat REAL NOT NULL,
  origin_lng REAL NOT NULL,
  dest_lat REAL NOT NULL,
  dest_lng REAL NOT NULL,
  distance_m INTEGER NOT NULL,
  duration_s INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
);

-- Serviços iniciais (espelham o catálogo atual do site)
INSERT OR IGNORE INTO services (id, name, category_label, categories, description, features, price_label, badge, featured, is_taxi, active, sort_order) VALUES
(1, 'Banho Tradicional & Perfumado', 'Banho', 'banho', 'Limpeza completa com shampoo neutro profissional, secagem controlada e escovação delicada.', '["Água morna na temperatura ideal","Limpeza de ouvidos e corte de unhas","Perfume suave de longa duração"]', 'Sob consulta por porte', '', 0, 0, 1, 10),
(2, 'Tosa na Tesoura & Padrão da Raça', 'Tosa Especializada', 'tosa vip', 'Acabamento artesanal que valoriza a pelagem, preserva a textura natural e garante caimento impecável.', '["Corte anatômico sem marcar a pele","Inclui banho hidratante prévio","Finalização com desembolo suave"]', 'Sob consulta por porte', 'Mais Pedido', 1, 0, 1, 20),
(3, 'Banho Terapêutico & Hidratação', 'Banho & Spa', 'banho vip', 'Tratamento profundo para recuperar brilho, maciez e barreira cutânea de peles sensíveis.', '["Máscara de queratina ou aveia calmante","Ideal para pelos longos ou ressecados","Massagem relaxante durante o banho"]', 'Sob consulta por porte', 'VIP', 0, 0, 1, 30),
(4, 'Tosa Higiênica & Aparagem', 'Higiene', 'tosa higiene', 'Manutenção essencial para manter patinhas, região íntima, barriga e área dos olhos sempre limpas.', '["Evita acúmulo de sujeira e nós","Mais conforto térmico e mobilidade","Aparagem de franja e bigode"]', 'Inclusa ou avulsa', '', 0, 0, 1, 40),
(5, 'Estética Exclusiva para Gatos', 'Felinos', 'banho higiene', 'Atendimento silencioso, sem odores agressivos e com técnicas adaptadas ao comportamento felino.', '["Horário reservado sem cães por perto","Remoção de pelos mortos e subpelo","Higienização e aparagem das pontas das unhas"]', 'Sob consulta', '', 0, 0, 1, 50),
(6, 'Pacote Quinzenal / Mensal', 'Bem-Estar', 'higiene vip', 'Mantenha a pelagem sempre cheirosa e livre de nós com rotina contínua e condições especiais.', '["4 banhos completos + 1 tosa higiênica","Hidratação mensal de cortesia","Prioridade na escolha de horários"]', 'Condição especial', 'Clube Mensal', 0, 0, 1, 60),
(7, 'Táxi Pet', 'Táxi Pet', 'taxi', 'Busca e leva seu pet com conforto e segurança até a MS Estética Animal. O valor é calculado conforme a distância entre a nossa loja e o endereço informado.', '["Busca e entrega do pet em casa","Valor calculado pela distância real da rota","Atendimento com hora agendada"]', 'Calculado pela distância', 'Novo', 0, 1, 1, 70);

-- Configurações iniciais do Táxi Pet
INSERT OR IGNORE INTO settings (key, value) VALUES
('taxi_origin_address', 'Av. Maringá, 72 - Bairro Maringá, Alvorada/RS'),
('taxi_origin_lat', '-30.0015117'),
('taxi_origin_lng', '-51.0740477'),
('taxi_origin_resolved', 'Avenida Maringá, Formosa / Maria Regina, Alvorada, Rio Grande do Sul, 94814-400, Brasil'),
('taxi_base_fee_cents', '800'),
('taxi_per_km_cents', '250'),
('taxi_minimum_fee_cents', '1200'),
('taxi_round_trip', '1'),
('taxi_max_distance_km', '25'),
('taxi_price_note', 'Estimativa calculada pela rota de carro. O valor final será confirmado pela equipe.');
