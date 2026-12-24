(() => {
  const player = document.getElementById('christmasPlayer');
  const status = document.getElementById('christmasPlayerStatus');
  if (!player || !status) {
    player?.remove();
    return;
  }
  const tracks = Array.from(player.querySelectorAll('[data-christmas-track]'));
  if (!tracks.length) { player.remove(); return; }
  let currentTrack = 0;
  let loopMode = 'all';
  let removed = false;
  try { removed = localStorage.getItem('bean-christmas-player-removed') === '1'; } catch {}
  if (removed) {
    player?.remove();
    return;
  }

  const showTrack = () => {
    const track = tracks[currentTrack];
    for (const other of tracks) {
      if (other !== track) other.pause();
      if (other.tagName === 'VIDEO') other.hidden = other !== track;
    }
    return track;
  };

  const play = async () => {
    const track = showTrack();
    try {
      await track.play();
      status.textContent = `Now playing: ${track.dataset.trackName}`;
    } catch {
      status.textContent = 'Tap Play to start the Christmas playlist';
    }
  };

  const goNext = (automatic = false) => {
    if (currentTrack + 1 < tracks.length) currentTrack += 1;
    else if (loopMode === 'all') currentTrack = 0;
    else {
      if (automatic) status.textContent = 'Playlist finished';
      return;
    }
    play();
  };

  const goPrevious = () => {
    const track = tracks[currentTrack];
    if (track.currentTime > 3) {
      track.currentTime = 0;
      play();
    } else if (currentTrack > 0) {
      currentTrack -= 1;
      play();
    } else if (loopMode === 'all') {
      currentTrack = tracks.length - 1;
      play();
    } else {
      track.currentTime = 0;
      play();
    }
  };

  const loopButton = document.getElementById('christmasLoop');
  const loopModes = [
    ['none', 'No loop'],
    ['this', 'Loop this'],
    ['all', 'Loop all'],
  ];
  const updateLoopButton = () => {
    const label = loopModes.find(([mode]) => mode === loopMode)[1];
    loopButton.textContent = label;
    loopButton.title = label;
    loopButton.setAttribute('aria-label', label);
  };

  loopButton.addEventListener('click', () => {
    const index = loopModes.findIndex(([mode]) => mode === loopMode);
    loopMode = loopModes[(index + 1) % loopModes.length][0];
    updateLoopButton();
  });
  updateLoopButton();

  document.getElementById('christmasPlay').addEventListener('click', play);
  document.getElementById('christmasPrevious').addEventListener('click', goPrevious);
  document.getElementById('christmasNext').addEventListener('click', () => goNext());
  document.getElementById('christmasPause').addEventListener('click', () => {
    for (const track of tracks) track.pause();
    status.textContent = 'Music paused';
  });
  // Keep the sticky search toolbar below the player when its controls wrap.
  const playerSize = new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty(
      '--christmas-player-height', `${entry.borderBoxSize[0].blockSize}px`
    );
  });
  document.getElementById('christmasRemove').addEventListener('click', () => {
    for (const track of tracks) {
      track.pause();
      track.currentTime = 0;
    }
    try { localStorage.setItem('bean-christmas-player-removed', '1'); } catch {}
    playerSize.disconnect();
    document.documentElement.style.removeProperty('--christmas-player-height');
    player.remove();
  });
  for (const track of tracks) {
    track.addEventListener('ended', () => {
      if (loopMode === 'this') {
        track.currentTime = 0;
        play();
      } else goNext(true);
    });
    track.addEventListener('playing', () => {
      status.textContent = `Now playing: ${track.dataset.trackName}`;
    });
    track.addEventListener('pause', () => {
      if (!track.ended && player.isConnected && tracks.every((item) => item.paused)) status.textContent = 'Playlist paused';
    });
  }

  const now = new Date();
  const indiaParts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const indiaPart = (type) => indiaParts.find((part) => part.type === type)?.value;
  const indiaYear = Number(indiaPart('year'));
  const isChristmasDay = indiaPart('month') === '12' && indiaPart('day') === '25';

  const showAndPlay = () => {
    player.hidden = false;
    playerSize.observe(player, { box: 'border-box' });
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
