/* ==========================================================================
   MS Estética Animal — Painel Administrativo (D1 + API do Worker)
   ========================================================================== */

const state = {
  admin: null,
  loginPassword: '',
  currentTab: 'services',
  services: [],
  collaborators: [],
  taxiSettings: null,
  bookings: [],
  bookingStatusFilter: 'todos',
  schedule: null,
  assignment: null,
  bookingServices: null,
  finance: null,
  turnstileSiteKey: '',
  turnstileWidgetId: null,
  turnstileToken: '',
  turnstileInitPromise: null,
  twoFactorMode: '',
  twoFactorSetup: null,
};

const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];
const WEEKDAY_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const BOOKING_STATUS_LABELS = {
  novo: 'Novo',
  aguardando_confirmacao: 'Aguardando confirmação do cliente',
  confirmado: 'Confirmado pelo cliente',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

const ROLE_LABELS = {
  banhista: 'Banhista',
  tosador: 'Tosador',
  motorista: 'Motorista',
};

const SERVICE_SPECIES_LABELS = {
  cao: 'Cães',
  gato: 'Gatos',
  ambos: 'Cães e gatos',
};

const DEFAULT_TAXI_TIERS = [
  { maxKm: 5, priceCents: 1500 },
  { maxKm: 10, priceCents: 2000 },
  { maxKm: 15, priceCents: 3000 },
];

const ui = {};

const currencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function formatBRL(cents) {
  return currencyFormatter.format((Number(cents) || 0) / 100);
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

function makeEl(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function normalizeWhatsAppNumber(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 || digits.length === 13) {
    return digits.startsWith('55') ? digits : '';
  }
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return '';
}

function whatsAppUrl(number, message) {
  const digits = normalizeWhatsAppNumber(number);
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message || '')}`;
}

function bookingTotalCents(booking) {
  if (!booking) return null;
  if (booking.totalCents !== undefined) return booking.totalCents;
  if (booking.priceCents === null || booking.priceCents === undefined) return null;
  return Math.max(0, Number(booking.priceCents) - (Number(booking.discountCents) || 0));
}

function bookingHasTaxi(booking) {
  return Boolean(
    (booking.pricing && booking.pricing.hasTaxi) ||
      booking.quote ||
      booking.address ||
      (Array.isArray(booking.services) && booking.services.some((service) => service.isTaxi))
  );
}

function createBookingMessaging(booking) {
  const blocks = [];

  if (booking.status === 'aguardando_confirmacao') {
    const box = makeEl('div', 'booking-whatsapp');
    box.appendChild(makeEl('strong', '', 'Confirmação do cliente pelo WhatsApp'));
    const number = booking.phoneNormalized || normalizeWhatsAppNumber(booking.phone);
    if (booking.clientConfirmationMessage && number) {
      const link = makeEl(
        'a',
        'btn-admin btn-admin-whatsapp btn-admin-sm',
        'Enviar WhatsApp para o cliente'
      );
      link.href = whatsAppUrl(number, booking.clientConfirmationMessage);
      link.target = '_blank';
      link.rel = 'noopener';
      box.appendChild(link);
      box.appendChild(
        makeEl(
          'p',
          'admin-hint',
          'Mensagem pronta com pet, serviços, data/horário e pedido de confirmação do serviço.'
        )
      );
    } else {
      box.appendChild(
        makeEl('p', 'admin-hint', 'Cliente sem telefone cadastrado para enviar a confirmação.')
      );
    }
    blocks.push(box);
  }

  if (bookingHasTaxi(booking) && ['confirmado', 'em_andamento'].includes(booking.status)) {
    const box = makeEl('div', 'booking-whatsapp');
    box.appendChild(makeEl('strong', '', 'Enviar serviço ao motorista do Táxi Pet'));
    const driverAssignment = (booking.assignments || []).find(({ role }) => role === 'motorista');
    const drivers = driverAssignment ? driverAssignment.collaborators : [];
    let sentLink = false;

    if (!drivers.length) {
      box.appendChild(
        makeEl(
          'p',
          'admin-hint',
          'Defina o motorista responsável em “Definir responsáveis e valor” para liberar o envio.'
        )
      );
    } else if (booking.priceCents === null || booking.priceCents === undefined) {
      box.appendChild(
        makeEl(
          'p',
          'admin-hint',
          'Defina o valor final em “Definir responsáveis e valor” para enviar o valor total ao motorista.'
        )
      );
    } else {
      drivers.forEach((driver) => {
        const number = driver.phoneNormalized || normalizeWhatsAppNumber(driver.phone);
        if (!number) {
          box.appendChild(
            makeEl(
              'p',
              'admin-hint',
              `Motorista ${driver.name} sem telefone cadastrado na aba Equipe.`
            )
          );
          return;
        }
        if (!booking.driverDispatchMessage) return;
        const link = makeEl(
          'a',
          'btn-admin btn-admin-whatsapp btn-admin-sm',
          drivers.length === 1 ? 'Enviar dados ao motorista pelo WhatsApp' : `Enviar ao motorista ${driver.name}`
        );
        link.href = whatsAppUrl(number, booking.driverDispatchMessage);
        link.target = '_blank';
        link.rel = 'noopener';
        box.appendChild(link);
        sentLink = true;
      });
      if (sentLink) {
        box.appendChild(
          makeEl(
            'p',
            'admin-hint',
            'A mensagem inclui tutor, telefone de contato, endereço, tipo de animal, descrição dos serviços e valor total a ser cobrado.'
          )
        );
      }
    }
    blocks.push(box);
  }

  if (!blocks.length) return null;
  const container = makeEl('div', 'booking-messaging');
  blocks.forEach((block) => container.appendChild(block));
  return container;
}

function showAlert(element, message, type = 'error') {
  if (!element) return;
  element.textContent = message || '';
  element.className = `admin-alert admin-alert-${type}`;
  element.hidden = !message;
}

function setBusy(button, busy, busyText = 'Aguarde...') {
  if (!button) return;
  if (!button.dataset.idleText) button.dataset.idleText = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? busyText : button.dataset.idleText;
}

let toastTimer = null;

function showToast(message, type = 'success') {
  if (!ui.toast) return;
  ui.toast.textContent = message;
  ui.toast.className = `admin-toast is-${type}`;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.hidden = true;
  }, 3500);
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  const options = { method, headers, credentials: 'same-origin' };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.ok === false) {
    const error = new Error((data && data.error) || 'Erro ao comunicar com o servidor.');
    error.status = response.status;
    error.code = data && data.code;
    throw error;
  }
  return data;
}

/* --------------------------------------------------------------------------
   Navegação entre telas
   -------------------------------------------------------------------------- */

function loadAdminScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Falha ao carregar script.')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Falha ao carregar script.'));
    document.head.appendChild(script);
  });
}

function initAdminTurnstile() {
  if (state.turnstileWidgetId !== null) return Promise.resolve();
  if (state.turnstileInitPromise) return state.turnstileInitPromise;
  state.turnstileInitPromise = (async () => {
    try {
      const config = await api('/api/agenda/config');
      const siteKey = config.turnstileSiteKey || '';
      if (!siteKey) return;
      state.turnstileSiteKey = siteKey;
      const container = ui.loginTurnstileContainer;
      if (!container) return;
      container.hidden = false;
      container.textContent = 'Carregando verificação de segurança...';
      await loadAdminScriptOnce(
        'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      );
      if (!window.turnstile) throw new Error('turnstile indisponível');
      container.replaceChildren();
      state.turnstileWidgetId = window.turnstile.render(container, {
        sitekey: siteKey,
        callback: (token) => {
          state.turnstileToken = token || '';
        },
        'expired-callback': () => {
          state.turnstileToken = '';
        },
        'error-callback': () => {
          state.turnstileToken = '';
        },
      });
    } catch {
      const container = ui.loginTurnstileContainer;
      if (container) {
        container.hidden = false;
        container.textContent =
          'Não foi possível carregar a verificação de segurança. Recarregue a página.';
      }
      state.turnstileInitPromise = null;
    }
  })();
  return state.turnstileInitPromise;
}

function getAdminTurnstileToken() {
  if (!state.turnstileSiteKey) return '';
  if (state.turnstileToken) return state.turnstileToken;
  if (window.turnstile && state.turnstileWidgetId !== null) {
    try {
      const token = window.turnstile.getResponse(state.turnstileWidgetId);
      if (token) {
        state.turnstileToken = token;
        return token;
      }
    } catch {
      // widget ainda não pronto
    }
  }
  return '';
}

function resetAdminTurnstile() {
  state.turnstileToken = '';
  if (window.turnstile && state.turnstileWidgetId !== null) {
    try {
      window.turnstile.reset(state.turnstileWidgetId);
    } catch {
      // ignora se o widget não estiver mais na página
    }
  }
}

function showView(name) {
  ['loading', 'login', 'force-password', 'dashboard'].forEach((view) => {
    const element = document.getElementById(`view-${view}`);
    if (element) element.hidden = view !== name;
  });

  if (ui.userArea) {
    ui.userArea.hidden = name === 'login' || name === 'loading';
  }
  if (name === 'login') initAdminTurnstile();
}

function getModals() {
  return [
    ui.serviceModal,
    ui.collaboratorModal,
    ui.assignmentModal,
    ui.bookingServicesModal,
    ui.passwordModal,
  ];
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.hidden = true;
  if (getModals().every((item) => item.hidden)) document.body.style.overflow = '';
}

function closeAllModals() {
  getModals().forEach((modal) => {
    modal.hidden = true;
  });
  document.body.style.overflow = '';
}

function handleAuthError(error, alertElement = null) {
  if (error && error.status === 401) {
    state.admin = null;
    closeAllModals();
    showView('login');
    showAlert(ui.loginError, 'Sua sessão expirou. Entre novamente.');
    if (ui.loginEmail) ui.loginEmail.focus();
    return true;
  }

  const message = (error && error.message) || 'Não foi possível concluir a ação.';
  if (alertElement) showAlert(alertElement, message, 'error');
  else showToast(message, 'error');
  return false;
}

/* --------------------------------------------------------------------------
   Autenticação
   -------------------------------------------------------------------------- */

function onAuthenticated() {
  ui.adminEmail.textContent = state.admin.email;
  ui.changePasswordBtn.hidden = Boolean(state.admin.mustChangePassword);

  if (state.admin.mustChangePassword) {
    showView('force-password');
    ui.forceCurrentPassword.value = state.loginPassword || '';
    ui.forceNewPassword.value = '';
    ui.forceConfirmPassword.value = '';
    showAlert(ui.forcePasswordError, '');
    setTimeout(() => ui.forceNewPassword.focus(), 50);
    return;
  }

  showView('dashboard');
  switchTab('services');
}

async function bootstrap() {
  try {
    const data = await api('/api/admin/session');
    state.admin = data.admin;
    onAuthenticated();
  } catch (error) {
    state.admin = null;
    showView('login');
    if (error && error.status && error.status !== 401) {
      showAlert(ui.loginError, error.message);
    }
  }
}

function setLoginButtonText(text) {
  if (!ui.loginSubmit) return;
  ui.loginSubmit.dataset.idleText = text;
  ui.loginSubmit.textContent = text;
}

function resetTwoFactorUI() {
  state.twoFactorMode = '';
  state.twoFactorSetup = null;
  if (ui.loginTotpField) ui.loginTotpField.hidden = true;
  if (ui.login2faSetup) ui.login2faSetup.hidden = true;
  if (ui.loginTotpCode) ui.loginTotpCode.value = '';
  if (ui.login2faSecret) ui.login2faSecret.textContent = '';
  if (ui.login2faLink) ui.login2faLink.href = '#';
  if (ui.loginTurnstileContainer && state.turnstileSiteKey) {
    ui.loginTurnstileContainer.hidden = false;
  }
  setLoginButtonText('Entrar no painel');
}

function showTwoFactorSetup(totp) {
  state.twoFactorMode = 'setup';
  state.twoFactorSetup = totp;
  if (ui.loginTotpField) ui.loginTotpField.hidden = false;
  if (ui.login2faSetup) ui.login2faSetup.hidden = false;
  if (ui.login2faSecret) {
    ui.login2faSecret.textContent = String(totp.secret || '')
      .replace(/(.{4})/g, '$1 ')
      .trim();
  }
  if (ui.login2faLink) ui.login2faLink.href = totp.otpauthUrl || '#';
  if (ui.loginTurnstileContainer) ui.loginTurnstileContainer.hidden = true;
  if (ui.loginTotpCode) {
    ui.loginTotpCode.value = '';
    setTimeout(() => ui.loginTotpCode.focus(), 50);
  }
  setLoginButtonText('Ativar 2FA e entrar');
}

function showTwoFactorVerify() {
  state.twoFactorMode = 'verify';
  state.twoFactorSetup = null;
  if (ui.loginTotpField) ui.loginTotpField.hidden = false;
  if (ui.login2faSetup) ui.login2faSetup.hidden = true;
  if (ui.loginTurnstileContainer && state.turnstileSiteKey) {
    ui.loginTurnstileContainer.hidden = false;
  }
  if (ui.loginTotpCode) {
    ui.loginTotpCode.value = '';
    setTimeout(() => ui.loginTotpCode.focus(), 50);
  }
  setLoginButtonText('Confirmar código e entrar');
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  showAlert(ui.loginError, '');

  const email = ui.loginEmail.value.trim();
  const password = ui.loginPassword.value;
  if (!email || !password) {
    showAlert(ui.loginError, 'Informe e-mail e senha.');
    return;
  }
  const totpCode = ui.loginTotpCode ? ui.loginTotpCode.value.replace(/\D/g, '') : '';

  if (state.twoFactorMode === 'setup') {
    if (!/^\d{6}$/.test(totpCode)) {
      showAlert(ui.loginError, 'Informe o código de 6 dígitos gerado pelo aplicativo autenticador.');
      if (ui.loginTotpCode) ui.loginTotpCode.focus();
      return;
    }
    setBusy(ui.loginSubmit, true, 'Ativando 2FA...');
    try {
      const data = await api('/api/admin/2fa/activate', {
        method: 'POST',
        body: { email, password, code: totpCode },
      });
      state.admin = data.admin;
      state.loginPassword = password;
      ui.loginForm.reset();
      resetTwoFactorUI();
      resetAdminTurnstile();
      onAuthenticated();
    } catch (error) {
      showAlert(ui.loginError, error.message);
    } finally {
      setBusy(ui.loginSubmit, false);
    }
    return;
  }

  if (state.twoFactorMode === 'verify' && !/^\d{6}$/.test(totpCode)) {
    showAlert(ui.loginError, 'Informe o código de 6 dígitos do aplicativo autenticador.');
    if (ui.loginTotpCode) ui.loginTotpCode.focus();
    return;
  }

  if (state.turnstileInitPromise) await state.turnstileInitPromise;
  const turnstileToken = getAdminTurnstileToken();
  if (state.turnstileSiteKey && !turnstileToken) {
    showAlert(ui.loginError, 'Confirme a verificação de segurança antes de entrar.');
    return;
  }

  setBusy(ui.loginSubmit, true, 'Entrando...');
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: {
        email,
        password,
        turnstileToken,
        totpCode: state.twoFactorMode === 'verify' ? totpCode : '',
      },
    });
    if (data.twoFactorSetupRequired && data.totp) {
      resetAdminTurnstile();
      showTwoFactorSetup(data.totp);
      showAlert(ui.loginError, '');
      return;
    }
    state.admin = data.admin;
    state.loginPassword = password;
    ui.loginForm.reset();
    resetTwoFactorUI();
    resetAdminTurnstile();
    onAuthenticated();
  } catch (error) {
    if (error.code === 'TOTP_REQUIRED') {
      resetAdminTurnstile();
      showTwoFactorVerify();
      showAlert(
        ui.loginError,
        'Digite o código de 6 dígitos do aplicativo autenticador para concluir o login.'
      );
      return;
    }
    resetAdminTurnstile();
    showAlert(ui.loginError, error.message);
  } finally {
    setBusy(ui.loginSubmit, false);
  }
}

async function handleForcePasswordSubmit(event) {
  event.preventDefault();
  showAlert(ui.forcePasswordError, '');

  const currentPassword = ui.forceCurrentPassword.value;
  const newPassword = ui.forceNewPassword.value;
  const confirmPassword = ui.forceConfirmPassword.value;

  if (newPassword.length < 8) {
    showAlert(ui.forcePasswordError, 'A nova senha deve ter pelo menos 8 caracteres.');
    return;
  }
  if (newPassword !== confirmPassword) {
    showAlert(ui.forcePasswordError, 'A confirmação não corresponde à nova senha.');
    return;
  }

  setBusy(ui.forcePasswordSubmit, true, 'Salvando...');
  try {
    await api('/api/admin/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    state.admin.mustChangePassword = false;
    state.loginPassword = '';
    ui.changePasswordBtn.hidden = false;
    ui.forcePasswordForm.reset();
    showToast('Senha alterada com sucesso.');
    showView('dashboard');
    switchTab('services');
  } catch (error) {
    handleAuthError(error, ui.forcePasswordError);
  } finally {
    setBusy(ui.forcePasswordSubmit, false);
  }
}

function openPasswordModal() {
  if (!ui.changePasswordForm) return;
  ui.changePasswordForm.reset();
  showAlert(ui.changePasswordError, '');
  openModal('password-modal');
  setTimeout(() => ui.changeCurrentPassword.focus(), 50);
}

async function handleChangePasswordSubmit(event) {
  event.preventDefault();
  showAlert(ui.changePasswordError, '');

  const currentPassword = ui.changeCurrentPassword.value;
  const newPassword = ui.changeNewPassword.value;
  const confirmPassword = ui.changeConfirmPassword.value;

  if (newPassword.length < 8) {
    showAlert(ui.changePasswordError, 'A nova senha deve ter pelo menos 8 caracteres.');
    return;
  }
  if (newPassword !== confirmPassword) {
    showAlert(ui.changePasswordError, 'A confirmação não corresponde à nova senha.');
    return;
  }

  setBusy(ui.changePasswordSubmit, true, 'Salvando...');
  try {
    await api('/api/admin/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    closeModal('password-modal');
    ui.changePasswordForm.reset();
    showToast('Senha alterada com sucesso.');
  } catch (error) {
    handleAuthError(error, ui.changePasswordError);
  } finally {
    setBusy(ui.changePasswordSubmit, false);
  }
}

async function handleLogout() {
  try {
    await api('/api/admin/logout', { method: 'POST' });
  } catch {
    // A sessão local é encerrada de qualquer forma
  }
  state.admin = null;
  state.loginPassword = '';
  state.services = [];
  state.collaborators = [];
  state.bookings = [];
  state.bookingStatusFilter = 'todos';
  if (ui.bookingsStatusFilter) ui.bookingsStatusFilter.value = 'todos';
  state.schedule = null;
  state.taxiSettings = null;
  state.assignment = null;
  state.finance = null;
  resetAdminTurnstile();
  resetTwoFactorUI();
  closeAllModals();
  showView('login');
  showAlert(ui.loginError, '');
  ui.loginEmail.focus();
}

/* --------------------------------------------------------------------------
   Abas
   -------------------------------------------------------------------------- */

function switchTab(tabName) {
  state.currentTab = tabName;

  document.querySelectorAll('[data-admin-tab]').forEach((button) => {
    button.classList.toggle('active', button.dataset.adminTab === tabName);
  });

  const panels = {
    services: document.getElementById('panel-services'),
    collaborators: document.getElementById('panel-collaborators'),
    bookings: document.getElementById('panel-bookings'),
    schedule: document.getElementById('panel-schedule'),
    finance: document.getElementById('panel-finance'),
    taxi: document.getElementById('panel-taxi'),
  };

  Object.entries(panels).forEach(([name, panel]) => {
    if (panel) panel.hidden = name !== tabName;
  });

  if (tabName === 'services') loadServices();
  if (tabName === 'collaborators') loadCollaborators();
  if (tabName === 'bookings') loadBookings();
  if (tabName === 'schedule') loadSchedule();
  if (tabName === 'finance') loadFinance();
  if (tabName === 'taxi') loadTaxiSettings();
}

/* --------------------------------------------------------------------------
   Serviços
   -------------------------------------------------------------------------- */

async function loadServices() {
  showAlert(ui.servicesAlert, '');
  ui.servicesList.replaceChildren(makeEl('p', 'admin-empty', 'Carregando serviços...'));

  try {
    const data = await api('/api/admin/services');
    state.services = Array.isArray(data.services) ? data.services : [];
    renderServices();
  } catch (error) {
    if (handleAuthError(error, ui.servicesAlert)) return;
    ui.servicesList.replaceChildren(
      makeEl('p', 'admin-empty', 'Não foi possível carregar os serviços.')
    );
  }
}

function serviceToPayload(service) {
  return {
    name: service.name,
    species: service.species || (service.isTaxi ? 'ambos' : 'cao'),
    categoryLabel: service.categoryLabel,
    categories: service.categories,
    description: service.description,
    features: service.features,
    priceLabel: service.priceLabel,
    badge: service.badge,
    featured: Boolean(service.featured),
    isTaxi: Boolean(service.isTaxi),
    active: Boolean(service.active),
    sortOrder: Number(service.sortOrder) || 0,
    roles: service.roles,
  };
}

function serviceRolesText(rules) {
  if (!Array.isArray(rules) || !rules.length) return 'Sem funções definidas';
  return `Funções: ${rules
    .map((rule) =>
      rule.role === 'motorista'
        ? `${ROLE_LABELS[rule.role]} (100% do Táxi Pet)`
        : `${ROLE_LABELS[rule.role]} (valor manual)`
    )
    .join(' + ')}`;
}

function renderServices() {
  ui.servicesList.replaceChildren();

  if (!state.services.length) {
    ui.servicesList.appendChild(
      makeEl('p', 'admin-empty', 'Nenhum serviço cadastrado. Clique em “Novo serviço” para começar.')
    );
    return;
  }

  state.services.forEach((service) => {
    const item = makeEl('article', `admin-item${service.active ? '' : ' is-inactive'}`);

    const main = makeEl('div', 'admin-item-main');
    const head = makeEl('div', 'admin-item-head');

    const title = makeEl('div', 'admin-item-title');
    title.appendChild(makeEl('h3', '', service.name));

    const badges = makeEl('div', 'admin-badges');
    badges.appendChild(
      makeEl(
        'span',
        `admin-badge ${service.active ? 'admin-badge-active' : 'admin-badge-inactive'}`,
        service.active ? 'Ativo' : 'Inativo'
      )
    );
    if (service.featured) {
      badges.appendChild(makeEl('span', 'admin-badge admin-badge-featured', 'Destaque'));
    }
    if (service.isTaxi) {
      badges.appendChild(makeEl('span', 'admin-badge admin-badge-taxi', 'Táxi Pet'));
    }
    const species = service.species || (service.isTaxi ? 'ambos' : 'cao');
    badges.appendChild(
      makeEl(
        'span',
        'admin-badge admin-badge-species',
        SERVICE_SPECIES_LABELS[species] || SERVICE_SPECIES_LABELS.cao
      )
    );
    title.appendChild(badges);
    head.appendChild(title);
    head.appendChild(makeEl('span', 'admin-item-meta', `Ordem: ${service.sortOrder}`));
    main.appendChild(head);

    const metaParts = [service.categoryLabel, service.priceLabel].filter(Boolean);
    if (service.badge) metaParts.push(`Selo: ${service.badge}`);
    if (service.categories && service.categories.length) {
      metaParts.push(`Filtros: ${service.categories.join(', ')}`);
    }
    metaParts.push(serviceRolesText(service.roles));
    main.appendChild(makeEl('div', 'admin-item-meta', metaParts.join(' • ')));

    if (service.description) {
      main.appendChild(makeEl('p', 'admin-item-desc', service.description));
    }
    if (Array.isArray(service.features) && service.features.length) {
      main.appendChild(
        makeEl('div', 'admin-item-meta', `Destaques: ${service.features.length}`)
      );
    }
    item.appendChild(main);

    const actions = makeEl('div', 'admin-item-actions');

    const editButton = makeEl('button', 'btn-admin btn-admin-outline', 'Editar');
    editButton.type = 'button';
    editButton.addEventListener('click', () => openServiceModal(service));
    actions.appendChild(editButton);

    const toggleButton = makeEl(
      'button',
      'btn-admin btn-admin-ghost',
      service.active ? 'Desativar' : 'Ativar'
    );
    toggleButton.type = 'button';
    toggleButton.addEventListener('click', () => toggleServiceActive(service, toggleButton));
    actions.appendChild(toggleButton);

    const deleteButton = makeEl('button', 'btn-admin btn-admin-danger', 'Excluir');
    deleteButton.type = 'button';
    deleteButton.addEventListener('click', () => deleteService(service, deleteButton));
    actions.appendChild(deleteButton);

    item.appendChild(actions);
    ui.servicesList.appendChild(item);
  });
}

async function toggleServiceActive(service, button) {
  showAlert(ui.servicesAlert, '');
  setBusy(button, true, 'Salvando...');
  try {
    const payload = { ...serviceToPayload(service), active: !service.active };
    await api(`/api/admin/services/${service.id}`, { method: 'PUT', body: payload });
    showToast(service.active ? 'Serviço desativado.' : 'Serviço ativado.');
    await loadServices();
  } catch (error) {
    setBusy(button, false);
    handleAuthError(error, ui.servicesAlert);
  }
}

async function deleteService(service, button) {
  const confirmed = window.confirm(
    `Excluir o serviço “${service.name}”? As solicitações já recebidas continuarão salvas.`
  );
  if (!confirmed) return;

  showAlert(ui.servicesAlert, '');
  setBusy(button, true, 'Excluindo...');
  try {
    await api(`/api/admin/services/${service.id}`, { method: 'DELETE' });
    showToast('Serviço excluído.');
    await loadServices();
  } catch (error) {
    setBusy(button, false);
    handleAuthError(error, ui.servicesAlert);
  }
}

function nextSortOrder() {
  const max = state.services.reduce(
    (current, service) => Math.max(current, Number(service.sortOrder) || 0),
    0
  );
  return max + 10;
}

function setCategories(categories) {
  const selected = Array.isArray(categories) ? categories : [];
  document.querySelectorAll('input[name="service-category"]').forEach((checkbox) => {
    checkbox.checked = selected.includes(checkbox.value);
  });
}

function getSelectedCategories() {
  return Array.from(document.querySelectorAll('input[name="service-category"]:checked')).map(
    (checkbox) => checkbox.value
  );
}

function getServiceRoleRows() {
  return Array.from(document.querySelectorAll('[data-service-role]')).map((row) => ({
    role: row.dataset.serviceRole,
    checkbox: row.querySelector('input[type="checkbox"]'),
  }));
}

function fillServiceRoles(rules) {
  const list = Array.isArray(rules) ? rules : [];
  getServiceRoleRows().forEach(({ role, checkbox }) => {
    checkbox.checked = list.some((item) => (typeof item === 'string' ? item : item.role) === role);
  });
}

function readServiceRoles() {
  const roles = getServiceRoleRows()
    .filter(({ checkbox }) => checkbox.checked)
    .map(({ role }) => role);
  if (!roles.length) throw new Error('Selecione ao menos uma função que executa o serviço.');
  return roles;
}

function syncServiceSpeciesField() {
  const isTaxi = ui.serviceIsTaxi.checked;
  if (isTaxi) ui.serviceSpecies.value = 'ambos';
  ui.serviceSpecies.disabled = isTaxi;
}

function openServiceModal(service = null) {
  const isEdit = Boolean(service);
  ui.serviceModalTitle.textContent = isEdit ? 'Editar serviço' : 'Novo serviço';
  ui.serviceId.value = isEdit ? String(service.id) : '';
  ui.serviceName.value = service ? service.name : '';
  ui.serviceSpecies.value = service
    ? service.species || (service.isTaxi ? 'ambos' : 'cao')
    : 'cao';
  ui.serviceCategoryLabel.value = service ? service.categoryLabel : '';
  setCategories(service ? service.categories : ['banho']);
  ui.serviceDescription.value = service ? service.description : '';
  ui.serviceFeatures.value =
    service && Array.isArray(service.features) ? service.features.join('\n') : '';
  ui.servicePriceLabel.value = service ? service.priceLabel : '';
  ui.serviceBadge.value = service ? service.badge : '';
  ui.serviceSortOrder.value = service ? service.sortOrder : nextSortOrder();
  ui.serviceActive.checked = service ? Boolean(service.active) : true;
  ui.serviceFeatured.checked = service ? Boolean(service.featured) : false;
  ui.serviceIsTaxi.checked = service ? Boolean(service.isTaxi) : false;
  syncServiceSpeciesField();
  fillServiceRoles(service ? service.roles : ['banhista']);
  showAlert(ui.serviceFormError, '');
  openModal('service-modal');
  setTimeout(() => ui.serviceName.focus(), 50);
}

async function handleServiceSubmit(event) {
  event.preventDefault();
  showAlert(ui.serviceFormError, '');

  const id = Number(ui.serviceId.value);
  const isEdit = Number.isInteger(id) && id > 0;
  const name = ui.serviceName.value.trim();
  const categoryLabel = ui.serviceCategoryLabel.value.trim();
  const isTaxi = ui.serviceIsTaxi.checked;

  if (name.length < 2) {
    showAlert(ui.serviceFormError, 'Informe o nome do serviço.');
    return;
  }
  if (categoryLabel.length < 2) {
    showAlert(ui.serviceFormError, 'Informe a categoria exibida no card.');
    return;
  }

  const categories = getSelectedCategories();
  if (isTaxi && !categories.includes('taxi')) categories.push('taxi');
  if (!categories.length) {
    showAlert(ui.serviceFormError, 'Selecione ao menos uma categoria.');
    return;
  }

  const sortRaw = ui.serviceSortOrder.value.trim();
  const sortOrder = sortRaw === '' ? 0 : Number(sortRaw);
  if (!Number.isInteger(sortOrder) || sortOrder < -9999 || sortOrder > 9999) {
    showAlert(ui.serviceFormError, 'Ordem de exibição inválida.');
    return;
  }

  let roles;
  try {
    roles = readServiceRoles();
  } catch (error) {
    showAlert(ui.serviceFormError, error.message);
    return;
  }

  const features = ui.serviceFeatures.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 12);

  const payload = {
    name,
    species: isTaxi ? 'ambos' : ui.serviceSpecies.value,
    categoryLabel,
    categories,
    description: ui.serviceDescription.value.trim(),
    features,
    priceLabel: ui.servicePriceLabel.value.trim(),
    badge: ui.serviceBadge.value.trim(),
    featured: ui.serviceFeatured.checked,
    isTaxi,
    active: ui.serviceActive.checked,
    sortOrder,
    roles,
  };

  setBusy(ui.serviceSaveBtn, true, 'Salvando...');
  try {
    if (isEdit) {
      await api(`/api/admin/services/${id}`, { method: 'PUT', body: payload });
    } else {
      await api('/api/admin/services', { method: 'POST', body: payload });
    }
    closeModal('service-modal');
    showToast(isEdit ? 'Serviço atualizado.' : 'Serviço cadastrado.');
    if (state.currentTab === 'services') await loadServices();
    else switchTab('services');
  } catch (error) {
    handleAuthError(error, ui.serviceFormError);
  } finally {
    setBusy(ui.serviceSaveBtn, false);
  }
}

/* --------------------------------------------------------------------------
   Equipe
   -------------------------------------------------------------------------- */

async function loadCollaborators() {
  showAlert(ui.collaboratorsAlert, '');
  ui.collaboratorsList.replaceChildren(makeEl('p', 'admin-empty', 'Carregando equipe...'));

  try {
    const data = await api('/api/admin/collaborators');
    state.collaborators = data.collaborators;
    renderCollaborators();
  } catch (error) {
    if (handleAuthError(error, ui.collaboratorsAlert)) return;
    ui.collaboratorsList.replaceChildren(
      makeEl('p', 'admin-empty', 'Não foi possível carregar a equipe.')
    );
  }
}

function renderCollaborators() {
  ui.collaboratorsList.replaceChildren();

  if (!state.collaborators.length) {
    ui.collaboratorsList.appendChild(
      makeEl(
        'p',
        'admin-empty',
        'Nenhum colaborador cadastrado. Clique em “Novo colaborador” para começar.'
      )
    );
    return;
  }

  state.collaborators.forEach((collaborator) => {
    const item = makeEl('article', `admin-item${collaborator.active ? '' : ' is-inactive'}`);

    const main = makeEl('div', 'admin-item-main');
    const title = makeEl('div', 'admin-item-title');
    title.appendChild(makeEl('h3', '', collaborator.name));

    const badges = makeEl('div', 'admin-badges');
    if (!collaborator.active) {
      badges.appendChild(makeEl('span', 'admin-badge admin-badge-inactive', 'Inativo'));
    }
    collaborator.roles.forEach((role) => {
      badges.appendChild(makeEl('span', 'admin-badge admin-badge-featured', ROLE_LABELS[role]));
    });
    title.appendChild(badges);
    main.appendChild(title);
    main.appendChild(makeEl('div', 'admin-item-meta', collaborator.phone || 'Sem telefone'));
    item.appendChild(main);

    const actions = makeEl('div', 'admin-item-actions');

    const editButton = makeEl('button', 'btn-admin btn-admin-outline', 'Editar');
    editButton.type = 'button';
    editButton.addEventListener('click', () => openCollaboratorModal(collaborator));
    actions.appendChild(editButton);

    const toggleButton = makeEl(
      'button',
      'btn-admin btn-admin-ghost',
      collaborator.active ? 'Desativar' : 'Ativar'
    );
    toggleButton.type = 'button';
    toggleButton.addEventListener('click', () =>
      toggleCollaboratorActive(collaborator, toggleButton)
    );
    actions.appendChild(toggleButton);

    item.appendChild(actions);
    ui.collaboratorsList.appendChild(item);
  });
}

function openCollaboratorModal(collaborator = null) {
  ui.collaboratorModalTitle.textContent = collaborator ? 'Editar colaborador' : 'Novo colaborador';
  ui.collaboratorId.value = collaborator ? String(collaborator.id) : '';
  ui.collaboratorName.value = collaborator ? collaborator.name : '';
  ui.collaboratorPhone.value = collaborator ? collaborator.phone : '';
  ui.collaboratorActive.checked = collaborator ? collaborator.active : true;
  document.querySelectorAll('input[name="collaborator-role"]').forEach((checkbox) => {
    checkbox.checked = Boolean(collaborator && collaborator.roles.includes(checkbox.value));
  });
  showAlert(ui.collaboratorFormError, '');
  openModal('collaborator-modal');
  setTimeout(() => ui.collaboratorName.focus(), 50);
}

async function handleCollaboratorSubmit(event) {
  event.preventDefault();
  showAlert(ui.collaboratorFormError, '');

  const id = Number(ui.collaboratorId.value);
  const payload = {
    name: ui.collaboratorName.value.trim(),
    phone: ui.collaboratorPhone.value.trim(),
    active: ui.collaboratorActive.checked,
    roles: Array.from(document.querySelectorAll('input[name="collaborator-role"]:checked')).map(
      (checkbox) => checkbox.value
    ),
  };

  if (payload.name.length < 2) {
    showAlert(ui.collaboratorFormError, 'Informe o nome do colaborador.');
    return;
  }
  if (!payload.roles.length) {
    showAlert(ui.collaboratorFormError, 'Selecione ao menos uma função.');
    return;
  }

  setBusy(ui.collaboratorSaveBtn, true, 'Salvando...');
  try {
    if (id) await api(`/api/admin/collaborators/${id}`, { method: 'PUT', body: payload });
    else await api('/api/admin/collaborators', { method: 'POST', body: payload });
    closeModal('collaborator-modal');
    showToast(id ? 'Colaborador atualizado.' : 'Colaborador cadastrado.');
    await loadCollaborators();
  } catch (error) {
    handleAuthError(error, ui.collaboratorFormError);
  } finally {
    setBusy(ui.collaboratorSaveBtn, false);
  }
}

async function toggleCollaboratorActive(collaborator, button) {
  showAlert(ui.collaboratorsAlert, '');
  setBusy(button, true, 'Salvando...');
  try {
    await api(`/api/admin/collaborators/${collaborator.id}`, {
      method: 'PUT',
      body: { ...collaborator, active: !collaborator.active },
    });
    showToast(collaborator.active ? 'Colaborador desativado.' : 'Colaborador ativado.');
    await loadCollaborators();
  } catch (error) {
    setBusy(button, false);
    handleAuthError(error, ui.collaboratorsAlert);
  }
}

/* --------------------------------------------------------------------------
   Táxi Pet
   -------------------------------------------------------------------------- */

function centsToInput(cents) {
  return ((Number(cents) || 0) / 100).toFixed(2).replace('.', ',');
}

function parseMoneyToCents(raw, label) {
  let text = String(raw || '')
    .trim()
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '');

  if (!text) throw new Error(`${label} é obrigatório.`);
  // "1.200" é mil e duzentos; o ponto só vale como decimal em valores como "50.00".
  if (text.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '').replace(',', '.');
  }

  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 1000000) {
    throw new Error(`${label} inválido.`);
  }
  return Math.round(value * 100);
}

let taxiTierSequence = 0;

function createTaxiTierRow(tier = {}) {
  taxiTierSequence += 1;
  const row = makeEl('div', 'taxi-tier-row');
  row.dataset.taxiTier = 'true';

  const kmField = makeEl('div', 'admin-field');
  const kmId = `taxi-tier-max-${taxiTierSequence}`;
  const kmLabel = makeEl('label', '', 'Rota de ida até (km)');
  kmLabel.htmlFor = kmId;
  const kmInput = document.createElement('input');
  kmInput.type = 'number';
  kmInput.id = kmId;
  kmInput.className = 'taxi-tier-max-km';
  kmInput.min = '0.1';
  kmInput.max = '1000';
  kmInput.step = '0.1';
  kmInput.required = true;
  kmInput.placeholder = 'Ex.: 5';
  kmInput.value =
    tier.maxKm !== undefined &&
    tier.maxKm !== null &&
    Number.isFinite(Number(tier.maxKm))
      ? String(tier.maxKm)
      : '';
  kmField.appendChild(kmLabel);
  kmField.appendChild(kmInput);

  const priceField = makeEl('div', 'admin-field');
  const priceId = `taxi-tier-price-${taxiTierSequence}`;
  const priceLabel = makeEl('label', '', 'Valor de ida e volta (R$)');
  priceLabel.htmlFor = priceId;
  const priceInput = document.createElement('input');
  priceInput.type = 'text';
  priceInput.id = priceId;
  priceInput.className = 'taxi-tier-price';
  priceInput.inputMode = 'decimal';
  priceInput.required = true;
  priceInput.placeholder = 'Ex.: 15,00';
  priceInput.value = Number.isInteger(tier.priceCents) ? centsToInput(tier.priceCents) : '';
  priceField.appendChild(priceLabel);
  priceField.appendChild(priceInput);

  const removeButton = makeEl('button', 'btn-admin btn-admin-ghost taxi-tier-remove', 'Remover');
  removeButton.type = 'button';
  removeButton.addEventListener('click', () => {
    if (ui.taxiTiersList.querySelectorAll('[data-taxi-tier]').length <= 1) {
      showAlert(ui.taxiSettingsError, 'Mantenha ao menos uma faixa de distância.');
      return;
    }
    showAlert(ui.taxiSettingsError, '');
    row.remove();
  });

  row.appendChild(kmField);
  row.appendChild(priceField);
  row.appendChild(removeButton);
  return row;
}

function renderTaxiTiers(tiers) {
  const rows = Array.isArray(tiers) && tiers.length ? tiers : DEFAULT_TAXI_TIERS;
  ui.taxiTiersList.replaceChildren(...rows.map((tier) => createTaxiTierRow(tier)));
}

function addTaxiTier() {
  showAlert(ui.taxiSettingsError, '');
  const inputs = ui.taxiTiersList.querySelectorAll('.taxi-tier-max-km');
  const last = inputs.length ? Number(String(inputs[inputs.length - 1].value).replace(',', '.')) : 0;
  const maxKm = Number.isFinite(last) && last > 0 ? Math.min(1000, Math.ceil(last) + 5) : 5;
  const row = createTaxiTierRow({ maxKm });
  ui.taxiTiersList.appendChild(row);
  const price = row.querySelector('.taxi-tier-price');
  if (price) price.focus();
}

function readTaxiTiers() {
  const rows = Array.from(ui.taxiTiersList.querySelectorAll('[data-taxi-tier]'));
  if (!rows.length || rows.length > 10) {
    throw new Error('Cadastre de 1 a 10 faixas de distância.');
  }

  let previousMax = 0;
  return rows.map((row, index) => {
    const position = index + 1;
    const maxKm = Number(row.querySelector('.taxi-tier-max-km').value.trim().replace(',', '.'));
    if (!Number.isFinite(maxKm) || maxKm <= previousMax || maxKm > 1000) {
      throw new Error(
        `Faixa ${position}: informe uma distância maior que a anterior (até 1000 km).`
      );
    }
    const priceCents = parseMoneyToCents(
      row.querySelector('.taxi-tier-price').value,
      `Valor da faixa ${position}`
    );
    previousMax = maxKm;
    return { maxKm, priceCents };
  });
}

function fillTaxiForm(settings) {
  if (!settings) return;
  ui.taxiOriginAddress.value = settings.originAddress || '';
  ui.taxiOriginResolved.textContent = settings.originResolved
    ? `Origem localizada no mapa: ${settings.originResolved}`
    : 'Endereço de origem ainda não localizado no mapa.';
  renderTaxiTiers(settings.tiers);
  ui.taxiPriceNote.value = settings.priceNote || '';
}

async function loadTaxiSettings() {
  showAlert(ui.taxiSettingsError, '');
  try {
    const data = await api('/api/admin/taxi-settings');
    state.taxiSettings = data.settings;
    fillTaxiForm(data.settings);
  } catch (error) {
    handleAuthError(error, ui.taxiSettingsError);
  }
}

async function handleTaxiSettingsSubmit(event) {
  event.preventDefault();
  showAlert(ui.taxiSettingsError, '');

  let payload;
  try {
    const originAddress = ui.taxiOriginAddress.value.trim();
    if (originAddress.length < 5) {
      throw new Error('Informe o endereço de origem completo.');
    }

    const tiers = readTaxiTiers();
    const priceNote = ui.taxiPriceNote.value.trim();
    if (priceNote.length > 250) {
      throw new Error('A observação deve ter no máximo 250 caracteres.');
    }

    payload = {
      originAddress,
      tiers,
      priceNote,
    };
  } catch (error) {
    showAlert(ui.taxiSettingsError, error.message);
    return;
  }

  setBusy(ui.taxiSaveBtn, true, 'Salvando...');
  try {
    const data = await api('/api/admin/taxi-settings', {
      method: 'PUT',
      body: payload,
    });
    state.taxiSettings = data.settings;
    fillTaxiForm(data.settings);
    showToast('Configurações do Táxi Pet salvas.');
  } catch (error) {
    handleAuthError(error, ui.taxiSettingsError);
  } finally {
    setBusy(ui.taxiSaveBtn, false);
  }
}

/* --------------------------------------------------------------------------
   Agenda online
   -------------------------------------------------------------------------- */

function makeScheduleTimeField(weekday, name, labelText, value, disabled) {
  const field = makeEl('div', 'admin-field');
  const id = `schedule-${weekday}-${name}`;
  const label = makeEl('label', '', labelText);
  label.htmlFor = id;
  const input = document.createElement('input');
  input.type = 'time';
  input.id = id;
  input.className = `schedule-${name}`;
  input.value = value || '';
  input.required = true;
  input.disabled = disabled;
  field.appendChild(label);
  field.appendChild(input);
  return field;
}

function buildScheduleHourRow(hour) {
  const weekday = Number(hour.weekday);
  const row = makeEl('div', 'schedule-hour-row');
  row.dataset.weekday = String(weekday);
  const closed = !hour.isOpen;
  if (closed) row.classList.add('is-closed');

  const openLabel = makeEl('label', 'schedule-hour-open');
  const openInput = document.createElement('input');
  openInput.type = 'checkbox';
  openInput.className = 'schedule-open';
  openInput.checked = Boolean(hour.isOpen);
  const openText = makeEl('span', '', WEEKDAY_NAMES[weekday] || `Dia ${weekday}`);
  openLabel.appendChild(openInput);
  openLabel.appendChild(openText);
  row.appendChild(openLabel);

  row.appendChild(
    makeScheduleTimeField(weekday, 'open-time', 'Abre', hour.openTime || '09:00', closed)
  );
  row.appendChild(
    makeScheduleTimeField(weekday, 'close-time', 'Fecha', hour.closeTime || '19:00', closed)
  );
  row.appendChild(
    makeScheduleTimeField(weekday, 'break-start', 'Pausa início', hour.breakStart || '', closed)
  );
  row.appendChild(
    makeScheduleTimeField(weekday, 'break-end', 'Pausa fim', hour.breakEnd || '', closed)
  );

  const capacityField = makeEl('div', 'admin-field');
  const capacityLabel = makeEl('label', '', 'Vagas/horário');
  const capacityId = `schedule-${weekday}-capacity`;
  capacityLabel.htmlFor = capacityId;
  const capacityInput = document.createElement('input');
  capacityInput.type = 'number';
  capacityInput.id = capacityId;
  capacityInput.className = 'schedule-capacity';
  capacityInput.min = '1';
  capacityInput.max = '50';
  capacityInput.step = '1';
  capacityInput.required = true;
  capacityInput.value = String(hour.capacity || 1);
  capacityField.appendChild(capacityLabel);
  capacityField.appendChild(capacityInput);
  row.appendChild(capacityField);

  openInput.addEventListener('change', () => {
    const isClosed = !openInput.checked;
    row.classList.toggle('is-closed', isClosed);
    row
      .querySelectorAll('input[type="time"]')
      .forEach((input) => {
        input.disabled = isClosed;
      });
  });

  return row;
}

function renderScheduleHours(hours) {
  ui.scheduleHoursList.replaceChildren();
  const byWeekday = new Map((hours || []).map((hour) => [Number(hour.weekday), hour]));
  for (const weekday of WEEKDAY_DISPLAY_ORDER) {
    const hour = byWeekday.get(weekday) || {
      weekday,
      isOpen: weekday !== 0,
      openTime: '09:00',
      closeTime: '19:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      capacity: 2,
    };
    ui.scheduleHoursList.appendChild(buildScheduleHourRow(hour));
  }
}

function renderBlockedDates(blockedDates, holidayBlocks) {
  ui.blockedList.replaceChildren();
  const merged = new Map();
  (Array.isArray(holidayBlocks) ? holidayBlocks : []).forEach((item) => {
    if (item && item.date) merged.set(item.date, item);
  });
  (Array.isArray(blockedDates) ? blockedDates : []).forEach((item) => {
    if (item && item.date) {
      merged.set(item.date, { ...item, origin: item.origin || 'manual' });
    }
  });
  const items = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (!items.length) {
    ui.blockedList.appendChild(makeEl('p', 'admin-empty', 'Nenhuma data bloqueada.'));
    return;
  }
  items.forEach((item) => {
    const isHoliday = item.origin === 'feriado';
    const row = makeEl('div', 'blocked-item');
    if (isHoliday) row.title = item.reason || item.holidayName || '';
    const text = makeEl('span', 'blocked-item-text');
    text.appendChild(makeEl('strong', '', formatDateBR(item.date)));
    text.appendChild(
      makeEl(
        'span',
        `admin-badge ${isHoliday ? 'admin-badge-holiday' : 'admin-badge-manual'}`,
        item.originLabel || (isHoliday ? 'Feriado' : 'Bloqueio manual')
      )
    );
    const detail = isHoliday
      ? item.holidayName || item.reason || 'Feriado'
      : item.reason || 'sem motivo informado';
    text.appendChild(makeEl('span', 'blocked-item-detail', `— ${detail}`));
    const removeButton = makeEl('button', 'btn-admin btn-admin-danger btn-admin-sm', 'Desbloquear');
    removeButton.type = 'button';
    removeButton.addEventListener('click', () => handleUnblockDate(item, removeButton));
    row.appendChild(text);
    row.appendChild(removeButton);
    ui.blockedList.appendChild(row);
  });
}

function renderGoogleCalendarStatus(status) {
  const container = ui.googleCalendarStatus;
  if (!container) return;
  container.replaceChildren();
  showAlert(ui.googleCalendarError, '');

  const configured = Boolean(status && status.configured);
  if (ui.googleCalendarSyncBtn) {
    ui.googleCalendarSyncBtn.hidden = !configured;
    ui.googleCalendarSyncBtn.disabled = !configured;
  }

  const head = makeEl('div', 'google-calendar-line');
  head.appendChild(
    makeEl(
      'span',
      `admin-badge ${configured ? 'admin-badge-active' : 'admin-badge-inactive'}`,
      configured ? 'Configurado' : 'Não configurado'
    )
  );
  head.appendChild(
    makeEl(
      'span',
      '',
      `Calendário: ${(status && status.calendarId) || 'ms.banhoetosa@gmail.com'}`
    )
  );
  container.appendChild(head);

  if (!configured) {
    container.appendChild(
      makeEl(
        'p',
        'admin-hint',
        'Para espelhar as solicitações no Google Agenda, configure GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY e GOOGLE_CALENDAR_ID no Worker e compartilhe o calendário com a conta de serviço (veja o README).'
      )
    );
    return;
  }

  const sync = (status && status.sync) || {};
  const summary = [`${Number(sync.synced) || 0} evento(s) sincronizado(s)`];
  if (Number(sync.cancelled)) summary.push(`${Number(sync.cancelled)} cancelado(s)`);
  if (Number(sync.errors)) summary.push(`${Number(sync.errors)} com falha`);
  container.appendChild(makeEl('span', '', summary.join(' • ')));
  if (sync.lastSyncAt) {
    container.appendChild(
      makeEl('span', 'admin-hint', `Última sincronização: ${formatDateTime(sync.lastSyncAt)}`)
    );
  }
  if (sync.lastError) {
    showAlert(
      ui.googleCalendarError,
      `Última falha de sincronização${
        sync.lastErrorAt ? ` (${formatDateTime(sync.lastErrorAt)})` : ''
      }: ${sync.lastError}`
    );
  }
}

function fillScheduleForm(data) {
  ui.scheduleSlotMinutes.value = String(data.settings.slotMinutes);
  ui.scheduleMinLead.value = String(data.settings.minLeadMinutes);
  ui.scheduleMaxAdvance.value = String(data.settings.maxAdvanceDays);
  renderScheduleHours(data.hours);
  renderBlockedDates(data.blockedDates, data.holidayBlocks);
  renderGoogleCalendarStatus(data.googleCalendar);
}

async function loadSchedule() {
  showAlert(ui.scheduleAlert, '');
  showAlert(ui.scheduleFormError, '');
  showAlert(ui.blockedError, '');
  ui.scheduleHoursList.replaceChildren(makeEl('p', 'admin-empty', 'Carregando agenda...'));
  try {
    const data = await api('/api/admin/schedule');
    state.schedule = data;
    fillScheduleForm(data);
  } catch (error) {
    ui.scheduleHoursList.replaceChildren();
    handleAuthError(error, ui.scheduleAlert);
  }
}

function collectSchedulePayload() {
  const slotMinutes = Number(ui.scheduleSlotMinutes.value);
  const minLeadMinutes = Number(ui.scheduleMinLead.value);
  const maxAdvanceDays = Number(ui.scheduleMaxAdvance.value);
  if (!Number.isInteger(slotMinutes) || slotMinutes < 15 || slotMinutes > 240) {
    throw new Error('A duração de cada horário deve ser um número inteiro entre 15 e 240 minutos.');
  }
  if (!Number.isInteger(minLeadMinutes) || minLeadMinutes < 0 || minLeadMinutes > 10080) {
    throw new Error('A antecedência mínima deve ser um número inteiro entre 0 e 10080 minutos.');
  }
  if (!Number.isInteger(maxAdvanceDays) || maxAdvanceDays < 1 || maxAdvanceDays > 365) {
    throw new Error('A antecedência máxima deve ser um número inteiro entre 1 e 365 dias.');
  }

  const rows = [...ui.scheduleHoursList.querySelectorAll('.schedule-hour-row')];
  if (rows.length !== 7) throw new Error('Não foi possível ler os horários da semana.');
  const hours = rows.map((row) => {
    const weekday = Number(row.dataset.weekday);
    const isOpen = row.querySelector('.schedule-open').checked;
    const openTime = row.querySelector('.schedule-open-time').value;
    const closeTime = row.querySelector('.schedule-close-time').value;
    const breakStart = row.querySelector('.schedule-break-start').value;
    const breakEnd = row.querySelector('.schedule-break-end').value;
    const capacity = Number(row.querySelector('.schedule-capacity').value);
    if (!openTime || !closeTime) {
      throw new Error(`Informe abertura e fechamento para ${WEEKDAY_NAMES[weekday]}.`);
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50) {
      throw new Error(`A capacidade de ${WEEKDAY_NAMES[weekday]} deve ser um inteiro entre 1 e 50.`);
    }
    return { weekday, isOpen, openTime, closeTime, breakStart, breakEnd, capacity };
  });

  return { slotMinutes, minLeadMinutes, maxAdvanceDays, hours };
}

async function handleScheduleSubmit(event) {
  event.preventDefault();
  showAlert(ui.scheduleFormError, '');

  let payload;
  try {
    payload = collectSchedulePayload();
  } catch (error) {
    showAlert(ui.scheduleFormError, error.message);
    return;
  }

  setBusy(ui.scheduleSaveBtn, true, 'Salvando...');
  try {
    const data = await api('/api/admin/schedule', { method: 'PUT', body: payload });
    state.schedule = data;
    fillScheduleForm(data);
    showToast('Agenda atualizada com sucesso.');
  } catch (error) {
    handleAuthError(error, ui.scheduleFormError);
  } finally {
    setBusy(ui.scheduleSaveBtn, false);
  }
}

async function handleBlockedSubmit(event) {
  event.preventDefault();
  showAlert(ui.blockedError, '');
  const date = ui.blockedDate.value;
  const reason = ui.blockedReason.value.trim();
  if (!date) {
    showAlert(ui.blockedError, 'Escolha a data que deseja bloquear.');
    return;
  }
  setBusy(ui.blockedSubmit, true, 'Bloqueando...');
  try {
    const data = await api('/api/admin/schedule/blocked', {
      method: 'POST',
      body: { date, reason },
    });
    if (state.schedule) {
      state.schedule.blockedDates = data.blockedDates;
      state.schedule.holidayBlocks = data.holidayBlocks;
    }
    renderBlockedDates(data.blockedDates, data.holidayBlocks);
    ui.blockedReason.value = '';
    showToast('Data bloqueada.');
  } catch (error) {
    handleAuthError(error, ui.blockedError);
  } finally {
    setBusy(ui.blockedSubmit, false);
  }
}

async function handleUnblockDate(item, button) {
  const isHoliday = item.origin === 'feriado';
  const detail = isHoliday ? item.holidayName || item.reason : item.reason;
  const message = isHoliday
    ? `Desbloquear o feriado ${formatDateBR(item.date)}${
        detail ? ` (${detail})` : ''
      } para atendimentos de emergência? A data não será bloqueada automaticamente novamente.`
    : `Desbloquear ${formatDateBR(item.date)}${
        item.reason ? ` (${item.reason})` : ''
      } para novos agendamentos?`;
  if (!window.confirm(message)) return;
  showAlert(ui.blockedError, '');
  setBusy(button, true, 'Desbloqueando...');
  try {
    const data = await api(`/api/admin/schedule/blocked/${encodeURIComponent(item.date)}`, {
      method: 'DELETE',
    });
    if (state.schedule) {
      state.schedule.blockedDates = data.blockedDates;
      state.schedule.holidayBlocks = data.holidayBlocks;
    }
    renderBlockedDates(data.blockedDates, data.holidayBlocks);
    showToast(isHoliday ? 'Feriado desbloqueado para esta data.' : 'Data desbloqueada.');
  } catch (error) {
    handleAuthError(error, ui.blockedError);
    setBusy(button, false);
  }
}

async function handleGoogleCalendarSync() {
  showAlert(ui.googleCalendarError, '');
  setBusy(ui.googleCalendarSyncBtn, true, 'Sincronizando...');
  try {
    const data = await api('/api/admin/schedule/google/sync', { method: 'POST' });
    if (state.schedule) state.schedule.googleCalendar = data.googleCalendar;
    renderGoogleCalendarStatus(data.googleCalendar);
    const errorsText = Number(data.errors) > 0 ? `, ${data.errors} com falha` : '';
    showToast(`${data.synced} evento(s) sincronizado(s)${errorsText}.`);
  } catch (error) {
    handleAuthError(error, ui.googleCalendarError);
  } finally {
    setBusy(ui.googleCalendarSyncBtn, false);
  }
}

/* --------------------------------------------------------------------------
   Solicitações
   -------------------------------------------------------------------------- */

function formatDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

async function loadBookings() {
  showAlert(ui.bookingsAlert, '');
  ui.bookingsList.replaceChildren(makeEl('p', 'admin-empty', 'Carregando solicitações...'));

  try {
    const filter = state.bookingStatusFilter || 'todos';
    const query = filter !== 'todos' ? `?status=${encodeURIComponent(filter)}` : '';
    const data = await api(`/api/admin/bookings${query}`);
    state.bookings = Array.isArray(data.bookings) ? data.bookings : [];
    renderBookings();
  } catch (error) {
    if (handleAuthError(error, ui.bookingsAlert)) return;
    ui.bookingsList.replaceChildren(
      makeEl('p', 'admin-empty', 'Não foi possível carregar as solicitações.')
    );
  }
}

function addBookingInfo(grid, label, value, className = '') {
  const wrapper = makeEl('div', className);
  wrapper.appendChild(makeEl('strong', '', `${label}: `));
  wrapper.appendChild(document.createTextNode(value || '—'));
  grid.appendChild(wrapper);
  return wrapper;
}

function formatServicePrice(service) {
  if (!service) return 'A consultar';
  if (service.priceCents === null || service.priceCents === undefined || service.priceRule === 'manual') {
    return service.priceLabel || 'A consultar';
  }
  const prefix = service.priceRule === 'minimum' ? 'A partir de ' : '';
  return `${prefix}${formatBRL(service.priceCents)}`;
}

function formatDateBR(dateText) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText || '')) return dateText || '';
  const [year, month, day] = dateText.split('-');
  return `${day}/${month}/${year}`;
}

function createBookingItem(booking) {
  const item = makeEl('article', 'admin-item');
  const main = makeEl('div', 'admin-item-main');

  const head = makeEl('div', 'admin-item-head');
  const title = makeEl('div', 'admin-item-title');
  title.appendChild(makeEl('h3', '', `Solicitação #${booking.id}`));
  const statusBadgeClass =
    booking.status === 'cancelado'
      ? 'admin-badge-inactive'
      : booking.status === 'aguardando_confirmacao'
      ? 'admin-badge-waiting'
      : booking.status === 'confirmado'
      ? 'admin-badge-confirmed'
      : 'admin-badge-featured';
  title.appendChild(
    makeEl(
      'span',
      `admin-badge ${statusBadgeClass}`,
      BOOKING_STATUS_LABELS[booking.status] || booking.status
    )
  );
  head.appendChild(title);
  head.appendChild(makeEl('span', 'admin-item-meta', formatDateTime(booking.createdAt)));
  main.appendChild(head);

  const grid = makeEl('div', 'booking-grid');
  addBookingInfo(grid, 'Tutor(a)', booking.tutorName);
  addBookingInfo(grid, 'Telefone', booking.phone || '—');
  addBookingInfo(
    grid,
    'Pet',
    `${booking.petName} (${booking.petType}${booking.petBreed ? ` • ${booking.petBreed}` : ''})`
  );
  const serviceNames = Array.isArray(booking.services)
    ? booking.services.map((service) => service.name).filter(Boolean)
    : [];
  addBookingInfo(
    grid,
    'Serviço(s)',
    serviceNames.length ? serviceNames.join(' + ') : booking.serviceName
  );
  if (booking.bookingDate && booking.bookingTime) {
    addBookingInfo(
      grid,
      'Data/horário',
      `${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`,
      'booking-schedule'
    );
  } else {
    addBookingInfo(grid, 'Dia/Turno preferido', booking.preferredPeriod || 'A combinar');
  }
  addBookingInfo(grid, 'Origem', booking.source === 'agenda' ? 'Agenda online' : 'Formulário do site');
  main.appendChild(grid);

  if (Array.isArray(booking.services) && booking.services.length) {
    const servicesBox = makeEl('div', 'booking-services');
    servicesBox.appendChild(makeEl('strong', '', 'Serviços e valores do catálogo'));
    const list = document.createElement('ul');
    booking.services.forEach((service) => {
      const item = document.createElement('li');
      item.appendChild(makeEl('span', '', service.name));
      item.appendChild(makeEl('span', 'booking-service-price', formatServicePrice(service)));
      list.appendChild(item);
    });
    servicesBox.appendChild(list);
    const pricing = booking.pricing;
    if (pricing) {
      let totalText = '';
      if (pricing.catalogTotalCents !== null && pricing.catalogTotalCents !== undefined) {
        totalText = `Total pelo catálogo: ${formatBRL(pricing.catalogTotalCents)}`;
      } else if (pricing.minimumTotalCents > 0) {
        totalText = `Mínimo conhecido do catálogo: ${formatBRL(pricing.minimumTotalCents)} (valor final manual)`;
      } else if (pricing.requiresManualPrice) {
        totalText = 'Há serviço com valor a consultar: valor final manual';
      }
      if (pricing.hasTaxi) {
        const taxiText =
          pricing.taxiCents !== null && pricing.taxiCents !== undefined
            ? `Táxi Pet: ${formatBRL(pricing.taxiCents)} (100% do motorista)`
            : 'Táxi Pet: A consultar (motorista recebe 100% do valor do táxi)';
        totalText = totalText ? `${totalText} • ${taxiText}` : taxiText;
      }
      if (totalText) servicesBox.appendChild(makeEl('p', 'booking-pricing-total', totalText));
    }
    main.appendChild(servicesBox);
  }

  if (booking.notes) {
    const notes = makeEl('div', 'admin-item-meta booking-notes');
    notes.appendChild(makeEl('strong', '', 'Observações: '));
    notes.appendChild(document.createTextNode(booking.notes));
    notes.style.whiteSpace = 'pre-wrap';
    notes.style.color = '#D9CCB8';
    main.appendChild(notes);
  }

  if (booking.address || booking.quote) {
    const taxi = makeEl('div', 'booking-taxi');
    const address = (booking.quote && booking.quote.resolvedAddress) || booking.address;
    taxi.appendChild(makeEl('strong', '', 'Táxi Pet — endereço: '));
    taxi.appendChild(document.createTextNode(address || '—'));
    taxi.appendChild(document.createElement('br'));

    if (booking.quote) {
      const quote = booking.quote;
      let routeText = `Distância (ida): ${formatKm(quote.distanceKm)} km`;
      if (quote.roundTrip) {
        routeText += ` • Ida e volta: ${formatKm(quote.billedDistanceKm)} km`;
      }
      routeText += ` • Tempo estimado: ${quote.durationMin} min`;
      taxi.appendChild(document.createTextNode(routeText));
      taxi.appendChild(document.createElement('br'));
      const requiresConsult =
        quote.requiresConsult ||
        quote.estimatedPriceCents === null ||
        quote.estimatedPriceCents === undefined;
      taxi.appendChild(makeEl('strong', '', 'Valor estimado: '));
      if (requiresConsult) {
        taxi.appendChild(
          document.createTextNode(
            `A consultar (distância acima de ${formatKm(quote.maxDistanceKm || 15)} km)`
          )
        );
      } else {
        taxi.appendChild(document.createTextNode(formatBRL(quote.estimatedPriceCents)));
        if (quote.outsideArea) {
          taxi.appendChild(
            document.createTextNode(
              ` (fora do raio padrão de ${formatKm(quote.maxDistanceKm)} km)`
            )
          );
        }
      }
    } else if (booking.estimatedPriceCents !== null && booking.estimatedPriceCents !== undefined) {
      taxi.appendChild(makeEl('strong', '', 'Valor estimado: '));
      taxi.appendChild(document.createTextNode(formatBRL(booking.estimatedPriceCents)));
    }
    main.appendChild(taxi);
  }

  const assignment = makeEl('div', 'booking-assignment');
  const discountCents = Math.max(0, Number(booking.discountCents) || 0);
  const totalCents = bookingTotalCents(booking);
  if (discountCents > 0) {
    addBookingInfo(
      assignment,
      'Valor dos serviços',
      booking.priceCents === null || booking.priceCents === undefined
        ? 'a definir'
        : formatBRL(booking.priceCents)
    );
    addBookingInfo(
      assignment,
      'Desconto',
      `${formatBRL(discountCents)}${booking.discountNote ? ` (${booking.discountNote})` : ''}`
    );
  }
  addBookingInfo(
    assignment,
    'Valor final',
    totalCents === null || totalCents === undefined ? 'a definir' : formatBRL(totalCents)
  );
  booking.assignments.forEach(({ role, collaborators }) => {
    const names = collaborators.map(({ name, amountCents }) => `${name} (${formatBRL(amountCents)})`);
    const suffix = role === 'motorista' ? ' (100% do Táxi Pet)' : ' (repasse manual)';
    addBookingInfo(
      assignment,
      `${ROLE_LABELS[role]}${suffix}`,
      names.join(', ') || 'a definir'
    );
  });
  main.appendChild(assignment);

  const statusRow = makeEl('div', 'booking-status-row');
  const statusLabel = makeEl('label', '', `Status da solicitação #${booking.id}`);
  statusLabel.htmlFor = `booking-status-${booking.id}`;
  const statusSelect = document.createElement('select');
  statusSelect.id = `booking-status-${booking.id}`;
  Object.entries(BOOKING_STATUS_LABELS).forEach(([value, label]) => {
    const option = makeEl('option', '', label);
    option.value = value;
    statusSelect.appendChild(option);
  });
  statusSelect.value = booking.status;

  statusSelect.addEventListener('change', async () => {
    const previousStatus = booking.status;
    const newStatus = statusSelect.value;
    if (newStatus === 'concluido' && !isAssigned(booking)) {
      statusSelect.value = previousStatus;
      openAssignmentModal(booking, { conclude: true });
      return;
    }
    showAlert(ui.bookingsAlert, '');
    statusSelect.disabled = true;
    try {
      const data = await api(`/api/admin/bookings/${booking.id}`, {
        method: 'PATCH',
        body: { status: newStatus },
      });
      let toastMessage = 'Status da solicitação atualizado.';
      if (newStatus === 'aguardando_confirmacao') {
        toastMessage = 'Status atualizado. Envie a confirmação ao cliente pelo WhatsApp.';
      } else if (newStatus === 'confirmado' && bookingHasTaxi(data.booking)) {
        toastMessage = 'Cliente confirmado. Envie os dados do Táxi Pet ao motorista pelo WhatsApp.';
      }
      showToast(toastMessage);
      updateBooking(data.booking);
    } catch (error) {
      statusSelect.value = previousStatus;
      statusSelect.disabled = false;
      handleAuthError(error, ui.bookingsAlert);
    }
  });

  statusRow.appendChild(statusLabel);
  statusRow.appendChild(statusSelect);
  if (booking.status !== 'concluido' && booking.status !== 'cancelado') {
    const servicesButton = makeEl(
      'button',
      'btn-admin btn-admin-outline btn-admin-sm',
      'Alterar serviços'
    );
    servicesButton.type = 'button';
    servicesButton.addEventListener('click', () => openBookingServicesModal(booking));
    statusRow.appendChild(servicesButton);
  }
  if (booking.status !== 'cancelado') {
    const assignButton = makeEl(
      'button',
      'btn-admin btn-admin-outline btn-admin-sm',
      `${isAssigned(booking) ? 'Editar' : 'Definir'} responsáveis e valor`
    );
    assignButton.type = 'button';
    assignButton.addEventListener('click', () => openAssignmentModal(booking));
    statusRow.appendChild(assignButton);
  }
  main.appendChild(statusRow);
  const messaging = createBookingMessaging(booking);
  if (messaging) main.appendChild(messaging);

  item.appendChild(main);
  return item;
}

