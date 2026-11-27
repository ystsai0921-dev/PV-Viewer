import React, { useState, useRef, useEffect } from 'react';
import { Toolbar } from './components/Toolbar';
import { Sidebar } from './components/Sidebar';
import { Viewport } from './components/Viewport';
import { ContextMenu } from './components/ContextMenu';
import { ExtensionModal } from './components/ExtensionModal';
import { PrintModal, type PrintRatioMode } from './components/PrintModal';
import { CadSceneManager } from './cad/renderer/CadSceneManager';
import type { MeasureResult } from './cad/renderer/CadSceneManager';
import type { CadModelData, SelectedCadObject, SupportedCadFormat } from './types/cad';
import { parseDxfClientSide } from './cad/parsers/clientDxfParser';

export const App: React.FC = () => {
  const [modelData, setModelData] = useState<CadModelData | null>(null);
  const [selectedObject, setSelectedObject] = useState<SelectedCadObject | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isGridOn, setIsGridOn] = useState(true);
  const [isOrtho, setIsOrtho] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [isSectionOn, setIsSectionOn] = useState(false);
  const [isMeasureOn, setIsMeasureOn] = useState(false);
  const [interactionMode, setInteractionMode] = useState<'select' | 'orbit' | 'pan' | 'zoomwindow' | 'printwindow'>('select');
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

  const sceneManagerRef = useRef<CadSceneManager | null>(null);

  const applyParsedResult = (result: any, fileName: string, ext: SupportedCadFormat) => {
    if (result.category === 'solidworks') {
      const sw = result.data;
      setModelData({
        filename: fileName,
        format: ext,
        category: 'solidworks',
        layers: {
          SolidWorks_Part: {
            name: 'SolidWorks_Part',
            color: '#8fa8c0',
            is_on: true,
            is_locked: false
          }
        },
        bounds: {
          min: [-50, -50, -50],
          max: [50, 50, 50],
          center: [0, 0, 0],
          size: [100, 100, 100]
        },
        statistics: { layer_count: 1 },
        entities: {},
        solidworksData: sw
      });
    } else if (result.data) {
      if (result.data.error) {
        alert(`圖檔解析提示: ${result.data.error}`);
        return;
      }
      setModelData({
        filename: fileName,
        format: ext,
        category: result.category,
        layers: result.data.layers || {},
        bounds: result.data.bounds || { min: [-50, -50, 0], max: [50, 50, 0], center: [0, 0, 0], size: [100, 100, 0] },
        statistics: result.data.statistics || {},
        entities: result.data.entities || {},
        ...result.data
      });
    }
  };

  const handleNativeOpenDialog = async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const res = await fetch('http://localhost:8000/api/open-dialog', { method: 'POST' });
      const result = await res.json();
      if (result.cancelled) {
        setIsLoading(false);
        return true;
      }
      if (res.ok && result.success) {
        const fullPath: string = result.file_path || '';
        const fileName = fullPath.split(/[\\/]/).pop() || 'unknown';
        const ext = (fileName.split('.').pop()?.toLowerCase() || result.format) as SupportedCadFormat;
        setCurrentFilePath(fullPath || fileName);
        applyParsedResult(result, fileName, ext);
      } else {
        alert(result.message || result.detail || '檔案解析失敗');
      }
      setIsLoading(false);
      return true;
    } catch {
      setIsLoading(false);
      return false; // Fallback to browser file input if backend is unavailable
    }
  };

  const handleOpenFile = async (file: File) => {
    setIsLoading(true);
    const fullPath = (file as unknown as { path?: string }).path || file.webkitRelativePath || file.name;
    setCurrentFilePath(fullPath);
    const ext = file.name.split('.').pop()?.toLowerCase() as SupportedCadFormat;

    // Send file to Python backend parser (/api/parse) first for full geometry fidelity & caching
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('http://localhost:8000/api/parse', {
        method: 'POST',
        body: formData
      });
      const result = await res.json();

      if (res.ok && result.success) {
        applyParsedResult(result, file.name, ext);
      } else {
        alert(result.message || result.detail || '檔案解析失敗');
      }
    } catch (err) {
      // Offline fallback: client-side DXF parsing when backend is unavailable
      if (ext === 'dxf') {
        try {
          const text = await file.text();
          const parsed = parseDxfClientSide(text, file.name);
          setModelData(parsed);
          return;
        } catch {
          // Fall through to alert below
        }
      }
      alert(`無法連線至後端解析服務: ${err instanceof Error ? err.message : String(err)}。請確認後端 Python 服務已啟動。`);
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
      sceneManagerRef.current?.setTheme(next);
      return next;
    });
  };

  const handleToggleSection = () => {
    setIsSectionOn((prev) => !prev);
  };

  const handleToggleMeasure = () => {
    setIsMeasureOn((prev) => {
      const next = !prev;
      if (next) {
        setInteractionMode('select');
        sceneManagerRef.current?.controls.setInteractionMode('select');
      } else {
        setMeasureResult(null);
      }
      return next;
    });
  };

  const handleToggleOrbit = () => {
    if (isViewLocked) return;
    setInteractionMode((prev) => {
      const next = prev === 'orbit' ? 'select' : 'orbit';
      sceneManagerRef.current?.controls.setInteractionMode(next);
      if (next !== 'select') {
        setIsMeasureOn(false);
        setMeasureResult(null);
      }
      return next;
    });
  };

  const handleTogglePan = () => {
    setInteractionMode((prev) => {
      const next = prev === 'pan' ? 'select' : 'pan';
      sceneManagerRef.current?.controls.setInteractionMode(next);
      if (next !== 'select') {
        setIsMeasureOn(false);
        setMeasureResult(null);
      }
      return next;
    });
  };

  const handleToggleZoomWindow = () => {
    setInteractionMode((prev) => {
      const next = prev === 'zoomwindow' ? 'select' : 'zoomwindow';
      sceneManagerRef.current?.controls.setInteractionMode(next);
      if (next !== 'select') {
        setIsMeasureOn(false);
        setMeasureResult(null);
      }
      return next;
    });
  };

  const handleModeExit = () => {
    setInteractionMode('select');
  };

  // Esc key exits Orbit / Pan / Measure modes (matching PV Super)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInteractionMode('select');
        sceneManagerRef.current?.controls.setInteractionMode('select');
        setIsMeasureOn(false);
        setMeasureResult(null);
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

  const handleCaptureFullViewport = (whitePaper: boolean): string => {
    const url = sceneManagerRef.current?.captureViewportImage(undefined, whitePaper) || '';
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
    setIsGridOn(!is3DModel);
    if (!is3DModel && (modelData.format === 'dwg' || modelData.category === 'autocad')) {
      setCurrentView('front');
      setIsViewLocked(true);
      sceneManagerRef.current?.controls.setRotationLocked(true);
      setInteractionMode((prev) => {
        if (prev === 'orbit') {
          sceneManagerRef.current?.controls.setInteractionMode('select');
          return 'select';
        }
        return prev;
      });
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
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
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
      className={`cad-app-container ${theme === 'light' ? 'theme-light' : ''}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Top Toolbar */}
      <Toolbar
        onOpenFile={handleOpenFile}
        onOpenNativeDialog={handleNativeOpenDialog}
        onFitView={handleFitView}
        onResetView={handleResetView}
        onToggleGrid={handleToggleGrid}
        onToggleCamera={handleToggleCamera}
        onToggleSection={handleToggleSection}
        onToggleMeasure={handleToggleMeasure}
        onToggleOrbit={handleToggleOrbit}
        onTogglePan={handleTogglePan}
        onToggleZoomWindow={handleToggleZoomWindow}
        onToggleTheme={handleToggleTheme}
        onOpenExtensions={() => setIsExtensionModalOpen(true)}
        onOpenPrint={handleOpenPrint}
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
            onContextMenuOpen={handleContextMenuOpen}
            isSectionOn={isSectionOn}
            isMeasureOn={isMeasureOn}
            measureResult={measureResult}
            onMeasureResult={handleMeasureResult}
            onClearMeasure={handleClearMeasure}
            isLoading={isLoading}
            isDragging={isDragging}
            currentFilePath={currentFilePath}
            printRatioMode={printRatioMode}
            onPrintWindowComplete={handlePrintWindowComplete}
            onModeExit={handleModeExit}
            sceneManagerRef={sceneManagerRef}
          />
        </div>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu.isOpen && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          selectedObject={contextMenu.targetObject}
          onClose={handleCloseContextMenu}
          onFocusObject={handleFitView}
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
      />
    </div>
  );
};

export default App;
