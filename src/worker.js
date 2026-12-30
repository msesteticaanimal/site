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

const ROLES = ['banhista', 'tosador', 'motorista'];
const ROLE_LABELS = { banhista: 'Banhista', tosador: 'Tosador', motorista: 'Motorista' };
const COMMISSION_TYPES = ['percent', 'fixed'];

// O Brasil não adota horário de verão desde 2019: Brasília fica fixa em UTC-3.
const LOCAL_UTC_OFFSET = '-03:00';
const LOCAL_UTC_OFFSET_MS = -3 * 60 * 60 * 1000;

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
   Funções e repasses
   -------------------------------------------------------------------------- */

function parseRoles(value) {
  const roles = Array.isArray(value) ? value : [];
  if (!roles.length) throw new HttpError(400, 'Selecione ao menos uma função.');
  if (roles.some((role) => !ROLES.includes(role))) throw new HttpError(400, 'Função inválida.');
  return ROLES.filter((role) => roles.includes(role));
}

function parseServiceRoles(value) {
  const items = Array.isArray(value) ? value : [];
  const roles = parseRoles(items.map((item) => item && item.role));
  if (roles.length !== items.length) throw new HttpError(400, 'Função repetida no serviço.');

  const rules = roles.map((role) => {
    const { commissionType, commissionValue } = items.find((item) => item.role === role);
    if (!COMMISSION_TYPES.includes(commissionType)) {
      throw new HttpError(400, 'Tipo de repasse inválido.');
    }
    const label = `Repasse (${ROLE_LABELS[role]})`;
    return {
      role,
      commissionType,
      commissionValue:
        commissionType === 'percent'
          ? parseInteger(commissionValue, label, { min: 0, max: 100 })
          : parseCents(commissionValue, label),
    };
  });

  const percentTotal = rules
    .filter((rule) => rule.commissionType === 'percent')
    .reduce((sum, rule) => sum + rule.commissionValue, 0);
  if (percentTotal > 100) {
    throw new HttpError(400, 'A soma dos percentuais de repasse não pode passar de 100%.');
  }
  return rules;
}

function rowsToRules(rows = []) {
  return rows
    .map((row) => ({
      role: row.role,
      commissionType: row.commission_type,
      commissionValue: row.commission_value,
    }))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
}

function computeCommissionCents(priceCents, { commissionType, commissionValue }) {
  if (commissionType === 'fixed') return Math.min(commissionValue, priceCents);
  return Math.round((priceCents * commissionValue) / 100);
}

/* Divide o repasse de cada função igualmente entre os responsáveis; os centavos
   que sobram vão para os primeiros da lista. */
function computeAssignments(priceCents, rules, collaboratorsByRole) {
  return rules.map((rule) => {
    const collaborators = collaboratorsByRole.get(rule.role) || [];
    const commissionCents = computeCommissionCents(priceCents, rule);
    const share = Math.floor(commissionCents / collaborators.length);
    const remainder = commissionCents % collaborators.length;
    return {
      ...rule,
      collaborators: collaborators.map(({ id, name, active }, index) => ({
        id,
        name,
        active,
        amountCents: share + (index < remainder ? 1 : 0),
      })),
    };
  });
}

function sumPayouts(assignments) {
  return assignments
    .flatMap((assignment) => assignment.collaborators)
    .reduce((sum, collaborator) => sum + collaborator.amountCents, 0);
}

function assertPayoutsFitPrice(priceCents, assignments) {
  const total = sumPayouts(assignments);
  if (total > priceCents) {
    throw new HttpError(
      400,
      `Os repasses somam ${formatBRL(total)}, acima do valor final de ${formatBRL(priceCents)}.`
    );
  }
}

/* --------------------------------------------------------------------------
   Períodos do financeiro
   -------------------------------------------------------------------------- */

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function startOfLocalDay(dateText) {
  return new Date(`${dateText}T00:00:00${LOCAL_UTC_OFFSET}`).toISOString();
}

function resolveFinancePeriod(searchParams) {
  const period = searchParams.get('period') || 'today';
  const today = new Date(Date.now() + LOCAL_UTC_OFFSET_MS).toISOString().slice(0, 10);

  if (period === 'today') return { from: today, to: today };
  if (period === 'week') {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const monday = addDays(today, -((weekday + 6) % 7));
    return { from: monday, to: addDays(monday, 6) };
  }
  if (period === 'month') {
    const [year, month] = today.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return { from: `${today.slice(0, 7)}-01`, to: lastDay };
  }
  if (period !== 'custom') throw new HttpError(400, 'Período inválido.');

  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';
  if (!isValidDate(from) || !isValidDate(to)) {
    throw new HttpError(400, 'Informe a data inicial e a final do período.');
  }
  if (from > to) {
    throw new HttpError(400, 'A data inicial deve ser anterior ou igual à data final.');
  }
  return { from, to };
}

