import { useId } from 'react';
import type { Product } from './data';
import './garment-model.css';

export type GarmentView = 'front' | 'back' | 'left' | 'right';
type Placement = 'none' | 'front' | 'back' | 'both' | 'sides' | 'all';

type GarmentModelProps = {
  color: string;
  fit: Product['fit'];
  neck: Product['neck'];
  productId?: string;
  view: GarmentView;
  placement: Placement;
  frontText: string;
  backText: string;
  artwork: string | null;
};

type PrintBox = { x: number; y: number; width: number; height: number };

function PrintZone({ box, text }: { box: PrintBox; text: string }) {
  return (
    <g className="garment-print-zone">
      {text.trim() ? (
        <text x={box.x + box.width / 2} y={box.y + box.height / 2} textAnchor="middle" dominantBaseline="middle" fill="#252a35" fontFamily="Arial, sans-serif" fontSize={text.length > 16 ? 16 : 22} fontWeight="600">
          {text.slice(0, 24)}
        </text>
      ) : null}
    </g>
  );
}

const regularFront =
  'M210 76 Q191 70 173 79 Q146 85 123 104 L43 192 Q34 201 40 211 L83 252 Q92 260 101 250 L128 218 L125 462 Q124 482 143 486 L357 486 Q376 482 375 462 L372 218 L399 250 Q408 260 417 252 L460 211 Q466 201 457 192 L377 104 Q354 85 327 79 Q309 70 290 76 Q250 111 210 76 Z';
const oversizedFront =
  'M207 69 Q187 63 166 73 Q134 82 105 105 L18 197 Q10 207 18 217 L72 267 Q82 276 92 265 L117 236 L108 466 Q107 488 130 493 L370 493 Q393 488 392 466 L383 236 L408 265 Q418 276 428 267 L482 217 Q490 207 482 197 L395 105 Q366 82 334 73 Q313 63 293 69 Q250 107 207 69 Z';
const regularBack =
  'M210 76 Q191 70 173 79 Q146 85 123 104 L43 192 Q34 201 40 211 L83 252 Q92 260 101 250 L128 218 L138 248 L134 487 Q133 509 153 513 L347 513 Q367 509 366 487 L362 248 L372 218 L399 250 Q408 260 417 252 L460 211 Q466 201 457 192 L377 104 Q354 85 327 79 Q309 70 290 76 Q250 104 210 76 Z';
const oversizedBack =
  'M207 69 Q187 63 166 73 Q134 82 105 105 L18 197 Q10 207 18 217 L72 267 Q82 276 92 265 L117 236 L127 260 L122 490 Q121 515 143 520 L357 520 Q379 515 378 490 L373 260 L383 236 L408 265 Q418 276 428 267 L482 217 Q490 207 482 197 L395 105 Q366 82 334 73 Q313 63 293 69 Q250 99 207 69 Z';
const sideTorso =
  'M214 82 Q236 76 260 86 Q282 94 292 112 Q309 137 306 178 L300 456 Q299 482 278 490 L214 490 Q193 484 194 458 L198 252 Q193 212 196 166 Q198 122 214 82 Z';
const sideSleeve =
  'M215 96 Q190 104 166 122 Q146 137 126 158 L82 210 Q72 222 82 234 L108 252 Q120 258 132 246 L168 202 Q184 184 198 166 L224 126 Z';

