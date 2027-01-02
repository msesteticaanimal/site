/* ==========================================================================
   MS Estética Animal — Worker (API + assets estáticos)
   Banco: Cloudflare D1 (binding DB)
   ========================================================================== */

const SESSION_COOKIE = 'ms_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const MAX_LOGIN_ATTEMPTS_PER_IP = 10;
// Limite do WebCrypto no runtime do Cloudflare Workers: 100.000 iterações.
const PBKDF2_ITERATIONS = 100000;
const DUMMY_PASSWORD_SALT = 'AAAAAAAAAAAAAAAAAAAAAA==';
const DUMMY_PASSWORD_HASH = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_WINDOW = 1;

const ALLOWED_CATEGORIES = ['banho', 'tosa', 'higiene', 'taxi'];
const BOOKING_STATUSES = [
  'novo',
  'aguardando_confirmacao',
  'confirmado',
  'em_andamento',
  'concluido',
  'cancelado',
];
const BOOKING_STATUS_LABELS = {
  novo: 'Novo',
  aguardando_confirmacao: 'Aguardando confirmação do cliente',
  confirmado: 'Confirmado pelo cliente',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

const ROLES = ['banhista', 'tosador', 'motorista'];
const ROLE_LABELS = { banhista: 'Banhista', tosador: 'Tosador', motorista: 'Motorista' };
const COMMISSION_TYPES = ['percent', 'fixed'];

const SERVICE_SPECIES = ['cao', 'gato', 'ambos'];
const SPECIES_LABELS = { cao: 'Cão', gato: 'Gato' };
const SIZE_LABELS = { P: 'Pequeno', M: 'Médio', G: 'Grande' };
const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];
const AGENDA_OCCUPYING_STATUSES = [
  'novo',
  'aguardando_confirmacao',
  'confirmado',
  'em_andamento',
  'concluido',
];
const AGENDA_DEFAULTS = {
  slotMinutes: 60,
  minLeadMinutes: 60,
  maxAdvanceDays: 60,
  powDifficulty: 4,
};
const AGENDA_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const PHONE_VERIFICATION_TTL_MS = 30 * 60 * 1000;
const OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DEFAULT_GOOGLE_CALENDAR_ACCOUNT = 'ms.banhoetosa@gmail.com';
const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars';
const GOOGLE_REQUEST_TIMEOUT_MS = 8000;
let googleAccessTokenCache = { cacheKey: '', token: '', expiresAt: 0 };

// O Brasil não adota horário de verão desde 2019: Brasília fica fixa em UTC-3.
const LOCAL_UTC_OFFSET = '-03:00';
const LOCAL_UTC_OFFSET_MS = -3 * 60 * 60 * 1000;

const GEO_USER_AGENT = 'MSesteticaAnimal/1.0 (+https://msesteticaanimal.com.br)';

const DEFAULT_ORIGIN_ADDRESS = 'Av. Presidente Getúlio Vargas, 2779 - Bela Vista, Alvorada/RS, Brasil';
const DEFAULT_TAXI_TIERS = [
  { maxKm: 5, priceCents: 1500 },
  { maxKm: 10, priceCents: 2000 },
  { maxKm: 15, priceCents: 3000 },
];
const DEFAULT_PRICE_NOTE =
  'Valor de ida e volta por faixa de distância. Acima de 15 km, a equipe consultará o valor.';

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
  "connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com",
  "frame-src https://challenges.cloudflare.com",
  "form-action 'self' https://wa.me",
].join('; ');

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy-Report-Only': CSP_REPORT_ONLY,
};

function assetCacheControl(url) {
  const path = url.pathname.toLowerCase();
  if (path === '/admin' || path === '/admin.html') return 'no-store';
  if (path.startsWith('/css/') || path.startsWith('/js/')) {
    return url.searchParams.has('v')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400, stale-while-revalidate=3600';
  }
  if (
    path.startsWith('/img/') ||
    /\.(?:avif|webp|png|jpe?g|gif|svg|ico|woff2?)$/i.test(path)
  ) {
    return 'public, max-age=2592000, stale-while-revalidate=86400';
  }
  if (path === '/' || path === '/privacidade' || path.endsWith('.html')) {
    return 'public, max-age=0, must-revalidate';
  }
  return null;
}

async function withSecurityHeaders(response, url) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_HEADERS)) {
    headers.set(name, value);
  }
  const cacheControl = url ? assetCacheControl(url) : null;
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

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

function errorJson(message, status = 400, code = '', headers = {}) {
  return json({ ok: false, error: message, ...(code ? { code } : {}) }, status, headers);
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

function normalizeBrazilPhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('55') && (local.length === 12 || local.length === 13)) {
    local = local.slice(2);
  }
  if (local.length !== 10 && local.length !== 11) return null;

  const ddd = Number(local.slice(0, 2));
  if (!Number.isInteger(ddd) || ddd < 11 || ddd > 99) return null;
  const subscriber = local.slice(2);
  if (subscriber.length === 9) {
    if (!subscriber.startsWith('9')) return null;
  } else if (!/^[2-5]/.test(subscriber)) {
    return null;
  }
  if (!/^\d+$/.test(subscriber)) return null;

  return {
    normalized: `55${local}`,
    display:
      subscriber.length === 9
        ? `(${local.slice(0, 2)}) ${subscriber.slice(0, 5)}-${subscriber.slice(5)}`
        : `(${local.slice(0, 2)}) ${subscriber.slice(0, 4)}-${subscriber.slice(4)}`,
  };
}

function parsePhone(value, label = 'Telefone', { required = false } = {}) {
  const text = String(value ?? '').trim();
  if (!text) {
    if (required) throw new HttpError(400, `${label} é obrigatório.`);
    return null;
  }
  if (text.length > 40) throw new HttpError(400, `${label} inválido.`);
  const parsed = normalizeBrazilPhone(text);
  if (!parsed) {
    throw new HttpError(
      400,
      'Informe um telefone válido com DDD (ex.: (51) 99999-9999).',
      'INVALID_PHONE'
    );
  }
  return parsed;
}

function isValidTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function timeToMinutes(value) {
  if (!isValidTime(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function weekdayOf(dateText) {
  return new Date(`${dateText}T00:00:00Z`).getUTCDay();
}

function localDateText(ms = Date.now()) {
  return new Date(ms + LOCAL_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

function localTimeMinutes(ms = Date.now()) {
  const date = new Date(ms + LOCAL_UTC_OFFSET_MS);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function formatDateBR(dateText) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText || '')) return dateText || '';
  const [year, month, day] = dateText.split('-');
  return `${day}/${month}/${year}`;
}

function clientIp(request) {
  const cf = request.headers.get('CF-Connecting-IP');
  if (cf && cf.trim()) return cf.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded && forwarded.trim()) return forwarded.split(',')[0].trim();
  return 'local';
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
  const roles = parseRoles(
    items.map((item) => (typeof item === 'string' ? item : item && item.role))
  );
  if (roles.length !== items.length) throw new HttpError(400, 'Função repetida no serviço.');

  // A função define apenas quem executa o serviço. O Táxi Pet fica sempre com
  // 100% para o motorista e banhista/tosador têm valores informados na solicitação.
  return roles.map((role) => defaultRuleForRole(role));
}

function defaultRuleForRole(role) {
  return role === 'motorista'
    ? { role, commissionType: 'percent', commissionValue: 100 }
    : { role, commissionType: 'fixed', commissionValue: 0 };
}

function normalizeRecordedRules(rules = []) {
  return rules
    .filter((rule) => rule && ROLES.includes(rule.role))
    .map((rule) => defaultRuleForRole(rule.role));
}

function parseMoneyTextCents(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;
  if (text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

function parseCatalogPrice(priceLabel) {
  const text = String(priceLabel || '').trim();
  const match = text.match(/R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  if (!match) return { cents: null, rule: 'manual' };
  const cents = parseMoneyTextCents(match[1]);
  if (cents === null) return { cents: null, rule: 'manual' };
  return {
    cents,
    rule: /^\s*a\s+partir\s+de\b/i.test(text) ? 'minimum' : 'exact',
  };
}

function isTaxiService(service) {
  return Boolean(
    service &&
      (service.isTaxi ||
        service.categoryLabel === 'Táxi Pet' ||
        /^táxi pet$/i.test(String(service.name || '').trim()))
  );
}

function normalizeServiceSpecies(value, isTaxi = false) {
  const species = String(value || '').trim().toLowerCase();
  if (isTaxi) return 'ambos';
  return SERVICE_SPECIES.includes(species) ? species : 'cao';
}

function serviceSupportsSpecies(service, species) {
  if (!service) return false;
  if (isTaxiService(service)) return true;
  const target = String(species || '').trim().toLowerCase();
  const serviceSpecies = normalizeServiceSpecies(service.species);
  return serviceSpecies === 'ambos' || serviceSpecies === target;
}

function speciesFromPetType(petType) {
  return /^\s*gato\b/i.test(String(petType || '')) ? 'gato' : 'cao';
}

function toCentsOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number);
}

/* Calcula o preço de catálogo dos serviços da solicitação. O valor do Táxi Pet
   vem da estimativa da rota; serviços "A consultar" e "A partir de" permitem
   ajuste manual, mas nunca abaixo do mínimo do catálogo. */
function buildBookingPricing(services, quote, estimatedPriceCents) {
  const quoteCents = toCentsOrNull(quote && quote.estimatedPriceCents);
  const fallbackTaxiCents = toCentsOrNull(estimatedPriceCents);
  let hasTaxi = false;
  let taxiCents = null;
  let servicesTotalCents = 0;
  let minimumTotalCents = 0;
  let hasManual = false;
  let hasMinimum = false;

  const pricedServices = services.map((service) => {
    const taxi = isTaxiService(service);
    let priceCents = null;
    let priceRule = 'manual';
    if (taxi) {
      hasTaxi = true;
      priceCents = quoteCents ?? fallbackTaxiCents;
      if (priceCents !== null) {
        priceRule = 'exact';
        if (taxiCents === null) taxiCents = priceCents;
      } else {
        const parsed = parseCatalogPrice(service.priceLabel);
        priceCents = parsed.cents;
        priceRule = parsed.rule;
      }
    } else {
      const parsed = parseCatalogPrice(service.priceLabel);
      priceCents = parsed.cents;
      priceRule = parsed.rule;
    }

    if (priceCents === null || priceRule === 'manual') {
      hasManual = true;
    } else {
      if (priceRule === 'minimum') hasMinimum = true;
      minimumTotalCents += priceCents;
      if (!taxi) servicesTotalCents += priceCents;
    }
    return { ...service, isTaxi: taxi, priceCents, priceRule };
  });

  const outsideArea = Boolean(quote && quote.outsideArea);
  const exactOnly = !hasManual && !hasMinimum && !outsideArea;
  return {
    services: pricedServices,
    hasTaxi,
    taxiCents,
    servicesTotalCents,
    minimumTotalCents,
    catalogTotalCents: exactOnly ? minimumTotalCents : null,
    requiresManualPrice: !exactOnly,
  };
}

function pricingSummary(pricing) {
  if (!pricing) return null;
  return {
    hasTaxi: pricing.hasTaxi,
    taxiCents: pricing.taxiCents,
    taxiRequiresQuote: pricing.hasTaxi && pricing.taxiCents === null,
    servicesTotalCents: pricing.servicesTotalCents,
    minimumTotalCents: pricing.minimumTotalCents,
    catalogTotalCents: pricing.catalogTotalCents,
    requiresManualPrice: pricing.requiresManualPrice,
  };
}

function getTaxiPayoutCents(pricing, priceCents) {
  if (!pricing || !pricing.hasTaxi) return 0;
  if (pricing.taxiCents !== null) return Math.min(pricing.taxiCents, priceCents);
  // Táxi com valor "A consultar": o valor do táxi é o que excede os serviços
  // conhecidos do catálogo no valor final combinado.
  const servicesTotalCents = Math.max(0, Number(pricing.servicesTotalCents) || 0);
  const remainder = priceCents - servicesTotalCents;
  if (remainder > 0) return remainder;
  return servicesTotalCents ? 0 : priceCents;
}

function validateBookingPrice(pricing, priceCents, { discountCents = 0 } = {}) {
  if (!pricing) return;
  const priceLabel =
    discountCents > 0 ? 'O valor do serviço (antes do desconto)' : 'O valor final';
  if (!pricing.requiresManualPrice && pricing.catalogTotalCents !== null) {
    if (priceCents !== pricing.catalogTotalCents) {
      throw new HttpError(
        400,
        `${priceLabel} deve ser ${formatBRL(pricing.catalogTotalCents)}, conforme o catálogo de serviços.`,
        'CATALOG_PRICE_MISMATCH'
      );
    }
    return;
  }
  if (priceCents < pricing.minimumTotalCents) {
    throw new HttpError(
      400,
      `${priceLabel} não pode ser menor que ${formatBRL(pricing.minimumTotalCents)}, conforme o catálogo de serviços.`,
      'CATALOG_PRICE_MISMATCH'
    );
  }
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

// Em agendamentos com vários serviços, cada função usa a regra mais alta entre
// os serviços escolhidos (percentual tem preferência sobre valor fixo).
function mergeRulesByRole(rows = []) {
  const byRole = new Map();
  for (const row of rows) {
    const rule = {
      role: row.role,
      commissionType: row.commission_type,
      commissionValue: row.commission_value,
    };
    if (!ROLES.includes(rule.role)) continue;
    const current = byRole.get(rule.role);
    if (!current) {
      byRole.set(rule.role, rule);
      continue;
    }
    if (current.commissionType !== rule.commissionType) {
      if (rule.commissionType === 'percent') byRole.set(rule.role, rule);
    } else if (rule.commissionValue > current.commissionValue) {
      byRole.set(rule.role, rule);
    }
  }
  return ROLES.filter((role) => byRole.has(role)).map((role) => byRole.get(role));
}

function mergeCurrentRulesForServices(currentByService, serviceIds) {
  const rows = [];
  for (const serviceId of serviceIds) {
    for (const row of currentByService.get(serviceId) || []) rows.push(row);
  }
  return mergeRulesByRole(rows);
}

/* Divide o repasse de cada função igualmente entre os responsáveis; os centavos
   que sobram vão para os primeiros da lista. */
function computeAssignments(roleTotals, rules, collaboratorsByRole) {
  return rules.map((rule) => {
    const collaborators = collaboratorsByRole.get(rule.role) || [];
    const totalCents = roleTotals.get(rule.role) || 0;
    const share = collaborators.length ? Math.floor(totalCents / collaborators.length) : 0;
    const remainder = collaborators.length ? totalCents % collaborators.length : 0;
    return {
      ...rule,
      commissionType: rule.role === 'motorista' ? 'percent' : 'fixed',
      commissionValue: rule.role === 'motorista' ? 100 : totalCents,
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
   Agenda online: configurações, disponibilidade e anti-bot
   -------------------------------------------------------------------------- */

function clampIntSetting(raw, fallback, min, max) {
  const number = Number(raw);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

async function getAgendaGeneralSettings(env) {
  const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'agenda_%'").all();
  const map = {};
  for (const row of rows.results || []) map[row.key] = row.value;
  return {
    slotMinutes: clampIntSetting(map.agenda_slot_minutes, AGENDA_DEFAULTS.slotMinutes, 15, 240),
    minLeadMinutes: clampIntSetting(
      map.agenda_min_lead_minutes,
      AGENDA_DEFAULTS.minLeadMinutes,
      0,
      10080
    ),
    maxAdvanceDays: clampIntSetting(
      map.agenda_max_advance_days,
      AGENDA_DEFAULTS.maxAdvanceDays,
      1,
      365
    ),
    powDifficulty: clampIntSetting(
      map.agenda_pow_difficulty,
      AGENDA_DEFAULTS.powDifficulty,
      2,
      6
    ),
  };
}

async function getScheduleHours(env) {
  const rows = await env.DB.prepare('SELECT * FROM schedule_hours ORDER BY weekday ASC').all();
  return (rows.results || []).map((row) => ({
    weekday: row.weekday,
    weekdayName: WEEKDAY_NAMES[row.weekday] || '',
    isOpen: Boolean(row.is_open),
    openTime: row.open_time,
    closeTime: row.close_time,
    breakStart: row.break_start || '',
    breakEnd: row.break_end || '',
    capacity: row.capacity,
  }));
}

/* --------------------------------------------------------------------------
   Feriados (nacionais, estaduais do RS e municipais de Alvorada/RS)
   -------------------------------------------------------------------------- */

const HOLIDAY_SCOPE_LABELS = {
  nacional: { scopeLabel: 'Nacional', originLabel: 'Feriado nacional' },
  estadual: { scopeLabel: 'Estadual (RS)', originLabel: 'Feriado estadual (RS)' },
  municipal: {
    scopeLabel: 'Municipal (Alvorada/RS)',
    originLabel: 'Feriado municipal (Alvorada/RS)',
  },
};

const FIXED_HOLIDAYS = [
  { monthDay: '01-01', name: 'Confraternização Universal', scope: 'nacional' },
  { monthDay: '04-21', name: 'Tiradentes', scope: 'nacional' },
  { monthDay: '05-01', name: 'Dia do Trabalho', scope: 'nacional' },
  { monthDay: '09-07', name: 'Independência do Brasil', scope: 'nacional' },
  { monthDay: '10-12', name: 'Nossa Senhora Aparecida', scope: 'nacional' },
  { monthDay: '11-02', name: 'Finados', scope: 'nacional' },
  { monthDay: '11-15', name: 'Proclamação da República', scope: 'nacional' },
  {
    monthDay: '11-20',
    name: 'Dia Nacional de Zumbi e da Consciência Negra',
    scope: 'nacional',
  },
  { monthDay: '12-25', name: 'Natal', scope: 'nacional' },
  {
    monthDay: '09-20',
    name: 'Revolução Farroupilha (Data Magna do RS)',
    scope: 'estadual',
  },
  {
    monthDay: '09-17',
    name: 'Aniversário de Alvorada',
    scope: 'municipal',
  },
];

const holidayYearCache = new Map();

// Cálculo da Páscoa gregoriana (algoritmo de Meeus/Jones/Butcher).
function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function makeHoliday(date, name, scope) {
  const labels = HOLIDAY_SCOPE_LABELS[scope] || HOLIDAY_SCOPE_LABELS.nacional;
  return {
    date,
    name,
    scope,
    scopeLabel: labels.scopeLabel,
    originLabel: labels.originLabel,
    reason: `${labels.originLabel}: ${name}`,
  };
}

function addHolidayToMap(map, date, name, scope) {
  const existing = map.get(date);
  if (existing) {
    if (!existing.name.includes(name)) {
      existing.name = `${existing.name} / ${name}`;
      existing.reason = `${existing.originLabel}: ${existing.name}`;
    }
    return;
  }
  map.set(date, makeHoliday(date, name, scope));
}

function getHolidaysForYear(year) {
  const numericYear = Number(year);
  if (!Number.isInteger(numericYear) || numericYear < 1900 || numericYear > 9999) {
    return new Map();
  }
  if (holidayYearCache.has(numericYear)) return holidayYearCache.get(numericYear);
  const map = new Map();
  for (const holiday of FIXED_HOLIDAYS) {
    addHolidayToMap(map, `${numericYear}-${holiday.monthDay}`, holiday.name, holiday.scope);
  }
  // Sexta-feira Santa é o segundo dia antes da Páscoa (feriado nacional móvel).
  // Carnaval e Corpus Christi são pontos facultativos e não bloqueiam a agenda.
  addHolidayToMap(
    map,
    addDays(easterSunday(numericYear), -2),
    'Sexta-feira Santa (Paixão de Cristo)',
    'nacional'
  );
  holidayYearCache.set(numericYear, map);
  return map;
}

function holidayForDate(dateText) {
  if (!isValidDate(dateText)) return null;
  const year = Number(dateText.slice(0, 4));
  return getHolidaysForYear(year).get(dateText) || null;
}

async function getManualBlockedDates(env) {
  const rows = await env.DB.prepare(
    'SELECT date, reason, created_at FROM schedule_blocked_dates ORDER BY date ASC'
  ).all();
  return (rows.results || []).map((row) => ({
    date: row.date,
    reason: row.reason || '',
    createdAt: row.created_at,
    origin: 'manual',
    originLabel: 'Bloqueio manual',
    holidayName: '',
    holidayScope: '',
    holidayScopeLabel: '',
  }));
}

async function getHolidayExceptions(env) {
  const rows = await env.DB.prepare('SELECT date FROM schedule_holiday_exceptions').all();
  return new Set((rows.results || []).map((row) => row.date));
}

async function getHolidayBlocks(env) {
  const today = localDateText();
  const [manualRows, exceptions] = await Promise.all([
    env.DB.prepare('SELECT date FROM schedule_blocked_dates').all(),
    getHolidayExceptions(env),
  ]);
  const manualDates = new Set((manualRows.results || []).map((row) => row.date));
  const lastDate = addDays(today, 366);
  const startYear = Number(today.slice(0, 4));
  const endYear = Number(lastDate.slice(0, 4));
  const blocks = [];
  for (let year = startYear; year <= endYear; year += 1) {
    for (const holiday of getHolidaysForYear(year).values()) {
      if (holiday.date < today || holiday.date > lastDate) continue;
      if (manualDates.has(holiday.date) || exceptions.has(holiday.date)) continue;
      blocks.push({
        date: holiday.date,
        reason: holiday.reason,
        createdAt: null,
        origin: 'feriado',
        originLabel: holiday.originLabel,
        holidayName: holiday.name,
        holidayScope: holiday.scope,
        holidayScopeLabel: holiday.scopeLabel,
      });
    }
  }
  blocks.sort((a, b) => a.date.localeCompare(b.date));
  return blocks;
}

function slotTimesForDay(hours, slotMinutes) {
  if (!hours || !hours.isOpen) return [];
  const open = timeToMinutes(hours.openTime);
  const close = timeToMinutes(hours.closeTime);
  if (open === null || close === null || close <= open) return [];

  const breakStart =
    hours.breakStart && isValidTime(hours.breakStart) ? timeToMinutes(hours.breakStart) : null;
  const breakEnd =
    hours.breakEnd && isValidTime(hours.breakEnd) ? timeToMinutes(hours.breakEnd) : null;
  const hasBreak = breakStart !== null && breakEnd !== null && breakEnd > breakStart;

  const slots = [];
  for (let start = open; start + slotMinutes <= close; start += slotMinutes) {
    const end = start + slotMinutes;
    if (hasBreak && start < breakEnd && end > breakStart) continue;
    slots.push({ time: minutesToTime(start), endTime: minutesToTime(end), startMinutes: start });
  }
  return slots;
}

async function loadAgendaDayContext(env, fromDate, toDate) {
  const [settings, hours, blockedRows, exceptionRows, countRows] = await Promise.all([
    getAgendaGeneralSettings(env),
    getScheduleHours(env),
    env.DB.prepare('SELECT date, reason FROM schedule_blocked_dates').all(),
    env.DB.prepare('SELECT date FROM schedule_holiday_exceptions').all(),
    env.DB.prepare(
      `SELECT booking_date, booking_time, COUNT(*) AS occupied
         FROM bookings
        WHERE booking_date >= ? AND booking_date <= ?
          AND status IN ('novo', 'aguardando_confirmacao', 'confirmado', 'em_andamento', 'concluido')
        GROUP BY booking_date, booking_time`
    )
      .bind(fromDate, toDate)
      .all(),
  ]);

  const blockedByDate = new Map();
  for (const row of blockedRows.results || []) blockedByDate.set(row.date, row.reason || '');
  const holidayExceptions = new Set(
    (exceptionRows.results || []).map((row) => row.date)
  );

  const countsByDate = new Map();
  for (const row of countRows.results || []) {
    if (!countsByDate.has(row.booking_date)) countsByDate.set(row.booking_date, new Map());
    countsByDate.get(row.booking_date).set(row.booking_time, row.occupied);
  }

  return {
    settings,
    hours,
    blockedByDate,
    holidayExceptions,
    countsByDate,
    today: localDateText(),
  };
}

function buildDayAvailability(dateText, ctx) {
  const weekday = weekdayOf(dateText);
  const result = {
    date: dateText,
    weekday,
    weekdayName: WEEKDAY_NAMES[weekday] || '',
    isOpen: false,
    reason: '',
    blockedReason: '',
    blockedOrigin: '',
    holidayName: '',
    holidayScope: '',
    holidayScopeLabel: '',
    hours: null,
    capacity: 0,
    slotMinutes: ctx.settings.slotMinutes,
    slots: [],
  };

  const { today, settings } = ctx;
  if (dateText < today) {
    result.reason = 'past';
    return result;
  }
  if (dateText > addDays(today, settings.maxAdvanceDays)) {
    result.reason = 'beyond';
    return result;
  }
  if (ctx.blockedByDate.has(dateText)) {
    result.reason = 'blocked';
    result.blockedReason = ctx.blockedByDate.get(dateText) || '';
    result.blockedOrigin = 'manual';
    return result;
  }
  const holiday = holidayForDate(dateText);
  if (holiday && !(ctx.holidayExceptions && ctx.holidayExceptions.has(dateText))) {
    result.reason = 'blocked';
    result.blockedReason = holiday.reason;
    result.blockedOrigin = 'feriado';
    result.holidayName = holiday.name;
    result.holidayScope = holiday.scope;
    result.holidayScopeLabel = holiday.scopeLabel;
    return result;
  }

  const hours = ctx.hours.find((item) => item.weekday === weekday);
  if (!hours || !hours.isOpen) {
    result.reason = 'closed';
    return result;
  }

  result.isOpen = true;
  result.capacity = hours.capacity;
  result.hours = {
    openTime: hours.openTime,
    closeTime: hours.closeTime,
    breakStart: hours.breakStart,
    breakEnd: hours.breakEnd,
  };

  const occupied = ctx.countsByDate.get(dateText) || new Map();
  const nowMinutes = localTimeMinutes();
  const isToday = dateText === today;

  for (const slot of slotTimesForDay(hours, settings.slotMinutes)) {
    if (isToday && slot.startMinutes < nowMinutes + settings.minLeadMinutes) continue;
    const used = occupied.get(slot.time) || 0;
    const remaining = Math.max(0, hours.capacity - used);
    if (remaining <= 0) continue;
    result.slots.push({ time: slot.time, endTime: slot.endTime, remaining });
  }

  if (!result.slots.length) result.reason = 'full';
  return result;
}

async function getDayAvailability(env, dateText) {
  const ctx = await loadAgendaDayContext(env, dateText, dateText);
  return buildDayAvailability(dateText, ctx);
}

async function consumeRateLimit(env, rawKey, max, windowMs) {
  const key = await sha256Hex(rawKey);
  const now = Date.now();
  const row = await env.DB.prepare(
    'SELECT count, window_start FROM agenda_rate_limits WHERE key = ?'
  )
    .bind(key)
    .first();

  if (!row || now - row.window_start >= windowMs) {
    await env.DB.prepare(
      `INSERT INTO agenda_rate_limits (key, count, window_start) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`
    )
      .bind(key, now)
      .run();
    return { allowed: true };
  }
  if (row.count >= max) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000)),
    };
  }
  await env.DB.prepare('UPDATE agenda_rate_limits SET count = count + 1 WHERE key = ?')
    .bind(key)
    .run();
  return { allowed: true };
}

async function enforceRateLimit(env, rawKey, max, windowMs, message) {
  const result = await consumeRateLimit(env, rawKey, max, windowMs);
  if (result.allowed) return;
  const error = new HttpError(429, message, 'RATE_LIMITED');
  error.retryAfterSeconds = result.retryAfterSeconds;
  throw error;
}

async function createAgendaChallenge(env) {
  const settings = await getAgendaGeneralSettings(env);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM agenda_challenges WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM agenda_rate_limits WHERE window_start <= ?').bind(
      now - 24 * 60 * 60 * 1000
    ),
  ]);

  const id = randomBase64Url(18);
  const difficulty = settings.powDifficulty;
  const expiresAt = now + AGENDA_CHALLENGE_TTL_MS;
  await env.DB.prepare(
    'INSERT INTO agenda_challenges (id, difficulty, expires_at) VALUES (?, ?, ?)'
  )
    .bind(id, difficulty, expiresAt)
    .run();
  return { id, difficulty, expiresAt };
}

async function verifyAgendaChallenge(env, challengeId, challengeAnswer) {
  const id = String(challengeId ?? '').trim();
  const answer = String(challengeAnswer ?? '').trim();
  if (!id || id.length > 100 || !/^\d{1,12}$/.test(answer)) {
    throw new HttpError(
      400,
      'Verificação de segurança inválida. Recarregue a página e tente novamente.',
      'CHALLENGE_INVALID'
    );
  }

  const row = await env.DB.prepare(
    'SELECT difficulty, expires_at FROM agenda_challenges WHERE id = ?'
  )
    .bind(id)
    .first();
  if (!row || row.expires_at <= Date.now()) {
    throw new HttpError(
      400,
      'A verificação de segurança expirou. Tente novamente.',
      'CHALLENGE_EXPIRED'
    );
  }

  const deleted = await env.DB.prepare('DELETE FROM agenda_challenges WHERE id = ?')
    .bind(id)
    .run();
  if (!deleted.meta || !deleted.meta.changes) {
    throw new HttpError(
      400,
      'Verificação de segurança inválida. Recarregue a página e tente novamente.',
      'CHALLENGE_INVALID'
    );
  }

  const digest = await sha256Hex(`${id}:${answer}`);
  if (!digest.startsWith('0'.repeat(row.difficulty))) {
    throw new HttpError(
      400,
      'Verificação de segurança inválida. Recarregue a página e tente novamente.',
      'CHALLENGE_INVALID'
    );
  }
}

function isTurnstileEnabled(env) {
  const flag = String(env.TURNSTILE_ENABLED || '').trim().toLowerCase();
  return Boolean(
    (flag === 'true' || flag === '1') && env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY
  );
}

async function verifyTurnstile(env, request, token) {
  if (!isTurnstileEnabled(env)) return;
  const value = typeof token === 'string' ? token.trim() : '';
  if (!value) {
    throw new HttpError(
      400,
      'Confirme a verificação de segurança antes de enviar.',
      'SECURITY_CHECK_FAILED'
    );
  }

  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: value,
  });
  const ip = clientIp(request);
  if (ip && ip !== 'local') form.set('remoteip', ip);

  let data;
  try {
    data = await fetchJsonWithTimeout(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
  } catch (error) {
    console.error('Falha ao verificar Turnstile:', error);
    throw new HttpError(
      502,
      'Não foi possível confirmar a verificação de segurança agora. Tente novamente.',
      'SECURITY_UPSTREAM'
    );
  }
  if (!data || data.success !== true) {
    throw new HttpError(
      400,
      'Não foi possível confirmar a verificação de segurança. Recarregue a página e tente novamente.',
      'SECURITY_CHECK_FAILED'
    );
  }
}

/* --------------------------------------------------------------------------
   Verificação de posse do telefone (OTP)
   -------------------------------------------------------------------------- */

function maskPhoneForPublic(phone) {
  const local = phone.normalized.slice(2);
  return `(${local.slice(0, 2)}) *****-**${local.slice(-2)}`;
}

function maskNameForPublic(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => (part.length > 1 ? `${part[0]}***` : '*'))
    .join(' ');
}

function maskAddressForPublic(address) {
  return String(address || '').trim()
    ? 'Endereço cadastrado — confirme o telefone para visualizar'
    : '';
}

async function loadClientPets(env, clientId) {
  const pets = await env.DB.prepare(
    `SELECT id, name, species, size, breed, notes
       FROM pets
      WHERE client_id = ?
      ORDER BY updated_at DESC, id DESC
      LIMIT 12`
  )
    .bind(clientId)
    .all();

  return (pets.results || []).map((pet) => ({
    id: pet.id,
    name: pet.name,
    species: pet.species,
    size: pet.size,
    breed: pet.breed || '',
    notes: pet.notes || '',
  }));
}

async function sendPhoneOtp(env, phone, code) {
  const message = `MS Estética Animal: seu código de verificação é ${code}. Válido por 10 minutos. Não compartilhe este código.`;

  if (env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    await fetchJsonWithTimeout(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: phone.normalized,
          type: 'text',
          text: { preview_url: false, body: message },
        }),
      }
    );
    return 'whatsapp';
  }

  if (
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    (env.TWILIO_FROM_NUMBER || env.TWILIO_MESSAGING_SERVICE_SID)
  ) {
    const form = new URLSearchParams({
      To: `+${phone.normalized}`,
      Body: message,
    });
    if (env.TWILIO_FROM_NUMBER) form.set('From', env.TWILIO_FROM_NUMBER);
    if (env.TWILIO_MESSAGING_SERVICE_SID) {
      form.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
    }
    const credentials = bytesToBase64(
      new TextEncoder().encode(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)
    );
    await fetchJsonWithTimeout(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      }
    );
    return String(env.TWILIO_FROM_NUMBER || '').startsWith('whatsapp:') ? 'whatsapp' : 'sms';
  }

  if (env.OTP_WEBHOOK_URL) {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (env.OTP_WEBHOOK_TOKEN) headers.Authorization = `Bearer ${env.OTP_WEBHOOK_TOKEN}`;
    const channel = String(env.OTP_CHANNEL || 'whatsapp').toLowerCase() === 'sms' ? 'sms' : 'whatsapp';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(env.OTP_WEBHOOK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          phone: `+${phone.normalized}`,
          phoneNormalized: phone.normalized,
          code,
          message,
          channel,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } finally {
      clearTimeout(timer);
    }
    return channel;
  }

  throw new HttpError(
    503,
    'A verificação por código está indisponível no momento. Você pode continuar preenchendo os dados manualmente; o cadastro existente não será alterado.',
    'OTP_UNAVAILABLE'
  );
}

