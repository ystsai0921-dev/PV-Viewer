import type { DwgDatabase, DwgEntity } from '@mlightcad/libredwg-web';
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
import { parseDxfClientSide } from './clientDxfParser';

const RAD_TO_DEG = 180 / Math.PI;

export function isDwgBinaryHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false;
  // Standard DWG magic bytes: "AC10xx" (e.g. AC1015, AC1018, AC1021, AC1024, AC1027, AC1032) or older AC1.x/MC0.0
  const head = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  return head === 'AC10' || head === 'AC1.' || head === 'AC2.' || head === 'MC0.';
}

function pt3(p: { x?: number; y?: number; z?: number } | undefined, defaultZ = 0): Vec3 {
  if (!p) return [0, 0, defaultZ];
  return [
    Number.isFinite(p.x) ? p.x! : 0,
    Number.isFinite(p.y) ? p.y! : 0,
    Number.isFinite(p.z) ? p.z! : defaultZ
  ];
}

function hasNonDefaultExtrusion(ext?: { x?: number; y?: number; z?: number }): Vec3 | null {
  if (!ext) return null;
  const x = ext.x ?? 0;
  const y = ext.y ?? 0;
  const z = ext.z ?? 1;
  if (Math.abs(x) < 1e-7 && Math.abs(y) < 1e-7 && z > 0.999999) return null;
  return [x, y, z];
}

