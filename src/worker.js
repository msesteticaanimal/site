/* ==========================================================================
   MS Estética Animal — Worker (API + assets estáticos)
   Banco: Cloudflare D1 (binding DB)
   ========================================================================== */

const SESSION_COOKIE = 'ms_admin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
// Limite do WebCrypto no runtime do Cloudflare Workers: 100.000 iterações.
const PBKDF2_ITERATIONS = 100000;

const ALLOWED_CATEGORIES = ['banho', 'tosa', 'higiene', 'taxi'];
const BOOKING_STATUSES = ['novo', 'em_andamento', 'concluido', 'cancelado'];

const GEO_USER_AGENT = 'MSesteticaAnimal/1.0 (+https://msesteticaanimal.com.br)';

const DEFAULT_ORIGIN_ADDRESS = 'Av. Presidente Getúlio Vargas, 2779 - Bela Vista, Alvorada/RS, Brasil';
const DEFAULT_PRICE_NOTE =
  'Estimativa calculada pela rota de carro. O valor final será confirmado pela equipe.';

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...BASE_HEADERS,
      ...headers,
    },
  });
}

function errorJson(message, status = 400, code = '') {
  return json({ ok: false, error: message, ...(code ? { code } : {}) }, status);
}

/* --------------------------------------------------------------------------
   Validação / utilidades
   -------------------------------------------------------------------------- */

function cleanText(value, label, { required = false, min = 0, max = 255 } = {}) {
  const text = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (!text) {
    if (required) throw new HttpError(400, `${label} é obrigatório.`);
    return '';
  }
  if (text.length < min) {
    throw new HttpError(400, `${label} deve ter pelo menos ${min} caracteres.`);
  }
  if (text.length > max) {
    throw new HttpError(400, `${label} deve ter no máximo ${max} caracteres.`);
  }
  return text;
}

function parseCents(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 100000000) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return number;
}

function parseInteger(value, label, { min = -9999, max = 9999 } = {}) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return number;
}

function parseNumber(value, label, { min = 0, max = 100000 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return number;
}

async function readJsonBody(request) {
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new HttpError(415, 'Envie os dados em formato JSON.');
  }
  const text = await request.text();
  if (text.length > 100000) {
    throw new HttpError(413, 'Requisição muito grande.');
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'Dados inválidos.');
  }
  return data;
}

function assertSameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) {
    throw new HttpError(403, 'Origem não permitida.');
  }
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new HttpError(403, 'Origem não permitida.');
  }
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function formatBRL(cents) {
  return brlFormatter.format((Number(cents) || 0) / 100);
}

function formatKm(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return number
    .toFixed(2)
    .replace('.', ',')
    .replace(/,00$/, '')
    .replace(/(,\d)0$/, '$1');
}

/* --------------------------------------------------------------------------
   Serviços (serialização)
   -------------------------------------------------------------------------- */

function rowToService(row, admin = false) {
  let features = [];
  try {
    const parsed = JSON.parse(row.features || '[]');
    if (Array.isArray(parsed)) features = parsed.map((item) => String(item));
  } catch {
    features = [];
  }

  const service = {
    id: row.id,
    name: row.name,
    categoryLabel: row.category_label,
    categories: String(row.categories || '')
      .split(/\s+/)
      .filter(Boolean),
    description: row.description,
    features,
    priceLabel: row.price_label,
    badge: row.badge || '',
    featured: Boolean(row.featured),
    isTaxi: Boolean(row.is_taxi),
  };

  if (admin) {
    service.active = Boolean(row.active);
    service.sortOrder = row.sort_order;
    service.createdAt = row.created_at;
    service.updatedAt = row.updated_at;
  }
  return service;
}