function renderBookings() {
  ui.bookingsList.replaceChildren();
  const filter = state.bookingStatusFilter || 'todos';
  const visible = state.bookings.filter(
    (booking) => filter === 'todos' || booking.status === filter
  );
  if (!visible.length) {
    const message =
      filter !== 'todos'
        ? 'Nenhuma solicitação com este status.'
        : 'Nenhuma solicitação recebida ainda.';
    ui.bookingsList.appendChild(makeEl('p', 'admin-empty', message));
    return;
  }
  visible.forEach((booking) => ui.bookingsList.appendChild(createBookingItem(booking)));
}

function updateBooking(updated) {
  state.bookings = state.bookings.map((booking) =>
    booking.id === updated.id ? updated : booking
  );
  renderBookings();
}

/* --------------------------------------------------------------------------
   Responsáveis e valor da solicitação
   -------------------------------------------------------------------------- */

function isAssigned(booking) {
  return (
    booking.priceCents !== null &&
    booking.assignments.length > 0 &&
    booking.assignments.every(({ collaborators }) => collaborators.length > 0)
  );
}

function suggestPriceCents(booking) {
  if (booking.priceCents !== null && booking.priceCents !== undefined) return booking.priceCents;
  const pricing = booking.pricing;
  if (pricing) {
    if (pricing.catalogTotalCents !== null && pricing.catalogTotalCents !== undefined) {
      return pricing.catalogTotalCents;
    }
    if (Number.isFinite(pricing.minimumTotalCents) && pricing.minimumTotalCents > 0) {
      return pricing.minimumTotalCents;
    }
    return null;
  }
  if (booking.estimatedPriceCents !== null && booking.estimatedPriceCents !== undefined) {
    return booking.estimatedPriceCents;
  }
  const match = String(booking.servicePriceLabel || '').match(/R\$\s*(\d[\d.]*(?:,\d{1,2})?)/);
  if (!match) return null;
  try {
    return parseMoneyToCents(match[1], 'Preço do catálogo');
  } catch {
    return null;
  }
}

