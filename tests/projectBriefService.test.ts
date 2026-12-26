import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_RULES,
  ProjectBriefService,
  detectProjectStack,
  formatBriefForPrompt,
  generateProjectBrief,
  replaceRecentWorkSection,
} from '../electron/services/projectBriefService';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d && fs.existsSync(d)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

describe('projectBriefService', () => {
  it('detects project stack and scripts from manifests', () => {
    const project = makeTempDir('tp-proj-');
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({
        name: 'demo-studio',
        version: '1.2.3',
        scripts: { dev: 'vite', test: 'vitest run' },
        dependencies: { react: '^19.0.0' },
        devDependencies: { electron: '^34.0.0', typescript: '^5.7.0', vitest: '^3.0.0' },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(project, 'DESIGN.md'), '# Design Contract\nQuiet dark UI.', 'utf8');

    const detected = detectProjectStack(project);
    expect(detected.stack).toContain('Electron');
    expect(detected.stack).toContain('React');
    expect(detected.stack).toContain('TypeScript');
    expect(detected.stack).toContain('Vitest');
    expect(detected.manifestSummary.join(' ')).toContain('demo-studio');

    const gen = generateProjectBrief(project, null, {
      isGitRepo: true,
      branch: 'main',
      statusLines: ['M src/App.tsx'],
      diffText: '',
    });
    expect(gen.briefMarkdown).toContain('# Project Brief —');
    expect(gen.briefMarkdown).toContain('Design Contract (excerpt)');
    expect(gen.briefMarkdown).toContain('Branch: `main`');
    expect(gen.briefMarkdown).toContain('M src/App.tsx');
  });

  it('persists brief & rules, updates recent work without losing manual edits, and supports optional .twinpilot mirror', () => {
    const userData = makeTempDir('tp-userdata-');
    const project = makeTempDir('tp-repo-');
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'sample' }), 'utf8');

    const svc = new ProjectBriefService(userData);
    const created = svc.getOrCreate(project, null, 'a@example.com');
    expect(created).not.toBeNull();
    expect(created!.rulesMarkdown).toBe(DEFAULT_PROJECT_RULES);
    expect(fs.existsSync(path.join(project, '.twinpilot'))).toBe(false);

    const edited = svc.saveBrief(
      project,
      '# Project Brief — sample\n\nCustom architecture note.\n\n## Recent Work & Decisions\n_old_\n',
    );
    expect(edited!.briefMarkdown).toContain('Custom architecture note.');

    const updated = svc.recordCompletedTurn(
      project,
      {
        turnId: 't1',
        timestamp: 1700000000000,
        userRequest: 'Add retry helper',
        outcome: 'Implemented with unit tests',
        touchedFiles: ['src/retry.ts'],
      },
      'a@example.com',
    );
    expect(updated!.briefMarkdown).toContain('Custom architecture note.');
    expect(updated!.briefMarkdown).toContain('Add retry helper');
    expect(updated!.briefMarkdown).toContain('src/retry.ts');

    const mirrored = svc.setSyncToFolder(project, true);
    expect(mirrored!.meta.syncToProjectFolder).toBe(true);
    expect(fs.existsSync(path.join(project, '.twinpilot', 'brief.md'))).toBe(true);
    expect(fs.existsSync(path.join(project, '.twinpilot', 'rules.md'))).toBe(true);
  });

  it('prepares account-switch handoff and clears pending flag cleanly', () => {
    const userData = makeTempDir('tp-userdata-');
    const project = makeTempDir('tp-repo-');
    fs.writeFileSync(path.join(project, 'README.md'), '# Sample README', 'utf8');

    const svc = new ProjectBriefService(userData);
    const handoff = svc.prepareAccountSwitchHandoff(project, 'first@gmail.com', [
      {
        turnId: 'turn_1',
        timestamp: 1700000001000,
        userRequest: 'Fix login redirect',
        outcome: 'Updated callback handler',
        touchedFiles: ['src/auth.ts'],
      },
    ]);
    expect(handoff!.meta.accountHandoffPending).toBe(true);
    expect(handoff!.meta.handoffFromEmail).toBe('first@gmail.com');

    const formatted = formatBriefForPrompt(handoff, { maxChars: 2400 });
    expect(formatted.rulesBlock).toContain('Project Rules');
    expect(formatted.handoffBlock).toContain('first@gmail.com');
    expect(formatted.handoffBlock).toContain('Fix login redirect');
    expect(
      formatted.rulesBlock.length + formatted.handoffBlock.length + formatted.briefBlock.length,
    ).toBeLessThanOrEqual(2420);

    svc.clearHandoffPending(project, 'second@gmail.com');
    const after = svc.getOrCreate(project);
    expect(after!.meta.accountHandoffPending).toBe(false);
    expect(after!.meta.lastAccountEmail).toBe('second@gmail.com');
  });

  it('replaces only the Recent Work section cleanly', () => {
    const md = '# Title\n\nKeep me.\n\n## Recent Work & Decisions\n- old item\n';
    const next = replaceRecentWorkSection(md, [
      {
        turnId: 't2',
        timestamp: 1700000002000,
        userRequest: 'New item',
        outcome: 'Done',
        touchedFiles: [],
      },
    ]);
    expect(next).toContain('Keep me.');
    expect(next).toContain('New item');
    expect(next).not.toContain('old item');
  });
});
