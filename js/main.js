/* ==========================================================================
   MS Estética Animal — Interações do Site
   ========================================================================== */

// Número oficial com DDI + DDD, apenas dígitos (ex.: 5551998104970)
const WHATSAPP_NUMBER = '5551998104970';

// Monta a URL do WhatsApp com a mensagem codificada
function buildWhatsAppUrl(message) {
  const digits = WHATSAPP_NUMBER.replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

const serviceState = {
  services: new Map(),
  activeFilter: 'todos',
  activeSpecies: 'todos',
  quote: null,
  quoteAddress: '',
  submitting: false,
};

const currencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function serviceSupportsSpecies(service, species) {
  if (!service) return false;
  if (service.isTaxi) return true;
  const serviceSpecies = service.species || 'cao';
  return serviceSpecies === 'ambos' || serviceSpecies === species;
}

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

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await readJsonResponse(response);
  if (!response.ok || !data || !data.ok) {
    throw new Error((data && data.error) || 'Não foi possível concluir a solicitação. Tente novamente.');
  }
  return data;
}

document.addEventListener('DOMContentLoaded', () => {
  initYear();
  initMobileNav();
  initServiceFilters();
  initServiceSpeciesFilters();
  initGalleryFilters();
  initFaqAccordion();
  initBookingFlow();
  loadServices();
});

function initYear() {
  const yearEl = document.getElementById('current-year');
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }
}

function initMobileNav() {
  const header = document.getElementById('topo');
  const toggle = document.getElementById('mobile-toggle');
  const navLinks = document.querySelectorAll('#nav-menu a');

  if (!header || !toggle) return;

  toggle.addEventListener('click', () => {
    const isOpen = header.classList.toggle('nav-open');
    toggle.setAttribute('aria-expanded', String(isOpen));
  });

  navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      header.classList.remove('nav-open');
      toggle.setAttribute('aria-expanded', 'false');
    });
  });
}

function applyServiceFilter(filter) {
  const grid = document.getElementById('services-grid');
  if (!grid) return;

  serviceState.activeFilter = filter;
  const cards = grid.querySelectorAll('[data-service-category]');
  let visibleCount = 0;

  const activeSpecies = serviceState.activeSpecies || 'todos';

  cards.forEach((card) => {
    const categories = (card.getAttribute('data-service-category') || '').split(/\s+/);
    const cardSpecies = card.getAttribute('data-service-species') || 'cao';
    const speciesMatches =
      activeSpecies === 'todos' || cardSpecies === 'ambos' || cardSpecies === activeSpecies;
    const show = (filter === 'todos' || categories.includes(filter)) && speciesMatches;
    card.classList.toggle('hidden', !show);
    if (show) visibleCount += 1;
  });

  let emptyMessage = grid.querySelector('.services-empty');
  if (visibleCount === 0) {
    if (!emptyMessage) {
      emptyMessage = makeElement('p', 'services-empty', 'Nenhum serviço disponível para este filtro no momento.');
      grid.appendChild(emptyMessage);
    }
    emptyMessage.hidden = false;
  } else if (emptyMessage) {
    emptyMessage.hidden = true;
  }
}

function initServiceFilters() {
  const buttons = document.querySelectorAll('[data-service-filter]');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.getAttribute('data-service-filter') || 'todos';

      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      applyServiceFilter(filter);
    });
  });
}

function initServiceSpeciesFilters() {
  const buttons = document.querySelectorAll('[data-service-species-filter]');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const species = btn.getAttribute('data-service-species-filter') || 'todos';
      serviceState.activeSpecies = species;

      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      applyServiceFilter(serviceState.activeFilter);
    });
  });
}

function initGalleryFilters() {
  const buttons = document.querySelectorAll('[data-gallery-filter]');
  const cards = document.querySelectorAll('[data-gallery-category]');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.getAttribute('data-gallery-filter');

      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      cards.forEach((card) => {
        const categories = (card.getAttribute('data-gallery-category') || '').split(' ');
        const show = filter === 'todos' || categories.includes(filter);
        card.classList.toggle('hidden', !show);
      });
    });
  });
}

function initFaqAccordion() {
  const triggers = document.querySelectorAll('.faq-trigger');

  triggers.forEach((trigger) => {
    trigger.addEventListener('click', () => {
      const expanded = trigger.getAttribute('aria-expanded') === 'true';
      const panel = trigger.nextElementSibling;

      triggers.forEach((other) => {
        other.setAttribute('aria-expanded', 'false');
        if (other.nextElementSibling) {
          other.nextElementSibling.classList.remove('open');
        }
      });

      if (!expanded && panel) {
        trigger.setAttribute('aria-expanded', 'true');
        panel.classList.add('open');
      }
    });
  });
}

