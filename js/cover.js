/*
 * LP 꾸미기 — 사진 커버 그리기
 *
 *  사진(필름까지 입힌 정사각 JPEG) 위에 제목·스티커를 겹쳐 그린다.
 *  제목과 스티커는 사진에 굽지 않고 meta 로 남겨서, 선반·앞면·크레이트·B면 어디서든 글꼴 그대로 또렷하게 보인다.
 *  편집기 미리보기도 같은 markup(photoCover / overlayHtml)을 써서 저장한 판과 똑같이 보인다.
 */

import { normCoverMeta } from './api.js';

export const FILTER_NAME = { none: '원본', warm: '따뜻한 필름', faded: '바랜 사진', mono: '흑백', sun: '오후 햇살' };
export const STICKER_NAME = { dot: '베로메로 판', bside: 'B면', tape: '마스킹 테이프', live: '라이브!', star: '별 낙서' };
/* 처음 붙일 때 자리 (판 위 %, 기울기) */
export const STICKER_HOME = {
  dot: { x: 80, y: 21, r: -8 },
  bside: { x: 21, y: 24, r: -10 },
  tape: { x: 50, y: 5, r: -3 },
  live: { x: 72, y: 80, r: 7 },
  star: { x: 24, y: 78, r: -6 },
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lenClass = (t) => { const n = [...String(t)].length; return n <= 6 ? 'l-s' : n <= 14 ? 'l-m' : n <= 24 ? 'l-l' : 'l-xl'; };

/* ------------------------------------------------------------------ 스티커 (SVG) */

const STK = {
  // 베로메로 레코드 점: 작은 검은 판 + 오렌지 라벨
  dot: {
    w: 22, vb: '0 0 100 100',
    svg: '<circle cx="50" cy="50" r="48" fill="#1A1714"/>' +
      '<g fill="none" stroke="#fff" stroke-opacity=".09" stroke-width=".9"><circle cx="50" cy="50" r="42"/><circle cx="50" cy="50" r="37"/><circle cx="50" cy="50" r="32"/><circle cx="50" cy="50" r="27.5"/></g>' +
      '<path d="M20 30 A36 36 0 0 1 44 15" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="5" stroke-linecap="round"/>' +
      '<circle cx="50" cy="50" r="22" fill="#E4512B"/>' +
      '<text x="50" y="44.5" class="stk-mono" font-size="7.4" text-anchor="middle" fill="#1A1714">VERO</text>' +
      '<text x="50" y="62" class="stk-mono" font-size="7.4" text-anchor="middle" fill="#1A1714">MERO</text>' +
      '<circle cx="50" cy="50" r="2.4" fill="#F2EADF"/>',
  },
  // 'B면' 동그란 가격 스티커
  bside: {
    w: 18, vb: '0 0 100 100',
    svg: '<circle cx="50" cy="50" r="47" fill="#D9A43A"/>' +
      '<circle cx="50" cy="50" r="40" fill="none" stroke="#1A1714" stroke-width="1.6" stroke-dasharray="3 3.2"/>' +
      '<text x="50" y="35" class="stk-mono" font-size="10" letter-spacing="2" text-anchor="middle" fill="#1A1714">SIDE</text>' +
      '<text x="50" y="69" class="stk-serif" font-size="31" text-anchor="middle" fill="#1A1714">B면</text>',
  },
  // 마스킹 테이프
  tape: {
    w: 36, vb: '0 0 120 34',
    svg: '<path d="M5 3 L115 2 L118 6 L115 10 L119 14 L115.5 18 L119 22.5 L115 27 L118 31 L5 32 L2 28 L5.5 24 L1.5 19.5 L5 15 L1.5 10.5 L5 6.5 Z" fill="#EAD7A8" fill-opacity=".9"/>' +
      '<path d="M8 9 H112 M8 25 H112" stroke="#fff" stroke-opacity=".28" stroke-width="1.2"/>' +
      '<text x="60" y="20.6" class="stk-mono" font-size="7.6" letter-spacing="1.6" text-anchor="middle" fill="#1A1714" fill-opacity=".58">VERO MERO · 합주실</text>',
  },
  // '라이브!' 가격표
  live: {
    w: 30, vb: '0 0 124 62',
    svg: '<path d="M13 31 C6 24 4 13 10 3" fill="none" stroke="#1A1714" stroke-width="1.3" stroke-linecap="round"/>' +
      '<path d="M26 7 H114 a6 6 0 0 1 6 6 V49 a6 6 0 0 1 -6 6 H26 L6 31 Z" fill="#E4512B"/>' +
      '<path d="M28.5 11 H113 a3 3 0 0 1 3 3 V48 a3 3 0 0 1 -3 3 H28.5 L11.5 31 Z" fill="none" stroke="#F4ECE0" stroke-opacity=".6" stroke-width="1" stroke-dasharray="2.5 2.5"/>' +
      '<circle cx="22" cy="31" r="4.2" fill="#F2EADF" stroke="#1A1714" stroke-width=".9"/>' +
      '<text x="73" y="39.5" class="stk-sans" font-size="22" text-anchor="middle" fill="#1A1714">라이브!</text>',
  },
  // 손으로 그린 별
  star: {
    w: 17, vb: '0 0 100 100',
    svg: '<g fill="none" stroke="#F6EFE4" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M49 9 C51 22 54 31 59 37 C70 39 81 39.5 92 41 C83 48 75 54 69.5 60.5 C71.5 71 74.5 82 77 92 C67.5 85.5 59 79 51 73.5 C42 79.5 33 86 23.5 92.5 C26.5 81 30.5 70.5 33 61 C24.5 54.5 16.5 48 8 42.5 C19.5 40.5 30 39.5 40.5 37.5 C44 29.5 46.5 20 49 9.5"/>' +
      '<path d="M83 13 L90 6 M88.5 22 L97 20"/></g>',
  },
};

/** 스티커 하나 (판 위 % 자리). edit 이면 끌 수 있게 data-k */
export function stickerSvg(s, edit) {
  const d = STK[s.k];
  if (!d) return '';
  return '<svg class="stk stk-' + s.k + '" viewBox="' + d.vb + '" style="left:' + s.x + '%;top:' + s.y + '%;width:' + d.w + 'cqw;transform:translate(-50%,-50%) rotate(' + s.r + 'deg)"' +
    (edit ? ' data-k="' + s.k + '" role="img" aria-label="' + esc(STICKER_NAME[s.k]) + ' 스티커, 끌어서 옮겨요"' : ' aria-hidden="true"') + '>' + d.svg + '</svg>';
}
/** 고르는 칸에 보이는 작은 스티커 */
export function stickerThumb(k) {
  const d = STK[k];
  return '<svg class="stk-th stk-' + k + '" viewBox="' + d.vb + '" aria-hidden="true">' + d.svg + '</svg>';
}

/** 사진 위에 겹치는 것: 글이 잘 읽히게 하는 옅은 그늘 + 제목 + 카탈로그 번호 + 스티커 */
export function overlayHtml(meta, text, edit) {
  const m = normCoverMeta(meta);
  let h = '<span class="ph-ov t-' + m.pos + ' i-' + m.ink + (m.title ? '' : ' t-off') + '">';
  if (m.title) {
    h += '<span class="ph-shade"></span>' +
      '<span class="ph-t"><span class="ph-tt ' + lenClass(text.title) + '">' + esc(text.title) + '</span>' + (text.sub ? '<span class="ph-ts">' + esc(text.sub) + '</span>' : '') + '</span>' +
      (text.cat ? '<span class="ph-cat">' + esc(text.cat) + '</span>' : '');
  }
  h += m.stickers.map((s) => stickerSvg(s, edit)).join('');
  return h + '</span>';
}

/** 사진 커버 (img). 사진을 못 불러오면 .cv-ph 가 숨고 아래 타이포 커버가 보인다. */
export function photoCover(cv, text, alt) {
  return '<span class="cv cv-ph">' +
    '<img class="ph-img" src="' + esc(cv.url) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async" draggable="false">' +
    overlayHtml(cv.meta, text) + '</span>';
}

/* ------------------------------------------------------------------ 필름 (캔버스 픽셀) */

const FX = {
  warm: { exp: 1.03, con: 1.06, gam: [0.93, 0.98, 1.1], lo: [0.045, 0.03, 0.02], hi: [1, 0.975, 0.9], sat: 1.04, vig: 0.22, grain: 0.045 },
  faded: { exp: 1.04, con: 0.8, gam: [1, 0.98, 0.97], lo: [0.1, 0.1, 0.095], hi: [0.95, 0.935, 0.89], sat: 0.7, vig: 0.12, grain: 0.05 },
  mono: { mono: true, exp: 1.02, con: 1.22, gam: [1, 1, 1.03], lo: [0.045, 0.04, 0.035], hi: [0.97, 0.95, 0.9], sat: 1, vig: 0.26, grain: 0.07 },
  sun: { exp: 1.06, con: 0.97, gam: [0.9, 0.96, 1.12], lo: [0.05, 0.04, 0.03], hi: [1, 0.97, 0.86], sat: 1.06, vig: 0.1, grain: 0.04, leak: true },
};
const lutCache = {};
function luts(name) {
  if (lutCache[name]) return lutCache[name];
  const p = FX[name];
  const out = [0, 1, 2].map((ch) => {
    const a = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let x = (i / 255) * p.exp;
      x = 0.5 + (x - 0.5) * p.con;
      x = Math.pow(Math.min(1, Math.max(0, x)), p.gam[ch]);
      x = p.lo[ch] + x * (p.hi[ch] - p.lo[ch]);
      a[i] = Math.round(x * 255);
    }
    return a;
  });
  return (lutCache[name] = out);
}
function rng(seed) {
  let t = seed >>> 0;
  return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}

