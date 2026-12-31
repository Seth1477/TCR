// Brush removal page: fade-up on scroll.
(function reveal() {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const seen = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('is-in');
      seen.unobserve(e.target);
    });
  }, { threshold: 0.12 });
  document.querySelectorAll('.service-card, .step, .faq-item, .areas__item').forEach(el => {
    if (el.getBoundingClientRect().top < innerHeight) return; // already on screen: leave it alone
    const place = [...el.parentElement.children].indexOf(el);
    el.style.setProperty('--wait', (place % 4) * 0.08 + 's');
    el.classList.add('reveal');
    seen.observe(el);
  });
})();
