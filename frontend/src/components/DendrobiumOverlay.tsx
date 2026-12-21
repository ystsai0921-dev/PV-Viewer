import React, { useEffect, useRef } from 'react';

interface DendrobiumOverlayProps {
  enabled: boolean;
}

interface OrchidBlossom {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
  rot: number;
  rotSpeed: number;
  tilt: number;
  tiltSpeed: number;
  petalColor: string;
  lipColor: string;
  alpha: number;
}

const ORCHID_PALETTES = [
  { petal: '245, 208, 118', lip: '195, 123, 64' },  // Golden Dendrobium + Warm Cognac lip
  { petal: '248, 232, 196', lip: '212, 160, 72' },  // Ivory Cream + Amber Gold lip
  { petal: '228, 184, 130', lip: '166, 98, 48' },   // Warm Khaki Gold + Deep Cognac lip
  { petal: '236, 212, 230', lip: '195, 123, 64' }   // Soft Lavender-White + Cognac lip
];

export const DendrobiumOverlay: React.FC<DendrobiumOverlayProps> = ({ enabled }) => {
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

    const createBlossom = (randomY: boolean): OrchidBlossom => {
      const palette = ORCHID_PALETTES[Math.floor(Math.random() * ORCHID_PALETTES.length)];
      return {
        x: Math.random() * Math.max(width, 1),
        y: randomY ? Math.random() * Math.max(height, 1) : -20,
        size: 7 + Math.random() * 6,
        speedY: 0.4 + Math.random() * 0.75,
        speedX: 0.15 + Math.random() * 0.3,
        swayAmp: 0.5 + Math.random() * 0.9,
        swaySpeed: 0.01 + Math.random() * 0.016,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.018,
        tilt: Math.random() * Math.PI * 2,
        tiltSpeed: 0.015 + Math.random() * 0.02,
        petalColor: palette.petal,
        lipColor: palette.lip,
        alpha: 0.6 + Math.random() * 0.32
      };
    };

    const blossoms: OrchidBlossom[] = [];
    const syncSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = Math.min(42, Math.max(18, Math.floor((width * height) / 36000)));
      while (blossoms.length < targetCount) {
        blossoms.push(createBlossom(true));
      }
      if (blossoms.length > targetCount) {
        blossoms.length = targetCount;
      }
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    const drawPetal = (len: number, wid: number, angle: number) => {
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(wid, -len * 0.45, 0, -len);
      ctx.quadraticCurveTo(-wid, -len * 0.45, 0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawDendrobium = (b: OrchidBlossom) => {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      const scaleY = 0.55 + 0.45 * Math.abs(Math.cos(b.tilt));
      ctx.scale(1, scaleY);

      const s = b.size;
      ctx.fillStyle = `rgba(${b.petalColor}, ${b.alpha})`;

      // 5 characteristic Dendrobium petals/sepals arranged around the center
      drawPetal(s, s * 0.34, 0); // dorsal sepal
      drawPetal(s * 0.92, s * 0.38, -1.15); // left petal
      drawPetal(s * 0.92, s * 0.38, 1.15); // right petal
      drawPetal(s * 0.88, s * 0.3, -2.35); // lower-left sepal
      drawPetal(s * 0.88, s * 0.3, 2.35); // lower-right sepal

      // Central labellum (lip)
      ctx.beginPath();
      ctx.ellipse(0, s * 0.18, s * 0.28, s * 0.34, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${b.lipColor}, ${Math.min(1, b.alpha + 0.1)})`;
      ctx.fill();

      // Inner throat highlight
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.12, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 248, 225, ${b.alpha})`;
      ctx.fill();

      ctx.restore();
    };

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < blossoms.length; i++) {
        const b = blossoms[i];
        b.phase += b.swaySpeed;
        b.rot += b.rotSpeed;
        b.tilt += b.tiltSpeed;
        b.y += b.speedY;
        b.x += b.speedX + Math.sin(b.phase) * b.swayAmp;

        if (b.y > height + 24) {
          blossoms[i] = createBlossom(false);
          continue;
        }
        if (b.x > width + 24) b.x = -24;
        if (b.x < -24) b.x = width + 24;

        drawDendrobium(b);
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