function renderBookingServicesBreakdown(booking) {
  ui.bookingServicesBreakdown.replaceChildren();
  const services = Array.isArray(booking.services) ? booking.services : [];
  services.forEach((service) => {
    const row = makeEl('div', 'breakdown-row');
    row.appendChild(makeEl('span', '', service.name));
    row.appendChild(makeEl('strong', '', formatServicePrice(service)));
    ui.bookingServicesBreakdown.appendChild(row);
  });

  const pricing = booking.pricing;
  if (!pricing) return;
  const summary = makeEl('div', 'breakdown-total');
  if (pricing.catalogTotalCents !== null && pricing.catalogTotalCents !== undefined) {
    summary.textContent = `Total pelo catálogo: ${formatBRL(pricing.catalogTotalCents)}`;
  } else if (pricing.minimumTotalCents > 0) {
    summary.textContent = `Mínimo conhecido do catálogo: ${formatBRL(pricing.minimumTotalCents)}`;
  } else {
    summary.textContent = 'Serviços sem preço fechado no catálogo: informe o valor final.';
  }
  if (pricing.hasTaxi) {
    summary.textContent +=
      pricing.taxiCents !== null && pricing.taxiCents !== undefined
        ? ` • Táxi Pet: ${formatBRL(pricing.taxiCents)} (100% do motorista)`
        : ' • Táxi Pet: A consultar (acima da última faixa)';
  }
  ui.bookingServicesBreakdown.appendChild(summary);
}

