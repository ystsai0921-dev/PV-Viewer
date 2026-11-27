import React, { useState } from 'react';
import {
  X,
  Download,
  Edit3,
  Puzzle,
  FileCode,
  Image,
  Share2,
  Trash2,
  Move,
  PlusCircle,
  CheckCircle2
} from 'lucide-react';
import type { CadModelData } from '../types/cad';

interface ExtensionModalProps {
  isOpen: boolean;
  onClose: () => void;
  modelData: CadModelData | null;
  onTakeSnapshot: () => void;
  onExportDxf: () => void;
  onExportSvg: () => void;
  onExportJson: () => void;
}

export const ExtensionModal: React.FC<ExtensionModalProps> = ({
  isOpen,
  onClose,
  modelData,
  onTakeSnapshot,
  onExportDxf,
  onExportSvg,
  onExportJson
}) => {
  const [activeTab, setActiveTab] = useState<'export' | 'edit' | 'plugins'>('export');
  const [editNote, setEditNote] = useState('');
  const [notes, setNotes] = useState<string[]>([
    '預設標籤: 請依據圖面規格核對法蘭螺孔中心距離 (PCD)'
  ]);

  if (!isOpen) return null;

  const handleAddNote = () => {
    if (editNote.trim()) {
      setNotes((prev) => [...prev, editNote.trim()]);
      setEditNote('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-950/80">
          <div className="flex items-center gap-2 text-cyan-400 font-bold text-sm">
            <Puzzle className="w-4 h-4 text-cyan-400" />
            <span>PV Viewer 擴充功能與應用中心 {modelData?.filename ? `[${modelData.filename}]` : ''}</span>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switch */}
        <div className="flex border-b border-slate-800 bg-slate-900 px-4 text-xs">
          <button
            className={`px-4 py-2.5 font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
              activeTab === 'export'
                ? 'border-cyan-400 text-cyan-300 bg-slate-800/40'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
            onClick={() => setActiveTab('export')}
          >
            <Download className="w-3.5 h-3.5" />
            <span>轉檔與匯出 (Export Engine)</span>
          </button>

          <button
            className={`px-4 py-2.5 font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
              activeTab === 'edit'
                ? 'border-cyan-400 text-cyan-300 bg-slate-800/40'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
            onClick={() => setActiveTab('edit')}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>基本編輯與批註 (Editing & Markup)</span>
          </button>

          <button
            className={`px-4 py-2.5 font-medium border-b-2 flex items-center gap-1.5 transition-colors ${
              activeTab === 'plugins'
                ? 'border-cyan-400 text-cyan-300 bg-slate-800/40'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
            onClick={() => setActiveTab('plugins')}
          >
            <Puzzle className="w-3.5 h-3.5" />
            <span>外掛擴充架構 (Plugin Registry)</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-5 text-xs text-slate-300 space-y-4">
          {/* TAB 1: EXPORT */}
          {activeTab === 'export' && (
            <div className="space-y-4">
              <div className="text-slate-400">
                將目前載入之圖檔轉換為通用開放標準格式，方便與其他 CAM/CAD 系統對接或進行報告匯出：
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  className="export-card group"
                  onClick={onExportDxf}
                >
                  <FileCode className="w-6 h-6 text-cyan-400 group-hover:scale-110 transition-transform" />
                  <div className="text-left">
                    <span className="font-bold text-slate-100 block">匯出標準 DXF</span>
                    <span className="text-[11px] text-slate-400">符合 AutoCAD R2010 標準交換格式</span>
                  </div>
                </button>

                <button
                  className="export-card group"
                  onClick={onExportSvg}
                >
                  <Share2 className="w-6 h-6 text-emerald-400 group-hover:scale-110 transition-transform" />
                  <div className="text-left">
                    <span className="font-bold text-slate-100 block">匯出 2D 向量 SVG</span>
                    <span className="text-[11px] text-slate-400">向量清晰圖檔，適合說明書與工程網頁</span>
                  </div>
                </button>

                <button
                  className="export-card group"
                  onClick={onExportJson}
                >
                  <FileCode className="w-6 h-6 text-amber-400 group-hover:scale-110 transition-transform" />
                  <div className="text-left">
                    <span className="font-bold text-slate-100 block">匯出結構化 JSON</span>
                    <span className="text-[11px] text-slate-400">包含頂點、圖層與所有幾何屬性字典</span>
                  </div>
                </button>

                <button
                  className="export-card group"
                  onClick={onTakeSnapshot}
                >
                  <Image className="w-6 h-6 text-purple-400 group-hover:scale-110 transition-transform" />
                  <div className="text-left">
                    <span className="font-bold text-slate-100 block">擷取高解析度快照</span>
                    <span className="text-[11px] text-slate-400">取得當前視角與剖面截圖 (PNG)</span>
                  </div>
                </button>
              </div>

              <div className="p-3 rounded-lg bg-slate-800/60 border border-slate-700/80 text-[11px] text-slate-400 space-y-1">
                <span className="font-bold text-slate-300 block">轉檔支援格式涵蓋：</span>
                <div>• AutoCAD 格式群：.dwg, .dxf, .dwf, .dwfx, .dws, .dwt</div>
                <div>• SolidWorks 格式群：.sldasm, .slddrw, .sldprt</div>
              </div>
            </div>
          )}

          {/* TAB 2: EDITING */}
          {activeTab === 'edit' && (
            <div className="space-y-4">
              <div className="text-slate-400">
                基本編輯與工程批註工具箱。可為圖面新增檢查註記、標籤或進行幾何微調：
              </div>

              {/* Add Note */}
              <div className="space-y-2 bg-slate-800/80 p-3 rounded-lg border border-slate-700">
                <span className="font-semibold text-slate-200 block">新增工程批註 / 尺寸檢核標籤</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    className="flex-1 bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                    placeholder="輸入工程註記內容（如：直徑公差符合 ISO 2768-m）..."
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddNote()}
                  />
                  <button
                    className="bg-cyan-600 hover:bg-cyan-500 text-white px-3 py-1.5 rounded font-medium flex items-center gap-1"
                    onClick={handleAddNote}
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>新增</span>
                  </button>
                </div>
              </div>

              {/* Notes list */}
              <div className="space-y-1.5">
                <span className="text-slate-400 font-semibold block text-[11px]">目前圖面批註列表</span>
                {notes.map((n, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 rounded bg-slate-800/50 border border-slate-700/60"
                  >
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                      <span>{n}</span>
                    </div>
                    <button
                      className="text-slate-500 hover:text-rose-400 p-1"
                      onClick={() => setNotes((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-800 pt-3">
                <span className="text-slate-400 font-semibold block mb-2">幾何圖元微調工具 (預留擴充)</span>
                <div className="flex gap-2">
                  <button className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center gap-1.5">
                    <Move className="w-3.5 h-3.5 text-sky-400" />
                    <span>圖元位移 (Translate)</span>
                  </button>
                  <button className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center gap-1.5">
                    <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                    <span>刪除圖元 (Delete)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: PLUGINS */}
          {activeTab === 'plugins' && (
            <div className="space-y-4">
              <div className="text-slate-400">
                本系統設計為高擴充性架構，支援未來動態註冊自訂外掛與擴充模組：
              </div>

              <div className="space-y-2">
                <div className="p-3 rounded-lg bg-slate-800/70 border border-slate-700 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-200 block">CAD Measurement Extension</span>
                    <span className="text-[11px] text-slate-400">提供點對點、圓心距離與半徑測量支援</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800">
                    已載入 (Active)
                  </span>
                </div>

                <div className="p-3 rounded-lg bg-slate-800/70 border border-slate-700 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-200 block">SolidWorks OLE Stream Extractor</span>
                    <span className="text-[11px] text-slate-400">讀取零件屬性、預覽流與鑲嵌網格</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800">
                    已載入 (Active)
                  </span>
                </div>

                <div className="p-3 rounded-lg bg-slate-800/70 border border-slate-700 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-200 block">3D Dynamic Section Cutter</span>
                    <span className="text-[11px] text-slate-400">任意軸向即時剖切截面工具</span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-800">
                    已載入 (Active)
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/80 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
          >
            關閉視窗
          </button>
        </div>
      </div>
    </div>
  );
};
