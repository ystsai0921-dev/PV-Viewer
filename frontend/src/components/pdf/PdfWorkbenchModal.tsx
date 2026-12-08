import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  CheckSquare,
  Download,
  FilePlus2,
  FileStack,
  Loader2,
  RotateCw,
  Scissors,
  Square,
  Stamp,
  Trash2,
  UploadCloud,
  X
} from 'lucide-react';
import {
  PDF_SOURCE_BADGE_COLORS,
  formatFileSize,
  type PdfFileGroup,
  type PdfPageEdits,
  type PdfPageItem,
  type PdfSourceDoc,
  type PdfWatermarkConfig
} from '../../pdf/pdfTypes';
import {
  composePdf,
  inspectPdfBytes,
  parsePageRanges,
  promptPdfSaveTarget,
  savePdfToHandle,
  triggerPdfDownload
} from '../../pdf/pdfEngine';
import { PdfThumbnailRenderer } from '../../pdf/pdfThumbnailRenderer';
import { PdfFileCard } from './PdfFileCard';
import { PdfPageCard } from './PdfPageCard';
import { PdfPageEditorModal } from './PdfPageEditorModal';

interface PdfWorkbenchModalProps {
  isOpen: boolean;
  onClose: () => void;
  injectedPdf?: { id: number; bytes: Uint8Array; filename: string } | null;
  onConsumeInjectedPdf?: () => void;
}

