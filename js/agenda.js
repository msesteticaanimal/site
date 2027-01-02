/* ==========================================================================
   MS Estética Animal — Agenda Online
   ========================================================================== */

(function () {
  'use strict';

  const WHATSAPP_NUMBER = '5551998104970';
  const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const WEEKDAY_LONG = [
    'Domingo',
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
  ];
  const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const SPECIES_LABELS = { cao: 'Cão', gato: 'Gato' };
  const SERVICE_SPECIES_LABELS = { cao: 'Cães', gato: 'Gatos', ambos: 'Cães e gatos' };
  const SIZE_LABELS = { P: 'Pequeno', M: 'Médio', G: 'Grande' };
  const ADDRESS_FIELD_IDS = [
    'cep',
    'address-street',
    'address-number',
    'address-neighborhood',
    'address-city',
  ];

  const state = {
    config: null,
    services: [],
    servicesError: '',
    selectedServices: new Map(),
    days: [],
    maxDate: '',
    nextDaysFrom: '',
    selectedDate: '',
    selectedTime: '',
    slots: [],
    dayRequestId: 0,
    lookupDigits: '',
    lookupFound: false,
    lookupTimer: null,
    lookupRequestId: 0,
    phoneVerificationToken: '',
    verifiedPhoneDigits: '',
    otpCooldownTimer: null,
    otpCooldownUntil: 0,
    autoName: '',
    autoAddress: '',
    autoAddressFields: null,
    cepTimer: null,
    cepRequestId: 0,
    cepLookupDigits: '',
    petNameEdited: false,
    petGuardTimers: [],
    registeredPets: [],
    quote: null,
    quoteAddress: '',
    turnstileWidgetId: null,
    turnstileToken: '',
    submitting: false,
  };

  const currencyFormatter = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

  const $ = (id) => document.getElementById(id);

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

  function todayLocalIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  }

  function addDaysText(dateText, days) {
    const [year, month, day] = String(dateText).split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + days));
    return date.toISOString().slice(0, 10);
  }

  function parseDateParts(dateText) {
    const [year, month, day] = String(dateText).split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return { weekday: date.getUTCDay(), day, month, year };
  }

  function formatDateBR(dateText) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText || '')) return dateText || '';
    const { day, month, year } = parseDateParts(dateText);
    return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  }

  function formatDateLong(dateText) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText || '')) return '';
    const { weekday } = parseDateParts(dateText);
    return `${WEEKDAY_LONG[weekday]}, ${formatDateBR(dateText)}`;
  }

  /* --------------------------------------------------------------------------
     Requisições
     -------------------------------------------------------------------------- */

  async function requestJson(url, options = {}) {
    let response;
    try {
      response = await fetch(url, { credentials: 'same-origin', ...options });
    } catch {
      throw new Error('Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.');
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || !data || !data.ok) {
      const error = new Error(
        (data && data.error) || 'Não foi possível concluir a operação. Tente novamente.'
      );
      error.status = response.status;
      error.code = data && data.code;
      throw error;
    }
    return data;
  }

  function apiGet(url) {
    return requestJson(url, { headers: { Accept: 'application/json' } });
  }

  function apiPost(url, body) {
    return requestJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function showFeedback(message, type = 'error') {
    const el = $('agenda-feedback');
    el.textContent = message || '';
    el.className = `agenda-alert${type === 'success' ? ' is-success' : ''}`;
    el.hidden = !message;
  }

  /* --------------------------------------------------------------------------
     Telefone e cadastro do tutor/pet
     -------------------------------------------------------------------------- */

  function phoneDigits(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
      digits = digits.slice(2);
    }
    return digits.slice(0, 11);
  }

  function formatPhone(value) {
    const digits = phoneDigits(value);
    if (!digits) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }

  function isValidPhoneDigits(digits) {
    if (digits.length !== 10 && digits.length !== 11) return false;
    const ddd = Number(digits.slice(0, 2));
    if (!Number.isInteger(ddd) || ddd < 11 || ddd > 99) return false;
    const subscriber = digits.slice(2);
    if (subscriber.length === 9) return subscriber.startsWith('9');
    return /^[2-5]/.test(subscriber);
  }

  function setPhoneStatus(message, type = '') {
    const el = $('phone-status');
    el.textContent = message;
    el.className = `agenda-hint${type ? ` is-${type}` : ''}`;
  }

  function setPhoneOtpStatus(message, type = '') {
    const el = $('phone-otp-status');
    if (!el) return;
    el.textContent = message || '';
    el.className = `agenda-hint${type ? ` is-${type}` : ''}`;
  }

  function hidePhoneOtpField() {
    const field = $('phone-otp-field');
    if (!field) return;
    field.hidden = true;
    const verify = $('phone-otp-verify');
    if (verify) verify.hidden = true;
    const code = $('phone-otp-code');
    if (code) code.value = '';
    setPhoneOtpStatus('');
    clearTimeout(state.otpCooldownTimer);
    state.otpCooldownTimer = null;
    state.otpCooldownUntil = 0;
    const button = $('phone-otp-request-btn');
    if (button) {
      button.disabled = false;
      button.textContent = 'Enviar código de verificação';
    }
  }

  function resetPhoneVerification() {
    state.phoneVerificationToken = '';
    state.verifiedPhoneDigits = '';
    hidePhoneOtpField();
  }

  function showPhoneOtpField(data) {
    const field = $('phone-otp-field');
    if (!field) return;
    const verify = $('phone-otp-verify');
    if (verify) verify.hidden = true;
    const message = $('phone-otp-message');
    if (message) {
      const label = data.client && data.client.name ? data.client.name : 'este telefone';
      message.textContent = `Cadastro localizado para ${label} (${data.phone}). Para preencher automaticamente, confirme que o telefone é seu: enviaremos um código por WhatsApp/SMS.`;
    }
    const button = $('phone-otp-request-btn');
    if (button) {
      button.disabled = false;
      button.textContent = 'Enviar código de verificação';
    }
    setPhoneOtpStatus('');
    field.hidden = false;
  }

  async function getSecurityProof() {
    if (!window.MSSecurity) {
      throw new Error('Não foi possível validar a segurança do envio. Recarregue a página.');
    }
    return window.MSSecurity.getProof();
  }

  function startOtpCooldown(seconds) {
    clearTimeout(state.otpCooldownTimer);
    const button = $('phone-otp-request-btn');
    if (!button) return;
    const total = Math.max(1, Number(seconds) || 60);
    state.otpCooldownUntil = Date.now() + total * 1000;
    const tick = () => {
      const remaining = Math.ceil((state.otpCooldownUntil - Date.now()) / 1000);
      if (remaining > 0) {
        button.disabled = true;
        button.textContent = `Reenviar código em ${remaining}s`;
        state.otpCooldownTimer = setTimeout(tick, 1000);
      } else {
        state.otpCooldownTimer = null;
        state.otpCooldownUntil = 0;
        if (!$('phone-otp-field').hidden) {
          button.disabled = false;
          button.textContent = 'Reenviar código';
        }
      }
    };
    tick();
  }

  function clearInvalid(element) {
    if (element && element.classList) element.classList.remove('is-invalid');
  }

  function markInvalid(element) {
    if (element && element.classList) element.classList.add('is-invalid');
  }

  function normalizeCopyText(value) {
    return String(value || '').trim().toLocaleLowerCase('pt-BR');
  }

  function petNameWasCopiedFromTutor() {
    const tutorInput = $('tutor-name');
    const petInput = $('pet-name');
    if (!tutorInput || !petInput) return false;
    const tutor = normalizeCopyText(tutorInput.value);
    const pet = normalizeCopyText(petInput.value);
    return Boolean(tutor && pet && tutor === pet);
  }

  /* Navegadores podem preencher "Nome do pet" com o nome do tutor. Só limpamos
     quando o campo do pet não foi editado manualmente pelo usuário. */
  function clearCopiedPetName() {
    if (state.petNameEdited || !petNameWasCopiedFromTutor()) return;
    const petInput = $('pet-name');
    petInput.value = '';
    clearInvalid(petInput);
    updateSummary();
  }

  function scheduleCopiedPetCleanup() {
    state.petGuardTimers.forEach((timer) => clearTimeout(timer));
    state.petGuardTimers = [0, 150, 600].map((delay) =>
      setTimeout(() => {
        clearCopiedPetName();
      }, delay)
    );
  }

  function cepDigits(value) {
    return String(value || '').replace(/\D/g, '').slice(0, 8);
  }

  function formatCep(value) {
    const digits = cepDigits(value);
    if (digits.length <= 5) return digits;
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }

  function addressFieldValues() {
    return {
      cep: $('cep').value,
      street: $('address-street').value,
      number: $('address-number').value,
      neighborhood: $('address-neighborhood').value,
      city: $('address-city').value,
    };
  }

  function setAddressFieldValues(values) {
    $('cep').value = values.cep || '';
    $('address-street').value = values.street || '';
    $('address-number').value = values.number || '';
    $('address-neighborhood').value = values.neighborhood || '';
    $('address-city').value = values.city || '';
  }

  function hasAnyAddressValue() {
    return Object.values(addressFieldValues()).some((value) => String(value || '').trim());
  }

  function addressMatchesAuto() {
    if (!state.autoAddressFields) return false;
    const current = addressFieldValues();
    return Object.keys(current).every((key) => current[key] === state.autoAddressFields[key]);
  }

  function parseStoredAddress(raw) {
    let text = String(raw || '').trim();
    if (!text) return null;

    let cep = '';
    const cepMatch = text.match(/(?:,\s*)?(?:cep\s*:?\s*)?(\d{5}-?\d{3})\s*$/i);
    if (cepMatch) {
      cep = formatCep(cepMatch[1]);
      text = text.slice(0, cepMatch.index).trim().replace(/[,\s]+$/g, '');
    }
    text = text.replace(/\s*[\/-]\s*[A-Za-z]{2}\s*$/, '').trim();

    const parts = text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!parts.length) return null;

    const street = parts[0];
    let rest = parts.slice(1);
    let number = '';
    const numberIndex = rest.findIndex(
      (part) => /^(?:n[ºo°.]?\s*)?\d+[A-Za-z]?$/i.test(part) || /^s\/?n$/i.test(part)
    );
    if (numberIndex >= 0) {
      number = rest[numberIndex]
        .replace(/^(?:n[ºo°.]?|n[uú]mero)\s*/i, '')
        .trim();
      rest = rest.filter((_, index) => index !== numberIndex);
    }

    let neighborhood = '';
    let city = '';
    if (rest.length === 1) {
      city = rest[0];
    } else if (rest.length >= 2) {
      neighborhood = rest.slice(0, -1).join(', ');
      city = rest[rest.length - 1];
    }

    return { cep, street, number, neighborhood, city };
  }

  function clearAutoAddressIfUnchanged() {
    if (!state.autoAddressFields || !addressMatchesAuto()) return;
    setAddressFieldValues({ cep: '', street: '', number: '', neighborhood: '', city: '' });
    state.autoAddress = '';
    state.autoAddressFields = null;
    state.cepLookupDigits = '';
    setCepStatus('');
    resetTaxiQuoteIfAddressChanged();
  }

  function fillTutorFromClient(client) {
    const nameInput = $('tutor-name');
    if (client && client.name && (!nameInput.value.trim() || nameInput.value === state.autoName)) {
      nameInput.value = client.name;
      state.autoName = client.name;
      clearInvalid(nameInput);
      scheduleCopiedPetCleanup();
    }
    if (
      client &&
      client.address &&
      (!hasAnyAddressValue() || (state.autoAddress && addressMatchesAuto()))
    ) {
      const parsed = parseStoredAddress(client.address);
      if (parsed) {
        setAddressFieldValues(parsed);
        state.autoAddress = client.address;
        state.autoAddressFields = addressFieldValues();
        state.cepLookupDigits = cepDigits(parsed.cep);
        ['cep', 'address-street', 'address-number', 'address-neighborhood', 'address-city'].forEach(
          (id) => clearInvalid($(id))
        );
        setCepStatus(
          parsed.cep ? 'Endereço preenchido pelo seu cadastro.' : '',
          parsed.cep ? 'success' : ''
        );
        resetTaxiQuoteIfAddressChanged();
      }
    }
  }

  function renderRegisteredPets(pets) {
    state.registeredPets = Array.isArray(pets) ? pets : [];
    const container = $('pet-quick');
    const chips = $('pet-chips');
    chips.replaceChildren();
    if (!state.registeredPets.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    state.registeredPets.forEach((pet) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pet-chip';
      const species = SPECIES_LABELS[pet.species];
      button.textContent = `${pet.name}${species ? ` • ${species}` : ''}${
        pet.size ? ` (${pet.size})` : ''
      }`;
      button.addEventListener('click', () => {
        fillPetFromRegistered(pet, button);
      });
      chips.appendChild(button);
    });

    const newPetButton = document.createElement('button');
    newPetButton.type = 'button';
    newPetButton.className = 'pet-chip';
    newPetButton.textContent = '+ Novo pet';
    newPetButton.addEventListener('click', () => {
      clearPetFields();
      markSelectedPetChip(newPetButton);
      $('pet-name').focus();
    });
    chips.appendChild(newPetButton);
  }

  function markSelectedPetChip(activeButton) {
    $('pet-chips')
      .querySelectorAll('.pet-chip')
      .forEach((chip) => chip.classList.toggle('is-selected', chip === activeButton));
  }

  function clearPetFields() {
    state.petNameEdited = false;
    $('pet-name').value = '';
    $('pet-breed').value = '';
    $('notes').value = '';
    document.querySelectorAll('input[name="species"]').forEach((input) => {
      input.checked = false;
    });
    document.querySelectorAll('input[name="size"]').forEach((input) => {
      input.checked = false;
    });
    clearInvalid($('pet-name'));
    document.querySelectorAll('.segmented.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
    syncServicesWithSpecies();
    updateSummary();
  }

  function fillPetFromRegistered(pet, button) {
    state.petNameEdited = true;
    $('pet-name').value = pet.name || '';
    $('pet-breed').value = pet.breed || '';
    $('notes').value = pet.notes || '';
    const speciesInput = document.querySelector(
      `input[name="species"][value="${pet.species === 'gato' ? 'gato' : 'cao'}"]`
    );
    document.querySelectorAll('input[name="species"]').forEach((input) => {
      input.checked = Boolean(pet.species && input === speciesInput);
    });
    const sizeInput = document.querySelector(
      `input[name="size"][value="${pet.size === 'M' || pet.size === 'G' ? pet.size : pet.size === 'P' ? 'P' : ''}"]`
    );
    document.querySelectorAll('input[name="size"]').forEach((input) => {
      input.checked = Boolean(pet.size && input === sizeInput);
    });
    clearInvalid($('pet-name'));
    document.querySelectorAll('.segmented.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
    markSelectedPetChip(button);
    syncServicesWithSpecies({ announce: true });
    updateSummary();
  }

  async function lookupPhone(digits, { force = false } = {}) {
    if (!isValidPhoneDigits(digits)) return;
    if (!force && digits === state.lookupDigits) return;
    const requestId = ++state.lookupRequestId;
    setPhoneStatus('Verificando segurança e buscando seu cadastro...');
    try {
      const proof = await getSecurityProof();
      if (requestId !== state.lookupRequestId) return;
      const params = new URLSearchParams({
        phone: digits,
        challengeId: proof.challengeId,
        challengeAnswer: proof.challengeAnswer,
      });
      if (state.verifiedPhoneDigits === digits && state.phoneVerificationToken) {
        params.set('verificationToken', state.phoneVerificationToken);
      }
      const data = await apiGet(`/api/agenda/client?${params.toString()}`);
      if (requestId !== state.lookupRequestId) return;
      state.lookupDigits = digits;
      if (data.found) {
        state.lookupFound = true;
        if (data.verified) {
          fillTutorFromClient(data.client);
          renderRegisteredPets(data.pets);
          hidePhoneOtpField();
          setPhoneStatus('Telefone confirmado e cadastro localizado. Confira os dados abaixo.', 'success');
        } else {
          if (state.verifiedPhoneDigits === digits) resetPhoneVerification();
          renderRegisteredPets([]);
          showPhoneOtpField(data);
          const label = data.client && data.client.name ? data.client.name : 'este telefone';
          setPhoneStatus(
            `Cadastro localizado para ${label} (${data.phone}). Confirme o telefone para preencher automaticamente.`,
            'success'
          );
        }
      } else {
        if (state.verifiedPhoneDigits === digits) resetPhoneVerification();
        state.lookupFound = false;
        hidePhoneOtpField();
        renderRegisteredPets([]);
        setPhoneStatus('Tudo certo! Vamos cadastrar seus dados nesta solicitação.', 'success');
      }
    } catch (error) {
      if (requestId !== state.lookupRequestId) return;
      setPhoneStatus(error.message || 'Não foi possível consultar o telefone agora.', 'error');
    }
  }

  function handlePhoneInput() {
    const input = $('phone');
    const formatted = formatPhone(input.value);
    if (input.value !== formatted) input.value = formatted;
    clearInvalid(input);
    const digits = phoneDigits(input.value);
    clearTimeout(state.lookupTimer);

    if (state.verifiedPhoneDigits && state.verifiedPhoneDigits !== digits) {
      resetPhoneVerification();
    }
    if (state.lookupDigits && state.lookupDigits !== digits) {
      state.lookupDigits = '';
      state.lookupFound = false;
      renderRegisteredPets([]);
      hidePhoneOtpField();
      const nameInput = $('tutor-name');
      if (nameInput && state.autoName && nameInput.value === state.autoName) {
        nameInput.value = '';
        state.autoName = '';
      }
      clearAutoAddressIfUnchanged();
    }

    if (!digits) {
      state.lookupRequestId += 1;
      state.lookupDigits = '';
      state.lookupFound = false;
      resetPhoneVerification();
      renderRegisteredPets([]);
      setPhoneStatus('Informe com DDD. Usamos o telefone para localizar seu cadastro.');
      return;
    }
    if (!isValidPhoneDigits(digits)) {
      if (state.lookupDigits) {
        state.lookupRequestId += 1;
        state.lookupDigits = '';
        state.lookupFound = false;
        renderRegisteredPets([]);
      }
      hidePhoneOtpField();
      setPhoneStatus(
        digits.length < 10
          ? 'Digite o DDD e o número completo do telefone.'
          : 'Confira o número: use DDD + número (celular com 9 no início).'
      );
      return;
    }
    if (digits === state.lookupDigits) {
      if (!state.lookupFound) setPhoneStatus('Telefone já consultado.', 'success');
      return;
    }
    setPhoneStatus('Buscando seu cadastro...');
    state.lookupTimer = setTimeout(() => lookupPhone(digits), 450);
  }

  async function requestPhoneOtp() {
    const digits = phoneDigits($('phone').value);
    if (!isValidPhoneDigits(digits)) {
      setPhoneStatus('Informe um telefone válido com DDD antes de solicitar o código.', 'error');
      return;
    }
    const button = $('phone-otp-request-btn');
    button.disabled = true;
    button.textContent = 'Enviando...';
    setPhoneOtpStatus('Preparando envio seguro do código...');
    try {
      const proof = await getSecurityProof();
      const turnstileEnabled = Boolean(state.config && state.config.turnstileSiteKey);
      const turnstileToken = getTurnstileToken();
      if (turnstileEnabled && !turnstileToken) {
        throw new Error('Confirme a verificação de segurança antes de solicitar o código.');
      }
      const data = await apiPost('/api/agenda/phone-otp/request', {
        phone: digits,
        challengeId: proof.challengeId,
        challengeAnswer: proof.challengeAnswer,
        turnstileToken,
        website: $('website').value,
      });
      resetTurnstile();
      state.lookupDigits = digits;
      const verifyBox = $('phone-otp-verify');
      if (verifyBox) verifyBox.hidden = false;
      const codeInput = $('phone-otp-code');
      if (codeInput) {
        codeInput.value = '';
        codeInput.focus();
      }
      const channelLabel = data.channel === 'sms' ? 'SMS' : 'WhatsApp';
      const minutes = Math.max(1, Math.round((Number(data.expiresInSeconds) || 600) / 60));
      setPhoneOtpStatus(
        `Código enviado por ${channelLabel} para ${data.phone}. Válido por ${minutes} minutos.`,
        'success'
      );
      startOtpCooldown(Number(data.resendInSeconds) || 60);
    } catch (error) {
      resetTurnstile();
      setPhoneOtpStatus(
        error.message || 'Não foi possível enviar o código agora. Tente novamente.',
        'error'
      );
      button.disabled = false;
      button.textContent = 'Enviar código de verificação';
    }
  }

  async function verifyPhoneOtp() {
    const digits = phoneDigits($('phone').value);
    const code = String($('phone-otp-code').value || '').replace(/\D/g, '');
    if (!isValidPhoneDigits(digits)) {
      setPhoneOtpStatus('Informe um telefone válido com DDD.', 'error');
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      setPhoneOtpStatus('Informe os 6 dígitos do código recebido.', 'error');
      $('phone-otp-code').focus();
      return;
    }
    const button = $('phone-otp-verify-btn');
    button.disabled = true;
    button.textContent = 'Confirmando...';
    try {
      const data = await apiPost('/api/agenda/phone-otp/verify', {
        phone: digits,
        code,
      });
      state.phoneVerificationToken = data.verificationToken || '';
      state.verifiedPhoneDigits = digits;
      state.lookupDigits = digits;
      state.lookupFound = true;
      fillTutorFromClient(data.client);
      renderRegisteredPets(data.pets || []);
      hidePhoneOtpField();
      setPhoneStatus('Telefone confirmado! Dados do tutor e dos pets preenchidos automaticamente.', 'success');
      showFeedback('');
      updateSummary();
    } catch (error) {
      setPhoneOtpStatus(error.message || 'Código inválido. Tente novamente.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Confirmar código';
    }
  }

  /* --------------------------------------------------------------------------
     Serviços (seleção múltipla)
     -------------------------------------------------------------------------- */

  function serviceKey(service) {
    return Number(service.id);
  }

  function serviceById(id) {
    return state.services.find((service) => Number(service.id) === Number(id)) || null;
  }

  function selectedSpecies() {
    const input = document.querySelector('input[name="species"]:checked');
    return input ? input.value : '';
  }

  function serviceSupportsSpecies(service, species) {
    if (!service) return false;
    if (!species || service.isTaxi) return true;
    const serviceSpecies = service.species || 'cao';
    return serviceSpecies === 'ambos' || serviceSpecies === species;
  }

  function availableServices() {
    const species = selectedSpecies();
    return state.services.filter((service) => serviceSupportsSpecies(service, species));
  }

  function updateServicesSpeciesHint(removedNames = []) {
    const hint = $('services-species-hint');
    if (!hint) return;
    const species = selectedSpecies();
    let message = species
      ? `Exibindo serviços para ${species === 'gato' ? 'gatos' : 'cães'}. O Táxi Pet está disponível para cães e gatos.`
      : 'Selecione a espécie do pet para filtrar os serviços compatíveis.';
    if (removedNames.length) {
      message += ` Removido(s) da seleção por incompatibilidade: ${removedNames.join(', ')}.`;
    }
    hint.textContent = message;
    hint.classList.toggle('is-error', removedNames.length > 0);
  }

  function createServiceOption(service) {
    const label = document.createElement('label');
    label.className = `service-option${service.isTaxi ? ' service-option-taxi' : ''}`;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'service-option-check';
    input.name = 'services';
    input.value = String(service.id);
    input.dataset.serviceId = String(service.id);
    input.checked = state.selectedServices.has(serviceKey(service));
    input.addEventListener('change', () => {
      toggleService(service, input.checked);
    });

    const body = document.createElement('span');
    body.className = 'service-option-body';

    const head = document.createElement('span');
    head.className = 'service-option-head';
    const name = document.createElement('span');
    name.className = 'service-option-name';
    name.textContent = service.name;
    head.appendChild(name);
    if (service.isTaxi) {
      const tag = document.createElement('span');
      tag.className = 'service-option-tag';
      tag.textContent = 'Serviço';
      head.appendChild(tag);
    }

    const meta = document.createElement('span');
    meta.className = 'service-option-meta';
    const speciesText = service.isTaxi
      ? 'Cães e gatos'
      : SERVICE_SPECIES_LABELS[service.species || 'cao'] || '';
    meta.textContent = [
      service.isTaxi ? 'Busca e entrega do pet' : '',
      service.isTaxi ? '' : service.categoryLabel,
      service.priceLabel,
      speciesText,
    ]
      .filter(Boolean)
      .join(' • ');

    body.appendChild(head);
    if (meta.textContent) body.appendChild(meta);
    label.appendChild(input);
    label.appendChild(body);
    label.classList.toggle('is-selected', input.checked);
    return label;
  }

  function servicesEmptyElement(message) {
    const empty = document.createElement('p');
    empty.className = 'services-empty';
    empty.textContent = message;
    return empty;
  }

  function renderServices() {
    const taxiContainer = $('taxi-service-options');
    const otherContainer = $('other-services');
    if (!taxiContainer || !otherContainer) return;
    taxiContainer.replaceChildren();
    otherContainer.replaceChildren();

    if (!state.services.length) {
      const message = state.servicesError || 'Carregando serviços...';
      taxiContainer.appendChild(servicesEmptyElement(message));
      otherContainer.appendChild(servicesEmptyElement(message));
      return;
    }

    const available = availableServices();
    const taxiServices = available.filter((service) => service.isTaxi);
    const otherServices = available.filter((service) => !service.isTaxi);

    if (taxiServices.length) {
      taxiServices.forEach((service) => taxiContainer.appendChild(createServiceOption(service)));
    } else {
      taxiContainer.appendChild(servicesEmptyElement('Táxi Pet indisponível no momento.'));
    }

    if (otherServices.length) {
      otherServices.forEach((service) => otherContainer.appendChild(createServiceOption(service)));
    } else {
      otherContainer.appendChild(
        servicesEmptyElement(
          selectedSpecies()
            ? 'Nenhum serviço disponível para a espécie selecionada.'
            : 'Nenhum serviço disponível no momento.'
        )
      );
    }
  }

  function syncServiceOptionState() {
    document.querySelectorAll('.service-option-check').forEach((input) => {
      const selected = state.selectedServices.has(Number(input.dataset.serviceId));
      input.checked = selected;
      const label = input.closest('.service-option');
      if (label) label.classList.toggle('is-selected', selected);
    });
  }

  function syncServicesWithSpecies({ announce = false } = {}) {
    const species = selectedSpecies();
    const removed = [];
    for (const [id, service] of state.selectedServices) {
      if (!serviceSupportsSpecies(service, species)) {
        state.selectedServices.delete(id);
        removed.push(service.name);
      }
    }
    renderServices();
    afterServicesChanged();
    updateServicesSpeciesHint(removed);
    if (announce && removed.length) {
      showFeedback(
        `${removed.join(', ')}: serviço(s) removido(s) porque não está(ão) disponível(is) para ${
          species === 'gato' ? 'gatos' : 'cães'
        }.`
      );
    }
  }

  function hasSelectedTaxi() {
    return [...state.selectedServices.values()].some((service) => service.isTaxi);
  }

  function updateTaxiVisibility() {
    const hasTaxi = hasSelectedTaxi();
    const field = $('taxi-field');
    if (!field) return;
    field.hidden = !hasTaxi;
    for (const id of ADDRESS_FIELD_IDS) {
      const input = $(id);
      if (!input) continue;
      if (hasTaxi) {
        input.setAttribute('aria-required', 'true');
      } else {
        input.removeAttribute('aria-required');
        clearInvalid(input);
      }
    }
    if (!hasTaxi) {
      state.quote = null;
      state.quoteAddress = '';
      hideTaxiQuote();
    }
  }

  function afterServicesChanged() {
    syncServiceOptionState();
    updateTaxiVisibility();
    updateSummary();
    clearInvalid($('services-group'));
  }

  function toggleService(service, checked) {
    const key = serviceKey(service);
    if (checked) state.selectedServices.set(key, service);
    else state.selectedServices.delete(key);
    afterServicesChanged();
  }

  function applyInitialServicesFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const rawItems = [...params.getAll('servico'), ...params.getAll('servicos')]
      .flatMap((value) => String(value).split(','))
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0);
    for (const id of rawItems) {
      const service = serviceById(id);
      if (service) state.selectedServices.set(serviceKey(service), service);
    }

    // Links "Agendar" dos cards já identificam a espécie quando o serviço é
    // exclusivo; o usuário ainda pode alterar a espécie normalmente.
    const preselectedSpecies = [
      ...new Set(
        [...state.selectedServices.values()]
          .filter((service) => !service.isTaxi)
          .map((service) => service.species || 'cao')
      ),
    ];
    if (
      preselectedSpecies.length === 1 &&
      preselectedSpecies[0] !== 'ambos' &&
      !selectedSpecies()
    ) {
      const input = document.querySelector(
        `input[name="species"][value="${preselectedSpecies[0]}"]`
      );
      if (input) input.checked = true;
    }

    syncServicesWithSpecies();
  }

  async function loadServices() {
    try {
      const data = await apiGet('/api/services');
      state.services = Array.isArray(data.services) ? data.services : [];
      state.servicesError = '';
      applyInitialServicesFromUrl();
    } catch (error) {
      state.services = [];
      state.servicesError = error.message || 'Não foi possível carregar os serviços.';
      renderServices();
      showFeedback('Não foi possível carregar o catálogo de serviços. Recarregue a página e tente novamente.');
    }
  }

  /* --------------------------------------------------------------------------
     Táxi Pet e endereço
     -------------------------------------------------------------------------- */

  function setCepStatus(message, type = '') {
    const el = $('cep-status');
    if (!el) return;
    el.textContent = message || '';
    el.className = `agenda-hint${type ? ` is-${type}` : ''}`;
  }

  function composeTaxiAddress() {
    const cep = formatCep($('cep').value);
    const street = $('address-street').value.trim();
    const number = $('address-number').value.trim();
    const neighborhood = $('address-neighborhood').value.trim();
    const city = $('address-city').value.trim();
    const streetLine = [street, number].filter(Boolean).join(', ');
    const cityLine = city ? `${city}/RS` : 'RS';
    return [streetLine, neighborhood, cityLine, cep ? `CEP ${cep}` : '']
      .filter(Boolean)
      .join(', ');
  }

  function resetTaxiQuoteIfAddressChanged() {
    if (state.quote && composeTaxiAddress() !== state.quoteAddress) {
      state.quote = null;
      state.quoteAddress = '';
      hideTaxiQuote();
    }
  }

  function validateTaxiAddress() {
    const checks = [
      {
        el: $('cep'),
        valid: cepDigits($('cep').value).length === 8,
        error: 'Informe o CEP com 8 dígitos para o endereço do Táxi Pet.',
      },
      {
        el: $('address-street'),
        valid: $('address-street').value.trim().length >= 2,
        error: 'Informe a rua do endereço para o Táxi Pet.',
      },
      {
        el: $('address-number'),
        valid: $('address-number').value.trim().length >= 1,
        error: 'Informe o número do endereço para o Táxi Pet.',
      },
      {
        el: $('address-neighborhood'),
        valid: $('address-neighborhood').value.trim().length >= 2,
        error: 'Informe o bairro do endereço para o Táxi Pet.',
      },
      {
        el: $('address-city'),
        valid: $('address-city').value.trim().length >= 2,
        error: 'Informe a cidade do endereço para o Táxi Pet.',
      },
    ];
    let firstError = null;
    for (const check of checks) {
      if (check.valid) {
        clearInvalid(check.el);
      } else {
        markInvalid(check.el);
        if (!firstError) firstError = { error: check.error, focus: check.el };
      }
    }
    return firstError;
  }

  async function lookupCep(digits) {
    if (!/^\d{8}$/.test(digits)) return;
    const requestId = ++state.cepRequestId;
    state.cepLookupDigits = digits;
    setCepStatus('Buscando endereço pelo CEP...');
    try {
      const data = await apiGet(`/api/cep?cep=${encodeURIComponent(digits)}`);
      if (requestId !== state.cepRequestId) return;
      const address = data.address || {};
      if (address.state && address.state !== 'RS') {
        state.cepLookupDigits = '';
        markInvalid($('cep'));
        setCepStatus('Atendemos apenas endereços no Rio Grande do Sul (RS).', 'error');
        return;
      }
      $('address-street').value = address.street || '';
      $('address-neighborhood').value = address.neighborhood || '';
      $('address-city').value = address.city || '';
      ADDRESS_FIELD_IDS.forEach((id) => clearInvalid($(id)));
      resetTaxiQuoteIfAddressChanged();
      setCepStatus('Endereço preenchido automaticamente pelo CEP.', 'success');
    } catch (error) {
      if (requestId !== state.cepRequestId) return;
      state.cepLookupDigits = '';
      if (error.status === 404 || error.code === 'CEP_NOT_FOUND') markInvalid($('cep'));
      setCepStatus(
        error.message || 'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.',
        'error'
      );
    }
  }

  function hideTaxiQuote() {
    const el = $('taxi-quote');
    el.hidden = true;
    el.replaceChildren();
  }

  function renderTaxiQuote(quote) {
    const el = $('taxi-quote');
    el.replaceChildren();
    el.hidden = false;

    const requiresConsult =
      quote.requiresConsult ||
      quote.estimatedPriceCents === null ||
      quote.estimatedPriceCents === undefined;
    const price = document.createElement('div');
    price.className = 'taxi-quote-price';
    price.textContent = requiresConsult
      ? 'Valor do Táxi Pet: A consultar'
      : `Valor estimado (ida e volta): ${formatBRL(quote.estimatedPriceCents)}`;
    el.appendChild(price);

    const route = document.createElement('div');
    let routeText = `Distância (ida): ${formatKm(quote.distanceKm)} km`;
    if (quote.roundTrip) routeText += ` • ida e volta: ${formatKm(quote.billedDistanceKm)} km`;
    routeText += ` • tempo estimado de rota: ${quote.durationMin} min`;
    route.textContent = routeText;
    el.appendChild(route);

    if (requiresConsult) {
      const warning = document.createElement('div');
      warning.className = 'taxi-quote-warning';
      warning.textContent = `Distância acima de ${formatKm(
        quote.maxDistanceKm || 15
      )} km — a equipe consultará o valor do Táxi Pet.`;
      el.appendChild(warning);
    } else if (quote.outsideArea) {
      const warning = document.createElement('div');
      warning.className = 'taxi-quote-warning';
      warning.textContent = `Endereço fora do raio padrão de ${formatKm(
        quote.maxDistanceKm
      )} km — a equipe confirmará se será possível atender.`;
      el.appendChild(warning);
    }
    const typedAddress = quote.address || state.quoteAddress;
    if (typedAddress) {
      const resolved = document.createElement('div');
      resolved.className = 'taxi-quote-resolved';
      resolved.textContent = `Endereço informado: ${typedAddress}`;
      el.appendChild(resolved);
    }
    if (quote.priceNote) {
      const note = document.createElement('div');
      note.className = 'taxi-quote-note';
      note.textContent = quote.priceNote;
      el.appendChild(note);
    }
  }

  async function requestTaxiQuote() {
    const validation = validateTaxiAddress();
    if (validation) {
      showFeedback(validation.error);
      if (validation.focus) validation.focus.focus();
      return;
    }
    const address = composeTaxiAddress();
    const button = $('taxi-quote-btn');
    button.disabled = true;
    button.textContent = 'Calculando...';
    try {
      const data = await apiPost('/api/taxi/quote', { address });
      state.quote = data.quote;
      state.quoteAddress = address;
      renderTaxiQuote(data.quote);
    } catch (error) {
      state.quote = null;
      hideTaxiQuote();
      showFeedback(error.message || 'Não foi possível calcular o valor agora.');
    } finally {
      button.disabled = false;
      button.textContent = 'Calcular valor';
    }
  }

  /* --------------------------------------------------------------------------
     Horários de atendimento, datas e horários
     -------------------------------------------------------------------------- */

  function renderScheduleAside(schedule) {
    const container = $('agenda-hours');
    container.replaceChildren();
    if (!Array.isArray(schedule) || !schedule.length) {
      const empty = document.createElement('p');
      empty.className = 'aside-muted';
      empty.textContent = 'Horários sob consulta.';
      container.appendChild(empty);
      return;
    }
    const order = [1, 2, 3, 4, 5, 6, 0];
    for (const weekday of order) {
      const item = schedule.find((row) => Number(row.weekday) === weekday);
      if (!item) continue;
      const row = document.createElement('div');
      row.className = `aside-hours-row${item.isOpen ? '' : ' is-closed'}`;
      const day = document.createElement('span');
      day.textContent = WEEKDAY_LONG[weekday];
      const hours = document.createElement('span');
      if (item.isOpen) {
        let text = `${item.openTime}–${item.closeTime}`;
        if (item.breakStart && item.breakEnd) {
          text += ` (pausa ${item.breakStart}–${item.breakEnd})`;
        }
        hours.textContent = text;
      } else {
        hours.textContent = 'Fechado';
      }
      row.appendChild(day);
      row.appendChild(hours);
      container.appendChild(row);
    }
  }

  function showDatesMessage(message) {
    const strip = $('date-strip');
    strip.replaceChildren();
    const p = document.createElement('p');
    p.className = 'agenda-hint';
    p.textContent = message;
    strip.appendChild(p);
    $('load-more-days').hidden = true;
  }

  function renderDateStrip() {
    const strip = $('date-strip');
    strip.replaceChildren();
    if (!state.days.length) {
      showDatesMessage('Nenhuma data disponível para agendamento no momento.');
      return;
    }
    for (const day of state.days) {
      const { day: dayNumber, month } = parseDateParts(day.date);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `date-day${state.selectedDate === day.date ? ' is-selected' : ''}`;
      button.disabled = !day.available;
      button.dataset.date = day.date;
      button.setAttribute('aria-pressed', String(state.selectedDate === day.date));
      button.title = `${WEEKDAY_LONG[day.weekday]}, ${formatDateBR(day.date)}${
        day.available ? '' : day.blockedReason ? ` — ${day.blockedReason}` : ''
      }`;

      const weekday = document.createElement('span');
      weekday.className = 'date-day-weekday';
      weekday.textContent = WEEKDAY_SHORT[day.weekday] || '';

      const number = document.createElement('span');
      number.className = 'date-day-number';
      number.textContent = String(dayNumber).padStart(2, '0');

      const monthEl = document.createElement('span');
      monthEl.className = 'date-day-month';
      monthEl.textContent = month;

      const status = document.createElement('span');
      let statusText = 'Sem vagas';
      if (day.available) {
        statusText = `${day.slotsCount} hor${day.slotsCount === 1 ? '' : '.'}`;
        status.className = 'date-day-status is-available';
      } else if (day.reason === 'blocked') {
        statusText = day.blockedOrigin === 'feriado' ? 'Feriado' : 'Indisponível';
        status.className = 'date-day-status';
      } else if (!day.isOpen) {
        statusText = 'Fechado';
        status.className = 'date-day-status';
      } else {
        status.className = 'date-day-status';
      }
      status.textContent = statusText;
      if (!day.available) status.style.color = '#8A7660';

      button.appendChild(weekday);
      button.appendChild(number);
      button.appendChild(monthEl);
      button.appendChild(status);
      if (day.available) {
        button.addEventListener('click', () => {
          if (state.selectedDate === day.date) return;
          selectDate(day.date);
        });
      }
      strip.appendChild(button);
    }
  }

  async function loadDays(from = '', { reset = false } = {}) {
    if (reset) {
      state.days = [];
      state.selectedDate = '';
      state.selectedTime = '';
      state.slots = [];
      $('slots').replaceChildren();
      setSlotsStatus('Selecione um dia para ver os horários disponíveis.');
      updateSummary();
    }
    const query = new URLSearchParams({ days: '14' });
    if (from) query.set('from', from);
    const data = await apiGet(`/api/agenda/days?${query.toString()}`);
    const existing = new Set(state.days.map((day) => day.date));
    for (const day of data.days || []) {
      if (!existing.has(day.date)) state.days.push(day);
    }
    state.days.sort((a, b) => a.date.localeCompare(b.date));

    const maxAdvance = state.config ? state.config.maxAdvanceDays : 60;
    const baseToday = data.today || (state.config && state.config.today) || todayLocalIso();
    state.maxDate = addDaysText(baseToday, maxAdvance);
    const lastDay = state.days[state.days.length - 1];
    state.nextDaysFrom = lastDay ? addDaysText(lastDay.date, 1) : '';
    $('load-more-days').hidden = !lastDay || lastDay.date >= state.maxDate;

    renderDateStrip();

    if (!state.selectedDate) {
      const firstAvailable = state.days.find((day) => day.available);
      if (firstAvailable) {
        await selectDate(firstAvailable.date);
      } else {
        setSlotsStatus('Nenhuma data disponível nos próximos dias.', 'error');
      }
    }
  }

  async function loadMoreDays() {
    if (!state.nextDaysFrom) return;
    const button = $('load-more-days');
    const previousText = button.textContent;
    button.disabled = true;
    button.textContent = 'Carregando...';
    try {
      await loadDays(state.nextDaysFrom);
    } catch (error) {
      showFeedback(error.message || 'Não foi possível carregar mais datas.');
    } finally {
      button.disabled = false;
      button.textContent = previousText;
    }
  }

  function setSlotsStatus(message, type = '') {
    const el = $('slots-status');
    el.textContent = message;
    el.className = `agenda-hint${type ? ` is-${type}` : ''}`;
  }

  function renderSlots() {
    const container = $('slots');
    container.replaceChildren();
    for (const slot of state.slots) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `slot-btn${state.selectedTime === slot.time ? ' is-selected' : ''}`;
      button.dataset.time = slot.time;
      button.setAttribute('aria-pressed', String(state.selectedTime === slot.time));
      button.title = `Horário ${slot.time} — ${
        slot.remaining === 1 ? 'última vaga' : `${slot.remaining} vagas`
      }`;

      const time = document.createElement('span');
      time.className = 'slot-time';
      time.textContent = slot.time;
      const remaining = document.createElement('span');
      remaining.className = 'slot-remaining';
      remaining.textContent = slot.remaining === 1 ? 'última vaga' : `${slot.remaining} vagas`;

      button.appendChild(time);
      button.appendChild(remaining);
      button.addEventListener('click', () => {
        state.selectedTime = slot.time;
        renderSlots();
        updateSummary();
        setSlotsStatus(
          `Horário das ${slot.time} selecionado. Confira o resumo e confirme o agendamento.`,
          'success'
        );
        showFeedback('');
      });
      container.appendChild(button);
    }
  }

  async function loadSlots(date) {
    const requestId = ++state.dayRequestId;
    state.slots = [];
    $('slots').replaceChildren();
    setSlotsStatus('Carregando horários...');
    try {
      const data = await apiGet(`/api/agenda/availability?date=${encodeURIComponent(date)}`);
      if (requestId !== state.dayRequestId || state.selectedDate !== date) return;
      if (!data.isOpen || !Array.isArray(data.slots) || !data.slots.length) {
        state.slots = [];
        renderSlots();
        let message = 'Nenhum horário disponível neste dia. Escolha outra data.';
        if (data.reason === 'blocked') {
          message = `Data indisponível${data.blockedReason ? `: ${data.blockedReason}` : ''}. Escolha outra data.`;
        } else if (data.reason === 'closed') {
          message = 'Fechado neste dia. Escolha outra data.';
        } else if (data.reason === 'full') {
          message = 'Todos os horários deste dia já foram preenchidos. Escolha outra data.';
        } else if (data.reason === 'past') {
          message = 'Esta data já passou. Escolha outra data.';
        } else if (data.reason === 'beyond') {
          message = 'Data além do limite de agendamento.';
        }
        setSlotsStatus(message, 'error');
        return;
      }
      state.slots = data.slots;
      if (state.selectedTime && !data.slots.some((slot) => slot.time === state.selectedTime)) {
        state.selectedTime = '';
        updateSummary();
      }
      renderSlots();
      setSlotsStatus(
        `${data.slots.length} horário${data.slots.length === 1 ? '' : 's'} disponível${
          data.slots.length === 1 ? '' : 'is'
        } em ${formatDateLong(date)}. Escolha um.`
      );
    } catch (error) {
      if (requestId !== state.dayRequestId) return;
      setSlotsStatus(error.message || 'Não foi possível carregar os horários.', 'error');
    }
  }

  async function selectDate(date) {
    state.selectedDate = date;
    state.selectedTime = '';
    renderDateStrip();
    updateSummary();
    showFeedback('');
    await loadSlots(date);
  }

  /* --------------------------------------------------------------------------
     Resumo
     -------------------------------------------------------------------------- */

  function updateSummary() {
    const serviceNames = [...state.selectedServices.values()].map((service) => service.name);
    $('summary-services').textContent = serviceNames.length
      ? serviceNames.join(', ')
      : 'Nenhum selecionado';

    const petName = $('pet-name').value.trim();
    const species = document.querySelector('input[name="species"]:checked');
    const size = document.querySelector('input[name="size"]:checked');
    if (petName) {
      const parts = [petName];
      if (species) parts.push(SPECIES_LABELS[species.value] || species.value);
      if (size) parts.push(SIZE_LABELS[size.value] || size.value);
      $('summary-pet').textContent = parts.join(' • ');
    } else {
      $('summary-pet').textContent = '—';
    }
    $('summary-date').textContent = state.selectedDate ? formatDateLong(state.selectedDate) : '—';
    $('summary-time').textContent = state.selectedTime || '—';
  }

  /* --------------------------------------------------------------------------
     Turnstile (opcional, configurado por variável de ambiente)
     -------------------------------------------------------------------------- */

  function loadScriptOnce(src) {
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

  async function initTurnstile(siteKey) {
    if (!siteKey) return;
    const container = $('turnstile-container');
    container.hidden = false;
    container.textContent = 'Carregando verificação de segurança...';
    try {
      await loadScriptOnce('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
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
      container.textContent =
        'Não foi possível carregar a verificação de segurança. Recarregue a página e tente novamente.';
    }
  }

  function getTurnstileToken() {
    if (!state.config || !state.config.turnstileSiteKey) return '';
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

  function resetTurnstile() {
    state.turnstileToken = '';
    if (window.turnstile && state.turnstileWidgetId !== null) {
      try {
        window.turnstile.reset(state.turnstileWidgetId);
      } catch {
        // ignora se o widget não estiver mais na página
      }
    }
  }

  /* --------------------------------------------------------------------------
     Validação e envio
     -------------------------------------------------------------------------- */

  function clearFormErrors() {
    document.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
  }

  function collectPayload() {
    clearFormErrors();
    const phoneInput = $('phone');
    const tutorInput = $('tutor-name');
    const petInput = $('pet-name');

    const digits = phoneDigits(phoneInput.value);
    if (!isValidPhoneDigits(digits)) {
      markInvalid(phoneInput);
      return {
        error: 'Informe um telefone válido com DDD (ex.: (51) 99999-9999).',
        focus: phoneInput,
      };
    }
    const tutorName = tutorInput.value.trim();
    if (tutorName.length < 2) {
      markInvalid(tutorInput);
      return { error: 'Informe seu nome completo.', focus: tutorInput };
    }
    if (!state.petNameEdited && petNameWasCopiedFromTutor()) {
      petInput.value = '';
      updateSummary();
      markInvalid(petInput);
      return {
        error: 'Confira o nome do pet: ele não deve repetir o nome do tutor.',
        focus: petInput,
      };
    }
    const petName = petInput.value.trim();
    if (!petName) {
      markInvalid(petInput);
      return { error: 'Informe o nome do pet.', focus: petInput };
    }
    const speciesInput = document.querySelector('input[name="species"]:checked');
    if (!speciesInput) {
      const group = document.querySelector('input[name="species"]').closest('.segmented');
      if (group) group.classList.add('is-invalid');
      return {
        error: 'Selecione a espécie do pet (cão ou gato).',
        focus: document.querySelector('input[name="species"]'),
      };
    }
    const sizeInput = document.querySelector('input[name="size"]:checked');
    if (!sizeInput) {
      const group = document.querySelector('input[name="size"]').closest('.segmented');
      if (group) group.classList.add('is-invalid');
      return {
        error: 'Selecione o porte do pet (P, M ou G).',
        focus: document.querySelector('input[name="size"]'),
      };
    }
    const servicesGroup = $('services-group');
    const firstServiceInput = document.querySelector('#services-group .service-option-check');
    if (!state.selectedServices.size) {
      markInvalid(servicesGroup);
      return {
        error: 'Selecione ao menos um serviço desejado (ou o Táxi Pet).',
        focus: firstServiceInput,
      };
    }
    const incompatible = [...state.selectedServices.values()].find(
      (service) => !serviceSupportsSpecies(service, speciesInput.value)
    );
    if (incompatible) {
      markInvalid(servicesGroup);
      return {
        error: `O serviço “${incompatible.name}” não está disponível para ${
          speciesInput.value === 'gato' ? 'gatos' : 'cães'
        }. Escolha serviços compatíveis com a espécie.`,
        focus: firstServiceInput,
      };
    }
    const hasTaxi = hasSelectedTaxi();
    let address = '';
    if (hasTaxi) {
      const validation = validateTaxiAddress();
      if (validation) return validation;
      address = composeTaxiAddress();
    }
    if (!state.selectedDate) {
      const firstDate = $('date-strip').querySelector('.date-day:not(:disabled)');
      return { error: 'Escolha um dia disponível para o agendamento.', focus: firstDate };
    }
    if (!state.selectedTime) {
      return {
        error: 'Escolha um horário disponível para o agendamento.',
        focus: $('slots').querySelector('.slot-btn') || $('slots'),
      };
    }

    return {
      payload: {
        tutorName,
        phone: digits,
        verificationToken:
          state.verifiedPhoneDigits === digits && state.phoneVerificationToken
            ? state.phoneVerificationToken
            : '',
        address: hasTaxi ? address : '',
        petName,
        species: speciesInput.value,
        size: sizeInput.value,
        petBreed: $('pet-breed').value.trim(),
        notes: $('notes').value.trim(),
        serviceIds: [...state.selectedServices.keys()].map(Number),
        date: state.selectedDate,
        time: state.selectedTime,
        website: $('website').value,
      },
    };
  }

  function setSubmitting(submitting, label) {
    state.submitting = submitting;
    const button = $('agenda-submit');
    button.disabled = submitting;
    button.textContent = submitting ? label || 'Enviando...' : 'Confirmar agendamento';
  }

  function addSuccessItem(container, label, value, full = false) {
    if (value === undefined || value === null || value === '') return;
    const item = document.createElement('div');
    if (full) item.className = 'full';
    const strong = document.createElement('strong');
    strong.textContent = label;
    const span = document.createElement('span');
    span.textContent = value;
    item.appendChild(strong);
    item.appendChild(span);
    container.appendChild(item);
  }

  function handleSuccess(data) {
    const booking = data.booking || {};
    const summary = $('success-summary');
    summary.replaceChildren();
    addSuccessItem(summary, 'Solicitação', `#${booking.id || '—'}`);
    addSuccessItem(summary, 'Tutor(a)', booking.tutorName || '—');
    addSuccessItem(summary, 'Telefone', booking.phone || formatPhone($('phone').value));
    addSuccessItem(
      summary,
      'Pet',
      [
        booking.petName,
        SPECIES_LABELS[booking.species] || '',
        SIZE_LABELS[booking.size] || '',
        booking.petBreed || '',
      ]
        .filter(Boolean)
        .join(' • ')
    );
    const services = Array.isArray(booking.services) ? booking.services : [];
    addSuccessItem(
      summary,
      'Serviços',
      services.length ? services.map((service) => service.name).join(' + ') : booking.serviceName || '',
      true
    );
    addSuccessItem(
      summary,
      'Data e horário',
      booking.bookingDate && booking.bookingTime
        ? `${formatDateLong(booking.bookingDate)} às ${booking.bookingTime}`
        : '—'
    );
    if (booking.quote || booking.address) {
      const quote = booking.quote;
      let taxiText = booking.address || (quote && quote.resolvedAddress) || '';
      if (quote) {
        const requiresConsult =
          quote.requiresConsult ||
          quote.estimatedPriceCents === null ||
          quote.estimatedPriceCents === undefined;
        if (requiresConsult) {
          taxiText += ` • Valor do Táxi Pet: A consultar (distância acima de ${formatKm(
            quote.maxDistanceKm || 15
          )} km)`;
        } else {
          taxiText += ` • Valor estimado (ida e volta): ${formatBRL(quote.estimatedPriceCents)}`;
          if (quote.outsideArea) taxiText += ' (a confirmar pela equipe)';
        }
      }
      addSuccessItem(summary, 'Táxi Pet', taxiText, true);
    }
    if (booking.notes) addSuccessItem(summary, 'Observações', booking.notes, true);

    const lead = $('success-lead');
    lead.textContent = `Recebemos sua solicitação #${booking.id || ''} para ${
      booking.petName || 'seu pet'
    }. O horário ficou reservado na agenda e a equipe confirmará os detalhes pelo WhatsApp.`;

    const whatsappUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
      data.whatsappMessage || 'Olá! Gostaria de confirmar meu agendamento na MS Estética Animal.'
    )}`;
    $('success-whatsapp').href = whatsappUrl;

    $('agenda-section').hidden = true;
    $('agenda-success').hidden = false;
    window.scrollTo({ top: 0, behavior: 'instant' });
    setTimeout(() => $('new-booking-btn').focus({ preventScroll: true }), 350);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (state.submitting) return;

    const collected = collectPayload();
    if (collected.error) {
      showFeedback(collected.error);
      if (collected.focus && typeof collected.focus.focus === 'function') {
        collected.focus.focus();
      }
      return;
    }

    const turnstileEnabled = Boolean(state.config && state.config.turnstileSiteKey);
    const turnstileToken = getTurnstileToken();
    if (turnstileEnabled && !turnstileToken) {
      showFeedback('Confirme a verificação de segurança antes de enviar o agendamento.');
      return;
    }

    showFeedback('');
    setSubmitting(true, 'Preparando envio...');
    let attempt = 0;

    try {
      while (true) {
        try {
          const proof = await window.MSSecurity.getProof({
            onProgress: () => {
              setSubmitting(true, 'Verificando segurança...');
            },
          });
          setSubmitting(true, 'Confirmando horário...');
          const data = await apiPost('/api/agenda/bookings', {
            ...collected.payload,
            challengeId: proof.challengeId,
            challengeAnswer: proof.challengeAnswer,
            turnstileToken,
          });
          resetTurnstile();
          handleSuccess(data);
          return;
        } catch (error) {
          const canRetry =
            (error.code === 'CHALLENGE_EXPIRED' || error.code === 'CHALLENGE_INVALID') && attempt === 0;
          if (canRetry) {
            attempt += 1;
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      if (error.code === 'SLOT_UNAVAILABLE') {
        state.selectedTime = '';
        updateSummary();
        if (state.selectedDate) {
          try {
            await loadSlots(state.selectedDate);
          } catch {
            // mantém a mensagem original
          }
        }
      }
      resetTurnstile();
      showFeedback(
        error.message || 'Não foi possível concluir o agendamento. Tente novamente em instantes.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  function startNewBooking() {
    $('agenda-success').hidden = true;
    $('agenda-section').hidden = false;
    showFeedback('');
    clearFormErrors();

    state.selectedServices.clear();
    clearPetFields();
    clearTimeout(state.cepTimer);
    state.cepRequestId += 1;
    state.cepLookupDigits = '';
    setCepStatus('');
    updateTaxiVisibility();
    hideTaxiQuote();
    state.quote = null;
    state.quoteAddress = '';

    state.selectedDate = '';
    state.selectedTime = '';
    state.slots = [];
    $('slots').replaceChildren();
    setSlotsStatus('Selecione um dia para ver os horários disponíveis.');
    updateSummary();
    resetTurnstile();

    const digits = phoneDigits($('phone').value);
    if (isValidPhoneDigits(digits)) {
      lookupPhone(digits, { force: true });
    }
    loadDays('', { reset: true }).catch((error) => {
      showDatesMessage(error.message || 'Não foi possível carregar as datas.');
      setSlotsStatus('Não foi possível carregar os horários.', 'error');
    });

    $('agenda-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => $('pet-name').focus({ preventScroll: true }), 350);
  }

  /* --------------------------------------------------------------------------
     Inicialização
     -------------------------------------------------------------------------- */

  async function loadConfig() {
    const config = await apiGet('/api/agenda/config');
    state.config = {
      today: config.today,
      slotMinutes: config.slotMinutes,
      minLeadMinutes: config.minLeadMinutes,
      maxAdvanceDays: config.maxAdvanceDays,
      turnstileSiteKey: config.turnstileSiteKey || '',
      schedule: Array.isArray(config.schedule) ? config.schedule : [],
    };
    renderScheduleAside(config.schedule);
    if (state.config.turnstileSiteKey) initTurnstile(state.config.turnstileSiteKey);
  }

  function bindEvents() {
    const form = $('agenda-form');
    form.addEventListener('submit', handleSubmit);
    form.addEventListener('beforeinput', (event) => {
      if (event.target && event.target.id === 'pet-name') state.petNameEdited = true;
    });
    form.addEventListener('paste', (event) => {
      if (event.target && event.target.id === 'pet-name') state.petNameEdited = true;
    });
    form.addEventListener('input', (event) => {
      const target = event.target;
      if (target && target.classList) clearInvalid(target);
      if (target && target.id === 'pet-name') {
        updateSummary();
        if (!state.petNameEdited) scheduleCopiedPetCleanup();
      }
      if (target && target.id === 'tutor-name') scheduleCopiedPetCleanup();
    });
    form.addEventListener('change', (event) => {
      const target = event.target;
      if (target && (target.id === 'tutor-name' || target.id === 'pet-name')) {
        scheduleCopiedPetCleanup();
      }
      if (target && target.name === 'species') {
        const group = target.closest('.segmented');
        if (group) group.classList.remove('is-invalid');
        document.querySelectorAll('.pet-chip.is-selected').forEach((chip) => chip.classList.remove('is-selected'));
        syncServicesWithSpecies({ announce: true });
        updateSummary();
      }
      if (target && target.name === 'size') {
        const group = target.closest('.segmented');
        if (group) group.classList.remove('is-invalid');
        document.querySelectorAll('.pet-chip.is-selected').forEach((chip) => chip.classList.remove('is-selected'));
        updateSummary();
      }
    });

    const phone = $('phone');
    phone.addEventListener('input', handlePhoneInput);
    phone.addEventListener('blur', () => {
      const digits = phoneDigits(phone.value);
      if (!isValidPhoneDigits(digits)) return;
      clearTimeout(state.lookupTimer);
      if (digits !== state.lookupDigits) lookupPhone(digits);
    });

    const otpRequestBtn = $('phone-otp-request-btn');
    if (otpRequestBtn) otpRequestBtn.addEventListener('click', requestPhoneOtp);
    const otpVerifyBtn = $('phone-otp-verify-btn');
    if (otpVerifyBtn) otpVerifyBtn.addEventListener('click', verifyPhoneOtp);
    const otpCodeInput = $('phone-otp-code');
    if (otpCodeInput) {
      otpCodeInput.addEventListener('input', () => {
        const digits = otpCodeInput.value.replace(/\D/g, '').slice(0, 6);
        if (otpCodeInput.value !== digits) otpCodeInput.value = digits;
        setPhoneOtpStatus('');
      });
      otpCodeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          verifyPhoneOtp();
        }
      });
    }

    const cepInput = $('cep');
    cepInput.addEventListener('input', () => {
      cepInput.value = formatCep(cepInput.value);
      clearInvalid(cepInput);
      const digits = cepDigits(cepInput.value);
      clearTimeout(state.cepTimer);
      if (digits.length === 8) {
        if (digits !== state.cepLookupDigits) {
          state.cepTimer = setTimeout(() => lookupCep(digits), 250);
        }
      } else {
        state.cepRequestId += 1;
        state.cepLookupDigits = '';
        setCepStatus('');
      }
      resetTaxiQuoteIfAddressChanged();
    });
    cepInput.addEventListener('blur', () => {
      const digits = cepDigits(cepInput.value);
      if (digits.length === 8 && digits !== state.cepLookupDigits) {
        clearTimeout(state.cepTimer);
        lookupCep(digits);
      }
    });
    for (const id of ['address-street', 'address-number', 'address-neighborhood', 'address-city']) {
      const input = $(id);
      input.addEventListener('input', () => {
        clearInvalid(input);
        resetTaxiQuoteIfAddressChanged();
      });
    }
    $('taxi-quote-btn').addEventListener('click', requestTaxiQuote);

    $('load-more-days').addEventListener('click', loadMoreDays);
    $('new-booking-btn').addEventListener('click', startNewBooking);
  }

  async function init() {
    const yearEl = $('current-year');
    if (yearEl) yearEl.textContent = String(new Date().getFullYear());
    const asideWhatsapp = $('aside-whatsapp');
    if (asideWhatsapp) {
      asideWhatsapp.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
        'Olá! Gostaria de ajuda com um agendamento na MS Estética Animal.'
      )}`;
    }

    bindEvents();
    scheduleCopiedPetCleanup();

    try {
      await loadConfig();
    } catch (error) {
      $('agenda-hours').replaceChildren();
      const p = document.createElement('p');
      p.className = 'aside-muted';
      p.textContent = 'Não foi possível carregar os horários de atendimento.';
      $('agenda-hours').appendChild(p);
      showFeedback(error.message || 'Não foi possível carregar a agenda. Recarregue a página.');
    }

    await Promise.all([
      loadServices(),
      loadDays().catch((error) => {
        showDatesMessage(error.message || 'Não foi possível carregar as datas disponíveis.');
        setSlotsStatus('Não foi possível carregar os horários.', 'error');
      }),
    ]);
    updateSummary();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
