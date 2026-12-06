import qrcode from 'qrcode-generator';

// The QR code of a shop page's address, drawn in the browser (no image request and no third
// party: the address never leaves the page). Dark modules sit on a white plate in both themes,
// because scanners need dark on light.

/** Quiet zone around the symbol, in modules (the QR standard asks for four). */
const QUIET = 4;

/** The dark modules of a text as rows of booleans; null when it cannot be encoded. */
export function qrRows(text: string): boolean[][] | null {
  try {
    const code = qrcode(0, 'M');
    // The library reads one byte per character, so hand it the UTF-8 bytes.
    code.addData(String.fromCharCode(...new TextEncoder().encode(text)), 'Byte');
    code.make();
    const size = code.getModuleCount();
    return Array.from({ length: size }, (_, r) =>
      Array.from({ length: size }, (_, c) => code.isDark(r, c)),
    );
  } catch {
    return null;
  }
}

/** The SVG path of the dark modules, with the quiet zone as an offset, and the viewBox size. */
export function qrPath(rows: boolean[][]): { readonly path: string; readonly size: number } {
  const path = rows
    .flatMap((row, r) =>
      row.flatMap((dark, c) => (dark ? [`M${c + QUIET} ${r + QUIET}h1v1h-1z`] : [])),
    )
    .join('');
  return { path, size: rows.length + QUIET * 2 };
}

/** The QR code as an SVG, `pixels` wide. */
export function ShareQr({
  text,
  label,
  pixels = 168,
}: {
  readonly text: string;
  readonly label: string;
  readonly pixels?: number;
}) {
  const rows = text === '' ? null : qrRows(text);
  if (rows === null) return null;
  const { path, size } = qrPath(rows);
  return (
    <svg
      className="shop-qr"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      width={pixels}
      height={pixels}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** A print-size PNG of the QR code (about 1,024 px wide), or null where a canvas is unavailable. */
export function qrPng(text: string): Promise<Blob | null> {
  const rows = qrRows(text);
  if (rows === null) return Promise.resolve(null);
  const modules = rows.length + QUIET * 2;
  const scale = Math.max(1, Math.floor(1024 / modules));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = modules * scale;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return Promise.resolve(null);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  rows.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) ctx.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale);
    }),
  );
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
