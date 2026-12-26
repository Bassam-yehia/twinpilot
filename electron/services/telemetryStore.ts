import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type {
  AccountRoutingConfig,
  AccountUsageStats,
  AppSettings,
  GeminiAccountProfile,
  TelemetrySnapshot,
  UsageBucket,
  WorkspaceEntry,
} from '../../shared/types';
import { getWorkspaceBasename, normalizeWorkspaceKey } from './chatHistoryStore';
import {
  ensureAccountRouting,
  ensureDefaultAccounts,
  getDefaultCooldownMs,
} from './accountManager';
import { normalizeAgyModelId } from './agyService';
import { derivePermissionMode } from '../../shared/presets';
import { DEFAULT_HANDOFF_TEMPLATE } from './orchestrator';

type ModelBucketKey = keyof UsageBucket['geminiByModel'];

interface PersistedTelemetry {
  promptsToGemini: number;
  promptsToAgy: number;
  directApplies: number;
  filesDirectlyPatched: number;
  estimatedTokensOffloaded: number;
  reviewLoopsCompleted: number;
  sessionStartedAt: number;
  todayDate: string;
  today: UsageBucket;
  allTime: UsageBucket;
  byAccount: Record<string, AccountUsageStats>;
}

interface PersistedState {
  settings: AppSettings;
  telemetry: PersistedTelemetry;
}

export function getLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createEmptyBucket(): UsageBucket {
  return {
    promptsToGemini: 0,
    promptsToAgy: 0,
    directApplies: 0,
    filesDirectlyPatched: 0,
    estimatedTokensOffloaded: 0,
    reviewLoopsCompleted: 0,
    geminiByModel: {
      Thinking: 0,
      Pro: 0,
      Fast: 0,
      Other: 0,
    },
  };
}

function cloneBucket(b?: Partial<UsageBucket> | null): UsageBucket {
  return {
    promptsToGemini: Number(b?.promptsToGemini ?? 0) || 0,
    promptsToAgy: Number(b?.promptsToAgy ?? 0) || 0,
    directApplies: Number(b?.directApplies ?? 0) || 0,
    filesDirectlyPatched: Number(b?.filesDirectlyPatched ?? 0) || 0,
    estimatedTokensOffloaded: Number(b?.estimatedTokensOffloaded ?? 0) || 0,
    reviewLoopsCompleted: Number(b?.reviewLoopsCompleted ?? 0) || 0,
    geminiByModel: {
      Thinking: Number(b?.geminiByModel?.Thinking ?? 0) || 0,
      Pro: Number(b?.geminiByModel?.Pro ?? 0) || 0,
      Fast: Number(b?.geminiByModel?.Fast ?? 0) || 0,
      Other: Number(b?.geminiByModel?.Other ?? 0) || 0,
    },
  };
}

function createEmptyAccountUsage(todayDate: string): AccountUsageStats {
  return {
    todayDate,
    geminiToday: 0,
    geminiTotal: 0,
    agyToday: 0,
    agyTotal: 0,
    estimatedTokensToday: 0,
    estimatedTokensTotal: 0,
    rateLimitHitsToday: 0,
    rateLimitHitsTotal: 0,
    lastUsedAt: null,
  };
}

function cloneAccountUsage(
  raw: Partial<AccountUsageStats> | undefined,
  currentDate: string,
): AccountUsageStats {
  const isSameDay = raw?.todayDate === currentDate;
  return {
    todayDate: currentDate,
    geminiToday: isSameDay ? Number(raw?.geminiToday ?? 0) || 0 : 0,
    geminiTotal: Number(raw?.geminiTotal ?? 0) || 0,
    agyToday: isSameDay ? Number(raw?.agyToday ?? 0) || 0 : 0,
    agyTotal: Number(raw?.agyTotal ?? 0) || 0,
    estimatedTokensToday: isSameDay ? Number(raw?.estimatedTokensToday ?? 0) || 0 : 0,
    estimatedTokensTotal: Number(raw?.estimatedTokensTotal ?? 0) || 0,
    rateLimitHitsToday: isSameDay ? Number(raw?.rateLimitHitsToday ?? 0) || 0 : 0,
    rateLimitHitsTotal: Number(raw?.rateLimitHitsTotal ?? 0) || 0,
    lastUsedAt: typeof raw?.lastUsedAt === 'number' ? raw.lastUsedAt : null,
  };
}

