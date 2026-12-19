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
})();