async function validatePhoneVerificationToken(env, phoneNormalized, rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 20 || token.length > 200) return false;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'SELECT phone_normalized, expires_at FROM phone_verifications WHERE token_hash = ?'
  )
    .bind(tokenHash)
    .first();
  if (!row || row.phone_normalized !== phoneNormalized) return false;
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare('DELETE FROM phone_verifications WHERE token_hash = ?')
      .bind(tokenHash)
      .run();
    return false;
  }
  return true;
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
    species: normalizeServiceSpecies(row.species, Boolean(row.is_taxi)),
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
    service.roles = rowsToRules(roleRows).map(({ role }) => defaultRuleForRole(role));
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

  const rawSpecies = String(body.species || '').trim().toLowerCase();
  if (!isTaxi && rawSpecies && !SERVICE_SPECIES.includes(rawSpecies)) {
    throw new HttpError(400, 'Espécie atendida inválida. Escolha cães, gatos ou ambos.');
  }
  const species = normalizeServiceSpecies(rawSpecies, isTaxi);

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
    species,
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

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(text) {
  const clean = String(text || '')
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '');
  if (!clean) return null;
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

function generateTotpSecret() {
  return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

function buildTotpUri(secret, email) {
  const issuer = 'MS Estética Animal';
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(
    secret
  )}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD_SECONDS}`;
}

async function computeTotpCode(secret, step) {
  const keyBytes = base32Decode(secret);
  if (!keyBytes || !keyBytes.length) return '';
  const counter = new ArrayBuffer(8);
  const view = new DataView(counter);
  view.setUint32(0, Math.floor(step / 0x100000000));
  view.setUint32(4, step >>> 0);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const offset = signature[signature.length - 1] & 0x0f;
  const binary =
    ((signature[offset] & 0x7f) << 24) |
    (signature[offset + 1] << 16) |
    (signature[offset + 2] << 8) |
    signature[offset + 3];
  return String((binary >>> 0) % 1000000).padStart(6, '0');
}

async function verifyTotpCode(secret, rawCode, lastUsedStep = 0, nowMs = Date.now()) {
  const code = String(rawCode ?? '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(code) || !secret) return { valid: false, step: 0 };
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  for (let delta = -TOTP_WINDOW; delta <= TOTP_WINDOW; delta += 1) {
    const step = currentStep + delta;
    if (step <= 0 || step <= lastUsedStep) continue;
    const expected = await computeTotpCode(secret, step);
    if (expected && safeEqual(expected, code)) return { valid: true, step };
  }
  return { valid: false, step: 0 };
}

async function createAdminSessionCookie(env, request, url, admin, ip) {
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
  return sessionCookie(token, url);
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

function loginAttemptBlocked(attempt, maxAttempts) {
  return Boolean(
    attempt &&
      attempt.attempts >= maxAttempts &&
      Date.now() - attempt.window_start < LOGIN_WINDOW_MS
  );
}

async function recordLoginFailures(env, keys) {
  await Promise.all(keys.map((key) => recordLoginFailure(env, key)));
}

async function clearLoginFailures(env, keys) {
  await Promise.all(
    keys.map((key) => env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run())
  );
}

/* --------------------------------------------------------------------------
   Configurações e cálculo do Táxi Pet (OpenStreetMap + OSRM)
   -------------------------------------------------------------------------- */

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function defaultTaxiTiers() {
  return DEFAULT_TAXI_TIERS.map((tier) => ({ ...tier }));
}

function normalizeTaxiTiers(value) {
  if (!Array.isArray(value) || !value.length || value.length > 10) return null;
  const tiers = [];
  let previousMax = 0;
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const maxKm = Number(item.maxKm ?? item.max_km);
    const priceCents = Number(item.priceCents ?? item.price_cents);
    if (!Number.isFinite(maxKm) || maxKm <= previousMax || maxKm > 1000) return null;
    if (!Number.isInteger(priceCents) || priceCents < 0 || priceCents > 100000000) return null;
    tiers.push({ maxKm: round2(maxKm), priceCents });
    previousMax = maxKm;
  }
  return tiers;
}

async function getTaxiSettings(env) {
  const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'taxi_%'").all();
  const map = {};
  for (const row of rows.results || []) map[row.key] = row.value;

  let tiers = defaultTaxiTiers();
  if (map.taxi_tiers !== undefined) {
    try {
      const parsed = normalizeTaxiTiers(JSON.parse(map.taxi_tiers));
      if (parsed) tiers = parsed;
    } catch {
      tiers = defaultTaxiTiers();
    }
  }

  return {
    originAddress: map.taxi_origin_address || DEFAULT_ORIGIN_ADDRESS,
    originLat: toNumberOrNull(map.taxi_origin_lat),
    originLng: toNumberOrNull(map.taxi_origin_lng),
    originResolved: map.taxi_origin_resolved || '',
    tiers,
    maxDistanceKm: tiers[tiers.length - 1].maxKm,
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

const GEO_BR_UFS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

function normalizeGeocodeInput(raw) {
  let text = String(raw || '')
    .replace(/[\u00a0\s]+/g, ' ')
    .replace(/\s*[,;]\s*/g, ', ')
    .trim();

  // Separa rótulos e complementos digitados no meio da frase:
  // "Rua X, 282 apto 402 bairro Bela Vista cidade Alvorada RS".
  text = text.replace(
    /([^\s,;])\s+(?=(?:apto|apt|apartamento|bloco|torre|bairro|cidade|munic[ií]pio|estado|uf|cep|condom[ií]nio|edif[ií]cio|conjunto|quadra|complemento|ponto de refer[eê]ncia|refer[eê]ncia)\b\.?)/gi,
    '$1, '
  );
  text = text.replace(
    /(\d+[A-Za-z]?)\s+(?=(?:casa|fundos|sala|loja|sobrado|cobertura|andar)\b)/gi,
    '$1, '
  );
  return text.replace(/\s+/g, ' ').trim();
}

function isGeocodeComplement(segment) {
  return /^(?:apto|apt|apartamento|bloco|bl\.?|torre|tr\.?|casa|fundos|sala|conjunto|conj\.?|loja|sobrado|cobertura|andar|quadra|qd\.?|lote|lt\.?|condom[ií]nio|cond\.?|edif[ií]cio|ed\.?|complemento|ponto de refer[eê]ncia|refer[eê]ncia)\b/i.test(
    segment
  );
}

function isCepSegment(segment) {
  return /^(?:cep\b\s*[:\-]?\s*)?\d{5}-?\d{3}$/i.test(segment);
}

function splitCityAndState(value) {
  const text = String(value || '')
    .trim()
    .replace(/[.,;]+$/g, '');
  if (!text) return { city: '', state: '' };
  if (text.length === 2 && GEO_BR_UFS.has(text.toUpperCase())) {
    return { city: '', state: text.toUpperCase() };
  }
  const match = text.match(/^(.*?)(?:\s*[\/-]\s*|\s+)([A-Za-z]{2})$/);
  if (match && GEO_BR_UFS.has(match[2].toUpperCase())) {
    return {
      city: match[1].trim().replace(/[\/,;-]+$/g, ''),
      state: match[2].toUpperCase(),
    };
  }
  return { city: text, state: '' };
}

function buildGeocodeCandidates(rawAddress) {
  const normalized = normalizeGeocodeInput(rawAddress);
  const segments = normalized
    .split(',')
    .map((segment) => segment.replace(/[.;]+$/g, '').trim())
    .filter(Boolean);

  const tokens = [];
  for (const segment of segments) {
    if (isCepSegment(segment) || isGeocodeComplement(segment)) continue;

    let match;
    if ((match = segment.match(/^bairro\b\s*[:\-]?\s*(.+)$/i))) {
      const value = match[1].trim();
      if (value) tokens.push({ text: value, kind: 'neighborhood' });
      continue;
    }
    if ((match = segment.match(/^(?:cidade|munic[ií]pio)\b\s*[:\-]?\s*(.+)$/i))) {
      const parsed = splitCityAndState(match[1]);
      if (parsed.city) tokens.push({ text: parsed.city, kind: 'city' });
      if (parsed.state) tokens.push({ text: parsed.state, kind: 'state' });
      continue;
    }
    if ((match = segment.match(/^(?:estado|uf)\b\s*[:\-]?\s*(.+)$/i))) {
      const parsed = splitCityAndState(match[1]);
      tokens.push({ text: parsed.state || parsed.city || match[1].trim(), kind: 'state' });
      continue;
    }

    // "nº 282" / "número 282" viram apenas "282".
    const cleaned = segment.replace(/^(?:n[ºo°]\.?|n[uú]mero|num\.?)\s*/i, '').trim();
    tokens.push({ text: cleaned || segment, kind: 'street' });
  }

  const candidates = [];
  const addCandidate = (value) => {
    const clean = String(value || '')
      .replace(/\s+/g, ' ')
      .slice(0, 250)
      .trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  if (tokens.length === 0) {
    addCandidate(normalized);
    return { normalized, candidates };
  }

  const baseCandidate = tokens.map((token) => token.text).join(', ');
  addCandidate(baseCandidate);

  // A partir daqui, monta variações mais simples para quando o bairro/complemento
  // informado não existe no OpenStreetMap ou o número não é encontrado.
  const analysis = tokens.map((token) => ({ ...token }));
  const isCountry = (text) =>
    /^(?:brasil|brazil)$/i.test(
      String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
    );
  while (analysis.length && isCountry(analysis[analysis.length - 1].text)) {
    analysis.pop();
  }

  const last = analysis[analysis.length - 1];
  if (last && last.kind === 'street') {
    if (/^[A-Za-z]{2}$/.test(last.text) && GEO_BR_UFS.has(last.text.toUpperCase())) {
      last.text = last.text.toUpperCase();
      last.kind = 'state';
    } else {
      const parsed = splitCityAndState(last.text);
      if (parsed.state && parsed.city) {
        last.text = parsed.city;
        last.kind = 'city';
        analysis.push({ text: parsed.state, kind: 'state' });
      }
    }
  }

  const streetLike = (text) =>
    /^(?:rua|r\.|av\.?|avenida|travessa|alameda|rodovia|estrada|pra[cç]a)\b/i.test(text);

  if (!analysis.some((token) => token.kind === 'city')) {
    for (let index = analysis.length - 1; index >= 0; index -= 1) {
      if (analysis[index].kind !== 'street') continue;
      const text = analysis[index].text;
      if (index >= 1 && !/^\d/.test(text) && !streetLike(text)) {
        analysis[index].kind = 'city';
      }
      break;
    }
  }

  if (!analysis.some((token) => token.kind === 'neighborhood')) {
    const cityIndex = analysis.findIndex((token) => token.kind === 'city');
    if (cityIndex > 1) {
      const index = cityIndex - 1;
      const token = analysis[index];
      const hasStreetBefore = analysis
        .slice(0, index)
        .some((item) => item.kind === 'street');
      if (
        token.kind === 'street' &&
        hasStreetBefore &&
        !/\d/.test(token.text) &&
        !streetLike(token.text)
      ) {
        token.kind = 'neighborhood';
      }
    }
  }

  const streetParts = analysis
    .filter((token) => token.kind === 'street')
    .map((token) => token.text);
  const neighborhood = analysis.find((token) => token.kind === 'neighborhood')?.text || '';
  const city = analysis.find((token) => token.kind === 'city')?.text || '';
  const state = analysis.find((token) => token.kind === 'state')?.text || '';
  const location = [city, state].filter(Boolean);
  const country = /\bbrasil\b/i.test(normalized) ? [] : ['Brasil'];

  if (streetParts.length && location.length) {
    if (neighborhood) {
      addCandidate([...streetParts, ...location, ...country].join(', '));
    }

    const streetWithoutNumber = streetParts.filter(
      (part) => !/^\d+[A-Za-z]?$/.test(part)
    );
    if (streetWithoutNumber.length && streetWithoutNumber.length !== streetParts.length) {
      addCandidate([...streetWithoutNumber, ...location, ...country].join(', '));
    }
  }

  return { normalized, candidates };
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

  const { candidates } = buildGeocodeCandidates(queryText);

  for (const candidate of candidates) {
    const params = new URLSearchParams({
      q: candidate,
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

    if (!Array.isArray(results) || results.length === 0) continue;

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

  throw new HttpError(
    400,
    'Endereço não encontrado. Verifique rua, número, bairro e cidade.',
    'ADDRESS_NOT_FOUND'
  );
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
  // O valor da tabela já cobre a ida e volta; a faixa é definida pela distância
  // real da rota de ida entre a loja e o endereço do cliente, sem multiplicar
  // a distância por 2.
  const maxDistanceKm = settings.tiers[settings.tiers.length - 1].maxKm;
  const matchedTier = settings.tiers.find((tier) => oneWayKm <= tier.maxKm) || null;
  const estimatedPriceCents = matchedTier ? matchedTier.priceCents : null;
  const requiresConsult = estimatedPriceCents === null;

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
    distanceKm: oneWayKm,
    billedDistanceKm: oneWayKm,
    durationMin: Math.round(route.durationS / 60),
    roundTrip: false,
    tiers: settings.tiers,
    tierMaxKm: matchedTier ? matchedTier.maxKm : null,
    computedPriceCents: estimatedPriceCents,
    estimatedPriceCents,
    requiresConsult,
    outsideArea: requiresConsult,
    maxDistanceKm,
    priceNote: settings.priceNote,
  };
}

/* --------------------------------------------------------------------------
   Handlers públicos
   -------------------------------------------------------------------------- */

async function handlePublicServices(request, env, url) {
  await enforceRateLimit(
    env,
    `public:services:${clientIp(request)}`,
    120,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas ao catálogo. Aguarde alguns minutos e tente novamente.'
  );
  const rows = await env.DB.prepare(
    'SELECT * FROM services WHERE active = 1 ORDER BY sort_order ASC, id ASC'
  ).all();
  const requestedSpecies = String((url && url.searchParams.get('species')) || '')
    .trim()
    .toLowerCase();
  const speciesFilter = SPECIES_LABELS[requestedSpecies] ? requestedSpecies : '';
  const services = (rows.results || [])
    .map((row) => rowToService(row, false))
    .filter((service) => !speciesFilter || serviceSupportsSpecies(service, speciesFilter));

  return json({ ok: true, services }, 200, {
    'Cache-Control': 'public, max-age=30',
  });
}

async function handleTaxiQuote(request, env) {
  await enforceRateLimit(
    env,
    `agenda:taxi-quote:${clientIp(request)}`,
    30,
    15 * 60 * 1000,
    'Muitas consultas de endereço. Aguarde alguns minutos e tente novamente.'
  );
  const body = await readJsonBody(request);
  const address = cleanText(body.address, 'Endereço', { required: true, min: 5, max: 250 });
  const quote = await computeTaxiQuote(env, address);
  return json({ ok: true, quote });
}

async function handleCepLookup(request, env, url) {
  assertSameOrigin(request, url);
  await enforceRateLimit(
    env,
    `agenda:cep:${clientIp(request)}`,
    60,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas de CEP. Aguarde alguns minutos e tente novamente.'
  );
  const cep = String(url.searchParams.get('cep') || '').replace(/\D/g, '');
  if (cep.length !== 8) {
    throw new HttpError(400, 'Informe um CEP válido com 8 dígitos.', 'INVALID_CEP');
  }

  let data;
  try {
    data = await fetchJsonWithTimeout(
      `https://viacep.com.br/ws/${cep}/json/`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': GEO_USER_AGENT,
        },
      },
      8000
    );
  } catch (error) {
    console.error('Falha ao consultar ViaCEP:', error);
    throw new HttpError(
      502,
      'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.',
      'CEP_UPSTREAM'
    );
  }

  if (!data || data.erro) {
    throw new HttpError(
      404,
      'CEP não encontrado. Confira os números e tente novamente.',
      'CEP_NOT_FOUND'
    );
  }

  const street = String(data.logradouro || '').trim().slice(0, 150);
  const neighborhood = String(data.bairro || '').trim().slice(0, 100);
  const city = String(data.localidade || '').trim().slice(0, 100);
  const state = String(data.uf || '').trim().toUpperCase().slice(0, 2);
  if (!city || !state) {
    throw new HttpError(
      502,
      'Resposta inválida do serviço de CEP. Preencha o endereço manualmente.',
      'CEP_INVALID'
    );
  }

  return json({
    ok: true,
    address: {
      cep: `${cep.slice(0, 5)}-${cep.slice(5)}`,
      street,
      neighborhood,
      city,
      state,
    },
  });
}