function bookingPriceHintText(booking) {
  const pricing = booking.pricing;
  if (!pricing) return `Preço no catálogo: ${booking.servicePriceLabel || 'não informado'}`;
  if (!pricing.requiresManualPrice && pricing.catalogTotalCents !== null) {
    return `Valor dos serviços fechado pelo catálogo: ${formatBRL(pricing.catalogTotalCents)}.`;
  }
  const minimum =
    pricing.minimumTotalCents > 0
      ? `Mínimo do catálogo: ${formatBRL(pricing.minimumTotalCents)}. `
      : '';
  return `${minimum}Valor manual permitido porque há serviço a consultar/a partir de ou Táxi Pet acima da última faixa de distância (valor a consultar).`;
}

function createRoleFieldset(booking, rule) {
  const assignment = booking.assignments.find(({ role }) => role === rule.role);
  const assignedIds = assignment ? assignment.collaborators.map(({ id }) => id) : [];
  const options = state.collaborators.filter(
    ({ id, active, roles }) => roles.includes(rule.role) && (active || assignedIds.includes(id))
  );
  const isDriver = rule.role === 'motorista';

  const fieldset = makeEl('fieldset', 'admin-field admin-fieldset');
  fieldset.appendChild(
    makeEl(
      'legend',
      '',
      isDriver
        ? 'Motorista — 100% do Táxi Pet (automático)'
        : `${ROLE_LABELS[rule.role]} — valor do repasse (manual)`
    )
  );

  if (!options.length) {
    fieldset.appendChild(
      makeEl('p', 'admin-muted', `Nenhum colaborador ativo com a função ${ROLE_LABELS[rule.role]}.`)
    );
    const teamButton = makeEl(
      'button',
      'btn-admin btn-admin-outline btn-admin-sm',
      'Ir para a aba Equipe'
    );
    teamButton.type = 'button';
    teamButton.addEventListener('click', () => {
      closeModal('booking-assignment-modal');
      switchTab('collaborators');
    });
    fieldset.appendChild(teamButton);
    return fieldset;
  }

  if (isDriver) {
    const pricing = booking.pricing || {};
    const taxiCents = pricing.taxiCents;
    const requiresQuote = Boolean(pricing.taxiRequiresQuote) || taxiCents === null || taxiCents === undefined;
    let infoText = 'Repasse automático: 100% do valor do Táxi Pet, dividido entre os motoristas selecionados.';
    if (taxiCents !== null && taxiCents !== undefined) {
      infoText = `Repasse automático: 100% do Táxi Pet (${formatBRL(taxiCents)}), dividido entre os motoristas selecionados.`;
    } else if (requiresQuote) {
      infoText =
        'Táxi Pet com valor a consultar: o repasse será 100% do valor do táxi (valor final menos os serviços com preço conhecido), dividido entre os motoristas selecionados.';
    }
    fieldset.appendChild(makeEl('p', 'admin-muted assignment-auto-info', infoText));
  } else {
    const amountField = makeEl('div', 'admin-field assignment-role-amount');
    const amountId = `booking-role-amount-${rule.role}`;
    const amountLabel = makeEl(
      'label',
      '',
      `Valor do repasse do ${ROLE_LABELS[rule.role].toLowerCase()} (R$) *`
    );
    amountLabel.htmlFor = amountId;
    const amountInput = document.createElement('input');
    amountInput.type = 'text';
    amountInput.id = amountId;
    amountInput.inputMode = 'decimal';
    amountInput.dataset.roleAmount = rule.role;
    amountInput.placeholder = 'Ex.: 30,00';
    amountInput.required = true;
    const hasSaved = assignment && assignment.collaborators.length > 0;
    const savedTotal = hasSaved
      ? assignment.collaborators.reduce((sum, item) => sum + item.amountCents, 0)
      : 0;
    if (hasSaved) {
      amountInput.value = centsToInput(savedTotal);
    } else if (rule.commissionValue > 0) {
      amountInput.value = centsToInput(rule.commissionValue);
    }
    amountField.appendChild(amountLabel);
    amountField.appendChild(amountInput);
    amountField.appendChild(
      makeEl('small', 'admin-hint', 'Digite o valor em reais. Será dividido entre os responsáveis marcados.')
    );
    fieldset.appendChild(amountField);
  }

  const list = makeEl('div', 'assignment-list');
  options.forEach(({ id, name }) => {
    const label = makeEl('label', 'admin-checkbox assignment-option');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = String(id);
    checkbox.dataset.role = rule.role;
    checkbox.checked = assignedIds.length ? assignedIds.includes(id) : options.length === 1;
    label.appendChild(checkbox);
    label.appendChild(makeEl('span', '', name));
    label.appendChild(makeEl('span', 'assignment-amount'));
    list.appendChild(label);
  });
  fieldset.appendChild(list);
  return fieldset;
}

