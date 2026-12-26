import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SafePatchManager,
  estimateTokens,
  previewDirectApply,
  resolveSafeWorkspacePath,
  scanWorkspaceTree,
} from '../electron/services/workspaceService';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('workspaceService', () => {
  it('blocks path traversal and absolute escapes', () => {
    const root = makeTempDir();
    expect(resolveSafeWorkspacePath(root, '../secret.txt').ok).toBe(false);
    expect(resolveSafeWorkspacePath(root, 'a/../../outside.ts').ok).toBe(false);
    expect(resolveSafeWorkspacePath(root, path.join(os.tmpdir(), 'other.ts')).ok).toBe(false);
    const valid = resolveSafeWorkspacePath(root, 'src/hello.ts');
    expect(valid.ok).toBe(true);
  });

  it('ignores node_modules and dist when scanning tree', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'src', 'index.ts'), 'export {};\n');
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), '');
    fs.writeFileSync(path.join(root, 'dist', 'bundle.js'), '');

    const tree = scanWorkspaceTree(root);
    expect(tree.map((n) => n.name)).toEqual(['src']);
  });

  it('estimates tokens cleanly', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('a'.repeat(100))).toBe(25);
  });

  it('previews diffs, safely applies new & modified files, rejects unsafe paths, and undoes cleanly', () => {
    const root = makeTempDir();
    const existingPath = path.join(root, 'src', 'app.ts');
    fs.mkdirSync(path.dirname(existingPath), { recursive: true });
    fs.writeFileSync(existingPath, 'export const v = 1;\n', 'utf8');

    const blocks = [
      {
        id: '1',
        path: 'src/app.ts',
        language: 'ts',
        content: 'export const v = 2;\n',
        isDiff: false,
        sourceHint: 'heading' as const,
      },
      {
        id: '2',
        path: 'src/new.ts',
        language: 'ts',
        content: 'export const created = true;\n',
        isDiff: false,
        sourceHint: 'heading' as const,
      },
      {
        id: '3',
        path: '../escape.ts',
        language: 'ts',
        content: 'evil\n',
        isDiff: false,
        sourceHint: 'heading' as const,
      },
    ];

    const previews = previewDirectApply(root, blocks);
    expect(previews[0].status).toBe('modify');
    expect(previews[0].additions).toBe(1);
    expect(previews[0].deletions).toBe(1);
    expect(previews[1].status).toBe('create');
    expect(previews[2].status).toBe('unsafe');

    const manager = new SafePatchManager();
    const res = manager.apply(root, blocks);
    expect(res.ok).toBe(true);
    expect(res.appliedPaths).toEqual(['src/app.ts', 'src/new.ts']);
    expect(res.skipped).toHaveLength(1);
    expect(fs.readFileSync(existingPath, 'utf8')).toBe('export const v = 2;\n');
    expect(fs.existsSync(path.join(root, 'src', 'new.ts'))).toBe(true);

    const undone = manager.undo(root, res.batchId!);
    expect(undone.ok).toBe(true);
    expect(undone.restored).toEqual(['src/app.ts']);
    expect(undone.removed).toEqual(['src/new.ts']);
    expect(fs.readFileSync(existingPath, 'utf8')).toBe('export const v = 1;\n');
    expect(fs.existsSync(path.join(root, 'src', 'new.ts'))).toBe(false);
  });
});
