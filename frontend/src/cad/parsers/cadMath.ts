import * as CFB from 'cfb';
import { ACI_HEX } from '../aciColors';

export type Vec3 = [number, number, number];

/** Row-major 3x4 affine transform matrix (12 numbers). */
export type Mat34 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
];

export function aciHex(aci: number): string {
  const idx = Math.abs(Math.trunc(aci));
  if (idx > 0 && idx < 256 && idx < ACI_HEX.length) {
    return ACI_HEX[idx];
  }
  return '#ffffff';
}

export function rgbIntToHex(rgb: number): string {
  return `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}`;
}

const RE_UNICODE = /\\[Uu]\+([0-9A-Fa-f]{4})/g;
const RE_PARA = /\\P/g;
const RE_STACK = /\\S([^;^]*)\^([^;]*);/g;
const RE_BRACE_FMT = /\{\\[^;]*;/g;
const RE_INLINE_FMT = /\\[fFqQwWhHcCtTaApPoOlLkK][^;]*;/g;
const RE_SWITCH = /\\[LlOoKk]/g;
const RE_BRACES = /[{}]/g;
const RE_CTRL = /%%[a-zA-Z0-9]/g;

export function cleanCadText(text: string): string {
  if (!text) return '';
  let s = text;
  if (s.includes('\\U+') || s.includes('\\u+')) {
    s = s.replace(RE_UNICODE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  s = s.replace(RE_PARA, '\n').replace(/\\~/g, ' ');
  if (s.includes('\\') || s.includes('{') || s.includes('}')) {
    s = s.replace(RE_STACK, '$1/$2');
    s = s.replace(RE_BRACE_FMT, '');
    s = s.replace(RE_INLINE_FMT, '');
    s = s.replace(RE_SWITCH, '');
    s = s.replace(RE_BRACES, '');
  }
  if (s.includes('%%')) {
    s = s
      .replace(/%%[cC]/g, 'Ø')
      .replace(/%%[dD]/g, '°')
      .replace(/%%[pP]/g, '±')
      .replace(/%%%/g, '%')
      .replace(RE_CTRL, '');
  }
  return s.trim();
}

export function textAlignToAttachment(halign: number, valign: number): number {
  if (halign === 4) return 5;
  const col = halign === 0 || halign === 3 || halign === 5 ? 1 : halign === 1 ? 2 : 3;
  const row = valign === 3 ? 0 : valign === 2 ? 3 : 6;
  return row + col;
}

export function matMul(a: Mat34, b: Mat34): Mat34 {
  return [
    a[0] * b[0] + a[1] * b[4] + a[2] * b[8],
    a[0] * b[1] + a[1] * b[5] + a[2] * b[9],
    a[0] * b[2] + a[1] * b[6] + a[2] * b[10],
    a[0] * b[3] + a[1] * b[7] + a[2] * b[11] + a[3],

    a[4] * b[0] + a[5] * b[4] + a[6] * b[8],
    a[4] * b[1] + a[5] * b[5] + a[6] * b[9],
    a[4] * b[2] + a[5] * b[6] + a[6] * b[10],
    a[4] * b[3] + a[5] * b[7] + a[6] * b[11] + a[7],

    a[8] * b[0] + a[9] * b[4] + a[10] * b[8],
    a[8] * b[1] + a[9] * b[5] + a[10] * b[9],
    a[8] * b[2] + a[9] * b[6] + a[10] * b[10],
    a[8] * b[3] + a[9] * b[7] + a[10] * b[11] + a[11]
  ];
}

/** AutoCAD Arbitrary Axis Algorithm (OCS -> WCS). */
export function ocsToWcsMatrix(nx: number, ny: number, nz: number): Mat34 | null {
  if (Math.abs(nx) < 1e-7 && Math.abs(ny) < 1e-7 && nz > 0.999999) {
    return null;
  }
  const mag = Math.hypot(nx, ny, nz);
  if (mag < 1e-12) return null;
  const zx = nx / mag;
  const zy = ny / mag;
  const zz = nz / mag;

  let xx: number, xy: number, xz: number;
  if (Math.abs(zx) < 0.015625 && Math.abs(zy) < 0.015625) {
    xx = zz;
    xy = 0;
    xz = -zx;
  } else {
    xx = -zy;
    xy = zx;
    xz = 0;
  }
  const xm = Math.hypot(xx, xy, xz);
  if (xm < 1e-12) return null;
  xx /= xm;
  xy /= xm;
  xz /= xm;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return [
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0
  ];
}

/** Build local-block -> parent-space matrix for an INSERT entity (rotDeg in degrees). */
export function insertMatrix(
  insX: number,
  insY: number,
  insZ: number,
  sx: number,
  sy: number,
  sz: number,
  rotDeg: number,
  baseX: number,
  baseY: number,
  baseZ: number,
  ext?: Vec3 | null
): Mat34 {
  const rad = (rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m00 = c * sx;
  const m01 = -s * sy;
  const m10 = s * sx;
  const m11 = c * sy;
  const m22 = sz;
  const tx = insX - (m00 * baseX + m01 * baseY);
  const ty = insY - (m10 * baseX + m11 * baseY);
  const tz = insZ - m22 * baseZ;
  let m: Mat34 = [
    m00, m01, 0, tx,
    m10, m11, 0, ty,
    0, 0, m22, tz
  ];
  if (ext) {
    const om = ocsToWcsMatrix(ext[0], ext[1], ext[2]);
    if (om) m = matMul(om, m);
  }
  return m;
}

export function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

const TWO_PI = Math.PI * 2;
const CARDINAL_ANGLES = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];

/**
 * Update a 3D bounding box with the exact tight extents of a 2D circular arc
 * (counter-clockwise from startDeg to endDeg in the XY plane).
 * Prevents huge-radius small-sweep arcs from inflating model bounds by orders of magnitude.
 */
export function updateArcBounds(
  cx: number,
  cy: number,
  cz: number,
  r: number,
  startDeg: number,
  endDeg: number,
  upd: (x: number, y: number, z: number) => void
): void {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  upd(cx + r * Math.cos(sRad), cy + r * Math.sin(sRad), cz);
  upd(cx + r * Math.cos(eRad), cy + r * Math.sin(eRad), cz);

  let sweep = eRad - sRad;
  if (sweep < 0) sweep = ((sweep % TWO_PI) + TWO_PI) % TWO_PI;
  if (sweep >= TWO_PI) {
    upd(cx - r, cy - r, cz);
    upd(cx + r, cy + r, cz);
    return;
  }
  const sNorm = ((sRad % TWO_PI) + TWO_PI) % TWO_PI;
  for (let i = 0; i < 4; i++) {
    const a = CARDINAL_ANGLES[i];
    const delta = ((a - sNorm) % TWO_PI + TWO_PI) % TWO_PI;
    if (delta > 0 && delta < sweep) {
      upd(cx + r * Math.cos(a), cy + r * Math.sin(a), cz);
    }
  }
}

export function xformPt(x: number, y: number, z: number, m: Mat34 | null): Vec3 {
  if (!m) return [round4(x), round4(y), round4(z)];
  return [
    round4(m[0] * x + m[1] * y + m[2] * z + m[3]),
    round4(m[4] * x + m[5] * y + m[6] * z + m[7]),
    round4(m[8] * x + m[9] * y + m[10] * z + m[11])
  ];
}

export function isUniformXYMatrix(m: Mat34 | null): { ok: boolean; scale: number; rotDeg: number } {
  if (!m) return { ok: true, scale: 1, rotDeg: 0 };
  if (Math.abs(m[2]) > 1e-5 || Math.abs(m[6]) > 1e-5 || Math.abs(m[8]) > 1e-5 || Math.abs(m[9]) > 1e-5) {
    return { ok: false, scale: 1, rotDeg: 0 };
  }
  const det2 = m[0] * m[5] - m[1] * m[4];
  if (det2 <= 0) return { ok: false, scale: 1, rotDeg: 0 };
  const sx = Math.hypot(m[0], m[4]);
  const sy = Math.hypot(m[1], m[5]);
  if (sx < 1e-9 || Math.abs(sx - sy) > 1e-4 * sx) return { ok: false, scale: 1, rotDeg: 0 };
  const dot = m[0] * m[1] + m[4] * m[5];
  if (Math.abs(dot) > 1e-4 * sx * sy) return { ok: false, scale: 1, rotDeg: 0 };
  const rotDeg = (Math.atan2(m[4], m[0]) * 180) / Math.PI;
  return { ok: true, scale: sx, rotDeg };
}

export function tessellateBulge(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bulge: number,
  z: number
): Vec3[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (Math.abs(bulge) < 1e-6 || chord < 1e-9) {
    return [[x2, y2, z]];
  }
  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(Math.abs(theta) * 0.5);
  if (sinHalf < 1e-9) return [[x2, y2, z]];
  const radius = chord / (2 * sinHalf);
  const h = chord * 0.5 * ((1 - bulge * bulge) / (2 * bulge));
  const invC = 1 / chord;
  const cx = (x1 + x2) * 0.5 - dy * invC * h;
  const cy = (y1 + y2) * 0.5 + dx * invC * h;
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  const steps = Math.max(4, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
  const out: Vec3[] = [];
  for (let k = 1; k < steps; k++) {
    const a = a1 + theta * (k / steps);
    out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a), z]);
  }
  out.push([x2, y2, z]);
  return out;
}

export function evalBSpline(
  degree: number,
  knots: number[],
  ctrlPts: Vec3[],
  numSamples = 36,
  weights?: number[]
): Vec3[] {
  const n = ctrlPts.length;
  if (n < 2) return ctrlPts;
  const p = Math.max(1, Math.min(degree, n - 1));
  if (knots.length < n + p + 1) return ctrlPts;

  const tStart = knots[p];
  const tEnd = knots[n];
  if (tEnd <= tStart) return ctrlPts;

  const hasWeights = weights && weights.length === n && weights.some((w) => Math.abs(w - 1) > 1e-6);
  const out: Vec3[] = [];

  for (let s = 0; s <= numSamples; s++) {
    let u = tStart + (tEnd - tStart) * (s / numSamples);
    if (s === numSamples) u = tEnd - 1e-9;

    let k = n - 1;
    for (let j = p; j < n; j++) {
      if (knots[j] <= u && u < knots[j + 1]) {
        k = j;
        break;
      }
    }

    if (hasWeights && weights) {
      const d: [number, number, number, number][] = [];
      for (let j = 0; j <= p; j++) {
        const pt = ctrlPts[j + k - p];
        const w = weights[j + k - p] || 1;
        d.push([pt[0] * w, pt[1] * w, pt[2] * w, w]);
      }
      for (let r = 1; r <= p; r++) {
        for (let j = p; j >= r; j--) {
          const denom = knots[j + 1 + k - r] - knots[j + k - p];
          const alpha = Math.abs(denom) > 1e-12 ? (u - knots[j + k - p]) / denom : 0;
          const d0 = d[j - 1];
          const d1 = d[j];
          d[j] = [
            (1 - alpha) * d0[0] + alpha * d1[0],
            (1 - alpha) * d0[1] + alpha * d1[1],
            (1 - alpha) * d0[2] + alpha * d1[2],
            (1 - alpha) * d0[3] + alpha * d1[3]
          ];
        }
      }
      const res = d[p];
      const invW = Math.abs(res[3]) > 1e-12 ? 1 / res[3] : 1;
      out.push([res[0] * invW, res[1] * invW, res[2] * invW]);
    } else {
      const d: Vec3[] = [];
      for (let j = 0; j <= p; j++) {
        const pt = ctrlPts[j + k - p];
        d.push([pt[0], pt[1], pt[2]]);
      }
      for (let r = 1; r <= p; r++) {
        for (let j = p; j >= r; j--) {
          const denom = knots[j + 1 + k - r] - knots[j + k - p];
          const alpha = Math.abs(denom) > 1e-12 ? (u - knots[j + k - p]) / denom : 0;
          const d0 = d[j - 1];
          const d1 = d[j];
          d[j] = [
            (1 - alpha) * d0[0] + alpha * d1[0],
            (1 - alpha) * d0[1] + alpha * d1[1],
            (1 - alpha) * d0[2] + alpha * d1[2]
          ];
        }
      }
      out.push(d[p]);
    }
  }
  return out;
}

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return 0;
}

