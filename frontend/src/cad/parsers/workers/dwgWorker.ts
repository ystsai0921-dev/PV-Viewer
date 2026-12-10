import type { SupportedCadFormat } from '../../../types/cad';
import { convertDwgDatabaseToCadModel, parseDwgClientSide } from '../clientDwgParser';
import { isBinaryDxf, parseDxfClientSide } from '../clientDxfParser';

interface ParseRequest {
  id: number;
  kind: 'dwg' | 'dxf';
  buffer: ArrayBuffer;
  filename: string;
  format: SupportedCadFormat;
  wasmBasePath: string;
}

self.onmessage = async (ev: MessageEvent<ParseRequest>) => {
  const { id, kind, buffer, filename, format, wasmBasePath } = ev.data;
  try {
    if (kind === 'dxf') {
      const bytes = new Uint8Array(buffer);
      if (isBinaryDxf(bytes)) {
        const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
        const libredwg = await LibreDwg.create(wasmBasePath);
        const ptr = libredwg.dwg_read_data(buffer, Dwg_File_Type.DXF);
        if (!ptr) {
          throw new Error('不支援此二進位 DXF 格式，建議另存為 ASCII DXF 或 DWG。');
        }
        let db;
        try {
          db = libredwg.convert(ptr);
        } finally {
          libredwg.dwg_free(ptr);
        }
        const data = convertDwgDatabaseToCadModel(db, filename, format);
        self.postMessage({ id, ok: true, data });
        return;
      }
      const data = parseDxfClientSide(bytes, filename, format);
      self.postMessage({ id, ok: true, data });
      return;
    }

    const data = await parseDwgClientSide(buffer, filename, format, wasmBasePath);
    self.postMessage({ id, ok: true, data });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
};
