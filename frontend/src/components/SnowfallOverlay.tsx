import React, { useEffect, useRef } from 'react';

interface SnowfallOverlayProps {
  enabled: boolean;
}

interface Snowflake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
  alpha: number;
}

export const SnowfallOverlay: React.FC<SnowfallOverlayProps> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;

    const createFlake = (randomY: boolean): Snowflake => ({
      x: Math.random() * Math.max(width, 1),
      y: randomY ? Math.random() * Math.max(height, 1) : -8,
      r: 1.4 + Math.random() * 3.1,
      speedY: 0.45 + Math.random() * 1.15,
      swayAmp: 0.35 + Math.random() * 0.85,
      swaySpeed: 0.008 + Math.random() * 0.016,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.5
    });

    const flakes: Snowflake[] = [];
    const syncSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(90, Math.max(40, Math.floor((width * height) / 18000)));
      while (flakes.length < targetCount) {
        flakes.push(createFlake(true));
      }
      if (flakes.length > targetCount) {
        flakes.length = targetCount;
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.phase += f.swaySpeed;
        f.y += f.speedY;
        f.x += Math.sin(f.phase) * f.swayAmp;

        if (f.y > height + 8) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + 8) f.x = -8;
        if (f.x < -8) f.x = width + 8;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(250, 248, 245, ${f.alpha})`;
        ctx.fill();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none z-[5]"
    />
  );
};
