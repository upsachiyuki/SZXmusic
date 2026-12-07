export function RefractionFilterDefs() {
  return (
    <svg aria-hidden="true" style={{ position: "fixed", width: 0, height: 0, pointerEvents: "none", opacity: 0 }}>
      <defs>
        <filter id="szx-grain" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves={2} stitchTiles="stitch" result="n" />
          <feColorMatrix type="saturate" values="0" in="n" result="g" />
          <feComponentTransfer in="g"><feFuncA type="linear" slope="0.03" /></feComponentTransfer>
        </filter>
      </defs>
    </svg>
  );
}
