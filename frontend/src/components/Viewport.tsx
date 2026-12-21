import React, { useEffect, useRef, useState } from 'react';
import { CadSceneManager } from '../cad/renderer/CadSceneManager';
import type { MeasureResult, MeasureHoverState } from '../cad/renderer/CadSceneManager';
import type { CadModelData, SelectedCadObject } from '../types/cad';
import { Loader2, Scissors, UploadCloud, FileText } from 'lucide-react';
import { SnowfallOverlay } from './SnowfallOverlay';
import { FirecrackerOverlay } from './FirecrackerOverlay';
import { CarnationPetalsOverlay } from './CarnationPetalsOverlay';
import { DendrobiumOverlay } from './DendrobiumOverlay';
import { NationalFlagOverlay } from './NationalFlagOverlay';

interface ViewportProps {
  modelData: CadModelData | null;
  selectedObject?: SelectedCadObject | null;
  onObjectSelected: (obj: SelectedCadObject | null) => void;
  onSelectionCountChange?: (count: number) => void;
  onContextMenuOpen: (x: number, y: number, obj: SelectedCadObject | null) => void;
  isSectionOn: boolean;
  isMeasureOn: boolean;
  measureResult: MeasureResult | null;
  onMeasureResult: (result: MeasureResult | null) => void;
  onClearMeasure: () => void;
  isLoading: boolean;
  isDragging?: boolean;
  currentFilePath?: string;
  interactionMode?: 'select' | 'boxselect' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow';
  selectedCount?: number;
  printRatioMode?: 'free' | 'a_landscape' | 'a_portrait';
  onPrintWindowComplete?: (rect: { left: number; top: number; width: number; height: number }) => void;
  onModeExit?: () => void;
  sceneManagerRef: React.MutableRefObject<CadSceneManager | null>;
  festiveMode?: 'none' | 'christmas' | 'cny' | 'mothersday' | 'fathersday' | 'national';
  onToggleChristmasPreview?: () => void;
  onToggleCnyPreview?: () => void;
  onToggleMothersDayPreview?: () => void;
  onToggleFathersDayPreview?: () => void;
  onToggleNationalPreview?: () => void;
}