async function handleAgendaConfig(request, env) {
  await enforceRateLimit(
    env,
    `agenda:read:config:${clientIp(request)}`,
    60,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas à agenda. Aguarde alguns minutos e tente novamente.'
  );
  const [settings, hours] = await Promise.all([
    getAgendaGeneralSettings(env),
    getScheduleHours(env),
  ]);
  return json({
    ok: true,
    today: localDateText(),
    timezone: 'America/Sao_Paulo',
    slotMinutes: settings.slotMinutes,
    minLeadMinutes: settings.minLeadMinutes,
    maxAdvanceDays: settings.maxAdvanceDays,
    turnstileSiteKey: isTurnstileEnabled(env) ? env.TURNSTILE_SITE_KEY : '',
    schedule: hours.map((hoursRow) => ({
      weekday: hoursRow.weekday,
      weekdayName: hoursRow.weekdayName,
      isOpen: hoursRow.isOpen,
      openTime: hoursRow.openTime,
      closeTime: hoursRow.closeTime,
      breakStart: hoursRow.breakStart,
      breakEnd: hoursRow.breakEnd,
    })),
  });
}

async function handleAgendaDays(request, env, url) {
  await enforceRateLimit(
    env,
    `agenda:read:days:${clientIp(request)}`,
    120,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas de datas. Aguarde alguns minutos e tente novamente.'
  );
  const today = localDateText();
  const settings = await getAgendaGeneralSettings(env);
  const fromParam = url.searchParams.get('from') || today;
  if (!isValidDate(fromParam)) {
    throw new HttpError(400, 'Data inválida. Use o formato YYYY-MM-DD.');
  }
  const maxAdvanceDate = addDays(today, settings.maxAdvanceDays);
  const from = fromParam < today ? today : fromParam;
  if (from > maxAdvanceDate) {
    return json({ ok: true, today, from: fromParam, to: fromParam, days: [] });
  }

  const daysParam = Number(url.searchParams.get('days') ?? 14);
  const count = Number.isInteger(daysParam) ? Math.min(31, Math.max(1, daysParam)) : 14;
  let to = addDays(from, count - 1);
  if (to > maxAdvanceDate) to = maxAdvanceDate;

  const ctx = await loadAgendaDayContext(env, from, to);
  const days = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const availability = buildDayAvailability(date, ctx);
    days.push({
      date,
      weekday: availability.weekday,
      weekdayName: availability.weekdayName,
      isOpen: availability.isOpen,
      available: availability.slots.length > 0,
      slotsCount: availability.slots.length,
      reason: availability.reason,
      blockedReason: availability.blockedReason,
      blockedOrigin: availability.blockedOrigin,
    });
  }

  return json({ ok: true, today, from, to, days });
}

async function handleAgendaAvailability(request, env, url) {
  await enforceRateLimit(
    env,
    `agenda:read:availability:${clientIp(request)}`,
    180,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas de horários. Aguarde alguns minutos e tente novamente.'
  );
  const date = url.searchParams.get('date') || '';
  if (!isValidDate(date)) {
    throw new HttpError(400, 'Data inválida. Use o formato YYYY-MM-DD.');
  }
  const availability = await getDayAvailability(env, date);
  return json({ ok: true, ...availability });
}

async function handleAgendaClientLookup(request, env, url) {
  assertSameOrigin(request, url);
  await enforceRateLimit(
    env,
    `agenda:lookup:ip:${clientIp(request)}`,
    30,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas de telefone. Aguarde alguns minutos e tente novamente.'
  );
  const phone = parsePhone(url.searchParams.get('phone') || '', 'Telefone', { required: true });
  await enforceRateLimit(
    env,
    `agenda:lookup:phone:${phone.normalized}`,
    10,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas consultas para este telefone. Aguarde alguns minutos e tente novamente.'
  );
  await verifyAgendaChallenge(
    env,
    url.searchParams.get('challengeId'),
    url.searchParams.get('challengeAnswer')
  );

  const client = await env.DB.prepare(
    'SELECT id, name, address, phone_display FROM clients WHERE phone_normalized = ?'
  )
    .bind(phone.normalized)
    .first();

  if (!client) {
    return json({
      ok: true,
      found: false,
      verified: false,
      phone: maskPhoneForPublic(phone),
      client: null,
      pets: [],
    });
  }

  const verified = await validatePhoneVerificationToken(
    env,
    phone.normalized,
    url.searchParams.get('verificationToken') || ''
  );
  if (!verified) {
    return json({
      ok: true,
      found: true,
      verified: false,
      requiresVerification: true,
      phone: maskPhoneForPublic(phone),
      client: {
        name: maskNameForPublic(client.name),
        address: maskAddressForPublic(client.address),
      },
      pets: [],
    });
  }

  return json({
    ok: true,
    found: true,
    verified: true,
    requiresVerification: false,
    phone: client.phone_display || phone.display,
    client: { name: client.name || '', address: client.address || '' },
    pets: await loadClientPets(env, client.id),
  });
}

async function handlePhoneOtpRequest(request, env, url) {
  assertSameOrigin(request, url);
  const ip = clientIp(request);
  await enforceRateLimit(
    env,
    `agenda:otp:ip:${ip}`,
    10,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas solicitações de código. Aguarde alguns minutos e tente novamente.'
  );
  const body = await readJsonBody(request);
  const phone = parsePhone(body.phone, 'Telefone', { required: true });
  await enforceRateLimit(
    env,
    `agenda:otp:phone:${phone.normalized}`,
    3,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitos códigos solicitados para este telefone. Aguarde alguns minutos e tente novamente.'
  );
  await validateAntiBotSubmission(request, env, body);

  const client = await env.DB.prepare('SELECT id FROM clients WHERE phone_normalized = ?')
    .bind(phone.normalized)
    .first();
  if (!client) {
    throw new HttpError(404, 'Cadastro não encontrado para este telefone.', 'CLIENT_NOT_FOUND');
  }

  const now = Date.now();
  const latest = await env.DB.prepare(
    'SELECT created_at FROM phone_otp_codes WHERE phone_normalized = ? ORDER BY id DESC LIMIT 1'
  )
    .bind(phone.normalized)
    .first();
  if (latest) {
    const createdMs = Date.parse(latest.created_at);
    const elapsed = now - createdMs;
    if (Number.isFinite(createdMs) && elapsed >= 0 && elapsed < OTP_RESEND_COOLDOWN_MS) {
      const error = new HttpError(
        429,
        'Aguarde alguns segundos para solicitar um novo código.',
        'OTP_COOLDOWN'
      );
      error.retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000);
      throw error;
    }
  }

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const salt = randomBase64(16);
  const codeHash = await hashPassword(code, salt, PBKDF2_ITERATIONS);
  const expiresAt = now + OTP_TTL_MS;
  const createdAt = nowIso();

  await env.DB.batch([
    env.DB.prepare('DELETE FROM phone_otp_codes WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM phone_verifications WHERE expires_at <= ?').bind(now),
    env.DB.prepare(
      'UPDATE phone_otp_codes SET consumed_at = ? WHERE phone_normalized = ? AND consumed_at IS NULL'
    ).bind(now, phone.normalized),
  ]);

  const inserted = await env.DB.prepare(
    `INSERT INTO phone_otp_codes
       (phone_normalized, code_hash, code_salt, expires_at, attempts, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`
  )
    .bind(phone.normalized, codeHash, salt, expiresAt, createdAt)
    .run();
  const otpId = Number(inserted.meta && inserted.meta.last_row_id);

  let channel;
  try {
    channel = await sendPhoneOtp(env, phone, code);
  } catch (error) {
    if (Number.isInteger(otpId) && otpId > 0) {
      await env.DB.prepare('DELETE FROM phone_otp_codes WHERE id = ?').bind(otpId).run();
    }
    if (error instanceof HttpError) throw error;
    console.error('Falha ao enviar código OTP:', error);
    throw new HttpError(
      502,
      'Não foi possível enviar o código agora. Tente novamente ou continue preenchendo os dados manualmente.',
      'OTP_SEND_FAILED'
    );
  }

  return json({
    ok: true,
    sent: true,
    channel,
    phone: maskPhoneForPublic(phone),
    expiresInSeconds: Math.round(OTP_TTL_MS / 1000),
    resendInSeconds: Math.round(OTP_RESEND_COOLDOWN_MS / 1000),
  });
}

async function handlePhoneOtpVerify(request, env, url) {
  assertSameOrigin(request, url);
  const body = await readJsonBody(request);
  const phone = parsePhone(body.phone, 'Telefone', { required: true });
  const code = String(body.code ?? '').replace(/\D/g, '');
  const ip = clientIp(request);
  await enforceRateLimit(
    env,
    `agenda:otp-verify:ip:${ip}`,
    30,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas tentativas de código. Aguarde alguns minutos e tente novamente.'
  );
  await enforceRateLimit(
    env,
    `agenda:otp-verify:phone:${phone.normalized}`,
    10,
    OTP_RATE_LIMIT_WINDOW_MS,
    'Muitas tentativas de código para este telefone. Aguarde alguns minutos e tente novamente.'
  );
  if (!/^\d{6}$/.test(code)) {
    throw new HttpError(400, 'Informe o código de 6 dígitos.', 'OTP_INVALID');
  }

  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT id, code_hash, code_salt, expires_at, attempts
       FROM phone_otp_codes
      WHERE phone_normalized = ? AND consumed_at IS NULL
      ORDER BY id DESC
      LIMIT 1`
  )
    .bind(phone.normalized)
    .first();
  if (!row || row.expires_at <= now || row.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(
      400,
      'Código expirado ou inválido. Solicite um novo código.',
      'OTP_EXPIRED'
    );
  }

  const hash = await hashPassword(code, row.code_salt, PBKDF2_ITERATIONS);
  if (!safeEqual(hash, row.code_hash)) {
    const attempts = row.attempts + 1;
    if (attempts >= OTP_MAX_ATTEMPTS) {
      await env.DB.prepare(
        'UPDATE phone_otp_codes SET attempts = ?, consumed_at = ? WHERE id = ?'
      )
        .bind(attempts, now, row.id)
        .run();
    } else {
      await env.DB.prepare('UPDATE phone_otp_codes SET attempts = ? WHERE id = ?')
        .bind(attempts, row.id)
        .run();
    }
    throw new HttpError(400, 'Código inválido.', 'OTP_INVALID');
  }

  const client = await env.DB.prepare(
    'SELECT id, name, address, phone_display FROM clients WHERE phone_normalized = ?'
  )
    .bind(phone.normalized)
    .first();
  if (!client) {
    throw new HttpError(404, 'Cadastro não encontrado para este telefone.', 'CLIENT_NOT_FOUND');
  }

  const token = randomBase64Url(32);
  const tokenHash = await sha256Hex(token);
  const tokenExpiresAt = now + PHONE_VERIFICATION_TTL_MS;
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE phone_otp_codes SET consumed_at = ? WHERE phone_normalized = ? AND consumed_at IS NULL'
    ).bind(now, phone.normalized),
    env.DB.prepare('DELETE FROM phone_verifications WHERE expires_at <= ?').bind(now),
    env.DB.prepare(
      `INSERT INTO phone_verifications (token_hash, phone_normalized, expires_at, created_at)
       VALUES (?, ?, ?, ?)`
    ).bind(tokenHash, phone.normalized, tokenExpiresAt, nowIso()),
  ]);

  return json({
    ok: true,
    verified: true,
    phone: client.phone_display || phone.display,
    client: { name: client.name || '', address: client.address || '' },
    pets: await loadClientPets(env, client.id),
    verificationToken: token,
    expiresInSeconds: Math.round(PHONE_VERIFICATION_TTL_MS / 1000),
  });
}

async function handleAgendaChallenge(request, env, url) {
  assertSameOrigin(request, url);
  await enforceRateLimit(
    env,
    `agenda:challenge:${clientIp(request)}`,
    120,
    10 * 60 * 1000,
    'Muitas solicitações. Aguarde alguns instantes e tente novamente.'
  );
  const challenge = await createAgendaChallenge(env);
  return json({ ok: true, challenge });
}

function bookingTaxiAddress(booking) {
  if (!booking) return '';
  const typed = String(
    booking.address || (booking.quote && booking.quote.address) || ''
  ).trim();
  if (typed) return typed;
  return String((booking.quote && booking.quote.resolvedAddress) || '').trim();
}

function buildBookingWhatsAppMessage(booking) {
  const lines = [
    'Olá, MS Estética Animal! Gostaria de solicitar um agendamento:',
    `• Tutor(a): ${booking.tutorName}`,
  ];
  if (booking.phone) lines.push(`• Telefone: ${booking.phone}`);

  const speciesLabel = SPECIES_LABELS[booking.species || booking.petSpecies];
  const sizeLabel = SIZE_LABELS[booking.size || booking.petSize];
  const petDetails = [
    speciesLabel || booking.petType,
    sizeLabel ? `Porte ${sizeLabel}` : '',
    booking.petBreed ? `Raça: ${booking.petBreed}` : '',
  ]
    .filter(Boolean)
    .join(' • ');
  lines.push(`• Pet: ${booking.petName}${petDetails ? ` (${petDetails})` : ''}`);

  const services = Array.isArray(booking.services) ? booking.services : [];
  if (services.length > 1) {
    lines.push(`• Serviços: ${services.map((service) => service.name).join(' + ')}`);
  } else {
    lines.push(`• Serviço: ${booking.serviceName || (services[0] && services[0].name) || ''}`);
  }

  if (booking.bookingDate && booking.bookingTime) {
    lines.push(
      `• Data/horário: ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`
    );
  } else {
    lines.push(`• Dia/Turno preferido: ${booking.preferredPeriod || 'A combinar'}`);
  }
  lines.push(`• Observações: ${booking.notes || 'Nenhuma'}`);

  if (booking.quote) {
    const quote = booking.quote;
    lines.push(`• Táxi Pet — Endereço: ${bookingTaxiAddress(booking)}`);
    const billedText = quote.roundTrip
      ? ` | Distância ida e volta: ${formatKm(quote.billedDistanceKm)} km`
      : '';
    lines.push(`• Distância (ida): ${formatKm(quote.distanceKm)} km${billedText}`);
    lines.push(`• Tempo estimado de rota: ${quote.durationMin} min`);
    if (quote.requiresConsult || quote.estimatedPriceCents === null || quote.estimatedPriceCents === undefined) {
      lines.push(
        `• Valor do Táxi Pet: A consultar (distância acima de ${formatKm(
          quote.maxDistanceKm || 15
        )} km — solicito avaliação da equipe)`
      );
    } else if (quote.outsideArea) {
      lines.push(
        `• Valor estimado: ${formatBRL(quote.estimatedPriceCents)} (endereço fora do raio padrão de ${formatKm(
          quote.maxDistanceKm
        )} km — solicito avaliação da equipe)`
      );
    } else {
      lines.push(`• Valor estimado do Táxi Pet (ida e volta): ${formatBRL(quote.estimatedPriceCents)}`);
    }
  }

  lines.push(`• Solicitação nº ${booking.id}`);
  return lines.join('\n');
}

function bookingPetSummary(booking) {
  const species = SPECIES_LABELS[booking.petSpecies || booking.species] || '';
  const size = SIZE_LABELS[booking.petSize || booking.size] || '';
  const parts = [];
  if (booking.petType) {
    parts.push(booking.petType);
  } else if (species || size) {
    parts.push([species, size ? `Porte ${size}` : ''].filter(Boolean).join(' — '));
  }
  if (booking.petBreed) parts.push(`Raça ${booking.petBreed}`);
  return parts.filter(Boolean).join(' • ');
}

function bookingServiceNames(booking) {
  const services = Array.isArray(booking.services) ? booking.services : [];
  const names = services.map((service) => service.name).filter(Boolean);
  if (names.length) return names.join(' + ');
  return booking.serviceName || '';
}

function bookingServiceDescriptions(booking) {
  const services = Array.isArray(booking.services) ? booking.services : [];
  return services
    .map((service) => {
      const name = String(service.name || '').trim();
      const description = String(service.description || '').trim();
      if (name && description) return `${name}: ${description}`;
      return name || description;
    })
    .filter(Boolean)
    .join(' | ');
}

function bookingTotalCents(booking) {
  if (!booking) return null;
  if (booking.totalCents !== undefined) return booking.totalCents;
  if (booking.priceCents === null || booking.priceCents === undefined) return null;
  const discountCents = Math.max(0, Number(booking.discountCents) || 0);
  return Math.max(0, Number(booking.priceCents) - discountCents);
}

function buildClientConfirmationWhatsAppMessage(booking) {
  const lines = [
    `Olá, ${booking.tutorName}! Aqui é da MS Estética Animal.`,
    `Gostaríamos de confirmar a sua solicitação #${booking.id}:`,
  ];
  const pet = bookingPetSummary(booking);
  lines.push(`• Pet: ${booking.petName}${pet ? ` (${pet})` : ''}`);
  const services = bookingServiceNames(booking);
  if (services) lines.push(`• Serviço(s): ${services}`);
  if (booking.bookingDate && booking.bookingTime) {
    lines.push(`• Data/horário: ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`);
  } else if (booking.preferredPeriod) {
    lines.push(`• Dia/Turno preferido: ${booking.preferredPeriod}`);
  }
  const address = bookingTaxiAddress(booking);
  if (address) lines.push(`• Endereço do Táxi Pet: ${address}`);
  const discountCents = Math.max(0, Number(booking.discountCents) || 0);
  if (discountCents > 0 && booking.priceCents !== null && booking.priceCents !== undefined) {
    lines.push(`• Valor dos serviços: ${formatBRL(booking.priceCents)}`);
    const note = booking.discountNote ? ` (${booking.discountNote})` : '';
    lines.push(`• Desconto: ${formatBRL(discountCents)}${note}`);
  }
  const totalCents = bookingTotalCents(booking);
  if (totalCents !== null && totalCents !== undefined) {
    lines.push(`• Valor total: ${formatBRL(totalCents)}`);
  }
  if (booking.notes) lines.push(`• Observações: ${booking.notes}`);
  lines.push('', 'Por favor, confirme o serviço respondendo esta mensagem.');
  return lines.join('\n');
}

