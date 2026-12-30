import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import worker from '../src/worker.js';

const ORIGIN = 'https://site.test';
const SESSION_TOKEN = 'token-de-teste-com-mais-de-vinte-caracteres';
const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

let platform;
let db;

async function applyMigrations(filter) {
  for (const file of readdirSync(MIGRATIONS_DIR).sort().filter(filter)) {
    const statements = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8')
      .split(/;\s*(?:\n|$)/)
      .filter((statement) => statement.replace(/^\s*--.*$/gm, '').trim());
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
}

let testIpCounter = 10;

async function call(method, path, body, { authenticated = true, ip } = {}) {
  const headers = { Origin: ORIGIN, 'CF-Connecting-IP': ip || `203.0.113.${testIpCounter++ % 240}` };
  if (authenticated) headers.Cookie = `ms_admin_session=${SESSION_TOKEN}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { DB: db }
  );
  return { status: response.status, ...(await response.json()) };
}

async function solveChallenge(ip) {
  const challengeResult = await call(
    'POST',
    '/api/agenda/challenge',
    {},
    { authenticated: false, ip }
  );
  assert.ok(challengeResult.ok, challengeResult.error);
  const { id, difficulty } = challengeResult.challenge;
  const prefix = '0'.repeat(difficulty);
  for (let answer = 0; answer < 10000000; answer += 1) {
    if (sha256(`${id}:${answer}`).startsWith(prefix)) {
      return { challengeId: id, challengeAnswer: String(answer) };
    }
  }
  throw new Error('Não foi possível resolver o desafio de segurança.');
}

async function ok(method, path, body) {
  const result = await call(method, path, body);
  assert.ok(result.ok, `${method} ${path}: ${result.error}`);
  return result;
}

async function createCollaborator(name, roles) {
  return (await ok('POST', '/api/admin/collaborators', { name, roles })).collaborator;
}

const servicePayload = (name, roles) => ({
  name,
  categoryLabel: 'Teste',
  categories: ['banho'],
  priceLabel: 'R$ 100,00',
  roles,
});

const percent = (role, commissionValue) => ({ role, commissionType: 'percent', commissionValue });
const fixed = (role, commissionValue) => ({ role, commissionType: 'fixed', commissionValue });

async function createService(name, roles) {
  return (await ok('POST', '/api/admin/services', servicePayload(name, roles))).service;
}

async function createBooking(service, extra = {}) {
  const ip = `198.51.100.${testIpCounter++ % 240}`;
  const challenge = await solveChallenge(ip);
  const result = await call(
    'POST',
    '/api/bookings',
    {
      tutorName: 'Maria',
      petName: 'Thor',
      petType: 'Cão pequeno',
      serviceId: service.id,
      ...challenge,
      ...extra,
    },
    { authenticated: false, ip }
  );
  assert.equal(result.status, 201, result.error);
  return result.booking;
}

const assign = (booking, priceCents, collaborators) =>
  call('PUT', `/api/admin/bookings/${booking.id}/assignment`, { priceCents, collaborators });

const setStatus = (booking, status) =>
  call('PATCH', `/api/admin/bookings/${booking.id}`, { status });

const amounts = (booking) =>
  booking.assignments.map(({ role, collaborators }) => [
    role,
    ...collaborators.map(({ name, amountCents }) => `${name}:${amountCents}`),
  ]);

/* Move a conclusão para uma data isolada, para os relatórios não se misturarem. */
async function concludeAt(booking, completedAt) {
  const result = await setStatus(booking, 'concluido');
  assert.ok(result.ok, result.error);
  await db
    .prepare('UPDATE bookings SET completed_at = ? WHERE id = ?')
    .bind(completedAt, booking.id)
    .run();
}

const financeOn = (from, to = from) =>
  ok('GET', `/api/admin/finance?period=custom&from=${from}&to=${to}`);

before(async () => {
  platform = await getPlatformProxy({ persist: false });
  db = platform.env.DB;

  await applyMigrations((file) => file < '0005');
  await db.batch([
    db.prepare(
      `INSERT INTO bookings (id, tutor_name, pet_name, pet_type, service_id, service_name, status, updated_at)
       VALUES (1, 'Ana', 'Rex', 'Cão', 18, 'Banho + Tosa Verão — Pequeno', 'concluido', '2026-01-10T12:00:00.000Z'),
              (2, 'Bia', 'Mel', 'Cão', NULL, 'Tosa na Tesoura', 'novo', '2026-01-10T12:00:00.000Z')`
    ),
  ]);
  await applyMigrations((file) => file >= '0005');

  await db.batch([
    db.prepare(
      `INSERT INTO admins (id, email, password_hash, password_salt) VALUES (1, 'admin@teste.local', '-', '-')`
    ),
    db
      .prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, 1, ?)')
      .bind(sha256(SESSION_TOKEN), Date.now() + 3600000),
  ]);
});

after(() => platform.dispose());

test('migração define as funções do catálogo e preserva as solicitações existentes', async () => {
  const { services } = await ok('GET', '/api/admin/services');
  const rolesOf = (id) => services.find((service) => service.id === id).roles.map(({ role }) => role);

  assert.equal(services.length, 24);
  assert.deepEqual(rolesOf(7), ['motorista']);
  assert.deepEqual(rolesOf(8), ['banhista']);
  assert.deepEqual(rolesOf(18), ['banhista', 'tosador']);
  assert.deepEqual(rolesOf(23), ['tosador']);
  assert.ok(services.every(({ roles }) => roles.every((rule) => rule.commissionValue === 0)));

  const { bookings } = await ok('GET', '/api/admin/bookings');
  const [first, second] = [1, 2].map((id) => bookings.find((booking) => booking.id === id));
  assert.equal(first.completedAt, '2026-01-10T12:00:00.000Z');
  assert.deepEqual(first.rules.map(({ role }) => role), ['banhista', 'tosador']);
  assert.deepEqual(second.rules.map(({ role }) => role), ['tosador']);
});

test('novas rotas exigem login e a API pública não expõe os repasses', async () => {
  for (const path of ['/api/admin/collaborators', '/api/admin/finance']) {
    assert.equal((await call('GET', path, undefined, { authenticated: false })).status, 401);
  }
  const { services } = await call('GET', '/api/services', undefined, { authenticated: false });
  assert.ok(services.every((service) => !('roles' in service)));
});

test('colaborador acumula funções e não perde função com histórico', async () => {
  const person = await createCollaborator('Duda', ['motorista', 'banhista', 'tosador']);
  assert.deepEqual(person.roles, ['banhista', 'tosador', 'motorista']);
  assert.equal((await call('POST', '/api/admin/collaborators', { name: 'Sem função', roles: [] })).status, 400);

  const booking = await createBooking(await createService('Histórico', [percent('banhista', 10)]));
  assert.ok((await assign(booking, 1000, { banhista: [person.id] })).ok);

  const path = `/api/admin/collaborators/${person.id}`;
  const blocked = await call('PUT', path, { name: 'Duda', roles: ['tosador'] });
  assert.equal(blocked.status, 409);
  const updated = await ok('PUT', path, { name: 'Duda', roles: ['banhista'], active: false });
  assert.deepEqual(updated.collaborator.roles, ['banhista']);
  assert.equal(updated.collaborator.active, false);
});

test('banho e tosa pagam cada função com o próprio percentual', async () => {
  const ana = await createCollaborator('Ana', ['banhista']);
  const caio = await createCollaborator('Caio', ['tosador']);
  const service = await createService('Combo', [percent('banhista', 15), percent('tosador', 35)]);
  const booking = await createBooking(service);

  const missing = await assign(booking, 11990, { tosador: [caio.id] });
  assert.match(missing.error, /Banhista/);
  const wrongRole = await assign(booking, 11990, { banhista: [caio.id], tosador: [caio.id] });
  assert.equal(wrongRole.status, 400);

  const saved = await assign(booking, 11990, { banhista: [ana.id], tosador: [caio.id] });
  assert.deepEqual(amounts(saved.booking), [
    ['banhista', 'Ana:1799'],
    ['tosador', 'Caio:4197'],
  ]);
});

test('vários responsáveis dividem o repasse sem perder centavos', async () => {
  const people = [];
  for (const name of ['P1', 'P2', 'P3']) people.push(await createCollaborator(name, ['banhista']));
  const booking = await createBooking(await createService('Trio', [percent('banhista', 100)]));
  const ids = people.map(({ id }) => id).reverse();

  const saved = await assign(booking, 1000, { banhista: [...ids, ids[0]] });
  assert.deepEqual(amounts(saved.booking), [['banhista', 'P1:334', 'P2:333', 'P3:333']]);
});

test('conclusão exige responsáveis e congela a regra vigente', async () => {
  const eva = await createCollaborator('Eva', ['banhista']);
  const service = await createService('Congelado', [percent('banhista', 0)]);
  const booking = await createBooking(service);
  const changeRule = (value) =>
    ok('PUT', `/api/admin/services/${service.id}`, servicePayload('Congelado', [percent('banhista', value)]));

  const early = await setStatus(booking, 'concluido');
  assert.equal(early.code, 'ASSIGNMENT_REQUIRED');

  await assign(booking, 10000, { banhista: [eva.id] });
  await changeRule(40);
  const concluded = await setStatus(booking, 'concluido');
  assert.deepEqual(amounts(concluded.booking), [['banhista', 'Eva:4000']]);

  await changeRule(50);
  const corrected = await assign(booking, 20000, { banhista: [eva.id] });
  assert.deepEqual(amounts(corrected.booking), [['banhista', 'Eva:8000']]);
  assert.equal(corrected.booking.completedAt, concluded.booking.completedAt);

  const reopened = await setStatus(booking, 'em_andamento');
  assert.equal(reopened.booking.completedAt, null);
  assert.deepEqual(amounts(reopened.booking), [['banhista', 'Eva:10000']]);
});

test('atendimento concluído com 0% pode receber a regra definida depois', async () => {
  const gil = await createCollaborator('Gil', ['banhista']);
  const service = await createService('Sem regra', [percent('banhista', 0)]);
  const booking = await createBooking(service);
  await assign(booking, 5000, { banhista: [gil.id] });
  await setStatus(booking, 'concluido');

  await ok('PUT', `/api/admin/services/${service.id}`, servicePayload('Sem regra', [fixed('banhista', 1500)]));
  const listed = (await ok('GET', '/api/admin/bookings')).bookings.find(({ id }) => id === booking.id);
  assert.deepEqual(amounts(listed), [['banhista', 'Gil:0']]);

  const saved = await assign(booking, 5000, { banhista: [gil.id] });
  assert.deepEqual(amounts(saved.booking), [['banhista', 'Gil:1500']]);
});

test('valida regras de repasse, cadastro inativo e solicitação cancelada', async () => {
  const over = [percent('banhista', 60), percent('tosador', 50)];
  assert.match((await call('POST', '/api/admin/services', servicePayload('Acima', over))).error, /100%/);
  assert.equal((await call('POST', '/api/admin/services', servicePayload('Vazio', []))).status, 400);

  const hugo = await createCollaborator('Hugo', ['banhista', 'tosador']);
  const service = await createService('Fixo', [fixed('banhista', 3000), fixed('tosador', 3000)]);
  const booking = await createBooking(service);
  const both = { banhista: [hugo.id], tosador: [hugo.id] };
  assert.match((await assign(booking, 5000, both)).error, /acima do valor final/);
  assert.ok((await assign(booking, 6000, both)).ok);

  await ok('PUT', `/api/admin/collaborators/${hugo.id}`, { ...hugo, active: false });
  assert.ok((await assign(booking, 7000, both)).ok, 'quem já estava no atendimento continua');
  assert.match((await assign(await createBooking(service), 7000, both)).error, /inativo/);

  await setStatus(booking, 'cancelado');
  assert.equal((await assign(booking, 7000, both)).status, 400);
});

test('excluir o serviço não apaga a regra das solicitações abertas', async () => {
  const iris = await createCollaborator('Iris', ['tosador']);
  const service = await createService('Excluído', [percent('tosador', 30)]);
  const booking = await createBooking(service);
  await ok('DELETE', `/api/admin/services/${service.id}`);

  const saved = await assign(booking, 10000, { tosador: [iris.id] });
  assert.deepEqual(amounts(saved.booking), [['tosador', 'Iris:3000']]);
});

test('financeiro consolida por pessoa e conta cada atendimento uma vez', async () => {
  const joao = await createCollaborator('João', ['banhista', 'tosador']);
  const lia = await createCollaborator('Lia', ['banhista']);
  const combo = await createService('Consolidado', [percent('banhista', 20), percent('tosador', 30)]);
  const day = '2026-05-10';

  const first = await createBooking(combo);
  await assign(first, 10000, { banhista: [joao.id], tosador: [joao.id] });
  await concludeAt(first, `${day}T15:00:00.000Z`);
  const second = await createBooking(combo);
  await assign(second, 20000, { banhista: [lia.id], tosador: [joao.id] });
  await concludeAt(second, `${day}T16:00:00.000Z`);
  await assign(await createBooking(combo), 90000, { banhista: [lia.id], tosador: [joao.id] });

  const report = await financeOn(day);
  assert.deepEqual(report.totals, {
    bookingsCount: 2,
    revenueCents: 30000,
    payoutsCents: 15000,
    byRole: { banhista: 6000, tosador: 9000, motorista: 0 },
  });
  assert.deepEqual(
    report.collaborators.map(({ name, bookingsCount, totalCents }) => [name, bookingsCount, totalCents]),
    [
      ['João', 2, 11000],
      ['Lia', 1, 4000],
    ]
  );
  assert.deepEqual(
    report.bookings[0].payouts.map(({ name, amountCents }) => [name, amountCents]),
    [['João', 5000]]
  );
});

test('período do financeiro segue o dia em Brasília', async () => {
  const nina = await createCollaborator('Nina', ['banhista']);
  const service = await createService('Virada', [percent('banhista', 50)]);
  for (const completedAt of ['2026-03-01T02:59:59.999Z', '2026-03-01T03:00:00.000Z']) {
    const booking = await createBooking(service);
    await assign(booking, 1000, { banhista: [nina.id] });
    await concludeAt(booking, completedAt);
  }

  assert.equal((await financeOn('2026-02-28')).totals.bookingsCount, 1);
  assert.equal((await financeOn('2026-03-01')).totals.bookingsCount, 1);
  assert.equal((await financeOn('2026-02-28', '2026-03-01')).totals.bookingsCount, 2);
  assert.equal((await call('GET', '/api/admin/finance?period=custom&from=2026-02-30&to=2026-03-01')).status, 400);
  for (const period of ['today', 'week', 'month']) await ok('GET', `/api/admin/finance?period=${period}`);
});

test('relatório funciona com mais de 100 atendimentos', async () => {
  const olga = await createCollaborator('Olga', ['banhista']);
  const service = await createService('Volume', [percent('banhista', 10)]);
  const template = await createBooking(service);
  await assign(template, 1000, { banhista: [olga.id] });
  await concludeAt(template, '2026-07-01T12:00:00.000Z');

  const numbers = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 149)';
  await db.batch([
    db.prepare(
      `INSERT INTO bookings (id, tutor_name, pet_name, pet_type, service_name, status, price_cents, completed_at)
       ${numbers} SELECT 10000 + i, 'T', 'P', 'Cão', 'Volume', 'concluido', 1000, '2026-07-01T12:00:00.000Z' FROM n`
    ),
    db.prepare(
      `INSERT INTO booking_roles (booking_id, role, commission_value)
       ${numbers} SELECT 10000 + i, 'banhista', 10 FROM n`
    ),
    db
      .prepare(
        `INSERT INTO booking_collaborators (booking_id, role, collaborator_id, amount_cents)
         ${numbers} SELECT 10000 + i, 'banhista', ?, 100 FROM n`
      )
      .bind(olga.id),
  ]);

  const report = await financeOn('2026-07-01');
  assert.equal(report.totals.bookingsCount, 150);
  assert.equal(report.collaborators[0].totalCents, 15000);
  assert.equal((await ok('GET', '/api/admin/bookings')).bookings.length, 100);
});

test('Táxi Pet usa o motorista e o valor estimado pela rota', async () => {
  const address = 'Rua Teste, 100, Alvorada/RS';
  await db.batch([
    db
      .prepare(
        `INSERT INTO geo_cache (query_key, query_text, lat, lng, display_name) VALUES (?, ?, -30.0, -51.0, 'Rua Teste')`
      )
      .bind(sha256(address.toLowerCase()), address),
    db.prepare(
      `INSERT INTO route_cache (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s)
       VALUES ('-29.99717,-51.07232;-30,-51', -29.99717, -51.07232, -30, -51, 5000, 600)`
    ),
  ]);
  const paulo = await createCollaborator('Paulo', ['motorista']);
  const booking = await createBooking({ id: 7 }, { address });
  assert.equal(booking.quote.estimatedPriceCents, 3300);

  const saved = await assign(booking, 3300, { motorista: [paulo.id] });
  assert.deepEqual(amounts(saved.booking), [['motorista', 'Paulo:0']]);
});
