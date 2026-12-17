import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  FolderOpen,
  Maximize2,
  Grid,
  Scissors,
  Wrench,
  RotateCcw,
  Sun,
  Moon,
  Printer,
  FileStack,
  Lock,
  Unlock,
  BoxSelect,
  ChevronDown,
  ChevronsRight
} from 'lucide-react';

interface ToolbarProps {
  onOpenFile: (file: File) => void;
  onOpenNativeDialog?: () => Promise<boolean>;
  onFitView: () => void;
  onResetView: () => void;
  onToggleGrid: () => void;
  onToggleCamera: () => void;
  onToggleSection: () => void;
  onToggleMeasure: () => void;
  onToggleOrbit?: () => void;
  onTogglePan?: () => void;
  onToggleBoxSelect?: () => void;
  onToggleZoomWindow?: () => void;
  onOpenPrint?: () => void;
  onOpenPdfWorkbench?: () => void;
  onToggleTheme?: () => void;
  onOpenExtensions: () => void;
  onSetView: (view: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso') => void;
  onToggleViewLock?: () => void;
  isViewLocked?: boolean;
  isGridOn: boolean;
  isOrtho: boolean;
  is2DMode?: boolean;
  theme?: 'dark' | 'light';
  isSectionOn: boolean;
  isMeasureOn: boolean;
  interactionMode?: 'select' | 'boxselect' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow';
  isLoading: boolean;
  currentView?: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';
}

interface ToolbarItemDef {
  id: string;
  isDivider?: boolean;
  isActive?: boolean;
  render: (inOverflow?: boolean) => React.ReactNode;
}

const GAP_PX = 4; // gap-1
const GROUP_PAD_PX = 10; // p-1 (4px * 2) + border (2px)
const OVERFLOW_BTN_PX = 34;

export const Toolbar: React.FC<ToolbarProps> = ({
  onOpenFile,
  onOpenNativeDialog,
  onFitView,
  onResetView,
  onToggleGrid,
  onToggleCamera,
  onToggleSection,
  onToggleMeasure,
  onToggleOrbit,
  onTogglePan,
  onToggleBoxSelect,
  onToggleZoomWindow,
  onOpenPrint,
  onOpenPdfWorkbench,
  onToggleTheme,
  onOpenExtensions,
  onSetView,
  onToggleViewLock,
  isViewLocked = false,
  isGridOn,
  isOrtho,
  is2DMode = false,
  theme = 'dark',
  isSectionOn,
  isMeasureOn,
  interactionMode = 'select',
  isLoading,
  currentView = 'iso'
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const overflowWrapperRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState<number>(999);
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onOpenFile(e.target.files[0]);
      e.target.value = '';
    }
  };

