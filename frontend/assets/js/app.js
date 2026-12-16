/**
 * SOLIWAYS 2027 — Application Interactions (Alpine.js v3)
 */

document.addEventListener('alpine:init', () => {

  // Global Navigation State
  Alpine.data('navbar', () => ({
    mobileOpen: false,
    activeSection: window.location.hash.slice(1) || '',
    init() {
      this.sectionObserver = new IntersectionObserver((entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) this.activeSection = visible.target.id;
      }, { rootMargin: '-20% 0px -65% 0px', threshold: [0, 0.1, 0.25, 0.5] });
      document.querySelectorAll('main section[id]').forEach((section) => this.sectionObserver.observe(section));
      window.addEventListener('hashchange', () => { this.activeSection = window.location.hash.slice(1); });
      this.handleResize = () => {
        if (window.innerWidth >= 1200) {
          this.closeMobile();
          document.body.style.overflow = '';
        }
      };
      window.addEventListener('resize', this.handleResize);
      this.$watch('mobileOpen', (isOpen) => {
        document.body.style.overflow = isOpen && window.innerWidth < 1200 ? 'hidden' : '';
      });
      this.handleResize();
    },
    closeMobile() {
      this.mobileOpen = false;
      document.body.style.overflow = '';
    },
    destroy() {
      window.removeEventListener('resize', this.handleResize);
      this.sectionObserver?.disconnect();
      document.body.style.overflow = '';
    }
  }));

  // Live Event Countdown Timer (targeting 13 April 2027, 14:00 Morocco time)
  Alpine.data('countdown', () => ({
    target: Date.parse('2027-04-13T14:00:00+00:00'),
    days: '134',
    hours: '01',
    minutes: '45',
    seconds: '00',
    init() {
      this.tick();
      setInterval(() => this.tick(), 1000);
    },
    tick() {
      const now = Date.now();
      if (isNaN(this.target)) {
        this.days = '00';
        this.hours = '00';
        this.minutes = '00';
        this.seconds = '00';
        return;
      }
      const diff = this.target - now;
      if (diff <= 0) {
        this.days = '00';
        this.hours = '00';
        this.minutes = '00';
        this.seconds = '00';
        return;
      }
      this.days = String(Math.floor(diff / (1000 * 60 * 60 * 24))).padStart(2, '0');
      this.hours = String(Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))).padStart(2, '0');
      this.minutes = String(Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))).padStart(2, '0');
      this.seconds = String(Math.floor((diff % (1000 * 60)) / 1000)).padStart(2, '0');
    }
  }));

  // Interactive 4-Day Program Tab Navigator
  Alpine.data('programTabs', () => ({
    activeDay: 1,
    setDay(day) {
      this.activeDay = day;
    }
  }));

  // Practical FAQ Accordion
  Alpine.data('faqAccordion', () => ({
    activeAccordion: 1,
    toggle(id) {
      this.activeAccordion = this.activeAccordion === id ? null : id;
    }
  }));

  // Back to Top Floating Button
  Alpine.data('scrollTop', () => ({
    visible: false,
    init() {
      this.scrollFrame = 0;
      this.handleScroll = () => {
        if (this.scrollFrame) return;
        this.scrollFrame = requestAnimationFrame(() => {
          this.visible = window.scrollY > 400;
          this.scrollFrame = 0;
        });
      };
      this.handleScroll();
      window.addEventListener('scroll', this.handleScroll, { passive: true });
    },
    destroy() {
      window.removeEventListener('scroll', this.handleScroll);
      if (this.scrollFrame) cancelAnimationFrame(this.scrollFrame);
    },
    scrollToTop() {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }));

});
