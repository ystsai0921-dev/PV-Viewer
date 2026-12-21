import React from 'react';

interface FirecrackerOverlayProps {
  enabled: boolean;
}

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

export const FirecrackerOverlay: React.FC<FirecrackerOverlayProps> = ({ enabled }) => {
  if (!enabled) return null;

  return (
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

        {/* Hanging cord */}
        <line x1="37" y1="0" x2="37" y2="14" stroke="#D4AF37" strokeWidth="2.2" />

        {/* Auspicious diamond header */}
        <g transform="translate(37, 26)">
          <rect
            x="-12"
            y="-12"
            width="24"
            height="24"
            rx="3"
            transform="rotate(45)"
            fill="#D32F2F"
            stroke="url(#cnyGold)"
            strokeWidth="2"
          />
          <text
            x="0"
            y="4.5"
            textAnchor="middle"
            fill="#F8F3E6"
            fontSize="12"
            fontWeight="bold"
          >
            春
          </text>
        </g>

        {/* Central braided fuse */}
        <line x1="37" y1="42" x2="37" y2="146" stroke="#D4AF37" strokeWidth="2" strokeDasharray="3 2" />

        {/* Alternating firecracker tubes */}
        {CRACKER_ROWS.map((row) => {
          const y = 48 + row * 15;
          const isBottom = row === CRACKER_ROWS.length - 1;
          return (
            <g key={row} className={isBottom ? 'cny-cracker-pop' : undefined}>
              {/* Left tube */}
              <g transform={`translate(16, ${y}) rotate(-22)`}>
                <rect x="0" y="0" width="18" height="7" rx="2" fill="url(#cnyRed)" stroke="#7F1010" strokeWidth="0.6" />
                <rect x="0" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
                <rect x="14.5" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
              </g>
              {/* Right tube */}
              <g transform={`translate(40, ${y - 6}) rotate(22)`}>
                <rect x="0" y="0" width="18" height="7" rx="2" fill="url(#cnyRed)" stroke="#7F1010" strokeWidth="0.6" />
                <rect x="0" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
                <rect x="14.5" y="0" width="3.5" height="7" rx="1" fill="url(#cnyGold)" />
              </g>
            </g>
          );
        })}

        {/* Bottom fuse & glowing ember */}
        <path d="M37 146 Q34 154 38 160" stroke="#1C1C1C" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        <circle cx="38" cy="161" r="11" fill="url(#cnyEmberGlow)" className="cny-ember-pulse" />
        <circle cx="38" cy="161" r="2.8" fill="#FFFDE7" />
      </svg>

      {/* Bursting spark particles around the burning fuse */}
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
};
