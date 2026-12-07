import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  GripVertical,
  Loader2,
  RotateCw,
  Trash2
} from 'lucide-react';
import { countPageEdits, type PdfPageItem } from '../../pdf/pdfTypes';
import type { PdfThumbnailRenderer } from '../../pdf/pdfThumbnailRenderer';

interface PdfPageCardProps {
  page: PdfPageItem;
  displayIndex: number;
  totalPages: number;
  sourceBytes: Uint8Array | undefined;
  renderer: PdfThumbnailRenderer;
  isDragOver: boolean;
  isDraggingSelf: boolean;
  onToggleSelect: (index: number, shiftKey: boolean) => void;
  onEditPage: (pageId: string) => void;
  onRotate: (pageId: string) => void;
  onDelete: (pageId: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onDragStart: (index: number) => void;
  onDragOver: (index: number) => void;
  onDrop: (index: number) => void;
  onDragEnd: () => void;
}

export const PdfPageCard: React.FC<PdfPageCardProps> = ({
  page,
  displayIndex,
  totalPages,
  sourceBytes,
  renderer,
  isDragOver,
  isDraggingSelf,
  onToggleSelect,
  onEditPage,
  onRotate,
  onDelete,
  onMove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(() =>
    renderer.getCachedThumbnail(page.sourceId, page.pageIndex)
  );
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    if (thumbUrl || !sourceBytes) return;
    const el = cardRef.current;
    if (!el) return;

    let cancelled = false;
    let started = false;

    const startRender = () => {
      if (started) return;
      started = true;
      renderer
        .renderThumbnail(page.sourceId, sourceBytes, page.pageIndex)
        .then((url) => {
          if (!cancelled) {
            setThumbUrl(url);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRenderFailed(true);
          }
        });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          startRender();
        }
      },
      { rootMargin: '240px' }
    );

    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [page.sourceId, page.pageIndex, renderer, sourceBytes, thumbUrl]);

  const rotationNormalized = ((page.rotation % 360) + 360) % 360;
  const isSideways = rotationNormalized === 90 || rotationNormalized === 270;

  return (
    <div
      ref={cardRef}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(displayIndex));
        onDragStart(displayIndex);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        onDragOver(displayIndex);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onDrop(displayIndex);
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => onToggleSelect(displayIndex, e.shiftKey)}
      className={`group relative flex flex-col rounded-lg border transition-all cursor-pointer select-none overflow-hidden ${
        page.selected
          ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--toolbar-bg)]'
          : 'border-[var(--border-main)] hover:border-[var(--border-hover)] bg-[var(--card-bg)]'
      } ${isDragOver ? 'ring-2 ring-[var(--accent)] scale-[1.02]' : ''} ${
        isDraggingSelf ? 'opacity-45' : ''
      }`}
    >
      {/* Top Bar: Checkbox + Output Index + Quick Actions */}
      <div className="flex items-center justify-between px-2 py-1.5 border-b border-[var(--border-main)] bg-[var(--surface-recessed)] gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical
            className="w-3.5 h-3.5 text-[var(--text-secondary)] opacity-60 cursor-grab shrink-0"
            aria-hidden="true"
          />
          <span
            className={`w-4 h-4 rounded flex items-center justify-center border transition-colors shrink-0 ${
              page.selected
                ? 'bg-[var(--accent)] border-[var(--accent)] text-[#1f1515]'
                : 'border-[var(--border-hover)] bg-transparent'
            }`}
          >
            {page.selected && <Check className="w-3 h-3 stroke-[3]" />}
          </span>
          <span className="pdf-wb-caption font-semibold text-[var(--text-primary)]">
            #{displayIndex + 1}
          </span>
        </div>

        <div
          className="flex items-center gap-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="往前移一頁"
            disabled={displayIndex === 0}
            onClick={() => onMove(displayIndex, -1)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="往後移一頁"
            disabled={displayIndex === totalPages - 1}
            onClick={() => onMove(displayIndex, 1)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="編輯此頁（Highlight / 安全馬賽克 / 文字覆寫）"
            onClick={() => onEditPage(page.id)}
            className={`p-1 rounded hover:bg-[var(--btn-hover-bg)] cursor-pointer ${
              countPageEdits(page.edits) > 0
                ? 'text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="順時針旋轉 90°"
            onClick={() => onRotate(page.id)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="刪除此頁"
            onClick={() => onDelete(page.id)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-rose-400 hover:bg-[var(--btn-hover-bg)] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Thumbnail Preview Box */}
      <div className="relative flex items-center justify-center p-2.5 h-44 bg-black/15 overflow-hidden">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`${page.sourceName} 第 ${page.pageIndex + 1} 頁`}
            draggable={false}
            style={{
              transform: `rotate(${rotationNormalized}deg)${isSideways ? ' scale(0.76)' : ''}`
            }}
            className="max-w-full max-h-full object-contain bg-white rounded-sm shadow-md transition-transform duration-150"
          />
        ) : renderFailed ? (
          <div className="pdf-wb-caption text-[var(--text-secondary)] text-center px-2">
            縮圖預覽失敗
            <br />
            （仍可正常匯出）
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-[var(--text-secondary)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span className="pdf-wb-caption">載入縮圖…</span>
          </div>
        )}

        {rotationNormalized !== 0 && (
          <span className="pdf-wb-caption absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[#f2eeee]">
            {rotationNormalized}°
          </span>
        )}
        {countPageEdits(page.edits) > 0 && (
          <span className="pdf-wb-caption absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[var(--accent)]">
            已編輯 ({countPageEdits(page.edits)})
          </span>
        )}
      </div>

      {/* Footer: Source Document Badge & Original Page Number */}
      <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 border-t border-[var(--border-main)] bg-[var(--surface-recessed)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: page.badgeColor }}
          />
          <span
            className="pdf-wb-caption text-[var(--text-secondary)] truncate"
            title={page.sourceName}
          >
            {page.sourceName}
          </span>
        </div>
        <span className="pdf-wb-caption text-[var(--text-secondary)] shrink-0">
          p.{page.pageIndex + 1}
        </span>
      </div>
    </div>
  );
};
