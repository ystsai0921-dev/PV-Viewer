import React, { useEffect, useRef } from 'react';

interface NationalFlagOverlayProps {
  enabled: boolean;
}

/**
 * Renders the Republic of China flag waving gently in the breeze at the top-right of the viewport.
 */
export const NationalFlagOverlay: React.FC<NationalFlagOverlayProps> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = 112;
    const cssH = 82;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);

    // Pre-render crisp ROC flag (3:2 ratio) onto an offscreen canvas
    const flagW = 90;
    const flagH = 60;
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.floor(flagW * dpr);
    offscreen.height = Math.floor(flagH * dpr);
    const octx = offscreen.getContext('2d');
    if (!octx) return;
    octx.scale(dpr, dpr);

    // 1. Ground Red (#D9231D)
    octx.fillStyle = '#D9231D';
    octx.fillRect(0, 0, flagW, flagH);

    // 2. Sky Blue canton (#002884)
    const cantonW = flagW / 2;
    const cantonH = flagH / 2;
    octx.fillStyle = '#002884';
    octx.fillRect(0, 0, cantonW, cantonH);

    // 3. Sun White 12-pointed sun (#FFFFFF)
    const cx = cantonW / 2;
    const cy = cantonH / 2;
    const outerR = cantonH * 0.375; // 11.25
    const innerR = cantonH * 0.215; // 6.45
    const discR = cantonH * 0.1875; // 5.625

    octx.fillStyle = '#FFFFFF';
    octx.beginPath();
    for (let i = 0; i < 24; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = (i * Math.PI) / 12 - Math.PI / 2;
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      if (i === 0) octx.moveTo(px, py);
      else octx.lineTo(px, py);
    }
    octx.closePath();
    octx.fill();

    // Blue ring separating rays from central disc
    octx.beginPath();
    octx.arc(cx, cy, discR + 1.35, 0, Math.PI * 2);
    octx.fillStyle = '#002884';
    octx.fill();

    // Central white sun disc
    octx.beginPath();
    octx.arc(cx, cy, discR, 0, Math.PI * 2);
    octx.fillStyle = '#FFFFFF';
    octx.fill();

    let rafId = 0;
    let phase = 0;

    const tick = () => {
      phase += 0.055;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const poleX = 10;
      const flagTop = 10;

      // Golden-tipped flagpole
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(poleX, 8);
      ctx.lineTo(poleX, cssH - 4);
      ctx.stroke();

      ctx.fillStyle = '#D4AF37';
      ctx.beginPath();
      ctx.arc(poleX, 6.5, 3, 0, Math.PI * 2);
      ctx.fill();

      // Draw waving flag in 1px vertical strips
      for (let x = 0; x < flagW; x++) {
        const progress = x / flagW;
        const amp = 3.6 * Math.pow(progress, 1.15);
        const wave = Math.sin(progress * Math.PI * 2.2 - phase);
        const dy = wave * amp;

        ctx.drawImage(
          offscreen,
          x * dpr,
          0,
          dpr,
          flagH * dpr,
          poleX + 1.5 + x,
          flagTop + dy,
          1.2,
          flagH
        );

        // Subtle fabric fold shading
        const shade = Math.cos(progress * Math.PI * 2.2 - phase) * progress;
        if (shade > 0.05) {
          ctx.fillStyle = `rgba(255, 255, 255, ${shade * 0.14})`;
          ctx.fillRect(poleX + 1.5 + x, flagTop + dy, 1.2, flagH);
        } else if (shade < -0.05) {
          ctx.fillStyle = `rgba(0, 0, 0, ${-shade * 0.16})`;
          ctx.fillRect(poleX + 1.5 + x, flagTop + dy, 1.2, flagH);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      className="pointer-events-none select-none absolute top-3 right-5 z-10 drop-shadow-[0_4px_10px_rgba(0,0,0,0.38)]"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} style={{ width: '112px', height: '82px' }} />
    </div>
  );
};
