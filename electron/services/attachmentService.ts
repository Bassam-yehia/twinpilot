import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import type { ChatAttachment, ChatAttachmentKind, FileTreeNode } from '../../shared/types';
import { flattenTreePaths, scanWorkspaceTree } from './workspaceService';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);
const RASTER_PREVIEW_EXTS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};
const DOC_EXTS = new Set([
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.pptx',
  '.ppt',
  '.odt',
  '.ods',
  '.odp',
]);
const SKIP_ARCHIVE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.rar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.webm',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.pyc',
  '.pdb',
  '.lock',
]);
const SKIP_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'poetry.lock',
]);

const MAX_ATTACHMENTS_PER_BATCH = 16;
const MAX_SINGLE_FILE_READ_BYTES = 64 * 1024;
const MAX_FOLDER_EXCERPT_FILES = 8;
const MAX_FOLDER_EXCERPT_BYTES = 36 * 1024;
const MAX_IMAGE_PREVIEW_BYTES = 1.5 * 1024 * 1024;
const MAX_ZIP_FILE_BYTES = 150 * 1024 * 1024;
const MAX_ZIP_FILES = 250;
const MAX_ZIP_ENTRY_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_PROMPT_ATTACHMENT_CHARS = 24_000;

function normalizeCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' || /^[a-zA-Z]:/.test(resolved)
    ? resolved.toLowerCase()
    : resolved;
}

function isPathInsideDir(targetPath: string, rootDir: string | null | undefined): boolean {
  if (!rootDir || !rootDir.trim()) return false;
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(1024, buf.length));
  return sample.includes(0);
}

function sanitizeStem(name: string): string {
  const base = name.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return (base || 'archive').slice(0, 40);
}

function makeAttachmentId(fullPath: string): string {
  return `att_${createHash('sha256').update(normalizeCompare(fullPath)).digest('hex').slice(0, 10)}`;
}

function countTreeFiles(nodes: FileTreeNode[]): number {
  let count = 0;
  for (const n of nodes) {
    if (n.isDirectory && n.children) count += countTreeFiles(n.children);
    else if (!n.isDirectory) count += 1;
  }
  return count;
}

function flattenFileEntries(
  nodes: FileTreeNode[],
  out: Array<{ rel: string; size: number }> = [],
): Array<{ rel: string; size: number }> {
  for (const n of nodes) {
    if (n.isDirectory && n.children) {
      flattenFileEntries(n.children, out);
    } else if (!n.isDirectory) {
      out.push({ rel: n.path, size: n.size ?? 0 });
    }
  }
  return out;
}

function collectFolderExcerpts(
  folderPath: string,
  tree: FileTreeNode[],
): Array<{ path: string; content: string; truncated?: boolean }> {
  const entries = flattenFileEntries(tree).filter((e) => {
    const base = path.posix.basename(e.rel).toLowerCase();
    const ext = path.posix.extname(base);
    if (SKIP_FILENAMES.has(base)) return false;
    if (SKIP_ARCHIVE_EXTS.has(ext)) return false;
    if (e.size <= 0 || e.size > 128 * 1024) return false;
    return true;
  });

  // Prioritize root manifests / README / concise source files first
  entries.sort((a, b) => {
    const aDepth = a.rel.split('/').length;
    const bDepth = b.rel.split('/').length;
    const aIsReadme = /^readme\.md$/i.test(path.posix.basename(a.rel));
    const bIsReadme = /^readme\.md$/i.test(path.posix.basename(b.rel));
    if (aIsReadme !== bIsReadme) return aIsReadme ? -1 : 1;
    if (aDepth !== bDepth) return aDepth - bDepth;
    return a.size - b.size;
  });

  const excerpts: Array<{ path: string; content: string; truncated?: boolean }> = [];
  let totalBytes = 0;

  for (const entry of entries) {
    if (excerpts.length >= MAX_FOLDER_EXCERPT_FILES) break;
    if (totalBytes >= MAX_FOLDER_EXCERPT_BYTES) break;
    const full = path.join(folderPath, entry.rel);
    try {
      const raw = fs.readFileSync(full);
      if (isBinaryBuffer(raw)) continue;
      const remaining = MAX_FOLDER_EXCERPT_BYTES - totalBytes;
      const cap = Math.min(MAX_SINGLE_FILE_READ_BYTES, Math.max(1024, remaining));
      const truncated = raw.length > cap;
      const content = raw.subarray(0, cap).toString('utf8');
      excerpts.push({ path: entry.rel, content, truncated });
      totalBytes += Math.min(raw.length, cap);
    } catch {
      // skip unreadable file
    }
  }

  return excerpts;
}

