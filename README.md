# MS Estética Animal — site + painel administrativo

Site estático (HTML/CSS/JS) servido por um Cloudflare Worker com API em `/api/*` e banco
Cloudflare D1 (`msestetica-db`).

## Estrutura

- `index.html`, `css/`, `js/main.js`, `img/`: site público.
- `admin.html`, `css/admin.css`, `js/admin.js`: painel administrativo em `/admin`.
- `src/worker.js`: Worker (API de serviços, agendamentos, equipe, financeiro, Táxi Pet,
  autenticação admin e assets).
- `migrations/`: schema e dados iniciais do D1.
- `tests/`: testes da API sobre um D1 local em memória.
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

Antes de publicar, rode `npm run check` e `npm test`.

## Produção

- O deploy é disparado automaticamente pelo push na branch `main` (Cloudflare Workers Builds).
- Migrações remotas: `npm run db:migrate:remote`. Aplique antes do push quando o código novo
  depender delas.
- O painel administrativo fica em `https://msesteticaanimal.com.br/admin`.
- Senhas são armazenadas com PBKDF2-SHA256 (100.000 iterações + salt aleatório); sessões usam
  cookie `HttpOnly`, `SameSite=Strict` e hash SHA-256 do token no banco.

## Equipe e repasses

- Cada colaborador tem uma ou mais funções: banhista, tosador e motorista. O cadastro não é
  excluído, só desativado, e uma função com atendimentos registrados não pode ser removida.
- Cada serviço define quais funções o executam e o repasse de cada uma, em percentual ou valor
  fixo, sobre o valor final do atendimento. Em "Banho + Tosa", por exemplo, banhista e tosador têm
  repasses próprios. Essas regras não aparecem na API pública.
- Para concluir uma solicitação é preciso informar o valor final e ao menos um responsável por
  função. Com mais de uma pessoa na mesma função, o repasse dela é dividido em partes iguais e os
  centavos que sobram vão para os primeiros cadastrados.
- Até a conclusão vale a regra atual do serviço; ao concluir, ela fica registrada e mudanças
  posteriores não alteram o atendimento. A exceção é o que foi concluído com repasse zerado: ao
  salvar os responsáveis de novo, a regra atual é aplicada.
- O financeiro soma os atendimentos concluídos pela data da conclusão, no horário de Brasília.

## Táxi Pet

O cálculo consulta o OpenStreetMap (Nominatim) para geocodificar o endereço e o OSRM para a rota
de carro, com cache no D1. A origem, bandeirada, valor por km, valor mínimo, ida/volta e raio
máximo são configuráveis no painel administrativo.