  const items: ToolbarItemDef[] = [
    {
      id: 'open',
      render: () => (
        <button
          className="btn-toolbar"
          title="開啟圖檔 (.dwg, .dxf, .dwf, .dwfx, .dws, .dwt, .sldasm, .slddrw, .sldprt, .step, .stp, .glb, .stl, .skp)"
          onClick={async () => {
            if (onOpenNativeDialog) {
              const handled = await onOpenNativeDialog();
              if (handled) return;
            }
            fileInputRef.current?.click();
          }}
          disabled={isLoading}
        >
          <FolderOpen className="w-4 h-4" />
          <span>開啟圖檔</span>
        </button>
      )
    },
    {
      id: 'div-1',
      isDivider: true,
      render: () => <div className="h-4 w-px bg-[var(--border-main)] mx-1 shrink-0" />
    },
    {
      id: 'view-select',
      render: () => (
        <select
          className={`px-2 py-1.5 rounded border border-[var(--border-main)] bg-[var(--toolbar-bg)] text-[var(--text-primary)] hover:border-[var(--border-hover)] focus:outline-none ${
            isViewLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
          }`}
          onChange={(e) => onSetView(e.target.value as any)}
          value={currentView}
          disabled={isViewLocked}
          title={isViewLocked ? '視角已鎖定，請先點擊右側鎖頭解鎖' : '切換標準視角'}
        >
          <option value="iso">等角視角 (ISO)</option>
          <option value="top">俯視圖 (Top)</option>
          <option value="bottom">仰視圖 (Bottom)</option>
          <option value="front">前視圖 (Front)</option>
          <option value="back">後視圖 (Back)</option>
          <option value="left">左視圖 (Left)</option>
          <option value="right">右視圖 (Right)</option>
        </select>
      )
    },
    {
      id: 'view-lock',
      isActive: isViewLocked,
      render: () => (
        <button
          type="button"
          className={`btn-toolbar !px-2 ${isViewLocked ? 'active' : ''}`}
          title={
            isViewLocked
              ? '視角已鎖定（防止平面圖誤轉，中鍵拖曳自動平移；點擊解鎖）'
              : '鎖定視角旋轉（防止誤轉）'
          }
          onClick={onToggleViewLock}
          aria-label={isViewLocked ? '解鎖視角' : '鎖定視角'}
        >
          {isViewLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
        </button>
      )
    },
    {
      id: 'reset-view',
      render: () => (
        <button
          className="btn-toolbar"
          title="返回圖檔讀入時原本視角"
          onClick={onResetView}
        >
          <RotateCcw className="w-4 h-4" />
          <span>返回</span>
        </button>
      )
    },
    {
      id: 'fit-view',
      render: () => (
        <button
          className="btn-toolbar"
          title="最適大小 (Zoom Extents)"
          onClick={onFitView}
        >
          <Maximize2 className="w-4 h-4" />
          <span>最適</span>
        </button>
      )
    },
    {
      id: 'box-select',
      isActive: interactionMode === 'boxselect',
      render: () => (
        <button
          className={`btn-toolbar ${interactionMode === 'boxselect' ? 'active' : ''}`}
          title="單點 / 框選物件 (快速鍵 A，選取後按右鍵可將顏色與線型切換為依圖層，Esc 退出)"
          onClick={onToggleBoxSelect}
        >
          <BoxSelect className="w-4 h-4" />
          <span>選取 (A)</span>
        </button>
      )
    },
    {
      id: 'zoom-window',
      isActive: interactionMode === 'zoomwindow',
      render: () => (
        <button
          className={`btn-toolbar ${interactionMode === 'zoomwindow' ? 'active' : ''}`}
          title="局部區域放大 (快速鍵 Z，左鍵框選放大區域，Esc 退出)"
          onClick={onToggleZoomWindow}
        >
          <img src="/images/magnifier.svg" alt="局部" className="toolbar-svg-icon w-4 h-4 object-contain" />
          <span>局部 (Z)</span>
        </button>
      )
    },
    {
      id: 'camera-toggle',
      isActive: isOrtho && !is2DMode,
      render: () => (
        <button
          className={`btn-toolbar ${isOrtho && !is2DMode ? 'active' : ''}`}
          title={
            is2DMode
              ? '2D 圖檔停用透視切換'
              : isOrtho
                ? '正交視角 (點擊切換為透視)'
                : '透視視角 (點擊切換為正交)'
          }
          onClick={onToggleCamera}
          disabled={is2DMode}
        >
          <img src="/images/perspective.svg" alt="透視" className="toolbar-svg-icon w-4 h-4 object-contain" />
          <span>{isOrtho ? '正交' : '透視'}</span>
        </button>
      )
    },
    {
      id: 'grid-toggle',
      isActive: isGridOn,
      render: () => (
        <button
          className={`btn-toolbar ${isGridOn ? 'active' : ''}`}
          title="顯示/隱藏 格線與座標軸"
          onClick={onToggleGrid}
        >
          <Grid className="w-4 h-4" />
          <span>格線</span>
        </button>
      )
    },
    {
      id: 'div-2',
      isDivider: true,
      render: () => <div className="h-4 w-px bg-[var(--border-main)] mx-1 shrink-0" />
    },
    {
      id: 'orbit',
      isActive: interactionMode === 'orbit',
      render: () => (
        <button
          className={`btn-toolbar ${interactionMode === 'orbit' ? 'active' : ''}`}
          title={
            isViewLocked
              ? '視角已鎖定，請先點擊視角旁的鎖頭解鎖後再旋轉'
              : '旋轉視角 (Orbit - 左鍵拖曳旋轉視角，對應無中鍵滑鼠，Esc 退出)'
          }
          onClick={onToggleOrbit}
          disabled={isViewLocked}
        >
          <img src="/images/orbit.svg" alt="旋轉" className="toolbar-svg-icon w-4 h-4 object-contain" />
          <span>旋轉</span>
        </button>
      )
    },
    {
      id: 'pan',
      isActive: interactionMode === 'pan',
      render: () => (
        <button
          className={`btn-toolbar ${interactionMode === 'pan' ? 'active' : ''}`}
          title="平移視角 (Pan - 左鍵拖曳平移視角，對應無中鍵滑鼠，Esc 退出)"
          onClick={onTogglePan}
        >
          <img src="/images/pan.svg" alt="平移" className="toolbar-svg-icon w-4 h-4 object-contain" />
          <span>平移</span>
        </button>
      )
    },
    {
      id: 'div-3',
      isDivider: true,
      render: () => <div className="h-4 w-px bg-[var(--border-main)] mx-1 shrink-0" />
    },
    {
      id: 'section',
      isActive: isSectionOn,
      render: () => (
        <button
          className={`btn-toolbar ${isSectionOn ? 'active' : ''}`}
          title="3D 剖面切片工具"
          onClick={onToggleSection}
        >
          <Scissors className="w-4 h-4" />
          <span>剖切</span>
        </button>
      )
    },
    {
      id: 'measure',
      isActive: isMeasureOn,
      render: () => (
        <button
          className={`btn-toolbar ${isMeasureOn ? 'active' : ''}`}
          title="點對點距離測量工具 (支援自動鎖點與水平/垂直吸附，Shift 強制正交，Esc 退出)"
          onClick={onToggleMeasure}
        >
          <img src="/images/ruler.svg" alt="測量" className="toolbar-svg-icon w-4 h-4 object-contain" />
          <span>測量</span>
        </button>
      )
    },
    {
      id: 'div-5',
      isDivider: true,
      render: () => <div className="h-4 w-px bg-[var(--border-main)] mx-1 shrink-0" />
    },
    {
      id: 'theme-toggle',
      render: () => (
        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切換至亮色版面 (Light)' : '切換至暗色版面 (Dark)'}
          className="relative inline-flex items-center w-14 h-7 rounded-full p-1 transition-colors border border-[var(--border-main)] bg-[var(--toolbar-bg)] cursor-pointer shrink-0"
          aria-label="切換亮暗版面"
        >
          <span className="flex w-full items-center justify-between px-1 pointer-events-none">
            <Moon className={`w-3.5 h-3.5 ${theme === 'dark' ? 'text-[#36e28c]' : 'text-[#c0a5a5]'}`} />
            <Sun className={`w-3.5 h-3.5 ${theme === 'light' ? 'text-[#984848]' : 'text-[#c0a5a5]'}`} />
          </span>
          <span
            className={`absolute top-1/2 -translate-y-1/2 left-[6px] w-[13px] h-[13px] rounded-full shadow transition-transform duration-200 ${
              theme === 'light'
                ? 'translate-x-[29px] bg-[#984848]'
                : 'translate-x-0 bg-[#36e28c]'
            }`}
          />
        </button>
      )
    }
  ];

  const secondaryItems: ToolbarItemDef[] = [
    {
      id: 'print',
      isActive: interactionMode === 'printwindow',
      render: () => (
        <button
          className={`btn-toolbar ${interactionMode === 'printwindow' ? 'active' : ''}`}
          title="列印與轉 PDF 輸出 (支援全視窗、自由框選或鎖定 A 系列比例)"
          onClick={onOpenPrint}
        >
          <Printer className="w-4 h-4" />
          <span>列印</span>
        </button>
      )
    },
    {
      id: 'pdf-workbench',
      render: () => (
        <button
          className="btn-toolbar"
          title="PDF 視覺化頁面提取、排序、旋轉、多檔合併與壓縮工作台"
          onClick={onOpenPdfWorkbench}
        >
          <FileStack className="w-4 h-4" />
          <span>PDF 工具</span>
        </button>
      )
    },
    {
      id: 'div-4',
      isDivider: true,
      render: () => <div className="h-4 w-px bg-[var(--border-main)] mx-1 shrink-0" />
    },
    {
      id: 'extensions',
      render: () => (
        <button
          className="btn-toolbar"
          title="右鍵或點擊開啟擴充功能視窗（轉檔、編輯、外掛）"
          onClick={onOpenExtensions}
        >
          <Wrench className="w-4 h-4" />
          <span>擴充功能</span>
        </button>
      )
    }
  ];

  const recalculateVisible = useCallback(() => {
    const track = trackRef.current;
    const measure = measureRef.current;
    if (!track || !measure) return;

    const available = track.clientWidth - GROUP_PAD_PX;
    const children = Array.from(measure.children) as HTMLElement[];
    if (children.length === 0) return;

    const widths = children.map((el) => el.getBoundingClientRect().width);
    const totalAll = widths.reduce((sum, w) => sum + w, 0) + GAP_PX * Math.max(0, widths.length - 1);

    if (totalAll <= available) {
      setVisibleCount(items.length);
      setIsOverflowOpen(false);
      return;
    }

    const budget = available - OVERFLOW_BTN_PX - GAP_PX;
    let used = 0;
    let fit = 0;
    for (let i = 0; i < widths.length; i++) {
      const nextUsed = used + widths[i] + (i > 0 ? GAP_PX : 0);
      if (nextUsed <= budget) {
        used = nextUsed;
        fit = i + 1;
      } else {
        break;
      }
    }

    // Always keep at least the primary "開啟圖檔" button visible, and avoid trailing dividers
    fit = Math.max(1, fit);
    while (fit > 1 && items[fit - 1]?.isDivider) {
      fit--;
    }
    setVisibleCount(fit);
  }, [items.length]);

  useLayoutEffect(() => {
    recalculateVisible();
  }, [recalculateVisible, isOrtho]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const ro = new ResizeObserver(() => {
      recalculateVisible();
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [recalculateVisible]);

  // Close overflow popover on outside click or Escape
  useEffect(() => {
    if (!isOverflowOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (overflowWrapperRef.current && !overflowWrapperRef.current.contains(e.target as Node)) {
        setIsOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOverflowOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOverflowOpen]);

  const visibleItems = items.slice(0, visibleCount);
  const overflowItems = items.slice(visibleCount).filter((item, idx, arr) => {
    if (!item.isDivider) return true;
    // Drop leading/trailing dividers in overflow panel
    return idx > 0 && idx < arr.length - 1;
  });
  const hasOverflow = overflowItems.length > 0;
  const hasActiveInOverflow = overflowItems.some((item) => item.isActive);

  return (
    <header className="cad-toolbar">
      {/* Left Branding: fixed 360px width matching cad-sidebar so toolbar-group left edge aligns with main viewport */}
      <div className="w-[360px] px-[14px] flex items-center shrink-0">
        <a
          href="https://www.eco-glisten.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2.5 hover:opacity-90 transition group cursor-pointer"
          title="曜昇綠能股份有限公司 (前往官網 https://www.eco-glisten.com/)"
        >
          <img
            src="/images/logo_web.png"
            alt="曜昇綠能股份有限公司 Logo"
            className="h-10 object-contain drop-shadow"
          />
          <div className="text-left">
            <div className="company-title text-[var(--text-primary)] group-hover:text-[var(--accent)] transition whitespace-nowrap">
              曜昇綠能股份有限公司
            </div>
            <div className="company-subtitle text-[var(--text-secondary)] whitespace-nowrap">
              Eco Glisten Co., Ltd.
            </div>
          </div>
        </a>
      </div>

      {/* Operations Track: left edge flush with main viewport left border */}
      <div ref={trackRef} className="relative flex-1 min-w-0 flex flex-col items-start gap-1.5">
        <input
          type="file"
          ref={fileInputRef}
          className="hidden"
          accept=".dwg,.dxf,.dwf,.dwfx,.dws,.dwt,.sldasm,.slddrw,.sldprt,.step,.stp,.iges,.igs,.glb,.gltf,.stl,.skp"
          onChange={handleFileChange}
        />

        {/* Hidden single-row measurement strip for Row 1 */}
        <div
          ref={measureRef}
          aria-hidden="true"
          className="absolute left-0 top-0 invisible pointer-events-none flex items-center gap-1 whitespace-nowrap"
        >
          {items.map((item) => (
            <div key={`m-${item.id}`} className="flex items-center shrink-0">
              {item.render()}
            </div>
          ))}
        </div>

        {/* Row 1: Primary CAD & Viewport Tools */}
        <div className="toolbar-group relative flex items-center gap-1 p-1 rounded-lg shadow-inner max-w-full">
          {visibleItems.map((item) => (
            <div key={item.id} className="flex items-center shrink-0">
              {item.render()}
            </div>
          ))}

          {hasOverflow && (
            <div ref={overflowWrapperRef} className="relative flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setIsOverflowOpen((prev) => !prev)}
                title={isOverflowOpen ? '收合更多工具' : '展開更多工具'}
                aria-expanded={isOverflowOpen}
                aria-label="展開或收合工具列"
                className={`btn-toolbar !px-2 ${
                  isOverflowOpen || hasActiveInOverflow ? 'active' : ''
                }`}
              >
                {isOverflowOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronsRight className="w-4 h-4" />
                )}
              </button>

              {isOverflowOpen && (
                <div
                  className="absolute right-0 top-full mt-2 z-50 bg-[var(--card-bg)] border border-[var(--border-main)] rounded-lg shadow-2xl p-2 flex flex-wrap items-center gap-1.5 min-w-[260px] max-w-[85vw]"
                  onClick={() => {
                    // Keep open if clicking select, otherwise allow quick tool selection
                  }}
                >
                  {overflowItems.map((item) => (
                    <div key={`ov-${item.id}`} className="flex items-center shrink-0">
                      {item.isDivider ? (
                        <div className="h-4 w-px bg-[var(--border-main)] mx-0.5 shrink-0" />
                      ) : (
                        item.render(true)
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Row 2: Print, PDF Workbench & Extensions */}
        <div className="toolbar-group flex flex-wrap items-center gap-1 p-1 rounded-lg shadow-inner max-w-full">
          {secondaryItems.map((item) => (
            <div key={item.id} className="flex items-center shrink-0">
              {item.render()}
            </div>
          ))}
        </div>
      </div>
    </header>
  );
};