export function garmentMaskSource(fit: Product['fit'], neck: Product['neck'], view: GarmentView, productId?: string) {
  if (neck === 'Hoodie' && productId?.startsWith('hoodie-zip-')) return `/product-images/hoodie-zip-${view}.png`;
  if (neck === 'Hoodie') return `/product-images/hoodie-tee-${view}.png?v=4`;
  if (neck === 'Polo collar') return `/product-images/polo-tee-${view}.png`;
  if (fit === 'Oversized' && neck === 'Round neck') return `/product-images/oversized-tee-${view}.png`;
  if (fit === 'Regular fit' && neck === 'Round neck') return `/product-images/regular-tee-${view}.png`;

  const isSide = view === 'left' || view === 'right';
  const isBack = view === 'back';
  const paths = isSide
    ? `<path d="${sideTorso}"/><path d="${sideSleeve}"/>`
    : `<path d="${fit === 'Oversized' ? isBack ? oversizedBack : oversizedFront : isBack ? regularBack : regularFront}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="540" viewBox="0 0 500 540" fill="white">${paths}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function NeckDetails({ neck, back, color }: { neck: Product['neck']; back: boolean; color: string }) {
  if (back) {
    return (
      <g>
        <path d="M207 77 Q250 107 293 77" fill="none" stroke="color-mix(in srgb, currentColor 65%, #313742)" strokeWidth="8" opacity=".44" />
        <path d="M210 77 Q250 103 290 77" fill="none" stroke={color} strokeWidth="3" />
        <path d="M211 84 Q250 108 289 84" fill="none" stroke="white" strokeWidth="1.5" opacity=".5" />
      </g>
    );
  }

  if (neck === 'Polo collar') {
    return (
      <g>
        <path d="M214 77 Q250 108 286 77 L271 113 Q250 130 229 113 Z" fill="#292d35" opacity=".88" />
        <path d="M207 75 L244 99 L250 119 L228 137 L200 88 Z" fill={`color-mix(in srgb, ${color} 66%, white)`} stroke="#59606a" strokeOpacity=".48" strokeWidth="2" />
        <path d="M293 75 L256 99 L250 119 L272 137 L300 88 Z" fill={`color-mix(in srgb, ${color} 66%, white)`} stroke="#59606a" strokeOpacity=".48" strokeWidth="2" />
        <path d="M244 100 L250 119 L256 100" fill="none" stroke="#5d636e" strokeOpacity=".46" strokeWidth="1.5" />
        <path d="M239 115 Q250 119 261 115 L260 179 L240 179 Z" fill={`color-mix(in srgb, ${color} 82%, #252a34)`} stroke="#5d636e" strokeOpacity=".34" strokeWidth="1.5" />
        <path d="M250 120 L250 178" fill="none" stroke="white" strokeOpacity=".62" strokeWidth="1.5" />
        <circle cx="250" cy="137" r="2.3" fill="#4b5059" />
        <circle cx="250" cy="153" r="2.3" fill="#4b5059" />
        <circle cx="250" cy="169" r="2.3" fill="#4b5059" />
      </g>
    );
  }

  if (neck === 'V neck') {
    return (
      <g>
        <path d="M208 77 L250 132 L292 77" fill="none" stroke={`color-mix(in srgb, ${color} 54%, #252a34)`} strokeWidth="8" strokeLinejoin="round" opacity=".62" />
        <path d="M210 77 L250 127 L290 77" fill="none" stroke="white" strokeWidth="2" strokeLinejoin="round" opacity=".52" />
      </g>
    );
  }

  return (
    <g>
      <path d="M207 76 Q250 119 293 76" fill="none" stroke={`color-mix(in srgb, ${color} 55%, #252a34)`} strokeWidth="9" opacity=".64" />
      <path d="M210 76 Q250 115 290 76" fill="none" stroke={`color-mix(in srgb, ${color} 65%, white)`} strokeWidth="3" />
      <path d="M215 78 Q250 109 285 78" fill="none" stroke="white" strokeWidth="1.5" opacity=".6" />
    </g>
  );
}

function SideNeckDetails({ neck, color }: { neck: Product['neck']; color: string }) {
  if (neck === 'Polo collar') {
    return (
      <g>
        <path d="M221 72 Q248 89 276 72 L286 86 Q258 107 218 91 Z" fill="#292d35" opacity=".88" />
        <path d="M214 78 Q235 89 255 94 L239 108 Q222 101 210 89 Z" fill={`color-mix(in srgb, ${color} 68%, white)`} stroke="#59606a" strokeOpacity=".48" strokeWidth="2" />
        <path d="M276 75 L256 93 L252 108 L273 99 L287 84 Z" fill={`color-mix(in srgb, ${color} 66%, white)`} stroke="#59606a" strokeOpacity=".42" strokeWidth="2" />
        <path d="M246 94 L255 111" stroke="#555c66" strokeOpacity=".62" strokeWidth="2" />
        <path d="M238 98 L249 115" stroke="white" strokeOpacity=".6" strokeWidth="2" />
      </g>
    );
  }

  if (neck === 'V neck') {
    return (
      <g fill="none" strokeLinecap="round">
        <path d="M221 76 Q238 96 257 103" stroke={`color-mix(in srgb, ${color} 54%, #252a34)`} strokeWidth="8" opacity=".62" />
        <path d="M222 75 Q239 94 256 100" stroke="white" strokeWidth="2" opacity=".5" />
      </g>
    );
  }

  return (
    <g fill="none" strokeLinecap="round">
      <path d="M220 75 Q240 98 261 101" stroke={`color-mix(in srgb, ${color} 55%, #252a34)`} strokeWidth="8" opacity=".58" />
      <path d="M222 75 Q241 95 259 98" stroke="white" strokeWidth="2" opacity=".52" />
    </g>
  );
}

