'use strict';
/* Image Tools - everything runs in the browser, files are never uploaded. */

const $ = (id) => document.getElementById(id);
let uid = 0;

const state = {
  files: [],          // { id, name, blob, img, width, height, size, type, edited, caption }
  activeId: null,
  work: document.createElement('canvas'),
  orig: document.createElement('canvas'),
  exportFormat: 'png',
  exportQuality: 0.92,
  tool: null,
  cropRatio: null,
  pfBg: '#d32f2f',
  bfBg: '#d32f2f',
  smPreset: null,
  faviconBlobs: null,
};

const TOOL_LABELS = {
  compress: 'Compress', resize: 'Resize', upscale: 'Upscale', convert: 'Convert',
  svg: 'SVG to PNG', crop: 'Crop', rotate: 'Rotate', watermark: 'Watermark',
  sensor: 'Censor', bgremove: 'Remove Background', heic: 'HEIC to JPG',
  eps: 'EPS to PNG', photopea: 'Edit in Photopea', pasfoto: 'Passport Photo', bgfoto: 'Change Passport Photo Background',
  qr: 'QR Code', merge: 'Merge Images', sosmed: 'Social Media Sizes',
  metadata: 'Remove Metadata', favicon: 'Favicon', signature: 'Transparent Signature',
  a4: 'A4 Photo Report', pattern: 'Pattern Generator',
};

/* ---------- util ---------- */
function fmtBytes(n) {
  if (!isFinite(n) || n < 0) return '-';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}
function showStatus(msg, type) {
  const el = $('status');
  el.textContent = msg || '';
  el.className = 'status' + (type ? ' ' + type : '');
}
function extFor(format) { return format === 'jpeg' ? 'jpg' : format; }
function baseName(name) { return (name || 'image').replace(/\.[^.]+$/, ''); }
function copyCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
function flattenCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(src, 0, 0);
  return c;
}
function canvasToBlob(canvas, format, quality) {
  return new Promise((resolve, reject) => {
    const type = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const src = format === 'jpeg' ? flattenCanvas(canvas) : canvas;
    src.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('failed to create the file.'));
    }, type, format === 'png' ? undefined : quality);
  });
}
function workToBlob(format, quality) { return canvasToBlob(state.work, format, quality); }
function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('the image file could not be read.')); };
    img.src = url;
  });
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------- SVG ---------- */
function svgToBlob(text, targetWidth) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  let aspect = 1;
  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const p = vb.trim().split(/[\s,]+/).map(Number);
    if (p.length === 4 && p[2] > 0 && p[3] > 0) aspect = p[2] / p[3];
  } else {
    const w = parseFloat(svg.getAttribute('width'));
    const h = parseFloat(svg.getAttribute('height'));
    if (w > 0 && h > 0) aspect = w / h;
  }
  const W = Math.max(16, Math.round(targetWidth || 1024));
  const H = Math.max(1, Math.round(W / aspect));
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  const out = new XMLSerializer().serializeToString(doc);
  return new Blob([out], { type: 'image/svg+xml' });
}

/* ---------- incoming files ---------- */
function activeEntry() {
  return state.files.find((f) => f.id === state.activeId) || null;
}
function makeEntry(name, blob, img) {
  return {
    id: ++uid, name, blob, img,
    width: img.naturalWidth, height: img.naturalHeight,
    size: blob.size, type: blob.type || 'image/png',
    edited: null, caption: '',
  };
}
async function fileToEntry(file) {
  const name = file.name || 'image';
  const lower = name.toLowerCase();
  if (/\.(heic|heif)$/.test(lower) || file.type === 'image/heic' || file.type === 'image/heif') {
    if (typeof heic2any === 'undefined') throw new Error('the HEIC library has not loaded yet. Check your internet connection, then reload the page.');
    const out = await heic2any({ blob: file, toType: 'image/png' });
    const blob = Array.isArray(out) ? out[0] : out;
    const img = await loadImage(blob);
    return makeEntry(name.replace(/\.(heic|heif)$/i, '.png'), blob, img);
  }
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(lower)) {
    const text = await file.text();
    const blob = svgToBlob(text, 1024);
    const img = await loadImage(blob);
    return makeEntry(name, blob, img);
  }
  if (!file.type || !file.type.startsWith('image/')) throw new Error('not an image file.');
  const img = await loadImage(file);
  return makeEntry(name, file, img);
}
async function addFiles(list) {
  const arr = Array.from(list || []);
  if (!arr.length) return;
  for (const file of arr) {
    try {
      const entry = await fileToEntry(file);
      if (entry) state.files.push(entry);
    } catch (err) {
      showStatus('Failed to load ' + file.name + ': ' + (err && err.message ? err.message : 'file not supported.'), 'err');
    }
  }
  renderFileList();
  renderA4Captions();
  if (!state.activeId && state.files.length) setActive(state.files[0].id);
  else updatePreview();
}
function renderFileList() {
  const wrap = $('fileList');
  wrap.innerHTML = '';
  state.files.forEach((f) => {
    const chip = document.createElement('div');
    chip.className = 'file-chip' + (f.id === state.activeId ? ' active' : '');
    const thumb = document.createElement('img');
    thumb.src = URL.createObjectURL(f.blob);
    thumb.alt = f.name;
    const label = document.createElement('span');
    label.textContent = f.name + ' (' + f.width + 'x' + f.height + ')';
    const rm = document.createElement('button');
    rm.type = 'button'; rm.className = 'rm'; rm.textContent = 'x';
    rm.title = 'Remove this file';
    rm.addEventListener('click', (ev) => { ev.stopPropagation(); removeFile(f.id); });
    chip.appendChild(thumb); chip.appendChild(label); chip.appendChild(rm);
    chip.addEventListener('click', () => setActive(f.id));
    wrap.appendChild(chip);
  });
}
function removeFile(id) {
  const idx = state.files.findIndex((f) => f.id === id);
  if (idx < 0) return;
  state.files.splice(idx, 1);
  if (state.activeId === id) {
    state.activeId = null;
    if (state.files.length) setActive(state.files[0].id);
    else {
      state.work.width = 0; state.work.height = 0;
      $('previewWrap').hidden = true;
      $('noImageHint').hidden = false;
      $('imgInfo').textContent = '';
    }
  }
  renderFileList();
  renderA4Captions();
}
function stashWork() {
  const e = activeEntry();
  if (e) e.edited = copyCanvas(state.work);
}
function setActive(id) {
  const prev = activeEntry();
  if (prev && prev.id !== id) stashWork();
  const entry = state.files.find((f) => f.id === id);
  if (!entry) return;
  state.activeId = id;
  const src = entry.edited || entry.img;
  state.work.width = src.naturalWidth || src.width;
  state.work.height = src.naturalHeight || src.height;
  state.work.getContext('2d').drawImage(src, 0, 0);
  state.orig.width = entry.img.naturalWidth;
  state.orig.height = entry.img.naturalHeight;
  state.orig.getContext('2d').drawImage(entry.img, 0, 0);
  overlay.rects = [];
  renderOverlay();
  syncResizeInputs();
  renderFileList();
  $('previewWrap').hidden = false;
  $('noImageHint').hidden = true;
  updatePreview();
}
function resetToOriginal() {
  const entry = activeEntry();
  if (!entry) { showStatus('No image yet.', 'err'); return; }
  state.work.width = state.orig.width;
  state.work.height = state.orig.height;
  state.work.getContext('2d').drawImage(state.orig, 0, 0);
  entry.edited = null;
  overlay.rects = [];
  renderOverlay();
  syncResizeInputs();
  updatePreview();
  showStatus('Image restored to its original.', 'ok');
}

/* ---------- preview ---------- */
let infoToken = 0;
async function updateInfo() {
  const token = ++infoToken;
  const entry = activeEntry();
  if (!state.work.width) { $('imgInfo').textContent = ''; return; }
  const base = 'Size: ' + state.work.width + ' x ' + state.work.height + ' px'
    + (entry ? ' | Original file: ' + fmtBytes(entry.size) : '');
  $('imgInfo').textContent = base + ' | Result: calculating...';
  try {
    const blob = await workToBlob($('dlFormat').value, Number($('dlQuality').value) / 100);
    if (token !== infoToken) return;
    $('imgInfo').textContent = base + ' | Result: ' + fmtBytes(blob.size) + ' (' + $('dlFormat').value.toUpperCase() + ')';
  } catch (e) { /* ignore, info still shows without the result size */ }
}
function updatePreview() {
  const pv = $('previewCanvas');
  pv.width = state.work.width;
  pv.height = state.work.height;
  pv.getContext('2d').drawImage(state.work, 0, 0);
  updateInfo();
}
async function reloadWork(blob) {
  const img = await loadImage(blob);
  state.work.width = img.naturalWidth;
  state.work.height = img.naturalHeight;
  state.work.getContext('2d').drawImage(img, 0, 0);
  updatePreview();
}
async function downloadCurrent() {
  const entry = activeEntry();
  if (!entry) { showStatus('No image yet.', 'err'); return; }
  try {
    const format = $('dlFormat').value;
    const blob = await workToBlob(format, Number($('dlQuality').value) / 100);
    downloadBlob(blob, baseName(entry.name) + '-result.' + extFor(format));
    showStatus('File downloaded.', 'ok');
  } catch (err) {
    showStatus('Download failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- crop and censor overlay ---------- */
const overlay = { mode: null, rects: [], drag: null };
function layerRect() { return $('overlayLayer').getBoundingClientRect(); }
function pointToImage(ev) {
  const r = layerRect();
  const W = state.work.width, H = state.work.height;
  if (!W || !H) return null;
  const x = Math.max(0, Math.min(W, ((ev.clientX - r.left) / r.width) * W));
  const y = Math.max(0, Math.min(H, ((ev.clientY - r.top) / r.height) * H));
  return { x, y };
}
function renderOverlay() {
  const layer = $('overlayLayer');
  layer.innerHTML = '';
  if (!overlay.mode || !state.work.width) { layer.hidden = true; return; }
  layer.hidden = false;
  const W = state.work.width, H = state.work.height;
  overlay.rects.forEach((rc, i) => {
    const div = document.createElement('div');
    div.className = 'overlay-rect';
    div.style.left = (rc.x / W * 100) + '%';
    div.style.top = (rc.y / H * 100) + '%';
    div.style.width = (rc.w / W * 100) + '%';
    div.style.height = (rc.h / H * 100) + '%';
    div.dataset.index = String(i);
    if (overlay.mode === 'crop') {
      ['nw', 'ne', 'sw', 'se'].forEach((pos) => {
        const h = document.createElement('div');
        h.className = 'overlay-handle ' + pos;
        h.dataset.handle = pos;
        div.appendChild(h);
      });
    }
    layer.appendChild(div);
  });
  const count = $('snCount');
  if (count) count.textContent = overlay.mode === 'sensor'
    ? (overlay.rects.length ? overlay.rects.length + ' censor boxes created.' : 'No censor boxes yet.')
    : count.textContent;
}
function setOverlayMode(mode) {
  overlay.mode = mode;
  if (mode === 'crop' && overlay.rects.length > 1) overlay.rects = overlay.rects.slice(0, 1);
  renderOverlay();
}
function clampRect(rc) {
  const W = state.work.width, H = state.work.height;
  rc.w = Math.max(4, Math.min(W - rc.x, rc.w));
  rc.h = Math.max(4, Math.min(H - rc.y, rc.h));
  rc.x = Math.max(0, Math.min(W - 4, rc.x));
  rc.y = Math.max(0, Math.min(H - 4, rc.y));
  return rc;
}
function applyRatioToRect(rc) {
  const ratio = state.cropRatio;
  if (!ratio) return;
  rc.h = Math.max(4, Math.round(rc.w / ratio));
  if (rc.y + rc.h > state.work.height) {
    rc.h = state.work.height - rc.y;
    rc.w = Math.round(rc.h * ratio);
  }
  if (rc.x + rc.w > state.work.width) {
    rc.w = state.work.width - rc.x;
    rc.h = Math.max(4, Math.round(rc.w / ratio));
  }
}
function overlayPointerDown(ev) {
  if (!overlay.mode || !state.work.width) return;
  ev.preventDefault();
  const layer = $('overlayLayer');
  layer.setPointerCapture(ev.pointerId);
  const p = pointToImage(ev);
  if (!p) return;
  const handle = ev.target.dataset && ev.target.dataset.handle;
  const rectEl = ev.target.closest ? ev.target.closest('.overlay-rect') : null;
  const idx = rectEl ? Number(rectEl.dataset.index) : -1;
  if (handle && idx >= 0) {
    overlay.drag = { type: 'resize', index: idx, handle, start: p, orig: Object.assign({}, overlay.rects[idx]) };
    return;
  }
  if (idx >= 0) {
    overlay.drag = { type: 'move', index: idx, start: p, orig: Object.assign({}, overlay.rects[idx]) };
    return;
  }
  const rc = { x: p.x, y: p.y, w: 4, h: 4 };
  if (overlay.mode === 'crop') {
    overlay.rects = [rc];
    overlay.drag = { type: 'new', index: 0, start: p, orig: rc };
  } else {
    overlay.rects.push(rc);
    overlay.drag = { type: 'new', index: overlay.rects.length - 1, start: p, orig: rc };
  }
  renderOverlay();
}
function overlayPointerMove(ev) {
  if (!overlay.drag) return;
  const p = pointToImage(ev);
  if (!p) return;
  const d = overlay.drag;
  const rc = overlay.rects[d.index];
  if (!rc) return;
  if (d.type === 'move') {
    rc.x = d.orig.x + (p.x - d.start.x);
    rc.y = d.orig.y + (p.y - d.start.y);
    rc.x = Math.max(0, Math.min(state.work.width - rc.w, rc.x));
    rc.y = Math.max(0, Math.min(state.work.height - rc.h, rc.y));
  } else if (d.type === 'resize') {
    const o = d.orig;
    if (d.handle === 'se') { rc.w = p.x - o.x; rc.h = p.y - o.y; }
    if (d.handle === 'nw') { rc.w = (o.x + o.w) - p.x; rc.h = (o.y + o.h) - p.y; rc.x = p.x; rc.y = p.y; }
    if (d.handle === 'ne') { rc.w = p.x - o.x; rc.h = (o.y + o.h) - p.y; rc.y = p.y; }
    if (d.handle === 'sw') { rc.w = (o.x + o.w) - p.x; rc.h = p.y - o.y; rc.x = p.x; }
    if (overlay.mode === 'crop') applyRatioToRect(rc);
    clampRect(rc);
  } else if (d.type === 'new') {
    rc.x = Math.min(d.start.x, p.x);
    rc.y = Math.min(d.start.y, p.y);
    rc.w = Math.max(4, Math.abs(p.x - d.start.x));
    rc.h = Math.max(4, Math.abs(p.y - d.start.y));
    if (overlay.mode === 'crop') applyRatioToRect(rc);
    clampRect(rc);
  }
  renderOverlay();
}
function overlayPointerUp() { overlay.drag = null; }

/* ---------- switch tool ---------- */
function openTool(name) {
  state.tool = name;
  document.querySelectorAll('.tool-panel').forEach((p) => { p.hidden = true; });
  document.querySelectorAll('.tool-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === name);
  });
  const panel = $('panel-' + name);
  if (panel) panel.hidden = false;
  if (name === 'crop' || name === 'sensor') setOverlayMode(name);
  else setOverlayMode(null);
  if (name === 'a4') renderA4Captions();
  if (name === 'pattern') renderPattern();
  if (name === 'photopea') ensureEditorBridge().catch(() => {});
  if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- basic transforms (used by single tools and batch) ---------- */
function resizeCanvas(src, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function drawWatermarkOn(canvas, s) {
  const ctx = canvas.getContext('2d');
  const scale = Math.max(0.3, canvas.width / 1000);
  const size = Math.max(10, Math.round(s.size * scale));
  const pad = Math.round(canvas.width * 0.03);
  ctx.save();
  ctx.globalAlpha = s.opacity;
  ctx.fillStyle = s.color;
  ctx.font = 'bold ' + size + 'px sans-serif';
  ctx.textBaseline = 'middle';
  let x, y;
  if (s.pos === 'tl') { ctx.textAlign = 'left'; x = pad; y = pad + size / 2; }
  else if (s.pos === 'tr') { ctx.textAlign = 'right'; x = canvas.width - pad; y = pad + size / 2; }
  else if (s.pos === 'bl') { ctx.textAlign = 'left'; x = pad; y = canvas.height - pad - size / 2; }
  else if (s.pos === 'br') { ctx.textAlign = 'right'; x = canvas.width - pad; y = canvas.height - pad - size / 2; }
  else { ctx.textAlign = 'center'; x = canvas.width / 2; y = canvas.height / 2; }
  ctx.fillText(s.text, x, y);
  ctx.restore();
}
function rotateCanvas(src, deg) {
  const rad = deg * Math.PI / 180;
  const swap = deg === 90 || deg === 270;
  const c = document.createElement('canvas');
  c.width = swap ? src.height : src.width;
  c.height = swap ? src.width : src.height;
  const x = c.getContext('2d');
  x.translate(c.width / 2, c.height / 2);
  x.rotate(rad);
  x.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}
function flipCanvas(src, axis) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const x = c.getContext('2d');
  if (axis === 'h') { x.translate(c.width, 0); x.scale(-1, 1); }
  else { x.translate(0, c.height); x.scale(1, -1); }
  x.drawImage(src, 0, 0);
  return c;
}
function coverDraw(ctx, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale, dh = ih * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
async function compressCanvas(canvas, format, quality, targetKb) {
  if (!targetKb || format === 'png') {
    return canvasToBlob(canvas, format, quality);
  }
  let lo = 0.05, hi = 1, best = null;
  for (let i = 0; i < 12; i++) {
    const q = (lo + hi) / 2;
    const b = await canvasToBlob(canvas, format, q);
    if (b.size <= targetKb * 1024) { best = b; lo = q; }
    else { hi = q; }
    if (hi - lo < 0.02) break;
  }
  if (!best) best = await canvasToBlob(canvas, format, 0.05);
  return best;
}

/* ---------- 1. compress ---------- */
async function applyCompress() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const format = $('cmpFormat').value;
  const quality = Number($('cmpQuality').value) / 100;
  const target = Number($('cmpTarget').value) || 0;
  try {
    const before = (await workToBlob(format, quality)).size;
    const blob = await compressCanvas(state.work, format, quality, target);
    await reloadWork(blob);
    state.exportFormat = format;
    $('dlFormat').value = format;
    $('cmpEstimate').textContent = 'Before: ' + fmtBytes(before) + ', after: ' + fmtBytes(blob.size) + '.'
      + (target && blob.size > target * 1024 ? ' The ' + target + ' KB target was not reached, even at the lowest quality.' : '');
    showStatus('Compression done, result size ' + fmtBytes(blob.size) + '.', 'ok');
  } catch (err) {
    showStatus('Compression failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- 2. resize ---------- */
function syncResizeInputs() {
  $('rsWidth').value = state.work.width || '';
  $('rsHeight').value = state.work.height || '';
}
function applyResizeValues(w, h) {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  if (!w || !h || w < 1 || h < 1) { showStatus('Enter a valid width and height.', 'err'); return; }
  state.work = resizeCanvas(state.work, w, h);
  syncResizeInputs();
  updatePreview();
  showStatus('Resize done: ' + state.work.width + ' x ' + state.work.height + ' px.', 'ok');
}
function onResizeWidthInput() {
  if (!$('rsLock').checked) return;
  const w = Number($('rsWidth').value);
  const h0 = state.orig.height, w0 = state.orig.width;
  if (w > 0 && w0 > 0 && h0 > 0) $('rsHeight').value = Math.max(1, Math.round(w * h0 / w0));
}
function onResizeHeightInput() {
  if (!$('rsLock').checked) return;
  const h = Number($('rsHeight').value);
  const h0 = state.orig.height, w0 = state.orig.width;
  if (h > 0 && w0 > 0 && h0 > 0) $('rsWidth').value = Math.max(1, Math.round(h * w0 / h0));
}

/* ---------- 3. convert ---------- */
async function applyConvert() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const format = $('cvFormat').value;
  try {
    const blob = await canvasToBlob(state.work, format, 0.92);
    await reloadWork(blob);
    state.exportFormat = format;
    $('dlFormat').value = format;
    showStatus('Converted to ' + format.toUpperCase() + ', size ' + fmtBytes(blob.size) + '.', 'ok');
  } catch (err) {
    showStatus('Conversion failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- 4. crop ---------- */
function applyCrop() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const rc = overlay.rects[0];
  if (!rc) { showStatus('Draw a crop box first by dragging over the image.', 'err'); return; }
  const sx = Math.round(rc.x), sy = Math.round(rc.y);
  const sw = Math.round(rc.w), sh = Math.round(rc.h);
  const c = document.createElement('canvas');
  c.width = sw; c.height = sh;
  c.getContext('2d').drawImage(state.work, sx, sy, sw, sh, 0, 0, sw, sh);
  state.work = c;
  overlay.rects = [];
  renderOverlay();
  syncResizeInputs();
  updatePreview();
  showStatus('Crop done: ' + sw + ' x ' + sh + ' px.', 'ok');
}

/* ---------- 5. rotate ---------- */
function applyRotate(deg) {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  state.work = rotateCanvas(state.work, deg);
  syncResizeInputs();
  updatePreview();
  showStatus('Image rotated ' + deg + ' degrees.', 'ok');
}
function applyFlip(axis) {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  state.work = flipCanvas(state.work, axis);
  updatePreview();
  showStatus(axis === 'h' ? 'Image flipped horizontally.' : 'Image flipped vertically.', 'ok');
}

/* ---------- 6. watermark ---------- */
function watermarkSettings() {
  return {
    text: $('wmText').value.trim() || 'Image Tools',
    pos: $('wmPos').value,
    size: Number($('wmSize').value),
    opacity: Number($('wmOpacity').value) / 100,
    color: $('wmColor').value,
  };
}
function applyWatermark() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  drawWatermarkOn(state.work, watermarkSettings());
  updatePreview();
  showStatus('Watermark applied.', 'ok');
}

/* ---------- 7. censor ---------- */
function applySensor() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  if (!overlay.rects.length) { showStatus('Draw a censor box first by dragging over the image.', 'err'); return; }
  const mode = $('snMode').value;
  const n = overlay.rects.length;
  const ctx = state.work.getContext('2d');
  overlay.rects.forEach((rc) => {
    const x = Math.round(rc.x), y = Math.round(rc.y);
    const w = Math.round(rc.w), h = Math.round(rc.h);
    if (mode === 'black') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, w, h);
    } else if (mode === 'pixel') {
      const small = document.createElement('canvas');
      const bw = Math.max(1, Math.round(w / 14)), bh = Math.max(1, Math.round(h / 14));
      small.width = bw; small.height = bh;
      small.getContext('2d').drawImage(state.work, x, y, w, h, 0, 0, bw, bh);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, bw, bh, x, y, w, h);
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.filter = 'blur(12px)';
      ctx.drawImage(state.work, 0, 0);
      ctx.restore();
      ctx.filter = 'none';
    }
  });
  overlay.rects = [];
  renderOverlay();
  updatePreview();
  showStatus('Censor applied to ' + n + ' areas.', 'ok');
}

/* ---------- 8 and 11. remove background ---------- */
let bgModule = null;
function setBgStatus(msg) {
  const el = $('bgStatus');
  if (el) el.textContent = msg || '';
  const bf = $('bfStatus');
  if (bf) bf.textContent = msg || '';
}
async function removeBgBlob(blob) {
  try {
    if (!bgModule) {
      setBgStatus('Loading the AI library, please wait...');
      const mod = await import('https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm');
      bgModule = mod.removeBackground
        || (mod.default && mod.default.removeBackground)
        || mod.default;
      if (typeof bgModule !== 'function') throw new Error('the background removal library could not be loaded.');
    }
    const out = await bgModule(blob, {
      progress: (key, current, total) => {
        if (total > 0) setBgStatus('Downloading the AI model... ' + Math.round((current / total) * 100) + '%');
        else setBgStatus('Processing the image with AI...');
      },
    });
    return out;
  } catch (err) {
    showStatus('Background removal failed: ' + (err && err.message ? err.message : 'the AI model could not be loaded. Check your internet connection and try again.'), 'err');
    setBgStatus('');
    return null;
  }
}
async function applyBgRemove() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  setBgStatus('Preparing the image...');
  const blob = await workToBlob('png', 1);
  const cut = await removeBgBlob(blob);
  if (!cut) return;
  const img = await loadImage(cut);
  state.work.width = img.naturalWidth;
  state.work.height = img.naturalHeight;
  state.work.getContext('2d').drawImage(img, 0, 0);
  state.exportFormat = 'png';
  $('dlFormat').value = 'png';
  setBgStatus('');
  updatePreview();
  showStatus('Background removed, the result is a transparent PNG.', 'ok');
}
async function applyBgFoto() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  setBgStatus('Removing the background with AI...');
  const blob = await workToBlob('png', 1);
  const cut = await removeBgBlob(blob);
  if (!cut) return;
  const img = await loadImage(cut);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d');
  x.fillStyle = state.bfBg;
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, 0);
  state.work = c;
  state.exportFormat = 'png';
  $('dlFormat').value = 'png';
  setBgStatus('');
  syncResizeInputs();
  updatePreview();
  showStatus('Background changed to your chosen color.', 'ok');
}