function parseServicePayload(body) {
  const name = cleanText(body.name, 'Nome do serviço', { required: true, min: 2, max: 120 });
  const categoryLabel = cleanText(body.categoryLabel, 'Categoria exibida', {
    required: true,
    min: 2,
    max: 60,
  });

  const rawCategories = Array.isArray(body.categories)
    ? body.categories
    : String(body.categories || '').split(/\s+/);
  const categories = [
    ...new Set(
      rawCategories
        .map((item) => String(item).trim().toLowerCase())
        .filter((item) => ALLOWED_CATEGORIES.includes(item))
    ),
  ];

  const isTaxi = Boolean(body.isTaxi);
  if (isTaxi && !categories.includes('taxi')) categories.push('taxi');
  if (!categories.length) {
    throw new HttpError(400, 'Selecione ao menos uma categoria.');
  }

  const description = cleanText(body.description, 'Descrição', { max: 1000 });
  const rawFeatures = Array.isArray(body.features)
    ? body.features
    : String(body.features || '').split(/\r?\n/);
  const features = rawFeatures
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((item) => item.slice(0, 160));

  const priceLabel = cleanText(body.priceLabel, 'Texto de preço', { max: 80 });
  const badge = cleanText(body.badge, 'Selo', { max: 40 });
  const featured = Boolean(body.featured);
  const active = body.active === undefined ? true : Boolean(body.active);
  const sortOrder = parseInteger(body.sortOrder ?? 0, 'Ordem de exibição', {
    min: -9999,
    max: 9999,
  });

  return {
    name,
    categoryLabel,
    categories: categories.join(' '),
    description,
    features: JSON.stringify(features),
    priceLabel,
    badge,
    featured: featured ? 1 : 0,
    isTaxi: isTaxi ? 1 : 0,
    active: active ? 1 : 0,
    sortOrder,
  };
}

/* --------------------------------------------------------------------------
   Segurança / sessão / senha
   -------------------------------------------------------------------------- */