function getRoleCheckboxes(role) {
  return Array.from(ui.bookingRoles.querySelectorAll(`input[data-role="${role}"]`));
}

function getRoleAmountInput(role) {
  return ui.bookingRoles.querySelector(`input[data-role-amount="${role}"]`);
}

function getRoleTotalCents(booking, rule, priceCents) {
  if (rule.role === 'motorista') {
    if (priceCents === null) return null;
    const pricing = booking.pricing || {};
    if (!pricing.hasTaxi) return 0;
    if (pricing.taxiCents !== null && pricing.taxiCents !== undefined) {
      return Math.min(pricing.taxiCents, priceCents);
    }
    // Táxi com valor "A consultar": o táxi corresponde ao que excede os
    // serviços com preço conhecido no valor final combinado.
    const servicesTotalCents = Math.max(0, Number(pricing.servicesTotalCents) || 0);
    const remainder = priceCents - servicesTotalCents;
    if (remainder > 0) return remainder;
    return servicesTotalCents ? 0 : priceCents;
  }
  const input = getRoleAmountInput(rule.role);
  if (!input) return 0;
  try {
    return parseMoneyToCents(input.value, `Repasse (${ROLE_LABELS[rule.role]})`);
  } catch {
    return null;
  }
}

/* Prévia com a mesma divisão feita pela API ao salvar. */
function updateAssignmentPreview() {
  if (!state.assignment) return;
  const { booking } = state.assignment;
  showAlert(ui.assignmentError, '');
  let priceCents = null;
  let discountCents = 0;
  let discountInvalid = false;
  try {
    priceCents = parseMoneyToCents(ui.bookingPrice.value, 'Valor dos serviços');
  } catch {
    // Valor ainda incompleto: a prévia volta quando ele for válido.
  }
  try {
    discountCents = ui.bookingDiscount.value.trim()
      ? parseMoneyToCents(ui.bookingDiscount.value, 'Desconto')
      : 0;
  } catch {
    discountInvalid = true;
  }
  const netPriceCents =
    priceCents === null ? null : Math.max(0, priceCents - discountCents);

  let payoutsCents = 0;
  let missingRoleAmount = false;
  booking.rules.forEach((rule) => {
    const totalCents = getRoleTotalCents(booking, rule, netPriceCents);
    if (rule.role !== 'motorista' && totalCents === null) missingRoleAmount = true;

    const checkboxes = getRoleCheckboxes(rule.role);
    const selected = checkboxes
      .filter((checkbox) => checkbox.checked)
      .sort((a, b) => Number(a.value) - Number(b.value));

    checkboxes.forEach((checkbox) => {
      const position = selected.indexOf(checkbox);
      let text = '';
      if (position !== -1 && totalCents !== null) {
        const share = Math.floor(totalCents / selected.length);
        const remainder = totalCents % selected.length;
        const amountCents = share + (position < remainder ? 1 : 0);
        text = formatBRL(amountCents);
      }
      checkbox.closest('label').querySelector('.assignment-amount').textContent = text;
    });
    if (totalCents !== null) payoutsCents += totalCents;
  });

  if (priceCents === null) {
    ui.assignmentPreview.textContent = 'Informe o valor dos serviços para calcular os repasses.';
  } else if (discountInvalid) {
    ui.assignmentPreview.textContent = 'Informe um desconto válido ou deixe o campo vazio.';
  } else if (discountCents > priceCents) {
    ui.assignmentPreview.textContent = `O desconto não pode ser maior que o valor dos serviços (${formatBRL(
      priceCents
    )}).`;
  } else if (missingRoleAmount) {
    ui.assignmentPreview.textContent =
      'Digite o valor do repasse de banhista/tosador para calcular a prévia.';
  } else if (payoutsCents > netPriceCents) {
    ui.assignmentPreview.textContent = `Os repasses somam ${formatBRL(
      payoutsCents
    )}, acima do valor final de ${formatBRL(netPriceCents)}.`;
  } else {
    const discountText =
      discountCents > 0
        ? `Valor dos serviços: ${formatBRL(priceCents)} • Desconto: ${formatBRL(
            discountCents
          )} • Total a receber: ${formatBRL(netPriceCents)} • `
        : '';
    ui.assignmentPreview.textContent = `${discountText}Repasses: ${formatBRL(
      payoutsCents
    )} • Fica para a loja: ${formatBRL(netPriceCents - payoutsCents)}`;
  }
}