export function GarmentModel({
  color,
  fit,
  neck,
  productId,
  view,
  placement,
  frontText,
  backText,
  artwork,
}: GarmentModelProps) {
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const fabricGradientId = `${instanceId}-garment-fabric`;
  const sleeveGradientId = `${instanceId}-garment-sleeve`;
  const foldGradientId = `${instanceId}-garment-fold`;
  const shadowFilterId = `${instanceId}-garment-shadow`;
  const rasterMaskId = `${instanceId}-garment-raster-mask`;
  const artworkClipId = `${instanceId}-garment-artwork-clip`;
  const back = view === 'back';
  const side = view === 'left' || view === 'right';
  const zipperHoodie = neck === 'Hoodie' && productId?.startsWith('hoodie-zip-');
  const shape = side
    ? sideTorso
    : back
      ? fit === 'Oversized' ? oversizedBack : regularBack
      : fit === 'Oversized' ? oversizedFront : regularFront;
  const printVisible = back
    ? placement === 'back' || placement === 'both' || placement === 'all'
    : side
      ? placement === 'sides' || placement === 'all'
      : placement === 'front' || placement === 'both' || placement === 'all';
  const printText = back ? backText : frontText;
  const printBox = back
    ? { x: 158, y: 145, width: 184, height: 260 }
    : { x: 160, y: 190, width: 180, height: 215 };
  const sidePrintBox = { x: 96, y: 178, width: 92, height: 58 };
  const hasFourViewRaster = fit === 'Regular fit' && neck === 'Round neck';
  const hasPoloViewRaster = neck === 'Polo collar';
  const hasOversizedViewRaster = fit === 'Oversized' && neck === 'Round neck';
  const hasHoodieViewRaster = neck === 'Hoodie' && !zipperHoodie;
  const hasPhotoViewRaster = hasFourViewRaster || hasPoloViewRaster || hasOversizedViewRaster || hasHoodieViewRaster || zipperHoodie;
  const flipSide = view === 'right' && !hasPhotoViewRaster
    ? 'translate(500 0) scale(-1 1)'
    : undefined;
  const rasterRender = zipperHoodie
    ? `/product-images/hoodie-zip-${view}.png`
    : hasFourViewRaster
    ? `/product-images/regular-tee-${view}.png`
    : hasPoloViewRaster
      ? `/product-images/polo-tee-${view}.png`
      : hasOversizedViewRaster
        ? `/product-images/oversized-tee-${view}.png`
        : hasHoodieViewRaster
          ? `/product-images/hoodie-tee-${view}.png?v=4`
      : view === 'front' && neck === 'Round neck'
        ? '/product-images/oversized-front-template.png'
        : null;

  return (
    <svg
      className={`garment-model-svg garment-model-${view}`}
      viewBox="0 0 500 540"
      role="img"
      aria-label={`${fit} ${neck === 'Hoodie' ? `${zipperHoodie ? 'zip ' : ''}hoodie` : `${neck} T-shirt`}, ${view} view`}
    >
      <defs>
        <linearGradient id={fabricGradientId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={`color-mix(in srgb, ${color} 76%, #252a34)`} />
          <stop offset="12%" stopColor={`color-mix(in srgb, ${color} 78%, white)`} />
          <stop offset="34%" stopColor={color} />
          <stop offset="53%" stopColor={`color-mix(in srgb, ${color} 84%, white)`} />
          <stop offset="77%" stopColor={color} />
          <stop offset="100%" stopColor={`color-mix(in srgb, ${color} 70%, #252a34)`} />
        </linearGradient>
        <linearGradient id={sleeveGradientId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={`color-mix(in srgb, ${color} 74%, #252a34)`} />
          <stop offset="50%" stopColor={color} />
          <stop offset="100%" stopColor={`color-mix(in srgb, ${color} 74%, white)`} />
        </linearGradient>
        <linearGradient id={foldGradientId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="white" stopOpacity=".5" />
          <stop offset="42%" stopColor="white" stopOpacity=".04" />
          <stop offset="100%" stopColor="#1f2530" stopOpacity=".34" />
        </linearGradient>
        <filter id={shadowFilterId} x="-30%" y="-20%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
        {rasterRender && (
          <mask id={rasterMaskId} maskUnits="userSpaceOnUse" mask-type="alpha" x="0" y="0" width="500" height="540">
            <image href={rasterRender} x="0" y="0" width="500" height="540" preserveAspectRatio="xMidYMid meet" />
          </mask>
        )}
        {!rasterRender && (
          <clipPath id={artworkClipId} clipPathUnits="userSpaceOnUse">
            {side ? <><path d={sideTorso} /><path d={sideSleeve} /></> : <path d={shape} />}
          </clipPath>
        )}
      </defs>

      <ellipse cx="250" cy="500" rx="151" ry="15" fill="#62666d" opacity=".17" filter={`url(#${shadowFilterId})`} />
      <g transform={flipSide}>
        <g>
        {rasterRender ? (
          <>
            <rect x="0" y="0" width="500" height="540" fill={color} mask={`url(#${rasterMaskId})`} />
            <image
              className={`garment-raster-shading ${back ? 'garment-raster-back' : side ? 'garment-raster-side' : 'garment-raster-front'}`}
              href={rasterRender}
              x="0"
              y="0"
              width="500"
              height="540"
              preserveAspectRatio="xMidYMid meet"
            />
            <image className="garment-raster-highlight" href={rasterRender} x="0" y="0" width="500" height="540" preserveAspectRatio="xMidYMid meet" />
            {printVisible && artwork ? (
              <image className="garment-print-artwork" href={artwork} x="0" y="0" width="500" height="540" preserveAspectRatio="none" mask={`url(#${rasterMaskId})`} />
            ) : !side && (back || printVisible) ? <PrintZone box={printBox} text={printVisible ? printText : ''} /> : null}
          </>
        ) : (
          <>
        {side && (
          <>
            <path d={sideSleeve} fill={`url(#${sleeveGradientId})`} stroke="#555c66" strokeOpacity=".48" strokeWidth="2.2" strokeLinejoin="round" />
            <path d="M82 234 Q103 247 132 246" fill="none" stroke="#626873" strokeOpacity=".58" strokeWidth="3" />
            <path d="M84 241 Q104 254 128 252" fill="none" stroke="white" strokeOpacity=".52" strokeWidth="2" />
          </>
        )}
        <path
          d={shape}
          fill={`url(#${fabricGradientId})`}
          stroke="#555c66"
          strokeOpacity=".42"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {side ? (
          <>
            <g className="garment-side-details" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M205 205 Q214 280 206 350 Q203 414 210 458" stroke={`url(#${foldGradientId})`} strokeWidth="18" opacity=".62" />
              <path d="M292 150 Q286 254 294 338 L292 456" stroke="#505762" strokeOpacity=".28" strokeWidth="2" />
              <path d="M214 128 Q226 155 224 191" stroke="white" strokeOpacity=".32" strokeWidth="3" />
              <path d="M198 458 Q238 470 292 458" stroke="#626873" strokeOpacity=".56" strokeWidth="2.4" />
              <path d="M198 465 Q238 477 292 465" stroke="white" strokeOpacity=".53" strokeWidth="2" />
              <path d="M126 158 Q150 170 168 202" stroke="white" strokeOpacity=".46" strokeWidth="2" />
              <path d="M128 166 Q151 180 164 205" stroke="#4e5560" strokeOpacity=".48" strokeWidth="2" />
            </g>
            <path d="M210 82 Q218 108 230 126" fill="none" stroke="#59606b" strokeOpacity=".44" strokeWidth="3" />
            <SideNeckDetails neck={neck} color={color} />
          </>
        ) : (
          <>
            {back ? (
              <>
                <path d="M164 126 Q194 110 218 98 Q250 118 282 98 Q308 110 338 126 L357 472 Q250 495 143 472 Z" fill={`url(#${foldGradientId})`} opacity=".18" />
                <path d="M211 99 Q231 116 250 120 Q269 116 289 99" fill="none" stroke="#59606b" strokeOpacity=".34" strokeWidth="2" />
                <path d="M213 101 Q191 108 170 119 M287 101 Q309 108 330 119" fill="none" stroke="#59606b" strokeOpacity=".32" strokeWidth="2" />
                <path d="M250 121 Q244 211 250 299 Q254 384 250 489" fill="none" stroke="white" strokeOpacity=".25" strokeWidth="2" />
                <path d="M145 251 Q156 282 153 335 M355 251 Q344 282 347 335" fill="none" stroke="#59606b" strokeOpacity=".22" strokeWidth="2" />
                <path d="M128 208 L100 248 Q91 256 83 250 L41 210" fill="none" stroke="#616873" strokeOpacity=".48" strokeWidth="2" />
                <path d="M372 208 L400 248 Q409 256 417 250 L459 210" fill="none" stroke="white" strokeOpacity=".48" strokeWidth="2" />
                <path d="M138 248 L134 487 Q133 509 153 513 M362 248 L366 487 Q367 509 347 513" fill="none" stroke="#59606b" strokeOpacity=".34" strokeWidth="2" />
                <path d="M136 493 Q250 507 364 493" fill="none" stroke="#59606b" strokeOpacity=".62" strokeWidth="3" />
                <path d="M137 500 Q250 514 363 500" fill="none" stroke="white" strokeOpacity=".56" strokeWidth="2" />
                <path d="M43 201 L82 239 M457 201 L418 239" fill="none" stroke="white" strokeOpacity=".54" strokeWidth="2" />
                <NeckDetails neck={neck} back color={color} />
              </>
            ) : (
              <>
                <path d="M168 110 Q190 155 183 222 L176 446 Q164 458 153 459 L159 222 Z" fill={`url(#${foldGradientId})`} opacity=".42" />
                <path d="M178 104 Q200 141 199 194" fill="none" stroke="white" strokeOpacity=".28" strokeWidth="2" />
                <path d="M128 208 L100 248 Q91 256 83 250 L41 210" fill="none" stroke="#616873" strokeOpacity=".48" strokeWidth="2" />
                <path d="M372 208 L400 248 Q409 256 417 250 L459 210" fill="none" stroke="white" strokeOpacity=".48" strokeWidth="2" />
                <path d="M133 216 L133 449 Q133 465 148 467" fill="none" stroke="#59606b" strokeOpacity=".28" strokeWidth="2" />
                <path d="M367 216 L367 449 Q367 465 352 467" fill="none" stroke="#59606b" strokeOpacity=".24" strokeWidth="2" />
                <path d="M128 456 Q250 469 372 456" fill="none" stroke="#59606b" strokeOpacity=".58" strokeWidth="3" />
                <path d="M130 463 Q250 476 370 463" fill="none" stroke="white" strokeOpacity=".54" strokeWidth="2" />
                <path d="M43 201 L82 239 M457 201 L418 239" fill="none" stroke="white" strokeOpacity=".54" strokeWidth="2" />
                <NeckDetails neck={neck} back={back} color={color} />
              </>
            )}
            {printVisible && artwork ? (
              <image className="garment-print-artwork" href={artwork} x="0" y="0" width="500" height="540" preserveAspectRatio="none" clipPath={`url(#${artworkClipId})`} />
            ) : !side && (back || printVisible) ? <PrintZone box={printBox} text={printVisible ? printText : ''} /> : null}
          </>
        )}
          </>
        )}
        </g>
      </g>
    </svg>
  );
}