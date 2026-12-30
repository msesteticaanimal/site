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
  assignment: null,
  finance: null,
};

const BOOKING_STATUS_LABELS = {
  novo: 'Novo',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

const ROLE_LABELS = {
  banhista: 'Banhista',
  tosador: 'Tosador',
  motorista: 'Motorista',
};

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

function commissionText({ commissionType, commissionValue }) {
  return commissionType === 'fixed' ? formatBRL(commissionValue) : `${commissionValue}%`;
}

function makeEl(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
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

function showView(name) {
  ['loading', 'login', 'force-password', 'dashboard'].forEach((view) => {
    const element = document.getElementById(`view-${view}`);
    if (element) element.hidden = view !== name;
  });

  if (ui.userArea) {
    ui.userArea.hidden = name === 'login' || name === 'loading';
  }
}

function getModals() {
  return [ui.serviceModal, ui.collaboratorModal, ui.assignmentModal, ui.passwordModal];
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

async function handleLoginSubmit(event) {
  event.preventDefault();
  showAlert(ui.loginError, '');

  const email = ui.loginEmail.value.trim();
  const password = ui.loginPassword.value;
  if (!email || !password) {
    showAlert(ui.loginError, 'Informe e-mail e senha.');
    return;
  }

  setBusy(ui.loginSubmit, true, 'Entrando...');
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: { email, password },
    });
    state.admin = data.admin;
    state.loginPassword = password;
    ui.loginForm.reset();
    onAuthenticated();
  } catch (error) {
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
  state.taxiSettings = null;
  state.assignment = null;
  state.finance = null;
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
    finance: document.getElementById('panel-finance'),
    taxi: document.getElementById('panel-taxi'),
  };

  Object.entries(panels).forEach(([name, panel]) => {
    if (panel) panel.hidden = name !== tabName;
  });

  if (tabName === 'services') loadServices();
  if (tabName === 'collaborators') loadCollaborators();
  if (tabName === 'bookings') loadBookings();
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
  if (rules.every((rule) => !rule.commissionValue)) {
    return `Repasse a definir: ${rules.map((rule) => ROLE_LABELS[rule.role]).join(' + ')}`;
  }
  return `Repasse: ${rules
    .map((rule) => `${ROLE_LABELS[rule.role]} ${commissionText(rule)}`)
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
    type: row.querySelector('select'),
    value: row.querySelector('input[type="text"]'),
  }));
}

function syncServiceRoleRow({ checkbox, type, value }) {
  type.disabled = !checkbox.checked;
  value.disabled = !checkbox.checked;
  value.placeholder = type.value === 'fixed' ? 'Ex.: R$ 25,00' : 'Ex.: 40%';
}

function fillServiceRoles(rules) {
  getServiceRoleRows().forEach((row) => {
    const rule = rules.find((item) => item.role === row.role);
    row.checkbox.checked = Boolean(rule);
    row.type.value = rule ? rule.commissionType : 'percent';
    row.value.value = '';
    if (rule && rule.commissionValue) {
      row.value.value =
        rule.commissionType === 'fixed'
          ? centsToInput(rule.commissionValue)
          : String(rule.commissionValue);
    }
    syncServiceRoleRow(row);
  });
}

function readServiceRoles() {
  const rules = getServiceRoleRows()
    .filter(({ checkbox }) => checkbox.checked)
    .map(({ role, type, value }) => {
      const raw = value.value.trim() || '0';
      if (type.value === 'fixed') {
        const commissionValue = parseMoneyToCents(raw, `Repasse (${ROLE_LABELS[role]})`);
        return { role, commissionType: 'fixed', commissionValue };
      }
      const commissionValue = Number(raw.replace('%', '').trim());
      if (!Number.isInteger(commissionValue) || commissionValue < 0 || commissionValue > 100) {
        throw new Error(`Repasse (${ROLE_LABELS[role]}): use um percentual inteiro de 0 a 100.`);
      }
      return { role, commissionType: 'percent', commissionValue };
    });

  if (!rules.length) throw new Error('Selecione ao menos uma função que executa o serviço.');
  return rules;
}

function openServiceModal(service = null) {
  const isEdit = Boolean(service);
  ui.serviceModalTitle.textContent = isEdit ? 'Editar serviço' : 'Novo serviço';
  ui.serviceId.value = isEdit ? String(service.id) : '';
  ui.serviceName.value = service ? service.name : '';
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
  fillServiceRoles(
    service ? service.roles : [{ role: 'banhista', commissionType: 'percent', commissionValue: 0 }]
  );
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

function fillTaxiForm(settings) {
  if (!settings) return;
  ui.taxiOriginAddress.value = settings.originAddress || '';
  ui.taxiOriginResolved.textContent = settings.originResolved
    ? `Origem localizada no mapa: ${settings.originResolved}`
    : 'Endereço de origem ainda não localizado no mapa.';
  ui.taxiBaseFee.value = centsToInput(settings.baseFeeCents);
  ui.taxiPerKm.value = centsToInput(settings.perKmCents);
  ui.taxiMinimumFee.value = centsToInput(settings.minimumFeeCents);
  ui.taxiMaxDistance.value = String(settings.maxDistanceKm ?? 0);
  ui.taxiRoundTrip.checked = Boolean(settings.roundTrip);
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

    const baseFeeCents = parseMoneyToCents(ui.taxiBaseFee.value, 'Bandeirada');
    const perKmCents = parseMoneyToCents(ui.taxiPerKm.value, 'Valor por km');
    const minimumFeeCents = parseMoneyToCents(ui.taxiMinimumFee.value, 'Valor mínimo');
    const maxDistanceText = ui.taxiMaxDistance.value.trim().replace(',', '.');
    const maxDistanceKm = Number(maxDistanceText);

    if (!Number.isFinite(maxDistanceKm) || maxDistanceKm < 0 || maxDistanceKm > 1000) {
      throw new Error('Raio máximo inválido. Informe um número entre 0 e 1000 km.');
    }

    const priceNote = ui.taxiPriceNote.value.trim();
    if (priceNote.length > 250) {
      throw new Error('A observação deve ter no máximo 250 caracteres.');
    }

    payload = {
      originAddress,
      baseFeeCents,
      perKmCents,
      minimumFeeCents,
      maxDistanceKm,
      roundTrip: ui.taxiRoundTrip.checked,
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
    const data = await api('/api/admin/bookings');
    state.bookings = Array.isArray(data.bookings) ? data.bookings : [];
    renderBookings();
  } catch (error) {
    if (handleAuthError(error, ui.bookingsAlert)) return;
    ui.bookingsList.replaceChildren(
      makeEl('p', 'admin-empty', 'Não foi possível carregar as solicitações.')
    );
  }
}

function addBookingInfo(grid, label, value) {
  const wrapper = makeEl('div');
  wrapper.appendChild(makeEl('strong', '', `${label}: `));
  wrapper.appendChild(document.createTextNode(value || '—'));
  grid.appendChild(wrapper);
}

function createBookingItem(booking) {
  const item = makeEl('article', 'admin-item');
  const main = makeEl('div', 'admin-item-main');

  const head = makeEl('div', 'admin-item-head');
  const title = makeEl('div', 'admin-item-title');
  title.appendChild(makeEl('h3', '', `Solicitação #${booking.id}`));
  title.appendChild(
    makeEl(
      'span',
      `admin-badge ${
        booking.status === 'cancelado' ? 'admin-badge-inactive' : 'admin-badge-featured'
      }`,
      BOOKING_STATUS_LABELS[booking.status] || booking.status
    )
  );
  head.appendChild(title);
  head.appendChild(makeEl('span', 'admin-item-meta', formatDateTime(booking.createdAt)));
  main.appendChild(head);

  const grid = makeEl('div', 'booking-grid');
  addBookingInfo(grid, 'Tutor(a)', booking.tutorName);
  addBookingInfo(
    grid,
    'Pet',
    `${booking.petName} (${booking.petType}${booking.petBreed ? ` • ${booking.petBreed}` : ''})`
  );
  addBookingInfo(grid, 'Serviço', booking.serviceName);
  addBookingInfo(grid, 'Dia/Turno preferido', booking.preferredPeriod || 'A combinar');
  main.appendChild(grid);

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
      taxi.appendChild(makeEl('strong', '', 'Valor estimado: '));
      taxi.appendChild(document.createTextNode(formatBRL(quote.estimatedPriceCents)));
      if (quote.outsideArea) {
        taxi.appendChild(
          document.createTextNode(
            ` (fora do raio padrão de ${formatKm(quote.maxDistanceKm)} km)`
          )
        );
      }
    } else if (booking.estimatedPriceCents !== null && booking.estimatedPriceCents !== undefined) {
      taxi.appendChild(makeEl('strong', '', 'Valor estimado: '));
      taxi.appendChild(document.createTextNode(formatBRL(booking.estimatedPriceCents)));
    }
    main.appendChild(taxi);
  }

  const assignment = makeEl('div', 'booking-assignment');
  addBookingInfo(
    assignment,
    'Valor final',
    booking.priceCents === null ? 'a definir' : formatBRL(booking.priceCents)
  );
  booking.assignments.forEach(({ role, collaborators }) => {
    const names = collaborators.map(({ name, amountCents }) => `${name} (${formatBRL(amountCents)})`);
    addBookingInfo(assignment, ROLE_LABELS[role], names.join(', ') || 'a definir');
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
      showToast('Status da solicitação atualizado.');
      updateBooking(data.booking);
    } catch (error) {
      statusSelect.value = previousStatus;
      statusSelect.disabled = false;
      handleAuthError(error, ui.bookingsAlert);
    }
  });

  statusRow.appendChild(statusLabel);
  statusRow.appendChild(statusSelect);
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

  item.appendChild(main);
  return item;
}

