import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createTwoFilesPatch, applyPatch } from 'diff';
import type {
  ApplyResult,
  DiffPreviewItem,
  FileTreeNode,
  GitSummary,
  ParsedFileBlock,
  UndoEntry,
} from '../../shared/types';

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'dist-release',
  'out',
  'build',
  '.next',
  '.nuxt',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  '.gradle',
]);

const MAX_FILE_READ_BYTES = 200 * 1024;
const MAX_TREE_NODES = 1200;
const WORKSPACE_CACHE_TTL_MS = 15_000;

interface TreeCacheEntry {
  at: number;
  maxDepth: number;
  nodes: FileTreeNode[];
}

interface GitCacheEntry {
  at: number;
  summary: GitSummary;
}

const treeCache = new Map<string, TreeCacheEntry>();
const gitCache = new Map<string, GitCacheEntry>();

function normalizeCacheKey(rootDir: string): string {
  return path.resolve(rootDir).toLowerCase();
}

export function invalidateWorkspaceCache(rootDir?: string): void {
  if (!rootDir) {
    treeCache.clear();
    gitCache.clear();
    return;
  }
  const key = normalizeCacheKey(rootDir);
  treeCache.delete(key);
  gitCache.delete(key);
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Resolves a relative path inside rootDir and rejects path traversal,
 * null bytes, or absolute paths escaping the workspace boundary.
 */
export function resolveSafeWorkspacePath(
  rootDir: string,
  relPath: string,
): { ok: true; fullPath: string; normalizedRel: string } | { ok: false; reason: string } {
  if (!relPath || relPath.includes('\0')) {
    return { ok: false, reason: 'Invalid empty or null-byte path' };
  }
  const normalizedRoot = path.resolve(rootDir);
  if (path.isAbsolute(relPath)) {
    const resolvedAbs = path.resolve(relPath);
    const rel = path.relative(normalizedRoot, resolvedAbs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, reason: 'Absolute path escapes workspace root' };
    }
    return {
      ok: true,
      fullPath: resolvedAbs,
      normalizedRel: rel.replace(/\\/g, '/'),
    };
  }

  const candidate = path.resolve(normalizedRoot, relPath);
  const rel = path.relative(normalizedRoot, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, reason: 'Path traversal outside workspace root blocked' };
  }
  return {
    ok: true,
    fullPath: candidate,
    normalizedRel: rel.replace(/\\/g, '/'),
  };
}

export function scanWorkspaceTree(rootDir: string, maxDepth = 5, useCache = false): FileTreeNode[] {
  const key = rootDir ? normalizeCacheKey(rootDir) : '';
  if (useCache && key) {
    const cached = treeCache.get(key);
    if (
      cached &&
      cached.maxDepth >= maxDepth &&
      Date.now() - cached.at < WORKSPACE_CACHE_TTL_MS
    ) {
      return cached.nodes;
    }
  }
  let nodeCount = 0;

  function walk(dir: string, depth: number): FileTreeNode[] {
    if (depth > maxDepth || nodeCount >= MAX_TREE_NODES) return [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const result: FileTreeNode[] = [];
    for (const entry of entries) {
      if (nodeCount >= MAX_TREE_NODES) break;
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;

      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      nodeCount += 1;

      if (entry.isDirectory()) {
        const children = walk(full, depth + 1);
        result.push({
          name: entry.name,
          path: rel,
          isDirectory: true,
          children,
        });
      } else if (entry.isFile()) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        result.push({
          name: entry.name,
          path: rel,
          isDirectory: false,
          size,
        });
      }
    }
    return result;
  }

  const nodes = walk(rootDir, 0);
  if (key && maxDepth >= 3) {
    treeCache.set(key, { at: Date.now(), maxDepth, nodes });
  }
  return nodes;
}

export function flattenTreePaths(nodes: FileTreeNode[], maxLines = 120): string[] {
  const lines: string[] = [];
  function visit(list: FileTreeNode[], indent: string): void {
    for (const n of list) {
      if (lines.length >= maxLines) return;
      lines.push(`${indent}${n.name}${n.isDirectory ? '/' : ''}`);
      if (n.isDirectory && n.children) {
        visit(n.children, `${indent}  `);
      }
    }
  }
  visit(nodes, '');
  return lines;
}

