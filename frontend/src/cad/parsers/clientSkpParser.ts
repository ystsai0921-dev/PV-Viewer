import * as THREE from 'three';
import type { CadLayer, CadModelData } from '../../types/cad';
import type { OcctMeshPayload } from './clientMesh3dParser';

const INCH_TO_METER = 0.0254;

/** Check for SketchUp 4–2025+ Unicode MFC / VFF-ZIP header (`FF FE FF 0E`). */
function isStandardSkpHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0xff && bytes[3] === 0x0e;
}

/** Check for SketchUp 3 legacy ASCII MFC header (`0E "SketchUp Model"`). */
function isSkp3AsciiHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 15 || bytes[0] !== 0x0e) return false;
  const sig = 'SketchUp Model';
  for (let i = 0; i < sig.length; i++) {
    if (bytes[1 + i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

function inspectGlbMetadata(buffer: ArrayBuffer): {
  layers: Record<string, CadLayer>;
  meshCount: number;
  vertexCount: number;
  faceCount: number;
} | null {
  try {
    if (buffer.byteLength < 20) return null;
    const dv = new DataView(buffer);
    if (dv.getUint32(0, true) !== 0x46546c67) return null; // "glTF"
    const chunkLen = dv.getUint32(12, true);
    const chunkType = dv.getUint32(16, true);
    if (chunkType !== 0x4e4f534a || 20 + chunkLen > buffer.byteLength) return null;
    const gltf = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(buffer, 20, chunkLen)));
    const layers: Record<string, CadLayer> = {};
    const meshes: any[] = gltf.meshes || [];
    const accessors: any[] = gltf.accessors || [];
    let vertexCount = 0;
    let faceCount = 0;
    meshes.forEach((m, idx) => {
      const name = (m.name || '').trim() || `Mesh_${idx + 1}`;
      layers[name] = { name, color: '#38bdf8', is_on: true, is_locked: false };
      for (const prim of m.primitives || []) {
        const posAcc = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : null;
        if (posAcc?.count) vertexCount += posAcc.count;
        const idxAcc = prim.indices !== undefined ? accessors[prim.indices] : null;
        if (idxAcc?.count) faceCount += Math.floor(idxAcc.count / 3);
        else if (posAcc?.count) faceCount += Math.floor(posAcc.count / 3);
      }
    });
    return { layers, meshCount: meshes.length || 1, vertexCount, faceCount };
  } catch {
    return null;
  }
}

// ============================================================================
// SketchUp 3 (ASCII MFC CArchive, e.g. {3.0.102}) fallback geometry extractor
// ============================================================================

type Vec3 = [number, number, number];
// 3x4 row-major affine matrix (12 numbers)
type Mat34 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
];

const IDENTITY_MAT34: Mat34 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

function mulMat34(a: Mat34, b: Mat34): Mat34 {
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

function xf13ToMat34(xf: number[]): Mat34 {
  const s = xf.length >= 13 && Number.isFinite(xf[12]) && xf[12] !== 0 ? xf[12] : 1;
  return [
    xf[0] * s, xf[1] * s, xf[2] * s, xf[9] * s,
    xf[3] * s, xf[4] * s, xf[5] * s, xf[10] * s,
    xf[6] * s, xf[7] * s, xf[8] * s, xf[11] * s
  ];
}

function applyMat34(m: Mat34, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]
  ];
}

