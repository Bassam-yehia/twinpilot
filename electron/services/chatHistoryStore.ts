import fs from 'node:fs';
import path from 'node:path';
import type {
  ChatSessionRecord,
  ChatSessionSummary,
  ChatTurn,
  PipelineStage,
} from '../../shared/types';

const MAX_SESSIONS = 100;
const MAX_TITLE_LEN = 56;
const MAX_PREVIEW_LEN = 96;
const MAX_MARKDOWN_LEN = 60_000;
const MAX_HANDOFF_RAW_LEN = 40_000;
const MAX_STEP_DETAIL_LEN = 2_000;
const MAX_DIFF_LEN = 16_000;

const ACTIVE_STAGES: ReadonlySet<PipelineStage> = new Set([
  'packing',
  'gemini_thinking',
  'parsing',
  'agy_executing',
  'reviewing',
]);

export function normalizeWorkspaceKey(p: string | null | undefined): string {
  if (!p) return '';
  let normalized = p.trim().replace(/\//g, '\\');
  // Preserve drive root backslash (e.g. "C:\") while trimming trailing separators
  while (normalized.length > 1 && normalized.endsWith('\\')) {
    if (/^[a-zA-Z]:\\$/.test(normalized)) break;
    normalized = normalized.slice(0, -1);
  }
  if (process.platform === 'win32' || /^[a-zA-Z]:/.test(normalized)) {
    return normalized.toLowerCase();
  }
  return normalized;
}

export function getWorkspaceBasename(p: string | null | undefined): string | null {
  if (!p || !p.trim()) return null;
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : p;
}

function collapseAndTruncate(text: string, maxLen: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function deriveChatTitle(turns: ChatTurn[], fallback = 'New Chat'): string {
  const firstUser = turns.find((t) => t.userText && t.userText.trim().length > 0)?.userText;
  if (!firstUser) return fallback;
  return collapseAndTruncate(firstUser, MAX_TITLE_LEN) || fallback;
}

export function deriveChatPreview(turns: ChatTurn[]): string {
  if (turns.length === 0) return '';
  const latest = turns[turns.length - 1];
  const candidate =
    (latest.assistantText && latest.assistantText.trim()) ||
    (latest.userText && latest.userText.trim()) ||
    '';
  return collapseAndTruncate(candidate, MAX_PREVIEW_LEN);
}

function capString(value: string | undefined | null, maxLen: number): string {
  if (!value) return '';
  if (value.length <= maxLen) return value;
  return value.slice(0, maxLen);
}

export function sanitizeTurnsForStorage(turns: ChatTurn[]): ChatTurn[] {
  return turns.map((turn) => ({
    ...turn,
    attachments: Array.isArray(turn.attachments)
      ? turn.attachments.slice(0, 16).map((a) => ({
          id: a.id,
          kind: a.kind,
          name: a.name,
          path: a.path,
          sizeBytes: a.sizeBytes,
          fileCount: a.fileCount,
          extractedPath: a.extractedPath ?? null,
          isInsideWorkspace: a.isInsideWorkspace,
          error: a.error,
        }))
      : undefined,
    geminiMarkdown: capString(turn.geminiMarkdown, MAX_MARKDOWN_LEN),
    assistantText: capString(turn.assistantText, MAX_MARKDOWN_LEN),
    handoff: turn.handoff
      ? {
          ...turn.handoff,
          rawMarkdown: capString(turn.handoff.rawMarkdown, MAX_HANDOFF_RAW_LEN),
        }
      : null,
    workSteps: (turn.workSteps ?? []).map((step) => ({
      ...step,
      detail: step.detail ? capString(step.detail, MAX_STEP_DETAIL_LEN) : undefined,
    })),
    plannerThought: turn.plannerThought ? capString(turn.plannerThought, 16_000) : undefined,
    diffPreviews: (turn.diffPreviews ?? []).map((dp) => ({
      ...dp,
      unifiedDiff: capString(dp.unifiedDiff, MAX_DIFF_LEN),
      originalContent: '',
      newContent: '',
    })),
  }));
}

function normalizeLoadedTurns(turns: ChatTurn[]): ChatTurn[] {
  if (!Array.isArray(turns)) return [];
  return turns.map((turn) => {
    const isStaleActive = !turn.completedAt && ACTIVE_STAGES.has(turn.stage);
    if (!isStaleActive) {
      return turn;
    }
    return {
      ...turn,
      stage: 'error' as PipelineStage,
      stageDetail: 'Session ended before finishing.',
      error: turn.error ?? 'Session ended before finishing.',
      workSteps: (turn.workSteps ?? []).map((s) =>
        s.status === 'running' ? { ...s, status: 'error' as const } : s,
      ),
      completedAt: turn.completedAt ?? Date.now(),
    };
  });
}

function sanitizeSessionId(sessionId: string): string {
  const cleaned = String(sessionId ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid chat session ID.');
  }
  return cleaned.slice(0, 96);
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function toSummary(record: ChatSessionRecord): ChatSessionSummary {
  return {
    id: record.id,
    title: record.title,
    titleLocked: record.titleLocked ? true : undefined,
    workspaceRoot: record.workspaceRoot ?? null,
    workspaceName: record.workspaceName ?? getWorkspaceBasename(record.workspaceRoot),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    turnCount: record.turnCount,
    preview: record.preview,
    combo: record.combo,
    geminiModel: record.geminiModel,
    agyModel: record.agyModel,
    agyConversationId: record.agyConversationId ?? null,
    plannerConversationId: record.plannerConversationId ?? null,
  };
}

export class ChatHistoryStore {
  private readonly historyDir: string;
  private readonly sessionsDir: string;
  private readonly indexPath: string;
  private index: ChatSessionSummary[];

  constructor(userDataDir: string) {
    this.historyDir = path.join(userDataDir, 'history');
    this.sessionsDir = path.join(this.historyDir, 'sessions');
    this.indexPath = path.join(this.historyDir, 'index.json');
    this.index = this.loadIndex();
  }

  private sessionFilePath(sessionId: string): string {
    return path.join(this.sessionsDir, `${sanitizeSessionId(sessionId)}.json`);
  }

  private loadIndex(): ChatSessionSummary[] {
    if (!fs.existsSync(this.indexPath)) {
      return [];
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item): item is ChatSessionSummary => Boolean(item && typeof item.id === 'string'))
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    } catch {
      return [];
    }
  }

  private saveIndex(): void {
    try {
      atomicWriteJson(this.indexPath, this.index);
    } catch {
      // ignore non-critical persistence failure
    }
  }

  list(opts?: { workspaceRoot?: string | null; query?: string }): ChatSessionSummary[] {
    const wsFilter =
      typeof opts?.workspaceRoot === 'string' && opts.workspaceRoot.trim().length > 0
        ? normalizeWorkspaceKey(opts.workspaceRoot)
        : '';
    const q = opts?.query?.trim().toLowerCase() ?? '';

    return this.index
      .filter((s) => {
        if (wsFilter && normalizeWorkspaceKey(s.workspaceRoot) !== wsFilter) {
          return false;
        }
        if (q) {
          const hay = `${s.title} ${s.preview} ${s.workspaceName ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((s) => ({ ...s }));
  }

  get(sessionId: string): ChatSessionRecord | null {
    let filePath: string;
    try {
      filePath = this.sessionFilePath(sessionId);
    } catch {
      return null;
    }
    if (!fs.existsSync(filePath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ChatSessionRecord;
      if (!parsed || typeof parsed.id !== 'string') return null;
      return {
        ...parsed,
        workspaceRoot: parsed.workspaceRoot ?? null,
        workspaceName: parsed.workspaceName ?? getWorkspaceBasename(parsed.workspaceRoot),
        agyConversationId: parsed.agyConversationId ?? null,
        plannerConversationId: parsed.plannerConversationId ?? null,
        turns: normalizeLoadedTurns(parsed.turns ?? []),
      };
    } catch {
      return null;
    }
  }

  save(session: ChatSessionRecord): ChatSessionSummary {
    const safeId = sanitizeSessionId(session.id);
    const existing = this.index.find((s) => s.id === safeId);
    const sanitizedTurns = sanitizeTurnsForStorage(session.turns ?? []);
    const derivedTitle = deriveChatTitle(sanitizedTurns, session.title || 'New Chat');

    let finalTitle = derivedTitle;
    let titleLocked = Boolean(session.titleLocked);

    if (session.titleLocked && session.title && session.title.trim()) {
      finalTitle = collapseAndTruncate(session.title, MAX_TITLE_LEN) || derivedTitle;
      titleLocked = true;
    } else if (existing?.titleLocked && existing.title) {
      finalTitle = existing.title;
      titleLocked = true;
    }

    const now = Date.now();
    const record: ChatSessionRecord = {
      ...session,
      id: safeId,
      title: finalTitle,
      titleLocked: titleLocked ? true : undefined,
      workspaceRoot: session.workspaceRoot ?? null,
      workspaceName: session.workspaceName ?? getWorkspaceBasename(session.workspaceRoot),
      createdAt: session.createdAt || existing?.createdAt || now,
      updatedAt: session.updatedAt || now,
      turnCount: sanitizedTurns.length,
      preview: deriveChatPreview(sanitizedTurns),
      agyConversationId: session.agyConversationId ?? null,
      plannerConversationId: session.plannerConversationId ?? null,
      compactedContextSummary: session.compactedContextSummary
        ? capString(session.compactedContextSummary, 16_000)
        : null,
      turns: sanitizedTurns,
    };

    atomicWriteJson(this.sessionFilePath(safeId), record);

    const summary = toSummary(record);
    const nextIndex = [summary, ...this.index.filter((s) => s.id !== safeId)].sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    );

    if (nextIndex.length > MAX_SESSIONS) {
      const evicted = nextIndex.slice(MAX_SESSIONS);
      for (const old of evicted) {
        try {
          const oldPath = this.sessionFilePath(old.id);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // ignore cleanup failure
        }
      }
      this.index = nextIndex.slice(0, MAX_SESSIONS);
    } else {
      this.index = nextIndex;
    }

    this.saveIndex();
    return { ...summary };
  }

  rename(sessionId: string, newTitle: string): ChatSessionSummary | null {
    const trimmed = collapseAndTruncate(newTitle, MAX_TITLE_LEN);
    if (!trimmed) return null;

    let safeId: string;
    try {
      safeId = sanitizeSessionId(sessionId);
    } catch {
      return null;
    }

    const idx = this.index.findIndex((s) => s.id === safeId);
    if (idx < 0) return null;

    const updatedSummary: ChatSessionSummary = {
      ...this.index[idx],
      title: trimmed,
      titleLocked: true,
    };
    this.index[idx] = updatedSummary;
    this.saveIndex();

    const filePath = this.sessionFilePath(safeId);
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ChatSessionRecord;
        parsed.title = trimmed;
        parsed.titleLocked = true;
        atomicWriteJson(filePath, parsed);
      } catch {
        // ignore if session file was corrupted
      }
    }

    return { ...updatedSummary };
  }

  delete(sessionId: string): boolean {
    let safeId: string;
    try {
      safeId = sanitizeSessionId(sessionId);
    } catch {
      return false;
    }
    const prevLen = this.index.length;
    this.index = this.index.filter((s) => s.id !== safeId);
    let removedFile = false;
    const filePath = this.sessionFilePath(safeId);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        removedFile = true;
      } catch {
        // ignore unlink failure
      }
    }
    if (this.index.length !== prevLen) {
      this.saveIndex();
      return true;
    }
    return removedFile;
  }
}
