import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { CadLayer, CadModelData, SupportedCadFormat } from '../../types/cad';

export interface OcctMeshPayload {
  name: string;
  color?: [number, number, number];
  positions: Float32Array;
  normals?: Float32Array;
  indices?: Uint32Array;
  brep_faces?: {
    first: number;
    last: number;
    color?: [number, number, number] | null;
  }[];
}

let occtWorker: Worker | null = null;
let occtReqId = 0;
const occtPending = new Map<
  number,
  { resolve: (meshes: OcctMeshPayload[]) => void; reject: (err: Error) => void }
>();

function getOcctWorker(): Worker {
  if (!occtWorker) {
    occtWorker = new Worker('/wasm/occt-worker.js');
    occtWorker.onmessage = (ev: MessageEvent) => {
      const { id, ok, meshes, error } = ev.data;
      const pending = occtPending.get(id);
      if (!pending) return;
      occtPending.delete(id);
      if (ok) {
        pending.resolve(meshes);
      } else {
        pending.reject(new Error(error || 'STEP / IGES 解析失敗'));
      }
    };
    occtWorker.onerror = (ev) => {
      const err = new Error(ev.message || 'OpenCASCADE WASM Worker 發生錯誤');
      for (const [, p] of occtPending) p.reject(err);
      occtPending.clear();
      occtWorker = null;
    };
  }
  return occtWorker;
}

