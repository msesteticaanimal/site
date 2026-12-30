# MS Estética Animal — site + painel administrativo

Site estático (HTML/CSS/JS) servido por um Cloudflare Worker com API em `/api/*` e banco
Cloudflare D1 (`msestetica-db`).

## Estrutura

- `index.html`, `css/`, `js/main.js`, `img/`: site público.
- `agenda.html`, `css/agenda.css`, `js/agenda.js`: agenda online pública em `/agenda`.
- `js/pow.js`: prova de trabalho (SHA-256) usada como proteção anti-bot nos formulários.
- `admin.html`, `css/admin.css`, `js/admin.js`: painel administrativo em `/admin`.
- `src/worker.js`: Worker (API de serviços, agenda, agendamentos, equipe, financeiro,
  Táxi Pet, autenticação admin e assets).
- `migrations/`: schema e dados iniciais do D1.
- `tests/`: testes da API sobre um D1 local em memória.
- `wrangler.jsonc`: configuração do Worker, assets e binding `DB` (D1).

## Desenvolvimento local

```bash
npm install
npm run db:migrate:local
npm run dev
```

O site fica em `http://localhost:8787`, a agenda online em `http://localhost:8787/agenda` e o
painel em `http://localhost:8787/admin`.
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

## Agenda online

- A página pública `/agenda` permite escolher um ou mais serviços em um combobox com busca,
  selecionar data e horário disponíveis e informar os dados do tutor e do pet. Cães e gatos,
  portes P/M/G e Táxi Pet (com endereço e estimativa de valor) são suportados.
- Cada solicitação nasce com status `novo` e ocupa uma vaga no horário. Cancelamentos liberam a
  vaga; atendimentos `concluido` continuam ocupando. A capacidade padrão é de 2 pets por horário.
- O telefone brasileiro é normalizado (DDI + DDD + número) e identifica o cadastro: ao informar
  o telefone, a página consulta `/api/agenda/client` e preenche automaticamente o nome, endereço
  e os pets já cadastrados, permitindo escolher o pet ou cadastrar um novo.
- A aba **Agenda** do painel configura duração dos horários, antecedência mínima/máxima,
  horário de funcionamento e pausa por dia da semana, capacidade por horário e datas bloqueadas.
  Padrão inicial: segunda a sábado, 09:00–19:00, pausa 12:00–13:00, horários de 60 minutos,
  capacidade 2, antecedência mínima de 60 minutos e máxima de 60 dias.
- Solicitações com vários serviços guardam cada serviço em `booking_services`, na ordem escolhida.
  Para repasses, cada função usa a regra mais alta entre os serviços (percentual tem preferência
  sobre valor fixo no empate).
- As rotas públicas da agenda ficam em `/api/agenda/*` (configuração, dias, disponibilidade,
  consulta por telefone, desafio e criação). O formulário antigo em `/api/bookings` continua
  funcionando, também protegido por desafio.

### Proteção anti-bot

- Honeypot invisível (`website`), origem same-origin e prova de trabalho (PoW) SHA-256 de uso
  único com validade de 10 minutos, emitida por `POST /api/agenda/challenge`.
- Limites de tentativas no D1: 12 agendamentos por IP a cada 15 minutos, 6 por telefone a cada
  hora, 30 consultas de telefone e 30 cotações de Táxi Pet por IP a cada 15 minutos, 120 desafios
  por IP a cada 10 minutos.
- Cloudflare Turnstile é opcional: para ativar, configure os secrets/variáveis
  `TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET_KEY` no Worker. Sem ambos definidos, a verificação
  não é exibida e a proteção padrão (honeypot + PoW + limites) continua ativa. Não grave essas
  chaves no repositório.

## Táxi Pet

O cálculo consulta o OpenStreetMap (Nominatim) para geocodificar o endereço e o OSRM para a rota
de carro, com cache no D1. A origem, bandeirada, valor por km, valor mínimo, ida/volta e raio
máximo são configuráveis no painel administrativo.
