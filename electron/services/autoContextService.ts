import fs from 'node:fs';
import path from 'node:path';
import type { AutoContextSelection, FileTreeNode } from '../../shared/types';
import { resolveSafeWorkspacePath, scanWorkspaceTree } from './workspaceService';

const ROOT_MANIFESTS = new Set([
  'package.json',
  'tsconfig.json',
  'pyproject.toml',
  'requirements.txt',
  'cargo.toml',
  'go.mod',
  'pubspec.yaml',
  'project.godot',
  'readme.md',
  'design.md',
]);

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'when',
  'where',
  'what',
  'your',
  'have',
  'has',
  'will',
  'can',
  'could',
  'should',
  'would',
  'make',
  'build',
  'create',
  'update',
  'change',
  'fix',
  'add',
  'remove',
  'file',
  'files',
  'code',
  'app',
  'please',
  'want',
  'need',
  'using',
  'used',
  'like',
  'just',
  'some',
  'also',
  'then',
  'than',
  'here',
  'there',
]);

const SKIP_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.mp4',
  '.mov',
  '.mp3',
  '.wav',
  '.ogg',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.lock',
  '.pyc',
  '.pdb',
]);

const SKIP_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'poetry.lock',
]);

function tokenizeKeywords(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .map((t) => t.replace(/^[./_-]+|[./_-]+$/g, ''))
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 20);
}

function flattenFiles(nodes: FileTreeNode[], out: Array<{ path: string; size: number }> = []): Array<{ path: string; size: number }> {
  for (const n of nodes) {
    if (n.isDirectory && n.children) {
      flattenFiles(n.children, out);
    } else if (!n.isDirectory) {
      out.push({ path: n.path, size: n.size ?? 0 });
    }
  }
  return out;
}

function parseGitModifiedSet(gitStatusLines: string[]): Set<string> {
  const set = new Set<string>();
  for (const line of gitStatusLines) {
    const trimmed = line.slice(3).trim().replace(/\\/g, '/');
    if (!trimmed) continue;
    // Handle rename lines "old -> new"
    const parts = trimmed.split(' -> ');
    const target = (parts[parts.length - 1] ?? trimmed).replace(/^"|"$/g, '');
    if (target) set.add(target.toLowerCase());
  }
  return set;
}

/**
 * Automatically selects the most relevant workspace files for a prompt so users
 * never need to manually browse or check files before sending to Gemini.
 */
export function selectAutomaticContext(
  rootDir: string,
  userTask: string,
  gitStatusLines: string[] = [],
  options?: {
    maxFiles?: number;
    maxTotalBytes?: number;
    pinnedPaths?: string[];
    preScannedTree?: FileTreeNode[];
  },
): AutoContextSelection {
  const maxFiles = options?.maxFiles ?? 7;
  const maxTotalBytes = options?.maxTotalBytes ?? 48_000;
  const pinnedPaths = options?.pinnedPaths ?? [];

  if (!rootDir || !fs.existsSync(rootDir)) {
    return {
      selectedPaths: [],
      reasonSummary: 'No workspace selected.',
      scores: [],
    };
  }

  const tree = options?.preScannedTree ?? scanWorkspaceTree(rootDir, 5, true);
  const allFiles = flattenFiles(tree).filter((f) => {
    const lower = f.path.toLowerCase();
    const base = path.posix.basename(lower);
    if (SKIP_FILENAMES.has(base)) return false;
    const ext = path.posix.extname(lower);
    if (SKIP_EXTENSIONS.has(ext)) return false;
    if (f.size > 160_000) return false;
    return true;
  });

  const keywords = tokenizeKeywords(userTask);
  const gitModified = parseGitModifiedSet(gitStatusLines);
  const pinnedSet = new Set(pinnedPaths.map((p) => p.replace(/\\/g, '/')));

  const scored: Array<{
    path: string;
    size: number;
    score: number;
    reasons: string[];
  }> = [];

  for (const file of allFiles) {
    const rel = file.path.replace(/\\/g, '/');
    const relLower = rel.toLowerCase();
    const baseLower = path.posix.basename(relLower);
    let score = 0;
    const reasons: string[] = [];

    if (pinnedSet.has(rel)) {
      score += 1000;
      reasons.push('pinned');
    }

    if (gitModified.has(relLower)) {
      score += 18;
      reasons.push('git modified');
    }

    if (!rel.includes('/') && ROOT_MANIFESTS.has(baseLower)) {
      score += baseLower === 'package.json' || baseLower === 'project.godot' || baseLower === 'pubspec.yaml' || baseLower === 'pyproject.toml' ? 14 : 9;
      reasons.push('project config');
    }

    let pathHits = 0;
    for (const kw of keywords) {
      if (baseLower === kw || baseLower.startsWith(`${kw}.`)) {
        score += 32;
        pathHits += 1;
      } else if (baseLower.includes(kw)) {
        score += 20;
        pathHits += 1;
      } else if (relLower.includes(kw)) {
        score += 11;
        pathHits += 1;
      }
    }
    if (pathHits > 0) {
      reasons.push(`${pathHits} path match${pathHits === 1 ? '' : 'es'}`);
    }

    // Shallow content scan for source files when keywords are present
    if (keywords.length > 0 && file.size > 0 && file.size <= 64_000 && !pinnedSet.has(rel)) {
      const safe = resolveSafeWorkspacePath(rootDir, rel);
      if (safe.ok) {
        try {
          const fd = fs.openSync(safe.fullPath, 'r');
          const buf = Buffer.alloc(Math.min(4096, file.size));
          const read = fs.readSync(fd, buf, 0, buf.length, 0);
          fs.closeSync(fd);
          if (!buf.subarray(0, Math.min(512, read)).includes(0)) {
            const snippet = buf.subarray(0, read).toString('utf8').toLowerCase();
            let contentHits = 0;
            for (const kw of keywords) {
              if (kw.length >= 4 && snippet.includes(kw)) {
                contentHits += 1;
              }
            }
            if (contentHits > 0) {
              score += Math.min(18, contentHits * 5);
              reasons.push(`${contentHits} content match${contentHits === 1 ? '' : 'es'}`);
            }
          }
        } catch {
          // skip unreadable candidate
        }
      }
    }

    // Mild preference for concise entry/index files on empty keyword tasks
    if (score === 0 && keywords.length === 0 && /^(src\/)?(index|main|app)\./i.test(rel)) {
      score += 4;
      reasons.push('entry point');
    }

    if (score > 0) {
      scored.push({ path: rel, size: file.size, score, reasons });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.size - b.size;
  });

  const chosen: Array<{ path: string; reason: string }> = [];
  let totalBytes = 0;
  for (const item of scored) {
    if (chosen.length >= maxFiles) break;
    const isPinned = pinnedSet.has(item.path);
    if (!isPinned && totalBytes + item.size > maxTotalBytes && chosen.length > 0) {
      continue;
    }
    chosen.push({
      path: item.path,
      reason: item.reasons.join(', ') || 'relevant',
    });
    totalBytes += item.size;
  }

  const selectedPaths = chosen.map((c) => c.path);
  const reasonSummary =
    selectedPaths.length === 0
      ? 'No matching files found — sent project structure only.'
      : `Auto-selected ${selectedPaths.length} file${selectedPaths.length === 1 ? '' : 's'} based on your prompt${gitModified.size ? ' and git changes' : ''}.`;

  return {
    selectedPaths,
    reasonSummary,
    scores: chosen,
  };
}
