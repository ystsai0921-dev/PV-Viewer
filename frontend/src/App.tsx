import React, { useState, useRef, useEffect } from 'react';
import { Toolbar } from './components/Toolbar';
import { Sidebar } from './components/Sidebar';
import { Viewport } from './components/Viewport';
import { ContextMenu } from './components/ContextMenu';
import { ExtensionModal } from './components/ExtensionModal';
import { PrintModal, type PrintRatioMode, type PrintColorMode } from './components/PrintModal';
import { CadSceneManager } from './cad/renderer/CadSceneManager';
import type { MeasureResult } from './cad/renderer/CadSceneManager';
import type { CadModelData, SelectedCadObject } from './types/cad';
import { parseCadFileClientSide } from './cad/parsers/cadParserRouter';

const PdfWorkbenchModal = React.lazy(() =>
  import('./components/pdf/PdfWorkbenchModal').then((m) => ({ default: m.PdfWorkbenchModal }))
);

type FestiveMode = 'none' | 'christmas' | 'cny' | 'mothersday' | 'fathersday' | 'national';

const isChristmasSeason = (now = new Date()): boolean => {
  const month = now.getMonth();
  const day = now.getDate();
  // 耶誕節 (12/25) 前兩周 (12/11) 至後一周 (1/1)
  return (month === 11 && day >= 11) || (month === 0 && day <= 1);
};

const getChineseNewYearDate = (year: number): Date | null => {
  try {
    const fmt = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' });
    for (let m = 0; m < 2; m++) {
      for (let d = 1; d <= 31; d++) {
        const dt = new Date(year, m, d);
        if (dt.getMonth() !== m) continue;
        const parts = fmt.formatToParts(dt);
        const cm = parts.find((p) => p.type === 'month')?.value;
        const cd = parts.find((p) => p.type === 'day')?.value;
        if (cm === '1' && cd === '1') return dt;
      }
    }
  } catch {
    // Fallback if Intl chinese calendar is unavailable
  }
  return null;
};

const isChineseNewYearSeason = (now = new Date()): boolean => {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msPerDay = 86_400_000;
  for (const yr of [now.getFullYear(), now.getFullYear() + 1]) {
    const cny = getChineseNewYearDate(yr);
    if (!cny) continue;
    const diffDays = Math.round((today.getTime() - cny.getTime()) / msPerDay);
    // 大年初一前兩周 (-14 天) 至後兩周 (+14 天)
    if (diffDays >= -14 && diffDays <= 14) return true;
  }
  return false;
};

const isMothersDaySeason = (now = new Date()): boolean => {
  const year = now.getFullYear();
  const may1 = new Date(year, 4, 1);
  const firstSunday = 1 + ((7 - may1.getDay()) % 7);
  const mothersDay = new Date(year, 4, firstSunday + 7);
  const today = new Date(year, now.getMonth(), now.getDate());
  const diffDays = Math.round((today.getTime() - mothersDay.getTime()) / 86_400_000);
  // 母親節 (五月第二個星期日) 前一周 (-7 天) 至當日 (0 天)
  return diffDays >= -7 && diffDays <= 0;
};

const isFathersDaySeason = (now = new Date()): boolean => {
  // 父親節 (8/8) 前一周 (8/1) 至當日 (8/8)
  return now.getMonth() === 7 && now.getDate() >= 1 && now.getDate() <= 8;
};

const isNationalHolidaySeason = (now = new Date()): boolean => {
  const month = now.getMonth();
  const day = now.getDate();
  // 國慶日 (10/10): 10/7 ~ 10/10；光復節 (10/25): 10/22 ~ 10/25
  const isOctHoliday = month === 9 && ((day >= 7 && day <= 10) || (day >= 22 && day <= 25));
  // 元旦 (1/1): 12/29 ~ 1/1
  const isNewYearHoliday = (month === 11 && day >= 29) || (month === 0 && day === 1);
  return isOctHoliday || isNewYearHoliday;
};