function applyFilter(ctx, S, name) {
  const p = FX[name];
  if (!p) return;
  const img = ctx.getImageData(0, 0, S, S), d = img.data;
  const [Lr, Lg, Lb] = luts(name);
  const rand = rng(1979);
  const c = S / 2, inv = 1 / (c * c * 2), sat = p.sat, g = p.grain * 255;
  for (let y = 0, i = 0; y < S; y++) {
    const dy = (y - c) * (y - c);
    for (let x = 0; x < S; x++, i += 4) {
      let r = d[i], gg = d[i + 1], b = d[i + 2];
      if (p.mono) { const l = (r * 0.299 + gg * 0.587 + b * 0.114) | 0; r = Lr[l]; gg = Lg[l]; b = Lb[l]; }
      else {
        r = Lr[r]; gg = Lg[gg]; b = Lb[b];
        if (sat !== 1) { const l = r * 0.299 + gg * 0.587 + b * 0.114; r = l + (r - l) * sat; gg = l + (gg - l) * sat; b = l + (b - l) * sat; }
      }
      const dist = ((x - c) * (x - c) + dy) * inv; // 0 (가운데) ~ 1 (모서리)
      const v = 1 - p.vig * dist * Math.sqrt(dist);
      const n = (rand() - 0.5) * g;
      d[i] = r * v + n; d[i + 1] = gg * v + n; d[i + 2] = b * v + n;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (p.leak) { // 오후 햇살: 오른쪽 위에서 스며드는 빛
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const gr = ctx.createRadialGradient(S * 0.94, S * 0.04, 0, S * 0.94, S * 0.04, S * 0.82);
    gr.addColorStop(0, 'rgba(255,150,64,.46)');
    gr.addColorStop(0.45, 'rgba(240,170,80,.16)');
    gr.addColorStop(1, 'rgba(240,170,80,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, S, S);
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ 자르기 · 그리기 · 내보내기 */

/** crop = { cx, cy, z } : 판 가운데에 오는 사진 위치(0~1)와 확대(1~4) */
export function clampCrop(crop, src) {
  const w = src.width, h = src.height, m = Math.min(w, h);
  const z = Math.min(4, Math.max(1, crop.z || 1));
  const hx = m / (2 * z * w), hy = m / (2 * z * h);
  return { z, cx: Math.min(1 - hx, Math.max(hx, crop.cx)), cy: Math.min(1 - hy, Math.max(hy, crop.cy)) };
}

/** 정사각 캔버스에 사진을 자르고 필름을 입힌다 */
export function drawPhoto(canvas, src, crop, filter) {
  const S = canvas.width, ctx = canvas.getContext('2d', { willReadFrequently: true });
  const w = src.width, h = src.height, k = (S / Math.min(w, h)) * crop.z;
  ctx.fillStyle = '#F2EADF';
  ctx.fillRect(0, 0, S, S);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, S / 2 - crop.cx * w * k, S / 2 - crop.cy * h * k, w * k, h * k);
  applyFilter(ctx, S, filter);
}

/** 정사각 JPEG data URL. maxChars 를 넘지 않게 품질을 낮춘다 */
export function exportJpeg(src, crop, filter, size, maxChars) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  drawPhoto(cv, src, crop, filter);
  let url = '';
  for (const q of [0.88, 0.84, 0.8, 0.75, 0.7, 0.64, 0.58, 0.5, 0.42]) {
    url = cv.toDataURL('image/jpeg', q);
    if (url.length <= maxChars) return url;
  }
  if (size > 400) return exportJpeg(src, crop, filter, Math.round(size * 0.8), maxChars);
  return url;
}

/** 고른 파일 → 긴 변 1600px 이하 캔버스. 못 읽으면 code: heic | decode | big | type */
export async function loadPhoto(file) {
  const fail = (code) => Object.assign(new Error(code), { code });
  if (!file) throw fail('decode');
  const heic = /hei[cf]/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '');
  if (file.type && !/^image\//i.test(file.type)) throw fail('type');
  if (file.size > 40 * 1024 * 1024) throw fail('big');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try { await img.decode(); } catch (e) { throw fail(heic ? 'heic' : 'decode'); }
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw fail(heic ? 'heic' : 'decode');
    const k = Math.min(1, 1600 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