export function hexStringToBytes(hexStr: string): Uint8Array {
  const len = hexStr.length >> 1;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (hexNibble(hexStr.charCodeAt(i * 2)) << 4) | hexNibble(hexStr.charCodeAt(i * 2 + 1));
  }
  return out;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let s = '';
    for (let j = 0; j < slice.length; j++) {
      s += String.fromCharCode(slice[j]);
    }
    parts.push(s);
  }
  return btoa(parts.join(''));
}

export function findBytes(haystack: Uint8Array, needle: number[], fromIndex = 0): number {
  const nLen = needle.length;
  const limit = haystack.length - nLen;
  outer: for (let i = Math.max(0, fromIndex); i <= limit; i++) {
    if (haystack[i] !== needle[0]) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG_SIG = [0xff, 0xd8, 0xff];
const BMP_SIG = [0x42, 0x4d];
const OLE_SIG = [0xd0, 0xcf, 0x11, 0xe0];

function detectImageInBuffer(buf: Uint8Array, startOffset = 0): { bytes: Uint8Array; mime: string } | null {
  if (buf.length < startOffset + 8) return null;
  // Direct prefix check
  if (startOffset === 0) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { bytes: buf, mime: 'image/png' };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { bytes: buf, mime: 'image/jpeg' };
    }
    if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length > 54) {
      return { bytes: buf, mime: 'image/bmp' };
    }
  }
  const pngIdx = findBytes(buf, PNG_SIG, startOffset);
  if (pngIdx !== -1) return { bytes: buf.subarray(pngIdx), mime: 'image/png' };
  const jpgIdx = findBytes(buf, JPG_SIG, startOffset);
  if (jpgIdx !== -1) return { bytes: buf.subarray(jpgIdx), mime: 'image/jpeg' };
  const bmpIdx = findBytes(buf, BMP_SIG, startOffset);
  if (bmpIdx !== -1 && buf.length - bmpIdx > 54) {
    // Sanity check BMP file size header to avoid false positive "BM"
    const dv = new DataView(buf.buffer, buf.byteOffset + bmpIdx, Math.min(14, buf.length - bmpIdx));
    const bfSize = dv.getUint32(2, true);
    if (bfSize >= 54 && bfSize <= buf.length - bmpIdx + 64) {
      return { bytes: buf.subarray(bmpIdx), mime: 'image/bmp' };
    }
  }
  return null;
}

