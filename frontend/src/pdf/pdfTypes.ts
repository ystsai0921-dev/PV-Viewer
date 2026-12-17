export interface PdfSourceDoc {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  badgeColor: string;
}

export interface PdfHighlightEdit {
  id: string;
  /** Normalized 0..1 coordinates relative to the visual page (top-left origin) */
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  opacity: number;
}

export interface PdfMosaicEdit {
  id: string;
  /** Normalized 0..1 coordinates relative to the visual page (top-left origin) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixel block size at export resolution */
  blockSize: number;
}

export interface PdfTextEdit {
  id: string;
  /** Normalized 0..1 coordinates relative to the visual page (top-left origin) */
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fontSizePt: number;
  color: string;
  bgColor: string;
  hasWhiteout: boolean;
  vertical?: boolean;
  isWatermark?: boolean;
  opacity?: number;
  angle?: number;
  repeatTile?: boolean;
  tileGap?: number;
}

export interface PdfPoint {
  x: number;
  y: number;
}

export interface PdfEraseEdit {
  id: string;
  /** Normalized 0..1 polygon vertices relative to the visual page (top-left origin) */
  points: PdfPoint[];
  color: string;
}

export interface PdfPageEdits {
  highlights: PdfHighlightEdit[];
  mosaics: PdfMosaicEdit[];
  texts: PdfTextEdit[];
  erases?: PdfEraseEdit[];
}

export interface PdfWatermarkConfig {
  enabled: boolean;
  text: string;
  color: string;
  opacity: number;
  fontSizePt: number;
  angle: number;
  layout: 'center' | 'tile';
}

export type PdfCompressionPreset = 'lossless' | 'smart' | 'standard' | 'strong' | 'custom';

export interface PdfCompressionConfig {
  enabled: boolean;
  preset: PdfCompressionPreset;
  /** Target rendering DPI for raster compression (72..300) */
  dpi: number;
  /** JPEG quality (0.3..0.95) */
  quality: number;
  /** Convert pages or embedded images to grayscale to further reduce size */
  grayscale: boolean;
}

export const PDF_COMPRESSION_PRESETS: Record<
  Exclude<PdfCompressionPreset, 'custom'>,
  { label: string; description: string; dpi: number; quality: number }
> = {
  lossless: {
    label: '無損最佳化',
    description: '保留向量與可選取文字，清除冗餘物件與壓縮串流',
    dpi: 150,
    quality: 0.85
  },
  smart: {
    label: '文字無損（僅壓圖片）',
    description: '保留向量文字、線條與可選取性，僅針對內嵌圖片與大容量物件壓縮',
    dpi: 150,
    quality: 0.72
  },
  standard: {
    label: '標準（整頁壓縮）',
    description: '整頁點陣化 150 DPI・品質 70%，畫質與檔案大小最佳平衡',
    dpi: 150,
    quality: 0.7
  },
  strong: {
    label: '強力（極小檔）',
    description: '整頁點陣化 110 DPI・品質 52%，適合大幅縮減掃描檔體積',
    dpi: 110,
    quality: 0.52
  }
};

export interface PdfPageItem {
  id: string;
  sourceId: string;
  sourceName: string;
  badgeColor: string;
  /** 0-based page index in the source PDF */
  pageIndex: number;
  /** Additional clockwise rotation in degrees (0, 90, 180, 270) */
  rotation: number;
  selected: boolean;
  edits?: PdfPageEdits;
}

export function countPageEdits(edits?: PdfPageEdits): number {
  if (!edits) return 0;
  return (
    edits.highlights.length +
    edits.mosaics.length +
    edits.texts.length +
    (edits.erases?.length ?? 0)
  );
}

export interface PdfFileGroup {
  source: PdfSourceDoc;
  pages: PdfPageItem[];
  /** Currently previewed 0-based index within `pages` on the collapsed file card */
  previewIdx: number;
}

export const PDF_SOURCE_BADGE_COLORS = [
  '#984848',
  '#2f7d68',
  '#6b5b95',
  '#9e6b43',
  '#3e6d8a',
  '#7c5c6b'
] as const;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
