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
  video.src = matchMedia('(max-width: 700px)').matches ? video.dataset.small : video.dataset.large;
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