const getAutoFestiveMode = (now = new Date()): FestiveMode => {
  // 元旦 (12/29~1/1) 與耶誕節 (12/11~1/1) 重疊時，以後者（元旦）為主
  if (isNationalHolidaySeason(now)) return 'national';
  if (isChristmasSeason(now)) return 'christmas';
  if (isChineseNewYearSeason(now)) return 'cny';
  if (isMothersDaySeason(now)) return 'mothersday';
  if (isFathersDaySeason(now)) return 'fathersday';
  return 'none';
};

export const App: React.FC = () => {
  const [modelData, setModelData] = useState<CadModelData | null>(null);
  const [selectedObject, setSelectedObject] = useState<SelectedCadObject | null>(null);
  const [selectedCount, setSelectedCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isGridOn, setIsGridOn] = useState(false);
  const [isOrtho, setIsOrtho] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [autoFestiveMode, setAutoFestiveMode] = useState<FestiveMode>(() => getAutoFestiveMode());
  const [festiveOverride, setFestiveOverride] = useState<FestiveMode | null>(null);
  const activeFestiveMode: FestiveMode = festiveOverride !== null ? festiveOverride : autoFestiveMode;
  const [isSectionOn, setIsSectionOn] = useState(false);
  const [isMeasureOn, setIsMeasureOn] = useState(false);
  const [interactionMode, setInteractionMode] = useState<'select' | 'boxselect' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow'>('select');
  const [measureResult, setMeasureResult] = useState<MeasureResult | null>(null);
  const [currentView, setCurrentView] = useState<'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso'>('iso');
  const [isViewLocked, setIsViewLocked] = useState(false);
  const [currentFilePath, setCurrentFilePath] = useState<string | undefined>(undefined);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0);

  // Context Menu state (Right click)
  const [contextMenu, setContextMenu] = useState<{
    isOpen: boolean;
    x: number;
    y: number;
    targetObject: SelectedCadObject | null;
  }>({
    isOpen: false,
    x: 0,
    y: 0,
    targetObject: null
  });

  // Extension Modal state
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState(false);

  // Print Modal state
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printScope, setPrintScope] = useState<'full' | 'region'>('full');
  const [printRatioMode, setPrintRatioMode] = useState<PrintRatioMode>('a_landscape');
  const [capturedPrintUrl, setCapturedPrintUrl] = useState<string | null>(null);

  // PDF Workbench Modal state (lazy-mounted on first open)
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [hasOpenedPdfModal, setHasOpenedPdfModal] = useState(false);
  const [pendingPdfInjection, setPendingPdfInjection] = useState<{
    id: number;
    bytes: Uint8Array;
    filename: string;
  } | null>(null);

  const sceneManagerRef = useRef<CadSceneManager | null>(null);

  const handleOpenFile = async (file: File) => {
    setIsLoading(true);
    const fullPath = (file as unknown as { path?: string }).path || file.webkitRelativePath || file.name;

    try {
      const parsed = await parseCadFileClientSide(file);
      setModelData(parsed);
      setCurrentFilePath(fullPath);
    } catch (err) {
      alert(`圖檔解析失敗: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsLoading(false);
    }
  };

  // Mouse Controls callbacks
  const handleObjectSelected = (obj: SelectedCadObject | null) => {
    setSelectedObject(obj);
  };

  const handleContextMenuOpen = (x: number, y: number, obj: SelectedCadObject | null) => {
    setContextMenu({
      isOpen: true,
      x,
      y,
      targetObject: obj || selectedObject
    });
  };

  const handleCloseContextMenu = () => {
    setContextMenu((prev) => ({ ...prev, isOpen: false }));
  };

  // Viewport action handlers
  const handleFitView = () => {
    sceneManagerRef.current?.fitToModel();
  };

  const handleToggleGrid = () => {
    if (sceneManagerRef.current) {
      const state = sceneManagerRef.current.toggleGrid();
      setIsGridOn(state);
    }
  };

  const handleToggleCamera = () => {
    if (sceneManagerRef.current) {
      const isOrthoNow = sceneManagerRef.current.toggleCamera();
      setIsOrtho(isOrthoNow);
    }
  };

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      return next;
    });
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      setAutoFestiveMode(getAutoFestiveMode());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const effectiveTheme =
      activeFestiveMode === 'christmas'
        ? theme === 'light'
          ? 'christmas-light'
          : 'christmas'
        : activeFestiveMode === 'cny'
          ? theme === 'light'
            ? 'cny-light'
            : 'cny'
          : activeFestiveMode === 'mothersday'
            ? theme === 'light'
              ? 'mothersday-light'
              : 'mothersday'
            : activeFestiveMode === 'fathersday'
              ? theme === 'light'
                ? 'fathersday-light'
                : 'fathersday'
              : activeFestiveMode === 'national'
                ? theme === 'light'
                  ? 'national-light'
                  : 'national'
                : theme;
    sceneManagerRef.current?.setTheme(effectiveTheme);
  }, [activeFestiveMode, theme]);

  const handleToggleSection = () => {
    setIsSectionOn((prev) => !prev);
  };

  // Sync interactionMode to CadControls outside state updaters
  useEffect(() => {
    sceneManagerRef.current?.controls.setInteractionMode(interactionMode);
  }, [interactionMode]);

  const handleToggleMeasure = () => {
    const next = !isMeasureOn;
    setIsMeasureOn(next);
    if (next) {
      setInteractionMode('select');
    } else {
      setMeasureResult(null);
    }
  };

  const toggleMode = (mode: 'orbit' | 'pan' | 'zoomwindow' | 'boxselect') => {
    const next = interactionMode === mode ? 'select' : mode;
    setInteractionMode(next);
    if (next !== 'select') {
      setIsMeasureOn(false);
      setMeasureResult(null);
    }
  };

  const handleToggleOrbit = () => {
    if (isViewLocked) return;
    toggleMode('orbit');
  };

  const handleTogglePan = () => toggleMode('pan');

  const handleToggleZoomWindow = () => toggleMode('zoomwindow');

  const handleModeExit = () => {
    setInteractionMode('select');
  };

  const handleToggleBoxSelect = () => toggleMode('boxselect');

  // Esc key exits Orbit / Pan / Measure / BoxSelect; 'A' key toggles BoxSelect (matching pv-3d)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        setInteractionMode('select');
        setIsMeasureOn(false);
        setMeasureResult(null);
        sceneManagerRef.current?.clearSelection();
      } else if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        setIsMeasureOn(false);
        setMeasureResult(null);
        setInteractionMode((prev) => (prev === 'boxselect' ? 'select' : 'boxselect'));
      } else if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        setIsMeasureOn(false);
        setMeasureResult(null);
        setInteractionMode((prev) => (prev === 'zoomwindow' ? 'select' : 'zoomwindow'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleClearMeasure = () => {
    sceneManagerRef.current?.clearMeasurement();
    setMeasureResult(null);
  };

  const handleMeasureResult = (res: MeasureResult | null) => {
    setMeasureResult(res);
  };

  // Print & PDF export handlers
  const handleOpenPrint = () => {
    setIsMeasureOn(false);
    setMeasureResult(null);
    setInteractionMode('select');
    sceneManagerRef.current?.controls.setInteractionMode('select');
    const url = sceneManagerRef.current?.captureViewportImage(undefined, true) || null;
    setCapturedPrintUrl(url);
    setPrintScope('full');
    setIsPrintModalOpen(true);
  };

  const handleStartPrintRegion = (ratioMode: PrintRatioMode) => {
    setPrintRatioMode(ratioMode);
    setIsPrintModalOpen(false);
    setIsMeasureOn(false);
    setMeasureResult(null);
    setInteractionMode('printwindow');
    sceneManagerRef.current?.controls.setPrintRatioMode(ratioMode);
    sceneManagerRef.current?.controls.setInteractionMode('printwindow');
  };

  const handlePrintWindowComplete = (rect: { left: number; top: number; width: number; height: number }) => {
    const url = sceneManagerRef.current?.captureViewportImage(rect, true) || null;
    setCapturedPrintUrl(url);
    setPrintScope('region');
    setInteractionMode('select');
    sceneManagerRef.current?.controls.setInteractionMode('select');
    setIsPrintModalOpen(true);
  };

  const handleCaptureFullViewport = (
    whitePaper: boolean,
    colorMode: PrintColorMode = 'color'
  ): string => {
    const url = sceneManagerRef.current?.captureViewportImage(undefined, whitePaper, colorMode) || '';
    setCapturedPrintUrl(url || null);
    setPrintScope('full');
    return url;
  };

  // Sync default view dropdown, grid visibility & 2D DWG view lock when model changes
  useEffect(() => {
    if (!modelData) return;
    const [sx, sy, sz] = modelData.bounds?.size || [0, 0, 0];
    const is2D = sz < 1e-2 || sz / Math.max(sx, sy, 1) < 0.01;
    const is3DModel = modelData.category === 'mesh_3d' || modelData.category === 'solidworks' || !is2D;
    setIsGridOn(false);
    if (!is3DModel && (modelData.format === 'dwg' || modelData.category === 'autocad')) {
      setCurrentView('front');
      setIsViewLocked(true);
      sceneManagerRef.current?.controls.setRotationLocked(true);
      setInteractionMode((prev) => (prev === 'orbit' ? 'select' : prev));
    } else {
      setCurrentView('iso');
      setIsViewLocked(false);
      sceneManagerRef.current?.controls.setRotationLocked(false);
    }
  }, [modelData]);

  const handleToggleViewLock = () => {
    setIsViewLocked((prev) => {
      const next = !prev;
      sceneManagerRef.current?.controls.setRotationLocked(next);
      if (next) {
        setInteractionMode((mode) => (mode === 'orbit' ? 'select' : mode));
      }
      return next;
    });
  };

  const handleSetView = (view: 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso') => {
    if (isViewLocked) return;
    setCurrentView(view);
    sceneManagerRef.current?.controls.setStandardView(view);
  };

  const handleResetView = () => {
    if (sceneManagerRef.current) {
      const view = sceneManagerRef.current.resetToInitialView();
      setCurrentView(view);
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (isPdfModalOpen) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (isPdfModalOpen) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (isPdfModalOpen) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (isPdfModalOpen) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleOpenFile(e.dataTransfer.files[0]);
    }
  };

  const handleToggleLayer = (layerName: string, visible: boolean) => {
    sceneManagerRef.current?.setLayerVisibility(layerName, visible);
  };

  const handleChangeLayerColor = (layerName: string, hexColor: string) => {
    sceneManagerRef.current?.setLayerColor(layerName, hexColor);
  };

  const handleSetSelectedByLayer = () => {
    const res = sceneManagerRef.current?.setSelectedByLayer(contextMenu.targetObject?.id);
    if (res && res.updatedCount > 0 && res.updatedObject) {
      setSelectedObject(res.updatedObject);
    }
  };

  // Exports and Snapshot
  const handleTakeSnapshot = () => {
    if (!sceneManagerRef.current) return;
    const dataUrl = sceneManagerRef.current.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${modelData?.filename || 'cad_snapshot'}.png`;
    a.click();
  };

  const handleExportDxf = () => {
    if (!modelData) return;
    let dxfContent = '0\nSECTION\n2\nENTITIES\n';
    (modelData.entities.lines || []).forEach((l) => {
      if (l.start && l.end) {
        dxfContent += `0\nLINE\n8\n${l.layer}\n10\n${l.start[0]}\n20\n${l.start[1]}\n30\n${l.start[2]}\n11\n${l.end[0]}\n21\n${l.end[1]}\n31\n${l.end[2]}\n`;
      }
    });
    (modelData.entities.circles || []).forEach((c) => {
      if (c.center && c.radius) {
        dxfContent += `0\nCIRCLE\n8\n${c.layer}\n10\n${c.center[0]}\n20\n${c.center[1]}\n30\n${c.center[2]}\n40\n${c.radius}\n`;
      }
    });
    dxfContent += '0\nENDSEC\n0\nEOF';

    const blob = new Blob([dxfContent], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `exported_${modelData.filename || 'model'}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSvg = () => {
    if (!modelData) return;
    const { min, size } = modelData.bounds;
    const width = Math.max(size[0], 200);
    const height = Math.max(size[1], 200);

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${min[0] - 20} ${min[1] - 20} ${width + 40} ${height + 40}" width="${width}" height="${height}" style="background:#18181f">\n`;
    (modelData.entities.lines || []).forEach((l) => {
      if (l.start && l.end) {
        svg += `  <line x1="${l.start[0]}" y1="${l.start[1]}" x2="${l.end[0]}" y2="${l.end[1]}" stroke="${l.color || '#fff'}" stroke-width="1.5" />\n`;
      }
    });
    (modelData.entities.circles || []).forEach((c) => {
      if (c.center && c.radius) {
        svg += `  <circle cx="${c.center[0]}" cy="${c.center[1]}" r="${c.radius}" stroke="${c.color || '#fff'}" stroke-width="1.5" fill="none" />\n`;
      }
    });
    svg += '</svg>';

    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `exported_${modelData.filename || 'model'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    if (!modelData) return;
    const jsonStr = JSON.stringify(modelData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${modelData.filename || 'cad_model'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const is2DMode = React.useMemo(() => {
    if (!modelData) return false;
    if (modelData.category === 'mesh_3d' || modelData.category === 'solidworks') return false;
    const [sx, sy, sz] = modelData.bounds?.size || [0, 0, 0];
    return sz < 1e-2 || sz / Math.max(sx, sy, 1) < 0.01;
  }, [modelData]);

  return (
    <div
      className={`cad-app-container ${
        activeFestiveMode === 'christmas'
          ? theme === 'light'
            ? 'theme-christmas theme-christmas-light'
            : 'theme-christmas'
          : activeFestiveMode === 'cny'
            ? theme === 'light'
              ? 'theme-cny theme-cny-light'
              : 'theme-cny'
            : activeFestiveMode === 'mothersday'
              ? theme === 'light'
                ? 'theme-mothersday theme-mothersday-light'
                : 'theme-mothersday'
              : activeFestiveMode === 'fathersday'
                ? theme === 'light'
                  ? 'theme-fathersday theme-fathersday-light'
                  : 'theme-fathersday'
                : activeFestiveMode === 'national'
                  ? theme === 'light'
                    ? 'theme-national theme-national-light'
                    : 'theme-national'
                  : theme === 'light'
                    ? 'theme-light'
                    : ''
      }`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Top Toolbar */}
      <Toolbar
        onOpenFile={handleOpenFile}
        onFitView={handleFitView}
        onResetView={handleResetView}
        onToggleGrid={handleToggleGrid}
        onToggleCamera={handleToggleCamera}
        onToggleSection={handleToggleSection}
        onToggleMeasure={handleToggleMeasure}
        onToggleOrbit={handleToggleOrbit}
        onTogglePan={handleTogglePan}
        onToggleBoxSelect={handleToggleBoxSelect}
        onToggleZoomWindow={handleToggleZoomWindow}
        onToggleTheme={handleToggleTheme}
        onOpenExtensions={() => setIsExtensionModalOpen(true)}
        onOpenPrint={handleOpenPrint}
        onOpenPdfWorkbench={() => {
          setHasOpenedPdfModal(true);
          setIsPdfModalOpen(true);
        }}
        onSetView={handleSetView}
        onToggleViewLock={handleToggleViewLock}
        isViewLocked={isViewLocked}
        isGridOn={isGridOn}
        isOrtho={isOrtho}
        is2DMode={is2DMode}
        theme={theme}
        isSectionOn={isSectionOn}
        isMeasureOn={isMeasureOn}
        interactionMode={interactionMode}
        isLoading={isLoading}
        currentView={currentView}
      />

      {/* Main Workspace: Left Sidebar + Center 3D Viewport */}
      <div className="flex-1 flex overflow-hidden relative">
        <Sidebar
          modelData={modelData}
          selectedObject={selectedObject}
          onToggleLayer={handleToggleLayer}
          onChangeLayerColor={handleChangeLayerColor}
        />

        <div className="flex-1 relative">
          <Viewport
            modelData={modelData}
            selectedObject={selectedObject}
            onObjectSelected={handleObjectSelected}
            onSelectionCountChange={setSelectedCount}
            onContextMenuOpen={handleContextMenuOpen}
            isSectionOn={isSectionOn}
            isMeasureOn={isMeasureOn}
            measureResult={measureResult}
            onMeasureResult={handleMeasureResult}
            onClearMeasure={handleClearMeasure}
            isLoading={isLoading}
            isDragging={isDragging}
            currentFilePath={currentFilePath}
            interactionMode={interactionMode}
            selectedCount={selectedCount}
            printRatioMode={printRatioMode}
            onPrintWindowComplete={handlePrintWindowComplete}
            onModeExit={handleModeExit}
            sceneManagerRef={sceneManagerRef}
            festiveMode={activeFestiveMode}
            onToggleChristmasPreview={() =>
              setFestiveOverride((prev) => {
                const current = prev !== null ? prev : autoFestiveMode;
                return current === 'christmas' ? 'none' : 'christmas';
              })
            }
            onToggleCnyPreview={() =>
              setFestiveOverride((prev) => {
                const current = prev !== null ? prev : autoFestiveMode;
                return current === 'cny' ? 'none' : 'cny';
              })
            }
            onToggleMothersDayPreview={() =>
              setFestiveOverride((prev) => {
                const current = prev !== null ? prev : autoFestiveMode;
                return current === 'mothersday' ? 'none' : 'mothersday';
              })
            }
            onToggleFathersDayPreview={() =>
              setFestiveOverride((prev) => {
                const current = prev !== null ? prev : autoFestiveMode;
                return current === 'fathersday' ? 'none' : 'fathersday';
              })
            }
            onToggleNationalPreview={() =>
              setFestiveOverride((prev) => {
                const current = prev !== null ? prev : autoFestiveMode;
                return current === 'national' ? 'none' : 'national';
              })
            }
          />
        </div>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu.isOpen && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          selectedObject={contextMenu.targetObject}
          selectedCount={selectedCount}
          onClose={handleCloseContextMenu}
          onFocusObject={handleFitView}
          onSetSelectedByLayer={handleSetSelectedByLayer}
          onToggleSection={handleToggleSection}
          onOpenExtensions={() => setIsExtensionModalOpen(true)}
        />
      )}

      {/* Full Extensible Window (轉檔、編輯、外掛) */}
      <ExtensionModal
        isOpen={isExtensionModalOpen}
        onClose={() => setIsExtensionModalOpen(false)}
        modelData={modelData}
        onTakeSnapshot={handleTakeSnapshot}
        onExportDxf={handleExportDxf}
        onExportSvg={handleExportSvg}
        onExportJson={handleExportJson}
      />

      {/* 列印與 PDF 輸出視窗 */}
      <PrintModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        onStartRegionSelect={handleStartPrintRegion}
        onCaptureFullViewport={handleCaptureFullViewport}
        capturedDataUrl={capturedPrintUrl}
        lastScope={printScope}
        ratioMode={printRatioMode}
        onChangeRatioMode={(mode) => {
          setPrintRatioMode(mode);
          sceneManagerRef.current?.controls.setPrintRatioMode(mode);
        }}
        currentFileName={currentFilePath ? currentFilePath.replace(/\.[^/.]+$/, '') : undefined}
        onChainToPdfEditor={(bytes, filename) => {
          setPendingPdfInjection({ id: Date.now(), bytes, filename });
          setHasOpenedPdfModal(true);
          setIsPdfModalOpen(true);
        }}
      />

      {/* PDF 提取與合併工作台（延遲載入） */}
      {hasOpenedPdfModal && (
        <React.Suspense fallback={null}>
          <PdfWorkbenchModal
            isOpen={isPdfModalOpen}
            injectedPdf={pendingPdfInjection}
            onConsumeInjectedPdf={() => setPendingPdfInjection(null)}
            onClose={() => {
              setIsPdfModalOpen(false);
              setCurrentFilePath((prev) => (prev && /\.pdf$/i.test(prev) ? undefined : prev));
            }}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default App;
