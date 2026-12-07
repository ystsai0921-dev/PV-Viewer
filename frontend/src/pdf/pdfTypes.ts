export interface PdfSourceDoc {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  bytes: Uint8Array;
  badgeColor: string;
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