/* --------------------------------------------------------------------------
   Serviços (serialização)
   -------------------------------------------------------------------------- */

function rowToService(row, admin = false, roleRows = []) {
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
    service.roles = rowsToRules(roleRows);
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
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO bookings
         (tutor_name, pet_name, pet_type, service_id, service_name, preferred_period, pet_breed, notes,
          address, distance_km, billed_distance_km, duration_min, estimated_price_cents, quote_json,
          status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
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
    ),
    env.DB.prepare(
      `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
       SELECT (SELECT MAX(id) FROM bookings), role, commission_type, commission_value
         FROM service_roles
        WHERE service_id = ?`
    ).bind(service.id),
  ]);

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

async function getAdminService(env, id) {
  const [services, roles] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM services WHERE id = ?').bind(id),
    env.DB.prepare('SELECT * FROM service_roles WHERE service_id = ?').bind(id),
  ]);
  return rowToService(services.results[0], true, roles.results);
}

async function handleAdminServices(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/services' && method === 'GET') {
    const [services, roles] = await env.DB.batch([
      env.DB.prepare('SELECT * FROM services ORDER BY sort_order ASC, id ASC'),
      env.DB.prepare('SELECT * FROM service_roles'),
    ]);
    const rolesByService = Map.groupBy(roles.results, (row) => row.service_id);
    return json({
      ok: true,
      services: services.results.map((row) => rowToService(row, true, rolesByService.get(row.id))),
    });
  }

  if (path === '/api/admin/services' && method === 'POST') {
    assertSameOrigin(request, url);
    const body = await readJsonBody(request);
    const payload = parseServicePayload(body);
    const rules = parseServiceRoles(body.roles);
    const now = nowIso();
    const [result] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO services
           (name, category_label, categories, description, features, price_label, badge,
            featured, is_taxi, active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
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
      ),
      ...rules.map((rule) =>
        env.DB.prepare(
          `INSERT INTO service_roles (service_id, role, commission_type, commission_value)
           VALUES ((SELECT MAX(id) FROM services), ?, ?, ?)`
        ).bind(rule.role, rule.commissionType, rule.commissionValue)
      ),
    ]);

    const id = Number(result.meta && result.meta.last_row_id);
    return json({ ok: true, service: await getAdminService(env, id) }, 201);
  }

  const match = path.match(/^\/api\/admin\/services\/(\d+)$/);
  if (!match) throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
  const id = Number(match[1]);

  if (method === 'PUT' || method === 'PATCH') {
    assertSameOrigin(request, url);
    const existing = await env.DB.prepare('SELECT id FROM services WHERE id = ?').bind(id).first();
    if (!existing) throw new HttpError(404, 'Serviço não encontrado.', 'NOT_FOUND');

    const body = await readJsonBody(request);
    const payload = parseServicePayload(body);
    const rules = body.roles === undefined ? null : parseServiceRoles(body.roles);
    const now = nowIso();
    const statements = [
      env.DB.prepare(
        `UPDATE services
            SET name = ?, category_label = ?, categories = ?, description = ?, features = ?,
                price_label = ?, badge = ?, featured = ?, is_taxi = ?, active = ?,
                sort_order = ?, updated_at = ?
          WHERE id = ?`
      ).bind(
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
      ),
    ];
    if (rules) {
      statements.push(
        env.DB.prepare('DELETE FROM service_roles WHERE service_id = ?').bind(id),
        ...rules.map((rule) =>
          env.DB.prepare(
            `INSERT INTO service_roles (service_id, role, commission_type, commission_value)
             VALUES (?, ?, ?, ?)`
          ).bind(id, rule.role, rule.commissionType, rule.commissionValue)
        )
      );
    }
    await env.DB.batch(statements);

    return json({ ok: true, service: await getAdminService(env, id) });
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

async function listCollaborators(env) {
  const [collaborators, roles] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM collaborators ORDER BY active DESC, name COLLATE NOCASE, id'),
    env.DB.prepare('SELECT * FROM collaborator_roles'),
  ]);
  const rolesByCollaborator = Map.groupBy(roles.results, (row) => row.collaborator_id);
  return collaborators.results.map((row) => {
    const own = (rolesByCollaborator.get(row.id) || []).map((item) => item.role);
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      active: Boolean(row.active),
      roles: ROLES.filter((role) => own.includes(role)),
    };
  });
}

