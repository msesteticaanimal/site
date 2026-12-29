-- MS Estética Animal — atualiza o endereço da empresa e a origem do Táxi Pet.
-- Endereço exibido no site: Av. Pres. Getúlio Vargas, 2779 - Bela Vista, Alvorada/RS
-- (entrada ao lado pela Av. Maringá). A origem usa a forma completa geocodificável.

UPDATE settings
   SET value = 'Av. Presidente Getúlio Vargas, 2779 - Bela Vista, Alvorada/RS, Brasil',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'taxi_origin_address';

UPDATE settings
   SET value = '-29.9971747',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'taxi_origin_lat';

UPDATE settings
   SET value = '-51.0723236',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'taxi_origin_lng';

UPDATE settings
   SET value = '2779, Avenida Presidente Getúlio Vargas, Bela Vista, Alvorada, Rio Grande do Sul, Região Sul, 94814-600, Brasil',
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE key = 'taxi_origin_resolved';
