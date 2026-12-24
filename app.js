(function () {
  'use strict';

  var Core = window.PomodoroCore;
  var STORAGE_ERROR_TEXT = 'Não foi possível salvar o estado local.';
  var INVALID_DURATIONS_TEXT = 'Informe minutos inteiros entre 1 e 180 em cada campo.';
  var APPLIED_NOT_SAVED_TEXT = 'Durações aplicadas, mas não foi possível salvar localmente.';

  function byId(id) {
    return document.getElementById(id);
  }

  var app = byId('app');
  var stageLabel = byId('stageLabel');
  var settingsButton = byId('settingsButton');
  var timeLabel = byId('timeLabel');
  var statusLabel = byId('statusLabel');
  var durationsSummary = byId('durationsSummary');
  var persistenceError = byId('persistenceError');
  var primaryButton = byId('primaryButton');
  var resetButton = byId('resetButton');
  var installHint = byId('installHint');

  var settingsDialog = byId('settingsDialog');
  var closeSettingsButton = byId('closeSettingsButton');
  var settingsForm = byId('settingsForm');
  var focusMinutesField = byId('focusMinutesField');
  var pauseMinutesField = byId('pauseMinutesField');
  var settingsMessage = byId('settingsMessage');
  var saveDurationsButton = byId('saveDurationsButton');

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

  function render() {
    var snapshot = engine.snapshot;
    var now = Date.now();

    app.dataset.stage = snapshot.stage;
    app.dataset.status = snapshot.status;

    setText(stageLabel, stageTitle(snapshot));
    setText(timeLabel, Core.formatCountdown(Core.remainingMs(snapshot, now)));
    setText(statusLabel, statusText(snapshot));
    setText(
      durationsSummary,
      'Foco ' + durationMinutes(snapshot.durations.focus) + ' min · Pausa ' + durationMinutes(snapshot.durations.pause) + ' min'
    );
    setText(primaryButton, primaryActionTitle(snapshot));

    resetButton.hidden = !Core.canResetCurrentStage(snapshot);

    var hasError = Boolean(engine.persistenceError);
    persistenceError.hidden = !hasError;
    setText(persistenceError, hasError ? STORAGE_ERROR_TEXT : '');
  }

  function refresh() {
    engine.refresh();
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

  function openSettings() {
    var snapshot = engine.snapshot;
    clearSettingsError();
    focusMinutesField.value = String(durationMinutes(snapshot.durations.focus));
    pauseMinutesField.value = String(durationMinutes(snapshot.durations.pause));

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
    render();
  }

  function handleReset() {
    var previous = engine.snapshot;
    engine.resetCurrentStage();
    render();
    if (previous.status === 'paused' && resetButton.hidden) {
      primaryButton.focus();
    }
  }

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
    var applied = engine.updateDurations(
      Core.minutesToMs(focusMinutes),
      Core.minutesToMs(pauseMinutes)
    );
    render();

    if (!applied) {
      showSettingsError(INVALID_DURATIONS_TEXT);
      return;
    }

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
    if (!document.hidden) refresh();
  });
  window.addEventListener('pageshow', refresh);
  window.addEventListener('focus', refresh);

  updateInstallHint();
  render();
  window.setInterval(refresh, 250);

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