function buildDriverDispatchWhatsAppMessage(booking) {
  const address = bookingTaxiAddress(booking) || '—';
  const lines = [
    'Olá! Novo serviço de Táxi Pet na MS Estética Animal.',
    `• Solicitação nº ${booking.id}`,
    `• Tutor(a): ${booking.tutorName || '—'}`,
    `• Telefone de contato: ${booking.phone || '—'}`,
    `• Endereço: ${address}`,
    `• Tipo de animal: ${bookingPetSummary(booking) || '—'}`,
    `• Pet: ${booking.petName || '—'}`,
  ];
  if (booking.bookingDate && booking.bookingTime) {
    lines.push(`• Data/horário: ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`);
  }
  const services = bookingServiceNames(booking);
  if (services) lines.push(`• Serviço(s): ${services}`);
  const descriptions = bookingServiceDescriptions(booking);
  if (descriptions) {
    lines.push('• Descrição dos serviços:');
    for (const description of descriptions.split(' | ')) {
      lines.push(`  - ${description}`);
    }
  }
  if (booking.notes) lines.push(`• Observações: ${booking.notes}`);
  const totalCents = bookingTotalCents(booking);
  const total =
    totalCents !== null && totalCents !== undefined ? formatBRL(totalCents) : 'A definir';
  lines.push(`• Valor total a ser cobrado por todo o serviço: ${total}`);
  lines.push('', 'Por favor, confirme o recebimento deste serviço.');
  return lines.join('\n');
}

async function validateAntiBotSubmission(request, env, body) {
  if (typeof body.website === 'string' && body.website.trim()) {
    throw new HttpError(
      400,
      'Não foi possível concluir o envio. Tente novamente.',
      'INVALID_SUBMISSION'
    );
  }
  await verifyAgendaChallenge(env, body.challengeId, body.challengeAnswer);
  await verifyTurnstile(env, request, body.turnstileToken);
}

/* --------------------------------------------------------------------------
   Google Agenda (opcional, autenticação por conta de serviço)
   -------------------------------------------------------------------------- */

function getGoogleCalendarConfig(env) {
  const calendarId =
    String((env && env.GOOGLE_CALENDAR_ID) || '').trim() || DEFAULT_GOOGLE_CALENDAR_ACCOUNT;
  const clientEmail = String((env && env.GOOGLE_SERVICE_ACCOUNT_EMAIL) || '').trim();
  let privateKey = String((env && env.GOOGLE_PRIVATE_KEY) || '').trim();
  if (
    privateKey &&
    ((privateKey.startsWith('"') && privateKey.endsWith('"')) ||
      (privateKey.startsWith("'") && privateKey.endsWith("'")))
  ) {
    privateKey = privateKey.slice(1, -1);
  }
  privateKey = privateKey.replace(/\\n/g, '\n').trim();
  return {
    configured: Boolean(clientEmail && privateKey),
    authMethod: 'service_account',
    calendarId,
    clientEmail,
    privateKey,
  };
}

function base64UrlFromBytes(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlFromText(text) {
  return base64UrlFromBytes(new TextEncoder().encode(String(text)));
}

function googleApiErrorMessage(data, status) {
  if (data && typeof data === 'object') {
    if (data.error && typeof data.error === 'object' && data.error.message) {
      return String(data.error.message);
    }
    if (typeof data.error === 'string') {
      return data.error_description ? `${data.error}: ${data.error_description}` : data.error;
    }
    if (data.error_description) return String(data.error_description);
  }
  return `HTTP ${status}`;
}

async function createGoogleServiceAccountJwt(config) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: config.clientEmail,
    scope: GOOGLE_CALENDAR_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${base64UrlFromText(JSON.stringify(header))}.${base64UrlFromText(
    JSON.stringify(payload)
  )}`;
  const base64Key = config.privateKey
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  let cryptoKey;
  try {
    const keyBytes = base64ToBytes(base64Key);
    cryptoKey = await crypto.subtle.importKey(
      'pkcs8',
      keyBytes,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  } catch {
    throw new Error(
      'GOOGLE_PRIVATE_KEY inválida. Use a chave private_key (PKCS#8) do JSON da conta de serviço.'
    );
  }
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlFromBytes(new Uint8Array(signature))}`;
}

async function getGoogleAccessToken(config, { forceRefresh = false } = {}) {
  const cacheKey = `${config.clientEmail}:${config.privateKey.length}:${config.privateKey.slice(
    -24
  )}`;
  const now = Date.now();
  if (
    !forceRefresh &&
    googleAccessTokenCache.cacheKey === cacheKey &&
    googleAccessTokenCache.token &&
    googleAccessTokenCache.expiresAt > now + 60000
  ) {
    return googleAccessTokenCache.token;
  }
  const assertion = await createGoogleServiceAccountJwt(config);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok || !data || !data.access_token) {
      const error = new Error(
        `Google Agenda recusou a autenticação: ${googleApiErrorMessage(data, response.status)}`
      );
      error.status = response.status;
      throw error;
    }
    const expiresIn = Number(data.expires_in) || 3600;
    googleAccessTokenCache = {
      cacheKey,
      token: String(data.access_token),
      expiresAt: now + expiresIn * 1000,
    };
    return googleAccessTokenCache.token;
  } finally {
    clearTimeout(timer);
  }
}

async function googleCalendarApiRequest(config, method, url, { body, allowStatuses = [] } = {}) {
  const execute = async (accessToken) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOOGLE_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { ok: response.ok, status: response.status, data };
    } finally {
      clearTimeout(timer);
    }
  };

  let result = await execute(await getGoogleAccessToken(config));
  if (result.status === 401) {
    result = await execute(await getGoogleAccessToken(config, { forceRefresh: true }));
  }
  if (!result.ok && !allowStatuses.includes(result.status)) {
    const error = new Error(googleApiErrorMessage(result.data, result.status));
    error.status = result.status;
    throw error;
  }
  return result.data || {};
}

function formatGoogleCalendarDateTime(dateText, timeText, addMinutes = 0) {
  const [year, month, day] = dateText.split('-').map(Number);
  const [hour, minute] = timeText.split(':').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day, hour, minute + addMinutes));
  const pad = (number) => String(number).padStart(2, '0');
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(
    value.getUTCDate()
  )}T${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:00${LOCAL_UTC_OFFSET}`;
}

function buildGoogleCalendarEventPayload(booking, slotMinutes = 60) {
  const serviceNames = bookingServiceNames(booking) || 'Atendimento';
  const petSummary = bookingPetSummary(booking);
  const statusLabel = BOOKING_STATUS_LABELS[booking.status] || booking.status || '';
  const lines = [
    `Solicitação #${booking.id} — ${statusLabel}`,
    `Tutor(a): ${booking.tutorName || '—'}`,
    `Telefone: ${booking.phone || '—'}`,
    `Pet: ${booking.petName || '—'}${petSummary ? ` (${petSummary})` : ''}`,
    `Serviço(s): ${serviceNames}`,
    `Data/horário: ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`,
  ];
  const address = bookingTaxiAddress(booking);
  if (address) lines.push(`Endereço do Táxi Pet: ${address}`);
  if (booking.notes) lines.push(`Observações: ${booking.notes}`);
  const totalCents = bookingTotalCents(booking);
  if (totalCents !== null && totalCents !== undefined) {
    lines.push(`Valor final: ${formatBRL(totalCents)}`);
  }
  const discountCents = Math.max(0, Number(booking.discountCents) || 0);
  if (discountCents > 0) {
    lines.push(
      `Desconto: ${formatBRL(discountCents)}${
        booking.discountNote ? ` (${booking.discountNote})` : ''
      }`
    );
  }
  lines.push('Evento gerado automaticamente pela agenda do site.');
  const duration = Math.max(15, Number(slotMinutes) || 60);
  return {
    summary: `${serviceNames} — ${booking.petName || 'Pet'} (${booking.tutorName || 'Tutor'})`,
    description: lines.join('\n'),
    location: address || undefined,
    start: {
      dateTime: formatGoogleCalendarDateTime(booking.bookingDate, booking.bookingTime, 0),
      timeZone: 'America/Sao_Paulo',
    },
    end: {
      dateTime: formatGoogleCalendarDateTime(booking.bookingDate, booking.bookingTime, duration),
      timeZone: 'America/Sao_Paulo',
    },
    extendedProperties: {
      private: {
        bookingId: String(booking.id),
        source: 'ms-esteticaanimal-site',
      },
    },
  };
}

function googleCalendarEventsUrl(config, eventId = '') {
  const base = `${GOOGLE_CALENDAR_API_BASE}/${encodeURIComponent(config.calendarId)}/events`;
  return eventId ? `${base}/${encodeURIComponent(eventId)}` : base;
}

async function saveGoogleCalendarEventState(
  env,
  bookingId,
  { googleEventId, calendarId, syncStatus, lastError = '', syncedAt = null }
) {
  await env.DB.prepare(
    `INSERT INTO booking_calendar_events
       (booking_id, google_event_id, calendar_id, sync_status, last_error, synced_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(booking_id) DO UPDATE SET
       google_event_id = excluded.google_event_id,
       calendar_id = excluded.calendar_id,
       sync_status = excluded.sync_status,
       last_error = excluded.last_error,
       synced_at = excluded.synced_at,
       updated_at = excluded.updated_at`
  )
    .bind(
      bookingId,
      googleEventId || '',
      calendarId || '',
      syncStatus,
      String(lastError || '').slice(0, 500),
      syncedAt,
      nowIso()
    )
    .run();
}

async function recordGoogleCalendarSyncError(env, bookingId, message, calendarId) {
  try {
    await env.DB.prepare(
      `INSERT INTO booking_calendar_events
         (booking_id, google_event_id, calendar_id, sync_status, last_error, synced_at, updated_at)
       VALUES (?, '', ?, 'error', ?, NULL, ?)
       ON CONFLICT(booking_id) DO UPDATE SET
         calendar_id = excluded.calendar_id,
         sync_status = 'error',
         last_error = excluded.last_error,
         updated_at = excluded.updated_at`
    )
      .bind(bookingId, calendarId || '', String(message || '').slice(0, 500), nowIso())
      .run();
  } catch (error) {
    console.error('Falha ao registrar erro de sincronização do Google Agenda:', error);
  }
}

async function syncBookingToGoogleCalendar(env, booking, config) {
  const existing = await env.DB.prepare(
    'SELECT google_event_id FROM booking_calendar_events WHERE booking_id = ?'
  )
    .bind(booking.id)
    .first();
  const eventId = existing && existing.google_event_id ? String(existing.google_event_id) : '';

  if (booking.status === 'cancelado') {
    if (eventId) {
      await googleCalendarApiRequest(config, 'DELETE', googleCalendarEventsUrl(config, eventId), {
        allowStatuses: [404, 410],
      });
    }
    await saveGoogleCalendarEventState(env, booking.id, {
      googleEventId: '',
      calendarId: config.calendarId,
      syncStatus: 'cancelled',
      syncedAt: nowIso(),
    });
    return { synced: true, action: 'cancelled' };
  }

  if (!isValidDate(booking.bookingDate) || !isValidTime(booking.bookingTime)) {
    return { synced: false, reason: 'missing_schedule' };
  }

  const settings = await getAgendaGeneralSettings(env);
  const eventPayload = buildGoogleCalendarEventPayload(booking, settings.slotMinutes);
  let action = 'updated';
  let savedEventId = eventId;

  if (eventId) {
    try {
      await googleCalendarApiRequest(config, 'PATCH', googleCalendarEventsUrl(config, eventId), {
        body: eventPayload,
      });
    } catch (error) {
      if (error && (error.status === 404 || error.status === 410)) {
        const created = await googleCalendarApiRequest(
          config,
          'POST',
          googleCalendarEventsUrl(config),
          { body: eventPayload }
        );
        savedEventId = String((created && created.id) || '');
        action = 'created';
      } else {
        throw error;
      }
    }
  } else {
    const created = await googleCalendarApiRequest(config, 'POST', googleCalendarEventsUrl(config), {
      body: eventPayload,
    });
    savedEventId = String((created && created.id) || '');
    action = 'created';
  }

  if (!savedEventId) {
    throw new Error('O Google Agenda não retornou o identificador do evento.');
  }
  await saveGoogleCalendarEventState(env, booking.id, {
    googleEventId: savedEventId,
    calendarId: config.calendarId,
    syncStatus: 'synced',
    syncedAt: nowIso(),
  });
  return { synced: true, action, eventId: savedEventId };
}

async function syncBookingToGoogleCalendarSafely(env, booking) {
  const config = getGoogleCalendarConfig(env);
  if (!config.configured) return { synced: false, reason: 'not_configured' };
  if (!booking || !booking.id) return { synced: false, reason: 'invalid_booking' };
  try {
    return await syncBookingToGoogleCalendar(env, booking, config);
  } catch (error) {
    console.error(
      `Falha ao sincronizar a solicitação #${booking.id} com o Google Agenda:`,
      error
    );
    const message = error && error.message ? error.message : String(error);
    await recordGoogleCalendarSyncError(env, booking.id, message, config.calendarId);
    return { synced: false, error: message };
  }
}

async function getGoogleCalendarStatus(env) {
  const config = getGoogleCalendarConfig(env);
  const status = {
    configured: config.configured,
    authMethod: config.authMethod,
    account: DEFAULT_GOOGLE_CALENDAR_ACCOUNT,
    calendarId: config.calendarId,
  };
  if (!config.configured) return status;
  try {
    const [summaryRows, lastError] = await Promise.all([
      env.DB.prepare(
        `SELECT sync_status, COUNT(*) AS total, MAX(updated_at) AS last_update
           FROM booking_calendar_events
          GROUP BY sync_status`
      ).all(),
      env.DB.prepare(
        `SELECT last_error, updated_at
           FROM booking_calendar_events
          WHERE sync_status = 'error' AND last_error != ''
          ORDER BY updated_at DESC
          LIMIT 1`
      ).first(),
    ]);
    let synced = 0;
    let cancelled = 0;
    let errors = 0;
    let lastSyncAt = null;
    for (const row of summaryRows.results || []) {
      const count = Number(row.total) || 0;
      if (row.sync_status === 'synced') synced = count;
      else if (row.sync_status === 'cancelled') cancelled = count;
      else if (row.sync_status === 'error') errors = count;
      if (row.last_update && (!lastSyncAt || row.last_update > lastSyncAt)) {
        lastSyncAt = row.last_update;
      }
    }
    status.sync = {
      synced,
      cancelled,
      errors,
      lastSyncAt,
      lastError: lastError ? lastError.last_error || '' : '',
      lastErrorAt: lastError ? lastError.updated_at || '' : '',
    };
  } catch (error) {
    console.error('Falha ao consultar o status do Google Agenda:', error);
  }
  return status;
}

