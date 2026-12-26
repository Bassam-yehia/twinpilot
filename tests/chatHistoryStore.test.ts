import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ChatHistoryStore,
  deriveChatPreview,
  deriveChatTitle,
  normalizeWorkspaceKey,
  sanitizeTurnsForStorage,
} from '../electron/services/chatHistoryStore';
import { TelemetryStore } from '../electron/services/telemetryStore';
import type { ChatSessionRecord, ChatTurn } from '../shared/types';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-hist-'));
}

function makeTurn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: `turn_${Math.random().toString(36).slice(2, 8)}`,
    userText: 'Explain the project layout',
    createdAt: 1_700_000_000_000,
    completedAt: 1_700_000_005_000,
    stage: 'done',
    stageDetail: 'Completed.',
    autoContext: null,
    geminiModel: 'gemini-3-flash',
    agyModel: 'gemini-helium-medium',
    geminiMarkdown: 'Here is the plan.',
    handoff: null,
    diffPreviews: [],
    selectedPaths: [],
    workSteps: [],
    assistantText: 'The project uses Electron + React + TypeScript.',
    appliedCount: 0,
    undoBatchId: null,
    error: null,
    ...overrides,
  };
}

function makeSession(overrides: Partial<ChatSessionRecord> = {}): ChatSessionRecord {
  const turns = overrides.turns ?? [makeTurn()];
  return {
    id: overrides.id ?? 'chat_1',
    title: overrides.title ?? '',
    titleLocked: overrides.titleLocked,
    workspaceRoot: overrides.workspaceRoot ?? 'C:\\Projects\\Alpha',
    workspaceName: overrides.workspaceName ?? 'Alpha',
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
    updatedAt: overrides.updatedAt ?? 1_700_000_010_000,
    turnCount: turns.length,
    preview: overrides.preview ?? '',
    combo: overrides.combo ?? 'architect-execute',
    geminiModel: overrides.geminiModel ?? 'gemini-3-flash',
    agyModel: overrides.agyModel ?? 'gemini-helium-medium',
    agyConversationId: overrides.agyConversationId ?? 'conv_abc',
    plannerConversationId: overrides.plannerConversationId ?? 'conv_plan_xyz',
    turns,
  };
}

describe('ChatHistoryStore', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('normalizes Windows workspace paths consistently', () => {
    expect(normalizeWorkspaceKey('C:/Projects/Alpha/')).toBe('c:\\projects\\alpha');
    expect(normalizeWorkspaceKey('c:\\projects\\alpha\\')).toBe('c:\\projects\\alpha');
    expect(normalizeWorkspaceKey('C:\\')).toBe('c:\\');
    expect(normalizeWorkspaceKey(null)).toBe('');
  });

  it('derives clean titles and previews', () => {
    const longPrompt =
      'Refactor   the authentication\nservice so that multi-account failover recovers smoothly without dropping the active chat';
    const title = deriveChatTitle([makeTurn({ userText: longPrompt })]);
    expect(title.length).toBeLessThanOrEqual(56);
    expect(title.endsWith('…')).toBe(true);
    expect(title.includes('\n')).toBe(false);

    const preview = deriveChatPreview([makeTurn({ assistantText: 'All   done\nwith tests passing.' })]);
    expect(preview).toBe('All done with tests passing.');
  });

  it('saves, reloads across instances, filters by workspace and search query', () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const store1 = new ChatHistoryStore(dir);

    store1.save(
      makeSession({
        id: 'chat_alpha',
        workspaceRoot: 'C:\\Projects\\Alpha',
        workspaceName: 'Alpha',
        updatedAt: 1_700_000_020_000,
        turns: [makeTurn({ userText: 'Add dark mode toggle to settings' })],
      }),
    );
    store1.save(
      makeSession({
        id: 'chat_beta',
        workspaceRoot: 'C:\\Projects\\Beta',
        workspaceName: 'Beta',
        updatedAt: 1_700_000_030_000,
        turns: [makeTurn({ userText: 'Optimize SQLite query indexing' })],
      }),
    );

    // Reload from disk using a fresh instance
    const store2 = new ChatHistoryStore(dir);
    const all = store2.list();
    expect(all.map((s) => s.id)).toEqual(['chat_beta', 'chat_alpha']);

    // Case-insensitive & slash-insensitive workspace filtering
    const alphaOnly = store2.list({ workspaceRoot: 'c:/projects/alpha/' });
    expect(alphaOnly.map((s) => s.id)).toEqual(['chat_alpha']);

    // Search query matching title/workspaceName
    expect(store2.list({ query: 'sqlite' }).map((s) => s.id)).toEqual(['chat_beta']);
    expect(store2.list({ query: 'alpha' }).map((s) => s.id)).toEqual(['chat_alpha']);

    // Full record preserves both Builder and Planner conversation IDs
    const loaded = store2.get('chat_alpha');
    expect(loaded?.agyConversationId).toBe('conv_abc');
    expect(loaded?.plannerConversationId).toBe('conv_plan_xyz');
    expect(loaded?.turns[0].userText).toBe('Add dark mode toggle to settings');
  });

  it('preserves locked manual titles across subsequent saves and deletes cleanly', () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const store = new ChatHistoryStore(dir);

    store.save(
      makeSession({
        id: 'chat_r',
        turns: [makeTurn({ userText: 'Original prompt text' })],
      }),
    );
    const renamed = store.rename('chat_r', 'Auth Refactor');
    expect(renamed?.title).toBe('Auth Refactor');
    expect(renamed?.titleLocked).toBe(true);

    // Subsequent auto-save without titleLocked must keep the renamed title
    const resaved = store.save(
      makeSession({
        id: 'chat_r',
        title: '',
        turns: [
          makeTurn({ userText: 'Original prompt text' }),
          makeTurn({ id: 'turn_2', userText: 'Follow-up question' }),
        ],
      }),
    );
    expect(resaved.title).toBe('Auth Refactor');
    expect(resaved.turnCount).toBe(2);

    expect(store.delete('chat_r')).toBe(true);
    expect(store.list()).toEqual([]);
    expect(store.get('chat_r')).toBeNull();
  });

  it('sanitizes large payloads and normalizes stale running turns on load', () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const huge = 'x'.repeat(80_000);
    const sanitized = sanitizeTurnsForStorage([
      makeTurn({
        geminiMarkdown: huge,
        assistantText: huge,
        diffPreviews: [
          {
            id: 'd1',
            path: 'src/a.ts',
            status: 'modify',
            unifiedDiff: huge,
            additions: 1,
            deletions: 1,
            originalContent: huge,
            newContent: huge,
          },
        ],
      }),
    ]);

    expect(sanitized[0].geminiMarkdown.length).toBe(60_000);
    expect(sanitized[0].assistantText.length).toBe(60_000);
    expect(sanitized[0].diffPreviews[0].unifiedDiff.length).toBe(16_000);
    expect(sanitized[0].diffPreviews[0].originalContent).toBe('');
    expect(sanitized[0].diffPreviews[0].newContent).toBe('');

    const store = new ChatHistoryStore(dir);
    store.save(
      makeSession({
        id: 'chat_crashed',
        turns: [
          makeTurn({
            stage: 'agy_executing',
            completedAt: undefined,
            workSteps: [
              {
                id: 's1',
                phase: 'working',
                title: 'Editing file',
                status: 'running',
                timestamp: 1,
              },
            ],
          }),
        ],
      }),
    );

    const loaded = store.get('chat_crashed');
    expect(loaded?.turns[0].stage).toBe('error');
    expect(loaded?.turns[0].workSteps[0].status).toBe('error');
    expect(loaded?.turns[0].completedAt).toBeDefined();
  });

  it('recovers gracefully from a corrupted index.json', () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const histDir = path.join(dir, 'history');
    fs.mkdirSync(histDir, { recursive: true });
    fs.writeFileSync(path.join(histDir, 'index.json'), '{not valid json', 'utf8');

    const store = new ChatHistoryStore(dir);
    expect(store.list()).toEqual([]);
    const saved = store.save(makeSession({ id: 'chat_ok' }));
    expect(saved.id).toBe('chat_ok');
    expect(store.list().length).toBe(1);
  });
});