export function normalizeModelBucketKey(model?: string | null): ModelBucketKey {
  const lower = String(model ?? '').toLowerCase();
  if (lower.includes('neon') || lower.includes('pro')) return 'Pro';
  if (lower.includes('helium') || lower.includes('think') || lower.includes('3-flash') || lower.includes('3 flash')) return 'Thinking';
  if (lower.includes('hydrogen') || lower.includes('fast') || lower.includes('flash')) return 'Fast';
  return 'Other';
}

function createDefaultTelemetry(now: number): PersistedTelemetry {
  return {
    promptsToGemini: 0,
    promptsToAgy: 0,
    directApplies: 0,
    filesDirectlyPatched: 0,
    estimatedTokensOffloaded: 0,
    reviewLoopsCompleted: 0,
    sessionStartedAt: now,
    todayDate: getLocalDateKey(now),
    today: createEmptyBucket(),
    allTime: createEmptyBucket(),
    byAccount: {},
  };
}

const MAX_SAVED_WORKSPACES = 16;

function safePathExists(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath);
  } catch {
    return false;
  }
}

function mergeSavedWorkspaces(
  existing: WorkspaceEntry[] | undefined,
  recentWorkspaces: string[] | undefined,
  workspaceRoot: string | null | undefined,
  fallbackTimestamp: number,
): WorkspaceEntry[] {
  const byKey = new Map<string, WorkspaceEntry>();

  if (Array.isArray(existing)) {
    for (const item of existing) {
      if (!item || typeof item.path !== 'string' || !item.path.trim()) continue;
      const trimmed = item.path.trim();
      const key = normalizeWorkspaceKey(trimmed);
      if (!key) continue;
      const prev = byKey.get(key);
      if (!prev || (item.lastOpenedAt ?? 0) >= (prev.lastOpenedAt ?? 0)) {
        byKey.set(key, {
          path: trimmed,
          name: item.name?.trim() || getWorkspaceBasename(trimmed) || trimmed,
          lastOpenedAt: typeof item.lastOpenedAt === 'number' ? item.lastOpenedAt : fallbackTimestamp,
          pinned: Boolean(item.pinned || prev?.pinned),
        });
      }
    }
  }

  const extraPaths: string[] = [];
  if (typeof workspaceRoot === 'string' && workspaceRoot.trim()) {
    extraPaths.push(workspaceRoot.trim());
  }
  if (Array.isArray(recentWorkspaces)) {
    for (const p of recentWorkspaces) {
      if (typeof p === 'string' && p.trim()) extraPaths.push(p.trim());
    }
  }

  let offset = 0;
  for (const p of extraPaths) {
    const key = normalizeWorkspaceKey(p);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, {
      path: p,
      name: getWorkspaceBasename(p) || p,
      lastOpenedAt: Math.max(0, fallbackTimestamp - offset),
      pinned: false,
    });
    offset += 1;
  }

  return sortAndCapWorkspaces(Array.from(byKey.values()));
}

function sortAndCapWorkspaces(list: WorkspaceEntry[]): WorkspaceEntry[] {
  const sorted = [...list].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0);
  });
  const pinned = sorted.filter((w) => w.pinned);
  const unpinned = sorted.filter((w) => !w.pinned);
  const keepUnpinned = Math.max(0, MAX_SAVED_WORKSPACES - pinned.length);
  return [...pinned, ...unpinned.slice(0, keepUnpinned)].map((w) => ({
    path: w.path,
    name: w.name,
    lastOpenedAt: w.lastOpenedAt,
    pinned: Boolean(w.pinned),
  }));
}