function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBase64Url(byteLength = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomBase64(byteLength = 16) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToBase64(bytes);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password, saltBase64, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    if (key === name) {
      const value = part.slice(separator + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

function sessionCookie(token, url) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000
  )}${secure}`;
}

function clearSessionCookie(url) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

async function getAdminSession(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length < 20) return null;

  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, a.id AS admin_id, a.email, a.must_change_password
       FROM sessions s
       JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }

  return {
    tokenHash,
    admin: {
      id: row.admin_id,
      email: row.email,
      mustChangePassword: Boolean(row.must_change_password),
    },
  };
}

async function requireAdmin(request, env) {
  const session = await getAdminSession(request, env);
  if (!session) throw new HttpError(401, 'Não autenticado.', 'UNAUTHENTICATED');
  return session;
}

async function requireActiveAdmin(request, env) {
  const session = await requireAdmin(request, env);
  if (session.admin.mustChangePassword) {
    throw new HttpError(
      403,
      'É necessário alterar a senha inicial antes de continuar.',
      'PASSWORD_CHANGE_REQUIRED'
    );
  }
  return session;
}

async function getLoginAttempt(env, key) {
  return env.DB.prepare('SELECT attempts, window_start FROM login_attempts WHERE key = ?')
    .bind(key)
    .first();
}

async function recordLoginFailure(env, key) {
  const now = Date.now();
  const row = await getLoginAttempt(env, key);
  if (!row || now - row.window_start >= LOGIN_WINDOW_MS) {
    await env.DB.prepare(
      `INSERT INTO login_attempts (key, attempts, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET attempts = 1, window_start = excluded.window_start`
    )
      .bind(key, now)
      .run();
  } else {
    await env.DB.prepare('UPDATE login_attempts SET attempts = attempts + 1 WHERE key = ?')
      .bind(key)
      .run();
  }
}

/* --------------------------------------------------------------------------
   Configurações e cálculo do Táxi Pet (OpenStreetMap + OSRM)
   -------------------------------------------------------------------------- */

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function getTaxiSettings(env) {
  const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'taxi_%'").all();
  const map = {};
  for (const row of rows.results || []) map[row.key] = row.value;

  const numeric = (key, fallback) => {
    const parsed = toNumberOrNull(map[key]);
    return parsed === null ? fallback : parsed;
  };

  return {
    originAddress: map.taxi_origin_address || DEFAULT_ORIGIN_ADDRESS,
    originLat: toNumberOrNull(map.taxi_origin_lat),
    originLng: toNumberOrNull(map.taxi_origin_lng),
    originResolved: map.taxi_origin_resolved || '',
    baseFeeCents: Math.round(numeric('taxi_base_fee_cents', 800)),
    perKmCents: Math.round(numeric('taxi_per_km_cents', 250)),
    minimumFeeCents: Math.round(numeric('taxi_minimum_fee_cents', 1200)),
    roundTrip: map.taxi_round_trip === undefined ? true : map.taxi_round_trip === '1',
    maxDistanceKm: numeric('taxi_max_distance_km', 25),
    priceNote: map.taxi_price_note === undefined ? DEFAULT_PRICE_NOTE : map.taxi_price_note,
  };
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeAddress(env, rawAddress, bias = null) {
  const queryText = String(rawAddress || '')
    .replace(/\s+/g, ' ')
    .trim();

  if (queryText.length < 5) {
    throw new HttpError(400, 'Informe um endereço completo com rua, número, bairro e cidade.', 'ADDRESS_TOO_SHORT');
  }
  if (queryText.length > 250) {
    throw new HttpError(400, 'Endereço muito longo. Informe no máximo 250 caracteres.', 'ADDRESS_TOO_LONG');
  }

  const queryKey = await sha256Hex(queryText.toLowerCase());
  const cached = await env.DB.prepare(
    'SELECT lat, lng, display_name FROM geo_cache WHERE query_key = ?'
  )
    .bind(queryKey)
    .first();

  if (cached) {
    return {
      query: queryText,
      lat: cached.lat,
      lng: cached.lng,
      displayName: cached.display_name,
    };
  }

  const params = new URLSearchParams({
    q: queryText,
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'br',
    addressdetails: '1',
    'accept-language': 'pt-BR',
  });

  if (env.GEO_CONTACT_EMAIL) {
    params.set('email', env.GEO_CONTACT_EMAIL);
  }

  // Prioriza resultados próximos à loja sem descartar endereços de outras cidades.
  if (bias && Number.isFinite(bias.lat) && Number.isFinite(bias.lng)) {
    const delta = 0.45;
    params.set(
      'viewbox',
      `${(bias.lng - delta).toFixed(4)},${(bias.lat + delta).toFixed(4)},${(bias.lng + delta).toFixed(4)},${(bias.lat - delta).toFixed(4)}`
    );
  }

  let results;
  try {
    results = await fetchJsonWithTimeout(
      `https://nominatim.openstreetmap.org/search?${params.toString()}`,
      {
        headers: {
          'User-Agent': GEO_USER_AGENT,
          Accept: 'application/json',
          'Accept-Language': 'pt-BR',
        },
      }
    );
  } catch (error) {
    console.error('Falha ao consultar Nominatim:', error);
    throw new HttpError(
      502,
      'Não foi possível consultar o mapa agora. Tente novamente em instantes.',
      'GEO_UPSTREAM'
    );
  }

  if (!Array.isArray(results) || results.length === 0) {
    throw new HttpError(
      400,
      'Endereço não encontrado. Verifique rua, número, bairro e cidade.',
      'ADDRESS_NOT_FOUND'
    );
  }

  const item = results[0];
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HttpError(502, 'Resposta inválida do serviço de mapas.', 'GEO_INVALID');
  }

  const displayName = String(item.display_name || queryText).slice(0, 300);
  await env.DB.prepare(
    `INSERT OR REPLACE INTO geo_cache (query_key, query_text, lat, lng, display_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(queryKey, queryText, lat, lng, displayName, nowIso())
    .run();

  return { query: queryText, lat, lng, displayName };
}

async function routeDistance(env, origin, destination) {
  const originLat = Number(origin.lat.toFixed(5));
  const originLng = Number(origin.lng.toFixed(5));
  const destLat = Number(destination.lat.toFixed(5));
  const destLng = Number(destination.lng.toFixed(5));
  const routeKey = `${originLat},${originLng};${destLat},${destLng}`;

  const cached = await env.DB.prepare(
    'SELECT distance_m, duration_s FROM route_cache WHERE route_key = ?'
  )
    .bind(routeKey)
    .first();

  if (cached) {
    return { distanceM: cached.distance_m, durationS: cached.duration_s };
  }

  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=false&alternatives=false&steps=false`;

  let data;
  try {
    data = await fetchJsonWithTimeout(url, {
      headers: {
        'User-Agent': GEO_USER_AGENT,
        Accept: 'application/json',
      },
    });
  } catch (error) {
    console.error('Falha ao consultar OSRM:', error);
    throw new HttpError(
      502,
      'Não foi possível calcular a rota agora. Tente novamente em instantes.',
      'ROUTE_UPSTREAM'
    );
  }

  const route = data && data.code === 'Ok' && Array.isArray(data.routes) ? data.routes[0] : null;
  if (!route) {
    throw new HttpError(
      400,
      'Não foi possível calcular uma rota até esse endereço. Confira o endereço informado.',
      'ROUTE_NOT_FOUND'
    );
  }

  const distanceM = Math.round(Number(route.distance));
  const durationS = Math.round(Number(route.duration));
  if (!Number.isFinite(distanceM) || !Number.isFinite(durationS) || distanceM < 0) {
    throw new HttpError(502, 'Resposta inválida do serviço de rotas.', 'ROUTE_INVALID');
  }

  await env.DB.prepare(
    `INSERT OR REPLACE INTO route_cache
       (route_key, origin_lat, origin_lng, dest_lat, dest_lng, distance_m, duration_s, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(routeKey, origin.lat, origin.lng, destination.lat, destination.lng, distanceM, durationS, nowIso())
    .run();

  return { distanceM, durationS };
}

async function computeTaxiQuote(env, address) {
  const settings = await getTaxiSettings(env);
  let originLat = settings.originLat;
  let originLng = settings.originLng;
  let originResolved = settings.originResolved;

  if (originLat === null || originLng === null) {
    const geoOrigin = await geocodeAddress(env, settings.originAddress);
    originLat = geoOrigin.lat;
    originLng = geoOrigin.lng;
    originResolved = geoOrigin.displayName;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('taxi_origin_lat', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(String(originLat), nowIso()),
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('taxi_origin_lng', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(String(originLng), nowIso()),
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES ('taxi_origin_resolved', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).bind(originResolved, nowIso()),
    ]);
  }

  const destination = await geocodeAddress(env, address, { lat: originLat, lng: originLng });
  const route = await routeDistance(
    env,
    { lat: originLat, lng: originLng },
    { lat: destination.lat, lng: destination.lng }
  );

  const oneWayKm = round2(route.distanceM / 1000);
  const factor = settings.roundTrip ? 2 : 1;
  const billedKm = round2(oneWayKm * factor);
  const rawPrice = settings.baseFeeCents + Math.round(settings.perKmCents * billedKm);
  const estimatedPriceCents = Math.max(settings.minimumFeeCents, rawPrice);
  const outsideArea = settings.maxDistanceKm > 0 && oneWayKm > settings.maxDistanceKm;

  return {
    address: destination.query,
    resolvedAddress: destination.displayName,
    destination: { lat: destination.lat, lng: destination.lng },
    origin: {
      address: settings.originAddress,
      resolvedAddress: originResolved,
      lat: originLat,
      lng: originLng,
    },
    distanceKm: round2(oneWayKm),
    billedDistanceKm: round2(billedKm),
    durationMin: Math.round(route.durationS / 60),
    roundTrip: settings.roundTrip,
    baseFeeCents: settings.baseFeeCents,
    perKmCents: settings.perKmCents,
    minimumFeeCents: settings.minimumFeeCents,
    computedPriceCents: rawPrice,
    estimatedPriceCents,
    outsideArea,
    maxDistanceKm: settings.maxDistanceKm,
    priceNote: settings.priceNote,
  };
}

/* --------------------------------------------------------------------------
   Handlers públicos
   -------------------------------------------------------------------------- */

async function handlePublicServices(env) {
  const rows = await env.DB.prepare(
    'SELECT * FROM services WHERE active = 1 ORDER BY sort_order ASC, id ASC'
  ).all();

  return json(
    { ok: true, services: (rows.results || []).map((row) => rowToService(row, false)) },
    200,
    { 'Cache-Control': 'public, max-age=30' }
  );
}

async function handleTaxiQuote(request, env) {
  const body = await readJsonBody(request);
  const address = cleanText(body.address, 'Endereço', { required: true, min: 5, max: 250 });
  const quote = await computeTaxiQuote(env, address);
  return json({ ok: true, quote });
}

function buildBookingWhatsAppMessage(booking) {
  const lines = [
    'Olá, MS Estética Animal! Gostaria de solicitar um agendamento:',
    `• Tutor(a): ${booking.tutorName}`,
    `• Pet: ${booking.petName} (${booking.petType}${
      booking.petBreed ? ` | Raça: ${booking.petBreed}` : ''
    })`,
    `• Serviço: ${booking.serviceName}`,
    `• Dia/Turno preferido: ${booking.preferredPeriod || 'A combinar'}`,
    `• Observações: ${booking.notes || 'Nenhuma'}`,
  ];

  if (booking.quote) {
    const quote = booking.quote;
    lines.push(`• Táxi Pet — Endereço: ${quote.resolvedAddress || booking.address}`);
    const billedText = quote.roundTrip
      ? ` | Distância cobrada (ida e volta): ${formatKm(quote.billedDistanceKm)} km`
      : '';
    lines.push(`• Distância (ida): ${formatKm(quote.distanceKm)} km${billedText}`);
    lines.push(`• Tempo estimado de rota: ${quote.durationMin} min`);
    if (quote.outsideArea) {
      lines.push(
        `• Valor estimado: ${formatBRL(quote.estimatedPriceCents)} (endereço fora do raio padrão de ${formatKm(
          quote.maxDistanceKm
        )} km — solicito avaliação da equipe)`
      );
    } else {
      lines.push(`• Valor estimado do Táxi Pet: ${formatBRL(quote.estimatedPriceCents)}`);
    }
  }

  lines.push(`• Solicitação nº ${booking.id}`);
  return lines.join('\n');
}

async function handleCreateBooking(request, env) {
  const body = await readJsonBody(request);

  const tutorName = cleanText(body.tutorName, 'Seu nome', { required: true, min: 2, max: 120 });
  const petName = cleanText(body.petName, 'Nome do pet', { required: true, min: 1, max: 80 });
  const petType = cleanText(body.petType, 'Espécie e porte', { required: true, min: 2, max: 60 });
  const preferredPeriod = cleanText(body.preferredPeriod, 'Dia / turno preferido', { max: 120 });
  const petBreed = cleanText(body.petBreed, 'Raça', { max: 80 });
  const notes = cleanText(body.notes, 'Observações', { max: 1000 });

  const serviceId = Number(body.serviceId);
  if (!Number.isInteger(serviceId) || serviceId <= 0) {
    throw new HttpError(400, 'Selecione um serviço.');
  }

  const serviceRow = await env.DB.prepare('SELECT * FROM services WHERE id = ?')
    .bind(serviceId)
    .first();
  if (!serviceRow || !serviceRow.active) {
    throw new HttpError(400, 'O serviço selecionado não está disponível.');
  }
  const service = rowToService(serviceRow, true);

  let address = '';
  let quote = null;
  if (service.isTaxi) {
    address = cleanText(body.address, 'Endereço para o Táxi Pet', {
      required: true,
      min: 5,
      max: 250,
    });
    quote = await computeTaxiQuote(env, address);
  }

  const now = nowIso();
  const result = await env.DB.prepare(
    `INSERT INTO bookings
       (tutor_name, pet_name, pet_type, service_id, service_name, preferred_period, pet_breed, notes,
        address, distance_km, billed_distance_km, duration_min, estimated_price_cents, quote_json,
        status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      tutorName,
      petName,
      petType,
      service.id,
      service.name,
      preferredPeriod,
      petBreed,
      notes,
      address,
      quote ? quote.distanceKm : null,
      quote ? quote.billedDistanceKm : null,
      quote ? quote.durationMin : null,
      quote ? quote.estimatedPriceCents : null,
      quote ? JSON.stringify(quote) : null,
      'novo',
      now,
      now
    )
    .run();

  const id = Number(result.meta && result.meta.last_row_id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Não foi possível registrar a solicitação.');
  }

  const booking = {
    id,
    tutorName,
    petName,
    petType,
    serviceId: service.id,
    serviceName: service.name,
    preferredPeriod,
    petBreed,
    notes,
    address,
    quote,
    status: 'novo',
    createdAt: now,
    updatedAt: now,
  };

  return json(
    {
      ok: true,
      booking,
      whatsappMessage: buildBookingWhatsAppMessage(booking),
    },
    201
  );
}

/* --------------------------------------------------------------------------
   Handlers administrativos
   -------------------------------------------------------------------------- */

async function handleAdminLogin(request, env, url) {
  assertSameOrigin(request, url);
  const body = await readJsonBody(request);
  const email = cleanText(body.email, 'E-mail', { required: true, max: 254 }).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    throw new HttpError(400, 'Informe e-mail e senha.');
  }
  if (password.length > 200) {
    throw new HttpError(400, 'Senha inválida.');
  }

  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
  const rateKey = await sha256Hex(`${ip}|${email}`);
  const attempt = await getLoginAttempt(env, rateKey);
  if (
    attempt &&
    attempt.attempts >= MAX_LOGIN_ATTEMPTS &&
    Date.now() - attempt.window_start < LOGIN_WINDOW_MS
  ) {
    throw new HttpError(
      429,
      'Muitas tentativas de login. Aguarde 15 minutos e tente novamente.',
      'RATE_LIMITED'
    );
  }

  const admin = await env.DB.prepare('SELECT * FROM admins WHERE email = ?').bind(email).first();
  if (!admin) {
    await recordLoginFailure(env, rateKey);
    throw new HttpError(401, 'E-mail ou senha inválidos.', 'INVALID_CREDENTIALS');
  }

  const hash = await hashPassword(password, admin.password_salt, admin.password_iterations);
  if (!safeEqual(hash, admin.password_hash)) {
    await recordLoginFailure(env, rateKey);
    throw new HttpError(401, 'E-mail ou senha inválidos.', 'INVALID_CREDENTIALS');
  }

  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(rateKey).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()).run();

  const token = randomBase64Url(32);
  const tokenHash = await sha256Hex(token);
  const userAgent = (request.headers.get('User-Agent') || '').slice(0, 250);
  const ipHash = await sha256Hex(ip);

  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, admin_id, expires_at, user_agent, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(tokenHash, admin.id, Date.now() + SESSION_TTL_MS, userAgent, ipHash, nowIso())
    .run();

  return json(
    {
      ok: true,
      admin: {
        id: admin.id,
        email: admin.email,
        mustChangePassword: Boolean(admin.must_change_password),
      },
    },
    200,
    { 'Set-Cookie': sessionCookie(token, url) }
  );
}