export interface ZipExtractResult {
  ok: boolean;
  fileCount: number;
  skippedCount: number;
  totalBytes: number;
  error?: string;
}

function isSafeZipEntryPath(rawName: string): string | null {
  if (!rawName || rawName.includes('\0')) return null;
  const normalized = rawName.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/')) return null;
  if (/^[a-zA-Z]:/.test(normalized)) return null;
  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === '..' || seg.includes(':')) return null;
  }
  return segments.join('/');
}

/**
 * Pure Node.js safe ZIP extractor supporting Store (0) and Deflate (8).
 * Blocks Zip-Slip traversal and enforces file-count and total-size caps.
 */
export function extractZipSafely(zipPath: string, destDir: string): ZipExtractResult {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(zipPath);
  } catch (err) {
    return {
      ok: false,
      fileCount: 0,
      skippedCount: 0,
      totalBytes: 0,
      error: err instanceof Error ? err.message : 'ZIP file could not be read.',
    };
  }
  if (stat.size > MAX_ZIP_FILE_BYTES) {
    return {
      ok: false,
      fileCount: 0,
      skippedCount: 0,
      totalBytes: 0,
      error: `ZIP archive is too large (${Math.round(stat.size / (1024 * 1024))} MB, max 150 MB).`,
    };
  }

  const buf = fs.readFileSync(zipPath);
  if (buf.length < 22) {
    return { ok: false, fileCount: 0, skippedCount: 0, totalBytes: 0, error: 'Invalid or truncated ZIP archive.' };
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 searching backward
  const minOffset = Math.max(0, buf.length - 65_557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, fileCount: 0, skippedCount: 0, totalBytes: 0, error: 'ZIP directory header not found.' };
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset >= buf.length) {
    return { ok: false, fileCount: 0, skippedCount: 0, totalBytes: 0, error: 'Corrupt ZIP central directory offset.' };
  }

  const resolvedDest = path.resolve(destDir);
  fs.rmSync(resolvedDest, { recursive: true, force: true });
  fs.mkdirSync(resolvedDest, { recursive: true });

  let pos = cdOffset;
  let fileCount = 0;
  let skippedCount = 0;
  let totalBytes = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (pos + 46 > buf.length) break;
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;

    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    if (pos + 46 + nameLen > buf.length) break;
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    const isDir = rawName.endsWith('/') || rawName.endsWith('\\');
    const safeRel = isSafeZipEntryPath(rawName);
    if (!safeRel) {
      skippedCount += 1;
      continue;
    }

    const outPath = path.resolve(resolvedDest, safeRel);
    const relCheck = path.relative(resolvedDest, outPath);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      skippedCount += 1;
      continue;
    }

    if (isDir) {
      fs.mkdirSync(outPath, { recursive: true });
      continue;
    }

    if (flags & 0x01) {
      // Encrypted entry not supported without password
      skippedCount += 1;
      continue;
    }
    if (fileCount >= MAX_ZIP_FILES || uncompSize > MAX_ZIP_ENTRY_BYTES) {
      skippedCount += 1;
      continue;
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      skippedCount += 1;
      continue;
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      skippedCount += 1;
      continue;
    }

    const compData = buf.subarray(dataStart, dataEnd);
    let outBuf: Buffer;
    try {
      if (method === 0) {
        outBuf = compData;
      } else if (method === 8) {
        outBuf = zlib.inflateRawSync(compData, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
      } else {
        skippedCount += 1;
        continue;
      }
    } catch {
      skippedCount += 1;
      continue;
    }

    if (totalBytes + outBuf.length > MAX_ZIP_TOTAL_BYTES) {
      skippedCount += 1;
      continue;
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, outBuf);
    fileCount += 1;
    totalBytes += outBuf.length;
  }

  return {
    ok: fileCount > 0 || skippedCount === 0,
    fileCount,
    skippedCount,
    totalBytes,
    error: fileCount === 0 && skippedCount > 0 ? 'No readable files could be extracted from ZIP.' : undefined,
  };
}

export function cleanupOldAttachments(
  userDataDir: string,
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
): void {
  const root = path.join(userDataDir, 'attachments');
  if (!fs.existsSync(root)) return;
  const cutoff = Date.now() - maxAgeMs;
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const full = path.join(root, entry.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore individual cleanup error
      }
    }
  } catch {
    // ignore cleanup root error
  }
}