function findAsciiPattern(data: Uint8Array, pattern: Uint8Array, start = 0): number {
  const end = data.length - pattern.length;
  outer: for (let i = start; i <= end; i++) {
    for (let j = 0; j < pattern.length; j++) {
      if (data[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

interface Skp3Obj {
  _type: string;
  _pid: number;
  p?: Vec3;
  v1?: Skp3Obj | null;
  v2?: Skp3Obj | null;
  plane?: [number, number, number, number];
  loops?: (Skp3Obj | null)[];
  is_outer?: number;
  uses?: (Skp3Obj | null)[];
  edge?: Skp3Obj | null;
  rev?: number;
  def?: Skp3Obj | null;
  xf?: number[];
  name?: string;
  ents?: (Skp3Obj | null)[];
}

class Skp3ArchiveReader {
  private readonly data: Uint8Array;
  private readonly dv: DataView;
  public pos: number;
  private nextPid: number;
  private readonly classes = new Map<number, { name: string; schema: number }>();
  private readonly objs = new Map<number, Skp3Obj>();

  constructor(data: Uint8Array, pos: number, defClsPid: number, clayerPid: number) {
    this.data = data;
    this.dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.pos = pos;
    this.nextPid = defClsPid;
    this.classes.set(clayerPid, { name: 'CLayer', schema: 1 });
  }

  private u8(): number {
    return this.data[this.pos++];
  }

  private u16(): number {
    const v = this.dv.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  public u32(): number {
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  private f64(): number {
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  private cstr(): string {
    let n = this.u8();
    if (n === 255) {
      n = this.u16();
      if (n === 0xffff) n = this.u32();
    }
    const slice = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    let out = '';
    for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
    return out;
  }

  public readObj(): Skp3Obj | null {
    if (this.pos + 2 > this.data.length) return null;
    const tag = this.u16();
    if (tag === 0) return null;

    let cname: string;
    if (tag === 0xffff) {
      const schema = this.u16();
      const nlen = this.u16();
      let name = '';
      for (let i = 0; i < nlen; i++) name += String.fromCharCode(this.data[this.pos + i]);
      this.pos += nlen;
      const cpid = this.nextPid++;
      this.classes.set(cpid, { name, schema });
      cname = name;
    } else if (tag === 0x7fff) {
      const pid = this.u32();
      return this.objs.get(pid) ?? null;
    } else if (tag === 0x8000) {
      const cpid = this.u32();
      const cls = this.classes.get(cpid);
      if (!cls) throw new Error(`Unknown SKP3 class PID 0x${cpid.toString(16)} at ${this.pos - 4}`);
      cname = cls.name;
    } else if (tag & 0x8000) {
      const cpid = tag & 0x7fff;
      const cls = this.classes.get(cpid);
      if (!cls) throw new Error(`Unknown SKP3 class PID 0x${cpid.toString(16)} at ${this.pos - 2}`);
      cname = cls.name;
    } else {
      return this.objs.get(tag) ?? null;
    }

    const opid = this.nextPid++;
    const obj: Skp3Obj = { _type: cname, _pid: opid };
    this.objs.set(opid, obj);

    if (cname === 'CLayer') {
      obj.name = this.cstr();
      this.u8();
      this.cstr(); // material name
      this.pos += 24;
    } else if (cname === 'CVertex') {
      obj.p = [this.f64(), this.f64(), this.f64()];
    } else if (cname === 'CEdge') {
      this.readObj(); // preamble
      this.pos += 5;
      this.readObj(); // layer
      obj.v1 = this.readObj();
      obj.v2 = this.readObj();
      this.readObj(); // optional curve
    } else if (cname === 'CFace') {
      this.readObj(); // preamble / front mat
      this.pos += 5;
      this.readObj(); // layer
      obj.plane = [this.f64(), this.f64(), this.f64(), this.f64()];
      const nloops = this.u32();
      const loops: (Skp3Obj | null)[] = [];
      for (let i = 0; i < nloops; i++) loops.push(this.readObj());
      obj.loops = loops;
      this.readObj(); // back mat
    } else if (cname === 'CLoop') {
      obj.is_outer = this.u8();
      this.u8();
      const uses: (Skp3Obj | null)[] = [];
      while (true) {
        const u = this.readObj();
        if (!u) break;
        uses.push(u);
      }
      obj.uses = uses;
    } else if (cname === 'CEdgeUse') {
      obj.edge = this.readObj();
      obj.rev = this.u8();
      this.readObj(); // parent loop
    } else if (cname === 'CCurve') {
      this.readObj();
      this.readObj();
      this.pos += 5;
    } else if (cname === 'CArcCurve') {
      this.readObj();
      this.readObj();
      this.pos += 5 + 14 * 8;
    } else if (cname === 'CRelationship') {
      this.readObj();
      this.readObj();
    } else if (cname === 'CComponentInstance' || cname === 'CGroup') {
      this.readObj(); // preamble / mat
      this.pos += 5;
      this.readObj(); // layer
      obj.def = this.readObj();
      const xf: number[] = [];
      for (let i = 0; i < 13; i++) xf.push(this.f64());
      obj.xf = xf;
    } else if (cname === 'CComponentDefinition') {
      this.pos += 15;
      const nlayers = this.u32();
      for (let i = 0; i < nlayers; i++) this.readObj();
      if (nlayers > 0) {
        this.readObj(); // active layer ref
        this.u32();
      } else {
        this.u32();
      }
      const ecnt = this.u32();
      const ents: (Skp3Obj | null)[] = [];
      for (let i = 0; i < ecnt; i++) ents.push(this.readObj());
      obj.ents = ents;
      const nrel = this.u32();
      for (let i = 0; i < nrel; i++) this.readObj();
      this.u16();
      this.pos += 16; // guid
      obj.name = this.cstr();
      this.cstr(); // desc
      this.cstr(); // path
      this.u32();
      this.pos += 35;
      this.readObj(); // optional thumbnail
    } else {
      throw new Error(`Unsupported SKP3 class ${cname} at ${this.pos}`);
    }

    return obj;
  }
}

function extractLoopPoints(loop: Skp3Obj): Vec3[] {
  const pts: Vec3[] = [];
  for (const u of loop.uses || []) {
    if (!u || !u.edge) continue;
    const v = u.rev ? u.edge.v2 : u.edge.v1;
    if (v?.p) pts.push(v.p);
  }
  return pts;
}

function triangulateFace3D(
  outer: Vec3[],
  holes: Vec3[][],
  outPositions: number[],
  outNormals: number[]
): void {
  if (outer.length < 3) return;

  // Compute Newell polygon normal
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-12) return;
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  // Fast path: simple triangle or quad without holes
  if (holes.length === 0 && outer.length === 3) {
    for (const p of outer) {
      outPositions.push(p[0], p[1], p[2]);
      outNormals.push(nx, ny, nz);
    }
    return;
  }

  // Build orthonormal 2D basis on the face plane
  const ref: Vec3 = Math.abs(nz) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let ux = ref[1] * nz - ref[2] * ny;
  let uy = ref[2] * nx - ref[0] * nz;
  let uz = ref[0] * ny - ref[1] * nx;
  const uLen = Math.hypot(ux, uy, uz);
  if (uLen < 1e-12) return;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  const origin = outer[0];
  const project2D = (p: Vec3): THREE.Vector2 => {
    const dx = p[0] - origin[0];
    const dy = p[1] - origin[1];
    const dz = p[2] - origin[2];
    return new THREE.Vector2(dx * ux + dy * uy + dz * uz, dx * vx + dy * vy + dz * vz);
  };

  const contour2D = outer.map(project2D);
  const allPts: Vec3[] = [...outer];
  const holes2D: THREE.Vector2[][] = [];
  for (const h of holes) {
    if (h.length >= 3) {
      holes2D.push(h.map(project2D));
      allPts.push(...h);
    }
  }

  const tris = THREE.ShapeUtils.triangulateShape(contour2D, holes2D);
  for (const [i0, i1, i2] of tris) {
    const p0 = allPts[i0];
    const p1 = allPts[i1];
    const p2 = allPts[i2];
    if (!p0 || !p1 || !p2) continue;
    outPositions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    outNormals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }
}

function parseSkp3Ascii(bytes: Uint8Array, filename: string): CadModelData {
  const sig = new TextEncoder().encode('\x14\x00CComponentDefinition');
  const sigPos = findAsciiPattern(bytes, sig);
  if (sigPos < 8 || bytes[sigPos - 4] !== 0xff || bytes[sigPos - 3] !== 0xff) {
    throw new Error('無法定位 SketchUp 3 元件定義表（CComponentDefinition）。');
  }
  const defClsPos = sigPos - 4;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const defCount = dv.getUint32(defClsPos - 4, true);
  if (defCount > 100_000) {
    throw new Error('SketchUp 3 元件定義數量異常。');
  }

  // Peek CLayer class tag inside the first CComponentDefinition
  const clayerTag = dv.getUint16(defClsPos + 26 + 15 + 4, true);
  const clayerPid = clayerTag & 0x7fff;

  // Peek active-layer backref right after def0's CLayer to recover defClsPid dynamically:
  // defCls = base, def0 = base+1, def0.layer0 = base+2, so defClsPid = activeLayerRef - 2.
  let defClsPid = 0x5a;
  const firstCEdgeSig = new TextEncoder().encode('\x05\x00CEdge');
  const firstCEdgePos = findAsciiPattern(bytes, firstCEdgeSig, defClsPos);
  if (firstCEdgePos >= 14) {
    // 10 bytes before CEdge's FF FF is `u16 activeLayerRef + u32(0) + u32(ecnt)`
    const activeLayerRef = dv.getUint16(firstCEdgePos - 4 - 10, true);
    if (activeLayerRef >= 4 && activeLayerRef < 0x7fff) {
      defClsPid = activeLayerRef - 2;
    }
  }

  const reader = new Skp3ArchiveReader(bytes, defClsPos, defClsPid, clayerPid);
  for (let i = 0; i < defCount; i++) {
    reader.readObj();
  }
  const rootCount = reader.u32();
  const rootEnts: (Skp3Obj | null)[] = [];
  for (let i = 0; i < rootCount && reader.pos < bytes.length; i++) {
    rootEnts.push(reader.readObj());
  }

  // Group triangles by top-level group/component name for clean layer visibility toggling
  const buckets = new Map<string, { pos: number[]; norm: number[] }>();
  const getBucket = (name: string) => {
    let b = buckets.get(name);
    if (!b) {
      b = { pos: [], norm: [] };
      buckets.set(name, b);
    }
    return b;
  };

  // Convert SketchUp Z-up inches -> Three.js Y-up meters: (x, y, z) -> (x*s, z*s, -y*s)
  const toThreePt = (p: Vec3): Vec3 => [
    p[0] * INCH_TO_METER,
    p[2] * INCH_TO_METER,
    -p[1] * INCH_TO_METER
  ];

  const emitEntities = (ents: (Skp3Obj | null)[], mat: Mat34, bucketName: string, depth: number) => {
    if (depth > 16) return;
    for (const ent of ents) {
      if (!ent) continue;
      if (ent._type === 'CFace' && ent.loops && ent.loops.length > 0) {
        let outer: Vec3[] | null = null;
        const holes: Vec3[][] = [];
        for (const lp of ent.loops) {
          if (!lp) continue;
          const rawPts = extractLoopPoints(lp);
          if (rawPts.length < 3) continue;
          const xPts = rawPts.map((p) => toThreePt(applyMat34(mat, p)));
          if (lp.is_outer && !outer) outer = xPts;
          else holes.push(xPts);
        }
        if (!outer && holes.length > 0) outer = holes.shift()!;
        if (outer) {
          const b = getBucket(bucketName);
          triangulateFace3D(outer, holes, b.pos, b.norm);
        }
      } else if ((ent._type === 'CComponentInstance' || ent._type === 'CGroup') && ent.def?.ents) {
        const localMat = ent.xf ? xf13ToMat34(ent.xf) : IDENTITY_MAT34;
        const nextMat = mulMat34(mat, localMat);
        const childName =
          depth === 0 ? (ent.def.name || (ent._type === 'CGroup' ? 'Group' : 'Component')) : bucketName;
        emitEntities(ent.def.ents, nextMat, childName, depth + 1);
      }
    }
  };

  emitEntities(rootEnts, IDENTITY_MAT34, 'Model', 0);

  const occtMeshes: OcctMeshPayload[] = [];
  const layers: Record<string, CadLayer> = {};
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vertexCount = 0;
  let faceCount = 0;

  const palette: [number, number, number][] = [
    [0.72, 0.78, 0.85],
    [0.56, 0.74, 0.88],
    [0.78, 0.74, 0.66],
    [0.64, 0.78, 0.68],
    [0.82, 0.72, 0.64],
    [0.68, 0.70, 0.84]
  ];

  let idx = 0;
  for (const [name, b] of buckets) {
    if (b.pos.length < 9) continue;
    const positions = new Float32Array(b.pos);
    const normals = new Float32Array(b.norm);
    const color = palette[idx % palette.length];
    idx++;

    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    const vCnt = Math.floor(positions.length / 3);
    vertexCount += vCnt;
    faceCount += Math.floor(vCnt / 3);

    occtMeshes.push({ name, color, positions, normals });
    const hex = `#${[color[0], color[1], color[2]]
      .map((c) => Math.round(c * 255).toString(16).padStart(2, '0'))
      .join('')}`;
    layers[name] = { name, color: hex, is_on: true, is_locked: false };
  }

  if (occtMeshes.length === 0) {
    throw new Error('SketchUp 3 (.skp) 檔案未包含可渲染的 3D 面幾何。');
  }

  if (!Number.isFinite(minX)) {
    minX = -5; minY = -5; minZ = -5;
    maxX = 5; maxY = 5; maxZ = 5;
  }

  return {
    filename,
    format: 'skp',
    category: 'mesh_3d',
    converted: true,
    layers,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
      size: [maxX - minX, maxY - minY, maxZ - minZ]
    },
    statistics: {
      face3d_count: faceCount,
      vertex_count: vertexCount,
      mesh_count: occtMeshes.length,
      layer_count: Object.keys(layers).length
    },
    entities: {},
    mesh3dData: {
      mesh_format: 'occt',
      occtMeshes,
      vertex_count: vertexCount,
      face_count: faceCount,
      mesh_count: occtMeshes.length
    }
  };
}

/**
 * Pure client-side SketchUp (.skp) parser.
 * - SketchUp 4–2025+ (Unicode MFC & VFF/ZIP): parsed via `openskp` -> binary GLB for Three.js GLTFLoader.
 * - SketchUp 3 (ASCII MFC): parsed via built-in SKP3 geometry extractor -> triangulated 3D meshes.
 */
export async function parseSkpClientSide(buffer: ArrayBuffer, filename: string): Promise<CadModelData> {
  const bytes = new Uint8Array(buffer);

  if (isSkp3AsciiHeader(bytes)) {
    return parseSkp3Ascii(bytes, filename);
  }

  if (!isStandardSkpHeader(bytes)) {
    throw new Error('無法辨識的 SketchUp (.skp) 檔案標頭，檔案可能已損毀或非標準 .skp 格式。');
  }

  const { buildScene, toGLB } = await import('openskp');
  const scene = buildScene(bytes);
  const glbBytes = toGLB(scene);
  const glbBuffer = glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength) as ArrayBuffer;

  const info = inspectGlbMetadata(glbBuffer);
  const layers: Record<string, CadLayer> =
    info && Object.keys(info.layers).length > 0
      ? info.layers
      : {
          [filename]: {
            name: filename,
            color: '#38bdf8',
            is_on: true,
            is_locked: false
          }
        };

  const meshCount = info?.meshCount ?? 1;
  const vertexCount = info?.vertexCount ?? 0;
  const faceCount = info?.faceCount ?? 0;

  return {
    filename,
    format: 'skp',
    category: 'mesh_3d',
    converted: true,
    layers,
    bounds: {
      min: [-5, -5, -5],
      max: [5, 5, 5],
      center: [0, 0, 0],
      size: [10, 10, 10]
    },
    statistics: {
      face3d_count: faceCount,
      vertex_count: vertexCount,
      mesh_count: meshCount,
      layer_count: Object.keys(layers).length
    },
    entities: {},
    mesh3dData: {
      mesh_format: 'glb',
      buffer: glbBuffer,
      vertex_count: vertexCount,
      face_count: faceCount,
      mesh_count: meshCount
    }
  };
}