async function openAssignmentModal(booking, { conclude = false } = {}) {
  showAlert(ui.bookingsAlert, '');
  try {
    const data = await api('/api/admin/collaborators');
    state.collaborators = data.collaborators;
  } catch (error) {
    handleAuthError(error, ui.bookingsAlert);
    return;
  }

  state.assignment = { booking, conclude };
  const pricing = booking.pricing;
  const manualPrice = !pricing || Boolean(pricing.requiresManualPrice);
  const priceCents = suggestPriceCents(booking);
  const when =
    booking.bookingDate && booking.bookingTime
      ? ` • ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`
      : '';
  ui.assignmentTitle.textContent = `Responsáveis e valor — solicitação #${booking.id}`;
  ui.assignmentSummary.textContent = `${booking.petName} (${booking.petType}) • ${booking.tutorName}${when}`;
  renderBookingServicesBreakdown(booking);
  ui.bookingPrice.value = priceCents === null ? '' : centsToInput(priceCents);
  ui.bookingPrice.readOnly = !manualPrice;
  ui.bookingPrice.classList.toggle('is-readonly', !manualPrice);
  ui.bookingPriceHint.textContent = bookingPriceHintText(booking);
  ui.bookingDiscount.value =
    Number(booking.discountCents) > 0 ? centsToInput(booking.discountCents) : '';
  ui.bookingDiscountNote.value = booking.discountNote || '';
  ui.bookingRoles.replaceChildren(
    ...booking.rules.map((rule) => createRoleFieldset(booking, rule))
  );

  const saveText = conclude ? 'Salvar e concluir' : 'Salvar';
  ui.assignmentSaveBtn.textContent = saveText;
  ui.assignmentSaveBtn.dataset.idleText = saveText;
  updateAssignmentPreview();
  openModal('booking-assignment-modal');
  setTimeout(() => {
    const firstAmount = ui.bookingRoles.querySelector('[data-role-amount]');
    if (firstAmount) firstAmount.focus();
    else ui.bookingPrice.focus();
  }, 50);
}