/* --------------------------------------------------------------------------
   Catálogo de serviços (carregado do banco D1 via API)
   -------------------------------------------------------------------------- */

function createServiceCard(service) {
  const article = makeElement('article', `service-card${service.featured ? ' featured' : ''}`);
  article.dataset.serviceId = String(service.id);
  article.dataset.serviceCategory = Array.isArray(service.categories)
    ? service.categories.join(' ')
    : String(service.categories || '');
  article.dataset.serviceSpecies = service.species || (service.isTaxi ? 'ambos' : 'cao');

  const body = makeElement('div');
  const top = makeElement('div', 'service-top');
  top.appendChild(makeElement('span', 'service-cat', service.categoryLabel || 'Serviço'));
  if (service.badge) {
    top.appendChild(makeElement('span', 'vip-badge', service.badge));
  }
  body.appendChild(top);
  body.appendChild(makeElement('h3', '', service.name));
  if (service.description) {
    body.appendChild(makeElement('p', '', service.description));
  }

  const features = Array.isArray(service.features) ? service.features.filter(Boolean) : [];
  if (features.length) {
    const list = makeElement('ul', 'service-list');
    features.forEach((feature) => list.appendChild(makeElement('li', '', feature)));
    body.appendChild(list);
  }

  const footer = makeElement('div', 'service-footer');
  footer.appendChild(makeElement('span', 'service-price', service.priceLabel || 'Sob consulta'));
  const link = makeElement('a', 'btn btn-gold btn-sm', 'Agendar');
  link.href = `/agenda?servico=${encodeURIComponent(service.id)}`;
  footer.appendChild(link);

  article.appendChild(body);
  article.appendChild(footer);
  return article;
}

function renderServicesGrid(services) {
  const grid = document.getElementById('services-grid');
  if (!grid) return;

  grid.replaceChildren();
  if (!services.length) {
    grid.appendChild(
      makeElement('p', 'services-empty', 'Nenhum serviço disponível para agendamento no momento.')
    );
    return;
  }

  services.forEach((service) => grid.appendChild(createServiceCard(service)));
  applyServiceFilter(serviceState.activeFilter);
}

function selectedPetSpecies() {
  const select = document.getElementById('pet-type');
  const value = select ? select.value : '';
  return /^\s*gato\b/i.test(value) ? 'gato' : 'cao';
}

function populateServiceSelect(services) {
  const select = document.getElementById('service-select');
  if (!select) return;

  const previousValue = select.value;
  const species = selectedPetSpecies();
  const available = services.filter((service) => serviceSupportsSpecies(service, species));
  select.replaceChildren();

  if (!available.length) {
    const option = makeElement('option', '', 'Nenhum serviço disponível para esta espécie');
    option.value = '';
    option.disabled = true;
    option.selected = true;
    select.appendChild(option);
    select.disabled = true;
    syncTaxiFields();
    return;
  }

  select.disabled = false;
  available.forEach((service) => {
    const option = makeElement('option', '', service.name);
    option.value = String(service.id);
    option.dataset.species = service.species || (service.isTaxi ? 'ambos' : 'cao');
    if (service.isTaxi) option.dataset.taxi = 'true';
    select.appendChild(option);
  });

  if (available.some((service) => String(service.id) === previousValue)) {
    select.value = previousValue;
  } else {
    select.value = String(available[0].id);
  }
  syncTaxiFields();
}

async function loadServices() {
  try {
    const response = await fetch('/api/services', { headers: { Accept: 'application/json' } });
    const data = await readJsonResponse(response);
    if (!response.ok || !data || !data.ok || !Array.isArray(data.services)) {
      throw new Error('Resposta inválida do catálogo de serviços.');
    }

    serviceState.services.clear();
    data.services.forEach((service) => {
      if (service && Number.isInteger(Number(service.id))) {
        serviceState.services.set(Number(service.id), service);
      }
    });

    const services = Array.from(serviceState.services.values());
    renderServicesGrid(services);
    populateServiceSelect(services);
  } catch (error) {
    console.warn('Catálogo dinâmico indisponível; mantendo os serviços locais.', error);
    buildStateFromStaticMarkup();
  }
}

