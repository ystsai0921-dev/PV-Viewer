import { PDFDocument, degrees } from 'pdf-lib';
import type { PdfPageItem, PdfSourceDoc } from './pdfTypes';

export interface PageRangeParseResult {
  indices: number[];
  error: string | null;
}

/**
 * Parse a 1-based page range string such as "1-3, 5, 8-10" into unique 0-based indices.
 * Supports full-width commas/hyphens/tildes for CJK keyboard input convenience.
 */
export function parsePageRanges(expression: string, totalPages: number): PageRangeParseResult {
  const cleaned = expression
    .replace(/[，、；;]/g, ',')
    .replace(/[－–—～~]/g, '-')
    .trim();

  if (!cleaned) {
    return { indices: [], error: '請輸入頁碼範圍，例如：1-3, 5, 8-10' };
  }

  if (totalPages <= 0) {
    return { indices: [], error: '目前沒有可選取的頁面' };
  }

  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { indices: [], error: '頁碼格式無效' };
  }

  const selected = new Set<number>();

  for (const part of parts) {
    if (part.includes('-')) {
      const segs = part.split('-').map((s) => s.trim());
      if (segs.length !== 2) {
        return { indices: [], error: `無法解析區間「${part}」` };
      }
      const startNum = segs[0] === '' ? 1 : Number(segs[0]);
      const endNum = segs[1] === '' ? totalPages : Number(segs[1]);

      if (!Number.isInteger(startNum) || !Number.isInteger(endNum)) {
        return { indices: [], error: `區間「${part}」必須為正整數` };
      }
      if (startNum < 1 || endNum < 1 || startNum > totalPages || endNum > totalPages) {
        return { indices: [], error: `區間「${part}」超出總頁數範圍（1–${totalPages}）` };
      }

      const lo = Math.min(startNum, endNum);
      const hi = Math.max(startNum, endNum);
      for (let p = lo; p <= hi; p++) {
        selected.add(p - 1);
      }
    } else {
      const num = Number(part);
      if (!Number.isInteger(num)) {
        return { indices: [], error: `頁碼「${part}」必須為正整數` };
      }
      if (num < 1 || num > totalPages) {
        return { indices: [], error: `頁碼「${num}」超出總頁數範圍（1–${totalPages}）` };
      }
      selected.add(num - 1);
    }
  }

  return {
    indices: Array.from(selected).sort((a, b) => a - b),
    error: null
  };
}

/**
 * Inspect a PDF buffer using pdf-lib to validate structure and obtain its exact page count.
 */
export async function inspectPdfBytes(bytes: Uint8Array): Promise<{ pageCount: number }> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
    return { pageCount: doc.getPageCount() };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypted|password/i.test(msg)) {
      throw new Error('此 PDF 設有加密／密碼保護，請先解除密碼後再匯入。');
    }
    throw new Error(`無法解析 PDF 檔案（檔案可能損毀或格式不相容）：${msg}`);
  }
}

/**
 * Losslessly compose a new PDF from the ordered list of PdfPageItems.
 */
export async function composePdf(
  sources: Map<string, PdfSourceDoc>,
  pages: PdfPageItem[],
  options?: { title?: string }
): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error('請至少保留或選取 1 頁再進行匯出。');
  }

  const outDoc = await PDFDocument.create();
  const loadedSources = new Map<string, PDFDocument>();

  // Load each referenced source document only once
  for (const item of pages) {
    if (!loadedSources.has(item.sourceId)) {
      const src = sources.get(item.sourceId);
      if (!src) {
        throw new Error(`找不到來源 PDF 檔案（${item.sourceName}）`);
      }
      const parsed = await PDFDocument.load(src.bytes, { ignoreEncryption: false });
      loadedSources.set(item.sourceId, parsed);
    }
  }

  // Copy pages in exact order (batching consecutive runs from the same source for performance)
  let i = 0;
  while (i < pages.length) {
    const batchSourceId = pages[i].sourceId;
    const batchItems: PdfPageItem[] = [];
    while (i < pages.length && pages[i].sourceId === batchSourceId) {
      batchItems.push(pages[i]);
      i++;
    }

    const srcDoc = loadedSources.get(batchSourceId)!;
    const copiedPages = await outDoc.copyPages(
      srcDoc,
      batchItems.map((b) => b.pageIndex)
    );

    copiedPages.forEach((page, idx) => {
      const delta = ((batchItems[idx].rotation % 360) + 360) % 360;
      if (delta !== 0) {
        const currentAngle = page.getRotation().angle;
        page.setRotation(degrees((currentAngle + delta) % 360));
      }
      outDoc.addPage(page);
    });
  }

  outDoc.setProducer('PV Viewer PDF Workbench');
  outDoc.setCreator('PV Viewer (Eco Glisten Co., Ltd.)');
  if (options?.title) {
    outDoc.setTitle(options.title);
  }

  return await outDoc.save({ useObjectStreams: true });
}

/**
 * Download generated PDF bytes in the browser.
 */
export function triggerPdfDownload(bytes: Uint8Array, rawFilename: string): void {
  const safeBase = rawFilename.trim().replace(/[<>:"/\\|?*]+/g, '_') || 'pv_viewer_merged';
  const filename = safeBase.toLowerCase().endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
