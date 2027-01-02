# MS Estética Animal — site + painel administrativo

Site estático (HTML/CSS/JS) servido por um Cloudflare Worker com API em `/api/*` e banco
Cloudflare D1 (`msestetica-db`).

## Estrutura

- `index.html`, `privacidade.html`, `css/`, `js/main.js`, `img/`: site público e Política de Privacidade (LGPD).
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

Antes de publicar, rode `npm run check`, `npm run build:assets` e `npm test`. O comando
`npm run build:assets` gera os arquivos `.min.css`/`.min.js` usados pelo site em produção.

## Segurança

- Todas as respostas do Worker (API e assets) enviam `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
  `Permissions-Policy`, `Strict-Transport-Security: max-age=31536000; includeSubDomains` e
  `Content-Security-Policy-Report-Only` (CSP em modo relatório, permitindo Turnstile e estilos
  inline enquanto a política é validada para depois ser aplicada em modo bloqueante).
- Arquivos internos (`src`, `migrations`, `tests`, `.env`, `.git`, etc.) são excluídos dos
  assets públicos via `.assetsignore`.

## Cache e CDN

- O tráfego passa pelo proxy/CDN da Cloudflare e o Worker aplica os cabeçalhos de cache:
  - HTML: `public, max-age=0, must-revalidate` (sempre revalida);
  - CSS/JS versionados com `?v=...`: `public, max-age=31536000, immutable`;
  - imagens e ícones: `public, max-age=2592000, stale-while-revalidate=86400`;
  - painel `/admin`: `no-store`;
  - API: `no-store`, exceto `GET /api/services` com `public, max-age=30`.
- Ao alterar CSS/JS, rode `npm run build:assets` e atualize o parâmetro `?v=` no HTML para
  invalidar o cache dos navegadores/edge.
- Imagens são servidas em AVIF/WebP com fallback otimizado e dimensões adequadas ao layout.

## Produção

- O deploy é disparado automaticamente pelo push na branch `main` (Cloudflare Workers Builds).
- Migrações remotas: `npm run db:migrate:remote`. Aplique antes do push quando o código novo
  depender delas.
- O painel administrativo fica em `https://msesteticaanimal.com.br/admin`.
- Senhas são armazenadas com PBKDF2-SHA256 (100.000 iterações + salt aleatório); sessões usam
  cookie `HttpOnly`, `SameSite=Strict` e hash SHA-256 do token no banco, com validade de 12 horas.
- O login administrativo exige Turnstile (quando configurado) e autenticação em duas etapas
  (TOTP) com aplicativo autenticador. No primeiro login após esta atualização, o painel exibe a
  chave para cadastrar no aplicativo e pede o código de 6 dígitos para ativar o 2FA.
- O login também tem limite de 5 tentativas por IP + e-mail e 10 tentativas por IP a cada 15
  minutos, e calcula PBKDF2 mesmo para e-mails inexistentes para evitar diferença de tempo.
- Para recuperar o acesso caso o aplicativo autenticador seja perdido, um administrador com
  acesso ao D1 pode executar `UPDATE admins SET totp_enabled = 0, totp_secret = '',
  totp_last_step = 0 WHERE email = '...';` e o 2FA será reconfigurado no próximo login.

## Equipe e repasses

- Cada colaborador tem uma ou mais funções: banhista, tosador e motorista. O cadastro não é
  excluído, só desativado, e uma função com atendimentos registrados não pode ser removida.
- Cada serviço define apenas quais funções o executam (banhista, tosador e/ou motorista). Em
  "Banho + Tosa", por exemplo, banhista e tosador executam o atendimento. Essas funções não
  aparecem na API pública.
- O repasse do Táxi Pet é sempre 100% do valor estimado do Táxi Pet para o motorista, dividido
  igualmente quando há mais de um motorista. Os repasses de banhista e tosador são digitados
  manualmente por função em cada solicitação; com mais de uma pessoa na mesma função, o valor é
  dividido em partes iguais e os centavos que sobram vão para os primeiros cadastrados.
- O valor final é calculado pelo catálogo (soma dos serviços + valor do Táxi Pet) e não pode
  ser alterado quando todos os serviços têm preço fechado. Serviços "A consultar", "A partir de"
  ou Táxi Pet acima da última faixa de distância (“A consultar”) permitem valor manual, nunca
  abaixo do mínimo conhecido do catálogo. Os repasses somados também não podem ultrapassar o
  valor final após o desconto.
