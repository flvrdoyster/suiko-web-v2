(function () {
  'use strict';

  var muted = false;

  function gains() {
    var list = [];
    if (window.myApp && myApp.gainNode) list.push(myApp.gainNode);
    if (window.SuikoMidi && SuikoMidi.getGain && SuikoMidi.getGain()) list.push(SuikoMidi.getGain());
    return list;
  }

  function applyMute() {
    gains().forEach(function (g) { g.gain.value = muted ? 0 : 1; });
  }

  var isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var wasHidden = false;
  var cycleTimer = 0;

  function contexts() {
    var list = [];
    if (window.myApp && myApp.audioContext) list.push(myApp.audioContext);
    var midi = window.SuikoMidi && SuikoMidi.getGain && SuikoMidi.getGain();
    if (midi && midi.context) list.push(midi.context);
    var sdl = window.Module && Module.SDL2;
    if (sdl && sdl.audioContext) list.push(sdl.audioContext);
    return list;
  }

  function ignoreRejection(promise) {
    if (promise && promise.catch) promise.catch(function () {});
  }

  function unlockAudioContexts() {
    contexts().forEach(function (ctx) { ignoreRejection(ctx.resume()); });
  }

  function cycleContexts() {
    clearTimeout(cycleTimer);
    contexts().forEach(function (ctx) { ignoreRejection(ctx.suspend()); });
    cycleTimer = setTimeout(function () {
      cycleTimer = 0;
      unlockAudioContexts();
    }, 300);
  }

  function revivePcmPlayer() {
    if (!window.myApp || !myApp.audioContext || !myApp.pcmPlayer || !myApp.gainNode) return;
    var oldNode = myApp.pcmPlayer;
    var handler = oldNode.onaudioprocess;
    var bufferSize = oldNode.bufferSize;
    oldNode.disconnect();
    oldNode.onaudioprocess = null;
    var fresh = myApp.audioContext.createScriptProcessor(bufferSize, 2, 2);
    fresh.onaudioprocess = handler;
    fresh.connect(myApp.gainNode);
    myApp.pcmPlayer = fresh;
  }

  var muteShown = false;
  function showMuteButton() {
    if (muteShown) return;
    var btn = document.getElementById('btn-mute');
    if (btn && gains().length) { btn.style.display = ''; muteShown = true; applyMute(); }
  }

  window.resumeAudio = function () {
    unlockAudioContexts();
    showMuteButton();
  };

  function onReturn() {
    if (isIOS && wasHidden && !document.hidden) {
      wasHidden = false;
      cycleContexts();
    }
    if (cycleTimer) showMuteButton();
    else resumeAudio();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { wasHidden = true; return; }
    onReturn();
    revivePcmPlayer();
  });
  window.addEventListener('pageshow', function () {
    onReturn();
    revivePcmPlayer();
  });
  window.addEventListener('focus', function () {
    if (cycleTimer) showMuteButton();
    else resumeAudio();
  });
  document.addEventListener('click', resumeAudio);
  document.addEventListener('keydown', resumeAudio);
  document.addEventListener('touchstart', resumeAudio, { passive: true });
  document.addEventListener('touchend', resumeAudio, { passive: true });

  function initMute() {
    var btn = document.getElementById('btn-mute');
    if (!btn) return;
    var SVG_ON = '<svg aria-hidden="true" viewBox="0 0 49.13 70.14" height="22"><path fill="currentColor" d="M7.43,68.29c-2.31-1.26-4.13-3.01-5.45-5.25s-1.98-4.77-1.98-7.58.65-5.41,1.96-7.62c1.3-2.21,3.12-3.93,5.45-5.14,2.33-1.22,4.96-1.82,7.89-1.82s5.45.59,7.73,1.76l-.09-42.63h26.19v14.77h-18.72v40.69c0,2.81-.65,5.34-1.96,7.58-1.3,2.24-3.1,3.99-5.38,5.25s-4.88,1.87-7.78,1.85c-2.93.03-5.55-.59-7.87-1.85Z"/></svg>';
    var SVG_OFF = '<svg aria-hidden="true" viewBox="0 0 56.02 70.14" height="22"><rect fill="currentColor" x="26.51" y="-3.04" width="3" height="76.23" transform="translate(-16.59 30.08) rotate(-45)"/><polygon fill="currentColor" points="33.86 35.68 33.86 14.77 52.58 14.77 52.58 0 26.38 0 26.44 28.27 33.86 35.68"/><path fill="currentColor" d="M26.47,42.63c-2.29-1.17-4.86-1.76-7.73-1.76s-5.56.61-7.89,1.82c-2.33,1.22-4.15,2.93-5.45,5.14-1.3,2.21-1.96,4.75-1.96,7.62s.66,5.34,1.98,7.58,3.13,3.99,5.45,5.25c2.31,1.26,4.94,1.87,7.87,1.85,2.9.03,5.49-.59,7.78-1.85s4.08-3.01,5.38-5.25c1.3-2.24,1.96-4.77,1.96-7.58v-9.12l-7.39-7.39v3.68Z"/></svg>';
    btn.addEventListener('click', function () {
      muted = !muted;
      btn.innerHTML = muted ? SVG_OFF : SVG_ON;
      btn.setAttribute('aria-pressed', String(muted));
      applyMute();
      btn.blur();
    });
  }

  document.addEventListener('DOMContentLoaded', initMute);
})();
