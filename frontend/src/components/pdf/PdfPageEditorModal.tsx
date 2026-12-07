import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Highlighter,
  Loader2,
  Minus,
  MousePointer,
  PenTool,
  Plus,
  Scissors,
  ShieldAlert,
  Square,
  Trash2,
  Type,
  Undo2,
  X
} from 'lucide-react';
import {
  countPageEdits,
  type PdfPageEdits,
  type PdfPageItem,
  type PdfPoint,
  type PdfSourceDoc
} from '../../pdf/pdfTypes';
import type { PdfThumbnailRenderer } from '../../pdf/pdfThumbnailRenderer';

type EditorTool = 'select' | 'highlight' | 'mosaic' | 'erase' | 'text';
type EraseShape = 'rect' | 'freehand';

interface PdfPageEditorModalProps {
  isOpen: boolean;
  page: PdfPageItem | null;
  source: PdfSourceDoc | null;
  renderer: PdfThumbnailRenderer;
  onSaveEdits: (pageId: string, edits: PdfPageEdits) => void;
  onClose: () => void;
}

const HIGHLIGHT_COLORS = [
  { hex: '#fde047', label: '螢光黃' },
  { hex: '#86efac', label: '螢光綠' },
  { hex: '#f9a8d4', label: '螢光粉' },
  { hex: '#67e8f9', label: '螢光藍' }
];

const TEXT_COLORS = [
  { hex: '#111827', label: '深黑' },
  { hex: '#b91c1c', label: '標記紅' },
  { hex: '#1d4ed8', label: '工程藍' },
  { hex: '#15803d', label: '核對綠' }
];

function cloneEdits(e?: PdfPageEdits): PdfPageEdits {
  return {
    highlights: (e?.highlights ?? []).map((item) => ({ ...item })),
    mosaics: (e?.mosaics ?? []).map((item) => ({ ...item })),
    texts: (e?.texts ?? []).map((item) => ({ ...item })),
    erases: (e?.erases ?? []).map((item) => ({
      ...item,
      points: item.points.map((pt) => ({ ...pt }))
    }))
  };
}