/**
 * Decode AutoCAD OLE2FRAME binary payload: extracts corners (from 0x8055 header)
 * and embedded PNG / BMP / JPEG image via CFB (OLE2 Compound Document) or raw scan.
 */
export function parseOle2FrameBinary(bdata: Uint8Array): {
  corners: Vec3[];
  dataUrl: string | null;
} {
  const corners: Vec3[] = [];
  if (bdata.length >= 98 && bdata[0] === 0x80 && bdata[1] === 0x55) {
    const dv = new DataView(bdata.buffer, bdata.byteOffset + 2, 96);
    const vals: number[] = [];
    let valid = true;
    for (let i = 0; i < 12; i++) {
      const v = dv.getFloat64(i * 8, true);
      if (!Number.isFinite(v) || Math.abs(v) >= 1e9) {
        valid = false;
        break;
      }
      vals.push(v);
    }
    if (valid) {
      for (let ci = 0; ci < 4; ci++) {
        corners.push([vals[ci * 3], vals[ci * 3 + 1], vals[ci * 3 + 2]]);
      }
    }
  }

  let found: { bytes: Uint8Array; mime: string } | null = null;
  const oleOffset = findBytes(bdata, OLE_SIG, 0);
  if (oleOffset !== -1) {
    try {
      const container = CFB.read(bdata.subarray(oleOffset), { type: 'array' });
      for (let idx = 0; idx < container.FileIndex.length; idx++) {
        const entry = container.FileIndex[idx];
        if (!entry || entry.type !== 2 || !entry.content || entry.content.length < 16) continue;
        const sdata = entry.content instanceof Uint8Array ? entry.content : new Uint8Array(entry.content);
        if (entry.name.includes('Ole10Native') && sdata.length > 10) {
          const payload = sdata.subarray(4);
          const hit = detectImageInBuffer(payload, 0);
          if (hit) {
            found = hit;
            break;
          }
        }
        const hit = detectImageInBuffer(sdata, 0);
        if (hit) {
          found = hit;
          break;
        }
      }
    } catch {
      // Fallback to raw signature scan below
    }
  }

  if (!found && bdata.length > 128) {
    found = detectImageInBuffer(bdata, 128);
  }

  const dataUrl = found ? `data:${found.mime};base64,${uint8ToBase64(found.bytes)}` : null;
  return { corners, dataUrl };
}

/**
 * Resolves AutoCAD HATCH circular/elliptical arc edge angles to standard CCW radians.
 * In DXF/DWG HATCH boundary paths, when `isCCW` is false (clockwise), AutoCAD stores
 * `startRad` and `endRad` as clockwise angles from +X (i.e. negated standard angles).
 */
export function resolveHatchArcAngles(
  startRad: number,
  endRad: number,
  isCCW: boolean
): { start: number; sweep: number } {
  const start = isCCW ? startRad : -startRad;
  const end = isCCW ? endRad : -endRad;
  let sweep = end - start;
  if (isCCW && sweep <= 0) sweep += Math.PI * 2;
  if (!isCCW && sweep >= 0) sweep -= Math.PI * 2;
  return { start, sweep };
}
