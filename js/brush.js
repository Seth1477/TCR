// Brush removal page: drag sliders and fade-up on scroll.
document.querySelectorAll('.compare').forEach(box => {
  const range = box.querySelector('.compare__range');
  const set = () => box.style.setProperty('--pos', range.value + '%');
  range.addEventListener('input', set);
  set();
});

(function reveal() {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const seen = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('is-in');
      seen.unobserve(e.target);
    });
  }, { threshold: 0.12 });
  document.querySelectorAll('.job, .compare-card, .service-card, .step, .faq-item, .areas__item').forEach(el => {
    if (el.getBoundingClientRect().top < innerHeight) return; // already on screen: leave it alone
    const place = [...el.parentElement.children].indexOf(el);
    el.style.setProperty('--wait', (place % 4) * 0.08 + 's');
    el.classList.add('reveal');
    seen.observe(el);
  });
})();
