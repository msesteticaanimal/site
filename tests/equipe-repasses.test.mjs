import assert from 'node:assert/strict';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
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
let helperIpCounter = 0;

function uniqueIp() {
  helperIpCounter += 1;
  return `192.0.2.${helperIpCounter}`;
}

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

const servicePayload = (name, roles, priceLabel = 'R$ 100,00') => ({
  name,
  categoryLabel: 'Teste',
  categories: ['banho'],
  priceLabel,
  roles,
});

async function createService(name, roles, priceLabel) {
  return (await ok('POST', '/api/admin/services', servicePayload(name, roles, priceLabel))).service;
}

let bookingPhoneCounter = 0;
let bookingSlotState = null;

function localTodayText() {
  return new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDaysDate(dateText, days) {
  const [year, month, day] = dateText.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function nextBookingSlot() {
  const times = ['09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];
  const today = localTodayText();
  if (!bookingSlotState) bookingSlotState = { dayOffset: 1, timeIndex: 0, used: 0 };
  const advanceDay = () => {
    bookingSlotState.dayOffset += 1;
    bookingSlotState.timeIndex = 0;
    bookingSlotState.used = 0;
    let date = addDaysDate(today, bookingSlotState.dayOffset);
    while (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) {
      bookingSlotState.dayOffset += 1;
      date = addDaysDate(today, bookingSlotState.dayOffset);
    }
  };
  let date = addDaysDate(today, bookingSlotState.dayOffset);
  while (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) {
    advanceDay();
    date = addDaysDate(today, bookingSlotState.dayOffset);
  }
  if (bookingSlotState.timeIndex >= times.length) {
    advanceDay();
    date = addDaysDate(today, bookingSlotState.dayOffset);
  }
  const time = times[bookingSlotState.timeIndex];
  bookingSlotState.used += 1;
  if (bookingSlotState.used >= 2) {
    bookingSlotState.used = 0;
    bookingSlotState.timeIndex += 1;
  }
  return { date, time };
}

async function createBooking(service, extra = {}) {
  const ip = `198.51.100.${testIpCounter++ % 240}`;
  const challenge = await solveChallenge(ip);
  const { date, time } = nextBookingSlot();
  bookingPhoneCounter += 1;
  const result = await call(
    'POST',
    '/api/agenda/bookings',
    {
      tutorName: 'Maria',
      phone: `519${String(10000000 + bookingPhoneCounter)}`,
      petName: 'Thor',
      species: 'cao',
      size: 'M',
      petBreed: 'SRD',
      notes: '',
      address: '',
      serviceIds: [service.id],
      date,
      time,
      ...extra,
      ...challenge,
    },
    { authenticated: false, ip }
  );
  assert.equal(result.status, 201, result.error);
  return result.booking;
}

const assign = (booking, priceCents, collaborators, roleAmounts = {}) =>
  call('PUT', `/api/admin/bookings/${booking.id}/assignment`, {
    priceCents,
    collaborators,
    roleAmounts,
  });

const setStatus = (booking, status) =>
  call('PATCH', `/api/admin/bookings/${booking.id}`, { status });

const amounts = (booking) =>
  booking.assignments.map(({ role, collaborators }) => [
    role,
    ...collaborators.map(({ name, amountCents }) => `${name}:${amountCents}`),
  ]);

function base32ToBuffer(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(secret).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totpCodeFor(secret, step = Math.floor(Date.now() / 1000 / 30)) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32ToBuffer(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1000000).padStart(6, '0');
}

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

  assert.equal(services.length, 27);
  assert.deepEqual(rolesOf(7), ['motorista']);
  assert.deepEqual(rolesOf(8), ['banhista']);
  assert.deepEqual(rolesOf(18), ['banhista', 'tosador']);
  assert.deepEqual(rolesOf(23), ['tosador']);
  assert.deepEqual(rolesOf(31), ['banhista']);
  assert.deepEqual(rolesOf(32), ['banhista', 'tosador']);
  assert.deepEqual(rolesOf(33), ['banhista', 'tosador']);

  const byId = (id) => services.find((service) => service.id === id);
  assert.equal(byId(7).species, 'ambos');
  assert.equal(byId(7).priceLabel, 'A partir de R$ 15,00');
  assert.equal(byId(8).species, 'cao');
  assert.deepEqual(
    [31, 32, 33].map((id) => [byId(id).species, byId(id).priceLabel]),
    [
      ['gato', 'R$ 80,00'],
      ['gato', 'R$ 119,99'],
      ['gato', 'R$ 139,90'],
    ]
  );

  const allRules = services.flatMap((service) => service.roles);
  assert.ok(
    allRules.every((rule) =>
      rule.role === 'motorista'
        ? rule.commissionType === 'percent' && rule.commissionValue === 100
        : rule.commissionType === 'fixed' && rule.commissionValue === 0
    )
  );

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

test('catálogo público filtra por espécie e cadastro de serviço define a espécie', async () => {
  const dogs = await call('GET', '/api/services?species=cao', undefined, { authenticated: false });
  const cats = await call('GET', '/api/services?species=gato', undefined, { authenticated: false });
  const dogIds = dogs.services.map((service) => service.id);
  const catIds = cats.services.map((service) => service.id);

  assert.ok(dogIds.includes(8) && dogIds.includes(7));
  assert.ok(![31, 32, 33].some((id) => dogIds.includes(id)));
  assert.ok(catIds.includes(31) && catIds.includes(32) && catIds.includes(33) && catIds.includes(7));
  assert.ok(!catIds.includes(8));

  const catService = await ok('POST', '/api/admin/services', {
    ...servicePayload('Banho Felino Teste', ['banhista'], 'R$ 80,00'),
    species: 'gato',
  });
  assert.equal(catService.service.species, 'gato');
  const defaultService = await ok('POST', '/api/admin/services', servicePayload('Cão Teste', ['banhista']));
  assert.equal(defaultService.service.species, 'cao');
  const taxiService = await ok('POST', '/api/admin/services', {
    name: 'Táxi Teste',
    species: 'gato',
    categoryLabel: 'Táxi Pet',
    categories: ['taxi'],
    priceLabel: 'A partir de R$ 15,00',
    isTaxi: true,
    roles: ['motorista'],
  });
  assert.equal(taxiService.service.species, 'ambos');
  assert.equal(
    (
      await call('POST', '/api/admin/services', {
        ...servicePayload('Espécie inválida', ['banhista']),
        species: 'ave',
      })
    ).status,
    400
  );
});

test('colaborador acumula funções e não perde função com histórico', async () => {
  const person = await createCollaborator('Duda', ['motorista', 'banhista', 'tosador']);
  assert.deepEqual(person.roles, ['banhista', 'tosador', 'motorista']);
  assert.equal((await call('POST', '/api/admin/collaborators', { name: 'Sem função', roles: [] })).status, 400);

  const booking = await createBooking(await createService('Histórico', ['banhista']));
  assert.ok(
    (await assign(booking, 10000, { banhista: [person.id] }, { banhista: 1500 })).ok
  );

  const path = `/api/admin/collaborators/${person.id}`;
  const blocked = await call('PUT', path, { name: 'Duda', roles: ['tosador'] });
  assert.equal(blocked.status, 409);
  const updated = await ok('PUT', path, { name: 'Duda', roles: ['banhista'], active: false });
  assert.deepEqual(updated.collaborator.roles, ['banhista']);
  assert.equal(updated.collaborator.active, false);
});

test('valor final respeita o catálogo e banhista/tosador recebem repasse manual por função', async () => {
  const ana = await createCollaborator('Ana', ['banhista']);
  const caio = await createCollaborator('Caio', ['tosador']);
  const service = await createService('Combo', ['banhista', 'tosador'], 'R$ 119,90');
  const booking = await createBooking(service);
  assert.equal(booking.pricing.catalogTotalCents, 11990);
  assert.equal(booking.pricing.requiresManualPrice, false);

  const wrongPrice = await assign(
    booking,
    11900,
    { banhista: [ana.id], tosador: [caio.id] },
    { banhista: 1500, tosador: 3500 }
  );
  assert.equal(wrongPrice.status, 400);
  assert.equal(wrongPrice.code, 'CATALOG_PRICE_MISMATCH');

  const missing = await assign(
    booking,
    11990,
    { tosador: [caio.id] },
    { banhista: 1500, tosador: 3500 }
  );
  assert.match(missing.error, /Banhista/);

  const missingAmount = await assign(
    booking,
    11990,
    { banhista: [ana.id], tosador: [caio.id] },
    { banhista: 1500 }
  );
  assert.equal(missingAmount.status, 400);
  assert.equal(missingAmount.code, 'ROLE_AMOUNT_REQUIRED');
  assert.match(missingAmount.error, /tosador/i);

  const wrongRole = await assign(
    booking,
    11990,
    { banhista: [caio.id], tosador: [caio.id] },
    { banhista: 1500, tosador: 3500 }
  );
  assert.equal(wrongRole.status, 400);

  const saved = await assign(
    booking,
    11990,
    { banhista: [ana.id], tosador: [caio.id] },
    { banhista: 1799, tosador: 4197 }
  );
  assert.ok(saved.ok, saved.error);
  assert.deepEqual(amounts(saved.booking), [
    ['banhista', 'Ana:1799'],
    ['tosador', 'Caio:4197'],
  ]);
});

test('desconto é aplicado sobre o valor dos serviços e entra no financeiro', async () => {
  const nina = await createCollaborator('Nina Desconto', ['banhista']);
  const service = await createService('Desconto', ['banhista'], 'R$ 119,90');
  const booking = await createBooking(service);
  const payload = (extra) => ({
    priceCents: 11990,
    collaborators: { banhista: [nina.id] },
    roleAmounts: { banhista: 5000 },
    ...extra,
  });

  const wrongCatalog = await call('PUT', `/api/admin/bookings/${booking.id}/assignment`, payload({
    priceCents: 12000,
    discountCents: 1000,
    discountNote: 'Voucher',
  }));
  assert.equal(wrongCatalog.status, 400);
  assert.equal(wrongCatalog.code, 'CATALOG_PRICE_MISMATCH');

  const tooHigh = await call('PUT', `/api/admin/bookings/${booking.id}/assignment`, payload({
    discountCents: 12000,
    discountNote: 'Voucher',
  }));
  assert.equal(tooHigh.status, 400);
  assert.equal(tooHigh.code, 'DISCOUNT_TOO_HIGH');

  const negative = await call(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    payload({ discountCents: -100 })
  );
  assert.equal(negative.status, 400);

  const overPayout = await call('PUT', `/api/admin/bookings/${booking.id}/assignment`, payload({
    discountCents: 1990,
    roleAmounts: { banhista: 10001 },
  }));
  assert.equal(overPayout.status, 400);
  assert.match(overPayout.error, /acima do valor final/);

  const saved = await ok(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    payload({ discountCents: 1990, discountNote: 'Voucher ANIVERSARIO' })
  );
  assert.equal(saved.booking.priceCents, 11990);
  assert.equal(saved.booking.discountCents, 1990);
  assert.equal(saved.booking.discountNote, 'Voucher ANIVERSARIO');
  assert.equal(saved.booking.totalCents, 10000);
  assert.deepEqual(amounts(saved.booking), [['banhista', 'Nina Desconto:5000']]);

  const awaiting = await setStatus(booking, 'aguardando_confirmacao');
  assert.ok(awaiting.ok, awaiting.error);
  assert.match(awaiting.booking.clientConfirmationMessage, /Valor dos serviços: R\$[\s\u00a0]*119,90/);
  assert.match(
    awaiting.booking.clientConfirmationMessage,
    /Desconto: R\$[\s\u00a0]*19,90 \(Voucher ANIVERSARIO\)/
  );
  assert.match(awaiting.booking.clientConfirmationMessage, /Valor total: R\$[\s\u00a0]*100,00/);

  const day = '2026-08-10';
  await concludeAt(booking, `${day}T12:00:00.000Z`);
  const report = await financeOn(day);
  assert.equal(report.totals.revenueCents, 10000);
  assert.equal(report.totals.storeCents, 5000);
  assert.equal(report.bookings[0].priceCents, 10000);
  assert.equal(report.bookings[0].servicePriceCents, 11990);
  assert.equal(report.bookings[0].discountCents, 1990);
  assert.equal(report.bookings[0].discountNote, 'Voucher ANIVERSARIO');
});

test('admin altera serviços antes de concluir e bloqueia depois', async () => {
  const ana = await createCollaborator('Ana Serviço', ['banhista']);
  const caio = await createCollaborator('Caio Serviço', ['tosador']);
  const pequeno = await createService('Serviço Pequeno', ['banhista'], 'R$ 80,00');
  const grande = await createService(
    'Serviço Grande',
    ['banhista', 'tosador'],
    'R$ 150,00'
  );
  const booking = await createBooking(pequeno);
  assert.ok(
    (await assign(
      booking,
      8000,
      { banhista: [ana.id] },
      { banhista: 2000 }
    )).ok
  );

  const taxiBlocked = await call('PUT', `/api/admin/bookings/${booking.id}/services`, {
    serviceIds: [7],
  });
  assert.equal(taxiBlocked.status, 400);
  assert.equal(taxiBlocked.code, 'TAXI_ROUTE_REQUIRED');

  const changed = await ok('PUT', `/api/admin/bookings/${booking.id}/services`, {
    serviceIds: [grande.id],
  });
  assert.equal(changed.booking.serviceId, grande.id);
  assert.equal(changed.booking.serviceName, 'Serviço Grande');
  assert.deepEqual(
    changed.booking.services.map(({ id, name }) => [id, name]),
    [[grande.id, 'Serviço Grande']]
  );
  assert.equal(changed.booking.pricing.catalogTotalCents, 15000);
  assert.equal(changed.booking.priceCents, null);
  assert.equal(changed.booking.totalCents, null);
  const banhista = changed.booking.assignments.find(({ role }) => role === 'banhista');
  const tosador = changed.booking.assignments.find(({ role }) => role === 'tosador');
  assert.deepEqual(
    banhista.collaborators.map(({ name, amountCents }) => [name, amountCents]),
    [['Ana Serviço', 2000]]
  );
  assert.deepEqual(tosador.collaborators, []);

  const saved = await ok('PUT', `/api/admin/bookings/${booking.id}/assignment`, {
    priceCents: 15000,
    discountCents: 500,
    discountNote: 'Promo',
    collaborators: { banhista: [ana.id], tosador: [caio.id] },
    roleAmounts: { banhista: 4000, tosador: 3000 },
  });
  assert.equal(saved.booking.totalCents, 14500);
  const concluded = await setStatus(booking, 'concluido');
  assert.ok(concluded.ok, concluded.error);

  const blocked = await call('PUT', `/api/admin/bookings/${booking.id}/services`, {
    serviceIds: [pequeno.id],
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'BOOKING_SERVICES_LOCKED');
  const listed = (await ok('GET', '/api/admin/bookings')).bookings.find(
    ({ id }) => id === booking.id
  );
  assert.equal(listed.serviceId, grande.id);
});

test('vários responsáveis dividem o repasse sem perder centavos', async () => {
  const people = [];
  for (const name of ['P1', 'P2', 'P3']) people.push(await createCollaborator(name, ['banhista']));
  const booking = await createBooking(await createService('Trio', ['banhista']));
  const ids = people.map(({ id }) => id).reverse();

  const saved = await assign(
    booking,
    10000,
    { banhista: [...ids, ids[0]] },
    { banhista: 1000 }
  );
  assert.ok(saved.ok, saved.error);
  assert.deepEqual(amounts(saved.booking), [['banhista', 'P1:334', 'P2:333', 'P3:333']]);
});

test('conclusão exige responsáveis e congela os valores manuais registrados', async () => {
  const eva = await createCollaborator('Eva', ['banhista']);
  const tiago = await createCollaborator('Tiago', ['tosador']);
  const service = await createService('Congelado', ['banhista', 'tosador']);
  const booking = await createBooking(service);
  const collabs = { banhista: [eva.id], tosador: [tiago.id] };

  const early = await setStatus(booking, 'concluido');
  assert.equal(early.code, 'ASSIGNMENT_REQUIRED');

  await assign(booking, 10000, collabs, { banhista: 4000, tosador: 1000 });
  const concluded = await setStatus(booking, 'concluido');
  assert.ok(concluded.ok, concluded.error);
  assert.deepEqual(amounts(concluded.booking), [
    ['banhista', 'Eva:4000'],
    ['tosador', 'Tiago:1000'],
  ]);

  const corrected = await assign(booking, 10000, collabs, { banhista: 5000, tosador: 2000 });
  assert.ok(corrected.ok, corrected.error);
  assert.deepEqual(amounts(corrected.booking), [
    ['banhista', 'Eva:5000'],
    ['tosador', 'Tiago:2000'],
  ]);
  assert.equal(corrected.booking.completedAt, concluded.booking.completedAt);

  const reopened = await setStatus(booking, 'em_andamento');
  assert.equal(reopened.booking.completedAt, null);
  assert.deepEqual(amounts(reopened.booking), [
    ['banhista', 'Eva:5000'],
    ['tosador', 'Tiago:2000'],
  ]);

  assert.ok((await setStatus(booking, 'concluido')).ok);
  await ok('PUT', `/api/admin/services/${service.id}`, servicePayload('Congelado', ['banhista'], 'R$ 200,00'));
  const listed = (await ok('GET', '/api/admin/bookings')).bookings.find(({ id }) => id === booking.id);
  assert.deepEqual(listed.rules.map(({ role }) => role), ['banhista', 'tosador']);
  assert.deepEqual(amounts(listed), [
    ['banhista', 'Eva:5000'],
    ['tosador', 'Tiago:2000'],
  ]);
});

test('serviços a consultar ou a partir de permitem valor manual com mínimo do catálogo', async () => {
  const bruna = await createCollaborator('Bruna', ['banhista']);

  const consult = await createService('Sob consulta', ['banhista'], 'A consultar');
  const consultBooking = await createBooking(consult);
  assert.equal(consultBooking.pricing.catalogTotalCents, null);
  assert.equal(consultBooking.pricing.minimumTotalCents, 0);
  assert.equal(consultBooking.pricing.requiresManualPrice, true);
  assert.equal(consultBooking.services[0].priceRule, 'manual');
  const consultSaved = await assign(
    consultBooking,
    4500,
    { banhista: [bruna.id] },
    { banhista: 2000 }
  );
  assert.ok(consultSaved.ok, consultSaved.error);

  const from = await createService('A partir', ['banhista'], 'A partir de R$ 129,90');
  const fromBooking = await createBooking(from);
  assert.equal(fromBooking.pricing.catalogTotalCents, null);
  assert.equal(fromBooking.pricing.minimumTotalCents, 12990);
  assert.equal(fromBooking.pricing.requiresManualPrice, true);
  assert.equal(fromBooking.services[0].priceRule, 'minimum');

  const below = await assign(
    fromBooking,
    12989,
    { banhista: [bruna.id] },
    { banhista: 5000 }
  );
  assert.equal(below.status, 400);
  assert.equal(below.code, 'CATALOG_PRICE_MISMATCH');
  const atMinimum = await assign(
    fromBooking,
    12990,
    { banhista: [bruna.id] },
    { banhista: 5000 }
  );
  assert.ok(atMinimum.ok, atMinimum.error);
  const above = await assign(
    fromBooking,
    15000,
    { banhista: [bruna.id] },
    { banhista: 5000 }
  );
  assert.ok(above.ok, above.error);
});

test('valida repasses, cadastro inativo e solicitação cancelada', async () => {
  assert.equal(
    (await call('POST', '/api/admin/services', servicePayload('Vazio', []))).status,
    400
  );
  assert.equal(
    (
      await call(
        'POST',
        '/api/admin/services',
        servicePayload('Função repetida', ['banhista', 'banhista'])
      )
    ).status,
    400
  );

  const hugo = await createCollaborator('Hugo', ['banhista', 'tosador']);
  const service = await createService('Fixo', ['banhista', 'tosador']);
  const booking = await createBooking(service);
  const both = { banhista: [hugo.id], tosador: [hugo.id] };

  const negative = await assign(booking, 10000, both, { banhista: -1, tosador: 3000 });
  assert.equal(negative.status, 400);
  const missing = await assign(booking, 10000, both, {});
  assert.equal(missing.status, 400);
  assert.equal(missing.code, 'ROLE_AMOUNT_REQUIRED');
  const over = await assign(booking, 10000, both, { banhista: 6000, tosador: 5000 });
  assert.match(over.error, /acima do valor final/);
  assert.ok((await assign(booking, 10000, both, { banhista: 6000, tosador: 4000 })).ok);

  await ok('PUT', `/api/admin/collaborators/${hugo.id}`, { ...hugo, active: false });
  assert.ok(
    (await assign(booking, 10000, both, { banhista: 6000, tosador: 4000 })).ok,
    'quem já estava no atendimento continua'
  );
  assert.match(
    (await assign(await createBooking(service), 10000, both, { banhista: 1000, tosador: 1000 }))
      .error,
    /inativo/
  );

  await setStatus(booking, 'cancelado');
  assert.equal(
    (await assign(booking, 10000, both, { banhista: 1000, tosador: 1000 })).status,
    400
  );
});

test('excluir o serviço não apaga as funções nem o preço das solicitações abertas', async () => {
  const iris = await createCollaborator('Iris', ['tosador']);
  const service = await createService('Excluído', ['tosador'], 'R$ 100,00');
  const booking = await createBooking(service);
  await ok('DELETE', `/api/admin/services/${service.id}`);

  const saved = await assign(booking, 10000, { tosador: [iris.id] }, { tosador: 3000 });
  assert.ok(saved.ok, saved.error);
  assert.deepEqual(amounts(saved.booking), [['tosador', 'Iris:3000']]);
});

test('financeiro consolida por pessoa e conta cada atendimento uma vez', async () => {
  const joao = await createCollaborator('João', ['banhista', 'tosador']);
  const lia = await createCollaborator('Lia', ['banhista']);
  const combo = await createService('Consolidado', ['banhista', 'tosador']);
  const day = '2026-05-10';

  const first = await createBooking(combo);
  await assign(
    first,
    10000,
    { banhista: [joao.id], tosador: [joao.id] },
    { banhista: 2000, tosador: 3000 }
  );
  await concludeAt(first, `${day}T15:00:00.000Z`);
  const second = await createBooking(combo);
  await assign(
    second,
    10000,
    { banhista: [lia.id], tosador: [joao.id] },
    { banhista: 1500, tosador: 3000 }
  );
  await concludeAt(second, `${day}T16:00:00.000Z`);

  const openService = await createService('Avulsa manual', ['banhista', 'tosador'], 'A consultar');
  const open = await createBooking(openService);
  await assign(
    open,
    90000,
    { banhista: [lia.id], tosador: [joao.id] },
    { banhista: 10000, tosador: 20000 }
  );

  const report = await financeOn(day);
  assert.deepEqual(report.totals, {
    bookingsCount: 2,
    revenueCents: 20000,
    payoutsCents: 9500,
    storeCents: 10500,
    byRole: { banhista: 3500, tosador: 6000, motorista: 0 },
  });
  assert.equal(report.bookings[0].storeCents, 5000);
  assert.equal(report.bookings[1].storeCents, 5500);
  assert.deepEqual(
    report.collaborators.map(({ name, bookingsCount, totalCents }) => [name, bookingsCount, totalCents]),
    [
      ['João', 2, 8000],
      ['Lia', 1, 1500],
    ]
  );
  assert.deepEqual(
    report.bookings[0].payouts.map(({ name, amountCents }) => [name, amountCents]),
    [['João', 5000]]
  );
});

test('período do financeiro segue o dia em Brasília', async () => {
  const nina = await createCollaborator('Nina', ['banhista']);
  const service = await createService('Virada', ['banhista'], 'R$ 10,00');
  for (const completedAt of ['2026-03-01T02:59:59.999Z', '2026-03-01T03:00:00.000Z']) {
    const booking = await createBooking(service);
    await assign(booking, 1000, { banhista: [nina.id] }, { banhista: 500 });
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
  const service = await createService('Volume', ['banhista'], 'R$ 10,00');
  const template = await createBooking(service);
  await assign(template, 1000, { banhista: [olga.id] }, { banhista: 100 });
  await concludeAt(template, '2026-07-01T12:00:00.000Z');

  const numbers = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 149)';
  await db.batch([
    db.prepare(
      `INSERT INTO bookings (id, tutor_name, pet_name, pet_type, service_name, status, price_cents, completed_at)
       ${numbers} SELECT 10000 + i, 'T', 'P', 'Cão', 'Volume', 'concluido', 1000, '2026-07-01T12:00:00.000Z' FROM n`
    ),
    db.prepare(
      `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
       ${numbers} SELECT 10000 + i, 'banhista', 'fixed', 100 FROM n`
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
  assert.equal(report.totals.revenueCents, 150000);
  assert.equal(report.collaborators[0].totalCents, 15000);
  assert.equal((await ok('GET', '/api/admin/bookings')).bookings.length, 100);
});

test('painel filtra solicitações por status', async () => {
  const all = await ok('GET', '/api/admin/bookings');
  const novos = await ok('GET', '/api/admin/bookings?status=novo');
  const concluidos = await ok('GET', '/api/admin/bookings?status=concluido');
  assert.ok(all.bookings.length > 0);
  assert.ok(novos.bookings.some((item) => item.status === 'novo'));
  assert.ok(novos.bookings.every((item) => item.status === 'novo'));
  assert.ok(concluidos.bookings.some((item) => item.status === 'concluido'));
  assert.ok(concluidos.bookings.every((item) => item.status === 'concluido'));

  const invalid = await call('GET', '/api/admin/bookings?status=invalido');
  assert.equal(invalid.status, 400);
});

test('login administrativo ativa e exige 2FA TOTP, sessão de 12h e limite global por IP', async () => {
  const email = 'twofa@teste.local';
  const password = 'SenhaForte123';
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('base64');
  await db
    .prepare(
      `INSERT INTO admins (id, email, password_hash, password_salt, password_iterations, must_change_password)
       VALUES (10, ?, ?, ?, 100000, 0)`
    )
    .bind(email, hash, salt.toString('base64'))
    .run();

  const setup = await call(
    'POST',
    '/api/admin/login',
    { email, password },
    { authenticated: false, ip: uniqueIp() }
  );
  assert.equal(setup.status, 200, setup.error);
  assert.equal(setup.twoFactorSetupRequired, true);
  assert.ok(setup.totp && setup.totp.secret);
  assert.match(setup.totp.otpauthUrl, /^otpauth:\/\/totp\//);

  const secret = setup.totp.secret;
  const step = Math.floor(Date.now() / 1000 / 30);
  const activateIp = uniqueIp();
  const activateResponse = await worker.fetch(
    new Request(`${ORIGIN}/api/admin/2fa/activate`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'CF-Connecting-IP': activateIp,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password, code: totpCodeFor(secret, step) }),
    }),
    { DB: db }
  );
  assert.equal(activateResponse.status, 200);
  const activateData = await activateResponse.json();
  assert.equal(activateData.ok, true);
  assert.equal(activateData.admin.email, email);
  const setCookie = activateResponse.headers.get('set-cookie') || '';
  assert.match(setCookie, /ms_admin_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Max-Age=43200/);

  const withoutCode = await call(
    'POST',
    '/api/admin/login',
    { email, password },
    { authenticated: false, ip: uniqueIp() }
  );
  assert.equal(withoutCode.status, 401);
  assert.equal(withoutCode.code, 'TOTP_REQUIRED');

  const wrongCode = await call(
    'POST',
    '/api/admin/login',
    { email, password, totpCode: '000000' === totpCodeFor(secret, step + 1) ? '111111' : '000000' },
    { authenticated: false, ip: uniqueIp() }
  );
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongCode.code, 'TOTP_INVALID');

  const nextCode = totpCodeFor(secret, step + 1);
  const withCode = await call(
    'POST',
    '/api/admin/login',
    { email, password, totpCode: nextCode },
    { authenticated: false, ip: uniqueIp() }
  );
  assert.equal(withCode.status, 200, withCode.error);
  assert.equal(withCode.admin.email, email);

  const replay = await call(
    'POST',
    '/api/admin/login',
    { email, password, totpCode: nextCode },
    { authenticated: false, ip: uniqueIp() }
  );
  assert.equal(replay.status, 401);
  assert.equal(replay.code, 'TOTP_INVALID');

  const globalIp = '198.51.100.250';
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const result = await call(
      'POST',
      '/api/admin/login',
      { email: `desconhecido${attempt}@teste.local`, password: 'senha-errada' },
      { authenticated: false, ip: globalIp }
    );
    assert.equal(result.status, 401);
    assert.equal(result.code, 'INVALID_CREDENTIALS');
  }
  const blockedIp = await call(
    'POST',
    '/api/admin/login',
    { email: 'outro@teste.local', password: 'senha-errada' },
    { authenticated: false, ip: globalIp }
  );
  assert.equal(blockedIp.status, 429);
  assert.equal(blockedIp.code, 'RATE_LIMITED');
});

test('solicitação aguardando confirmação gera mensagem ao cliente e não envia ao motorista sem táxi', async () => {
  const bruna = await createCollaborator('Bruna Mensagem', ['banhista']);
  const service = await createService('Mensagem', ['banhista'], 'R$ 80,00');
  const booking = await createBooking(service);
  await assign(booking, 8000, { banhista: [bruna.id] }, { banhista: 3000 });

  const awaiting = await setStatus(booking, 'aguardando_confirmacao');
  assert.ok(awaiting.ok, awaiting.error);
  assert.equal(awaiting.booking.status, 'aguardando_confirmacao');
  const awaitingFilter = await ok('GET', '/api/admin/bookings?status=aguardando_confirmacao');
  assert.ok(awaitingFilter.bookings.some((item) => item.id === booking.id));
  assert.ok(awaitingFilter.bookings.every((item) => item.status === 'aguardando_confirmacao'));
  assert.match(awaiting.booking.clientConfirmationMessage, /Mensagem/);
  assert.match(awaiting.booking.clientConfirmationMessage, /confirme o serviço/i);
  assert.match(awaiting.booking.clientConfirmationMessage, /80,00/);
  assert.equal(awaiting.booking.driverDispatchMessage, '');

  const confirmed = await setStatus(booking, 'confirmado');
  assert.ok(confirmed.ok, confirmed.error);
  assert.equal(confirmed.booking.status, 'confirmado');
  assert.equal(confirmed.booking.driverDispatchMessage, '');
});

test('Táxi Pet paga 100% do valor estimado pela rota ao motorista', async () => {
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
  assert.equal(booking.quote.estimatedPriceCents, 1500);
  assert.equal(booking.quote.requiresConsult, false);
  assert.equal(booking.pricing.hasTaxi, true);
  assert.equal(booking.pricing.taxiCents, 1500);
  assert.equal(booking.pricing.taxiRequiresQuote, false);
  assert.equal(booking.pricing.catalogTotalCents, 1500);
  assert.equal(booking.pricing.requiresManualPrice, false);

  const wrong = await assign(booking, 1000, { motorista: [paulo.id] });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.code, 'CATALOG_PRICE_MISMATCH');

  const saved = await assign(booking, 1500, { motorista: [paulo.id] });
  assert.ok(saved.ok, saved.error);
  assert.deepEqual(amounts(saved.booking), [['motorista', 'Paulo:1500']]);
});

test('Táxi Pet aplica faixas fixas de ida e volta e acima de 15 km fica a consultar', async () => {
  const origin = '-29.99717,-51.07232';
  const cases = [
    { address: 'Rua Faixa Um, 10, Alvorada/RS', lat: -30.001, meters: 5000, price: 1500, tier: 5 },
    { address: 'Rua Faixa Dois, 20, Alvorada/RS', lat: -30.002, meters: 7500, price: 2000, tier: 10 },
    { address: 'Rua Faixa Tres, 30, Alvorada/RS', lat: -30.003, meters: 10000, price: 2000, tier: 10 },
    { address: 'Rua Faixa Quatro, 40, Alvorada/RS', lat: -30.004, meters: 12000, price: 3000, tier: 15 },
    { address: 'Rua Faixa Cinco, 50, Alvorada/RS', lat: -30.005, meters: 15000, price: 3000, tier: 15 },
    { address: 'Rua Faixa Longa, 60, Alvorada/RS', lat: -30.006, meters: 16000, price: null, tier: null },
  ];

  await db.batch(
    cases.flatMap((item) => [
      db
        .prepare(
          `INSERT INTO geo_cache (query_key, query_text, lat, lng, display_name)
           VALUES (?, ?, ?, -51.0, ?)`
        )
        .bind(sha256(item.address.toLowerCase()), item.address, item.lat, item.address),
      db.prepare(
        `INSERT INTO route_cache (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s)
         VALUES (?, -29.9971747, -51.0723236, ?, -51.0, ?, 900)`
      ).bind(`${origin};${Number(item.lat.toFixed(5))},-51`, item.lat, item.meters),
    ])
  );

  for (const item of cases) {
    const result = await call(
      'POST',
      '/api/taxi/quote',
      { address: item.address },
      { authenticated: false }
    );
    assert.equal(result.status, 200, result.error);
    const quote = result.quote;
    assert.equal(quote.estimatedPriceCents, item.price, item.address);
    assert.equal(quote.tierMaxKm, item.tier, item.address);
    assert.equal(quote.maxDistanceKm, 15);
    assert.equal(quote.roundTrip, false);
    assert.equal(quote.billedDistanceKm, quote.distanceKm);
    if (item.price === null) {
      assert.equal(quote.requiresConsult, true);
      assert.equal(quote.outsideArea, true);
    } else {
      assert.equal(quote.requiresConsult, false);
      assert.equal(quote.outsideArea, false);
    }
  }
});

test('painel configura as faixas do Táxi Pet e rejeita ordem inválida', async () => {
  const initial = await ok('GET', '/api/admin/taxi-settings');
  assert.deepEqual(initial.settings.tiers, [
    { maxKm: 5, priceCents: 1500 },
    { maxKm: 10, priceCents: 2000 },
    { maxKm: 15, priceCents: 3000 },
  ]);
  assert.equal(initial.settings.maxDistanceKm, 15);

  const invalid = await call('PUT', '/api/admin/taxi-settings', {
    originAddress: initial.settings.originAddress,
    tiers: [
      { maxKm: 10, priceCents: 2000 },
      { maxKm: 5, priceCents: 1500 },
    ],
    priceNote: initial.settings.priceNote,
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.code, 'INVALID_TAXI_TIERS');

  const updated = await ok('PUT', '/api/admin/taxi-settings', {
    originAddress: initial.settings.originAddress,
    tiers: [
      { maxKm: 4, priceCents: 1200 },
      { maxKm: 8, priceCents: 1800 },
    ],
    priceNote: 'Faixas de teste.',
  });
  assert.deepEqual(updated.settings.tiers, [
    { maxKm: 4, priceCents: 1200 },
    { maxKm: 8, priceCents: 1800 },
  ]);
  assert.equal(updated.settings.maxDistanceKm, 8);

  const restored = await ok('PUT', '/api/admin/taxi-settings', {
    originAddress: initial.settings.originAddress,
    tiers: initial.settings.tiers,
    priceNote: initial.settings.priceNote,
  });
  assert.equal(restored.settings.maxDistanceKm, 15);
});
