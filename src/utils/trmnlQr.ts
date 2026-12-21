/**
 * Pure TypeScript ISO 18004 Byte-mode QR code generator (Versions 1-10, ECC Level M).
 * Zero external dependencies; mirrored bit-for-bit by public/api/trmnl_qr.php.
 */

interface QrVersionSpec {
  v: number;
  size: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  align: number[];
}

const QR_VERSIONS_M: QrVersionSpec[] = [
  { v: 1, size: 21, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { v: 2, size: 25, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { v: 3, size: 29, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { v: 4, size: 33, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { v: 5, size: 37, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { v: 6, size: 41, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  { v: 7, size: 45, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  { v: 8, size: 49, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
  { v: 9, size: 53, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 26, 46] },
  { v: 10, size: 57, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Array<number>(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.shift();
    res.push(0);
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function formatBits(mask: number): number {
  // EC Level M = 00
  const data = mask & 7;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
  }
  return (version << 12) | rem;
}

function drawFinder(grid: (boolean | null)[][], locked: boolean[][], r0: number, c0: number): void {
  const size = grid.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const dark =
        dr >= 0 &&
        dr <= 6 &&
        dc >= 0 &&
        dc <= 6 &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      grid[r][c] = dark;
      locked[r][c] = true;
    }
  }
}

function drawAlign(grid: (boolean | null)[][], locked: boolean[][], cr: number, cc: number): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      grid[cr + dr][cc + dc] = dark;
      locked[cr + dr][cc + dc] = true;
    }
  }
}

function maskMatches(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function scoreMatrix(m: boolean[][]): number {
  const n = m.length;
  let penalty = 0;

  // Rule 1: 5+ same-color runs horizontally and vertically
  for (let r = 0; r < n; r++) {
    let runColor = m[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = m[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const b = m[r][c];
      if (b === m[r][c + 1] && b === m[r + 1][c] && b === m[r + 1][c + 1]) penalty += 3;
    }
  }

  // Rule 4: dark ratio deviation from 50%
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) dark++;
    }
  }
  const pct = (dark * 100) / (n * n);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return penalty;
}

/** Generate an ISO 18004 QR boolean matrix (`true` = black module), or `null` if empty / too long (>213 UTF-8 bytes). */
export function generateQrMatrix(text: string): boolean[][] | null {
  if (!text) return null;
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0 || bytes.length > 213) return null;

  let spec: QrVersionSpec | null = null;
  for (const s of QR_VERSIONS_M) {
    const capBytes = s.g1Blocks * s.g1Data + s.g2Blocks * s.g2Data;
    const overhead = s.v >= 10 ? 3 : 2;
    if (bytes.length <= capBytes - overhead) {
      spec = s;
      break;
    }
  }
  if (!spec) return null;

  const totalDataCw = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.v >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataCw * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let b = 0; b < 8; b++) cw = (cw << 1) | bits[i + b];
    dataCw.push(cw);
  }
  let padIdx = 0;
  while (dataCw.length < totalDataCw) {
    dataCw.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }

  // Split into RS blocks & interleave
  const blocks: number[][] = [];
  const ecs: number[][] = [];
  let offset = 0;
  for (let b = 0; b < spec.g1Blocks; b++) {
    const blk = dataCw.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    blocks.push(blk);
    ecs.push(rsComputeEc(blk, spec.ecPerBlock));
  }
  for (let b = 0; b < spec.g2Blocks; b++) {
    const blk = dataCw.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    blocks.push(blk);
    ecs.push(rsComputeEc(blk, spec.ecPerBlock));
  }

  const finalCw: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data || 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.length) finalCw.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecs) finalCw.push(ec[i]);
  }

  const finalBits: boolean[] = [];
  for (const cw of finalCw) {
    for (let i = 7; i >= 0; i--) finalBits.push(((cw >> i) & 1) === 1);
  }

  const n = spec.size;
  const grid: (boolean | null)[][] = Array.from({ length: n }, () => new Array<boolean | null>(n).fill(null));
  const locked: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  drawFinder(grid, locked, 0, 0);
  drawFinder(grid, locked, 0, n - 7);
  drawFinder(grid, locked, n - 7, 0);

  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0;
    grid[6][i] = dark;
    locked[6][i] = true;
    grid[i][6] = dark;
    locked[i][6] = true;
  }

  // Dark module
  grid[4 * spec.v + 9][8] = true;
  locked[4 * spec.v + 9][8] = true;

  // Alignment patterns
  const aLen = spec.align.length;
  for (let ri = 0; ri < aLen; ri++) {
    for (let ci = 0; ci < aLen; ci++) {
      if ((ri === 0 && ci === 0) || (ri === 0 && ci === aLen - 1) || (ri === aLen - 1 && ci === 0)) continue;
      drawAlign(grid, locked, spec.align[ri], spec.align[ci]);
    }
  }

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      locked[8][i] = true;
      locked[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    locked[8][n - 1 - i] = true;
    if (i < 7) locked[n - 1 - i][8] = true;
  }

  // Version info for >= 7
  if (spec.v >= 7) {
    const vb = versionBits(spec.v);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = n - 11 + (i % 3);
      grid[r][c] = bit;
      locked[r][c] = true;
      grid[c][r] = bit;
      locked[c][r] = true;
    }
  }

  // Place data bits in zig-zag columns
  let bitIdx = 0;
  let upward = true;
  for (let col = n - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (locked[r][c]) continue;
        grid[r][c] = bitIdx < finalBits.length ? finalBits[bitIdx] : false;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  // Try all 8 masks & pick lowest penalty
  let bestMatrix: boolean[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask++) {
    const cand: boolean[][] = Array.from({ length: n }, (_, r) =>
      Array.from({ length: n }, (_, c) => {
        const v = Boolean(grid[r][c]);
        return locked[r][c] ? v : maskMatches(mask, r, c) ? !v : v;
      })
    );

    const fb = formatBits(mask);
    for (let i = 0; i <= 5; i++) {
      const b = ((fb >> i) & 1) === 1;
      cand[8][i] = b;
      cand[n - 1 - i][8] = b;
    }
    cand[8][7] = ((fb >> 6) & 1) === 1;
    cand[n - 7][8] = ((fb >> 6) & 1) === 1;
    cand[8][8] = ((fb >> 7) & 1) === 1;
    cand[8][n - 8] = ((fb >> 7) & 1) === 1;
    cand[7][8] = ((fb >> 8) & 1) === 1;
    cand[8][n - 7] = ((fb >> 8) & 1) === 1;
    for (let i = 9; i <= 14; i++) {
      const b = ((fb >> i) & 1) === 1;
      cand[14 - i][8] = b;
      cand[8][n - 15 + i] = b;
    }

    const s = scoreMatrix(cand);
    if (s < bestScore) {
      bestScore = s;
      bestMatrix = cand;
    }
  }

  return bestMatrix;
}

function escapeWifiField(val: string): string {
  return val.replace(/([\\;,:"])/g, "\\$1");
}

export function buildQrPayload(settings: {
  qrMode?: string;
  url?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  wifiSecurity?: string;
  text?: string;
}): string {
  const mode = settings.qrMode === "wifi" || settings.qrMode === "text" ? settings.qrMode : "url";
  if (mode === "wifi") {
    const ssid = (settings.wifiSsid ?? "").trim();
    if (!ssid) return "";
    const sec =
      settings.wifiSecurity === "WEP" || settings.wifiSecurity === "nopass" ? settings.wifiSecurity : "WPA";
    const pass = sec === "nopass" ? "" : settings.wifiPassword ?? "";
    return `WIFI:T:${sec};S:${escapeWifiField(ssid)};P:${escapeWifiField(pass)};;`;
  }
  if (mode === "text") return (settings.text ?? "").trim();
  return (settings.url ?? "").trim();
}