/* ---------- 9. HEIC to JPG ---------- */
let heicFile = null;
async function convertHeic() {
  const file = heicFile;
  if (!file) { $('heicStatus').textContent = 'Choose a HEIC file first.'; return; }
  const lower = (file.name || '').toLowerCase();
  if (!(/\.(heic|heif)$/.test(lower) || file.type === 'image/heic' || file.type === 'image/heif')) {
    $('heicStatus').textContent = 'This file is not HEIC. Choose a .heic or .heif file.';
    return;
  }
  if (typeof heic2any === 'undefined') {
    $('heicStatus').textContent = 'The HEIC library has not loaded yet. Check your internet connection, then reload the page.';
    return;
  }
  $('heicStatus').textContent = 'Converting HEIC to JPG...';
  try {
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    const blob = Array.isArray(out) ? out[0] : out;
    const img = await loadImage(blob);
    const entry = makeEntry(file.name.replace(/\.(heic|heif)$/i, '.jpg'), blob, img);
    state.files.push(entry);
    setActive(entry.id);
    downloadBlob(blob, entry.name);
    $('heicStatus').textContent = 'HEIC converted to JPG and downloaded.';
  } catch (err) {
    $('heicStatus').textContent = 'HEIC conversion failed: ' + (err && err.message ? err.message : 'the file could not be read.');
  }
}

/* ---------- 10. passport photo ---------- */
const PAS_SIZES = { '2x3': [236, 354], '3x4': [354, 472], '4x6': [472, 709] };
function applyPasFoto() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const size = PAS_SIZES[$('pfSize').value] || PAS_SIZES['4x6'];
  const c = document.createElement('canvas');
  c.width = size[0]; c.height = size[1];
  const x = c.getContext('2d');
  x.fillStyle = state.pfBg;
  x.fillRect(0, 0, c.width, c.height);
  coverDraw(x, state.work, 0, 0, c.width, c.height);
  state.work = c;
  syncResizeInputs();
  updatePreview();
  showStatus('Passport photo ' + $('pfSize').value + ' cm created (' + size[0] + ' x ' + size[1] + ' px).', 'ok');
}
function buildSheet4R(mixed) {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const W = 1200, H = 1800, margin = 40, gap = 24;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, W, H);
  let y = margin;
  let count = 0;
  const rows = mixed
    ? [{ n: 2, size: '4x6' }, { n: 2, size: '3x4' }, { n: 4, size: '2x3' }]
    : (() => {
        const key = $('pfSize').value;
        const s = PAS_SIZES[key];
        const cols = Math.max(1, Math.floor((W - 2 * margin + gap) / (s[0] + gap)));
        const rowsCount = Math.max(1, Math.floor((H - 2 * margin + gap) / (s[1] + gap)));
        const arr = [];
        for (let r = 0; r < rowsCount; r++) arr.push({ n: cols, size: key });
        return arr;
      })();
  rows.forEach((row) => {
    const s = PAS_SIZES[row.size];
    const rowW = row.n * s[0] + (row.n - 1) * gap;
    let rx = Math.round((W - rowW) / 2);
    for (let i = 0; i < row.n; i++) {
      coverDraw(x, state.work, rx, y, s[0], s[1]);
      rx += s[0] + gap;
      count++;
    }
    y += s[1] + gap;
  });
  state.work = c;
  syncResizeInputs();
  updatePreview();
  showStatus('4R sheet created with ' + count + ' photos (' + (mixed ? 'mixed: 2 photos at 4x6, 2 at 3x4, 4 at 2x3' : 'size ' + $('pfSize').value + ' cm') + '). Download it as a JPG with the Download Result button.', 'ok');
}

/* ---------- 12. QR code ---------- */
function qrContent() {
  if ($('qrType').value === 'wa') {
    const num = ($('qrWa').value || '').replace(/\D/g, '');
    if (!num) return '';
    return 'https://wa.me/' + num;
  }
  return ($('qrText').value || '').trim();
}
function makeQr() {
  if (typeof QRCode === 'undefined') {
    showStatus('The QR library has not loaded yet. Check your internet connection, then reload the page.', 'err');
    return;
  }
  const text = qrContent();
  if (!text) { showStatus('The QR content is still empty.', 'err'); return; }
  const out = $('qrOut');
  out.innerHTML = '';
  const size = Number($('qrSize').value) || 512;
  new QRCode(out, {
    text,
    width: size,
    height: size,
    colorDark: $('qrDark').value,
    colorLight: $('qrLight').value,
    correctLevel: QRCode.CorrectLevel.M,
  });
  showStatus('QR code created.', 'ok');
}
function downloadQr() {
  const out = $('qrOut');
  const canvas = out.querySelector('canvas');
  if (canvas) {
    canvas.toBlob((b) => { if (b) downloadBlob(b, 'qr-code.png'); }, 'image/png');
    return;
  }
  const img = out.querySelector('img');
  if (img && img.src) {
    const a = document.createElement('a');
    a.href = img.src; a.download = 'qr-code.png';
    document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  showStatus('Create a QR code first.', 'err');
}

/* ---------- 13. merge images ---------- */
async function applyMerge() {
  if (state.files.length < 2) { showStatus('You need at least 2 images to merge.', 'err'); return; }
  const dir = $('mgDir').value;
  const gap = Math.max(0, Number($('mgGap').value) || 0);
  const bg = $('mgBg').value;
  const imgs = state.files.map((f) => f.edited || f.img);
  const widths = imgs.map((im) => im.naturalWidth || im.width);
  const heights = imgs.map((im) => im.naturalHeight || im.height);
  let W, H;
  if (dir === 'vertical') {
    W = Math.max.apply(null, widths);
    H = heights.reduce((a, b) => a + b, 0) + gap * (imgs.length - 1);
  } else if (dir === 'horizontal') {
    W = widths.reduce((a, b) => a + b, 0) + gap * (imgs.length - 1);
    H = Math.max.apply(null, heights);
  } else {
    const cols = Math.max(2, Number($('mgCols').value) || 2);
    const cellW = Math.max.apply(null, widths);
    const cellH = Math.max.apply(null, heights);
    const rows = Math.ceil(imgs.length / cols);
    W = cols * cellW + gap * (cols + 1);
    H = rows * cellH + gap * (rows + 1);
  }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = bg;
  x.fillRect(0, 0, W, H);
  if (dir === 'vertical') {
    let y = 0;
    imgs.forEach((im, i) => {
      const w = widths[i], h = heights[i];
      x.drawImage(im, Math.round((W - w) / 2), y, w, h);
      y += h + gap;
    });
  } else if (dir === 'horizontal') {
    let xx = 0;
    imgs.forEach((im, i) => {
      const w = widths[i], h = heights[i];
      x.drawImage(im, xx, Math.round((H - h) / 2), w, h);
      xx += w + gap;
    });
  } else {
    const cols = Math.max(2, Number($('mgCols').value) || 2);
    const cellW = Math.max.apply(null, widths);
    const cellH = Math.max.apply(null, heights);
    imgs.forEach((im, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const cx = gap + col * (cellW + gap) + Math.round((cellW - widths[i]) / 2);
      const cy = gap + row * (cellH + gap) + Math.round((cellH - heights[i]) / 2);
      x.drawImage(im, cx, cy, widths[i], heights[i]);
    });
  }
  const blob = await canvasToBlob(c, 'png');
  const img = await loadImage(blob);
  const entry = makeEntry('merged.png', blob, img);
  entry.edited = copyCanvas(c);
  state.files.push(entry);
  setActive(entry.id);
  showStatus('Images merged (' + W + ' x ' + H + ' px).', 'ok');
}

/* ---------- 14. social media sizes ---------- */
function applySosmed() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  if (!state.smPreset) { showStatus('Choose a size preset first.', 'err'); return; }
  const tw = state.smPreset.w, th = state.smPreset.h;
  const mode = $('smMode').value;
  const c = document.createElement('canvas');
  c.width = tw; c.height = th;
  const x = c.getContext('2d');
  if (mode === 'cover') {
    coverDraw(x, state.work, 0, 0, tw, th);
  } else {
    x.fillStyle = $('smBg').value;
    x.fillRect(0, 0, tw, th);
    const iw = state.work.width, ih = state.work.height;
    const scale = Math.min(tw / iw, th / ih);
    const dw = Math.round(iw * scale), dh = Math.round(ih * scale);
    x.drawImage(state.work, Math.round((tw - dw) / 2), Math.round((th - dh) / 2), dw, dh);
  }
  state.work = c;
  syncResizeInputs();
  updatePreview();
  showStatus('Size changed to ' + state.smPreset.label + ' (' + tw + ' x ' + th + ' px).', 'ok');
}

/* ---------- 15. remove metadata ---------- */
async function applyMetadata() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  try {
    const before = (await workToBlob('png', 1)).size;
    const blob = await canvasToBlob(state.work, 'png');
    await reloadWork(blob);
    $('mdNote').textContent = 'Metadata (EXIF, GPS, camera info, date) has been removed. The image was re-saved without metadata. Before: '
      + fmtBytes(before) + ', after: ' + fmtBytes(blob.size) + '.';
    showStatus('Metadata removed.', 'ok');
  } catch (err) {
    showStatus('Removing metadata failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- 16. favicon ---------- */
function buildIco(pngs) {
  const count = pngs.length;
  const headerLen = 6 + 16 * count;
  let total = headerLen;
  pngs.forEach((p) => { total += p.data.length; });
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  v.setUint16(0, 0, true);
  v.setUint16(2, 1, true);
  v.setUint16(4, count, true);
  let offset = headerLen;
  pngs.forEach((p, i) => {
    const o = 6 + 16 * i;
    v.setUint8(o, p.size >= 256 ? 0 : p.size);
    v.setUint8(o + 1, p.size >= 256 ? 0 : p.size);
    v.setUint8(o + 2, 0);
    v.setUint8(o + 3, 0);
    v.setUint16(o + 4, 1, true);
    v.setUint16(o + 6, 32, true);
    v.setUint32(o + 8, p.data.length, true);
    v.setUint32(o + 12, offset, true);
    new Uint8Array(buf, offset, p.data.length).set(p.data);
    offset += p.data.length;
  });
  return new Blob([buf], { type: 'image/x-icon' });
}
async function buildFavicon() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const s = Math.min(state.work.width, state.work.height);
  const sx = Math.round((state.work.width - s) / 2);
  const sy = Math.round((state.work.height - s) / 2);
  const sizes = [16, 32, 48];
  const pngs = [];
  for (const size of sizes) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(state.work, sx, sy, s, s, 0, 0, size, size);
    const blob = await canvasToBlob(c, 'png');
    pngs.push({ size, blob, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const ico = buildIco(pngs);
  state.faviconBlobs = { pngs, ico };
  $('fvList').textContent = 'Ready: favicon-16.png, favicon-32.png, favicon-48.png, favicon.ico.';
  $('fvDownload').disabled = false;
  showStatus('Favicon created.', 'ok');
}
async function downloadFaviconZip() {
  if (!state.faviconBlobs) { showStatus('Create a favicon first.', 'err'); return; }
  if (typeof JSZip === 'undefined') {
    showStatus('The ZIP library has not loaded yet. Check your internet connection, then reload the page.', 'err');
    return;
  }
  const zip = new JSZip();
  state.faviconBlobs.pngs.forEach((p) => zip.file('favicon-' + p.size + '.png', p.blob));
  zip.file('favicon.ico', state.faviconBlobs.ico);
  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, 'favicon.zip');
  showStatus('Favicon ZIP downloaded.', 'ok');
}

/* ---------- 17. transparent signature ---------- */
function applySignature() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const threshold = Number($('sgThreshold').value);
  const ctx = state.work.getContext('2d');
  const imgData = ctx.getImageData(0, 0, state.work.width, state.work.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum >= threshold) d[i + 3] = 0;
    else d[i + 3] = Math.max(0, Math.min(255, Math.round(255 - (lum / threshold) * 255)));
  }
  ctx.putImageData(imgData, 0, 0);
  state.exportFormat = 'png';
  $('dlFormat').value = 'png';
  updatePreview();
  showStatus('Transparent signature created. Download it as a PNG so the transparency is kept.', 'ok');
}

