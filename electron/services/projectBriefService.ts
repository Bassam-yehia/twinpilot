import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type {
  BriefTurnSummary,
  GitSummary,
  ProjectBriefData,
  ProjectBriefMeta,
} from '../../shared/types';
import { getWorkspaceBasename, normalizeWorkspaceKey } from './chatHistoryStore';
import { flattenTreePaths, scanWorkspaceTree } from './workspaceService';

export const DEFAULT_PROJECT_RULES = `# Project Rules
- Keep code changes surgical and preserve existing working behavior.
- Follow the project's existing architecture, naming, and UI conventions.
- Run typecheck or tests after making changes and report exact results.
- Ask before deleting files, resetting git state, or adding heavy dependencies.
`;

const RECENT_WORK_HEADING = '## Recent Work & Decisions';
const MAX_RECENT_TURNS = 6;
const MAX_DOC_EXCERPT_CHARS = 1200;
const MAX_BRIEF_TOTAL_CHARS = 6500;
const MAX_INJECTED_TOTAL_CHARS = 8000;

export function getProjectHash(projectPath: string): string {
  const normalized = normalizeWorkspaceKey(projectPath);
  return createHash('sha256').update(normalized).digest('hex').slice(0, 12);
}

export function detectProjectStack(projectPath: string): {
  stack: string[];
  manifestSummary: string[];
} {
  const stack: string[] = [];
  const manifestSummary: string[] = [];

  const addUnique = (label: string) => {
    if (!stack.includes(label)) stack.push(label);
  };

  const pkgPath = path.join(projectPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        name?: string;
        version?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
      };
      if (pkg.name) {
        manifestSummary.push(
          `Package: \`${pkg.name}\`${pkg.version ? ` v${pkg.version}` : ''}`,
        );
      }
      if ('electron' in deps) addUnique('Electron');
      if ('next' in deps) addUnique('Next.js');
      else if ('react' in deps) addUnique('React');
      if ('vue' in deps) addUnique('Vue');
      if ('svelte' in deps) addUnique('Svelte');
      if ('vite' in deps) addUnique('Vite');
      if ('typescript' in deps || fs.existsSync(path.join(projectPath, 'tsconfig.json'))) {
        addUnique('TypeScript');
      } else {
        addUnique('Node.js');
      }
      if ('tailwindcss' in deps) addUnique('Tailwind CSS');
      if ('vitest' in deps) addUnique('Vitest');
      else if ('jest' in deps) addUnique('Jest');

      const scriptNames = Object.keys(pkg.scripts ?? {}).slice(0, 10);
      if (scriptNames.length > 0) {
        manifestSummary.push(`Scripts: ${scriptNames.map((s) => `\`${s}\``).join(', ')}`);
      }
    } catch {
      addUnique('Node.js');
    }
  }

  if (fs.existsSync(path.join(projectPath, 'project.godot'))) {
    addUnique('Godot');
    manifestSummary.push('Engine: Godot (`project.godot` detected)');
  }
  if (fs.existsSync(path.join(projectPath, 'pubspec.yaml'))) {
    addUnique('Flutter');
    manifestSummary.push('Framework: Flutter (`pubspec.yaml` detected)');
  }
  if (fs.existsSync(path.join(projectPath, 'pyproject.toml'))) {
    addUnique('Python');
    manifestSummary.push('Language: Python (`pyproject.toml` detected)');
  }
  if (fs.existsSync(path.join(projectPath, 'Cargo.toml'))) {
    addUnique('Rust');
    manifestSummary.push('Language: Rust (`Cargo.toml` detected)');
  }
  if (fs.existsSync(path.join(projectPath, 'go.mod'))) {
    addUnique('Go');
    manifestSummary.push('Language: Go (`go.mod` detected)');
  }

  return {
    stack: stack.slice(0, 8),
    manifestSummary,
  };
}

function readShortExcerpt(filePath: string, maxChars = MAX_DOC_EXCERPT_CHARS): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    if (raw.length <= maxChars) return raw;
    return `${raw.slice(0, maxChars).trimEnd()}\n... [excerpt truncated]`;
  } catch {
    return null;
  }
}

function formatShortTimestamp(ts: number): string {
  try {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  } catch {
    return '';
  }
}

export function renderRecentTurnsSection(turns: BriefTurnSummary[]): string {
  const lines: string[] = [RECENT_WORK_HEADING];
  if (!turns || turns.length === 0) {
    lines.push('_No completed tasks recorded yet. Updates automatically as you work._');
    return lines.join('\n');
  }
  const latest = turns.slice(-MAX_RECENT_TURNS);
  for (const t of latest) {
    const req = t.userRequest.replace(/\s+/g, ' ').trim().slice(0, 140);
    const out = t.outcome.replace(/\s+/g, ' ').trim().slice(0, 200);
    const files =
      t.touchedFiles.length > 0
        ? ` — Files: ${t.touchedFiles.slice(0, 5).map((f) => `\`${f}\``).join(', ')}${t.touchedFiles.length > 5 ? ` (+${t.touchedFiles.length - 5} more)` : ''}`
        : '';
    const stamp = formatShortTimestamp(t.timestamp);
    lines.push(`- ${stamp ? `[${stamp}] ` : ''}**${req}**${out ? `: ${out}` : ''}${files}`);
  }
  return lines.join('\n');
}

export function replaceRecentWorkSection(
  existingMarkdown: string,
  turns: BriefTurnSummary[],
): string {
  const rendered = renderRecentTurnsSection(turns);
  const idx = existingMarkdown.indexOf(RECENT_WORK_HEADING);
  if (idx >= 0) {
    const before = existingMarkdown.slice(0, idx).trimEnd();
    return `${before}\n\n${rendered}\n`;
  }
  const trimmed = existingMarkdown.trimEnd();
  return `${trimmed}\n\n${rendered}\n`;
}

export function generateProjectBrief(
  projectPath: string,
  existingMeta?: Partial<ProjectBriefMeta> | null,
  gitSummary?: GitSummary | null,
): { briefMarkdown: string; detectedStack: string[] } {
  const projectName = getWorkspaceBasename(projectPath) || projectPath;
  const { stack, manifestSummary } = detectProjectStack(projectPath);

  const sections: string[] = [`# Project Brief — ${projectName}`];

  if (stack.length > 0 || manifestSummary.length > 0) {
    const lines = ['## Overview & Stack'];
    if (stack.length > 0) {
      lines.push(`Detected stack: ${stack.join(', ')}`);
    }
    for (const item of manifestSummary) {
      lines.push(`- ${item}`);
    }
    sections.push(lines.join('\n'));
  }

  const tree = scanWorkspaceTree(projectPath, 2);
  const treeLines = flattenTreePaths(tree, 40);
  if (treeLines.length > 0) {
    sections.push(
      `## Project Structure (top levels)\n\`\`\`text\n${treeLines.join('\n')}\n\`\`\``,
    );
  }

  if (gitSummary?.isGitRepo) {
    const gitLines = [`## Git Status`];
    if (gitSummary.branch) gitLines.push(`Branch: \`${gitSummary.branch}\``);
    if (gitSummary.statusLines.length > 0) {
      gitLines.push('Modified files:');
      gitLines.push(
        ...gitSummary.statusLines.slice(0, 15).map((l) => `- \`${l.trim()}\``),
      );
    } else {
      gitLines.push('Working tree clean.');
    }
    sections.push(gitLines.join('\n'));
  }

  const docCandidates = [
    { file: 'DESIGN.md', heading: 'Design Contract (excerpt)' },
    { file: 'AGENTS.md', heading: 'Agent Guidelines (excerpt)' },
    { file: 'README.md', heading: 'README (excerpt)' },
    { file: '.cursorrules', heading: 'Cursor Rules (excerpt)' },
  ];
  for (const doc of docCandidates) {
    const excerpt = readShortExcerpt(path.join(projectPath, doc.file), 950);
    if (excerpt) {
      sections.push(`## ${doc.heading}\n${excerpt}`);
    }
  }

  const recentTurns = Array.isArray(existingMeta?.recentTurns) ? existingMeta!.recentTurns! : [];
  let base = sections.join('\n\n');
  const recentSection = renderRecentTurnsSection(recentTurns);

  const budgetForBase = Math.max(1200, MAX_BRIEF_TOTAL_CHARS - recentSection.length - 4);
  if (base.length > budgetForBase) {
    base = `${base.slice(0, budgetForBase).trimEnd()}\n... [brief trimmed]`;
  }

  return {
    briefMarkdown: `${base}\n\n${recentSection}\n`,
    detectedStack: stack,
  };
}

