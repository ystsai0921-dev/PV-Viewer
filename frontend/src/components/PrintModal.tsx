import React, { useState, useEffect } from 'react';
import { X, Printer, FileDown, Crop, Maximize, Loader2 } from 'lucide-react';

export type PrintRatioMode = 'free' | 'a_landscape' | 'a_portrait';

interface PrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartRegionSelect: (ratioMode: PrintRatioMode) => void;
  onCaptureFullViewport: (whitePaper: boolean) => string;
  capturedDataUrl: string | null;
  lastScope: 'full' | 'region';
  ratioMode: PrintRatioMode;
  onChangeRatioMode: (mode: PrintRatioMode) => void;
  currentFileName?: string;
}

export const PrintModal: React.FC<PrintModalProps> = ({
  isOpen,
  onClose,
  onStartRegionSelect,
  onCaptureFullViewport,
  capturedDataUrl,
  lastScope,
  ratioMode,
  onChangeRatioMode,
  currentFileName = 'drawing'
}) => {
  const [scope, setScope] = useState<'full' | 'region'>(lastScope);
  const [paperSize, setPaperSize] = useState<'A4' | 'A3'>('A4');
  const [whitePaper, setWhitePaper] = useState<boolean>(true);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    setScope(lastScope);
  }, [lastScope]);

  useEffect(() => {
    if (!isOpen) return;
    if (scope === 'full') {
      const url = onCaptureFullViewport(whitePaper);
      setPreviewUrl(url);
    } else if (capturedDataUrl) {
      setPreviewUrl(capturedDataUrl);
    }
  }, [isOpen, scope, whitePaper, capturedDataUrl]);

  if (!isOpen) return null;

  const baseName = currentFileName.replace(/\.[^/.]+$/, '') || 'pv_viewer_print';

  const handlePrintToPrinter = () => {
    if (!previewUrl) return;
    const isLandscape = ratioMode === 'a_landscape' || scope === 'full';
    const pageRule = `@page { size: ${paperSize} ${ratioMode === 'a_portrait' ? 'portrait' : isLandscape ? 'landscape' : 'auto'}; margin: 8mm; }`;

    const printWin = window.open('', '_blank', 'width=1024,height=768');
    if (!printWin) {
      alert('瀏覽器阻擋了彈出視窗，請允許彈出視窗後再試一次。');
      return;
    }

    printWin.document.write(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${baseName} - 列印</title>
          <style>
            ${pageRule}
            html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #ffffff; display: flex; align-items: center; justify-content: center; }
            img { max-width: 100%; max-height: 100%; object-fit: contain; }
          </style>
          <script>
            window.addEventListener('afterprint', function () { window.close(); });
            function doPrint() {
              setTimeout(function () {
                window.focus();
                window.print();
                setTimeout(function () { window.close(); }, 300);
              }, 150);
            }
          </script>
        </head>
        <body>
          <img src="${previewUrl}" onload="doPrint();" />
        </body>
      </html>
    `);
    printWin.document.close();
    onClose();
  };

  const handleExportPdf = async () => {
    if (!previewUrl) return;
    setIsExporting(true);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('無法載入截圖影像'));
        el.src = previewUrl;
      });

      const resolvedOrientation: 'landscape' | 'portrait' =
        ratioMode === 'a_landscape'
          ? 'landscape'
          : ratioMode === 'a_portrait'
            ? 'portrait'
            : img.naturalWidth >= img.naturalHeight
              ? 'landscape'
              : 'portrait';

      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({
        orientation: resolvedOrientation,
        unit: 'mm',
        format: paperSize.toLowerCase() as 'a4' | 'a3',
        compress: true
      });

      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const marginMm = 8;
      const availW = pageW - marginMm * 2;
      const availH = pageH - marginMm * 2;

      const scale = Math.min(availW / Math.max(img.naturalWidth, 1), availH / Math.max(img.naturalHeight, 1));
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const offsetX = (pageW - drawW) / 2;
      const offsetY = (pageH - drawH) / 2;

      pdf.setFillColor(255, 255, 255);
      pdf.rect(0, 0, pageW, pageH, 'F');
      pdf.addImage(previewUrl, 'PNG', offsetX, offsetY, drawW, drawH, undefined, 'FAST');
      pdf.save(`${baseName}.pdf`);
      onClose();
    } catch (err) {
      alert(`PDF 輸出錯誤: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-[var(--card-bg)] border border-[var(--border-main)] rounded-xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-main)] bg-[var(--toolbar-bg)]">
          <div className="flex items-center gap-2">
            <Printer className="w-5 h-5 text-sky-400" />
            <h2 className="modal-title text-[var(--text-primary)]">列印與 PDF 輸出設定</h2>
          </div>
          <button
            onClick={onClose}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] p-1 rounded"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Scope Selection */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setScope('full')}
              className={`flex items-center justify-center gap-2 p-2.5 rounded-lg border transition cursor-pointer ${
                scope === 'full'
                  ? 'bg-sky-600/20 border-sky-400 text-sky-400'
                  : 'border-[var(--border-main)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
              }`}
            >
              <Maximize className="w-4 h-4" />
              <span>全視窗範圍</span>
            </button>

            <button
              type="button"
              onClick={() => setScope('region')}
              className={`flex items-center justify-center gap-2 p-2.5 rounded-lg border transition cursor-pointer ${
                scope === 'region'
                  ? 'bg-sky-600/20 border-sky-400 text-sky-400'
                  : 'border-[var(--border-main)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]'
              }`}
            >
              <Crop className="w-4 h-4" />
              <span>框選區域範圍</span>
            </button>
          </div>

          {/* Region Aspect Ratio Options */}
          {scope === 'region' && (
            <div className="p-3 rounded-lg border border-[var(--border-main)] bg-[var(--toolbar-bg)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">框選比例鎖定：</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onChangeRatioMode('a_landscape')}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      ratioMode === 'a_landscape'
                        ? 'bg-sky-600 text-white border-sky-400'
                        : 'border-[var(--border-main)] text-[var(--text-secondary)]'
                    }`}
                  >
                    A系列橫式 (√2:1)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeRatioMode('a_portrait')}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      ratioMode === 'a_portrait'
                        ? 'bg-sky-600 text-white border-sky-400'
                        : 'border-[var(--border-main)] text-[var(--text-secondary)]'
                    }`}
                  >
                    A系列直式 (1:√2)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeRatioMode('free')}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      ratioMode === 'free'
                        ? 'bg-sky-600 text-white border-sky-400'
                        : 'border-[var(--border-main)] text-[var(--text-secondary)]'
                    }`}
                  >
                    自由比例
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartRegionSelect(ratioMode)}
                className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Crop className="w-4 h-4" />
                <span>{capturedDataUrl ? '重新於視窗中框選區域' : '開始於視窗中框選區域'}</span>
              </button>
            </div>
          )}

          {/* Paper Size & White Background Option */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-main)] bg-[var(--toolbar-bg)]">
            <div className="flex items-center gap-2">
              <span className="text-[var(--text-secondary)]">紙張格式：</span>
              {(['A4', 'A3'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setPaperSize(sz)}
                  className={`px-2.5 py-1 rounded border cursor-pointer ${
                    paperSize === sz
                      ? 'bg-sky-600 text-white border-sky-400'
                      : 'border-[var(--border-main)] text-[var(--text-secondary)]'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            {scope === 'full' && (
              <label className="flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={whitePaper}
                  onChange={(e) => setWhitePaper(e.target.checked)}
                  className="accent-sky-500 cursor-pointer"
                />
                <span>白底工程列印 (省墨模式)</span>
              </label>
            )}
          </div>

          {/* Preview Box */}
          <div className="rounded-lg border border-[var(--border-main)] bg-black/20 p-2 flex items-center justify-center min-h-[220px] max-h-[320px] overflow-hidden">
            {previewUrl ? (
              <img src={previewUrl} alt="列印預覽" className="max-h-[300px] max-w-full object-contain rounded shadow" />
            ) : (
              <div className="text-[var(--text-secondary)] py-12">
                請先點擊上方「開始於視窗中框選區域」以擷取範圍預覽
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 px-5 py-3.5 border-t border-[var(--border-main)] bg-[var(--toolbar-bg)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg border border-[var(--border-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            取消
          </button>

          <button
            type="button"
            disabled={!previewUrl || isExporting}
            onClick={handleExportPdf}
            className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white flex items-center gap-2 cursor-pointer transition"
          >
            {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            <span>轉 PDF 輸出</span>
          </button>

          <button
            type="button"
            disabled={!previewUrl || isExporting}
            onClick={handlePrintToPrinter}
            className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white flex items-center gap-2 cursor-pointer transition"
          >
            <Printer className="w-4 h-4" />
            <span>印表機輸出</span>
          </button>
        </div>
      </div>
    </div>
  );
};