/* ---------- 18. A4 photo report ---------- */
function renderA4Captions() {
  const wrap = $('a4Captions');
  wrap.innerHTML = '';
  state.files.forEach((f) => {
    const div = document.createElement('div');
    const label = document.createElement('label');
    label.textContent = 'Caption for ' + f.name;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = f.caption || '';
    input.placeholder = 'Write a caption for this photo';
    input.maxLength = 120;
    input.addEventListener('input', () => { f.caption = input.value; });
    label.appendChild(input);
    div.appendChild(label);
    wrap.appendChild(div);
  });
}
function buildA4() {
  if (!state.files.length) { showStatus('Choose an image first.', 'err'); return; }
  const prev = $('a4Preview');
  prev.innerHTML = '';
  const title = document.createElement('h1');
  title.textContent = $('a4Title').value.trim() || 'Photo Report';
  prev.appendChild(title);
  state.files.forEach((f) => {
    const fig = document.createElement('figure');
    const img = document.createElement('img');
    img.src = URL.createObjectURL(f.blob);
    img.alt = f.name;
    const cap = document.createElement('figcaption');
    cap.textContent = f.caption || f.name;
    fig.appendChild(img);
    fig.appendChild(cap);
    prev.appendChild(fig);
  });
  $('a4PreviewWrap').hidden = false;
  $('a4PreviewWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  showStatus('A4 report is ready. Press Print / Save PDF to print it.', 'ok');
}

/* ---------- upscale ---------- */
function sharpenCanvas(canvas, amount) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const s = src.data, d = dst.data;
  const k = [0, -1, 0, -1, 5, -1, 0, -1, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const px = Math.min(w - 1, Math.max(0, x + kx));
            const py = Math.min(h - 1, Math.max(0, y + ky));
            v += s[(py * w + px) * 4 + ch] * k[(ky + 1) * 3 + (kx + 1)];
          }
        }
        const orig = s[idx + ch];
        d[idx + ch] = Math.max(0, Math.min(255, Math.round(orig + (v - orig) * amount)));
      }
      d[idx + 3] = s[idx + 3];
    }
  }
  ctx.putImageData(dst, 0, 0);
}
function upscaleCanvasMode(scale, sharpen) {
  const src = state.work;
  const c = document.createElement('canvas');
  c.width = src.width * scale;
  c.height = src.height * scale;
  const x = c.getContext('2d');
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  if (sharpen) {
    if (c.width * c.height <= 20000000) sharpenCanvas(c, 0.6);
    else showStatus('The result image is too large for sharpening, so that step was skipped.', '');
  }
  state.work = c;
}
/* ---------- AI upscale: Real-ESRGAN via ONNX Runtime Web ----------
   The model runs in a Web Worker (WebGPU when available, WASM fallback).
   The old UpscalerJS / TensorFlow.js path was removed: its model URLs
   returned 404, so AI mode never ran and fell back to canvas silently. */
const ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';
const ORT_SCRIPT_URL = ORT_CDN + 'ort.all.min.js';
const ESRGAN_MODEL_ID = 'realesr-general-x4v3';
const ESRGAN_MODEL_URLS = [
  'https://huggingface.co/Heliosoph/realesrgan-onnx/resolve/main/realesr-general-x4v3.onnx',
  'https://www.modelscope.cn/models/ctan0ctan0/realesrgan-onnx/resolve/master/realesr-general-x4v3.onnx?view=false'
];
const UPSCALE_WORKER_SRC = `
importScripts('${ORT_SCRIPT_URL}');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = '${ORT_CDN}';
ort.env.logLevel = 'error';
var MODEL_SCALE = 4;
var OVERLAP = 16;
var TILE = { webgpu: 256, wasm: 192 };
var session = null;
var sessionBackend = null;
function planTiles(width, height, tile, overlap) {
  var tiles = [];
  for (var y = 0; y < height; y += tile) {
    for (var x = 0; x < width; x += tile) {
      var ow = Math.min(tile, width - x);
      var oh = Math.min(tile, height - y);
      var sx = Math.max(0, x - overlap);
      var sy = Math.max(0, y - overlap);
      var ex = Math.min(width, x + ow + overlap);
      var ey = Math.min(height, y + oh + overlap);
      tiles.push({ sx: sx, sy: sy, sw: ex - sx, sh: ey - sy, ox: x - sx, oy: y - sy, ow: ow, oh: oh, dx: x, dy: y });
    }
  }
  return tiles;
}
function loadSession(bytes, backend) {
  if (session && sessionBackend === backend) return session;
  var attempt = ort.InferenceSession.create(bytes, { executionProviders: [backend], graphOptimizationLevel: 'all' });
  attempt.catch(function () { if (session === attempt) session = null; });
  session = attempt;
  sessionBackend = backend;
  return attempt;
}
async function sessionFor(bytes, wanted) {
  if (wanted === 'webgpu') {
    try { return { model: await loadSession(bytes, 'webgpu'), backend: 'webgpu' }; }
    catch (err) { /* fall through to the CPU */ }
  }
  return { model: await loadSession(bytes, 'wasm'), backend: 'wasm' };
}
self.onmessage = async function (event) {
  var d = event.data;
  if (!d || d.kind !== 'upscale') return;
  var id = d.id;
  var bitmap = d.bitmap;
  var factor = d.factor;
  try {
    var picked = await sessionFor(d.model, d.backend);
    var model = picked.model;
    var backend = picked.backend;
    self.postMessage({ id: id, backend: backend, progress: 0 });
    var width = bitmap.width;
    var height = bitmap.height;
    var source = new OffscreenCanvas(width, height);
    var sctx = source.getContext('2d', { willReadFrequently: true });
    if (!sctx) throw new Error('no 2D context in the worker');
    sctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    var out = new OffscreenCanvas(width * factor, height * factor);
    var octx = out.getContext('2d');
    if (!octx) throw new Error('no 2D context for the result');
    var tiles = planTiles(width, height, TILE[backend], OVERLAP);
    var inputName = model.inputNames[0];
    var outputName = model.outputNames[0];
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      var read = sctx.getImageData(t.sx, t.sy, t.sw, t.sh);
      var plane = t.sw * t.sh;
      var input = new Float32Array(3 * plane);
      var px = read.data;
      for (var p = 0; p < plane; p++) {
        input[p] = px[p * 4] / 255;
        input[plane + p] = px[p * 4 + 1] / 255;
        input[2 * plane + p] = px[p * 4 + 2] / 255;
      }
      var feed = {};
      feed[inputName] = new ort.Tensor('float32', input, [1, 3, t.sh, t.sw]);
      var result = await model.run(feed);
      var tensor = result[outputName];
      var data = tensor.data;
      var oh4 = tensor.dims[2];
      var ow4 = tensor.dims[3];
      if (ow4 !== t.sw * MODEL_SCALE || oh4 !== t.sh * MODEL_SCALE) {
        throw new Error('the model returned ' + ow4 + ' x ' + oh4 + ' for a ' + t.sw + ' x ' + t.sh + ' tile');
      }
      var cx = t.ox * MODEL_SCALE;
      var cy = t.oy * MODEL_SCALE;
      var cw = t.ow * MODEL_SCALE;
      var ch = t.oh * MODEL_SCALE;
      var outPlane = ow4 * oh4;
      var rgba = new Uint8ClampedArray(cw * ch * 4);
      for (var y = 0; y < ch; y++) {
        var row = (cy + y) * ow4 + cx;
        for (var x = 0; x < cw; x++) {
          var s = row + x;
          var dd = (y * cw + x) * 4;
          rgba[dd] = data[s] * 255 + 0.5;
          rgba[dd + 1] = data[outPlane + s] * 255 + 0.5;
          rgba[dd + 2] = data[2 * outPlane + s] * 255 + 0.5;
          rgba[dd + 3] = 255;
        }
      }
      if (factor === MODEL_SCALE) {
        octx.putImageData(new ImageData(rgba, cw, ch), t.dx * MODEL_SCALE, t.dy * MODEL_SCALE);
      } else {
        var hw = cw / 2;
        var hh = ch / 2;
        var half = new Uint8ClampedArray(hw * hh * 4);
        for (var y2 = 0; y2 < hh; y2++) {
          for (var x2 = 0; x2 < hw; x2++) {
            var a = ((2 * y2) * cw + 2 * x2) * 4;
            var b = a + 4;
            var c = a + cw * 4;
            var e = c + 4;
            var d2 = (y2 * hw + x2) * 4;
            half[d2] = (rgba[a] + rgba[b] + rgba[c] + rgba[e] + 2) >> 2;
            half[d2 + 1] = (rgba[a + 1] + rgba[b + 1] + rgba[c + 1] + rgba[e + 1] + 2) >> 2;
            half[d2 + 2] = (rgba[a + 2] + rgba[b + 2] + rgba[c + 2] + rgba[e + 2] + 2) >> 2;
            half[d2 + 3] = 255;
          }
        }
        octx.putImageData(new ImageData(half, hw, hh), t.dx * 2, t.dy * 2);
      }
      self.postMessage({ id: id, backend: backend, progress: (i + 1) / tiles.length });
    }
    var upscaled = out.transferToImageBitmap();
    self.postMessage({ id: id, ok: true, backend: backend, bitmap: upscaled }, [upscaled]);
  } catch (err) {
    self.postMessage({ id: id, ok: false, error: err && err.message ? err.message : 'could not upscale the photo' });
  }
};
`;
const MODEL_DB_NAME = 'image-tools-models';
const MODEL_DB_VERSION = 1;
const MODEL_STORE_NAME = 'models';
function openModelDB() {
  return new Promise(function (resolve, reject) {
    const req = indexedDB.open(MODEL_DB_NAME, MODEL_DB_VERSION);
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains(MODEL_STORE_NAME)) {
        db.createObjectStore(MODEL_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error || new Error('could not open the model cache')); };
  });
}
function getCachedModel(id) {
  return openModelDB().then(function (db) {
    return new Promise(function (resolve) {
      const tx = db.transaction(MODEL_STORE_NAME, 'readonly');
      const req = tx.objectStore(MODEL_STORE_NAME).get(id);
      req.onsuccess = function () { resolve(req.result ? req.result.data : null); };
      req.onerror = function () { resolve(null); };
    });
  }).catch(function () { return null; });
}
function cacheModel(id, data) {
  return openModelDB().then(function (db) {
    return new Promise(function (resolve) {
      const tx = db.transaction(MODEL_STORE_NAME, 'readwrite');
      const req = tx.objectStore(MODEL_STORE_NAME).put({ id: id, data: data, cachedAt: Date.now() });
      req.onsuccess = function () { resolve(); };
      req.onerror = function () { resolve(); };
    });
  }).catch(function () { /* caching is best effort */ });
}
async function fetchModelBytes(onProgress) {
  const cached = await getCachedModel(ESRGAN_MODEL_ID);
  if (cached) return cached;
  let lastErr = null;
  for (let i = 0; i < ESRGAN_MODEL_URLS.length; i++) {
    try {
      const res = await fetch(ESRGAN_MODEL_URLS[i]);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const total = Number(res.headers.get('content-length')) || 0;
      if (!res.body || typeof res.body.getReader !== 'function') {
        const buf0 = await res.arrayBuffer();
        await cacheModel(ESRGAN_MODEL_ID, buf0);
        return buf0;
      }
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        chunks.push(part.value);
        received += part.value.byteLength;
        if (total && onProgress) onProgress(received / total);
      }
      const out = new Uint8Array(received);
      let off = 0;
      for (let j = 0; j < chunks.length; j++) { out.set(chunks[j], off); off += chunks[j].byteLength; }
      const buf = out.buffer;
      await cacheModel(ESRGAN_MODEL_ID, buf);
      return buf;
    } catch (err) { lastErr = err; }
  }
  throw new Error('could not download the AI model' + (lastErr && lastErr.message ? ': ' + lastErr.message : '.'));
}
let probedBackend; // undefined = not probed yet
async function probeUpscaleBackend() {
  if (probedBackend !== undefined) return probedBackend;
  if (typeof navigator === 'undefined') return (probedBackend = null);
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      probedBackend = adapter ? 'webgpu' : (typeof WebAssembly !== 'undefined' ? 'wasm' : null);
    } catch (err) {
      probedBackend = typeof WebAssembly !== 'undefined' ? 'wasm' : null;
    }
  } else {
    probedBackend = typeof WebAssembly !== 'undefined' ? 'wasm' : null;
  }
  return probedBackend;
}
let upscaleWorker = null;
let upscaleWorkerUrl = null;
function getUpscaleWorker() {
  if (!upscaleWorker) {
    upscaleWorkerUrl = URL.createObjectURL(new Blob([UPSCALE_WORKER_SRC], { type: 'text/javascript' }));
    upscaleWorker = new Worker(upscaleWorkerUrl);
  }
  return upscaleWorker;
}
function disposeUpscaler() {
  if (upscaleWorker) { upscaleWorker.terminate(); upscaleWorker = null; }
  if (upscaleWorkerUrl) { URL.revokeObjectURL(upscaleWorkerUrl); upscaleWorkerUrl = null; }
}
function runUpscaleWorker(bitmap, modelBytes, factor, backend, onProgress) {
  const worker = getUpscaleWorker();
  const id = 'up' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
  return new Promise(function (resolve, reject) {
    let timer = null;
    function fail(msg) {
      if (timer) clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      reject(new Error(msg));
    }
    function arm() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { disposeUpscaler(); fail('the AI upscaler stopped responding'); }, 120000);
    }
    function onMessage(event) {
      const d = event.data;
      if (!d || d.id !== id) return;
      if (typeof d.progress === 'number') {
        arm();
        if (onProgress) onProgress(d.progress, d.backend);
        return;
      }
      if (timer) clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      if (d.ok) resolve({ bitmap: d.bitmap, backend: d.backend });
      else reject(new Error(d.error || 'could not upscale the photo'));
    }
    arm();
    worker.addEventListener('message', onMessage);
    worker.postMessage({ kind: 'upscale', id: id, model: modelBytes, bitmap: bitmap, factor: factor, backend: backend }, [modelBytes, bitmap]);
  });
}
function setUpStatus(msg) { const el = $('upStatus'); if (el) el.textContent = msg || ''; }
async function upscaleAIMode(scale) {
  const pixels = state.work.width * state.work.height;
  if (pixels > 2000000) {
    showStatus('This image is too large for AI mode on this device (max about 2 MP). Use canvas mode.', 'err');
    return false;
  }
  try {
    const backend = await probeUpscaleBackend();
    if (!backend) throw new Error('this browser cannot run the AI upscaler (no WebGPU and no WebAssembly).');
    setUpStatus('Getting the AI model...');
    const modelBytes = await fetchModelBytes(function (frac) {
      setUpStatus('Downloading the AI model... ' + Math.round(frac * 100) + '%');
    });
    if (backend === 'webgpu') setUpStatus('Starting the AI engine (WebGPU)...');
    else setUpStatus('Starting the AI engine (first CPU run downloads the runtime, about 30 MB)...');
    const bitmap = await createImageBitmap(state.work);
    const result = await runUpscaleWorker(bitmap, modelBytes, scale, backend, function (frac, usedBackend) {
      setUpStatus('Upscaling with AI (' + (usedBackend === 'webgpu' ? 'WebGPU' : 'CPU') + ')... ' + Math.round(frac * 100) + '%');
    });
    const c = document.createElement('canvas');
    c.width = result.bitmap.width;
    c.height = result.bitmap.height;
    c.getContext('2d').drawImage(result.bitmap, 0, 0);
    result.bitmap.close();
    state.work = c;
    setUpStatus('AI upscale done (' + (result.backend === 'webgpu' ? 'WebGPU' : 'CPU') + ').');
    return true;
  } catch (err) {
    showStatus('AI mode failed: ' + (err && err.message ? err.message : 'the model could not be loaded.') + ' Switch to canvas mode to upscale without AI.', 'err');
    setUpStatus('');
    return false;
  }
}
let upscaling = false;
async function applyUpscale() {
  if (upscaling) return;
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  const scale = Number($('upScale').value) || 2;
  const mode = $('upMode').value;
  const before = state.work.width + ' x ' + state.work.height;
  upscaling = true;
  $('upApply').disabled = true;
  try {
    if (mode === 'ai') {
      const ok = await upscaleAIMode(scale);
      if (ok) {
        syncResizeInputs();
        updatePreview();
        $('upInfo').textContent = 'Before: ' + before + ' px, after: ' + state.work.width + ' x ' + state.work.height + ' px (AI Real-ESRGAN mode).';
        showStatus('AI upscale done.', 'ok');
      }
      return;
    }
    setUpStatus('Processing with canvas mode...');
    upscaleCanvasMode(scale, $('upSharpen').checked);
    setUpStatus('');
    syncResizeInputs();
    updatePreview();
    $('upInfo').textContent = 'Before: ' + before + ' px, after: ' + state.work.width + ' x ' + state.work.height + ' px (canvas mode).';
    showStatus('Upscale done: ' + state.work.width + ' x ' + state.work.height + ' px.', 'ok');
  } finally {
    upscaling = false;
    $('upApply').disabled = false;
  }
}

/* ---------- SVG to PNG ---------- */
async function convertSvgFile() {
  const input = $('svgInput');
  const file = input.files && input.files[0];
  if (!file) { $('svgStatus').textContent = 'Choose an SVG file first.'; return; }
  const width = Math.max(16, Number($('svgWidth').value) || 1024);
  const format = $('svgFormat').value;
  try {
    const text = await file.text();
    const blob = svgToBlob(text, width);
    const img = await loadImage(blob);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const outBlob = await canvasToBlob(c, format, 0.92);
    const entry = makeEntry(
      file.name.replace(/\.svg$/i, '.' + (format === 'jpeg' ? 'jpg' : format)),
      outBlob, img
    );
    state.files.push(entry);
    setActive(entry.id);
    state.exportFormat = format;
    $('dlFormat').value = format;
    $('svgStatus').textContent = 'SVG converted to ' + format.toUpperCase() + ', size ' + c.width + ' x ' + c.height + ' px.';
    showStatus('SVG converted.', 'ok');
  } catch (err) {
    $('svgStatus').textContent = 'Failed to convert SVG: ' + (err && err.message ? err.message : 'invalid file.');
  }
}