async function handleCreateAgendaBooking(request, env, url) {
  assertSameOrigin(request, url);
  const ip = clientIp(request);
  await enforceRateLimit(
    env,
    `agenda:booking:ip:${ip}`,
    12,
    15 * 60 * 1000,
    'Muitas tentativas de agendamento. Aguarde alguns minutos e tente novamente.'
  );

  const body = await readJsonBody(request);
  await validateAntiBotSubmission(request, env, body);

  const tutorName = cleanText(body.tutorName, 'Seu nome', { required: true, min: 2, max: 120 });
  const phone = parsePhone(body.phone, 'Telefone', { required: true });
  const phoneVerified = await validatePhoneVerificationToken(
    env,
    phone.normalized,
    body.verificationToken
  );
  const petName = cleanText(body.petName, 'Nome do pet', { required: true, min: 1, max: 80 });
  const species = cleanText(body.species, 'Espécie', { required: true, max: 10 }).toLowerCase();
  if (!SPECIES_LABELS[species]) {
    throw new HttpError(400, 'Selecione a espécie do pet (cão ou gato).');
  }
  const size = cleanText(body.size, 'Porte', { required: true, max: 2 }).toUpperCase();
  if (!SIZE_LABELS[size]) {
    throw new HttpError(400, 'Selecione o porte do pet (P, M ou G).');
  }
  const petBreed = cleanText(body.petBreed, 'Raça', { max: 80 });
  const notes = cleanText(body.notes, 'Observações', { max: 1000 });
  const date = cleanText(body.date, 'Data', { required: true, max: 10 });
  const time = cleanText(body.time, 'Horário', { required: true, max: 5 });
  if (!isValidDate(date)) throw new HttpError(400, 'Data inválida.');
  if (!isValidTime(time)) throw new HttpError(400, 'Horário inválido.');

  const rawIds = Array.isArray(body.serviceIds) ? body.serviceIds : [];
  if (!rawIds.length) throw new HttpError(400, 'Selecione ao menos um serviço.');
  if (rawIds.length > 8) throw new HttpError(400, 'Selecione no máximo 8 serviços.');
  const serviceIds = [];
  for (const rawId of rawIds) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Serviço inválido.');
    if (!serviceIds.includes(id)) serviceIds.push(id);
  }
  if (!serviceIds.length) throw new HttpError(400, 'Selecione ao menos um serviço.');

  const serviceRows = await env.DB.prepare(
    'SELECT * FROM services WHERE active = 1 AND id IN (SELECT value FROM json_each(?))'
  )
    .bind(JSON.stringify(serviceIds))
    .all();
  const serviceById = new Map(
    (serviceRows.results || []).map((row) => [row.id, rowToService(row, false)])
  );
  if (serviceIds.some((id) => !serviceById.has(id))) {
    throw new HttpError(
      400,
      'Um dos serviços selecionados não está disponível. Atualize a página e tente novamente.'
    );
  }
  const services = serviceIds.map((id) => serviceById.get(id));
  const incompatible = services.find((service) => !serviceSupportsSpecies(service, species));
  if (incompatible) {
    throw new HttpError(
      400,
      `O serviço “${incompatible.name}” não está disponível para ${SPECIES_LABELS[species].toLowerCase()}.`,
      'SERVICE_SPECIES_MISMATCH'
    );
  }
  const hasTaxi = services.some((service) => service.isTaxi);
  let address = '';
  if (hasTaxi) {
    address = cleanText(body.address, 'Endereço para o Táxi Pet', {
      required: true,
      min: 5,
      max: 250,
    });
  }

  await enforceRateLimit(
    env,
    `agenda:booking:phone:${phone.normalized}`,
    6,
    60 * 60 * 1000,
    'Este telefone já fez várias solicitações recentemente. Aguarde um pouco ou fale com a equipe pelo WhatsApp.'
  );

  const availability = await getDayAvailability(env, date);
  if (!availability.isOpen || !availability.slots.some((slot) => slot.time === time)) {
    throw new HttpError(
      409,
      'O horário escolhido não está mais disponível. Atualize os horários e escolha outro.',
      'SLOT_UNAVAILABLE'
    );
  }

  let quote = null;
  if (hasTaxi) quote = await computeTaxiQuote(env, address);

  const now = nowIso();
  const petType = `${SPECIES_LABELS[species]} — ${SIZE_LABELS[size]}`;
  const serviceName = services.map((service) => service.name).join(' + ');
  const capacity = availability.capacity;
  const insert = await env.DB.prepare(
    `INSERT INTO bookings
       (tutor_name, pet_name, pet_type, service_id, service_name, preferred_period, pet_breed, notes,
        address, distance_km, billed_distance_km, duration_min, estimated_price_cents, quote_json,
        status, created_at, updated_at,
        phone, phone_normalized, pet_species, pet_size, booking_date, booking_time, source)
     SELECT ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?, ?, ?, ?, ?, ?, ?, 'agenda'
      WHERE (SELECT COUNT(*) FROM bookings
              WHERE booking_date = ? AND booking_time = ?
                AND status IN ('novo', 'aguardando_confirmacao', 'confirmado', 'em_andamento', 'concluido')) < ?`
  )
    .bind(
      tutorName,
      petName,
      petType,
      services[0].id,
      serviceName,
      petBreed,
      notes,
      address,
      quote ? quote.distanceKm : null,
      quote ? quote.billedDistanceKm : null,
      quote ? quote.durationMin : null,
      quote ? quote.estimatedPriceCents : null,
      quote ? JSON.stringify(quote) : null,
      now,
      now,
      phone.display,
      phone.normalized,
      species,
      size,
      date,
      time,
      date,
      time,
      capacity
    )
    .run();

  if (!insert.meta || !insert.meta.changes) {
    throw new HttpError(
      409,
      'Este horário acabou de ser preenchido. Escolha outro horário.',
      'SLOT_UNAVAILABLE'
    );
  }
  const id = Number(insert.meta.last_row_id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Não foi possível registrar o agendamento.');
  }

  const ruleRows = await env.DB.prepare(
    'SELECT * FROM service_roles WHERE service_id IN (SELECT value FROM json_each(?))'
  )
    .bind(JSON.stringify(serviceIds))
    .all();
  const recordedRules = normalizeRecordedRules(mergeRulesByRole(ruleRows.results || []));

  try {
    await env.DB.batch([
      ...services.map((service, index) =>
        env.DB.prepare(
          `INSERT INTO booking_services
             (booking_id, service_id, service_name, category_label, price_label, position)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          service.id,
          service.name,
          service.categoryLabel || '',
          service.priceLabel || '',
          index + 1
        )
      ),
      ...recordedRules.map((rule) =>
        env.DB.prepare(
          `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
           VALUES (?, ?, ?, ?)`
        ).bind(id, rule.role, rule.commissionType, rule.commissionValue)
      ),
    ]);
  } catch (error) {
    // Não deixa a vaga ocupada por um agendamento incompleto.
    await env.DB.prepare('DELETE FROM bookings WHERE id = ?').bind(id).run();
    throw error;
  }

  try {
    const existingClient = await env.DB.prepare(
      'SELECT id FROM clients WHERE phone_normalized = ?'
    )
      .bind(phone.normalized)
      .first();
    const clientExisted = Boolean(existingClient);

    const clientUpsert = phoneVerified
      ? `INSERT INTO clients (phone_normalized, phone_display, name, address, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(phone_normalized) DO UPDATE SET
           phone_display = excluded.phone_display,
           name = excluded.name,
           address = CASE WHEN excluded.address != '' THEN excluded.address ELSE clients.address END,
           updated_at = excluded.updated_at`
      : `INSERT INTO clients (phone_normalized, phone_display, name, address, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(phone_normalized) DO UPDATE SET
           phone_display = excluded.phone_display,
           name = CASE WHEN TRIM(clients.name) = '' THEN excluded.name ELSE clients.name END,
           address = CASE WHEN TRIM(clients.address) = '' THEN excluded.address ELSE clients.address END,
           updated_at = excluded.updated_at`;
    await env.DB.prepare(clientUpsert)
      .bind(phone.normalized, phone.display, tutorName, address, now, now)
      .run();

    // Sem OTP válido, um cadastro já existente não pode ser sobrescrito:
    // apenas campos vazios são preenchidos e os pets existentes ficam intactos.
    if (phoneVerified || !clientExisted) {
      const client = await env.DB.prepare('SELECT id FROM clients WHERE phone_normalized = ?')
        .bind(phone.normalized)
        .first();
      if (client) {
        const existingPet = await env.DB.prepare(
          'SELECT id FROM pets WHERE client_id = ? AND name = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1'
        )
          .bind(client.id, petName)
          .first();
        if (existingPet) {
          await env.DB.prepare(
            `UPDATE pets
                SET name = ?, species = ?, size = ?, breed = ?, notes = ?, updated_at = ?
              WHERE id = ?`
          )
            .bind(petName, species, size, petBreed, notes, now, existingPet.id)
            .run();
        } else {
          await env.DB.prepare(
            `INSERT INTO pets (client_id, name, species, size, breed, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(client.id, petName, species, size, petBreed, notes, now, now)
            .run();
        }
      }
    }
  } catch (error) {
    // O agendamento já foi salvo; o cadastro para autopreenchimento será
    // atualizado na próxima solicitação.
    console.error('Falha ao atualizar cadastro do cliente:', error);
  }

  const pricing = buildBookingPricing(services, quote, null);
  const booking = {
    id,
    tutorName,
    phone: phone.display,
    petName,
    petType,
    species,
    size,
    petBreed,
    notes,
    serviceId: services[0].id,
    serviceName,
    services: pricing.services,
    preferredPeriod: '',
    address,
    quote,
    pricing: pricingSummary(pricing),
    priceCents: null,
    status: 'novo',
    source: 'agenda',
    bookingDate: date,
    bookingTime: time,
    createdAt: now,
    updatedAt: now,
  };

  await syncBookingToGoogleCalendarSafely(env, booking);

  return json(
    {
      ok: true,
      booking,
      whatsappMessage: buildBookingWhatsAppMessage(booking),
    },
    201
  );
}

async function getAdminScheduleData(env) {
  const [settings, hours, blockedDates, holidayBlocks, googleCalendar] = await Promise.all([
    getAgendaGeneralSettings(env),
    getScheduleHours(env),
    getManualBlockedDates(env),
    getHolidayBlocks(env),
    getGoogleCalendarStatus(env),
  ]);
  return { settings, hours, blockedDates, holidayBlocks, googleCalendar };
}

async function handleAdminSchedule(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/schedule' && method === 'GET') {
    return json({ ok: true, ...(await getAdminScheduleData(env)) });
  }

  if (path === '/api/admin/schedule' && method === 'PUT') {
    assertSameOrigin(request, url);
    const body = await readJsonBody(request);
    const slotMinutes = parseNumber(body.slotMinutes, 'Duração de cada horário', {
      min: 15,
      max: 240,
    });
    const minLeadMinutes = parseNumber(body.minLeadMinutes, 'Antecedência mínima', {
      min: 0,
      max: 10080,
    });
    const maxAdvanceDays = parseNumber(body.maxAdvanceDays, 'Antecedência máxima', {
      min: 1,
      max: 365,
    });
    if (!Number.isInteger(slotMinutes) || !Number.isInteger(minLeadMinutes) || !Number.isInteger(maxAdvanceDays)) {
      throw new HttpError(400, 'Use números inteiros nas configurações da agenda.');
    }

    const rawHours = Array.isArray(body.hours) ? body.hours : null;
    if (!rawHours || rawHours.length !== 7) {
      throw new HttpError(400, 'Informe os horários dos 7 dias da semana.');
    }
    const hoursByWeekday = new Map();
    for (const item of rawHours) {
      const weekday = Number(item && item.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || hoursByWeekday.has(weekday)) {
        throw new HttpError(400, 'Dia da semana inválido nos horários de atendimento.');
      }
      const isOpen = Boolean(item.isOpen);
      const openTime = String(item.openTime ?? '').trim();
      const closeTime = String(item.closeTime ?? '').trim();
      const breakStart = String(item.breakStart ?? '').trim();
      const breakEnd = String(item.breakEnd ?? '').trim();
      if (!isValidTime(openTime) || !isValidTime(closeTime)) {
        throw new HttpError(400, `Horário de abertura/fechamento inválido em ${WEEKDAY_NAMES[weekday]}.`);
      }
      const open = timeToMinutes(openTime);
      const close = timeToMinutes(closeTime);
      if (close <= open) {
        throw new HttpError(400, `O fechamento deve ser depois da abertura em ${WEEKDAY_NAMES[weekday]}.`);
      }
      if ((breakStart || breakEnd) && (!isValidTime(breakStart) || !isValidTime(breakEnd))) {
        throw new HttpError(400, `Pausa inválida em ${WEEKDAY_NAMES[weekday]}. Informe início e fim ou deixe em branco.`);
      }
      if (breakStart && breakEnd) {
        const breakStartMin = timeToMinutes(breakStart);
        const breakEndMin = timeToMinutes(breakEnd);
        if (breakEndMin <= breakStartMin || breakStartMin < open || breakEndMin > close) {
          throw new HttpError(400, `A pausa precisa ficar dentro do horário de atendimento em ${WEEKDAY_NAMES[weekday]}.`);
        }
      }
      const capacity = parseNumber(item.capacity, `Capacidade de ${WEEKDAY_NAMES[weekday]}`, {
        min: 1,
        max: 50,
      });
      if (!Number.isInteger(capacity)) {
        throw new HttpError(400, `Use um número inteiro de atendimentos por horário em ${WEEKDAY_NAMES[weekday]}.`);
      }
      hoursByWeekday.set(weekday, {
        weekday,
        isOpen,
        openTime,
        closeTime,
        breakStart,
        breakEnd,
        capacity,
      });
    }

    const now = nowIso();
    const settingsEntries = [
      ['agenda_slot_minutes', String(slotMinutes)],
      ['agenda_min_lead_minutes', String(minLeadMinutes)],
      ['agenda_max_advance_days', String(maxAdvanceDays)],
    ];
    await env.DB.batch([
      ...settingsEntries.map(([key, value]) =>
        env.DB.prepare(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).bind(key, value, now)
      ),
      ...Array.from({ length: 7 }, (_, weekday) => {
        const item = hoursByWeekday.get(weekday);
        return env.DB.prepare(
          `INSERT INTO schedule_hours
             (weekday, is_open, open_time, close_time, break_start, break_end, capacity)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(weekday) DO UPDATE SET
             is_open = excluded.is_open,
             open_time = excluded.open_time,
             close_time = excluded.close_time,
             break_start = excluded.break_start,
             break_end = excluded.break_end,
             capacity = excluded.capacity`
        ).bind(
          item.weekday,
          item.isOpen ? 1 : 0,
          item.openTime,
          item.closeTime,
          item.breakStart,
          item.breakEnd,
          item.capacity
        );
      }),
    ]);

    return json({ ok: true, ...(await getAdminScheduleData(env)) });
  }

  if (path === '/api/admin/schedule/google/sync' && method === 'POST') {
    assertSameOrigin(request, url);
    const config = getGoogleCalendarConfig(env);
    if (!config.configured) {
      throw new HttpError(
        400,
        'Google Agenda não configurado. Defina GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY e GOOGLE_CALENDAR_ID no Worker.',
        'GOOGLE_CALENDAR_NOT_CONFIGURED'
      );
    }
    const rows = await env.DB.prepare(
      `${BOOKING_SELECT}
        WHERE (b.status IN ('novo', 'aguardando_confirmacao', 'confirmado', 'em_andamento', 'concluido')
               AND b.booking_date != '' AND b.booking_time != '')
           OR (b.status = 'cancelado' AND EXISTS (
                 SELECT 1 FROM booking_calendar_events e
                  WHERE e.booking_id = b.id AND e.google_event_id != ''
               ))
        ORDER BY b.booking_date, b.booking_time
        LIMIT 200`
    ).all();
    const bookings = await rowsToBookings(env, rows.results || []);
    let synced = 0;
    let errors = 0;
    for (const booking of bookings) {
      const result = await syncBookingToGoogleCalendarSafely(env, booking);
      if (result && result.synced) synced += 1;
      else if (result && result.error) errors += 1;
    }
    const googleCalendar = await getGoogleCalendarStatus(env);
    return json({
      ok: true,
      total: bookings.length,
      synced,
      errors,
      googleCalendar,
    });
  }

  if (path === '/api/admin/schedule/blocked' && method === 'POST') {
    assertSameOrigin(request, url);
    const body = await readJsonBody(request);
    const date = cleanText(body.date, 'Data bloqueada', { required: true, max: 10 });
    if (!isValidDate(date)) throw new HttpError(400, 'Data inválida. Use o formato YYYY-MM-DD.');
    const reason = cleanText(body.reason, 'Motivo do bloqueio', { max: 200 });
    await env.DB.prepare(
      `INSERT INTO schedule_blocked_dates (date, reason, origin) VALUES (?, ?, 'manual')
       ON CONFLICT(date) DO UPDATE SET reason = excluded.reason, origin = 'manual'`
    )
      .bind(date, reason)
      .run();
    const [blockedDates, holidayBlocks] = await Promise.all([
      getManualBlockedDates(env),
      getHolidayBlocks(env),
    ]);
    return json({ ok: true, blockedDates, holidayBlocks }, 201);
  }

  const blockedMatch = path.match(/^\/api\/admin\/schedule\/blocked\/(\d{4}-\d{2}-\d{2})$/);
  if (blockedMatch && method === 'DELETE') {
    assertSameOrigin(request, url);
    const date = blockedMatch[1];
    if (!isValidDate(date)) throw new HttpError(400, 'Data inválida.');
    const existing = await env.DB.prepare(
      'SELECT date FROM schedule_blocked_dates WHERE date = ?'
    )
      .bind(date)
      .first();
    await env.DB.prepare('DELETE FROM schedule_blocked_dates WHERE date = ?').bind(date).run();
    const holiday = holidayForDate(date);
    let unblockedOrigin = existing ? 'manual' : '';
    if (holiday) {
      // Desbloqueio de emergência: registra a exceção para o feriado não ser
      // bloqueado automaticamente nas próximas consultas.
      await env.DB.prepare(
        `INSERT INTO schedule_holiday_exceptions (date, holiday_name, holiday_scope)
         VALUES (?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET
           holiday_name = excluded.holiday_name,
           holiday_scope = excluded.holiday_scope`
      )
        .bind(date, holiday.name, holiday.scope)
        .run();
      if (!existing) unblockedOrigin = 'feriado';
    }
    const [blockedDates, holidayBlocks] = await Promise.all([
      getManualBlockedDates(env),
      getHolidayBlocks(env),
    ]);
    return json({ ok: true, blockedDates, holidayBlocks, unblockedOrigin });
  }

  throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
}

async function handleCreateBooking(request, env, url) {
  assertSameOrigin(request, url);
  const ip = clientIp(request);
  await enforceRateLimit(
    env,
    `agenda:booking:ip:${ip}`,
    12,
    15 * 60 * 1000,
    'Muitas tentativas de agendamento. Aguarde alguns minutos e tente novamente.'
  );
  const body = await readJsonBody(request);
  await validateAntiBotSubmission(request, env, body);

  const tutorName = cleanText(body.tutorName, 'Seu nome', { required: true, min: 2, max: 120 });
  const petName = cleanText(body.petName, 'Nome do pet', { required: true, min: 1, max: 80 });
  const petType = cleanText(body.petType, 'Espécie e porte', { required: true, min: 2, max: 60 });
  const preferredPeriod = cleanText(body.preferredPeriod, 'Dia / turno preferido', { max: 120 });
  const petBreed = cleanText(body.petBreed, 'Raça', { max: 80 });
  const notes = cleanText(body.notes, 'Observações', { max: 1000 });
  const phone = parsePhone(body.phone, 'Telefone');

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
  const species = speciesFromPetType(petType);
  if (!serviceSupportsSpecies(service, species)) {
    throw new HttpError(
      400,
      `O serviço “${service.name}” não está disponível para ${SPECIES_LABELS[species].toLowerCase()}.`,
      'SERVICE_SPECIES_MISMATCH'
    );
  }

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

  if (phone) {
    await enforceRateLimit(
      env,
      `agenda:booking:phone:${phone.normalized}`,
      6,
      60 * 60 * 1000,
      'Este telefone já fez várias solicitações recentemente. Aguarde um pouco ou fale com a equipe pelo WhatsApp.'
    );
  }

  const now = nowIso();
  const [result] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO bookings
         (tutor_name, pet_name, pet_type, service_id, service_name, preferred_period, pet_breed, notes,
          address, distance_km, billed_distance_km, duration_min, estimated_price_cents, quote_json,
          status, created_at, updated_at, phone, phone_normalized, pet_species, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      now,
      phone ? phone.display : '',
      phone ? phone.normalized : '',
      species,
      'site'
    ),
    env.DB.prepare(
      `INSERT INTO booking_services
         (booking_id, service_id, service_name, category_label, price_label, position)
       SELECT (SELECT MAX(id) FROM bookings), id, name, category_label, price_label, 1
         FROM services
        WHERE id = ?`
    ).bind(service.id),
    env.DB.prepare(
      `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
       SELECT (SELECT MAX(id) FROM bookings),
              role,
              CASE WHEN role = 'motorista' THEN 'percent' ELSE 'fixed' END,
              CASE WHEN role = 'motorista' THEN 100 ELSE 0 END
         FROM service_roles
        WHERE service_id = ?`
    ).bind(service.id),
  ]);

  const id = Number(result.meta && result.meta.last_row_id);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Não foi possível registrar a solicitação.');
  }

  const pricing = buildBookingPricing([service], quote, null);
  const booking = {
    id,
    tutorName,
    phone: phone ? phone.display : '',
    petName,
    petType,
    serviceId: service.id,
    serviceName: service.name,
    services: pricing.services,
    preferredPeriod,
    petBreed,
    notes,
    address,
    quote,
    pricing: pricingSummary(pricing),
    priceCents: null,
    status: 'novo',
    source: 'site',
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

  const ip = clientIp(request);
  const emailRateKey = await sha256Hex(`${ip}|${email}`);
  const ipRateKey = await sha256Hex(`login-ip|${ip}`);
  const [attempt, ipAttempt] = await Promise.all([
    getLoginAttempt(env, emailRateKey),
    getLoginAttempt(env, ipRateKey),
  ]);
  const blockedAttempts = [
    loginAttemptBlocked(attempt, MAX_LOGIN_ATTEMPTS) ? attempt : null,
    loginAttemptBlocked(ipAttempt, MAX_LOGIN_ATTEMPTS_PER_IP) ? ipAttempt : null,
  ].filter(Boolean);
  if (blockedAttempts.length) {
    const retryAfterMs = Math.max(
      ...blockedAttempts.map((row) => row.window_start + LOGIN_WINDOW_MS - Date.now())
    );
    const error = new HttpError(
      429,
      'Muitas tentativas de login. Aguarde 15 minutos e tente novamente.',
      'RATE_LIMITED'
    );
    error.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    throw error;
  }

  await verifyTurnstile(env, request, body.turnstileToken);

  const admin = await env.DB.prepare('SELECT * FROM admins WHERE email = ?').bind(email).first();
  const hash = await hashPassword(
    password,
    admin ? admin.password_salt : DUMMY_PASSWORD_SALT,
    admin ? admin.password_iterations : PBKDF2_ITERATIONS
  );
  const passwordMatches = Boolean(admin && safeEqual(hash, admin.password_hash));
  if (!admin) safeEqual(hash, DUMMY_PASSWORD_HASH);
  if (!passwordMatches) {
    await recordLoginFailures(env, [emailRateKey, ipRateKey]);
    throw new HttpError(401, 'E-mail ou senha inválidos.', 'INVALID_CREDENTIALS');
  }

  if (admin.totp_enabled) {
    const totpCode = typeof body.totpCode === 'string' ? body.totpCode.trim() : '';
    if (!totpCode) {
      throw new HttpError(
        401,
        'Informe o código de verificação em duas etapas.',
        'TOTP_REQUIRED'
      );
    }
    const verification = await verifyTotpCode(
      admin.totp_secret,
      totpCode,
      Number(admin.totp_last_step) || 0
    );
    if (!verification.valid) {
      await recordLoginFailures(env, [emailRateKey, ipRateKey]);
      throw new HttpError(401, 'Código de autenticação inválido.', 'TOTP_INVALID');
    }
    await env.DB.prepare('UPDATE admins SET totp_last_step = ?, updated_at = ? WHERE id = ?')
      .bind(verification.step, nowIso(), admin.id)
      .run();
  } else {
    const secret = generateTotpSecret();
    await env.DB.prepare(
      `UPDATE admins
          SET totp_secret = ?, totp_enabled = 0, totp_last_step = 0, updated_at = ?
        WHERE id = ?`
    )
      .bind(secret, nowIso(), admin.id)
      .run();
    await clearLoginFailures(env, [emailRateKey, ipRateKey]);
    return json({
      ok: true,
      twoFactorSetupRequired: true,
      totp: {
        secret,
        otpauthUrl: buildTotpUri(secret, admin.email),
      },
    });
  }

  await clearLoginFailures(env, [emailRateKey, ipRateKey]);
  const cookie = await createAdminSessionCookie(env, request, url, admin, ip);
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
    { 'Set-Cookie': cookie }
  );
}

