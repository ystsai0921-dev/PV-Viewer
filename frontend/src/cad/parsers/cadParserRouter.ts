import type { CadModelData, SupportedCadFormat } from '../../types/cad';
import { parseDwgClientSide } from './clientDwgParser';
import { parseDxfClientSide } from './clientDxfParser';
import { parseDwfClientSide } from './clientDwfParser';
import { parseMesh3dDirectClientSide, parseStepIgesClientSide } from './clientMesh3dParser';
import { parseSkpClientSide } from './clientSkpParser';
import { parseSolidWorksClientSide } from './clientSolidWorksParser';

let dwgWorker: Worker | null = null;
let dwgReqId = 0;
const dwgPending = new Map<number, { resolve: (data: CadModelData) => void; reject: (err: Error) => void }>();

function getDwgWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!dwgWorker) {
    try {
      dwgWorker = new Worker(new URL('./workers/dwgWorker.ts', import.meta.url), { type: 'module' });
      dwgWorker.onmessage = (ev: MessageEvent) => {
        const { id, ok, data, error } = ev.data;
        const pending = dwgPending.get(id);
        if (!pending) return;
        dwgPending.delete(id);
        if (ok) pending.resolve(data);
        else pending.reject(new Error(error || 'CAD 圖檔解析失敗'));
      };
      dwgWorker.onerror = (ev) => {
        const err = new Error(ev.message || 'CAD WASM Worker 發生錯誤');
        for (const [, p] of dwgPending) p.reject(err);
        dwgPending.clear();
        dwgWorker = null;
      };
    } catch {
      return null;
    }
  }
  return dwgWorker;
}

async function parseAutoCadViaWorker(
  kind: 'dwg' | 'dxf',
  buffer: ArrayBuffer,
  filename: string,
  format: SupportedCadFormat
): Promise<CadModelData> {
  const worker = getDwgWorker();
  if (!worker) {
    return kind === 'dwg'
      ? parseDwgClientSide(buffer, filename, format, '/wasm')
      : parseDxfClientSide(buffer, filename, format);
  }
  const isLargeFile = buffer.byteLength > 5 * 1024 * 1024;
  const id = ++dwgReqId;
  return new Promise<CadModelData>((resolve, reject) => {
    dwgPending.set(id, {
      resolve: (data) => {
        if (isLargeFile && dwgPending.size === 0 && dwgWorker) {
          // Reclaim multi-hundred-MB WASM linear memory before Three.js builds WebGL buffers
          dwgWorker.terminate();
          dwgWorker = null;
        }
        resolve(data);
      },
      reject: (err) => {
        if (isLargeFile && dwgPending.size === 0 && dwgWorker) {
          dwgWorker.terminate();
          dwgWorker = null;
        }
        reject(err);
      }
    });
    worker.postMessage(
      { id, kind, buffer, filename, format, wasmBasePath: '/wasm' },
      [buffer]
    );
  });
}

/**
 * Pure client-side CAD file parser router (WASM + browser APIs).
 * Supports all PV Viewer formats completely offline with zero Python backend required.
 */
export async function parseCadFileClientSide(file: File): Promise<CadModelData> {
  const filename = file.name || 'unknown';
  const ext = (filename.split('.').pop()?.toLowerCase() || '') as SupportedCadFormat;
  const buffer = await file.arrayBuffer();

  // 1. AutoCAD DXF
  if (ext === 'dxf') {
    return parseAutoCadViaWorker('dxf', buffer, filename, 'dxf');
  }

  // 2. AutoCAD DWG / DWT / DWS (LibreDWG WASM)
  if (ext === 'dwg' || ext === 'dwt' || ext === 'dws') {
    return parseAutoCadViaWorker('dwg', buffer, filename, ext);
  }

  // 3. Autodesk DWF / DWFx (JSZip container)
  if (ext === 'dwf' || ext === 'dwfx') {
    return parseDwfClientSide(buffer, filename, ext);
  }

  // 4. SolidWorks (.sldprt, .sldasm, .slddrw) via CFB OLE2 + Parasolid detector
  if (ext === 'sldprt' || ext === 'sldasm' || ext === 'slddrw') {
    return parseSolidWorksClientSide(buffer, filename, ext);
  }

  // 5. 3D B-Rep CAD (.step, .stp, .iges, .igs) via OpenCASCADE WASM (occt-import-js)
  if (ext === 'step' || ext === 'stp' || ext === 'iges' || ext === 'igs') {
    return parseStepIgesClientSide(buffer, filename, ext);
  }

  // 6. 3D Meshes (.glb, .gltf, .stl) directly via Three.js
  if (ext === 'glb' || ext === 'gltf' || ext === 'stl') {
    return parseMesh3dDirectClientSide(buffer, filename, ext);
  }

  // 7. SketchUp (.skp) via openskp (v4–2025+) + built-in SketchUp 3 extractor
  if (ext === 'skp') {
    return parseSkpClientSide(buffer, filename);
  }

  throw new Error(
    `不支援的檔案格式: .${ext}。支援格式包含 AutoCAD (.dwg, .dxf, .dwf, .dwfx, .dws, .dwt)、SolidWorks (.sldasm, .slddrw, .sldprt) 與 3D 模型 (.step, .stp, .iges, .igs, .glb, .gltf, .stl, .skp)`
  );
}