async function handleAdminLogout(request, env, url) {
  assertSameOrigin(request, url);
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(url) });
}

async function handleAdminChangePassword(request, env, url) {
  assertSameOrigin(request, url);
  const session = await requireAdmin(request, env);
  const body = await readJsonBody(request);

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!currentPassword) throw new HttpError(400, 'Informe a senha atual.');
  if (newPassword.length < 8) {
    throw new HttpError(400, 'A nova senha deve ter pelo menos 8 caracteres.');
  }
  if (newPassword.length > 200) {
    throw new HttpError(400, 'A nova senha é muito longa.');
  }

  const admin = await env.DB.prepare('SELECT * FROM admins WHERE id = ?')
    .bind(session.admin.id)
    .first();
  if (!admin) throw new HttpError(401, 'Não autenticado.', 'UNAUTHENTICATED');

  const currentHash = await hashPassword(
    currentPassword,
    admin.password_salt,
    admin.password_iterations
  );
  if (!safeEqual(currentHash, admin.password_hash)) {
    throw new HttpError(400, 'Senha atual incorreta.');
  }

  const salt = randomBase64(16);
  const hash = await hashPassword(newPassword, salt, PBKDF2_ITERATIONS);
  const now = nowIso();

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE admins
          SET password_hash = ?, password_salt = ?, password_iterations = ?,
              must_change_password = 0, updated_at = ?
        WHERE id = ?`
    ).bind(hash, salt, PBKDF2_ITERATIONS, now, admin.id),
    env.DB.prepare('DELETE FROM sessions WHERE admin_id = ? AND token_hash != ?').bind(
      admin.id,
      session.tokenHash
    ),
  ]);

  return json({ ok: true });
}

async function handleAdminServices(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/services' && method === 'GET') {
    const rows = await env.DB.prepare(
      'SELECT * FROM services ORDER BY sort_order ASC, id ASC'
    ).all();
    return json({ ok: true, services: (rows.results || []).map((row) => rowToService(row, true)) });
  }

  if (path === '/api/admin/services' && method === 'POST') {
    assertSameOrigin(request, url);
    const payload = parseServicePayload(await readJsonBody(request));
    const now = nowIso();
    const result = await env.DB.prepare(
      `INSERT INTO services
         (name, category_label, categories, description, features, price_label, badge,
          featured, is_taxi, active, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        payload.name,
        payload.categoryLabel,
        payload.categories,
        payload.description,
        payload.features,
        payload.priceLabel,
        payload.badge,
        payload.featured,
        payload.isTaxi,
        payload.active,
        payload.sortOrder,
        now,
        now
      )
      .run();

    const id = Number(result.meta && result.meta.last_row_id);
    const row = await env.DB.prepare('SELECT * FROM services WHERE id = ?').bind(id).first();
    return json({ ok: true, service: rowToService(row, true) }, 201);
  }

  const match = path.match(/^\/api\/admin\/services\/(\d+)$/);
  if (!match) throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
  const id = Number(match[1]);

  if (method === 'PUT' || method === 'PATCH') {
    assertSameOrigin(request, url);
    const existing = await env.DB.prepare('SELECT id FROM services WHERE id = ?').bind(id).first();
    if (!existing) throw new HttpError(404, 'Serviço não encontrado.', 'NOT_FOUND');

    const payload = parseServicePayload(await readJsonBody(request));
    const now = nowIso();
    await env.DB.prepare(
      `UPDATE services
          SET name = ?, category_label = ?, categories = ?, description = ?, features = ?,
              price_label = ?, badge = ?, featured = ?, is_taxi = ?, active = ?,
              sort_order = ?, updated_at = ?
        WHERE id = ?`
    )
      .bind(
        payload.name,
        payload.categoryLabel,
        payload.categories,
        payload.description,
        payload.features,
        payload.priceLabel,
        payload.badge,
        payload.featured,
        payload.isTaxi,
        payload.active,
        payload.sortOrder,
        now,
        id
      )
      .run();

    const row = await env.DB.prepare('SELECT * FROM services WHERE id = ?').bind(id).first();
    return json({ ok: true, service: rowToService(row, true) });
  }

  if (method === 'DELETE') {
    assertSameOrigin(request, url);
    const result = await env.DB.prepare('DELETE FROM services WHERE id = ?').bind(id).run();
    if (!result.meta || !result.meta.changes) {
      throw new HttpError(404, 'Serviço não encontrado.', 'NOT_FOUND');
    }
    return json({ ok: true });
  }

  throw new HttpError(405, 'Método não permitido.', 'METHOD_NOT_ALLOWED');
}