async function getCollaborator(env, id) {
  return (await listCollaborators(env)).find((collaborator) => collaborator.id === id) || null;
}

function parseCollaboratorPayload(body) {
  return {
    name: cleanText(body.name, 'Nome do colaborador', { required: true, min: 2, max: 120 }),
    phone: cleanText(body.phone, 'Telefone', { max: 40 }),
    active: body.active === undefined || Boolean(body.active) ? 1 : 0,
    roles: parseRoles(body.roles),
  };
}

async function handleAdminCollaborators(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/collaborators' && method === 'GET') {
    return json({ ok: true, collaborators: await listCollaborators(env) });
  }

  if (path === '/api/admin/collaborators' && method === 'POST') {
    assertSameOrigin(request, url);
    const payload = parseCollaboratorPayload(await readJsonBody(request));
    const now = nowIso();
    const [result] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO collaborators (name, phone, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(payload.name, payload.phone, payload.active, now, now),
      ...payload.roles.map((role) =>
        env.DB.prepare(
          `INSERT INTO collaborator_roles (collaborator_id, role)
           VALUES ((SELECT MAX(id) FROM collaborators), ?)`
        ).bind(role)
      ),
    ]);
    const collaborator = await getCollaborator(env, Number(result.meta.last_row_id));
    return json({ ok: true, collaborator }, 201);
  }

  const match = path.match(/^\/api\/admin\/collaborators\/(\d+)$/);
  if (!match) throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
  if (method !== 'PUT') throw new HttpError(405, 'Método não permitido.', 'METHOD_NOT_ALLOWED');

  assertSameOrigin(request, url);
  const id = Number(match[1]);
  const existing = await getCollaborator(env, id);
  if (!existing) throw new HttpError(404, 'Colaborador não encontrado.', 'NOT_FOUND');

  const payload = parseCollaboratorPayload(await readJsonBody(request));
  const history = await env.DB.prepare(
    'SELECT DISTINCT role FROM booking_collaborators WHERE collaborator_id = ?'
  )
    .bind(id)
    .all();
  const blocked = history.results.find(({ role }) => !payload.roles.includes(role));
  if (blocked) {
    throw new HttpError(
      409,
      `${existing.name} já tem atendimentos como ${ROLE_LABELS[blocked.role]}. Para preservar o histórico, essa função não pode ser removida.`,
      'ROLE_HAS_HISTORY'
    );
  }

  await env.DB.batch([
    env.DB.prepare(
      'UPDATE collaborators SET name = ?, phone = ?, active = ?, updated_at = ? WHERE id = ?'
    ).bind(payload.name, payload.phone, payload.active, nowIso(), id),
    env.DB.prepare('DELETE FROM collaborator_roles WHERE collaborator_id = ?').bind(id),
    ...payload.roles.map((role) =>
      env.DB.prepare('INSERT INTO collaborator_roles (collaborator_id, role) VALUES (?, ?)').bind(
        id,
        role
      )
    ),
  ]);
  return json({ ok: true, collaborator: await getCollaborator(env, id) });
}

const BOOKING_SELECT = `SELECT b.*, s.price_label AS service_price_label
                          FROM bookings b
                          LEFT JOIN services s ON s.id = b.service_id`;

async function rowsToBookings(env, rows) {
  // json_each recebe a lista em um único parâmetro: o D1 aceita no máximo 100 por consulta.
  const ids = JSON.stringify(rows.map((row) => row.id));
  const [recorded, collaborators, current] = await env.DB.batch([
    env.DB.prepare(
      'SELECT * FROM booking_roles WHERE booking_id IN (SELECT value FROM json_each(?))'
    ).bind(ids),
    env.DB.prepare(
      `SELECT bc.booking_id, bc.role, bc.amount_cents, c.id, c.name, c.active
         FROM booking_collaborators bc
         JOIN collaborators c ON c.id = bc.collaborator_id
        WHERE bc.booking_id IN (SELECT value FROM json_each(?))
        ORDER BY c.id`
    ).bind(ids),
    env.DB.prepare('SELECT * FROM service_roles'),
  ]);
  const recordedByBooking = Map.groupBy(recorded.results, (row) => row.booking_id);
  const collaboratorsByBooking = Map.groupBy(collaborators.results, (row) => row.booking_id);
  const currentByService = Map.groupBy(current.results, (row) => row.service_id);

  return rows.map((row) =>
    rowToBooking(row, {
      recordedRules: rowsToRules(recordedByBooking.get(row.id)),
      currentRules: rowsToRules(currentByService.get(row.service_id)),
      collaborators: (collaboratorsByBooking.get(row.id) || []).map((item) => ({
        id: item.id,
        name: item.name,
        active: Boolean(item.active),
        role: item.role,
        amountCents: item.amount_cents,
      })),
    })
  );
}

