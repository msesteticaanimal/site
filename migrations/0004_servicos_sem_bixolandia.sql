-- MS Estética Animal — remove referências remanescentes à Bixolândia no catálogo
-- de banho e tosa e normaliza os espaços dos nomes após a edição no painel.

UPDATE services
   SET name = REPLACE(name, 'Banho Bixolândia —', 'Banho —'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE name LIKE 'Banho Bixolândia —%';

UPDATE services
   SET name = REPLACE(name, 'Banho  —', 'Banho —'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE name LIKE 'Banho  —%';