export function readWorkspaceFiles(
  rootDir: string,
  relPaths: string[],
): Array<{ path: string; content: string; truncated: boolean; error?: string }> {
  return relPaths.map((relPath) => {
    const safe = resolveSafeWorkspacePath(rootDir, relPath);
    if (!safe.ok) {
      return { path: relPath, content: '', truncated: false, error: safe.reason };
    }
    try {
      const stat = fs.statSync(safe.fullPath);
      if (!stat.isFile()) {
        return { path: safe.normalizedRel, content: '', truncated: false, error: 'Not a file' };
      }
      const buf = fs.readFileSync(safe.fullPath);
      // Simple binary check on first 1KB
      const sample = buf.subarray(0, 1024);
      if (sample.includes(0)) {
        return {
          path: safe.normalizedRel,
          content: '',
          truncated: false,
          error: 'Binary file skipped',
        };
      }
      const truncated = buf.length > MAX_FILE_READ_BYTES;
      const content = buf
        .subarray(0, MAX_FILE_READ_BYTES)
        .toString('utf8');
      return {
        path: safe.normalizedRel,
        content,
        truncated,
      };
    } catch (err) {
      return {
        path: safe.normalizedRel,
        content: '',
        truncated: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

export async function getGitSummary(rootDir: string, useCache = false): Promise<GitSummary> {
  const key = rootDir ? normalizeCacheKey(rootDir) : '';
  if (useCache && key) {
    const cached = gitCache.get(key);
    if (cached && Date.now() - cached.at < WORKSPACE_CACHE_TTL_MS) {
      return cached.summary;
    }
  }
  try {
    const branchRes = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: rootDir,
      windowsHide: true,
      timeout: 3000,
    });
    const [statusRes, diffRes] = await Promise.all([
      execFileAsync('git', ['status', '--short'], {
        cwd: rootDir,
        windowsHide: true,
        timeout: 4000,
      }),
      execFileAsync('git', ['diff', '--no-color'], {
        cwd: rootDir,
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 2 * 1024 * 1024,
      }),
    ]);
    const summary: GitSummary = {
      isGitRepo: true,
      branch: branchRes.stdout.trim() || 'HEAD',
      statusLines: statusRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean),
      diffText: diffRes.stdout,
    };
    if (key) gitCache.set(key, { at: Date.now(), summary });
    return summary;
  } catch {
    const summary: GitSummary = {
      isGitRepo: false,
      branch: '',
      statusLines: [],
      diffText: '',
    };
    if (key) gitCache.set(key, { at: Date.now(), summary });
    return summary;
  }
}

function countDiffChanges(patch: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1;
    if (line.startsWith('-') && !line.startsWith('---')) deletions += 1;
  }
  return { additions, deletions };
}

export function previewDirectApply(
  rootDir: string,
  blocks: ParsedFileBlock[],
): DiffPreviewItem[] {
  return blocks.map((block) => {
    const safe = resolveSafeWorkspacePath(rootDir, block.path);
    if (!safe.ok) {
      return {
        id: block.id,
        path: block.path,
        status: 'unsafe',
        unifiedDiff: '',
        additions: 0,
        deletions: 0,
        error: safe.reason,
        originalContent: '',
        newContent: block.content,
      };
    }

    const exists = fs.existsSync(safe.fullPath);
    const originalContent = exists ? fs.readFileSync(safe.fullPath, 'utf8') : '';

    if (block.isDiff) {
      const patched = applyPatch(originalContent, block.content);
      if (patched === false) {
        return {
          id: block.id,
          path: safe.normalizedRel,
          status: 'unsafe',
          unifiedDiff: block.content,
          additions: 0,
          deletions: 0,
          error: 'Unified diff hunk did not match current file contents. Send to Antigravity to merge.',
          originalContent,
          newContent: originalContent,
        };
      }
      const unifiedDiff = createTwoFilesPatch(
        safe.normalizedRel,
        safe.normalizedRel,
        originalContent,
        patched,
        'current',
        'patched',
      );
      const { additions, deletions } = countDiffChanges(unifiedDiff);
      return {
        id: block.id,
        path: safe.normalizedRel,
        status: 'diff-patch',
        unifiedDiff,
        additions,
        deletions,
        originalContent,
        newContent: patched,
      };
    }

    const unifiedDiff = createTwoFilesPatch(
      safe.normalizedRel,
      safe.normalizedRel,
      originalContent,
      block.content,
      exists ? 'current' : 'nonexistent',
      'incoming',
    );
    const { additions, deletions } = countDiffChanges(unifiedDiff);

    return {
      id: block.id,
      path: safe.normalizedRel,
      status: exists ? 'modify' : 'create',
      unifiedDiff,
      additions,
      deletions,
      originalContent,
      newContent: block.content,
    };
  });
}

export class SafePatchManager {
  private history: UndoEntry[] = [];

  apply(rootDir: string, blocks: ParsedFileBlock[]): ApplyResult {
    const previews = previewDirectApply(rootDir, blocks);
    const batchId = `batch_${randomUUID().slice(0, 8)}`;
    const appliedPaths: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];
    const undoFiles: UndoEntry['files'] = [];

    for (const preview of previews) {
      if (preview.status === 'unsafe') {
        skipped.push({ path: preview.path, reason: preview.error ?? 'Unsafe path' });
        continue;
      }
      const safe = resolveSafeWorkspacePath(rootDir, preview.path);
      if (!safe.ok) {
        skipped.push({ path: preview.path, reason: safe.reason });
        continue;
      }

      const existed = fs.existsSync(safe.fullPath);
      const previousContent = existed ? fs.readFileSync(safe.fullPath, 'utf8') : '';

      try {
        fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
        fs.writeFileSync(safe.fullPath, preview.newContent, 'utf8');
        undoFiles.push({
          path: safe.normalizedRel,
          existed,
          previousContent,
        });
        appliedPaths.push(safe.normalizedRel);
      } catch (err) {
        skipped.push({
          path: safe.normalizedRel,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (undoFiles.length > 0) {
      invalidateWorkspaceCache(rootDir);
      this.history.unshift({
        batchId,
        timestamp: Date.now(),
        workspaceRoot: path.resolve(rootDir),
        files: undoFiles,
      });
      this.history = this.history.slice(0, 15);
    }

    return {
      ok: appliedPaths.length > 0,
      batchId: undoFiles.length > 0 ? batchId : null,
      appliedPaths,
      skipped,
    };
  }

  undo(
    rootDir: string,
    batchId: string,
  ): { ok: boolean; restored: string[]; removed: string[]; message: string } {
    const idx = this.history.findIndex((h) => h.batchId === batchId);
    if (idx === -1) {
      return { ok: false, restored: [], removed: [], message: 'Undo batch not found' };
    }
    const entry = this.history[idx];
    if (path.resolve(entry.workspaceRoot) !== path.resolve(rootDir)) {
      return {
        ok: false,
        restored: [],
        removed: [],
        message: 'Batch belongs to a different workspace',
      };
    }

    const restored: string[] = [];
    const removed: string[] = [];
    for (const file of entry.files) {
      const safe = resolveSafeWorkspacePath(rootDir, file.path);
      if (!safe.ok) continue;
      if (file.existed) {
        fs.mkdirSync(path.dirname(safe.fullPath), { recursive: true });
        fs.writeFileSync(safe.fullPath, file.previousContent, 'utf8');
        restored.push(safe.normalizedRel);
      } else if (fs.existsSync(safe.fullPath)) {
        fs.unlinkSync(safe.fullPath);
        removed.push(safe.normalizedRel);
      }
    }

    this.history.splice(idx, 1);
    invalidateWorkspaceCache(rootDir);
    return {
      ok: true,
      restored,
      removed,
      message: `Reverted ${restored.length + removed.length} file(s).`,
    };
  }

  getHistorySummary(): Array<{
    batchId: string;
    timestamp: number;
    workspaceRoot: string;
    fileCount: number;
  }> {
    return this.history.map((h) => ({
      batchId: h.batchId,
      timestamp: h.timestamp,
      workspaceRoot: h.workspaceRoot,
      fileCount: h.files.length,
    }));
  }
}