/* ---------- EPS via Photopea ---------- */
let epsFile = null;
function setEpsStatus(msg) { const el = $('epsStatus'); if (el) el.textContent = msg || ''; }
async function convertEps() {
  if (!epsFile) { setEpsStatus('Choose an EPS, AI, or PSD file first.'); return; }
  const format = $('epsFormat').value;
  const targetWidth = Math.max(0, Number($('epsWidth').value) || 0);
  try {
    setEpsStatus('Loading Photopea...');
    const bridge = getHiddenPhotopeaBridge();
    await bridge.ready();
    setEpsStatus('Opening the file in Photopea...');
    const buf = await epsFile.arrayBuffer();
    await bridge.openFile(buf);
    if (targetWidth > 0) {
      setEpsStatus('Setting the result width to ' + targetWidth + ' px...');
      await bridge.resizeToWidth(targetWidth);
    }
    setEpsStatus('Exporting to ' + format.toUpperCase() + '...');
    const blob = await bridge.exportImage(format);
    if (!blob) throw new Error('Photopea did not return a result file.');
    const img = await loadImage(blob);
    const outName = epsFile.name.replace(/\.(eps|ai|psd|ps)$/i, '') + '.' + (format === 'jpeg' ? 'jpg' : format);
    const entry = makeEntry(outName, blob, img);
    state.files.push(entry);
    setActive(entry.id);
    state.exportFormat = format;
    $('dlFormat').value = format;
    setEpsStatus('');
    showStatus('EPS converted to ' + format.toUpperCase() + ' through Photopea.', 'ok');
  } catch (err) {
    setEpsStatus('');
    showStatus('EPS conversion failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- Edit di Photopea ---------- */
let editorBridge = null;
function setPpStatus(msg) { const el = $('ppStatus'); if (el) el.textContent = msg || ''; }
async function ensureEditorBridge() {
  if (editorBridge) return editorBridge;
  const frame = $('ppFrame');
  if (!frame.getAttribute('src')) frame.setAttribute('src', PHOTOPEA_URL);
  editorBridge = new PhotopeaBridge(frame);
  setPpStatus('Loading Photopea, please wait...');
  try {
    await editorBridge.ready();
    setPpStatus('Photopea is ready. Send the active image to start editing.');
  } catch (err) {
    setPpStatus('Photopea could not be loaded. Check your internet connection, then open this tool again.');
    editorBridge = null;
    throw err;
  }
  return editorBridge;
}
async function sendActiveToPhotopea() {
  if (!activeEntry()) { showStatus('Choose an image first.', 'err'); return; }
  try {
    setPpStatus('Loading Photopea...');
    const bridge = await ensureEditorBridge();
    setPpStatus('Sending the image to Photopea...');
    const blob = await workToBlob('png', 1);
    await bridge.openFile(await blob.arrayBuffer());
    setPpStatus('Image sent. Edit it directly in the Photopea editor above.');
    showStatus('Active image sent to Photopea.', 'ok');
  } catch (err) {
    setPpStatus('');
    showStatus('Failed to send to Photopea: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}
async function fetchFromPhotopea() {
  if (!editorBridge) { setPpStatus('Open the Photopea editor first and send an image.'); return; }
  try {
    setPpStatus('Getting the result from Photopea...');
    const blob = await editorBridge.exportImage('png');
    if (!blob) throw new Error('Photopea did not return an image.');
    const img = await loadImage(blob);
    const entry = makeEntry('photopea-result.png', blob, img);
    state.files.push(entry);
    setActive(entry.id);
    state.exportFormat = 'png';
    $('dlFormat').value = 'png';
    setPpStatus('The Photopea result is now the active image.');
    showStatus('The edited result from Photopea was retrieved.', 'ok');
  } catch (err) {
    setPpStatus('');
    showStatus('Failed to get the result: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- batch ZIP ---------- */
function toolLabel(name) { return TOOL_LABELS[name] || name; }
function imageToCanvas(img) {
  if (img instanceof HTMLCanvasElement) return copyCanvas(img);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return c;
}
async function batchTransform(entry, tool) {
  const img = entry.edited || entry.img;
  const src = imageToCanvas(img);
  if (tool === 'compress') {
    const format = $('cmpFormat').value;
    const quality = Number($('cmpQuality').value) / 100;
    const target = Number($('cmpTarget').value) || 0;
    const blob = await compressCanvas(src, format, quality, target);
    return { blob, name: baseName(entry.name) + '-compressed.' + extFor(format) };
  }
  if (tool === 'resize') {
    const w = Number($('rsWidth').value);
    const h = Number($('rsHeight').value);
    if (!w || !h) throw new Error('enter the resize width and height first.');
    const c = resizeCanvas(src, w, h);
    const blob = await canvasToBlob(c, 'png');
    return { blob, name: baseName(entry.name) + '-resize.png' };
  }
  if (tool === 'convert') {
    const format = $('cvFormat').value;
    const blob = await canvasToBlob(src, format, 0.92);
    return { blob, name: baseName(entry.name) + '-convert.' + extFor(format) };
  }
  if (tool === 'watermark') {
    drawWatermarkOn(src, watermarkSettings());
    const blob = await canvasToBlob(src, 'png');
    return { blob, name: baseName(entry.name) + '-watermark.png' };
  }
  if (tool === 'metadata') {
    const blob = await canvasToBlob(src, 'png');
    return { blob, name: baseName(entry.name) + '-clean.png' };
  }
  throw new Error('this tool does not support batch.');
}
async function downloadAllZip() {
  if (!state.files.length) { showStatus('No image yet.', 'err'); return; }
  if (typeof JSZip === 'undefined') {
    showStatus('The ZIP library has not loaded yet. Check your internet connection, then reload the page.', 'err');
    return;
  }
  const supported = ['compress', 'resize', 'convert', 'watermark', 'metadata'];
  if (!supported.includes(state.tool)) {
    showStatus('The ' + toolLabel(state.tool || 'this') + ' tool does not support batch yet. Choose compress, resize, convert, watermark, or remove metadata.', 'err');
    return;
  }
  showStatus('Processing ' + state.files.length + ' images, please wait...');
  try {
    const zip = new JSZip();
    for (const entry of state.files) {
      const out = await batchTransform(entry, state.tool);
      zip.file(out.name, out.blob);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'image-tools-batch.zip');
    showStatus('ZIP with ' + state.files.length + ' images created.', 'ok');
  } catch (err) {
    showStatus('Batch failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- 23. pattern generator ---------- */
const PG_MM = 9; // mm -> viewBox units (1000x1000 box, center 500,500)
function pgMulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pgFmt(n) { return String(Math.round(n * 10) / 10); }
function pgGuillochePaths(p) {
  const cx = 500, cy = 500, twist = p.twist * Math.PI / 180;
  const lines = [];
  const n = Math.max(1, Math.round(p.lines));
  for (let i = 0; i < n; i++) {
    const rb = n === 1 ? (p.rMin + p.rMax) / 2 * PG_MM : (p.rMin + (p.rMax - p.rMin) * i / (n - 1)) * PG_MM;
    const amp = p.amp * PG_MM, amp2 = p.amp2 * PG_MM;
    let d = '';
    const steps = 720;
    for (let s = 0; s <= steps; s++) {
      const th = s / steps * Math.PI * 2;
      const r = rb + amp * Math.sin(p.waves * th + twist) + amp2 * Math.sin(p.waves2 * th);
      const x = cx + r * Math.cos(th), y = cy + r * Math.sin(th);
      d += (s === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
    }
    lines.push(d + 'Z');
  }
  return lines;
}
function pgGcd(a, b) { return b ? pgGcd(b, a % b) : a; }
function pgSpirographPath(p) {
  const R = p.ring * PG_MM, r = p.wheel * PG_MM, d = p.pen * PG_MM;
  const cx = 500, cy = 500;
  const turns = r / pgGcd(R, r);
  const steps = 1800;
  let path = '';
  for (let s = 0; s <= steps; s++) {
    const t = s / steps * Math.PI * 2 * turns;
    const x = cx + (R - r) * Math.cos(t) + d * Math.cos((R - r) / r * t);
    const y = cy + (R - r) * Math.sin(t) - d * Math.sin((R - r) / r * t);
    path += (s === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
  }
  return path + 'Z';
}
function pgClipHalfPlane(poly, ax, ay, bx, by) {
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const dx = bx - ax, dy = by - ay;
  const val = (x, y) => (x - mx) * dx + (y - my) * dy;
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i], prev = poly[(i + poly.length - 1) % poly.length];
    const vc = val(cur[0], cur[1]), vp = val(prev[0], prev[1]);
    if (vc <= 0) {
      if (vp > 0) {
        const t = vp / (vp - vc);
        out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t]);
      }
      out.push(cur);
    } else if (vp <= 0) {
      const t = vp / (vp - vc);
      out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t]);
    }
  }
  return out;
}
function pgVoronoiCells(p) {
  const rand = pgMulberry32(p.seed * 1000 + 7);
  const minD = p.spacing * PG_MM;
  let pts = [];
  let guard = 0;
  while (pts.length < 400 && guard++ < 20000) {
    const x = rand() * 1000, y = rand() * 1000;
    let ok = true;
    for (const q of pts) {
      const dx = q[0] - x, dy = q[1] - y;
      if (dx * dx + dy * dy < minD * minD) { ok = false; break; }
    }
    if (ok) pts.push([x, y]);
  }
  const cellOf = (px, py, points) => {
    let poly = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
    for (let j = 0; j < points.length; j++) {
      poly = pgClipHalfPlane(poly, px, py, points[j][0], points[j][1]);
      if (!poly.length) break;
    }
    return poly;
  };
  for (let it = 0; it < p.relax; it++) {
    const next = [];
    for (let i = 0; i < pts.length; i++) {
      const poly = cellOf(pts[i][0], pts[i][1], pts);
      if (poly.length >= 3) {
        let ax = 0, ay = 0, ar = 0;
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k], b = poly[(k + 1) % poly.length];
          const cr = a[0] * b[1] - b[0] * a[1];
          ar += cr; ax += (a[0] + b[0]) * cr; ay += (a[1] + b[1]) * cr;
        }
        ar /= 2;
        if (Math.abs(ar) > 1) next.push([ax / (6 * ar), ay / (6 * ar)]);
        else next.push(pts[i]);
      } else next.push(pts[i]);
    }
    pts = next;
  }
  // Replicate the point set into neighboring tiles so cells are the true
  // periodic cells: outlines meet across tile edges with no cut.
  const pts9 = [];
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      for (const q of pts) pts9.push([q[0] + i * 1000, q[1] + j * 1000]);
    }
  }
  const cells = [];
  for (let i = 0; i < pts.length; i++) {
    const px = pts[i][0], py = pts[i][1];
    const near = pts9.filter((q) => {
      const dx = q[0] - px, dy = q[1] - py;
      return dx * dx + dy * dy < 450 * 450;
    });
    const poly = cellOf(px, py, near);
    if (poly.length >= 3) cells.push(poly);
  }
  return cells;
}
function pgVal(id, def) {
  const el = $(id);
  if (!el) return def;
  const v = Number(el.value);
  return isNaN(v) ? def : v;
}
function pgChecked(id) {
  const el = $(id);
  return el ? el.checked : false;
}
function pgPath(d, p, sw) {
  return '<path d="' + d + '" fill="none" stroke="' + p.color + '" stroke-width="' + (sw || p.thickness || 2) + '"/>';
}
function pgStarPoints(cx, cy, rOut, rIn, rot) {
  const pts = [];
  for (let k = 0; k < 10; k++) {
    const r = k % 2 === 0 ? rOut : rIn;
    const a = (rot || 0) + k * Math.PI / 5 - Math.PI / 2;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}
// Snap a target spacing so an integer number of cells fits exactly in the 1000 tile.
function pgSnap(target) {
  const n = Math.max(1, Math.round(1000 / Math.max(1, target)));
  return 1000 / n;
}
// Circle with wrapped copies when it crosses a tile edge (seamless tiling).
function pgWrapDot(x, y, r, fill) {
  let out = '<circle cx="' + pgFmt(x) + '" cy="' + pgFmt(y) + '" r="' + pgFmt(r) + '" fill="' + fill + '"/>';
  const ox = [], oy = [];
  if (x - r < 0) ox.push(1000);
  if (x + r > 1000) ox.push(-1000);
  if (y - r < 0) oy.push(1000);
  if (y + r > 1000) oy.push(-1000);
  for (const dx of ox) out += '<circle cx="' + pgFmt(x + dx) + '" cy="' + pgFmt(y) + '" r="' + pgFmt(r) + '" fill="' + fill + '"/>';
  for (const dy of oy) out += '<circle cx="' + pgFmt(x) + '" cy="' + pgFmt(y + dy) + '" r="' + pgFmt(r) + '" fill="' + fill + '"/>';
  for (const dx of ox) for (const dy of oy) out += '<circle cx="' + pgFmt(x + dx) + '" cy="' + pgFmt(y + dy) + '" r="' + pgFmt(r) + '" fill="' + fill + '"/>';
  return out;
}
// Polygon with wrapped copies when its bounding box crosses a tile edge.
function pgWrapPoly(pts, fill, stroke, sw) {
  const str = (list) => '<polygon points="' + list.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + sw + '"/>';
  let out = str(pts);
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const pt of pts) {
    minX = Math.min(minX, pt[0]); maxX = Math.max(maxX, pt[0]);
    minY = Math.min(minY, pt[1]); maxY = Math.max(maxY, pt[1]);
  }
  const ox = [], oy = [];
  if (minX < 0) ox.push(1000);
  if (maxX > 1000) ox.push(-1000);
  if (minY < 0) oy.push(1000);
  if (maxY > 1000) oy.push(-1000);
  const shift = (dx, dy) => pts.map((pt) => [pt[0] + dx, pt[1] + dy]);
  for (const dx of ox) out += str(shift(dx, 0));
  for (const dy of oy) out += str(shift(0, dy));
  for (const dx of ox) for (const dy of oy) out += str(shift(dx, dy));
  return out;
}
// Wrap pattern content in 9 translated copies clipped to the tile: the rendered
// tile becomes the period of an infinite pattern, so it tiles seamlessly.
function pgWrapGroup(inner) {
  let out = '<defs><clipPath id="pgClipTile"><rect x="0" y="0" width="1000" height="1000"/></clipPath></defs>';
  out += '<g clip-path="url(#pgClipTile)">';
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      out += '<g transform="translate(' + (i * 1000) + ',' + (j * 1000) + ')">' + inner + '</g>';
    }
  }
  return out + '</g>';
}
function pgDots(p) {
  const sp = pgSnap(p.dotSpacing), r = Math.max(1, p.dotSize);
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      out += pgWrapDot(x, y, r, p.color);
    }
  }
  return out;
}
function pgTruchet(p) {
  const s = pgSnap(p.truchetSize), r = s / 2, rr = pgFmt(r);
  const rand = pgMulberry32(p.truchetSeed * 1000 + 13);
  const n = Math.round(1000 / s);
  const mirror = (v) => (v === 0 ? 1 : v === 1 ? 0 : v === 2 ? 3 : 2);
  const grid = [];
  for (let y = 0; y < n; y++) {
    grid.push([]);
    for (let x = 0; x < n; x++) grid[y].push(Math.floor(rand() * 4));
  }
  // Mirror the last row and column so arcs meet across tile edges (toroidal).
  for (let y = 0; y < n - 1; y++) grid[y][n - 1] = mirror(grid[y][0]);
  for (let x = 0; x < n - 1; x++) grid[n - 1][x] = mirror(grid[0][x]);
  grid[n - 1][n - 1] = mirror(mirror(grid[0][0]));
  let out = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = grid[y][x];
      const mx = pgFmt(x * s + r), my = pgFmt(y * s + r);
      const x2 = pgFmt((x + 1) * s), y2 = pgFmt((y + 1) * s);
      const xs = pgFmt(x * s), ys = pgFmt(y * s);
      if (v === 0) {
        out += pgPath('M' + mx + ' ' + ys + ' A' + rr + ' ' + rr + ' 0 0 1 ' + xs + ' ' + my + ' M' + mx + ' ' + y2 + ' A' + rr + ' ' + rr + ' 0 0 1 ' + x2 + ' ' + my, p);
      } else if (v === 1) {
        out += pgPath('M' + mx + ' ' + ys + ' A' + rr + ' ' + rr + ' 0 0 0 ' + x2 + ' ' + my + ' M' + xs + ' ' + my + ' A' + rr + ' ' + rr + ' 0 0 0 ' + mx + ' ' + y2, p);
      } else if (v === 2) {
        out += pgPath('M' + xs + ' ' + ys + ' L' + x2 + ' ' + y2, p);
      } else {
        out += pgPath('M' + x2 + ' ' + ys + ' L' + xs + ' ' + y2, p);
      }
    }
  }
  return out;
}
function pgTessellation(p) {
  const w = Math.max(0.5, p.thickness || 2);
  // Snap the hex lattice so it is periodic with the 1000 tile (slight stretch).
  // dx must divide 1000; 2*dy must divide 1000 so row parity matches at the seam.
  const dx = pgSnap(Math.sqrt(3) * p.hexSize);
  const dy = 1000 / (2 * Math.max(1, Math.round(1000 / (3 * p.hexSize))));
  const wx = dx / 2, hy = dy / 1.5;
  let out = '';
  let row = 0;
  for (let cy = 0; cy < 1000 + hy; cy += dy, row++) {
    const off = row % 2 === 0 ? 0 : dx / 2;
    for (let cx = -wx; cx < 1000 + wx; cx += dx) {
      const pts = [
        [cx + off, cy - hy], [cx + off + wx, cy - hy / 2], [cx + off + wx, cy + hy / 2],
        [cx + off, cy + hy], [cx + off - wx, cy + hy / 2], [cx + off - wx, cy - hy / 2],
      ];
      out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + w + '"/>';
    }
  }
  return out;
}
function pgWaves(p) {
  const n = Math.max(1, Math.round(p.waveLines));
  let out = '';
  for (let i = 0; i < n; i++) {
    const y0 = (i + 0.5) * 1000 / n;
    let d = '';
    for (let x = 0; x <= 1000; x += 20) {
      const y = y0 + p.waveAmp * Math.sin(p.waveFreq * Math.PI * 2 * x / 1000);
      d += (x === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
    }
    out += pgPath(d, p);
  }
  return out;
}
function pgWavyRings(p) {
  const cx = 500, cy = 500, maxR = 460;
  const n = Math.max(1, Math.round(p.wrRings));
  let out = '';
  for (let i = 0; i < n; i++) {
    const rb = maxR * (i + 1) / n;
    let d = '';
    for (let s = 0; s <= 360; s++) {
      const th = s / 360 * Math.PI * 2;
      const r = rb + p.wrAmp * Math.sin(p.wrLobes * th);
      d += (s === 0 ? 'M' : 'L') + pgFmt(cx + r * Math.cos(th)) + ' ' + pgFmt(cy + r * Math.sin(th));
    }
    out += pgPath(d + 'Z', p);
  }
  return out;
}
function pgHalftone(p) {
  const sp = 40;
  // Sinusoidal gradient with integer periods: periodic with the tile, so it tiles.
  // The angle slider picks the nearest of 8 directions.
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const dir = dirs[Math.round(((p.htAngle % 360) + 360) % 360 / 45) % 8];
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const g = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (dir[0] * x + dir[1] * y) / 1000);
      const r = p.htMin + (p.htMax - p.htMin) * g;
      out += pgWrapDot(x, y, r, p.color);
    }
  }
  return out;
}
function pgStippling(p) {
  const rand = pgMulberry32(p.stipSeed * 1000 + 29);
  const n = Math.max(10, Math.round(p.stipCount));
  let out = '', made = 0, guard = 0;
  while (made < n && guard++ < n * 30) {
    const x = rand() * 1000, y = rand() * 1000;
    const d = Math.hypot(x - 500, y - 500) / 700;
    if (rand() > Math.pow(Math.max(0, 1 - d), 1.2)) continue;
    const r = p.stipSize * (0.7 + 0.6 * rand());
    out += pgWrapDot(x, y, r, p.color);
    made++;
  }
  return out;
}
function pgHatching(p) {
  // Only rational-slope angles tile a square seamlessly; snap to the nearest
  // of 0, 26.57, 45, 63.43, 90 degrees and snap the gap to a safe value.
  const opts = [[0, 0, 1], [26.57, 1, 2], [45, 1, 1], [63.43, 2, 1], [90, 1, 0]];
  let best = opts[0], bd = 1e9;
  for (const o of opts) {
    const d = Math.abs(o[0] - p.hatchAngle);
    if (d < bd) { bd = d; best = o; }
  }
  const L = Math.sqrt(best[1] * best[1] + best[2] * best[2]);
  const gap = 1000 / (Math.max(1, Math.round(1000 / (L * Math.max(4, p.hatchGap)))) * L);
  const mk = (px, qx) => {
    const dx = qx / L, dy = px / L;
    const nx = -px / L, ny = qx / L;
    let s = '';
    for (let off = -707; off <= 707; off += gap) {
      const cx = 500 + nx * off, cy = 500 + ny * off;
      s += '<line x1="' + pgFmt(cx - dx * 800) + '" y1="' + pgFmt(cy - dy * 800) + '" x2="' + pgFmt(cx + dx * 800) + '" y2="' + pgFmt(cy + dy * 800) + '" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
    return s;
  };
  let out = '<defs><clipPath id="pgClipHatch"><rect x="0" y="0" width="1000" height="1000"/></clipPath></defs>';
  out += '<g clip-path="url(#pgClipHatch)">' + mk(best[1], best[2]);
  if (p.hatchCross) out += mk(best[2], -best[1]);
  return out + '</g>';
}
function pgPenrose(p) {
  const R = Math.max(10, p.penSize), rIn = R * 0.382;
  const dx = R * 1.9, dy = R * 1.65;
  let out = '';
  let row = 0;
  for (let cy = R; cy < 1000 + R; cy += dy, row++) {
    const off = row % 2 === 0 ? 0 : dx / 2;
    for (let cx = R; cx < 1000 + R; cx += dx) {
      for (let layer = 0; layer < Math.max(1, Math.round(p.penIter)); layer++) {
        const sc = 1 - layer * 0.32;
        if (sc <= 0.2) break;
        const pts = pgStarPoints(cx + off, cy, R * sc, rIn * sc, row % 2 === 0 ? 0 : Math.PI / 5);
        out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
      }
    }
  }
  return out;
}
function pgFieldLines(p) {
  const rand = pgMulberry32(p.flSeed * 1000 + 47);
  const n = Math.max(1, Math.round(p.flLines));
  const f = p.flFlow / 50;
  let out = '';
  for (let i = 0; i < n; i++) {
    let x = rand() * 1000, y = rand() * 1000;
    let d = 'M' + pgFmt(x) + ' ' + pgFmt(y);
    for (let s = 0; s < 70; s++) {
      // Periodic flow field (integer periods) so lines continue across edges.
      const th = f * 2 * Math.sin(Math.PI * 2 * x / 1000 + p.flSeed) + f * 1.5 * Math.cos(Math.PI * 2 * y / 1000 + p.flSeed * 1.7) + 0.3 * Math.sin(Math.PI * 2 * (x + y) / 1000);
      x += Math.cos(th) * 14; y += Math.sin(th) * 14;
      if (x < 0) { x += 1000; d += 'M' + pgFmt(x) + ' ' + pgFmt(y); }
      else if (x > 1000) { x -= 1000; d += 'M' + pgFmt(x) + ' ' + pgFmt(y); }
      if (y < 0) { y += 1000; d += 'M' + pgFmt(x) + ' ' + pgFmt(y); }
      else if (y > 1000) { y -= 1000; d += 'M' + pgFmt(x) + ' ' + pgFmt(y); }
      d += 'L' + pgFmt(x) + ' ' + pgFmt(y);
    }
    out += pgPath(d, p);
  }
  return out;
}
function pgSunburst(p) {
  const n = Math.max(2, Math.round(p.sbRays));
  const step = Math.PI * 2 / n, len = Math.max(50, p.sbLen), inner = Math.max(0, p.sbInner);
  let out = '';
  for (let i = 0; i < n; i++) {
    const a0 = i * step, a1 = a0 + step * 0.5;
    const pts = [];
    if (inner > 0) {
      pts.push([500 + inner * Math.cos(a0), 500 + inner * Math.sin(a0)]);
      pts.push([500 + inner * Math.cos(a1), 500 + inner * Math.sin(a1)]);
    } else {
      pts.push([500, 500]);
    }
    pts.push([500 + len * Math.cos(a1), 500 + len * Math.sin(a1)]);
    pts.push([500 + len * Math.cos(a0), 500 + len * Math.sin(a0)]);
    out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="' + p.color + '"/>';
  }
  return out;
}
function pgConcentric(p) {
  const n = Math.max(1, Math.round(p.ccCount));
  let out = '';
  for (let i = 1; i <= n; i++) {
    out += '<circle cx="500" cy="500" r="' + pgFmt(i * p.ccGap) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
  }
  return out;
}
function pgChecker(p) {
  let cols = Math.max(1, Math.round(p.ckCols));
  const rows = Math.max(1, Math.round(p.ckRows));
  // With offset rows the pattern period is 2 cells, so columns must be even.
  if (p.ckOffset && cols % 2 === 1) cols += 1;
  const w = 1000 / cols, h = 1000 / rows;
  let out = '';
  for (let r = 0; r < rows; r++) {
    const off = p.ckOffset && r % 2 === 1 ? -w / 2 : 0;
    for (let c = -1; c <= cols; c++) {
      if ((c + r) % 2 !== 0) continue;
      const x = off + c * w;
      if (x + w < 0 || x > 1000) continue;
      out += '<rect x="' + pgFmt(x) + '" y="' + pgFmt(r * h) + '" width="' + pgFmt(w) + '" height="' + pgFmt(h) + '" fill="' + p.color + '"/>';
    }
  }
  return out;
}
function pgZigzag(p) {
  const n = Math.max(1, Math.round(p.zzRows));
  // Waves must be even so the line starts and ends at the same height (seamless).
  const waves = Math.max(2, Math.round(p.zzWaves / 2) * 2);
  let out = '';
  for (let i = 0; i < n; i++) {
    const y0 = (i + 0.5) * 1000 / n;
    let d = '';
    for (let x = 0; x <= 1000; x += 10) {
      const t = x / 1000 * waves;
      const tri = Math.abs(((t % 2) + 2) % 2 - 1) * 2 - 1;
      const y = y0 + p.zzAmp * tri;
      d += (x === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
    }
    out += pgPath(d, p);
  }
  return out;
}
function pgSpiral(p) {
  const turns = Math.max(0.5, p.spTurns);
  let d = '';
  const steps = Math.round(turns * 360);
  for (let s = 0; s <= steps; s++) {
    const th = s / steps * Math.PI * 2 * turns;
    const r = p.spGap * th / (Math.PI * 2);
    const x = 500 + r * Math.cos(th), y = 500 + r * Math.sin(th);
    d += (s === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
  }
  return pgPath(d, p);
}
function pgContour(p) {
  const rand = pgMulberry32(p.ctSeed * 1000 + 71);
  const hills = [];
  for (let h = 0; h < 2; h++) {
    hills.push({
      x: 280 + rand() * 440, y: 280 + rand() * 440,
      ph1: rand() * Math.PI * 2, ph2: rand() * Math.PI * 2, ph3: rand() * Math.PI * 2,
    });
  }
  const n = Math.max(1, Math.round(p.ctRings));
  let out = '';
  for (const hill of hills) {
    for (let j = 1; j <= n; j++) {
      const rb = j * 420 / n;
      const amp = p.ctRough * (0.4 + rb / 420);
      let d = '';
      for (let s = 0; s <= 180; s++) {
        const th = s / 180 * Math.PI * 2;
        const r = rb + amp * (Math.sin(3 * th + hill.ph1) + 0.6 * Math.sin(7 * th + hill.ph2) + 0.4 * Math.sin(2 * th + hill.ph3));
        const x = hill.x + r * Math.cos(th), y = hill.y + r * Math.sin(th);
        d += (s === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
      }
      out += pgPath(d + 'Z', p);
    }
  }
  return out;
}
function pgHtRadial(x, y) {
  return Math.max(0, Math.min(1, 1 - Math.hypot(x - 500, y - 500) / 707.1));
}
function pgHalftoneLines(p) {
  const gap = pgSnap(p.hlGap);
  let out = '';
  for (let y = gap / 2; y < 1000; y += gap) {
    for (let x = 0; x < 1000; x += 25) {
      const g = pgHtRadial(x + 12.5, y);
      const sw = p.hlMin + (p.hlMax - p.hlMin) * g;
      out += '<line x1="' + pgFmt(x) + '" y1="' + pgFmt(y) + '" x2="' + pgFmt(Math.min(1000, x + 25)) + '" y2="' + pgFmt(y) + '" stroke="' + p.color + '" stroke-width="' + pgFmt(sw) + '"/>';
    }
  }
  return out;
}
function pgHalftoneDiamonds(p) {
  const sp = pgSnap(p.hdSpacing);
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const g = pgHtRadial(x, y);
      const r = p.hdMin + (p.hdMax - p.hdMin) * g;
      const pts = [[x, y - r], [x + r, y], [x, y + r], [x - r, y]];
      out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgHalftoneCrosses(p) {
  const sp = pgSnap(p.hcSpacing);
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const g = pgHtRadial(x, y);
      const a = p.hcMin + (p.hcMax - p.hcMin) * g;
      out += pgPath('M' + pgFmt(x - a) + ' ' + pgFmt(y) + ' L' + pgFmt(x + a) + ' ' + pgFmt(y) + ' M' + pgFmt(x) + ' ' + pgFmt(y - a) + ' L' + pgFmt(x) + ' ' + pgFmt(y + a), p);
    }
  }
  return out;
}
function pgHalftoneRings(p) {
  const sp = pgSnap(p.hrSpacing);
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const g = pgHtRadial(x, y);
      const r = p.hrMin + (p.hrMax - p.hrMin) * g;
      out += '<circle cx="' + pgFmt(x) + '" cy="' + pgFmt(y) + '" r="' + pgFmt(r) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgHalftoneWaves(p) {
  const sp = pgSnap(p.hwSpacing);
  const k = Math.max(1, Math.round(p.hwWaves));
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const g = 0.5 + 0.5 * Math.sin(Math.PI * 2 * k * x / 1000);
      const r = p.hwMin + (p.hwMax - p.hwMin) * g;
      out += pgWrapDot(x, y, r, p.color);
    }
  }
  return out;
}
function pgTriTessellation(p) {
  const s = pgSnap(p.ttSize);
  const n = Math.round(1000 / s);
  let out = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const x = c * s, y = r * s;
      const flip = p.ttAlt ? (r + c) % 2 === 1 : false;
      const d = flip
        ? 'M' + pgFmt(x) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y + s) + ' L' + pgFmt(x) + ' ' + pgFmt(y + s) + ' Z M' + pgFmt(x) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y + s) + ' Z'
        : 'M' + pgFmt(x) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y + s) + ' Z M' + pgFmt(x) + ' ' + pgFmt(y) + ' L' + pgFmt(x + s) + ' ' + pgFmt(y + s) + ' L' + pgFmt(x) + ' ' + pgFmt(y + s) + ' Z';
      out += pgPath(d, p);
    }
  }
  return out;
}
function pgDiamondGrid(p) {
  const s = pgSnap(p.dgSize);
  const f = p.dgFill / 100;
  const rx = s / 2 * f, ry = s / 2 * f;
  let out = '';
  for (let y = s / 2; y < 1000; y += s) {
    for (let x = s / 2; x < 1000; x += s) {
      const pts = [[x, y - ry], [x + rx, y], [x, y + ry], [x - rx, y]];
      out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgPlusGrid(p) {
  const sp = pgSnap(p.pgSpacing);
  const a = Math.max(2, p.pgArm);
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      out += pgPath('M' + pgFmt(x - a) + ' ' + pgFmt(y) + ' L' + pgFmt(x + a) + ' ' + pgFmt(y) + ' M' + pgFmt(x) + ' ' + pgFmt(y - a) + ' L' + pgFmt(x) + ' ' + pgFmt(y + a), p);
    }
  }
  return out;
}
function pgCirclePacking(p) {
  const rand = pgMulberry32(p.cpSeed * 1000 + 53);
  const circles = [];
  let guard = 0;
  const want = Math.max(5, Math.round(p.cpCount));
  while (circles.length < want && guard++ < want * 60) {
    const r = p.cpMin + rand() * (p.cpMax - p.cpMin);
    const x = rand() * 1000, y = rand() * 1000;
    let ok = true;
    for (const c of circles) {
      const dx = c[0] - x, dy = c[1] - y;
      if (dx * dx + dy * dy < (c[2] + r + 4) * (c[2] + r + 4)) { ok = false; break; }
    }
    if (ok) circles.push([x, y, r]);
  }
  let out = '';
  for (const c of circles) {
    out += '<circle cx="' + pgFmt(c[0]) + '" cy="' + pgFmt(c[1]) + '" r="' + pgFmt(c[2]) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    const ox = [], oy = [];
    if (c[0] - c[2] < 0) ox.push(1000);
    if (c[0] + c[2] > 1000) ox.push(-1000);
    if (c[1] - c[2] < 0) oy.push(1000);
    if (c[1] + c[2] > 1000) oy.push(-1000);
    const draw = (dx, dy) => '<circle cx="' + pgFmt(c[0] + dx) + '" cy="' + pgFmt(c[1] + dy) + '" r="' + pgFmt(c[2]) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    for (const dx of ox) out += draw(dx, 0);
    for (const dy of oy) out += draw(0, dy);
    for (const dx of ox) for (const dy of oy) out += draw(dx, dy);
  }
  return out;
}
function pgArcs(p) {
  const perRow = Math.max(1, Math.round(p.arPerRow));
  const rows = Math.max(1, Math.round(p.arRows));
  const w = 1000 / perRow, h = 1000 / rows;
  const r = w / 2, hh = h * (p.arHeight / 100);
  let out = '';
  for (let r0 = 0; r0 < rows; r0++) {
    for (let c = 0; c < perRow; c++) {
      const cx = c * w + w / 2, base = (r0 + 1) * h;
      out += pgPath('M' + pgFmt(cx - r) + ' ' + pgFmt(base) + ' A' + pgFmt(r) + ' ' + pgFmt(hh) + ' 0 0 1 ' + pgFmt(cx + r) + ' ' + pgFmt(base), p);
    }
  }
  return out;
}
function pgScallops(p) {
  const w = pgSnap(p.scWidth);
  let rows = Math.max(1, Math.round(p.scRows));
  if (rows % 2 === 1) rows += 1; // offset rows alternate, so rows must be even
  const rh = 1000 / rows;
  const overlap = p.scOverlap / 100;
  const r = w / 2;
  let out = '';
  for (let row = 0; row < rows; row++) {
    const off = row % 2 === 1 ? w / 2 : 0;
    const y = row * rh + rh * overlap;
    for (let x = -w; x < 1000 + w; x += w) {
      const cx = x + off;
      out += pgPath('M' + pgFmt(cx - r) + ' ' + pgFmt(y) + ' A' + pgFmt(r) + ' ' + pgFmt(rh / 2) + ' 0 0 0 ' + pgFmt(cx + r) + ' ' + pgFmt(y), p);
    }
  }
  return out;
}
function pgBasketWeave(p) {
  const s = 1000 / (2 * Math.max(1, Math.round(1000 / (2 * Math.max(10, p.bwSize)))));
  const ins = Math.max(0, p.bwInset);
  const w = Math.max(0.5, p.thickness || 2);
  let out = '';
  const rect = (x, y, rw, rh) => '<rect x="' + pgFmt(x + ins) + '" y="' + pgFmt(y + ins) + '" width="' + pgFmt(rw - 2 * ins) + '" height="' + pgFmt(rh - 2 * ins) + '" fill="none" stroke="' + p.color + '" stroke-width="' + w + '"/>';
  const n = Math.round(1000 / (2 * s));
  for (let by = 0; by < n; by++) {
    for (let bx = 0; bx < n; bx++) {
      const x = bx * 2 * s, y = by * 2 * s;
      if ((bx + by) % 2 === 0) {
        out += rect(x, y, s, 2 * s) + rect(x + s, y, s, 2 * s);
      } else {
        out += rect(x, y, 2 * s, s) + rect(x, y + s, 2 * s, s);
      }
    }
  }
  return out;
}
function pgHerringbone(p) {
  // Bands must be even (direction alternates) and the stripe gap must divide
  // 707 (1000*sin45) so the 45-degree stripes continue across tile edges.
  const bands = 2 * Math.max(1, Math.round(1000 / Math.max(10, p.hbBand) / 2));
  const bh = 1000 / bands;
  const gap = 707.1 / Math.max(1, Math.round(707.1 / Math.max(8, p.hbGap)));
  const w = Math.max(0.5, p.thickness || 2);
  let defs = '<defs>';
  let out = '';
  for (let b = 0; b < bands; b++) {
    const y0 = b * bh, y1 = (b + 1) * bh;
    const dir = b % 2 === 0 ? 1 : -1;
    const a = dir * Math.PI / 4;
    const dx = Math.cos(a), dy = Math.sin(a);
    const nx = -dy, ny = dx;
    defs += '<clipPath id="pgClipHb' + b + '"><rect x="0" y="' + pgFmt(y0) + '" width="1000" height="' + pgFmt(bh) + '"/></clipPath>';
    let s = '';
    for (let off = -1414; off <= 1414; off += gap) {
      const cx = 500 + nx * off, cy = (y0 + y1) / 2 + ny * off;
      s += '<line x1="' + pgFmt(cx - dx * 900) + '" y1="' + pgFmt(cy - dy * 900) + '" x2="' + pgFmt(cx + dx * 900) + '" y2="' + pgFmt(cy + dy * 900) + '" stroke="' + p.color + '" stroke-width="' + w + '"/>';
    }
    out += '<g clip-path="url(#pgClipHb' + b + ')">' + s + '</g>';
  }
  return defs + '</defs>' + out;
}
function pgDiagStripes(p) {
  // Only rational-slope angles tile a square seamlessly; snap to the nearest
  // of 0, 26.57, 45, 63.43, 90 degrees and snap the period to a safe value.
  const opts = [[0, 0, 1], [26.57, 1, 2], [45, 1, 1], [63.43, 2, 1], [90, 1, 0]];
  let best = opts[0], bd = 1e9;
  for (const o of opts) {
    const d = Math.abs(o[0] - p.dsAngle);
    if (d < bd) { bd = d; best = o; }
  }
  const L = Math.sqrt(best[1] * best[1] + best[2] * best[2]);
  const nx = -best[1] / L, ny = best[2] / L;
  const dx = best[2] / L, dy = best[1] / L;
  const target = Math.max(10, p.dsWidth + p.dsGap);
  const m = Math.max(1, Math.round(1000 / (L * target)));
  const per = 1000 / (m * L);
  const wdt = per * p.dsWidth / target;
  let out = '';
  for (let off = -1500; off <= 1500; off += per) {
    const cx = 500 + nx * off, cy = 500 + ny * off;
    const hw = wdt / 2;
    const pts = [
      [cx - dx * 1200 - nx * hw, cy - dy * 1200 - ny * hw],
      [cx + dx * 1200 - nx * hw, cy + dy * 1200 - ny * hw],
      [cx + dx * 1200 + nx * hw, cy + dy * 1200 + ny * hw],
      [cx - dx * 1200 + nx * hw, cy - dy * 1200 + ny * hw],
    ];
    out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="' + p.color + '"/>';
  }
  return out;
}
function pgVerticalBars(p) {
  const per = pgSnap(p.vbWidth + p.vbGap);
  const wdt = per * p.vbWidth / (p.vbWidth + p.vbGap);
  const wave = p.vbWave / 100;
  let out = '';
  let i = 0;
  for (let x = 0; x < 1000; x += per, i++) {
    const wob = 1 + wave * Math.sin(i * 1.3);
    const w = wdt * wob;
    out += '<rect x="' + pgFmt(x) + '" y="0" width="' + pgFmt(w) + '" height="1000" fill="' + p.color + '"/>';
  }
  return out;
}
function pgConcSquares(p) {
  const n = Math.max(1, Math.round(p.csCount));
  // Scale the gap so all n squares fit: count always changes the output.
  const gap = Math.min(Math.max(5, p.csGap), 500 / n);
  let out = '';
  for (let i = 1; i <= n; i++) {
    const h = i * gap;
    out += '<rect x="' + pgFmt(500 - h) + '" y="' + pgFmt(500 - h) + '" width="' + pgFmt(2 * h) + '" height="' + pgFmt(2 * h) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
  }
  return out;
}
function pgGridWaves(p) {
  const sp = pgSnap(p.gwSpacing);
  const k = Math.max(1, Math.round(p.gwWaves));
  const amp = p.gwAmp;
  let out = '';
  for (let x = 0; x <= 1000; x += sp) {
    let d = '';
    for (let y = 0; y <= 1000; y += 20) {
      const xx = x + amp * Math.sin(Math.PI * 2 * k * y / 1000);
      d += (y === 0 ? 'M' : 'L') + pgFmt(xx) + ' ' + pgFmt(y);
    }
    out += pgPath(d, p);
  }
  for (let y = 0; y <= 1000; y += sp) {
    let d = '';
    for (let x = 0; x <= 1000; x += 20) {
      const yy = y + amp * Math.sin(Math.PI * 2 * k * x / 1000);
      d += (x === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(yy);
    }
    out += pgPath(d, p);
  }
  return out;
}
function pgMaze(p) {
  const n = Math.max(2, Math.round(p.mzCells));
  const cell = 1000 / n;
  const rand = pgMulberry32(p.mzSeed * 1000 + 61);
  const right = [], down = [], seen = [];
  for (let r = 0; r < n; r++) {
    right.push([]); down.push([]); seen.push([]);
    for (let c = 0; c < n; c++) { right[r].push(true); down[r].push(true); seen[r].push(false); }
  }
  const stack = [[0, 0]];
  seen[0][0] = true;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const r = cur[0], c = cur[1];
    const opts = [];
    if (r > 0 && !seen[r - 1][c]) opts.push([r - 1, c, 'u']);
    if (r < n - 1 && !seen[r + 1][c]) opts.push([r + 1, c, 'd']);
    if (c > 0 && !seen[r][c - 1]) opts.push([r, c - 1, 'l']);
    if (c < n - 1 && !seen[r][c + 1]) opts.push([r, c + 1, 'r']);
    if (!opts.length) { stack.pop(); continue; }
    const pick = opts[Math.floor(rand() * opts.length)];
    const nr = pick[0], nc = pick[1], dir = pick[2];
    if (dir === 'u') down[nr][nc] = false;
    if (dir === 'd') down[r][c] = false;
    if (dir === 'l') right[nr][nc] = false;
    if (dir === 'r') right[r][c] = false;
    seen[nr][nc] = true;
    stack.push([nr, nc]);
  }
  let d = '';
  d += 'M0 0 L1000 0 L1000 1000 L0 1000 Z';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (right[r][c] && c < n - 1) d += 'M' + pgFmt((c + 1) * cell) + ' ' + pgFmt(r * cell) + ' L' + pgFmt((c + 1) * cell) + ' ' + pgFmt((r + 1) * cell);
      if (down[r][c] && r < n - 1) d += 'M' + pgFmt(c * cell) + ' ' + pgFmt((r + 1) * cell) + ' L' + pgFmt((c + 1) * cell) + ' ' + pgFmt((r + 1) * cell);
    }
  }
  return pgPath(d, p);
}
function pgBrickWall(p) {
  const w = pgSnap(p.brWidth);
  const m = Math.max(1, Math.round(1000 / (2 * Math.max(10, p.brHeight))));
  const h = 1000 / (2 * m);
  const rows = 2 * m;
  let out = '';
  for (let r = 0; r < rows; r++) {
    const off = r % 2 === 1 ? -w / 2 : 0;
    for (let x = off; x < 1000; x += w) {
      out += '<rect x="' + pgFmt(x) + '" y="' + pgFmt(r * h) + '" width="' + pgFmt(w) + '" height="' + pgFmt(h) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgPolkaDots(p) {
  const rand = pgMulberry32(p.pdSeed * 1000 + 67);
  const n = Math.max(5, Math.round(p.pdCount));
  let out = '';
  for (let i = 0; i < n; i++) {
    const x = rand() * 1000, y = rand() * 1000;
    const r = p.pdMin + rand() * (p.pdMax - p.pdMin);
    out += pgWrapDot(x, y, r, p.color);
  }
  return out;
}
function pgStarField(p) {
  const rand = pgMulberry32(p.sfSeed * 1000 + 71);
  const n = Math.max(5, Math.round(p.sfCount));
  let out = '';
  for (let i = 0; i < n; i++) {
    const x = rand() * 1000, y = rand() * 1000;
    const s = p.sfSize * (0.5 + rand());
    const rot = rand() * Math.PI;
    const pts = [];
    for (let k = 0; k < 8; k++) {
      const r = k % 2 === 0 ? s : s * 0.35;
      const a = rot + k * Math.PI / 4;
      pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
    }
    out += pgWrapPoly(pts, p.color, 'none', 0);
  }
  return out;
}
function pgRadialLines(p) {
  const n = Math.max(2, Math.round(p.rlCount));
  const inner = Math.max(0, p.rlInner), len = Math.max(50, p.rlLen);
  let out = '';
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    out += pgPath('M' + pgFmt(500 + inner * Math.cos(a)) + ' ' + pgFmt(500 + inner * Math.sin(a)) + ' L' + pgFmt(500 + len * Math.cos(a)) + ' ' + pgFmt(500 + len * Math.sin(a)), p);
  }
  return out;
}
function pgOpArt(p) {
  const n = Math.max(2, Math.round(p.oaCount));
  const q = p.oaSize / 100;
  const R = 460;
  const w0 = q === 1 ? R / n : R * (1 - q) / (1 - Math.pow(q, n));
  let out = '';
  let r = R;
  for (let i = 0; i < n; i++) {
    const w = w0 * Math.pow(q, i);
    out += '<circle cx="500" cy="500" r="' + pgFmt(r) + '" fill="' + (i % 2 === 0 ? p.color : p.bg) + '"/>';
    r -= w;
    if (r <= 0) break;
  }
  return out;
}
function pgWaveInterf(p) {
  const gap = Math.max(5, p.wiGap);
  const rings = Math.max(1, Math.round(p.wiRings));
  const dist = Math.max(0, p.wiDist);
  let out = '';
  for (let i = 1; i <= rings; i++) {
    const r = i * gap;
    out += '<circle cx="' + pgFmt(500 - dist / 2) + '" cy="500" r="' + pgFmt(r) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    out += '<circle cx="' + pgFmt(500 + dist / 2) + '" cy="500" r="' + pgFmt(r) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
  }
  return out;
}
function pgPetalRadial(p) {
  const n = Math.max(2, Math.round(p.prCount));
  const len = Math.max(50, p.prLen), w = Math.max(5, p.prWidth);
  let out = '';
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    const dx = Math.cos(a), dy = Math.sin(a);
    const px = -dy, py = dx;
    const tx = 500 + len * dx, ty = 500 + len * dy;
    const mx = 500 + len / 2 * dx, my = 500 + len / 2 * dy;
    const d = 'M500 500 Q' + pgFmt(mx + px * w / 2) + ' ' + pgFmt(my + py * w / 2) + ' ' + pgFmt(tx) + ' ' + pgFmt(ty) +
      ' Q' + pgFmt(mx - px * w / 2) + ' ' + pgFmt(my - py * w / 2) + ' 500 500 Z';
    out += '<path d="' + d + '" fill="' + p.color + '"/>';
  }
  return out;
}
function pgFlowerOfLife(p) {
  const R = Math.max(10, p.flRadius);
  const s = R * p.flOverlap / 100;
  const dx = pgSnap(s);
  const dy = 1000 / (2 * Math.max(1, Math.round(1000 / (s * Math.sqrt(3)))));
  let out = '';
  let row = 0;
  for (let cy = 0; cy < 1000 + R; cy += dy, row++) {
    const off = row % 2 === 0 ? 0 : dx / 2;
    for (let cx = -R; cx < 1000 + R; cx += dx) {
      out += '<circle cx="' + pgFmt(cx + off) + '" cy="' + pgFmt(cy) + '" r="' + pgFmt(R) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgIslamicStar(p) {
  const sp = pgSnap(p.isSpacing);
  const rOut = Math.max(5, p.isSize), rIn = rOut * p.isInner / 100;
  let out = '';
  for (let y = sp / 2; y < 1000; y += sp) {
    for (let x = sp / 2; x < 1000; x += sp) {
      const pts = [];
      for (let k = 0; k < 16; k++) {
        const r = k % 2 === 0 ? rOut : rIn;
        const a = k * Math.PI / 8 - Math.PI / 2;
        pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
      }
      out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
    }
  }
  return out;
}
function pgGreekKey(p) {
  const s = pgSnap(p.gkSize);
  const m = Math.max(2, p.gkInset);
  const u = (s - 2 * m) / 4;
  let out = '';
  for (let y = 0; y < 1000; y += s) {
    for (let x = 0; x < 1000; x += s) {
      const pts = [
        [x + m, y + s - m], [x + s - m, y + s - m], [x + s - m, y + m], [x + m, y + m],
        [x + m, y + s - m - u], [x + s - m - u, y + s - m - u], [x + s - m - u, y + m + u], [x + m + u, y + m + u],
      ];
      let d = '';
      pts.forEach((pt, i) => { d += (i === 0 ? 'M' : 'L') + pgFmt(pt[0]) + ' ' + pgFmt(pt[1]); });
      out += pgPath(d, p);
    }
  }
  return out;
}
function pgQuatrefoil(p) {
  const s = pgSnap(p.qfSize);
  const R = s * p.qfLobe / 100;
  let out = '';
  for (let y = s / 2; y < 1000; y += s) {
    for (let x = s / 2; x < 1000; x += s) {
      const d = 'M' + pgFmt(x - R) + ' ' + pgFmt(y - R) +
        ' A' + pgFmt(R) + ' ' + pgFmt(R) + ' 0 0 1 ' + pgFmt(x + R) + ' ' + pgFmt(y - R) +
        ' A' + pgFmt(R) + ' ' + pgFmt(R) + ' 0 0 1 ' + pgFmt(x + R) + ' ' + pgFmt(y + R) +
        ' A' + pgFmt(R) + ' ' + pgFmt(R) + ' 0 0 1 ' + pgFmt(x - R) + ' ' + pgFmt(y + R) +
        ' A' + pgFmt(R) + ' ' + pgFmt(R) + ' 0 0 1 ' + pgFmt(x - R) + ' ' + pgFmt(y - R) + ' Z';
      out += pgPath(d, p);
    }
  }
  return out;
}
function pgChevronBands(p) {
  const target = Math.max(10, p.cbHeight + p.cbGap);
  const n = Math.max(1, Math.round(1000 / target));
  const per = 1000 / n;
  const bh = per * p.cbHeight / target;
  const depth = Math.max(0, p.cbDepth);
  let out = '';
  for (let y0 = 0; y0 < 1000; y0 += per) {
    const pts = [
      [0, y0], [500, y0 + depth], [1000, y0],
      [1000, y0 + bh], [500, y0 + depth + bh], [0, y0 + bh],
    ];
    out += '<polygon points="' + pts.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="' + p.color + '"/>';
  }
  return out;
}
function pgSquiggle(p) {
  const rand = pgMulberry32(p.sqSeed * 1000 + 83);
  const n = Math.max(1, Math.round(p.sqLines));
  let out = '';
  for (let i = 0; i < n; i++) {
    const y0 = 40 + rand() * 920;
    const amp = 5 + rand() * Math.max(1, p.sqAmp);
    const k1 = 1 + Math.floor(rand() * 4), k2 = 1 + Math.floor(rand() * 4);
    const ph1 = rand() * Math.PI * 2, ph2 = rand() * Math.PI * 2;
    let d = '';
    for (let x = 0; x <= 1000; x += 10) {
      const y = y0 + amp * Math.sin(Math.PI * 2 * k1 * x / 1000 + ph1) + amp * 0.5 * Math.sin(Math.PI * 2 * k2 * x / 1000 + ph2);
      d += (x === 0 ? 'M' : 'L') + pgFmt(x) + ' ' + pgFmt(y);
    }
    out += pgPath(d, p);
  }
  return out;
}
const PG_NEW_BUILDERS = {
  dots: pgDots, truchet: pgTruchet, tessellation: pgTessellation, waves: pgWaves,
  wavyrings: pgWavyRings, halftone: pgHalftone, stippling: pgStippling, hatching: pgHatching,
  penrose: pgPenrose, fieldlines: pgFieldLines, sunburst: pgSunburst,
  concentric: pgConcentric, checker: pgChecker, zigzag: pgZigzag, spiral: pgSpiral, contour: pgContour,
  halftonelines: pgHalftoneLines, halftonediamonds: pgHalftoneDiamonds, halftonecrosses: pgHalftoneCrosses,
  halftonerings: pgHalftoneRings, halftonewaves: pgHalftoneWaves, tritessellation: pgTriTessellation,
  diamondgrid: pgDiamondGrid, plusgrid: pgPlusGrid, circlepacking: pgCirclePacking,
  arcs: pgArcs, scallops: pgScallops, basketweave: pgBasketWeave, herringbone: pgHerringbone,
  diagstripes: pgDiagStripes, verticalbars: pgVerticalBars, concsquares: pgConcSquares,
  gridwaves: pgGridWaves, maze: pgMaze, brickwall: pgBrickWall, polkadots: pgPolkaDots,
  starfield: pgStarField, radiallines: pgRadialLines, opart: pgOpArt, waveinterf: pgWaveInterf,
  petalradial: pgPetalRadial, floweroflife: pgFlowerOfLife, islamicstar: pgIslamicStar,
  greekkey: pgGreekKey, quatrefoil: pgQuatrefoil, chevronbands: pgChevronBands, squiggle: pgSquiggle,
};
const PG_FILE_NAMES = {
  guilloche: 'guilloche-rosette', spirograph: 'spirograph-star', voronoi: 'voronoi-cells',
  dots: 'dot-grid', truchet: 'truchet-tiles', tessellation: 'hexagonal-tessellation', waves: 'line-waves',
  wavyrings: 'wavy-rings', halftone: 'halftone-dots', stippling: 'stippling-dots', hatching: 'hatching-lines',
  penrose: 'penrose-star-tiling', fieldlines: 'field-lines', sunburst: 'sunburst-rays',
  concentric: 'concentric-circles', checker: 'checkerboard', zigzag: 'zigzag-chevron', spiral: 'archimedes-spiral',
  contour: 'contour-lines',
  halftonelines: 'halftone-lines', halftonediamonds: 'halftone-diamonds', halftonecrosses: 'halftone-crosses',
  halftonerings: 'halftone-rings', halftonewaves: 'halftone-waves', tritessellation: 'triangle-tessellation',
  diamondgrid: 'diamond-grid', plusgrid: 'plus-grid', circlepacking: 'circle-packing',
  arcs: 'arcs', scallops: 'scallops', basketweave: 'basket-weave', herringbone: 'herringbone',
  diagstripes: 'diagonal-stripes', verticalbars: 'vertical-bars', concsquares: 'concentric-squares',
  gridwaves: 'grid-waves', maze: 'maze', brickwall: 'brick-wall', polkadots: 'polka-dots',
  starfield: 'star-field', radiallines: 'radial-lines', opart: 'op-art-circles', waveinterf: 'wave-interference',
  petalradial: 'petal-radial', floweroflife: 'flower-of-life', islamicstar: 'islamic-star',
  greekkey: 'greek-key', quatrefoil: 'quatrefoil', chevronbands: 'chevron-bands', squiggle: 'squiggle-lines',
};
// Tileable patterns: genuinely seamless (grids snapped, periodic functions, or wrapped).
const PG_TILEABLE = ['voronoi', 'dots', 'truchet', 'tessellation', 'waves', 'wavyrings',
  'halftone', 'stippling', 'hatching', 'fieldlines', 'checker', 'zigzag', 'contour',
  'halftonelines', 'halftonediamonds', 'halftonecrosses', 'halftonerings', 'halftonewaves',
  'tritessellation', 'diamondgrid', 'plusgrid', 'circlepacking', 'arcs', 'scallops',
  'basketweave', 'herringbone', 'diagstripes', 'verticalbars', 'concsquares', 'gridwaves',
  'maze', 'brickwall', 'polkadots', 'starfield', 'floweroflife', 'islamicstar', 'greekkey',
  'quatrefoil', 'chevronbands', 'squiggle'];
// Tileable patterns whose content crosses tile edges in a non-periodic way and
// needs the 9-copy wrap in pgBuildSvg. All other tileable patterns are seamless
// by construction (snapped grids, periodic functions, symmetric shapes).
const PG_WRAP_GROUP = ['contour'];
const PG_STROKE_PATTERNS = ['guilloche', 'spirograph', 'voronoi', 'truchet', 'tessellation', 'waves', 'wavyrings', 'hatching', 'penrose', 'fieldlines', 'concentric', 'zigzag', 'spiral', 'contour',
  'halftonelines', 'halftonediamonds', 'halftonecrosses', 'halftonerings', 'tritessellation', 'diamondgrid', 'plusgrid', 'circlepacking', 'arcs', 'scallops', 'basketweave', 'herringbone', 'concsquares', 'gridwaves', 'maze', 'brickwall', 'radiallines', 'opart', 'waveinterf', 'floweroflife', 'islamicstar', 'greekkey', 'quatrefoil', 'squiggle'];
const PG_PALETTES = [
  { line: '#1A1A1A', bg: '#FFFFFF' },
  { line: '#1B3A5C', bg: '#F5EFE0' },
  { line: '#0C2E1E', bg: '#D8F3DC' },
  { line: '#6D1A36', bg: '#FBEAEA' },
  { line: '#0F4C5C', bg: '#E9D8A6' },
  { line: '#232323', bg: '#E9C46A' },
  { line: '#2B2D6E', bg: '#E6E6FA' },
  { line: '#5A2A20', bg: '#F5E6D0' },
  { line: '#065F46', bg: '#FFFBEB' },
  { line: '#4A1942', bg: '#FFE5D9' },
  { line: '#023E8A', bg: '#CAF0F8' },
  { line: '#9C4221', bg: '#E9EFE3' },
  { line: '#111111', bg: '#FFD60A' },
  { line: '#F8F9FA', bg: '#14213D' },
  { line: '#9D0208', bg: '#FFFFFF' },
  { line: '#334155', bg: '#F1F5F9' },
];
let pgPaletteDeck = [];
function pgRandomPalette() {
  if (pgPaletteDeck.length === 0) {
    pgPaletteDeck = PG_PALETTES.map((_, i) => i);
    for (let i = pgPaletteDeck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pgPaletteDeck[i]; pgPaletteDeck[i] = pgPaletteDeck[j]; pgPaletteDeck[j] = tmp;
    }
    const cur = ($('pgColor').value + '|' + $('pgBg').value).toLowerCase();
    const first = PG_PALETTES[pgPaletteDeck[0]];
    if (pgPaletteDeck.length > 1 && (first.line + '|' + first.bg).toLowerCase() === cur) {
      const tmp = pgPaletteDeck[0]; pgPaletteDeck[0] = pgPaletteDeck[1]; pgPaletteDeck[1] = tmp;
    }
  }
  const pal = PG_PALETTES[pgPaletteDeck.pop()];
  $('pgColor').value = pal.line;
  $('pgBg').value = pal.bg;
  renderPattern();
}

function pgRgb(color) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(color || '');
  if (!m) return [0, 0, 0];
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
function pgPsNum(n) {
  const s = String(Math.round(n * 100) / 100);
  return s === '-0' ? '0' : s;
}
function pgPsColor(rgb) {
  return pgPsNum(rgb[0]) + ' ' + pgPsNum(rgb[1]) + ' ' + pgPsNum(rgb[2]) + ' setrgbcolor';
}
function pgAttr(tag, name) {
  const m = tag.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : null;
}
function pgArcSegments(x1, y1, rx, ry, largeArc, sweep, x2, y2) {
  let r = Math.max(rx, ry);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const d2 = dx * dx + dy * dy;
  if (d2 > r * r) r = Math.sqrt(d2);
  const d = Math.sqrt(d2);
  const h = Math.sqrt(Math.max(0, r * r - d2));
  const f = d === 0 ? 0 : (largeArc !== sweep ? h / d : -h / d);
  const cx = (x1 + x2) / 2 + f * dy;
  const cy = (y1 + y2) / 2 - f * dx;
  const a1 = Math.atan2((y1 - cy) / r, (x1 - cx) / r);
  const a2 = Math.atan2((y2 - cy) / r, (x2 - cx) / r);
  let da = a2 - a1;
  if (sweep === 1 && da < 0) da += Math.PI * 2;
  if (sweep === 0 && da > 0) da -= Math.PI * 2;
  if (largeArc === 1 && Math.abs(da) < Math.PI) da += da > 0 ? Math.PI * 2 : -Math.PI * 2;
  if (largeArc === 0 && Math.abs(da) > Math.PI) da += da > 0 ? -Math.PI * 2 : Math.PI * 2;
  const n = Math.max(1, Math.ceil(Math.abs(da) / (Math.PI / 2)));
  const step = da / n;
  const segs = [];
  for (let k = 0; k < n; k++) {
    const s0 = a1 + step * k, s1 = a1 + step * (k + 1);
    const kk = 4 / 3 * Math.tan((s1 - s0) / 4);
    const p0x = cx + r * Math.cos(s0), p0y = cy + r * Math.sin(s0);
    const p3x = cx + r * Math.cos(s1), p3y = cy + r * Math.sin(s1);
    const c1x = p0x - kk * r * Math.sin(s0), c1y = p0y + kk * r * Math.cos(s0);
    const c2x = p3x + kk * r * Math.sin(s1), c2y = p3y - kk * r * Math.cos(s1);
    segs.push([c1x, c1y, c2x, c2y, p3x, p3y]);
  }
  return segs;
}
function pgSvgPathToPs(d, scale, S) {
  const tokens = d.match(/[MLCQAZ]|-?\d*\.?\d+/g) || [];
  let i = 0, cx = 0, cy = 0, sx = 0, sy = 0;
  let out = '';
  const X = (x) => pgPsNum(x * scale);
  const Y = (y) => pgPsNum(S - y * scale);
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    out += X(x1) + ' ' + Y(y1) + ' ' + X(x2) + ' ' + Y(y2) + ' ' + X(x3) + ' ' + Y(y3) + ' curveto\n';
  };
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cx = parseFloat(tokens[i++]); cy = parseFloat(tokens[i++]);
      sx = cx; sy = cy;
      out += X(cx) + ' ' + Y(cy) + ' moveto\n';
    } else if (cmd === 'L') {
      cx = parseFloat(tokens[i++]); cy = parseFloat(tokens[i++]);
      out += X(cx) + ' ' + Y(cy) + ' lineto\n';
    } else if (cmd === 'C') {
      const x1 = parseFloat(tokens[i++]), y1 = parseFloat(tokens[i++]);
      const x2 = parseFloat(tokens[i++]), y2 = parseFloat(tokens[i++]);
      cx = parseFloat(tokens[i++]); cy = parseFloat(tokens[i++]);
      cubic(x1, y1, x2, y2, cx, cy);
    } else if (cmd === 'Q') {
      const qx = parseFloat(tokens[i++]), qy = parseFloat(tokens[i++]);
      const x2 = parseFloat(tokens[i++]), y2 = parseFloat(tokens[i++]);
      const c1x = cx + 2 / 3 * (qx - cx), c1y = cy + 2 / 3 * (qy - cy);
      const c2x = x2 + 2 / 3 * (qx - x2), c2y = y2 + 2 / 3 * (qy - y2);
      cubic(c1x, c1y, c2x, c2y, x2, y2);
      cx = x2; cy = y2;
    } else if (cmd === 'A') {
      const rx = parseFloat(tokens[i++]), ry = parseFloat(tokens[i++]);
      i++;
      const large = parseFloat(tokens[i++]), sweep = parseFloat(tokens[i++]);
      const x2 = parseFloat(tokens[i++]), y2 = parseFloat(tokens[i++]);
      const segs = pgArcSegments(cx, cy, rx, ry, large, sweep, x2, y2);
      for (const s of segs) cubic(s[0], s[1], s[2], s[3], s[4], s[5]);
      cx = x2; cy = y2;
    } else if (cmd === 'Z') {
      out += 'closepath\n';
      cx = sx; cy = sy;
    }
  }
  return out;
}
function pgSvgToEps(p, size) {
  const S = size || 1000;
  const scale = S / 1000;
  const svg = pgBuildSvg(p, 1000);
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const body = inner.replace(/<defs>[\s\S]*?<\/defs>/g, '');
  const lines = [];
  lines.push('%!PS-Adobe-3.0 EPSF-3.0');
  lines.push('%%Creator: Image Tools Pattern Generator');
  lines.push('%%Title: ' + pgFileBase() + '.eps');
  lines.push('%%BoundingBox: 0 0 ' + S + ' ' + S);
  lines.push('%%HiResBoundingBox: 0 0 ' + S + ' ' + S);
  lines.push('%%EndComments');
  const tagRe = /<\/?([a-zA-Z]+)([^>]*)\/?>/g;
  let m, clipDepth = 0;
  const gStack = [];
  const X = (x) => pgPsNum(x * scale);
  const Y = (y) => pgPsNum(S - y * scale);
  while ((m = tagRe.exec(body)) !== null) {
    const tag = m[0], name = m[1];
    const closing = tag.charAt(1) === '/';
    if (closing) {
      if (name === 'g') {
        const entry = gStack.pop() || { n: 0, clip: false };
        for (let k = 0; k < entry.n; k++) lines.push('grestore');
        if (entry.clip) clipDepth = Math.max(0, clipDepth - 1);
      }
      continue;
    }
    if (name === 'g') {
      let pushed = 0, isClip = false;
      const tr = pgAttr(tag, 'transform');
      const tm = tr ? /translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)\s*\)/.exec(tr) : null;
      if (tm) {
        lines.push('gsave');
        lines.push(pgPsNum(parseFloat(tm[1]) * scale) + ' ' + pgPsNum(-parseFloat(tm[2]) * scale) + ' translate');
        pushed++;
      }
      if (/clip-path/.test(tag)) {
        lines.push('gsave');
        lines.push('newpath ' + X(0) + ' ' + Y(1000) + ' moveto ' + X(1000) + ' ' + Y(1000) + ' lineto ' + X(1000) + ' ' + Y(0) + ' lineto ' + X(0) + ' ' + Y(0) + ' lineto closepath clip');
        clipDepth++;
        pushed++;
        isClip = true;
      }
      gStack.push({ n: pushed, clip: isClip });
      continue;
    }
    if (name === 'defs' || name === 'clipPath') continue;
    const fill = pgAttr(tag, 'fill');
    const stroke = pgAttr(tag, 'stroke');
    const sw = parseFloat(pgAttr(tag, 'stroke-width') || '2') * scale;
    let ps = '';
    if (name === 'path') {
      ps = pgSvgPathToPs(pgAttr(tag, 'd') || '', scale, S);
    } else if (name === 'polygon') {
      const pts = (pgAttr(tag, 'points') || '').trim().split(/[\s,]+/).map(Number);
      if (pts.length >= 4) {
        ps = 'newpath ' + X(pts[0]) + ' ' + Y(pts[1]) + ' moveto\n';
        for (let k = 2; k + 1 < pts.length; k += 2) ps += X(pts[k]) + ' ' + Y(pts[k + 1]) + ' lineto\n';
        ps += 'closepath\n';
      }
    } else if (name === 'circle') {
      const cx = parseFloat(pgAttr(tag, 'cx') || '0'), cy = parseFloat(pgAttr(tag, 'cy') || '0');
      const r = parseFloat(pgAttr(tag, 'r') || '0');
      ps = 'newpath ' + X(cx) + ' ' + Y(cy) + ' ' + pgPsNum(r * scale) + ' 0 360 arc\n';
    } else if (name === 'rect') {
      const x = parseFloat(pgAttr(tag, 'x') || '0'), y = parseFloat(pgAttr(tag, 'y') || '0');
      const w = parseFloat(pgAttr(tag, 'width') || '0'), h = parseFloat(pgAttr(tag, 'height') || '0');
      ps = 'newpath ' + X(x) + ' ' + Y(y + h) + ' moveto ' + X(x + w) + ' ' + Y(y + h) + ' lineto ' + X(x + w) + ' ' + Y(y) + ' lineto ' + X(x) + ' ' + Y(y) + ' lineto closepath\n';
    } else if (name === 'line') {
      const x1 = parseFloat(pgAttr(tag, 'x1') || '0'), y1 = parseFloat(pgAttr(tag, 'y1') || '0');
      const x2 = parseFloat(pgAttr(tag, 'x2') || '0'), y2 = parseFloat(pgAttr(tag, 'y2') || '0');
      ps = 'newpath ' + X(x1) + ' ' + Y(y1) + ' moveto ' + X(x2) + ' ' + Y(y2) + ' lineto\n';
    } else {
      continue;
    }
    if (!ps) continue;
    if (name === 'path') ps = 'newpath\n' + ps;
    if (fill && fill !== 'none') {
      lines.push(ps + pgPsColor(pgRgb(fill)) + ' fill');
    }
    if (stroke && stroke !== 'none') {
      lines.push(ps + pgPsNum(sw) + ' setlinewidth ' + pgPsColor(pgRgb(stroke)) + ' stroke');
    }
  }
  while (clipDepth > 0) { lines.push('grestore'); clipDepth--; }
  lines.push('showpage');
  lines.push('%%EOF');
  return lines.join('\n') + '\n';
}
function downloadPatternEps() {
  const size = Number($('pgSize').value) || 6000;
  try {
    const eps = pgSvgToEps(pgReadParams(), size);
    downloadBlob(new Blob([eps], { type: 'application/postscript' }), pgFileBase() + '.eps');
    showStatus('EPS downloaded.', 'ok');
  } catch (err) {
    showStatus('EPS download failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}
function pgReadParams() {
  return {
    pattern: $('pgPattern').value,
    lines: Number($('pgLines').value),
    waves: Number($('pgWaves').value),
    rMin: Number($('pgRMin').value),
    rMax: Number($('pgRMax').value),
    amp: Number($('pgAmp').value),
    waves2: Number($('pgWaves2').value),
    amp2: Number($('pgAmp2').value),
    twist: Number($('pgTwist').value),
    ring: Number($('pgRing').value),
    wheel: Number($('pgWheel').value),
    pen: Number($('pgPen').value),
    spacing: Number($('pgSpacing').value),
    relax: Number($('pgRelax').value),
    seed: Math.max(0, Math.floor(Number($('pgSeed').value) || 0)),
    dotSpacing: pgVal('pgDotSpacing', 50),
    dotSize: pgVal('pgDotSize', 6),
    truchetSize: pgVal('pgTruchetSize', 100),
    truchetSeed: Math.max(0, Math.floor(pgVal('pgTruchetSeed', 1))),
    hexSize: pgVal('pgHexSize', 60),
    waveLines: pgVal('pgWaveLines', 12),
    waveAmp: pgVal('pgWaveAmp', 25),
    waveFreq: pgVal('pgWaveFreq', 3),
    wrRings: pgVal('pgWrRings', 12),
    wrAmp: pgVal('pgWAmp', 15),
    wrLobes: pgVal('pgWLobes', 8),
    htMax: pgVal('pgHtMax', 16),
    htMin: pgVal('pgHtMin', 2),
    htAngle: pgVal('pgHtAngle', 45),
    stipCount: pgVal('pgStipCount', 1500),
    stipSeed: Math.max(0, Math.floor(pgVal('pgStipSeed', 1))),
    stipSize: pgVal('pgStipSize', 2.5),
    hatchAngle: pgVal('pgHatchAngle', 45),
    hatchGap: pgVal('pgHatchGap', 30),
    hatchCross: pgChecked('pgHatchCross'),
    penSize: pgVal('pgPenSize', 60),
    penIter: pgVal('pgPenIter', 2),
    flLines: pgVal('pgFlLines', 30),
    flFlow: pgVal('pgFlFlow', 50),
    flSeed: Math.max(0, Math.floor(pgVal('pgFlSeed', 1))),
    sbRays: pgVal('pgSbRays', 24),
    sbLen: pgVal('pgSbLen', 460),
    sbInner: pgVal('pgSbInner', 0),
    ccCount: pgVal('pgCcCount', 16),
    ccGap: pgVal('pgCcGap', 30),
    ckCols: pgVal('pgCkCols', 8),
    ckRows: pgVal('pgCkRows', 8),
    ckOffset: pgChecked('pgCkOffset'),
    zzRows: pgVal('pgZzRows', 8),
    zzAmp: pgVal('pgZzAmp', 30),
    zzWaves: pgVal('pgZzWaves', 6),
    spTurns: pgVal('pgSpTurns', 5),
    spGap: pgVal('pgSpGap', 80),
    ctRings: pgVal('pgCtRings', 12),
    ctRough: pgVal('pgCtRough', 15),
    ctSeed: Math.max(0, Math.floor(pgVal('pgCtSeed', 1))),
    hlGap: pgVal('pgHlGap', 40),
    hlMax: pgVal('pgHlMax', 16),
    hlMin: pgVal('pgHlMin', 2),
    hdSpacing: pgVal('pgHdSpacing', 50),
    hdMax: pgVal('pgHdMax', 18),
    hdMin: pgVal('pgHdMin', 4),
    hcSpacing: pgVal('pgHcSpacing', 50),
    hcMax: pgVal('pgHcMax', 18),
    hcMin: pgVal('pgHcMin', 4),
    hrSpacing: pgVal('pgHrSpacing', 50),
    hrMax: pgVal('pgHrMax', 16),
    hrMin: pgVal('pgHrMin', 4),
    hwSpacing: pgVal('pgHwSpacing', 40),
    hwMax: pgVal('pgHwMax', 14),
    hwMin: pgVal('pgHwMin', 2),
    hwWaves: pgVal('pgHwWaves', 3),
    ttSize: pgVal('pgTtSize', 80),
    ttAlt: pgChecked('pgTtAlt'),
    dgSize: pgVal('pgDgSize', 80),
    dgFill: pgVal('pgDgFill', 80),
    pgSpacing: pgVal('pgPgSpacing', 80),
    pgArm: pgVal('pgPgArm', 28),
    cpCount: pgVal('pgCpCount', 60),
    cpMin: pgVal('pgCpMin', 15),
    cpMax: pgVal('pgCpMax', 50),
    cpSeed: Math.max(0, Math.floor(pgVal('pgCpSeed', 1))),
    arPerRow: pgVal('pgArPerRow', 8),
    arRows: pgVal('pgArRows', 8),
    arHeight: pgVal('pgArHeight', 100),
    scWidth: pgVal('pgScWidth', 100),
    scRows: pgVal('pgScRows', 8),
    scOverlap: pgVal('pgScOverlap', 50),
    bwSize: pgVal('pgBwSize', 50),
    bwInset: pgVal('pgBwInset', 6),
    hbBand: pgVal('pgHbBand', 100),
    hbGap: pgVal('pgHbGap', 30),
    dsWidth: pgVal('pgDsWidth', 40),
    dsGap: pgVal('pgDsGap', 40),
    dsAngle: pgVal('pgDsAngle', 45),
    vbWidth: pgVal('pgVbWidth', 40),
    vbGap: pgVal('pgVbGap', 40),
    vbWave: pgVal('pgVbWave', 0),
    csCount: pgVal('pgCsCount', 12),
    csGap: pgVal('pgCsGap', 40),
    gwSpacing: pgVal('pgGwSpacing', 80),
    gwAmp: pgVal('pgGwAmp', 20),
    gwWaves: pgVal('pgGwWaves', 4),
    mzCells: pgVal('pgMzCells', 10),
    mzSeed: Math.max(0, Math.floor(pgVal('pgMzSeed', 1))),
    brWidth: pgVal('pgBrWidth', 125),
    brHeight: pgVal('pgBrHeight', 50),
    pdCount: pgVal('pgPdCount', 120),
    pdMin: pgVal('pgPdMin', 4),
    pdMax: pgVal('pgPdMax', 14),
    pdSeed: Math.max(0, Math.floor(pgVal('pgPdSeed', 1))),
    sfCount: pgVal('pgSfCount', 150),
    sfSize: pgVal('pgSfSize', 8),
    sfSeed: Math.max(0, Math.floor(pgVal('pgSfSeed', 1))),
    rlCount: pgVal('pgRlCount', 72),
    rlLen: pgVal('pgRlLen', 460),
    rlInner: pgVal('pgRlInner', 60),
    oaCount: pgVal('pgOaCount', 14),
    oaGap: pgVal('pgOaGap', 100),
    oaSize: pgVal('pgOaSize', 90),
    wiGap: pgVal('pgWiGap', 30),
    wiRings: pgVal('pgWiRings', 16),
    wiDist: pgVal('pgWiDist', 300),
    prCount: pgVal('pgPrCount', 12),
    prLen: pgVal('pgPrLen', 380),
    prWidth: pgVal('pgPrWidth', 90),
    flRadius: pgVal('pgFlRadius', 60),
    flOverlap: pgVal('pgFlOverlap', 100),
    isSize: pgVal('pgIsSize', 50),
    isSpacing: pgVal('pgIsSpacing', 100),
    isInner: pgVal('pgIsInner', 45),
    gkSize: pgVal('pgGkSize', 100),
    gkInset: pgVal('pgGkInset', 12),
    qfSize: pgVal('pgQfSize', 100),
    qfLobe: pgVal('pgQfLobe', 35),
    cbHeight: pgVal('pgCbHeight', 60),
    cbGap: pgVal('pgCbGap', 40),
    cbDepth: pgVal('pgCbDepth', 80),
    sqLines: pgVal('pgSqLines', 14),
    sqAmp: pgVal('pgSqAmp', 30),
    sqSeed: Math.max(0, Math.floor(pgVal('pgSqSeed', 1))),
    thickness: pgVal('pgThickness', 2),
    color: $('pgColor').value,
    bg: $('pgBg').value,
  };
}
function pgBuildSvg(p, size) {
  const S = size || 1000;
  let content = '';
  if (p.pattern === 'guilloche') {
    content = pgGuillochePaths(p).map((d) => '<path d="' + d + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>').join('');
  } else if (p.pattern === 'spirograph') {
    content = '<path d="' + pgSpirographPath(p) + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>';
  } else if (p.pattern === 'voronoi') {
    content = pgVoronoiCells(p).map((poly) => '<polygon points="' + poly.map((pt) => pgFmt(pt[0]) + ',' + pgFmt(pt[1])).join(' ') + '" fill="none" stroke="' + p.color + '" stroke-width="' + (p.thickness || 2) + '"/>').join('');
  } else {
    const b = PG_NEW_BUILDERS[p.pattern];
    if (b) content = b(p);
  }
  if (PG_WRAP_GROUP.indexOf(p.pattern) !== -1) content = pgWrapGroup(content);
  const inner = '<rect width="1000" height="1000" fill="' + p.bg + '"/>' + content;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + S + '" height="' + S + '" viewBox="0 0 1000 1000">' + inner + '</svg>';
}
function pgBuildPreview(p) {
  const tile = pgBuildSvg(p, 1000).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  if ($('pgTile2x2') && $('pgTile2x2').checked) {
    let out = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 2000 2000">';
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) {
        out += '<svg x="' + (i * 1000) + '" y="' + (j * 1000) + '" width="1000" height="1000" viewBox="0 0 1000 1000">' + tile + '</svg>';
      }
    }
    return out + '</svg>';
  }
  return pgBuildSvg(p, 1000);
}
function renderPattern() {
  const p = pgReadParams();
  document.querySelectorAll('#panel-pattern [id^="pgGroup-"]').forEach((g) => { g.hidden = g.id !== 'pgGroup-' + p.pattern; });
  const tw = $('pgThicknessWrap');
  if (tw) tw.style.display = PG_STROKE_PATTERNS.indexOf(p.pattern) === -1 ? 'none' : '';
  const kl = $('pgKindLabel');
  if (kl) {
    kl.textContent = PG_TILEABLE.indexOf(p.pattern) !== -1
      ? 'Tileable pattern (seamless): repeats with no visible seam.'
      : 'Ornament: a centered motif, not a repeating tile.';
  }
  $('pgPreview').innerHTML = pgBuildPreview(p);
}
function pgFileBase() {
  return PG_FILE_NAMES[pgReadParams().pattern] || 'pattern';
}
function downloadPatternSvg() {
  const svg = pgBuildSvg(pgReadParams(), 1000);
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), pgFileBase() + '.svg');
  showStatus('SVG downloaded.', 'ok');
}
async function downloadPatternJpg() {
  const size = Number($('pgSize').value) || 6000;
  try {
    const blob = svgToBlob(pgBuildSvg(pgReadParams(), 1000), size);
    const img = await loadImage(blob);
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    c.getContext('2d').drawImage(img, 0, 0, size, size);
    const out = await canvasToBlob(c, 'jpeg', 0.92);
    downloadBlob(out, pgFileBase() + '-' + size + 'px.jpg');
    showStatus('JPG downloaded.', 'ok');
  } catch (err) {
    showStatus('JPG download failed: ' + (err && err.message ? err.message : 'an error occurred.'), 'err');
  }
}

