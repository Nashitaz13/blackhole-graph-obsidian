export function backdropUrl(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">
  <defs>
    <radialGradient id="spaceBg" cx="68%" cy="60%" r="85%">
      <stop offset="0%" stop-color="#101D30" stop-opacity="0.95"/>
      <stop offset="42%" stop-color="#080E1A" stop-opacity="0.98"/>
      <stop offset="100%" stop-color="#05070D" stop-opacity="1"/>
    </radialGradient>
    <radialGradient id="lensingGlow" cx="50%" cy="50%" r="50%">
      <stop offset="32%" stop-color="#000000" stop-opacity="1"/>
      <stop offset="44%" stop-color="#E8EEF5" stop-opacity="0.92"/>
      <stop offset="52%" stop-color="#E8B978" stop-opacity="0.72"/>
      <stop offset="68%" stop-color="#E8B978" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#05070D" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="diskGrad" x1="0%" y1="50%" x2="100%" y2="50%">
      <stop offset="0%" stop-color="#E8B978" stop-opacity="0"/>
      <stop offset="22%" stop-color="#E8B978" stop-opacity="0.55"/>
      <stop offset="48%" stop-color="#E8EEF5" stop-opacity="0.95"/>
      <stop offset="76%" stop-color="#E8B978" stop-opacity="0.50"/>
      <stop offset="100%" stop-color="#E8B978" stop-opacity="0"/>
    </linearGradient>
    <filter id="softBlur" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="14"/>
    </filter>
    <filter id="fineBlur" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="4"/>
    </filter>
  </defs>
  <rect width="1920" height="1080" fill="url(#spaceBg)"/>
  <g opacity="0.22" filter="url(#softBlur)">
    <ellipse cx="520" cy="460" rx="460" ry="180" transform="rotate(-18 520 460)" fill="#101D30"/>
    <ellipse cx="960" cy="700" rx="520" ry="160" transform="rotate(11 960 700)" fill="#759DCC" opacity="0.28"/>
  </g>
  <g transform="translate(1290,620)">
    <circle r="330" fill="url(#lensingGlow)"/>
    <ellipse rx="215" ry="205" fill="none" stroke="#E8B978" stroke-width="26" opacity="0.28" filter="url(#softBlur)"/>
    <ellipse rx="194" ry="186" fill="none" stroke="#E8EEF5" stroke-width="6" opacity="0.58" filter="url(#fineBlur)"/>
    <g transform="rotate(-12)">
      <ellipse rx="520" ry="62" fill="none" stroke="url(#diskGrad)" stroke-width="34" opacity="0.48" filter="url(#softBlur)"/>
      <ellipse rx="460" ry="38" fill="none" stroke="url(#diskGrad)" stroke-width="14" opacity="0.82" filter="url(#fineBlur)"/>
      <ellipse rx="410" ry="22" fill="none" stroke="url(#diskGrad)" stroke-width="4" opacity="0.95"/>
    </g>
    <circle r="138" fill="#000000"/>
    <circle r="141" fill="none" stroke="#E8EEF5" stroke-width="1.6" opacity="0.82"/>
    <g transform="rotate(-12)">
      <path d="M -420,8 Q 0,32 420,-4" fill="none" stroke="url(#diskGrad)" stroke-width="14" opacity="0.92" filter="url(#fineBlur)"/>
      <path d="M -380,4 Q 0,24 380,-2" fill="none" stroke="#E8EEF5" stroke-width="3" opacity="0.88"/>
    </g>
  </g>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
