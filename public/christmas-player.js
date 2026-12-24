(() => {
  const player = document.getElementById('christmasPlayer');
  const audio = document.getElementById('christmasAudio');
  const status = document.getElementById('christmasPlayerStatus');
  if (!player || !audio || localStorage.getItem('bean-christmas-player-removed') === '1') {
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
    localStorage.setItem('bean-christmas-player-removed', '1');
    player.remove();
  });
  audio.addEventListener('playing', () => { status.textContent = 'Jingle all the way!'; });
  audio.addEventListener('pause', () => {
    if (!audio.ended && player.isConnected) status.textContent = 'Music paused';
  });

  // Start when the app opens. If the browser blocks audible autoplay, the Play button remains ready.
  play();

  // Also start at midnight on Dec 25 in India while the app is open.
  const now = new Date();
  const indiaYear = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', year: 'numeric' })
    .formatToParts(now).find((part) => part.type === 'year').value;
  let year = Number(indiaYear);
  let target = Date.UTC(year, 11, 24, 18); // 00:00 Dec 25 IST
  if (target <= now.getTime()) target = Date.UTC(++year, 11, 24, 18);
  setTimeout(play, target - now.getTime());
})();
