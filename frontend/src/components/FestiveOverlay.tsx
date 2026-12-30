import React, { useEffect, useRef } from 'react';

export type FestiveMode = 'none' | 'christmas' | 'cny' | 'mothersday' | 'fathersday' | 'national';
export type ActiveFestiveMode = Exclude<FestiveMode, 'none'>;

interface ParticleConfig<T> {
  minCount: number;
  maxCount: number;
  areaDivisor: number;
  margin: number;
  create: (width: number, height: number, randomY: boolean) => T;
  step: (p: T) => void;
  getPos: (p: T) => { x: number; y: number };
  setX: (p: T, x: number) => void;
  draw: (ctx: CanvasRenderingContext2D, p: T) => void;
}

function useFallingCanvas<T>(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  enabled: boolean,
  config: ParticleConfig<T>
) {
  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    const items: T[] = [];

    const syncSize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const target = Math.min(config.maxCount, Math.max(config.minCount, Math.floor((width * height) / config.areaDivisor)));
      while (items.length < target) items.push(config.create(width, height, true));
      if (items.length > target) items.length = target;
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const tick = () => {
      ctx.clearRect(0, 0, width, height);
      const m = config.margin;
      for (let i = 0; i < items.length; i++) {
        const p = items[i];
        config.step(p);
        const pos = config.getPos(p);
        if (pos.y > height + m) {
          items[i] = config.create(width, height, false);
          continue;
        }
        if (pos.x > width + m) config.setX(p, -m);
        else if (pos.x < -m) config.setX(p, width + m);
        config.draw(ctx, p);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [enabled, canvasRef, config]);
}

interface Flake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
  alpha: number;
}