async function handleAssignmentSubmit(event) {
  event.preventDefault();
  showAlert(ui.assignmentError, '');

  const { booking, conclude } = state.assignment;
  const collaborators = {};
  const roleAmounts = {};
  let priceCents;
  let discountCents;
  let discountNote;
  try {
    priceCents = parseMoneyToCents(ui.bookingPrice.value, 'Valor dos serviços');
    discountCents = ui.bookingDiscount.value.trim()
      ? parseMoneyToCents(ui.bookingDiscount.value, 'Desconto')
      : 0;
    if (discountCents > priceCents) {
      throw new Error(
        `O desconto não pode ser maior que o valor dos serviços (${formatBRL(priceCents)}).`
      );
    }
    discountNote = ui.bookingDiscountNote.value.trim().slice(0, 120);
    booking.rules.forEach(({ role }) => {
      collaborators[role] = getRoleCheckboxes(role)
        .filter((checkbox) => checkbox.checked)
        .map((checkbox) => Number(checkbox.value));
      if (!collaborators[role].length) {
        throw new Error(`Selecione ao menos um responsável: ${ROLE_LABELS[role]}.`);
      }
      if (role !== 'motorista') {
        const input = getRoleAmountInput(role);
        if (!input || !input.value.trim()) {
          throw new Error(
            `Informe o valor do repasse do ${ROLE_LABELS[role].toLowerCase()}.`
          );
        }
        roleAmounts[role] = parseMoneyToCents(
          input.value,
          `Repasse (${ROLE_LABELS[role]})`
        );
      }
    });
  } catch (error) {
    showAlert(ui.assignmentError, error.message);
    return;
  }

  setBusy(ui.assignmentSaveBtn, true, 'Salvando...');
  try {
    let data = await api(`/api/admin/bookings/${booking.id}/assignment`, {
      method: 'PUT',
      body: { priceCents, discountCents, discountNote, collaborators, roleAmounts },
    });
    updateBooking(data.booking);
    if (conclude) {
      data = await api(`/api/admin/bookings/${booking.id}`, {
        method: 'PATCH',
        body: { status: 'concluido' },
      });
      updateBooking(data.booking);
    }
    closeModal('booking-assignment-modal');
    showToast(conclude ? 'Solicitação concluída.' : 'Responsáveis e valor salvos.');
  } catch (error) {
    handleAuthError(error, ui.assignmentError);
  } finally {
    setBusy(ui.assignmentSaveBtn, false);
  }
}

/* --------------------------------------------------------------------------
   Alterar serviços da solicitação
   -------------------------------------------------------------------------- */

function bookingSpecies(booking) {
  if (booking.petSpecies === 'gato') return 'gato';
  if (booking.petSpecies === 'cao') return 'cao';
  return /^\s*gato\b/i.test(booking.petType || '') ? 'gato' : 'cao';
}

async function openBookingServicesModal(booking) {
  showAlert(ui.bookingsAlert, '');
  if (booking.status === 'concluido' || booking.status === 'cancelado') return;

  let services = [];
  try {
    const data = await api('/api/admin/services');
    services = Array.isArray(data.services) ? data.services : [];
    state.services = services;
  } catch (error) {
    handleAuthError(error, ui.bookingsAlert);
    return;
  }

  const species = bookingSpecies(booking);
  const available = services.filter(
    (service) =>
      service.active !== false &&
      (service.isTaxi || service.species === 'ambos' || service.species === species)
  );
  const currentIds = new Set(
    (Array.isArray(booking.services) ? booking.services : [])
      .map((service) => Number(service.id))
      .filter((id) => Number.isInteger(id) && id > 0)
  );

  state.bookingServices = { booking, services: available };
  ui.bookingServicesTitle.textContent = `Alterar serviços — solicitação #${booking.id}`;
  const when =
    booking.bookingDate && booking.bookingTime
      ? ` • ${formatDateBR(booking.bookingDate)} às ${booking.bookingTime}`
      : '';
  let summary = `${booking.petName} (${booking.petType}) • ${booking.tutorName}${when}`;
  if ([...currentIds].some((id) => !available.some((service) => service.id === id))) {
    summary += ' • O serviço atual está indisponível no catálogo; selecione um serviço ativo.';
  }
  ui.bookingServicesSummary.textContent = summary;

  ui.bookingServicesList.replaceChildren();
  if (!available.length) {
    ui.bookingServicesList.appendChild(
      makeEl('p', 'admin-muted', 'Nenhum serviço ativo compatível com a espécie deste pet.')
    );
  }
  available.forEach((service) => {
    const label = makeEl('label', 'admin-checkbox assignment-option booking-service-option');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'booking-service';
    checkbox.value = String(service.id);
    checkbox.checked = currentIds.has(service.id);
    label.appendChild(checkbox);
    const text = makeEl('span', 'booking-service-option-text');
    text.appendChild(makeEl('span', '', service.name));
    text.appendChild(
      makeEl('span', 'booking-service-option-price', service.priceLabel || 'A consultar')
    );
    label.appendChild(text);
    ui.bookingServicesList.appendChild(label);
  });

  showAlert(ui.bookingServicesError, '');
  openModal('booking-services-modal');
}

async function handleBookingServicesSubmit(event) {
  event.preventDefault();
  showAlert(ui.bookingServicesError, '');
  const context = state.bookingServices;
  if (!context) return;

  const serviceIds = Array.from(
    ui.bookingServicesList.querySelectorAll('input[name="booking-service"]:checked')
  ).map((input) => Number(input.value));
  if (!serviceIds.length) {
    showAlert(ui.bookingServicesError, 'Selecione ao menos um serviço.');
    return;
  }

  setBusy(ui.bookingServicesSaveBtn, true, 'Salvando...');
  try {
    const data = await api(`/api/admin/bookings/${context.booking.id}/services`, {
      method: 'PUT',
      body: { serviceIds },
    });
    updateBooking(data.booking);
    state.bookingServices = null;
    closeModal('booking-services-modal');
    showToast('Serviços atualizados. Revise o valor e os responsáveis.');
  } catch (error) {
    handleAuthError(error, ui.bookingServicesError);
  } finally {
    setBusy(ui.bookingServicesSaveBtn, false);
  }
}

/* --------------------------------------------------------------------------
   Financeiro
   -------------------------------------------------------------------------- */

let financeRequestId = 0;

async function loadFinance() {
  const params = new URLSearchParams({ period: ui.financePeriod.value });
  if (ui.financePeriod.value === 'custom') {
    params.set('from', ui.financeFrom.value);
    params.set('to', ui.financeTo.value);
  }

  financeRequestId += 1;
  const requestId = financeRequestId;
  showAlert(ui.financeAlert, '');
  ui.financeContent.replaceChildren(makeEl('p', 'admin-empty', 'Carregando relatório...'));

  try {
    const data = await api(`/api/admin/finance?${params}`);
    // Ignora a resposta se outro período foi escolhido enquanto esta carregava.
    if (requestId !== financeRequestId) return;
    state.finance = data;
    renderFinance();
  } catch (error) {
    if (requestId !== financeRequestId) return;
    if (handleAuthError(error, ui.financeAlert)) return;
    ui.financeContent.replaceChildren(
      makeEl('p', 'admin-empty', 'Não foi possível carregar o relatório.')
    );
  }
}

function handleFinancePeriodChange() {
  const isCustom = ui.financePeriod.value === 'custom';
  ui.financeCustomForm.hidden = !isCustom;
  if (!isCustom) {
    loadFinance();
    return;
  }
  if (state.finance) {
    ui.financeFrom.value = state.finance.from;
    ui.financeTo.value = state.finance.to;
  }
  ui.financeFrom.focus();
}

function formatDate(dateText) {
  return dateText.split('-').reverse().join('/');
}

function createFinanceTable(columns, rows, footer) {
  const table = makeEl('table', 'finance-table');
  const appendRow = (section, cells, tag) => {
    const row = section.appendChild(document.createElement('tr'));
    cells.forEach((text, index) => {
      const cell = makeEl(tag, columns[index].number ? 'is-number' : '', text);
      if (tag === 'th') cell.scope = 'col';
      row.appendChild(cell);
    });
  };

  appendRow(table.createTHead(), columns.map(({ label }) => label), 'th');
  const body = table.createTBody();
  rows.forEach((cells) => appendRow(body, cells, 'td'));
  appendRow(table.createTFoot(), footer, 'td');

  const wrapper = makeEl('div', 'finance-table-wrap');
  wrapper.appendChild(table);
  return wrapper;
}

function renderFinance() {
  const { from, to, totals, collaborators, bookings } = state.finance;
  const period = from === to ? formatDate(from) : `${formatDate(from)} a ${formatDate(to)}`;
  ui.financeContent.replaceChildren(makeEl('p', 'admin-muted', `Período: ${period}`));

  if (!bookings.length) {
    ui.financeContent.appendChild(
      makeEl('p', 'admin-empty', 'Nenhum atendimento concluído neste período.')
    );
    return;
  }

  const cards = makeEl('div', 'finance-cards');
  const totalStoreCents =
    totals.storeCents !== undefined
      ? totals.storeCents
      : Math.max(0, totals.revenueCents - totals.payoutsCents);
  [
    ['Atendimentos concluídos', String(totals.bookingsCount)],
    ['Receita', formatBRL(totals.revenueCents)],
    ['Repasses aos colaboradores', formatBRL(totals.payoutsCents)],
    ['Repasse para a loja', formatBRL(totalStoreCents)],
  ].forEach(([label, value]) => {
    const card = makeEl('div', 'finance-card');
    card.appendChild(makeEl('span', '', label));
    card.appendChild(makeEl('strong', '', value));
    cards.appendChild(card);
  });
  ui.financeContent.appendChild(cards);

  const roles = Object.keys(ROLE_LABELS);
  ui.financeContent.appendChild(makeEl('h3', '', 'Total a pagar por colaborador'));
  ui.financeContent.appendChild(
    createFinanceTable(
      [
        { label: 'Colaborador' },
        { label: 'Total a pagar', number: true },
        { label: 'Atendimentos', number: true },
        ...roles.map((role) => ({ label: ROLE_LABELS[role], number: true })),
      ],
      collaborators.map((collaborator) => [
        collaborator.active ? collaborator.name : `${collaborator.name} (inativo)`,
        formatBRL(collaborator.totalCents),
        String(collaborator.bookingsCount),
        ...roles.map((role) => formatBRL(collaborator.byRole[role])),
      ]),
      [
        'Total',
        formatBRL(totals.payoutsCents),
        '',
        ...roles.map((role) => formatBRL(totals.byRole[role])),
      ]
    )
  );

  ui.financeContent.appendChild(makeEl('h3', '', 'Atendimentos do período'));
  ui.financeContent.appendChild(
    createFinanceTable(
      [
        { label: 'Conclusão' },
        { label: 'Solicitação' },
        { label: 'Serviço' },
        { label: 'Repasses' },
        { label: 'Valor final', number: true },
        { label: 'Repasse para a loja', number: true },
      ],
      bookings.map((booking) => {
        const bookingPayouts = Array.isArray(booking.payouts) ? booking.payouts : [];
        const storeCents =
          booking.storeCents !== undefined
            ? booking.storeCents
            : Math.max(
                0,
                (Number(booking.priceCents) || 0) -
                  bookingPayouts.reduce((sum, item) => sum + (Number(item.amountCents) || 0), 0)
              );
        const discountCents = Number(booking.discountCents) || 0;
        const serviceLabel =
          discountCents > 0
            ? `${booking.serviceName} • Desconto: ${formatBRL(discountCents)}${
                booking.discountNote ? ` (${booking.discountNote})` : ''
              }`
            : booking.serviceName;
        return [
          formatDateTime(booking.completedAt),
          `#${booking.id} — ${booking.petName} (${booking.tutorName})`,
          serviceLabel,
          bookingPayouts
            .map(({ name, amountCents }) => `${name}: ${formatBRL(amountCents)}`)
            .join(' • ') || 'Sem responsável',
          formatBRL(booking.priceCents),
          formatBRL(storeCents),
        ];
      }),
      [
        'Total',
        '',
        '',
        formatBRL(totals.payoutsCents),
        formatBRL(totals.revenueCents),
        formatBRL(totalStoreCents),
      ]
    )
  );
}

