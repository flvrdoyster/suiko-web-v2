(function () {
  'use strict';
  var LOAD_LINE = {
    kr: 'load=c:\\gense\\hwanse.exe',
    jp: 'load=c:\\gensejp\\gense.exe',
  };

  function view(path) {
    var node = Module.FS.lookupPath(path).node;
    if (node.contents && node.contents.subarray) return node.contents.subarray(0, node.usedBytes);
    return Module.FS.readFile(path);
  }

  function patchLanguage(baseName) {
    var lang = window.SUIKO_LANG;
    var line = LOAD_LINE[lang];
    if (!line) { console.warn('[suiko-lang] unknown SUIKO_LANG:', lang); return; }
    var path = '/' + baseName + '.img';
    var img = view(path);
    var ctx = Fat16.openImage(img);
    var windowsDir = Fat16.resolveDir(ctx, 'WINDOWS');
    var entry = Fat16.listDir(ctx, windowsDir).find(function (e) { return e.shortName.toUpperCase() === 'WIN.INI'; });
    var text = new TextDecoder('latin1').decode(Fat16.readFileEntry(ctx, entry));
    var replaced = text.replace(/load=.*/i, line);
    var res = Fat16.injectDirFiles(img, 'WINDOWS', [
      { name: 'WIN.INI', data: new TextEncoder().encode(replaced) },
    ]);
    if (res.skipped.length) { console.warn('[suiko-lang] WIN.INI not patched:', res.skipped); return; }
    Module.FS.writeFile(path, res.image, { canOwn: true });
    console.log('[suiko-lang] WIN.INI load= set for', lang, '->', line);
  }

  window.SuikoLang = { patchLanguage: patchLanguage };
  window.SuikoImage = { view: view };
})();