async function getBooking(env, id) {
  const row = await env.DB.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, 'Solicitação não encontrada.', 'NOT_FOUND');
  return (await rowsToBookings(env, [row]))[0];
}

function rowToBooking(row, { recordedRules, currentRules, collaborators }) {
  let quote = null;
  if (row.quote_json) {
    try {
      quote = JSON.parse(row.quote_json);
    } catch {
      quote = null;
    }
  }

  // Até a conclusão vale a regra atual do serviço; depois, a registrada — exceto se
  // o repasse ainda estava zerado, para permitir corrigir atendimentos já concluídos.
  const concluded = row.status === 'concluido';
  const frozen = concluded && recordedRules.some((rule) => rule.commissionValue > 0);
  const rules = currentRules.length && !frozen ? currentRules : recordedRules;
  const collaboratorsByRole = Map.groupBy(collaborators, (collaborator) => collaborator.role);
  const assignments = concluded
    ? recordedRules.map((rule) => ({
        ...rule,
        collaborators: collaboratorsByRole.get(rule.role) || [],
      }))
    : computeAssignments(row.price_cents ?? 0, rules, collaboratorsByRole);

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
    servicePriceLabel: row.service_price_label,
    priceCents: row.price_cents,
    rules,
    assignments,
    quote,
    status: row.status,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function assignmentStatements(env, bookingId, assignments) {
  return [
    env.DB.prepare('DELETE FROM booking_roles WHERE booking_id = ?').bind(bookingId),
    ...assignments.flatMap(({ role, commissionType, commissionValue, collaborators }) => [
      env.DB.prepare(
        `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
         VALUES (?, ?, ?, ?)`
      ).bind(bookingId, role, commissionType, commissionValue),
      ...collaborators.map((collaborator) =>
        env.DB.prepare(
          `INSERT INTO booking_collaborators (booking_id, role, collaborator_id, amount_cents)
           VALUES (?, ?, ?, ?)`
        ).bind(bookingId, role, collaborator.id, collaborator.amountCents)
      ),
    ]),
  ];
}

async function handleAdminBookingAssignment(request, env, url, id) {
  assertSameOrigin(request, url);
  const booking = await getBooking(env, id);
  if (booking.status === 'cancelado') {
    throw new HttpError(400, 'Reabra a solicitação cancelada antes de definir responsáveis.');
  }

  const body = await readJsonBody(request);
  const priceCents = parseCents(body.priceCents, 'Valor final');
  const team = new Map(
    (await listCollaborators(env)).map((collaborator) => [collaborator.id, collaborator])
  );

  const collaboratorsByRole = new Map();
  for (const { role } of booking.rules) {
    const requested = body.collaborators && body.collaborators[role];
    const ids = [...new Set(Array.isArray(requested) ? requested.map(Number) : [])];
    if (!ids.length) {
      throw new HttpError(400, `Selecione ao menos um responsável: ${ROLE_LABELS[role]}.`);
    }
    const assigned = booking.assignments.find((assignment) => assignment.role === role);
    const collaborators = ids
      .sort((a, b) => a - b)
      .map((collaboratorId) => {
        const collaborator = team.get(collaboratorId);
        if (!collaborator || !collaborator.roles.includes(role)) {
          throw new HttpError(400, `Responsável inválido para a função ${ROLE_LABELS[role]}.`);
        }
        const alreadyAssigned =
          assigned && assigned.collaborators.some((item) => item.id === collaboratorId);
        if (!collaborator.active && !alreadyAssigned) {
          throw new HttpError(400, `O cadastro de ${collaborator.name} está inativo.`);
        }
        return collaborator;
      });
    collaboratorsByRole.set(role, collaborators);
  }

  const assignments = computeAssignments(priceCents, booking.rules, collaboratorsByRole);
  assertPayoutsFitPrice(priceCents, assignments);
  await env.DB.batch([
    ...assignmentStatements(env, id, assignments),
    env.DB.prepare('UPDATE bookings SET price_cents = ?, updated_at = ? WHERE id = ?').bind(
      priceCents,
      nowIso(),
      id
    ),
  ]);
  return json({ ok: true, booking: await getBooking(env, id) });
}

async function handleAdminBookings(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/bookings' && method === 'GET') {
    const rows = await env.DB.prepare(
      `${BOOKING_SELECT} ORDER BY b.created_at DESC, b.id DESC LIMIT 100`
    ).all();
    return json({ ok: true, bookings: await rowsToBookings(env, rows.results) });
  }

  const assignmentMatch = path.match(/^\/api\/admin\/bookings\/(\d+)\/assignment$/);
  if (assignmentMatch && method === 'PUT') {
    return await handleAdminBookingAssignment(request, env, url, Number(assignmentMatch[1]));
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

    const booking = await getBooking(env, id);
    const now = nowIso();
    const statements = [];
    let completedAt = null;
    if (status === 'concluido' && booking.status === 'concluido') {
      completedAt = booking.completedAt;
    } else if (status === 'concluido') {
      const pending =
        booking.priceCents === null ||
        !booking.assignments.length ||
        booking.assignments.some((assignment) => !assignment.collaborators.length);
      if (pending) {
        throw new HttpError(
          400,
          'Defina o valor final e os responsáveis antes de concluir a solicitação.',
          'ASSIGNMENT_REQUIRED'
        );
      }
      assertPayoutsFitPrice(booking.priceCents, booking.assignments);
      completedAt = now;
      statements.push(...assignmentStatements(env, id, booking.assignments));
    }

    statements.push(
      env.DB.prepare(
        'UPDATE bookings SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?'
      ).bind(status, completedAt, now, id)
    );
    await env.DB.batch(statements);

    return json({ ok: true, booking: await getBooking(env, id) });
  }

  throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
}

