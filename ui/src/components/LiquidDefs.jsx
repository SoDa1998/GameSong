// SVG filters for the liquid glass theme. Chromium (and so WebView2) accepts an SVG filter inside
// backdrop-filter, which lets a panel bend what is behind it like a lens, not just blur it.
//
// The displacement map is neutral grey in the middle and ramps at the edges: red pushes the
// backdrop sideways near the left/right edges, green up/down near the top/bottom. Stretched to the
// panel (preserveAspectRatio none), it gives the rounded, magnifying rim of a glass slab.
const ramp = (id, horizontal, colour) => `<linearGradient id='${id}' ${horizontal ? '' : "x2='0' y2='1'"}>`
  + `<stop offset='0' stop-color='rgb(${colour(255)})'/><stop offset='.14' stop-color='rgb(${colour(128)})'/>`
  + `<stop offset='.86' stop-color='rgb(${colour(128)})'/><stop offset='1' stop-color='rgb(${colour(0)})'/></linearGradient>`;
const MAP = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'><defs>"
  + ramp('x', true, (v) => `${v},0,0`) + ramp('y', false, (v) => `0,${v},0`)
  + "</defs><rect width='100' height='100' fill='url(#x)'/><rect width='100' height='100' fill='url(#y)' style='mix-blend-mode:screen'/></svg>",
);

export default function LiquidDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <defs>
        {[['lg-lens', 36], ['lg-lens-soft', 18]].map(([id, scale]) => (
          <filter key={id} id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB" primitiveUnits="objectBoundingBox">
            <feImage href={MAP} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={scale / 400} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        ))}
      </defs>
    </svg>
  );
}