export const PdfWorkbenchModal: React.FC<PdfWorkbenchModalProps> = ({
  isOpen,
  onClose,
  injectedPdf,
  onConsumeInjectedPdf
}) => {
  const [fileGroups, setFileGroups] = useState<PdfFileGroup[]>([]);
  const [inspectedSourceId, setInspectedSourceId] = useState<string | null>(null);
  const [rangeInput, setRangeInput] = useState('');
  const [outputFilename, setOutputFilename] = useState('pv_viewer_merged.pdf');
  const [isFilenameEdited, setIsFilenameEdited] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDragOverDropzone, setIsDragOverDropzone] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'info' | 'error'; text: string } | null>(
    null
  );

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [filenameSortOrder, setFilenameSortOrder] = useState<'asc' | 'desc' | null>(null);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [isWatermarkOpen, setIsWatermarkOpen] = useState(false);
  const [watermark, setWatermark] = useState<PdfWatermarkConfig>({
    enabled: false,
    text: '曜昇綠能 僅供送審',
    color: '#984848',
    opacity: 0.22,
    fontSizePt: 36,
    angle: 35,
    layout: 'center'
  });

  const lastClickedIndexRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const colorCursorRef = useRef(0);
  const idCounterRef = useRef(0);
  const [renderer] = useState(() => new PdfThumbnailRenderer());

  useEffect(() => {
    return () => {
      void renderer.disposeAll();
    };
  }, [renderer]);

  // Escape exits inspected single-file view first, or prompts exit confirmation
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingPageId) return;
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (showExitConfirm) {
          setShowExitConfirm(false);
          return;
        }
        if (inspectedSourceId) {
          setInspectedSourceId(null);
          setRangeInput('');
          lastClickedIndexRef.current = null;
        } else {
          setShowExitConfirm(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, inspectedSourceId, editingPageId, showExitConfirm]);

  const inspectedGroup = useMemo(
    () => (inspectedSourceId ? fileGroups.find((g) => g.source.id === inspectedSourceId) ?? null : null),
    [fileGroups, inspectedSourceId]
  );

  const sourceMap = useMemo(() => {
    const map = new Map<string, PdfSourceDoc>();
    for (const g of fileGroups) {
      map.set(g.source.id, g.source);
    }
    return map;
  }, [fileGroups]);

  const allPages = useMemo(
    () => fileGroups.flatMap((g) => g.pages),
    [fileGroups]
  );

  const totalPageCount = allPages.length;

  const selectedPageCount = useMemo(
    () => allPages.reduce((acc, p) => acc + (p.selected ? 1 : 0), 0),
    [allPages]
  );

  const inspectedSelectedCount = useMemo(
    () => (inspectedGroup ? inspectedGroup.pages.reduce((acc, p) => acc + (p.selected ? 1 : 0), 0) : 0),
    [inspectedGroup]
  );

  const editingTarget = useMemo(() => {
    if (!editingPageId) return null;
    for (const g of fileGroups) {
      const found = g.pages.find((p) => p.id === editingPageId);
      if (found) return { page: found, source: g.source };
    }
    return null;
  }, [editingPageId, fileGroups]);

  const handleSavePageEdits = (pageId: string, edits: PdfPageEdits) => {
    setFileGroups((prev) =>
      prev.map((g) => ({
        ...g,
        pages: g.pages.map((p) => (p.id === pageId ? { ...p, edits } : p))
      }))
    );
    setStatusMessage({ type: 'info', text: '已儲存單頁編輯標註（將於匯出時套用）。' });
  };

  const updateSuggestedFilename = useCallback(
    (nextGroups: PdfFileGroup[]) => {
      if (isFilenameEdited) return;
      if (nextGroups.length === 1) {
        const base = nextGroups[0].source.name.replace(/\.pdf$/i, '');
        setOutputFilename(`${base}_extracted.pdf`);
      } else if (nextGroups.length > 1) {
        setOutputFilename('pv_viewer_merged.pdf');
      }
    },
    [isFilenameEdited]
  );

  const handleImportFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const pdfFiles = files.filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (pdfFiles.length === 0) {
        setStatusMessage({ type: 'error', text: '請選擇或拖曳 .pdf 格式的檔案。' });
        return;
      }

      setIsImporting(true);
      setStatusMessage(null);

      const newGroups: PdfFileGroup[] = [];
      let addedPagesTotal = 0;
      const errors: string[] = [];

      for (const file of pdfFiles) {
        try {
          const buffer = await file.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          const { pageCount } = await inspectPdfBytes(bytes);

          const sourceId = `src_${Date.now()}_${++idCounterRef.current}`;
          const badgeColor =
            PDF_SOURCE_BADGE_COLORS[colorCursorRef.current % PDF_SOURCE_BADGE_COLORS.length];
          colorCursorRef.current += 1;

          const source: PdfSourceDoc = {
            id: sourceId,
            name: file.name,
            size: file.size,
            pageCount,
            bytes,
            badgeColor
          };

          const pages: PdfPageItem[] = [];
          for (let idx = 0; idx < pageCount; idx++) {
            pages.push({
              id: `pg_${sourceId}_${idx}_${++idCounterRef.current}`,
              sourceId,
              sourceName: file.name,
              badgeColor,
              pageIndex: idx,
              rotation: 0,
              selected: false
            });
          }

          newGroups.push({
            source,
            pages,
            previewIdx: 0
          });
          addedPagesTotal += pageCount;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${file.name}：${msg}`);
        }
      }

      if (newGroups.length > 0) {
        setFileGroups((prev) => {
          const merged = [...prev, ...newGroups];
          updateSuggestedFilename(merged);
          return merged;
        });
        setFilenameSortOrder(null);
      }

      if (errors.length > 0) {
        setStatusMessage({ type: 'error', text: errors.join(' ｜ ') });
      } else if (newGroups.length > 0) {
        setStatusMessage({
          type: 'info',
          text: `已成功匯入 ${newGroups.length} 份 PDF（共 ${addedPagesTotal} 頁）。`
        });
      }

      setIsImporting(false);
    },
    [updateSuggestedFilename]
  );

  // Auto-import PDF piped from PrintModal ("串聯 PDF 工具") and open single-page editor directly
  useEffect(() => {
    if (!isOpen || !injectedPdf) return;
    let cancelled = false;
    const { bytes, filename } = injectedPdf;
    onConsumeInjectedPdf?.();

    (async () => {
      try {
        const { pageCount } = await inspectPdfBytes(bytes);
        if (cancelled) return;
        const sourceId = `src_${Date.now()}_${++idCounterRef.current}`;
        const badgeColor =
          PDF_SOURCE_BADGE_COLORS[colorCursorRef.current % PDF_SOURCE_BADGE_COLORS.length];
        colorCursorRef.current += 1;

        const source: PdfSourceDoc = {
          id: sourceId,
          name: filename,
          size: bytes.byteLength,
          pageCount,
          bytes,
          badgeColor
        };

        const pages: PdfPageItem[] = [];
        for (let idx = 0; idx < pageCount; idx++) {
          pages.push({
            id: `pg_${sourceId}_${idx}_${++idCounterRef.current}`,
            sourceId,
            sourceName: filename,
            badgeColor,
            pageIndex: idx,
            rotation: 0,
            selected: true
          });
        }

        const newGroup: PdfFileGroup = { source, pages, previewIdx: 0 };
        setFileGroups((prev) => {
          const merged = [...prev, newGroup];
          updateSuggestedFilename(merged);
          return merged;
        });
        setInspectedSourceId(null);
        setStatusMessage({
          type: 'info',
          text: `已從列印輸出匯入「${filename}」並開啟單頁編輯器。`
        });
        if (pages[0]) {
          setEditingPageId(pages[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          setStatusMessage({ type: 'error', text: `匯入串聯 PDF 失敗：${msg}` });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, injectedPdf, onConsumeInjectedPdf, updateSuggestedFilename]);

  // ---- File-level handlers (1 card = 1 file) ----

  const handleToggleSelectFile = (index: number, shiftKey: boolean) => {
    setFileGroups((prev) => {
      const clicked = prev[index];
      if (!clicked) return prev;
      const isClickedAllSelected =
        clicked.pages.length > 0 && clicked.pages.every((p) => p.selected);
      const targetState = !isClickedAllSelected;

      if (shiftKey && lastClickedIndexRef.current !== null) {
        const lo = Math.min(lastClickedIndexRef.current, index);
        const hi = Math.max(lastClickedIndexRef.current, index);
        return prev.map((g, idx) =>
          idx >= lo && idx <= hi
            ? { ...g, pages: g.pages.map((p) => ({ ...p, selected: targetState })) }
            : g
        );
      }
      return prev.map((g, idx) =>
        idx === index
          ? { ...g, pages: g.pages.map((p) => ({ ...p, selected: targetState })) }
          : g
      );
    });
    lastClickedIndexRef.current = index;
  };

  const handleStepPreviewPage = (sourceId: string, delta: -1 | 1) => {
    setFileGroups((prev) =>
      prev.map((g) => {
        if (g.source.id !== sourceId) return g;
        const nextIdx = Math.max(0, Math.min(g.pages.length - 1, g.previewIdx + delta));
        return { ...g, previewIdx: nextIdx };
      })
    );
  };

  const handleRotateFile = (sourceId: string) => {
    setFileGroups((prev) =>
      prev.map((g) =>
        g.source.id === sourceId
          ? {
              ...g,
              pages: g.pages.map((p) => ({ ...p, rotation: (p.rotation + 90) % 360 }))
            }
          : g
      )
    );
  };

  const handleDeleteFile = (sourceId: string) => {
    void renderer.releaseSource(sourceId);
    if (inspectedSourceId === sourceId) {
      setInspectedSourceId(null);
    }
    setFileGroups((prev) => {
      const next = prev.filter((g) => g.source.id !== sourceId);
      updateSuggestedFilename(next);
      return next;
    });
    lastClickedIndexRef.current = null;
  };

  const handleMoveFile = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    setFileGroups((prev) => {
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setFilenameSortOrder(null);
  };

  const handleFileDrop = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      setDragOverIndex(null);
      return;
    }
    setFileGroups((prev) => {
      const next = [...prev];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setFilenameSortOrder(null);
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleSortByFilename = () => {
    const nextOrder: 'asc' | 'desc' = filenameSortOrder === 'asc' ? 'desc' : 'asc';
    const dir = nextOrder === 'asc' ? 1 : -1;
    const compareNames = (a: string, b: string) =>
      a.localeCompare(b, 'zh-Hant', { numeric: true, sensitivity: 'base' }) * dir;

    setFileGroups((prev) =>
      [...prev].sort(
        (a, b) =>
          compareNames(a.source.name, b.source.name) ||
          a.source.id.localeCompare(b.source.id) * dir
      )
    );
    setFilenameSortOrder(nextOrder);
    lastClickedIndexRef.current = null;
    setStatusMessage({
      type: 'info',
      text:
        nextOrder === 'asc'
          ? '已依檔名順排（A → Z / 1 → 9）。'
          : '已依檔名反排（Z → A / 9 → 1）。'
    });
  };

  // ---- Per-file page drill-down handlers ----

  const handleOpenInspectPages = (sourceId: string) => {
    setInspectedSourceId(sourceId);
    setRangeInput('');
    setDragIndex(null);
    setDragOverIndex(null);
    lastClickedIndexRef.current = null;
  };

  const handleExitInspectPages = () => {
    setInspectedSourceId(null);
    setRangeInput('');
    setDragIndex(null);
    setDragOverIndex(null);
    lastClickedIndexRef.current = null;
  };

  const updateInspectedPages = (updater: (pages: PdfPageItem[]) => PdfPageItem[]) => {
    if (!inspectedSourceId) return;
    let shouldExit = false;
    setFileGroups((prev) => {
      const next: PdfFileGroup[] = [];
      for (const g of prev) {
        if (g.source.id !== inspectedSourceId) {
          next.push(g);
          continue;
        }
        const updatedPages = updater(g.pages);
        if (updatedPages.length === 0) {
          void renderer.releaseSource(g.source.id);
          shouldExit = true;
        } else {
          next.push({
            ...g,
            pages: updatedPages,
            previewIdx: Math.min(g.previewIdx, updatedPages.length - 1)
          });
        }
      }
      updateSuggestedFilename(next);
      return next;
    });
    if (shouldExit) {
      setInspectedSourceId(null);
    }
  };

  const handleToggleSelectPage = (index: number, shiftKey: boolean) => {
    updateInspectedPages((prev) => {
      if (shiftKey && lastClickedIndexRef.current !== null) {
        const lo = Math.min(lastClickedIndexRef.current, index);
        const hi = Math.max(lastClickedIndexRef.current, index);
        const targetState = !prev[index].selected;
        return prev.map((p, idx) =>
          idx >= lo && idx <= hi ? { ...p, selected: targetState } : p
        );
      }
      return prev.map((p, idx) => (idx === index ? { ...p, selected: !p.selected } : p));
    });
    lastClickedIndexRef.current = index;
  };

  const handleApplyRangeSelection = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inspectedGroup) return;
    const result = parsePageRanges(rangeInput, inspectedGroup.pages.length);
    if (result.error) {
      setStatusMessage({ type: 'error', text: result.error });
      return;
    }
    const indexSet = new Set(result.indices);
    updateInspectedPages((prev) => prev.map((p, idx) => ({ ...p, selected: indexSet.has(idx) })));
    setStatusMessage({
      type: 'info',
      text: `已在「${inspectedGroup.source.name}」選取 ${result.indices.length} 頁。`
    });
  };

  const handleRotateSinglePage = (pageId: string) => {
    updateInspectedPages((prev) =>
      prev.map((p) => (p.id === pageId ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
    );
  };

  const handleDeleteSinglePage = (pageId: string) => {
    updateInspectedPages((prev) => prev.filter((p) => p.id !== pageId));
  };

  const handleMoveSinglePage = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    updateInspectedPages((prev) => {
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleSinglePageDrop = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      setDragOverIndex(null);
      return;
    }
    const fromIdx = dragIndex;
    updateInspectedPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setDragIndex(null);
    setDragOverIndex(null);
  };

  // ---- Shared selection & batch actions ----

  const handleSelectAll = () => {
    if (inspectedGroup) {
      updateInspectedPages((prev) => prev.map((p) => ({ ...p, selected: true })));
    } else {
      setFileGroups((prev) =>
        prev.map((g) => ({ ...g, pages: g.pages.map((p) => ({ ...p, selected: true })) }))
      );
    }
  };

  const handleClearSelection = () => {
    if (inspectedGroup) {
      updateInspectedPages((prev) => prev.map((p) => ({ ...p, selected: false })));
    } else {
      setFileGroups((prev) =>
        prev.map((g) => ({ ...g, pages: g.pages.map((p) => ({ ...p, selected: false })) }))
      );
    }
  };

  const handleInvertSelection = () => {
    if (inspectedGroup) {
      updateInspectedPages((prev) => prev.map((p) => ({ ...p, selected: !p.selected })));
    } else {
      setFileGroups((prev) =>
        prev.map((g) => ({ ...g, pages: g.pages.map((p) => ({ ...p, selected: !p.selected })) }))
      );
    }
  };

  const handleRotateSelected = () => {
    if (inspectedGroup) {
      updateInspectedPages((prev) =>
        prev.map((p) => (p.selected ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
      );
    } else {
      setFileGroups((prev) =>
        prev.map((g) => ({
          ...g,
          pages: g.pages.map((p) => (p.selected ? { ...p, rotation: (p.rotation + 90) % 360 } : p))
        }))
      );
    }
  };

  const handleDeleteSelected = () => {
    if (inspectedGroup) {
      updateInspectedPages((prev) => prev.filter((p) => !p.selected));
    } else {
      setFileGroups((prev) => {
        const next: PdfFileGroup[] = [];
        for (const g of prev) {
          const remaining = g.pages.filter((p) => !p.selected);
          if (remaining.length === 0) {
            void renderer.releaseSource(g.source.id);
          } else {
            next.push({
              ...g,
              pages: remaining,
              previewIdx: Math.min(g.previewIdx, remaining.length - 1)
            });
          }
        }
        updateSuggestedFilename(next);
        return next;
      });
    }
    lastClickedIndexRef.current = null;
  };

  const handleClearAll = () => {
    void renderer.disposeAll();
    setFileGroups([]);
    setInspectedSourceId(null);
    setRangeInput('');
    setFilenameSortOrder(null);
    setIsFilenameEdited(false);
    setOutputFilename('pv_viewer_merged.pdf');
    setStatusMessage(null);
    lastClickedIndexRef.current = null;
  };

  const handleExport = async (mode: 'selected' | 'all') => {
    const targetPages = mode === 'selected' ? allPages.filter((p) => p.selected) : allPages;
    if (targetPages.length === 0) {
      setStatusMessage({
        type: 'error',
        text: mode === 'selected' ? '請先勾選至少 1 頁欲提取的頁面。' : '目前沒有可匯出的頁面。'
      });
      return;
    }

    // Prompt save location first while user gesture is active
    const saveTarget = await promptPdfSaveTarget(outputFilename);
    if (saveTarget.mode === 'cancelled') {
      setStatusMessage({ type: 'info', text: '已取消匯出。' });
      return;
    }

    const chosenName =
      saveTarget.mode === 'picker' && saveTarget.handle.name
        ? saveTarget.handle.name
        : outputFilename;

    setIsExporting(true);
    setStatusMessage(null);
    try {
      const bytes = await composePdf(sourceMap, targetPages, {
        title: chosenName.replace(/\.pdf$/i, ''),
        watermark
      });
      if (saveTarget.mode === 'picker') {
        await savePdfToHandle(saveTarget.handle, bytes);
      } else {
        triggerPdfDownload(bytes, outputFilename);
      }
      setStatusMessage({
        type: 'info',
        text: `已成功${mode === 'selected' ? '提取' : '合併'}並匯出 ${targetPages.length} 頁（${chosenName}・${formatFileSize(bytes.byteLength)}）。`
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage({ type: 'error', text: `匯出失敗：${msg}` });
    } finally {
      setIsExporting(false);
    }
  };

  if (!isOpen) return null;

  const activeSelectionCount = inspectedGroup ? inspectedSelectedCount : selectedPageCount;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.types.includes('Files')) {
          setIsDragOverDropzone(true);
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.currentTarget === e.target) {
          setIsDragOverDropzone(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOverDropzone(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="relative bg-[var(--sidebar-bg)] border border-[var(--border-main)] rounded-xl shadow-2xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden">
        {/* Drag-and-Drop Overlay for adding PDF files */}
        {isDragOverDropzone && (
          <div className="absolute inset-0 z-30 bg-[var(--app-bg)]/90 border-2 border-dashed border-[var(--accent)] rounded-xl flex flex-col items-center justify-center gap-3 pointer-events-none">
            <UploadCloud className="w-12 h-12 text-[var(--accent)]" />
            <div className="pdf-wb-title text-[var(--text-primary)]">放開滑鼠以加入 PDF 檔案</div>
            <div className="pdf-wb-small text-[var(--text-secondary)]">
              支援一次拖曳多份 PDF 進行合併、依檔名排序與單頁提取
            </div>
          </div>
        )}

        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border-main)] bg-[var(--toolbar-bg)] shrink-0">
          <div className="flex items-center gap-2.5">
            <FileStack className="w-5 h-5 text-[var(--accent)] shrink-0" />
            <div>
              <div className="pdf-wb-title text-[var(--text-primary)]">PDF 提取與合併工作台</div>
              <div className="pdf-wb-caption text-[var(--text-secondary)]">
                純本機無損處理（不經過伺服器上傳）｜已載入 {fileGroups.length} 份檔案・共 {totalPageCount} 頁・已選取 {selectedPageCount} 頁
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleImportFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              className="pdf-wb-btn pdf-wb-btn-primary"
            >
              {isImporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FilePlus2 className="w-3.5 h-3.5" />
              )}
              <span>新增 PDF 檔案</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              title="關閉工作台 (Esc)"
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Context Action Bar (File List Mode vs Single-File Page Picker Mode) */}
        {fileGroups.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2 border-b border-[var(--border-main)] bg-[var(--card-bg)] shrink-0">
            {inspectedGroup ? (
              /* Single-File Page Drill-Down Left Controls */
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExitInspectPages}
                  className="pdf-wb-btn pdf-wb-btn-primary"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>返回檔案清單</span>
                </button>
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] max-w-[260px]">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: inspectedGroup.source.badgeColor }}
                  />
                  <span
                    className="pdf-wb-caption text-[var(--text-primary)] truncate"
                    title={inspectedGroup.source.name}
                  >
                    {inspectedGroup.source.name}
                  </span>
                </div>
                <form onSubmit={handleApplyRangeSelection} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={rangeInput}
                    onChange={(e) => setRangeInput(e.target.value)}
                    placeholder={`頁碼快選 1-${inspectedGroup.pages.length}`}
                    className="pdf-wb-input w-36"
                  />
                  <button type="submit" className="pdf-wb-btn">
                    <span>套用選取</span>
                  </button>
                </form>
              </div>
            ) : (
              /* File List Left Controls: Filename Sort */
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSortByFilename}
                  className={`pdf-wb-btn ${
                    filenameSortOrder !== null ? 'border-[var(--accent)] text-[var(--accent)]' : ''
                  }`}
                  title={
                    filenameSortOrder === 'asc'
                      ? '目前為依檔名順排（A→Z / 1→9），點擊切換反排'
                      : filenameSortOrder === 'desc'
                        ? '目前為依檔名反排（Z→A / 9→1），點擊切換順排'
                        : '依檔名排列（點擊切換順排／反排，支援自然數字排序）'
                  }
                >
                  <span>依檔名排列</span>
                  {filenameSortOrder === 'asc' ? (
                    <ArrowUp className="w-3.5 h-3.5 text-[var(--accent)]" />
                  ) : filenameSortOrder === 'desc' ? (
                    <ArrowDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                  ) : (
                    <ArrowUpDown className="w-3.5 h-3.5 opacity-75" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setIsWatermarkOpen((prev) => !prev)}
                  className={`pdf-wb-btn ${
                    watermark.enabled
                      ? 'border-[var(--accent)] text-[var(--accent)]'
                      : isWatermarkOpen
                        ? 'bg-[var(--btn-hover-bg)]'
                        : ''
                  }`}
                  title="設定全體頁面文字浮水印（支援繁體中文）"
                >
                  <Stamp className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span>{watermark.enabled ? '浮水印：已啟用' : '浮水印'}</span>
                </button>
              </div>
            )}

            {/* Shared Right Batch Controls */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={handleSelectAll} className="pdf-wb-btn">
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{inspectedGroup ? '全選此檔' : '全選'}</span>
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                disabled={activeSelectionCount === 0}
                className="pdf-wb-btn"
              >
                <Square className="w-3.5 h-3.5" />
                <span>取消選取</span>
              </button>
              <button type="button" onClick={handleInvertSelection} className="pdf-wb-btn">
                <span>反選</span>
              </button>

              <div className="h-4 w-px bg-[var(--border-main)] mx-0.5" />

              <button
                type="button"
                onClick={handleRotateSelected}
                disabled={activeSelectionCount === 0}
                className="pdf-wb-btn"
                title="將已選取頁面順時針旋轉 90°"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>旋轉選取</span>
              </button>
              <button
                type="button"
                onClick={handleDeleteSelected}
                disabled={activeSelectionCount === 0}
                className="pdf-wb-btn"
                title="移除已選取項目"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>刪除選取 ({activeSelectionCount})</span>
              </button>
              {!inspectedGroup && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="pdf-wb-btn"
                  title="清空所有已載入的 PDF 檔案"
                >
                  <span>清空全部</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Global Watermark Settings Bar */}
        {fileGroups.length > 0 && isWatermarkOpen && (
          <div className="flex flex-wrap items-center gap-3 px-5 py-2.5 border-b border-[var(--border-main)] bg-[var(--surface-recessed)] shrink-0">
            <label className="flex items-center gap-1.5 pdf-wb-caption text-[var(--text-primary)] cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={watermark.enabled}
                onChange={(e) => setWatermark((w) => ({ ...w, enabled: e.target.checked }))}
                className="accent-[var(--accent)]"
              />
              <span>套用浮水印至匯出 PDF</span>
            </label>

            <input
              type="text"
              value={watermark.text}
              onChange={(e) => setWatermark((w) => ({ ...w, text: e.target.value, enabled: true }))}
              placeholder="輸入浮水印文字（支援繁體中文）"
              className="pdf-wb-input w-52"
            />

            <select
              value={watermark.layout}
              onChange={(e) =>
                setWatermark((w) => ({ ...w, layout: e.target.value as 'center' | 'tile' }))
              }
              className="pdf-wb-input py-1 px-2"
            >
              <option value="center">單一置中</option>
              <option value="tile">平鋪 3×3</option>
            </select>

            <select
              value={watermark.fontSizePt}
              onChange={(e) =>
                setWatermark((w) => ({ ...w, fontSizePt: Number(e.target.value) }))
              }
              className="pdf-wb-input py-1 px-2"
              title="浮水印字級"
            >
              {[20, 28, 36, 48, 60].map((sz) => (
                <option key={sz} value={sz}>
                  {sz} pt
                </option>
              ))}
            </select>

            <select
              value={watermark.angle}
              onChange={(e) => setWatermark((w) => ({ ...w, angle: Number(e.target.value) }))}
              className="pdf-wb-input py-1 px-2"
              title="浮水印角度"
            >
              <option value={35}>斜角 35°</option>
              <option value={-35}>斜角 -35°</option>
              <option value={0}>水平 0°</option>
            </select>

            <label className="flex items-center gap-1.5 pdf-wb-caption text-[var(--text-secondary)]">
              <span>透明度 {Math.round(watermark.opacity * 100)}%</span>
              <input
                type="range"
                min={0.08}
                max={0.6}
                step={0.02}
                value={watermark.opacity}
                onChange={(e) => setWatermark((w) => ({ ...w, opacity: Number(e.target.value) }))}
                className="w-20 accent-[var(--accent)] cursor-pointer"
              />
            </label>

            <div className="flex items-center gap-1">
              {['#984848', '#dc2626', '#1e40af', '#475569'].map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setWatermark((w) => ({ ...w, color: hex }))}
                  style={{ backgroundColor: hex }}
                  className={`w-4 h-4 rounded-full border cursor-pointer ${
                    watermark.color === hex
                      ? 'border-white ring-2 ring-[var(--accent)]'
                      : 'border-white/40'
                  }`}
                />
              ))}
            </div>
          </div>
        )}

        {/* Main Workspace: Empty State, File Grid (1 file = 1 card), or Inspected Single-File Page Grid */}
        <div className="flex-1 overflow-y-auto p-5 bg-[var(--app-bg)]">
          {fileGroups.length === 0 ? (
            <div
              onClick={() => fileInputRef.current?.click()}
              className="h-full min-h-[300px] border-2 border-dashed border-[var(--border-main)] hover:border-[var(--accent)] rounded-xl bg-[var(--card-bg)]/70 flex flex-col items-center justify-center gap-3 p-8 text-center cursor-pointer transition-colors"
            >
              <UploadCloud className="w-12 h-12 text-[var(--accent)]" />
              <div className="pdf-wb-title text-[var(--text-primary)]">
                拖曳 PDF 檔案至此處，或點擊選擇檔案
              </div>
              <div className="pdf-wb-text text-[var(--text-secondary)] max-w-xl">
                每份 PDF 檔案以單一卡片呈現（多頁檔案可於卡片內直接翻頁預覽，或點「展開選頁」進行單頁提取、旋轉與排序）；直接拖曳卡片即可調整合併順序。
              </div>
              <div className="pdf-wb-caption text-[var(--text-secondary)] opacity-80">
                完全於瀏覽器端無損重組向量頁面，檔案不會上傳至任何伺服器。
              </div>
            </div>
          ) : inspectedGroup ? (
            <>
              <div className="pdf-wb-caption text-[var(--text-secondary)] mb-3 flex items-center justify-between">
                <span>
                  單檔頁面編輯：勾選要提取的頁面（支援 Shift 連選或頁碼快選），或拖曳卡片調整此檔內頁序。
                </span>
                <span>
                  {inspectedGroup.pages.length} 頁（已選 {inspectedSelectedCount} 頁）
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {inspectedGroup.pages.map((page, idx) => (
                  <PdfPageCard
                    key={page.id}
                    page={page}
                    displayIndex={idx}
                    totalPages={inspectedGroup.pages.length}
                    sourceBytes={inspectedGroup.source.bytes}
                    renderer={renderer}
                    isDragOver={dragOverIndex === idx && dragIndex !== idx}
                    isDraggingSelf={dragIndex === idx}
                    onToggleSelect={handleToggleSelectPage}
                    onEditPage={(pageId) => setEditingPageId(pageId)}
                    onRotate={handleRotateSinglePage}
                    onDelete={handleDeleteSinglePage}
                    onMove={handleMoveSinglePage}
                    onDragStart={setDragIndex}
                    onDragOver={setDragOverIndex}
                    onDrop={handleSinglePageDrop}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                  />
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="pdf-wb-caption text-[var(--text-secondary)] mb-3 flex items-center justify-between">
                <span>
                  提示：每格代表 1 份 PDF 檔案；拖曳卡片可調整合併順序，多頁檔案可按「展開選頁」挑選特定頁面。
                </span>
                <span>
                  共 {fileGroups.length} 份檔案（合計 {totalPageCount} 頁）
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {fileGroups.map((group, idx) => (
                  <PdfFileCard
                    key={group.source.id}
                    group={group}
                    displayIndex={idx}
                    totalFiles={fileGroups.length}
                    renderer={renderer}
                    isDragOver={dragOverIndex === idx && dragIndex !== idx}
                    isDraggingSelf={dragIndex === idx}
                    onToggleSelectFile={handleToggleSelectFile}
                    onStepPreviewPage={handleStepPreviewPage}
                    onInspectPages={handleOpenInspectPages}
                    onEditPage={(pageId) => setEditingPageId(pageId)}
                    onRotateFile={handleRotateFile}
                    onDeleteFile={handleDeleteFile}
                    onMoveFile={handleMoveFile}
                    onDragStart={setDragIndex}
                    onDragOver={setDragOverIndex}
                    onDrop={handleFileDrop}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>

        {/* Status Bar & Export Footer */}
        <div className="px-5 py-3 border-t border-[var(--border-main)] bg-[var(--toolbar-bg)] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <label htmlFor="pdf-output-name" className="pdf-wb-caption text-[var(--text-secondary)] shrink-0">
              輸出檔名：
            </label>
            <input
              id="pdf-output-name"
              type="text"
              value={outputFilename}
              onChange={(e) => {
                setOutputFilename(e.target.value);
                setIsFilenameEdited(true);
              }}
              className="pdf-wb-input w-56 sm:w-64"
              placeholder="pv_viewer_merged.pdf"
            />
            {statusMessage && (
              <span
                className={`pdf-wb-caption truncate ${
                  statusMessage.type === 'error' ? 'text-rose-400' : 'text-[var(--accent)]'
                }`}
                title={statusMessage.text}
              >
                {statusMessage.text}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isExporting || selectedPageCount === 0}
              onClick={() => void handleExport('selected')}
              className="pdf-wb-btn"
              title="僅提取目前已勾選的頁面並輸出為新 PDF"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Scissors className="w-3.5 h-3.5 text-[var(--accent)]" />
              )}
              <span>提取已選取 ({selectedPageCount} 頁)</span>
            </button>

            <button
              type="button"
              disabled={isExporting || totalPageCount === 0}
              onClick={() => void handleExport('all')}
              className="pdf-wb-btn pdf-wb-btn-primary"
              title="依目前檔案與頁面順序無損合併全部為單一 PDF"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                合併匯出全部 ({fileGroups.length} 檔・{totalPageCount} 頁)
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Single-Page Interactive Editor Modal (Highlight / Mosaic / Text) */}
      <PdfPageEditorModal
        isOpen={Boolean(editingTarget)}
        page={editingTarget?.page ?? null}
        source={editingTarget?.source ?? null}
        renderer={renderer}
        onSaveEdits={handleSavePageEdits}
        onClose={() => setEditingPageId(null)}
      />

      {/* Exit Confirmation Dialog on Escape */}
      {showExitConfirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
          <div className="bg-[var(--card-bg)] border border-[var(--border-main)] rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4">
            <div className="pdf-wb-title text-[var(--text-primary)]">
              確定要退出 PDF 工具嗎？
            </div>
            <div className="pdf-wb-text text-[var(--text-secondary)]">
              {fileGroups.length > 0
                ? `目前工作台尚有 ${fileGroups.length} 份檔案（共 ${totalPageCount} 頁），退出後若未匯出，編輯與排序狀態將不會保留。`
                : '確定要關閉 PDF 提取與合併工作台並返回主視窗嗎？'}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="pdf-wb-btn"
              >
                <span>繼續留在工作台</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExitConfirm(false);
                  onClose();
                }}
                className="pdf-wb-btn pdf-wb-btn-primary"
              >
                <span>確定退出</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