- A solicitação aceita desconto em reais com nota opcional de promoção/voucher. O desconto é
  aplicado sobre o valor dos serviços (que continua validado contra o catálogo), o valor final
  líquido é o que entra no financeiro e na mensagem ao cliente.
- Antes de concluir a solicitação, o botão **Alterar serviços** permite corrigir os serviços
  escolhidos (por exemplo, porte ou combinação diferentes na chegada do pet). A alteração
  recalcula o catálogo e as funções, limpa o valor final para revisão e preserva os responsáveis
  das funções que continuam existindo. Em solicitações concluídas os serviços ficam bloqueados.
- Para concluir uma solicitação é preciso informar o valor final e ao menos um responsável por
  função. Ao concluir, as funções e os valores de repasse ficam registrados e mudanças
  posteriores de responsáveis/valores não alteram os serviços nem o catálogo do atendimento.
- O financeiro soma os atendimentos concluídos pela data da conclusão, no horário de Brasília, e
  exibe receita, repasses aos colaboradores e o **repasse para a loja** (receita menos repasses),
  tanto nos totais do período quanto por atendimento.

## Política de Privacidade (LGPD)

- A página pública `/privacidade.html` descreve o tratamento de dados pessoais do site e da
  agenda (tutores, pets, agendamentos, Táxi Pet, WhatsApp, segurança e cookies).
- A página está vinculada no rodapé do site e da agenda, no aviso dos formulários de agendamento
  e na tela de login do painel administrativo.
- Dados oficiais preenchidos na página: CNPJ `70.335.804/0001-27`, e-mail
  `contato@msesteticaanimal.com.br` e prazos de retenção de 5 anos para cadastros/agendamentos
  e registros financeiros/fiscais (dados técnicos de segurança por até 90 dias).

## Agenda online

- A página pública `/agenda` permite escolher um ou mais serviços em um combobox com busca,
  selecionar data e horário disponíveis e informar os dados do tutor e do pet. Cães e gatos,
  portes P/M/G e Táxi Pet (com endereço e valor por faixa) são suportados.
- Cada serviço tem uma espécie atendida (`cao`, `gato` ou `ambos`). O catálogo do site e o
  combobox da agenda exibem apenas os serviços compatíveis com a espécie escolhida; o Táxi Pet
  atende cães e gatos. Serviços exclusivos de gato: Banho R$ 80,00, Banho e Tosa Verão
  R$ 119,99 e Banho e Tosa Meia Estação R$ 139,90.
- Cada solicitação nasce com status `novo` e ocupa uma vaga no horário. Cancelamentos liberam a
  vaga; atendimentos `concluido` continuam ocupando. A capacidade padrão é de 2 pets por horário.
- O telefone brasileiro é normalizado (DDI + DDD + número) e identifica o cadastro. A consulta
  `/api/agenda/client` exige prova de trabalho (PoW), é limitada por IP e por telefone e retorna
  os dados mascarados. Para visualizar e preencher automaticamente nome, endereço e pets, o
  cliente confirma a posse do telefone com um código OTP de 6 dígitos enviado por WhatsApp ou
  SMS (`/api/agenda/phone-otp/request` e `/api/agenda/phone-otp/verify`).
- Sem OTP válido, um cadastro existente não é sobrescrito: apenas campos vazios do tutor podem
  ser preenchidos e os dados dos pets ficam intactos. A atualização completa do cadastro só
  ocorre com o token de verificação emitido após o OTP (válido por 30 minutos).
- O envio de OTP é configurado por secrets/variáveis do Worker (nunca no repositório):
  - **WhatsApp Cloud API (Meta):** `WHATSAPP_ACCESS_TOKEN` e `WHATSAPP_PHONE_NUMBER_ID`;
  - **Twilio SMS/WhatsApp:** `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` e
    `TWILIO_FROM_NUMBER` (use prefixo `whatsapp:` para WhatsApp) ou
    `TWILIO_MESSAGING_SERVICE_SID`;
  - **Webhook genérico:** `OTP_WEBHOOK_URL`, opcional `OTP_WEBHOOK_TOKEN` e `OTP_CHANNEL`
    (`whatsapp` ou `sms`).
  Sem provedor configurado, o código não é exibido e a solicitação de OTP retorna indisponível;
  o cadastro existente permanece protegido e o cliente pode continuar o agendamento manualmente.
