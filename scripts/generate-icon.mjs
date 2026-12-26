import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });

// Minimal pure-Node PNG encoder (RGBA)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectSdf(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function blendPixel(buf, idx, r, g, b, a) {
  if (a <= 0) return;
  const dstA = buf[idx + 3] / 255;
  const outA = a + dstA * (1 - a);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * a + buf[idx] * dstA * (1 - a)) / outA);
  buf[idx + 1] = Math.round((g * a + buf[idx + 1] * dstA * (1 - a)) / outA);
  buf[idx + 2] = Math.round((b * a + buf[idx + 2] * dstA * (1 - a)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

// Render calm geometric TwinPilot logo: dark slate rounded square with crisp two-way arrows
function renderIconPng(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size;
  const pad = s * 0.06;
  const half = (s - pad * 2) / 2;
  const radius = s * 0.22;
  const borderW = Math.max(1, s * 0.035);
  const stroke = Math.max(1.5, s * 0.078);
  const aa = Math.max(0.8, s * 0.015);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const idx = (y * s + x) * 4;

      const dTile = roundedRectSdf(px, py, s / 2, s / 2, half, half, radius);
      const tileAlpha = Math.max(0, Math.min(1, 0.5 - dTile / aa));
      if (tileAlpha > 0) {
        // Quiet #14181D tile with slight subtle vertical depth
        const t = y / s;
        const baseR = Math.round(23 - t * 6);
        const baseG = Math.round(27 - t * 6);
        const baseB = Math.round(33 - t * 6);
        blendPixel(buf, idx, baseR, baseG, baseB, tileAlpha);

        // Crisp hairline border #2E3744
        const borderAlpha =
          Math.max(0, Math.min(1, 1 - Math.abs(dTile + borderW * 0.5) / (borderW * 0.65))) * tileAlpha;
        blendPixel(buf, idx, 46, 55, 68, borderAlpha * 0.95);
      }

      // Upper arrow (left -> right) in TwinPilot accent blue #3B82F6
      const dTopShaft = distToSegment(px, py, s * 0.25, s * 0.37, s * 0.72, s * 0.37);
      const dTopHead1 = distToSegment(px, py, s * 0.73, s * 0.37, s * 0.57, s * 0.22);
      const dTopHead2 = distToSegment(px, py, s * 0.73, s * 0.37, s * 0.57, s * 0.51);
      const dTop = Math.min(dTopShaft, dTopHead1, dTopHead2) - stroke * 0.5;
      const topAlpha = Math.max(0, Math.min(1, 0.5 - dTop / aa));
      if (topAlpha > 0) blendPixel(buf, idx, 59, 130, 246, topAlpha);

      // Lower arrow (right -> left) in crisp neutral off-white #E6E9EE
      const dBotShaft = distToSegment(px, py, s * 0.75, s * 0.64, s * 0.28, s * 0.64);
      const dBotHead1 = distToSegment(px, py, s * 0.27, s * 0.64, s * 0.43, s * 0.49);
      const dBotHead2 = distToSegment(px, py, s * 0.27, s * 0.64, s * 0.43, s * 0.78);
      const dBot = Math.min(dBotShaft, dBotHead1, dBotHead2) - stroke * 0.5;
      const botAlpha = Math.max(0, Math.min(1, 0.5 - dBot / aa));
      if (botAlpha > 0) blendPixel(buf, idx, 230, 233, 238, botAlpha);
    }
  }
  return encodePng(s, s, buf);
}

// Pack PNGs into multi-resolution Windows ICO (PNG-in-ICO format)
function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const e of entries) {
    const d = Buffer.alloc(16);
    d[0] = e.size >= 256 ? 0 : e.size;
    d[1] = e.size >= 256 ? 0 : e.size;
    d[2] = 0;
    d[3] = 0;
    d.writeUInt16LE(1, 4); // planes
    d.writeUInt16LE(32, 6); // bpp
    d.writeUInt32LE(e.png.length, 8);
    d.writeUInt32LE(offset, 12);
    dirEntries.push(d);
    offset += e.png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const entries = sizes.map((size) => ({ size, png: renderIconPng(size) }));

fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeIco(entries));
fs.writeFileSync(path.join(outDir, 'icon.png'), entries.find((e) => e.size === 256).png);
fs.writeFileSync(path.join(outDir, 'tray.png'), entries.find((e) => e.size === 32).png);
console.log('Generated build/icon.ico, build/icon.png (256px), build/tray.png (32px)');
