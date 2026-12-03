export function GiantSwingBackdrop({ isDark }: { isDark: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none fixed inset-0 z-0 flex items-center justify-center overflow-hidden"
    >
      <svg
        viewBox="0 0 1440 820"
        preserveAspectRatio="xMidYMid slice"
        className="w-full h-full max-w-[1680px]"
        role="presentation"
      >
        <defs>
          <radialGradient id="bmaPastelSun" cx="50%" cy="46%" r="34%">
            <stop offset="0%" stopColor={isDark ? '#34D399' : '#FFFBEB'} stopOpacity={isDark ? '0.18' : '0.88'} />
            <stop offset="55%" stopColor={isDark ? '#10B981' : '#FDE68A'} stopOpacity={isDark ? '0.07' : '0.26'} />
            <stop offset="100%" stopColor={isDark ? '#0D1F1C' : '#E4F6EE'} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="giantSwingRed" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#E87979' : '#E06D6D'} />
            <stop offset="100%" stopColor={isDark ? '#C85656' : '#D95F5F'} />
          </linearGradient>
          <linearGradient id="giantSwingRedShade" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={isDark ? '#B94A4A' : '#C94F4F'} />
            <stop offset="100%" stopColor={isDark ? '#E06D6D' : '#E57A7A'} />
          </linearGradient>
          <linearGradient id="pastelHillBack" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#173A32' : '#BCE8D5'} stopOpacity={isDark ? '0.75' : '0.85'} />
            <stop offset="100%" stopColor={isDark ? '#0F2722' : '#D9F3E7'} stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="pastelHillFront" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isDark ? '#1D473D' : '#A6DFC6'} stopOpacity={isDark ? '0.7' : '0.78'} />
            <stop offset="100%" stopColor={isDark ? '#102924' : '#CEEFE0'} stopOpacity="0.96" />
          </linearGradient>
        </defs>

        {/* Soft Pastel Sun Halo */}
        <circle cx="720" cy="340" r="280" fill="url(#bmaPastelSun)" />

        {/* Soft Pastel Clouds */}
        <g fill={isDark ? '#A7F3D0' : '#FFFFFF'} fillOpacity={isDark ? '0.09' : '0.72'}>
          <path d="M180 215h148c19 0 34-14 34-31 0-16-13-29-29-31-5-22-25-38-49-38-18 0-34 9-43 23-5-2-11-4-17-4-21 0-38 16-40 36-15 2-26 14-26 28 0 10 9 17 22 17z" />
          <path d="M1070 198h168c20 0 36-15 36-33 0-17-14-31-31-33-6-24-28-41-54-41-20 0-38 10-48 25-6-3-12-4-19-4-23 0-42 17-44 39-16 2-29 15-29 30 0 10 9 17 21 17z" />
          <path d="M360 328h104c13 0 23-10 23-21 0-11-9-20-20-21-4-15-17-26-34-26-12 0-24 6-30 16-4-2-8-3-12-3-15 0-27 11-28 25-10 1-18 9-18 19 0 6 6 11 15 11z" />
          <path d="M980 315h112c14 0 25-10 25-22 0-12-9-21-21-22-4-16-19-28-37-28-14 0-26 7-33 17-4-2-8-3-13-3-16 0-29 12-30 27-11 1-19 10-19 20 0 6 6 11 16 11z" />
        </g>

        {/* Distant BMA Architectural Silhouette (Wat Suthat Gable & Temple Roofs) */}
        <g fill={isDark ? '#1A4037' : '#B5E4D0'} fillOpacity={isDark ? '0.68' : '0.78'}>
          {/* Left temple roof tiers */}
          <path d="M260 555 L345 485 L430 555 Z" />
          <path d="M285 520 L345 468 L405 520 Z" />
          <rect x="305" y="555" width="80" height="55" rx="4" />
          {/* Right temple spire & roof */}
          <path d="M1010 560 L1095 492 L1180 560 Z" />
          <path d="M1038 524 L1095 474 L1152 524 Z" />
          <rect x="1055" y="560" width="80" height="55" rx="4" />
          {/* Subtle central skyline behind Giant Swing */}
          <path d="M470 590 Q590 540 720 558 Q850 540 970 590 L970 640 L470 640 Z" />
        </g>

        {/* Soft Rolling Mint Park Hills */}
        <path
          d="M0 615 Q260 555 540 595 T1080 585 Q1280 565 1440 605 L1440 820 L0 820 Z"
          fill="url(#pastelHillBack)"
        />
        <path
          d="M0 665 Q360 610 720 645 T1440 640 L1440 820 L0 820 Z"
          fill="url(#pastelHillFront)"
        />

        {/* Bangkok Giant Swing (เสาชิงช้า กทม.) — Centered Pastel Coral-Red Landmark */}
        <g transform="translate(720, 412)">
          {/* Raised White Stone Plinth / Base Platform */}
          <rect
            x="-178"
            y="188"
            width="356"
            height="18"
            rx="9"
            fill={isDark ? '#234C42' : '#FFFFFF'}
            fillOpacity={isDark ? '0.85' : '0.9'}
          />
          <rect
            x="-150"
            y="174"
            width="300"
            height="16"
            rx="6"
            fill={isDark ? '#2D5E52' : '#F0FDF4'}
            fillOpacity="0.92"
          />

          {/* Side Buttress Pillars (เสาตะเกียบซ้าย-ขวา) */}
          <path
            d="M-128 176 L-106 -52 L-92 -52 L-108 176 Z"
            fill="url(#giantSwingRedShade)"
            opacity="0.9"
          />
          <path
            d="M128 176 L106 -52 L92 -52 L108 176 Z"
            fill="url(#giantSwingRedShade)"
            opacity="0.9"
          />
          {/* Small decorative caps on side buttresses */}
          <ellipse cx="-99" cy="-54" rx="10" ry="5" fill={isDark ? '#F39A9A' : '#E87E7E'} />
          <ellipse cx="99" cy="-54" rx="10" ry="5" fill={isDark ? '#F39A9A' : '#E87E7E'} />

          {/* Main Left & Right Teak Pillars (เสาหลักคู่ เสาชิงช้า) */}
          <path
            d="M-98 176 L-64 -202 L-40 -202 L-66 176 Z"
            fill="url(#giantSwingRed)"
          />
          <path
            d="M98 176 L64 -202 L40 -202 L66 176 Z"
            fill="url(#giantSwingRed)"
          />

          {/* Subtle Highlight Edges on Main Pillars */}
          <path
            d="M-90 172 L-59 -198 L-52 -198 L-80 172 Z"
            fill="#FFFFFF"
            fillOpacity={isDark ? '0.12' : '0.22'}
          />
          <path
            d="M60 -198 L53 -198 L81 172 L88 172 Z"
            fill="#FFFFFF"
            fillOpacity={isDark ? '0.09' : '0.18'}
          />

          {/* Lower Carved Crossbeam (คานล่าง) */}
          <rect x="-80" y="-154" width="160" height="16" rx="5" fill="url(#giantSwingRed)" />
          {/* Decorative lattice bars between upper & lower crossbeams */}
          <g fill={isDark ? '#F3A6A6' : '#F4B4B4'} fillOpacity="0.65">
            <rect x="-46" y="-194" width="6" height="40" rx="2" />
            <rect x="-24" y="-194" width="6" height="40" rx="2" />
            <rect x="-3" y="-194" width="6" height="40" rx="2" />
            <rect x="18" y="-194" width="6" height="40" rx="2" />
            <rect x="40" y="-194" width="6" height="40" rx="2" />
          </g>

          {/* Upper Carved Crossbeam & Ornate Pediment (กระจังและคานบน) */}
          <rect x="-88" y="-204" width="176" height="18" rx="6" fill="url(#giantSwingRed)" />
          {/* Ornate Thai Kra-chang Crest along top beam */}
          <path
            d="M-84 -204 L-72 -224 L-58 -204 L-44 -228 L-28 -204 L-12 -234 L0 -244 L12 -234 L28 -204 L44 -228 L58 -204 L72 -224 L84 -204 Z"
            fill="url(#giantSwingRed)"
          />
          {/* Subtle gold accent dot at apex */}
          <circle cx="0" cy="-222" r="5" fill={isDark ? '#FCD34D' : '#FDE68A'} fillOpacity="0.85" />

          {/* Cross-braces connecting side buttresses to main pillars */}
          <rect x="-112" y="18" width="38" height="10" rx="4" fill="url(#giantSwingRedShade)" />
          <rect x="74" y="18" width="38" height="10" rx="4" fill="url(#giantSwingRedShade)" />
          <rect x="-120" y="96" width="42" height="11" rx="4" fill="url(#giantSwingRedShade)" />
          <rect x="78" y="96" width="42" height="11" rx="4" fill="url(#giantSwingRedShade)" />

          {/* Stone base collars around pillar feet */}
          <rect x="-132" y="160" width="76" height="16" rx="4" fill={isDark ? '#356B5E' : '#F8FAFC'} />
          <rect x="56" y="160" width="76" height="16" rx="4" fill={isDark ? '#356B5E' : '#F8FAFC'} />
        </g>
      </svg>
    </div>
  );
}