- A aba **Agenda** do painel configura duração dos horários, antecedência mínima/máxima,
  horário de funcionamento e pausa por dia da semana, capacidade por horário e datas bloqueadas.
  Padrão inicial: segunda a sábado, 09:00–19:00, pausa 12:00–13:00, horários de 60 minutos,
  capacidade 2, antecedência mínima de 60 minutos e máxima de 60 dias.
- Solicitações com vários serviços guardam cada serviço em `booking_services`, na ordem escolhida,
  com o respectivo preço do catálogo. O painel mostra a data e o horário escolhidos pelo cliente
  e o detalhamento dos serviços para calcular o valor final.
- As rotas públicas da agenda ficam em `/api/agenda/*` (configuração, dias, disponibilidade,
  consulta por telefone, OTP, desafio e criação). O endpoint legado `/api/bookings` foi
  desativado e retorna `410 Gone` (`ENDPOINT_DISABLED`); o agendamento é feito pela agenda online.

### Feriados e desbloqueio de emergência

- A agenda bloqueia automaticamente feriados nacionais, estaduais do Rio Grande do Sul e
  municipais de Alvorada/RS:
  - **Nacionais:** 01/01 (Confraternização Universal), Sexta-feira Santa (feriado móvel,
    calculado pela Páscoa), 21/04 (Tiradentes), 01/05 (Dia do Trabalho), 07/09 (Independência
    do Brasil), 12/10 (Nossa Senhora Aparecida), 02/11 (Finados), 15/11 (Proclamação da
    República), 20/11 (Dia Nacional de Zumbi e da Consciência Negra) e 25/12 (Natal).
  - **Estadual do RS:** 20/09 (Revolução Farroupilha / Data Magna do RS).
  - **Municipal de Alvorada/RS:** 17/09 (Aniversário de Alvorada, Lei Municipal 1.191/2001).
- Carnaval e Corpus Christi são pontos facultativos e não bloqueiam a agenda automaticamente
  (podem ser bloqueados manualmente no painel se a equipe quiser folga nesses dias).
- No painel, a lista de datas bloqueadas mostra a origem: **Bloqueio manual** ou **Feriado
  nacional/estadual/municipal**, com o nome do feriado. Bloqueios manuais existentes são
  preservados.
- O desbloqueio de um feriado é uma exceção de emergência: o `DELETE
  /api/admin/schedule/blocked/:date` registra a data em `schedule_holiday_exceptions`, a data
  volta a aceitar agendamentos e não é bloqueada automaticamente nas próximas consultas. Se a
  data for bloqueada manualmente depois, o bloqueio manual continua funcionando normalmente.
- A regra fiscal/legal é calculada pelo Worker no fuso de Brasília (`America/Sao_Paulo`); os
  feriados móveis são recalculados a cada ano.

### Google Agenda (opcional)

- A integração espelha as solicitações ativas (`novo`, `aguardando_confirmacao`,
  `confirmado`, `em_andamento` e `concluido`) no calendário de `ms.banhoetosa@gmail.com`
  (ou no calendário definido em `GOOGLE_CALENDAR_ID`). Criar uma solicitação cria o evento,
  alterar status/serviços/valor atualiza o evento e cancelar remove o evento. Também é possível
  usar o botão **Sincronizar agendamentos agora** na aba Agenda para reenviar os eventos ativos
  e limpar cancelados.
- A autenticação usa uma **conta de serviço** do Google Cloud com JWT RS256 assinado no próprio
  Worker via Web Crypto (sem bibliotecas externas). A integração fica desativada enquanto os
  secrets não estiverem configurados; falhas no Google são registradas em
  `booking_calendar_events` e exibidas no painel, sem impedir o agendamento no site.