async function handleAdmin2faActivate(request, env, url) {
  assertSameOrigin(request, url);
  const body = await readJsonBody(request);
  const email = cleanText(body.email, 'E-mail', { required: true, max: 254 }).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const code = String(body.code ?? '').replace(/\D/g, '');
  if (!email || !password) {
    throw new HttpError(400, 'Informe e-mail e senha.');
  }
  if (password.length > 200) {
    throw new HttpError(400, 'Senha inválida.');
  }
  if (!/^\d{6}$/.test(code)) {
    throw new HttpError(400, 'Informe o código de 6 dígitos do aplicativo autenticador.', 'TOTP_INVALID');
  }

  const ip = clientIp(request);
  const emailRateKey = await sha256Hex(`${ip}|${email}`);
  const ipRateKey = await sha256Hex(`login-ip|${ip}`);
  const [attempt, ipAttempt] = await Promise.all([
    getLoginAttempt(env, emailRateKey),
    getLoginAttempt(env, ipRateKey),
  ]);
  const blockedAttempts = [
    loginAttemptBlocked(attempt, MAX_LOGIN_ATTEMPTS) ? attempt : null,
    loginAttemptBlocked(ipAttempt, MAX_LOGIN_ATTEMPTS_PER_IP) ? ipAttempt : null,
  ].filter(Boolean);
  if (blockedAttempts.length) {
    const retryAfterMs = Math.max(
      ...blockedAttempts.map((row) => row.window_start + LOGIN_WINDOW_MS - Date.now())
    );
    const error = new HttpError(
      429,
      'Muitas tentativas de login. Aguarde 15 minutos e tente novamente.',
      'RATE_LIMITED'
    );
    error.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    throw error;
  }

  const admin = await env.DB.prepare('SELECT * FROM admins WHERE email = ?').bind(email).first();
  const hash = await hashPassword(
    password,
    admin ? admin.password_salt : DUMMY_PASSWORD_SALT,
    admin ? admin.password_iterations : PBKDF2_ITERATIONS
  );
  const passwordMatches = Boolean(admin && safeEqual(hash, admin.password_hash));
  if (!admin) safeEqual(hash, DUMMY_PASSWORD_HASH);
  if (!passwordMatches) {
    await recordLoginFailures(env, [emailRateKey, ipRateKey]);
    throw new HttpError(401, 'E-mail ou senha inválidos.', 'INVALID_CREDENTIALS');
  }
  if (admin.totp_enabled) {
    throw new HttpError(409, 'A verificação em duas etapas já está ativa.', 'TOTP_ALREADY_ENABLED');
  }
  if (!admin.totp_secret) {
    throw new HttpError(
      400,
      'Solicite o login novamente para gerar o código de configuração.',
      'TOTP_SETUP_REQUIRED'
    );
  }

  const verification = await verifyTotpCode(admin.totp_secret, code, 0);
  if (!verification.valid) {
    await recordLoginFailures(env, [emailRateKey, ipRateKey]);
    throw new HttpError(400, 'Código de autenticação inválido.', 'TOTP_INVALID');
  }

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE admins
          SET totp_enabled = 1, totp_last_step = ?, updated_at = ?
        WHERE id = ?`
    ).bind(verification.step, nowIso(), admin.id),
    env.DB.prepare('DELETE FROM sessions WHERE admin_id = ?').bind(admin.id),
    env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(emailRateKey),
    env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(ipRateKey),
  ]);
  const cookie = await createAdminSessionCookie(env, request, url, admin, ip);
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
    { 'Set-Cookie': cookie }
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
           (name, species, category_label, categories, description, features, price_label, badge,
            featured, is_taxi, active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        payload.name,
        payload.species,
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
            SET name = ?, species = ?, category_label = ?, categories = ?, description = ?,
                features = ?, price_label = ?, badge = ?, featured = ?, is_taxi = ?, active = ?,
                sort_order = ?, updated_at = ?
          WHERE id = ?`
      ).bind(
        payload.name,
        payload.species,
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
    const tiers = normalizeTaxiTiers(body.tiers);
    if (!tiers) {
      throw new HttpError(
        400,
        'Informe as faixas de distância em ordem crescente, com distâncias e valores válidos.',
        'INVALID_TAXI_TIERS'
      );
    }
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
      ['taxi_tiers', JSON.stringify(tiers)],
      ['taxi_max_distance_km', String(tiers[tiers.length - 1].maxKm)],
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

const BOOKING_SELECT = `SELECT b.*, s.price_label AS service_price_label,
                               s.is_taxi AS service_is_taxi
                          FROM bookings b
                          LEFT JOIN services s ON s.id = b.service_id`;

async function rowsToBookings(env, rows) {
  // json_each recebe a lista em um único parâmetro: o D1 aceita no máximo 100 por consulta.
  const ids = JSON.stringify(rows.map((row) => row.id));
  const [recorded, collaborators, current, services] = await env.DB.batch([
    env.DB.prepare(
      'SELECT * FROM booking_roles WHERE booking_id IN (SELECT value FROM json_each(?))'
    ).bind(ids),
    env.DB.prepare(
      `SELECT bc.booking_id, bc.role, bc.amount_cents, c.id, c.name, c.active, c.phone
         FROM booking_collaborators bc
         JOIN collaborators c ON c.id = bc.collaborator_id
        WHERE bc.booking_id IN (SELECT value FROM json_each(?))
        ORDER BY c.id`
    ).bind(ids),
    env.DB.prepare('SELECT * FROM service_roles'),
    env.DB.prepare(
      `SELECT bs.booking_id, bs.service_id, bs.service_name, bs.category_label,
              bs.price_label, bs.position, s.is_taxi AS is_taxi,
              s.description AS service_description
         FROM booking_services bs
         LEFT JOIN services s ON s.id = bs.service_id
        WHERE bs.booking_id IN (SELECT value FROM json_each(?))
        ORDER BY bs.booking_id, bs.position, bs.id`
    ).bind(ids),
  ]);
  const recordedByBooking = Map.groupBy(recorded.results, (row) => row.booking_id);
  const collaboratorsByBooking = Map.groupBy(collaborators.results, (row) => row.booking_id);
  const servicesByBooking = Map.groupBy(services.results, (row) => row.booking_id);
  const currentByService = Map.groupBy(current.results, (row) => row.service_id);

  return rows.map((row) => {
    const bookingServices = (servicesByBooking.get(row.id) || []).map((item) => ({
      id: item.service_id,
      name: item.service_name,
      categoryLabel: item.category_label || '',
      description: item.service_description || '',
      priceLabel: item.price_label || '',
      isTaxi: Boolean(item.is_taxi) || isTaxiService({
        name: item.service_name,
        categoryLabel: item.category_label,
      }),
    }));
    const serviceIds = bookingServices.length
      ? [...new Set(bookingServices.map((item) => item.id).filter(Boolean))]
      : row.service_id
      ? [row.service_id]
      : [];
    return rowToBooking(row, {
      recordedRules: rowsToRules(recordedByBooking.get(row.id)),
      currentRules: mergeCurrentRulesForServices(currentByService, serviceIds),
      services: bookingServices,
      collaborators: (collaboratorsByBooking.get(row.id) || []).map((item) => {
        const phone = normalizeBrazilPhone(item.phone);
        return {
          id: item.id,
          name: item.name,
          active: Boolean(item.active),
          phone: item.phone || '',
          phoneNormalized: phone ? phone.normalized : '',
          role: item.role,
          amountCents: item.amount_cents,
        };
      }),
    });
  });
}

async function getBooking(env, id) {
  const row = await env.DB.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, 'Solicitação não encontrada.', 'NOT_FOUND');
  return (await rowsToBookings(env, [row]))[0];
}

