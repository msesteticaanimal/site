# MS Estética Animal — site + painel administrativo

Site estático (HTML/CSS/JS) servido por um Cloudflare Worker com API em `/api/*` e banco
Cloudflare D1 (`msestetica-db`).

## Estrutura

- `index.html`, `css/`, `js/main.js`, `img/`: site público.
- `admin.html`, `css/admin.css`, `js/admin.js`: painel administrativo em `/admin`.
- `src/worker.js`: Worker (API de serviços, agendamentos, Táxi Pet, autenticação admin e assets).
- `migrations/`: schema e dados iniciais do D1.
- `wrangler.jsonc`: configuração do Worker, assets e binding `DB` (D1).

## Desenvolvimento local

```bash
npm install
npm run db:migrate:local
npm run dev
```

O site fica em `http://localhost:8787` e o painel em `http://localhost:8787/admin`.
Para criar um administrador local, gere o SQL com `node scripts/create-admin.mjs <email> <senha>`
e aplique com `npx wrangler d1 execute msestetica-db --local --command "<sql>"`.

## Produção

- O deploy é disparado automaticamente pelo push na branch `main` (Cloudflare Workers Builds).
- Migrações remotas: `npm run db:migrate:remote` (o schema inicial já foi aplicado no D1 de produção).
- O painel administrativo fica em `https://msesteticaanimal.com.br/admin`.
- Senhas são armazenadas com PBKDF2-SHA256 (100.000 iterações + salt aleatório); sessões usam
  cookie `HttpOnly`, `SameSite=Strict` e hash SHA-256 do token no banco.

## Táxi Pet

O cálculo consulta o OpenStreetMap (Nominatim) para geocodificar o endereço e o OSRM para a rota
de carro, com cache no D1. A origem, bandeirada, valor por km, valor mínimo, ida/volta e raio
máximo são configuráveis no painel administrativo.
