/* ==========================================================================
   MS Estética Animal — Interações do Site
   ========================================================================== */

// Substitua pelo número oficial com DDI + DDD (ex.: 5511999999999)
const WHATSAPP_NUMBER = '5500900000000';

document.addEventListener('DOMContentLoaded', () => {
  initYear();
  initMobileNav();
  initServiceFilters();
  initGalleryFilters();
  initFaqAccordion();
  initBookingActions();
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

function initServiceFilters() {
  const buttons = document.querySelectorAll('[data-service-filter]');
  const cards = document.querySelectorAll('[data-service-category]');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.getAttribute('data-service-filter');

      buttons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      cards.forEach((card) => {
        const categories = (card.getAttribute('data-service-category') || '').split(' ');
        const show = filter === 'todos' || categories.includes(filter);
        card.classList.toggle('hidden', !show);
      });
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

function initBookingActions() {
  const serviceSelect = document.getElementById('service-select');
  const bookingSection = document.getElementById('agendamento');
  const bookButtons = document.querySelectorAll('[data-book-service]');
  const form = document.getElementById('booking-form');
  const feedback = document.getElementById('form-feedback');
  const quickLinks = document.querySelectorAll('[data-whatsapp-quick]');

  bookButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = btn.getAttribute('data-book-service');
      if (serviceSelect && chosen) {
        serviceSelect.value = chosen;
      }
      if (bookingSection) {
        bookingSection.scrollIntoView({ behavior: 'smooth' });
      }
      const tutorInput = document.getElementById('tutor-name');
      if (tutorInput) {
        setTimeout(() => tutorInput.focus(), 350);
      }
    });
  });

  quickLinks.forEach((link) => {
    link.addEventListener('click', (event) => {
      if (WHATSAPP_NUMBER === '5500900000000') {
        // Caso o número oficial ainda não tenha sido configurado, rola até o formulário
        return;
      }
      event.preventDefault();
      const text = encodeURIComponent('Olá! Gostaria de agendar um horário na MS Estética Animal.');
      window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${text}`, '_blank', 'noopener');
    });
  });

  if (form) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();

      const tutor = document.getElementById('tutor-name').value.trim();
      const pet = document.getElementById('pet-name').value.trim();
      const petType = document.getElementById('pet-type').value;
      const service = document.getElementById('service-select').value;
      const period = document.getElementById('preferred-period').value.trim() || 'A combinar';
      const breed = document.getElementById('pet-breed').value.trim() || 'Não informada';
      const notes = document.getElementById('pet-notes').value.trim() || 'Nenhuma';

      const message = [
        'Olá, MS Estética Animal! Gostaria de solicitar um agendamento:',
        `• Tutor(a): ${tutor}`,
        `• Pet: ${pet} (${petType} | Raça: ${breed})`,
        `• Serviço: ${service}`,
        `• Dia/Turno preferido: ${period}`,
        `• Observações: ${notes}`
      ].join('\n');

      if (WHATSAPP_NUMBER === '5500900000000') {
        if (feedback) {
          feedback.textContent = 'Mensagem preparada! Falta configurar o número oficial em js/main.js (WHATSAPP_NUMBER).';
        }
        return;
      }

      const url = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
      window.open(url, '_blank', 'noopener');
      if (feedback) {
        feedback.textContent = 'Abrindo WhatsApp com os dados preenchidos...';
      }
    });
  }
}
