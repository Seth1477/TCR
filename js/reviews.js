// Moving Google reviews banner.
// Visitors who turn off motion on their device get a row they can swipe instead.
(function reviewsBanner() {
  const banner = document.getElementById('reviewsBanner');
  const pause = document.getElementById('reviewsPause');
  if (!banner || !pause || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const track = banner.firstElementChild;
  const originals = [...track.children];
  for (let i = 0; i < 3; i++) {
    originals.forEach(card => {
      const copy = card.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      track.appendChild(copy);
    });
  }
  banner.classList.add('is-moving');

  pause.hidden = false;
  pause.addEventListener('click', () => {
    pause.textContent = banner.classList.toggle('is-paused') ? 'Play' : 'Pause';
  });
})();