export function formatBriefForPrompt(
  data: ProjectBriefData | null,
  options?: { includeFullBrief?: boolean; maxChars?: number },
): {
  rulesBlock: string;
  briefBlock: string;
  handoffBlock: string;
} {
  if (!data) {
    return { rulesBlock: '', briefBlock: '', handoffBlock: '' };
  }
  const maxChars = options?.maxChars ?? MAX_INJECTED_TOTAL_CHARS;
  const includeFullBrief = options?.includeFullBrief !== false;

  const rulesRaw = data.rulesMarkdown.trim();
  const rulesBlock = rulesRaw ? rulesRaw.slice(0, Math.min(2000, Math.floor(maxChars * 0.3))) : '';

  let handoffBlock = '';
  if (data.meta.accountHandoffPending) {
    const fromLabel = data.meta.handoffFromEmail || 'previous Google account';
    const lines = [
      `This conversation just switched from ${fromLabel} to a new Google account.`,
      `Use the Project Rules, Project Brief, and Recent Work below to stay fully aligned without asking the user to repeat project context.`,
    ];
    if (data.meta.recentTurns.length > 0) {
      lines.push('');
      lines.push(renderRecentTurnsSection(data.meta.recentTurns));
    }
    handoffBlock = lines.join('\n').slice(0, 2200);
  }

  let briefBlock = '';
  if (includeFullBrief) {
    const remaining = Math.max(
      800,
      maxChars - rulesBlock.length - handoffBlock.length,
    );
    const briefRaw = data.briefMarkdown.trim();
    if (briefRaw) {
      briefBlock =
        briefRaw.length > remaining
          ? `${briefRaw.slice(0, remaining).trimEnd()}\n... [brief trimmed]`
          : briefRaw;
    }
  }

  return { rulesBlock, briefBlock, handoffBlock };
}

