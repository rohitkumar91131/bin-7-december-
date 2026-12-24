(() => {
  const player = document.getElementById('christmasPlayer');
  const audio = document.getElementById('christmasAudio');
  const video = document.getElementById('christmasVideo');
  const status = document.getElementById('christmasPlayerStatus');
  if (!player || !audio || !video) {
    player?.remove();
    return;
  }
  const tracks = [audio, video];
  let currentTrack = 0;
  let removed = false;
  try { removed = localStorage.getItem('bean-christmas-player-removed') === '1'; } catch {}
  if (removed) {
    player?.remove();
    return;
  }

  const play = async () => {
    const track = tracks[currentTrack];
    for (const other of tracks) {
      if (other !== track) other.pause();
    }
    video.hidden = track !== video;
    try {
      await track.play();
      status.textContent = track === video ? 'Now playing: Jingle Bells video' : 'Now playing: Christmas song';
    } catch {
      status.textContent = 'Tap Play to start the Christmas playlist';
    }
  };

  const nextTrack = () => {
    currentTrack = (currentTrack + 1) % tracks.length;
    play();
  };

  document.getElementById('christmasPlay').addEventListener('click', play);
  document.getElementById('christmasPause').addEventListener('click', () => {
    for (const track of tracks) track.pause();
    status.textContent = 'Music paused';
  });
  document.getElementById('christmasRemove').addEventListener('click', () => {
    for (const track of tracks) {
      track.pause();
      track.currentTime = 0;
    }
    try { localStorage.setItem('bean-christmas-player-removed', '1'); } catch {}
    player.remove();
  });
  for (const track of tracks) {
    track.addEventListener('ended', nextTrack);
    track.addEventListener('playing', () => {
      status.textContent = track === video ? 'Now playing: Jingle Bells video' : 'Now playing: Christmas song';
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