export const Viewport: React.FC<ViewportProps> = ({
  modelData,
  onObjectSelected,
  onSelectionCountChange,
  onContextMenuOpen,
  isSectionOn,
  isMeasureOn,
  measureResult,
  onMeasureResult,
  onClearMeasure,
  isLoading,
  isDragging = false,
  currentFilePath,
  interactionMode = 'select',
  selectedCount = 0,
  printRatioMode = 'free',
  onPrintWindowComplete,
  onModeExit,
  sceneManagerRef,
  festiveMode = 'none',
  onToggleChristmasPreview,
  onToggleCnyPreview,
  onToggleMothersDayPreview,
  onToggleFathersDayPreview,
  onToggleNationalPreview
}) => {
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [sectionDist, setSectionDist] = useState(0);
  const [sectionAxis, setSectionAxis] = useState<'x' | 'y' | 'z'>('z');
  const [zoomRect, setZoomRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [isSnowOn, setIsSnowOn] = useState(true);
  const [isFirecrackerOn, setIsFirecrackerOn] = useState(true);
  const [isPetalsOn, setIsPetalsOn] = useState(true);
  const [isOrchidOn, setIsOrchidOn] = useState(true);
  const [isFlagOn, setIsFlagOn] = useState(true);
  const [selectBoxRect, setSelectBoxRect] = useState<{ left: number; top: number; width: number; height: number; crossing: boolean } | null>(null);
  const [printRect, setPrintRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [measureHover, setMeasureHover] = useState<MeasureHoverState | null>(null);
  const onPrintWindowCompleteRef = useRef(onPrintWindowComplete);
  const onObjectSelectedRef = useRef(onObjectSelected);
  const onSelectionCountChangeRef = useRef(onSelectionCountChange);
  const onContextMenuOpenRef = useRef(onContextMenuOpen);
  const onModeExitRef = useRef(onModeExit);

  useEffect(() => {
    onPrintWindowCompleteRef.current = onPrintWindowComplete;
    onObjectSelectedRef.current = onObjectSelected;
    onSelectionCountChangeRef.current = onSelectionCountChange;
    onContextMenuOpenRef.current = onContextMenuOpen;
    onModeExitRef.current = onModeExit;
  });

  useEffect(() => {
    if (!canvasHostRef.current) return;

    const manager = new CadSceneManager(canvasHostRef.current, {
      onObjectSelected: (obj) => onObjectSelectedRef.current(obj),
      onSelectionCountChange: (count) => onSelectionCountChangeRef.current?.(count),
      onContextMenuOpen: (x, y, obj) => onContextMenuOpenRef.current(x, y, obj),
      onMeasureResult,
      onMeasureHover: (st) => setMeasureHover(st),
      onZoomWindowChange: (rect) => setZoomRect(rect),
      onSelectBoxChange: (rect) => setSelectBoxRect(rect),
      onPrintWindowChange: (rect) => setPrintRect(rect),
      onPrintWindowComplete: (rect) => onPrintWindowCompleteRef.current?.(rect),
      onModeExit: () => onModeExitRef.current?.()
    });
    sceneManagerRef.current = manager;

    return () => {
      manager.dispose();
      sceneManagerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (sceneManagerRef.current && modelData) {
      sceneManagerRef.current.loadCadModel(modelData);
    }
  }, [modelData]);

  const handleSectionDistChange = (val: number) => {
    setSectionDist(val);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setSectionClipping(isSectionOn, val, sectionAxis);
    }
  };

  const handleSectionAxisChange = (axis: 'x' | 'y' | 'z') => {
    setSectionAxis(axis);
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setSectionClipping(isSectionOn, sectionDist, axis);
    }
  };

  useEffect(() => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setSectionClipping(isSectionOn, sectionDist, sectionAxis);
    }
  }, [isSectionOn]);

  useEffect(() => {
    if (sceneManagerRef.current) {
      sceneManagerRef.current.setMeasureMode(isMeasureOn);
    }
  }, [isMeasureOn]);

  return (
    <div className="relative w-full h-full overflow-hidden select-none bg-[var(--app-bg)]">
      {/* Dedicated Three.js canvas container */}
      <div ref={canvasHostRef} className="absolute inset-0 w-full h-full pointer-events-auto" />

      {/* Zoom Window Selection Marquee */}
      {zoomRect && (
        <div
          className="absolute z-30 pointer-events-none border-2 border-dashed border-sky-400 bg-sky-400/15 shadow-[0_0_12px_rgba(56,189,248,0.35)]"
          style={{
            left: `${zoomRect.left}px`,
            top: `${zoomRect.top}px`,
            width: `${zoomRect.width}px`,
            height: `${zoomRect.height}px`
          }}
        />
      )}

      {/* A-key Multi-Select / Box Select Marquee */}
      {selectBoxRect && (
        <div
          className={`absolute z-30 pointer-events-none border-2 ${
            selectBoxRect.crossing
              ? 'border-dashed border-emerald-400 bg-emerald-400/15 shadow-[0_0_12px_rgba(52,211,153,0.35)]'
              : 'border-solid border-sky-400 bg-sky-400/15 shadow-[0_0_12px_rgba(56,189,248,0.35)]'
          }`}
          style={{
            left: `${selectBoxRect.left}px`,
            top: `${selectBoxRect.top}px`,
            width: `${selectBoxRect.width}px`,
            height: `${selectBoxRect.height}px`
          }}
        />
      )}

      {/* Box Select Mode Banner */}
      {interactionMode === 'boxselect' && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 pointer-events-none px-3 py-1.5 rounded-lg bg-slate-900/90 border border-cyan-500/70 text-xs text-cyan-200 shadow-lg flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
          <span>
            選取模式 (A)：單點或拖曳框選圖元
            {selectedCount > 0 ? `（已選 ${selectedCount} 個，按右鍵可切換為依圖層）` : '（左→右全包覆 / 右→左碰觸，Esc 退出）'}
          </span>
        </div>
      )}

      {/* Print Region Selection Marquee */}
      {printRect && (
        <div
          className="absolute z-30 pointer-events-none border-2 border-dashed border-emerald-400 bg-emerald-400/15 shadow-[0_0_12px_rgba(52,211,153,0.35)]"
          style={{
            left: `${printRect.left}px`,
            top: `${printRect.top}px`,
            width: `${printRect.width}px`,
            height: `${printRect.height}px`
          }}
        >
          <span className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-500 text-emerald-300 whitespace-nowrap">
            {printRatioMode === 'a_landscape'
              ? '列印框選: A系列橫式 (√2:1)'
              : printRatioMode === 'a_portrait'
                ? '列印框選: A系列直式 (1:√2)'
                : '列印框選: 自由比例'}
          </span>
        </div>
      )}

      {/* PV Viewer Logo Top-Left of Viewport Window */}
      <div className="absolute top-4 left-4 z-10 pointer-events-none flex items-center select-none">
        <img
          src="/images/pv_viewer_logo.svg"
          alt="PV Viewer Logo"
          className="w-14 h-14 object-contain"
        />
      </div>

      {/* Empty state prompt when no file loaded */}
      {!modelData && !isLoading && !isDragging && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center pointer-events-none">
          <div className="bg-[var(--card-bg)]/90 border border-[var(--border-main)] px-8 py-6 rounded-2xl backdrop-blur-sm flex flex-col items-center gap-3 text-center shadow-2xl">
            <UploadCloud className="w-10 h-10 text-[var(--accent)]" />
            <div className="text-[var(--text-primary)] text-sm font-medium">
              請將圖檔拖曳至此視窗中，或點擊上方「開啟圖檔」
            </div>
            <div className="text-[var(--text-secondary)] text-xs">
              支援格式：.dwg / .dxf / .dwf / .dwfx / .dws / .dwt / .step / .stp / .glb / .stl / .skp / .sldasm / .slddrw / .sldprt
            </div>
          </div>
        </div>
      )}

      {/* SolidWorks Info Card when 3D mesh is unavailable (e.g. SW 2015+ proprietary container) */}
      {modelData?.category === 'solidworks' && !modelData.solidworksData?.mesh_available && !isLoading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none p-6">
          <div className="bg-[#0a1626]/92 border border-[#1f487a] px-7 py-6 rounded-2xl backdrop-blur-md max-w-lg w-full shadow-2xl space-y-3 pointer-events-auto">
            <div className="flex items-center justify-between border-b border-[#17365c] pb-2.5">
              <span className="text-[15px] text-sky-400 tracking-wide">
                {modelData.solidworksData?.format_description || 'SolidWorks 檔案'}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-[#102640] border border-[#17365c] text-slate-300">
                .{modelData.format?.toUpperCase()}
              </span>
            </div>

            <div className="space-y-1.5 text-[12px] text-slate-300">
              <div><span className="text-slate-400">檔案名稱：</span>{modelData.filename}</div>
              {modelData.solidworksData?.file_size !== undefined && (
                <div>
                  <span className="text-slate-400">檔案大小：</span>
                  {(modelData.solidworksData.file_size / 1024).toFixed(1)} KB
                </div>
              )}
              <div>
                <span className="text-slate-400">容器格式：</span>
                {modelData.solidworksData?.is_sw_2015_plus
                  ? `SolidWorks 2015+ 新版專有二進位格式${modelData.solidworksData.parasolid_version ? ` (${modelData.solidworksData.parasolid_version})` : ''}`
                  : modelData.solidworksData?.is_valid_ole
                    ? 'Microsoft OLE2 複合文件'
                    : '未知或加密二進位格式'}
              </div>
            </div>

            {modelData.solidworksData?.preview_url && (
              <div className="rounded-lg border border-[#17365c] bg-black/30 p-2 flex justify-center">
                <img
                  src={modelData.solidworksData.preview_url}
                  alt="SolidWorks 內嵌預覽圖"
                  className="max-h-56 object-contain rounded"
                />
              </div>
            )}

            {modelData.solidworksData?.notice && (
              <div className="text-[12px] text-amber-200/90 bg-amber-950/40 border border-amber-700/50 rounded-lg p-3 leading-relaxed">
                {modelData.solidworksData.notice}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DWF / DWFx Package Info Card */}
      {modelData?.category === 'autocad_package' && modelData.dwfData && !isLoading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none p-6">
          <div className="bg-[#0a1626]/92 border border-[#1f487a] px-7 py-6 rounded-2xl backdrop-blur-md max-w-lg w-full shadow-2xl space-y-3 pointer-events-auto">
            <div className="flex items-center justify-between border-b border-[#17365c] pb-2.5">
              <span className="text-[15px] text-sky-400 tracking-wide">
                Autodesk DWF / DWFx 封裝圖檔
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-[#102640] border border-[#17365c] text-slate-300">
                .{modelData.format?.toUpperCase()}
              </span>
            </div>

            <div className="space-y-1.5 text-[12px] text-slate-300">
              <div><span className="text-slate-400">檔案名稱：</span>{modelData.filename}</div>
              <div>
                <span className="text-slate-400">封裝結構：</span>
                {modelData.dwfData.is_valid_container
                  ? `有效 ZIP/XPS 容器（共 ${modelData.dwfData.files_in_package ?? 0} 個內部檔案）`
                  : '無法識別容器結構'}
              </div>
              <div>
                <span className="text-slate-400">圖紙數量：</span>
                {modelData.dwfData.sheet_count} 頁{modelData.dwfData.has_3d_model ? '（包含 3D 串流）' : ''}
              </div>
            </div>

            {modelData.dwfData.preview_url && (
              <div className="rounded-lg border border-[#17365c] bg-black/30 p-2 flex justify-center">
                <img
                  src={modelData.dwfData.preview_url}
                  alt="DWF 縮圖預覽"
                  className="max-h-56 object-contain rounded"
                />
              </div>
            )}

            {modelData.dwfData.sheets.length > 0 && (
              <div className="max-h-32 overflow-y-auto bg-slate-950/60 border border-[#17365c] rounded p-2 font-mono text-[11px] text-slate-400 space-y-0.5">
                {modelData.dwfData.sheets.map((s, idx) => (
                  <div key={idx} className="truncate">• {s}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Drag & Drop highlight overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-cyan-950/60 border-4 border-dashed border-cyan-400 backdrop-blur-sm pointer-events-none">
          <UploadCloud className="w-14 h-14 text-cyan-300 animate-bounce mb-2" />
          <span className="text-base font-bold text-cyan-200">放開滑鼠以立即讀取圖檔</span>
        </div>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm text-cyan-400">
          <Loader2 className="w-10 h-10 animate-spin mb-2" />
          <span className="text-sm font-medium">正在解析圖檔幾何與架構...</span>
        </div>
      )}

      {/* Measurement Snap / Ortho Aim Reticle */}
      {isMeasureOn && measureHover && (
        <div
          className="absolute z-30 pointer-events-none"
          style={{
            left: `${measureHover.screenX}px`,
            top: `${measureHover.screenY}px`,
            transform: 'translate(-50%, -50%)'
          }}
        >
          <img
            src="/images/aim.svg"
            alt="鎖點準心"
            className="w-6 h-6 object-contain"
            style={{
              filter: measureHover.snapped
                ? 'invert(1) drop-shadow(0 0 6px rgba(34, 197, 94, 0.95))'
                : measureHover.orthoAxis
                  ? 'invert(1) drop-shadow(0 0 6px rgba(56, 189, 248, 0.95))'
                  : 'invert(1) opacity(0.65)'
            }}
          />
          {(measureHover.snapped || measureHover.orthoAxis) && (
            <div
              className={`absolute left-5 -top-3 px-1.5 py-0.5 rounded whitespace-nowrap border ${
                measureHover.snapped
                  ? 'bg-emerald-950/90 border-emerald-500 text-emerald-300'
                  : 'bg-sky-950/90 border-sky-400 text-sky-300'
              }`}
            >
              {measureHover.snapped
                ? measureHover.snapType === 'endpoint'
                  ? '鎖點: 端點'
                  : measureHover.snapType === 'midpoint'
                    ? '鎖點: 中點'
                    : measureHover.snapType === 'center'
                      ? '鎖點: 圓心'
                      : '鎖點: 頂點'
                : measureHover.orthoAxis === 'H'
                  ? '水平吸附'
                  : '垂直吸附'}
            </div>
          )}
        </div>
      )}

      {/* Measurement HUD Top-Left */}
      {isMeasureOn && (
        <div className="absolute top-28 left-4 z-20 bg-slate-900/90 border border-amber-800/80 p-3 rounded-xl shadow-2xl backdrop-blur-sm text-xs w-72 space-y-2">
          <div className="flex items-center justify-between text-amber-400 font-bold">
            <span className="flex items-center gap-1.5">
              <img src="/images/ruler.svg" alt="測量" className="w-4 h-4 object-contain invert" />
              <span>點對點距離測量工具</span>
            </span>
            {measureResult && (
              <button
                onClick={onClearMeasure}
                className="text-slate-400 hover:text-white text-[10px] underline"
              >
                重測
              </button>
            )}
          </div>
          {measureResult ? (
            <div className="space-y-1 font-mono text-[11px] bg-slate-950/80 p-2 rounded border border-slate-800">
              <div className="text-xs font-bold text-emerald-400">
                直線距離: {measureResult.distance.toFixed(3)} mm
              </div>
              <div className="text-slate-400 grid grid-cols-3 gap-1 pt-1 border-t border-slate-800 text-[10px]">
                <div>ΔX: {measureResult.dx.toFixed(2)}</div>
                <div>ΔY: {measureResult.dy.toFixed(2)}</div>
                <div>ΔZ: {measureResult.dz.toFixed(2)}</div>
              </div>
            </div>
          ) : measureHover?.liveDistance !== undefined ? (
            <div className="space-y-1 bg-slate-950/80 p-2 rounded border border-slate-800">
              <div className="text-amber-300">
                即時距離: {measureHover.liveDistance.toFixed(3)} mm
              </div>
              <div className="text-slate-400 grid grid-cols-3 gap-1 pt-1 border-t border-slate-800">
                <div>ΔX: {(measureHover.dx ?? 0).toFixed(2)}</div>
                <div>ΔY: {(measureHover.dy ?? 0).toFixed(2)}</div>
                <div>ΔZ: {(measureHover.dz ?? 0).toFixed(2)}</div>
              </div>
            </div>
          ) : (
            <div className="text-slate-400 text-[11px]">
              以滑鼠<kbd className="kbd text-amber-400 mx-1">左鍵</kbd>點選模型上之第 1 點與第 2 點（支援鎖點與水平／垂直吸附，按住 Shift 強制正交）...
            </div>
          )}
        </div>
      )}

      {/* 3D Section Slider HUD */}
      {isSectionOn && (
        <div className="absolute top-4 right-4 z-20 bg-slate-900/90 border border-rose-900/60 p-3 rounded-xl shadow-xl backdrop-blur-sm text-xs w-64 space-y-2">
          <div className="flex items-center justify-between text-rose-400 font-bold">
            <span className="flex items-center gap-1.5">
              <Scissors className="w-4 h-4" />
              <span>3D 剖面切片工具</span>
            </span>
            <span className="font-mono text-[11px]">{sectionDist.toFixed(1)} mm</span>
          </div>

          <div className="flex gap-1">
            {(['x', 'y', 'z'] as const).map((ax) => (
              <button
                key={ax}
                className={`flex-1 py-1 rounded text-center font-bold uppercase transition-colors ${
                  sectionAxis === ax
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                }`}
                onClick={() => handleSectionAxisChange(ax)}
              >
                {ax} 軸剖切
              </button>
            ))}
          </div>

          <input
            type="range"
            min="-200"
            max="200"
            value={sectionDist}
            onChange={(e) => handleSectionDistChange(parseFloat(e.target.value))}
            className="w-full accent-rose-500 cursor-pointer"
          />
        </div>
      )}

      {/* HUD Info Bottom-Left */}
      <SnowfallOverlay enabled={festiveMode === 'christmas' && isSnowOn} />
      <FirecrackerOverlay enabled={festiveMode === 'cny' && isFirecrackerOn} />
      <CarnationPetalsOverlay enabled={festiveMode === 'mothersday' && isPetalsOn} />
      <DendrobiumOverlay enabled={festiveMode === 'fathersday' && isOrchidOn} />
      <NationalFlagOverlay enabled={festiveMode === 'national' && isFlagOn} />

      <div className="absolute bottom-3 left-3 z-10 text-[11px] text-[var(--text-secondary)] pointer-events-none bg-[var(--surface-recessed)] px-2.5 py-1.5 rounded border border-[var(--border-main)] backdrop-blur-sm">
        <div>視角控制: <span className="text-[var(--text-primary)]">中鍵 Orbit ｜ Shift+中鍵 Pan ｜ 滾輪 Zoom</span></div>
        <div>互動: <span className="text-[var(--accent)]">左鍵 拾取圖元</span> ｜ <span className="text-[#d4a5a5]">右鍵 擴充功能視窗</span></div>
      </div>

      {/* Bottom-Right: File Full Path / Name Display & Version Indicator */}
      <div className="absolute bottom-3 right-3 z-10 flex items-center gap-2">
        {(currentFilePath || modelData?.filename) && (
          <div
            className="flex items-center gap-2 text-[12px] text-[var(--text-primary)] bg-[var(--surface-recessed)] px-3 py-1.5 rounded border border-[var(--border-main)] backdrop-blur-sm max-w-[55vw] shadow-lg"
            title={currentFilePath || modelData?.filename}
          >
            <FileText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="break-all select-text">
              {currentFilePath || modelData?.filename}
            </span>
          </div>
        )}
        {festiveMode === 'christmas' && (
          <button
            type="button"
            onClick={() => setIsSnowOn((prev) => !prev)}
            title={isSnowOn ? '關閉飄雪動畫' : '開啟飄雪動畫'}
            aria-label="開啟或關閉飄雪動畫"
            className={`text-[11px] px-1.5 py-1 rounded border bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-all shrink-0 ${
              isSnowOn
                ? 'border-[var(--border-hover)] opacity-100'
                : 'border-[var(--border-main)] opacity-45 hover:opacity-90'
            }`}
          >
            ⛄
          </button>
        )}
        {festiveMode === 'cny' && (
          <button
            type="button"
            onClick={() => setIsFirecrackerOn((prev) => !prev)}
            title={isFirecrackerOn ? '關閉鞭炮動畫' : '開啟鞭炮動畫'}
            aria-label="開啟或關閉鞭炮動畫"
            className={`text-[11px] px-1.5 py-1 rounded border bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-all shrink-0 ${
              isFirecrackerOn
                ? 'border-[var(--border-hover)] opacity-100'
                : 'border-[var(--border-main)] opacity-45 hover:opacity-90'
            }`}
          >
            🧨
          </button>
        )}
        {festiveMode === 'mothersday' && (
          <button
            type="button"
            onClick={() => setIsPetalsOn((prev) => !prev)}
            title={isPetalsOn ? '關閉康乃馨花瓣動畫' : '開啟康乃馨花瓣動畫'}
            aria-label="開啟或關閉康乃馨花瓣動畫"
            className={`text-[11px] px-1.5 py-1 rounded border bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-all shrink-0 ${
              isPetalsOn
                ? 'border-[var(--border-hover)] opacity-100'
                : 'border-[var(--border-main)] opacity-45 hover:opacity-90'
            }`}
          >
            🌸
          </button>
        )}
        {festiveMode === 'fathersday' && (
          <button
            type="button"
            onClick={() => setIsOrchidOn((prev) => !prev)}
            title={isOrchidOn ? '關閉石斛蘭動畫' : '開啟石斛蘭動畫'}
            aria-label="開啟或關閉石斛蘭動畫"
            className={`text-[11px] px-1.5 py-1 rounded border bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-all shrink-0 ${
              isOrchidOn
                ? 'border-[var(--border-hover)] opacity-100'
                : 'border-[var(--border-main)] opacity-45 hover:opacity-90'
            }`}
          >
            🌼
          </button>
        )}
        {festiveMode === 'national' && (
          <button
            type="button"
            onClick={() => setIsFlagOn((prev) => !prev)}
            title={isFlagOn ? '關閉國旗飄揚動畫' : '開啟國旗飄揚動畫'}
            aria-label="開啟或關閉國旗飄揚動畫"
            className={`text-[11px] px-1.5 py-1 rounded border bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-all shrink-0 ${
              isFlagOn
                ? 'border-[var(--border-hover)] opacity-100'
                : 'border-[var(--border-main)] opacity-45 hover:opacity-90'
            }`}
          >
            🚩
          </button>
        )}
        {(import.meta.env.VITE_LOCAL_CHRISTMAS_PREVIEW === 'true' || import.meta.env.VITE_LOCAL_CNY_PREVIEW === 'true' || import.meta.env.VITE_LOCAL_MOTHERSDAY_PREVIEW === 'true' || import.meta.env.VITE_LOCAL_FATHERSDAY_PREVIEW === 'true' || import.meta.env.VITE_LOCAL_NATIONAL_PREVIEW === 'true') && (
          <>
            {onToggleChristmasPreview && (
              <button
                type="button"
                onClick={onToggleChristmasPreview}
                title={festiveMode === 'christmas' ? '本機預覽：切回原版配色' : '本機預覽：切換質感耶誕配色'}
                aria-label="本機切換質感耶誕配色"
                className={`text-[11px] px-1.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-opacity shrink-0 ${
                  festiveMode === 'christmas' ? 'opacity-100 text-[var(--accent-solid)]' : 'opacity-30 hover:opacity-100 text-[var(--text-secondary)]'
                }`}
              >
                🎄
              </button>
            )}
            {onToggleCnyPreview && (
              <button
                type="button"
                onClick={onToggleCnyPreview}
                title={festiveMode === 'cny' ? '本機預覽：切回原版配色' : '本機預覽：切換農曆新年配色'}
                aria-label="本機切換農曆新年配色"
                className={`text-[11px] px-1.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-opacity shrink-0 ${
                  festiveMode === 'cny' ? 'opacity-100 text-[var(--accent-solid)]' : 'opacity-30 hover:opacity-100 text-[var(--text-secondary)]'
                }`}
              >
                🏮
              </button>
            )}
            {onToggleMothersDayPreview && (
              <button
                type="button"
                onClick={onToggleMothersDayPreview}
                title={festiveMode === 'mothersday' ? '本機預覽：切回原版配色' : '本機預覽：切換母親節配色'}
                aria-label="本機切換母親節配色"
                className={`text-[11px] px-1.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-opacity shrink-0 ${
                  festiveMode === 'mothersday' ? 'opacity-100 text-[var(--accent-solid)]' : 'opacity-30 hover:opacity-100 text-[var(--text-secondary)]'
                }`}
              >
                💐
              </button>
            )}
            {onToggleFathersDayPreview && (
              <button
                type="button"
                onClick={onToggleFathersDayPreview}
                title={festiveMode === 'fathersday' ? '本機預覽：切回原版配色' : '本機預覽：切換父親節配色'}
                aria-label="本機切換父親節配色"
                className={`text-[11px] px-1.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-opacity shrink-0 ${
                  festiveMode === 'fathersday' ? 'opacity-100 text-[var(--accent-solid)]' : 'opacity-30 hover:opacity-100 text-[var(--text-secondary)]'
                }`}
              >
                👔
              </button>
            )}
            {onToggleNationalPreview && (
              <button
                type="button"
                onClick={onToggleNationalPreview}
                title={festiveMode === 'national' ? '本機預覽：切回原版配色' : '本機預覽：切換國慶/光復/元旦配色'}
                aria-label="本機切換國慶光復元旦配色"
                className={`text-[11px] px-1.5 py-1 rounded border border-[var(--border-main)] bg-[var(--surface-recessed)] backdrop-blur-sm cursor-pointer transition-opacity shrink-0 ${
                  festiveMode === 'national' ? 'opacity-100 text-[var(--accent-solid)]' : 'opacity-30 hover:opacity-100 text-[var(--text-secondary)]'
                }`}
              >
                🎆
              </button>
            )}
          </>
        )}
        <div className="text-[11px] text-[var(--text-secondary)] bg-[var(--surface-recessed)] px-2 py-1 rounded border border-[var(--border-main)] backdrop-blur-sm select-none pointer-events-none shrink-0">
          v1.9
        </div>
      </div>
    </div>
  );
};
