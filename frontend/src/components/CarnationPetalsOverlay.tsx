import React, { useEffect, useRef } from 'react';

interface CarnationPetalsOverlayProps {
  enabled: boolean;
}

interface Petal {
  x: number;
  y: number;
  size: number;
  speedY: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
  rot: number;
  rotSpeed: number;
  tilt: number;
  tiltSpeed: number;
  color: string;
  alpha: number;
}

const PETAL_COLORS = [
  '244, 152, 156', // Carnation Pink #F4989C
  '245, 198, 165', // Peach Coral #F5C6A5
  '249, 206, 210', // Soft Blush
  '181, 101, 118'  // Dusty Rose #B56576
];

export const CarnationPetalsOverlay: React.FC<CarnationPetalsOverlayProps> = ({ enabled }) => {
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

    const createPetal = (randomY: boolean): Petal => ({
      x: Math.random() * Math.max(width, 1),
      y: randomY ? Math.random() * Math.max(height, 1) : -16,
      size: 6 + Math.random() * 6.5,
      speedY: 0.45 + Math.random() * 0.95,
      swayAmp: 0.45 + Math.random() * 0.95,
      swaySpeed: 0.01 + Math.random() * 0.018,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.025,
      tilt: Math.random() * Math.PI * 2,
      tiltSpeed: 0.018 + Math.random() * 0.022,
      color: PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)],
      alpha: 0.55 + Math.random() * 0.35
    });

    const petals: Petal[] = [];
    const syncSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(55, Math.max(24, Math.floor((width * height) / 28000)));
      while (petals.length < targetCount) {
        petals.push(createPetal(true));
      }
      if (petals.length > targetCount) {
        petals.length = targetCount;
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    const drawCarnationPetal = (p: Petal) => {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      const scaleY = 0.45 + 0.55 * Math.abs(Math.cos(p.tilt));
      ctx.scale(1, scaleY);

      const s = p.size;
      // Ruffled fan-shaped carnation petal silhouette
      ctx.beginPath();
      ctx.moveTo(0, s * 0.75);
      ctx.quadraticCurveTo(-s * 0.85, s * 0.1, -s * 0.68, -s * 0.55);
      ctx.quadraticCurveTo(-s * 0.38, -s * 0.78, -s * 0.18, -s * 0.52);
      ctx.quadraticCurveTo(0, -s * 0.88, s * 0.18, -s * 0.52);
      ctx.quadraticCurveTo(s * 0.38, -s * 0.78, s * 0.68, -s * 0.55);
      ctx.quadraticCurveTo(s * 0.85, s * 0.1, 0, s * 0.75);
      ctx.closePath();

      ctx.fillStyle = `rgba(${p.color}, ${p.alpha})`;
      ctx.fill();
      ctx.restore();
    };

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < petals.length; i++) {
        const p = petals[i];
        p.phase += p.swaySpeed;
        p.rot += p.rotSpeed;
        p.tilt += p.tiltSpeed;
        p.y += p.speedY;
        p.x += Math.sin(p.phase) * p.swayAmp;

        if (p.y > height + 18) {
          petals[i] = createPetal(false);
          continue;
        }
        if (p.x > width + 18) p.x = -18;
        if (p.x < -18) p.x = width + 18;

        drawCarnationPetal(p);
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
      className="pointer-events-none absolute inset-0 z-10 w-full h-full"
      aria-hidden="true"
    />
  );
};
