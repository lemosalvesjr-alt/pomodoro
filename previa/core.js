(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PomodoroCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SECOND_MS = 1000;
  var MINUTE_MS = 60 * SECOND_MS;
  var MIN_MINUTES = 1;
  var MAX_MINUTES = 180;
  var DEFAULT_FOCUS_MS = 25 * MINUTE_MS;
  var DEFAULT_PAUSE_MS = 5 * MINUTE_MS;
  var MAX_DURATION_MS = 24 * 60 * MINUTE_MS;
  var STORAGE_KEY = 'pomodoro.previa.state.v1';
  var DEFAULT_SCREEN_MODE = 'keep-awake';
  var SCREEN_MODES = ['keep-awake', 'dim', 'allow-lock'];

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function isValidDuration(value) {
    return isFiniteNumber(value) && value > 0 && value <= MAX_DURATION_MS;
  }

  function isValidDurations(durations) {
    return Boolean(durations) &&
      typeof durations === 'object' &&
      isValidDuration(durations.focus) &&
      isValidDuration(durations.pause);
  }

  function isValidScreenMode(mode) {
    return typeof mode === 'string' && SCREEN_MODES.indexOf(mode) !== -1;
  }

  function standardDurations() {
    return { focus: DEFAULT_FOCUS_MS, pause: DEFAULT_PAUSE_MS };
  }

  function cloneSnapshot(snapshot) {
    return {
      durations: { focus: snapshot.durations.focus, pause: snapshot.durations.pause },
      screenMode: snapshot.screenMode,
      stage: snapshot.stage,
      status: snapshot.status,
      stageDuration: snapshot.stageDuration,
      endDate: snapshot.endDate,
      pausedRemaining: snapshot.pausedRemaining
    };
  }

  function initialSnapshot() {
    return {
      durations: standardDurations(),
      screenMode: DEFAULT_SCREEN_MODE,
      stage: 'focus',
      status: 'ready',
      stageDuration: DEFAULT_FOCUS_MS,
      endDate: null,
      pausedRemaining: null
    };
  }

  function snapshotsEqual(a, b) {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (!a.durations || !b.durations || typeof a.durations !== 'object' || typeof b.durations !== 'object') return false;
    return a.stage === b.stage &&
      a.status === b.status &&
      a.stageDuration === b.stageDuration &&
      a.endDate === b.endDate &&
      a.pausedRemaining === b.pausedRemaining &&
      a.screenMode === b.screenMode &&
      a.durations.focus === b.durations.focus &&
      a.durations.pause === b.durations.pause;
  }

  function parseMinutes(raw) {
    var text;
    if (typeof raw === 'string') {
      text = raw.trim();
    } else if (typeof raw === 'number' && Number.isInteger(raw)) {
      text = String(raw);
    } else {
      return null;
    }
    if (!/^[0-9]+$/.test(text)) return null;
    var value = Number(text);
    if (!Number.isInteger(value) || value < MIN_MINUTES || value > MAX_MINUTES) return null;
    return value;
  }

  function minutesToMs(minutes) {
    return minutes * MINUTE_MS;
  }

  function remainingMs(snapshot, nowMs) {
    switch (snapshot.status) {
      case 'ready':
        return Math.max(0, snapshot.stageDuration);
      case 'running':
        if (!isFiniteNumber(snapshot.endDate) || !isFiniteNumber(nowMs)) return 0;
        return Math.max(0, snapshot.endDate - nowMs);
      case 'paused':
        return Math.max(0, isFiniteNumber(snapshot.pausedRemaining) ? snapshot.pausedRemaining : 0);
      case 'ended':
      default:
        return 0;
    }
  }

  function formatCountdown(remaining) {
    var safe = isFiniteNumber(remaining) ? Math.max(0, remaining) : 0;
    var totalSeconds = Math.ceil(safe / SECOND_MS);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
  }

  // Aplica todas as transições devidas em nowMs. Não altera o objeto original;
  // devolve a mesma referência quando nada mudou.
  function advance(snapshot, nowMs) {
    if (snapshot.status !== 'running' || !isFiniteNumber(snapshot.endDate) || !isFiniteNumber(nowMs)) {
      return snapshot;
    }
    if (nowMs < snapshot.endDate) return snapshot;

    var next = cloneSnapshot(snapshot);

    if (snapshot.stage === 'focus') {
      var pauseEndsAt = snapshot.endDate + snapshot.durations.pause;
      next.stage = 'pause';
      next.stageDuration = snapshot.durations.pause;
      next.pausedRemaining = null;

      if (nowMs >= pauseEndsAt) {
        next.status = 'ended';
        next.endDate = null;
      } else {
        next.status = 'running';
        next.endDate = pauseEndsAt;
      }
      return next;
    }

    // Fim da pausa: aguarda um toque explícito em "Iniciar foco".
    next.stage = 'pause';
    next.status = 'ended';
    next.stageDuration = snapshot.durations.pause;
    next.endDate = null;
    next.pausedRemaining = null;
    return next;
  }

  function isAwaitingFocus(snapshot) {
    return snapshot.stage === 'pause' && snapshot.status === 'ended';
  }

  function canResetCurrentStage(snapshot) {
    return snapshot.status === 'running' || snapshot.status === 'paused';
  }

  function startFocus(snapshot, nowMs) {
    var canStart = (snapshot.stage === 'focus' && snapshot.status === 'ready') || isAwaitingFocus(snapshot);
    if (!canStart || !isValidDurations(snapshot.durations) || !isFiniteNumber(nowMs)) {
      return { snapshot: snapshot, applied: false };
    }
    var next = cloneSnapshot(snapshot);
    next.stage = 'focus';
    next.status = 'running';
    next.stageDuration = snapshot.durations.focus;
    next.pausedRemaining = null;
    next.endDate = nowMs + snapshot.durations.focus;
    return { snapshot: next, applied: true };
  }

  function startPause(snapshot, nowMs) {
    var canStart = snapshot.stage === 'pause' && snapshot.status === 'ready';
    if (!canStart || !isValidDurations(snapshot.durations) || !isFiniteNumber(nowMs)) {
      return { snapshot: snapshot, applied: false };
    }
    var next = cloneSnapshot(snapshot);
    next.stage = 'pause';
    next.status = 'running';
    next.stageDuration = snapshot.durations.pause;
    next.pausedRemaining = null;
    next.endDate = nowMs + snapshot.durations.pause;
    return { snapshot: next, applied: true };
  }

  function pause(snapshot, nowMs) {
    var advanced = advance(snapshot, nowMs);
    if (advanced.status !== 'running' || !isFiniteNumber(advanced.endDate) || !isFiniteNumber(nowMs)) {
      return { snapshot: advanced, applied: false };
    }
    var remaining = Math.max(0, advanced.endDate - nowMs);
    if (remaining <= 0) {
      return { snapshot: advanced, applied: false };
    }
    var next = cloneSnapshot(advanced);
    next.pausedRemaining = remaining;
    next.endDate = null;
    next.status = 'paused';
    return { snapshot: next, applied: true };
  }

  function resume(snapshot, nowMs) {
    if (snapshot.status !== 'paused' || !isValidDuration(snapshot.pausedRemaining) || !isFiniteNumber(nowMs)) {
      return { snapshot: snapshot, applied: false };
    }
    var next = cloneSnapshot(snapshot);
    next.endDate = nowMs + snapshot.pausedRemaining;
    next.pausedRemaining = null;
    next.status = 'running';
    return { snapshot: next, applied: true };
  }

  // Reiniciar é explícito: usa a duração configurada atual, do zero. Em etapa
  // correndo continua rodando; em etapa pausada volta à duração integral e
  // aguarda toque (ready) para iniciar. Não existe em ready/ended.
  function resetCurrentStage(snapshot, nowMs) {
    if (!canResetCurrentStage(snapshot) || !isFiniteNumber(nowMs)) {
      return { snapshot: snapshot, applied: false };
    }
    var duration = snapshot.stage === 'focus' ? snapshot.durations.focus : snapshot.durations.pause;
    if (!isValidDuration(duration)) {
      return { snapshot: snapshot, applied: false };
    }
    var next = cloneSnapshot(snapshot);
    next.stageDuration = duration;
    next.pausedRemaining = null;
    if (snapshot.status === 'paused') {
      next.status = 'ready';
      next.endDate = null;
      return { snapshot: next, applied: true };
    }
    next.status = 'running';
    next.endDate = nowMs + duration;
    return { snapshot: next, applied: true };
  }

  // Correção D1: reconcilia primeiro o relógio no instante efetivo nowMs.
  // A etapa que já começou conserva duração e restante; a configuração nova
  // vale apenas para a próxima etapa iniciada (ou para um Reiniciar explícito).
  function updateDurations(snapshot, focusMs, pauseMs, nowMs) {
    var reconciled = advance(snapshot, nowMs);
    var updated = { focus: focusMs, pause: pauseMs };
    if (!isValidDurations(updated)) {
      return { snapshot: reconciled, applied: false };
    }

    var next = cloneSnapshot(reconciled);
    next.durations = updated;
    if ((next.stage === 'focus' || next.stage === 'pause') && next.status === 'ready') {
      next.stageDuration = next.stage === 'focus' ? updated.focus : updated.pause;
    }
    if (next.stage === 'pause' && next.status === 'ended') {
      next.stageDuration = updated.pause;
    }
    return { snapshot: next, applied: true };
  }

  // Preferência de modo de tela salva junto às durações; valor desconhecido ou
  // ausente em dados antigos cai em Manter acesa.
  function setScreenMode(snapshot, mode) {
    if (!isValidScreenMode(mode)) {
      return { snapshot: snapshot, applied: false };
    }
    var next = cloneSnapshot(snapshot);
    next.screenMode = mode;
    return { snapshot: next, applied: true };
  }

  function fallbackStoppedState(stage, durations) {
    if (stage === 'focus') {
      return {
        durations: { focus: durations.focus, pause: durations.pause },
        screenMode: DEFAULT_SCREEN_MODE,
        stage: 'focus',
        status: 'ready',
        stageDuration: durations.focus,
        endDate: null,
        pausedRemaining: null
      };
    }
    return {
      durations: { focus: durations.focus, pause: durations.pause },
      screenMode: DEFAULT_SCREEN_MODE,
      stage: 'pause',
      status: 'ended',
      stageDuration: durations.pause,
      endDate: null,
      pausedRemaining: null
    };
  }

  // Repara dados carregados para que JSON inválido ou inconsistente nunca
  // produza contagem negativa ou estado impossível.
  function sanitize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return initialSnapshot();
    }
    if (raw.stage !== 'focus' && raw.stage !== 'pause') {
      return initialSnapshot();
    }
    if (raw.status !== 'ready' && raw.status !== 'running' && raw.status !== 'paused' && raw.status !== 'ended') {
      return initialSnapshot();
    }

    var safeDurations = isValidDurations(raw.durations)
      ? { focus: raw.durations.focus, pause: raw.durations.pause }
      : standardDurations();

    var clean = {
      durations: safeDurations,
      screenMode: isValidScreenMode(raw.screenMode) ? raw.screenMode : DEFAULT_SCREEN_MODE,
      stage: raw.stage,
      status: raw.status,
      stageDuration: raw.stageDuration,
      endDate: raw.endDate,
      pausedRemaining: raw.pausedRemaining
    };

    if (clean.status === 'ready') {
      // ready preserva a etapa (Foco pronto ou Pausa pronta) e fica parado.
      clean.stageDuration = clean.stage === 'focus' ? safeDurations.focus : safeDurations.pause;
      clean.endDate = null;
      clean.pausedRemaining = null;
      return clean;
    }

    if (clean.status === 'ended') {
      clean.stage = 'pause';
      clean.stageDuration = safeDurations.pause;
      clean.endDate = null;
      clean.pausedRemaining = null;
      return clean;
    }

    var fallbackDuration = clean.stage === 'focus' ? safeDurations.focus : safeDurations.pause;

    if (clean.status === 'running') {
      if (!isFiniteNumber(clean.endDate)) {
        var stoppedRunning = fallbackStoppedState(clean.stage, safeDurations);
        stoppedRunning.screenMode = clean.screenMode;
        return stoppedRunning;
      }
      if (!isValidDuration(clean.stageDuration)) {
        clean.stageDuration = fallbackDuration;
      }
      clean.pausedRemaining = null;
      return clean;
    }

    // paused
    if (!isFiniteNumber(clean.pausedRemaining) || clean.pausedRemaining <= 0) {
      var stoppedPaused = fallbackStoppedState(clean.stage, safeDurations);
      stoppedPaused.screenMode = clean.screenMode;
      return stoppedPaused;
    }
    if (!isValidDuration(clean.stageDuration)) {
      clean.stageDuration = Math.max(clean.pausedRemaining, fallbackDuration);
    }
    var upperBound = Math.min(clean.stageDuration, MAX_DURATION_MS);
    clean.pausedRemaining = Math.min(clean.pausedRemaining, upperBound);
    clean.endDate = null;
    return clean;
  }

  function createMemoryStore(initial) {
    var stored = initial === undefined ? null : initial;
    return {
      load: function () {
        return stored === null ? null : JSON.parse(JSON.stringify(stored));
      },
      save: function (snapshot) {
        stored = JSON.parse(JSON.stringify(snapshot));
      },
      peek: function () {
        return stored === null ? null : JSON.parse(JSON.stringify(stored));
      }
    };
  }

  function createLocalStorageStore(storage, key) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      throw new Error('Armazenamento local indisponível.');
    }
    var storageKey = key || STORAGE_KEY;
    return {
      key: storageKey,
      load: function () {
        var raw = storage.getItem(storageKey);
        if (raw === null || raw === undefined) return null;
        try {
          return JSON.parse(raw);
        } catch (_error) {
          // Dado corrompido equivale a ausente: recupera no estado seguro.
          return null;
        }
      },
      save: function (snapshot) {
        storage.setItem(storageKey, JSON.stringify(snapshot));
      }
    };
  }

  function errorMessage(error) {
    if (error && typeof error.message === 'string' && error.message.length > 0) {
      return error.message;
    }
    return 'Falha no armazenamento local.';
  }

  function createEngine(options) {
    var settings = options || {};
    var store = settings.store || createMemoryStore();
    var clock = typeof settings.now === 'function'
      ? settings.now
      : (typeof settings.now === 'number' ? function () { return settings.now; } : function () { return Date.now(); });

    function resolveNow(explicitNow) {
      return isFiniteNumber(explicitNow) ? explicitNow : clock();
    }

    var snapshot;
    var persistenceError = null;
    var rawLoaded = null;
    var loadFailed = false;

    try {
      rawLoaded = store.load();
    } catch (error) {
      loadFailed = true;
      persistenceError = errorMessage(error);
    }

    if (!loadFailed && rawLoaded !== null && rawLoaded !== undefined) {
      var sanitizedLoaded = sanitize(rawLoaded);
      snapshot = advance(sanitizedLoaded, resolveNow());
      if (!snapshotsEqual(sanitizedLoaded, snapshot) || !snapshotsEqual(rawLoaded, sanitizedLoaded)) {
        persist();
      }
    } else {
      snapshot = initialSnapshot();
    }

    function persist() {
      try {
        store.save(snapshot);
        persistenceError = null;
      } catch (error) {
        persistenceError = errorMessage(error);
      }
    }

    function applyResult(result, previous) {
      snapshot = result.snapshot;
      var changed = !snapshotsEqual(previous, snapshot);
      if (changed) persist();
      return result.applied;
    }

    return {
      get snapshot() {
        return cloneSnapshot(snapshot);
      },
      get persistenceError() {
        return persistenceError;
      },
      refresh: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        snapshot = advance(snapshot, now);
        var changed = !snapshotsEqual(previous, snapshot);
        if (changed) persist();
        return changed;
      },
      startFocus: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(startFocus(snapshot, now), previous);
      },
      startPause: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(startPause(snapshot, now), previous);
      },
      pause: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(pause(snapshot, now), previous);
      },
      resume: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(resume(snapshot, now), previous);
      },
      resetCurrentStage: function (atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(resetCurrentStage(snapshot, now), previous);
      },
      updateDurations: function (focusMs, pauseMs, atMs) {
        var now = resolveNow(atMs);
        var previous = snapshot;
        return applyResult(updateDurations(snapshot, focusMs, pauseMs, now), previous);
      },
      setScreenMode: function (mode) {
        var previous = snapshot;
        return applyResult(setScreenMode(snapshot, mode), previous);
      }
    };
  }

  return {
    DEFAULTS: Object.freeze({
      focusMs: DEFAULT_FOCUS_MS,
      pauseMs: DEFAULT_PAUSE_MS,
      maxDurationMs: MAX_DURATION_MS,
      minMinutes: MIN_MINUTES,
      maxMinutes: MAX_MINUTES,
      storageKey: STORAGE_KEY,
      defaultScreenMode: DEFAULT_SCREEN_MODE,
      screenModes: Object.freeze(SCREEN_MODES.slice())
    }),
    initialSnapshot: initialSnapshot,
    cloneSnapshot: cloneSnapshot,
    snapshotsEqual: snapshotsEqual,
    sanitize: sanitize,
    parseMinutes: parseMinutes,
    minutesToMs: minutesToMs,
    remainingMs: remainingMs,
    formatCountdown: formatCountdown,
    advance: advance,
    startFocus: startFocus,
    startPause: startPause,
    pause: pause,
    resume: resume,
    resetCurrentStage: resetCurrentStage,
    updateDurations: updateDurations,
    setScreenMode: setScreenMode,
    isValidScreenMode: isValidScreenMode,
    isAwaitingFocus: isAwaitingFocus,
    canResetCurrentStage: canResetCurrentStage,
    createMemoryStore: createMemoryStore,
    createLocalStorageStore: createLocalStorageStore,
    createEngine: createEngine
  };
});
