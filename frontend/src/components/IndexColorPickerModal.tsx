import React, { useState, useEffect } from 'react';
import { X, RotateCcw, Palette } from 'lucide-react';
import { ACI_HEX, ACI_STANDARD_NAMES, findClosestAci } from '../cad/aciColors';

interface IndexColorPickerModalProps {
  isOpen: boolean;
  layerName: string;
  currentColor: string;
  originalColor: string;
  onSelectColor: (hexColor: string) => void;
  onClose: () => void;
}

// AutoCAD authentic Index Color matrix rows (24 columns x 10 rows = ACI 10..249)
const EVEN_OFFSETS = [8, 6, 4, 2, 0]; // top 5 rows: 18..248 down to 10..240
const ODD_OFFSETS = [1, 3, 5, 7, 9];  // bottom 5 rows: 11..241 down to 19..249
const HUE_BASES = Array.from({ length: 24 }, (_, idx) => 10 + idx * 10); // 10, 20, ..., 240
const STANDARD_INDICES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const GRAY_INDICES = [250, 251, 252, 253, 254, 255];

export const IndexColorPickerModal: React.FC<IndexColorPickerModalProps> = ({
  isOpen,
  layerName,
  currentColor,
  originalColor,
  onSelectColor,
  onClose
}) => {
  const [selectedAci, setSelectedAci] = useState<number>(7);
  const [hoveredAci, setHoveredAci] = useState<number | null>(null);
  const [inputValue, setInputValue] = useState<string>('7');

  useEffect(() => {
    if (!isOpen) return;
    const closest = findClosestAci(currentColor) ?? 7;
    setSelectedAci(closest);
    setInputValue(String(closest));
    setHoveredAci(null);
  }, [isOpen, currentColor, layerName]);

  if (!isOpen) return null;

  const displayAci = hoveredAci ?? selectedAci;
  const displayHex = ACI_HEX[displayAci] || '#ffffff';
  const displayLabel = ACI_STANDARD_NAMES[displayAci]
    ? `ACI ${displayAci} — ${ACI_STANDARD_NAMES[displayAci]}`
    : `ACI ${displayAci}`;

  const handlePick = (aci: number) => {
    setSelectedAci(aci);
    setInputValue(String(aci));
  };

  const handleApply = (aci = selectedAci) => {
    const hex = ACI_HEX[aci] || '#ffffff';
    onSelectColor(hex);
    onClose();
  };

  const handleInputChange = (val: string) => {
    setInputValue(val);
    const num = parseInt(val, 10);
    if (!Number.isNaN(num) && num >= 1 && num <= 255) {
      setSelectedAci(num);
    }
  };

  const renderSwatch = (aci: number, sizeClass = 'w-4 h-4') => {
    const hex = ACI_HEX[aci];
    const isSelected = selectedAci === aci;
    return (
      <button
        key={aci}
        type="button"
        onClick={() => handlePick(aci)}
        onDoubleClick={() => handleApply(aci)}
        onMouseEnter={() => setHoveredAci(aci)}
        onMouseLeave={() => setHoveredAci(null)}
        title={`Index Color ${aci}${ACI_STANDARD_NAMES[aci] ? ` (${ACI_STANDARD_NAMES[aci]})` : ''} ${hex}`}
        className={`${sizeClass} rounded-[2px] cursor-pointer transition-transform hover:scale-125 hover:z-10 relative ${
          isSelected
            ? 'ring-2 ring-sky-400 ring-offset-1 ring-offset-[var(--card-bg)] scale-110 z-10'
            : 'border border-black/30'
        }`}
        style={{ backgroundColor: hex }}
      />
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="bg-[var(--card-bg)] border border-[var(--border-main)] rounded-xl w-full max-w-[560px] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-main)] bg-[var(--toolbar-bg)]">
          <div className="flex items-center gap-2 min-w-0">
            <Palette className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="modal-title text-[var(--text-primary)] truncate">
              圖層顏色 — Index Color ({layerName})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5">
          {/* 1. Main 240 ACI Palette (10..249) */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
              <span>AutoCAD 索引顏色 (Index Color 10 – 249)</span>
              <span>雙擊色塊可立即套用</span>
            </div>
            <div className="p-2 rounded-lg bg-[var(--surface-recessed)] border border-[var(--border-main)] space-y-1.5">
              {/* Even rows (light -> bright) */}
              <div className="space-y-[3px]">
                {EVEN_OFFSETS.map((off) => (
                  <div key={`even-${off}`} className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[3px]">
                    {HUE_BASES.map((base) => renderSwatch(base + off, 'w-full aspect-square'))}
                  </div>
                ))}
              </div>
              {/* Odd rows (bright -> dark) */}
              <div className="space-y-[3px] pt-1 border-t border-[var(--border-main)]/50">
                {ODD_OFFSETS.map((off) => (
                  <div key={`odd-${off}`} className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[3px]">
                    {HUE_BASES.map((base) => renderSwatch(base + off, 'w-full aspect-square'))}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 2. Standard 1-9 & Grayscale 250-255 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-[11px] text-[var(--text-secondary)]">標準色 (ACI 1 – 9)</div>
              <div className="flex items-center gap-1.5 p-2 rounded-lg bg-[var(--surface-recessed)] border border-[var(--border-main)]">
                {STANDARD_INDICES.map((aci) => renderSwatch(aci, 'w-5 h-5'))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] text-[var(--text-secondary)]">灰階色 (ACI 250 – 255)</div>
              <div className="flex items-center gap-1.5 p-2 rounded-lg bg-[var(--surface-recessed)] border border-[var(--border-main)]">
                {GRAY_INDICES.map((aci) => renderSwatch(aci, 'w-5 h-5'))}
              </div>
            </div>
          </div>

          {/* 3. Live Preview & Direct ACI Input */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg bg-[var(--toolbar-bg)] border border-[var(--border-main)]">
            <div className="flex items-center gap-2.5">
              <span
                className="w-7 h-7 rounded border border-black/40 shadow-inner shrink-0"
                style={{ backgroundColor: displayHex }}
              />
              <div>
                <div className="text-[var(--text-primary)] leading-tight">{displayLabel}</div>
                <div className="text-[11px] font-mono text-[var(--text-secondary)]">{displayHex.toUpperCase()}</div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[11px] text-[var(--text-secondary)]">色號 (1-255)：</label>
              <input
                type="number"
                min={1}
                max={255}
                value={inputValue}
                onChange={(e) => handleInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleApply();
                }}
                className="w-16 px-2 py-1 rounded border border-[var(--border-main)] bg-[var(--card-bg)] text-[var(--text-primary)] font-mono text-center focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--border-main)] bg-[var(--toolbar-bg)]">
          <button
            type="button"
            onClick={() => {
              onSelectColor(originalColor);
              onClose();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] cursor-pointer transition"
            title="還原此圖層原始顏色"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>恢復原色</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => handleApply()}
              className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white cursor-pointer transition"
            >
              套用顏色
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
