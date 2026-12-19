/**
 * SOLIWAYS 2027 — Digitalist Studio Editorial Motion Engine
 * Powered by vendored GSAP 3.12.7 + ScrollTrigger + Lenis 1.1.20
 */
(() => {
  'use strict';

  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 1. Hairline header scroll state + top progress bar
  const header = document.querySelector('.ed-header');
  const progressFill = document.querySelector('.ed-progress-fill');

  const updateChrome = () => {
    const y = window.scrollY || window.pageYOffset || 0;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (header) header.classList.toggle('is-scrolled', y > 36);
    if (progressFill) progressFill.style.transform = `scaleX(${Math.min(1, y / max)})`;
  };
  window.addEventListener('scroll', updateChrome, { passive: true });
  updateChrome();

  // 2. Lenis smooth inertial scroll + GSAP ScrollTrigger sync
  let lenis = null;
  if (!prefersReduced && typeof window.Lenis === 'function') {
    lenis = new window.Lenis({
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      smoothWheel: true,
    });

    if (window.gsap && window.ScrollTrigger) {
      window.gsap.registerPlugin(window.ScrollTrigger);
      lenis.on('scroll', () => {
        window.ScrollTrigger.update();
        updateChrome();
      });
      window.gsap.ticker.add((time) => lenis.raf(time * 1000));
      window.gsap.ticker.lagSmoothing(0);
    } else {
      const raf = (time) => {
        lenis.raf(time);
        requestAnimationFrame(raf);
      };
      requestAnimationFrame(raf);
    }

    document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
      anchor.addEventListener('click', (e) => {
        const id = anchor.getAttribute('href');
        if (!id || id === '#') return;
        const target = document.querySelector(id);
        if (!target) return;
        e.preventDefault();
        lenis.scrollTo(target, { offset: -68 });
      });
    });
  } else if (window.gsap && window.ScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
  }

  // 3. GSAP editorial entrance & scrubbed parallax
  if (!prefersReduced && window.gsap) {
    const gsap = window.gsap;
    const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });

    tl.from('.ed-hero-beacon', { opacity: 0, y: -12, duration: 0.6 }, 0.05)
      .from('.ed-hero-emblem-stage', { opacity: 0, scale: 0.88, duration: 0.85 }, 0.1)
      .from('.ed-mask-in', { yPercent: 112, duration: 0.9, stagger: 0.08 }, 0.2)
      .from('.ed-hero-lead', { opacity: 0, y: 16, duration: 0.65 }, 0.38)
      .from('.ed-hero-actions > *', { opacity: 0, y: 14, duration: 0.6, stagger: 0.08 }, 0.45)
      .from('.ed-ledger-cell', { opacity: 0, y: 18, duration: 0.6, stagger: 0.06 }, 0.54);

    if (window.ScrollTrigger) {
      const heroBg = document.querySelector('.ed-hero-bg img');
      if (heroBg) {
        gsap.to(heroBg, {
          yPercent: 14,
          scale: 1.07,
          ease: 'none',
          scrollTrigger: {
            trigger: '.ed-hero',
            start: 'top top',
            end: 'bottom top',
            scrub: true,
          },
        });
      }

      const ctaBg = document.querySelector('.ed-cta-bg');
      if (ctaBg) {
        gsap.fromTo(
          ctaBg,
          { yPercent: -8, scale: 1.06 },
          {
            yPercent: 8,
            scale: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: '.ed-cta',
              start: 'top bottom',
              end: 'bottom top',
              scrub: true,
            },
          }
        );
      }

      document.querySelectorAll('[data-parallax]').forEach((el) => {
        const amt = Number(el.getAttribute('data-parallax')) || 28;
        gsap.fromTo(
          el,
          { y: amt },
          {
            y: -amt,
            ease: 'none',
            scrollTrigger: {
              trigger: el,
              start: 'top bottom',
              end: 'bottom top',
              scrub: true,
            },
          }
        );
      });

      document.querySelectorAll('[data-reveal]').forEach((el) => {
        gsap.from(el, {
          y: 26,
          opacity: 0,
          duration: 0.8,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 88%',
            once: true,
          },
        });
      });

      document.querySelectorAll('[data-reveal-group]').forEach((group) => {
        const items = group.querySelectorAll('[data-reveal-item]');
        if (!items.length) return;
        gsap.from(items, {
          y: 26,
          opacity: 0,
          duration: 0.72,
          stagger: 0.06,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: group,
            start: 'top 85%',
            once: true,
          },
        });
      });
    }
  }

  // 4. Subtle magnetic pull on primary buttons
  const supportsHover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
  if (!prefersReduced && supportsHover && window.gsap) {
    document.querySelectorAll('[data-magnetic]').forEach((btn) => {
      const s = Number(btn.getAttribute('data-magnetic')) || 0.22;
      btn.addEventListener('pointermove', (e) => {
        const r = btn.getBoundingClientRect();
        window.gsap.to(btn, {
          x: (e.clientX - (r.left + r.width / 2)) * s,
          y: (e.clientY - (r.top + r.height / 2)) * s,
          duration: 0.35,
          ease: 'power3.out',
        });
      });
      btn.addEventListener('pointerleave', () => {
        window.gsap.to(btn, { x: 0, y: 0, duration: 0.6, ease: 'elastic.out(1, 0.45)' });
      });
    });
  }

  // 5. 21st.dev Cursor-Tracking Spotlight Borders on Cards
  if (supportsHover && !prefersReduced) {
    document.querySelectorAll('.ed-atelier-card, .ed-gthumb, .ed-partner').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    });
  }

  // 6. Interactive Gallery Stage + Lightbox
  const stage = document.querySelector('[data-gallery-stage]');
  const lightbox = document.getElementById('sw-lightbox');
  const lbImg = lightbox?.querySelector('.sw-lightbox-img');
  const lbCap = lightbox?.querySelector('.sw-lightbox-cap');
  const closeBtn = lightbox?.querySelector('.sw-lightbox-close');

  const closeLb = () => {
    if (!lightbox) return;
    lightbox.classList.remove('is-open');
    lightbox.setAttribute('aria-hidden', 'true');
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
      if (counter) {
        counter.textContent = `${String(current + 1).padStart(2, '0')} / ${String(thumbs.length).padStart(2, '0')}`;
      }
      if (capTitle) capTitle.textContent = title;
      if (capKicker) capKicker.textContent = kicker;
    };

    const openCurrentInLightbox = () => {
      if (!lightbox || !lbImg) return;
      const btn = thumbs[current];
      const src = btn?.getAttribute('data-src') || mainImg?.src || '';
      const title = btn?.getAttribute('data-title') || mainImg?.alt || '';
      lbImg.src = src;
      lbImg.alt = title;
      if (lbCap) lbCap.textContent = title;
      lightbox.classList.add('is-open');
      lightbox.setAttribute('aria-hidden', 'false');
    };

    thumbs.forEach((btn, i) => btn.addEventListener('click', () => showSlide(i)));
    prevBtn?.addEventListener('click', () => showSlide(current - 1));
    nextBtn?.addEventListener('click', () => showSlide(current + 1));
    zoomBtn?.addEventListener('click', openCurrentInLightbox);
    mainImg?.addEventListener('click', openCurrentInLightbox);

    document.addEventListener('keydown', (e) => {
      if (!lightbox?.classList.contains('is-open')) return;
      if (e.key === 'ArrowRight') {
        showSlide(current + 1);
        openCurrentInLightbox();
      } else if (e.key === 'ArrowLeft') {
        showSlide(current - 1);
        openCurrentInLightbox();
      }
    });
  }

  closeBtn?.addEventListener('click', closeLb);
  lightbox?.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLb();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && lightbox?.classList.contains('is-open')) closeLb();
  });

  // 7. Rolling Number Ticker (#2)
  if (!prefersReduced && 'IntersectionObserver' in window) {
    const tickers = document.querySelectorAll('[data-ticker]');
    if (tickers.length) {
      const obs = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const el = entry.target;
            obs.unobserve(el);
            const target = Number(el.getAttribute('data-ticker')) || 0;
            const prefix = el.getAttribute('data-prefix') || '';
            const suffix = el.getAttribute('data-suffix') || '';
            const duration = 1100;
            const start = performance.now();
            const step = (now) => {
              const p = Math.min(1, (now - start) / duration);
              const eased = 1 - Math.pow(1 - p, 3);
              const val = Math.round(target * eased);
              el.textContent = `${prefix}${val}${suffix}`;
              if (p < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          });
        },
        { threshold: 0.35 }
      );
      tickers.forEach((el) => obs.observe(el));
    }
  }

  // 8. Command Palette — Ctrl + K (#9)
  const isFr = (document.documentElement.lang || 'fr').toLowerCase().startsWith('fr');
  const cmdItems = isFr
    ? [
        { label: 'À propos de SOLIWAYS', cat: 'Section', href: '#a-propos' },
        { label: 'Programme — 4 Jours', cat: 'Section', href: '#programme' },
        { label: 'Les 6 Thématiques & Ateliers', cat: 'Section', href: '#thematiques' },
        { label: 'Public concerné', cat: 'Section', href: '#equipe' },
        { label: 'Galerie — Retour en images', cat: 'Section', href: '#galerie' },
        { label: 'Infos pratiques & FAQ', cat: 'Section', href: '#pratique' },
        { label: 'Page Programme officiel', cat: 'Page', href: '/programme' },
        { label: 'Page Thématiques', cat: 'Page', href: '/themes' },
        { label: 'Page Ateliers', cat: 'Page', href: '/ateliers' },
        { label: 'Page Hackathon web', cat: 'Page', href: '/hackathon' },
        { label: 'Page Inscription', cat: 'Action', href: '/inscription' },
        { label: 'Switch to English (EN)', cat: 'Langue', href: '/en' },
      ]
    : [
        { label: 'About SOLIWAYS', cat: 'Section', href: '#about' },
        { label: 'Program — 4 Days', cat: 'Section', href: '#program' },
        { label: 'The 6 Themes & Workshops', cat: 'Section', href: '#themes' },
        { label: 'Who is it for?', cat: 'Section', href: '#team' },
        { label: 'Gallery — Past highlights', cat: 'Section', href: '#gallery' },
        { label: 'Practical Info & FAQ', cat: 'Section', href: '#practical' },
        { label: 'Official Program Page', cat: 'Page', href: '/en/programme' },
        { label: 'Themes Page', cat: 'Page', href: '/en/themes' },
        { label: 'Workshops Page', cat: 'Page', href: '/en/workshops' },
        { label: 'Web Hackathon Page', cat: 'Page', href: '/en/hackathon' },
        { label: 'Registration Page', cat: 'Action', href: '/en/registration' },
        { label: 'Passer en français (FR)', cat: 'Language', href: '/' },
      ];

  const cmdBackdrop = document.createElement('div');
  cmdBackdrop.className = 'ed-cmdk-backdrop';
  cmdBackdrop.setAttribute('aria-hidden', 'true');
  cmdBackdrop.innerHTML = `
    <div class="ed-cmdk-dialog" role="dialog" aria-modal="true" aria-label="${isFr ? 'Navigation rapide' : 'Quick jump'}">
      <div class="ed-cmdk-head">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#42d5cf" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path stroke-linecap="round" d="m20 20-3.5-3.5"/></svg>
        <input type="search" class="ed-cmdk-input" placeholder="${isFr ? 'Rechercher une section, une page…' : 'Jump to a section, page…'}" autocomplete="off">
        <span class="ed-cmdk-kbd">ESC</span>
      </div>
      <div class="ed-cmdk-list"></div>
      <div class="ed-cmdk-foot">
        <span>↑↓ ${isFr ? 'Naviguer' : 'Navigate'} · ↵ ${isFr ? 'Ouvrir' : 'Open'}</span>
        <span>SOLIWAYS 2027</span>
      </div>
    </div>`;
  document.body.appendChild(cmdBackdrop);

  const cmdInput = cmdBackdrop.querySelector('.ed-cmdk-input');
  const cmdList = cmdBackdrop.querySelector('.ed-cmdk-list');
  let selectedIdx = 0;
  let visibleItems = cmdItems;

  const renderCmd = (query = '') => {
    const q = query.trim().toLowerCase();
    visibleItems = cmdItems.filter(
      (i) => !q || i.label.toLowerCase().includes(q) || i.cat.toLowerCase().includes(q)
    );
    selectedIdx = 0;
    cmdList.innerHTML = visibleItems.length
      ? visibleItems
          .map(
            (item, i) =>
              `<a href="${item.href}" class="ed-cmdk-item${i === 0 ? ' is-selected' : ''}" data-idx="${i}"><span>${item.label}</span><span class="ed-cmdk-cat">${item.cat}</span></a>`
          )
          .join('')
      : `<div style="padding:18px;text-align:center;color:#a8b7cc;font-size:13px">${isFr ? 'Aucun résultat' : 'No results'}</div>`;
    cmdList.querySelectorAll('.ed-cmdk-item').forEach((a) => {
      a.addEventListener('click', () => closeCmd());
    });
  };

  const openCmd = () => {
    cmdBackdrop.classList.add('is-open');
    cmdBackdrop.setAttribute('aria-hidden', 'false');
    cmdInput.value = '';
    renderCmd('');
    setTimeout(() => cmdInput.focus(), 40);
  };
  const closeCmd = () => {
    cmdBackdrop.classList.remove('is-open');
    cmdBackdrop.setAttribute('aria-hidden', 'true');
  };

  document.querySelectorAll('[data-cmdk-open]').forEach((btn) =>
    btn.addEventListener('click', openCmd)
  );
  cmdBackdrop.addEventListener('click', (e) => {
    if (e.target === cmdBackdrop) closeCmd();
  });
  cmdInput.addEventListener('input', (e) => renderCmd(e.target.value));

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdBackdrop.classList.contains('is-open')) closeCmd();
      else openCmd();
      return;
    }
    if (!cmdBackdrop.classList.contains('is-open')) return;
    if (e.key === 'Escape') {
      closeCmd();
    } else if (e.key === 'ArrowDown' && visibleItems.length) {
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % visibleItems.length;
      cmdList.querySelectorAll('.ed-cmdk-item').forEach((el, i) =>
        el.classList.toggle('is-selected', i === selectedIdx)
      );
    } else if (e.key === 'ArrowUp' && visibleItems.length) {
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + visibleItems.length) % visibleItems.length;
      cmdList.querySelectorAll('.ed-cmdk-item').forEach((el, i) =>
        el.classList.toggle('is-selected', i === selectedIdx)
      );
    } else if (e.key === 'Enter' && visibleItems[selectedIdx]) {
      e.preventDefault();
      const target = cmdList.querySelector(`.ed-cmdk-item[data-idx="${selectedIdx}"]`);
      if (target) target.click();
    }
  });
})();
