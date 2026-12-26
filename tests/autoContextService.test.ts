import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { selectAutomaticContext } from '../electron/services/autoContextService';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-autoctx-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('selectAutomaticContext', () => {
  it('ranks files matching prompt keywords, git-modified files, and root config automatically', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'src', 'auth'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src', 'billing'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules', 'auth-lib'), { recursive: true });

    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"demo"}\n');
    fs.writeFileSync(
      path.join(root, 'src', 'auth', 'login.ts'),
      'export function handleLogin() { return "token"; }\n',
    );
    fs.writeFileSync(
      path.join(root, 'src', 'auth', 'session.ts'),
      'export function refreshLoginSession() { return true; }\n',
    );
    fs.writeFileSync(
      path.join(root, 'src', 'billing', 'invoice.ts'),
      'export function createInvoice() { return 10; }\n',
    );
    fs.writeFileSync(
      path.join(root, 'node_modules', 'auth-lib', 'index.js'),
      'module.exports = {};\n',
    );

    const res = selectAutomaticContext(
      root,
      'Fix login token validation bug in auth',
      [' M src/billing/invoice.ts'],
      { maxFiles: 4 },
    );

    expect(res.selectedPaths).toContain('src/auth/login.ts');
    expect(res.selectedPaths).toContain('src/billing/invoice.ts');
    expect(res.selectedPaths).toContain('package.json');
    expect(res.selectedPaths.some((p) => p.includes('node_modules'))).toBe(false);
    expect(res.selectedPaths.length).toBeLessThanOrEqual(4);
  });

  it('respects pinned files and ignores binary/lock files', () => {
    const root = makeTempDir();
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{"lock":true}');
    fs.writeFileSync(path.join(root, 'notes.md'), 'general notes');
    fs.writeFileSync(path.join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));

    const res = selectAutomaticContext(root, 'update notes', [], {
      pinnedPaths: ['notes.md'],
    });
    expect(res.selectedPaths).toContain('notes.md');
    expect(res.selectedPaths).not.toContain('package-lock.json');
    expect(res.selectedPaths).not.toContain('logo.png');
  });

  it('enforces maxTotalBytes budget while keeping pinned files', () => {
    const root = makeTempDir();
    fs.writeFileSync(path.join(root, 'a.ts'), `// widget\n${'x'.repeat(2000)}`);
    fs.writeFileSync(path.join(root, 'b.ts'), `// widget\n${'y'.repeat(2000)}`);
    fs.writeFileSync(path.join(root, 'c.ts'), `// widget\n${'z'.repeat(2000)}`);

    const res = selectAutomaticContext(root, 'widget', [], {
      maxFiles: 5,
      maxTotalBytes: 2500,
    });
    expect(res.selectedPaths.length).toBe(1);
  });
});