export class ProjectBriefService {
  private projectsRootDir: string;

  constructor(userDataDir: string) {
    this.projectsRootDir = path.join(userDataDir, 'projects');
  }

  private getStorageDir(projectPath: string): string {
    return path.join(this.projectsRootDir, getProjectHash(projectPath));
  }

  private readMeta(storageDir: string, projectPath: string): ProjectBriefMeta | null {
    const metaPath = path.join(storageDir, 'meta.json');
    if (!fs.existsSync(metaPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<ProjectBriefMeta>;
      return {
        projectPath: parsed.projectPath || projectPath,
        projectName: parsed.projectName || getWorkspaceBasename(projectPath) || projectPath,
        detectedStack: Array.isArray(parsed.detectedStack) ? parsed.detectedStack : [],
        generatedAt: typeof parsed.generatedAt === 'number' ? parsed.generatedAt : Date.now(),
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        lastAccountEmail: parsed.lastAccountEmail ?? null,
        syncToProjectFolder: Boolean(parsed.syncToProjectFolder),
        accountHandoffPending: Boolean(parsed.accountHandoffPending),
        handoffFromEmail: parsed.handoffFromEmail ?? null,
        recentTurns: Array.isArray(parsed.recentTurns) ? parsed.recentTurns : [],
      };
    } catch {
      return null;
    }
  }

  private writeFiles(
    storageDir: string,
    projectPath: string,
    briefMarkdown: string,
    rulesMarkdown: string,
    meta: ProjectBriefMeta,
  ): ProjectBriefData {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.writeFileSync(path.join(storageDir, 'brief.md'), briefMarkdown, 'utf8');
    fs.writeFileSync(path.join(storageDir, 'rules.md'), rulesMarkdown, 'utf8');
    fs.writeFileSync(path.join(storageDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

    let repoMirrorDir: string | null = null;
    if (meta.syncToProjectFolder && fs.existsSync(projectPath)) {
      try {
        repoMirrorDir = path.join(projectPath, '.twinpilot');
        fs.mkdirSync(repoMirrorDir, { recursive: true });
        fs.writeFileSync(path.join(repoMirrorDir, 'brief.md'), briefMarkdown, 'utf8');
        fs.writeFileSync(path.join(repoMirrorDir, 'rules.md'), rulesMarkdown, 'utf8');
      } catch {
        repoMirrorDir = null;
      }
    }

    return {
      projectPath,
      briefMarkdown,
      rulesMarkdown,
      meta,
      storageDir,
      repoMirrorDir,
    };
  }

  getOrCreate(
    projectPath: string | null | undefined,
    gitSummary?: GitSummary | null,
    accountEmail?: string | null,
  ): ProjectBriefData | null {
    const trimmed = String(projectPath ?? '').trim();
    if (!trimmed || !fs.existsSync(trimmed)) return null;

    const storageDir = this.getStorageDir(trimmed);
    const briefPath = path.join(storageDir, 'brief.md');
    const rulesPath = path.join(storageDir, 'rules.md');
    const existingMeta = this.readMeta(storageDir, trimmed);

    if (existingMeta && fs.existsSync(briefPath) && fs.existsSync(rulesPath)) {
      const briefMarkdown = fs.readFileSync(briefPath, 'utf8');
      const rulesMarkdown = fs.readFileSync(rulesPath, 'utf8');
      const repoMirrorDir = existingMeta.syncToProjectFolder
        ? path.join(trimmed, '.twinpilot')
        : null;
      return {
        projectPath: trimmed,
        briefMarkdown,
        rulesMarkdown,
        meta: existingMeta,
        storageDir,
        repoMirrorDir,
      };
    }

    return this.refreshBrief(trimmed, gitSummary, accountEmail);
  }

  refreshBrief(
    projectPath: string | null | undefined,
    gitSummary?: GitSummary | null,
    accountEmail?: string | null,
  ): ProjectBriefData | null {
    const trimmed = String(projectPath ?? '').trim();
    if (!trimmed || !fs.existsSync(trimmed)) return null;

    const storageDir = this.getStorageDir(trimmed);
    const existingMeta = this.readMeta(storageDir, trimmed);
    const rulesPath = path.join(storageDir, 'rules.md');
    const rulesMarkdown = fs.existsSync(rulesPath)
      ? fs.readFileSync(rulesPath, 'utf8')
      : DEFAULT_PROJECT_RULES;

    const now = Date.now();
    const { briefMarkdown, detectedStack } = generateProjectBrief(
      trimmed,
      existingMeta,
      gitSummary,
    );

    const meta: ProjectBriefMeta = {
      projectPath: trimmed,
      projectName: getWorkspaceBasename(trimmed) || trimmed,
      detectedStack,
      generatedAt: now,
      updatedAt: now,
      lastAccountEmail: accountEmail ?? existingMeta?.lastAccountEmail ?? null,
      syncToProjectFolder: existingMeta?.syncToProjectFolder ?? false,
      accountHandoffPending: existingMeta?.accountHandoffPending ?? false,
      handoffFromEmail: existingMeta?.handoffFromEmail ?? null,
      recentTurns: existingMeta?.recentTurns ?? [],
    };

    return this.writeFiles(storageDir, trimmed, briefMarkdown, rulesMarkdown, meta);
  }

  saveBrief(projectPath: string, markdown: string): ProjectBriefData | null {
    const current = this.getOrCreate(projectPath);
    if (!current) return null;
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      updatedAt: Date.now(),
    };
    return this.writeFiles(
      current.storageDir,
      current.projectPath,
      String(markdown ?? ''),
      current.rulesMarkdown,
      nextMeta,
    );
  }

  saveRules(projectPath: string, markdown: string): ProjectBriefData | null {
    const current = this.getOrCreate(projectPath);
    if (!current) return null;
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      updatedAt: Date.now(),
    };
    return this.writeFiles(
      current.storageDir,
      current.projectPath,
      current.briefMarkdown,
      String(markdown ?? ''),
      nextMeta,
    );
  }

  setSyncToFolder(projectPath: string, enabled: boolean): ProjectBriefData | null {
    const current = this.getOrCreate(projectPath);
    if (!current) return null;
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      syncToProjectFolder: Boolean(enabled),
      updatedAt: Date.now(),
    };
    return this.writeFiles(
      current.storageDir,
      current.projectPath,
      current.briefMarkdown,
      current.rulesMarkdown,
      nextMeta,
    );
  }

