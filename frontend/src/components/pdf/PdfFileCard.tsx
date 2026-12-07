import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  GripVertical,
  Layers,
  Loader2,
  Minus,
  RotateCw,
  Trash2
} from 'lucide-react';
import { countPageEdits, formatFileSize, type PdfFileGroup } from '../../pdf/pdfTypes';
import type { PdfThumbnailRenderer } from '../../pdf/pdfThumbnailRenderer';

interface PdfFileCardProps {
  group: PdfFileGroup;
  displayIndex: number;
  totalFiles: number;
  renderer: PdfThumbnailRenderer;
  isDragOver: boolean;
  isDraggingSelf: boolean;
  onToggleSelectFile: (index: number, shiftKey: boolean) => void;
  onStepPreviewPage: (sourceId: string, delta: -1 | 1) => void;
  onInspectPages: (sourceId: string) => void;
  onEditPage: (pageId: string) => void;
  onRotateFile: (sourceId: string) => void;
  onDeleteFile: (sourceId: string) => void;
  onMoveFile: (index: number, delta: -1 | 1) => void;
  onDragStart: (index: number) => void;
  onDragOver: (index: number) => void;
  onDrop: (index: number) => void;
  onDragEnd: () => void;
}

export const PdfFileCard: React.FC<PdfFileCardProps> = ({
  group,
  displayIndex,
  totalFiles,
  renderer,
  isDragOver,
  isDraggingSelf,
  onToggleSelectFile,
  onStepPreviewPage,
  onInspectPages,
  onEditPage,
  onRotateFile,
  onDeleteFile,
  onMoveFile,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const safePreviewIdx = Math.min(group.previewIdx, Math.max(0, group.pages.length - 1));
  const previewPage = group.pages[safePreviewIdx];
  const activePageIndex = previewPage?.pageIndex ?? 0;

  const [thumbMap, setThumbMap] = useState<Record<number, string>>(() => {
    const cached = renderer.getCachedThumbnail(group.source.id, activePageIndex);
    return cached ? { [activePageIndex]: cached } : {};
  });
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});
  const [isVisible, setIsVisible] = useState(false);

  const thumbUrl =
    thumbMap[activePageIndex] ??
    renderer.getCachedThumbnail(group.source.id, activePageIndex);
  const renderFailed = Boolean(failedPages[activePageIndex]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || isVisible) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setIsVisible(true);
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible || thumbUrl || renderFailed) return;

    let cancelled = false;
    renderer
      .renderThumbnail(group.source.id, group.source.bytes, activePageIndex)
      .then((url) => {
        if (!cancelled) {
          setThumbMap((prev) => ({ ...prev, [activePageIndex]: url }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailedPages((prev) => ({ ...prev, [activePageIndex]: true }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePageIndex, group.source.bytes, group.source.id, isVisible, renderFailed, renderer, thumbUrl]);

  const pageCount = group.pages.length;
  const totalFileEdits = group.pages.reduce((acc, p) => acc + countPageEdits(p.edits), 0);
  const selectedInFile = group.pages.reduce((acc, p) => acc + (p.selected ? 1 : 0), 0);
  const allSelected = pageCount > 0 && selectedInFile === pageCount;
  const someSelected = selectedInFile > 0 && selectedInFile < pageCount;
  const rotationNormalized = (((previewPage?.rotation ?? 0) % 360) + 360) % 360;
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
      onClick={(e) => onToggleSelectFile(displayIndex, e.shiftKey)}
      className={`group relative flex flex-col rounded-lg border transition-all cursor-pointer select-none overflow-hidden ${
        allSelected || someSelected
          ? 'border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--toolbar-bg)]'
          : 'border-[var(--border-main)] hover:border-[var(--border-hover)] bg-[var(--card-bg)]'
      } ${isDragOver ? 'ring-2 ring-[var(--accent)] scale-[1.02]' : ''} ${
        isDraggingSelf ? 'opacity-45' : ''
      }`}
    >
      {/* Top Bar: Drag Grip + Checkbox + File Index + Quick Actions */}
      <div className="flex items-center justify-between px-2 py-1.5 border-b border-[var(--border-main)] bg-[var(--surface-recessed)] gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical
            className="w-3.5 h-3.5 text-[var(--text-secondary)] opacity-60 cursor-grab shrink-0"
            aria-hidden="true"
          />
          <span
            className={`w-4 h-4 rounded flex items-center justify-center border transition-colors shrink-0 ${
              allSelected || someSelected
                ? 'bg-[var(--accent)] border-[var(--accent)] text-[#1f1515]'
                : 'border-[var(--border-hover)] bg-transparent'
            }`}
          >
            {allSelected && <Check className="w-3 h-3 stroke-[3]" />}
            {someSelected && <Minus className="w-3 h-3 stroke-[3]" />}
          </span>
          <span className="pdf-wb-caption font-semibold text-[var(--text-primary)]">
            #{displayIndex + 1}
          </span>
          <span
            className={`pdf-wb-caption px-1.5 py-0.2 rounded-full border ${
              someSelected
                ? 'border-[var(--accent)] text-[var(--accent)] bg-black/25'
                : 'border-[var(--border-main)] text-[var(--text-secondary)] bg-[var(--card-bg)]'
            }`}
          >
            {someSelected ? `已選 ${selectedInFile}/${pageCount} 頁` : `${pageCount} 頁`}
          </span>
        </div>

        <div
          className="flex items-center gap-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title="往前移"
            disabled={displayIndex === 0}
            onClick={() => onMoveFile(displayIndex, -1)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="往後移"
            disabled={displayIndex === totalFiles - 1}
            onClick={() => onMoveFile(displayIndex, 1)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-25 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="整份檔案順時針旋轉 90°"
            onClick={() => onRotateFile(group.source.id)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="移除此檔案"
            onClick={() => onDeleteFile(group.source.id)}
            className="p-1 rounded text-[var(--text-secondary)] hover:text-rose-400 hover:bg-[var(--btn-hover-bg)] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Thumbnail Preview Box (with stacked-sheet visual cue when multi-page) */}
      <div className="relative flex items-center justify-center p-3 h-44 bg-black/15 overflow-hidden">
        {pageCount > 1 && (
          <div
            className="absolute w-24 h-32 rounded-sm bg-white/35 border border-black/15 translate-x-1.5 -translate-y-1.5 pointer-events-none"
            aria-hidden="true"
          />
        )}

        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`${group.source.name} 第 ${activePageIndex + 1} 頁`}
            draggable={false}
            style={{
              transform: `rotate(${rotationNormalized}deg)${isSideways ? ' scale(0.76)' : ''}`
            }}
            className="relative z-10 max-w-full max-h-full object-contain bg-white rounded-sm shadow-md transition-transform duration-150"
          />
        ) : renderFailed ? (
          <div className="relative z-10 pdf-wb-caption text-[var(--text-secondary)] text-center px-2">
            縮圖預覽失敗
            <br />
            （仍可正常合併／提取）
          </div>
        ) : (
          <div className="relative z-10 flex flex-col items-center gap-1.5 text-[var(--text-secondary)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span className="pdf-wb-caption">載入縮圖…</span>
          </div>
        )}

        {/* Inline Mini Page Flipper for multi-page files */}
        {pageCount > 1 && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/75 border border-white/15 text-[#f2eeee] shadow"
          >
            <button
              type="button"
              title="預覽上一頁"
              disabled={safePreviewIdx === 0}
              onClick={() => onStepPreviewPage(group.source.id, -1)}
              className="p-0.5 hover:text-[var(--accent)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <span className="pdf-wb-caption px-1 whitespace-nowrap">
              {safePreviewIdx + 1} / {pageCount}
            </span>
            <button
              type="button"
              title="預覽下一頁"
              disabled={safePreviewIdx >= pageCount - 1}
              onClick={() => onStepPreviewPage(group.source.id, 1)}
              className="p-0.5 hover:text-[var(--accent)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        )}

        {rotationNormalized !== 0 && (
          <span className="pdf-wb-caption absolute top-1.5 right-1.5 z-20 px-1.5 py-0.5 rounded bg-black/70 text-[#f2eeee]">
            {rotationNormalized}°
          </span>
        )}
        {totalFileEdits > 0 && (
          <span className="pdf-wb-caption absolute top-1.5 left-1.5 z-20 px-1.5 py-0.5 rounded bg-black/75 text-[var(--accent)]">
            已編輯 ({totalFileEdits})
          </span>
        )}
      </div>

      {/* Footer: Source Filename, Size & Per-file Page Picker Button */}
      <div className="flex flex-col gap-1.5 px-2.5 py-2 border-t border-[var(--border-main)] bg-[var(--surface-recessed)]">
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: group.source.badgeColor }}
            />
            <span
              className="pdf-wb-caption text-[var(--text-primary)] truncate"
              title={group.source.name}
            >
              {group.source.name}
            </span>
          </div>
          <span className="pdf-wb-caption text-[var(--text-secondary)] shrink-0">
            {formatFileSize(group.source.size)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {previewPage && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEditPage(previewPage.id);
              }}
              className={`pdf-wb-btn py-1 ${pageCount > 1 ? 'flex-1' : 'w-full'}`}
              title={`編輯「${group.source.name}」第 ${activePageIndex + 1} 頁（Highlight / 安全馬賽克 / 文字覆寫）`}
            >
              <Edit3 className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{pageCount > 1 ? `編輯 p.${activePageIndex + 1}` : '編輯此頁'}</span>
            </button>
          )}
          {pageCount > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onInspectPages(group.source.id);
              }}
              className="pdf-wb-btn flex-1 py-1"
              title={`展開「${group.source.name}」的 ${pageCount} 頁進行單頁挑選、旋轉或排序`}
            >
              <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>
                展開 ({selectedInFile > 0 ? `${selectedInFile}/${pageCount}` : `${pageCount}頁`})
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