export function ingestAttachmentPaths(
  rawPaths: string[],
  workspaceRoot: string | null | undefined,
  userDataDir: string,
): ChatAttachment[] {
  const seen = new Set<string>();
  const results: ChatAttachment[] = [];

  for (const raw of rawPaths) {
    if (results.length >= MAX_ATTACHMENTS_PER_BATCH) break;
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    const key = normalizeCompare(resolved);
    if (seen.has(key)) continue;
    seen.add(key);

    const name = path.basename(resolved) || resolved;
    const id = makeAttachmentId(resolved);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      results.push({
        id,
        kind: 'file',
        name,
        path: resolved,
        sizeBytes: 0,
        error: 'Path not found or inaccessible.',
      });
      continue;
    }

    const inside = isPathInsideDir(resolved, workspaceRoot);

    // 1. Folder
    if (stat.isDirectory()) {
      const tree = scanWorkspaceTree(resolved, 4, false);
      const fileCount = countTreeFiles(tree);
      const treeLines = flattenTreePaths(tree, 60);
      const excerpts = collectFolderExcerpts(resolved, tree);
      results.push({
        id,
        kind: 'folder',
        name,
        path: resolved,
        sizeBytes: 0,
        fileCount,
        isInsideWorkspace: inside,
        addDirPath: inside ? null : resolved,
        treeLines,
        excerpts,
      });
      continue;
    }

    const ext = path.extname(name).toLowerCase();

    // 2. ZIP Archive
    if (ext === '.zip') {
      const hash = createHash('sha256')
        .update(`${normalizeCompare(resolved)}:${stat.size}:${Math.floor(stat.mtimeMs)}`)
        .digest('hex')
        .slice(0, 8);
      const destDir = path.join(userDataDir, 'attachments', `${sanitizeStem(name)}-${hash}`);
      const extracted = extractZipSafely(resolved, destDir);
      if (!extracted.ok) {
        results.push({
          id,
          kind: 'zip',
          name,
          path: resolved,
          sizeBytes: stat.size,
          isInsideWorkspace: inside,
          error: extracted.error ?? 'Could not extract ZIP archive.',
        });
        continue;
      }
      const tree = scanWorkspaceTree(destDir, 4, false);
      const treeLines = flattenTreePaths(tree, 60);
      const excerpts = collectFolderExcerpts(destDir, tree);
      results.push({
        id,
        kind: 'zip',
        name,
        path: resolved,
        sizeBytes: stat.size,
        fileCount: extracted.fileCount,
        extractedPath: destDir,
        isInsideWorkspace: false,
        addDirPath: destDir,
        treeLines,
        excerpts,
      });
      continue;
    }

    // 3. Images
    if (IMAGE_EXTS.has(ext)) {
      let previewDataUrl: string | null = null;
      let excerpts: ChatAttachment['excerpts'];
      try {
        if (ext === '.svg' && stat.size <= MAX_SINGLE_FILE_READ_BYTES) {
          excerpts = [
            {
              path: name,
              content: fs.readFileSync(resolved, 'utf8'),
              truncated: false,
            },
          ];
        } else if (RASTER_PREVIEW_EXTS[ext] && stat.size <= MAX_IMAGE_PREVIEW_BYTES) {
          const b64 = fs.readFileSync(resolved).toString('base64');
          previewDataUrl = `data:${RASTER_PREVIEW_EXTS[ext]};base64,${b64}`;
        }
      } catch {
        previewDataUrl = null;
      }
      results.push({
        id,
        kind: 'image',
        name,
        path: resolved,
        sizeBytes: stat.size,
        isInsideWorkspace: inside,
        addDirPath: inside ? null : path.dirname(resolved),
        previewDataUrl,
        excerpts,
      });
      continue;
    }

    // 4. Documents (PDF, Office, OpenDocument)
    if (DOC_EXTS.has(ext)) {
      results.push({
        id,
        kind: 'document',
        name,
        path: resolved,
        sizeBytes: stat.size,
        isInsideWorkspace: inside,
        addDirPath: inside ? null : path.dirname(resolved),
      });
      continue;
    }

    // 5. Text / Code vs Other Binary
    try {
      const readLen = Math.min(stat.size, MAX_SINGLE_FILE_READ_BYTES);
      const fd = fs.openSync(resolved, 'r');
      const buf = Buffer.alloc(readLen);
      const bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
      fs.closeSync(fd);
      const slice = buf.subarray(0, bytesRead);
      const binary = isBinaryBuffer(slice);

      if (!binary) {
        const truncated = stat.size > MAX_SINGLE_FILE_READ_BYTES;
        results.push({
          id,
          kind: 'file',
          name,
          path: resolved,
          sizeBytes: stat.size,
          isInsideWorkspace: inside,
          addDirPath: inside ? null : path.dirname(resolved),
          excerpts: [
            {
              path: name,
              content: slice.toString('utf8'),
              truncated,
            },
          ],
        });
      } else {
        results.push({
          id,
          kind: 'binary' as ChatAttachmentKind,
          name,
          path: resolved,
          sizeBytes: stat.size,
          isInsideWorkspace: inside,
          addDirPath: inside ? null : path.dirname(resolved),
        });
      }
    } catch (err) {
      results.push({
        id,
        kind: 'file',
        name,
        path: resolved,
        sizeBytes: stat.size,
        error: err instanceof Error ? err.message : 'Could not read file.',
      });
    }
  }

  return results;
}