/* ---------- init ---------- */
function init() {
  const dz = $('dropzone');
  const fi = $('fileInput');
  $('btnPick').addEventListener('click', (ev) => { ev.stopPropagation(); fi.click(); });
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { addFiles(fi.files); fi.value = ''; });
  ['dragenter', 'dragover'].forEach((evt) => dz.addEventListener(evt, (ev) => { ev.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((evt) => dz.addEventListener(evt, (ev) => { ev.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (ev) => { addFiles(ev.dataTransfer.files); });

  document.querySelectorAll('.tool-btn').forEach((b) => {
    b.addEventListener('click', () => openTool(b.dataset.tool));
  });

  $('btnReset').addEventListener('click', resetToOriginal);
  $('btnDownload').addEventListener('click', downloadCurrent);
  $('btnDownloadAll').addEventListener('click', downloadAllZip);
  $('dlFormat').addEventListener('change', () => { state.exportFormat = $('dlFormat').value; updateInfo(); });
  $('dlQuality').addEventListener('input', () => {
    $('dlQualityVal').textContent = $('dlQuality').value;
    state.exportQuality = Number($('dlQuality').value) / 100;
    updateInfo();
  });

  const layer = $('overlayLayer');
  layer.addEventListener('pointerdown', overlayPointerDown);
  layer.addEventListener('pointermove', overlayPointerMove);
  layer.addEventListener('pointerup', overlayPointerUp);
  layer.addEventListener('pointercancel', overlayPointerUp);

  $('cmpQuality').addEventListener('input', () => { $('cmpQualityVal').textContent = $('cmpQuality').value; });
  $('cmpApply').addEventListener('click', applyCompress);

  $('rsWidth').addEventListener('input', onResizeWidthInput);
  $('rsHeight').addEventListener('input', onResizeHeightInput);
  $('rsApply').addEventListener('click', () => applyResizeValues(Number($('rsWidth').value), Number($('rsHeight').value)));
  $('rsApplyPercent').addEventListener('click', () => {
    const p = Number($('rsPercent').value);
    if (!p || p <= 0) { showStatus('Enter a valid percent.', 'err'); return; }
    applyResizeValues(Math.round(state.work.width * p / 100), Math.round(state.work.height * p / 100));
  });

  $('cvApply').addEventListener('click', applyConvert);

  document.querySelectorAll('.ratio-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.ratio-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.cropRatio = b.dataset.ratio ? Number(b.dataset.ratio) : null;
      if (overlay.rects[0]) { applyRatioToRect(overlay.rects[0]); clampRect(overlay.rects[0]); renderOverlay(); }
    });
  });
  $('cropApply').addEventListener('click', applyCrop);
  $('cropClear').addEventListener('click', () => { overlay.rects = []; renderOverlay(); });

  $('rot90').addEventListener('click', () => applyRotate(90));
  $('rot180').addEventListener('click', () => applyRotate(180));
  $('rot270').addEventListener('click', () => applyRotate(270));
  $('flipH').addEventListener('click', () => applyFlip('h'));
  $('flipV').addEventListener('click', () => applyFlip('v'));

  $('wmSize').addEventListener('input', () => { $('wmSizeVal').textContent = $('wmSize').value; });
  $('wmOpacity').addEventListener('input', () => { $('wmOpacityVal').textContent = $('wmOpacity').value + '%'; });
  $('wmApply').addEventListener('click', applyWatermark);

  $('snApply').addEventListener('click', applySensor);
  $('snClear').addEventListener('click', () => { overlay.rects = []; renderOverlay(); });

  $('bgApply').addEventListener('click', applyBgRemove);
  $('bfApply').addEventListener('click', applyBgFoto);

  $('heicInput').addEventListener('change', (ev) => {
    heicFile = ev.target.files && ev.target.files[0] ? ev.target.files[0] : null;
    if (heicFile) $('heicStatus').textContent = 'Selected file: ' + heicFile.name;
  });
  $('heicConvert').addEventListener('click', convertHeic);

  document.querySelectorAll('.bg-swatch').forEach((b) => {
    b.addEventListener('click', () => {
      const group = b.dataset.group;
      document.querySelectorAll('.bg-swatch[data-group="' + group + '"]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      if (group === 'pf') state.pfBg = b.dataset.bg;
      else state.bfBg = b.dataset.bg;
    });
  });
  $('pfCustom').addEventListener('input', (ev) => { state.pfBg = ev.target.value; });
  $('bfCustom').addEventListener('input', (ev) => { state.bfBg = ev.target.value; });
  $('pfApply').addEventListener('click', applyPasFoto);
  $('pfSheet').addEventListener('click', () => buildSheet4R(true));
  $('pfSheetFull').addEventListener('click', () => buildSheet4R(false));

  $('qrType').addEventListener('change', () => {
    $('qrWaWrap').hidden = $('qrType').value !== 'wa';
  });
  $('qrMake').addEventListener('click', makeQr);
  $('qrDownload').addEventListener('click', downloadQr);

  $('mgDir').addEventListener('change', () => {
    $('mgColsWrap').hidden = $('mgDir').value !== 'grid';
  });
  $('mgApply').addEventListener('click', applyMerge);

  document.querySelectorAll('.sm-preset').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.sm-preset').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.smPreset = { w: Number(b.dataset.w), h: Number(b.dataset.h), label: b.textContent.trim() };
      $('smSelected').textContent = 'Preset selected: ' + state.smPreset.label + '.';
    });
  });
  $('smMode').addEventListener('change', () => {
    $('smBgWrap').hidden = $('smMode').value !== 'contain';
  });
  $('smApply').addEventListener('click', applySosmed);

  $('mdApply').addEventListener('click', applyMetadata);

  $('fvBuild').addEventListener('click', buildFavicon);
  $('fvDownload').addEventListener('click', downloadFaviconZip);

  $('sgThreshold').addEventListener('input', () => { $('sgThresholdVal').textContent = $('sgThreshold').value; });
  $('sgApply').addEventListener('click', applySignature);

  $('a4Build').addEventListener('click', buildA4);
  $('a4Print').addEventListener('click', () => window.print());

  $('upApply').addEventListener('click', applyUpscale);

  $('svgConvert').addEventListener('click', convertSvgFile);
  $('epsInput').addEventListener('change', (ev) => {
    epsFile = ev.target.files && ev.target.files[0] ? ev.target.files[0] : null;
    if (epsFile) setEpsStatus('Selected file: ' + epsFile.name + '. Press Convert with Photopea.');
  });
  $('epsConvert').addEventListener('click', convertEps);

  $('ppSend').addEventListener('click', sendActiveToPhotopea);
  $('ppFetch').addEventListener('click', fetchFromPhotopea);

  $('pgPattern').addEventListener('change', renderPattern);
  ['pgLines', 'pgWaves', 'pgRMin', 'pgRMax', 'pgAmp', 'pgWaves2', 'pgAmp2', 'pgTwist',
   'pgRing', 'pgWheel', 'pgPen', 'pgSpacing', 'pgRelax',
   'pgDotSpacing', 'pgDotSize', 'pgTruchetSize', 'pgHexSize', 'pgThickness',
   'pgWaveLines', 'pgWaveAmp', 'pgWaveFreq', 'pgWrRings', 'pgWAmp', 'pgWLobes',
   'pgHtMax', 'pgHtMin', 'pgHtAngle', 'pgStipCount', 'pgStipSize',
   'pgHatchAngle', 'pgHatchGap', 'pgPenSize', 'pgPenIter',
   'pgFlLines', 'pgFlFlow',
   'pgSbRays', 'pgSbLen', 'pgSbInner', 'pgCcCount', 'pgCcGap',
   'pgCkCols', 'pgCkRows', 'pgZzRows', 'pgZzAmp', 'pgZzWaves',
   'pgSpTurns', 'pgSpGap', 'pgCtRings', 'pgCtRough',
   'pgHlGap', 'pgHlMax', 'pgHlMin', 'pgHdSpacing', 'pgHdMax', 'pgHdMin',
   'pgHcSpacing', 'pgHcMax', 'pgHcMin', 'pgHrSpacing', 'pgHrMax', 'pgHrMin',
   'pgHwSpacing', 'pgHwMax', 'pgHwMin', 'pgHwWaves', 'pgTtSize',
   'pgDgSize', 'pgDgFill', 'pgPgSpacing', 'pgPgArm',
   'pgCpCount', 'pgCpMin', 'pgCpMax', 'pgArPerRow', 'pgArRows', 'pgArHeight',
   'pgScWidth', 'pgScRows', 'pgScOverlap', 'pgBwSize', 'pgBwInset',
   'pgHbBand', 'pgHbGap', 'pgDsWidth', 'pgDsGap', 'pgDsAngle',
   'pgVbWidth', 'pgVbGap', 'pgVbWave', 'pgCsCount', 'pgCsGap',
   'pgGwSpacing', 'pgGwAmp', 'pgGwWaves', 'pgMzCells',
   'pgBrWidth', 'pgBrHeight', 'pgPdCount', 'pgPdMin', 'pgPdMax',
   'pgSfCount', 'pgSfSize', 'pgRlCount', 'pgRlLen', 'pgRlInner',
   'pgOaCount', 'pgOaGap', 'pgOaSize', 'pgWiGap', 'pgWiRings', 'pgWiDist',
   'pgPrCount', 'pgPrLen', 'pgPrWidth', 'pgFlRadius', 'pgFlOverlap',
   'pgIsSize', 'pgIsSpacing', 'pgIsInner', 'pgGkSize', 'pgGkInset',
   'pgQfSize', 'pgQfLobe', 'pgCbHeight', 'pgCbGap', 'pgCbDepth',
   'pgSqLines', 'pgSqAmp'].forEach((id) => {
    $(id).addEventListener('input', () => {
      const val = $(id + 'Val');
      if (val) val.textContent = $(id).value;
      renderPattern();
    });
  });
  $('pgSeed').addEventListener('input', renderPattern);
  $('pgSeedRandom').addEventListener('click', () => {
    $('pgSeed').value = String(Math.floor(Math.random() * 9999) + 1);
    renderPattern();
  });
  document.querySelectorAll('#panel-pattern .pg-seed').forEach((el) => {
    el.addEventListener('input', renderPattern);
  });
  document.querySelectorAll('#panel-pattern .pg-seed-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const t = $(b.dataset.target);
      if (t) { t.value = String(Math.floor(Math.random() * 9999) + 1); renderPattern(); }
    });
  });
  ['pgHatchCross', 'pgCkOffset', 'pgTtAlt'].forEach((id) => {
    $(id).addEventListener('change', renderPattern);
  });
  $('pgTile2x2').addEventListener('change', renderPattern);
  $('pgColor').addEventListener('input', renderPattern);
  $('pgBg').addEventListener('input', renderPattern);
  $('pgPaletteRandom').addEventListener('click', pgRandomPalette);
  $('pgDownloadSvg').addEventListener('click', downloadPatternSvg);
  $('pgDownloadJpg').addEventListener('click', downloadPatternJpg);
  $('pgDownloadEps').addEventListener('click', downloadPatternEps);
  renderPattern();

  showStatus('Choose an image to start.');
}
init();
