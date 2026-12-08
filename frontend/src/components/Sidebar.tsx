import React, { useState, useEffect } from 'react';
import {
  Layers,
  Info,
  Eye,
  EyeOff,
  Boxes,
  Activity,
  CheckCircle
} from 'lucide-react';
import type { CadModelData, SelectedCadObject } from '../types/cad';
import { IndexColorPickerModal } from './IndexColorPickerModal';

interface SidebarProps {
  modelData: CadModelData | null;
  selectedObject: SelectedCadObject | null;
  onToggleLayer: (layerName: string, visible: boolean) => void;
  onChangeLayerColor?: (layerName: string, hexColor: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  modelData,
  selectedObject,
  onToggleLayer,
  onChangeLayerColor
}) => {
  const [activeTab, setActiveTab] = useState<'layers' | 'properties' | 'solidworks' | 'stats'>('layers');
  const [layerStates, setLayerStates] = useState<Record<string, boolean>>({});
  const [layerColors, setLayerColors] = useState<Record<string, string>>({});
  const [colorPickerTarget, setColorPickerTarget] = useState<{
    name: string;
    currentColor: string;
    originalColor: string;
  } | null>(null);

  useEffect(() => {
    setLayerStates({});
    setLayerColors({});
    setColorPickerTarget(null);
  }, [modelData]);

  const handleLayerClick = (name: string) => {
    const current = layerStates[name] !== undefined ? layerStates[name] : true;
    const next = !current;
    setLayerStates((prev) => ({ ...prev, [name]: next }));
    onToggleLayer(name, next);
  };

  const handleLayerColorSelect = (layerName: string, hexColor: string) => {
    setLayerColors((prev) => ({ ...prev, [layerName]: hexColor }));
    onChangeLayerColor?.(layerName, hexColor);
  };

  const isSolidWorks = modelData?.category === 'solidworks';

  return (
    <aside className="cad-sidebar">
      {/* Tab navigation */}
      <div className="flex border-b border-[var(--border-main)] bg-[var(--toolbar-bg)] text-xs">
        <button
          className={`tab-btn ${activeTab === 'layers' ? 'active' : ''}`}
          onClick={() => setActiveTab('layers')}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>圖層</span>
          {modelData?.statistics?.layer_count && (
            <span className="badge">{modelData.statistics.layer_count}</span>
          )}
        </button>

        <button
          className={`tab-btn ${activeTab === 'properties' ? 'active' : ''}`}
          onClick={() => setActiveTab('properties')}
        >
          <Info className="w-3.5 h-3.5" />
          <span>屬性</span>
          {selectedObject && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-ping" />}
        </button>

        {isSolidWorks && (
          <button
            className={`tab-btn ${activeTab === 'solidworks' ? 'active' : ''}`}
            onClick={() => setActiveTab('solidworks')}
          >
            <Boxes className="w-3.5 h-3.5 text-blue-400" />
            <span>SolidWorks</span>
          </button>
        )}

        <button
          className={`tab-btn ${activeTab === 'stats' ? 'active' : ''}`}
          onClick={() => setActiveTab('stats')}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>統計</span>
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3 text-xs text-[var(--text-primary)]">
        {/* 1. Layers Tab */}
        {activeTab === 'layers' && (
          <div className="space-y-1">
            <div className="text-slate-400 font-semibold mb-2 flex items-center justify-between">
              <span>圖層清單 (CAD Layers)</span>
              <span className="text-[10px] text-slate-500">點擊切換顯示</span>
            </div>

            {modelData && Object.keys(modelData.layers || {}).length > 0 ? (
              Object.entries(modelData.layers).map(([name, layer]) => {
                const isVisible = layerStates[name] !== undefined ? layerStates[name] : true;
                return (
                  <div
                    key={name}
                    className={`flex items-center justify-between p-2 rounded border transition-colors ${
                      isVisible
                        ? 'bg-[var(--toolbar-bg)] border-[var(--border-main)] text-[var(--text-primary)] hover:bg-[var(--btn-hover-bg)]'
                        : 'bg-[var(--surface-recessed)] border-[var(--border-main)] text-[var(--text-secondary)] opacity-70'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <button
                        type="button"
                        onClick={() =>
                          setColorPickerTarget({
                            name,
                            currentColor: layerColors[name] || layer.color || '#ffffff',
                            originalColor: layer.color || '#ffffff'
                          })
                        }
                        title="點擊變更圖層顏色 (AutoCAD Index Color)"
                        className="w-3.5 h-3.5 rounded-full border border-black/45 flex-shrink-0 cursor-pointer hover:scale-125 hover:ring-2 hover:ring-sky-400 transition-transform"
                        style={{ backgroundColor: layerColors[name] || layer.color || '#ffffff' }}
                      />
                      <span className="font-mono truncate">{name}</span>
                    </div>

                    <button
                      className="text-slate-400 hover:text-white p-1"
                      onClick={() => handleLayerClick(name)}
                      title={isVisible ? '隱藏此圖層' : '顯示此圖層'}
                    >
                      {isVisible ? <Eye className="w-3.5 h-3.5 text-[var(--accent)]" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                );
              })
            ) : (
              <div className="text-center py-8 text-slate-500">
                尚未載入圖檔或無圖層資訊
              </div>
            )}
          </div>
        )}

        {/* 2. Properties Tab */}
        {activeTab === 'properties' && (
          <div>
            <div className="text-slate-400 font-semibold mb-2">選取物件屬性</div>
            {selectedObject ? (
              <div className="space-y-2 bg-[var(--card-bg)] p-3 rounded border border-[var(--border-main)] shadow-lg">
                <div className="flex items-center justify-between border-b border-[var(--border-main)] pb-1.5">
                  <span className="text-[var(--accent)] font-bold uppercase">{selectedObject.type}</span>
                  <span className="font-mono text-[10px] text-[var(--text-secondary)]">{selectedObject.id}</span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500 block">所屬圖層</span>
                    <span className="font-mono text-slate-200">{selectedObject.layer}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">顯示顏色</span>
                    <div className="flex items-center gap-1.5 font-mono">
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/40 inline-block"
                        style={{ backgroundColor: selectedObject.color }}
                      />
                      <span>{selectedObject.color}</span>
                      <span className={`text-[10px] ${selectedObject.color_bylayer !== false ? 'text-cyan-400' : 'text-amber-400'}`}>
                        {selectedObject.color_bylayer !== false ? '(依圖層)' : '(非依圖層)'}
                      </span>
                    </div>
                  </div>
                  {selectedObject.linetype && (
                    <div>
                      <span className="text-slate-500 block">線型 (Linetype)</span>
                      <span className="font-mono text-slate-200">{selectedObject.linetype}</span>
                    </div>
                  )}
                </div>

                {selectedObject.position && (
                  <div className="pt-2 border-t border-[var(--border-main)]">
                    <span className="text-[var(--text-secondary)] block mb-1">點擊世界座標 (X, Y, Z)</span>
                    <div className="font-mono bg-[var(--surface-recessed)] px-2 py-1 rounded text-[11px] text-[var(--accent)]">
                      X: {selectedObject.position[0].toFixed(2)}, Y: {selectedObject.position[1].toFixed(2)}, Z: {selectedObject.position[2].toFixed(2)}
                    </div>
                  </div>
                )}

                {selectedObject.dimensions?.radius !== undefined && (
                  <div className="pt-1">
                    <span className="text-slate-500 block">幾何半徑 (Radius)</span>
                    <span className="font-mono text-emerald-400 font-bold">
                      R = {selectedObject.dimensions.radius.toFixed(2)} mm
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 text-center text-[var(--text-secondary)] border border-dashed border-[var(--border-main)] rounded">
                滑鼠<kbd className="kbd text-[var(--accent)] mx-1">左鍵</kbd>點選 3D 視窗中的圖元以檢視詳細尺寸與屬性。
              </div>
            )}
          </div>
        )}

        {/* 3. SolidWorks Tab */}
        {activeTab === 'solidworks' && (
          <div className="space-y-3">
            <div className="text-slate-400 font-semibold">SolidWorks 檔案規格</div>
            {modelData?.solidworksData && (
              <div className="space-y-2">
                <div className="bg-slate-800/80 p-2.5 rounded border border-slate-700">
                  <span className="text-slate-400 block text-[10px]">檔案格式</span>
                  <span className="text-blue-300 font-bold">{modelData.solidworksData.format_description}</span>
                </div>

                <div className="bg-slate-800/80 p-2.5 rounded border border-slate-700 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">OLE 複合文檔:</span>
                    {modelData.solidworksData.is_valid_ole ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> 有效
                      </span>
                    ) : (
                      <span className="text-amber-400">
                        {modelData.solidworksData.is_sw_2015_plus ? 'SW 2015+ 專有容器' : '非 OLE2 格式'}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">內嵌 3D 網格:</span>
                    <span className={modelData.solidworksData.mesh_available ? 'text-emerald-400' : 'text-amber-400'}>
                      {modelData.solidworksData.mesh_available ? '已抽取並呈現' : '無內嵌顯示網格'}
                    </span>
                  </div>
                </div>

                {/* Metadata */}
                <div className="bg-slate-800/80 p-2.5 rounded border border-slate-700 space-y-1 font-mono text-[11px]">
                  <span className="text-slate-400 block font-sans text-xs font-semibold mb-1">文件資訊</span>
                  <div>作者: {modelData.solidworksData.metadata.author || '未指定'}</div>
                  <div>最後儲存者: {modelData.solidworksData.metadata.last_saved_by || '未指定'}</div>
                  <div>建立時間: {modelData.solidworksData.metadata.create_time || 'N/A'}</div>
                </div>

                {/* Stream Hierarchy */}
                {modelData.solidworksData.metadata.streams && (
                  <div className="bg-slate-800/80 p-2.5 rounded border border-slate-700">
                    <span className="text-slate-400 block text-xs font-semibold mb-1">
                      OLE 內部資料流 ({modelData.solidworksData.metadata.streams.length})
                    </span>
                    <div className="max-h-40 overflow-y-auto space-y-1 font-mono text-[10px] text-slate-400">
                      {modelData.solidworksData.metadata.streams.map((s, i) => (
                        <div key={i} className="truncate hover:text-cyan-300">
                          • {s}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 4. Statistics Tab */}
        {activeTab === 'stats' && (
          <div className="space-y-2">
            <div className="text-slate-400 font-semibold mb-2">模型幾何統計</div>
            {modelData ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="stat-card">
                  <span className="stat-label">線段 (Lines)</span>
                  <span className="stat-value">{modelData.statistics.line_count || 0}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">圓形 (Circles)</span>
                  <span className="stat-value">{modelData.statistics.circle_count || 0}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">圓弧 (Arcs)</span>
                  <span className="stat-value">{modelData.statistics.arc_count || 0}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">多段線 (Polylines)</span>
                  <span className="stat-value">{modelData.statistics.polyline_count || 0}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">3D面 (Faces)</span>
                  <span className="stat-value">{modelData.statistics.face3d_count || 0}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-label">文字 (Texts)</span>
                  <span className="stat-value">{modelData.statistics.text_count || 0}</span>
                </div>
              </div>
            ) : (
              <div className="text-center py-6 text-slate-500">尚無統計數據</div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-left copyright notice */}
      <div className="px-3 py-1.5 border-t border-[var(--border-main)] bg-[var(--surface-recessed)] text-[var(--text-secondary)] flex items-center select-none shrink-0">
        <span className="copyright-notice">&copy; 2026 Eco Glisten Co., Ltd. All Rights Reserved.</span>
      </div>

      {/* AutoCAD Index Color (ACI 1-255) Picker Modal */}
      <IndexColorPickerModal
        isOpen={Boolean(colorPickerTarget)}
        layerName={colorPickerTarget?.name || ''}
        currentColor={colorPickerTarget?.currentColor || '#ffffff'}
        originalColor={colorPickerTarget?.originalColor || '#ffffff'}
        onSelectColor={(hex) => {
          if (colorPickerTarget) {
            handleLayerColorSelect(colorPickerTarget.name, hex);
          }
        }}
        onClose={() => setColorPickerTarget(null)}
      />
    </aside>
  );
};