function rowToBooking(
  row,
  { recordedRules, currentRules, collaborators, services = [] }
) {
  let quote = null;
  if (row.quote_json) {
    try {
      quote = JSON.parse(row.quote_json);
    } catch {
      quote = null;
    }
  }

  const concluded = row.status === 'concluido';
  const discountCents = Math.max(0, Number(row.discount_cents) || 0);
  const discountNote = row.discount_note || '';
  const totalCents =
    row.price_cents === null || row.price_cents === undefined
      ? null
      : Math.max(0, Number(row.price_cents) - discountCents);
  const baseRules = concluded
    ? recordedRules.length
      ? recordedRules
      : currentRules
    : currentRules.length
    ? currentRules
    : recordedRules;
  const recordedByRole = new Map(recordedRules.map((rule) => [rule.role, rule]));
  const savedByRole = Map.groupBy(collaborators, (collaborator) => collaborator.role);
  const savedTotal = (role) =>
    (savedByRole.get(role) || []).reduce((sum, item) => sum + item.amountCents, 0);

  const bookingServices = services.length
    ? services
    : [
        {
          id: row.service_id,
          name: row.service_name,
          categoryLabel: '',
          priceLabel: row.service_price_label || '',
          isTaxi:
            Boolean(row.service_is_taxi) ||
            isTaxiService({ name: row.service_name, categoryLabel: '' }),
        },
      ];
  const pricing = buildBookingPricing(bookingServices, quote, row.estimated_price_cents);

  // Motorista recebe 100% do Táxi Pet. Banhista e tosador têm repasse manual,
  // gravado em booking_roles como valor fixo ao salvar a solicitação.
  const rules = ROLES.filter((role) => baseRules.some((rule) => rule.role === role)).map(
    (role) => {
      if (role === 'motorista') {
        return { role, commissionType: 'percent', commissionValue: 100, autoTaxi: true };
      }
      const savedValue = savedTotal(role);
      const recorded = recordedByRole.get(role);
      const fallback =
        recorded && recorded.commissionType === 'fixed' ? recorded.commissionValue : 0;
      return {
        role,
        commissionType: 'fixed',
        commissionValue: savedByRole.has(role) ? savedValue : fallback,
        manual: true,
      };
    }
  );

  const assignments = rules.map((rule) => {
    let saved = savedByRole.get(rule.role) || [];
    if (rule.role === 'motorista' && !concluded && totalCents !== null && saved.length) {
      // Em solicitações abertas, o motorista recebe sempre 100% do Táxi Pet.
      const taxiTotalCents = getTaxiPayoutCents(pricing, totalCents);
      const share = Math.floor(taxiTotalCents / saved.length);
      const remainder = taxiTotalCents % saved.length;
      saved = saved.map((item, index) => ({
        ...item,
        amountCents: share + (index < remainder ? 1 : 0),
      }));
    }
    return {
      ...rule,
      collaborators: saved.map(
        ({ id, name, active, phone, phoneNormalized, amountCents }) => ({
          id,
          name,
          active,
          phone: phone || '',
          phoneNormalized: phoneNormalized || '',
          amountCents,
        })
      ),
    };
  });

  const booking = {
    id: row.id,
    tutorName: row.tutor_name,
    phone: row.phone || '',
    phoneNormalized: row.phone_normalized || '',
    petName: row.pet_name,
    petType: row.pet_type,
    petSpecies: row.pet_species || '',
    petSize: row.pet_size || '',
    serviceId: row.service_id,
    serviceName: row.service_name,
    services: pricing.services,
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
    discountCents,
    discountNote,
    totalCents,
    pricing: pricingSummary(pricing),
    rules,
    assignments,
    quote,
    status: row.status,
    source: row.source || 'site',
    bookingDate: row.booking_date || '',
    bookingTime: row.booking_time || '',
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  booking.clientConfirmationMessage = buildClientConfirmationWhatsAppMessage(booking);
  booking.driverDispatchMessage = pricing.hasTaxi ? buildDriverDispatchWhatsAppMessage(booking) : '';
  return booking;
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
  const priceCents = parseCents(body.priceCents, 'Valor dos serviços');
  const discountCents =
    body.discountCents === undefined || body.discountCents === null || body.discountCents === ''
      ? 0
      : parseCents(body.discountCents, 'Desconto');
  validateBookingPrice(booking.pricing, priceCents, { discountCents });
  if (discountCents > priceCents) {
    throw new HttpError(
      400,
      `O desconto não pode ser maior que o valor dos serviços (${formatBRL(priceCents)}).`,
      'DISCOUNT_TOO_HIGH'
    );
  }
  const discountNote =
    discountCents > 0
      ? cleanText(body.discountNote, 'Promoção / voucher', { max: 120 })
      : '';
  const totalCents = priceCents - discountCents;
  const team = new Map(
    (await listCollaborators(env)).map((collaborator) => [collaborator.id, collaborator])
  );
  const rawRoleAmounts =
    body.roleAmounts && typeof body.roleAmounts === 'object' && !Array.isArray(body.roleAmounts)
      ? body.roleAmounts
      : {};

  const collaboratorsByRole = new Map();
  const roleTotals = new Map();
  for (const { role } of booking.rules) {
    const requested = body.collaborators && body.collaborators[role];
    const ids = [...new Set(Array.isArray(requested) ? requested.map(Number) : [])];
    if (!ids.length) {
      throw new HttpError(400, `Selecione ao menos um responsável: ${ROLE_LABELS[role]}.`);
    }
    if (role === 'motorista') {
      roleTotals.set(role, getTaxiPayoutCents(booking.pricing, totalCents));
    } else {
      const rawAmount = rawRoleAmounts[role];
      if (rawAmount === undefined || rawAmount === null || rawAmount === '') {
        throw new HttpError(
          400,
          `Informe o valor do repasse do ${ROLE_LABELS[role].toLowerCase()}.`,
          'ROLE_AMOUNT_REQUIRED'
        );
      }
      roleTotals.set(role, parseCents(rawAmount, `Repasse (${ROLE_LABELS[role]})`));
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

  const assignments = computeAssignments(roleTotals, booking.rules, collaboratorsByRole);
  assertPayoutsFitPrice(totalCents, assignments);
  await env.DB.batch([
    ...assignmentStatements(env, id, assignments),
    env.DB.prepare(
      `UPDATE bookings
          SET price_cents = ?, discount_cents = ?, discount_note = ?, updated_at = ?
        WHERE id = ?`
    ).bind(priceCents, discountCents, discountNote, nowIso(), id),
  ]);
  const updated = await getBooking(env, id);
  await syncBookingToGoogleCalendarSafely(env, updated);
  return json({ ok: true, booking: updated });
}

async function handleAdminBookingServices(request, env, url, id) {
  assertSameOrigin(request, url);
  const booking = await getBooking(env, id);
  if (booking.status === 'concluido') {
    throw new HttpError(
      409,
      'Solicitação concluída não pode ter os serviços alterados. Reabra a solicitação antes de editar.',
      'BOOKING_SERVICES_LOCKED'
    );
  }
  if (booking.status === 'cancelado') {
    throw new HttpError(
      400,
      'Reabra a solicitação cancelada antes de alterar os serviços.'
    );
  }

  const body = await readJsonBody(request);
  const rawIds = Array.isArray(body.serviceIds) ? body.serviceIds : [];
  if (!rawIds.length) throw new HttpError(400, 'Selecione ao menos um serviço.');
  if (rawIds.length > 8) throw new HttpError(400, 'Selecione no máximo 8 serviços.');
  const serviceIds = [];
  for (const rawId of rawIds) {
    const serviceId = Number(rawId);
    if (!Number.isInteger(serviceId) || serviceId <= 0) {
      throw new HttpError(400, 'Serviço inválido.');
    }
    if (!serviceIds.includes(serviceId)) serviceIds.push(serviceId);
  }

  const [serviceRows, roleRows, collaboratorRows] = await env.DB.batch([
    env.DB.prepare(
      'SELECT * FROM services WHERE active = 1 AND id IN (SELECT value FROM json_each(?))'
    ).bind(JSON.stringify(serviceIds)),
    env.DB.prepare(
      'SELECT * FROM service_roles WHERE service_id IN (SELECT value FROM json_each(?))'
    ).bind(JSON.stringify(serviceIds)),
    env.DB.prepare(
      `SELECT role, collaborator_id, amount_cents
         FROM booking_collaborators
        WHERE booking_id = ?`
    ).bind(id),
  ]);
  const serviceById = new Map(
    (serviceRows.results || []).map((row) => [row.id, rowToService(row, false)])
  );
  if (serviceIds.some((serviceId) => !serviceById.has(serviceId))) {
    throw new HttpError(
      400,
      'Um dos serviços selecionados não está disponível. Atualize a página e tente novamente.'
    );
  }
  const services = serviceIds.map((serviceId) => serviceById.get(serviceId));
  const species = booking.petSpecies || speciesFromPetType(booking.petType);
  const incompatible = services.find((service) => !serviceSupportsSpecies(service, species));
  if (incompatible) {
    throw new HttpError(
      400,
      `O serviço “${incompatible.name}” não está disponível para ${SPECIES_LABELS[species].toLowerCase()}.`,
      'SERVICE_SPECIES_MISMATCH'
    );
  }
  const hasTaxi = services.some((service) => service.isTaxi);
  const hadTaxi = Boolean(booking.pricing && booking.pricing.hasTaxi);
  if (hasTaxi && !hadTaxi && !booking.quote) {
    throw new HttpError(
      400,
      'Para incluir o Táxi Pet, a solicitação precisa ter um endereço e uma rota calculados.',
      'TAXI_ROUTE_REQUIRED'
    );
  }

  const newRules = normalizeRecordedRules(mergeRulesByRole(roleRows.results || []));
  if (!newRules.length) {
    throw new HttpError(400, 'Os serviços selecionados não têm funções configuradas.');
  }
  const newRoles = new Set(newRules.map((rule) => rule.role));
  const retainedCollaborators = (collaboratorRows.results || []).filter((row) =>
    newRoles.has(row.role)
  );
  const now = nowIso();
  const keepTaxi = hasTaxi;
  const statements = [
    env.DB.prepare('DELETE FROM booking_services WHERE booking_id = ?').bind(id),
    ...services.map((service, index) =>
      env.DB.prepare(
        `INSERT INTO booking_services
           (booking_id, service_id, service_name, category_label, price_label, position)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        service.id,
        service.name,
        service.categoryLabel || '',
        service.priceLabel || '',
        index + 1
      )
    ),
    env.DB.prepare('DELETE FROM booking_collaborators WHERE booking_id = ?').bind(id),
    env.DB.prepare('DELETE FROM booking_roles WHERE booking_id = ?').bind(id),
    ...newRules.map((rule) =>
      env.DB.prepare(
        `INSERT INTO booking_roles (booking_id, role, commission_type, commission_value)
         VALUES (?, ?, ?, ?)`
      ).bind(id, rule.role, rule.commissionType, rule.commissionValue)
    ),
    ...retainedCollaborators.map((row) =>
      env.DB.prepare(
        `INSERT INTO booking_collaborators (booking_id, role, collaborator_id, amount_cents)
         VALUES (?, ?, ?, ?)`
      ).bind(id, row.role, row.collaborator_id, row.amount_cents)
    ),
    env.DB.prepare(
      `UPDATE bookings
          SET service_id = ?, service_name = ?, price_cents = NULL,
              address = ?, distance_km = ?, billed_distance_km = ?, duration_min = ?,
              estimated_price_cents = ?, quote_json = ?, updated_at = ?
        WHERE id = ?`
    ).bind(
      services[0].id,
      services.map((service) => service.name).join(' + '),
      keepTaxi ? booking.address || '' : '',
      keepTaxi ? booking.distanceKm ?? null : null,
      keepTaxi ? booking.billedDistanceKm ?? null : null,
      keepTaxi ? booking.durationMin ?? null : null,
      keepTaxi ? booking.estimatedPriceCents ?? null : null,
      keepTaxi && booking.quote ? JSON.stringify(booking.quote) : null,
      now,
      id
    ),
  ];
  await env.DB.batch(statements);
  const updated = await getBooking(env, id);
  await syncBookingToGoogleCalendarSafely(env, updated);
  return json({ ok: true, booking: updated });
}

async function handleAdminBookings(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/api/admin/bookings' && method === 'GET') {
    const requestedStatus = String(url.searchParams.get('status') || '').trim();
    const statusFilter = requestedStatus && requestedStatus !== 'todos' ? requestedStatus : '';
    if (statusFilter && !BOOKING_STATUSES.includes(statusFilter)) {
      throw new HttpError(400, 'Status inválido.');
    }
    const rows = statusFilter
      ? await env.DB.prepare(
          `${BOOKING_SELECT}
            WHERE b.status = ?
            ORDER BY b.created_at DESC, b.id DESC
            LIMIT 100`
        )
          .bind(statusFilter)
          .all()
      : await env.DB.prepare(
          `${BOOKING_SELECT} ORDER BY b.created_at DESC, b.id DESC LIMIT 100`
        ).all();
    return json({ ok: true, bookings: await rowsToBookings(env, rows.results) });
  }

  const assignmentMatch = path.match(/^\/api\/admin\/bookings\/(\d+)\/assignment$/);
  if (assignmentMatch && method === 'PUT') {
    return await handleAdminBookingAssignment(request, env, url, Number(assignmentMatch[1]));
  }

  const servicesMatch = path.match(/^\/api\/admin\/bookings\/(\d+)\/services$/);
  if (servicesMatch && method === 'PUT') {
    return await handleAdminBookingServices(request, env, url, Number(servicesMatch[1]));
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
      assertPayoutsFitPrice(booking.totalCents ?? booking.priceCents, booking.assignments);
      completedAt = now;
      statements.push(...assignmentStatements(env, id, booking.assignments));
    }

    statements.push(
      env.DB.prepare(
        'UPDATE bookings SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?'
      ).bind(status, completedAt, now, id)
    );
    await env.DB.batch(statements);
    const updated = await getBooking(env, id);
    await syncBookingToGoogleCalendarSafely(env, updated);
    return json({ ok: true, booking: updated });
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
    storeCents: 0,
    byRole: { banhista: 0, tosador: 0, motorista: 0 },
  };
  const collaborators = new Map();

  const bookings = (await rowsToBookings(env, rows.results)).map((booking) => {
    const servicePriceCents = booking.priceCents ?? booking.estimatedPriceCents ?? 0;
    const priceCents = booking.totalCents ?? servicePriceCents;
    const payouts = new Map();
    let bookingPayoutsCents = 0;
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
        bookingPayoutsCents += amountCents;
      }
    }
    const storeCents = Math.max(0, priceCents - bookingPayoutsCents);
    totals.revenueCents += priceCents;
    totals.storeCents += storeCents;
    return {
      id: booking.id,
      completedAt: booking.completedAt,
      tutorName: booking.tutorName,
      petName: booking.petName,
      serviceName: booking.serviceName,
      servicePriceCents,
      priceCents,
      discountCents: Number(booking.discountCents) || 0,
      discountNote: booking.discountNote || '',
      payoutsCents: bookingPayoutsCents,
      storeCents,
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
        headers: {
          Allow: 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          ...BASE_HEADERS,
        },
      });
    }

    const path = url.pathname.replace(/\/+$/, '') || '/';

    // Rotas públicas
    if (path === '/api/services' && method === 'GET') {
      return await handlePublicServices(request, env, url);
    }
    if (path === '/api/taxi/quote' && method === 'POST') return await handleTaxiQuote(request, env);
    if (path === '/api/cep' && method === 'GET') return await handleCepLookup(request, env, url);
    if (path === '/api/bookings') {
      throw new HttpError(
        410,
        'O formulário antigo foi desativado. Use a agenda online em /agenda.',
        'ENDPOINT_DISABLED'
      );
    }
    if (path === '/api/agenda/config' && method === 'GET') {
      return await handleAgendaConfig(request, env);
    }
    if (path === '/api/agenda/days' && method === 'GET') {
      return await handleAgendaDays(request, env, url);
    }
    if (path === '/api/agenda/availability' && method === 'GET') {
      return await handleAgendaAvailability(request, env, url);
    }
    if (path === '/api/agenda/client' && method === 'GET') {
      return await handleAgendaClientLookup(request, env, url);
    }
    if (path === '/api/agenda/phone-otp/request' && method === 'POST') {
      return await handlePhoneOtpRequest(request, env, url);
    }
    if (path === '/api/agenda/phone-otp/verify' && method === 'POST') {
      return await handlePhoneOtpVerify(request, env, url);
    }
    if (path === '/api/agenda/challenge' && method === 'POST') {
      return await handleAgendaChallenge(request, env, url);
    }
    if (path === '/api/agenda/bookings' && method === 'POST') {
      return await handleCreateAgendaBooking(request, env, url);
    }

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
    if (path === '/api/admin/2fa/activate' && method === 'POST') {
      return await handleAdmin2faActivate(request, env, url);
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
      if (path.startsWith('/api/admin/schedule')) {
        return await handleAdminSchedule(request, env, url);
      }
      if (path.startsWith('/api/admin/bookings')) {
        return await handleAdminBookings(request, env, url);
      }
    }

    throw new HttpError(404, 'Rota não encontrada.', 'NOT_FOUND');
  } catch (error) {
    if (error instanceof HttpError) {
      const headers = {};
      if (error.retryAfterSeconds) {
        headers['Retry-After'] = String(Math.max(1, Math.ceil(error.retryAfterSeconds)));
      }
      return errorJson(error.message, error.status, error.code, headers);
    }
    console.error('Erro inesperado na API:', error);
    return errorJson('Erro interno. Tente novamente em instantes.', 500, 'INTERNAL_ERROR');
  }
}

/* --------------------------------------------------------------------------
   Entrada do Worker
   -------------------------------------------------------------------------- */

export { easterSunday, getHolidaysForYear, holidayForDate };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }

    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      return withSecurityHeaders(response, url);
    }

    return withSecurityHeaders(new Response('Not found', { status: 404 }), url);
  },
};