async function handleAdminFinance(request, env, url) {
  if (request.method.toUpperCase() !== 'GET') {
    throw new HttpError(405, 'Método não permitido.', 'METHOD_NOT_ALLOWED');
  }

  const { from, to } = resolveFinancePeriod(url.searchParams);
  const rows = await env.DB.prepare(
    `${BOOKING_SELECT}
      WHERE b.status = 'concluido' AND b.completed_at >= ? AND b.completed_at < ?
      ORDER BY b.completed_at, b.id`
  )
    .bind(startOfLocalDay(from), startOfLocalDay(addDays(to, 1)))
    .all();

  const totals = {
    bookingsCount: rows.results.length,
    revenueCents: 0,
    payoutsCents: 0,
    byRole: { banhista: 0, tosador: 0, motorista: 0 },
  };
  const collaborators = new Map();

  const bookings = (await rowsToBookings(env, rows.results)).map((booking) => {
    const priceCents = booking.priceCents ?? booking.estimatedPriceCents ?? 0;
    const payouts = new Map();
    for (const { role, collaborators: responsible } of booking.assignments) {
      for (const { id, name, active, amountCents } of responsible) {
        if (!collaborators.has(id)) {
          collaborators.set(id, {
            id,
            name,
            active,
            bookingsCount: 0,
            totalCents: 0,
            byRole: { banhista: 0, tosador: 0, motorista: 0 },
          });
        }
        const summary = collaborators.get(id);
        if (!payouts.has(id)) {
          payouts.set(id, { id, name, amountCents: 0 });
          summary.bookingsCount += 1;
        }
        payouts.get(id).amountCents += amountCents;
        summary.totalCents += amountCents;
        summary.byRole[role] += amountCents;
        totals.byRole[role] += amountCents;
        totals.payoutsCents += amountCents;
      }
    }
    totals.revenueCents += priceCents;
    return {
      id: booking.id,
      completedAt: booking.completedAt,
      tutorName: booking.tutorName,
      petName: booking.petName,
      serviceName: booking.serviceName,
      priceCents,
      payouts: [...payouts.values()],
    };
  });

  return json({
    ok: true,
    from,
    to,
    totals,
    collaborators: [...collaborators.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    bookings,
  });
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
      if (path.startsWith('/api/admin/collaborators')) {
        return await handleAdminCollaborators(request, env, url);
      }
      if (path === '/api/admin/finance') {
        return await handleAdminFinance(request, env, url);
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
