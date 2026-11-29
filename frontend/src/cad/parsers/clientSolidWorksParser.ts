import * as CFB from 'cfb';
import type { CadModelData, SupportedCadFormat } from '../../types/cad';
import { findBytes, uint8ToBase64 } from './cadMath';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG_SIG = [0xff, 0xd8, 0xff];
const BMP_SIG = [0x42, 0x4d];

async function inflateChunk(slice: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    writer.write(new Uint8Array(slice)).catch(() => {});

    const readPromise = reader
      .read()
      .then((r) => (r.value ? r.value : null))
      .catch(() => null);
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 150));
    const firstChunk = await Promise.race([readPromise, timeoutPromise]);

    reader.cancel().catch(() => {});
    writer.abort().catch(() => {});
    return firstChunk;
  } catch {
    return null;
  }
}

async function detectSw2015Info(bytes: Uint8Array): Promise<{
  isSw2015Plus: boolean;
  parasolidVersion: string;
}> {
  const isSw2015Plus =
    bytes.length >= 8 && bytes[4] === 0 && bytes[5] === 0 && bytes[6] === 0 && bytes[7] === 4;

  let parasolidVersion = '';
  const scanLimit = Math.min(bytes.length - 2, 131072);
  let attempts = 0;
  for (let i = 0; i < scanLimit && attempts < 20; i++) {
    if (
      bytes[i] === 0x78 &&
      (bytes[i + 1] === 0x9c || bytes[i + 1] === 0xda || bytes[i + 1] === 0x01 || bytes[i + 1] === 0x5e)
    ) {
      attempts++;
      const out = await inflateChunk(bytes.subarray(i, Math.min(bytes.length, i + 8192)));
      if (out) {
        const text = new TextDecoder('latin1').decode(out);
        if (text.includes('TRANSMIT FILE')) {
          const m = /modeller version\s+(\d+)/.exec(text);
          if (m) parasolidVersion = `Parasolid v${m[1]}`;
          break;
        }
      }
    }
  }
  return { isSw2015Plus, parasolidVersion };
}

function parseRawTriangles(data: Uint8Array): { vertex_count: number; positions: number[] } | null {
  try {
    const floatCount = Math.floor(data.length / 4);
    if (floatCount < 9) return null;
    const dv = new DataView(data.buffer, data.byteOffset, floatCount * 4);
    const validCoords: number[] = [];
    for (let i = 0; i < floatCount; i++) {
      const f = dv.getFloat32(i * 4, true);
      if (Number.isFinite(f) && Math.abs(f) < 1e6) {
        validCoords.push(f);
      }
    }
    if (validCoords.length >= 9 && validCoords.length % 9 === 0) {
      return {
        vertex_count: validCoords.length / 3,
        positions: validCoords
      };
    }
  } catch {
    // Not a raw float triangle stream
  }
  return null;
}

function extractImageDataUrl(data: Uint8Array): string | undefined {
  if (data.length < 16) return undefined;
  const pngIdx = findBytes(data, PNG_SIG, 0);
  if (pngIdx !== -1) return `data:image/png;base64,${uint8ToBase64(data.subarray(pngIdx))}`;
  const jpgIdx = findBytes(data, JPG_SIG, 0);
  if (jpgIdx !== -1) return `data:image/jpeg;base64,${uint8ToBase64(data.subarray(jpgIdx))}`;
  const bmpIdx = findBytes(data, BMP_SIG, 0);
  if (bmpIdx !== -1 && data.length - bmpIdx > 54) {
    return `data:image/bmp;base64,${uint8ToBase64(data.subarray(bmpIdx))}`;
  }
  return undefined;
}

export async function parseSolidWorksClientSide(
  buffer: ArrayBuffer,
  filename: string,
  format: 'sldprt' | 'sldasm' | 'slddrw'
): Promise<CadModelData> {
  const bytes = new Uint8Array(buffer);
  const typeDescMap: Record<string, string> = {
    sldprt: 'SolidWorks Part (零件)',
    sldasm: 'SolidWorks Assembly (組件)',
    slddrw: 'SolidWorks Drawing (工程圖)'
  };
  const typeDesc = typeDescMap[format] || 'SolidWorks File';

  let isValidOle = false;
  const streams: string[] = [];
  let previewUrl: string | undefined;
  let meshData: { vertex_count: number; positions: number[] } | undefined;

  try {
    const container = CFB.read(bytes, { type: 'array' });
    isValidOle = true;
    for (let i = 0; i < container.FullPaths.length; i++) {
      const fullPath = container.FullPaths[i];
      const entry = container.FileIndex[i];
      if (!entry || entry.type !== 2) continue; // Only streams
      const cleanPath = fullPath.replace(/^Root Entry\//, '');
      streams.push(cleanPath);

      const lower = entry.name.toLowerCase();
      const content = entry.content instanceof Uint8Array ? entry.content : new Uint8Array(entry.content || []);

      if (!previewUrl && (lower.includes('preview') || lower.includes('thumbnail') || lower.includes('image'))) {
        previewUrl = extractImageDataUrl(content);
      }
      if (
        !meshData &&
        content.length >= 72 &&
        ['tessellation', 'facets', 'mesh', 'display', 'cgr'].some((k) => lower.includes(k))
      ) {
        meshData = parseRawTriangles(content) || undefined;
      }
    }
  } catch {
    isValidOle = false;
  }

  const sw2015 = await detectSw2015Info(bytes);

  let notice = '';
  if (!meshData) {
    if (sw2015.isSw2015Plus) {
      notice =
        '此檔案為 SolidWorks 2015+ 新版專有加密二進位容器格式' +
        (sw2015.parasolidVersion ? `（${sw2015.parasolidVersion}）` : '') +
        '，其 3D B-Rep 幾何與預覽串流受 Dassault Systèmes 商業專利格式保護，開源解析器無法直接解壓網格。' +
        '建議於 SolidWorks 中另存為 .STEP / .IGES（3D 實體）、.STL / .GLB（3D 網格）或 .DWG / .DXF（2D 圖面）即可完整檢視。';
    } else if (!isValidOle) {
      notice = '無法識別此 SolidWorks 檔案結構，請確認檔案是否完整或已損毀。';
    } else {
      notice = '此 OLE2 複合文件未包含可直接渲染的三角網格串流（僅解析出檔案中繼資料）。';
    }
  }

  return {
    filename,
    format: format as SupportedCadFormat,
    category: 'solidworks',
    layers: {
      SolidWorks_Part: {
        name: 'SolidWorks_Part',
        color: '#8fa8c0',
        is_on: true,
        is_locked: false
      }
    },
    bounds: {
      min: [-50, -50, -50],
      max: [50, 50, 50],
      center: [0, 0, 0],
      size: [100, 100, 100]
    },
    statistics: { layer_count: 1 },
    entities: {},
    solidworksData: {
      is_valid_ole: isValidOle,
      is_sw_2015_plus: sw2015.isSw2015Plus,
      parasolid_version: sw2015.parasolidVersion,
      file_size: bytes.length,
      notice,
      format_description: typeDesc,
      metadata: {
        title: '',
        author: '',
        subject: '',
        keywords: '',
        comments: '',
        last_saved_by: '',
        create_time: '',
        last_saved_time: '',
        streams
      },
      has_preview: Boolean(previewUrl),
      preview_url: previewUrl,
      mesh_available: Boolean(meshData),
      mesh_data: meshData
    }
  };
}
