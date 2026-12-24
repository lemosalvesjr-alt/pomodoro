(function () {
  'use strict';

  var Core = window.PomodoroCore;
  var STORAGE_ERROR_TEXT = 'Não foi possível salvar o estado local.';
  var INVALID_DURATIONS_TEXT = 'Informe minutos inteiros entre 1 e 180 em cada campo.';
  var APPLIED_NOT_SAVED_TEXT = 'Ajustes aplicados, mas não foi possível salvar localmente.';
  var WAKE_LOCK_NOTICE_TEXT = 'Manter acesa indisponível neste navegador; o cronômetro segue normal.';
  var DIM_IDLE_MS = 10000;

  function byId(id) {
    return document.getElementById(id);
  }

  var app = byId('app');
  var stageLabel = byId('stageLabel');
  var settingsButton = byId('settingsButton');
  var hourglass = byId('hourglass');
  var timeLabel = byId('timeLabel');
  var statusLabel = byId('statusLabel');
  var durationsSummary = byId('durationsSummary');
  var screenModeNotice = byId('screenModeNotice');
  var persistenceError = byId('persistenceError');
  var primaryButton = byId('primaryButton');
  var resetButton = byId('resetButton');
  var installHint = byId('installHint');
  var metaThemeColor = document.querySelector('meta[name="theme-color"]');

  var settingsDialog = byId('settingsDialog');
  var closeSettingsButton = byId('closeSettingsButton');
  var settingsForm = byId('settingsForm');
  var focusMinutesField = byId('focusMinutesField');
  var pauseMinutesField = byId('pauseMinutesField');
  var settingsMessage = byId('settingsMessage');
  var saveDurationsButton = byId('saveDurationsButton');
  var screenModeRadios = Array.prototype.slice.call(
    document.querySelectorAll('input[name="screenMode"]')
  );

  var dimOverlay = byId('dimOverlay');
  var dimTimeLabel = byId('dimTimeLabel');
  var dimHourglass = dimOverlay.querySelector('.hourglass');

  function createStore() {
    var storage = null;
    try {
      storage = window.localStorage;
    } catch (_error) {
      storage = null;
    }
    if (!storage) {
      return {
        load: function () { throw new Error('Armazenamento local indisponível.'); },
        save: function () { throw new Error('Armazenamento local indisponível.'); }
      };
    }
    try {
      return Core.createLocalStorageStore(storage);
    } catch (_error) {
      return {
        load: function () { throw new Error('Armazenamento local indisponível.'); },
        save: function () { throw new Error('Armazenamento local indisponível.'); }
      };
    }
  }

  var engine = Core.createEngine({ store: createStore() });

  // Tema automático (Claro/Escuro) acompanhando o aparelho.
  var darkModeQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function applyTheme() {
    var dark = Boolean(darkModeQuery && darkModeQuery.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', dark ? '#0F1216' : '#F6F4EF');
    }
  }

  if (darkModeQuery) {
    if (typeof darkModeQuery.addEventListener === 'function') {
      darkModeQuery.addEventListener('change', applyTheme);
    } else if (typeof darkModeQuery.addListener === 'function') {
      darkModeQuery.addListener(applyTheme);
    }
  }

  // Estado dos modos de tela.
  var wakeSentinel = null;
  var wakeRequesting = false;
  var wakeUnavailable = false;
  var dimActive = false;
  var lastInteractionAt = Date.now();
  var lastRenderedStage = null;
  var lastRenderedStatus = null;
  var flipTimer = null;

  function setText(element, text) {
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }

  function stageTitle(snapshot) {
    return snapshot.stage === 'focus' ? 'Foco' : 'Pausa';
  }

  function statusText(snapshot) {
    if (snapshot.stage === 'focus') {
      if (snapshot.status === 'ready') return 'Pronto para começar';
      if (snapshot.status === 'paused') return 'Foco pausado';
      return 'Foco em andamento';
    }
    if (snapshot.status === 'ready') return 'Pausa pronta para começar';
    if (snapshot.status === 'paused') return 'Pausa pausada';
    if (snapshot.status === 'ended') return 'Pausa concluída. Toque em Iniciar foco.';
    return 'Pausa em andamento';
  }

  function primaryActionTitle(snapshot) {
    if (snapshot.status === 'running') return 'Pausar';
    if (snapshot.status === 'paused') return 'Retomar';
    if (snapshot.stage === 'pause' && snapshot.status === 'ready') return 'Iniciar pausa';
    return 'Iniciar foco';
  }

  function durationMinutes(ms) {
    return Math.round(ms / 60000);
  }

  function setSvgHidden(element, hidden) {
    if (!element) return;
    if (hidden) element.setAttribute('hidden', '');
    else element.removeAttribute('hidden');
  }

  // Meia largura da câmara interna de vidro no bulbo superior, como curvas
  // [meia largura, y]. O bulbo inferior é o espelho em y = 170.
  var CHAMBER_PROFILE = [
    [[39.5, 25.3], [57, 31.2], [68.5, 54], [68.5, 84]],
    [[68.5, 84], [68.5, 110], [49, 125], [30, 141]],
    [[30, 141], [18, 151], [5, 158], [5, 170]]
  ];
  var chamberTable = null;

  function chamberHalfWidth(y) {
    if (!chamberTable) {
      chamberTable = [];
      CHAMBER_PROFILE.forEach(function (curve) {
        for (var step = 0; step <= 24; step += 1) {
          var t = step / 24;
          var u = 1 - t;
          var w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
          chamberTable.push([0, 1].map(function (axis) {
            return w[0] * curve[0][axis] + w[1] * curve[1][axis] + w[2] * curve[2][axis] + w[3] * curve[3][axis];
          }));
        }
      });
    }
    var mirrored = y > 170 ? 340 - y : y;
    for (var i = 1; i < chamberTable.length; i += 1) {
      var a = chamberTable[i - 1];
      var b = chamberTable[i];
      if (mirrored <= b[1]) {
        if (b[1] === a[1]) return b[0];
        var f = Math.max(0, (mirrored - a[1]) / (b[1] - a[1]));
        return a[0] + (b[0] - a[0]) * f;
      }
    }
    return chamberTable[chamberTable.length - 1][0];
  }

  // Monta um "d" de SVG a partir de comandos e números com duas casas.
  function pathData() {
    return Array.prototype.map.call(arguments, function (part) {
      return typeof part === 'number' ? part.toFixed(2) : part;
    }).join(' ');
  }

  // Areia do bulbo superior: superfície vista de cima (elipse) com depressão
  // central, e corpo que desce até o gargalo, recortado pelas paredes.
  function topSandShape(level, running) {
    var rx = chamberHalfWidth(level);
    var ry = Math.min(16, rx * 0.24);
    var dip = (running ? 13 : 9) * Math.min(1, rx / 45);
    var left = 120 - rx;
    var right = 120 + rx;
    var rim = pathData('C', left, level - 0.55 * ry, 120 - 0.55 * rx, level - ry, 120, level - ry,
      'C', 120 + 0.55 * rx, level - ry, right, level - 0.55 * ry, right, level);
    var front = pathData('C', right, level + 0.55 * ry, 120 + 0.55 * rx, level + ry, 120, level + ry,
      'C', 120 - 0.55 * rx, level + ry, left, level + 0.55 * ry, left, level);
    var craterWidth = rx * 0.6;
    var cy = level - ry * 0.08;
    var back = ry * 0.56;
    var deep = ry * 0.34 + dip * 0.55;
    var leftEdge = 120 - craterWidth;
    var rightEdge = 120 + craterWidth;
    var lower = pathData('C', rightEdge - craterWidth * 0.3, cy + deep * 0.45, 120 + craterWidth * 0.34, cy + deep, 120, cy + deep,
      'C', 120 - craterWidth * 0.34, cy + deep, leftEdge + craterWidth * 0.3, cy + deep * 0.45, leftEdge, cy);
    return {
      dip: dip,
      body: pathData('M', 40, level, 'L', left, level, rim, 'L', 200, level, 'L', 200, 172, 'L', 40, 172, 'Z'),
      face: pathData('M', left, level, rim, front, 'Z'),
      crater: pathData('M', leftEdge, cy,
        'C', leftEdge, cy - back * 0.55, 120 - craterWidth * 0.55, cy - back, 120, cy - back,
        'C', 120 + craterWidth * 0.55, cy - back, rightEdge, cy - back * 0.55, rightEdge, cy, lower, 'Z'),
      lip: pathData('M', rightEdge - 1, cy + 1.4, 'C', rightEdge - craterWidth * 0.3, cy + deep * 0.45 + 1.8,
        120 + craterWidth * 0.34, cy + deep + 1.8, 120, cy + deep + 1.8,
        'C', 120 - craterWidth * 0.2, cy + deep + 1.8, 120 - craterWidth * 0.4, cy + deep + 1, 120 - craterWidth * 0.5, cy + deep * 0.85)
    };
  }

  // Areia do bulbo inferior: preenche a largura toda do bulbo e forma, no
  // centro, um monte baixo de topo redondo que vai assentando.
  function bottomSandShape(level, elapsed) {
    var rx = chamberHalfWidth(level);
    var ry = Math.max(3, Math.min(15, rx * 0.22));
    var rise = Math.min(1, elapsed * 5) * (24 - 10 * elapsed);
    var peak = level - ry - rise;
    var mound = rx * 0.64;
    var shoulder = level - ry * 0.77;
    var left = 120 - rx;
    var right = 120 + rx;
    var outline = pathData('C', left, level - 0.4 * ry, 120 - 0.86 * rx, level - 0.66 * ry, 120 - mound, shoulder,
      'C', 120 - mound * 0.62, level - ry * 0.95, 120 - mound * 0.36, peak, 120, peak,
      'C', 120 + mound * 0.36, peak, 120 + mound * 0.62, level - ry * 0.95, 120 + mound, shoulder,
      'C', 120 + 0.86 * rx, level - 0.66 * ry, right, level - 0.4 * ry, right, level);
    var front = pathData('C', right, level + 0.55 * ry, 120 + 0.55 * rx, level + ry, 120, level + ry,
      'C', 120 - 0.55 * rx, level + ry, left, level + 0.55 * ry, left, level);
    return {
      peak: peak,
      rise: rise,
      body: pathData('M', 40, level, 'L', left, level, outline, 'L', 200, level, 'L', 200, 340, 'L', 40, 340, 'Z'),
      face: pathData('M', left, level, outline, front, 'Z'),
      shade: pathData('M', 120, peak,
        'C', 120 + mound * 0.36, peak, 120 + mound * 0.62, level - ry * 0.95, 120 + mound, shoulder,
        'C', 120 + mound * 0.55, shoulder + ry * 0.2, 120 + mound * 0.14, peak + (shoulder - peak) * 0.55, 120, peak, 'Z')
    };
  }

  function drawSandPart(svg, selector, d, hidden) {
    var element = svg.querySelector(selector);
    if (!element) return null;
    element.setAttribute('d', d);
    setSvgHidden(element, hidden);
    return element;
  }

  function setHourglassSand(svg, snapshot, now) {
    if (!svg) return;
    var remaining = Core.remainingMs(snapshot, now);
    var duration = snapshot.stageDuration;
    var ratio = duration > 0 ? remaining / duration : 0;
    if (!isFinite(ratio)) ratio = 0;
    if (snapshot.status === 'ready') ratio = 1;
    if (snapshot.status === 'ended') ratio = 0;
    ratio = Math.min(1, Math.max(0, ratio));
    var elapsed = 1 - ratio;

    var topLevel = 162 - ratio * 96;
    var bottomLevel = 320 - 72 * Math.pow(elapsed, 0.65);
    var top = topSandShape(topLevel, snapshot.status === 'running');
    var bottom = bottomSandShape(bottomLevel, elapsed);
    var noTop = ratio <= 0.0001;
    var noBottom = elapsed <= 0.0001;

    var topSand = drawSandPart(svg, '.sand-top', top.body, noTop);
    if (topSand) {
      topSand.dataset.fill = ratio.toFixed(4);
      topSand.dataset.level = topLevel.toFixed(2);
      topSand.dataset.dip = top.dip.toFixed(2);
    }
    drawSandPart(svg, '.top-sand-clip', noTop ? '' : top.body, false);
    drawSandPart(svg, '.sand-top-depth', top.body, noTop);
    drawSandPart(svg, '.sand-top-face', top.face, noTop);
    drawSandPart(svg, '.sand-top-light', top.face, noTop);
    drawSandPart(svg, '.sand-top-crater', top.crater, noTop);
    drawSandPart(svg, '.sand-top-lip', top.lip, noTop);
    drawSandPart(svg, '.sand-grain-top', top.body, noTop);

    var bottomSand = drawSandPart(svg, '.sand-bottom', bottom.body, noBottom);
    if (bottomSand) {
      bottomSand.dataset.fill = elapsed.toFixed(4);
      bottomSand.dataset.peakY = bottom.peak.toFixed(2);
      bottomSand.dataset.edgeLevel = bottomLevel.toFixed(2);
      bottomSand.dataset.rise = bottom.rise.toFixed(2);
    }
    drawSandPart(svg, '.bottom-sand-clip', noBottom ? '' : bottom.body, false);
    drawSandPart(svg, '.sand-bottom-depth', bottom.body, noBottom);
    drawSandPart(svg, '.sand-bottom-face', bottom.face, noBottom);
    drawSandPart(svg, '.sand-bottom-shade', bottom.shade, noBottom);
    drawSandPart(svg, '.sand-grain-bottom', bottom.body, noBottom);

    // Areia assentada ao fim da etapa anterior, usada no comeco da virada.
    var settled = bottomSandShape(320 - 72, 1);
    drawSandPart(svg, '.flip-sand-clip', settled.body, false);
    drawSandPart(svg, '.flip-sand-body', settled.body, false);
    drawSandPart(svg, '.flip-sand-depth', settled.body, false);
    drawSandPart(svg, '.flip-sand-light', settled.face, false);
    drawSandPart(svg, '.flip-sand-shade', settled.shade, false);
    drawSandPart(svg, '.flip-sand-grain', settled.body, false);

    var stream = svg.querySelector('.sand-stream');
    if (stream) {
      var streamVisible = snapshot.status === 'running' && ratio > 0.0001;
      stream.setAttribute('y1', '166');
      stream.setAttribute('y2', Math.max(172, bottom.peak + 1).toFixed(2));
      setSvgHidden(stream, !streamVisible);
    }
  }

  function triggerFlip() {
    if (flipTimer !== null) {
      window.clearTimeout(flipTimer);
      flipTimer = null;
    }
    [hourglass, dimHourglass].forEach(function (svg) {
      if (!svg) return;
      svg.classList.remove('is-flipping');
      // Força o reinício da animação quando necessário.
      void svg.getBoundingClientRect();
      svg.classList.add('is-flipping');
    });
    flipTimer = window.setTimeout(function () {
      flipTimer = null;
      [hourglass, dimHourglass].forEach(function (svg) {
        if (svg) svg.classList.remove('is-flipping');
      });
    }, 840);
  }

  function wakeLockSupported() {
    return typeof navigator !== 'undefined' &&
      navigator.wakeLock &&
      typeof navigator.wakeLock.request === 'function';
  }

  function shouldHoldWakeLock(snapshot) {
    return snapshot.status === 'running' &&
      !document.hidden &&
      (snapshot.screenMode === 'keep-awake' || snapshot.screenMode === 'dim');
  }

  function releaseWakeLock() {
    var sentinel = wakeSentinel;
    wakeSentinel = null;
    if (sentinel && typeof sentinel.release === 'function') {
      try {
        var result = sentinel.release();
        if (result && typeof result.catch === 'function') result.catch(function () {});
      } catch (_error) {
        // O cronômetro segue independente do Wake Lock.
      }
    }
  }

  function syncNotice() {
    var snapshot = engine.snapshot;
    var show = snapshot.screenMode === 'keep-awake' && wakeUnavailable && !dimActive;
    screenModeNotice.hidden = !show;
    setText(screenModeNotice, show ? WAKE_LOCK_NOTICE_TEXT : '');
  }

  function attemptWakeLock() {
    if (!wakeLockSupported()) {
      wakeUnavailable = true;
      syncNotice();
      return;
    }
    if (wakeSentinel || wakeRequesting) return;
    wakeUnavailable = false;
    wakeRequesting = true;
    var request;
    try {
      request = navigator.wakeLock.request('screen');
    } catch (_error) {
      wakeRequesting = false;
      wakeUnavailable = true;
      syncNotice();
      return;
    }
    Promise.resolve(request).then(function (sentinel) {
      wakeRequesting = false;
      if (!shouldHoldWakeLock(engine.snapshot)) {
        try {
          if (sentinel && typeof sentinel.release === 'function') sentinel.release();
        } catch (_error) {}
        syncNotice();
        return;
      }
      wakeSentinel = sentinel;
      wakeUnavailable = false;
      if (sentinel && typeof sentinel.addEventListener === 'function') {
        sentinel.addEventListener('release', function () {
          if (wakeSentinel === sentinel) {
            wakeSentinel = null;
            if (shouldHoldWakeLock(engine.snapshot)) {
              wakeUnavailable = true;
              syncNotice();
            }
          }
        });
      }
      syncNotice();
    }).catch(function () {
      wakeRequesting = false;
      if (shouldHoldWakeLock(engine.snapshot)) wakeUnavailable = true;
      syncNotice();
    });
  }

  function syncWakeLock(snapshot) {
    if (!shouldHoldWakeLock(snapshot)) {
      releaseWakeLock();
    } else if (!wakeLockSupported()) {
      wakeUnavailable = true;
    }
    syncNotice();
  }

  function activateDim() {
    if (dimActive) return;
    dimActive = true;
    var snapshot = engine.snapshot;
    dimOverlay.dataset.stage = snapshot.stage;
    dimOverlay.hidden = false;
    app.classList.add('is-dimmed');
    app.setAttribute('inert', '');
    app.setAttribute('aria-hidden', 'true');
    document.body.classList.add('dim-active');
    try {
      dimOverlay.focus({ preventScroll: true });
    } catch (_error) {
      dimOverlay.focus();
    }
    syncNotice();
  }

  function deactivateDim(options) {
    if (!dimActive) return;
    dimActive = false;
    dimOverlay.hidden = true;
    app.classList.remove('is-dimmed');
    app.removeAttribute('inert');
    app.removeAttribute('aria-hidden');
    document.body.classList.remove('dim-active');
    if (!options || options.restoreFocus !== false) {
      if (document.activeElement === dimOverlay) {
        primaryButton.focus();
      }
    }
    syncNotice();
  }

  function syncDim(snapshot, now) {
    if (lastRenderedStatus !== snapshot.status) {
      if (snapshot.status === 'running') {
        lastInteractionAt = now;
      }
      lastRenderedStatus = snapshot.status;
    }
    if (snapshot.screenMode !== 'dim' || snapshot.status !== 'running' || document.hidden) {
      deactivateDim({ restoreFocus: false });
      return;
    }
    // Com Configurações abertas a tela não escurece e os 10 s não correm,
    // inclusive quando o app volta a ficar visível.
    if (settingsDialog.open) {
      lastInteractionAt = now;
      return;
    }
    if (!dimActive && now - lastInteractionAt >= DIM_IDLE_MS) {
      activateDim();
    }
  }

  function render() {
    var snapshot = engine.snapshot;
    var now = Date.now();

    app.dataset.stage = snapshot.stage;
    app.dataset.status = snapshot.status;
    dimOverlay.dataset.stage = snapshot.stage;

    if (lastRenderedStage === 'focus' && snapshot.stage === 'pause' && snapshot.status === 'running') {
      triggerFlip();
    }
    lastRenderedStage = snapshot.stage;

    setText(stageLabel, stageTitle(snapshot));
    var timeText = Core.formatCountdown(Core.remainingMs(snapshot, now));
    setText(timeLabel, timeText);
    setText(dimTimeLabel, timeText);
    setText(statusLabel, statusText(snapshot));
    setText(
      durationsSummary,
      'Foco ' + durationMinutes(snapshot.durations.focus) + ' min · Pausa ' + durationMinutes(snapshot.durations.pause) + ' min'
    );
    setText(primaryButton, primaryActionTitle(snapshot));

    resetButton.hidden = !Core.canResetCurrentStage(snapshot);

    setHourglassSand(hourglass, snapshot, now);
    setHourglassSand(dimHourglass, snapshot, now);

    var hasError = Boolean(engine.persistenceError);
    persistenceError.hidden = !hasError;
    setText(persistenceError, hasError ? STORAGE_ERROR_TEXT : '');

    syncWakeLock(snapshot);
    syncDim(snapshot, now);
  }

  function refresh() {
    engine.refresh();
    var snapshot = engine.snapshot;
    if (shouldHoldWakeLock(snapshot)) {
      attemptWakeLock();
    }
    render();
  }

  var standaloneQuery = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;

  function updateInstallHint() {
    var standalone = Boolean(
      (standaloneQuery && standaloneQuery.matches) ||
      (typeof window.navigator.standalone === 'boolean' && window.navigator.standalone)
    );
    installHint.hidden = standalone;
  }

  if (standaloneQuery) {
    if (typeof standaloneQuery.addEventListener === 'function') {
      standaloneQuery.addEventListener('change', updateInstallHint);
    } else if (typeof standaloneQuery.addListener === 'function') {
      standaloneQuery.addListener(updateInstallHint);
    }
  }

  function clearSettingsError() {
    settingsMessage.textContent = '';
    settingsMessage.hidden = true;
    focusMinutesField.removeAttribute('aria-invalid');
    pauseMinutesField.removeAttribute('aria-invalid');
  }

  function showSettingsError(message) {
    settingsMessage.textContent = '';
    settingsMessage.textContent = message;
    settingsMessage.hidden = false;
  }

  function setSelectedScreenMode(mode) {
    screenModeRadios.forEach(function (radio) {
      radio.checked = radio.value === mode;
    });
  }

  function selectedScreenMode() {
    for (var i = 0; i < screenModeRadios.length; i += 1) {
      if (screenModeRadios[i].checked && Core.isValidScreenMode(screenModeRadios[i].value)) {
        return screenModeRadios[i].value;
      }
    }
    return Core.DEFAULTS.defaultScreenMode;
  }

  function openSettings() {
    var snapshot = engine.snapshot;
    clearSettingsError();
    focusMinutesField.value = String(durationMinutes(snapshot.durations.focus));
    pauseMinutesField.value = String(durationMinutes(snapshot.durations.pause));
    setSelectedScreenMode(snapshot.screenMode);

    if (!settingsDialog.open) {
      if (typeof settingsDialog.showModal === 'function') {
        settingsDialog.showModal();
      } else {
        settingsDialog.setAttribute('open', '');
      }
    }
    focusMinutesField.focus();
    if (typeof focusMinutesField.select === 'function') {
      focusMinutesField.select();
    }
  }

  function restoreSettingsFocus() {
    settingsButton.focus();
  }

  function closeSettings() {
    // Os 10 s do Escurecer recomeçam ao fechar.
    lastInteractionAt = Date.now();
    if (typeof settingsDialog.close === 'function' && settingsDialog.open) {
      settingsDialog.close();
      restoreSettingsFocus();
      return;
    }
    settingsDialog.removeAttribute('open');
    restoreSettingsFocus();
  }

  function handlePrimaryAction() {
    var snapshot = engine.snapshot;
    if (snapshot.status === 'ready') {
      if (snapshot.stage === 'pause') {
        engine.startPause();
      } else {
        engine.startFocus();
      }
    } else if (snapshot.status === 'ended') {
      engine.startFocus();
    } else if (snapshot.status === 'running') {
      engine.pause();
    } else if (snapshot.status === 'paused') {
      engine.resume();
    }
    var after = engine.snapshot;
    if (after.status === 'running') {
      lastInteractionAt = Date.now();
    }
    if (shouldHoldWakeLock(after)) {
      attemptWakeLock();
    } else {
      releaseWakeLock();
    }
    render();
  }

  function handleReset() {
    var previous = engine.snapshot;
    engine.resetCurrentStage();
    var after = engine.snapshot;
    if (after.status === 'running') {
      lastInteractionAt = Date.now();
    }
    if (shouldHoldWakeLock(after)) {
      attemptWakeLock();
    } else {
      releaseWakeLock();
    }
    render();
    if (previous.status === 'paused' && resetButton.hidden) {
      primaryButton.focus();
    }
  }

  function dismissDim(event) {
    if (!dimActive) return;
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    lastInteractionAt = Date.now();
    deactivateDim({ restoreFocus: true });
    render();
  }

  dimOverlay.addEventListener('click', dismissDim);
  dimOverlay.addEventListener('keydown', dismissDim);
  dimOverlay.addEventListener('pointerdown', function (event) {
    event.stopPropagation();
  });
  dimOverlay.addEventListener('touchstart', function (event) {
    event.stopPropagation();
  }, { passive: true });

  function noteInteraction() {
    lastInteractionAt = Date.now();
  }

  document.addEventListener('pointerdown', noteInteraction, true);
  document.addEventListener('touchstart', noteInteraction, { capture: true, passive: true });
  document.addEventListener('keydown', noteInteraction, true);

  function handleSettingsSubmit(event) {
    event.preventDefault();

    var focusMinutes = Core.parseMinutes(focusMinutesField.value);
    var pauseMinutes = Core.parseMinutes(pauseMinutesField.value);
    var focusInvalid = focusMinutes === null;
    var pauseInvalid = pauseMinutes === null;

    if (focusInvalid || pauseInvalid) {
      if (focusInvalid) focusMinutesField.setAttribute('aria-invalid', 'true');
      else focusMinutesField.removeAttribute('aria-invalid');
      if (pauseInvalid) pauseMinutesField.setAttribute('aria-invalid', 'true');
      else pauseMinutesField.removeAttribute('aria-invalid');
      showSettingsError(INVALID_DURATIONS_TEXT);
      if (focusInvalid) focusMinutesField.focus();
      else pauseMinutesField.focus();
      return;
    }

    clearSettingsError();
    var mode = selectedScreenMode();
    var applied = engine.updateDurations(
      Core.minutesToMs(focusMinutes),
      Core.minutesToMs(pauseMinutes)
    );
    if (!applied) {
      showSettingsError(INVALID_DURATIONS_TEXT);
      return;
    }
    engine.setScreenMode(mode);

    var snapshot = engine.snapshot;
    if (snapshot.status === 'running' && (mode === 'keep-awake' || mode === 'dim')) {
      attemptWakeLock();
    } else if (mode === 'allow-lock') {
      releaseWakeLock();
    }
    render();

    if (engine.persistenceError) {
      showSettingsError(APPLIED_NOT_SAVED_TEXT);
      return;
    }

    closeSettings();
  }

  primaryButton.addEventListener('click', handlePrimaryAction);
  resetButton.addEventListener('click', handleReset);
  settingsButton.addEventListener('click', openSettings);
  closeSettingsButton.addEventListener('click', closeSettings);
  settingsForm.addEventListener('submit', handleSettingsSubmit);

  settingsDialog.addEventListener('cancel', function (event) {
    event.preventDefault();
    closeSettings();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      releaseWakeLock();
      deactivateDim({ restoreFocus: false });
      return;
    }
    engine.refresh();
    var snapshot = engine.snapshot;
    if (snapshot.status === 'running') {
      // Ao voltar à tela durante a contagem, o modo escurecer entra direto.
      lastInteractionAt = Date.now() - DIM_IDLE_MS;
    }
    if (shouldHoldWakeLock(snapshot)) {
      attemptWakeLock();
    }
    render();
  });

  window.addEventListener('pageshow', refresh);
  window.addEventListener('focus', refresh);

  applyTheme();
  updateInstallHint();
  if (!wakeLockSupported()) {
    wakeUnavailable = true;
  }
  render();
  if (shouldHoldWakeLock(engine.snapshot)) {
    attemptWakeLock();
  }
  window.setInterval(function () {
    engine.refresh();
    render();
  }, 250);

  if ('serviceWorker' in navigator) {
    var registerServiceWorker = function () {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {
        // O cronômetro continua funcionando em memória; o aviso de persistência
        // é reservado a falhas de leitura/gravação do estado local.
      });
    };
    if (document.readyState === 'complete') {
      registerServiceWorker();
    } else {
      window.addEventListener('load', registerServiceWorker);
    }
  }
})();