- Configuração (nunca grave credenciais no repositório):
  1. No Google Cloud Console, ative a **Google Calendar API** e crie uma conta de serviço;
     gere uma chave JSON e copie `client_email` e `private_key` (PEM `-----BEGIN PRIVATE KEY-----`,
     PKCS#8).
  2. No Google Agenda de `ms.banhoetosa@gmail.com`, abra **Configurações → Compartilhar com
     pessoas específicas**, adicione o e-mail da conta de serviço com permissão **Fazer
     alterações nos eventos**.
  3. Configure no Worker (Cloudflare Dashboard → Workers → `site-ms` → Settings → Variables and
     Secrets, ou `npx wrangler secret put`):
     - `GOOGLE_SERVICE_ACCOUNT_EMAIL`: e-mail da conta de serviço;
     - `GOOGLE_PRIVATE_KEY`: chave privada PEM da conta de serviço (quebras de linha reais ou
       `\n`);
     - `GOOGLE_CALENDAR_ID` (opcional): padrão `ms.banhoetosa@gmail.com`.
  4. Os eventos não usam convidados (`attendees`), pois contas de serviço sem delegação de
     domínio não podem convidar participantes; o evento fica diretamente no calendário
     compartilhado.
- A migração `migrations/0011_feriados_google_calendar.sql` cria as exceções de feriado e a
  tabela de estado da sincronização (`booking_calendar_events`).

### Confirmação da solicitação e envio ao motorista

- Status da solicitação: `novo` → `aguardando_confirmacao` → `confirmado` → `em_andamento` →
  `concluido` (ou `cancelado` em qualquer etapa).
- Após verificar os dados de uma solicitação `novo`, o administrador coloca o status em
  **Aguardando confirmação do cliente**. Nesse status, o card exibe o botão **Enviar WhatsApp
  para o cliente** com mensagem pronta contendo pet, serviços, data/horário, endereço do Táxi
  Pet (quando houver) e pedido de confirmação.
- Depois que o cliente confirmar, o administrador altera o status para **Confirmado pelo
  cliente**. Se houver Táxi Pet, o card exibe o botão **Enviar dados ao motorista pelo
  WhatsApp** para cada motorista responsável com telefone cadastrado na aba Equipe. A mensagem
  contém nome do tutor, telefone de contato, endereço, tipo de animal, descrição dos serviços e
  valor total a ser cobrado por todo o serviço (é necessário ter o valor final e o motorista
  definidos em “Definir responsáveis e valor”).
- Solicitações em `aguardando_confirmacao` e `confirmado` continuam ocupando a vaga na agenda.
- A aba **Solicitações** possui filtro por status (Todos, Novo, Aguardando confirmação do cliente,
  Confirmado pelo cliente, Em andamento, Concluído e Cancelado). A API aceita o mesmo filtro via
  `GET /api/admin/bookings?status=novo|concluido|...`.

### Proteção anti-bot

- Honeypot invisível (`website`), origem same-origin e prova de trabalho (PoW) SHA-256 de uso
  único com validade de 10 minutos, emitida por `POST /api/agenda/challenge`.
- Limites de tentativas no D1: 12 agendamentos por IP a cada 15 minutos, 6 por telefone a cada
  hora, 30 consultas de telefone por IP e 10 por telefone a cada 15 minutos, 10 solicitações de
  OTP por IP e 3 por telefone a cada 15 minutos, 30 verificações de OTP por IP e 10 por telefone
  a cada 15 minutos, 30 cotações de Táxi Pet por IP a cada 15 minutos e 120 desafios por IP a
  cada 10 minutos.
- Cloudflare Turnstile é opcional e fica desativado por padrão. Para ativar, configure
  `TURNSTILE_ENABLED=true`, `TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET_KEY` no Worker. Com a
  ativação explícita, a verificação é exigida no agendamento da agenda, na solicitação de OTP e
  no login administrativo. Desativado (ou sem as três variáveis), a verificação não é exibida e
  a proteção padrão (honeypot + PoW + OTP/2FA + limites) continua ativa. Se o widget apresentar
  erro 600010 no navegador, mantenha-o desativado ou revise o widget/hostnames no painel da
  Cloudflare antes de reativar. Não grave essas chaves no repositório.
- Recomenda-se complementar com regras de rate limiting/WAF no Cloudflare para `/api/*` e
  `/admin`, além do bloqueio já feito no Worker.

## Táxi Pet

O cálculo consulta o OpenStreetMap (Nominatim) para geocodificar o endereço e o OSRM para a rota
de carro, com cache no D1. A distância da rota não é multiplicada por 2; ela é usada apenas para
definir a faixa. O valor é fixo de ida e volta conforme a distância da rota de ida:
até 5 km R$ 15,00; acima de 5 até 10 km R$ 20,00; acima de 10 até 15 km R$ 30,00; acima de
15 km fica “A consultar”. O endereço de origem e as faixas (distância máxima e valor em centavos)
são configuráveis no painel administrativo. O valor do Táxi Pet é repassado 100% ao motorista
responsável, separado dos valores de banhista e tosador; no caso “A consultar”, o valor do táxi
é o que excede os serviços com preço conhecido no valor final definido pela equipe.