function createDefaultState(now: number): PersistedState {
  const defaultAccounts = ensureDefaultAccounts();
  return {
    settings: {
      workspaceRoot: null,
      recentWorkspaces: [],
      savedWorkspaces: [],
      sidebarOpen: true,
      lastActiveChatId: null,
      combo: 'architect-execute',
      geminiConnector: 'gemini-web',
      geminiModel: 'gemini-helium',
      geminiEffort: 'medium',
      agyModel: 'auto',
      agyEffort: 'medium',
      agyMode: 'accept-edits',
      permissionMode: 'pilot',
      autoHandoff: true,
      autoSubmitGemini: true,
      autoWatchGemini: true,
      clipboardWatch: false,
      continueAgySession: true,
      handoffTemplate: DEFAULT_HANDOFF_TEMPLATE,
      verifyCommand: '',
      bridgePort: 47821,
      rpcPort: 47822,
      bridgeToken: randomBytes(16).toString('hex'),
      geminiCliModel: 'gemini-2.5-pro',
      geminiAccounts: defaultAccounts,
      activeGeminiAccountId: 'acct-1',
      autoFailoverAccount: true,
      accountRouting: ensureAccountRouting(undefined, defaultAccounts, 'acct-1'),
      agyAccountLabel: '',
      closeToTray: true,
      launchAtLogin: false,
      migratedUnifiedOAuthV16: true,
      migratedAutoRouterV17: true,
      migratedGeminiWebV20: true,
    },
    telemetry: createDefaultTelemetry(now),
  };
}

export class TelemetryStore {
  private filePath: string;
  private nowProvider: () => number;
  private sessionStartedAt: number;
  private sessionTelemetry: UsageBucket;
  private state: PersistedState;

  constructor(userDataDir: string, nowProvider: () => number = () => Date.now()) {
    this.filePath = path.join(userDataDir, 'twinpilot-state.json');
    this.nowProvider = nowProvider;
    this.sessionStartedAt = this.nowProvider();
    this.sessionTelemetry = createEmptyBucket();
    this.state = this.load();
  }