export function formatAttachmentsForPrompt(attachments?: ChatAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const blocks: string[] = [];
  let totalChars = 0;

  for (const att of attachments) {
    if (att.error) {
      blocks.push(`### Attachment: ${att.name}\nStatus: Error — ${att.error}`);
      continue;
    }
    const lines: string[] = [];
    if (att.kind === 'folder') {
      lines.push(
        `### Attached Folder: ${att.name} (${att.fileCount ?? 0} files)\nLocal path: \`${att.path}\``,
      );
      if (att.treeLines && att.treeLines.length > 0) {
        lines.push(`\`\`\`text\n${att.treeLines.slice(0, 50).join('\n')}\n\`\`\``);
      }
    } else if (att.kind === 'zip') {
      lines.push(
        `### Attached ZIP Archive: ${att.name} (${att.fileCount ?? 0} extracted files)\nOriginal ZIP: \`${att.path}\`\nExtracted folder: \`${att.extractedPath ?? att.path}\``,
      );
      if (att.treeLines && att.treeLines.length > 0) {
        lines.push(`\`\`\`text\n${att.treeLines.slice(0, 50).join('\n')}\n\`\`\``);
      }
    } else if (att.kind === 'image') {
      lines.push(
        `### Attached Image: ${att.name} (${Math.max(1, Math.round(att.sizeBytes / 1024))} KB)\nLocal path: \`${att.path}\`\nUse \`read_file\` on this local path if you need to inspect the image contents.`,
      );
    } else if (att.kind === 'document') {
      lines.push(
        `### Attached Document: ${att.name} (${Math.max(1, Math.round(att.sizeBytes / 1024))} KB)\nLocal path: \`${att.path}\`\nUse \`read_file\` on this local path to read pages or sheets from this document.`,
      );
    } else if (att.kind === 'binary') {
      lines.push(
        `### Attached File (binary): ${att.name} (${Math.max(1, Math.round(att.sizeBytes / 1024))} KB)\nLocal path: \`${att.path}\``,
      );
    } else {
      lines.push(
        `### Attached File: ${att.name}\nLocal path: \`${att.path}\``,
      );
    }

    if (att.excerpts && att.excerpts.length > 0) {
      for (const ex of att.excerpts) {
        if (totalChars >= MAX_PROMPT_ATTACHMENT_CHARS) break;
        const ext = ex.path.split('.').pop()?.toLowerCase() ?? 'text';
        const remaining = MAX_PROMPT_ATTACHMENT_CHARS - totalChars;
        const body =
          ex.content.length > remaining
            ? `${ex.content.slice(0, remaining).trimEnd()}\n... [excerpt truncated]`
            : ex.content.trimEnd();
        lines.push(
          `#### ${ex.path}${ex.truncated ? ' (truncated)' : ''}\n\`\`\`${ext}\n${body}\n\`\`\``,
        );
        totalChars += body.length;
      }
    }

    blocks.push(lines.join('\n\n'));
  }

  return blocks.join('\n\n');
}

export function collectExtraDirs(
  attachments?: ChatAttachment[],
  workspaceRoot?: string | null,
): string[] {
  if (!attachments || attachments.length === 0) return [];
  const wsKey = workspaceRoot ? normalizeCompare(workspaceRoot) : '';
  const out: string[] = [];
  const seen = new Set<string>();

  for (const att of attachments) {
    const dir = att.addDirPath?.trim();
    if (!dir) continue;
    const key = normalizeCompare(dir);
    if (wsKey && key === wsKey) continue;
    if (seen.has(key)) continue;
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    seen.add(key);
    out.push(path.resolve(dir));
    if (out.length >= 6) break;
  }

  return out;
}