export function convertDwgDatabaseToCadModel(
  db: DwgDatabase,
  filename: string,
  format: SupportedCadFormat = 'dwg'
): CadModelData {
  const layers: Record<string, CadLayer> = {};

  for (const l of db.tables?.LAYER?.entries || []) {
    if (!l?.name) continue;
    const hexColor =
      l.colorIndex && l.colorIndex >= 1 && l.colorIndex <= 255
        ? aciHex(l.colorIndex)
        : l.color !== undefined
          ? rgbIntToHex(l.color)
          : '#ffffff';
    layers[l.name] = {
      name: l.name,
      color: hexColor,
      is_on: !l.off && !l.frozen,
      is_locked: Boolean(l.locked),
      linetype: l.lineType || 'Continuous'
    };
  }

  const blocksByName = new Map<string, { base: Vec3; entities: DwgEntity[] }>();
  const blocksByHandle = new Map<string, { base: Vec3; entities: DwgEntity[] }>();

  for (const br of db.tables?.BLOCK_RECORD?.entries || []) {
    if (!br?.name) continue;
    const upper = br.name.toUpperCase();
    if (upper.startsWith('*MODEL_SPACE') || upper.startsWith('*PAPER_SPACE')) continue;
    const rec = {
      base: pt3(br.basePoint, 0),
      entities: br.entities || []
    };
    blocksByName.set(br.name, rec);
    if (br.handle) blocksByHandle.set(br.handle, rec);
  }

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

  // Pre-estimate expanded leaf entity count in O(unique blocks) to guard against
  // mega architectural/MEP DWGs with deeply nested INSERT explosions (e.g. >20M leaf entities)
  const MEGA_THRESHOLD = 160_000;
  const MAX_TOTAL_ENTITIES = 180_000;
  const MAX_TEXTS = 18_000;
  const MAX_HATCHES = 4_000;
  const blockLeafMemo = new Map<string, number>();

  const estimateBlockLeafCount = (name: string, depth: number, visiting: Set<string>): number => {
    if (!name || depth > 8 || visiting.has(name)) return 0;
    const key = `${name}#${depth}`;
    const cached = blockLeafMemo.get(key);
    if (cached !== undefined) return cached;
    const blk = blocksByName.get(name);
    if (!blk || !blk.entities.length) {
      blockLeafMemo.set(key, 0);
      return 0;
    }
    visiting.add(name);
    let total = 0;
    for (const e of blk.entities) {
      if (!e || e.isVisible === false || e.isInPaperSpace) continue;
      if (e.type === 'INSERT') {
        const ins = e as any;
        const mult = Math.max(1, ins.columnCount || 1) * Math.max(1, ins.rowCount || 1);
        total += mult * estimateBlockLeafCount(ins.name || '', depth + 1, visiting);
      } else {
        total += 1;
      }
      if (total > 50_000_000) break;
    }
    visiting.delete(name);
    blockLeafMemo.set(key, total);
    return total;
  };

  let estimatedTotal = 0;
  const visitStack = new Set<string>();
  for (const ent of db.entities || []) {
    if (!ent || ent.isVisible === false || ent.isInPaperSpace) continue;
    if (ent.type === 'INSERT') {
      const ins = ent as any;
      const mult = Math.max(1, ins.columnCount || 1) * Math.max(1, ins.rowCount || 1);
      estimatedTotal += mult * estimateBlockLeafCount(ins.name || '', 1, visitStack);
    } else {
      estimatedTotal += 1;
    }
    if (estimatedTotal > 50_000_000) break;
  }

  const isMegaFile = estimatedTotal > MEGA_THRESHOLD;
  const maxDepth = isMegaFile ? 6 : 12;
  // Deterministic stride for nested entities (depth >= 1) in mega-files so every
  // region and repeated XREF/block stays evenly represented without OOM
  const nestedStride = isMegaFile
    ? Math.max(1, Math.ceil(estimatedTotal / (MAX_TOTAL_ENTITIES * 0.85)))
    : 1;
  const nestedTextStride = isMegaFile ? Math.max(1, Math.floor(nestedStride / 4)) : 1;
  let nestedLeafVisits = 0;
  let nestedTextVisits = 0;
  const totalEmitted = () =>
    linesOut.length +
    circlesOut.length +
    arcsOut.length +
    polylinesOut.length +
    facesOut.length +
    textsOut.length +
    hatchesOut.length;

  const upd = (x: number, y: number, z: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  };

  const resolveColor = (
    ent: any,
    parentColor: string | null,
    parentIsByLayer: boolean,
    effLayer: string
  ): { color: string; isByLayer: boolean } => {
    if (typeof ent.color === 'number' && Number.isFinite(ent.color)) {
      return { color: rgbIntToHex(ent.color), isByLayer: false };
    }
    const ci = ent.colorIndex;
    if (ci === 0) {
      return {
        color: parentColor || layers[effLayer]?.color || '#ffffff',
        isByLayer: parentColor ? parentIsByLayer : true
      };
    }
    if (typeof ci === 'number' && ci > 0 && ci < 256) {
      return { color: aciHex(ci), isByLayer: false };
    }
    return { color: layers[effLayer]?.color || '#ffffff', isByLayer: true };
  };

  const resolveLinetype = (ent: any, parentLinetype: string | null): string => {
    const raw = typeof ent.lineType === 'string' ? ent.lineType.trim() : '';
    if (!raw || raw.toUpperCase() === 'BYLAYER') return 'ByLayer';
    if (raw.toUpperCase() === 'BYBLOCK') return parentLinetype || 'ByLayer';
    return raw;
  };

  const emitOle2Frame = (ent: any, m: Mat34 | null, effLayer: string) => {
    const hexStr: string = ent.binaryData || '';
    if (!hexStr) return;
    const bdata = hexStringToBytes(hexStr);
    if (bdata.length < 16) return;
    const parsed = parseOle2FrameBinary(bdata);
    let corners = parsed.corners;
    if (!corners.length && ent.leftUpPoint && ent.rightDownPoint) {
      corners = [pt3(ent.leftUpPoint), pt3(ent.rightDownPoint)];
    }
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

  const emitTextLike = (
    rawText: string,
    ins: Vec3,
    height: number,
    rotDeg: number,
    align: number,
    widthFactor: number,
    boxWidth: number,
    kind: 'TEXT' | 'MTEXT',
    em: Mat34 | null,
    effLayer: string,
    color: string
  ) => {
    const cleaned = cleanCadText(rawText);
    if (!cleaned) return;
    const tp = xformPt(ins[0], ins[1], ins[2], em);
    upd(tp[0], tp[1], tp[2]);
    let h = Number.isFinite(height) && height > 0 ? height : 2.5;
    let rot = Number.isFinite(rotDeg) ? rotDeg : 0;
    if (em) {
      const scY = Math.hypot(em[1], em[5]);
      if (scY > 1e-6) h *= scY;
      rot += Math.atan2(em[4], em[0]) * RAD_TO_DEG;
    }
    entityCounter++;
    textsOut.push({
      id: `e_${entityCounter}`,
      type: kind,
      layer: effLayer,
      color,
      insert: tp,
      height: round4(Math.max(h, 0.1)),
      rotation: round4(rot),
      align,
      width_factor: widthFactor > 0 ? widthFactor : 1,
      box_width: round4(Math.max(boxWidth, 0)),
      text: cleaned
    });
  };

  const emitEntity = (
    ent: any,
    m: Mat34 | null,
    parentLayer: string | null,
    parentColor: string | null,
    parentIsByLayer: boolean,
    parentLinetype: string | null,
    depth: number
  ) => {
    if (!ent || depth > maxDepth) return;
    if (ent.isVisible === false) return;
    if (ent.isInPaperSpace) return;

    const etype: string = ent.type;
    const rawLayer: string = ent.layer || '0';
    const effLayer = parentLayer && rawLayer === '0' ? parentLayer : rawLayer;
    if (!layers[effLayer]) {
      layers[effLayer] = {
        name: effLayer,
        color: '#ffffff',
        is_on: true,
        is_locked: false,
        linetype: 'Continuous'
      };
    }

    if (isMegaFile) {
      const isContainer = etype === 'INSERT' || etype === 'DIMENSION' || etype === 'ACAD_TABLE';
      if (!isContainer) {
        if (totalEmitted() >= MAX_TOTAL_ENTITIES) return;
        if (depth >= 1 && !layers[effLayer].is_on) return;
        if (etype === 'HATCH' && (depth >= 2 || hatchesOut.length >= MAX_HATCHES)) return;
        if (etype === 'TEXT' || etype === 'MTEXT' || etype === 'ATTRIB') {
          if (textsOut.length >= MAX_TEXTS) return;
          if (depth >= 1 && nestedTextStride > 1 && nestedTextVisits++ % nestedTextStride !== 0) {
            return;
          }
        } else if (depth >= 1 && nestedStride > 1 && nestedLeafVisits++ % nestedStride !== 0) {
          return;
        }
      } else if (totalEmitted() >= MAX_TOTAL_ENTITIES) {
        return;
      }
    }
    const { color, isByLayer } = resolveColor(ent, parentColor, parentIsByLayer, effLayer);
    const effLinetype = resolveLinetype(ent, parentLinetype);

    const prevCounts = [
      linesOut.length,
      circlesOut.length,
      arcsOut.length,
      polylinesOut.length,
      facesOut.length,
      textsOut.length,
      hatchesOut.length
    ];

    // Compose OCS -> WCS transform when entity defines a non-default extrusion vector
    let em = m;
    const ext = hasNonDefaultExtrusion(ent.extrusionDirection);
    if (
      ext &&
      etype !== 'INSERT' &&
      etype !== 'DIMENSION' &&
      etype !== 'LINE' &&
      etype !== 'SPLINE' &&
      etype !== 'LEADER' &&
      etype !== 'POLYLINE3D' &&
      etype !== '3DFACE' &&
      etype !== 'ELLIPSE' &&
      etype !== 'MTEXT'
    ) {
      const om = ocsToWcsMatrix(ext[0], ext[1], ext[2]);
      if (om) em = m ? matMul(m, om) : om;
    }

    entityCounter++;
    const eid = `e_${entityCounter}`;

    if (etype === 'LINE') {
      const s = pt3(ent.startPoint);
      const e = pt3(ent.endPoint);
      const p1 = xformPt(s[0], s[1], s[2], m);
      const p2 = xformPt(e[0], e[1], e[2], m);
      upd(p1[0], p1[1], p1[2]);
      upd(p2[0], p2[1], p2[2]);
      linesOut.push({ id: eid, type: 'LINE', layer: effLayer, color, start: p1, end: p2 });
    } else if (etype === 'CIRCLE') {
      const r: number = ent.radius;
      if (!Number.isFinite(r) || r <= 0) return;
      const c = pt3(ent.center);
      const u = isUniformXYMatrix(em);
      if (u.ok) {
        const tc = xformPt(c[0], c[1], c[2], em);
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
          const tp = xformPt(c[0] + r * Math.cos(th), c[1] + r * Math.sin(th), c[2], em);
          upd(tp[0], tp[1], tp[2]);
          pts.push(tp);
        }
        polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: true, points: pts });
      }
    } else if (etype === 'ARC') {
      const r: number = ent.radius;
      if (!Number.isFinite(r) || r <= 0) return;
      const c = pt3(ent.center);
      // LibreDWG stores ARC startAngle / endAngle in RADIANS
      const sRad: number = Number.isFinite(ent.startAngle) ? ent.startAngle : 0;
      const eRad: number = Number.isFinite(ent.endAngle) ? ent.endAngle : Math.PI * 2;
      const u = isUniformXYMatrix(em);
      if (u.ok) {
        const tc = xformPt(c[0], c[1], c[2], em);
        const tr = round4(r * u.scale);
        const startDeg = sRad * RAD_TO_DEG + u.rotDeg;
        const endDeg = eRad * RAD_TO_DEG + u.rotDeg;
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
        let sw = eRad - sRad;
        if (sw <= 0) sw += Math.PI * 2;
        const segs = Math.max(8, Math.min(28, Math.ceil(sw / (Math.PI / 14))));
        const pts: Vec3[] = [];
        for (let k = 0; k <= segs; k++) {
          const th = sRad + sw * (k / segs);
          const tp = xformPt(c[0] + r * Math.cos(th), c[1] + r * Math.sin(th), c[2], em);
          upd(tp[0], tp[1], tp[2]);
          pts.push(tp);
        }
        polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
      }
    } else if (etype === 'LWPOLYLINE') {
      const verts: { x: number; y: number; bulge?: number }[] = ent.vertices || [];
      if (verts.length < 2) return;
      const elev: number = Number.isFinite(ent.elevation) ? ent.elevation : 0;
      // In DWG binary LWPOLYLINE.flag, bit 0x200 (512) indicates CLOSED (bit 1 is HAS_EXTRUSION).
      const isClosed = Boolean((ent.flag || 0) & 0x200);
      const rawPts: Vec3[] = [[verts[0].x, verts[0].y, elev]];
      for (let k = 0; k < verts.length - 1; k++) {
        const v1 = verts[k], v2 = verts[k + 1];
        const b = v1.bulge || 0;
        if (Math.abs(b) > 1e-6) rawPts.push(...tessellateBulge(v1.x, v1.y, v2.x, v2.y, b, elev));
        else rawPts.push([v2.x, v2.y, elev]);
      }
      if (isClosed) {
        const v1 = verts[verts.length - 1], v2 = verts[0];
        const b = v1.bulge || 0;
        if (Math.abs(b) > 1e-6) rawPts.push(...tessellateBulge(v1.x, v1.y, v2.x, v2.y, b, elev));
        else if (Math.abs(v1.x - v2.x) > 1e-7 || Math.abs(v1.y - v2.y) > 1e-7) rawPts.push([v2.x, v2.y, elev]);
      }
      const pts = rawPts.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], em);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'LWPOLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'POLYLINE2D') {
      const verts: { x: number; y: number; z?: number; bulge?: number }[] = ent.vertices || [];
      if (verts.length < 2) return;
      const elev: number = Number.isFinite(ent.elevation) ? ent.elevation : 0;
      const isClosed = Boolean((ent.flag || 0) & 1);
      const rawPts: Vec3[] = [[verts[0].x, verts[0].y, verts[0].z ?? elev]];
      for (let k = 0; k < verts.length - 1; k++) {
        const v1 = verts[k], v2 = verts[k + 1];
        const b = v1.bulge || 0;
        const z = v1.z ?? elev;
        if (Math.abs(b) > 1e-6) rawPts.push(...tessellateBulge(v1.x, v1.y, v2.x, v2.y, b, z));
        else rawPts.push([v2.x, v2.y, v2.z ?? elev]);
      }
      if (isClosed) {
        const v1 = verts[verts.length - 1], v2 = verts[0];
        const b = v1.bulge || 0;
        const z = v1.z ?? elev;
        if (Math.abs(b) > 1e-6) rawPts.push(...tessellateBulge(v1.x, v1.y, v2.x, v2.y, b, z));
        else if (Math.abs(v1.x - v2.x) > 1e-7 || Math.abs(v1.y - v2.y) > 1e-7) rawPts.push([v2.x, v2.y, v2.z ?? elev]);
      }
      const pts = rawPts.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], em);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'POLYLINE3D') {
      const verts: { x: number; y: number; z?: number }[] = ent.vertices || [];
      if (verts.length < 2) return;
      const isClosed = Boolean((ent.flag || 0) & 1);
      const pts: Vec3[] = verts.map((v) => {
        const tp = xformPt(v.x, v.y, v.z ?? 0, m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      if (isClosed && pts.length >= 3) {
        const f = pts[0], l = pts[pts.length - 1];
        if (Math.abs(f[0] - l[0]) > 1e-7 || Math.abs(f[1] - l[1]) > 1e-7 || Math.abs(f[2] - l[2]) > 1e-7) {
          pts.push(f);
        }
      }
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'SPLINE') {
      const ctrl: Vec3[] = (ent.controlPoints || []).map((p: any) => pt3(p));
      const knots: number[] = ent.knots || [];
      const fit: Vec3[] = (ent.fitPoints || []).map((p: any) => pt3(p));
      const degree: number = ent.degree || 3;
      let rawPts: Vec3[];
      if (ctrl.length && knots.length >= ctrl.length + degree + 1) {
        const samples = Math.max(16, Math.min(48, ctrl.length * 4));
        rawPts = evalBSpline(degree, knots, ctrl, samples, ent.weights);
      } else if (fit.length) {
        rawPts = fit;
      } else {
        rawPts = ctrl;
      }
      if (rawPts.length < 2) return;
      const isClosed = Boolean((ent.flag || 0) & 1);
      if (isClosed && rawPts[0] !== rawPts[rawPts.length - 1]) {
        rawPts = [...rawPts, rawPts[0]];
      }
      const pts = rawPts.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: isClosed, points: pts });
    } else if (etype === 'ELLIPSE') {
      const [cx, cy, cz] = pt3(ent.center);
      const [mx, my, mz] = pt3(ent.majorAxisEndPoint);
      const ratio: number = Number.isFinite(ent.axisRatio) ? ent.axisRatio : 1;
      const sp: number = Number.isFinite(ent.startAngle) ? ent.startAngle : 0;
      const ep: number = Number.isFinite(ent.endAngle) ? ent.endAngle : Math.PI * 2;
      let pr = ep - sp;
      if (pr <= 0) pr += Math.PI * 2;
      // Compute minor axis via cross(extrusion, major) * ratio for accurate 3D ellipses
      const [ex, ey, ez] = pt3(ent.extrusionDirection, 1);
      const eMag = Math.hypot(ex, ey, ez) || 1;
      const nx = ex / eMag, ny = ey / eMag, nz = ez / eMag;
      const bvx = (ny * mz - nz * my) * ratio;
      const bvy = (nz * mx - nx * mz) * ratio;
      const bvz = (nx * my - ny * mx) * ratio;
      const steps = 36;
      const pts: Vec3[] = [];
      for (let k = 0; k <= steps; k++) {
        const th = sp + (k / steps) * pr;
        const ct = Math.cos(th), st = Math.sin(th);
        const tp = xformPt(cx + ct * mx + st * bvx, cy + ct * my + st * bvy, cz + ct * mz + st * bvz, m);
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
    } else if (etype === '3DFACE') {
      const c1 = pt3(ent.corner1);
      const c2 = pt3(ent.corner2);
      const c3 = pt3(ent.corner3);
      const c4 = ent.corner4 ? pt3(ent.corner4) : c3;
      const tVs = [c1, c2, c3, c4].map((v) => {
        const tp = xformPt(v[0], v[1], v[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      facesOut.push({ id: eid, type: '3DFACE', layer: effLayer, color, vertices: tVs });
    } else if (etype === 'SOLID' || etype === 'TRACE') {
      const c1 = pt3(ent.corner1);
      const c2 = pt3(ent.corner2);
      const c3 = pt3(ent.corner3);
      const c4 = ent.corner4 ? pt3(ent.corner4) : c3;
      // AutoCAD bowtie Z-order (0,1,2,3) -> quad perimeter (0,1,3,2)
      const tVs = [c1, c2, c4, c3].map((v) => {
        const tp = xformPt(v[0], v[1], v[2], em);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      facesOut.push({ id: eid, type: '3DFACE', layer: effLayer, color, vertices: tVs });
    } else if (etype === 'TEXT') {
      const halign: number = ent.halign || 0;
      const valign: number = ent.valign || 0;
      const elev: number = Number.isFinite(ent.elevation) ? ent.elevation : 0;
      const sp = pt3(ent.startPoint, elev);
      const ep = pt3(ent.endPoint, elev);
      const useEnd = (halign !== 0 || valign !== 0) && (ep[0] !== 0 || ep[1] !== 0 || ep[2] !== 0);
      const ins = useEnd ? ep : sp;
      const rotDeg = (ent.rotation || 0) * RAD_TO_DEG;
      emitTextLike(
        ent.text || '',
        ins,
        ent.textHeight || 2.5,
        rotDeg,
        textAlignToAttachment(halign, valign),
        ent.xScale || 1,
        0,
        'TEXT',
        em,
        effLayer,
        color
      );
    } else if (etype === 'ATTRIB') {
      if ((ent.flags || 0) & 1) return; // Invisible attribute
      const tb = ent.text;
      if (!tb?.text) return;
      const halign: number = tb.halign || 0;
      const valign: number = tb.valign || 0;
      const elev: number = Number.isFinite(tb.elevation) ? tb.elevation : 0;
      const sp = pt3(tb.startPoint, elev);
      const ep = pt3(tb.endPoint, elev);
      const useEnd = (halign !== 0 || valign !== 0) && (ep[0] !== 0 || ep[1] !== 0 || ep[2] !== 0);
      const ins = useEnd ? ep : sp;
      let am = m;
      const aext = hasNonDefaultExtrusion(tb.extrusionDirection);
      if (aext) {
        const om = ocsToWcsMatrix(aext[0], aext[1], aext[2]);
        if (om) am = m ? matMul(m, om) : om;
      }
      emitTextLike(
        tb.text,
        ins,
        tb.textHeight || 2.5,
        (tb.rotation || 0) * RAD_TO_DEG,
        textAlignToAttachment(halign, valign),
        tb.xScale || 1,
        0,
        'TEXT',
        am,
        effLayer,
        color
      );
    } else if (etype === 'MTEXT') {
      const ins = pt3(ent.insertionPoint);
      let rotDeg = (ent.rotation || 0) * RAD_TO_DEG;
      if (Math.abs(rotDeg) < 1e-6 && ent.direction) {
        const dx = ent.direction.x ?? 1;
        const dy = ent.direction.y ?? 0;
        if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) {
          rotDeg = Math.atan2(dy, dx) * RAD_TO_DEG;
        }
      }
      emitTextLike(
        ent.text || '',
        ins,
        ent.textHeight || 2.5,
        rotDeg,
        ent.attachmentPoint || 1,
        1,
        ent.rectWidth || 0,
        'MTEXT',
        m,
        effLayer,
        color
      );
    } else if (etype === 'LEADER') {
      const verts: any[] = ent.vertices || [];
      if (verts.length < 2) return;
      const pts = verts.map((v) => {
        const p = pt3(v);
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
    } else if (etype === 'MULTILEADER') {
      for (const sec of ent.leaderSections || []) {
        const landing = sec.lastLeaderLinePointSet && sec.lastLeaderLinePoint ? pt3(sec.lastLeaderLinePoint) : null;
        for (const ll of sec.leaderLines || []) {
          const verts: Vec3[] = (ll.vertices || []).map((v: any) => pt3(v));
          if (landing) verts.push(landing);
          if (verts.length >= 2) {
            const pts = verts.map((p) => {
              const tp = xformPt(p[0], p[1], p[2], m);
              upd(tp[0], tp[1], tp[2]);
              return tp;
            });
            entityCounter++;
            polylinesOut.push({ id: `e_${entityCounter}`, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: pts });
          }
        }
        if (landing && sec.doglegVectorSet && sec.doglegVector && Math.abs(sec.doglegLength || 0) > 1e-6) {
          const dv = pt3(sec.doglegVector);
          const dl = sec.doglegLength;
          const p1 = xformPt(landing[0], landing[1], landing[2], m);
          const p2 = xformPt(landing[0] + dv[0] * dl, landing[1] + dv[1] * dl, landing[2] + dv[2] * dl, m);
          upd(p1[0], p1[1], p1[2]);
          upd(p2[0], p2[1], p2[2]);
          entityCounter++;
          polylinesOut.push({ id: `e_${entityCounter}`, type: 'POLYLINE', layer: effLayer, color, is_closed: false, points: [p1, p2] });
        }
      }
      if (ent.textContent) {
        const anchor = pt3(ent.textAnchor || ent.contentBasePosition);
        const scale = ent.contentScale && ent.contentScale > 0 ? ent.contentScale : 1;
        const th = (ent.textHeight || 2.5) * scale;
        let rotDeg = (ent.textRotation || 0) * RAD_TO_DEG;
        if (Math.abs(rotDeg) < 1e-6 && ent.textDirection) {
          const dx = ent.textDirection.x ?? 1;
          const dy = ent.textDirection.y ?? 0;
          if (Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9) {
            rotDeg = Math.atan2(dy, dx) * RAD_TO_DEG;
          }
        }
        emitTextLike(
          ent.textContent,
          anchor,
          th,
          rotDeg,
          ent.textAttachmentPoint || 1,
          1,
          ent.textWidth || 0,
          'MTEXT',
          m,
          effLayer,
          color
        );
      }
      if (ent.hasBlock && ent.blockContent?.blockContentId) {
        const blk = blocksByHandle.get(ent.blockContent.blockContentId);
        if (blk && blk.entities.length) {
          const pos = pt3(ent.blockContent.position);
          const sc = pt3(ent.blockContent.scale, 1);
          const rotDeg = (ent.blockContent.rotation || 0) * RAD_TO_DEG;
          const localM = insertMatrix(
            pos[0], pos[1], pos[2],
            sc[0] || 1, sc[1] || 1, sc[2] || 1,
            rotDeg,
            blk.base[0], blk.base[1], blk.base[2]
          );
          const worldM = m ? matMul(m, localM) : localM;
          for (const be of blk.entities) emitEntity(be, worldM, effLayer, color, isByLayer, effLinetype, depth + 1);
        }
      }
    } else if (etype === 'HATCH') {
      const paths: any[] = ent.boundaryPaths || [];
      if (!paths.length) return;
      const elev = ent.offsetVector?.z ?? 0;
      const isSolid = ent.solidFill === 1;
      const tPaths: Vec3[][] = [];

      for (const bp of paths) {
        const loopPts: Vec3[] = [];
        if (Array.isArray(bp.vertices)) {
          const verts: { x: number; y: number; bulge?: number }[] = bp.vertices;
          if (verts.length) {
            loopPts.push([verts[0].x, verts[0].y, elev]);
            for (let k = 0; k < verts.length - 1; k++) {
              const p1 = verts[k], p2 = verts[k + 1];
              const b = p1.bulge || 0;
              if (Math.abs(b) > 1e-6) loopPts.push(...tessellateBulge(p1.x, p1.y, p2.x, p2.y, b, elev));
              else loopPts.push([p2.x, p2.y, elev]);
            }
            if (bp.isClosed && verts.length >= 2) {
              const p1 = verts[verts.length - 1], p2 = verts[0];
              const b = p1.bulge || 0;
              if (Math.abs(b) > 1e-6) loopPts.push(...tessellateBulge(p1.x, p1.y, p2.x, p2.y, b, elev));
              else if (Math.abs(p1.x - p2.x) > 1e-7 || Math.abs(p1.y - p2.y) > 1e-7) {
                loopPts.push([p2.x, p2.y, elev]);
              }
            }
          }
        } else if (Array.isArray(bp.edges)) {
          for (const ed of bp.edges) {
            if (ed.type === 1) {
              if (!loopPts.length) loopPts.push([ed.start.x, ed.start.y, elev]);
              loopPts.push([ed.end.x, ed.end.y, elev]);
            } else if (ed.type === 2) {
              // LibreDWG Hatch circular arc edge angles are in RADIANS
              const ccw = ed.isCCW !== 0 && ed.isCCW !== false;
              const { start: sRad, sweep: sw } = resolveHatchArcAngles(
                ed.startAngle ?? 0,
                ed.endAngle ?? Math.PI * 2,
                ccw
              );
              const steps = Math.max(6, Math.min(24, Math.ceil(Math.abs(sw) / (Math.PI / 12))));
              for (let st = 0; st <= steps; st++) {
                const th = sRad + sw * (st / steps);
                if (st > 0 || !loopPts.length) {
                  loopPts.push([ed.center.x + ed.radius * Math.cos(th), ed.center.y + ed.radius * Math.sin(th), elev]);
                }
              }
            } else if (ed.type === 3) {
              const ccw = ed.isCCW !== 0 && ed.isCCW !== false;
              const { start: sRad, sweep: sw } = resolveHatchArcAngles(
                ed.startAngle ?? 0,
                ed.endAngle ?? Math.PI * 2,
                ccw
              );
              const erat: number = ed.lengthOfMinorAxis ?? 1;
              const steps = 24;
              for (let st = 0; st <= steps; st++) {
                const th = sRad + sw * (st / steps);
                const vx = Math.cos(th) * ed.end.x - Math.sin(th) * ed.end.y * erat;
                const vy = Math.cos(th) * ed.end.y + Math.sin(th) * ed.end.x * erat;
                if (st > 0 || !loopPts.length) loopPts.push([ed.center.x + vx, ed.center.y + vy, elev]);
              }
            } else if (ed.type === 4) {
              const cPts: Vec3[] = (ed.controlPoints || []).map((p: any) => [p.x, p.y, elev]);
              if (cPts.length) loopPts.push(...evalBSpline(ed.degree || 3, ed.knots || [], cPts, 18));
            }
          }
        }

        if (loopPts.length >= 3) {
          const pts = loopPts.map((p) => {
            const tp = xformPt(p[0], p[1], p[2], em);
            upd(tp[0], tp[1], tp[2]);
            return tp;
          });
          tPaths.push(pts);
          if (!isSolid) {
            const f = pts[0], l = pts[pts.length - 1];
            const closedPts = f[0] !== l[0] || f[1] !== l[1] || f[2] !== l[2] ? [...pts, f] : pts;
            entityCounter++;
            polylinesOut.push({ id: `e_${entityCounter}`, type: 'POLYLINE', layer: effLayer, color, is_closed: true, points: closedPts });
          }
        }
      }
      if (tPaths.length && isSolid) {
        hatchesOut.push({ id: eid, type: 'HATCH', layer: effLayer, color, paths: tPaths });
      }
    } else if (etype === 'DIMENSION') {
      const blk = blocksByName.get(ent.name || '');
      if (blk && blk.entities.length) {
        const [bx, by, bz] = blk.base;
        let dm = m;
        if (Math.abs(bx) > 1e-7 || Math.abs(by) > 1e-7 || Math.abs(bz) > 1e-7) {
          const tmat: Mat34 = [1, 0, 0, -bx, 0, 1, 0, -by, 0, 0, 1, -bz];
          dm = m ? matMul(m, tmat) : tmat;
        }
        for (const be of blk.entities) emitEntity(be, dm, effLayer, color, isByLayer, effLinetype, depth + 1);
      }
    } else if (etype === 'INSERT') {
      for (const at of ent.attribs || []) {
        emitEntity(at, m, effLayer, color, isByLayer, effLinetype, depth + 1);
      }
      const blk = blocksByName.get(ent.name || '');
      if (!blk || !blk.entities.length) return;
      const [bx, by, bz] = blk.base;
      const [ix, iy, iz] = pt3(ent.insertionPoint);
      const sx: number = Number.isFinite(ent.xScale) && ent.xScale !== 0 ? ent.xScale : 1;
      const sy: number = Number.isFinite(ent.yScale) && ent.yScale !== 0 ? ent.yScale : 1;
      const sz: number = Number.isFinite(ent.zScale) && ent.zScale !== 0 ? ent.zScale : 1;
      // LibreDWG INSERT rotation is in RADIANS
      const rotRad: number = Number.isFinite(ent.rotation) ? ent.rotation : 0;
      const rotDeg = rotRad * RAD_TO_DEG;
      const cols = Math.max(1, ent.columnCount || 1);
      const rows = Math.max(1, ent.rowCount || 1);
      const colSp = ent.columnSpacing || 0;
      const rowSp = ent.rowSpacing || 0;
      const insExt = hasNonDefaultExtrusion(ent.extrusionDirection);
      const cr = Math.cos(rotRad), sr = Math.sin(rotRad);

      for (let ri = 0; ri < rows; ri++) {
        for (let ci = 0; ci < cols; ci++) {
          let px = ix, py = iy;
          if (cols > 1 || rows > 1) {
            const lx = ci * colSp;
            const ly = ri * rowSp;
            px = ix + lx * cr - ly * sr;
            py = iy + lx * sr + ly * cr;
          }
          const localM = insertMatrix(px, py, iz, sx, sy, sz, rotDeg, bx, by, bz, insExt);
          const worldM = m ? matMul(m, localM) : localM;
          for (const be of blk.entities) emitEntity(be, worldM, effLayer, color, isByLayer, effLinetype, depth + 1);
        }
      }
    } else if (etype === 'ACAD_TABLE') {
      const blk =
        (ent.blockRecordHandle && blocksByHandle.get(ent.blockRecordHandle)) ||
        (ent.name && blocksByName.get(ent.name));
      if (blk && blk.entities.length) {
        const [ix, iy, iz] = pt3(ent.startPoint);
        const localM = insertMatrix(ix, iy, iz, 1, 1, 1, 0, blk.base[0], blk.base[1], blk.base[2]);
        const worldM = m ? matMul(m, localM) : localM;
        for (const be of blk.entities) emitEntity(be, worldM, effLayer, color, isByLayer, effLinetype, depth + 1);
      }
    } else if (etype === 'OLE2FRAME') {
      emitOle2Frame(ent, m, effLayer);
    } else if (etype === 'IMAGE') {
      const pos = pt3(ent.position);
      const u = pt3(ent.uPixel);
      const v = pt3(ent.vPixel);
      const sw = ent.imageSize?.x ?? 1;
      const sh = ent.imageSize?.y ?? 1;
      const rect: Vec3[] = [
        pos,
        [pos[0] + u[0] * sw, pos[1] + u[1] * sw, pos[2] + u[2] * sw],
        [pos[0] + u[0] * sw + v[0] * sh, pos[1] + u[1] * sw + v[1] * sh, pos[2] + u[2] * sw + v[2] * sh],
        [pos[0] + v[0] * sh, pos[1] + v[1] * sh, pos[2] + v[2] * sh],
        pos
      ];
      const pts = rect.map((p) => {
        const tp = xformPt(p[0], p[1], p[2], m);
        upd(tp[0], tp[1], tp[2]);
        return tp;
      });
      polylinesOut.push({ id: eid, type: 'LWPOLYLINE', layer: effLayer, color: '#64748b', is_closed: true, points: pts });
    }

    if (etype !== 'INSERT' && etype !== 'DIMENSION' && etype !== 'ACAD_TABLE') {
      const lists = [linesOut, circlesOut, arcsOut, polylinesOut, facesOut, textsOut, hatchesOut];
      for (let li = 0; li < lists.length; li++) {
        const arr = lists[li];
        for (let k = prevCounts[li]; k < arr.length; k++) {
          arr[k].color_bylayer = isByLayer;
          arr[k].linetype = effLinetype;
        }
      }
    }
  };

  // In mega-files, emit all top-level non-INSERT entities first (depth 0) so the main
  // layout annotations, dimensions, and title block are never starved by heavy XREF blocks.
  if (isMegaFile) {
    for (const ent of db.entities || []) {
      if (ent && ent.type !== 'INSERT') {
        emitEntity(ent, null, null, null, true, null, 0);
      }
    }
    for (const ent of db.entities || []) {
      if (ent && ent.type === 'INSERT') {
        if (totalEmitted() >= MAX_TOTAL_ENTITIES) break;
        emitEntity(ent, null, null, null, true, null, 0);
      }
    }
  } else {
    for (const ent of db.entities || []) {
      emitEntity(ent, null, null, null, true, null, 0);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -50; minY = -50; minZ = 0;
    maxX = 50; maxY = 50; maxZ = 0;
  }

  return {
    filename,
    format,
    category: 'autocad',
    converted: true,
    dxf_version: (db.header as any)?.ACADVER || 'DWG',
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

let cachedLibreDwgPromise: Promise<any> | null = null;

async function getLibreDwgInstance(wasmBasePath = '/wasm') {
  if (!cachedLibreDwgPromise) {
    cachedLibreDwgPromise = import('@mlightcad/libredwg-web').then(({ LibreDwg }) =>
      LibreDwg.create(wasmBasePath)
    );
  }
  return cachedLibreDwgPromise;
}

/**
 * Parse a DWG / DWT / DWS binary buffer in pure frontend via LibreDWG WASM.
 * If a .dwt / .dws file is actually ASCII DXF, seamlessly delegates to parseDxfClientSide.
 */
export async function parseDwgClientSide(
  buffer: ArrayBuffer,
  filename: string,
  format: SupportedCadFormat = 'dwg',
  wasmBasePath = '/wasm'
): Promise<CadModelData> {
  const bytes = new Uint8Array(buffer);

  // Some .dwt / .dws templates may be saved in ASCII DXF format
  if (!isDwgBinaryHeader(bytes)) {
    const headStr = new TextDecoder('ascii', { fatal: false }).decode(bytes.subarray(0, 128));
    if (headStr.includes('SECTION') || headStr.includes('HEADER') || headStr.includes('ENTITIES')) {
      return parseDxfClientSide(bytes, filename, format);
    }
  }

  const { Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const libredwg = await getLibreDwgInstance(wasmBasePath);
  const dwgPtr = libredwg.dwg_read_data(buffer, Dwg_File_Type.DWG);
  if (!dwgPtr) {
    throw new Error('LibreDWG WASM 無法解析此 DWG 檔案（檔案可能損毀或不支援該版本）。');
  }
  let db: DwgDatabase;
  try {
    db = libredwg.convert(dwgPtr);
  } finally {
    // Release WASM DWG struct memory BEFORE building CadModelData to halve peak RAM
    libredwg.dwg_free(dwgPtr);
  }
  return convertDwgDatabaseToCadModel(db, filename, format);
}