  private load(): PersistedState {
    const now = this.nowProvider();
    const todayDate = getLocalDateKey(now);
    const defaults = createDefaultState(now);
    if (!fs.existsSync(this.filePath)) {
      this.state = defaults;
      this.save();
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as {
        settings?: Partial<AppSettings>;
        telemetry?: Partial<PersistedTelemetry> & Partial<TelemetrySnapshot>;
      };
      const mergedAccounts = ensureDefaultAccounts(parsed.settings?.geminiAccounts);
      const activeId = mergedAccounts.some((a) => a.id === parsed.settings?.activeGeminiAccountId)
        ? String(parsed.settings?.activeGeminiAccountId)
        : mergedAccounts[0].id;
      const mergedRouting = ensureAccountRouting(
        parsed.settings?.accountRouting,
        mergedAccounts,
        activeId,
      );
      const migratedAgyModel = normalizeAgyModelId(
        parsed.settings?.agyModel ?? defaults.settings.agyModel,
      );

      const rawTel = parsed.telemetry;
      const hasAllTime = Boolean(rawTel?.allTime && typeof rawTel.allTime === 'object');
      const allTime = hasAllTime
        ? cloneBucket(rawTel?.allTime)
        : {
            promptsToGemini: Number(rawTel?.promptsToGemini ?? 0) || 0,
            promptsToAgy: Number(rawTel?.promptsToAgy ?? 0) || 0,
            directApplies: Number(rawTel?.directApplies ?? 0) || 0,
            filesDirectlyPatched: Number(rawTel?.filesDirectlyPatched ?? 0) || 0,
            estimatedTokensOffloaded: Number(rawTel?.estimatedTokensOffloaded ?? 0) || 0,
            reviewLoopsCompleted: Number(rawTel?.reviewLoopsCompleted ?? 0) || 0,
            geminiByModel: { Thinking: 0, Pro: 0, Fast: 0, Other: 0 },
          };
      const isSameDay = rawTel?.todayDate === todayDate;
      const today = isSameDay ? cloneBucket(rawTel?.today) : createEmptyBucket();

      const byAccount: Record<string, AccountUsageStats> = {};
      let accountRolledOver = false;
      if (rawTel?.byAccount && typeof rawTel.byAccount === 'object') {
        for (const [id, stats] of Object.entries(rawTel.byAccount)) {
          if (stats?.todayDate && stats.todayDate !== todayDate) {
            accountRolledOver = true;
          }
          byAccount[id] = cloneAccountUsage(stats, todayDate);
        }
      }

      const telemetry: PersistedTelemetry = {
        promptsToGemini: allTime.promptsToGemini,
        promptsToAgy: allTime.promptsToAgy,
        directApplies: allTime.directApplies,
        filesDirectlyPatched: allTime.filesDirectlyPatched,
        estimatedTokensOffloaded: allTime.estimatedTokensOffloaded,
        reviewLoopsCompleted: allTime.reviewLoopsCompleted,
        sessionStartedAt: this.sessionStartedAt,
        todayDate,
        today,
        allTime,
        byAccount,
      };

      const rawGemModel = String(parsed.settings?.geminiModel ?? '').trim();
      const rawGemLower = rawGemModel.toLowerCase();
      const migratedGeminiModel =
        rawGemLower === 'thinking' ||
        rawGemLower === 'fast' ||
        rawGemLower === 'gemini-3-flash' ||
        rawGemLower === 'gemini-2.5-flash'
          ? 'gemini-helium'
          : rawGemLower === 'pro' ||
              rawGemLower === 'gemini-3-pro' ||
              rawGemLower === 'gemini-2.5-pro'
            ? 'gemini-neon'
            : rawGemModel || defaults.settings.geminiModel;
      const rawGemEffort = String(parsed.settings?.geminiEffort ?? '').trim().toLowerCase();
      const migratedGeminiEffort =
        rawGemEffort && rawGemEffort.length <= 24
          ? rawGemEffort
          : defaults.settings.geminiEffort;

      const migratedPermissionMode = derivePermissionMode(parsed.settings ?? {});
      const migratedWorkspaces = mergeSavedWorkspaces(
        parsed.settings?.savedWorkspaces,
        parsed.settings?.recentWorkspaces,
        parsed.settings?.workspaceRoot,
        now,
      );
      const shouldMigrateToGeminiWeb = !parsed.settings?.migratedGeminiWebV20;
      const shouldMigrateToUnifiedOAuth = !parsed.settings?.migratedUnifiedOAuthV16;
      const migratedConnector = shouldMigrateToGeminiWeb
        ? 'gemini-web'
        : shouldMigrateToUnifiedOAuth
          ? 'unified-oauth'
          : (parsed.settings?.geminiConnector ?? 'gemini-web');
      const finalGeminiModel =
        shouldMigrateToGeminiWeb &&
        migratedConnector === 'gemini-web' &&
        /carbon|hydrogen|claude|orchestrator/i.test(migratedGeminiModel)
          ? 'gemini-helium'
          : migratedGeminiModel;
      const shouldMigrateAutoRouter = !parsed.settings?.migratedAutoRouterV17;
      const effectiveCombo = parsed.settings?.combo ?? defaults.settings.combo;
      const finalAgyModel =
        shouldMigrateAutoRouter &&
        effectiveCombo === 'architect-execute' &&
        (migratedAgyModel === 'gemini-helium-medium' || migratedAgyModel === 'gemini-4-hydrogen-medium')
          ? 'auto'
          : migratedAgyModel;

      const needsMigrationSave =
        !parsed.settings?.accountRouting ||
        shouldMigrateToGeminiWeb ||
        shouldMigrateToUnifiedOAuth ||
        shouldMigrateAutoRouter ||
        parsed.settings?.agyModel !== finalAgyModel ||
        parsed.settings?.geminiModel !== finalGeminiModel ||
        !parsed.settings?.geminiEffort ||
        !parsed.settings?.permissionMode ||
        !Array.isArray(parsed.settings?.savedWorkspaces) ||
        typeof parsed.settings?.sidebarOpen !== 'boolean' ||
        !hasAllTime ||
        (Boolean(rawTel?.todayDate) && rawTel?.todayDate !== todayDate) ||
        accountRolledOver;

      const loadedState: PersistedState = {
        settings: {
          ...defaults.settings,
          ...(parsed.settings ?? {}),
          geminiConnector: migratedConnector,
          migratedUnifiedOAuthV16: true,
          migratedAutoRouterV17: true,
          migratedGeminiWebV20: true,
          savedWorkspaces: migratedWorkspaces,
          sidebarOpen:
            typeof parsed.settings?.sidebarOpen === 'boolean'
              ? parsed.settings.sidebarOpen
              : true,
          lastActiveChatId:
            typeof parsed.settings?.lastActiveChatId === 'string'
              ? parsed.settings.lastActiveChatId
              : null,
          geminiModel: finalGeminiModel,
          geminiEffort: migratedGeminiEffort,
          agyModel: finalAgyModel,
          permissionMode: migratedPermissionMode,
          geminiAccounts: mergedAccounts,
          activeGeminiAccountId: activeId,
          accountRouting: mergedRouting,
        },
        telemetry,
      };
      if (needsMigrationSave) {
        this.state = loadedState;
        this.save();
      }
      return loadedState;
    } catch {
      return defaults;
    }
  }