function renderBookings() {
  ui.bookingsList.replaceChildren();
  if (!state.bookings.length) {
    ui.bookingsList.appendChild(
      makeEl('p', 'admin-empty', 'Nenhuma solicitação recebida ainda.')
    );
    return;
  }
  state.bookings.forEach((booking) => ui.bookingsList.appendChild(createBookingItem(booking)));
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
  if (booking.priceCents !== null) return booking.priceCents;
  if (booking.estimatedPriceCents !== null) return booking.estimatedPriceCents;
  const match = String(booking.servicePriceLabel || '').match(/R\$\s*(\d[\d.]*(?:,\d{1,2})?)/);
  if (!match) return null;
  try {
    return parseMoneyToCents(match[1], 'Preço do catálogo');
  } catch {
    return null;
  }
}

function createRoleFieldset(booking, rule) {
  const assignment = booking.assignments.find(({ role }) => role === rule.role);
  const assignedIds = assignment ? assignment.collaborators.map(({ id }) => id) : [];
  const options = state.collaborators.filter(
    ({ id, active, roles }) => roles.includes(rule.role) && (active || assignedIds.includes(id))
  );

  const fieldset = makeEl('fieldset', 'admin-field admin-fieldset');
  fieldset.appendChild(
    makeEl('legend', '', `${ROLE_LABELS[rule.role]} — repasse de ${commissionText(rule)}`)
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

/* Prévia com a mesma divisão feita pela API ao salvar. */
function updateAssignmentPreview() {
  const { rules } = state.assignment.booking;
  showAlert(ui.assignmentError, '');
  let priceCents = null;
  try {
    priceCents = parseMoneyToCents(ui.bookingPrice.value, 'Valor final');
  } catch {
    // Valor ainda incompleto: a prévia volta quando ele for válido.
  }

  let payoutsCents = 0;
  rules.forEach((rule) => {
    const checkboxes = getRoleCheckboxes(rule.role);
    const selected = checkboxes
      .filter((checkbox) => checkbox.checked)
      .sort((a, b) => Number(a.value) - Number(b.value));
    const commissionCents =
      rule.commissionType === 'fixed'
        ? Math.min(rule.commissionValue, priceCents)
        : Math.round((priceCents * rule.commissionValue) / 100);

    checkboxes.forEach((checkbox) => {
      const position = selected.indexOf(checkbox);
      const amountCents =
        Math.floor(commissionCents / selected.length) +
        (position < commissionCents % selected.length ? 1 : 0);
      const visible = position !== -1 && priceCents !== null;
      checkbox.closest('label').querySelector('.assignment-amount').textContent = visible
        ? formatBRL(amountCents)
        : '';
    });
    payoutsCents += commissionCents;
  });

  if (priceCents === null) {
    ui.assignmentPreview.textContent = 'Informe o valor final para calcular os repasses.';
  } else if (rules.every((rule) => !rule.commissionValue)) {
    ui.assignmentPreview.textContent =
      'O repasse deste serviço ainda está em 0%. Defina os percentuais na aba Serviços.';
  } else {
    ui.assignmentPreview.textContent = `Repasses: ${formatBRL(payoutsCents)} • Fica para a loja: ${formatBRL(
      priceCents - payoutsCents
    )}`;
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
  const priceCents = suggestPriceCents(booking);
  ui.assignmentTitle.textContent = `Responsáveis e valor — solicitação #${booking.id}`;
  ui.assignmentSummary.textContent = `${booking.petName} (${booking.petType}) • ${booking.tutorName} • ${booking.serviceName}`;
  ui.bookingPrice.value = priceCents === null ? '' : centsToInput(priceCents);
  ui.bookingPriceHint.textContent =
    booking.estimatedPriceCents === null
      ? `Preço no catálogo: ${booking.servicePriceLabel || 'não informado'}`
      : `Estimativa pela rota: ${formatBRL(booking.estimatedPriceCents)}`;
  ui.bookingRoles.replaceChildren(
    ...booking.rules.map((rule) => createRoleFieldset(booking, rule))
  );

  const saveText = conclude ? 'Salvar e concluir' : 'Salvar';
  ui.assignmentSaveBtn.textContent = saveText;
  ui.assignmentSaveBtn.dataset.idleText = saveText;
  updateAssignmentPreview();
  openModal('booking-assignment-modal');
  setTimeout(() => ui.bookingPrice.focus(), 50);
}

async function handleAssignmentSubmit(event) {
  event.preventDefault();
  showAlert(ui.assignmentError, '');

  const { booking, conclude } = state.assignment;
  const collaborators = {};
  let priceCents;
  try {
    priceCents = parseMoneyToCents(ui.bookingPrice.value, 'Valor final');
    booking.rules.forEach(({ role }) => {
      collaborators[role] = getRoleCheckboxes(role)
        .filter((checkbox) => checkbox.checked)
        .map((checkbox) => Number(checkbox.value));
      if (!collaborators[role].length) {
        throw new Error(`Selecione ao menos um responsável: ${ROLE_LABELS[role]}.`);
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
      body: { priceCents, collaborators },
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
  [
    ['Atendimentos concluídos', String(totals.bookingsCount)],
    ['Receita', formatBRL(totals.revenueCents)],
    ['Repasses', formatBRL(totals.payoutsCents)],
    ['Fica para a loja', formatBRL(totals.revenueCents - totals.payoutsCents)],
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
      ],
      bookings.map((booking) => [
        formatDateTime(booking.completedAt),
        `#${booking.id} — ${booking.petName} (${booking.tutorName})`,
        booking.serviceName,
        booking.payouts
          .map(({ name, amountCents }) => `${name}: ${formatBRL(amountCents)}`)
          .join(' • ') || 'Sem responsável',
        formatBRL(booking.priceCents),
      ]),
      ['Total', '', '', formatBRL(totals.payoutsCents), formatBRL(totals.revenueCents)]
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
  ui.taxiBaseFee = document.getElementById('taxi-base-fee');
  ui.taxiPerKm = document.getElementById('taxi-per-km');
  ui.taxiMinimumFee = document.getElementById('taxi-minimum-fee');
  ui.taxiMaxDistance = document.getElementById('taxi-max-distance');
  ui.taxiRoundTrip = document.getElementById('taxi-round-trip');
  ui.taxiPriceNote = document.getElementById('taxi-price-note');
  ui.taxiSettingsError = document.getElementById('taxi-settings-error');
  ui.taxiSaveBtn = document.getElementById('taxi-save-btn');

  ui.bookingsAlert = document.getElementById('bookings-alert');
  ui.bookingsList = document.getElementById('bookings-list');
  ui.refreshBookingsBtn = document.getElementById('refresh-bookings-btn');

  ui.assignmentModal = document.getElementById('booking-assignment-modal');
  ui.assignmentTitle = document.getElementById('booking-assignment-title');
  ui.assignmentForm = document.getElementById('booking-assignment-form');
  ui.assignmentSummary = document.getElementById('booking-assignment-summary');
  ui.bookingPrice = document.getElementById('booking-price');
  ui.bookingPriceHint = document.getElementById('booking-price-hint');
  ui.bookingRoles = document.getElementById('booking-roles');
  ui.assignmentPreview = document.getElementById('booking-assignment-preview');
  ui.assignmentError = document.getElementById('booking-assignment-error');
  ui.assignmentSaveBtn = document.getElementById('booking-assignment-save-btn');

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
    if (ui.serviceIsTaxi.checked) {
      const taxiCheckbox = document.querySelector(
        'input[name="service-category"][value="taxi"]'
      );
      if (taxiCheckbox) taxiCheckbox.checked = true;
      fillServiceRoles([{ role: 'motorista', commissionType: 'percent', commissionValue: 0 }]);
    }
  });
  getServiceRoleRows().forEach((row) => {
    row.checkbox.addEventListener('change', () => syncServiceRoleRow(row));
    row.type.addEventListener('change', () => {
      row.value.value = '';
      syncServiceRoleRow(row);
    });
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
  ui.refreshBookingsBtn.addEventListener('click', loadBookings);

  ui.assignmentForm.addEventListener('submit', handleAssignmentSubmit);
  ui.bookingPrice.addEventListener('input', updateAssignmentPreview);
  ui.bookingRoles.addEventListener('change', updateAssignmentPreview);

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
