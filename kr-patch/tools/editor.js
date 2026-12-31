#!/usr/bin/env node
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const TRANS_PATH = path.join(__dirname, '../translation/translation.json');
const REVIEW_PATH = path.join(__dirname, '../translation/review/suiko.md');
const BUILD_JS = path.join(__dirname, 'build.js');
const INJECT_JS = path.join(__dirname, 'inject.js');
const MAKE_PATCH_JS = path.join(__dirname, 'make-patch.js');
const PATCH_TEST_JS = path.join(ROOT, 'test/patch.test.js');
const BUILD_EXE = path.join(ROOT, 'kr-patch/build/HWANSE.EXE');
const BUILD_IMG = path.join(ROOT, 'kr-patch/build/final-shared.img');
const DOCS_IMG = path.join(ROOT, 'docs/final-shared.img');
const PATCH_DATA = path.join(ROOT, 'docs/patch-data.js');
const HTML_PATH = path.join(__dirname, 'editor.html');

const HWANSE_TEXT = require('./hwanse-text.js');
const HWANSE_NAMES = require('./hwanse-names.js');
const F = require('../../src/fat16.js');

const GULIMCHE_INDEX = 1;
const PORT = parseInt(process.argv[2], 10) || 8182;

function loadTranslation() {
  return JSON.parse(fs.readFileSync(TRANS_PATH, 'utf8'));
}
function translationForEditor() {
  const t = loadTranslation();
  for (const e of t.dialogue) if (HWANSE_TEXT.MOVED_LINES.has(e.offset)) e.maxLength = HWANSE_TEXT.maxUnitLength([e]);
  return t;
}
function writeAtomic(file, text) {
  if (fs.readFileSync(file, 'utf8') === text) return;
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function trimPad(s) { return s.replace(/　+$/u, ''); }

function encodeFor(section, text) {
  const encode = section === 'labels' ? HWANSE_NAMES.encodeCp949 : HWANSE_TEXT.encodeCp949;
  return encode(text);
}

function padToFit(section, text, need) {
  const shortfall = need - encodeFor(section, text).length;
  if (shortfall <= 0 || shortfall % 2 !== 0) return text;
  return text + '　'.repeat(shortfall / 2);
}

function applyEdits(t, edits) {
  const results = {};
  const priorFixed = new Map();
  const byOffset = {};
  for (const section of ['dialogue', 'labels']) {
    byOffset[section] = new Map(t[section].map((e) => [e.offset, e]));
  }

  for (const { key, section, offset, fixed } of edits) {
    const entry = byOffset[section] && byOffset[section].get(offset);
    if (!entry) {
      results[key] = { ok: false, error: '항목을 찾을 수 없음' };
      continue;
    }
    const unitChecked = section === 'dialogue' && entry.table != null;
    let toSave = fixed || '';
    if (toSave) {
      try {
        if (!unitChecked) toSave = padToFit(section, toSave, entry.length);
        const got = encodeFor(section, toSave).length;
        if (!unitChecked && got !== entry.length) {
          results[key] = { ok: false, error: `길이 ${got}/${entry.length}바이트` };
          continue;
        }
      } catch (err) {
        results[key] = { ok: false, error: String(err.message || err) };
        continue;
      }
      const same = unitChecked ? toSave === entry.text : trimPad(toSave) === trimPad(entry.text);
      if (same) toSave = '';
    }
    if (unitChecked) priorFixed.set(key, entry.fixed);
    entry.fixed = toSave;
    results[key] = { ok: true, fixed: toSave };
  }

  if (priorFixed.size) {
    const tableLines = t.dialogue.filter((e) => e.table != null).sort((a, b) => a.offset - b.offset);
    for (const unit of HWANSE_TEXT.tableUnits(tableLines)) {
      const edited = unit.filter((e) => priorFixed.has(`dialogue:${e.offset}`));
      if (!edited.length) continue;
      const need = unit.reduce((s, e) => s + e.length, 0);
      const got = unit.reduce((s, e) => s + encodeFor('dialogue', e.fixed || e.text).length, 0);
      if (HWANSE_TEXT.unitFits(unit, got)) continue;
      for (const e of edited) {
        const key = `dialogue:${e.offset}`;
        e.fixed = priorFixed.get(key);
        results[key] = { ok: false, error: `단위 합계 ${got}/${got > need ? HWANSE_TEXT.maxUnitLength(unit) : need}바이트 (${unit.length}줄)` };
      }
    }
  }
  return results;
}

const REVIEW_FIELDS = { 현재: 'current', 제안: 'suggestion', 근거: 'basis', 결과: 'result' };

function parseReview(lines) {
  const items = [];
  let cur = null;
  lines.forEach((line, i) => {
    const head = line.match(/^\*\*`(.+?)`\*\* · (.*?) · `([상중하])`/);
    if (head) {
      const keys = [];
      for (const [, section, offs] of head[1].matchAll(/(dialogue|labels):(\d+(?:·\d+)*)/g)) {
        for (const o of offs.split('·')) keys.push(`${section}:${o}`);
      }
      cur = { loc: head[1], speaker: head[2], grade: head[3], keys: [...new Set(keys)], lastLine: i };
      items.push(cur);
      return;
    }
    if (line.startsWith('#')) cur = null;
    const field = line.match(/^- (현재|제안|근거|결과): ?(.*?)[ \t\r]*$/);
    if (cur && field) {
      cur[REVIEW_FIELDS[field[1]]] = field[2];
      cur.lastLine = i;
      if (field[1] === '결과') cur.resultLine = i;
    }
  });
  return items;
}

function loadReview() {
  if (!fs.existsSync(REVIEW_PATH)) return [];
  return parseReview(fs.readFileSync(REVIEW_PATH, 'utf8').split('\n'))
    .map(({ lastLine, resultLine, ...item }) => item);
}

function setReviewSkip({ loc, current, suggestion, skip }) {
  const changed = { ok: false, message: '검토 문서가 바뀌었습니다 — 페이지를 새로고침하세요' };
  if (!fs.existsSync(REVIEW_PATH)) return changed;
  const lines = fs.readFileSync(REVIEW_PATH, 'utf8').split('\n');
  const found = parseReview(lines).filter((it) =>
    it.loc === loc && it.current === current && it.suggestion === suggestion);
  if (found.length > 1) return { ok: false, message: '위치와 문구가 같은 항목이 둘 이상이라 표시하지 못했습니다' };
  if (!found.length || (found[0].result && found[0].result !== '기각')) return changed;
  const { result, lastLine, resultLine } = found[0];
  if (skip && result !== '기각') {
    const eol = lines[lastLine].endsWith('\r') ? '\r' : '';
    if (resultLine === undefined) lines.splice(lastLine + 1, 0, '- 결과: 기각' + eol);
    else lines[resultLine] = '- 결과: 기각' + eol;
  } else if (!skip && result === '기각') {
    lines.splice(resultLine, 1);
  }
  writeAtomic(REVIEW_PATH, lines.join('\n'));
  return { ok: true, result: skip ? '기각' : '' };
}

function runNode(script) {
  try {
    return { ok: true, out: execFileSync('node', [script], { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024 }) };
  } catch (e) {
    const lines = ((e.stdout || '') + (e.stderr || '')).split('\n').filter(Boolean);
    return { ok: false, error: lines.find((l) => l.startsWith('FAIL')) || lines.pop() || String(e.message || e) };
  }
}

function build() {
  const r = runNode(BUILD_JS);
  if (!r.ok) return { ok: false, message: `빌드 실패: ${r.error}` };
  const m = r.out.match(/applied: (\d+) dialogue entries, (\d+) label entries/);
  return { ok: true, message: m ? `빌드 완료 — 대사 ${m[1]}건·레이블 ${m[2]}건 반영` : '반영할 항목 없음' };
}

function buildStale() {
  if (!fs.existsSync(BUILD_EXE)) return true;
  return fs.statSync(BUILD_EXE).mtimeMs < fs.statSync(TRANS_PATH).mtimeMs;
}

function bundle() {
  if (buildStale()) return { ok: false, message: '빌드를 먼저 실행하세요' };
  const r = runNode(INJECT_JS);
  if (!r.ok) return { ok: false, message: `번들 실패: ${r.error}` };
  const m = r.out.match(/\((\d+) bytes gzip\)/);
  return { ok: true, message: `번들 완료${m ? ` — ${(m[1] / 1048576).toFixed(1)}MB` : ''}` };
}

function bundleStale() {
  if (!fs.existsSync(BUILD_IMG)) return true;
  const view = F.openImage(new Uint8Array(zlib.gunzipSync(fs.readFileSync(BUILD_IMG))));
  const entry = F.listDir(view, F.resolveDir(view, 'GENSE')).find((e) => e.shortName.toUpperCase() === 'HWANSE.EXE');
  return !entry || Buffer.compare(Buffer.from(F.readFileEntry(view, entry)), fs.readFileSync(BUILD_EXE)) !== 0;
}

function deploy() {
  if (buildStale()) return { ok: false, message: '빌드를 먼저 실행하세요' };
  if (bundleStale()) return { ok: false, message: '번들을 먼저 실행하세요' };
  const prior = fs.readFileSync(PATCH_DATA);
  for (const [script, label] of [[MAKE_PATCH_JS, '패치 데이터 생성'], [PATCH_TEST_JS, '패치 검사']]) {
    const r = runNode(script);
    if (r.ok) continue;
    fs.writeFileSync(PATCH_DATA, prior);
    return { ok: false, message: `${label} 실패: ${r.error}` };
  }
  fs.copyFileSync(BUILD_IMG, DOCS_IMG);
  return { ok: true, message: '배포 준비 완료 — docs/ 갱신, 커밋은 따로' };
}

function fixCmapEnd(cmap) {
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const sub = cmap.readUInt32BE(4 + 8 * i + 4);
    if (cmap.readUInt16BE(sub) !== 4) continue;
    const segX2 = cmap.readUInt16BE(sub + 6);
    const last = sub + 16 + segX2 + segX2 - 2;
    if (cmap.readUInt16BE(last) !== 0xFFFF) continue;
    cmap.writeUInt16BE(1, last + segX2);
    cmap.writeUInt16BE(0, last + 2 * segX2);
  }
  return cmap;
}