function buildStateFromStaticMarkup() {
  const select = document.getElementById('service-select');
  const grid = document.getElementById('services-grid');
  if (!select || !grid) return;

  serviceState.services.clear();
  grid.querySelectorAll('[data-service-id]').forEach((card) => {
    const id = Number(card.dataset.serviceId);
    if (!Number.isInteger(id) || id <= 0) return;

    const categories = (card.dataset.serviceCategory || '').split(/\s+/).filter(Boolean);
    const option = select.querySelector(`option[value="${id}"]`);
    const isTaxi =
      card.dataset.taxi === 'true' ||
      (option && option.dataset.taxi === 'true') ||
      categories.includes('taxi');
    const species =
      card.dataset.serviceSpecies ||
      (option && option.dataset.species) ||
      (isTaxi ? 'ambos' : 'cao');
    const heading = card.querySelector('h3');
    const name = heading ? heading.textContent.trim() : option ? option.textContent.trim() : '';
    serviceState.services.set(id, {
      id,
      name,
      species,
      isTaxi,
      categories,
    });
  });
  populateServiceSelect(Array.from(serviceState.services.values()));
}

/* --------------------------------------------------------------------------
   Agendamento + Táxi Pet
   -------------------------------------------------------------------------- */

function getSelectedService() {
  const select = document.getElementById('service-select');
  if (!select) return null;
  const id = Number(select.value);
  if (!Number.isInteger(id)) return null;
  return serviceState.services.get(id) || null;
}

function syncTaxiFields() {
  const taxiFields = document.getElementById('taxi-fields');
  const taxiAddress = document.getElementById('taxi-address');
  if (!taxiFields || !taxiAddress) return;

  const service = getSelectedService();
  const isTaxi = Boolean(service && service.isTaxi);
  taxiFields.hidden = !isTaxi;
  taxiAddress.required = isTaxi;

  if (!isTaxi) {
    clearQuote();
  }
}

function clearQuote() {
  serviceState.quote = null;
  serviceState.quoteAddress = '';
  const quoteEl = document.getElementById('taxi-quote');
  if (quoteEl) {
    quoteEl.hidden = true;
    quoteEl.replaceChildren();
  }
}

function renderQuote(quote) {
  const quoteEl = document.getElementById('taxi-quote');
  if (!quoteEl || !quote) return;

  quoteEl.replaceChildren();

  const summary = makeElement('div');
  summary.appendChild(makeElement('strong', '', 'Distância (ida): '));
  summary.appendChild(document.createTextNode(`${formatKm(quote.distanceKm)} km`));
  if (quote.roundTrip) {
    summary.appendChild(document.createTextNode(' • '));
    summary.appendChild(makeElement('strong', '', 'Ida e volta: '));
    summary.appendChild(document.createTextNode(`${formatKm(quote.billedDistanceKm)} km`));
  }
  summary.appendChild(document.createTextNode(' • '));
  summary.appendChild(makeElement('strong', '', 'Tempo estimado: '));
  summary.appendChild(document.createTextNode(`${quote.durationMin} min`));
  quoteEl.appendChild(summary);

  const requiresConsult =
    quote.requiresConsult ||
    quote.estimatedPriceCents === null ||
    quote.estimatedPriceCents === undefined;
  quoteEl.appendChild(
    makeElement(
      'div',
      'taxi-quote-price',
      requiresConsult
        ? 'Valor estimado: A consultar'
        : `Valor estimado (ida e volta): ${formatBRL(quote.estimatedPriceCents)}`
    )
  );

  if (requiresConsult) {
    quoteEl.appendChild(
      makeElement(
        'div',
        'taxi-quote-warning',
        `Distância acima de ${formatKm(quote.maxDistanceKm || 15)} km. O valor do Táxi Pet será consultado pela equipe.`
      )
    );
  } else if (quote.outsideArea) {
    quoteEl.appendChild(
      makeElement(
        'div',
        'taxi-quote-warning',
        `Endereço fora do raio padrão de ${formatKm(quote.maxDistanceKm)} km. A equipe confirmará se será possível atender.`
      )
    );
  }

  if (quote.resolvedAddress) {
    quoteEl.appendChild(
      makeElement('div', 'taxi-quote-resolved', `Endereço localizado: ${quote.resolvedAddress}`)
    );
  }
  if (quote.priceNote) {
    quoteEl.appendChild(makeElement('div', 'taxi-quote-note', quote.priceNote));
  }

  quoteEl.hidden = false;
}

