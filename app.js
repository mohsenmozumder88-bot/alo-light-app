(() => {
  'use strict';

  const STORAGE_KEY = 'alo_lamp_state_v1';

  const MOODS = {
    orange: { label: 'কমলা', rgb: '255, 102, 0', hex: '#ff6600', tintActive: 0 },
    amber:  { label: 'সোনালি', rgb: '255, 180, 48', hex: '#ffb430', tintActive: 0.92 },
    cyan:   { label: 'নীলচে', rgb: '40, 210, 255', hex: '#28d2ff', tintActive: 0.96 },
    rose:   { label: 'গোলাপি', rgb: '255, 92, 168', hex: '#ff5ca8', tintActive: 0.94 },
    green:  { label: 'সবুজ', rgb: '64, 224, 130', hex: '#40e082', tintActive: 0.92 }
  };

  const state = {
    isOn: true,
    brightness: 100,
    mood: 'orange',
    sound: true,
    activeTab: 'switch',
    autoRunning: false,
    autoSpeed: 950,
    autoSnap: false,
    timerEndsAt: null,
    wakeLockOn: false,
    pullHintSeen: false
  };

  // Load saved preferences
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (typeof saved.isOn === 'boolean') state.isOn = saved.isOn;
    if (typeof saved.brightness === 'number') state.brightness = Math.min(100, Math.max(10, saved.brightness));
    if (saved.mood && MOODS[saved.mood]) state.mood = saved.mood;
    if (typeof saved.sound === 'boolean') state.sound = saved.sound;
    if (typeof saved.autoSpeed === 'number') state.autoSpeed = saved.autoSpeed;
    if (typeof saved.autoSnap === 'boolean') state.autoSnap = saved.autoSnap;
    if (typeof saved.pullHintSeen === 'boolean') state.pullHintSeen = saved.pullHintSeen;
  } catch (_) {
    // Ignore storage issues in restricted contexts
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        isOn: state.isOn,
        brightness: state.brightness,
        mood: state.mood,
        sound: state.sound,
        autoSpeed: state.autoSpeed,
        autoSnap: state.autoSnap,
        pullHintSeen: state.pullHintSeen
      }));
    } catch (_) {
      // Ignore storage errors
    }
  }

  // DOM References
  const appShell = document.getElementById('appShell');
  const statusText = document.getElementById('statusText');
  const timerBadge = document.getElementById('timerBadge');
  const soundBtn = document.getElementById('soundBtn');
  const soundOnIcon = document.getElementById('soundOnIcon');
  const soundOffIcon = document.getElementById('soundOffIcon');
  const torchBtn = document.getElementById('torchBtn');
  const wakeBtn = document.getElementById('wakeBtn');
  const lampRig = document.getElementById('lampRig');
  const childLightFrame = document.getElementById('childLightFrame');
  const pullHint = document.getElementById('pullHint');
  const powerBtn = document.getElementById('powerBtn');
  const dimmerSlider = document.getElementById('dimmerSlider');
  const dimmerValue = document.getElementById('dimmerValue');
  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));
  const panels = {
    blink: document.getElementById('panelBlink'),
    color: document.getElementById('panelColor'),
    timer: document.getElementById('panelTimer')
  };
  const speedBtns = Array.from(document.querySelectorAll('.speed-btn'));
  const autoToggleBtn = document.getElementById('autoToggleBtn');
  const autoSnapBtn = document.getElementById('autoSnapBtn');
  const swatchBtns = Array.from(document.querySelectorAll('.swatch-btn'));
  const timerBtns = Array.from(document.querySelectorAll('.timer-btn'));
  const torchOverlay = document.getElementById('torchOverlay');
  const torchClose = document.getElementById('torchClose');
  const torchDimmer = document.getElementById('torchDimmer');
  const installBanner = document.getElementById('installBanner');

  let audioCtx = null;
  let blinkTimerId = null;
  let sleepTickId = null;
  let wakeLockSentinel = null;
  let deferredInstallPrompt = null;

  // Web Audio crisp mechanical switch click
  function playClick(turningOn, soft = false) {
    if (!state.sound) return;
    try {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(turningOn ? 640 : 390, now);
      osc.frequency.exponentialRampToValueAtTime(turningOn ? 185 : 115, now + 0.036);
      gain.gain.setValueAtTime(soft ? 0.035 : 0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.044);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch (_) {
      // Ignore audio errors
    }
  }

  function haptic(ms = 20) {
    try {
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch (_) {
      // Unsupported
    }
  }

  // Apply current mood tint variables
  function applyMood() {
    const mood = MOODS[state.mood] || MOODS.orange;
    appShell.style.setProperty('--accent-rgb', mood.rgb);
    appShell.style.setProperty('--accent', mood.hex);
    appShell.style.setProperty('--lamp-tint', mood.hex);
    appShell.style.setProperty('--tint-active', String(mood.tintActive));
    swatchBtns.forEach((btn) => {
      const active = btn.dataset.mood === state.mood;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function applyLampVisual(options = {}) {
    const { flicker = false } = options;
    const opacityVal = state.brightness / 100;
    appShell.style.setProperty('--lamp-opacity', String(opacityVal));
    dimmerSlider.style.setProperty('--slider-pct', `${state.brightness}%`);
    dimmerSlider.value = String(state.brightness);
    dimmerValue.textContent = `${state.brightness}%`;

    appShell.classList.toggle('is-on', state.isOn);
    powerBtn.setAttribute('aria-pressed', String(state.isOn));
    powerBtn.setAttribute('aria-label', state.isOn ? 'লাইট বন্ধ করুন' : 'লাইট চালু করুন');
    lampRig.setAttribute('aria-checked', String(state.isOn));
    statusText.textContent = state.isOn ? 'চালু' : 'বন্ধ';

    childLightFrame.classList.toggle('is-snap', state.autoRunning && state.autoSnap);
    childLightFrame.classList.remove('is-flicker');
    if (state.isOn && flicker && !state.autoSnap) {
      void childLightFrame.offsetWidth;
      childLightFrame.classList.add('is-flicker');
    }
  }

  function updateSoundUI() {
    soundBtn.classList.toggle('is-active', state.sound);
    soundBtn.setAttribute('aria-pressed', String(state.sound));
    soundOnIcon.style.display = state.sound ? 'block' : 'none';
    soundOffIcon.style.display = state.sound ? 'none' : 'block';
  }

  function updateTabsUI() {
    tabBtns.forEach((btn) => {
      const active = btn.dataset.tab === state.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    Object.entries(panels).forEach(([key, el]) => {
      el.classList.toggle('is-open', key === state.activeTab);
    });
    appShell.classList.toggle('has-panel', state.activeTab !== 'switch');
    pullHint.classList.toggle('is-hidden', state.pullHintSeen || state.activeTab !== 'switch');
  }

  function updateBlinkUI() {
    autoToggleBtn.classList.toggle('is-active', state.autoRunning);
    autoToggleBtn.textContent = state.autoRunning ? 'চালু আছে' : 'শুরু করুন';
    autoToggleBtn.setAttribute('aria-pressed', String(state.autoRunning));
    autoSnapBtn.classList.toggle('is-active', state.autoSnap);
    autoSnapBtn.setAttribute('aria-pressed', String(state.autoSnap));
    speedBtns.forEach((btn) => {
      const active = Number(btn.dataset.ms) === state.autoSpeed;
      btn.classList.toggle('is-active', active);
    });
  }

  function stopBlink() {
    if (blinkTimerId) {
      clearInterval(blinkTimerId);
      blinkTimerId = null;
    }
    state.autoRunning = false;
    updateBlinkUI();
  }

  function startBlink() {
    stopBlink();
    state.autoRunning = true;
    updateBlinkUI();
    blinkTimerId = setInterval(() => {
      state.isOn = !state.isOn;
      applyLampVisual({ flicker: state.autoSpeed >= 900 && !state.autoSnap });
    }, state.autoSpeed);
  }

  function togglePower(fromUser = true) {
    if (fromUser && state.autoRunning) stopBlink();
    state.isOn = !state.isOn;
    if (fromUser) {
      playClick(state.isOn);
      haptic(state.isOn ? 22 : 14);
      state.pullHintSeen = true;
      pullHint.classList.add('is-hidden');
    }
    applyLampVisual({ flicker: state.isOn && fromUser });
    persist();
  }

  // Sleep Timer logic
  function clearSleepTimer() {
    state.timerEndsAt = null;
    if (sleepTickId) {
      clearInterval(sleepTickId);
      sleepTickId = null;
    }
    timerBadge.classList.remove('is-active');
    timerBtns.forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.sec) === 0);
    });
  }

  function setSleepTimer(seconds) {
    clearSleepTimer();
    if (!seconds || seconds <= 0) return;

    if (!state.isOn) {
      state.isOn = true;
      applyLampVisual({ flicker: true });
    }
    state.timerEndsAt = Date.now() + seconds * 1000;
    timerBtns.forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.sec) === seconds);
    });
    tickSleepTimer();
    sleepTickId = setInterval(tickSleepTimer, 500);
  }

  function tickSleepTimer() {
    if (!state.timerEndsAt) return;
    const remaining = Math.ceil((state.timerEndsAt - Date.now()) / 1000);
    if (remaining <= 0) {
      stopBlink();
      clearSleepTimer();
      state.isOn = false;
      playClick(false, true);
      applyLampVisual({ flicker: false });
      persist();
      return;
    }
    const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
    const ss = String(remaining % 60).padStart(2, '0');
    timerBadge.textContent = `${mm}:${ss}`;
    timerBadge.classList.add('is-active');
  }

  // Screen Wake Lock toggle (keeps phone display awake as a bedside lamp)
  async function toggleWakeLock() {
    if (!('wakeLock' in navigator)) {
      wakeBtn.title = 'এই ব্রাউজারে Wake Lock সমর্থিত নয়';
      return;
    }
    try {
      if (state.wakeLockOn && wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
        state.wakeLockOn = false;
      } else {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        state.wakeLockOn = true;
        wakeLockSentinel.addEventListener('release', () => {
          state.wakeLockOn = false;
          wakeBtn.classList.remove('is-active');
          wakeBtn.setAttribute('aria-pressed', 'false');
        });
      }
    } catch (_) {
      state.wakeLockOn = false;
    }
    wakeBtn.classList.toggle('is-active', state.wakeLockOn);
    wakeBtn.setAttribute('aria-pressed', String(state.wakeLockOn));
  }

  // ---------- Interactive Pull-Down & Tap Physics on the Bulb ----------
  let dragging = false;
  let startY = 0;
  let currentPull = 0;
  let triggeredDuringDrag = false;
  const PULL_THRESHOLD = 32;
  const MAX_PULL = 64;

  lampRig.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    dragging = true;
    startY = e.clientY;
    currentPull = 0;
    triggeredDuringDrag = false;
    lampRig.classList.add('is-dragging');
    try { lampRig.setPointerCapture(e.pointerId); } catch (_) {}
  });

  lampRig.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rawDy = e.clientY - startY;
    // Rubber-band resistance downward
    if (rawDy > 0) {
      currentPull = MAX_PULL * (1 - Math.exp(-rawDy / 72));
      lampRig.style.transform = `translateY(${currentPull.toFixed(1)}px)`;
      if (currentPull >= PULL_THRESHOLD && !triggeredDuringDrag) {
        triggeredDuringDrag = true;
        togglePower(true);
      }
    } else {
      currentPull = 0;
      lampRig.style.transform = 'translateY(0px)';
    }
  });

  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    lampRig.classList.remove('is-dragging');
    lampRig.style.transform = 'translateY(0px)';
    try { lampRig.releasePointerCapture(e.pointerId); } catch (_) {}

    // If user simply tapped (minimal drag), toggle power cleanly
    if (!triggeredDuringDrag && currentPull < 10) {
      togglePower(true);
    }
  }

  lampRig.addEventListener('pointerup', endDrag);
  lampRig.addEventListener('pointercancel', endDrag);

  lampRig.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      togglePower(true);
    }
  });

  // ---------- UI Button Listeners ----------
  powerBtn.addEventListener('click', () => togglePower(true));

  soundBtn.addEventListener('click', () => {
    state.sound = !state.sound;
    updateSoundUI();
    if (state.sound) playClick(true, true);
    persist();
  });

  wakeBtn.addEventListener('click', toggleWakeLock);

  torchBtn.addEventListener('click', () => {
    haptic(15);
    torchOverlay.classList.add('is-open');
    torchOverlay.setAttribute('aria-hidden', 'false');
    updateTorchTone();
  });

  function updateTorchTone() {
    const val = Number(torchDimmer.value);
    const alpha = val / 100;
    torchOverlay.style.background = `rgba(255, 246, 224, ${Math.max(0.28, alpha)})`;
    torchDimmer.style.setProperty('--slider-pct', `${val}%`);
  }

  torchDimmer.addEventListener('input', updateTorchTone);
  torchClose.addEventListener('click', () => {
    torchOverlay.classList.remove('is-open');
    torchOverlay.setAttribute('aria-hidden', 'true');
  });

  dimmerSlider.addEventListener('input', (e) => {
    state.brightness = Number(e.target.value);
    if (!state.isOn && state.brightness > 15) {
      state.isOn = true;
    }
    applyLampVisual({ flicker: false });
    persist();
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.tab;
      state.activeTab = nextTab;
      updateTabsUI();
      haptic(8);
    });
  });

  autoToggleBtn.addEventListener('click', () => {
    if (state.autoRunning) stopBlink();
    else startBlink();
    playClick(state.autoRunning, true);
    haptic(12);
  });

  autoSnapBtn.addEventListener('click', () => {
    state.autoSnap = !state.autoSnap;
    updateBlinkUI();
    persist();
  });

  speedBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.autoSpeed = Number(btn.dataset.ms);
      updateBlinkUI();
      startBlink();
      persist();
    });
  });

  swatchBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mood = btn.dataset.mood;
      if (!state.isOn) state.isOn = true;
      applyMood();
      applyLampVisual({ flicker: false });
      haptic(10);
      persist();
    });
  });

  timerBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = Number(btn.dataset.sec);
      setSleepTimer(sec);
      haptic(10);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && torchOverlay.classList.contains('is-open')) {
      torchOverlay.classList.remove('is-open');
      torchOverlay.setAttribute('aria-hidden', 'true');
      return;
    }
    if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      togglePower(true);
    }
  });

  // PWA Service Worker & Install prompt (only when served over http/https)
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBanner.classList.add('is-visible');
  });

  installBanner.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBanner.classList.remove('is-visible');
  });

  // Hide pull hint once already used
  if (state.pullHintSeen) pullHint.classList.add('is-hidden');

  // Re-acquire wake lock if returning to tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.wakeLockOn && 'wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then((s) => {
        wakeLockSentinel = s;
      }).catch(() => {});
    }
  });

  // Initial render
  applyMood();
  updateSoundUI();
  updateTabsUI();
  updateBlinkUI();
  applyLampVisual({ flicker: false });
})();
