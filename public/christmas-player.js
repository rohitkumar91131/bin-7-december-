(() => {
  const player = document.getElementById('christmasPlayer');
  const audio = document.getElementById('christmasAudio');
  const status = document.getElementById('christmasPlayerStatus');
  if (!player || !audio) {
    player?.remove();
    return;
  }
  let removed = false;
  try { removed = localStorage.getItem('bean-christmas-player-removed') === '1'; } catch {}
  if (removed) {
    player?.remove();
    return;
  }

  const play = async () => {
    try {
      await audio.play();
      status.textContent = 'Jingle all the way!';
    } catch {
      status.textContent = 'Tap Play to start the Christmas music';
    }
  };

  document.getElementById('christmasPlay').addEventListener('click', play);
  document.getElementById('christmasPause').addEventListener('click', () => {
    audio.pause();
    status.textContent = 'Music paused';
  });
  document.getElementById('christmasRemove').addEventListener('click', () => {
    audio.pause();
    audio.currentTime = 0;
    try { localStorage.setItem('bean-christmas-player-removed', '1'); } catch {}
    player.remove();
  });
  audio.addEventListener('playing', () => { status.textContent = 'Jingle all the way!'; });
  audio.addEventListener('pause', () => {
    if (!audio.ended && player.isConnected) status.textContent = 'Music paused';
  });

  const now = new Date();
  const indiaParts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const indiaPart = (type) => indiaParts.find((part) => part.type === type)?.value;
  const indiaYear = Number(indiaPart('year'));
  const isChristmasDay = indiaPart('month') === '12' && indiaPart('day') === '25';

  const showAndPlay = () => {
    player.hidden = false;
    play();
  };

  if (isChristmasDay) {
    // Start on app open only during Christmas Day in India.
    showAndPlay();
    return;
  }

  // If the app stays open, reveal and start the player at 00:00 Dec 25 IST.
  let target = Date.UTC(indiaYear, 11, 24, 18, 30);
  if (target <= now.getTime()) target = Date.UTC(indiaYear + 1, 11, 24, 18, 30);
  const waitUntilChristmas = () => {
    const remaining = target - Date.now();
    if (remaining <= 0) showAndPlay();
    else setTimeout(waitUntilChristmas, Math.min(remaining, 2_147_000_000));
  };
  waitUntilChristmas();
})();
