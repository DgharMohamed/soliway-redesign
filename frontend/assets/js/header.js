/**
 * SOLIWAYS 2027 — Shared Editorial Header Controller (No external deps, CSP 'self')
 * Drives the fixed top progress rail, scrolled header border, and mobile drawer.
 */
(() => {
  'use strict';

  const header = document.querySelector('.ed-header');
  const progressFill = document.querySelector('.ed-progress-fill');
  const burger = document.querySelector('.ed-burger');
  const drawer = document.getElementById('ed-drawer');

  const updateScroll = () => {
    const y = window.scrollY || window.pageYOffset || 0;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (header) header.classList.toggle('is-scrolled', y > 36);
    if (progressFill) progressFill.style.transform = `scaleX(${Math.min(1, y / max)})`;
  };
  window.addEventListener('scroll', updateScroll, { passive: true });
  updateScroll();

  if (burger && drawer) {
    const setOpen = (open) => {
      drawer.classList.toggle('is-open', open);
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.style.overflow = open && window.innerWidth < 1180 ? 'hidden' : '';
      const openIcon = burger.querySelector('[data-icon="open"]');
      const closeIcon = burger.querySelector('[data-icon="close"]');
      if (openIcon) openIcon.style.display = open ? 'none' : 'block';
      if (closeIcon) closeIcon.style.display = open ? 'block' : 'none';
    };

    burger.addEventListener('click', () => {
      setOpen(!drawer.classList.contains('is-open'));
    });

    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => setOpen(false));
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.classList.contains('is-open')) setOpen(false);
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth >= 1180 && drawer.classList.contains('is-open')) setOpen(false);
    });
  }

  // Interactive gallery stage + lightbox (used on past editions / subpages)
  const stage = document.querySelector('[data-gallery-stage]');
  const lightbox = document.getElementById('sw-lightbox');
  const lbImg = lightbox?.querySelector('.sw-lightbox-img');
  const lbCap = lightbox?.querySelector('.sw-lightbox-cap');
  const lbClose = lightbox?.querySelector('.sw-lightbox-close');

  const closeLb = () => {
    if (!lightbox) return;
    lightbox.classList.remove('is-open');
    lightbox.setAttribute('aria-hidden', 'true');
  };

  const openLb = (src, title) => {
    if (!lightbox || !lbImg || !src) return;
    lbImg.src = src;
    lbImg.alt = title || '';
    if (lbCap) lbCap.textContent = title || '';
    lightbox.classList.add('is-open');
    lightbox.setAttribute('aria-hidden', 'false');
  };

  if (stage) {
    const thumbs = Array.from(stage.querySelectorAll('.ed-gthumb'));
    const mainImg = stage.querySelector('[data-gallery-main]');
    const counter = stage.querySelector('[data-gallery-counter]');
    const capTitle = stage.querySelector('[data-gallery-title]');
    const capKicker = stage.querySelector('[data-gallery-kicker]');
    const prevBtn = stage.querySelector('[data-gallery-prev]');
    const nextBtn = stage.querySelector('[data-gallery-next]');
    const zoomBtn = stage.querySelector('[data-gallery-zoom]');
    let current = 0;

    const showSlide = (idx) => {
      if (!thumbs.length) return;
      current = (idx + thumbs.length) % thumbs.length;
      const btn = thumbs[current];
      const src = btn.getAttribute('data-src');
      const title = btn.getAttribute('data-title') || '';
      const kicker = btn.getAttribute('data-kicker') || '';

      thumbs.forEach((t, i) => {
        t.classList.toggle('is-active', i === current);
        t.setAttribute('aria-pressed', i === current ? 'true' : 'false');
      });

      if (mainImg && src) {
        mainImg.classList.add('is-switching');
        setTimeout(() => {
          mainImg.src = src;
          mainImg.alt = title;
          mainImg.onload = () => mainImg.classList.remove('is-switching');
          setTimeout(() => mainImg.classList.remove('is-switching'), 160);
        }, 120);
      }
      if (counter) counter.textContent = `${String(current + 1).padStart(2, '0')} / ${String(thumbs.length).padStart(2, '0')}`;
      if (capTitle) capTitle.textContent = title;
      if (capKicker) capKicker.textContent = kicker;
    };

    thumbs.forEach((btn, i) => btn.addEventListener('click', () => showSlide(i)));
    prevBtn?.addEventListener('click', () => showSlide(current - 1));
    nextBtn?.addEventListener('click', () => showSlide(current + 1));
    zoomBtn?.addEventListener('click', () => openLb(thumbs[current]?.getAttribute('data-src') || mainImg?.src, thumbs[current]?.getAttribute('data-title') || mainImg?.alt));
    mainImg?.addEventListener('click', () => openLb(thumbs[current]?.getAttribute('data-src') || mainImg?.src, thumbs[current]?.getAttribute('data-title') || mainImg?.alt));

    document.addEventListener('keydown', (e) => {
      if (!lightbox?.classList.contains('is-open')) return;
      if (e.key === 'ArrowRight') {
        showSlide(current + 1);
        openLb(thumbs[current]?.getAttribute('data-src'), thumbs[current]?.getAttribute('data-title'));
      } else if (e.key === 'ArrowLeft') {
        showSlide(current - 1);
        openLb(thumbs[current]?.getAttribute('data-src'), thumbs[current]?.getAttribute('data-title'));
      }
    });
  }

  document.querySelectorAll('[data-lightbox-src]').forEach((el) => {
    el.addEventListener('click', () => openLb(el.getAttribute('data-lightbox-src'), el.getAttribute('data-lightbox-alt')));
  });
  lbClose?.addEventListener('click', closeLb);
  lightbox?.addEventListener('click', (e) => { if (e.target === lightbox) closeLb(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lightbox?.classList.contains('is-open')) closeLb(); });

  // Interactive in-card theme details (used on /themes and /en/themes)
  const themeCards = Array.from(document.querySelectorAll('[data-theme-card]'));
  if (themeCards.length) {
    const closeCard = (card) => {
      card.classList.remove('is-open');
      card.setAttribute('aria-expanded', 'false');
    };
    const toggleCard = (card, forceState) => {
      const next = typeof forceState === 'boolean' ? forceState : !card.classList.contains('is-open');
      themeCards.forEach((other) => {
        if (other !== card) closeCard(other);
      });
      card.classList.toggle('is-open', next);
      card.setAttribute('aria-expanded', next ? 'true' : 'false');
    };

    themeCards.forEach((card) => {
      const closeBtn = card.querySelector('.ed-atelier-detail-close');
      closeBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCard(card);
        card.focus();
      });
      card.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        if (card.classList.contains('is-open') && e.target.closest('.ed-atelier-detail')) return;
        toggleCard(card);
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('a, button')) return;
          e.preventDefault();
          toggleCard(card);
        } else if (e.key === 'Escape' && card.classList.contains('is-open')) {
          closeCard(card);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      themeCards.forEach((card) => {
        if (card.classList.contains('is-open')) closeCard(card);
      });
    });
  }
})();