const SNOW_CONFIG: ParticleConfig<Flake> = {
  minCount: 40,
  maxCount: 90,
  areaDivisor: 18000,
  margin: 8,
  create: (w, h, randomY) => ({
    x: Math.random() * Math.max(w, 1),
    y: randomY ? Math.random() * Math.max(h, 1) : -8,
    r: 1.4 + Math.random() * 3.1,
    speedY: 0.45 + Math.random() * 1.15,
    swayAmp: 0.35 + Math.random() * 0.85,
    swaySpeed: 0.008 + Math.random() * 0.016,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.35 + Math.random() * 0.5
  }),
  step: (f) => {
    f.phase += f.swaySpeed;
    f.y += f.speedY;
    f.x += Math.sin(f.phase) * f.swayAmp;
  },
  getPos: (f) => f,
  setX: (f, x) => { f.x = x; },
  draw: (ctx, f) => {
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(250, 248, 245, ${f.alpha})`;
    ctx.fill();
  }
};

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

const PETAL_COLORS = ['244, 152, 156', '245, 198, 165', '249, 206, 210', '181, 101, 118'];

const CARNATION_CONFIG: ParticleConfig<Petal> = {
  minCount: 24,
  maxCount: 55,
  areaDivisor: 28000,
  margin: 18,
  create: (w, h, randomY) => ({
    x: Math.random() * Math.max(w, 1),
    y: randomY ? Math.random() * Math.max(h, 1) : -16,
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
  }),
  step: (p) => {
    p.phase += p.swaySpeed;
    p.rot += p.rotSpeed;
    p.tilt += p.tiltSpeed;
    p.y += p.speedY;
    p.x += Math.sin(p.phase) * p.swayAmp;
  },
  getPos: (p) => p,
  setX: (p, x) => { p.x = x; },
  draw: (ctx, p) => {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(p.tilt)));
    const s = p.size;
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
  }
};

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
  { petal: '245, 208, 118', lip: '195, 123, 64' },
  { petal: '248, 232, 196', lip: '212, 160, 72' },
  { petal: '228, 184, 130', lip: '166, 98, 48' },
  { petal: '236, 212, 230', lip: '195, 123, 64' }
];

const drawOrchidPetal = (ctx: CanvasRenderingContext2D, len: number, wid: number, angle: number) => {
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

const DENDROBIUM_CONFIG: ParticleConfig<OrchidBlossom> = {
  minCount: 18,
  maxCount: 42,
  areaDivisor: 36000,
  margin: 24,
  create: (w, h, randomY) => {
    const pal = ORCHID_PALETTES[Math.floor(Math.random() * ORCHID_PALETTES.length)];
    return {
      x: Math.random() * Math.max(w, 1),
      y: randomY ? Math.random() * Math.max(h, 1) : -20,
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
      petalColor: pal.petal,
      lipColor: pal.lip,
      alpha: 0.6 + Math.random() * 0.32
    };
  },
  step: (b) => {
    b.phase += b.swaySpeed;
    b.rot += b.rotSpeed;
    b.tilt += b.tiltSpeed;
    b.y += b.speedY;
    b.x += b.speedX + Math.sin(b.phase) * b.swayAmp;
  },
  getPos: (b) => b,
  setX: (b, x) => { b.x = x; },
  draw: (ctx, b) => {
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.rot);
    ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(b.tilt)));
    const s = b.size;
    ctx.fillStyle = `rgba(${b.petalColor}, ${b.alpha})`;
    drawOrchidPetal(ctx, s, s * 0.34, 0);
    drawOrchidPetal(ctx, s * 0.92, s * 0.38, -1.15);
    drawOrchidPetal(ctx, s * 0.92, s * 0.38, 1.15);
    drawOrchidPetal(ctx, s * 0.88, s * 0.3, -2.35);
    drawOrchidPetal(ctx, s * 0.88, s * 0.3, 2.35);
    ctx.beginPath();
    ctx.ellipse(0, s * 0.18, s * 0.28, s * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${b.lipColor}, ${Math.min(1, b.alpha + 0.1)})`;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 248, 225, ${b.alpha})`;
    ctx.fill();
    ctx.restore();
  }
};

const SPARKS = [
  { id: 1, dx: '-18px', dy: '14px', delay: '0s', dur: '1.1s', color: '#FFD54F', size: 4 },
  { id: 2, dx: '16px', dy: '12px', delay: '0.18s', dur: '1.0s', color: '#FF6F00', size: 3.5 },
  { id: 3, dx: '-12px', dy: '24px', delay: '0.35s', dur: '1.25s', color: '#FFF59D', size: 3 },
  { id: 4, dx: '20px', dy: '22px', delay: '0.52s', dur: '1.15s', color: '#D4AF37', size: 4 },
  { id: 5, dx: '0px', dy: '28px', delay: '0.7s', dur: '0.95s', color: '#FF8F00', size: 3.5 },
  { id: 6, dx: '-22px', dy: '4px', delay: '0.88s', dur: '1.2s', color: '#FFE082', size: 3 },
  { id: 7, dx: '12px', dy: '-6px', delay: '0.42s', dur: '1.05s', color: '#FF5252', size: 3 }
];

const CRACKER_ROWS = [0, 1, 2, 3, 4, 5];

const FirecrackerVisual: React.FC = () => (
  <div
    className="pointer-events-none select-none absolute top-0 right-5 z-10 flex flex-col items-center cny-firecracker-sway"
    aria-hidden="true"
  >
    <svg
      width="74"
      height="176"
      viewBox="0 0 74 176"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="drop-shadow-[0_4px_10px_rgba(28,28,28,0.45)] overflow-visible"
    >
      <defs>
        <linearGradient id="cnyGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F6E27A" />
          <stop offset="50%" stopColor="#D4AF37" />
          <stop offset="100%" stopColor="#9E7B16" />
        </linearGradient>
        <linearGradient id="cnyRed" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#B71C1C" />
          <stop offset="45%" stopColor="#D32F2F" />
          <stop offset="100%" stopColor="#9A1616" />
        </linearGradient>
        <radialGradient id="cnyEmberGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFFDE7" stopOpacity="1" />
          <stop offset="45%" stopColor="#FFD54F" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#FF6F00" stopOpacity="0" />
        </radialGradient>
      </defs>
      <line x1="37" y1="0" x2="37" y2="14" stroke="#D4AF37" strokeWidth="2.2" />
      <g transform="translate(37, 26)">
        <rect x="-12" y="-12" width="24" height="24" rx="3" transform="rotate(45)" fill="#D32F2F" stroke="url(#cnyGold)" strokeWidth="2" />
        <text x="0" y="4.5" textAnchor="middle" fill="#F8F3E6" fontSize="12" fontWeight="bold">春</text>
      </g>
      <line x1="37" y1="42" x2="37" y2="146" stroke="#D4AF37" strokeWidth="2" strokeDasharray="3 2" />
      {CRACKER_ROWS.map((row) => {
        const y = 48 + row * 15;
        return (
          <g key={row} className={row === CRACKER_ROWS.length - 1 ? 'cny-cracker-pop' : undefined}>
            <g transform={`translate(16, ${y}) rotate(-22)`}>
              <rect x="0" y="0" width="18" height="7" rx="2" fill="url(#cnyRed)" stroke="#7F1010" strokeWidth="0.6" />
              <rect x="0" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
              <rect x="14.5" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
            </g>
            <g transform={`translate(40, ${y - 6}) rotate(22)`}>
              <rect x="0" y="0" width="18" height="7" rx="2" fill="url(#cnyRed)" stroke="#7F1010" strokeWidth="0.6" />
              <rect x="0" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
              <rect x="14.5" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
            </g>
          </g>
        );
      })}
      <path d="M37 146 Q34 154 38 160" stroke="#1C1C1C" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <circle cx="38" cy="161" r="11" fill="url(#cnyEmberGlow)" className="cny-ember-pulse" />
      <circle cx="38" cy="161" r="2.8" fill="#FFFDE7" />
    </svg>
    <div className="relative w-0 h-0 -mt-[15px] ml-[2px]">
      {SPARKS.map((s) => (
        <span
          key={s.id}
          className="cny-spark-particle"
          style={
            {
              width: `${s.size}px`,
              height: `${s.size}px`,
              backgroundColor: s.color,
              boxShadow: `0 0 6px ${s.color}`,
              '--spark-dx': s.dx,
              '--spark-dy': s.dy,
              animationDelay: s.delay,
              animationDuration: s.dur
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  </div>
);

const NationalFlagVisual: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = 112;
    const cssH = 82;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);

    const flagW = 90;
    const flagH = 60;
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.floor(flagW * dpr);
    offscreen.height = Math.floor(flagH * dpr);
    const octx = offscreen.getContext('2d');
    if (!octx) return;
    octx.scale(dpr, dpr);

    octx.fillStyle = '#D9231D';
    octx.fillRect(0, 0, flagW, flagH);
    const cantonW = flagW / 2;
    const cantonH = flagH / 2;
    octx.fillStyle = '#002884';
    octx.fillRect(0, 0, cantonW, cantonH);

    const cx = cantonW / 2;
    const cy = cantonH / 2;
    const outerR = cantonH * 0.375;
    const innerR = cantonH * 0.215;
    const discR = cantonH * 0.1875;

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

    octx.beginPath();
    octx.arc(cx, cy, discR + 1.35, 0, Math.PI * 2);
    octx.fillStyle = '#002884';
    octx.fill();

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

      for (let x = 0; x < flagW; x++) {
        const progress = x / flagW;
        const dy = Math.sin(progress * Math.PI * 2.2 - phase) * 3.6 * Math.pow(progress, 1.15);
        ctx.drawImage(offscreen, x * dpr, 0, dpr, flagH * dpr, poleX + 1.5 + x, flagTop + dy, 1.2, flagH);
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
  }, []);

  return (
    <div
      className="pointer-events-none select-none absolute top-3 right-5 z-10 drop-shadow-[0_4px_10px_rgba(0,0,0,0.38)]"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} style={{ width: '112px', height: '82px' }} />
    </div>
  );
};

interface FallingOverlayProps {
  mode: 'christmas' | 'mothersday' | 'fathersday';
}

const FallingParticleOverlay: React.FC<FallingOverlayProps> = ({ mode }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useFallingCanvas(canvasRef, mode === 'christmas', SNOW_CONFIG);
  useFallingCanvas(canvasRef, mode === 'mothersday', CARNATION_CONFIG);
  useFallingCanvas(canvasRef, mode === 'fathersday', DENDROBIUM_CONFIG);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 w-full h-full ${mode === 'christmas' ? 'z-[5]' : 'z-10'}`}
    />
  );
};

interface FestiveOverlayProps {
  mode: FestiveMode;
  enabled: boolean;
}

export const FestiveOverlay: React.FC<FestiveOverlayProps> = ({ mode, enabled }) => {
  if (!enabled || mode === 'none') return null;
  if (mode === 'cny') return <FirecrackerVisual />;
  if (mode === 'national') return <NationalFlagVisual />;
  return <FallingParticleOverlay mode={mode} />;
};
