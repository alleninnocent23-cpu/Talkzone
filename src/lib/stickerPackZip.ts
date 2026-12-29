// Pure-TypeScript zero-dependency ZIP / WhatsApp .wastickers reader & writer.
// Supports exporting VibeChat sticker packs (including emoji stickers rendered
// to 512x512 PNGs) and importing WhatsApp .wastickers / .zip packs with strict
// security limits (size caps, path-traversal blocking, and extension allow-list).

import type { StickerSoundPreset } from './stickers';

export interface StickerPackManifestItem {
  file?: string;
  label: string;
  kind: 'emoji' | 'image' | 'video';
  emoji?: string;
  bg?: string;
  soundPreset?: StickerSoundPreset;
}

export interface StickerPackManifest {
  format: 'vibechat-sticker-pack-v1';
  packName: string;
  author: string;
  stickers: StickerPackManifestItem[];
}

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
}

export interface ParsedStickerFile {
  name: string;
  mime: string;
  blob: Blob;
  kind: 'image' | 'video';
}

export interface ParsedStickerPack {
  packName: string;
  author: string;
  manifest: StickerPackManifest | null;
  files: ParsedStickerFile[];
}

const MAX_ARCHIVE_BYTES = 45 * 1024 * 1024;
const MAX_ENTRIES_SCANNED = 100;
const MAX_STICKERS = 30;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;

const MIME_BY_EXT: Record<string, { mime: string; kind: 'image' | 'video' }> = {
  webp: { mime: 'image/webp', kind: 'image' },
  png: { mime: 'image/png', kind: 'image' },
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  gif: { mime: 'image/gif', kind: 'image' },
  mp4: { mime: 'video/mp4', kind: 'video' },
  webm: { mime: 'video/webm', kind: 'video' },
};

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function sanitizeZipName(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48) || 'vibechat_pack';
}

function isSafeEntryPath(name: string): boolean {
  if (!name || name.length > 240) return false;
  if (name.includes('\0') || name.includes('\\')) return false;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.split('/');
  for (const p of parts) {
    if (p === '..') return false;
  }
  return true;
}

function getBaseName(entryPath: string): string {
  const idx = entryPath.lastIndexOf('/');
  return idx >= 0 ? entryPath.slice(idx + 1) : entryPath;
}

function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

function buildZipBytes(entries: ZipWriteEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8Encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.byteLength;

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // method: STORE
    lv.setUint16(10, 0, true); // mod time
    lv.setUint16(12, 0x5421, true); // mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lv.setUint16(28, 0, true); // extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + name)
    const cdHeader = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // method: STORE
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0x5421, true); // mod date
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // relative offset of local header
    cdHeader.set(nameBytes, 46);

    centralParts.push(cdHeader);
    offset += localHeader.byteLength + size;
  }

  let cdSize = 0;
  for (const part of centralParts) cdSize += part.byteLength;

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.byteLength;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  out.set(eocd, pos);
  return out;
}

export function buildStickerPackZip(params: {
  packName: string;
  author: string;
  manifest: StickerPackManifest;
  files: ZipWriteEntry[];
  trayPng?: Uint8Array | null;
}): File {
  const safeName = sanitizeZipName(params.packName);
  const entries: ZipWriteEntry[] = [
    { name: 'title.txt', data: utf8Encoder.encode(params.packName.trim() || 'VibeChat Pack') },
    { name: 'author.txt', data: utf8Encoder.encode(params.author.trim() || 'VibeChat') },
    {
      name: 'vibechat-pack.json',
      data: utf8Encoder.encode(JSON.stringify(params.manifest, null, 2)),
    },
  ];
  if (params.trayPng && params.trayPng.byteLength > 0) {
    entries.push({ name: 'tray.png', data: params.trayPng });
  }
  for (const f of params.files.slice(0, MAX_STICKERS)) {
    const clean = getBaseName(f.name).replace(/[^a-zA-Z0-9._-]+/g, '_');
    if (clean) entries.push({ name: clean, data: f.data });
  }
  const zipBytes = buildZipBytes(entries);
  const zipBlob = new Blob([toArrayBuffer(zipBytes)], { type: 'application/octet-stream' });
  return new File([zipBlob], `${safeName}.wastickers`, {
    type: 'application/octet-stream',
  });
}