let gulimche = null;
function loadGulimche() {
  if (gulimche) return gulimche;
  const view = F.openImage(new Uint8Array(zlib.gunzipSync(fs.readFileSync(DOCS_IMG))));
  const entry = F.listDir(view, F.resolveDir(view, 'WINDOWS/FONTS')).find((e) => e.shortName.toUpperCase() === 'GULIM.TTC');
  const ttc = Buffer.from(F.readFileEntry(view, entry));
  const face = ttc.readUInt32BE(12 + 4 * GULIMCHE_INDEX);
  const count = ttc.readUInt16BE(face + 4);
  const head = Buffer.from(ttc.subarray(face, face + 12 + 16 * count));
  const parts = [head];
  let pos = head.length;
  for (let i = 0; i < count; i++) {
    const rec = 12 + 16 * i;
    const start = head.readUInt32BE(rec + 8);
    const size = head.readUInt32BE(rec + 12);
    head.writeUInt32BE(pos, rec + 8);
    const table = Buffer.from(ttc.subarray(start, start + size));
    if (head.toString('latin1', rec, rec + 4) === 'cmap') fixCmapEnd(table);
    parts.push(table, Buffer.alloc(-size & 3));
    pos += size + (-size & 3);
  }
  return gulimche = Buffer.concat(parts);
}