  recordCompletedTurn(
    projectPath: string,
    summary: BriefTurnSummary,
    accountEmail?: string | null,
  ): ProjectBriefData | null {
    const current = this.getOrCreate(projectPath);
    if (!current) return null;

    const dedup = current.meta.recentTurns.filter((t) => t.turnId !== summary.turnId);
    const nextTurns = [...dedup, summary].slice(-MAX_RECENT_TURNS);
    const nextBrief = replaceRecentWorkSection(current.briefMarkdown, nextTurns);
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      updatedAt: Date.now(),
      lastAccountEmail: accountEmail ?? current.meta.lastAccountEmail,
      recentTurns: nextTurns,
    };

    return this.writeFiles(
      current.storageDir,
      current.projectPath,
      nextBrief,
      current.rulesMarkdown,
      nextMeta,
    );
  }

  prepareAccountSwitchHandoff(
    projectPath: string | null | undefined,
    previousEmail: string | null,
    recentTurns?: BriefTurnSummary[],
    gitSummary?: GitSummary | null,
  ): ProjectBriefData | null {
    const trimmed = String(projectPath ?? '').trim();
    if (!trimmed || !fs.existsSync(trimmed)) return null;

    const current = this.getOrCreate(trimmed, gitSummary, previousEmail);
    if (!current) return null;

    let mergedTurns = current.meta.recentTurns;
    if (Array.isArray(recentTurns) && recentTurns.length > 0) {
      const byId = new Map<string, BriefTurnSummary>();
      for (const t of [...current.meta.recentTurns, ...recentTurns]) {
        byId.set(t.turnId, t);
      }
      mergedTurns = Array.from(byId.values())
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-MAX_RECENT_TURNS);
    }

    const updatedBrief = replaceRecentWorkSection(current.briefMarkdown, mergedTurns);
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      updatedAt: Date.now(),
      lastAccountEmail: previousEmail ?? current.meta.lastAccountEmail,
      accountHandoffPending: true,
      handoffFromEmail: previousEmail,
      recentTurns: mergedTurns,
    };

    return this.writeFiles(
      current.storageDir,
      current.projectPath,
      updatedBrief,
      current.rulesMarkdown,
      nextMeta,
    );
  }

  clearHandoffPending(projectPath: string | null | undefined, newEmail?: string | null): void {
    const trimmed = String(projectPath ?? '').trim();
    if (!trimmed || !fs.existsSync(trimmed)) return;
    const current = this.getOrCreate(trimmed);
    if (!current) return;
    if (!current.meta.accountHandoffPending && (!newEmail || current.meta.lastAccountEmail === newEmail)) {
      return;
    }
    const nextMeta: ProjectBriefMeta = {
      ...current.meta,
      accountHandoffPending: false,
      handoffFromEmail: null,
      lastAccountEmail: newEmail ?? current.meta.lastAccountEmail,
      updatedAt: Date.now(),
    };
    this.writeFiles(
      current.storageDir,
      current.projectPath,
      current.briefMarkdown,
      current.rulesMarkdown,
      nextMeta,
    );
  }
}