function showFeedback(message, type = '') {
  const feedback = document.getElementById('form-feedback');
  if (!feedback) return;
  feedback.textContent = message || '';
  feedback.className = `form-note${type ? ` is-${type}` : ''}`;
}

function setSubmitting(isSubmitting) {
  serviceState.submitting = isSubmitting;
  const submitButton = document.getElementById('booking-submit');
  if (!submitButton) return;
  submitButton.disabled = isSubmitting;
  submitButton.textContent = isSubmitting ? 'Enviando...' : 'Enviar Agendamento no WhatsApp';
}

async function requestTaxiQuoteFromApi(address) {
  const data = await postJson('/api/taxi/quote', { address });
  if (!data.quote) {
    throw new Error('Não foi possível calcular o valor para esse endereço.');
  }
  serviceState.quote = data.quote;
  serviceState.quoteAddress = address;
  renderQuote(data.quote);
  return data.quote;
}

function initBookingFlow() {
  const serviceSelect = document.getElementById('service-select');
  const form = document.getElementById('booking-form');
  const quickLinks = document.querySelectorAll('[data-whatsapp-quick]');
  const taxiAddress = document.getElementById('taxi-address');
  const taxiQuoteBtn = document.getElementById('taxi-quote-btn');
  const fallbackLink = document.getElementById('whatsapp-fallback-link');

  // Garante funcionamento imediato com o catálogo local enquanto a API responde
  buildStateFromStaticMarkup();

  if (serviceSelect) {
    serviceSelect.addEventListener('change', () => {
      syncTaxiFields();
      showFeedback('');
      if (fallbackLink) fallbackLink.hidden = true;
    });
  }

  const petTypeSelect = document.getElementById('pet-type');
  if (petTypeSelect) {
    petTypeSelect.addEventListener('change', () => {
      populateServiceSelect(Array.from(serviceState.services.values()));
      showFeedback('');
      if (fallbackLink) fallbackLink.hidden = true;
    });
  }

  if (taxiAddress) {
    taxiAddress.addEventListener('input', () => {
      if (serviceState.quote && taxiAddress.value.trim() !== serviceState.quoteAddress) {
        clearQuote();
        showFeedback('Endereço alterado. Calcule novamente o valor do Táxi Pet.');
      }
    });
  }

  if (taxiQuoteBtn && taxiAddress) {
    taxiQuoteBtn.addEventListener('click', async () => {
      const address = taxiAddress.value.trim();
      if (address.length < 5) {
        clearQuote();
        showFeedback('Informe o endereço completo com rua, número, bairro e cidade.', 'error');
        taxiAddress.focus();
        return;
      }
      if (fallbackLink) fallbackLink.hidden = true;

      taxiQuoteBtn.disabled = true;
      taxiQuoteBtn.textContent = 'Calculando...';
      showFeedback('Consultando o mapa e calculando a distância...');

      try {
        const quote = await requestTaxiQuoteFromApi(address);
        const requiresConsult =
          quote.requiresConsult ||
          quote.estimatedPriceCents === null ||
          quote.estimatedPriceCents === undefined;
        showFeedback(
          requiresConsult
            ? 'Distância calculada. Acima de 15 km, o valor do Táxi Pet será consultado pela equipe.'
            : 'Distância e valor estimado calculados com sucesso.'
        );
      } catch (error) {
        clearQuote();
        showFeedback(error.message || 'Não foi possível calcular o valor agora.', 'error');
      } finally {
        taxiQuoteBtn.disabled = false;
        taxiQuoteBtn.textContent = 'Calcular valor';
      }
    });
  }

  // Botões/links de WhatsApp apontam direto para o wa.me com mensagem pronta
  const quickMessage = 'Olá! Gostaria de agendar um horário na MS Estética Animal.';
  quickLinks.forEach((link) => {
    link.setAttribute('href', buildWhatsAppUrl(quickMessage));
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener');
  });

  if (!form) return;

  const tutorInput = document.getElementById('tutor-name');
  const petInput = document.getElementById('pet-name');
  let petNameEdited = false;
  let petGuardTimers = [];
  const normalizeCopyText = (value) =>
    String(value || '').trim().toLocaleLowerCase('pt-BR');

  const clearCopiedPetName = () => {
    if (!tutorInput || !petInput || petNameEdited) return;
    const tutor = normalizeCopyText(tutorInput.value);
    const pet = normalizeCopyText(petInput.value);
    if (tutor && pet && tutor === pet) {
      petInput.value = '';
      petInput.classList.remove('is-invalid');
    }
  };

  const scheduleCopiedPetCleanup = () => {
    petGuardTimers.forEach((timer) => clearTimeout(timer));
    petGuardTimers = [0, 150, 600].map((delay) =>
      setTimeout(clearCopiedPetName, delay)
    );
  };

  if (petInput) {
    petInput.addEventListener('beforeinput', () => {
      petNameEdited = true;
    });
    petInput.addEventListener('paste', () => {
      petNameEdited = true;
    });
    petInput.addEventListener('input', () => {
      if (!petNameEdited) scheduleCopiedPetCleanup();
    });
  }
  if (tutorInput) {
    ['input', 'change', 'blur'].forEach((name) => {
      tutorInput.addEventListener(name, scheduleCopiedPetCleanup);
    });
  }
  scheduleCopiedPetCleanup();

  form.addEventListener('input', (event) => {
    if (event.target && event.target.id !== 'taxi-address' && fallbackLink) {
      fallbackLink.hidden = true;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (serviceState.submitting) return;

    const service = getSelectedService();
    if (!service) {
      showFeedback('Selecione um serviço para continuar.', 'error');
      return;
    }

    const tutorName = document.getElementById('tutor-name').value.trim();
    if (
      petInput &&
      !petNameEdited &&
      petInput.value.trim() &&
      normalizeCopyText(petInput.value) === normalizeCopyText(tutorName)
    ) {
      petInput.value = '';
      petInput.focus();
      showFeedback('Confira o nome do pet: ele não deve repetir o nome do tutor.', 'error');
      return;
    }

    const payload = {
      tutorName,
      petName: document.getElementById('pet-name').value.trim(),
      petType: document.getElementById('pet-type').value,
      serviceId: service.id,
      preferredPeriod: document.getElementById('preferred-period').value.trim(),
      petBreed: document.getElementById('pet-breed').value.trim(),
      notes: document.getElementById('pet-notes').value.trim(),
    };

    if (service.isTaxi) {
      const address = taxiAddress ? taxiAddress.value.trim() : '';
      if (address.length < 5) {
        clearQuote();
        showFeedback('Informe o endereço completo para o Táxi Pet.', 'error');
        if (taxiAddress) taxiAddress.focus();
        return;
      }
      payload.address = address;
    }

    // Abre a aba no clique (evita bloqueador de pop-up) e só navega após a API responder
    let whatsappWindow = null;
    try {
      whatsappWindow = window.open('about:blank', '_blank');
      if (whatsappWindow) whatsappWindow.opener = null;
    } catch {
      whatsappWindow = null;
    }

    if (fallbackLink) fallbackLink.hidden = true;
    showFeedback('Verificando segurança...');
    setSubmitting(true);

    try {
      if (!window.MSSecurity) {
        throw new Error('Não foi possível validar a segurança do envio. Recarregue a página.');
      }
      const proof = await window.MSSecurity.getProof();
      payload.challengeId = proof.challengeId;
      payload.challengeAnswer = proof.challengeAnswer;
      showFeedback(service.isTaxi ? 'Calculando a rota e registrando sua solicitação...' : 'Registrando sua solicitação...');
      const data = await postJson('/api/bookings', payload);

      if (data.booking && data.booking.quote) {
        serviceState.quote = data.booking.quote;
        serviceState.quoteAddress = payload.address || '';
        renderQuote(data.booking.quote);
      }

      const whatsappUrl = buildWhatsAppUrl(data.whatsappMessage || 'Olá! Gostaria de agendar um horário.');
      if (fallbackLink) {
        fallbackLink.href = whatsappUrl;
        fallbackLink.hidden = false;
      }

      if (whatsappWindow && !whatsappWindow.closed) {
        whatsappWindow.location.href = whatsappUrl;
        showFeedback('Solicitação registrada! Abrindo o WhatsApp com os dados preenchidos...', 'success');
      } else {
        showFeedback('Solicitação registrada! Clique em “Abrir WhatsApp” para enviar.', 'success');
      }
    } catch (error) {
      if (whatsappWindow && !whatsappWindow.closed) {
        whatsappWindow.close();
      }
      showFeedback(error.message || 'Não foi possível registrar a solicitação. Tente novamente.', 'error');
    } finally {
      setSubmitting(false);
    }
  });
}