function send(res, status, body, contentType) {
  res.writeHead(status, { 'Content-Type': contentType || 'application/json; charset=utf-8' });
  const raw = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.end(raw);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const ACTIONS = { '/api/build': build, '/api/bundle': bundle, '/api/deploy': deploy };

async function handle(req, res) {
  try {
    const { pathname } = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === 'GET') {
      if (pathname === '/') return send(res, 200, fs.readFileSync(HTML_PATH), 'text/html; charset=utf-8');
      if (pathname === '/gulimche.ttf') return send(res, 200, loadGulimche(), 'font/ttf');
      if (pathname === '/api/translation') return send(res, 200, translationForEditor());
      if (pathname === '/api/review') return send(res, 200, { items: loadReview() });
    }

    if (req.method === 'POST') {
      if (pathname === '/api/save') {
        const { edits } = JSON.parse(await readBody(req));
        const t = loadTranslation();
        const results = applyEdits(t, edits);
        if (Object.values(results).some((r) => r.ok)) writeAtomic(TRANS_PATH, JSON.stringify(t, null, 2));
        return send(res, 200, { results });
      }
      if (pathname === '/api/review-skip') return send(res, 200, setReviewSkip(JSON.parse(await readBody(req))));
      if (ACTIONS[pathname]) return send(res, 200, ACTIONS[pathname]());
    }

    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: String(e && e.stack || e) });
  }
}

if (require.main === module) {
  const server = http.createServer(handle);
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.error(`포트 ${PORT}이 사용 중입니다. 다른 번호를 주세요: node kr-patch/tools/editor.js ${PORT + 1}`);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`kr-patch editor: http://localhost:${PORT}`);
  });
}

module.exports = { handle };
