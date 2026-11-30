import React, { useEffect, useRef } from 'react';
import {
  Focus,
  Scissors,
  Wrench,
  Download,
  Copy,
  Sparkles,
  Layers,
  X
} from 'lucide-react';
import type { SelectedCadObject } from '../types/cad';

interface ContextMenuProps {
  x: number;
  y: number;
  selectedObject: SelectedCadObject | null;
  selectedCount?: number;
  onClose: () => void;
  onFocusObject: () => void;
  onSetSelectedByLayer: () => void;
  onToggleSection: () => void;
  onOpenExtensions: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  selectedObject,
  selectedCount = 0,
  onClose,
  onFocusObject,
  onSetSelectedByLayer,
  onToggleSection,
  onOpenExtensions
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('pointerdown', handleOutsideClick);
    return () => window.removeEventListener('pointerdown', handleOutsideClick);
  }, [onClose]);

  // Adjust menu position so it doesn't go off-screen
  const menuWidth = 240;
  const menuHeight = 280;
  const posX = Math.min(x, window.innerWidth - menuWidth - 10);
  const posY = Math.min(y, window.innerHeight - menuHeight - 10);

  const handleCopyCoord = () => {
    if (selectedObject?.position) {
      const coordStr = `${selectedObject.position[0].toFixed(3)}, ${selectedObject.position[1].toFixed(3)}, ${selectedObject.position[2].toFixed(3)}`;
      navigator.clipboard.writeText(coordStr);
    }
    onClose();
  };

  return (
    <div
      ref={menuRef}
      className="cad-context-menu"
      style={{ left: `${posX}px`, top: `${posY}px` }}
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700/80 bg-slate-800/80">
        <span className="font-semibold text-xs text-cyan-300 flex items-center gap-1.5">
          <Wrench className="w-3.5 h-3.5 text-cyan-400" />
          擴充功能視窗
        </span>
        <button onClick={onClose} className="text-slate-400 hover:text-white p-0.5">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-1 space-y-0.5 text-xs text-slate-200">
        {(selectedObject || selectedCount > 0) && (
          <>
            <div className="px-2 py-1 text-[11px] text-slate-400 border-b border-slate-800 mb-1">
              {selectedCount > 1 ? (
                <>已選取 <span className="text-cyan-400 font-mono font-bold">{selectedCount}</span> 個圖元</>
              ) : selectedObject ? (
                <>選取物件: <span className="text-cyan-400 font-mono">{selectedObject.id}</span> ({selectedObject.type})</>
              ) : null}
            </div>

            <button
              className="context-item"
              onClick={() => {
                onSetSelectedByLayer();
                onClose();
              }}
            >
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              <span>顏色與線型切換為依圖層 (ByLayer)</span>
            </button>

            <button
              className="context-item"
              onClick={() => {
                onFocusObject();
                onClose();
              }}
            >
              <Focus className="w-3.5 h-3.5 text-sky-400" />
              <span>聚焦選中物件 (Focus Object)</span>
            </button>

            {selectedObject?.position && selectedCount <= 1 && (
              <button className="context-item" onClick={handleCopyCoord}>
                <Copy className="w-3.5 h-3.5 text-amber-400" />
                <span>複製點選座標 (Copy Coords)</span>
              </button>
            )}

            <div className="h-px bg-slate-800 my-1" />
          </>
        )}

        <button
          className="context-item"
          onClick={() => {
            onToggleSection();
            onClose();
          }}
        >
          <Scissors className="w-3.5 h-3.5 text-rose-400" />
          <span>啟用 3D 剖面切片 (Sectioning)</span>
        </button>

        <button
          className="context-item"
          onClick={() => {
            onOpenExtensions();
            onClose();
          }}
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" />
          <span>圖檔轉檔中心 (Export CAD...)</span>
        </button>

        <button
          className="context-item text-indigo-300 hover:text-indigo-200"
          onClick={() => {
            onOpenExtensions();
            onClose();
          }}
        >
          <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
          <span>開啟完整擴充功能面板...</span>
        </button>
      </div>
    </div>
  );
};