export const PdfPageEditorModal: React.FC<PdfPageEditorModalProps> = ({
  isOpen,
  page,
  source,
  renderer,
  onSaveEdits,
  onClose
}) => {
  const [tool, setTool] = useState<EditorTool>('highlight');
  const [highlightColor, setHighlightColor] = useState('#fde047');
  const [mosaicBlockSize, setMosaicBlockSize] = useState(14);
  const [eraseShape, setEraseShape] = useState<EraseShape>('freehand');
  const [textColor, setTextColor] = useState('#111827');
  const [textFontSize, setTextFontSize] = useState(14);
  const [textHasWhiteout, setTextHasWhiteout] = useState(true);
  const [zoom, setZoom] = useState(1);

  const [edits, setEdits] = useState<PdfPageEdits>(() => cloneEdits(page?.edits));
  const [undoStack, setUndoStack] = useState<PdfPageEdits[]>([]);
  const [selectedItem, setSelectedItem] = useState<{
    kind: 'highlight' | 'mosaic' | 'erase' | 'text';
    id: string;
  } | null>(null);

  const [pagePreview, setPagePreview] = useState<{
    dataUrl: string;
    widthPt: number;
    heightPt: number;
  } | null>(null);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [stageWidthPx, setStageWidthPx] = useState(0);

  const [drawBox, setDrawBox] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const [drawPolygon, setDrawPolygon] = useState<PdfPoint[] | null>(null);
  const [polyCursor, setPolyCursor] = useState<PdfPoint | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const moveDragRef = useRef<{
    kind: 'highlight' | 'mosaic' | 'text';
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const idSeqRef = useRef(0);

  useEffect(() => {
    if (!isOpen || !page || !source) return;
    setEdits(cloneEdits(page.edits));
    setUndoStack([]);
    setSelectedItem(null);
    setZoom(1);
    setPagePreview(null);
    setIsLoadingPage(true);

    let cancelled = false;
    renderer
      .renderHighResPage(source.id, source.bytes, page.pageIndex, page.rotation, 1400)
      .then((res) => {
        if (!cancelled) {
          setPagePreview(res);
          setIsLoadingPage(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoadingPage(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, page, source, renderer]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !pagePreview) return;
    const updateSize = () => setStageWidthPx(el.clientWidth);
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pagePreview, zoom]);

  const pushHistory = (nextEdits: PdfPageEdits) => {
    setUndoStack((prev) => [...prev.slice(-19), cloneEdits(edits)]);
    setEdits(nextEdits);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setEdits(prev);
    setSelectedItem(null);
  };

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
    };
  };

  const isNearPolygonStart = (pt: PdfPoint, start: PdfPoint): boolean => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return Math.hypot(pt.x - start.x, pt.y - start.y) < 0.018;
    }
    const dxPx = (pt.x - start.x) * rect.width;
    const dyPx = (pt.y - start.y) * rect.height;
    return Math.hypot(dxPx, dyPx) <= 14;
  };

  const commitPolygonErase = (poly: PdfPoint[]) => {
    if (poly.length < 3) return;
    const next = cloneEdits(edits);
    const newId = `ed_${Date.now()}_${++idSeqRef.current}`;
    next.erases = next.erases ?? [];
    next.erases.push({
      id: newId,
      points: poly,
      color: '#ffffff'
    });
    pushHistory(next);
    setSelectedItem({ kind: 'erase', id: newId });
  };

  useEffect(() => {
    if (!isOpen || !drawPolygon || drawPolygon.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawPolygon(null);
        setPolyCursor(null);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setDrawPolygon((prev) => (prev && prev.length > 1 ? prev.slice(0, -1) : null));
      } else if (e.key === 'Enter' && drawPolygon.length >= 3) {
        e.preventDefault();
        commitPolygonErase(drawPolygon);
        setDrawPolygon(null);
        setPolyCursor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !pagePreview) return;
    if (tool === 'select') {
      setSelectedItem(null);
      return;
    }
    const pt = getNormalizedPoint(e.clientX, e.clientY);

    if (tool === 'erase' && eraseShape === 'freehand') {
      setSelectedItem(null);
      if (!drawPolygon || drawPolygon.length === 0) {
        setDrawPolygon([pt]);
        setPolyCursor(pt);
        return;
      }
      if (drawPolygon.length >= 3 && isNearPolygonStart(pt, drawPolygon[0])) {
        commitPolygonErase(drawPolygon);
        setDrawPolygon(null);
        setPolyCursor(null);
        return;
      }
      setDrawPolygon((prev) => (prev ? [...prev, pt] : [pt]));
      setPolyCursor(pt);
      return;
    }

    dragStartRef.current = pt;
    setDrawBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
    setDrawPolygon(null);
    setPolyCursor(null);
    setSelectedItem(null);
  };

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (moveDragRef.current) {
      const m = moveDragRef.current;
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      const dx = pt.x - m.startX;
      const dy = pt.y - m.startY;
      setEdits((prev) => {
        const next = cloneEdits(prev);
        const list =
          m.kind === 'highlight'
            ? next.highlights
            : m.kind === 'mosaic'
              ? next.mosaics
              : next.texts;
        const target = list.find((item) => item.id === m.id);
        if (target) {
          target.x = Math.max(0, Math.min(1 - target.w, m.origX + dx));
          target.y = Math.max(0, Math.min(1 - target.h, m.origY + dy));
        }
        return next;
      });
      return;
    }

    if (tool === 'erase' && eraseShape === 'freehand' && drawPolygon && drawPolygon.length > 0) {
      const pt = getNormalizedPoint(e.clientX, e.clientY);
      setPolyCursor(pt);
      return;
    }

    if (!dragStartRef.current) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    const sx = dragStartRef.current.x;
    const sy = dragStartRef.current.y;
    setDrawBox({
      x: Math.min(sx, pt.x),
      y: Math.min(sy, pt.y),
      w: Math.abs(pt.x - sx),
      h: Math.abs(pt.y - sy)
    });
  };

  const handleStageDoubleClick = () => {
    if (tool !== 'erase' || eraseShape !== 'freehand' || !drawPolygon) return;
    // Double-click fires two mousedowns beforehand; deduplicate trailing identical point
    const cleaned = [...drawPolygon];
    if (
      cleaned.length >= 2 &&
      Math.hypot(
        cleaned[cleaned.length - 1].x - cleaned[cleaned.length - 2].x,
        cleaned[cleaned.length - 1].y - cleaned[cleaned.length - 2].y
      ) < 0.005
    ) {
      cleaned.pop();
    }
    if (cleaned.length >= 3) {
      commitPolygonErase(cleaned);
    }
    setDrawPolygon(null);
    setPolyCursor(null);
  };

  const handleStageMouseUp = () => {
    if (moveDragRef.current) {
      moveDragRef.current = null;
      return;
    }

    if (tool === 'erase' && eraseShape === 'freehand') {
      return;
    }

    if (!dragStartRef.current || !drawBox) {
      dragStartRef.current = null;
      setDrawBox(null);
      return;
    }

    const box = { ...drawBox };
    dragStartRef.current = null;
    setDrawBox(null);

    // Click-to-place default box for text tool; ignore tiny accidental clicks for other tools
    if (tool === 'text' && box.w < 0.02 && box.h < 0.02) {
      box.w = 0.24;
      box.h = 0.055;
      if (box.x + box.w > 1) box.x = Math.max(0, 1 - box.w);
      if (box.y + box.h > 1) box.y = Math.max(0, 1 - box.h);
    } else if (box.w < 0.012 || box.h < 0.012) {
      return;
    }

    const next = cloneEdits(edits);
    const newId = `ed_${Date.now()}_${++idSeqRef.current}`;

    if (tool === 'highlight') {
      next.highlights.push({
        id: newId,
        ...box,
        color: highlightColor,
        opacity: 0.38
      });
      pushHistory(next);
      setSelectedItem({ kind: 'highlight', id: newId });
    } else if (tool === 'mosaic') {
      next.mosaics.push({
        id: newId,
        ...box,
        blockSize: mosaicBlockSize
      });
      pushHistory(next);
      setSelectedItem({ kind: 'mosaic', id: newId });
    } else if (tool === 'erase') {
      next.erases = next.erases ?? [];
      next.erases.push({
        id: newId,
        points: [
          { x: box.x, y: box.y },
          { x: box.x + box.w, y: box.y },
          { x: box.x + box.w, y: box.y + box.h },
          { x: box.x, y: box.y + box.h }
        ],
        color: '#ffffff'
      });
      pushHistory(next);
      setSelectedItem({ kind: 'erase', id: newId });
    } else if (tool === 'text') {
      next.texts.push({
        id: newId,
        ...box,
        text: '輸入修改文字',
        fontSizePt: textFontSize,
        color: textColor,
        bgColor: '#ffffff',
        hasWhiteout: textHasWhiteout
      });
      pushHistory(next);
      setSelectedItem({ kind: 'text', id: newId });
      setTool('select');
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedItem) return;
    const next = cloneEdits(edits);
    if (selectedItem.kind === 'highlight') {
      next.highlights = next.highlights.filter((h) => h.id !== selectedItem.id);
    } else if (selectedItem.kind === 'mosaic') {
      next.mosaics = next.mosaics.filter((m) => m.id !== selectedItem.id);
    } else if (selectedItem.kind === 'erase') {
      next.erases = (next.erases ?? []).filter((er) => er.id !== selectedItem.id);
    } else {
      next.texts = next.texts.filter((t) => t.id !== selectedItem.id);
    }
    pushHistory(next);
    setSelectedItem(null);
  };

  const handleClearEdits = () => {
    pushHistory({ highlights: [], mosaics: [], texts: [], erases: [] });
    setSelectedItem(null);
  };

  const selectedTextObj =
    selectedItem?.kind === 'text'
      ? edits.texts.find((t) => t.id === selectedItem.id) ?? null
      : null;

  const updateSelectedText = (patch: Partial<NonNullable<typeof selectedTextObj>>) => {
    if (!selectedTextObj) return;
    setEdits((prev) => {
      const next = cloneEdits(prev);
      const target = next.texts.find((t) => t.id === selectedTextObj.id);
      if (target) Object.assign(target, patch);
      return next;
    });
  };

  if (!isOpen || !page || !source) return null;

  const totalEdits = countPageEdits(edits);
  const stageAspect =
    pagePreview && pagePreview.heightPt > 0
      ? pagePreview.widthPt / pagePreview.heightPt
      : 1 / 1.414;

  // Compute exact pixel dimensions matching the PDF page aspect ratio to avoid any object-contain letterboxing offset
  const baseMaxW = typeof window !== 'undefined' ? Math.min(window.innerWidth * 0.78, 920) : 880;
  const baseMaxH = typeof window !== 'undefined' ? Math.min(window.innerHeight * 0.68, 720) : 640;
  let baseStageW = baseMaxW;
  let baseStageH = baseStageW / stageAspect;
  if (baseStageH > baseMaxH) {
    baseStageH = baseMaxH;
    baseStageW = baseStageH * stageAspect;
  }
  const stageW = Math.max(120, Math.round(baseStageW * zoom));
  const stageH = Math.max(120, Math.round(baseStageH * zoom));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3">
      <div className="bg-[var(--sidebar-bg)] border border-[var(--border-main)] rounded-xl shadow-2xl w-full max-w-6xl h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-main)] bg-[var(--toolbar-bg)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: source.badgeColor }}
            />
            <div className="min-w-0">
              <div className="pdf-wb-title text-[var(--text-primary)] truncate">
                PDF 單頁編輯器 — {source.name}（第 {page.pageIndex + 1} 頁）
              </div>
              <div className="pdf-wb-caption text-[var(--text-secondary)]">
                已標註 {totalEdits} 項（Highlight {edits.highlights.length}・馬賽克 {edits.mosaics.length}・刪除 {edits.erases?.length ?? 0}・文字 {edits.texts.length}）
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onSaveEdits(page.id, edits);
                onClose();
              }}
              className="pdf-wb-btn pdf-wb-btn-primary"
            >
              <Check className="w-3.5 h-3.5" />
              <span>套用此頁編輯</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] cursor-pointer"
              title="取消並關閉"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editor Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[var(--border-main)] bg-[var(--card-bg)] shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('select')}
              className={`pdf-wb-btn ${tool === 'select' ? 'pdf-wb-btn-primary' : ''}`}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>選取移動</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('highlight')}
              className={`pdf-wb-btn ${tool === 'highlight' ? 'pdf-wb-btn-primary' : ''}`}
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span>Highlight 螢光標記</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('mosaic')}
              className={`pdf-wb-btn ${tool === 'mosaic' ? 'pdf-wb-btn-primary' : ''}`}
              title="匯出時將對該頁執行高解析像素化塗銷，徹底清除底層機密文字"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>安全馬賽克</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('erase')}
              className={`pdf-wb-btn ${tool === 'erase' ? 'pdf-wb-btn-primary' : ''}`}
              title="將框選或手繪多邊形範圍內的原圖內容永久刪除（支援自由手繪與矩形）"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>刪除區域</span>
            </button>
            <button
              type="button"
              onClick={() => setTool('text')}
              className={`pdf-wb-btn ${tool === 'text' ? 'pdf-wb-btn-primary' : ''}`}
              title="框選或點擊放置文字框，支援繁體中文與白底遮蓋舊字"
            >
              <Type className="w-3.5 h-3.5" />
              <span>文字覆寫 / 新增</span>
            </button>

            <div className="h-4 w-px bg-[var(--border-main)] mx-1" />

            {/* Contextual Tool Options */}
            {tool === 'highlight' && (
              <div className="flex items-center gap-1">
                <span className="pdf-wb-caption text-[var(--text-secondary)]">色票：</span>
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    onClick={() => setHighlightColor(c.hex)}
                    style={{ backgroundColor: c.hex }}
                    className={`w-5 h-5 rounded-full border cursor-pointer ${
                      highlightColor === c.hex
                        ? 'border-white ring-2 ring-[var(--accent)] scale-110'
                        : 'border-black/40'
                    }`}
                  />
                ))}
              </div>
            )}

            {tool === 'mosaic' && (
              <div className="flex items-center gap-1.5">
                <span className="pdf-wb-caption text-[var(--text-secondary)]">格粒大小：</span>
                <select
                  value={mosaicBlockSize}
                  onChange={(e) => setMosaicBlockSize(Number(e.target.value))}
                  className="pdf-wb-input py-1 px-2"
                >
                  <option value={8}>細 (8px)</option>
                  <option value={14}>中 (14px)</option>
                  <option value={22}>粗 (22px)</option>
                </select>
                <span className="pdf-wb-caption text-[var(--accent)]">
                  匯出將不可逆塗銷底層文字
                </span>
              </div>
            )}

            {tool === 'erase' && (
              <div className="flex items-center gap-1.5">
                <span className="pdf-wb-caption text-[var(--text-secondary)]">框選方式：</span>
                <button
                  type="button"
                  onClick={() => setEraseShape('freehand')}
                  className={`pdf-wb-btn py-1 ${eraseShape === 'freehand' ? 'pdf-wb-btn-primary' : ''}`}
                >
                  <PenTool className="w-3 h-3" />
                  <span>手繪多邊形</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEraseShape('rect');
                    setDrawPolygon(null);
                    setPolyCursor(null);
                  }}
                  className={`pdf-wb-btn py-1 ${eraseShape === 'rect' ? 'pdf-wb-btn-primary' : ''}`}
                >
                  <Square className="w-3 h-3" />
                  <span>矩形框選</span>
                </button>
                {eraseShape === 'freehand' && (
                  <span className="pdf-wb-caption text-[var(--text-secondary)]">
                    連續點擊描繪直線，靠近起點吸附或雙擊／Enter 封閉（Esc 取消）
                  </span>
                )}
              </div>
            )}

            {tool === 'text' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1 pdf-wb-caption text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={textHasWhiteout}
                    onChange={(e) => setTextHasWhiteout(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>白底遮蓋舊字</span>
                </label>
                <select
                  value={textFontSize}
                  onChange={(e) => setTextFontSize(Number(e.target.value))}
                  className="pdf-wb-input py-1 px-2"
                >
                  {[10, 12, 14, 16, 18, 22, 28, 36].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} pt
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1">
                  {TEXT_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.label}
                      onClick={() => setTextColor(c.hex)}
                      style={{ backgroundColor: c.hex }}
                      className={`w-4 h-4 rounded-full border cursor-pointer ${
                        textColor === c.hex
                          ? 'border-white ring-2 ring-[var(--accent)]'
                          : 'border-white/40'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Page Zoom Controls */}
            <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-[var(--border-main)] bg-[var(--surface-recessed)] mr-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                disabled={zoom <= 0.5}
                title="縮小頁面"
                aria-label="縮小頁面"
                className="p-1 rounded text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-35 cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="重設為 100%"
                className="pdf-wb-caption px-1.5 py-0.5 rounded text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] min-w-[44px] text-center cursor-pointer"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                disabled={zoom >= 3}
                title="放大頁面"
                aria-label="放大頁面"
                className="p-1 rounded text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)] disabled:opacity-35 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="pdf-wb-btn"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>復原</span>
            </button>
            <button
              type="button"
              onClick={handleDeleteSelected}
              disabled={!selectedItem}
              className="pdf-wb-btn"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>刪除選取</span>
            </button>
            <button
              type="button"
              onClick={handleClearEdits}
              disabled={totalEdits === 0}
              className="pdf-wb-btn"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>清除本頁</span>
            </button>
          </div>
        </div>

        {/* Selected Text Inspector Bar */}
        {selectedTextObj && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-[var(--border-main)] bg-[var(--surface-recessed)] shrink-0">
            <span className="pdf-wb-caption text-[var(--accent)] font-semibold">文字內容編輯：</span>
            <input
              type="text"
              value={selectedTextObj.text}
              onChange={(e) => updateSelectedText({ text: e.target.value })}
              placeholder="輸入繁體中文或英文內容..."
              className="pdf-wb-input flex-1 min-w-[220px]"
            />
            <label className="flex items-center gap-1 pdf-wb-caption text-[var(--text-primary)] cursor-pointer">
              <input
                type="checkbox"
                checked={selectedTextObj.hasWhiteout}
                onChange={(e) => updateSelectedText({ hasWhiteout: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>白底遮蓋</span>
            </label>
            <select
              value={selectedTextObj.fontSizePt}
              onChange={(e) => updateSelectedText({ fontSizePt: Number(e.target.value) })}
              className="pdf-wb-input py-1 px-2"
            >
              {[10, 12, 14, 16, 18, 22, 28, 36].map((sz) => (
                <option key={sz} value={sz}>
                  {sz} pt
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.label}
                  onClick={() => updateSelectedText({ color: c.hex })}
                  style={{ backgroundColor: c.hex }}
                  className={`w-4 h-4 rounded-full border cursor-pointer ${
                    selectedTextObj.color === c.hex
                      ? 'border-white ring-2 ring-[var(--accent)]'
                      : 'border-white/40'
                  }`}
                />
              ))}
            </div>
          </div>
        )}

        {/* Interactive Page Stage */}
        <div className="flex-1 overflow-auto bg-[var(--app-bg)] p-6 flex">
          {isLoadingPage || !pagePreview ? (
            <div className="m-auto flex flex-col items-center gap-2 text-[var(--text-secondary)]">
              <Loader2 className="w-8 h-8 animate-spin text-[var(--accent)]" />
              <span className="pdf-wb-text">正在渲染高解析頁面…</span>
            </div>
          ) : (
            <div
              ref={stageRef}
              onMouseDown={handleStageMouseDown}
              onMouseMove={handleStageMouseMove}
              onMouseUp={handleStageMouseUp}
              onDoubleClick={handleStageDoubleClick}
              onMouseLeave={() => {
                if (tool !== 'erase' || eraseShape !== 'freehand') {
                  handleStageMouseUp();
                }
              }}
              style={{
                width: `${stageW}px`,
                height: `${stageH}px`
              }}
              className={`m-auto shrink-0 relative bg-white shadow-2xl rounded-sm overflow-hidden select-none ${
                tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
              }`}
            >
              <img
                src={pagePreview.dataUrl}
                alt="PDF 頁面編輯底圖"
                draggable={false}
                className="w-full h-full block pointer-events-none"
              />

              {/* Highlight Overlays */}
              {edits.highlights.map((hl) => {
                const isSel = selectedItem?.kind === 'highlight' && selectedItem.id === hl.id;
                return (
                  <div
                    key={hl.id}
                    onMouseDown={(e) => {
                      if (tool !== 'select') return;
                      e.stopPropagation();
                      const pt = getNormalizedPoint(e.clientX, e.clientY);
                      setSelectedItem({ kind: 'highlight', id: hl.id });
                      moveDragRef.current = {
                        kind: 'highlight',
                        id: hl.id,
                        startX: pt.x,
                        startY: pt.y,
                        origX: hl.x,
                        origY: hl.y
                      };
                    }}
                    style={{
                      left: `${hl.x * 100}%`,
                      top: `${hl.y * 100}%`,
                      width: `${hl.w * 100}%`,
                      height: `${hl.h * 100}%`,
                      backgroundColor: hl.color,
                      opacity: hl.opacity
                    }}
                    className={`absolute ${
                      tool === 'select' ? 'cursor-move' : 'pointer-events-none'
                    } ${isSel ? 'ring-2 ring-rose-600' : ''}`}
                  />
                );
              })}

              {/* Mosaic Overlays (visual pixelated preview) */}
              {edits.mosaics.map((m) => {
                const isSel = selectedItem?.kind === 'mosaic' && selectedItem.id === m.id;
                return (
                  <div
                    key={m.id}
                    onMouseDown={(e) => {
                      if (tool !== 'select') return;
                      e.stopPropagation();
                      const pt = getNormalizedPoint(e.clientX, e.clientY);
                      setSelectedItem({ kind: 'mosaic', id: m.id });
                      moveDragRef.current = {
                        kind: 'mosaic',
                        id: m.id,
                        startX: pt.x,
                        startY: pt.y,
                        origX: m.x,
                        origY: m.y
                      };
                    }}
                    style={{
                      left: `${m.x * 100}%`,
                      top: `${m.y * 100}%`,
                      width: `${m.w * 100}%`,
                      height: `${m.h * 100}%`,
                      backgroundImage:
                        'repeating-conic-gradient(#cbd5e1 0% 25%, #64748b 0% 50%)',
                      backgroundSize: `${Math.max(8, m.blockSize)}px ${Math.max(8, m.blockSize)}px`
                    }}
                    className={`absolute opacity-90 ${
                      tool === 'select' ? 'cursor-move' : 'pointer-events-none'
                    } ${isSel ? 'ring-2 ring-rose-500' : 'border border-slate-500/60'}`}
                    title="安全馬賽克塗銷區"
                  />
                );
              })}

              {/* Erase Polygon Overlays (SVG) */}
              <svg
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {(edits.erases ?? []).map((er) => {
                  const isSel = selectedItem?.kind === 'erase' && selectedItem.id === er.id;
                  const pts = er.points.map((p) => `${p.x},${p.y}`).join(' ');
                  return (
                    <polygon
                      key={er.id}
                      points={pts}
                      fill={er.color || '#ffffff'}
                      stroke={isSel ? '#e11d48' : '#94a3b8'}
                      strokeWidth={isSel ? 0.004 : 0.002}
                      strokeDasharray={isSel ? undefined : '0.008 0.006'}
                      vectorEffect="non-scaling-stroke"
                      className={tool === 'select' ? 'pointer-events-auto cursor-pointer' : ''}
                      onMouseDown={(e) => {
                        if (tool !== 'select') return;
                        e.stopPropagation();
                        setSelectedItem({ kind: 'erase', id: er.id });
                      }}
                    />
                  );
                })}
                {drawPolygon && drawPolygon.length >= 1 && (() => {
                  const snapped =
                    drawPolygon.length >= 3 &&
                    polyCursor !== null &&
                    isNearPolygonStart(polyCursor, drawPolygon[0]);
                  const tip = snapped ? drawPolygon[0] : polyCursor;
                  const linePoints = tip ? [...drawPolygon, tip] : drawPolygon;
                  return (
                    <>
                      {linePoints.length >= 3 && (
                        <polygon
                          points={linePoints.map((p) => `${p.x},${p.y}`).join(' ')}
                          fill="rgba(255, 255, 255, 0.55)"
                          stroke="none"
                        />
                      )}
                      {linePoints.length >= 2 && (
                        <polyline
                          points={linePoints.map((p) => `${p.x},${p.y}`).join(' ')}
                          fill="none"
                          stroke={snapped ? '#10b981' : '#e11d48'}
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                    </>
                  );
                })()}
              </svg>

              {/* Polygon Vertex & Snap-to-Close Indicators */}
              {drawPolygon && drawPolygon.length >= 1 && (() => {
                const snapped =
                  drawPolygon.length >= 3 &&
                  polyCursor !== null &&
                  isNearPolygonStart(polyCursor, drawPolygon[0]);
                return drawPolygon.map((pt, idx) => {
                  const isStart = idx === 0;
                  return (
                    <div
                      key={`pv-${idx}`}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none transition-transform ${
                        isStart && snapped
                          ? 'w-4 h-4 bg-emerald-400/35 border-2 border-emerald-500 scale-125'
                          : isStart
                            ? 'w-3 h-3 bg-white border-2 border-rose-600'
                            : 'w-2 h-2 bg-rose-600 border border-white'
                      }`}
                    />
                  );
                });
              })()}

              {/* Text Overlays */}
              {edits.texts.map((t) => {
                const isSel = selectedItem?.kind === 'text' && selectedItem.id === t.id;
                const pxPerPt =
                  pagePreview && pagePreview.widthPt > 0 && stageWidthPx > 0
                    ? stageWidthPx / pagePreview.widthPt
                    : zoom;
                const displayFontPx = Math.max(8, t.fontSizePt * pxPerPt);
                return (
                  <div
                    key={t.id}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setSelectedItem({ kind: 'text', id: t.id });
                      if (tool === 'select') {
                        const pt = getNormalizedPoint(e.clientX, e.clientY);
                        moveDragRef.current = {
                          kind: 'text',
                          id: t.id,
                          startX: pt.x,
                          startY: pt.y,
                          origX: t.x,
                          origY: t.y
                        };
                      }
                    }}
                    style={
                      {
                        left: `${t.x * 100}%`,
                        top: `${t.y * 100}%`,
                        minWidth: `${t.w * 100}%`,
                        minHeight: `${t.h * 100}%`,
                        backgroundColor: t.hasWhiteout ? t.bgColor : 'transparent',
                        color: t.color,
                        '--overlay-font-size': `${displayFontPx}px`
                      } as React.CSSProperties
                    }
                    className={`pdf-wb-overlay-text absolute px-1 py-0.5 whitespace-pre font-semibold cursor-move ${
                      isSel
                        ? 'ring-2 ring-[var(--accent)]'
                        : 'border border-dashed border-slate-400/70'
                    }`}
                  >
                    {t.text}
                  </div>
                );
              })}

              {/* Live Drawing Marquee */}
              {drawBox && (
                <div
                  style={{
                    left: `${drawBox.x * 100}%`,
                    top: `${drawBox.y * 100}%`,
                    width: `${drawBox.w * 100}%`,
                    height: `${drawBox.h * 100}%`
                  }}
                  className="absolute border-2 border-dashed border-rose-500 bg-rose-400/20 pointer-events-none"
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