async function handleAdminTaxiSettings(request, env, url) {
  const method = request.method.toUpperCase();

  if (method === 'GET') {
    return json({ ok: true, settings: await getTaxiSettings(env) });
  }

  if (method === 'PUT') {
    assertSameOrigin(request, url);
    const body = await readJsonBody(request);
    const current = await getTaxiSettings(env);

    const originAddress = cleanText(body.originAddress, 'Endereço de origem', {
      required: true,
      min: 5,
      max: 250,
    });
    const baseFeeCents = parseCents(body.baseFeeCents, 'Valor da bandeirada');
    const perKmCents = parseCents(body.perKmCents, 'Valor por km');
    const minimumFeeCents = parseCents(body.minimumFeeCents, 'Valor mínimo');
    const maxDistanceKm = parseNumber(body.maxDistanceKm, 'Raio máximo de atendimento', {
      min: 0,
      max: 1000,
    });
    const roundTrip = Boolean(body.roundTrip);
    const priceNote = cleanText(body.priceNote, 'Observação do cálculo', { max: 250 });

    let originLat = current.originLat;
    let originLng = current.originLng;
    let originResolved = current.originResolved;
    const needsGeocode =
      originAddress !== current.originAddress || originLat === null || originLng === null;

    if (needsGeocode) {
      const geo = await geocodeAddress(env, originAddress);
      originLat = geo.lat;
      originLng = geo.lng;
      originResolved = geo.displayName;
    }

    const now = nowIso();
    const entries = [
      ['taxi_origin_address', originAddress],
      ['taxi_origin_lat', String(originLat)],
      ['taxi_origin_lng', String(originLng)],
      ['taxi_origin_resolved', originResolved],
      ['taxi_base_fee_cents', String(baseFeeCents)],
      ['taxi_per_km_cents', String(perKmCents)],
      ['taxi_minimum_fee_cents', String(minimumFeeCents)],
      ['taxi_round_trip', roundTrip ? '1' : '0'],
      ['taxi_max_distance_km', String(maxDistanceKm)],
      ['taxi_price_note', priceNote],
    ];

    await env.DB.batch(
      entries.map(([key, value]) =>
        env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).bind(key, value, now)
      )
    );

    return json({ ok: true, settings: await getTaxiSettings(env) });
  }

  throw new HttpError(405, 'Método não permitido.', 'METHOD_NOT_ALLOWED');
}