async function inflateRawWithCap(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot unpack compressed sticker archives.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(compressed));
  await writer.close();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('Sticker archive entry exceeds maximum allowed size.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function parseStickerPackZip(file: File): Promise<ParsedStickerPack> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error('Sticker pack file is too large (max 45 MB).');
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // Locate End of Central Directory (last 65,557 bytes)
  const minEocdOffset = Math.max(0, buf.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = buf.byteLength - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Not a valid .wastickers or .zip sticker pack.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const count = Math.min(totalEntries, MAX_ENTRIES_SCANNED);

  const fallbackPackName = file.name
    .replace(/\.(wastickers|zip)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim() || 'Imported Pack';

  let packName = fallbackPackName;
  let author = 'WhatsApp';
  let manifest: StickerPackManifest | null = null;
  const files: ParsedStickerFile[] = [];
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.byteLength) break;
    if (view.getUint32(pos, true) !== 0x02014b50) break;

    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);

    if (pos + 46 + nameLen > buf.byteLength) break;
    const entryName = utf8Decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    // Skip directories, macOS metadata, and unsafe paths
    if (!isSafeEntryPath(entryName) || entryName.endsWith('/') || entryName.includes('__MACOSX/')) {
      continue;
    }

    const baseName = getBaseName(entryName);
    const lowerBase = baseName.toLowerCase();
    if (!baseName || lowerBase.startsWith('.')) continue;

    // Check whether we want this entry
    const isMetaText =
      lowerBase === 'title.txt' ||
      lowerBase === 'author.txt' ||
      lowerBase === 'vibechat-pack.json' ||
      lowerBase === 'contents.json';
    const ext = getExtension(baseName);
    const mediaSpec = MIME_BY_EXT[ext];
    const isTray = /^tray(_icon)?\.(png|webp|jpg|jpeg)$/i.test(lowerBase);

    if (!isMetaText && (!mediaSpec || isTray || files.length >= MAX_STICKERS)) {
      continue;
    }

    const maxThis = isMetaText ? 512 * 1024 : MAX_ENTRY_UNCOMPRESSED_BYTES;
    if (uncompressedSize > maxThis) continue;
    if (totalUncompressed + uncompressedSize > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Sticker pack exceeds maximum total extracted size (40 MB).');
    }

    // Read local file header to find exact data start
    if (localOffset + 30 > buf.byteLength) continue;
    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > buf.byteLength) continue;

    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize);
    let extracted: Uint8Array;
    if (method === 0) {
      extracted = rawSlice;
    } else if (method === 8) {
      extracted = await inflateRawWithCap(rawSlice, maxThis);
    } else {
      continue; // unsupported compression method
    }
    totalUncompressed += extracted.byteLength;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Sticker pack exceeds maximum total extracted size (40 MB).');
    }

    if (lowerBase === 'title.txt') {
      const text = utf8Decoder.decode(extracted).trim();
      if (text) packName = text.slice(0, 48);
    } else if (lowerBase === 'author.txt') {
      const text = utf8Decoder.decode(extracted).trim();
      if (text) author = text.slice(0, 48);
    } else if (lowerBase === 'vibechat-pack.json') {
      try {
        const parsed = JSON.parse(utf8Decoder.decode(extracted)) as Partial<StickerPackManifest>;
        if (parsed.format === 'vibechat-sticker-pack-v1' && Array.isArray(parsed.stickers)) {
          manifest = {
            format: 'vibechat-sticker-pack-v1',
            packName: typeof parsed.packName === 'string' && parsed.packName.trim() ? parsed.packName.trim().slice(0, 48) : packName,
            author: typeof parsed.author === 'string' && parsed.author.trim() ? parsed.author.trim().slice(0, 48) : author,
            stickers: parsed.stickers.slice(0, MAX_STICKERS),
          };
          packName = manifest.packName;
          author = manifest.author;
        }
      } catch {
        // ignore invalid metadata JSON
      }
    } else if (lowerBase === 'contents.json') {
      try {
        const json = JSON.parse(utf8Decoder.decode(extracted)) as {
          sticker_packs?: Array<{ name?: string; publisher?: string }>;
        };
        const first = json.sticker_packs?.[0];
        if (first?.name && packName === fallbackPackName) {
          packName = String(first.name).trim().slice(0, 48);
        }
        if (first?.publisher) {
          author = String(first.publisher).trim().slice(0, 48);
        }
      } catch {
        // ignore invalid contents.json
      }
    } else if (mediaSpec) {
      files.push({
        name: baseName,
        mime: mediaSpec.mime,
        kind: mediaSpec.kind,
        blob: new Blob([toArrayBuffer(extracted)], { type: mediaSpec.mime }),
      });
    }
  }

  return { packName, author, manifest, files };
}

function extractGradientStops(bg: string): [string, string] {
  const matches = bg.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g);
  if (matches && matches.length >= 2) return [matches[0], matches[1]];
  if (matches && matches.length === 1) return [matches[0], matches[0]];
  return ['#22c55e', '#0f766e'];
}

export async function renderEmojiStickerToPng(
  emoji: string,
  label: string,
  bg: string,
  size = 512
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  const r = Math.round(size * 0.18);
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.clip();

  const [c1, c2] = extractGradientStops(bg);
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(size * 0.44)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.fillText(emoji || '✨', size / 2, label ? size * 0.44 : size * 0.52);

  if (label) {
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = `700 ${Math.round(size * 0.085)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(label.toUpperCase().slice(0, 14), size / 2, size * 0.78);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function renderTrayIconFromBlob(blob: Blob): Promise<Uint8Array | null> {
  try {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 96, 96);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) return null;
      return new Uint8Array(await png.arrayBuffer());
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}