function rgbFloatToHex(c?: [number, number, number]): string {
  if (!c || c.length < 3) return '#38bdf8';
  const r = Math.max(0, Math.min(255, Math.round(c[0] * 255)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * 255)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * 255)));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export async function parseStepIgesClientSide(
  buffer: ArrayBuffer,
  filename: string,
  format: 'step' | 'stp' | 'iges' | 'igs'
): Promise<CadModelData> {
  const worker = getOcctWorker();
  const id = ++occtReqId;
  const ftype = format === 'step' || format === 'stp' ? 'step' : 'iges';

  const meshes = await new Promise<OcctMeshPayload[]>((resolve, reject) => {
    occtPending.set(id, { resolve, reject });
    worker.postMessage(
      {
        id,
        format: ftype,
        buffer,
        params: {
          linearUnit: 'millimeter',
          linearDeflectionType: 'bounding_box_ratio',
          linearDeflection: 0.01,
          angularDeflection: 0.5
        }
      },
      [buffer]
    );
  });

  if (!meshes || meshes.length === 0) {
    throw new Error('STEP / IGES 檔案未包含有效的 3D 實體幾何。');
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vertexCount = 0;
  let faceCount = 0;
  const layers: Record<string, CadLayer> = {};

  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    const partName = (m.name || '').trim() || `Part_${i + 1}`;
    m.name = partName;

    const pos = m.positions;
    vertexCount += Math.floor(pos.length / 3);
    faceCount += m.indices ? Math.floor(m.indices.length / 3) : Math.floor(pos.length / 9);

    for (let j = 0; j + 2 < pos.length; j += 3) {
      const x = pos[j], y = pos[j + 1], z = pos[j + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    if (!layers[partName]) {
      layers[partName] = {
        name: partName,
        color: rgbFloatToHex(m.color),
        is_on: true,
        is_locked: false
      };
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -50; minY = -50; minZ = -50;
    maxX = 50; maxY = 50; maxZ = 50;
  }

  return {
    filename,
    format,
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
      mesh_count: meshes.length,
      layer_count: Object.keys(layers).length
    },
    entities: {},
    mesh3dData: {
      mesh_format: 'occt',
      occtMeshes: meshes,
      vertex_count: vertexCount,
      face_count: faceCount,
      mesh_count: meshes.length
    }
  };
}

function extractGltfStats(gltf: any): {
  layers: Record<string, CadLayer>;
  meshCount: number;
  vertexCount: number;
  faceCount: number;
} {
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
}

function inspectGlbJsonChunk(buffer: ArrayBuffer): {
  layers: Record<string, CadLayer>;
  meshCount: number;
  vertexCount: number;
  faceCount: number;
} | null {
  try {
    if (buffer.byteLength < 20) return null;
    const dv = new DataView(buffer);
    const magic = dv.getUint32(0, true);
    if (magic === 0x46546c67) {
      // Binary GLB ("glTF")
      const chunkLen = dv.getUint32(12, true);
      const chunkType = dv.getUint32(16, true);
      if (chunkType !== 0x4e4f534a || 20 + chunkLen > buffer.byteLength) return null;
      const jsonStr = new TextDecoder('utf-8').decode(new Uint8Array(buffer, 20, chunkLen));
      return extractGltfStats(JSON.parse(jsonStr));
    }
    // Some .glb files are actually JSON glTF text saved with a .glb extension
    const firstByte = dv.getUint8(0);
    if (firstByte === 0x7b /* '{' */ || firstByte === 0x20 || firstByte === 0x0a || firstByte === 0x0d) {
      const jsonStr = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
      if (jsonStr.trimStart().startsWith('{')) {
        return extractGltfStats(JSON.parse(jsonStr));
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function parseMesh3dDirectClientSide(
  buffer: ArrayBuffer,
  filename: string,
  format: 'glb' | 'gltf' | 'stl'
): CadModelData {
  let minPt: [number, number, number] = [-50, -50, -50];
  let maxPt: [number, number, number] = [50, 50, 50];
  let vertexCount = 0;
  let faceCount = 0;
  let meshCount = 1;
  let layers: Record<string, CadLayer> = {
    [filename]: {
      name: filename,
      color: format === 'stl' ? '#94b8d8' : '#38bdf8',
      is_on: true,
      is_locked: false
    }
  };

  if (format === 'stl') {
    const loader = new STLLoader();
    const geom = loader.parse(buffer);
    geom.computeBoundingBox();
    const posAttr = geom.getAttribute('position');
    vertexCount = posAttr ? posAttr.count : 0;
    faceCount = Math.floor(vertexCount / 3);
    if (geom.boundingBox) {
      minPt = [geom.boundingBox.min.x, geom.boundingBox.min.y, geom.boundingBox.min.z];
      maxPt = [geom.boundingBox.max.x, geom.boundingBox.max.y, geom.boundingBox.max.z];
    }
    geom.dispose();
  } else if (format === 'glb') {
    const info = inspectGlbJsonChunk(buffer);
    if (info) {
      if (Object.keys(info.layers).length > 0) layers = info.layers;
      meshCount = info.meshCount;
      vertexCount = info.vertexCount;
      faceCount = info.faceCount;
    }
  } else if (format === 'gltf') {
    try {
      const gltf = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(buffer)));
      const meshes: any[] = gltf.meshes || [];
      if (meshes.length > 0) {
        layers = {};
        meshCount = meshes.length;
        meshes.forEach((m, idx) => {
          const name = (m.name || '').trim() || `Mesh_${idx + 1}`;
          layers[name] = { name, color: '#38bdf8', is_on: true, is_locked: false };
        });
      }
    } catch {
      // Let GLTFLoader handle parsing
    }
  }

  return {
    filename,
    format: format as SupportedCadFormat,
    category: 'mesh_3d',
    layers,
    bounds: {
      min: minPt,
      max: maxPt,
      center: [(minPt[0] + maxPt[0]) / 2, (minPt[1] + maxPt[1]) / 2, (minPt[2] + maxPt[2]) / 2],
      size: [maxPt[0] - minPt[0], maxPt[1] - minPt[1], maxPt[2] - minPt[2]]
    },
    statistics: {
      face3d_count: faceCount,
      vertex_count: vertexCount,
      mesh_count: meshCount,
      layer_count: Object.keys(layers).length
    },
    entities: {},
    mesh3dData: {
      mesh_format: format,
      buffer,
      vertex_count: vertexCount,
      face_count: faceCount,
      mesh_count: meshCount
    }
  };
}