function rowToBooking(row) {
  let quote = null;
  if (row.quote_json) {
    try {
      quote = JSON.parse(row.quote_json);
    } catch {
      quote = null;
    }
  }

  return {
    id: row.id,
    tutorName: row.tutor_name,
    petName: row.pet_name,
    petType: row.pet_type,
    serviceId: row.service_id,
    serviceName: row.service_name,
    preferredPeriod: row.preferred_period,
    petBreed: row.pet_breed,
    notes: row.notes,
    address: row.address,
    distanceKm: row.distance_km,
    billedDistanceKm: row.billed_distance_km,
    durationMin: row.duration_min,
    estimatedPriceCents: row.estimated_price_cents,
    quote,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function handleAdminBookings(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/bookings' && method === 'GET') {
    const rows = await env.DB.prepare(
      'SELECT * FROM bookings ORDER BY created_at DESC, id DESC LIMIT 100'
    ).all();
    return json({ ok: true, bookings: (rows.results || []).map(rowToBooking) });
  }

  const match = path.match(/^\/api\/admin\/bookings\/(\d+)$/);
  if (match && (method === 'PATCH' || method === 'PUT')) {
    assertSameOrigin(request, url);
    const id = Number(match[1]);
    const body = await readJsonBody(request);
    const status = cleanText(body.status, 'Status', { required: true, max: 30 });
    if (!BOOKING_STATUSES.includes(status)) {
      throw new HttpError(400, 'Status inválido.');
    }

    const result = await env.DB.prepare(
      'UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?'
    )
      .bind(status, nowIso(), id)
      .run();
    if (!result.meta || !result.meta.changes) {
      throw new HttpError(404, 'Solicitação não encontrada.', 'NOT_FOUND');
    }

    const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
    return json({ ok: true, booking: rowToBooking(row) });
  }

  throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
}

async function handleApi(request, env, url) {
  const method = request.method.toUpperCase();

  try {
    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS' },
      });
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    // Rotas públicas
    if (path === '/api/services' && method === 'GET') return await handlePublicServices(env);
    if (path === '/api/taxi/quote' && method === 'POST') return await handleTaxiQuote(request, env);
    if (path === '/api/bookings' && method === 'POST') return await handleCreateBooking(request, env);

    // Autenticação administrativa
    if (path === '/api/admin/login' && method === 'POST') {
      return await handleAdminLogin(request, env, url);
    }
    if (path === '/api/admin/logout' && method === 'POST') {
      return await handleAdminLogout(request, env, url);
    }
    if (path === '/api/admin/session' && method === 'GET') {
      const session = await getAdminSession(request, env);
      if (!session) throw new HttpError(401, 'Não autenticado.', 'UNAUTHENTICATED');
      return json({ ok: true, admin: session.admin });
    }
    if (path === '/api/admin/change-password' && method === 'POST') {
      return await handleAdminChangePassword(request, env, url);
    }

    // Demais rotas administrativas exigem sessão ativa e senha alterada
    if (path.startsWith('/api/admin/')) {
      await requireActiveAdmin(request, env);

      if (path.startsWith('/api/admin/services')) {
        return await handleAdminServices(request, env, url);
      }
      if (path === '/api/admin/taxi-settings') {
        return await handleAdminTaxiSettings(request, env, url);
      }
      if (path.startsWith('/api/admin/bookings')) {
        return await handleAdminBookings(request, env, url);
      }
    }

    throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
  } catch (error) {
    if (error instanceof HttpError) {
      return errorJson(error.message, error.status, error.code);
    }
    console.error('Erro inesperado na API:', error);
    return errorJson('Erro interno. Tente novamente em instantes.', 500, 'INTERNAL_ERROR');
  }
}

/* --------------------------------------------------------------------------
   Entrada do Worker
   -------------------------------------------------------------------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not found', { status: 404 });
  },
};
