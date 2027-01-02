import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { getPlatformProxy } from 'wrangler';
import worker, { easterSunday, getHolidaysForYear, holidayForDate } from '../src/worker.js';

const require = createRequire(import.meta.url);
const pow = require('../js/pow.js');

const ORIGIN = 'https://site.test';
const SESSION_TOKEN = 'token-agenda-teste-com-mais-de-vinte-caracteres';
const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

let platform;
let db;
let ipCounter = 0;

function uniqueIp() {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${(ipCounter & 255) || 1}`;
}

async function applyMigrations() {
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    const statements = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8')
      .split(/;\s*(?:\n|$)/)
      .filter((statement) => statement.replace(/^\s*--.*$/gm, '').trim());
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
}

async function call(method, path, body, { authenticated = false, ip, headers = {}, env } = {}) {
  const requestHeaders = {
    Origin: ORIGIN,
    'CF-Connecting-IP': ip || uniqueIp(),
    ...headers,
  };
  if (authenticated) requestHeaders.Cookie = `ms_admin_session=${SESSION_TOKEN}`;
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env || { DB: db }
  );
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, responseHeaders: response.headers, ...data };
}

async function ok(method, path, body, options) {
  const result = await call(method, path, body, options);
  assert.ok(result.ok, `${method} ${path}: ${result.error}`);
  return result;
}

function getChallenge(ip, env) {
  return call('POST', '/api/agenda/challenge', {}, { ip, env });
}

async function solveChallenge(ip = uniqueIp(), env) {
  const result = await getChallenge(ip, env);
  assert.ok(result.ok, result.error);
  return pow.solveChallenge(result.challenge);
}

async function createAgendaBooking(overrides = {}, { ip = uniqueIp(), env } = {}) {
  const proof = await solveChallenge(ip, env);
  return call(
    'POST',
    '/api/agenda/bookings',
    {
      tutorName: 'Maria Silva',
      phone: '(51) 99999-0001',
      petName: 'Thor',
      species: 'cao',
      size: 'M',
      petBreed: 'SRD',
      notes: '',
      address: '',
      serviceIds: [8],
      ...overrides,
      ...proof,
    },
    { ip, env }
  );
}

async function lookupClient(phone, { ip = uniqueIp(), env, verificationToken } = {}) {
  const proof = await solveChallenge(ip, env);
  const params = new URLSearchParams({
    phone,
    challengeId: proof.challengeId,
    challengeAnswer: proof.challengeAnswer,
  });
  if (verificationToken) params.set('verificationToken', verificationToken);
  return call('GET', `/api/agenda/client?${params.toString()}`, undefined, { ip, env });
}

function addDaysText(dateText, days) {
  const [year, month, day] = dateText.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function weekdayOf(dateText) {
  return new Date(`${dateText}T00:00:00Z`).getUTCDay();
}

async function getConfig() {
  return ok('GET', '/api/agenda/config');
}

async function findOpenDate(minOffset = 2) {
  const config = await getConfig();
  const openWeekdays = new Set(
    config.schedule.filter((row) => row.isOpen).map((row) => Number(row.weekday))
  );
  for (let offset = minOffset; offset < minOffset + 14; offset += 1) {
    const date = addDaysText(config.today, offset);
    if (openWeekdays.has(weekdayOf(date)) && !holidayForDate(date)) return date;
  }
  throw new Error('Nenhuma data aberta encontrada para o teste.');
}

function nextWeekday(dateText, targetWeekday, minOffset = 1) {
  for (let offset = minOffset; offset <= minOffset + 6; offset += 1) {
    const candidate = addDaysText(dateText, offset);
    if (weekdayOf(candidate) === targetWeekday) return candidate;
  }
  throw new Error('Dia da semana não encontrado.');
}

function defaultHours() {
  return Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    isOpen: weekday !== 0,
    openTime: '09:00',
    closeTime: '19:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    capacity: 2,
  }));
}

before(async () => {
  platform = await getPlatformProxy({ persist: false });
  db = platform.env.DB;
  await applyMigrations();
  await db.batch([
    db.prepare(
      `INSERT INTO admins (id, email, password_hash, password_salt)
       VALUES (1, 'admin@agenda.test', '-', '-')`
    ),
    db
      .prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, 1, ?)')
      .bind(sha256(SESSION_TOKEN), Date.now() + 3600000),
  ]);
});

after(() => platform.dispose());

test('API e assets enviam cabeçalhos de segurança, CSP Report-Only e HSTS', async () => {
  const api = await worker.fetch(new Request(`${ORIGIN}/api/services`), { DB: db });
  assert.equal(api.status, 200);
  assert.equal(api.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(api.headers.get('x-frame-options'), 'DENY');
  assert.equal(api.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(api.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.match(api.headers.get('permissions-policy') || '', /camera=\(\)/);
  assert.match(api.headers.get('content-security-policy-report-only') || '', /default-src 'self'/);
  assert.equal(api.headers.get('content-security-policy'), null);

  const asset = await worker.fetch(new Request(`${ORIGIN}/`), {
    DB: db,
    ASSETS: {
      fetch: async () =>
        new Response('<!doctype html><html><body>ok</body></html>', {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=0, must-revalidate',
          },
        }),
    },
  });
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=0, must-revalidate');

  const versionedAsset = await worker.fetch(
    new Request(`${ORIGIN}/js/main.min.js?v=20261230-4`),
    {
      DB: db,
      ASSETS: {
        fetch: async () =>
          new Response('console.log(1);', {
            status: 200,
            headers: { 'Content-Type': 'application/javascript' },
          }),
      },
    }
  );
  assert.equal(versionedAsset.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const adminAsset = await worker.fetch(new Request(`${ORIGIN}/admin`), {
    DB: db,
    ASSETS: {
      fetch: async () =>
        new Response('<!doctype html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    },
  });
  assert.equal(adminAsset.headers.get('cache-control'), 'no-store');

  const imageAsset = await worker.fetch(new Request(`${ORIGIN}/img/logo-360.avif`), {
    DB: db,
    ASSETS: {
      fetch: async () =>
        new Response('img', {
          status: 200,
          headers: { 'Content-Type': 'image/avif' },
        }),
    },
  });
  assert.match(imageAsset.headers.get('cache-control') || '', /max-age=2592000/);
  assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(asset.headers.get('x-frame-options'), 'DENY');
  assert.equal(asset.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.match(asset.headers.get('content-security-policy-report-only') || '', /frame-ancestors 'none'/);
  assert.match(asset.headers.get('content-security-policy-report-only') || '', /https:\/\/challenges\.cloudflare\.com/);

  const options = await call('OPTIONS', '/api/services');
  assert.equal(options.status, 204);
});

test('rate limit público da agenda retorna 429 com Retry-After', async () => {
  const ip = '203.0.113.77';
  const daysKey = sha256(`agenda:read:days:${ip}`);
  await db
    .prepare(
      `INSERT INTO agenda_rate_limits (key, count, window_start)
       VALUES (?, 999, ?)
       ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start`
    )
    .bind(daysKey, Date.now())
    .run();

  const limited = await call('GET', '/api/agenda/days?days=1', undefined, { ip });
  assert.equal(limited.status, 429);
  assert.equal(limited.code, 'RATE_LIMITED');
  assert.ok(Number(limited.responseHeaders.get('retry-after')) >= 1);

  const configIp = '203.0.113.78';
  const configKey = sha256(`agenda:read:config:${configIp}`);
  await db
    .prepare(
      `INSERT INTO agenda_rate_limits (key, count, window_start)
       VALUES (?, 999, ?)
       ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start`
    )
    .bind(configKey, Date.now())
    .run();
  const configLimited = await call('GET', '/api/agenda/config', undefined, { ip: configIp });
  assert.equal(configLimited.status, 429);
  assert.equal(configLimited.code, 'RATE_LIMITED');
  assert.ok(Number(configLimited.responseHeaders.get('retry-after')) >= 1);
});

test('prova de trabalho em SHA-256 confere com node:crypto e resolve desafios', async () => {
  for (const text of ['', 'abc', 'ação com acento', 'a'.repeat(200)]) {
    assert.equal(pow.sha256Hex(text), sha256(text));
  }
  const challenge = { id: 'desafio-teste-123', difficulty: 3 };
  const proof = await pow.solveChallenge(challenge);
  assert.equal(proof.challengeId, challenge.id);
  assert.match(proof.challengeAnswer, /^\d+$/);
  assert.ok(sha256(`${challenge.id}:${proof.challengeAnswer}`).startsWith('000'));
  await assert.rejects(() => pow.solveChallenge({ id: '', difficulty: 3 }));
});

test('configuração, dias e disponibilidade padrão da agenda', async () => {
  const config = await getConfig();
  assert.equal(config.timezone, 'America/Sao_Paulo');
  assert.equal(config.slotMinutes, 60);
  assert.equal(config.minLeadMinutes, 60);
  assert.equal(config.maxAdvanceDays, 60);
  assert.equal(config.turnstileSiteKey, '');
  assert.equal(config.schedule.length, 7);
  const sunday = config.schedule.find((row) => row.weekday === 0);
  const monday = config.schedule.find((row) => row.weekday === 1);
  assert.equal(sunday.isOpen, false);
  assert.equal(monday.isOpen, true);
  assert.equal(monday.openTime, '09:00');
  assert.equal(monday.closeTime, '19:00');
  assert.equal(monday.breakStart, '12:00');
  assert.equal(monday.breakEnd, '13:00');

  const from = addDaysText(config.today, 1);
  const { days, today } = await ok('GET', `/api/agenda/days?from=${from}&days=14`);
  assert.equal(today, config.today);
  assert.equal(days.length, 14);
  const closedDay = days.find((day) => day.weekday === 0);
  assert.ok(closedDay, 'deve haver um domingo no período');
  assert.equal(closedDay.isOpen, false);
  assert.equal(closedDay.available, false);
  assert.equal(closedDay.reason, 'closed');
  const openDay = days.find((day) => day.weekday === 1);
  assert.equal(openDay.available, true);
  assert.equal(openDay.slotsCount, 9);

  const capped = await ok('GET', `/api/agenda/days?from=${from}&days=100`);
  assert.equal(capped.days.length, 31);

  const openDate = await findOpenDate(2);
  const availability = await ok('GET', `/api/agenda/availability?date=${openDate}`);
  assert.equal(availability.isOpen, true);
  assert.equal(availability.capacity, 2);
  assert.equal(availability.slotMinutes, 60);
  assert.equal(availability.slots.length, 9);
  assert.ok(availability.slots.every((slot) => slot.remaining === 2));
  const times = availability.slots.map((slot) => slot.time);
  assert.deepEqual(times, [
    '09:00',
    '10:00',
    '11:00',
    '13:00',
    '14:00',
    '15:00',
    '16:00',
    '17:00',
    '18:00',
  ]);

  assert.equal((await call('GET', '/api/agenda/availability?date=invalida')).status, 400);
  const beyond = await ok('GET', `/api/agenda/availability?date=${addDaysText(config.today, 90)}`);
  assert.equal(beyond.isOpen, false);
  assert.equal(beyond.reason, 'beyond');
  const emptyDays = await ok('GET', `/api/agenda/days?from=${addDaysText(config.today, 90)}`);
  assert.deepEqual(emptyDays.days, []);
});

test('desafio é obrigatório, de uso único e honeypot/origem bloqueiam bots', async () => {
  const date = await findOpenDate(2);
  const base = {
    tutorName: 'Bot Teste',
    phone: '(51) 98888-0001',
    petName: 'Rex',
    species: 'cao',
    size: 'P',
    serviceIds: [8],
    date,
    time: '09:00',
  };

  const missing = await call('POST', '/api/agenda/bookings', base);
  assert.equal(missing.status, 400);
  assert.equal(missing.code, 'CHALLENGE_INVALID');

  const ip = uniqueIp();
  const challengeResult = await getChallenge(ip);
  assert.ok(challengeResult.ok);
  const { id, difficulty } = challengeResult.challenge;
  let wrongAnswer = 0;
  while (sha256(`${id}:${wrongAnswer}`).startsWith('0'.repeat(difficulty))) wrongAnswer += 1;
  const wrong = await call(
    'POST',
    '/api/agenda/bookings',
    { ...base, challengeId: id, challengeAnswer: String(wrongAnswer) },
    { ip }
  );
  assert.equal(wrong.status, 400);
  assert.equal(wrong.code, 'CHALLENGE_INVALID');

  const correct = await pow.solveChallenge(challengeResult.challenge);
  const reused = await call('POST', '/api/agenda/bookings', { ...base, ...correct }, { ip });
  assert.equal(reused.status, 400, 'o desafio consumido não pode ser reutilizado');

  const honeypotProof = await solveChallenge();
  const honeypot = await call('POST', '/api/agenda/bookings', {
    ...base,
    ...honeypotProof,
    website: 'https://spam.example',
  });
  assert.equal(honeypot.status, 400);
  assert.equal(honeypot.code, 'INVALID_SUBMISSION');

  const evilOrigin = await call(
    'POST',
    '/api/agenda/bookings',
    base,
    { headers: { Origin: 'https://site-malicioso.test' } }
  );
  assert.equal(evilOrigin.status, 403);

  const legacy = await call('POST', '/api/bookings', {
    tutorName: 'Legado',
    petType: 'Cão',
    petName: 'Mel',
    serviceId: 8,
  });
  assert.equal(legacy.status, 410);
  assert.equal(legacy.code, 'ENDPOINT_DISABLED');

  const count = await db
    .prepare("SELECT COUNT(*) AS total FROM bookings WHERE tutor_name = 'Bot Teste'")
    .first();
  assert.equal(count.total, 0);
});

test('agendamento com vários serviços, ocupação e autopreenchimento por telefone', async () => {
  const servicesData = await ok('GET', '/api/services');
  const catalog = new Map(servicesData.services.map((service) => [service.id, service]));
  const date = await findOpenDate(2);

  const created = await createAgendaBooking({
    date,
    time: '09:00',
    serviceIds: [31, 32],
    species: 'gato',
    size: 'P',
    petName: 'Thor',
    petBreed: 'Siamês',
    notes: 'Não gosta de secador',
  });
  assert.equal(created.status, 201, created.error);
  const booking = created.booking;
  assert.equal(booking.source, 'agenda');
  assert.equal(booking.bookingDate, date);
  assert.equal(booking.bookingTime, '09:00');
  assert.equal(booking.phone, '(51) 99999-0001');
  assert.equal(booking.status, 'novo');
  assert.deepEqual(
    booking.services.map((service) => service.id),
    [31, 32]
  );
  assert.deepEqual(
    booking.services.map((service) => service.name),
    [catalog.get(31).name, catalog.get(32).name]
  );
  assert.equal(booking.pricing.catalogTotalCents, 19999);
  assert.match(created.whatsappMessage, /Thor/);
  assert.match(created.whatsappMessage, /09:00/);
  assert.ok(created.whatsappMessage.includes(catalog.get(31).name));
  assert.ok(created.whatsappMessage.includes(catalog.get(32).name));

  const availability = await ok('GET', `/api/agenda/availability?date=${date}`);
  const slot9 = availability.slots.find((slot) => slot.time === '09:00');
  assert.equal(slot9.remaining, 1);
  assert.equal(availability.slots.find((slot) => slot.time === '10:00').remaining, 2);

  const lookupUrl = `/api/agenda/client?phone=${encodeURIComponent('+55 (51) 99999-0001')}`;
  const missingProof = await call('GET', lookupUrl);
  assert.equal(missingProof.status, 400);
  assert.equal(missingProof.code, 'CHALLENGE_INVALID');

  const found = await lookupClient('+55 (51) 99999-0001');
  assert.equal(found.status, 200, found.error);
  assert.equal(found.found, true);
  assert.equal(found.verified, false);
  assert.equal(found.requiresVerification, true);
  assert.equal(found.client.name, 'M*** S***');
  assert.equal(found.client.address, '');
  assert.deepEqual(found.pets, []);
  assert.ok(!JSON.stringify(found).includes('Thor'));
  assert.ok(!JSON.stringify(found).includes('Maria Silva'));

  const second = await createAgendaBooking({
    date,
    time: '10:00',
    phone: '51999990001',
    tutorName: 'Impostor Teste',
    petName: 'thor',
    species: 'gato',
    petBreed: 'Persa',
    size: 'G',
    notes: 'Atualizado',
    serviceIds: [33],
  });
  assert.equal(second.status, 201, second.error);

  const storedClient = await db
    .prepare('SELECT id, name, address FROM clients WHERE phone_normalized = ?')
    .bind('5551999990001')
    .first();
  assert.equal(storedClient.name, 'Maria Silva');
  assert.equal(storedClient.address, '');
  const storedPet = await db
    .prepare(
      'SELECT species, size, breed, notes FROM pets WHERE client_id = ? AND name = ? COLLATE NOCASE'
    )
    .bind(storedClient.id, 'thor')
    .first();
  assert.deepEqual(
    {
      species: storedPet.species,
      size: storedPet.size,
      breed: storedPet.breed,
      notes: storedPet.notes,
    },
    { species: 'gato', size: 'P', breed: 'Siamês', notes: 'Não gosta de secador' }
  );
  const storedPets = await db
    .prepare('SELECT COUNT(*) AS total FROM pets WHERE client_id = ?')
    .bind(storedClient.id)
    .first();
  assert.equal(storedPets.total, 1);

  const admin = await ok('GET', '/api/admin/bookings', undefined, { authenticated: true });
  const saved = admin.bookings.find((item) => item.id === booking.id);
  assert.equal(saved.phone, '(51) 99999-0001');
  assert.equal(saved.bookingDate, date);
  assert.equal(saved.bookingTime, '09:00');
  assert.equal(saved.services.length, 2);
  assert.equal(saved.services[0].priceCents, 8000);
  assert.equal(saved.services[1].priceCents, 11999);
  assert.equal(saved.pricing.catalogTotalCents, 19999);
  assert.equal(saved.pricing.requiresManualPrice, false);
  assert.deepEqual(saved.rules.map((rule) => rule.role), ['banhista', 'tosador']);
  assert.equal(saved.petSpecies, 'gato');
  assert.equal(saved.petSize, 'P');

  const unknown = await lookupClient('51999999999');
  assert.equal(unknown.status, 200, unknown.error);
  assert.equal(unknown.found, false);
  assert.deepEqual(unknown.pets, []);
  assert.equal(unknown.phone, '(51) *****-**99');
});

test('telefone confirma posse por OTP, mascara consulta, limita por telefone e libera atualização do cadastro', async () => {
  const phone = '(51) 91234-5678';
  const normalized = '5551912345678';
  const date = await findOpenDate(14);
  const created = await createAgendaBooking({
    date,
    time: '14:00',
    phone,
    tutorName: 'OTP Tutor',
    petName: 'Luna',
    species: 'gato',
    size: 'P',
    petBreed: 'Siamês',
    notes: 'Inicial',
    serviceIds: [31],
  });
  assert.equal(created.status, 201, created.error);

  const masked = await lookupClient(phone);
  assert.equal(masked.status, 200, masked.error);
  assert.equal(masked.found, true);
  assert.equal(masked.verified, false);
  assert.equal(masked.requiresVerification, true);
  assert.match(masked.client.name, /O\*\*\* T\*\*\*/);
  assert.deepEqual(masked.pets, []);
  assert.ok(!JSON.stringify(masked).includes('Luna'));

  const env = { DB: db, OTP_WEBHOOK_URL: 'https://otp.test/send', OTP_CHANNEL: 'whatsapp' };
  const originalFetch = globalThis.fetch;
  const sent = [];
  let otpCode = '';
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://otp.test/send') {
      const body = JSON.parse(init.body);
      sent.push(body);
      otpCode = body.code;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const ip = uniqueIp();
      const proof = await solveChallenge(ip, env);
      const requested = await call(
        'POST',
        '/api/agenda/phone-otp/request',
        { phone, ...proof, website: '' },
        { ip, env }
      );
      assert.equal(requested.status, 200, requested.error);
      assert.equal(requested.sent, true);
      assert.equal(requested.channel, 'whatsapp');
      assert.match(requested.phone, /\*\*\*\*\*/);
      assert.ok(!JSON.stringify(requested).includes(otpCode));
      assert.equal(sent[attempt - 1].phoneNormalized, normalized);
      assert.equal(sent[attempt - 1].phone, `+${normalized}`);
      assert.match(sent[attempt - 1].message, /MS Estética Animal/);
      // Libera o intervalo de reenvio para testar o limite por telefone.
      await db
        .prepare(
          "UPDATE phone_otp_codes SET created_at = '2000-01-01T00:00:00.000Z' WHERE phone_normalized = ?"
        )
        .bind(normalized)
        .run();
    }
    assert.equal(sent.length, 3);

    const limited = await call(
      'POST',
      '/api/agenda/phone-otp/request',
      { phone },
      { ip: uniqueIp(), env }
    );
    assert.equal(limited.status, 429);
    assert.equal(limited.code, 'RATE_LIMITED');
    assert.match(limited.error, /Muitos códigos/);

    const wrongCode = otpCode === '000000' ? '111111' : '000000';
    const wrong = await call(
      'POST',
      '/api/agenda/phone-otp/verify',
      { phone, code: wrongCode },
      { ip: uniqueIp(), env }
    );
    assert.equal(wrong.status, 400);
    assert.equal(wrong.code, 'OTP_INVALID');

    const verified = await call(
      'POST',
      '/api/agenda/phone-otp/verify',
      { phone, code: otpCode },
      { ip: uniqueIp(), env }
    );
    assert.equal(verified.status, 200, verified.error);
    assert.equal(verified.verified, true);
    assert.equal(verified.client.name, 'OTP Tutor');
    assert.equal(verified.pets.length, 1);
    assert.equal(verified.pets[0].name, 'Luna');
    assert.ok(verified.verificationToken && verified.verificationToken.length > 20);

    const verifiedLookup = await lookupClient(phone, {
      verificationToken: verified.verificationToken,
      env,
    });
    assert.equal(verifiedLookup.status, 200, verifiedLookup.error);
    assert.equal(verifiedLookup.verified, true);
    assert.equal(verifiedLookup.client.name, 'OTP Tutor');
    assert.equal(verifiedLookup.pets[0].name, 'Luna');

    const updated = await createAgendaBooking(
      {
        date,
        time: '15:00',
        phone,
        verificationToken: verified.verificationToken,
        tutorName: 'OTP Tutor Atualizado',
        petName: 'Luna',
        species: 'gato',
        size: 'G',
        petBreed: 'Persa',
        notes: 'Atualizado com OTP',
        serviceIds: [32],
      },
      { env }
    );
    assert.equal(updated.status, 201, updated.error);

    const clientRow = await db
      .prepare('SELECT name FROM clients WHERE phone_normalized = ?')
      .bind(normalized)
      .first();
    assert.equal(clientRow.name, 'OTP Tutor Atualizado');
    const petRow = await db
      .prepare(
        'SELECT size, breed, notes FROM pets WHERE client_id = (SELECT id FROM clients WHERE phone_normalized = ?) AND name = ? COLLATE NOCASE'
      )
      .bind(normalized, 'Luna')
      .first();
    assert.deepEqual(
      { size: petRow.size, breed: petRow.breed, notes: petRow.notes },
      { size: 'G', breed: 'Persa', notes: 'Atualizado com OTP' }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('catálogo separa serviços de cães e gatos e bloqueia serviço incompatível', async () => {
  const { services } = await ok('GET', '/api/services');
  const byId = (id) => services.find((service) => service.id === id);
  assert.equal(byId(8).species, 'cao');
  assert.equal(byId(31).species, 'gato');
  assert.equal(byId(32).species, 'gato');
  assert.equal(byId(33).species, 'gato');
  assert.equal(byId(7).species, 'ambos');

  const cats = await ok('GET', '/api/services?species=gato');
  const catIds = cats.services.map((service) => service.id);
  assert.ok(catIds.includes(31) && catIds.includes(32) && catIds.includes(33) && catIds.includes(7));
  assert.equal(catIds.includes(8), false);
  const dogs = await ok('GET', '/api/services?species=cao');
  const dogIds = dogs.services.map((service) => service.id);
  assert.ok(dogIds.includes(8) && dogIds.includes(7));
  assert.equal([31, 32, 33].some((id) => dogIds.includes(id)), false);

  const date = await findOpenDate(8);
  const mismatch = await createAgendaBooking({
    date,
    time: '13:00',
    phone: '(51) 93333-0101',
    species: 'gato',
    serviceIds: [8],
  });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.code, 'SERVICE_SPECIES_MISMATCH');

  const legacyMismatch = await call(
    'POST',
    '/api/bookings',
    {
      tutorName: 'Legado',
      petName: 'Mimi',
      petType: 'Gato',
      serviceId: 8,
    },
    { ip: uniqueIp() }
  );
  assert.equal(legacyMismatch.status, 410);
  assert.equal(legacyMismatch.code, 'ENDPOINT_DISABLED');

  const catBooking = await createAgendaBooking({
    date,
    time: '13:00',
    phone: '(51) 93333-0102',
    species: 'gato',
    serviceIds: [33],
  });
  assert.equal(catBooking.status, 201, catBooking.error);
  assert.equal(catBooking.booking.services[0].priceCents, 13990);
  assert.equal(catBooking.booking.pricing.catalogTotalCents, 13990);
});

test('agenda com serviços e Táxi Pet soma o catálogo e repassa o táxi ao motorista', async () => {
  const address = 'Rua Integração, 250, Alvorada/RS';
  await db.batch([
    db
      .prepare(
        `INSERT INTO geo_cache (query_key, query_text, lat, lng, display_name) VALUES (?, ?, -30.0, -51.0, 'Rua Integração')`
      )
      .bind(sha256(address.toLowerCase()), address),
    db.prepare(
      `INSERT INTO route_cache (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s)
       VALUES ('-29.99717,-51.07232;-30,-51', -29.99717, -51.07232, -30, -51, 5000, 600)`
    ),
  ]);
  const date = await findOpenDate(10);
  const created = await createAgendaBooking({
    date,
    time: '11:00',
    phone: '(51) 93222-0001',
    tutorName: 'Táxi Combo',
    petName: 'Nino',
    serviceIds: [8, 7],
    address,
  });
  assert.equal(created.status, 201, created.error);
  const booking = created.booking;
  assert.equal(booking.pricing.hasTaxi, true);
  assert.equal(booking.pricing.taxiCents, 1500);
  assert.equal(booking.pricing.taxiRequiresQuote, false);
  assert.equal(booking.pricing.servicesTotalCents, 5490);
  assert.equal(booking.pricing.catalogTotalCents, 6990);
  assert.equal(booking.pricing.requiresManualPrice, false);
  assert.equal(booking.services.length, 2);
  assert.equal(booking.services.find((service) => service.id === 8).priceCents, 5490);
  assert.equal(booking.services.find((service) => service.id === 7).priceCents, 1500);
  assert.equal(booking.services.find((service) => service.id === 7).isTaxi, true);

  const banhista = (
    await ok(
      'POST',
      '/api/admin/collaborators',
      { name: 'Bia Banho', roles: ['banhista'] },
      { authenticated: true }
    )
  ).collaborator;
  const motorista = (
    await ok(
      'POST',
      '/api/admin/collaborators',
      { name: 'Caio Motorista', roles: ['motorista'], phone: '(51) 98888-7777' },
      { authenticated: true }
    )
  ).collaborator;

  const collaboratorPayload = {
    banhista: [banhista.id],
    motorista: [motorista.id],
  };
  const wrongPrice = await call(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    {
      priceCents: 7000,
      collaborators: collaboratorPayload,
      roleAmounts: { banhista: 3000 },
    },
    { authenticated: true }
  );
  assert.equal(wrongPrice.status, 400);
  assert.equal(wrongPrice.code, 'CATALOG_PRICE_MISMATCH');

  const saved = await ok(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    {
      priceCents: 6990,
      collaborators: collaboratorPayload,
      roleAmounts: { banhista: 3000 },
    },
    { authenticated: true }
  );
  assert.equal(saved.booking.priceCents, 6990);
  assert.deepEqual(
    saved.booking.assignments.map(({ role, collaborators }) => [
      role,
      collaborators.map(({ name, amountCents }) => `${name}:${amountCents}`),
    ]),
    [
      ['banhista', ['Bia Banho:3000']],
      ['motorista', ['Caio Motorista:1500']],
    ]
  );
  assert.equal(saved.booking.rules.find(({ role }) => role === 'motorista').commissionValue, 100);

  const awaiting = await ok(
    'PATCH',
    `/api/admin/bookings/${booking.id}`,
    { status: 'aguardando_confirmacao' },
    { authenticated: true }
  );
  assert.equal(awaiting.booking.status, 'aguardando_confirmacao');
  assert.equal(awaiting.booking.phoneNormalized, '5551932220001');
  assert.match(awaiting.booking.clientConfirmationMessage, /Táxi Combo/);
  assert.match(awaiting.booking.clientConfirmationMessage, /Nino/);
  assert.match(awaiting.booking.clientConfirmationMessage, /Banho — Pequeno/);
  assert.match(awaiting.booking.clientConfirmationMessage, /Táxi Pet/);
  assert.match(awaiting.booking.clientConfirmationMessage, /Rua Integração/);
  assert.match(awaiting.booking.clientConfirmationMessage, /confirme o serviço/i);
  assert.match(awaiting.booking.clientConfirmationMessage, /69,90/);

  const occupied = await ok('GET', `/api/agenda/availability?date=${date}`);
  assert.equal(occupied.slots.find((slot) => slot.time === '11:00').remaining, 1);

  const confirmed = await ok(
    'PATCH',
    `/api/admin/bookings/${booking.id}`,
    { status: 'confirmado' },
    { authenticated: true }
  );
  assert.equal(confirmed.booking.status, 'confirmado');
  assert.match(confirmed.booking.driverDispatchMessage, /Tutor\(a\): Táxi Combo/);
  assert.match(confirmed.booking.driverDispatchMessage, /Telefone de contato: \(51\) 93222-0001/);
  assert.match(confirmed.booking.driverDispatchMessage, /Rua Integração/);
  assert.match(confirmed.booking.driverDispatchMessage, /Tipo de animal: Cão — Médio/);
  assert.match(confirmed.booking.driverDispatchMessage, /Banho — Pequeno \(pelo curto\/ralo\)/);
  assert.match(confirmed.booking.driverDispatchMessage, /Inclui banho, limpeza dos ouvidos/);
  assert.match(confirmed.booking.driverDispatchMessage, /Valor total a ser cobrado por todo o serviço/);
  assert.match(confirmed.booking.driverDispatchMessage, /69,90/);
  const driver = confirmed.booking.assignments
    .find(({ role }) => role === 'motorista')
    .collaborators[0];
  assert.equal(driver.phoneNormalized, '5551988887777');
});

test('Táxi Pet acima de 15 km fica a consultar e permite valor manual com repasse do táxi', async () => {
  const address = 'Rua Longa, 900, Alvorada/RS';
  await db.batch([
    db
      .prepare(
        `INSERT INTO geo_cache (query_key, query_text, lat, lng, display_name)
         VALUES (?, ?, -30.02, -51.0, 'Rua Longa')`
      )
      .bind(sha256(address.toLowerCase()), address),
    db.prepare(
      `INSERT INTO route_cache (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s)
       VALUES ('-29.99717,-51.07232;-30.02,-51', -29.99717, -51.07232, -30.02, -51, 16000, 1200)`
    ),
  ]);
  const date = await findOpenDate(12);
  const created = await createAgendaBooking({
    date,
    time: '17:00',
    phone: '(51) 93333-0201',
    tutorName: 'Táxi Longe',
    petName: 'Bidu',
    species: 'cao',
    serviceIds: [8, 7],
    address,
  });
  assert.equal(created.status, 201, created.error);
  const booking = created.booking;
  assert.equal(booking.quote.distanceKm, 16);
  assert.equal(booking.quote.billedDistanceKm, 16);
  assert.equal(booking.quote.roundTrip, false);
  assert.equal(booking.quote.estimatedPriceCents, null);
  assert.equal(booking.quote.requiresConsult, true);
  assert.equal(booking.quote.outsideArea, true);
  assert.equal(booking.quote.maxDistanceKm, 15);
  assert.match(created.whatsappMessage, /A consultar/);
  assert.equal(booking.pricing.hasTaxi, true);
  assert.equal(booking.pricing.taxiCents, null);
  assert.equal(booking.pricing.taxiRequiresQuote, true);
  assert.equal(booking.pricing.servicesTotalCents, 5490);
  assert.equal(booking.pricing.minimumTotalCents, 6990);
  assert.equal(booking.pricing.catalogTotalCents, null);
  assert.equal(booking.pricing.requiresManualPrice, true);
  assert.equal(booking.services.find((service) => service.id === 7).priceCents, 1500);
  assert.equal(booking.services.find((service) => service.id === 7).priceRule, 'minimum');

  const banhista = (
    await ok(
      'POST',
      '/api/admin/collaborators',
      { name: 'Bia Longe', roles: ['banhista'] },
      { authenticated: true }
    )
  ).collaborator;
  const motorista = (
    await ok(
      'POST',
      '/api/admin/collaborators',
      { name: 'Caio Longe', roles: ['motorista'] },
      { authenticated: true }
    )
  ).collaborator;
  const collaborators = { banhista: [banhista.id], motorista: [motorista.id] };

  const below = await call(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    {
      priceCents: 6989,
      collaborators,
      roleAmounts: { banhista: 3000 },
    },
    { authenticated: true }
  );
  assert.equal(below.status, 400);
  assert.equal(below.code, 'CATALOG_PRICE_MISMATCH');

  const saved = await ok(
    'PUT',
    `/api/admin/bookings/${booking.id}/assignment`,
    {
      priceCents: 10000,
      collaborators,
      roleAmounts: { banhista: 3000 },
    },
    { authenticated: true }
  );
  assert.equal(saved.booking.priceCents, 10000);
  assert.deepEqual(
    saved.booking.assignments.map(({ role, collaborators: people }) => [
      role,
      people.map(({ name, amountCents }) => `${name}:${amountCents}`),
    ]),
    [
      ['banhista', ['Bia Longe:3000']],
      ['motorista', ['Caio Longe:4510']],
    ]
  );
});

test('capacidade do horário, conflito e cancelamento liberam vaga', async () => {
  const date = await findOpenDate(4);
  const first = await createAgendaBooking(
    { date, time: '15:00', phone: '(51) 97777-0001', petName: 'Bolt' },
    { ip: uniqueIp() }
  );
  const second = await createAgendaBooking(
    { date, time: '15:00', phone: '(51) 97777-0002', petName: 'Luna' },
    { ip: uniqueIp() }
  );
  assert.equal(first.status, 201, first.error);
  assert.equal(second.status, 201, second.error);

  const full = await ok('GET', `/api/agenda/availability?date=${date}`);
  assert.equal(full.slots.some((slot) => slot.time === '15:00'), false);

  const blocked = await createAgendaBooking({
    date,
    time: '15:00',
    phone: '(51) 97777-0003',
    petName: 'Max',
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'SLOT_UNAVAILABLE');

  const cancelled = await ok(
    'PATCH',
    `/api/admin/bookings/${first.booking.id}`,
    { status: 'cancelado' },
    { authenticated: true }
  );
  assert.equal(cancelled.booking.status, 'cancelado');

  const reopened = await ok('GET', `/api/agenda/availability?date=${date}`);
  const slot = reopened.slots.find((item) => item.time === '15:00');
  assert.ok(slot);
  assert.equal(slot.remaining, 1);

  const replacement = await createAgendaBooking({
    date,
    time: '15:00',
    phone: '(51) 97777-0003',
    petName: 'Max',
  });
  assert.equal(replacement.status, 201, replacement.error);
});

test('validações de campos, serviços e Táxi Pet sem endereço', async () => {
  const date = await findOpenDate(2);

  const invalidPhone = await createAgendaBooking({ date, phone: '123' });
  assert.equal(invalidPhone.status, 400);
  assert.equal(invalidPhone.code, 'INVALID_PHONE');

  assert.equal((await createAgendaBooking({ date, species: 'ave' })).status, 400);
  assert.equal((await createAgendaBooking({ date, size: 'X' })).status, 400);
  assert.equal((await createAgendaBooking({ date, serviceIds: [99999] })).status, 400);
  assert.equal(
    (await createAgendaBooking({ date, serviceIds: [8, 9, 10, 11, 12, 13, 14, 15, 16] })).status,
    400
  );
  const taxiWithoutAddress = await createAgendaBooking({
    date,
    time: '09:00',
    serviceIds: [7],
    address: '',
  });
  assert.equal(taxiWithoutAddress.status, 400);
  assert.match(taxiWithoutAddress.error, /Endereço/);
});

test('limite por telefone e por IP bloqueiam excesso de tentativas', async () => {
  const date = await findOpenDate(6);
  const times = ['09:00', '10:00', '11:00', '13:00', '14:00', '15:00'];
  for (const time of times) {
    const result = await createAgendaBooking({
      date,
      time,
      phone: '(51) 96666-0001',
      petName: `Pet ${time}`,
    });
    assert.equal(result.status, 201, `${time}: ${result.error}`);
  }
  const seventh = await createAgendaBooking({
    date,
    time: '16:00',
    phone: '(51) 96666-0001',
    petName: 'Pet extra',
  });
  assert.equal(seventh.status, 429);
  assert.equal(seventh.code, 'RATE_LIMITED');
  assert.match(seventh.error, /Este telefone/);

  const ip = '203.0.113.250';
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const result = await call('POST', '/api/agenda/bookings', {}, { ip });
    assert.equal(result.status, 400, `tentativa ${attempt}`);
  }
  const blockedIp = await call('POST', '/api/agenda/bookings', {}, { ip });
  assert.equal(blockedIp.status, 429);
  assert.equal(blockedIp.code, 'RATE_LIMITED');
});

test('Turnstile permanece desativado sem TURNSTILE_ENABLED=true', async () => {
  const env = {
    DB: db,
    TURNSTILE_SITE_KEY: 'site-key-teste',
    TURNSTILE_SECRET_KEY: 'secret-key-teste',
  };
  const config = await ok('GET', '/api/agenda/config', undefined, { env });
  assert.equal(config.turnstileSiteKey, '');

  const login = await call(
    'POST',
    '/api/admin/login',
    { email: 'admin-sem-turnstile@agenda.test', password: 'senha-errada' },
    { env }
  );
  assert.equal(login.status, 401);
  assert.equal(login.code, 'INVALID_CREDENTIALS');
});

test('Turnstile opcional exige token quando ativado explicitamente', async () => {
  const env = {
    DB: db,
    TURNSTILE_ENABLED: 'true',
    TURNSTILE_SITE_KEY: 'site-key-teste',
    TURNSTILE_SECRET_KEY: 'secret-key-teste',
  };
  const config = await ok('GET', '/api/agenda/config', undefined, { env });
  assert.equal(config.turnstileSiteKey, 'site-key-teste');

  const ip = uniqueIp();
  const proof = await solveChallenge(ip, env);
  const date = await findOpenDate(2);
  const withoutToken = await call(
    'POST',
    '/api/agenda/bookings',
    {
      tutorName: 'Sem Token',
      phone: '(51) 95555-0001',
      petName: 'Nina',
      species: 'cao',
      size: 'P',
      serviceIds: [8],
      date,
      time: '16:00',
      ...proof,
    },
    { ip, env }
  );
  assert.equal(withoutToken.status, 400);
  assert.equal(withoutToken.code, 'SECURITY_CHECK_FAILED');

  const legacyWithoutToken = await call(
    'POST',
    '/api/bookings',
    {
      tutorName: 'Legado',
      petType: 'Cão',
      petName: 'Mel',
      serviceId: 8,
    },
    { ip: uniqueIp(), env }
  );
  assert.equal(legacyWithoutToken.status, 410);
  assert.equal(legacyWithoutToken.code, 'ENDPOINT_DISABLED');

  const adminWithoutToken = await call(
    'POST',
    '/api/admin/login',
    { email: 'admin@agenda.test', password: 'senha-teste' },
    { env }
  );
  assert.equal(adminWithoutToken.status, 400);
  assert.equal(adminWithoutToken.code, 'SECURITY_CHECK_FAILED');
});

test('Turnstile válido libera o agendamento após verificação no siteverify', async () => {
  const env = {
    DB: db,
    TURNSTILE_ENABLED: 'true',
    TURNSTILE_SITE_KEY: 'site-key-teste',
    TURNSTILE_SECRET_KEY: 'secret-key-teste',
  };
  const originalFetch = globalThis.fetch;
  const verifiedSecrets = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      verifiedSecrets.push(String(init.body || ''));
      return new Response(JSON.stringify({ success: true, hostname: 'site.test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };
  try {
    const ip = uniqueIp();
    const proof = await solveChallenge(ip, env);
    const date = await findOpenDate(2);
    const created = await call(
      'POST',
      '/api/agenda/bookings',
      {
        tutorName: 'Com Token',
        phone: '(51) 95555-0002',
        petName: 'Nina',
        species: 'cao',
        size: 'P',
        serviceIds: [8],
        date,
        time: '17:00',
        turnstileToken: 'token-turnstile-valido',
        ...proof,
      },
      { ip, env }
    );
    assert.equal(created.status, 201, created.error);
    assert.equal(verifiedSecrets.length, 1);
    assert.match(verifiedSecrets[0], /secret-key-teste/);
    assert.match(verifiedSecrets[0], /token-turnstile-valido/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('painel configura horários, antecedências e datas bloqueadas', async () => {
  const unauth = await call('GET', '/api/admin/schedule');
  assert.equal(unauth.status, 401);

  const initial = await ok('GET', '/api/admin/schedule', undefined, { authenticated: true });
  assert.equal(initial.settings.slotMinutes, 60);
  assert.equal(initial.settings.minLeadMinutes, 60);
  assert.equal(initial.settings.maxAdvanceDays, 60);
  assert.equal(initial.hours.length, 7);
  assert.equal(initial.blockedDates.length, 0);

  const customHours = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    isOpen: weekday !== 0,
    openTime: '08:00',
    closeTime: '12:00',
    breakStart: '10:00',
    breakEnd: '10:30',
    capacity: 3,
  }));

  const invalidBreak = customHours.map((row) =>
    row.weekday === 1 ? { ...row, breakStart: '07:00' } : row
  );
  assert.equal(
    (
      await call(
        'PUT',
        '/api/admin/schedule',
        { slotMinutes: 30, minLeadMinutes: 0, maxAdvanceDays: 30, hours: invalidBreak },
        { authenticated: true }
      )
    ).status,
    400
  );

  const duplicateDay = customHours.map((row, index) =>
    index === 6 ? { ...row, weekday: 1 } : row
  );
  assert.equal(
    (
      await call(
        'PUT',
        '/api/admin/schedule',
        { slotMinutes: 30, minLeadMinutes: 0, maxAdvanceDays: 30, hours: duplicateDay },
        { authenticated: true }
      )
    ).status,
    400
  );

  const updated = await ok(
    'PUT',
    '/api/admin/schedule',
    { slotMinutes: 30, minLeadMinutes: 0, maxAdvanceDays: 30, hours: customHours },
    { authenticated: true }
  );
  assert.equal(updated.settings.slotMinutes, 30);
  assert.equal(updated.settings.minLeadMinutes, 0);
  assert.equal(updated.settings.maxAdvanceDays, 30);

  const config = await getConfig();
  assert.equal(config.slotMinutes, 30);
  assert.equal(config.maxAdvanceDays, 30);
  assert.equal(config.schedule.find((row) => row.weekday === 1).closeTime, '12:00');

  let monday = null;
  for (let offset = 1; offset <= config.maxAdvanceDays; offset += 1) {
    const candidate = addDaysText(config.today, offset);
    if (weekdayOf(candidate) !== 1 || holidayForDate(candidate)) continue;
    const occupied = await db
      .prepare(
        `SELECT COUNT(*) AS total FROM bookings
          WHERE booking_date = ?
            AND status IN ('novo', 'aguardando_confirmacao', 'confirmado', 'em_andamento', 'concluido')`
      )
      .bind(candidate)
      .first();
    if (!occupied || Number(occupied.total) === 0) {
      monday = candidate;
      break;
    }
  }
  assert.ok(monday, 'deve haver uma segunda-feira livre dentro da antecedência');
  const availability = await ok('GET', `/api/agenda/availability?date=${monday}`);
  assert.equal(availability.isOpen, true);
  assert.equal(availability.capacity, 3);
  assert.deepEqual(
    availability.slots.map((slot) => slot.time),
    ['08:00', '08:30', '09:00', '09:30', '10:30', '11:00', '11:30']
  );
  assert.ok(availability.slots.every((slot) => slot.remaining === 3));

  const blocked = await ok(
    'POST',
    '/api/admin/schedule/blocked',
    { date: monday, reason: 'Feriado teste' },
    { authenticated: true }
  );
  assert.equal(blocked.status, 201);
  assert.ok(blocked.blockedDates.some((item) => item.date === monday));

  const blockedDay = await ok('GET', `/api/agenda/availability?date=${monday}`);
  assert.equal(blockedDay.isOpen, false);
  assert.equal(blockedDay.reason, 'blocked');
  assert.equal(blockedDay.blockedReason, 'Feriado teste');

  const days = await ok('GET', `/api/agenda/days?from=${monday}&days=1`);
  assert.equal(days.days[0].available, false);
  assert.equal(days.days[0].reason, 'blocked');

  const blockedBooking = await createAgendaBooking({
    date: monday,
    time: '08:00',
    phone: '(51) 94444-0001',
  });
  assert.equal(blockedBooking.status, 409);
  assert.equal(blockedBooking.code, 'SLOT_UNAVAILABLE');

  const unblocked = await ok(
    'DELETE',
    `/api/admin/schedule/blocked/${monday}`,
    undefined,
    { authenticated: true }
  );
  assert.equal(unblocked.blockedDates.length, 0);
  const freeAgain = await ok('GET', `/api/agenda/availability?date=${monday}`);
  assert.equal(freeAgain.slots.length, 7);

  const restored = await ok(
    'PUT',
    '/api/admin/schedule',
    {
      slotMinutes: 60,
      minLeadMinutes: 60,
      maxAdvanceDays: 60,
      hours: defaultHours(),
    },
    { authenticated: true }
  );
  assert.equal(restored.settings.slotMinutes, 60);
  assert.equal(restored.settings.maxAdvanceDays, 60);
  assert.equal(restored.hours.find((row) => row.weekday === 1).openTime, '09:00');
});

test('consulta de CEP retorna endereço normalizado para preenchimento automático', async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'viacep.com.br') {
      requested.push(url.pathname);
      if (url.pathname === '/ws/01001000/json/') {
        return new Response(
          JSON.stringify({
            cep: '01001-000',
            logradouro: 'Praça da Sé',
            complemento: 'lado ímpar',
            bairro: 'Sé',
            localidade: 'São Paulo',
            uf: 'SP',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.pathname === '/ws/99999999/json/') {
        return new Response(JSON.stringify({ erro: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return originalFetch(input, init);
  };

  try {
    const found = await call('GET', '/api/cep?cep=01001-000');
    assert.equal(found.status, 200, found.error);
    assert.equal(found.ok, true);
    assert.deepEqual(found.address, {
      cep: '01001-000',
      street: 'Praça da Sé',
      neighborhood: 'Sé',
      city: 'São Paulo',
      state: 'SP',
    });

    const notFound = await call('GET', '/api/cep?cep=99999-999');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.code, 'CEP_NOT_FOUND');

    const invalid = await call('GET', '/api/cep?cep=123');
    assert.equal(invalid.status, 400);
    assert.equal(invalid.code, 'INVALID_CEP');
    assert.equal(requested.length, 2, requested.join(', '));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Táxi Pet ignora complemento e tenta endereço sem bairro antes de falhar', async () => {
  const address =
    'Rua Vereador Serapião Goulart, 282 apto 402 bairro Bela Vista cidade Alvorada RS';
  const originalFetch = globalThis.fetch;
  const requests = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    requests.push(url.toString());

    if (url.hostname === 'nominatim.openstreetmap.org') {
      const q = url.searchParams.get('q') || '';
      if (q.includes('Bela Vista') || q.includes('apto')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify([
          {
            lat: '-30.0151446',
            lon: '-51.0893687',
            display_name:
              'Rua Vereador Serapião Goulart, Intersul, Alvorada, Rio Grande do Sul, Brasil',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.hostname === 'router.project-osrm.org') {
      return new Response(
        JSON.stringify({ code: 'Ok', routes: [{ distance: 2500, duration: 480 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return originalFetch(input, init);
  };

  try {
    const result = await call('POST', '/api/taxi/quote', { address });
    assert.equal(result.status, 200, result.error);
    assert.equal(result.quote.address, address);
    assert.equal(result.quote.distanceKm, 2.5);
    assert.equal(result.quote.billedDistanceKm, 2.5);
    assert.equal(result.quote.roundTrip, false);
    assert.equal(result.quote.estimatedPriceCents, 1500);
    assert.equal(result.quote.tierMaxKm, 5);
    assert.equal(result.quote.requiresConsult, false);
    assert.match(result.quote.resolvedAddress, /Vereador Serapião Goulart/);

    const geocodeQueries = requests
      .map((url) => new URL(url))
      .filter((url) => url.hostname === 'nominatim.openstreetmap.org')
      .map((url) => url.searchParams.get('q'));
    assert.equal(geocodeQueries.length, 2, geocodeQueries.join(' | '));
    assert.ok(geocodeQueries[0].includes('Bela Vista'));
    assert.equal(geocodeQueries[0].includes('apto'), false);
    assert.equal(geocodeQueries[0].includes('bairro'), false);
    assert.ok(geocodeQueries[1].includes('Alvorada'));
    assert.ok(geocodeQueries[1].includes('282'));
    assert.equal(geocodeQueries[1].includes('Bela Vista'), false);

    const cached = await db
      .prepare('SELECT query_text, display_name FROM geo_cache WHERE query_key = ?')
      .bind(sha256(address.toLowerCase()))
      .first();
    assert.equal(cached.query_text, address);
    assert.match(cached.display_name, /Vereador Serapião Goulart/);

    const requestsBefore = requests.length;
    const repeated = await call('POST', '/api/taxi/quote', { address });
    assert.equal(repeated.status, 200, repeated.error);
    assert.equal(requests.length, requestsBefore, 'consulta repetida deve usar o cache');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Táxi Pet tenta variação sem número quando rua/número não retornam resultado', async () => {
  const address = 'Rua Sem Número, 123, Bela Vista, Alvorada, RS';
  const originalFetch = globalThis.fetch;
  const queries = [];

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'nominatim.openstreetmap.org') {
      const q = url.searchParams.get('q') || '';
      queries.push(q);
      if (q.includes('123') || q.includes('Bela Vista')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify([
          {
            lat: '-30.011',
            lon: '-51.088',
            display_name: 'Rua Sem Número, Alvorada, Rio Grande do Sul, Brasil',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.hostname === 'router.project-osrm.org') {
      return new Response(
        JSON.stringify({ code: 'Ok', routes: [{ distance: 1800, duration: 360 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(input, init);
  };

  try {
    const result = await call('POST', '/api/taxi/quote', { address });
    assert.equal(result.status, 200, result.error);
    assert.equal(result.quote.distanceKm, 1.8);
    assert.equal(result.quote.estimatedPriceCents, 1500);
    assert.equal(queries.length, 3, queries.join(' | '));
    assert.ok(queries[0].includes('Bela Vista') && queries[0].includes('123'));
    assert.equal(queries[1].includes('Bela Vista'), false);
    assert.ok(queries[1].includes('123'));
    assert.equal(queries[2].includes('123'), false);
    assert.ok(queries[2].includes('Rua Sem Número'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('feriados nacionais, estaduais e municipais são calculados sem Carnaval/Corpus Christi', () => {
  assert.equal(easterSunday(2024), '2024-03-31');
  assert.equal(easterSunday(2025), '2025-04-20');
  assert.equal(easterSunday(2027), '2027-03-28');

  const holidays2027 = getHolidaysForYear(2027);
  const friday2027 = holidays2027.get('2027-03-26');
  assert.ok(friday2027);
  assert.match(friday2027.name, /Sexta-feira Santa/);
  assert.equal(friday2027.scope, 'nacional');

  const fixed = [
    ['2027-01-01', 'nacional'],
    ['2027-04-21', 'nacional'],
    ['2027-05-01', 'nacional'],
    ['2027-09-07', 'nacional'],
    ['2027-10-12', 'nacional'],
    ['2027-11-02', 'nacional'],
    ['2027-11-15', 'nacional'],
    ['2027-11-20', 'nacional'],
    ['2027-12-25', 'nacional'],
    ['2027-09-20', 'estadual'],
    ['2027-09-17', 'municipal'],
  ];
  for (const [date, scope] of fixed) {
    const holiday = holidayForDate(date);
    assert.ok(holiday, `feriado ausente: ${date}`);
    assert.equal(holiday.scope, scope);
    assert.ok(holiday.reason.includes(holiday.name));
  }

  // Carnaval (09/02/2027) e Corpus Christi (27/05/2027) são pontos facultativos.
  assert.equal(holidayForDate('2027-02-09'), null);
  assert.equal(holidayForDate('2027-05-27'), null);
  assert.equal(holidayForDate('2027-03-27'), null);
});

test('feriado bloqueia agenda, desbloqueio de emergência persiste e bloqueio manual tem precedência', async () => {
  const allWeekHours = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    isOpen: true,
    openTime: '09:00',
    closeTime: '19:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    capacity: 5,
  }));
  await ok(
    'PUT',
    '/api/admin/schedule',
    { slotMinutes: 60, minLeadMinutes: 0, maxAdvanceDays: 365, hours: allWeekHours },
    { authenticated: true }
  );

  const config = await getConfig();
  const today = config.today;
  const startYear = Number(today.slice(0, 4));
  const upcoming = [];
  for (const year of [startYear, startYear + 1]) {
    for (const holiday of getHolidaysForYear(year).values()) {
      if (holiday.date > today && holiday.date <= addDaysText(today, 360)) {
        upcoming.push(holiday);
      }
    }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  assert.ok(upcoming.length > 0, 'deve haver feriado no próximo ano');
  const holiday = upcoming[0];

  const schedule = await ok('GET', '/api/admin/schedule', undefined, { authenticated: true });
  const holidayBlock = schedule.holidayBlocks.find((item) => item.date === holiday.date);
  assert.ok(holidayBlock, 'feriado deve aparecer em holidayBlocks');
  assert.equal(holidayBlock.origin, 'feriado');
  assert.equal(holidayBlock.holidayScope, holiday.scope);
  assert.match(holidayBlock.reason, new RegExp(holiday.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(
    schedule.blockedDates.some((item) => item.date === holiday.date),
    false,
    'feriado não deve ser misturado aos bloqueios manuais'
  );

  const holidayAvailability = await ok(
    'GET',
    `/api/agenda/availability?date=${holiday.date}`
  );
  assert.equal(holidayAvailability.isOpen, false);
  assert.equal(holidayAvailability.reason, 'blocked');
  assert.equal(holidayAvailability.blockedOrigin, 'feriado');
  assert.match(holidayAvailability.blockedReason, new RegExp(holiday.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  const holidayDays = await ok('GET', `/api/agenda/days?from=${holiday.date}&days=1`);
  assert.equal(holidayDays.days[0].reason, 'blocked');
  assert.equal(holidayDays.days[0].blockedOrigin, 'feriado');

  const blockedBooking = await createAgendaBooking({
    date: holiday.date,
    time: '09:00',
    phone: '(51) 95555-0101',
  });
  assert.equal(blockedBooking.status, 409);
  assert.equal(blockedBooking.code, 'SLOT_UNAVAILABLE');

  const unblocked = await ok(
    'DELETE',
    `/api/admin/schedule/blocked/${holiday.date}`,
    undefined,
    { authenticated: true }
  );
  assert.equal(unblocked.unblockedOrigin, 'feriado');
  assert.equal(
    unblocked.holidayBlocks.some((item) => item.date === holiday.date),
    false
  );
  const exceptionRow = await db
    .prepare('SELECT date, holiday_name, holiday_scope FROM schedule_holiday_exceptions WHERE date = ?')
    .bind(holiday.date)
    .first();
  assert.ok(exceptionRow);
  assert.equal(exceptionRow.holiday_name, holiday.name);
  assert.equal(exceptionRow.holiday_scope, holiday.scope);

  const openAfterUnblock = await ok(
    'GET',
    `/api/agenda/availability?date=${holiday.date}`
  );
  assert.equal(openAfterUnblock.isOpen, true);
  assert.ok(openAfterUnblock.slots.length > 0);

  const created = await createAgendaBooking({
    date: holiday.date,
    time: openAfterUnblock.slots[0].time,
    phone: '(51) 95555-0102',
  });
  assert.equal(created.status, 201, created.error);

  const persisted = await ok('GET', '/api/admin/schedule', undefined, { authenticated: true });
  assert.equal(
    persisted.holidayBlocks.some((item) => item.date === holiday.date),
    false,
    'feriado desbloqueado não pode ser rebloqueado automaticamente'
  );

  // Bloqueio manual prevalece sobre o feriado (mesmo já desbloqueado por exceção).
  const manualBlock = await ok(
    'POST',
    '/api/admin/schedule/blocked',
    { date: holiday.date, reason: 'Folga emergencial' },
    { authenticated: true }
  );
  const manualItem = manualBlock.blockedDates.find((item) => item.date === holiday.date);
  assert.ok(manualItem);
  assert.equal(manualItem.origin, 'manual');
  assert.equal(manualItem.reason, 'Folga emergencial');
  assert.equal(
    manualBlock.holidayBlocks.some((item) => item.date === holiday.date),
    false
  );

  const manualAvailability = await ok(
    'GET',
    `/api/agenda/availability?date=${holiday.date}`
  );
  assert.equal(manualAvailability.reason, 'blocked');
  assert.equal(manualAvailability.blockedOrigin, 'manual');
  assert.equal(manualAvailability.blockedReason, 'Folga emergencial');

  const manualRemoved = await ok(
    'DELETE',
    `/api/admin/schedule/blocked/${holiday.date}`,
    undefined,
    { authenticated: true }
  );
  assert.equal(manualRemoved.unblockedOrigin, 'manual');
  assert.equal(
    manualRemoved.holidayBlocks.some((item) => item.date === holiday.date),
    false
  );
  const openAgain = await ok('GET', `/api/agenda/availability?date=${holiday.date}`);
  assert.equal(openAgain.isOpen, true);

  // Bloqueio manual em data comum continua funcionando e não cria exceção de feriado.
  let normalDate = addDaysText(today, 1);
  while (holidayForDate(normalDate)) normalDate = addDaysText(normalDate, 1);
  const normalBlock = await ok(
    'POST',
    '/api/admin/schedule/blocked',
    { date: normalDate, reason: 'Reunião da equipe' },
    { authenticated: true }
  );
  assert.equal(normalBlock.blockedDates.find((item) => item.date === normalDate).origin, 'manual');
  const normalRemoved = await ok(
    'DELETE',
    `/api/admin/schedule/blocked/${normalDate}`,
    undefined,
    { authenticated: true }
  );
  assert.equal(normalRemoved.unblockedOrigin, 'manual');
  assert.equal(
    await db
      .prepare('SELECT date FROM schedule_holiday_exceptions WHERE date = ?')
      .bind(normalDate)
      .first(),
    null
  );
});

test('Google Agenda é opcional e sincroniza criação, edição, cancelamento e falhas', async () => {
  const statusOff = await ok('GET', '/api/admin/schedule', undefined, { authenticated: true });
  assert.equal(statusOff.googleCalendar.configured, false);
  assert.equal(statusOff.googleCalendar.account, 'ms.banhoetosa@gmail.com');
  assert.equal(statusOff.googleCalendar.calendarId, 'ms.banhoetosa@gmail.com');

  const syncOff = await call(
    'POST',
    '/api/admin/schedule/google/sync',
    undefined,
    { authenticated: true }
  );
  assert.equal(syncOff.status, 400);
  assert.equal(syncOff.code, 'GOOGLE_CALENDAR_NOT_CONFIGURED');

  const keyPair = await webcrypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const pemBody = Buffer.from(pkcs8).toString('base64').match(/.{1,64}/g).join('\n');
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----\n`;
  const googleEnv = {
    DB: db,
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'agenda-test@example.iam.gserviceaccount.com',
    GOOGLE_PRIVATE_KEY: privateKeyPem,
    GOOGLE_CALENDAR_ID: 'ms.banhoetosa@gmail.com',
  };

  const statusOn = await ok('GET', '/api/admin/schedule', undefined, {
    authenticated: true,
    env: googleEnv,
  });
  assert.equal(statusOn.googleCalendar.configured, true);
  assert.equal(statusOn.googleCalendar.account, 'ms.banhoetosa@gmail.com');
  assert.equal(statusOn.googleCalendar.calendarId, 'ms.banhoetosa@gmail.com');

  const originalFetch = globalThis.fetch;
  const jsonResponse = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const google = {
    mode: 'ok',
    failNextPostWith401: true,
    createdCount: 0,
    tokenCalls: [],
    eventCalls: [],
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'oauth2.googleapis.com') {
      google.tokenCalls.push({ body: String(init.body || '') });
      return jsonResponse({
        access_token: `google-token-${google.tokenCalls.length}`,
        expires_in: 3600,
        token_type: 'Bearer',
      });
    }
    if (
      url.hostname === 'www.googleapis.com' &&
      url.pathname.startsWith('/calendar/v3/calendars/')
    ) {
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(init.body) : null;
      const auth = init.headers && init.headers.Authorization;
      google.eventCalls.push({ method, url: url.toString(), body, auth });
      if (google.mode === 'fail') {
        return jsonResponse(
          { error: { code: 500, message: 'Falha simulada no Google Agenda' } },
          500
        );
      }
      if (method === 'POST' && google.failNextPostWith401) {
        google.failNextPostWith401 = false;
        return jsonResponse({ error: { code: 401, message: 'Invalid Credentials' } }, 401);
      }
      const eventsMarker = '/events';
      const markerIndex = url.pathname.indexOf(eventsMarker);
      const tail = url.pathname.slice(markerIndex + eventsMarker.length);
      if (method === 'POST') {
        google.createdCount += 1;
        return jsonResponse({ id: `evt-${google.createdCount}`, ...(body || {}) }, 200);
      }
      const eventId = decodeURIComponent(tail.replace(/^\//, ''));
      if (method === 'PATCH') {
        return jsonResponse({ id: eventId, ...(body || {}) }, 200);
      }
      if (method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
    }
    return originalFetch(input, init);
  };

  try {
    const config = await getConfig();
    let date = addDaysText(config.today, 3);
    while (holidayForDate(date)) date = addDaysText(date, 1);
    const availability = await ok('GET', `/api/agenda/availability?date=${date}`);
    assert.ok(availability.slots.length > 0);
    const time = availability.slots[0].time;

    const created = await createAgendaBooking(
      {
        date,
        time,
        phone: '(51) 95555-0201',
        petName: 'Google Pet',
      },
      { env: googleEnv }
    );
    assert.equal(created.status, 201, created.error);
    const bookingId = created.booking.id;

    // Primeira tentativa recebe 401, o Worker renova o token e repete a chamada.
    assert.equal(google.tokenCalls.length, 2);
    const postCalls = google.eventCalls.filter((item) => item.method === 'POST');
    assert.equal(postCalls.length, 2);
    assert.equal(google.eventCalls[0].auth, 'Bearer google-token-1');
    assert.equal(google.eventCalls[1].auth, 'Bearer google-token-2');
    const payload = postCalls[1].body;
    assert.match(payload.summary, /Google Pet/);
    assert.match(payload.description, new RegExp(`Solicitação #${bookingId}`));
    assert.equal(payload.start.dateTime, `${date}T${time}:00-03:00`);
    assert.equal(payload.start.timeZone, 'America/Sao_Paulo');
    assert.equal(payload.end.timeZone, 'America/Sao_Paulo');
    assert.notEqual(payload.end.dateTime, payload.start.dateTime);
    assert.equal(payload.extendedProperties.private.bookingId, String(bookingId));
    assert.equal(payload.attendees, undefined);

    const syncedRow = await db
      .prepare(
        'SELECT google_event_id, calendar_id, sync_status, last_error FROM booking_calendar_events WHERE booking_id = ?'
      )
      .bind(bookingId)
      .first();
    assert.equal(syncedRow.sync_status, 'synced');
    assert.equal(syncedRow.google_event_id, 'evt-1');
    assert.equal(syncedRow.calendar_id, 'ms.banhoetosa@gmail.com');
    assert.equal(syncedRow.last_error, '');

    const confirmed = await ok(
      'PATCH',
      `/api/admin/bookings/${bookingId}`,
      { status: 'confirmado' },
      { authenticated: true, env: googleEnv }
    );
    assert.equal(confirmed.booking.status, 'confirmado');
    const patchCalls = google.eventCalls.filter((item) => item.method === 'PATCH');
    assert.equal(patchCalls.length, 1);
    assert.ok(patchCalls[0].url.endsWith('/events/evt-1'));
    assert.match(patchCalls[0].body.description, /Confirmado pelo cliente/);

    const changedServices = await ok(
      'PUT',
      `/api/admin/bookings/${bookingId}/services`,
      { serviceIds: [10] },
      { authenticated: true, env: googleEnv }
    );
    assert.equal(changedServices.booking.serviceId, 10);
    const patchAfterServices = google.eventCalls.filter((item) => item.method === 'PATCH');
    assert.equal(patchAfterServices.length, 2);
    assert.match(patchAfterServices[1].body.summary, /Médio/);

    await ok(
      'PATCH',
      `/api/admin/bookings/${bookingId}`,
      { status: 'cancelado' },
      { authenticated: true, env: googleEnv }
    );
    const deleteCalls = google.eventCalls.filter((item) => item.method === 'DELETE');
    assert.equal(deleteCalls.length, 1);
    assert.ok(deleteCalls[0].url.endsWith('/events/evt-1'));
    const cancelledRow = await db
      .prepare(
        'SELECT google_event_id, sync_status FROM booking_calendar_events WHERE booking_id = ?'
      )
      .bind(bookingId)
      .first();
    assert.equal(cancelledRow.sync_status, 'cancelled');
    assert.equal(cancelledRow.google_event_id, '');

    // Falha do Google não impede a criação da solicitação e fica registrada.
    google.mode = 'fail';
    const originalConsoleError = console.error;
    console.error = () => {};
    let failedSyncBooking;
    try {
      failedSyncBooking = await createAgendaBooking(
        {
          date,
          time: availability.slots[1] ? availability.slots[1].time : time,
          phone: '(51) 95555-0202',
          petName: 'Pet Falha',
        },
        { env: googleEnv }
      );
    } finally {
      console.error = originalConsoleError;
    }
    assert.equal(failedSyncBooking.status, 201, failedSyncBooking.error);
    const failedBookingId = failedSyncBooking.booking.id;
    const errorRow = await db
      .prepare('SELECT sync_status, last_error FROM booking_calendar_events WHERE booking_id = ?')
      .bind(failedBookingId)
      .first();
    assert.equal(errorRow.sync_status, 'error');
    assert.match(errorRow.last_error, /Falha simulada/);

    google.mode = 'ok';
    const manualSync = await ok(
      'POST',
      '/api/admin/schedule/google/sync',
      undefined,
      { authenticated: true, env: googleEnv }
    );
    assert.equal(manualSync.errors, 0);
    assert.ok(manualSync.synced >= 1);
    assert.equal(manualSync.googleCalendar.configured, true);
    assert.equal(manualSync.googleCalendar.sync.errors, 0);
    const fixedRow = await db
      .prepare('SELECT sync_status, google_event_id FROM booking_calendar_events WHERE booking_id = ?')
      .bind(failedBookingId)
      .first();
    assert.equal(fixedRow.sync_status, 'synced');
    assert.ok(fixedRow.google_event_id);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mensagens e painel usam o endereço informado pelo cliente, não o retorno do mapa', async () => {
  const typedAddress =
    'Rua Vereador Serapião Goulart, 282 apto 402, Bela Vista, Alvorada/RS, CEP 94810-740';
  const resolvedAddress =
    'Rua Vereador Serapião Goulart, Intersul, Alvorada, Rio Grande do Sul, Região Sul, 94810-752, Brasil';
  await db.batch([
    db
      .prepare(
        `INSERT OR REPLACE INTO geo_cache (query_key, query_text, lat, lng, display_name)
         VALUES (?, ?, -30.0151446, -51.0893687, ?)`
      )
      .bind(sha256(typedAddress.toLowerCase()), typedAddress, resolvedAddress),
    db.prepare(
      `INSERT OR REPLACE INTO route_cache
         (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s)
       VALUES ('-29.99717,-51.07232;-30.01514,-51.08937', -29.99717, -51.07232, -30.01514, -51.08937, 2500, 480)`
    ),
  ]);

  const date = await findOpenDate(2);
  const availability = await ok('GET', `/api/agenda/availability?date=${date}`);
  const time = availability.slots[0].time;
  const created = await createAgendaBooking({
    date,
    time,
    phone: '(51) 95555-0301',
    petName: 'Endereço Pet',
    serviceIds: [8, 7],
    address: typedAddress,
  });
  assert.equal(created.status, 201, created.error);
  const booking = created.booking;
  assert.equal(booking.address, typedAddress);
  assert.equal(booking.quote.resolvedAddress, resolvedAddress);
  assert.equal(booking.quote.address, typedAddress);
  assert.ok(created.whatsappMessage.includes(`Endereço: ${typedAddress}`));
  assert.ok(created.whatsappMessage.includes('282 apto 402'));
  assert.equal(created.whatsappMessage.includes('Intersul'), false);
  assert.equal(created.whatsappMessage.includes('94810-752'), false);

  const clientRow = await db
    .prepare('SELECT address FROM clients WHERE phone_normalized = ?')
    .bind('5551955550301')
    .first();
  assert.equal(clientRow.address, typedAddress);

  const awaiting = await ok(
    'PATCH',
    `/api/admin/bookings/${booking.id}`,
    { status: 'aguardando_confirmacao' },
    { authenticated: true }
  );
  assert.ok(awaiting.booking.clientConfirmationMessage.includes(`Endereço do Táxi Pet: ${typedAddress}`));
  assert.equal(awaiting.booking.clientConfirmationMessage.includes('Intersul'), false);

  const confirmed = await ok(
    'PATCH',
    `/api/admin/bookings/${booking.id}`,
    { status: 'confirmado' },
    { authenticated: true }
  );
  assert.ok(confirmed.booking.driverDispatchMessage.includes(`Endereço: ${typedAddress}`));
  assert.equal(confirmed.booking.driverDispatchMessage.includes('Intersul'), false);

  const listed = await ok('GET', '/api/admin/bookings', undefined, { authenticated: true });
  const adminBooking = listed.bookings.find((item) => item.id === booking.id);
  assert.equal(adminBooking.address, typedAddress);
  assert.equal(adminBooking.quote.resolvedAddress, resolvedAddress);
});
