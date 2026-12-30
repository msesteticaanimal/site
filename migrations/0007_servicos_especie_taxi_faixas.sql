-- MS Estética Animal — espécie atendida pelos serviços, catálogo de gatos e
-- Táxi Pet por faixas fixas de distância (ida e volta).
-- Preserva os serviços e as solicitações existentes.

ALTER TABLE services ADD COLUMN species TEXT NOT NULL DEFAULT 'cao';

UPDATE services
   SET species = CASE WHEN is_taxi = 1 THEN 'ambos' ELSE 'cao' END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

-- Serviços exclusivos para gatos
INSERT OR IGNORE INTO services
  (id, name, species, category_label, categories, description, features, price_label, badge, featured, is_taxi, active, sort_order)
VALUES
  (31, 'Banho — Gato', 'gato', 'Banho', 'banho',
   'Banho completo para gatos, com manejo calmo e produtos suaves. Inclui limpeza dos ouvidos, corte de unha e secagem cuidadosa.',
   '["Manejo tranquilo e ambiente silencioso","Limpeza dos ouvidos e corte de unha","Secagem cuidadosa e produtos suaves"]',
   'R$ 80,00', '', 0, 0, 1, 240),
  (32, 'Banho e Tosa Verão — Gato', 'gato', 'Banho + Tosa', 'tosa',
   'Banho completo e tosa verão para gatos, com lâmina 10 ou 7 e tosa higiênica.',
   '["Tosa com lâmina 10 ou 7","Inclui banho completo e tosa higiênica","Manejo tranquilo para gatos"]',
   'R$ 119,99', '', 0, 0, 1, 250),
  (33, 'Banho e Tosa Meia Estação — Gato', 'gato', 'Banho + Tosa', 'tosa',
   'Banho completo e tosa meia estação para gatos, com lâmina 4 e tosa higiênica.',
   '["Tosa com lâmina 4","Inclui banho completo e tosa higiênica","Manejo tranquilo para gatos"]',
   'R$ 139,90', '', 0, 0, 1, 260);

INSERT OR IGNORE INTO service_roles (service_id, role, commission_type, commission_value)
VALUES
  (31, 'banhista', 'fixed', 0),
  (32, 'banhista', 'fixed', 0),
  (32, 'tosador', 'fixed', 0),
  (33, 'banhista', 'fixed', 0),
  (33, 'tosador', 'fixed', 0);

-- Táxi Pet: valor fixo de ida e volta por faixa de distância da rota de ida.
-- Acima da última faixa o valor fica "A consultar".
INSERT INTO settings (key, value, updated_at) VALUES
  ('taxi_tiers', '[{"maxKm":5,"priceCents":1500},{"maxKm":10,"priceCents":2000},{"maxKm":15,"priceCents":3000}]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('taxi_max_distance_km', '15', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('taxi_price_note', 'Valor fixo de ida e volta por faixa de distância. Acima de 15 km, a equipe consultará o valor.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at;

UPDATE services
   SET name = 'Táxi Pet',
       species = 'ambos',
       category_label = 'Táxi Pet',
       categories = 'taxi',
       description = 'Busca e leva seu pet com conforto e segurança até a MS Estética Animal. Valor fixo de ida e volta por faixa de distância: até 5 km R$ 15,00, até 10 km R$ 20,00 e até 15 km R$ 30,00. Acima de 15 km, a equipe consulta o valor.',
       features = '["Busca e entrega do pet em casa","Valor fixo de ida e volta por faixa de distância","Acima de 15 km o valor é consultado pela equipe"]',
       price_label = 'A partir de R$ 15,00',
       is_taxi = 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE id = 7 AND is_taxi = 1;
