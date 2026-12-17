import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  rgb,
  type PDFPage
} from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  PdfCompressionConfig,
  PdfEraseEdit,
  PdfMosaicEdit,
  PdfPageItem,
  PdfSourceDoc,
  PdfWatermarkConfig
} from './pdfTypes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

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

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(r, g, b);
}

/**
 * Render Traditional Chinese / Unicode text onto a high-DPI transparent PNG
 * so it embeds cleanly in pdf-lib without a 15 MB external font file and works 100% offline.
 */
function renderTextToPngBytes(
  text: string,
  fontSizePt: number,
  color: string,
  maxWidthPt?: number,
  vertical = false
): { pngBytes: Uint8Array; widthPt: number; heightPt: number } {
  const dpiScale = 4;
  const fontPx = Math.max(8, fontSizePt) * dpiScale;
  const lineHeightPx = fontPx * 1.28;
  const fontFamily = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Heiti TC", sans-serif';

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = `600 ${fontPx}px ${fontFamily}`;

  const padPx = Math.ceil(fontPx * 0.25);

  if (vertical) {
    const rawCols = text.split(/\r?\n/);
    const cols = rawCols.length > 0 ? rawCols : [''];
    const colWidthPx = fontPx * 1.28;
    const isAsciiChar = (ch: string) => /^[\x20-\x7E]$/.test(ch);

    const colHeights = cols.map((col) => {
      let h = 0;
      for (const ch of col) {
        h += isAsciiChar(ch) ? Math.max(fontPx * 0.5, mCtx.measureText(ch).width) : fontPx * 1.12;
      }
      return h;
    });

    const maxColH = Math.max(fontPx, ...colHeights);
    const canvasW = Math.max(16, Math.ceil(cols.length * colWidthPx + padPx * 2));
    const canvasH = Math.max(16, Math.ceil(maxColH + padPx * 2));

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvasW, canvasH);
    ctx.font = `600 ${fontPx}px ${fontFamily}`;
    ctx.fillStyle = color;

    cols.forEach((col, colIdx) => {
      // vertical-rl: first column starts on the right
      const colCenterX = padPx + (cols.length - 1 - colIdx) * colWidthPx + colWidthPx / 2;
      let cursorY = padPx;
      for (const ch of col) {
        if (isAsciiChar(ch)) {
          const advance = Math.max(fontPx * 0.5, mCtx.measureText(ch).width);
          if (ch !== ' ') {
            ctx.save();
            ctx.translate(colCenterX, cursorY + advance / 2);
            ctx.rotate(Math.PI / 2);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(ch, 0, 0);
            ctx.restore();
          }
          cursorY += advance;
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(ch, colCenterX, cursorY);
          cursorY += fontPx * 1.12;
        }
      }
    });

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const pngBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      pngBytes[i] = binary.charCodeAt(i);
    }
    canvas.width = 0;
    canvas.height = 0;
    measureCanvas.width = 0;
    measureCanvas.height = 0;

    return {
      pngBytes,
      widthPt: canvasW / dpiScale,
      heightPt: canvasH / dpiScale
    };
  }

  const rawLines = text.split(/\r?\n/);
  const wrappedLines: string[] = [];
  const maxWidthPx = maxWidthPt ? Math.max(40, maxWidthPt * dpiScale) : Infinity;

  for (const rawLine of rawLines) {
    if (!Number.isFinite(maxWidthPx) || mCtx.measureText(rawLine).width <= maxWidthPx) {
      wrappedLines.push(rawLine);
      continue;
    }
    let current = '';
    for (const ch of rawLine) {
      const candidate = current + ch;
      if (current && mCtx.measureText(candidate).width > maxWidthPx) {
        wrappedLines.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) wrappedLines.push(current);
  }

  const lines = wrappedLines.length > 0 ? wrappedLines : [''];
  let maxMeasuredW = 0;
  for (const line of lines) {
    maxMeasuredW = Math.max(maxMeasuredW, mCtx.measureText(line).width);
  }

  const canvasW = Math.max(16, Math.ceil(maxMeasuredW + padPx * 2));
  const canvasH = Math.max(16, Math.ceil(lines.length * lineHeightPx + padPx * 2));

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.font = `600 ${fontPx}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';

  lines.forEach((line, idx) => {
    ctx.fillText(line, padPx, padPx + idx * lineHeightPx);
  });

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const pngBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    pngBytes[i] = binary.charCodeAt(i);
  }

  canvas.width = 0;
  canvas.height = 0;
  measureCanvas.width = 0;
  measureCanvas.height = 0;

  return {
    pngBytes,
    widthPt: canvasW / dpiScale,
    heightPt: canvasH / dpiScale
  };
}

/**
 * Render a PDF page via PDF.js at high DPI and apply irreversible polygon erasures
 * and pixel-level mosaic over all redacted regions.
 */
async function renderSanitizedPage(
  sourceBytes: Uint8Array,
  pageIndex: number,
  additionalRotationDeg: number,
  erases: PdfEraseEdit[],
  mosaics: PdfMosaicEdit[]
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number }> {
  const dataCopy = sourceBytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    useSystemFonts: true
  });

  try {
    const doc = await loadingTask.promise;
    const page = await doc.getPage(pageIndex + 1);
    const totalRot = (((page.rotate || 0) + additionalRotationDeg) % 360 + 360) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: totalRot });
    const maxDim = Math.max(baseVp.width, baseVp.height, 1);
    const exportScale = Math.min(2.6, Math.max(1.5, 2100 / maxDim));
    const vp = page.getViewport({ scale: exportScale, rotation: totalRot });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('無法建立馬賽克畫布');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      canvas,
      viewport: vp
    }).promise;
    page.cleanup();

    // Erase each polygon/rectangle region directly in the rasterized pixels
    for (const er of erases) {
      if (er.points.length < 3) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(er.points[0].x * canvas.width, er.points[0].y * canvas.height);
      for (let k = 1; k < er.points.length; k++) {
        ctx.lineTo(er.points[k].x * canvas.width, er.points[k].y * canvas.height);
      }
      ctx.closePath();
      ctx.fillStyle = er.color || '#ffffff';
      ctx.fill();
      ctx.restore();
    }

    // Pixelate each mosaic rectangle directly in the rasterized pixels
    for (const m of mosaics) {
      const rx = Math.max(0, Math.floor(m.x * canvas.width));
      const ry = Math.max(0, Math.floor(m.y * canvas.height));
      const rw = Math.min(canvas.width - rx, Math.ceil(m.w * canvas.width));
      const rh = Math.min(canvas.height - ry, Math.ceil(m.h * canvas.height));
      if (rw <= 0 || rh <= 0) continue;

      const step = Math.max(8, Math.round(m.blockSize * exportScale));
      const imgData = ctx.getImageData(rx, ry, rw, rh);
      const data = imgData.data;

      for (let by = 0; by < rh; by += step) {
        const bh = Math.min(step, rh - by);
        for (let bx = 0; bx < rw; bx += step) {
          const bw = Math.min(step, rw - bx);
          let rSum = 0;
          let gSum = 0;
          let bSum = 0;
          let count = 0;

          for (let py = by; py < by + bh; py++) {
            const rowOffset = py * rw * 4;
            for (let px = bx; px < bx + bw; px++) {
              const idx = rowOffset + px * 4;
              rSum += data[idx];
              gSum += data[idx + 1];
              bSum += data[idx + 2];
              count++;
            }
          }

          if (count > 0) {
            const rAvg = Math.round(rSum / count);
            const gAvg = Math.round(gSum / count);
            const bAvg = Math.round(bSum / count);
            ctx.fillStyle = `rgb(${rAvg}, ${gAvg}, ${bAvg})`;
            ctx.fillRect(rx + bx, ry + by, bw, bh);
          }
        }
      }
    }

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const pngBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      pngBytes[i] = binary.charCodeAt(i);
    }

    canvas.width = 0;
    canvas.height = 0;

    return {
      pngBytes,
      widthPt: baseVp.width,
      heightPt: baseVp.height
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Convert visual (top-left normalized 0..1) rectangle to MediaBox coordinates,
 * accounting for page rotation (0, 90, 180, 270 CW).
 */
function visualRectToMediaBox(
  nx: number,
  ny: number,
  nw: number,
  nh: number,
  page: PDFPage
): { x: number; y: number; width: number; height: number; rotDeg: number } {
  const { x: mx, y: my, width: mw, height: mh } = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;

  if (rot === 90) {
    return {
      x: mx + ny * mw,
      y: my + nx * mh,
      width: nh * mw,
      height: nw * mh,
      rotDeg: 90
    };
  }
  if (rot === 180) {
    return {
      x: mx + (1 - nx - nw) * mw,
      y: my + ny * mh,
      width: nw * mw,
      height: nh * mh,
      rotDeg: 180
    };
  }
  if (rot === 270) {
    return {
      x: mx + (1 - ny - nh) * mw,
      y: my + (1 - nx - nw) * mh,
      width: nh * mw,
      height: nw * mh,
      rotDeg: 270
    };
  }

  return {
    x: mx + nx * mw,
    y: my + (1 - ny - nh) * mh,
    width: nw * mw,
    height: nh * mh,
    rotDeg: 0
  };
}

/**
 * Draw an upright visual-coordinate image (e.g. CJK text or watermark) onto a potentially rotated PDF page.
 */
function drawVisualImage(
  page: PDFPage,
  embeddedImage: Awaited<ReturnType<PDFDocument['embedPng']>>,
  nx: number,
  ny: number,
  imgWVisualPt: number,
  imgHVisualPt: number,
  opacity: number,
  extraVisualRotateDeg = 0
) {
  const { x: mx, y: my, width: mw, height: mh } = page.getCropBox();
  const pageRot = ((page.getRotation().angle % 360) + 360) % 360;
  const visualW = pageRot === 90 || pageRot === 270 ? mh : mw;
  const visualH = pageRot === 90 || pageRot === 270 ? mw : mh;

  const cxVisual = nx * visualW;
  const cyVisual = ny * visualH;

  // Map visual center point to MediaBox coordinates
  let mxCenter = mx + cxVisual;
  let myCenter = my + (visualH - cyVisual);
  if (pageRot === 90) {
    mxCenter = mx + cyVisual;
    myCenter = my + cxVisual;
  } else if (pageRot === 180) {
    mxCenter = mx + (visualW - cxVisual);
    myCenter = my + cyVisual;
  } else if (pageRot === 270) {
    mxCenter = mx + (visualW - cyVisual);
    myCenter = my + (visualH - cxVisual);
  }

  // Rotation around bottom-left corner of drawn image
  const totalAngleDeg = (pageRot + extraVisualRotateDeg) % 360;
  const rad = (totalAngleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Offset so that the image's center lands at (mxCenter, myCenter)
  const dx = imgWVisualPt / 2;
  const dy = imgHVisualPt / 2;
  const xOrigin = mxCenter - (dx * cos - dy * sin);
  const yOrigin = myCenter - (dx * sin + dy * cos);

  page.drawImage(embeddedImage, {
    x: xOrigin,
    y: yOrigin,
    width: imgWVisualPt,
    height: imgHVisualPt,
    opacity,
    rotate: degrees(totalAngleDeg)
  });
}

/**
 * Losslessly compose (and apply highlights, true mosaics, text overlays, and watermarks)
 * into a new PDF from the ordered list of PdfPageItems.
 */
export async function composePdf(
  sources: Map<string, PdfSourceDoc>,
  pages: PdfPageItem[],
  options?: { title?: string; watermark?: PdfWatermarkConfig }
): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error('請至少保留或選取 1 頁再進行匯出。');
  }

  const wm = options?.watermark;
  const hasWatermark = Boolean(wm?.enabled && wm.text.trim());

  // Fast-path: single unmodified source PDF in original order with no edits/rotations/watermark
  if (!hasWatermark) {
    const firstSrc = sources.get(pages[0].sourceId);
    if (
      firstSrc &&
      pages.length === firstSrc.pageCount &&
      pages.every(
        (p, idx) =>
          p.sourceId === firstSrc.id &&
          p.pageIndex === idx &&
          ((p.rotation % 360) + 360) % 360 === 0 &&
          !(p.edits?.highlights.length) &&
          !(p.edits?.mosaics.length) &&
          !(p.edits?.texts.length) &&
          !(p.edits?.erases?.length)
      )
    ) {
      return firstSrc.bytes;
    }
  }

  const outDoc = await PDFDocument.create();
  const loadedSources = new Map<string, PDFDocument>();
  let asciiFont: Awaited<ReturnType<PDFDocument['embedFont']>> | null = null;

  const getAsciiFont = async () => {
    if (!asciiFont) {
      asciiFont = await outDoc.embedFont(StandardFonts.HelveticaBold);
    }
    return asciiFont;
  };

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

  // Batch copyPages once per source document so pdf-lib shares embedded fonts, images, and XObjects
  // across all pages from the same source instead of duplicating them on every page.
  const batchIndicesBySource = new Map<string, number[]>();
  for (const item of pages) {
    const erases = item.edits?.erases ?? [];
    const mosaics = item.edits?.mosaics ?? [];
    if (erases.length > 0 || mosaics.length > 0) continue;
    let list = batchIndicesBySource.get(item.sourceId);
    if (!list) {
      list = [];
      batchIndicesBySource.set(item.sourceId, list);
    }
    list.push(item.pageIndex);
  }

  const copiedPagesBySource = new Map<string, PDFPage[]>();
  const copiedCursorBySource = new Map<string, number>();
  for (const [sourceId, indices] of batchIndicesBySource.entries()) {
    const srcDoc = loadedSources.get(sourceId)!;
    const copiedList = await outDoc.copyPages(srcDoc, indices);
    copiedPagesBySource.set(sourceId, copiedList);
    copiedCursorBySource.set(sourceId, 0);
  }

  // Pre-render watermark PNG once if enabled
  let watermarkPngCache: {
    embedded: Awaited<ReturnType<PDFDocument['embedPng']>>;
    widthPt: number;
    heightPt: number;
  } | null = null;

  if (hasWatermark && wm) {
    const { pngBytes, widthPt, heightPt } = renderTextToPngBytes(
      wm.text.trim(),
      wm.fontSizePt,
      wm.color
    );
    const embedded = await outDoc.embedPng(pngBytes);
    watermarkPngCache = { embedded, widthPt, heightPt };
  }

  for (const item of pages) {
    const srcMeta = sources.get(item.sourceId)!;
    const erases = item.edits?.erases ?? [];
    const mosaics = item.edits?.mosaics ?? [];
    let outPage: PDFPage;

    if (erases.length > 0 || mosaics.length > 0) {
      // True secure redaction/erasure: rasterize at high DPI, apply erases & pixel mosaic, embed as clean page
      const { pngBytes, widthPt, heightPt } = await renderSanitizedPage(
        srcMeta.bytes,
        item.pageIndex,
        item.rotation,
        erases,
        mosaics
      );
      const img = await outDoc.embedPng(pngBytes);
      outPage = outDoc.addPage([widthPt, heightPt]);
      outPage.drawImage(img, { x: 0, y: 0, width: widthPt, height: heightPt });
    } else {
      const copiedList = copiedPagesBySource.get(item.sourceId)!;
      const cursor = copiedCursorBySource.get(item.sourceId) ?? 0;
      const copied = copiedList[cursor];
      copiedCursorBySource.set(item.sourceId, cursor + 1);
      const delta = ((item.rotation % 360) + 360) % 360;
      if (delta !== 0) {
        const currentAngle = copied.getRotation().angle;
        copied.setRotation(degrees((currentAngle + delta) % 360));
      }
      outPage = outDoc.addPage(copied);
    }

    // 1. Vector Highlights
    for (const hl of item.edits?.highlights ?? []) {
      const box = visualRectToMediaBox(hl.x, hl.y, hl.w, hl.h, outPage);
      outPage.drawRectangle({
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        color: hexToRgb(hl.color),
        opacity: hl.opacity
      });
    }

    // 2. Text Whiteouts & Text Overlays (supports Traditional Chinese)
    const { width: mw, height: mh } = outPage.getCropBox();
    const pageRot = ((outPage.getRotation().angle % 360) + 360) % 360;
    const visualW = pageRot === 90 || pageRot === 270 ? mh : mw;
    const visualH = pageRot === 90 || pageRot === 270 ? mw : mh;

    for (const txt of item.edits?.texts ?? []) {
      const isWm = Boolean(txt.isWatermark);
      if (txt.hasWhiteout && !isWm) {
        const box = visualRectToMediaBox(txt.x, txt.y, txt.w, txt.h, outPage);
        outPage.drawRectangle({
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          color: hexToRgb(txt.bgColor),
          opacity: 1
        });
      }

      if (txt.text.trim()) {
        if (isWm) {
          const { pngBytes, widthPt, heightPt } = renderTextToPngBytes(
            txt.text,
            txt.fontSizePt,
            txt.color,
            undefined,
            Boolean(txt.vertical)
          );
          const embedded = await outDoc.embedPng(pngBytes);
          const wmOpacity = Math.min(1, Math.max(0.05, txt.opacity ?? 0.28));
          const wmAngle = txt.angle ?? 0;

          if (txt.repeatTile) {
            const gapPt = Math.max(10, txt.tileGap ?? 80);
            const rad = (Math.abs(wmAngle) * Math.PI) / 180;
            const rotW = Math.abs(widthPt * Math.cos(rad)) + Math.abs(heightPt * Math.sin(rad));
            const rotH = Math.abs(widthPt * Math.sin(rad)) + Math.abs(heightPt * Math.cos(rad));
            const stepX = Math.max(24, rotW + gapPt);
            const stepY = Math.max(24, rotH + gapPt);

            for (let yPt = stepY / 2; yPt < visualH + stepY / 2; yPt += stepY) {
              for (let xPt = stepX / 2; xPt < visualW + stepX / 2; xPt += stepX) {
                drawVisualImage(
                  outPage,
                  embedded,
                  xPt / visualW,
                  yPt / visualH,
                  widthPt,
                  heightPt,
                  wmOpacity,
                  wmAngle
                );
              }
            }
          } else {
            const cxNorm = txt.x + txt.w / 2;
            const cyNorm = txt.y + txt.h / 2;
            drawVisualImage(outPage, embedded, cxNorm, cyNorm, widthPt, heightPt, wmOpacity, wmAngle);
          }
        } else {
          const isPureAscii = /^[\x20-\x7E\r\n]+$/.test(txt.text) && !txt.text.includes('\n');
          if (isPureAscii && pageRot === 0 && !txt.vertical) {
            const font = await getAsciiFont();
            const box = visualRectToMediaBox(txt.x, txt.y, txt.w, txt.h, outPage);
            outPage.drawText(txt.text, {
              x: box.x + 3,
              y: box.y + Math.max(2, box.height - txt.fontSizePt - 2),
              size: txt.fontSizePt,
              font,
              color: hexToRgb(txt.color)
            });
          } else {
            const { pngBytes, widthPt, heightPt } = renderTextToPngBytes(
              txt.text,
              txt.fontSizePt,
              txt.color,
              undefined,
              Boolean(txt.vertical)
            );
            const embedded = await outDoc.embedPng(pngBytes);
            const cxNorm = txt.x + (widthPt / visualW) / 2;
            const cyNorm = txt.y + (heightPt / visualH) / 2;
            drawVisualImage(outPage, embedded, cxNorm, cyNorm, widthPt, heightPt, 1, 0);
          }
        }
      }
    }

    // 3. Watermark (center or 3x3 tiled)
    if (wm?.enabled && watermarkPngCache) {
      const { embedded, widthPt, heightPt } = watermarkPngCache;
      if (wm.layout === 'tile') {
        const anchors = [0.2, 0.5, 0.8];
        for (const ay of anchors) {
          for (const ax of anchors) {
            drawVisualImage(
              outPage,
              embedded,
              ax,
              ay,
              widthPt,
              heightPt,
              wm.opacity,
              wm.angle
            );
          }
        }
      } else {
        drawVisualImage(
          outPage,
          embedded,
          0.5,
          0.5,
          widthPt,
          heightPt,
          wm.opacity,
          wm.angle
        );
      }
    }
  }

  outDoc.setProducer('PV Viewer PDF Workbench');
  outDoc.setCreator('PV Viewer (Eco Glisten Co., Ltd.)');
  if (options?.title) {
    outDoc.setTitle(options.title);
  }

  return await outDoc.save({ useObjectStreams: true });
}

export interface PdfCompressionResult {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  keptOriginal: boolean;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (blob) {
          try {
            const buf = await blob.arrayBuffer();
            resolve(new Uint8Array(buf));
            return;
          } catch (err) {
            reject(err);
            return;
          }
        }
        try {
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const base64 = dataUrl.split(',')[1];
          const binary = atob(base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
          }
          resolve(bytes);
        } catch (err) {
          reject(err);
        }
      },
      'image/jpeg',
      quality
    );
  });
}

function applyGrayscaleToCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): void {
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  for (let p = 0; p < data.length; p += 4) {
    const lum = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    data[p] = lum;
    data[p + 1] = lum;
    data[p + 2] = lum;
  }
  ctx.putImageData(imgData, 0, 0);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Reverse PNG row predictor filtering (PDF DecodeParms /Predictor 10..15) for 8-bpc images.
 */
function unfilterPngPredictor(
  raw: Uint8Array,
  width: number,
  height: number,
  channels: number
): Uint8Array | null {
  const rowBytes = width * channels;
  const stride = rowBytes + 1;
  if (raw.length < height * stride) return null;

  const out = new Uint8Array(height * rowBytes);
  const bpp = channels;

  for (let y = 0; y < height; y++) {
    const filterType = raw[y * stride];
    const inRow = y * stride + 1;
    const outRow = y * rowBytes;
    const prevRow = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const val = raw[inRow + x];
      const left = x >= bpp ? out[outRow + x - bpp] : 0;
      const up = y > 0 ? out[prevRow + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[prevRow + x - bpp] : 0;

      if (filterType === 0) {
        out[outRow + x] = val;
      } else if (filterType === 1) {
        out[outRow + x] = (val + left) & 0xff;
      } else if (filterType === 2) {
        out[outRow + x] = (val + up) & 0xff;
      } else if (filterType === 3) {
        out[outRow + x] = (val + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        out[outRow + x] = (val + paethPredictor(left, up, upLeft)) & 0xff;
      } else {
        return null;
      }
    }
  }

  return out;
}

/**
 * Compress bytes using zlib-wrapped DEFLATE (RFC 1950), matching PDF /FlateDecode.
 */
async function deflateZlibBytes(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    void writer.write(copy).then(() => writer.close());

    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLen += value.byteLength;
      }
    }

    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  } catch {
    return null;
  }
}

async function decodeJpegBlobToCanvas(
  jpegBytes: Uint8Array,
  maxDim: number,
  grayscale: boolean
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number } | null> {
  const copy = new Uint8Array(jpegBytes.byteLength);
  copy.set(jpegBytes);
  const blob = new Blob([copy], { type: 'image/jpeg' });

  let srcW = 0;
  let srcH = 0;
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob);
      srcW = bitmap.width;
      srcH = bitmap.height;
    } else {
      objectUrl = URL.createObjectURL(blob);
      imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('JPEG decode failed'));
        img.src = objectUrl!;
      });
      srcW = imgEl.naturalWidth;
      srcH = imgEl.naturalHeight;
    }

    if (srcW <= 0 || srcH <= 0) return null;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    } else if (imgEl) {
      ctx.drawImage(imgEl, 0, 0, targetW, targetH);
    }

    if (grayscale) {
      applyGrayscaleToCanvas(canvas, ctx);
    }

    return { canvas, width: targetW, height: targetH };
  } catch {
    return null;
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function decodeRawPixelsToCanvas(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3,
  maxDim: number,
  grayscale: boolean
): { canvas: HTMLCanvasElement; width: number; height: number } | null {
  const expected = width * height * channels;
  if (pixels.length < expected) return null;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext('2d', { alpha: false });
  if (!srcCtx) return null;

  const imgData = srcCtx.createImageData(width, height);
  const dst = imgData.data;

  if (channels === 1) {
    for (let i = 0, p = 0; i < width * height; i++, p += 4) {
      const g = pixels[i];
      dst[p] = g;
      dst[p + 1] = g;
      dst[p + 2] = g;
      dst[p + 3] = 255;
    }
  } else if (grayscale) {
    for (let i = 0, p = 0; i < expected; i += 3, p += 4) {
      const lum = Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]);
      dst[p] = lum;
      dst[p + 1] = lum;
      dst[p + 2] = lum;
      dst[p + 3] = 255;
    }
  } else {
    for (let i = 0, p = 0; i < expected; i += 3, p += 4) {
      dst[p] = pixels[i];
      dst[p + 1] = pixels[i + 1];
      dst[p + 2] = pixels[i + 2];
      dst[p + 3] = 255;
    }
  }

  srcCtx.putImageData(imgData, 0, 0);

  const scale = Math.min(1, maxDim / Math.max(width, height));
  if (scale >= 0.999) {
    return { canvas: srcCanvas, width, height };
  }

  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));
  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = targetW;
  dstCanvas.height = targetH;
  const dstCtx = dstCanvas.getContext('2d', { alpha: false });
  if (!dstCtx) {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    return null;
  }

  dstCtx.fillStyle = '#ffffff';
  dstCtx.fillRect(0, 0, targetW, targetH);
  dstCtx.imageSmoothingEnabled = true;
  dstCtx.imageSmoothingQuality = 'high';
  dstCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  srcCanvas.width = 0;
  srcCanvas.height = 0;
  return { canvas: dstCanvas, width: targetW, height: targetH };
}

function getStreamFilterNames(dict: PDFDict, context: PDFDocument['context']): PDFName[] | null {
  const filterObj = dict.lookup(PDFName.of('Filter'));
  if (!filterObj) return [];
  if (filterObj instanceof PDFName) return [filterObj];
  if (filterObj instanceof PDFArray) {
    const names: PDFName[] = [];
    for (let i = 0; i < filterObj.size(); i++) {
      const item = context.lookup(filterObj.get(i));
      if (!(item instanceof PDFName)) return null;
      names.push(item);
    }
    return names;
  }
  return null;
}

function resolveImageColorChannels(
  dict: PDFDict,
  context: PDFDocument['context']
): 1 | 3 | null {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) {
    if (cs === PDFName.of('DeviceRGB')) return 3;
    if (cs === PDFName.of('DeviceGray')) return 1;
    return null;
  }
  if (cs instanceof PDFArray && cs.size() >= 2) {
    const kind = context.lookup(cs.get(0));
    if (kind === PDFName.of('ICCBased')) {
      const profile = context.lookup(cs.get(1));
      if (profile instanceof PDFRawStream) {
        const nObj = profile.dict.lookup(PDFName.of('N'));
        if (nObj instanceof PDFNumber) {
          const n = nObj.asNumber();
          if (n === 3) return 3;
          if (n === 1) return 1;
        }
      }
    }
  }
  return null;
}

function hasStandardDecodeArray(
  dict: PDFDict,
  channels: number,
  context: PDFDocument['context']
): boolean {
  const decodeObj = dict.lookup(PDFName.of('Decode'));
  if (!decodeObj) return true;
  if (!(decodeObj instanceof PDFArray)) return false;
  if (decodeObj.size() !== channels * 2) return false;
  for (let i = 0; i < channels; i++) {
    const dMin = context.lookup(decodeObj.get(i * 2));
    const dMax = context.lookup(decodeObj.get(i * 2 + 1));
    if (!(dMin instanceof PDFNumber) || !(dMax instanceof PDFNumber)) return false;
    if (dMin.asNumber() !== 0 || dMax.asNumber() !== 1) return false;
  }
  return true;
}

/**
 * Text-preserving smart compression:
 * Keeps all vector text, fonts, lines, CAD paths, and text selectability 100% intact.
 * Only downsamples & re-compresses embedded raster Image XObjects, strips unused page thumbnails,
 * Flate-compresses large uncompressed streams, and saves with compressed object streams.
 */
async function compressPdfSmart(
  inputBytes: Uint8Array,
  config: PdfCompressionConfig,
  originalBytes: number,
  options?: {
    title?: string;
    onProgress?: (current: number, total: number) => void;
  }
): Promise<PdfCompressionResult> {
  const srcDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: false });

  // Strip embedded page thumbnails (/Thumb) before copying so they are never carried over
  for (const srcPage of srcDoc.getPages()) {
    if (srcPage.node.has(PDFName.of('Thumb'))) {
      srcPage.node.delete(PDFName.of('Thumb'));
    }
  }

  const outDoc = await PDFDocument.create();
  const indices = srcDoc.getPageIndices();
  const copiedPages = await outDoc.copyPages(srcDoc, indices);
  for (const page of copiedPages) {
    outDoc.addPage(page);
  }

  const context = outDoc.context;
  const allObjects = context.enumerateIndirectObjects();

  // Protect any Image XObject referenced as an /SMask or /Mask (alpha/stencil masks must stay DeviceGray)
  const protectedMaskRefs = new Set<string>();
  for (const [, obj] of allObjects) {
    const dict = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null;
    if (!dict) continue;
    const smask = dict.get(PDFName.of('SMask'));
    if (smask instanceof PDFRef) protectedMaskRefs.add(smask.toString());
    const mask = dict.get(PDFName.of('Mask'));
    if (mask instanceof PDFRef) protectedMaskRefs.add(mask.toString());
  }

  const MIN_IMAGE_BYTES = 4096;
  const MIN_IMAGE_DIM = 32;
  const MIN_UNCOMPRESSED_STREAM_BYTES = 2048;
  const dpi = Math.min(300, Math.max(72, Math.round(config.dpi)));
  const quality = Math.min(0.95, Math.max(0.3, config.quality));
  const maxImageDim = Math.max(800, Math.min(2400, Math.round(1600 * (dpi / 150))));

  const imageCandidates: Array<{ ref: PDFRef; stream: PDFRawStream }> = [];
  const uncompressedCandidates: Array<{ ref: PDFRef; stream: PDFRawStream }> = [];

  for (const [ref, obj] of allObjects) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const subtype = dict.lookup(PDFName.of('Subtype'));

    if (subtype === PDFName.of('Image')) {
      if (protectedMaskRefs.has(ref.toString())) continue;
      if (obj.contents.byteLength < MIN_IMAGE_BYTES) continue;
      if (dict.lookup(PDFName.of('ImageMask')) === PDFBool.True) continue;
      if (dict.has(PDFName.of('Mask'))) continue;

      // Skip images whose SMask uses /Matte premultiplication to prevent edge halos after JPEG compression
      const smaskObj = dict.lookup(PDFName.of('SMask'));
      if (smaskObj instanceof PDFRawStream && smaskObj.dict.has(PDFName.of('Matte'))) {
        continue;
      }

      const wObj = dict.lookup(PDFName.of('Width'));
      const hObj = dict.lookup(PDFName.of('Height'));
      if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) continue;
      if (wObj.asNumber() < MIN_IMAGE_DIM || hObj.asNumber() < MIN_IMAGE_DIM) continue;

      imageCandidates.push({ ref, stream: obj });
    } else if (!dict.has(PDFName.of('Filter')) && obj.contents.byteLength >= MIN_UNCOMPRESSED_STREAM_BYTES) {
      const objType = dict.lookup(PDFName.of('Type'));
      if (
        objType === PDFName.of('Metadata') ||
        objType === PDFName.of('XRef') ||
        objType === PDFName.of('ObjStm')
      ) {
        continue;
      }
      uncompressedCandidates.push({ ref, stream: obj });
    }
  }

  const totalTasks = Math.max(1, imageCandidates.length + uncompressedCandidates.length);
  let completedTasks = 0;

  // 1. Compress embedded Image XObjects while leaving all vector text/lines untouched
  for (const { ref, stream } of imageCandidates) {
    completedTasks += 1;
    options?.onProgress?.(completedTasks, totalTasks);

    const dict = stream.dict;
    const filters = getStreamFilterNames(dict, context);
    if (!filters) continue;

    const channels = resolveImageColorChannels(dict, context);
    if (!channels) continue;
    if (!hasStandardDecodeArray(dict, channels, context)) continue;

    const bpcObj = dict.lookup(PDFName.of('BitsPerComponent'));
    const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
    if (bpc !== 8) continue;

    const width = (dict.lookup(PDFName.of('Width')) as PDFNumber).asNumber();
    const height = (dict.lookup(PDFName.of('Height')) as PDFNumber).asNumber();

    let rendered: { canvas: HTMLCanvasElement; width: number; height: number } | null = null;

    try {
      const isSingleJpeg = filters.length === 1 && filters[0] === PDFName.of('DCTDecode');
      const isDecodableRaw =
        filters.length === 0 ||
        filters.every(
          (f) =>
            f === PDFName.of('FlateDecode') ||
            f === PDFName.of('LZWDecode') ||
            f === PDFName.of('ASCII85Decode') ||
            f === PDFName.of('ASCIIHexDecode') ||
            f === PDFName.of('RunLengthDecode')
        );

      if (isSingleJpeg) {
        rendered = await decodeJpegBlobToCanvas(stream.contents, maxImageDim, config.grayscale);
      } else if (isDecodableRaw) {
        // Inspect /DecodeParms for PNG predictors
        let predictor = 1;
        const dpRaw = dict.lookup(PDFName.of('DecodeParms'));
        let dpDict: PDFDict | null = null;
        if (dpRaw instanceof PDFDict) {
          dpDict = dpRaw;
        } else if (dpRaw instanceof PDFArray && dpRaw.size() > 0) {
          const firstDp = context.lookup(dpRaw.get(0));
          if (firstDp instanceof PDFDict) dpDict = firstDp;
        }
        if (dpDict) {
          const predObj = dpDict.lookup(PDFName.of('Predictor'));
          if (predObj instanceof PDFNumber) {
            predictor = predObj.asNumber();
          }
        }

        // Skip TIFF predictor (2) or unknown predictors
        if (predictor !== 1 && (predictor < 10 || predictor > 15)) continue;

        let decodedBytes: Uint8Array;
        if (filters.length === 0) {
          decodedBytes = stream.contents;
        } else {
          decodedBytes = decodePDFRawStream(stream).decode();
        }

        if (predictor >= 10 && predictor <= 15) {
          const unfiltered = unfilterPngPredictor(decodedBytes, width, height, channels);
          if (!unfiltered) continue;
          decodedBytes = unfiltered;
        }

        rendered = decodeRawPixelsToCanvas(
          decodedBytes,
          width,
          height,
          channels,
          maxImageDim,
          config.grayscale
        );
      }

      if (!rendered) continue;

      const jpegBytes = await canvasToJpegBytes(rendered.canvas, quality);
      rendered.canvas.width = 0;
      rendered.canvas.height = 0;

      const shouldReplace = config.grayscale
        ? jpegBytes.byteLength <= stream.contents.byteLength
        : jpegBytes.byteLength < stream.contents.byteLength * 0.92;

      if (shouldReplace) {
        const newDict = dict.clone(context);
        newDict.set(PDFName.of('Type'), PDFName.of('XObject'));
        newDict.set(PDFName.of('Subtype'), PDFName.of('Image'));
        newDict.set(PDFName.of('Width'), PDFNumber.of(rendered.width));
        newDict.set(PDFName.of('Height'), PDFNumber.of(rendered.height));
        // HTMLCanvasElement JPEG output is always 3-component YCbCr/RGB
        newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        newDict.set(PDFName.of('Length'), PDFNumber.of(jpegBytes.byteLength));
        newDict.delete(PDFName.of('DecodeParms'));
        newDict.delete(PDFName.of('Decode'));
        newDict.delete(PDFName.of('ColorTransform'));
        newDict.delete(PDFName.of('F'));
        newDict.delete(PDFName.of('FFilter'));
        newDict.delete(PDFName.of('FDecodeParms'));

        context.assign(ref, PDFRawStream.of(newDict, jpegBytes));
      }
    } catch {
      if (rendered) {
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
      }
    }

    // Yield periodically so progress UI stays responsive
    if (completedTasks % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // 2. Flate-compress large uncompressed non-image streams (content streams, fonts, etc.)
  for (const { ref, stream } of uncompressedCandidates) {
    completedTasks += 1;
    options?.onProgress?.(completedTasks, totalTasks);

    const deflated = await deflateZlibBytes(stream.contents);
    if (deflated && deflated.byteLength < stream.contents.byteLength * 0.92) {
      const newDict = stream.dict.clone(context);
      newDict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
      newDict.set(PDFName.of('Length'), PDFNumber.of(deflated.byteLength));
      newDict.delete(PDFName.of('DecodeParms'));
      context.assign(ref, PDFRawStream.of(newDict, deflated));
    }
  }

  outDoc.setProducer('PV Viewer PDF Workbench');
  outDoc.setCreator('PV Viewer (Eco Glisten Co., Ltd.)');
  if (options?.title) {
    outDoc.setTitle(options.title);
  }

  const compressed = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
  if (compressed.byteLength < inputBytes.byteLength) {
    return {
      bytes: compressed,
      originalBytes,
      compressedBytes: compressed.byteLength,
      keptOriginal: false
    };
  }

  return {
    bytes: inputBytes,
    originalBytes,
    compressedBytes: inputBytes.byteLength,
    keptOriginal: true
  };
}

/**
 * Compress a PDF purely in the browser.
 * - `lossless`: rebuilds the document cleanly with object streams to strip unused objects.
 * - `smart`: preserves crisp vector text & lines; only compresses embedded raster images and large uncompressed streams.
 * - `standard` / `strong` / `custom`: rasterizes each page at the chosen DPI and JPEG quality
 *   (with optional grayscale conversion) while preserving exact physical page dimensions.
 * Always keeps the original bytes if compression does not reduce file size.
 */
export async function compressPdfBytes(
  inputBytes: Uint8Array,
  config: PdfCompressionConfig,
  options?: {
    title?: string;
    baselineBytes?: number;
    onProgress?: (current: number, total: number) => void;
  }
): Promise<PdfCompressionResult> {
  const originalBytes = options?.baselineBytes ?? inputBytes.byteLength;

  if (!config.enabled) {
    return {
      bytes: inputBytes,
      originalBytes,
      compressedBytes: inputBytes.byteLength,
      keptOriginal: true
    };
  }

  if (config.preset === 'lossless') {
    const srcDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: false });
    const outDoc = await PDFDocument.create();
    const indices = srcDoc.getPageIndices();
    const copied = await outDoc.copyPages(srcDoc, indices);
    for (const page of copied) {
      outDoc.addPage(page);
    }
    outDoc.setProducer('PV Viewer PDF Workbench');
    outDoc.setCreator('PV Viewer (Eco Glisten Co., Ltd.)');
    if (options?.title) {
      outDoc.setTitle(options.title);
    }
    const optimized = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
    const bestBytes = optimized.byteLength < inputBytes.byteLength ? optimized : inputBytes;
    return {
      bytes: bestBytes,
      originalBytes,
      compressedBytes: bestBytes.byteLength,
      keptOriginal: bestBytes.byteLength >= originalBytes
    };
  }

  if (config.preset === 'smart') {
    return compressPdfSmart(inputBytes, config, originalBytes, {
      title: options?.title,
      onProgress: options?.onProgress
    });
  }

  const dpi = Math.min(300, Math.max(72, Math.round(config.dpi)));
  const quality = Math.min(0.95, Math.max(0.3, config.quality));
  const MAX_CANVAS_DIM = 4096;

  const dataCopy = inputBytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    useSystemFonts: true
  });

  try {
    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const outDoc = await PDFDocument.create();

    for (let i = 0; i < totalPages; i++) {
      options?.onProgress?.(i + 1, totalPages);
      const page = await pdfDoc.getPage(i + 1);
      const baseVp = page.getViewport({ scale: 1 });
      const maxDim = Math.max(baseVp.width, baseVp.height, 1);
      const desiredScale = dpi / 72;
      const scale = Math.min(desiredScale, MAX_CANVAS_DIM / maxDim);
      const vp = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        page.cleanup();
        throw new Error('無法建立 PDF 壓縮畫布');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport: vp
      }).promise;
      page.cleanup();

      if (config.grayscale) {
        applyGrayscaleToCanvas(canvas, ctx);
      }

      const jpegBytes = await canvasToJpegBytes(canvas, quality);
      canvas.width = 0;
      canvas.height = 0;

      const embeddedJpg = await outDoc.embedJpg(jpegBytes);
      const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
      outPage.drawImage(embeddedJpg, {
        x: 0,
        y: 0,
        width: baseVp.width,
        height: baseVp.height
      });

      // Yield a tick so progress UI stays responsive on large PDFs
      await new Promise((r) => setTimeout(r, 0));
    }

    outDoc.setProducer('PV Viewer PDF Workbench');
    outDoc.setCreator('PV Viewer (Eco Glisten Co., Ltd.)');
    if (options?.title) {
      outDoc.setTitle(options.title);
    }

    const compressed = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
    if (compressed.byteLength < inputBytes.byteLength) {
      return {
        bytes: compressed,
        originalBytes,
        compressedBytes: compressed.byteLength,
        keptOriginal: false
      };
    }

    return {
      bytes: inputBytes,
      originalBytes,
      compressedBytes: inputBytes.byteLength,
      keptOriginal: true
    };
  } finally {
    await loadingTask.destroy();
  }
}

export interface PdfWritableFileHandle {
  name?: string;
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

export type PdfSaveTarget =
  | { mode: 'picker'; handle: PdfWritableFileHandle }
  | { mode: 'cancelled' }
  | { mode: 'fallback' };

type SavePickerWindow = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<PdfWritableFileHandle>;
};

export function sanitizePdfFilename(rawFilename: string): string {
  const safeBase = rawFilename.trim().replace(/[<>:"/\\|?*]+/g, '_') || 'pv_viewer_merged';
  return safeBase.toLowerCase().endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;
}

function toPdfBlob(bytes: Uint8Array): Blob {
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  return new Blob([blobBytes], { type: 'application/pdf' });
}

/**
 * Prompt the user to choose a save path via the File System Access API before composing.
 */
export async function promptPdfSaveTarget(rawFilename: string): Promise<PdfSaveTarget> {
  if (typeof window === 'undefined') return { mode: 'fallback' };
  const win = window as SavePickerWindow;
  if (typeof win.showSaveFilePicker !== 'function') {
    return { mode: 'fallback' };
  }
  try {
    const handle = await win.showSaveFilePicker({
      suggestedName: sanitizePdfFilename(rawFilename),
      types: [
        {
          description: 'PDF 文件',
          accept: { 'application/pdf': ['.pdf'] }
        }
      ]
    });
    return { mode: 'picker', handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { mode: 'cancelled' };
    }
    return { mode: 'fallback' };
  }
}

/**
 * Write generated PDF bytes directly to a user-chosen file handle.
 */
export async function savePdfToHandle(handle: PdfWritableFileHandle, bytes: Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(toPdfBlob(bytes));
  await writable.close();
}

/**
 * Download generated PDF bytes in the browser.
 */
export function triggerPdfDownload(bytes: Uint8Array, rawFilename: string): void {
  const filename = sanitizePdfFilename(rawFilename);
  const blob = toPdfBlob(bytes);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
