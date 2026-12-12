/**
 * Auto-playing birthday card: no player controls, scenes switch on their own and end on the photo.
 * The cake waits until the first tap / click / key, which also turns the music on.
 * Hidden extras: ← / → jump between scenes, M mutes.
 */
(async () => {
  const stage = document.getElementById('stage');
  const canvas = document.getElementById('ascii-canvas');
  const hint = document.getElementById('sound-hint');
  const soundBtn = document.getElementById('sound-btn');
  const iconVol = document.getElementById('icon-vol');
  const iconMute = document.getElementById('icon-mute');

  const engine = new AsciiEngine(canvas);
  const show = new BirthdayScenes();
  const audio = new SoundtrackPlayer();

  const okPhoto = await show.loadPhoto('assets/2.jpg');
  if (!okPhoto && window.PHOTO_FALLBACK) await show.loadPhoto(window.PHOTO_FALLBACK);
  const scenes = show.list();
  // Each scene starts a little before the previous one ends (its `overlap`), so the two cross-fade:
  // the old one blows away while the new one swirls in.
  const starts = [];
  {
    let acc = 0;
    scenes.forEach((sc) => { starts.push(acc); acc += sc.duration - (sc.overlap || 0); });
  }

  // ===== Music =====
  audio.setCustomAudio('assets/music.mp3');
  // If the mp3 is missing, fall back to the built-in synthesized soundtrack
  audio.customAudio.addEventListener('error', () => {
    audio.customAudio = null;
    if (musicOn) audio.playFrom(0);
  });

  // Real fullscreen where the browser allows it (Android, desktop, iPad).
  // iPhone Safari doesn't — there, "Add to Home Screen" opens the page full screen instead.
  const goFullscreen = () => {
    const el = document.documentElement;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) { try { const p = req.call(el); if (p && p.catch) p.catch(() => {}); } catch (_) {} }
  };

  let musicOn = false;
  const startMusic = () => {
    if (musicOn) return;
    musicOn = true;
    audio.playFrom(0);
  };
  // Try autoplay; if the browser allows it the hint disappears right away.
  if (audio.customAudio) {
    audio.customAudio.play().then(() => {
      musicOn = true;
    }).catch(() => {});
  }
  window.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#sound-btn')) return;
    goFullscreen();
    startMusic();
    startShow();
  });

  const toggleMute = () => {
    if (!musicOn) { startMusic(); return; }
    const m = !audio.isMuted;
    audio.setMuted(m);
    iconVol.classList.toggle('hidden', m);
    iconMute.classList.toggle('hidden', !m);
  };
  soundBtn.addEventListener('click', toggleMute);

  // ===== Timeline =====
  // Optional: ?t=12 starts at second 12, ?freeze keeps that frame (handy for previews)
  const params = new URLSearchParams(location.search);
  let clock = parseFloat(params.get('t')) || 0;
  const frozen = params.has('freeze');
  let last = null;

  // The cake waits on screen until the first tap, then the rest of the show plays.
  const CAKE_END = 8.6; // where the cake's caption fades and it bursts into the gift
  let started = params.has('t');
  let waitClock = 0;
  let spinOffset = 0;
  function startShow() {
    if (started) return;
    started = true;
    spinOffset = waitClock - CAKE_END;
    clock = CAKE_END;
    hint.classList.add('gone');
  }

  const sceneStart = (i) => starts[i];
  const currentIndex = () => {
    let cur = 0;
    for (let i = 0; i < scenes.length; i++) if (clock >= starts[i]) cur = i;
    return cur;
  };

  window.addEventListener('keydown', (e) => {
    startMusic();
    if (!started) { startShow(); return; }
    const i = currentIndex();
    if (e.key === 'ArrowRight') clock = sceneStart((i + 1) % scenes.length);
    else if (e.key === 'ArrowLeft') clock = sceneStart((i - 1 + scenes.length) % scenes.length);
    else if (e.key === 'm' || e.key === 'M') toggleMute();
  });

  function frame(ts) {
    if (last === null) last = ts;
    const dt = frozen ? 0 : Math.min(0.1, (ts - last) / 1000); // clamp so a hidden tab doesn't skip scenes
    last = ts;

    if (!started) {
      waitClock += dt;
      engine.beginFrame();
      const fx = scenes[0].render(engine, Math.min(waitClock, CAKE_END - 0.1), waitClock) || {};
      engine.draw(waitClock, fx);
      requestAnimationFrame(frame);
      return;
    }
    clock += dt;

    // Play once; the last scene (the photo) then stays on screen forever.
    // While two scenes overlap, the older one is drawn first and the newer one on top.
    let layer = false;
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const t = clock - starts[i];
      const isLast = i === scenes.length - 1;
      if (t < 0 || (!isLast && t >= sc.duration)) continue;
      engine.beginFrame();
      const fx = sc.render(engine, t, i === 0 ? t + spinOffset : t) || {};
      fx.layer = layer;
      engine.draw(clock, fx);
      layer = true;
    }
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', () => engine.resize());

  // Hide cursor & sound button when idle
  let idleTimer = null;
  const wake = () => {
    stage.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stage.classList.add('idle'), 2500);
  };
  window.addEventListener('pointermove', wake);
  wake();

  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (_) {}
  }
  requestAnimationFrame(frame);
})();
