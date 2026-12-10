import type { CadEntity, CadLayer, CadModelData, SupportedCadFormat } from '../../types/cad';
import {
  aciHex,
  cleanCadText,
  evalBSpline,
  hexStringToBytes,
  insertMatrix,
  isUniformXYMatrix,
  matMul,
  ocsToWcsMatrix,
  parseOle2FrameBinary,
  resolveHatchArcAngles,
  rgbIntToHex,
  round4,
  tessellateBulge,
  textAlignToAttachment,
  updateArcBounds,
  xformPt,
  type Mat34,
  type Vec3
} from './cadMath';

interface RawEntity {
  t: string;
  layer: string;
  color: number;
  tc: number | null;
  ps: number;
  ext?: Vec3;
  [key: string]: any;
}

function toFloat(val: string, def = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : def;
}

function toInt(val: string, def = 0): number {
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : def;
}

export function decodeDxfBytes(raw: Uint8Array): string {
  // Try UTF-8 strict first, then Big5 (Traditional Chinese CAD), GBK, Windows-1252
  const encodings = ['utf-8', 'big5', 'gbk', 'windows-1252'];
  for (const enc of encodings) {
    try {
      const dec = new TextDecoder(enc, { fatal: true });
      return dec.decode(raw);
    } catch {
      // Try next encoding
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(raw);
}

export function isBinaryDxf(raw: Uint8Array): boolean {
  if (raw.length < 18) return false;
  const sig = 'AutoCAD Binary DXF';
  for (let i = 0; i < sig.length; i++) {
    if (raw[i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

export function parseDxfClientSide(
  input: string | ArrayBuffer | Uint8Array,
  filename: string,
  format: SupportedCadFormat = 'dxf'
): CadModelData {
  const txt =
    typeof input === 'string'
      ? input
      : decodeDxfBytes(input instanceof Uint8Array ? input : new Uint8Array(input));

  const rawLines = txt.split(/\r?\n/);
  const n = rawLines.length;
  if (n < 10) {
    throw new Error('DXF 檔案內容不完整或格式無效');
  }

  let dxfVersion = 'AC1027';
  const layers: Record<string, CadLayer> = {};
  const blocks = new Map<string, { base: Vec3; entities: RawEntity[] }>();
  const mspEntities: RawEntity[] = [];

  const parseEntity = (etype: string, startIdx: number): [RawEntity, number] => {
    let idx = startIdx;
    const ent: RawEntity = {
      t: etype,
      layer: '0',
      color: 256,
      tc: null,
      ps: 0
    };
    let extX = 0, extY = 0, extZ = 1;
    let hasExt = false;

    if (etype === 'LINE') {
      let x1 = 0, y1 = 0, z1 = 0, x2 = 0, y2 = 0, z2 = 0;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') x1 = toFloat(v);
        else if (c === '20') y1 = toFloat(v);
        else if (c === '30') z1 = toFloat(v);
        else if (c === '11') x2 = toFloat(v);
        else if (c === '21') y2 = toFloat(v);
        else if (c === '31') z2 = toFloat(v);
      }
      ent.s = [x1, y1, z1];
      ent.e = [x2, y2, z2];
      return [ent, idx];
    }

    if (etype === 'CIRCLE') {
      let cx = 0, cy = 0, cz = 0, r = 0;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') cx = toFloat(v);
        else if (c === '20') cy = toFloat(v);
        else if (c === '30') cz = toFloat(v);
        else if (c === '40') r = toFloat(v);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      ent.c = [cx, cy, cz];
      ent.r = r;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'ARC') {
      let cx = 0, cy = 0, cz = 0, r = 0, sa = 0, ea = 360;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') cx = toFloat(v);
        else if (c === '20') cy = toFloat(v);
        else if (c === '30') cz = toFloat(v);
        else if (c === '40') r = toFloat(v);
        else if (c === '50') sa = toFloat(v);
        else if (c === '51') ea = toFloat(v, 360);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      ent.c = [cx, cy, cz];
      ent.r = r;
      ent.sa = sa;
      ent.ea = ea;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'LWPOLYLINE') {
      const verts: [number, number, number][] = [];
      let elev = 0, flags = 0, hasBulge = false;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '70') flags = toInt(v, 0);
        else if (c === '38') elev = toFloat(v);
        else if (c === '10') verts.push([toFloat(v), 0, 0]);
        else if (c === '20') { if (verts.length) verts[verts.length - 1][1] = toFloat(v); }
        else if (c === '42') {
          if (verts.length) {
            const b = toFloat(v);
            verts[verts.length - 1][2] = b;
            if (Math.abs(b) > 1e-6) hasBulge = true;
          }
        }
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      ent.verts = verts;
      ent.elev = elev;
      ent.closed = Boolean(flags & 1);
      ent.hasBulge = hasBulge;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'POLYLINE') {
      let flags = 0, elev = 0;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '70') flags = toInt(v, 0);
        else if (c === '30') elev = toFloat(v);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      const verts3: [number, number, number, number][] = [];
      const pfaces: [number, number, number, number][] = [];
      while (idx + 1 < n) {
        const c0 = rawLines[idx].trim();
        if (c0 !== '0') { idx += 2; continue; }
        const subT = rawLines[idx + 1].trim();
        idx += 2;
        if (subT === 'SEQEND') {
          while (idx + 1 < n && rawLines[idx].trim() !== '0') idx += 2;
          break;
        }
        if (subT === 'VERTEX') {
          let vx = 0, vy = 0, vz = elev, vb = 0, vf = 0;
          let f1 = 0, f2 = 0, f3 = 0, f4 = 0;
          while (idx + 1 < n && rawLines[idx].trim() !== '0') {
            const vc = rawLines[idx].trim();
            const vv = rawLines[idx + 1].trim();
            idx += 2;
            if (vc === '10') vx = toFloat(vv);
            else if (vc === '20') vy = toFloat(vv);
            else if (vc === '30') vz = toFloat(vv);
            else if (vc === '42') vb = toFloat(vv);
            else if (vc === '70') vf = toInt(vv, 0);
            else if (vc === '71') f1 = toInt(vv, 0);
            else if (vc === '72') f2 = toInt(vv, 0);
            else if (vc === '73') f3 = toInt(vv, 0);
            else if (vc === '74') f4 = toInt(vv, 0);
          }
          if ((vf & 128) && !(vf & 64)) {
            pfaces.push([Math.abs(f1), Math.abs(f2), Math.abs(f3), Math.abs(f4)]);
          } else {
            verts3.push([vx, vy, vz, vb]);
          }
        } else {
          idx -= 2;
          break;
        }
      }
      ent.verts3 = verts3;
      ent.pfaces = pfaces;
      ent.flags = flags;
      ent.closed = Boolean(flags & 1);
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'SPLINE') {
      let degree = 3, flags = 0;
      const knots: number[] = [];
      const ctrl: Vec3[] = [];
      const fit: Vec3[] = [];
      const weights: number[] = [];
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '70') flags = toInt(v, 0);
        else if (c === '71') degree = toInt(v, 3);
        else if (c === '40') knots.push(toFloat(v));
        else if (c === '41') weights.push(toFloat(v, 1));
        else if (c === '10') ctrl.push([toFloat(v), 0, 0]);
        else if (c === '20') { if (ctrl.length) ctrl[ctrl.length - 1][1] = toFloat(v); }
        else if (c === '30') { if (ctrl.length) ctrl[ctrl.length - 1][2] = toFloat(v); }
        else if (c === '11') fit.push([toFloat(v), 0, 0]);
        else if (c === '21') { if (fit.length) fit[fit.length - 1][1] = toFloat(v); }
        else if (c === '31') { if (fit.length) fit[fit.length - 1][2] = toFloat(v); }
      }
      ent.degree = degree;
      ent.knots = knots;
      ent.ctrl = ctrl;
      ent.fit = fit;
      ent.weights = weights;
      ent.closed = Boolean(flags & 1);
      return [ent, idx];
    }

    if (etype === 'ELLIPSE') {
      let cx = 0, cy = 0, cz = 0, mx = 0, my = 0, mz = 0;
      let ratio = 1, sp = 0, ep = Math.PI * 2;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') cx = toFloat(v);
        else if (c === '20') cy = toFloat(v);
        else if (c === '30') cz = toFloat(v);
        else if (c === '11') mx = toFloat(v);
        else if (c === '21') my = toFloat(v);
        else if (c === '31') mz = toFloat(v);
        else if (c === '40') ratio = toFloat(v, 1);
        else if (c === '41') sp = toFloat(v, 0);
        else if (c === '42') ep = toFloat(v, Math.PI * 2);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      ent.c = [cx, cy, cz];
      ent.m = [mx, my, mz];
      ent.ratio = ratio;
      ent.sp = sp;
      ent.ep = ep;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === '3DFACE' || etype === 'SOLID' || etype === 'TRACE') {
      let x0 = 0, y0 = 0, z0 = 0, x1 = 0, y1 = 0, z1 = 0;
      let x2 = 0, y2 = 0, z2 = 0, x3 = 0, y3 = 0, z3 = 0;
      let has3 = false;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') x0 = toFloat(v);
        else if (c === '20') y0 = toFloat(v);
        else if (c === '30') z0 = toFloat(v);
        else if (c === '11') x1 = toFloat(v);
        else if (c === '21') y1 = toFloat(v);
        else if (c === '31') z1 = toFloat(v);
        else if (c === '12') x2 = toFloat(v);
        else if (c === '22') y2 = toFloat(v);
        else if (c === '32') z2 = toFloat(v);
        else if (c === '13') { x3 = toFloat(v); has3 = true; }
        else if (c === '23') { y3 = toFloat(v); has3 = true; }
        else if (c === '33') z3 = toFloat(v);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      if (!has3) { x3 = x2; y3 = y2; z3 = z2; }
      ent.v =
        etype === 'SOLID' || etype === 'TRACE'
          ? [[x0, y0, z0], [x1, y1, z1], [x3, y3, z3], [x2, y2, z2]]
          : [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2], [x3, y3, z3]];
      if (hasExt && etype !== '3DFACE') ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'TEXT' || etype === 'MTEXT' || etype === 'ATTRIB') {
      let ix = 0, iy = 0, iz = 0, ax = 0, ay = 0, az = 0;
      let hasAp = false, h = 2.5, rot = 0, hasRot = false;
      let wf = 1, bw = 0, halign = 0, valign = 0, attach = 1;
      const chunks: string[] = [];
      let tail = '';
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1];
        const vs = v.trim();
        idx += 2;
        if (c === '101' || c === '1001') {
          while (idx + 1 < n && rawLines[idx].trim() !== '0') idx += 2;
          break;
        }
        if (c === '8') ent.layer = vs;
        else if (c === '62') ent.color = toInt(vs, 256);
        else if (c === '420') ent.tc = toInt(vs, 0);
        else if (c === '67') ent.ps = toInt(vs, 0);
        else if (c === '10') ix = toFloat(vs);
        else if (c === '20') iy = toFloat(vs);
        else if (c === '30') iz = toFloat(vs);
        else if (c === '11') { ax = toFloat(vs); hasAp = true; }
        else if (c === '21') { ay = toFloat(vs); hasAp = true; }
        else if (c === '31') az = toFloat(vs);
        else if (c === '40') h = toFloat(vs, 2.5);
        else if (c === '41') {
          if (etype === 'MTEXT') bw = toFloat(vs, 0);
          else wf = toFloat(vs, 1) || 1;
        }
        else if (c === '50') { rot = toFloat(vs, 0); hasRot = true; }
        else if (c === '71') attach = toInt(vs, 1);
        else if (c === '72') halign = toInt(vs, 0);
        else if (c === '73' && etype === 'TEXT') valign = toInt(vs, 0);
        else if (c === '74' && etype === 'ATTRIB') valign = toInt(vs, 0);
        else if (c === '3') chunks.push(v);
        else if (c === '1') tail = v;
        else if (c === '210') { extX = toFloat(vs); hasExt = true; }
        else if (c === '220') { extY = toFloat(vs); hasExt = true; }
        else if (c === '230') { extZ = toFloat(vs, 1); hasExt = true; }
      }
      const rawText = chunks.join('') + tail;
      if (etype === 'MTEXT') {
        if (!hasRot && hasAp && (Math.abs(ax) > 1e-9 || Math.abs(ay) > 1e-9)) {
          rot = (Math.atan2(ay, ax) * 180) / Math.PI;
        }
        ent.ins = [ix, iy, iz];
        ent.align = attach;
        ent.bw = bw;
        ent.wf = 1;
      } else {
        if ((halign !== 0 || valign !== 0) && hasAp && (ax !== 0 || ay !== 0 || az !== 0)) {
          ent.ins = [ax, ay, az];
        } else {
          ent.ins = [ix, iy, iz];
        }
        ent.align = textAlignToAttachment(halign, valign);
        ent.bw = 0;
        ent.wf = wf;
      }
      ent.h = h;
      ent.rot = rot;
      ent.text = rawText;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'INSERT') {
      let bname = '', ix = 0, iy = 0, iz = 0, sx = 1, sy = 1, sz = 1, rot = 0;
      let cols = 1, rows = 1, colSp = 0, rowSp = 0, hasAttribs = 0;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '2') bname = v;
        else if (c === '10') ix = toFloat(v);
        else if (c === '20') iy = toFloat(v);
        else if (c === '30') iz = toFloat(v);
        else if (c === '41') sx = toFloat(v, 1);
        else if (c === '42') sy = toFloat(v, 1);
        else if (c === '43') sz = toFloat(v, 1);
        else if (c === '50') rot = toFloat(v, 0);
        else if (c === '70') cols = Math.max(1, toInt(v, 1));
        else if (c === '71') rows = Math.max(1, toInt(v, 1));
        else if (c === '44') colSp = toFloat(v, 0);
        else if (c === '45') rowSp = toFloat(v, 0);
        else if (c === '66') hasAttribs = toInt(v, 0);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      const attribs: RawEntity[] = [];
      if (hasAttribs) {
        while (idx + 1 < n) {
          if (rawLines[idx].trim() !== '0') { idx += 2; continue; }
          const subT = rawLines[idx + 1].trim();
          if (subT === 'ATTRIB') {
            idx += 2;
            const [atEnt, nextIdx] = parseEntity('ATTRIB', idx);
            idx = nextIdx;
            attribs.push(atEnt);
          } else if (subT === 'SEQEND') {
            idx += 2;
            while (idx + 1 < n && rawLines[idx].trim() !== '0') idx += 2;
            break;
          } else {
            break;
          }
        }
      }
      ent.block = bname;
      ent.ins = [ix, iy, iz];
      ent.scale = [sx, sy, sz];
      ent.rot = rot;
      ent.cols = cols;
      ent.rows = rows;
      ent.colSp = colSp;
      ent.rowSp = rowSp;
      ent.attribs = attribs;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'DIMENSION') {
      let bname = '', ix = 0, iy = 0, iz = 0;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '2') bname = v;
        else if (c === '12') ix = toFloat(v);
        else if (c === '22') iy = toFloat(v);
        else if (c === '32') iz = toFloat(v);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
      }
      ent.block = bname;
      ent.ins = [ix, iy, iz];
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'LEADER') {
      const vertsL: Vec3[] = [];
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') vertsL.push([toFloat(v), 0, 0]);
        else if (c === '20') { if (vertsL.length) vertsL[vertsL.length - 1][1] = toFloat(v); }
        else if (c === '30') { if (vertsL.length) vertsL[vertsL.length - 1][2] = toFloat(v); }
      }
      ent.pts = vertsL;
      return [ent, idx];
    }

    if (etype === 'MULTILEADER' || etype === 'MLEADER') {
      const leaderLines: Vec3[][] = [];
      let curLine: Vec3[] = [];
      let inLeader = false, inLeaderLine = false, inCtx = false;
      let mtextStr = '', tx = 0, ty = 0, tz = 0, th = 2.5, ctxScale = 1, hasTh = false;
      let landingPt: Vec3 | null = null;
      let doglegVec: Vec3 | null = null;
      let doglegLen = 0;

      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const vRaw = rawLines[idx + 1];
        const v = vRaw.trim();
        idx += 2;
        if (c === '101' || c === '1001') {
          while (idx + 1 < n && rawLines[idx].trim() !== '0') idx += 2;
          break;
        }
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '300') inCtx = true;
        else if (c === '301') inCtx = false;
        else if (c === '302') { inLeader = true; landingPt = null; doglegVec = null; doglegLen = 0; }
        else if (c === '303') {
          if (landingPt && doglegVec && Math.abs(doglegLen) > 1e-6) {
            leaderLines.push([
              [landingPt[0], landingPt[1], landingPt[2]],
              [
                landingPt[0] + doglegVec[0] * doglegLen,
                landingPt[1] + doglegVec[1] * doglegLen,
                landingPt[2] + doglegVec[2] * doglegLen
              ]
            ]);
          }
          inLeader = false;
        } else if (c === '304') {
          if (v.endsWith('{')) {
            inLeaderLine = true;
            curLine = [];
          } else if (!inLeaderLine && !mtextStr) {
            mtextStr = vRaw;
          }
        } else if (c === '305') {
          if (inLeaderLine) {
            if (curLine.length) {
              const ptsT = [...curLine];
              if (landingPt) ptsT.push([landingPt[0], landingPt[1], landingPt[2]]);
              if (ptsT.length >= 2) leaderLines.push(ptsT);
            }
            inLeaderLine = false;
          }
        } else if (inLeaderLine) {
          if (c === '10') curLine.push([toFloat(v), 0, 0]);
          else if (c === '20' && curLine.length) curLine[curLine.length - 1][1] = toFloat(v);
          else if (c === '30' && curLine.length) curLine[curLine.length - 1][2] = toFloat(v);
        } else if (inLeader) {
          if (c === '10') landingPt = [toFloat(v), 0, 0];
          else if (c === '20' && landingPt) landingPt[1] = toFloat(v);
          else if (c === '30' && landingPt) landingPt[2] = toFloat(v);
          else if (c === '11') doglegVec = [toFloat(v), 0, 0];
          else if (c === '21' && doglegVec) doglegVec[1] = toFloat(v);
          else if (c === '31' && doglegVec) doglegVec[2] = toFloat(v);
          else if (c === '40') doglegLen = toFloat(v, 0);
        } else if (inCtx) {
          if (c === '40' && !hasTh) ctxScale = toFloat(v, 1) || 1;
          else if (c === '41' && !hasTh) { th = toFloat(v, 2.5); hasTh = true; }
          else if (c === '12') tx = toFloat(v);
          else if (c === '22') ty = toFloat(v);
          else if (c === '32') tz = toFloat(v);
        }
      }
      ent.llines = leaderLines;
      ent.mtext = mtextStr;
      ent.tpos = [tx, ty, tz];
      ent.th = th * ctxScale;
      return [ent, idx];
    }

    if (etype === 'HATCH') {
      let solidFill = 0, elev = 0;
      const loops: Vec3[][] = [];
      const tags: [string, string][] = [];
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '62') ent.color = toInt(v, 256);
        else if (c === '420') ent.tc = toInt(v, 0);
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '70') solidFill = toInt(v, 0);
        else if (c === '30' && tags.length === 0) elev = toFloat(v);
        else if (c === '210') { extX = toFloat(v); hasExt = true; }
        else if (c === '220') { extY = toFloat(v); hasExt = true; }
        else if (c === '230') { extZ = toFloat(v, 1); hasExt = true; }
        else tags.push([c, v]);
      }

      let ti = 0;
      const tn = tags.length;
      while (ti < tn && tags[ti][0] !== '91') ti++;
      if (ti < tn) {
        const numLoops = toInt(tags[ti][1], 0);
        ti++;
        for (let lIdx = 0; lIdx < numLoops; lIdx++) {
          while (ti < tn && tags[ti][0] !== '92') ti++;
          if (ti >= tn) break;
          const ptype = toInt(tags[ti][1], 0);
          ti++;
          const loopPts: Vec3[] = [];
          if (ptype & 2) {
            let hasB = 0, isCl = 1, nv = 0;
            while (ti < tn && (tags[ti][0] === '72' || tags[ti][0] === '73' || tags[ti][0] === '93')) {
              const [tk, tv] = tags[ti++];
              if (tk === '72') hasB = toInt(tv, 0);
              else if (tk === '73') isCl = toInt(tv, 1);
              else if (tk === '93') { nv = toInt(tv, 0); break; }
            }
            const pverts: [number, number, number][] = [];
            for (let vi = 0; vi < nv; vi++) {
              let vx = 0, vy = 0, vb = 0;
              if (ti < tn && tags[ti][0] === '10') { vx = toFloat(tags[ti][1]); ti++; }
              if (ti < tn && tags[ti][0] === '20') { vy = toFloat(tags[ti][1]); ti++; }
              if (hasB && ti < tn && tags[ti][0] === '42') { vb = toFloat(tags[ti][1]); ti++; }
              pverts.push([vx, vy, vb]);
            }
            if (pverts.length) {
              loopPts.push([pverts[0][0], pverts[0][1], elev]);
              for (let k = 0; k < pverts.length - 1; k++) {
                const p1 = pverts[k], p2 = pverts[k + 1];
                if (Math.abs(p1[2]) > 1e-6) {
                  loopPts.push(...tessellateBulge(p1[0], p1[1], p2[0], p2[1], p1[2], elev));
                } else {
                  loopPts.push([p2[0], p2[1], elev]);
                }
              }
              if (isCl && pverts.length >= 2) {
                const p1 = pverts[pverts.length - 1], p2 = pverts[0];
                if (Math.abs(p1[2]) > 1e-6) {
                  loopPts.push(...tessellateBulge(p1[0], p1[1], p2[0], p2[1], p1[2], elev));
                } else if (Math.abs(p1[0] - p2[0]) > 1e-7 || Math.abs(p1[1] - p2[1]) > 1e-7) {
                  loopPts.push([p2[0], p2[1], elev]);
                }
              }
            }
          } else {
            let ne = 0;
            if (ti < tn && tags[ti][0] === '93') { ne = toInt(tags[ti][1], 0); ti++; }
            for (let ei = 0; ei < ne; ei++) {
              while (ti < tn && tags[ti][0] !== '72') {
                if (tags[ti][0] === '92' || tags[ti][0] === '97' || tags[ti][0] === '75') break;
                ti++;
              }
              if (ti >= tn || tags[ti][0] !== '72') break;
              const etEdge = toInt(tags[ti][1], 0);
              ti++;
              if (etEdge === 1) {
                let ex1 = 0, ey1 = 0, ex2 = 0, ey2 = 0;
                while (ti < tn && (tags[ti][0] === '10' || tags[ti][0] === '20' || tags[ti][0] === '11' || tags[ti][0] === '21')) {
                  const [k_, v_] = tags[ti++];
                  if (k_ === '10') ex1 = toFloat(v_);
                  else if (k_ === '20') ey1 = toFloat(v_);
                  else if (k_ === '11') ex2 = toFloat(v_);
                  else if (k_ === '21') ey2 = toFloat(v_);
                }
                if (!loopPts.length) loopPts.push([ex1, ey1, elev]);
                loopPts.push([ex2, ey2, elev]);
              } else if (etEdge === 2) {
                let acx = 0, acy = 0, ar = 0, asa = 0, aea = 360, accw = 1;
                while (ti < tn && ['10', '20', '40', '50', '51', '73'].includes(tags[ti][0])) {
                  const [k_, v_] = tags[ti++];
                  if (k_ === '10') acx = toFloat(v_);
                  else if (k_ === '20') acy = toFloat(v_);
                  else if (k_ === '40') ar = toFloat(v_);
                  else if (k_ === '50') asa = toFloat(v_);
                  else if (k_ === '51') aea = toFloat(v_, 360);
                  else if (k_ === '73') accw = toInt(v_, 1);
                }
                const { start: sRad, sweep: sw } = resolveHatchArcAngles(
                  (asa * Math.PI) / 180,
                  (aea * Math.PI) / 180,
                  Boolean(accw)
                );
                const steps = Math.max(6, Math.min(24, Math.ceil(Math.abs(sw) / (Math.PI / 12))));
                for (let st = 0; st <= steps; st++) {
                  const th = sRad + sw * (st / steps);
                  if (st > 0 || !loopPts.length) {
                    loopPts.push([acx + ar * Math.cos(th), acy + ar * Math.sin(th), elev]);
                  }
                }
              } else if (etEdge === 3) {
                let ecx = 0, ecy = 0, emx = 0, emy = 0, erat = 1, esp = 0, eep = 360, eccw = 1;
                while (ti < tn && ['10', '20', '11', '21', '40', '50', '51', '73'].includes(tags[ti][0])) {
                  const [k_, v_] = tags[ti++];
                  if (k_ === '10') ecx = toFloat(v_);
                  else if (k_ === '20') ecy = toFloat(v_);
                  else if (k_ === '11') emx = toFloat(v_);
                  else if (k_ === '21') emy = toFloat(v_);
                  else if (k_ === '40') erat = toFloat(v_, 1);
                  else if (k_ === '50') esp = toFloat(v_);
                  else if (k_ === '51') eep = toFloat(v_, 360);
                  else if (k_ === '73') eccw = toInt(v_, 1);
                }
                const { start: sRad, sweep: sw } = resolveHatchArcAngles(
                  (esp * Math.PI) / 180,
                  (eep * Math.PI) / 180,
                  Boolean(eccw)
                );
                const steps = 24;
                for (let st = 0; st <= steps; st++) {
                  const th = sRad + sw * (st / steps);
                  const vx = Math.cos(th) * emx - Math.sin(th) * emy * erat;
                  const vy = Math.cos(th) * emy + Math.sin(th) * emx * erat;
                  if (st > 0 || !loopPts.length) loopPts.push([ecx + vx, ecy + vy, elev]);
                }
              } else if (etEdge === 4) {
                let sDeg = 3;
                const sKnots: number[] = [];
                const sCtrl: Vec3[] = [];
                while (ti < tn && ['94', '73', '74', '95', '96', '40', '10', '20', '42', '97', '11', '21', '12', '22', '13', '23'].includes(tags[ti][0])) {
                  const [k_, v_] = tags[ti++];
                  if (k_ === '94') sDeg = toInt(v_, 3);
                  else if (k_ === '40') sKnots.push(toFloat(v_));
                  else if (k_ === '10') sCtrl.push([toFloat(v_), 0, elev]);
                  else if (k_ === '20' && sCtrl.length) sCtrl[sCtrl.length - 1][1] = toFloat(v_);
                }
                if (sCtrl.length) loopPts.push(...evalBSpline(sDeg, sKnots, sCtrl, 18));
              }
            }
          }
          if (loopPts.length >= 3) loops.push(loopPts);
          while (ti < tn && tags[ti][0] !== '92' && tags[ti][0] !== '75') ti++;
        }
      }
      ent.solid = solidFill === 1;
      ent.loops = loops;
      if (hasExt) ent.ext = [extX, extY, extZ];
      return [ent, idx];
    }

    if (etype === 'OLE2FRAME') {
      const hexChunks: string[] = [];
      let x0 = 0, y0 = 0, z0 = 0, x1 = 0, y1 = 0, z1 = 0, hasBox = false;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') { x0 = toFloat(v); hasBox = true; }
        else if (c === '20') y0 = toFloat(v);
        else if (c === '30') z0 = toFloat(v);
        else if (c === '11') { x1 = toFloat(v); hasBox = true; }
        else if (c === '21') y1 = toFloat(v);
        else if (c === '31') z1 = toFloat(v);
        else if (c === '310' && v) hexChunks.push(v);
      }
      ent.hex = hexChunks.join('');
      if (hasBox) ent.box = [[x0, y0, z0], [x1, y1, z1]];
      return [ent, idx];
    }

    if (etype === 'PDFUNDERLAY' || etype === 'IMAGE') {
      let ix = 0, iy = 0, iz = 0, sx = 1, sy = 1;
      while (idx + 1 < n) {
        const c = rawLines[idx].trim();
        if (c === '0') break;
        const v = rawLines[idx + 1].trim();
        idx += 2;
        if (c === '8') ent.layer = v;
        else if (c === '67') ent.ps = toInt(v, 0);
        else if (c === '10') ix = toFloat(v);
        else if (c === '20') iy = toFloat(v);
        else if (c === '30') iz = toFloat(v);
        else if (c === '41') sx = toFloat(v, 1);
        else if (c === '42') sy = toFloat(v, 1);
      }
      ent.ins = [ix, iy, iz];
      ent.sx = sx;
      ent.sy = sy;
      return [ent, idx];
    }

    while (idx + 1 < n && rawLines[idx].trim() !== '0') idx += 2;
    return [ent, idx];
  };

  // ---- Pass 1: Section Scan ----
  let i = 0;
  let section = '';
  let inLayerTable = false;

  while (i + 1 < n) {
    const code = rawLines[i].trim();
    const val = rawLines[i + 1].trim();
    i += 2;

    if (code === '0' && val === 'SECTION') {
      if (i + 1 < n && rawLines[i].trim() === '2') {
        section = rawLines[i + 1].trim();
        i += 2;
      } else {
        section = '';
      }
      inLayerTable = false;
      continue;
    }
    if (code === '0' && val === 'ENDSEC') {
      section = '';
      inLayerTable = false;
      continue;
    }
    if (code === '0' && val === 'EOF') break;

    if (section === 'HEADER') {
      if (code === '9' && val === '$ACADVER' && i + 1 < n && rawLines[i].trim() === '1') {
        dxfVersion = rawLines[i + 1].trim();
        i += 2;
      }
    } else if (section === 'TABLES') {
      if (code === '0' && val === 'TABLE' && i + 1 < n && rawLines[i].trim() === '2') {
        const tname = rawLines[i + 1].trim();
        i += 2;
        inLayerTable = tname === 'LAYER';
      } else if (code === '0' && val === 'ENDTAB') {
        inLayerTable = false;
      } else if (inLayerTable && code === '0' && val === 'LAYER') {
        let lname = '', lcolor = 7, ltc: number | null = null, lflags = 0, ltype = 'Continuous';
        while (i + 1 < n && rawLines[i].trim() !== '0') {
          const lc = rawLines[i].trim();
          const lv = rawLines[i + 1].trim();
          i += 2;
          if (lc === '2') lname = lv;
          else if (lc === '62') lcolor = toInt(lv, 7);
          else if (lc === '420') ltc = toInt(lv, 0);
          else if (lc === '70') lflags = toInt(lv, 0);
          else if (lc === '6') ltype = lv;
        }
        if (lname) {
          layers[lname] = {
            name: lname,
            color: ltc !== null ? rgbIntToHex(ltc) : aciHex(lcolor),
            is_on: lcolor >= 0 && !(lflags & 1),
            is_locked: Boolean(lflags & 4),
            linetype: ltype
          };
        }
      }
    } else if (section === 'BLOCKS') {
      if (code === '0' && val === 'BLOCK') {
        let bname = '', bx = 0, by = 0, bz = 0;
        while (i + 1 < n && rawLines[i].trim() !== '0') {
          const bc = rawLines[i].trim();
          const bv = rawLines[i + 1].trim();
          i += 2;
          if (bc === '2') bname = bv;
          else if (bc === '10') bx = toFloat(bv);
          else if (bc === '20') by = toFloat(bv);
          else if (bc === '30') bz = toFloat(bv);
        }
        const upper = bname.toUpperCase();
        const skipBlk = upper.startsWith('*MODEL_SPACE') || upper.startsWith('*PAPER_SPACE');
        const bEnts: RawEntity[] = [];
        while (i + 1 < n) {
          if (rawLines[i].trim() !== '0') { i += 2; continue; }
          const subT = rawLines[i + 1].trim();
          i += 2;
          if (subT === 'ENDBLK') {
            while (i + 1 < n && rawLines[i].trim() !== '0') i += 2;
            break;
          }
          if (skipBlk) {
            while (i + 1 < n && rawLines[i].trim() !== '0') i += 2;
          } else {
            const [ent, nextI] = parseEntity(subT, i);
            i = nextI;
            bEnts.push(ent);
          }
        }
        if (bname && !skipBlk) {
          blocks.set(bname, { base: [bx, by, bz], entities: bEnts });
        }
      }
    } else if (section === 'ENTITIES') {
      if (code === '0') {
        const [ent, nextI] = parseEntity(val, i);
        i = nextI;
        if (ent.ps === 0) mspEntities.push(ent);
      }
    }
  }

  // ---- Pass 2: Flatten world-space entities ----
  const linesOut: CadEntity[] = [];
  const circlesOut: CadEntity[] = [];
  const arcsOut: CadEntity[] = [];
  const polylinesOut: CadEntity[] = [];
  const facesOut: CadEntity[] = [];
  const textsOut: CadEntity[] = [];
  const hatchesOut: CadEntity[] = [];
  const oleOut: CadEntity[] = [];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let entityCounter = 0;

  const upd = (x: number, y: number, z: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  };

  const resolveColor = (
    ent: RawEntity,
    parentColor: string | null,
    parentIsByLayer: boolean,
    effLayer: string
  ): { color: string; isByLayer: boolean } => {
    if (ent.tc !== null) return { color: rgbIntToHex(ent.tc), isByLayer: false };
    if (ent.color === 0) {
      return {
        color: parentColor || layers[effLayer]?.color || '#ffffff',
        isByLayer: parentColor ? parentIsByLayer : true
      };
    }
    if (ent.color !== 256) return { color: aciHex(ent.color), isByLayer: false };
    return { color: layers[effLayer]?.color || '#ffffff', isByLayer: true };
  };

  const emitOle = (ent: RawEntity, m: Mat34 | null, effLayer: string) => {
    const hexStr: string = ent.hex || '';
    if (!hexStr) return;
    const bdata = hexStringToBytes(hexStr);
    if (bdata.length < 16) return;
    const parsed = parseOle2FrameBinary(bdata);
    let corners = parsed.corners;
    if (!corners.length && ent.box) corners = [ent.box[0], ent.box[1]];
    if (!corners.length || !parsed.dataUrl) return;

    const tc = corners.map((p) => xformPt(p[0], p[1], p[2], m));
    const xs = tc.map((p) => p[0]);
    const ys = tc.map((p) => p[1]);
    const ominX = Math.min(...xs), omaxX = Math.max(...xs);
    const ominY = Math.min(...ys), omaxY = Math.max(...ys);
    const oz = tc[0][2];
    if (omaxX - ominX <= 0 || omaxY - ominY <= 0) return;

    upd(ominX, ominY, oz);
    upd(omaxX, omaxY, oz);
    entityCounter++;
    oleOut.push({
      id: `ole_${entityCounter}`,
      type: 'OLE_IMAGE',
      layer: effLayer,
      color: '#ffffff',
      min: [ominX, ominY, oz],
      max: [omaxX, omaxY, oz],
      data_url: parsed.dataUrl
    });
  };

  const emitEntity = (
    ent: RawEntity,
    m: Mat34 | null,
    parentLayer: string | null,
    parentColor: string | null,
    parentIsByLayer: boolean,
    depth: number
  ) => {
    if (depth > 12) return;
    const etype = ent.t;
    const rawLayer = ent.layer || '0';
    const effLayer = parentLayer && rawLayer === '0' ? parentLayer : rawLayer;
    if (!layers[effLayer]) {
      layers[effLayer] = { name: effLayer, color: '#ffffff', is_on: true, is_locked: false, linetype: 'Continuous' };
    }
    const { color, isByLayer } = resolveColor(ent, parentColor, parentIsByLayer, effLayer);
    const prevCounts = [
      linesOut.length,
      circlesOut.length,
      arcsOut.length,
      polylinesOut.length,
      facesOut.length,
      textsOut.length,
      hatchesOut.length
    ];

    let em = m;
    if (ent.ext && !['INSERT', 'DIMENSION', 'LINE', 'SPLINE', 'LEADER'].includes(etype)) {
      const om = ocsToWcsMatrix(ent.ext[0], ent.ext[1], ent.ext[2]);
      if (om) em = m ? matMul(m, om) : om;
    }

    entityCounter++;
    const eid = `e_${entityCounter}`;

    if (etype === 'LINE') {
      const p1 = xformPt(ent.s[0], ent.s[1], ent.s[2], m);
      const p2 = xformPt(ent.e[0], ent.e[1], ent.e[2], m);
      upd(p1[0], p1[1], p1[2]);
      upd(p2[0], p2[1], p2[2]);
      linesOut.push({ id: eid, type: 'LINE', layer: effLayer, color, start: p1, end: p2 });
    } else if (etype === 'CIRCLE') {
      const r: number = ent.r;
      if (r <= 0) return;
      const u = isUniformXYMatrix(em);
      if (u.ok) {
        const tc = xformPt(ent.c[0], ent.c[1], ent.c[2], em);
        const tr = round4(r * u.scale);
        upd(tc[0] - tr, tc[1] - tr, tc[2]);
        upd(tc[0] + tr, tc[1] + tr, tc[2]);
        circlesOut.push({ id: eid, type: 'CIRCLE', layer: effLayer, color, center: tc, radius: tr });
      } else {
        const pts: Vec3[] = [];
        const segs = 32;
        const step = (Math.PI * 2) / segs;
        for (let k = 0; k <= segs; k++) {
          const th = k * step;
          const tp = xformPt(ent.c[0] + r * Math.cos(th), ent.c[1] + r * Math.sin(th), ent.c[2], em);
          upd(tp[0], tp[1], tp[2]);
          pts.push(tp);
        }
        polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: true, points: pts });
      }
    } else if (etype === 'ARC') {
      const r: number = ent.r;
      if (r <= 0) return;
      const sa: number = ent.sa, ea: number = ent.ea;
      const u = isUniformXYMatrix(em);
      if (u.ok) {
        const tc = xformPt(ent.c[0], ent.c[1], ent.c[2], em);
        const tr = round4(r * u.scale);
        const startDeg = sa + u.rotDeg;
        const endDeg = ea + u.rotDeg;
        updateArcBounds(tc[0], tc[1], tc[2], tr, startDeg, endDeg, upd);
        arcsOut.push({
          id: eid,
          type: 'ARC',
          layer: effLayer,
          color,
          center: tc,
          radius: tr,
          start_angle: startDeg,
          end_angle: endDeg
        });
      } else {
        const sRad = (sa * Math.PI) / 180;
        const eRad = (ea * Math.PI) / 180;
        let sw = eRad - sRad;
        if (sw <= 0) sw += Math.PI * 2;
        const segs = Math.max(8, Math.min(28, Math.ceil(sw / (Math.PI / 14))));
        const pts: Vec3[] = [];
        for (let k = 0; k <= segs; k++) {
          const th = sRad + sw * (k / segs);
          const tp = xformPt(ent.c[0] + r * Math.cos(th), ent.c[1] + r * Math.sin(th), ent.c[2], em);
          upd(tp[0], tp[1], tp[2]);
          pts.push(tp);
        }
        polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
      }
    } else if (etype === 'LWPOLYLINE') {
      const verts: [number, number, number][] = ent.verts;
      if (!verts || verts.length < 2) return;
      const elev: number = ent.elev;
      const isClosed: boolean = ent.closed;
      const rawPts: Vec3[] = [];
      if (ent.hasBulge) {
        rawPts.push([verts[0][0], verts[0][1], elev]);
        for (let k = 0; k < verts.length - 1; k++) {
          const v1 = verts[k], v2 = verts[k + 1];
          if (Math.abs(v1[2]) > 1e-6) rawPts.push(...tessellateBulge(v1[0], v1[1], v2[0], v2[1], v1[2], elev));
          else rawPts.push([v2[0], v2[1], elev]);
        }
        if (isClosed) {
          const v1 = verts[verts.length - 1], v2 = verts[0];
          if (Math.abs(v1[2]) > 1e-6) rawPts.push(...tessellateBulge(v1[0], v1[1], v2[0], v2[1], v1[2], elev));
          else if (Math.abs(v1[0] - v2[0]) > 1e-7 || Math.abs(v1[1] - v2[1]) > 1e-7) rawPts.push([v2[0], v2[1], elev]);
        }
      } else {
        for (const v of verts) rawPts.push([v[0], v[1], elev]);
        if (isClosed) {
          const v1 = verts[verts.length - 1], v2 = verts[0];
          if (Math.abs(v1[0] - v2[0]) > 1e-7 || Math.abs(v1[1] - v2[1]) > 1e-7) rawPts.push([v2[0], v2[1], elev]);
        }
      }
      const pts: Vec3[] = [];
      for (const p of rawPts) {
        const tp = xformPt(p[0], p[1], p[2], em);
        upd(tp[0], tp[1], tp[2]);
        pts.push(tp);
      }
      polylinesOut.push({ id: eid, type: 'LWPOLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'POLYLINE') {
      const verts3: [number, number, number, number][] = ent.verts3 || [];
      const pfaces: [number, number, number, number][] = ent.pfaces || [];
      if (pfaces.length && verts3.length) {
        const nv = verts3.length;
        for (const [f1, f2, f3, f4] of pfaces) {
          if (f1 >= 1 && f1 <= nv && f2 >= 1 && f2 <= nv && f3 >= 1 && f3 <= nv) {
            const p0 = xformPt(verts3[f1 - 1][0], verts3[f1 - 1][1], verts3[f1 - 1][2], m);
            const p1 = xformPt(verts3[f2 - 1][0], verts3[f2 - 1][1], verts3[f2 - 1][2], m);
            const p2 = xformPt(verts3[f3 - 1][0], verts3[f3 - 1][1], verts3[f3 - 1][2], m);
            const p3 = f4 >= 1 && f4 <= nv ? xformPt(verts3[f4 - 1][0], verts3[f4 - 1][1], verts3[f4 - 1][2], m) : p2;
            upd(p0[0], p0[1], p0[2]);
            upd(p1[0], p1[1], p1[2]);
            upd(p2[0], p2[1], p2[2]);
            upd(p3[0], p3[1], p3[2]);
            entityCounter++;
            facesOut.push({ id: `e_${entityCounter}`, type: '3DFACE', layer: effLayer, color, vertices: [p0, p1, p2, p3] });
          }
        }
        return;
      }
      if (verts3.length < 2) return;
      const isClosed: boolean = ent.closed;
      const is3d = Boolean(ent.flags & 8);
      const pm = is3d ? m : em;
      const rawPts: Vec3[] = [[verts3[0][0], verts3[0][1], verts3[0][2]]];
      for (let k = 0; k < verts3.length - 1; k++) {
        const v1 = verts3[k], v2 = verts3[k + 1];
        if (!is3d && Math.abs(v1[3]) > 1e-6) rawPts.push(...tessellateBulge(v1[0], v1[1], v2[0], v2[1], v1[3], v1[2]));
        else rawPts.push([v2[0], v2[1], v2[2]]);
      }
      if (isClosed) {
        const v1 = verts3[verts3.length - 1], v2 = verts3[0];
        if (!is3d && Math.abs(v1[3]) > 1e-6) rawPts.push(...tessellateBulge(v1[0], v1[1], v2[0], v2[1], v1[3], v1[2]));
        else if (Math.abs(v1[0] - v2[0]) > 1e-7 || Math.abs(v1[1] - v2[1]) > 1e-7 || Math.abs(v1[2] - v2[2]) > 1e-7) {
          rawPts.push([v2[0], v2[1], v2[2]]);
        }
      }
      const pts: Vec3[] = [];
      for (const p of rawPts) {
        const tp = xformPt(p[0], p[1], p[2], pm);
        upd(tp[0], tp[1], tp[2]);
        pts.push(tp);
      }
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'SPLINE') {
      const ctrl: Vec3[] = ent.ctrl || [];
      const knots: number[] = ent.knots || [];
      const fit: Vec3[] = ent.fit || [];
      let rawPts: Vec3[];
      if (ctrl.length && knots.length >= ctrl.length + ent.degree + 1) {
        const samples = Math.max(16, Math.min(48, ctrl.length * 4));
        rawPts = evalBSpline(ent.degree, knots, ctrl, samples, ent.weights);
      } else if (fit.length) {
        rawPts = fit;
      } else {
        rawPts = ctrl;
      }
      if (rawPts.length < 2) return;
      if (ent.closed && rawPts[0] !== rawPts[rawPts.length - 1]) {
        rawPts = [...rawPts, rawPts[0]];
      }
      const pts: Vec3[] = [];
      for (const p of rawPts) {
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        pts.push(tp);
      }
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: Boolean(ent.closed), points: pts });
    } else if (etype === 'ELLIPSE') {
      const [cx, cy, cz]: Vec3 = ent.c;
      const [mx, my, mz]: Vec3 = ent.m;
      const ratio: number = ent.ratio;
      const sp: number = ent.sp, ep: number = ent.ep;
      let pr = ep - sp;
      if (pr <= 0) pr += Math.PI * 2;
      const steps = 36;
      const pts: Vec3[] = [];
      for (let k = 0; k <= steps; k++) {
        const th = sp + (k / steps) * pr;
        const ct = Math.cos(th), st = Math.sin(th);
        const vx = ct * mx - st * my * ratio;
        const vy = ct * my + st * mx * ratio;
        const vz = ct * mz;
        const tp = xformPt(cx + vx, cy + vy, cz + vz, m);
        upd(tp[0], tp[1], tp[2]);
        pts.push(tp);
      }
      polylinesOut.push({
        id: eid,
        type: 'POLYLINE',
        layer: effLayer,
        color,
        is_closed: Math.abs(pr - Math.PI * 2) < 1e-3,
        points: pts
      });
    } else if (etype === '3DFACE' || etype === 'SOLID' || etype === 'TRACE') {
      const fm = etype === '3DFACE' ? m : em;
      const tVs: Vec3[] = (ent.v as Vec3[]).map((v_) => {
        const tp = xformPt(v_[0], v_[1], v_[2], fm);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      facesOut.push({ id: eid, type: '3DFACE', layer: effLayer, color, vertices: tVs });
    } else if (etype === 'TEXT' || etype === 'MTEXT' || etype === 'ATTRIB') {
      const cleaned = cleanCadText(ent.text || '');
      if (!cleaned) return;
      const tp = xformPt(ent.ins[0], ent.ins[1], ent.ins[2], em);
      upd(tp[0], tp[1], tp[2]);
      let h: number = ent.h;
      let rot: number = ent.rot;
      if (em) {
        const scY = Math.hypot(em[1], em[5]);
        if (scY > 1e-6) h *= scY;
        rot += (Math.atan2(em[4], em[0]) * 180) / Math.PI;
      }
      textsOut.push({
        id: eid,
        type: etype === 'ATTRIB' ? 'TEXT' : etype,
        layer: effLayer,
        color,
        insert: tp,
        height: round4(Math.max(h, 0.1)),
        rotation: round4(rot),
        align: ent.align,
        width_factor: ent.wf,
        box_width: round4(ent.bw),
        text: cleaned
      });
    } else if (etype === 'LEADER') {
      const lpts: Vec3[] = ent.pts || [];
      if (lpts.length < 2) return;
      const pts: Vec3[] = lpts.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
    } else if (etype === 'MULTILEADER' || etype === 'MLEADER') {
      for (const lpts of (ent.llines as Vec3[][]) || []) {
        const pts: Vec3[] = lpts.map((p) => {
          const tp = xformPt(p[0], p[1], p[2], m);
          upd(tp[0], tp[1], tp[2]);
          return tp;
        });
        if (pts.length >= 2) {
          entityCounter++;
          polylinesOut.push({ id: `e_${entityCounter}`, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
        }
      }
      const mtxt = cleanCadText(ent.mtext || '');
      if (mtxt) {
        const tp = xformPt(ent.tpos[0], ent.tpos[1], ent.tpos[2], m);
        upd(tp[0], tp[1], tp[2]);
        entityCounter++;
        textsOut.push({
          id: `e_${entityCounter}`,
          type: 'MTEXT',
          layer: effLayer,
          color,
          insert: tp,
          height: round4(Math.max(ent.th, 0.1)),
          rotation: 0,
          align: 1,
          width_factor: 1,
          box_width: 0,
          text: mtxt
        });
      }
    } else if (etype === 'HATCH') {
      const loops: Vec3[][] = ent.loops || [];
      if (!loops.length) return;
      const tPaths: Vec3[][] = [];
      for (const lp of loops) {
        const pts: Vec3[] = lp.map((p) => {
          const tp = xformPt(p[0], p[1], p[2], em);
          upd(tp[0], tp[1], tp[2]);
          return tp;
        });
        if (pts.length >= 3) {
          tPaths.push(pts);
          if (!ent.solid) {
            const first = pts[0], last = pts[pts.length - 1];
            const closedPts =
              first[0] !== last[0] || first[1] !== last[1] || first[2] !== last[2] ? [...pts, first] : pts;
            entityCounter++;
            polylinesOut.push({ id: `e_${entityCounter}`, type: 'POLYLINE', layer: effLayer, color, is_closed: true, points: closedPts });
          }
        }
      }
      if (tPaths.length && ent.solid) {
        hatchesOut.push({ id: eid, type: 'HATCH', layer: effLayer, color, paths: tPaths });
      }
    } else if (etype === 'DIMENSION') {
      const blk = blocks.get(ent.block || '');
      if (blk) {
        const [bx, by, bz] = blk.base;
        let dm = m;
        if (Math.abs(bx) > 1e-7 || Math.abs(by) > 1e-7 || Math.abs(bz) > 1e-7) {
          const tmat: Mat34 = [1, 0, 0, -bx, 0, 1, 0, -by, 0, 0, 1, -bz];
          dm = m ? matMul(m, tmat) : tmat;
        }
        for (const be of blk.entities) emitEntity(be, dm, effLayer, color, isByLayer, depth + 1);
      }
    } else if (etype === 'INSERT') {
      for (const at of (ent.attribs as RawEntity[]) || []) {
        emitEntity(at, m, effLayer, color, isByLayer, depth + 1);
      }
      const blk = blocks.get(ent.block || '');
      if (!blk || !blk.entities.length) return;
      const [bx, by, bz] = blk.base;
      const [ix, iy, iz]: Vec3 = ent.ins;
      const [sx, sy, sz]: Vec3 = ent.scale;
      const rot: number = ent.rot;
      const cols: number = ent.cols, rows: number = ent.rows;
      const colSp: number = ent.colSp, rowSp: number = ent.rowSp;
      const rad = (rot * Math.PI) / 180;
      const cr = Math.cos(rad), sr = Math.sin(rad);
      for (let ri = 0; ri < rows; ri++) {
        for (let ci = 0; ci < cols; ci++) {
          let px = ix, py = iy;
          if (cols > 1 || rows > 1) {
            const lx = ci * colSp;
            const ly = ri * rowSp;
            px = ix + lx * cr - ly * sr;
            py = iy + lx * sr + ly * cr;
          }
          const localM = insertMatrix(px, py, iz, sx, sy, sz, rot, bx, by, bz, ent.ext);
          const worldM = m ? matMul(m, localM) : localM;
          for (const be of blk.entities) emitEntity(be, worldM, effLayer, color, isByLayer, depth + 1);
        }
      }
    } else if (etype === 'OLE2FRAME') {
      emitOle(ent, m, effLayer);
    } else if (etype === 'PDFUNDERLAY' || etype === 'IMAGE') {
      const [ix, iy, iz]: Vec3 = ent.ins;
      const w = etype === 'PDFUNDERLAY' ? ent.sx * 8.27 : ent.sx * 10;
      const h = etype === 'PDFUNDERLAY' ? ent.sy * 11.69 : ent.sy * 10;
      const rectRaw: Vec3[] = [
        [ix, iy, iz],
        [ix + w, iy, iz],
        [ix + w, iy + h, iz],
        [ix, iy + h, iz],
        [ix, iy, iz]
      ];
      const pts = rectRaw.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'LWPOLYLINE', layer: effLayer, color: '#64748b', is_closed: true, points: pts });
    }

    if (etype !== 'INSERT' && etype !== 'DIMENSION') {
      const lists = [linesOut, circlesOut, arcsOut, polylinesOut, facesOut, textsOut, hatchesOut];
      for (let li = 0; li < lists.length; li++) {
        const arr = lists[li];
        for (let k = prevCounts[li]; k < arr.length; k++) {
          arr[k].color_bylayer = isByLayer;
          arr[k].linetype = 'ByLayer';
        }
      }
    }
  };

  for (const ent of mspEntities) {
    emitEntity(ent, null, null, null, true, 0);
  }

  if (!Number.isFinite(minX)) {
    minX = -50; minY = -50; minZ = 0;
    maxX = 50; maxY = 50; maxZ = 0;
  }

  return {
    filename,
    format,
    category: 'autocad',
    dxf_version: dxfVersion,
    layers,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      size: [maxX - minX, maxY - minY, maxZ - minZ]
    },
    statistics: {
      line_count: linesOut.length,
      circle_count: circlesOut.length,
      arc_count: arcsOut.length,
      polyline_count: polylinesOut.length,
      face3d_count: facesOut.length,
      text_count: textsOut.length,
      hatch_count: hatchesOut.length,
      layer_count: Object.keys(layers).length
    },
    entities: {
      lines: linesOut,
      circles: circlesOut,
      arcs: arcsOut,
      polylines: polylinesOut,
      faces_3d: facesOut,
      texts: textsOut,
      hatches: hatchesOut,
      ole_images: oleOut
    }
  };
}