/* --------------------------------------------------------------------------
   Inicialização
   -------------------------------------------------------------------------- */

function cacheUiElements() {
  ui.userArea = document.getElementById('admin-user-area');
  ui.adminEmail = document.getElementById('admin-email');
  ui.changePasswordBtn = document.getElementById('change-password-open');
  ui.toast = document.getElementById('admin-toast');

  ui.loginForm = document.getElementById('login-form');
  ui.loginEmail = document.getElementById('login-email');
  ui.loginPassword = document.getElementById('login-password');
  ui.loginError = document.getElementById('login-error');
  ui.loginSubmit = document.getElementById('login-submit');
  ui.loginTurnstileContainer = document.getElementById('admin-turnstile-container');
  ui.loginTotpField = document.getElementById('login-totp-field');
  ui.loginTotpCode = document.getElementById('login-totp-code');
  ui.login2faSetup = document.getElementById('login-2fa-setup');
  ui.login2faSecret = document.getElementById('login-2fa-secret');
  ui.login2faLink = document.getElementById('login-2fa-link');
  ui.login2faCopy = document.getElementById('login-2fa-copy');

  ui.forcePasswordForm = document.getElementById('force-password-form');
  ui.forceCurrentPassword = document.getElementById('force-current-password');
  ui.forceNewPassword = document.getElementById('force-new-password');
  ui.forceConfirmPassword = document.getElementById('force-confirm-password');
  ui.forcePasswordError = document.getElementById('force-password-error');
  ui.forcePasswordSubmit = document.getElementById('force-password-submit');

  ui.servicesAlert = document.getElementById('services-alert');
  ui.servicesList = document.getElementById('services-list');

  ui.serviceModal = document.getElementById('service-modal');
  ui.serviceModalTitle = document.getElementById('service-modal-title');
  ui.serviceForm = document.getElementById('service-form');
  ui.serviceId = document.getElementById('service-id');
  ui.serviceName = document.getElementById('service-name');
  ui.serviceSpecies = document.getElementById('service-species');
  ui.serviceCategoryLabel = document.getElementById('service-category-label');
  ui.serviceDescription = document.getElementById('service-description');
  ui.serviceFeatures = document.getElementById('service-features');
  ui.servicePriceLabel = document.getElementById('service-price-label');
  ui.serviceBadge = document.getElementById('service-badge');
  ui.serviceSortOrder = document.getElementById('service-sort-order');
  ui.serviceActive = document.getElementById('service-active');
  ui.serviceFeatured = document.getElementById('service-featured');
  ui.serviceIsTaxi = document.getElementById('service-is-taxi');
  ui.serviceFormError = document.getElementById('service-form-error');
  ui.serviceSaveBtn = document.getElementById('service-save-btn');

  ui.collaboratorsAlert = document.getElementById('collaborators-alert');
  ui.collaboratorsList = document.getElementById('collaborators-list');

  ui.collaboratorModal = document.getElementById('collaborator-modal');
  ui.collaboratorModalTitle = document.getElementById('collaborator-modal-title');
  ui.collaboratorForm = document.getElementById('collaborator-form');
  ui.collaboratorId = document.getElementById('collaborator-id');
  ui.collaboratorName = document.getElementById('collaborator-name');
  ui.collaboratorPhone = document.getElementById('collaborator-phone');
  ui.collaboratorActive = document.getElementById('collaborator-active');
  ui.collaboratorFormError = document.getElementById('collaborator-form-error');
  ui.collaboratorSaveBtn = document.getElementById('collaborator-save-btn');

  ui.taxiSettingsForm = document.getElementById('taxi-settings-form');
  ui.taxiOriginAddress = document.getElementById('taxi-origin-address');
  ui.taxiOriginResolved = document.getElementById('taxi-origin-resolved');
  ui.taxiTiersList = document.getElementById('taxi-tiers-list');
  ui.taxiAddTier = document.getElementById('taxi-add-tier');
  ui.taxiPriceNote = document.getElementById('taxi-price-note');
  ui.taxiSettingsError = document.getElementById('taxi-settings-error');
  ui.taxiSaveBtn = document.getElementById('taxi-save-btn');

  ui.bookingsAlert = document.getElementById('bookings-alert');
  ui.bookingsList = document.getElementById('bookings-list');
  ui.refreshBookingsBtn = document.getElementById('refresh-bookings-btn');
  ui.bookingsStatusFilter = document.getElementById('bookings-status-filter');

  ui.scheduleAlert = document.getElementById('schedule-alert');
  ui.scheduleForm = document.getElementById('schedule-form');
  ui.scheduleSlotMinutes = document.getElementById('schedule-slot-minutes');
  ui.scheduleMinLead = document.getElementById('schedule-min-lead');
  ui.scheduleMaxAdvance = document.getElementById('schedule-max-advance');
  ui.scheduleHoursList = document.getElementById('schedule-hours-list');
  ui.scheduleFormError = document.getElementById('schedule-form-error');
  ui.scheduleSaveBtn = document.getElementById('schedule-save-btn');
  ui.blockedForm = document.getElementById('schedule-blocked-form');
  ui.blockedDate = document.getElementById('blocked-date');
  ui.blockedReason = document.getElementById('blocked-reason');
  ui.blockedSubmit = document.getElementById('blocked-submit');
  ui.blockedError = document.getElementById('blocked-error');
  ui.blockedList = document.getElementById('blocked-list');
  ui.googleCalendarStatus = document.getElementById('google-calendar-status');
  ui.googleCalendarError = document.getElementById('google-calendar-error');
  ui.googleCalendarSyncBtn = document.getElementById('google-calendar-sync-btn');

  ui.assignmentModal = document.getElementById('booking-assignment-modal');
  ui.assignmentTitle = document.getElementById('booking-assignment-title');
  ui.assignmentForm = document.getElementById('booking-assignment-form');
  ui.assignmentSummary = document.getElementById('booking-assignment-summary');
  ui.bookingPrice = document.getElementById('booking-price');
  ui.bookingPriceHint = document.getElementById('booking-price-hint');
  ui.bookingDiscount = document.getElementById('booking-discount');
  ui.bookingDiscountNote = document.getElementById('booking-discount-note');
  ui.bookingServicesBreakdown = document.getElementById('booking-services-breakdown');
  ui.bookingRoles = document.getElementById('booking-roles');
  ui.assignmentPreview = document.getElementById('booking-assignment-preview');
  ui.assignmentError = document.getElementById('booking-assignment-error');
  ui.assignmentSaveBtn = document.getElementById('booking-assignment-save-btn');

  ui.bookingServicesModal = document.getElementById('booking-services-modal');
  ui.bookingServicesTitle = document.getElementById('booking-services-title');
  ui.bookingServicesForm = document.getElementById('booking-services-form');
  ui.bookingServicesSummary = document.getElementById('booking-services-summary');
  ui.bookingServicesList = document.getElementById('booking-services-list');
  ui.bookingServicesError = document.getElementById('booking-services-error');
  ui.bookingServicesSaveBtn = document.getElementById('booking-services-save-btn');

  ui.financePeriod = document.getElementById('finance-period');
  ui.financeCustomForm = document.getElementById('finance-custom-form');
  ui.financeFrom = document.getElementById('finance-from');
  ui.financeTo = document.getElementById('finance-to');
  ui.financeAlert = document.getElementById('finance-alert');
  ui.financeContent = document.getElementById('finance-content');

  ui.passwordModal = document.getElementById('password-modal');
  ui.changePasswordForm = document.getElementById('change-password-form');
  ui.changeCurrentPassword = document.getElementById('change-current-password');
  ui.changeNewPassword = document.getElementById('change-new-password');
  ui.changeConfirmPassword = document.getElementById('change-confirm-password');
  ui.changePasswordError = document.getElementById('change-password-error');
  ui.changePasswordSubmit = document.getElementById('change-password-submit');
}

function bindEvents() {
  ui.loginForm.addEventListener('submit', handleLoginSubmit);
  if (ui.loginTotpCode) {
    ui.loginTotpCode.addEventListener('input', () => {
      const digits = ui.loginTotpCode.value.replace(/\D/g, '').slice(0, 6);
      if (ui.loginTotpCode.value !== digits) ui.loginTotpCode.value = digits;
    });
  }
  if (ui.login2faCopy) {
    ui.login2faCopy.addEventListener('click', async () => {
      const secret = state.twoFactorSetup && state.twoFactorSetup.secret;
      if (!secret) return;
      try {
        await navigator.clipboard.writeText(secret);
        showToast('Chave do autenticador copiada.');
      } catch {
        showToast('Não foi possível copiar a chave. Selecione o texto manualmente.', 'error');
      }
    });
  }
  ui.forcePasswordForm.addEventListener('submit', handleForcePasswordSubmit);
  document.getElementById('logout-btn').addEventListener('click', handleLogout);

  ui.changePasswordBtn.addEventListener('click', openPasswordModal);
  ui.changePasswordForm.addEventListener('submit', handleChangePasswordSubmit);

  document.querySelectorAll('[data-admin-tab]').forEach((button) => {
    button.addEventListener('click', () => switchTab(button.dataset.adminTab));
  });

  document.getElementById('new-service-btn').addEventListener('click', () => openServiceModal(null));
  ui.serviceForm.addEventListener('submit', handleServiceSubmit);
  ui.serviceIsTaxi.addEventListener('change', () => {
    syncServiceSpeciesField();
    if (ui.serviceIsTaxi.checked) {
      const taxiCheckbox = document.querySelector(
        'input[name="service-category"][value="taxi"]'
      );
      if (taxiCheckbox) taxiCheckbox.checked = true;
      fillServiceRoles(['motorista']);
    }
  });

  document
    .getElementById('new-collaborator-btn')
    .addEventListener('click', () => openCollaboratorModal(null));
  ui.collaboratorForm.addEventListener('submit', handleCollaboratorSubmit);

  getModals().forEach((backdrop) => {
    const close = () => closeModal(backdrop.id);
    document.getElementById(`${backdrop.id}-close`).addEventListener('click', close);
    document.getElementById(`${backdrop.id}-cancel`).addEventListener('click', close);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    getModals()
      .filter((modal) => !modal.hidden)
      .forEach((modal) => closeModal(modal.id));
  });

  ui.taxiSettingsForm.addEventListener('submit', handleTaxiSettingsSubmit);
  ui.taxiAddTier.addEventListener('click', addTaxiTier);
  ui.refreshBookingsBtn.addEventListener('click', loadBookings);
  ui.bookingsStatusFilter.addEventListener('change', () => {
    state.bookingStatusFilter = ui.bookingsStatusFilter.value || 'todos';
    loadBookings();
  });
  ui.scheduleForm.addEventListener('submit', handleScheduleSubmit);
  ui.blockedForm.addEventListener('submit', handleBlockedSubmit);
  if (ui.googleCalendarSyncBtn) {
    ui.googleCalendarSyncBtn.addEventListener('click', handleGoogleCalendarSync);
  }

  ui.assignmentForm.addEventListener('submit', handleAssignmentSubmit);
  ui.bookingPrice.addEventListener('input', updateAssignmentPreview);
  ui.bookingDiscount.addEventListener('input', updateAssignmentPreview);
  ui.bookingServicesForm.addEventListener('submit', handleBookingServicesSubmit);
  ui.bookingRoles.addEventListener('change', updateAssignmentPreview);
  ui.bookingRoles.addEventListener('input', (event) => {
    if (event.target && event.target.matches('[data-role-amount]')) {
      updateAssignmentPreview();
    }
  });

  ui.financePeriod.addEventListener('change', handleFinancePeriodChange);
  ui.financeCustomForm.addEventListener('submit', (event) => {
    event.preventDefault();
    loadFinance();
  });
  document.getElementById('refresh-finance-btn').addEventListener('click', loadFinance);
}

document.addEventListener('DOMContentLoaded', () => {
  cacheUiElements();
  bindEvents();
  bootstrap();
});
