import JSZip from 'jszip';
import type { CadModelData, SupportedCadFormat } from '../../types/cad';
import { uint8ToBase64 } from './cadMath';

export async function parseDwfClientSide(
  buffer: ArrayBuffer,
  filename: string,
  format: 'dwf' | 'dwfx'
): Promise<CadModelData> {
  let isValidZip = false;
  let has3d = false;
  let hasThumbnail = false;
  let previewUrl: string | undefined;
  const sheets: string[] = [];
  let fileCount = 0;

  try {
    const zip = await JSZip.loadAsync(buffer);
    isValidZip = true;
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    fileCount = entries.length;

    for (const entry of entries) {
      const name = entry.name;
      const low = name.toLowerCase();
      if (low.includes('w3d') || low.includes('3d')) {
        has3d = true;
      }
      if (low.includes('sheet') || low.includes('page') || low.endsWith('.w2d') || low.endsWith('.fpage')) {
        sheets.push(name);
      }
      const isImg =
        low.endsWith('.png') || low.endsWith('.jpg') || low.endsWith('.jpeg') || low.endsWith('.bmp');
      if (low.includes('thumb') || low.includes('preview')) {
        hasThumbnail = true;
        if (!previewUrl && isImg) {
          const bytes = await entry.async('uint8array');
          const mime = low.endsWith('.png')
            ? 'image/png'
            : low.endsWith('.bmp')
              ? 'image/bmp'
              : 'image/jpeg';
          previewUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
        }
      }
    }
  } catch {
    isValidZip = false;
  }

  return {
    filename,
    format: format as SupportedCadFormat,
    category: 'autocad_package',
    layers: {
      DWF_Package: {
        name: 'DWF_Package',
        color: '#38bdf8',
        is_on: true,
        is_locked: false
      }
    },
    bounds: {
      min: [-50, -50, 0],
      max: [50, 50, 0],
      center: [0, 0, 0],
      size: [100, 100, 0]
    },
    statistics: { layer_count: 1 },
    entities: {},
    dwfData: {
      is_valid_container: isValidZip,
      has_3d_model: has3d,
      sheet_count: sheets.length,
      sheets,
      has_thumbnail: hasThumbnail,
      preview_url: previewUrl,
      files_in_package: fileCount
    }
  };
}
