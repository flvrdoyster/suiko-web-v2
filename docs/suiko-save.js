(function () {
  'use strict';
  var DB_NAME = 'suiko-web-v2';
  var STORE = 'saves';
  var KEY = 'savedata';
  var SAVE_DIR_BY_LANG = { kr: 'GENSE/SAVEDATA', jp: 'GENSEJP/SAVEDATA' };
  var POLL_MS = 8000;

  function saveDir() { return SAVE_DIR_BY_LANG[window.SUIKO_LANG] || SAVE_DIR_BY_LANG.kr; }

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function (e) { e.target.result.createObjectStore(STORE); };
      req.onsuccess = function (e) { resolve(e.target.result); };
      req.onerror = function (e) { reject(e.target.error); };
    });
  }
  function idbGet(db, key) {
    return new Promise(function (resolve, reject) {
      var r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = function (e) { resolve(e.target.result); };
      r.onerror = function (e) { reject(e.target.error); };
    });
  }
  function idbPut(db, key, val) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function (e) { reject(e.target.error); };
      tx.onabort = function () { reject(tx.error); };
    });
  }

  var db = null;
  function ensureDB() { return db ? Promise.resolve(db) : openDB().then(function (d) { db = d; return d; }); }

  function imgPath(baseName) { return '/' + baseName + '.img'; }

  function imageView(baseName) {
    var node = Module.FS.lookupPath(imgPath(baseName)).node;
    if (node.contents && node.contents.subarray) return node.contents.subarray(0, node.usedBytes);
    return Module.FS.readFile(imgPath(baseName));
  }

  function checksum(files) {
    var s = 0;
    files.forEach(function (f) {
      for (var i = 0; i < f.name.length; i++) s = (s + f.name.charCodeAt(i)) >>> 0;
      var d = f.data;
      for (var j = 0; j < d.length; j++) s = (s * 31 + d[j]) >>> 0;
    });
    return s;
  }

  function injectSaveData(baseName) {
    return ensureDB().then(function (d) {
      return idbGet(d, KEY);
    }).then(function (saved) {
      var path = imgPath(baseName);
      var img = Module.FS.readFile(path);
      if (!saved || !saved.length) {
        lastChecksum = checksum(Fat16.extractDirFiles(img, saveDir()));
        return;
      }
      var files = saved.map(function (f) {
        return { name: f.name, data: new Uint8Array(f.data), times: f.times ? new Uint8Array(f.times) : null };
      });
      var res = Fat16.injectDirFiles(img, saveDir(), files);
      if (res.skipped.length) throw new Error('skipped: ' + res.skipped.join(','));
      Module.FS.writeFile(path, res.image);
      lastChecksum = checksum(Fat16.extractDirFiles(res.image, saveDir()));
      console.log('[suiko-save] restored', files.length, 'save files');
      if (window.showToast) window.showToast('세이브 데이터를 복원했습니다.');
      track('save_restored');
    }).catch(function (e) {
      restoreFailed = true;
      console.warn('[suiko-save] inject failed', e);
      if (window.showToast) window.showToast('세이브 데이터를 불러오지 못했습니다. 지금 저장하면 보존되지 않으니 새로고침해 주세요.', 10000);
    });
  }

  var restoreFailed = false;
  var saveFailed = false;
  var lastChecksum = null;
  var savedOnce = false;

  function track(name) { (window.dataLayer = window.dataLayer || []).push({ event: name, game: window.GAME }); }

  function capture(baseName) {
    if (restoreFailed) return Promise.resolve();
    var files;
    try {
      var img = imageView(baseName);
      files = Fat16.extractDirFiles(img, saveDir());
    } catch (e) { return Promise.resolve(); }
    var csum = checksum(files);
    if (csum === lastChecksum) return Promise.resolve();
    lastChecksum = csum;
    var stored = files.map(function (f) {
      return {
        name: f.name,
        data: f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength),
        times: f.times ? f.times.buffer.slice(f.times.byteOffset, f.times.byteOffset + f.times.byteLength) : null,
      };
    });
    return ensureDB().then(function (d) { return idbPut(d, KEY, stored); })
      .then(function () {
        saveFailed = false;
        console.log('[suiko-save] saved', files.length, 'files');
        if (window.showToast) window.showToast('세이브 데이터가 저장되었습니다.');
        if (files.length && !savedOnce) {
          savedOnce = true;
          track('save_created');
          if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
        }
      })
      .catch(function (e) {
        console.warn('[suiko-save] save failed', e);
        db = null;
        if (lastChecksum === csum) lastChecksum = null;
        if (!saveFailed && window.showToast) window.showToast('세이브 데이터를 저장하지 못했습니다. 다시 시도합니다.', 5000);
        saveFailed = true;
      });
  }

  var timer = null;
  function startAutoSave(baseName) {
    if (timer) return;
    timer = setInterval(function () { capture(baseName); }, POLL_MS);
    window.addEventListener('pagehide', function () { capture(baseName); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') capture(baseName);
    });
    window.addEventListener('beforeunload', function () { capture(baseName); });
  }

  window.SuikoSave = { injectSaveData: injectSaveData, startAutoSave: startAutoSave, saveNow: capture };
})();