  private ensureTodayFresh(): boolean {
    const todayDate = getLocalDateKey(this.nowProvider());
    let changed = false;
    if (this.state.telemetry.todayDate !== todayDate) {
      this.state.telemetry.todayDate = todayDate;
      this.state.telemetry.today = createEmptyBucket();
      changed = true;
    }
    for (const [id, stats] of Object.entries(this.state.telemetry.byAccount)) {
      if (stats.todayDate !== todayDate) {
        this.state.telemetry.byAccount[id] = cloneAccountUsage(stats, todayDate);
        changed = true;
      }
    }
    return changed;
  }

  private syncTopLevelMirrors(): void {
    const all = this.state.telemetry.allTime;
    this.state.telemetry.promptsToGemini = all.promptsToGemini;
    this.state.telemetry.promptsToAgy = all.promptsToAgy;
    this.state.telemetry.directApplies = all.directApplies;
    this.state.telemetry.filesDirectlyPatched = all.filesDirectlyPatched;
    this.state.telemetry.estimatedTokensOffloaded = all.estimatedTokensOffloaded;
    this.state.telemetry.reviewLoopsCompleted = all.reviewLoopsCompleted;
  }

  private getOrCreateAccountUsage(accountId: string): AccountUsageStats {
    const todayDate = this.state.telemetry.todayDate;
    const existing = this.state.telemetry.byAccount[accountId];
    if (!existing) {
      const created = createEmptyAccountUsage(todayDate);
      this.state.telemetry.byAccount[accountId] = created;
      return created;
    }
    if (existing.todayDate !== todayDate) {
      const rolled = cloneAccountUsage(existing, todayDate);
      this.state.telemetry.byAccount[accountId] = rolled;
      return rolled;
    }
    return existing;
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // ignore non-critical persistence failure
    }
  }

  private upsertSavedWorkspace(dirPath: string): void {
    const trimmed = dirPath.trim();
    if (!trimmed) return;
    const key = normalizeWorkspaceKey(trimmed);
    const current = Array.isArray(this.state.settings.savedWorkspaces)
      ? this.state.settings.savedWorkspaces
      : [];
    const existing = current.find((w) => normalizeWorkspaceKey(w.path) === key);
    const entry: WorkspaceEntry = {
      path: trimmed,
      name: getWorkspaceBasename(trimmed) || trimmed,
      lastOpenedAt: this.nowProvider(),
      pinned: Boolean(existing?.pinned),
    };
    const nextSaved = sortAndCapWorkspaces([
      entry,
      ...current.filter((w) => normalizeWorkspaceKey(w.path) !== key),
    ]);
    this.state.settings.savedWorkspaces = nextSaved;
    const dedup = [
      trimmed,
      ...this.state.settings.recentWorkspaces.filter((w) => normalizeWorkspaceKey(w) !== key),
    ].slice(0, 8);
    this.state.settings.recentWorkspaces = dedup;
  }

  getSettings(): AppSettings {
    return {
      ...this.state.settings,
      savedWorkspaces: this.getSavedWorkspaces(),
    };
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.state.settings = { ...this.state.settings, ...partial };
    if (typeof partial.workspaceRoot === 'string' && partial.workspaceRoot.trim()) {
      this.upsertSavedWorkspace(partial.workspaceRoot);
    }
    this.save();
    return this.getSettings();
  }

  getSavedWorkspaces(): WorkspaceEntry[] {
    const list = Array.isArray(this.state.settings.savedWorkspaces)
      ? this.state.settings.savedWorkspaces
      : [];
    return sortAndCapWorkspaces(list).map((w) => ({
      ...w,
      exists: safePathExists(w.path),
    }));
  }

  openWorkspace(dirPath: string): { settings: AppSettings; workspaces: WorkspaceEntry[] } {
    const trimmed = String(dirPath ?? '').trim();
    if (!trimmed) {
      return { settings: this.getSettings(), workspaces: this.getSavedWorkspaces() };
    }
    this.state.settings.workspaceRoot = trimmed;
    this.upsertSavedWorkspace(trimmed);
    this.save();
    return { settings: this.getSettings(), workspaces: this.getSavedWorkspaces() };
  }

  closeWorkspace(): { settings: AppSettings; workspaces: WorkspaceEntry[] } {
    this.state.settings.workspaceRoot = null;
    this.save();
    return { settings: this.getSettings(), workspaces: this.getSavedWorkspaces() };
  }

  togglePinWorkspace(dirPath: string): WorkspaceEntry[] {
    const key = normalizeWorkspaceKey(dirPath);
    if (!key) return this.getSavedWorkspaces();
    const list = Array.isArray(this.state.settings.savedWorkspaces)
      ? this.state.settings.savedWorkspaces
      : [];
    const next = list.map((w) =>
      normalizeWorkspaceKey(w.path) === key ? { ...w, pinned: !w.pinned } : w,
    );
    this.state.settings.savedWorkspaces = sortAndCapWorkspaces(next);
    this.save();
    return this.getSavedWorkspaces();
  }

  removeSavedWorkspace(dirPath: string): { settings: AppSettings; workspaces: WorkspaceEntry[] } {
    const key = normalizeWorkspaceKey(dirPath);
    if (!key) {
      return { settings: this.getSettings(), workspaces: this.getSavedWorkspaces() };
    }
    const list = Array.isArray(this.state.settings.savedWorkspaces)
      ? this.state.settings.savedWorkspaces
      : [];
    this.state.settings.savedWorkspaces = list.filter(
      (w) => normalizeWorkspaceKey(w.path) !== key,
    );
    this.state.settings.recentWorkspaces = this.state.settings.recentWorkspaces.filter(
      (w) => normalizeWorkspaceKey(w) !== key,
    );
    if (
      this.state.settings.workspaceRoot &&
      normalizeWorkspaceKey(this.state.settings.workspaceRoot) === key
    ) {
      this.state.settings.workspaceRoot = null;
    }
    this.save();
    return { settings: this.getSettings(), workspaces: this.getSavedWorkspaces() };
  }

  getAccounts(): { accounts: GeminiAccountProfile[]; activeAccountId: string } {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    const activeAccountId = accounts.some((a) => a.id === this.state.settings.activeGeminiAccountId)
      ? this.state.settings.activeGeminiAccountId
      : accounts[0].id;
    return { accounts: accounts.map((a) => ({ ...a })), activeAccountId };
  }

  addAccount(label?: string): {
    accounts: GeminiAccountProfile[];
    activeAccountId: string;
    created: GeminiAccountProfile;
  } {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    let idx = accounts.length + 1;
    while (accounts.some((a) => a.id === `acct-${idx}`)) idx += 1;
    const created: GeminiAccountProfile = {
      id: `acct-${idx}`,
      label: label?.trim() || `Account ${idx}`,
      partition: `persist:gemini-${idx}`,
      email: null,
      status: 'signed_out',
      rateLimitedUntil: null,
      lastUsedAt: Date.now(),
    };
    this.state.settings.geminiAccounts = [...accounts, created];
    this.state.settings.activeGeminiAccountId = created.id;
    this.save();
    return { ...this.getAccounts(), created };
  }

  removeAccount(accountId: string): { accounts: GeminiAccountProfile[]; activeAccountId: string } {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    if (accounts.length <= 1) return this.getAccounts();
    const filtered = accounts.filter((a) => a.id !== accountId);
    if (filtered.length === 0) return this.getAccounts();
    this.state.settings.geminiAccounts = filtered;
    if (this.state.settings.activeGeminiAccountId === accountId) {
      this.state.settings.activeGeminiAccountId = filtered[0].id;
    }
    this.state.settings.accountRouting = ensureAccountRouting(
      this.state.settings.accountRouting,
      filtered,
      this.state.settings.activeGeminiAccountId,
    );
    this.save();
    return this.getAccounts();
  }

  getAccountRouting(): AccountRoutingConfig {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    return ensureAccountRouting(
      this.state.settings.accountRouting,
      accounts,
      this.state.settings.activeGeminiAccountId,
    );
  }

  updateAccountRouting(partial: Partial<AccountRoutingConfig>): AccountRoutingConfig {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    const current = ensureAccountRouting(
      this.state.settings.accountRouting,
      accounts,
      this.state.settings.activeGeminiAccountId,
    );
    const merged: Partial<AccountRoutingConfig> = {
      ...current,
      ...partial,
      modelAccounts: {
        ...current.modelAccounts,
        ...(partial.modelAccounts ?? {}),
      },
    };
    const next = ensureAccountRouting(merged, accounts, this.state.settings.activeGeminiAccountId);
    this.state.settings.accountRouting = next;
    this.save();
    return next;
  }

  setActiveAgyAccount(accountId: string | null): AccountRoutingConfig {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    if (accountId && accounts.some((a) => a.id === accountId)) {
      this.state.settings.geminiAccounts = accounts.map((a) =>
        a.id === accountId ? { ...a, agyConnected: true } : a,
      );
      const acct = this.state.settings.geminiAccounts.find((a) => a.id === accountId);
      if (acct) {
        this.state.settings.agyAccountLabel = acct.email || acct.label;
      }
    } else if (accountId === null) {
      this.state.settings.agyAccountLabel = '';
    }
    const next = this.updateAccountRouting({ activeAgyAccountId: accountId });
    return next;
  }

  setActiveAccount(accountId: string): {
    ok: boolean;
    accounts: GeminiAccountProfile[];
    activeAccountId: string;
    active: GeminiAccountProfile | null;
  } {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    const target = accounts.find((a) => a.id === accountId);
    if (!target) {
      return { ok: false, ...this.getAccounts(), active: null };
    }
    this.state.settings.activeGeminiAccountId = target.id;
    this.state.settings.geminiAccounts = accounts.map((a) =>
      a.id === target.id ? { ...a, lastUsedAt: Date.now() } : a,
    );
    this.save();
    return { ok: true, ...this.getAccounts(), active: target };
  }

  upsertAccountDetectedInfo(
    accountId: string,
    info: {
      email?: string | null;
      status?: GeminiAccountProfile['status'];
      agyConnected?: boolean;
    },
  ): boolean {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    let changed = false;
    const now = Date.now();
    const updated = accounts.map((a) => {
      if (a.id !== accountId) return a;
      let nextEmail = a.email;
      let nextStatus = a.status;
      let nextUntil = a.rateLimitedUntil;
      let nextAgy = Boolean(a.agyConnected);

      if (info.email && info.email !== a.email) {
        nextEmail = info.email;
        changed = true;
      }
      if (typeof info.agyConnected === 'boolean' && info.agyConnected !== nextAgy) {
        nextAgy = info.agyConnected;
        changed = true;
      }
      if (info.status) {
        // Don't overwrite an active rate-limit cooldown with plain signed_in
        if (
          info.status === 'signed_in' &&
          a.status === 'rate_limited' &&
          a.rateLimitedUntil &&
          a.rateLimitedUntil > now
        ) {
          // keep cooldown
        } else if (info.status !== a.status) {
          nextStatus = info.status;
          if (info.status !== 'rate_limited') nextUntil = null;
          changed = true;
        }
      }
      return {
        ...a,
        email: nextEmail,
        status: nextStatus,
        rateLimitedUntil: nextUntil,
        agyConnected: nextAgy,
      };
    });
    if (changed) {
      this.state.settings.geminiAccounts = updated;
      this.save();
    }
    return changed;
  }

  markRateLimited(accountId: string, cooldownMs = getDefaultCooldownMs()): void {
    this.ensureTodayFresh();
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    const now = this.nowProvider();
    const until = now + cooldownMs;
    this.state.settings.geminiAccounts = accounts.map((a) =>
      a.id === accountId ? { ...a, status: 'rate_limited', rateLimitedUntil: until } : a,
    );
    const usage = this.getOrCreateAccountUsage(accountId);
    usage.rateLimitHitsToday += 1;
    usage.rateLimitHitsTotal += 1;
    usage.lastUsedAt = now;
    this.save();
  }

  clearRateLimit(accountId: string): { accounts: GeminiAccountProfile[]; activeAccountId: string } {
    const accounts = ensureDefaultAccounts(this.state.settings.geminiAccounts);
    this.state.settings.geminiAccounts = accounts.map((a) =>
      a.id === accountId
        ? {
            ...a,
            status: a.email ? 'signed_in' : 'unknown',
            rateLimitedUntil: null,
          }
        : a,
    );
    this.save();
    return this.getAccounts();
  }

  getTelemetry(): TelemetrySnapshot {
    if (this.ensureTodayFresh()) {
      this.save();
    }
    const byAccount: Record<string, AccountUsageStats> = {};
    for (const [id, stats] of Object.entries(this.state.telemetry.byAccount)) {
      byAccount[id] = cloneAccountUsage(stats, this.state.telemetry.todayDate);
    }
    const allTime = cloneBucket(this.state.telemetry.allTime);
    return {
      promptsToGemini: allTime.promptsToGemini,
      promptsToAgy: allTime.promptsToAgy,
      directApplies: allTime.directApplies,
      filesDirectlyPatched: allTime.filesDirectlyPatched,
      estimatedTokensOffloaded: allTime.estimatedTokensOffloaded,
      reviewLoopsCompleted: allTime.reviewLoopsCompleted,
      sessionStartedAt: this.sessionStartedAt,
      todayDate: this.state.telemetry.todayDate,
      session: cloneBucket(this.sessionTelemetry),
      today: cloneBucket(this.state.telemetry.today),
      allTime,
      byAccount,
    };
  }

  recordGeminiPrompt(
    estimatedTokens: number,
    meta?: { accountId?: string | null; model?: string | null },
  ): void {
    this.ensureTodayFresh();
    const tokens = Math.max(0, Math.round(estimatedTokens));
    const bucketKey = normalizeModelBucketKey(meta?.model);
    const now = this.nowProvider();

    for (const b of [this.sessionTelemetry, this.state.telemetry.today, this.state.telemetry.allTime]) {
      b.promptsToGemini += 1;
      b.estimatedTokensOffloaded += tokens;
      b.geminiByModel[bucketKey] += 1;
    }

    if (meta?.accountId) {
      const usage = this.getOrCreateAccountUsage(meta.accountId);
      usage.geminiToday += 1;
      usage.geminiTotal += 1;
      usage.estimatedTokensToday += tokens;
      usage.estimatedTokensTotal += tokens;
      usage.lastUsedAt = now;
    }

    this.syncTopLevelMirrors();
    this.save();
  }

  recordAgyPrompt(meta?: { accountId?: string | null }): void {
    this.ensureTodayFresh();
    const now = this.nowProvider();

    for (const b of [this.sessionTelemetry, this.state.telemetry.today, this.state.telemetry.allTime]) {
      b.promptsToAgy += 1;
    }

    if (meta?.accountId) {
      const usage = this.getOrCreateAccountUsage(meta.accountId);
      usage.agyToday += 1;
      usage.agyTotal += 1;
      usage.lastUsedAt = now;
    }

    this.syncTopLevelMirrors();
    this.save();
  }

  recordDirectApply(fileCount: number): void {
    this.ensureTodayFresh();
    const count = Math.max(0, fileCount);

    for (const b of [this.sessionTelemetry, this.state.telemetry.today, this.state.telemetry.allTime]) {
      b.directApplies += 1;
      b.filesDirectlyPatched += count;
    }

    this.syncTopLevelMirrors();
    this.save();
  }

  recordReviewLoop(): void {
    this.ensureTodayFresh();
    for (const b of [this.sessionTelemetry, this.state.telemetry.today, this.state.telemetry.allTime]) {
      b.reviewLoopsCompleted += 1;
    }
    this.syncTopLevelMirrors();
    this.save();
  }

  resetTelemetry(): TelemetrySnapshot {
    const now = this.nowProvider();
    this.sessionStartedAt = now;
    this.sessionTelemetry = createEmptyBucket();
    this.state.telemetry = createDefaultTelemetry(now);
    this.save();
    return this.getTelemetry();
  }
}
