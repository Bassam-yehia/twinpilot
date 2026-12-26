import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectExtraDirs,
  extractZipSafely,
  formatAttachmentsForPrompt,
  ingestAttachmentPaths,
} from '../electron/services/attachmentService';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a valid ZIP buffer supporting Store (0) and Deflate (8) entries. */
function buildTestZip(
  entries: Array<{ name: string; content: Buffer | string; method?: 0 | 8 }>,
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, 'utf8');
    const method = entry.method ?? 8;
    const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('attachmentService', () => {
  const dirs: string[] = [];
  const makeTmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-att-'));
    dirs.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('safely extracts Store and Deflate ZIP entries and blocks Zip-Slip traversal', () => {
    const root = makeTmp();
    const zipPath = path.join(root, 'mixed.zip');
    const destDir = path.join(root, 'out');
    const zipBuf = buildTestZip([
      { name: 'src/hello.js', content: 'export const x = 1;\n', method: 8 },
      { name: 'README.txt', content: 'hello store', method: 0 },
      { name: '../evil.txt', content: 'pwned', method: 0 },
      { name: 'sub/../../escape.txt', content: 'nope', method: 8 },
    ]);
    fs.writeFileSync(zipPath, zipBuf);

    const res = extractZipSafely(zipPath, destDir);
    expect(res.ok).toBe(true);
    expect(res.fileCount).toBe(2);
    expect(res.skippedCount).toBe(2);
    expect(fs.readFileSync(path.join(destDir, 'src/hello.js'), 'utf8')).toContain('export const x = 1');
    expect(fs.readFileSync(path.join(destDir, 'README.txt'), 'utf8')).toBe('hello store');
    expect(fs.existsSync(path.join(root, 'evil.txt'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'escape.txt'))).toBe(false);
  });

  it('ingests folders, ZIPs, images, text files, and binary files cleanly', () => {
    const ws = makeTmp();
    const extDir = makeTmp();
    const userData = makeTmp();

    // Folder fixture
    const sampleFolder = path.join(extDir, 'sample_lib');
    fs.mkdirSync(sampleFolder, { recursive: true });
    fs.writeFileSync(path.join(sampleFolder, 'util.js'), 'export const TAG = "FOLDER_OK";\n', 'utf8');

    // ZIP fixture
    const zipPath = path.join(extDir, 'bundle.zip');
    fs.writeFileSync(
      zipPath,
      buildTestZip([{ name: 'inside.js', content: 'export const ZIP = "ZIP_OK";\n', method: 8 }]),
    );

    // 1x1 PNG fixture
    const pngPath = path.join(extDir, 'dot.png');
    fs.writeFileSync(
      pngPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );

    // Text file & binary file
    const txtPath = path.join(ws, 'notes.txt');
    fs.writeFileSync(txtPath, 'Workspace note', 'utf8');
    const binPath = path.join(extDir, 'data.bin');
    fs.writeFileSync(binPath, Buffer.from([0x00, 0x01, 0x02, 0xff]));

    const items = ingestAttachmentPaths(
      [sampleFolder, zipPath, pngPath, txtPath, binPath],
      ws,
      userData,
    );
    expect(items).toHaveLength(5);

    const [folder, zip, img, txt, bin] = items;
    expect(folder.kind).toBe('folder');
    expect(folder.fileCount).toBe(1);
    expect(folder.addDirPath).toBe(path.resolve(sampleFolder));
    expect(folder.excerpts?.[0].content).toContain('FOLDER_OK');

    expect(zip.kind).toBe('zip');
    expect(zip.fileCount).toBe(1);
    expect(zip.extractedPath).toBeTruthy();
    expect(zip.addDirPath).toBe(zip.extractedPath);
    expect(zip.excerpts?.[0].content).toContain('ZIP_OK');

    expect(img.kind).toBe('image');
    expect(img.previewDataUrl?.startsWith('data:image/png;base64,')).toBe(true);

    expect(txt.kind).toBe('file');
    expect(txt.isInsideWorkspace).toBe(true);
    expect(txt.addDirPath).toBeNull();
    expect(txt.excerpts?.[0].content).toBe('Workspace note');

    expect(bin.kind).toBe('binary');
    expect(bin.excerpts).toBeUndefined();

    const promptBlock = formatAttachmentsForPrompt(items);
    expect(promptBlock).toContain('FOLDER_OK');
    expect(promptBlock).toContain('ZIP_OK');
    expect(promptBlock).toContain('read_file');

    const extraDirs = collectExtraDirs(items, ws);
    expect(extraDirs).toContain(path.resolve(sampleFolder));
    expect(extraDirs).toContain(zip.extractedPath!);
    expect(extraDirs).toContain(path.resolve(extDir));
    expect(extraDirs).not.toContain(path.resolve(ws));
  });
});