describe('TelemetryStore workspace management', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('migrates recentWorkspaces, supports pin/unpin, close, and safe remove', () => {
    const userData = makeTempDir();
    const realWsA = makeTempDir();
    const realWsB = makeTempDir();
    dirs.push(userData, realWsA, realWsB);

    // Seed a legacy v1.4.2 state file without savedWorkspaces
    fs.writeFileSync(
      path.join(userData, 'twinpilot-state.json'),
      JSON.stringify({
        settings: {
          workspaceRoot: realWsA,
          recentWorkspaces: [realWsA, realWsB],
        },
        telemetry: {},
      }),
      'utf8',
    );

    let clock = 1_000;
    const store = new TelemetryStore(userData, () => ++clock);

    const initial = store.getSavedWorkspaces();
    expect(initial.length).toBe(2);
    expect(initial[0].path).toBe(realWsA);
    expect(initial[0].exists).toBe(true);

    // Pin B so it sorts before A even when A is more recent
    const afterPin = store.togglePinWorkspace(realWsB);
    expect(afterPin[0].path).toBe(realWsB);
    expect(afterPin[0].pinned).toBe(true);

    // Open A again — B stays first because it's pinned
    const opened = store.openWorkspace(realWsA);
    expect(opened.workspaces[0].path).toBe(realWsB);
    expect(opened.settings.workspaceRoot).toBe(realWsA);

    // Removing A clears workspaceRoot but does NOT delete the folder on disk
    const removed = store.removeSavedWorkspace(realWsA);
    expect(removed.settings.workspaceRoot).toBeNull();
    expect(removed.workspaces.map((w) => w.path)).toEqual([realWsB]);
    expect(fs.existsSync(realWsA)).toBe(true);

    // Close clears active workspace while keeping B saved
    store.openWorkspace(realWsB);
    const closed = store.closeWorkspace();
    expect(closed.settings.workspaceRoot).toBeNull();
    expect(closed.workspaces.map((w) => w.path)).toEqual([realWsB]);
  });

  it('protects pinned workspaces from the 16-item cap', () => {
    const userData = makeTempDir();
    dirs.push(userData);
    let clock = 1_000;
    const store = new TelemetryStore(userData, () => ++clock);

    const pinnedPath = 'C:\\Pinned\\CoreProject';
    store.openWorkspace(pinnedPath);
    store.togglePinWorkspace(pinnedPath);

    for (let i = 0; i < 20; i += 1) {
      store.openWorkspace(`C:\\Work\\Project_${i}`);
    }

    const list = store.getSavedWorkspaces();
    expect(list.length).toBe(16);
    expect(list[0].path).toBe(pinnedPath);
    expect(list[0].pinned).toBe(true);
  });
});
