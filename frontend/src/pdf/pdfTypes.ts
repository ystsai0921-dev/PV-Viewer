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
