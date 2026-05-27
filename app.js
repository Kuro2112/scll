(() => {
  "use strict";

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const mainPage = document.getElementById("mainPage");
  const gamePage = document.getElementById("gamePage");
  const playButton = document.getElementById("playButton");
  const reviewButton = document.getElementById("reviewButton");
  const reviewPanel = document.getElementById("reviewPanel");
  const clearHistoryButton = document.getElementById("clearHistoryButton");
  const historySummary = document.getElementById("historySummary");
  const historyList = document.getElementById("historyList");
  const backButton = document.getElementById("backButton");
  const speechStatusBadge = document.getElementById("speechStatusBadge");
  const serverStatusBadge = document.getElementById("serverStatusBadge");

  const livesValue = document.getElementById("livesValue");
  const scoreValue = document.getElementById("scoreValue");
  const dinosValue = document.getElementById("dinosValue");
  const waveValue = document.getElementById("waveValue");
  const scopeValue = document.getElementById("scopeValue");
  const resultToast = document.getElementById("resultToast");
  const biteOverlay = document.getElementById("biteOverlay");

  const challengeModal = document.getElementById("challengeModal");
  const targetWordEl = document.getElementById("targetWord");
  const speechSupportNote = document.getElementById("speechSupportNote");
  const sampleButton = document.getElementById("sampleButton");
  const recordButton = document.getElementById("recordButton");
  const doneButton = document.getElementById("doneButton");
  const heardValue = document.getElementById("heardValue");
  const pronunciationScore = document.getElementById("pronunciationScore");
  const scoreMeterFill = document.getElementById("scoreMeterFill");
  const speechDebugList = document.getElementById("speechDebugList");

  const gameOverPanel = document.getElementById("gameOverPanel");
  const gameOverStats = document.getElementById("gameOverStats");
  const restartButton = document.getElementById("restartButton");
  const gameOverMainButton = document.getElementById("gameOverMainButton");

  const appVersion = "2026.05.27.2";
  const storageKey = "dino-pronunciation-history-v1";
  const defaultWords = [
    "water",
    "thirty",
    "ranch",
    "weather",
    "burger",
    "railroad",
    "desert",
    "thunder",
    "mirror",
    "quarter",
    "really",
    "better",
    "dinosaur",
    "forest",
    "camera",
    "yellow"
  ];
  let words = [...defaultWords];

  const state = {
    screen: "main",
    running: false,
    lastTime: 0,
    width: 1,
    height: 1,
    dpr: 1,
    aiming: false,
    pointer: { x: 0, y: 0, active: false },
    muzzleFlash: 0,
    shotPulse: 0,
    scopePulse: 0,
    hitEffects: [],
    lives: 5,
    score: 0,
    wave: 1,
    dinos: [],
    challenge: null,
    speech: {
      recognition: null,
      supported: false,
      recording: false,
      transcript: "",
      confidence: 0,
      alternatives: [],
      checkAfterStop: false,
      noSpeechTimer: null,
      debug: [],
      lastError: "",
      audioStarted: false,
      soundStarted: false,
      speechStarted: false,
      resultReceived: false
    },
    backend: {
      available: false,
      probed: false,
      configLoaded: false,
      attemptSyncs: 0,
      lastError: ""
    },
    history: loadHistory()
  };

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  state.speech.supported = Boolean(SpeechRecognition);

  const isLocalHttp =
    location.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

  function speechCanRun() {
    return state.speech.supported && (window.isSecureContext || isLocalHttp);
  }

  function setStatusBadge(element, text, tone) {
    if (!element) return;
    element.textContent = text;
    element.className = `status-badge ${tone || ""}`.trim();
  }

  function updateSpeechStatusBadge() {
    if (!state.speech.supported) {
      setStatusBadge(speechStatusBadge, "Speech: unsupported", "fail");
      return;
    }
    if (!speechCanRun()) {
      setStatusBadge(speechStatusBadge, "Speech: needs HTTPS/local", "warn");
      return;
    }
    setStatusBadge(speechStatusBadge, "Speech: en-US ready", "pass");
  }

  async function updateRuntimeStatus() {
    updateSpeechStatusBadge();
    setStatusBadge(serverStatusBadge, "Server: static mode", "warn");
    state.backend.available = false;
    state.backend.probed = false;
    state.backend.lastError = "";

    try {
      const health = await fetch(`api/health?ts=${Date.now()}`, { cache: "no-store" });
      if (!health.ok) throw new Error(`health ${health.status}`);
      const data = await health.json();
      if (!data.ok) throw new Error("health not ok");
      state.backend.available = true;
      state.backend.probed = true;
      setStatusBadge(serverStatusBadge, "Server: local API", "pass");
      await loadBackendConfig();
    } catch (error) {
      state.backend.lastError = error.message || "static";
      state.backend.configLoaded = false;
      state.backend.probed = true;
      words = [...defaultWords];
      setStatusBadge(serverStatusBadge, "Server: static mode", "warn");
    }
  }

  async function loadBackendConfig() {
    try {
      const response = await fetch(`api/config?ts=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`config ${response.status}`);
      const data = await response.json();
      const remoteWords = Array.isArray(data.words)
        ? data.words.map((word) => String(word).trim()).filter(Boolean)
        : [];
      if (remoteWords.length) {
        words = [...new Set(remoteWords)];
        state.backend.configLoaded = true;
        setStatusBadge(serverStatusBadge, `Server: API ${words.length} words`, "pass");
      }
    } catch (error) {
      state.backend.lastError = error.message || "config failed";
      state.backend.configLoaded = false;
      words = [...defaultWords];
      setStatusBadge(serverStatusBadge, "Server: API no config", "warn");
    }
  }

  function speechStatusMessage() {
    if (!state.speech.supported) {
      return "SpeechRecognition is unavailable. Use Chrome or Edge on localhost and allow microphone access.";
    }
    if (!speechCanRun()) {
      return "SpeechRecognition needs HTTPS or localhost. Run the game from a local server, then allow microphone access.";
    }
    return "Chrome/Edge SpeechRecognition is set to en-US. Allow microphone access, speak once, wait for the word to appear, then press Done.";
  }

  function resetSpeechDiagnostics() {
    state.speech.debug = [];
    state.speech.lastError = "";
    state.speech.audioStarted = false;
    state.speech.soundStarted = false;
    state.speech.speechStarted = false;
    state.speech.resultReceived = false;
    renderSpeechDebug();
  }

  function logSpeech(message) {
    const time = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    state.speech.debug.push(`${time} ${message}`);
    state.speech.debug = state.speech.debug.slice(-12);
    renderSpeechDebug();
    console.debug(`[speech] ${message}`);
  }

  function renderSpeechDebug() {
    if (!speechDebugList) return;
    if (!state.speech.debug.length) {
      speechDebugList.innerHTML = "<li>Waiting for recording events.</li>";
      return;
    }
    speechDebugList.innerHTML = state.speech.debug
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
  }

  function setScoreMeter(score, passed = false) {
    if (!scoreMeterFill) return;
    const value = Math.max(0, Math.min(100, Number(score) || 0));
    scoreMeterFill.style.width = `${value}%`;
    scoreMeterFill.className = passed ? "pass" : value > 0 ? "fail" : "";
  }

  function readMicPermission() {
    if (!navigator.permissions?.query) {
      logSpeech("permissions API unavailable");
      return "unknown";
    }
    navigator.permissions.query({ name: "microphone" })
      .then((status) => {
      logSpeech(`microphone permission: ${status.state}`);
      status.onchange = () => logSpeech(`microphone permission changed: ${status.state}`);
      })
      .catch((error) => {
        logSpeech(`microphone permission query failed: ${error.name || "unknown"}`);
      });
    return "pending";
  }

  function noSpeechReason() {
    if (state.speech.lastError) {
      if (state.speech.lastError === "not-allowed" || state.speech.lastError === "NotAllowedError") {
        return "Microphone permission is blocked. Allow microphone access in the browser address bar, then try again.";
      }
      if (state.speech.lastError === "no-speech") {
        return "Chrome opened the microphone but did not detect speech. Move closer to the mic and speak after the Recording state appears.";
      }
      if (state.speech.lastError === "audio-capture" || state.speech.lastError === "NotFoundError") {
        return "The browser could not access an input microphone. Check the selected Windows input device.";
      }
      if (state.speech.lastError === "network") {
        return "Chrome SpeechRecognition could not reach its speech service. Check browser network access, then try again.";
      }
      return `SpeechRecognition stopped with ${state.speech.lastError}. Check the mic debug log and try again.`;
    }
    if (!state.speech.audioStarted) {
      return "SpeechRecognition ended before microphone audio started. This usually means mic permission or the browser speech service did not start.";
    }
    if (!state.speech.soundStarted) {
      return "Microphone opened, but Chrome did not detect sound. Check the Windows input level and speak louder.";
    }
    if (!state.speech.speechStarted) {
      return "Sound was detected, but Chrome did not classify it as en-US speech. Speak one target word clearly, not too early.";
    }
    return "Speech was detected, but Chrome returned no final transcript. Press Start recording and try once more.";
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    localStorage.setItem(storageKey, JSON.stringify(state.history.slice(-80)));
  }

  function randomWord() {
    return words[Math.floor(Math.random() * words.length)];
  }

  function resizeCanvas() {
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    const width = Math.max(320, window.innerWidth);
    const height = Math.max(420, window.innerHeight);
    state.width = width;
    state.height = height;
    state.dpr = dpr;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  function showScreen(name) {
    state.screen = name;
    mainPage.hidden = name !== "main";
    gamePage.hidden = name !== "game";
    if (name === "main") {
      state.running = false;
      stopRecognition();
      renderHistory();
      updateRuntimeStatus();
    } else {
      startGame();
    }
  }

  function startGame() {
    resizeCanvas();
    state.running = true;
    state.lastTime = performance.now();
    state.lives = 5;
    state.score = 0;
    state.wave = 1;
    state.aiming = false;
    state.pointer = { x: state.width / 2, y: state.height / 2, active: false };
    state.muzzleFlash = 0;
    state.shotPulse = 0;
    state.scopePulse = 0;
    state.hitEffects = [];
    state.challenge = null;
    gameOverPanel.hidden = true;
    challengeModal.hidden = true;
    spawnWave();
    updateHud();
    requestAnimationFrame(loop);
  }

  function spawnWave() {
    const count = Math.min(6 + state.wave, 11);
    const palette = ["#5fb241", "#9d7a3a", "#3d9aa0", "#b76c42", "#6d8f32"];
    state.dinos = Array.from({ length: count }, (_, index) => ({
      id: `${Date.now()}-${index}`,
      x: index === 0 ? 0 : -420 + Math.random() * 840,
      z: index === 0 ? 500 : 230 + Math.random() * 700,
      dir: Math.random() > 0.5 ? 1 : -1,
      speed: 28 + Math.random() * 42 + state.wave * 2,
      bob: Math.random() * Math.PI * 2,
      color: palette[index % palette.length],
      variant: index % 3,
      alive: true,
      dissolving: false,
      dissolve: 0,
      word: randomWord(),
      rect: null
    }));
    updateHud();
  }

  function loop(now) {
    if (!state.running || state.screen !== "game") return;
    const dt = Math.min(0.04, (now - state.lastTime) / 1000 || 0.016);
    state.lastTime = now;
    updateEffects(dt);
    if (!state.challenge && gameOverPanel.hidden) {
      updateGame(dt);
    }
    renderGame(now);
    requestAnimationFrame(loop);
  }

  function updateGame(dt) {
    let aliveCount = 0;
    for (const dino of state.dinos) {
      if (!dino.alive && !dino.dissolving) continue;
      if (dino.dissolving) {
        dino.dissolve += dt * 1.4;
        if (dino.dissolve >= 1) {
          dino.alive = false;
          dino.dissolving = false;
        }
        continue;
      }
      aliveCount += 1;
      dino.x += dino.dir * dino.speed * dt;
      dino.bob += dt * 5;
      const bound = 500 + Math.sin(dino.z * 0.01) * 80;
      if (dino.x > bound) {
        dino.x = bound;
        dino.dir = -1;
      } else if (dino.x < -bound) {
        dino.x = -bound;
        dino.dir = 1;
      }
    }

    if (aliveCount === 0 && state.dinos.every((dino) => !dino.dissolving)) {
      state.wave += 1;
      showToast(`Wave ${state.wave}`);
      spawnWave();
    }
    updateHud();
  }

  function updateEffects(dt) {
    state.muzzleFlash = Math.max(0, state.muzzleFlash - dt * 7);
    state.shotPulse = Math.max(0, state.shotPulse - dt * 6);
    state.scopePulse = Math.max(0, state.scopePulse - dt * 4);
    state.hitEffects = state.hitEffects
      .map((effect) => ({ ...effect, age: effect.age + dt }))
      .filter((effect) => effect.age < effect.life);
  }

  function updateHud() {
    livesValue.textContent = String(state.lives);
    scoreValue.textContent = String(state.score);
    dinosValue.textContent = String(state.dinos.filter((dino) => dino.alive || dino.dissolving).length);
    waveValue.textContent = String(state.wave);
    scopeValue.textContent = state.aiming ? "ON" : "OFF";
  }

  function renderGame(now) {
    ctx.clearRect(0, 0, state.width, state.height);
    drawBackground(now);
    drawDinos(now);
    drawShotEffects(now);
    if (state.aiming) {
      drawScopeAndCrosshair();
    } else {
      drawWeapon(now);
      drawScopeAndCrosshair();
    }
  }

  function drawBackground(now) {
    const w = state.width;
    const h = state.height;
    const horizon = h * 0.43;

    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#77dcf0");
    sky.addColorStop(1, "#d9f7ef");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon);

    ctx.fillStyle = "rgba(255,255,255,0.18)";
    for (let i = 0; i < 10; i += 1) {
      const y = Math.floor(22 + i * 18);
      ctx.fillRect((i % 2) * 18, y, w - (i % 3) * 36, 2);
    }

    ctx.fillStyle = "#ffe077";
    const sunX = Math.floor(w * 0.82);
    const sunY = Math.floor(h * 0.13);
    ctx.fillRect(sunX - 34, sunY - 34, 68, 68);
    ctx.fillStyle = "#fff3a1";
    ctx.fillRect(sunX - 18, sunY - 28, 22, 8);
    ctx.fillRect(sunX - 28, sunY - 8, 12, 10);

    drawPixelCloud(w * 0.15 + Math.sin(now * 0.0004) * 12, h * 0.16, 3);
    drawPixelCloud(w * 0.47 - Math.sin(now * 0.00035) * 16, h * 0.22, 2);
    drawPixelCloud(w * 0.68 + Math.sin(now * 0.0003) * 10, h * 0.12, 2);

    ctx.fillStyle = "#7b9f76";
    drawMountain(0, horizon, w * 0.26, h * 0.18, w * 0.54);
    ctx.fillStyle = "#5f8c6d";
    drawMountain(w * 0.36, horizon, w * 0.18, h * 0.16, w * 0.72);
    ctx.fillStyle = "#4d765e";
    drawMountain(w * 0.62, horizon, w * 0.14, h * 0.12, w * 0.45);

    ctx.fillStyle = "rgba(255,255,218,0.18)";
    for (let i = 0; i < 18; i += 1) {
      const x = (i * 91) % w;
      ctx.fillRect(x, horizon - 26 - (i % 4) * 11, 42, 4);
    }

    const grass = ctx.createLinearGradient(0, horizon, 0, h);
    grass.addColorStop(0, "#83c44a");
    grass.addColorStop(1, "#2f7432");
    ctx.fillStyle = grass;
    ctx.fillRect(0, horizon, w, h - horizon);

    drawDistantFence(w, horizon);
    drawRangeProps(w, h, horizon, now);

    for (let i = 0; i < 18; i += 1) {
      const x = ((i * 137 + now * 0.004) % (w + 140)) - 70;
      drawPixelTree(x, horizon - 42 + (i % 3) * 12, 2 + (i % 3));
    }

    ctx.fillStyle = "rgba(35, 82, 35, 0.26)";
    for (let i = 0; i < 26; i += 1) {
      const y = horizon + ((i + 1) / 27) ** 1.8 * (h - horizon);
      ctx.fillRect(0, Math.floor(y), w, Math.max(1, Math.floor(i / 5)));
    }

    ctx.strokeStyle = "rgba(255,255,210,0.35)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 9; i += 1) {
      const offset = ((now * 0.014 + i * 120) % (w + 200)) - 100;
      const baseY = horizon + h * 0.1 + i * 19;
      ctx.beginPath();
      ctx.moveTo(offset, baseY);
      ctx.lineTo(offset + 38, baseY - 10);
      ctx.moveTo(offset + 52, baseY + 6);
      ctx.lineTo(offset + 86, baseY - 3);
      ctx.stroke();
    }

    drawGroundMosaic(w, h, horizon);

    for (let i = 0; i < 34; i += 1) {
      const x = (i * 83 + Math.floor(now * 0.008)) % (w + 70) - 35;
      const y = horizon + 28 + ((i * 67) % Math.max(80, Math.floor(h - horizon - 64)));
      const unit = 2 + (i % 3);
      drawPixelBush(x, y, unit, i);
    }

    ctx.save();
    ctx.strokeStyle = "rgba(17, 63, 28, 0.6)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 95; i += 1) {
      const x = (i * 53 + Math.sin(i) * 17) % w;
      const y = horizon + 45 + ((i * 79) % Math.floor(h - horizon - 40));
      const blade = 4 + (i % 5);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + ((i % 2) ? 3 : -3), y - blade);
      ctx.stroke();
      if (i % 9 === 0) {
        ctx.fillStyle = "rgba(40, 42, 30, 0.28)";
        ctx.fillRect(x + 8, y + 2, 10 + (i % 3) * 3, 3);
      }
    }
    ctx.restore();

    drawForegroundGrass(w, h, now);
  }

  function drawPixelCloud(x, y, unit) {
    const px = (rx, ry, rw, rh, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(Math.round(x + rx * unit), Math.round(y + ry * unit), rw * unit, rh * unit);
    };
    px(0, 5, 28, 7, "rgba(255,255,246,0.94)");
    px(7, 1, 10, 6, "rgba(255,255,246,0.94)");
    px(16, 0, 14, 8, "rgba(255,255,246,0.94)");
    px(30, 4, 12, 6, "rgba(255,255,246,0.88)");
    px(5, 11, 28, 2, "rgba(214,238,225,0.55)");
  }

  function drawMountain(x, horizon, peakOffset, peakHeight, width) {
    ctx.beginPath();
    ctx.moveTo(x, horizon);
    ctx.lineTo(x + peakOffset, horizon - peakHeight);
    ctx.lineTo(x + width, horizon);
    ctx.closePath();
    ctx.fill();
  }

  function drawPixelTree(x, y, unit) {
    const px = (rx, ry, rw, rh, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(Math.round(x + rx * unit), Math.round(y + ry * unit), rw * unit, rh * unit);
    };
    px(-2, 9, 4, 14, "#243b22");
    px(-3, 8, 6, 4, "#4f2f1f");
    px(-8, -14, 16, 10, "#31502e");
    px(-12, -5, 24, 10, "#2d6b35");
    px(-9, 5, 18, 9, "#244c28");
    px(-7, -12, 5, 4, "rgba(255, 248, 199, 0.18)");
    px(2, -2, 7, 3, "#3d803d");
  }

  function drawPixelBush(x, y, unit, seed) {
    const px = (rx, ry, rw, rh, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(Math.round(x + rx * unit), Math.round(y + ry * unit), rw * unit, rh * unit);
    };
    px(-5, -2, 12, 4, "rgba(26, 82, 31, 0.72)");
    px(-3, -5, 7, 4, "rgba(47, 117, 43, 0.78)");
    px(3, -4, 6, 3, "rgba(76, 144, 56, 0.72)");
    if (seed % 5 === 0) {
      px(1, -6, 1, 1, "#f7d35d");
      px(5, -5, 1, 1, "#e86d5a");
    }
  }

  function drawDistantFence(w, horizon) {
    const y = Math.floor(horizon + 18);
    ctx.fillStyle = "rgba(55, 80, 49, 0.72)";
    ctx.fillRect(0, y, w, 4);
    ctx.fillRect(0, y + 17, w, 4);
    for (let i = -1; i < w / 86 + 2; i += 1) {
      const x = Math.floor(i * 86 + 22);
      ctx.fillStyle = "#2c4629";
      ctx.fillRect(x, y - 12, 8, 42);
      ctx.fillStyle = "#5b7a48";
      ctx.fillRect(x + 2, y - 10, 3, 34);
    }
  }

  function drawRangeProps(w, h, horizon, now) {
    const signX = Math.floor(w * 0.08);
    const signY = Math.floor(horizon + 46);
    ctx.fillStyle = "#2b2118";
    ctx.fillRect(signX, signY, 8, 42);
    ctx.fillRect(signX + 98, signY, 8, 42);
    ctx.fillStyle = "#6c4b2f";
    ctx.fillRect(signX + 4, signY - 22, 104, 30);
    ctx.fillStyle = "#cfa86b";
    ctx.fillRect(signX + 12, signY - 16, 35, 5);
    ctx.fillRect(signX + 58, signY - 16, 37, 5);
    ctx.fillStyle = "#1a2417";
    ctx.fillRect(signX + 18, signY - 4, 70, 4);

    const flagBase = Math.floor(w * 0.92);
    ctx.fillStyle = "#243b22";
    ctx.fillRect(flagBase, horizon + 28, 5, 58);
    ctx.fillStyle = Math.sin(now * 0.006) > 0 ? "#e56e58" : "#f4d34c";
    ctx.fillRect(flagBase + 5, horizon + 29, 30, 12);
    ctx.fillStyle = "rgba(23, 32, 23, 0.3)";
    ctx.fillRect(flagBase + 7, horizon + 41, 22, 3);

    for (let i = 0; i < 4; i += 1) {
      const x = Math.floor(w * 0.18 + i * 56);
      const y = Math.floor(h - 128 + (i % 2) * 18);
      ctx.fillStyle = "#355c37";
      ctx.fillRect(x, y, 38, 20);
      ctx.fillStyle = "#213f27";
      ctx.fillRect(x + 4, y + 4, 30, 4);
      ctx.fillRect(x + 28, y + 9, 6, 8);
      ctx.fillStyle = "rgba(0,0,0,0.24)";
      ctx.fillRect(x - 3, y + 20, 44, 5);
    }
  }

  function drawGroundMosaic(w, h, horizon) {
    const fieldH = h - horizon;
    for (let i = 0; i < 42; i += 1) {
      const depth = (i % 7) / 7;
      const y = Math.floor(horizon + 34 + ((i * 53) % Math.max(80, fieldH - 90)));
      const x = Math.floor((i * 97 + (i % 3) * 29) % w);
      const unit = 2 + (i % 3);
      if (i % 4 === 0) {
        drawPixelStone(x, y, unit);
      } else if (i % 5 === 0) {
        drawPixelFlower(x, y, unit);
      } else {
        ctx.fillStyle = depth > 0.5 ? "rgba(31, 94, 36, 0.56)" : "rgba(87, 149, 55, 0.52)";
        ctx.fillRect(x, y, 14 + (i % 4) * 7, 3 + (i % 2) * 2);
      }
    }
  }

  function drawPixelStone(x, y, unit) {
    ctx.fillStyle = "rgba(29, 45, 35, 0.42)";
    ctx.fillRect(Math.round(x), Math.round(y + unit * 2), unit * 9, unit * 2);
    ctx.fillStyle = "#526452";
    ctx.fillRect(Math.round(x + unit), Math.round(y), unit * 7, unit * 3);
    ctx.fillStyle = "#77856e";
    ctx.fillRect(Math.round(x + unit * 2), Math.round(y), unit * 3, unit);
    ctx.fillStyle = "#35443a";
    ctx.fillRect(Math.round(x + unit * 5), Math.round(y + unit * 2), unit * 3, unit);
  }

  function drawPixelFlower(x, y, unit) {
    ctx.fillStyle = "#1f5a2c";
    ctx.fillRect(Math.round(x), Math.round(y), unit, unit * 5);
    ctx.fillStyle = "#f4d34c";
    ctx.fillRect(Math.round(x - unit), Math.round(y - unit), unit, unit);
    ctx.fillRect(Math.round(x + unit), Math.round(y - unit), unit, unit);
    ctx.fillStyle = "#e56e58";
    ctx.fillRect(Math.round(x), Math.round(y - unit * 2), unit, unit);
  }

  function drawForegroundGrass(w, h, now) {
    const baseY = Math.floor(h - 58);
    for (let i = 0; i < 38; i += 1) {
      const x = Math.floor((i * 41 + now * 0.02) % (w + 80) - 40);
      const height = 12 + (i % 6) * 5;
      ctx.fillStyle = i % 3 === 0 ? "#1e5f2e" : "#2f7432";
      ctx.fillRect(x, baseY + (i % 4) * 10, 4, height);
      ctx.fillRect(x + 4, baseY + height - 2 + (i % 4) * 10, 10 + (i % 5) * 2, 4);
      if (i % 8 === 0) {
        drawPixelFlower(x + 18, baseY + (i % 4) * 10 + 8, 2);
      }
    }
  }

  function drawShotEffects(now) {
    for (const effect of state.hitEffects) {
      const t = Math.min(1, effect.age / effect.life);
      const alpha = 1 - t;
      if (effect.type === "trail") {
        ctx.save();
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = effect.hit ? "#fff8c7" : "#f2d46a";
        ctx.lineWidth = effect.hit ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(effect.fromX, effect.fromY);
        ctx.lineTo(effect.toX, effect.toY);
        ctx.stroke();
        ctx.fillStyle = `rgba(255, 248, 199, ${alpha})`;
        ctx.fillRect(Math.round(effect.toX - 3), Math.round(effect.toY - 3), 6, 6);
        ctx.restore();
      } else if (effect.type === "spark") {
        ctx.save();
        ctx.globalAlpha = alpha;
        const unit = effect.unit;
        for (let i = 0; i < 12; i += 1) {
          const angle = (i / 12) * Math.PI * 2;
          const dist = t * (18 + (i % 4) * 7);
          const x = Math.round(effect.x + Math.cos(angle) * dist);
          const y = Math.round(effect.y + Math.sin(angle) * dist);
          ctx.fillStyle = i % 3 === 0 ? "#fff8c7" : effect.color;
          ctx.fillRect(x, y, unit, unit);
        }
        ctx.restore();
      } else if (effect.type === "dust") {
        ctx.save();
        ctx.globalAlpha = alpha * 0.55;
        for (let i = 0; i < 10; i += 1) {
          const x = Math.round(effect.x + (i - 5) * 6 + Math.sin(now * 0.006 + i) * 4);
          const y = Math.round(effect.y + t * 18 + (i % 3) * 3);
          ctx.fillStyle = i % 2 ? "#6b7d48" : "#9cab66";
          ctx.fillRect(x, y, 7 + (i % 3) * 2, 3);
        }
        ctx.restore();
      }
    }
  }

  function projectDino(dino) {
    const h = state.height;
    const w = state.width;
    const zoom = state.aiming ? 2 : 1;
    const camera = Math.min(w, h) * 0.75 * zoom;
    const groundTop = h * 0.43;
    const depth = Math.max(120, dino.z);
    const screenX = w / 2 + (dino.x / depth) * camera;
    const screenY = groundTop + (1 - 110 / depth) * (h - groundTop) + Math.sin(dino.bob) * 4;
    const size = Math.max(26, Math.min(138, (15000 / depth) * zoom));
    return { x: screenX, y: screenY, size };
  }

  function drawDinos(now) {
    const dinos = [...state.dinos].sort((a, b) => b.z - a.z);
    for (const dino of dinos) {
      if (!dino.alive && !dino.dissolving) {
        dino.rect = null;
        continue;
      }
      const p = projectDino(dino);
      const alpha = dino.dissolving ? Math.max(0, 1 - dino.dissolve) : 1;
      const jitter = dino.dissolving ? Math.sin(now * 0.035 + dino.z) * 8 * dino.dissolve : 0;
      if (!dino.dissolving && p.size > 34) {
        drawDinoRunDust(p.x, p.y, p.size, dino.dir, dino.bob);
      }
      drawPixelDino(p.x + jitter, p.y, p.size, dino.dir, dino.color, alpha, dino.bob, dino.variant);
      if (dino.dissolving) {
        drawDissolvePixels(p.x, p.y, p.size, dino.color, dino.dissolve, now);
      }
      dino.rect = {
        x: p.x - p.size * 0.88,
        y: p.y - p.size * 0.78,
        w: p.size * 1.76,
        h: p.size * 0.96
      };
    }
  }

  function drawDinoRunDust(x, y, size, dir, phase) {
    const unit = Math.max(2, Math.floor(size / 28));
    const frame = Math.floor(phase * 2) % 4;
    ctx.save();
    ctx.globalAlpha = 0.26;
    ctx.fillStyle = "#5d7642";
    for (let i = 0; i < 4; i += 1) {
      const dx = -dir * (size * 0.32 + i * unit * 5 + frame * unit);
      const dy = unit * (4 + (i % 2) * 2);
      ctx.fillRect(Math.round(x + dx), Math.round(y + dy), unit * (3 + i), unit);
    }
    ctx.restore();
  }

  function drawPixelDino(x, y, size, dir, color, alpha, phase, variant) {
    const unit = Math.max(2, Math.floor(size / 20));
    const dark = shade(color, -38);
    const darker = shade(color, -60);
    const light = shade(color, 34);
    const belly = shade(color, 58);
    const outline = "#11160f";
    const eye = "#111710";
    const tooth = "#fff6d4";
    const stripe = "#dcd56b";
    const frame = Math.floor(phase * 1.7) % 2;
    const frontKnee = frame ? 3 : 0;
    const backKnee = frame ? 0 : 3;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(Math.round(x), Math.round(y));
    ctx.scale(dir < 0 ? -unit : unit, unit);

    const px = (rx, ry, rw, rh, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(rx, ry, rw, rh);
    };

    px(-18, -5, 11, 5, outline);
    px(-20, -4, 6, 3, outline);
    px(-17, -6, 8, 3, dark);
    px(-16, -4, 9, 3, color);
    px(-22, -3, 5, 2, darker);

    px(-9, -11, 17, 10, outline);
    px(-8, -12, 12, 2, outline);
    px(-8, -10, 16, 8, color);
    px(-6, -11, 9, 2, light);
    px(-5, -6, 10, 2, belly);
    px(-7, -2, 11, 2, dark);
    px(-3, -8, 2, 5, shade(color, -18));
    px(2, -8, 2, 5, shade(color, -18));

    px(3, -14, 8, 11, outline);
    px(8, -16, 10, 8, outline);
    px(4, -13, 8, 9, color);
    px(9, -15, 10, 7, color);
    px(13, -14, 4, 2, light);
    px(12, -12, 1, 1, eye);
    px(16, -12, 2, 1, outline);
    px(15, -9, 2, 1, tooth);
    px(12, -9, 2, 1, tooth);
    px(14, -7, 3, 1, outline);
    px(8, -8, 2, 4, dark);
    px(11, -6, 5, 1, belly);

    if (variant === 1) {
      px(-9, -13, 3, 3, "#efe26a");
      px(-4, -15, 3, 3, "#efe26a");
      px(2, -14, 3, 3, "#efe26a");
      px(9, -18, 3, 3, "#efe26a");
      px(6, -16, 2, 2, "#f2f0a0");
    } else if (variant === 2) {
      px(6, -17, 10, 3, outline);
      px(7, -16, 8, 2, shade(color, 18));
      px(14, -15, 3, 6, shade(color, -22));
      px(-7, -12, 2, 2, stripe);
      px(-1, -13, 2, 2, stripe);
      px(4, -14, 2, 2, stripe);
    } else {
      px(-8, -13, 2, 2, stripe);
      px(-4, -14, 2, 2, stripe);
      px(0, -13, 2, 2, stripe);
      px(5, -15, 2, 2, stripe);
      px(10, -17, 2, 2, stripe);
    }

    px(1, -5, 2, 4, outline);
    px(3, -4, 2, 2, color);
    px(5, -4, 1, 1, tooth);

    px(-6, -1, 4, 8 + frontKnee, outline);
    px(-5, -1, 3, 7 + frontKnee, dark);
    px(-7, 6 + frontKnee, 6, 1, outline);
    px(2, -1, 4, 8 + backKnee, outline);
    px(3, -1, 3, 7 + backKnee, dark);
    px(2, 6 + backKnee, 7, 1, outline);
    px(-4, 1, 1, 4, light);
    px(4, 1, 1, 4, light);

    px(-9, -5, 3, 2, outline);
    px(-8, -5, 2, 1, color);
    px(-11, -2, 3, 2, outline);
    px(-10, -2, 2, 1, color);
    px(-2, -4, 9, 1, "rgba(255,255,255,0.16)");

    ctx.restore();

    ctx.save();
    ctx.globalAlpha = alpha * 0.24;
    ctx.fillStyle = "#0b150a";
    ctx.beginPath();
    ctx.ellipse(x, y + unit * 4, size * 0.42, size * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawDissolvePixels(x, y, size, color, amount, now) {
    const unit = Math.max(2, Math.floor(size / 20));
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - amount);
    for (let i = 0; i < 18; i += 1) {
      const drift = amount * (12 + (i % 5) * 6);
      const px = Math.round(x + ((i * 17) % 44 - 22) * unit * 0.35 + Math.sin(now * 0.01 + i) * drift);
      const py = Math.round(y - ((i * 13) % 22) * unit * 0.32 - drift);
      ctx.fillStyle = i % 3 === 0 ? "#fff8c7" : shade(color, i % 2 ? 40 : -25);
      ctx.fillRect(px, py, unit * (1 + (i % 2)), unit * (1 + ((i + 1) % 2)));
    }
    ctx.restore();
  }

  function shade(hex, amount) {
    const clean = hex.replace("#", "");
    const num = parseInt(clean, 16);
    const r = Math.max(0, Math.min(255, (num >> 16) + amount));
    const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + amount));
    const b = Math.max(0, Math.min(255, (num & 255) + amount));
    return `rgb(${r}, ${g}, ${b})`;
  }

  function drawScopeAndCrosshair() {
    const w = state.width;
    const h = state.height;
    const cx = state.pointer.active ? state.pointer.x : w / 2;
    const cy = state.pointer.active ? state.pointer.y : h / 2;
    const pulse = state.shotPulse * 9;

    if (state.aiming) {
      drawPixelScopeOverlay(cx, cy, Math.min(w, h) * 0.36);
    }

    ctx.save();
    ctx.strokeStyle = state.aiming ? "#fff8c7" : "#fdf4cf";
    ctx.lineWidth = 3;
    ctx.shadowColor = "#071009";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 28 - pulse, cy);
    ctx.lineTo(cx - 9, cy);
    ctx.moveTo(cx + 9, cy);
    ctx.lineTo(cx + 28 + pulse, cy);
    ctx.moveTo(cx, cy - 28 - pulse);
    ctx.lineTo(cx, cy - 9);
    ctx.moveTo(cx, cy + 9);
    ctx.lineTo(cx, cy + 28 + pulse);
    ctx.stroke();
    ctx.fillStyle = "#d54238";
    ctx.fillRect(cx - 2, cy - 2, 4, 4);
    ctx.restore();
  }

  function drawPixelScopeOverlay(cx, cy, radius) {
    const w = state.width;
    const h = state.height;
    const block = 8;
    cx = Math.round(cx / block) * block;
    cy = Math.round(cy / block) * block;
    const r = Math.floor(radius / block) * block;
    const leftLens = [];
    const rightLens = [];

    ctx.save();
    ctx.fillStyle = "rgba(1, 5, 7, 0.84)";
    for (let y = 0; y < h + block; y += block) {
      const midY = y + block / 2;
      const dy = Math.abs(midY - cy);
      if (dy >= r) {
        ctx.fillRect(0, y, w, block);
        continue;
      }
      const half = Math.floor(Math.sqrt(r * r - dy * dy) / block) * block;
      const left = Math.max(0, Math.floor(cx - half));
      const right = Math.min(w, Math.floor(cx + half));
      leftLens.push([left, y]);
      rightLens.push([right, y]);
      ctx.fillRect(0, y, left, block);
      ctx.fillRect(right, y, w - right, block);
    }

    ctx.fillStyle = "rgba(255, 248, 199, 0.9)";
    for (let i = 0; i < leftLens.length; i += 1) {
      const [left, y] = leftLens[i];
      const [right] = rightLens[i];
      ctx.fillRect(left - block, y, block, block);
      ctx.fillRect(right, y, block, block);
    }

    ctx.fillStyle = "rgba(190, 221, 181, 0.18)";
    ctx.fillRect(cx - r + block * 6, cy - r + block * 5, block * 10, block * 2);
    ctx.fillRect(cx + r - block * 15, cy + r - block * 7, block * 8, block * 2);

    ctx.fillStyle = "rgba(255, 248, 199, 0.78)";
    ctx.fillRect(cx - r, cy - 1, r * 2, 2);
    ctx.fillRect(cx - 1, cy - r, 2, r * 2);
    for (let i = 1; i <= 4; i += 1) {
      const tick = i * 28;
      ctx.fillRect(cx - tick, cy - 5, 2, 10);
      ctx.fillRect(cx + tick, cy - 5, 2, 10);
      ctx.fillRect(cx - 5, cy - tick, 10, 2);
      ctx.fillRect(cx - 5, cy + tick, 10, 2);
    }
    ctx.fillStyle = "#d54238";
    ctx.fillRect(cx - 3, cy - 3, 6, 6);
    ctx.fillStyle = "rgba(0, 0, 0, 0.32)";
    ctx.fillRect(cx - r + block, cy + r - block * 5, r * 2 - block * 2, block * 2);
    ctx.fillStyle = "rgba(255, 248, 199, 0.88)";
    ctx.fillRect(cx - r + block * 2, cy + r - block * 4, block * 16, block);
    ctx.fillStyle = "rgba(255, 248, 199, 0.55)";
    ctx.fillRect(cx + r - block * 18, cy + r - block * 4, block * 10, block);
    ctx.restore();
  }

  function drawWeapon(now) {
    if (state.aiming) return;
    const w = state.width;
    const h = state.height;
    const bob = Math.sin(now * 0.004) * 4;
    const recoil = state.muzzleFlash * 7;
    const unit = w < 660 ? 2 : 3;
    const baseX = Math.round(w - 250 * unit);
    const baseY = Math.round(h - 96 * unit + bob + recoil);

    ctx.save();
    const px = (rx, ry, rw, rh, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(baseX + rx * unit, baseY + ry * unit, rw * unit, rh * unit);
    };

    ctx.fillStyle = "rgba(0,0,0,0.42)";
    ctx.fillRect(baseX + 18 * unit, baseY + 88 * unit, 180 * unit, 8 * unit);

    px(4, 77, 68, 18, "#173d31");
    px(0, 91, 72, 17, "#0f2d25");
    px(16, 66, 44, 12, "#245f49");
    px(56, 60, 36, 32, "#252d2f");
    px(72, 55, 44, 21, "#0a0f12");
    px(64, 46, 72, 16, "#72583d");
    px(72, 60, 52, 10, "#4b3728");
    px(73, 48, 48, 4, "#b8925f");
    px(124, 39, 72, 13, "#161d21");
    px(134, 32, 54, 8, "#37454b");
    px(144, 35, 35, 4, "#050809");
    px(154, 54, 86, 13, "#202a2e");
    px(230, 58, 50, 5, "#0b1113");
    px(259, 55, 18, 8, "#cfd8c4");
    px(164, 57, 36, 3, "#73848a");
    px(172, 68, 31, 7, "#334046");
    px(139, 66, 22, 24, "#0c1113");
    px(129, 77, 24, 30, "#3b2419");
    px(143, 78, 9, 8, "#c08a5d");
    px(84, 65, 34, 8, "#111719");
    px(95, 72, 8, 18, "#111719");
    px(63, 98, 84, 19, "#1e5140");
    px(82, 93, 53, 10, "#14382e");
    px(148, 101, 54, 12, "#09241d");
    px(180, 92, 80, 9, "#0a201a");
    px(206, 75, 34, 5, "#5e6d72");
    px(94, 42, 18, 4, "#2b1812");
    px(118, 43, 8, 3, "#e3c37d");
    px(140, 34, 12, 4, "#7e8d92");
    px(156, 36, 8, 3, "#a6b4b8");
    px(80, 52, 26, 3, "#8b6a45");
    px(28, 82, 34, 8, "#0b1d18");
    px(34, 76, 22, 6, "#c08a5d");
    px(38, 83, 5, 13, "#d09a6d");
    px(48, 83, 5, 12, "#d09a6d");
    px(124, 91, 34, 9, "#0a1b16");
    px(134, 85, 20, 7, "#c08a5d");
    px(144, 92, 5, 14, "#d09a6d");
    px(154, 92, 5, 13, "#d09a6d");

    if (state.muzzleFlash > 0) {
      const flashX = 276;
      const flashY = 51;
      px(flashX, flashY, 12, 4, `rgba(255, 247, 146, ${state.muzzleFlash})`);
      px(flashX + 10, flashY - 5, 17, 14, `rgba(255, 178, 61, ${state.muzzleFlash * 0.85})`);
      px(flashX + 24, flashY - 1, 12, 6, `rgba(255, 82, 39, ${state.muzzleFlash * 0.62})`);
    }
    ctx.restore();
  }

  function shoot(point) {
    if (state.screen !== "game" || state.challenge || !gameOverPanel.hidden) return;
    state.muzzleFlash = 1;
    state.shotPulse = 1;

    const cx = point?.x ?? (state.pointer.active ? state.pointer.x : state.width / 2);
    const cy = point?.y ?? (state.pointer.active ? state.pointer.y : state.height / 2);
    const hit = [...state.dinos]
      .filter((dino) => dino.alive && !dino.dissolving && dino.rect)
      .sort((a, b) => a.z - b.z)
      .find((dino) => cx >= dino.rect.x && cx <= dino.rect.x + dino.rect.w && cy >= dino.rect.y && cy <= dino.rect.y + dino.rect.h);

    if (!hit) {
      addShotEffect(cx, cy, false);
      showToast("Missed. Track the dino through the crosshair.");
      return;
    }

    addShotEffect(cx, cy, true, hit.color);
    openChallenge(hit);
  }

  function addShotEffect(x, y, hit, color = "#f2d46a") {
    const fromX = state.aiming ? x : state.width - Math.min(210, state.width * 0.18);
    const fromY = state.aiming ? y + 18 : state.height - Math.min(145, state.height * 0.2);
    state.hitEffects.push({
      type: "trail",
      fromX,
      fromY,
      toX: x,
      toY: y,
      hit,
      age: 0,
      life: hit ? 0.22 : 0.14
    });
    state.hitEffects.push({
      type: hit ? "spark" : "dust",
      x,
      y,
      color,
      unit: hit ? 4 : 3,
      age: 0,
      life: hit ? 0.46 : 0.34
    });
  }

  function openChallenge(dino) {
    state.challenge = {
      dino,
      word: dino.word,
      resolved: false
    };
    state.speech.transcript = "";
    state.speech.confidence = 0;
    state.speech.alternatives = [];
    state.speech.checkAfterStop = false;
    clearTimeout(state.speech.noSpeechTimer);
    resetSpeechDiagnostics();
    logSpeech(`ready: secure=${window.isSecureContext} support=${state.speech.supported}`);
    heardValue.textContent = "Waiting...";
    pronunciationScore.textContent = "--%";
    pronunciationScore.className = "";
    setScoreMeter(0);
    targetWordEl.textContent = dino.word;
    speechSupportNote.textContent = speechStatusMessage();
    recordButton.disabled = !speechCanRun();
    doneButton.disabled = !speechCanRun();
    sampleButton.disabled = false;
    challengeModal.hidden = false;
    recordButton.focus();
  }

  function toggleRecognition() {
    if (state.speech.recording && state.speech.recognition) {
      state.speech.checkAfterStop = true;
      speechSupportNote.textContent = "Stopping microphone and waiting for Chrome's final transcript...";
      logSpeech("toggle stop requested");
      try {
        state.speech.recognition.stop();
      } catch {
        stopRecognition();
      }
      return;
    }
    startRecognition();
  }

  function startRecognition() {
    if (!state.challenge) return;
    if (!speechCanRun()) {
      speechSupportNote.textContent = speechStatusMessage();
      logSpeech(`blocked: ${speechSupportNote.textContent}`);
      return;
    }

    stopRecognition();
    clearTimeout(state.speech.noSpeechTimer);
    state.speech.transcript = "";
    state.speech.confidence = 0;
    state.speech.alternatives = [];
    state.speech.checkAfterStop = false;
    state.speech.lastError = "";
    state.speech.audioStarted = false;
    state.speech.soundStarted = false;
    state.speech.speechStarted = false;
    state.speech.resultReceived = false;
    pronunciationScore.textContent = "--%";
    pronunciationScore.className = "";
    setScoreMeter(0);
    heardValue.textContent = "Listening...";
    logSpeech("start requested");
    readMicPermission();

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      state.speech.recording = true;
      recordButton.textContent = "Recording...";
      recordButton.classList.add("recording");
      heardValue.textContent = "Listening...";
      pronunciationScore.textContent = "--%";
      pronunciationScore.className = "";
      setScoreMeter(0);
      speechSupportNote.textContent = "Listening with en-US recognition. Speak the target word clearly.";
      logSpeech("recognition start");
    };

    recognition.onaudiostart = () => {
      state.speech.audioStarted = true;
      logSpeech("audio start");
    };

    recognition.onaudioend = () => {
      logSpeech("audio end");
    };

    recognition.onsoundstart = () => {
      state.speech.soundStarted = true;
      logSpeech("sound start");
    };

    recognition.onsoundend = () => {
      logSpeech("sound end");
    };

    recognition.onspeechstart = () => {
      state.speech.speechStarted = true;
      logSpeech("speech start");
    };

    recognition.onresult = (event) => {
      const result = event.results[event.resultIndex] || event.results[0];
      const bestResult = result?.[0];
      const best = bestResult?.transcript?.trim() || "";
      const confidence = bestResult?.confidence || 0.72;
      const alternatives = best ? [{ transcript: best, confidence }] : [];
      state.speech.resultReceived = Boolean(best);
      state.speech.alternatives = alternatives;
      logSpeech(
        `result: ${best ? `${best} (${Math.round(confidence * 100)}%)` : "empty"}`
      );
      if (best) {
        state.speech.transcript = best;
        state.speech.confidence = confidence;
        heardValue.textContent = best;
        previewPronunciationScore();
        if (state.speech.checkAfterStop) {
          completeChallenge();
        }
      }
    };

    recognition.onspeechend = () => {
      logSpeech("speech end");
      speechSupportNote.textContent = "Speech detected. Waiting for Chrome's final en-US transcript...";
    };

    recognition.onnomatch = () => {
      logSpeech("no match");
      heardValue.textContent = "No clear en-US word captured";
      state.speech.transcript = "";
      state.speech.confidence = 0;
      state.speech.alternatives = [];
    };

    recognition.onerror = (event) => {
      state.speech.recording = false;
      state.speech.lastError = event.error || "unknown";
      recordButton.textContent = "Start recording";
      recordButton.classList.remove("recording");
      state.speech.checkAfterStop = false;
      logSpeech(`error: ${state.speech.lastError}`);
      if (event.error === "no-speech") {
        speechSupportNote.textContent = "Chrome did not detect speech. Press Start recording, wait until Recording appears, then say the word clearly.";
      } else {
        speechSupportNote.textContent = `Speech error: ${event.error}. Allow microphone access and try again.`;
      }
    };

    recognition.onend = () => {
      state.speech.recording = false;
      recordButton.textContent = "Start recording";
      recordButton.classList.remove("recording");
      logSpeech(`end: transcript=${state.speech.transcript ? "yes" : "no"}`);
      if (!state.speech.transcript) {
        heardValue.textContent = "No speech captured";
        speechSupportNote.textContent = noSpeechReason();
      }
      if (state.speech.checkAfterStop) {
        state.speech.checkAfterStop = false;
        if (state.speech.transcript) {
          completeChallenge();
        } else {
          logSpeech("done blocked: no final transcript");
        }
      }
    };

    state.speech.recognition = recognition;
    try {
      recognition.start();
      logSpeech("recognition.start() called");
    } catch {
      recordButton.classList.remove("recording");
      state.speech.lastError = "start-failed";
      logSpeech("recognition start failed");
      speechSupportNote.textContent = "Speech recognition could not start. Use Chrome or Edge on localhost and allow microphone.";
    }
  }

  function stopRecognition() {
    const recognition = state.speech.recognition;
    if (recognition) {
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        try {
          recognition.abort();
        } catch {
          // Ignore browser-specific abort failures.
        }
      }
    }
    state.speech.recognition = null;
    state.speech.recording = false;
    recordButton.textContent = "Start recording";
    recordButton.classList.remove("recording");
  }

  function completeChallenge() {
    if (!state.challenge || state.challenge.resolved) return;
    if (state.speech.recording && state.speech.recognition) {
      state.speech.checkAfterStop = true;
      speechSupportNote.textContent = "Stopping microphone and waiting for the final en-US transcript...";
      clearTimeout(state.speech.noSpeechTimer);
      state.speech.noSpeechTimer = setTimeout(() => {
        if (state.challenge && !state.challenge.resolved && state.speech.checkAfterStop && !state.speech.transcript) {
          speechSupportNote.textContent = "Still waiting for Chrome's final transcript. If nothing appears, press Start recording and try again.";
          logSpeech("waiting for final transcript");
        }
      }, 2200);
      try {
        state.speech.recognition.stop();
      } catch {
        stopRecognition();
      }
      return;
    }

    stopRecognition();
    clearTimeout(state.speech.noSpeechTimer);
    state.speech.checkAfterStop = false;

    const target = state.challenge.word;
    const transcript = (state.speech.transcript || "").trim();
    const confidence = state.speech.confidence;
    const alternatives = state.speech.alternatives;
    if (!transcript) {
      const reason = noSpeechReason();
      heardValue.textContent = "No speech captured";
      pronunciationScore.textContent = "--%";
      pronunciationScore.className = "";
      setScoreMeter(0);
      speechSupportNote.textContent = `${reason} No score recorded. Press Start recording and try again.`;
      logSpeech("done blocked: no transcript");
      return;
    }

    const score = scorePronunciation(target, transcript, confidence, alternatives);

    heardValue.textContent = transcript;
    pronunciationScore.textContent = `${score}%`;
    pronunciationScore.className = score >= 50 ? "score-pass" : "score-fail";
    state.challenge.resolved = true;

    const passed = score >= 50;
    setScoreMeter(score, passed);
    const item = {
      word: target,
      transcript: transcript || "(empty)",
      score,
      passed,
      at: new Date().toISOString()
    };
    state.history.push(item);
    saveHistory();
    syncAttempt(item);

    if (passed) {
      state.score += Math.max(10, score);
      state.challenge.dino.dissolving = true;
      state.challenge.dino.dissolve = 0;
      showToast(`${target}: ${score}% - dino dissolved`);
    } else {
      state.lives = Math.max(0, state.lives - 1);
      showBite();
      showToast(`${target}: ${score}% - bitten`);
    }
    updateHud();

    setTimeout(() => {
      challengeModal.hidden = true;
      state.challenge = null;
      if (state.lives <= 0) {
        endGame();
      }
    }, 3000);
  }

  function previewPronunciationScore() {
    if (!state.challenge || state.challenge.resolved) return;
    const transcript = (state.speech.transcript || "").trim();
    if (!transcript) return;
    const score = scorePronunciation(
      state.challenge.word,
      transcript,
      state.speech.confidence,
      state.speech.alternatives
    );
    pronunciationScore.textContent = `${score}%`;
    pronunciationScore.className = score >= 50 ? "score-pass" : "score-fail";
    setScoreMeter(score, score >= 50);
    speechSupportNote.textContent = "Chrome captured a final transcript. Press Done to lock this pronunciation result.";
  }

  function syncAttempt(item) {
    if (!state.backend.available && state.backend.probed) return;
    if (!state.backend.available && location.protocol !== "http:" && location.protocol !== "https:") return;
    fetch("api/attempts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appVersion,
        word: item.word,
        transcript: item.transcript,
        score: item.score,
        passed: item.passed,
        at: item.at
      })
    })
      .then((response) => {
        if (!response.ok) throw new Error(`attempt ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!data.ok) throw new Error("attempt rejected");
        state.backend.attemptSyncs += 1;
        setStatusBadge(serverStatusBadge, `Server: synced ${state.backend.attemptSyncs}`, "pass");
      })
      .catch((error) => {
        state.backend.lastError = error.message || "sync failed";
        setStatusBadge(serverStatusBadge, "Server: sync failed", "warn");
      });
  }

  function scorePronunciation(target, transcript, confidence, alternatives = []) {
    const targetTokens = tokenizeSpeech(target);
    const candidateItems = [
      { transcript, confidence },
      ...alternatives
    ].filter((item) => normalizeSpeech(item.transcript));

    if (!targetTokens.length || !candidateItems.length) return 0;

    const scoredCandidates = candidateItems.map((item) => scoreCandidate(targetTokens, item));
    return Math.max(0, Math.min(99, Math.round(Math.max(...scoredCandidates))));
  }

  function scoreCandidate(targetTokens, item) {
      const speechConfidence = Math.max(0, Math.min(1, item.confidence || 0.72));
      const tokens = tokenizeSpeech(item.transcript);
      let exactCount = 0;
      const tokenAverage =
        targetTokens.reduce((sum, targetToken, index) => {
          const best = tokens.reduce(
            (bestMatch, spokenToken, spokenIndex) => {
              const nearPosition = Math.abs(index - spokenIndex) <= 1;
              const exact = targetToken === spokenToken;
              const score = scoreToken(targetToken, spokenToken, nearPosition);
              if (score > bestMatch.score) return { score, exact };
              return bestMatch;
            },
            { score: 0, exact: false }
          );
          if (best.exact) exactCount += 1;
          return sum + best.score;
        }, 0) / targetTokens.length;
      const sameLength = tokens.length === targetTokens.length;
      if (sameLength && exactCount === targetTokens.length) {
        return Math.min(99, Math.round(90 + speechConfidence * 9));
      }

      const lengthPenalty =
        Math.abs(tokens.length - targetTokens.length) * 8 +
        Math.max(0, tokens.length - targetTokens.length) * 5;
      const confidenceBonus = Math.round(speechConfidence * 4);
      const rawScore = Math.max(0, tokenAverage + confidenceBonus - lengthPenalty);

      if (exactCount > 0) {
        return Math.max(35, Math.min(88, Math.round(rawScore)));
      }
      return Math.max(5, Math.min(49, Math.round(rawScore)));
  }

  function tokenizeSpeech(value) {
    return normalizeSpeech(value).split(" ").filter(Boolean);
  }

  function scoreToken(target, spoken, nearPosition) {
    if (!target || !spoken) return 0;
    if (target === spoken) return nearPosition ? 96 : 92;

    const editSimilarity = Math.max(0, 1 - levenshtein(target, spoken) / Math.max(target.length, spoken.length, 1));
    const bigramSimilarity = diceCoefficient(target, spoken);
    const containment =
      target.length > 3 && spoken.length > 3 && (target.includes(spoken) || spoken.includes(target)) ? 0.68 : 0;
    const base = Math.max(editSimilarity, bigramSimilarity, containment);
    const positionBonus = nearPosition ? 4 : 0;
    const firstSoundPenalty = target[0] === spoken[0] ? 0 : 8;
    const nonEmptyFloor = 6;
    return Math.max(nonEmptyFloor, Math.min(68, Math.round(base * 58 + positionBonus - firstSoundPenalty)));
  }

  function diceCoefficient(a, b) {
    const aPairs = bigrams(a);
    const bPairs = bigrams(b);
    if (!aPairs.length || !bPairs.length) return a === b ? 1 : 0;
    const counts = new Map();
    for (const pair of aPairs) {
      counts.set(pair, (counts.get(pair) || 0) + 1);
    }
    let intersection = 0;
    for (const pair of bPairs) {
      const count = counts.get(pair) || 0;
      if (count > 0) {
        intersection += 1;
        counts.set(pair, count - 1);
      }
    }
    return (2 * intersection) / (aPairs.length + bPairs.length);
  }

  function bigrams(value) {
    const clean = String(value);
    if (clean.length < 2) return clean ? [clean] : [];
    const pairs = [];
    for (let i = 0; i < clean.length - 1; i += 1) {
      pairs.push(clean.slice(i, i + 2));
    }
    return pairs;
  }

  function speakTargetWord() {
    const word = state.challenge?.word;
    if (!word || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = "en-US";
    utterance.rate = 0.82;
    utterance.pitch = 1;
    const voices = window.speechSynthesis.getVoices();
    const usVoice = voices.find((voice) => voice.lang === "en-US");
    if (usVoice) utterance.voice = usVoice;
    window.speechSynthesis.speak(utterance);
  }

  function normalizeSpeech(value) {
    return String(value)
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
    for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
      }
    }
    return dp[a.length][b.length];
  }

  function showBite() {
    biteOverlay.classList.add("show");
    setTimeout(() => biteOverlay.classList.remove("show"), 1000);
  }

  function showToast(message) {
    resultToast.textContent = message;
    resultToast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => resultToast.classList.remove("show"), 1700);
  }

  function endGame() {
    state.running = false;
    gameOverStats.textContent = `Score ${state.score}. Words checked this session are saved on the main screen.`;
    gameOverPanel.hidden = false;
  }

  function renderHistory() {
    const items = [...state.history].reverse();
    if (!items.length) {
      historySummary.textContent = "No words checked yet.";
      historyList.innerHTML = "";
      return;
    }

    const avg = Math.round(items.reduce((sum, item) => sum + item.score, 0) / items.length);
    const passed = items.filter((item) => item.passed).length;
    historySummary.textContent = `${items.length} attempts | ${passed} passed | average ${avg}%`;
    historyList.innerHTML = items
      .map((item) => {
        const date = new Date(item.at);
        const time = Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
        return `
          <article class="history-item">
            <div>
              <strong>${escapeHtml(item.word)}</strong>
              <div>Heard: ${escapeHtml(item.transcript)}</div>
              <div class="history-meta">${escapeHtml(time)}</div>
            </div>
            <div class="score-badge ${item.passed ? "" : "fail"}">${item.score}%</div>
          </article>
        `;
      })
      .join("");
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  playButton.addEventListener("click", () => showScreen("game"));
  reviewButton.addEventListener("click", () => {
    reviewPanel.hidden = !reviewPanel.hidden;
    renderHistory();
  });
  clearHistoryButton.addEventListener("click", () => {
    state.history = [];
    saveHistory();
    renderHistory();
  });
  backButton.addEventListener("click", () => showScreen("main"));
  restartButton.addEventListener("click", startGame);
  gameOverMainButton.addEventListener("click", () => showScreen("main"));
  sampleButton.addEventListener("click", speakTargetWord);
  recordButton.addEventListener("click", () => {
    toggleRecognition();
  });
  doneButton.addEventListener("click", completeChallenge);

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  canvas.addEventListener("mousemove", (event) => {
    const rect = canvas.getBoundingClientRect();
    state.pointer.x = event.clientX - rect.left;
    state.pointer.y = event.clientY - rect.top;
    state.pointer.active = true;
  });
  canvas.addEventListener("mouseleave", () => {
    state.pointer.active = false;
  });
  canvas.addEventListener("mousedown", (event) => {
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    };
    state.pointer = { ...point, active: true };
    if (event.button === 2) {
      state.aiming = !state.aiming;
      state.scopePulse = 1;
      updateHud();
      event.preventDefault();
    } else if (event.button === 0) {
      shoot(point);
    }
  });
  canvas.addEventListener(
    "touchmove",
    (event) => {
      if (!event.touches.length) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const touch = event.touches[0];
      state.pointer.x = touch.clientX - rect.left;
      state.pointer.y = touch.clientY - rect.top;
      state.pointer.active = true;
    },
    { passive: false }
  );
  canvas.addEventListener(
    "touchstart",
    (event) => {
      if (!event.touches.length) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const touch = event.touches[0];
      const point = {
        x: touch.clientX - rect.left,
        y: touch.clientY - rect.top
      };
      state.pointer = { ...point, active: true };
      if (event.touches.length >= 2) {
        state.aiming = !state.aiming;
        state.scopePulse = 1;
        updateHud();
      } else {
        shoot(point);
      }
    },
    { passive: false }
  );
  window.addEventListener("blur", () => {
    state.aiming = false;
    stopRecognition();
  });
  window.addEventListener("resize", resizeCanvas);

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.screen === "game" && !state.challenge) {
      showScreen("main");
    }
  });

  Object.defineProperty(window, "__DINO_RANGE_DEBUG__", {
    value: {
      getDinoRects: () =>
        state.dinos
          .filter((dino) => dino.alive && !dino.dissolving && dino.rect)
          .map((dino) => ({ id: dino.id, word: dino.word, ...dino.rect })),
      mockSpeechResult: (transcript, confidence = 0.96) => {
        if (!state.challenge || state.challenge.resolved) return false;
        state.speech.transcript = String(transcript || "");
        state.speech.confidence = confidence;
        state.speech.alternatives = [{ transcript: state.speech.transcript, confidence }];
        state.speech.resultReceived = Boolean(state.speech.transcript);
        logSpeech(`debug mock result: ${state.speech.transcript || "empty"}`);
        heardValue.textContent = state.speech.transcript || "No speech captured";
        completeChallenge();
        return true;
      },
      mockNoSpeech: () => {
        if (!state.challenge || state.challenge.resolved) return false;
        state.speech.transcript = "";
        state.speech.confidence = 0;
        state.speech.alternatives = [];
        state.speech.audioStarted = true;
        state.speech.soundStarted = false;
        state.speech.speechStarted = false;
        logSpeech("debug mock no speech");
        completeChallenge();
        return true;
      },
      getSpeechDebug: () => [...state.speech.debug],
      isAiming: () => state.aiming,
      scorePronunciation
    },
    configurable: false
  });

  resizeCanvas();
  renderHistory();
  renderSpeechDebug();
  updateRuntimeStatus();
  renderGame(performance.now());
})();
