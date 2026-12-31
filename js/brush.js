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

// Silent background video. People who turn off motion or save data see a still picture instead.
(function backgroundVideo() {
  const video = document.querySelector('.bg-video video');
  const button = document.querySelector('.bg-video__pause');
  if (!video || !button) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (navigator.connection && navigator.connection.saveData) return;

  let wanted = true;
  const play = () => { if (wanted) video.play().catch(() => {}); }; // blocked autoplay leaves the still picture
  video.muted = true;
  video.poster = '/video/brush-mulching.jpg';
  video.src = matchMedia('(max-width: 700px)').matches ? '/video/brush-mulching-sm.mp4' : '/video/brush-mulching.mp4';
  video.addEventListener('playing', () => { button.hidden = false; }, { once: true });
  play();

  document.addEventListener('visibilitychange', () => { if (!document.hidden) play(); });
  button.addEventListener('click', () => {
    wanted = video.paused;
    if (wanted) play(); else video.pause();
    button.textContent = wanted ? '❚❚' : '▶';
    button.setAttribute('aria-label', wanted ? 'Pause background video' : 'Play background video');
  });
})();
