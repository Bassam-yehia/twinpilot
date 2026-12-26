import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AccountRoutingConfig,
  AgyEffort,
  AgyHealthStatus,
  AgyLiveUsage,
  AgyMode,
  AgyStreamEvent,
  AntigravityCapabilitiesSnapshot,
  AppSettings,
  AutoContextSelection,
  BridgeStatus,
  BriefTurnSummary,
  ChatAttachment,
  ChatAttachmentSummary,
  ChatSessionRecord,
  ChatSessionSummary,
  ChatTurn,
  ChatWorkStep,
  DesktopCompanionStatus,
  DiffPreviewItem,
  FileTreeNode,
  GeminiAccountProfile,
  GeminiCliStatus,
  GeminiConnectorType,
  GeminiEffort,
  GeminiStatus,
  GitSummary,
  McpActivityEvent,
  ParsedHandoff,
  PermissionMode,
  PipelineStage,
  ProjectBriefData,
  TelemetrySnapshot,
  TerminalEvent,
  WorkflowCombo,
  WorkspaceEntry,
} from '../../shared/types';
import {
  DEFAULT_HANDOFF_TEMPLATE,
  PERMISSION_MODES,
  WORKFLOW_COMBOS,
  derivePermissionMode,
} from '../../shared/presets';
import {
  formatGeminiModelLabel,
  getSupportedGeminiThinkingLevels,
  parseAgyModelSelection,
  pickNearestThinkingLevel,
  resolveAgyModelSlug,
  resolvePreferredAgyModel,
  resolvePreferredGeminiModel,
  selectBestBuilderForTier,
} from '../../shared/modelCatalog';
import { formatAgyEventToWorkStep, formatFriendlyModelLabel } from '../../shared/activityFormatter';
import {
  isFastConversationalPrompt,
  isLeanStandalonePrompt,
  isTrivialGreeting,
  parseAskAgyDirective,
  resolveTurnRoute,
  splitThinkingStream,
  stripRoutingDirective,
} from '../../shared/handoffDecision';
import {
  buildAllSlashCommands,
  parseSlashInput,
  type SlashCommandDef,
} from '../../shared/slashCommands';
import { detectAgyQuotaError, isAgyAccountMismatch } from '../../electron/services/accountManager';

export type WorkbenchTab = 'autopilot' | 'changes';

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export interface UndoSummaryItem {
  batchId: string;
  timestamp: number;
  workspaceRoot: string;
  fileCount: number;
}

interface StudioContextValue {
  isElectron: boolean;
  settings: AppSettings;
  telemetry: TelemetrySnapshot;
  agyHealth: AgyHealthStatus;
  agyUsage: AgyLiveUsage | null;
  projectBrief: ProjectBriefData | null;
  capabilities: AntigravityCapabilitiesSnapshot | null;
  slashCommands: SlashCommandDef[];
  geminiStatus: GeminiStatus;
  bridgeStatus: BridgeStatus;
  companionStatus: DesktopCompanionStatus;
  geminiCliStatus: GeminiCliStatus;
  geminiAccounts: GeminiAccountProfile[];
  activeGeminiAccountId: string;
  accountRouting: AccountRoutingConfig;
  agyAccountMismatch: boolean;
  authBusyAccountId: string | null;
  authBusy: boolean;
  fileTree: FileTreeNode[];
  pinnedFiles: string[];
  pendingAttachments: ChatAttachment[];
  autoAttachEnabled: boolean;
  lastAutoContext: AutoContextSelection | null;
  includeGitStatus: boolean;
  includeGitDiff: boolean;
  attachLastError: boolean;
  gitSummary: GitSummary;
  taskInput: string;
  lastSentTask: string;
  lastCapturedMarkdown: string;
  handoff: ParsedHandoff | null;
  selectedHandoffPaths: string[];
  diffPreviews: DiffPreviewItem[];
  undoHistory: UndoSummaryItem[];
  agyEvents: Array<AgyStreamEvent & { runId: string }>;
  agyRunning: boolean;
  agyConversationId: string | null;
  terminalLogs: TerminalEvent[];
  terminalRunning: boolean;
  lastTerminalError: string;
  lastTerminalExitCode: number | null;
  pipelineStage: PipelineStage;
  pipelineDetail: string;
  mcpActivity: McpActivityEvent[];
  activeTab: WorkbenchTab;
  turns: ChatTurn[];
  activeChatId: string | null;
  chatSessions: ChatSessionSummary[];
  savedWorkspaces: WorkspaceEntry[];
  sidebarOpen: boolean;
  briefDrawerOpen: boolean;
  capabilitiesDrawerOpen: boolean;
  changesDrawerOpen: boolean;
  usageDrawerOpen: boolean;
  filesDrawerOpen: boolean;
  settingsOpen: boolean;
  cliOutput: string;
  cliRunning: boolean;
  toasts: ToastMessage[];
  setTaskInput: (text: string) => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setSidebarOpen: (open: boolean) => void;
  setBriefDrawerOpen: (open: boolean) => void;
  setCapabilitiesDrawerOpen: (open: boolean) => void;
  setChangesDrawerOpen: (open: boolean) => void;
  setUsageDrawerOpen: (open: boolean) => void;
  setFilesDrawerOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  refreshCapabilities: (forceRefresh?: boolean) => Promise<void>;
  refreshProjectBrief: () => Promise<void>;
  saveProjectBrief: (markdown: string) => Promise<void>;
  saveProjectRules: (markdown: string) => Promise<void>;
  setBriefSyncToFolder: (enabled: boolean) => Promise<void>;
  refreshAgyUsage: (forceRefresh?: boolean) => Promise<void>;
  signInUnified: () => Promise<void>;
  signInGeminiWeb: (accountId?: string) => Promise<void>;
  switchUnifiedAccount: () => Promise<void>;
  startNewChat: () => void;
  compactActiveChat: () => Promise<void>;
  attachWorkspaceToCurrentChat: (dirPath: string) => Promise<string | null>;
  pickAndAttachWorkspace: () => Promise<string | null>;
  createAndAttachProject: (suggestedName?: string) => Promise<string | null>;
  detachWorkspaceFromCurrentChat: () => Promise<void>;
  connectWorkspaceAndBuildTurn: (
    turnId: string,
    mode: 'pick' | 'create' | 'existing',
    existingPath?: string,
  ) => Promise<void>;
  refreshHistory: () => Promise<void>;
  refreshSavedWorkspaces: () => Promise<void>;
  selectChatSession: (sessionId: string) => Promise<void>;
  renameChatSession: (sessionId: string, title: string) => Promise<void>;
  deleteChatSession: (sessionId: string) => Promise<void>;
  switchWorkspace: (dirPath: string) => Promise<void>;
  closeWorkspace: () => Promise<void>;
  togglePinWorkspace: (dirPath: string) => Promise<void>;
  removeSavedWorkspace: (dirPath: string) => Promise<void>;
  toggleTurnFilePath: (turnId: string, relPath: string) => void;
  applyTurnDirectly: (turnId: string) => Promise<void>;
  executeTurnInAgy: (turnId: string) => Promise<void>;
  setAutoAttachEnabled: (v: boolean) => void;
  setIncludeGitStatus: (v: boolean) => void;
  setIncludeGitDiff: (v: boolean) => void;
  setAttachLastError: (v: boolean) => void;
  togglePinnedFile: (relPath: string) => void;
  togglePinnedFolder: (folderRelPath: string) => void;
  clearPinnedFiles: () => void;
  addAttachmentsFromPaths: (paths: string[]) => Promise<void>;
  pickAttachmentFiles: () => Promise<void>;
  pickAttachmentFolders: () => Promise<void>;
  removePendingAttachment: (id: string) => void;
  clearPendingAttachments: () => void;
  openAttachmentAsProject: (att: ChatAttachment) => Promise<void>;
  toggleHandoffPath: (relPath: string) => void;
  updateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  selectCombo: (combo: WorkflowCombo) => Promise<void>;
  selectConnector: (connector: GeminiConnectorType) => Promise<void>;
  selectGeminiModel: (model: string) => Promise<void>;
  selectGeminiEffort: (effort: GeminiEffort) => Promise<void>;
  selectAgyModelFamily: (familyId: string) => Promise<void>;
  selectAgyEffort: (effort: AgyEffort) => Promise<void>;
  selectPermissionMode: (mode: PermissionMode) => Promise<void>;
  switchGeminiAccount: (accountId: string) => Promise<void>;
  addGeminiAccount: (label?: string) => Promise<void>;
  removeGeminiAccount: (accountId: string) => Promise<void>;
  clearGeminiRateLimit: (accountId: string) => Promise<void>;
  updateAccountRouting: (partial: Partial<AccountRoutingConfig>) => Promise<void>;
  connectBothAccounts: (accountId: string) => Promise<void>;
  connectGeminiAccount: (accountId: string) => Promise<void>;
  connectAgyAccount: (accountId: string) => Promise<void>;
  markActiveAgyAccount: (accountId: string | null) => Promise<void>;
  pickWorkspace: () => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  refreshAgyHealth: (forceRefresh?: boolean) => Promise<AgyHealthStatus | undefined>;
  refreshGeminiModels: () => Promise<GeminiStatus | undefined>;
  fixAgySettings: () => Promise<void>;
  launchAgyLogin: () => Promise<void>;
  startBrowserGeminiSignIn: () => Promise<void>;
  sendPrompt: (overrideTask?: string) => Promise<void>;
  captureFromGemini: () => Promise<void>;
  ingestMarkdown: (markdown: string, sourceLabel?: string) => Promise<void>;
  executeHandoffInAgy: () => Promise<void>;
  cancelActiveRun: () => Promise<void>;
  clearActivity: () => void;
  applySelectedDirectly: () => Promise<void>;
  undoLastApply: () => Promise<void>;
  runTerminalCommand: (cmd: string) => Promise<void>;
  cancelTerminal: () => Promise<void>;
  sendFeedbackToGemini: (mode: 'error' | 'diff' | 'both') => Promise<void>;
  resetTelemetry: () => Promise<void>;
  notify: (kind: ToastMessage['kind'], text: string) => void;
  dismissToast: (id: string) => void;
  refreshBridgeAndCompanion: () => Promise<void>;
  launchAndSnapCompanion: () => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettings = {
  workspaceRoot: null,
  recentWorkspaces: [],
  savedWorkspaces: [],
  sidebarOpen: true,
  lastActiveChatId: null,
  combo: 'architect-execute',
  geminiConnector: 'gemini-web',
  geminiModel: 'gemini-helium',
  geminiEffort: 'medium',
  agyModel: 'gemini-helium-medium',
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
  bridgeToken: '',
  geminiCliModel: 'gemini-2.5-pro',
  geminiAccounts: [
    {
      id: 'acct-1',
      label: 'Account 1',
      partition: 'persist:gemini',
      email: null,
      status: 'unknown',
      rateLimitedUntil: null,
      lastUsedAt: null,
    },
  ],
  activeGeminiAccountId: 'acct-1',
  autoFailoverAccount: true,
  accountRouting: {
    syncMode: 'split',
    executorAccountId: 'acct-1',
    activeAgyAccountId: null,
    modelAccounts: { Thinking: null, Pro: null, Fast: null },
  },
  agyAccountLabel: '',
  closeToTray: true,
  launchAtLogin: false,
};

const EMPTY_USAGE_BUCKET = {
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

const DEFAULT_TELEMETRY: TelemetrySnapshot = {
  promptsToGemini: 0,
  promptsToAgy: 0,
  directApplies: 0,
  filesDirectlyPatched: 0,
  estimatedTokensOffloaded: 0,
  reviewLoopsCompleted: 0,
  sessionStartedAt: Date.now(),
  todayDate: '',
  session: { ...EMPTY_USAGE_BUCKET, geminiByModel: { ...EMPTY_USAGE_BUCKET.geminiByModel } },
  today: { ...EMPTY_USAGE_BUCKET, geminiByModel: { ...EMPTY_USAGE_BUCKET.geminiByModel } },
  allTime: { ...EMPTY_USAGE_BUCKET, geminiByModel: { ...EMPTY_USAGE_BUCKET.geminiByModel } },
  byAccount: {},
};

const DEFAULT_AGY_HEALTH: AgyHealthStatus = {
  status: 'needs_login',
  agyPath: null,
  settingsPath: '',
  message: 'Checking Antigravity CLI...',
  models: [
    { id: 'gemini-helium-low', label: 'Gemini Helium (Low)', tier: 'balanced', note: 'Fast & sharp' },
    { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)', tier: 'balanced', note: 'Fast & sharp' },
    { id: 'gemini-helium-high', label: 'Gemini Helium (High)', tier: 'balanced', note: 'Fast & sharp' },
    { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)', tier: 'balanced', note: 'Fast & sharp' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)', tier: 'fast', note: 'Ultra-fast' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)', tier: 'fast', note: 'Ultra-fast' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)', tier: 'fast', note: 'Ultra-fast' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)', tier: 'fast', note: 'Ultra-fast' },
    { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)', tier: 'balanced', note: 'Balanced coding' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)', tier: 'balanced', note: 'Balanced coding' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)', tier: 'balanced', note: 'Balanced coding' },
    { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)', tier: 'flagship', note: 'Flagship reasoning' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', tier: 'flagship', note: 'Flagship reasoning' },
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', tier: 'flagship', note: 'Flagship reasoning' },
    { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)', tier: 'flagship', note: 'Flagship reasoning' },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', tier: 'orchestrator', note: 'Auto planner + builder' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', tier: 'orchestrator', note: 'Deep planner + builder' },
    { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)', tier: 'balanced', note: 'Strong everyday coding' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)', tier: 'balanced', note: 'Strong everyday coding' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)', tier: 'balanced', note: 'Strong everyday coding' },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)', tier: 'flagship', note: 'Deep complex edits' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)', tier: 'flagship', note: 'Deep complex edits' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)', tier: 'flagship', note: 'Deep complex edits' },
  ],
  liveDetected: false,
};

const DEFAULT_GEMINI_STATUS: GeminiStatus = {
  connector: 'gemini-web',
  state: 'signed_out',
  detectedModel: null,
  availableModels: ['Gemini Helium', 'Gemini Neon'],
  detail: 'Sign in once in Chrome to connect Gemini Chat.',
};

const DEFAULT_BRIDGE: BridgeStatus = {
  running: false,
  port: 47821,
  connectedClients: 0,
  token: '',
  extensionPath: '',
};

function normalizeWsKey(p: string | null | undefined): string {
  if (!p) return '';
  let n = p.trim().replace(/\//g, '\\');
  while (n.length > 1 && n.endsWith('\\')) {
    if (/^[a-zA-Z]:\\$/.test(n)) break;
    n = n.slice(0, -1);
  }
  return n.toLowerCase();
}

function getWsName(p: string | null | undefined): string | null {
  if (!p || !p.trim()) return null;
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : p;
}

function deriveProjectSlug(text: string): string {
  const cleaned = String(text ?? '')
    .toLowerCase()
    .replace(/^\/[a-z]+\s+/g, '')
    .replace(/\b(?:please|build|create|make|write|add|me|a|an|the|tiny|simple|quick|new|app|project|folder|file)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'twinpilot-project';
}

const StudioContext = createContext<StudioContextValue | null>(null);

export const StudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const api = window.twinpilot;
  const isElectron = Boolean(api);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(DEFAULT_TELEMETRY);
  const [agyHealth, setAgyHealth] = useState<AgyHealthStatus>(DEFAULT_AGY_HEALTH);
  const [agyUsage, setAgyUsage] = useState<AgyLiveUsage | null>(null);
  const [projectBrief, setProjectBrief] = useState<ProjectBriefData | null>(null);
  const [capabilities, setCapabilities] = useState<AntigravityCapabilitiesSnapshot | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatus>(DEFAULT_GEMINI_STATUS);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>(DEFAULT_BRIDGE);
  const [companionStatus, setCompanionStatus] = useState<DesktopCompanionStatus>({
    installed: false,
    path: null,
    running: false,
    clipboardWatch: false,
  });
  const [geminiCliStatus, setGeminiCliStatus] = useState<GeminiCliStatus>({
    installed: false,
    path: null,
    version: null,
  });
  const [geminiAccounts, setGeminiAccounts] = useState<GeminiAccountProfile[]>(
    DEFAULT_SETTINGS.geminiAccounts,
  );
  const [activeGeminiAccountId, setActiveGeminiAccountId] = useState<string>('acct-1');
  const [accountRouting, setAccountRouting] = useState<AccountRoutingConfig>(
    DEFAULT_SETTINGS.accountRouting,
  );
  const [authBusyAccountId, setAuthBusyAccountId] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [fileTree, setFileTree] = useState<FileTreeNode[]>([]);
  const [pinnedFiles, setPinnedFiles] = useState<string[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [autoAttachEnabled, setAutoAttachEnabled] = useState(true);
  const [lastAutoContext, setLastAutoContext] = useState<AutoContextSelection | null>(null);
  const [includeGitStatus, setIncludeGitStatus] = useState(true);
  const [includeGitDiff, setIncludeGitDiff] = useState(false);
  const [attachLastError, setAttachLastError] = useState(false);
  const [gitSummary, setGitSummary] = useState<GitSummary>({
    isGitRepo: false,
    branch: '',
    statusLines: [],
    diffText: '',
  });

  const [taskInput, setTaskInput] = useState('');
  const [lastSentTask, setLastSentTask] = useState('');
  const [lastCapturedMarkdown, setLastCapturedMarkdown] = useState('');
  const [handoff, setHandoff] = useState<ParsedHandoff | null>(null);
  const [selectedHandoffPaths, setSelectedHandoffPaths] = useState<string[]>([]);
  const [diffPreviews, setDiffPreviews] = useState<DiffPreviewItem[]>([]);
  const [undoHistory, setUndoHistory] = useState<UndoSummaryItem[]>([]);

  const [agyEvents, setAgyEvents] = useState<Array<AgyStreamEvent & { runId: string }>>([]);
  const [agyRunning, setAgyRunning] = useState(false);
  const [agyConversationId, setAgyConversationId] = useState<string | null>(null);
  const [plannerConversationId, setPlannerConversationId] = useState<string | null>(null);

  const [terminalLogs, setTerminalLogs] = useState<TerminalEvent[]>([]);
  const [terminalRunning, setTerminalRunning] = useState(false);
  const [lastTerminalError, setLastTerminalError] = useState('');
  const [lastTerminalExitCode, setLastTerminalExitCode] = useState<number | null>(null);
  const termBufRef = useRef('');

  const [pipelineStage, setPipelineStage] = useState<PipelineStage>('idle');
  const [pipelineDetail, setPipelineDetail] = useState('');
  const [mcpActivity, setMcpActivity] = useState<McpActivityEvent[]>([]);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('autopilot');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const [savedWorkspaces, setSavedWorkspaces] = useState<WorkspaceEntry[]>([]);
  const [sidebarOpen, setSidebarOpenState] = useState(true);
  const [briefDrawerOpen, setBriefDrawerOpenState] = useState(false);
  const [capabilitiesDrawerOpen, setCapabilitiesDrawerOpenState] = useState(false);
  const [changesDrawerOpen, setChangesDrawerOpenState] = useState(false);
  const [usageDrawerOpen, setUsageDrawerOpenState] = useState(false);
  const [filesDrawerOpen, setFilesDrawerOpenState] = useState(false);
  const [settingsOpen, setSettingsOpenState] = useState(false);
  const [cliOutput, setCliOutput] = useState('');
  const [cliRunning, setCliRunning] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const activeTurnIdRef = useRef<string | null>(null);
  const turnsRef = useRef<ChatTurn[]>([]);
  turnsRef.current = turns;
  const activeChatIdRef = useRef<string | null>(null);
  activeChatIdRef.current = activeChatId;
  const activeChatMetaRef = useRef<{ createdAt: number; title: string; titleLocked: boolean }>({
    createdAt: 0,
    title: '',
    titleLocked: false,
  });
  const chatSessionsRef = useRef<ChatSessionSummary[]>([]);
  chatSessionsRef.current = chatSessions;
  const savedWorkspacesRef = useRef<WorkspaceEntry[]>([]);
  savedWorkspacesRef.current = savedWorkspaces;
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pipelineStageRef = useRef<PipelineStage>(pipelineStage);
  pipelineStageRef.current = pipelineStage;
  const agyRunningRef = useRef(agyRunning);
  agyRunningRef.current = agyRunning;
  const hydratingRef = useRef(true);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const projectBriefRef = useRef<ProjectBriefData | null>(null);
  projectBriefRef.current = projectBrief;
  const agyHealthRef = useRef(agyHealth);
  agyHealthRef.current = agyHealth;
  const geminiStatusRef = useRef(geminiStatus);
  geminiStatusRef.current = geminiStatus;
  const agyConvRef = useRef(agyConversationId);
  agyConvRef.current = agyConversationId;
  const plannerConvRef = useRef(plannerConversationId);
  plannerConvRef.current = plannerConversationId;
  const plannerStreamRawRef = useRef<{ turnId: string; raw: string }>({ turnId: '', raw: '' });
  const plannerThoughtStartRef = useRef<{ turnId: string; at: number }>({ turnId: '', at: 0 });
  const capabilitiesSentChatIdRef = useRef<string | null>(null);
  const compactedContextRef = useRef<string | null>(null);
  const activeTurnPlanOnlyRef = useRef(false);
  const activeTurnGoalModeRef = useRef(false);
  const lastBuilderSummaryRef = useRef<string>('');
  const builderBootMarkedRef = useRef<string>('');
  const activeTurnExtraDirsRef = useRef<string[]>([]);
  const activeTurnAttachmentsNoteRef = useRef<string>('');
  const pendingAttachmentsRef = useRef<ChatAttachment[]>([]);
  pendingAttachmentsRef.current = pendingAttachments;
  const lastSentTaskRef = useRef(lastSentTask);
  lastSentTaskRef.current = lastSentTask;
  const didInitialHydrateRef = useRef(false);
  const dispatchFeedbackRef = useRef<(mode: 'error' | 'diff' | 'both', overrideError?: string) => Promise<void>>(
    async () => {},
  );
  const ingestMarkdownRef = useRef<(markdown: string, sourceLabel?: string) => Promise<void>>(
    async () => {},
  );
  const autoRoundsRef = useRef(0);
  const agyHadErrorRef = useRef(false);
  const lastAgyErrRef = useRef('');
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const filesOpenRef = useRef(filesDrawerOpen);
  filesOpenRef.current = filesDrawerOpen;

  const updateTurn = useCallback((turnId: string, updater: (t: ChatTurn) => ChatTurn) => {
    setTurns((prev) => prev.map((t) => (t.id === turnId ? updater(t) : t)));
  }, []);

  const upsertTurnStep = useCallback((turnId: string, step: ChatWorkStep) => {
    setTurns((prev) =>
      prev.map((t) => {
        if (t.id !== turnId) return t;
        const idx = t.workSteps.findIndex((s) => s.id === step.id);
        if (idx >= 0) {
          const nextSteps = t.workSteps.slice();
          nextSteps[idx] = step;
          return { ...t, workSteps: nextSteps };
        }
        return { ...t, workSteps: [...t.workSteps, step] };
      }),
    );
  }, []);

  const notify = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const syncOverlay = useCallback(
    (sOpen: boolean, fOpen: boolean) => {
      void api?.gemini.setOverlayOpen(sOpen || fOpen);
    },
    [api],
  );

  const refreshTelemetry = useCallback(async () => {
    if (!api) return;
    setTelemetry(await api.app.getTelemetry());
  }, [api]);

  const refreshCapabilities = useCallback(
    async (forceRefresh = false) => {
      if (!api) return;
      try {
        const snap = await api.capabilities.get(settingsRef.current.workspaceRoot, forceRefresh);
        setCapabilities(snap);
      } catch {
        // ignore transient discovery failure
      }
    },
    [api],
  );

  const slashCommands = React.useMemo(
    () => buildAllSlashCommands(capabilities?.customWorkflows),
    [capabilities?.customWorkflows],
  );

  const setBriefDrawerOpen = useCallback(
    (open: boolean) => {
      setBriefDrawerOpenState(open);
      if (open) {
        setCapabilitiesDrawerOpenState(false);
        setChangesDrawerOpenState(false);
        setUsageDrawerOpenState(false);
        setFilesDrawerOpenState(false);
        setSettingsOpenState(false);
        const root = settingsRef.current.workspaceRoot;
        if (api && root) {
          void api.brief.get(root).then((data) => setProjectBrief(data));
        }
      }
      syncOverlay(open || settingsOpenRef.current, filesOpenRef.current);
    },
    [api, syncOverlay],
  );

  const setCapabilitiesDrawerOpen = useCallback(
    (open: boolean) => {
      setCapabilitiesDrawerOpenState(open);
      if (open) {
        setBriefDrawerOpenState(false);
        setChangesDrawerOpenState(false);
        setUsageDrawerOpenState(false);
        setFilesDrawerOpenState(false);
        setSettingsOpenState(false);
        void refreshCapabilities(false);
      }
      syncOverlay(open || settingsOpenRef.current, filesOpenRef.current);
    },
    [refreshCapabilities, syncOverlay],
  );

  const setChangesDrawerOpen = useCallback((open: boolean) => {
    setChangesDrawerOpenState(open);
    if (open) {
      setBriefDrawerOpenState(false);
      setCapabilitiesDrawerOpenState(false);
      setUsageDrawerOpenState(false);
      setFilesDrawerOpenState(false);
      setSettingsOpenState(false);
    }
  }, []);

  const setUsageDrawerOpen = useCallback(
    (open: boolean) => {
      setUsageDrawerOpenState(open);
      if (open) {
        setBriefDrawerOpenState(false);
        setCapabilitiesDrawerOpenState(false);
        setChangesDrawerOpenState(false);
        setFilesDrawerOpenState(false);
        setSettingsOpenState(false);
        void refreshTelemetry();
        if (api) {
          void api.agy.getUsage(false).then((u) => setAgyUsage(u)).catch(() => {});
        }
      }
      syncOverlay(open || settingsOpenRef.current, filesOpenRef.current);
    },
    [api, refreshTelemetry, syncOverlay],
  );

  const setSettingsOpen = useCallback(
    (open: boolean) => {
      setSettingsOpenState(open);
      if (open) {
        setBriefDrawerOpenState(false);
        setCapabilitiesDrawerOpenState(false);
        setChangesDrawerOpenState(false);
        setUsageDrawerOpenState(false);
        setFilesDrawerOpenState(false);
        if (api) {
          void api.agy.getUsage(false).then((u) => setAgyUsage(u)).catch(() => {});
        }
      }
      syncOverlay(open, filesOpenRef.current);
    },
    [api, syncOverlay],
  );

  const setFilesDrawerOpen = useCallback(
    (open: boolean) => {
      setFilesDrawerOpenState(open);
      if (open) {
        setBriefDrawerOpenState(false);
        setCapabilitiesDrawerOpenState(false);
        setChangesDrawerOpenState(false);
        setUsageDrawerOpenState(false);
        setSettingsOpenState(false);
      }
      syncOverlay(settingsOpenRef.current, open);
    },
    [syncOverlay],
  );

  const refreshWorkspace = useCallback(
    async (explicitRoot?: string | null) => {
      if (!api) return;
      const root = explicitRoot !== undefined ? explicitRoot : settingsRef.current.workspaceRoot;
      if (!root) {
        setFileTree([]);
        setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });
        setProjectBrief(null);
        return;
      }
      const [tree, git, history, brief] = await Promise.all([
        api.workspace.scanTree(root),
        api.workspace.getGitSummary(root),
        api.workspace.getUndoHistory(),
        api.brief.get(root),
      ]);
      setFileTree(tree);
      setGitSummary(git);
      setUndoHistory(history);
      setProjectBrief(brief);
    },
    [api],
  );

  const refreshAgyHealth = useCallback(async (forceRefresh = false) => {
    if (!api) return;
    const h = await api.agy.getHealth(forceRefresh);
    setAgyHealth(h);
    return h;
  }, [api]);

  const refreshAgyUsage = useCallback(async (forceRefresh = false) => {
    if (!api) return;
    const u = await api.agy.getUsage(forceRefresh);
    setAgyUsage(u);
  }, [api]);

  const refreshProjectBrief = useCallback(async () => {
    const root = settingsRef.current.workspaceRoot;
    if (!api || !root) return;
    const data = await api.brief.refresh(root);
    setProjectBrief(data);
    notify('success', 'Project Brief refreshed.');
  }, [api, notify]);

  const saveProjectBrief = useCallback(async (markdown: string) => {
    const root = settingsRef.current.workspaceRoot;
    if (!api || !root) return;
    const data = await api.brief.saveBrief(root, markdown);
    setProjectBrief(data);
    notify('success', 'Project Brief saved.');
  }, [api, notify]);

  const saveProjectRules = useCallback(async (markdown: string) => {
    const root = settingsRef.current.workspaceRoot;
    if (!api || !root) return;
    const data = await api.brief.saveRules(root, markdown);
    setProjectBrief(data);
    notify('success', 'Project Rules saved.');
  }, [api, notify]);

  const setBriefSyncToFolder = useCallback(async (enabled: boolean) => {
    const root = settingsRef.current.workspaceRoot;
    if (!api || !root) return;
    const data = await api.brief.setSyncToFolder(root, enabled);
    setProjectBrief(data);
    notify(
      'info',
      enabled
        ? 'Mirroring Project Brief & Rules to .twinpilot/ in your project folder.'
        : 'Stopped mirroring to .twinpilot/ (kept safely inside TwinPilot).',
    );
  }, [api, notify]);

  const signInGeminiWeb = useCallback(async (accountId?: string) => {
    if (!api) return;
    setAuthBusy(true);
    try {
      const res = await api.auth.signInGeminiWeb(accountId);
      const [authSt, gSt] = await Promise.all([
        api.auth.getState(),
        api.gemini.getStatus(),
      ]);
      setGeminiAccounts(authSt.accounts);
      setActiveGeminiAccountId(authSt.activeGeminiAccountId);
      setAccountRouting(authSt.routing);
      setGeminiStatus(gSt);
      if (res.ok) {
        notify('success', res.message);
      } else if (res.canceled) {
        notify('info', res.message);
      } else {
        notify('warning', res.message);
      }
    } finally {
      setAuthBusy(false);
    }
  }, [api, notify]);

  const signInUnified = useCallback(async () => {
    if (!api) return;
    setAuthBusy(true);
    try {
      const res = await api.auth.signInUnified();
      if (res.ok) {
        const [h, u, g] = await Promise.all([
          api.agy.getHealth(true),
          api.agy.getUsage(true),
          api.gemini.getStatus(),
        ]);
        setAgyHealth(h);
        setAgyUsage(u);
        setGeminiStatus(g);
        notify('success', res.message);
      } else if (res.canceled) {
        notify('info', res.message);
      } else {
        notify('warning', res.message);
      }
    } finally {
      setAuthBusy(false);
    }
  }, [api, notify]);

  const switchUnifiedAccount = useCallback(async () => {
    if (!api) return;
    setAuthBusy(true);
    try {
      const recentTurns: BriefTurnSummary[] = turnsRef.current.slice(-6).map((t) => ({
        turnId: t.id,
        timestamp: t.completedAt ?? t.createdAt,
        userRequest: t.userText.slice(0, 140),
        outcome: (t.assistantText || t.stageDetail || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        touchedFiles: t.handoff?.fileBlocks.map((b) => b.path).slice(0, 6) ?? [],
      }));
      const root = settingsRef.current.workspaceRoot;
      const res = await api.auth.switchUnifiedAccount({
        projectPath: root,
        recentTurns,
      });
      if (res.ok) {
        // Start a fresh backend session on the new account while keeping TwinPilot chat visible
        setAgyConversationId(null);
        agyConvRef.current = null;
        setPlannerConversationId(null);
        plannerConvRef.current = null;
        lastBuilderSummaryRef.current = '';
        const [h, u, g, brief] = await Promise.all([
          api.agy.getHealth(true),
          api.agy.getUsage(true),
          api.gemini.getStatus(),
          root ? api.brief.get(root) : Promise.resolve(null),
        ]);
        setAgyHealth(h);
        setAgyUsage(u);
        setGeminiStatus(g);
        if (brief) setProjectBrief(brief);
        notify(
          'success',
          res.email
            ? `Switched to ${res.email} — Project Brief & Rules ready for your next message.`
            : 'Switched account — Project Brief & Rules ready for your next message.',
        );
      } else if (res.canceled) {
        notify('info', res.message);
      } else {
        notify('warning', res.message);
      }
    } finally {
      setAuthBusy(false);
    }
  }, [api, notify]);

  const refreshGeminiModels = useCallback(async () => {
    if (!api) return;
    const st = await api.gemini.refreshModels();
    setGeminiStatus(st);
    return st;
  }, [api]);

  const refreshBridgeAndCompanion = useCallback(async () => {
    if (!api) return;
    const [b, c, cli] = await Promise.all([
      api.bridge.getStatus(),
      api.companion.getStatus(),
      api.geminiCli.getStatus(),
    ]);
    if (b) setBridgeStatus(b);
    if (c) setCompanionStatus(c);
    if (cli) setGeminiCliStatus(cli);
  }, [api]);

  const updateSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      const nextOptimistic = { ...settingsRef.current, ...partial };
      settingsRef.current = nextOptimistic;
      setSettings(nextOptimistic);
      if (!api) return;
      const saved = await api.app.updateSettings(partial);
      settingsRef.current = saved;
      setSettings(saved);
    },
    [api],
  );

  const runAgyPromptInternal = useCallback(
    async (
      prompt: string,
      recordSource: 'handoff' | 'solo' | 'verify',
      opts?: {
        userApproved?: boolean;
        overrideModel?: string;
        overrideEffort?: AgyEffort;
        routingReason?: string;
        extraDirs?: string[];
      },
    ) => {
      if (!api) {
        notify('warning', 'Antigravity CLI runs inside the TwinPilot desktop app.');
        return;
      }
      const root = settingsRef.current.workspaceRoot;
      const tid = activeTurnIdRef.current;
      if (!root) {
        setPipelineStage('error');
        setPipelineDetail('Select a project folder before applying changes.');
        if (tid) {
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: 'Select a project folder first.',
            error: 'Choose a project folder so TwinPilot knows where to apply edits.',
            completedAt: Date.now(),
          }));
        }
        notify('warning', 'Open a project folder first.');
        return;
      }
      const chosenRawModel = opts?.overrideModel || settingsRef.current.agyModel;
      const resolvedTarget =
        chosenRawModel.toLowerCase() === 'auto'
          ? selectBestBuilderForTier('balanced', agyHealthRef.current.models)
          : {
              slug: chosenRawModel,
              effort:
                opts?.overrideEffort ??
                parseAgyModelSelection(chosenRawModel, agyHealthRef.current.models).effort ??
                settingsRef.current.agyEffort,
              label: parseAgyModelSelection(chosenRawModel, agyHealthRef.current.models).shortLabel,
            };

      setActiveTab('autopilot');
      setAgyRunning(true);
      agyHadErrorRef.current = false;
      lastAgyErrRef.current = '';
      builderBootMarkedRef.current = '';
      setPipelineStage('agy_executing');
      setPipelineDetail(`${resolvedTarget.label} is working...`);
      if (tid) {
        upsertTurnStep(tid, {
          id: `agy_boot_${tid}`,
          phase: 'working',
          title: `${resolvedTarget.label} is starting...`,
          status: 'running',
          timestamp: Date.now(),
        });
        updateTurn(tid, (t) => ({
          ...t,
          stage: 'agy_executing',
          stageDetail: `${resolvedTarget.label} is working...`,
          resolvedAgyModel: resolvedTarget.slug,
          routingReason: opts?.routingReason ?? t.routingReason,
          error: null,
        }));
      }

      const perm = derivePermissionMode(settingsRef.current);
      const effectiveMode: AgyMode =
        perm === 'plan'
          ? 'plan'
          : perm === 'ask'
            ? opts?.userApproved
              ? 'accept-edits'
              : 'plan'
            : perm === 'auto'
              ? 'auto'
              : 'accept-edits';
      const skipPermissions = perm === 'auto';

      let effectivePrompt = prompt;
      const brief = projectBriefRef.current;
      if (brief && !effectivePrompt.includes('## Project Rules')) {
        const prefixParts: string[] = [];
        if (brief.rulesMarkdown.trim()) {
          prefixParts.push(`## Project Rules\n${brief.rulesMarkdown.trim()}`);
        }
        if (!agyConvRef.current || brief.meta.accountHandoffPending) {
          if (brief.meta.accountHandoffPending) {
            prefixParts.push(
              `## Account Switch Handoff\nContinuing work on a new Google account (switched from ${brief.meta.handoffFromEmail || 'previous account'}).`,
            );
          }
          if (brief.briefMarkdown.trim()) {
            prefixParts.push(`## Project Brief\n${brief.briefMarkdown.trim().slice(0, 4500)}`);
          }
        }
        if (prefixParts.length > 0) {
          effectivePrompt = `${prefixParts.join('\n\n')}\n\n${effectivePrompt}`;
        }
        if (brief.meta.accountHandoffPending) {
          void api.brief.clearHandoffPending(root);
          setProjectBrief((prev) =>
            prev
              ? {
                  ...prev,
                  meta: { ...prev.meta, accountHandoffPending: false, handoffFromEmail: null },
                }
              : prev,
          );
        }
      }

      const res = await api.agy.runPrompt({
        prompt: effectivePrompt,
        workspaceRoot: root,
        model: resolvedTarget.slug,
        effort: resolvedTarget.effort,
        mode: effectiveMode,
        skipPermissions,
        conversationId: settingsRef.current.continueAgySession ? agyConvRef.current : null,
        extraDirs: opts?.extraDirs ?? (activeTurnExtraDirsRef.current.length > 0 ? activeTurnExtraDirsRef.current : undefined),
        recordSource,
      });
      await refreshTelemetry();
      if (!res.ok) {
        setAgyRunning(false);
        setPipelineStage('error');
        setPipelineDetail(res.message || 'Could not start Antigravity.');
        if (tid) {
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: 'Could not start Antigravity.',
            error: res.message || 'Could not start Antigravity.',
            workSteps: t.workSteps.map((s) =>
              s.status === 'running' ? { ...s, status: 'error' } : s,
            ),
            completedAt: Date.now(),
          }));
        }
        notify('error', res.message || 'Could not start Antigravity.');
      }
    },
    [api, notify, refreshTelemetry, updateTurn, upsertTurnStep],
  );

  const dispatchFeedbackInternal = useCallback(
    async (mode: 'error' | 'diff' | 'both', overrideError?: string) => {
      if (!api) return;
      const root = settingsRef.current.workspaceRoot ?? '';
      const freshGit = root ? await api.workspace.getGitSummary(root) : gitSummary;
      setGitSummary(freshGit);

      const errText = overrideError ?? lastTerminalError;
      const taskText =
        mode === 'error'
          ? `Execution or verification failed. Diagnose the root cause and provide exact fixed file blocks.\n\nOriginal task: ${lastSentTask}`
          : mode === 'diff'
            ? `Review the current git diff for bugs, regressions, or edge cases.\n\nOriginal task: ${lastSentTask}`
            : `Review the execution results and git diff. Fix any issue found.\n\nOriginal task: ${lastSentTask}`;

      setPipelineStage('reviewing');
      setPipelineDetail('Sending feedback back to Gemini...');

      const packed = await api.workspace.autoPackPrompt({
        rootDir: root,
        userTask: taskText,
        combo: 'think-build-review',
        pinnedPaths: [],
        includeGitStatus: true,
        includeGitDiff: mode === 'diff' || mode === 'both',
        lastError: mode === 'error' || mode === 'both' ? errText : '',
        autoAttach: false,
        geminiEffort: settingsRef.current.geminiEffort,
        customTemplate: settingsRef.current.handoffTemplate,
      });
      await refreshTelemetry();

      const conn = settingsRef.current.geminiConnector;
      if (conn === 'gemini-web') {
        const gemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Reviewing with Gemini Chat (${gemLabel})...`);
        const res = await api.gemini.runWebPrompt({
          prompt: packed.prompt,
          modelLabel: settingsRef.current.geminiModel,
          effort: settingsRef.current.geminiEffort,
        });
        await refreshTelemetry();
        if (res.ok && res.markdown) {
          await ingestMarkdown(res.markdown, gemLabel, {
            durationSeconds: res.durationMs ? Math.max(0.5, res.durationMs / 1000) : undefined,
          });
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.error || 'Could not complete review in Gemini Chat.');
        }
      } else if (conn === 'unified-oauth') {
        const gemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Reviewing with ${gemLabel}...`);
        const res = await api.agy.runPlannerPrompt({
          prompt: packed.prompt,
          workspaceRoot: root,
          model: settingsRef.current.geminiModel,
          effort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
        });
        await refreshTelemetry();
        if (res.ok && res.markdown) {
          await ingestMarkdown(res.markdown, gemLabel);
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.error || 'Could not complete review.');
        }
      } else if (conn === 'embedded') {
        const res = await api.gemini.injectPrompt(
          packed.prompt,
          settingsRef.current.autoSubmitGemini,
        );
        if (res.ok) {
          setPipelineStage('gemini_thinking');
          setPipelineDetail('Gemini reviewing feedback...');
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.message);
        }
      } else if (conn === 'chrome-bridge') {
        const res = await api.bridge.injectPrompt(
          packed.prompt,
          settingsRef.current.autoSubmitGemini,
        );
        if (res.ok) {
          setPipelineStage('gemini_thinking');
          setPipelineDetail('Gemini tab reviewing feedback...');
        }
      } else {
        await api.app.copyText(packed.prompt);
        setPipelineStage('idle');
        notify('success', 'Review prompt copied to clipboard.');
      }
    },
    [api, gitSummary, lastSentTask, lastTerminalError, notify, refreshTelemetry],
  );

  const ingestMarkdown = useCallback(
    async (
      markdown: string,
      sourceLabel = 'Gemini',
      meta?: { durationSeconds?: number; thinkingTokens?: number; modelLabelOverride?: string },
    ) => {
      if (!markdown.trim() || !api) return;
      const splitThought = splitThinkingStream(markdown, false);
      const cleanMarkdown = stripRoutingDirective(splitThought.answer || markdown, false);
      setLastCapturedMarkdown(cleanMarkdown);
      setPipelineStage('parsing');
      setPipelineDetail(`Finalizing ${sourceLabel} response...`);

      const parsedRaw = await api.workspace.parseResponse(cleanMarkdown);
      const parsed: ParsedHandoff = {
        ...parsedRaw,
        rawMarkdown: cleanMarkdown,
      };
      const route = resolveTurnRoute(lastSentTaskRef.current, {
        ...parsedRaw,
        rawMarkdown: markdown,
      });
      const tidForLabel = activeTurnIdRef.current;
      const executedModelId = tidForLabel
        ? turnsRef.current.find((t) => t.id === tidForLabel)?.geminiModel
        : undefined;
      const gemLabel =
        meta?.modelLabelOverride ||
        formatGeminiModelLabel(
          executedModelId || settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );

      setHandoff(parsed);
      setSelectedHandoffPaths(parsed.fileBlocks.map((b) => b.path));
      setActiveTab('autopilot');

      const root = settingsRef.current.workspaceRoot;
      let previews: DiffPreviewItem[] = [];
      if (root && parsed.fileBlocks.length > 0) {
        previews = await api.workspace.previewApply(root, parsed.fileBlocks);
        setDiffPreviews(previews);
      } else {
        setDiffPreviews([]);
      }

      const tid = activeTurnIdRef.current;
      const combo = settingsRef.current.combo;
      const perm = derivePermissionMode(settingsRef.current);
      const isPlanOnlyTurn = activeTurnPlanOnlyRef.current;
      const isGoalTurn = activeTurnGoalModeRef.current;
      const autoOn =
        !isPlanOnlyTurn &&
        (isGoalTurn || ((perm === 'pilot' || perm === 'auto') && settingsRef.current.autoHandoff));

      const thoughtDur =
        meta?.durationSeconds ??
        (tid && plannerThoughtStartRef.current.turnId === tid && plannerThoughtStartRef.current.at > 0
          ? Math.max(0.5, (Date.now() - plannerThoughtStartRef.current.at) / 1000)
          : undefined);

      if (tid) {
        updateTurn(tid, (t) => ({
          ...t,
          geminiMarkdown: cleanMarkdown,
          handoff: parsed,
          diffPreviews: previews,
          selectedPaths: parsed.fileBlocks.map((b) => b.path),
          routingAction: route.action,
          routingReason: route.reason,
          plannerThought: splitThought.thought || t.plannerThought,
          plannerThoughtDurationSec:
            splitThought.thought || t.plannerThought
              ? (t.plannerThoughtDurationSec ?? thoughtDur)
              : t.plannerThoughtDurationSec,
          plannerThinkingTokens: meta?.thinkingTokens ?? t.plannerThinkingTokens,
        }));
      }

      // If /plan command was used, stop after presenting the plan with 1-click Approve & Build
      if (isPlanOnlyTurn) {
        setPipelineStage('done');
        setPipelineDetail('Plan ready — review and click Approve & Build.');
        if (tid) {
          upsertTurnStep(tid, {
            id: `gem_${tid}`,
            phase: 'thinking',
            kind: 'plan',
            title: `Plan ready with ${gemLabel}`,
            status: 'done',
            durationSeconds: thoughtDur,
            timestamp: Date.now(),
          });
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'done',
            stageDetail: root
              ? 'Plan ready — click Approve & Build when ready.'
              : 'Plan ready — connect or create a folder to build.',
            assistantText: cleanMarkdown,
            commandMode: 'plan',
            needsWorkspaceToBuild: !root && (route.action === 'build' || parsed.fileBlocks.length > 0),
            suggestedProjectName: !root ? deriveProjectSlug(lastSentTaskRef.current) : undefined,
            workSteps: t.workSteps.map((s) =>
              s.status === 'running' ? { ...s, status: 'done' } : s,
            ),
            completedAt: Date.now(),
          }));
        }
        return;
      }

      // Standalone chat build prompt: keep the plan clean and offer 1-click Create/Connect folder
      if (
        !root &&
        (route.action === 'build' || (combo === 'direct-apply' && parsed.fileBlocks.length > 0))
      ) {
        setPipelineStage('done');
        setPipelineDetail('Choose a project folder to build.');
        if (tid) {
          upsertTurnStep(tid, {
            id: `gem_${tid}`,
            phase: 'thinking',
            kind: 'plan',
            title: `Planned with ${gemLabel}`,
            status: 'done',
            durationSeconds: thoughtDur,
            timestamp: Date.now(),
          });
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'done',
            stageDetail: 'Plan ready — choose a folder to build in.',
            assistantText: cleanMarkdown,
            needsWorkspaceToBuild: true,
            suggestedProjectName: deriveProjectSlug(lastSentTaskRef.current),
            workSteps: t.workSteps.map((s) =>
              s.status === 'running' ? { ...s, status: 'done' } : s,
            ),
            completedAt: Date.now(),
          }));
        }
        return;
      }

      // Direct Edit: apply clean, non-unsafe file blocks automatically when Auto-Handoff is ON
      if (combo === 'direct-apply' && autoOn && root && parsed.fileBlocks.length > 0) {
        const safeBlocks = parsed.fileBlocks.filter((b) => {
          const pv = previews.find((p) => p.id === b.id);
          return pv && pv.status !== 'unsafe';
        });
        if (safeBlocks.length > 0 && safeBlocks.length === parsed.fileBlocks.length) {
          const applyRes = await api.workspace.applyBlocks(root, safeBlocks);
          await refreshTelemetry();
          await refreshWorkspace(root);
          setPipelineStage('done');
          setPipelineDetail(
            `Updated ${applyRes.appliedPaths.length} file(s). Undo available.`,
          );
          if (tid) {
            upsertTurnStep(tid, {
              id: `gem_${tid}`,
              phase: 'thinking',
              title: `${gemLabel} prepared ${parsed.fileBlocks.length} file${parsed.fileBlocks.length === 1 ? '' : 's'}`,
              status: 'done',
              timestamp: Date.now(),
            });
            upsertTurnStep(tid, {
              id: `apply_${tid}`,
              phase: 'applying',
              title: `Updated ${applyRes.appliedPaths.length} file${applyRes.appliedPaths.length === 1 ? '' : 's'}`,
              status: 'done',
              timestamp: Date.now(),
            });
            updateTurn(tid, (t) => ({
              ...t,
              stage: 'done',
              stageDetail: `Updated ${applyRes.appliedPaths.length} file(s).`,
              appliedCount: applyRes.appliedPaths.length,
              undoBatchId: applyRes.batchId,
              assistantText: parsed.summary || `Updated ${applyRes.appliedPaths.length} file(s) in your project.`,
              completedAt: Date.now(),
            }));
          }
          notify('success', `Updated ${applyRes.appliedPaths.length} file(s).`);
          return;
        }
        setPipelineStage('done');
        setPipelineDetail('Edits ready — review flagged file(s) before applying.');
        if (tid) {
          upsertTurnStep(tid, {
            id: `gem_${tid}`,
            phase: 'thinking',
            title: `${gemLabel} finished planning`,
            status: 'done',
            timestamp: Date.now(),
          });
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'done',
            stageDetail: 'Review proposed edits before applying.',
            assistantText: parsed.summary || 'Some proposed edits need review before applying.',
            completedAt: Date.now(),
          }));
        }
        return;
      }

      // Think-First Auto Handoff: automatically execute in Builder when action === 'build'
      if (
        autoOn &&
        (combo === 'architect-execute' || combo === 'fast-pair' || combo === 'think-build-review') &&
        root
      ) {
        if (route.action === 'direct') {
          setPipelineStage('done');
          setPipelineDetail('Completed.');
          if (tid) {
            upsertTurnStep(tid, {
              id: `gem_${tid}`,
              phase: 'thinking',
              title: `Answered with ${gemLabel}`,
              status: 'done',
              timestamp: Date.now(),
            });
            updateTurn(tid, (t) => ({
              ...t,
              stage: 'done',
              stageDetail: 'Completed.',
              assistantText: cleanMarkdown,
              workSteps: t.workSteps.map((s) =>
                s.status === 'running' ? { ...s, status: 'done' } : s,
              ),
              completedAt: Date.now(),
            }));
          }
          if (!isTrivialGreeting(lastSentTaskRef.current) && tid) {
            void api.brief
              .recordTurn(root, {
                turnId: tid,
                timestamp: Date.now(),
                userRequest: lastSentTaskRef.current.slice(0, 140),
                outcome: cleanMarkdown.replace(/\s+/g, ' ').trim().slice(0, 200),
                touchedFiles: [],
              })
              .then((b) => {
                if (b) setProjectBrief(b);
              })
              .catch(() => {});
          }
          return;
        }

        // Resolve target Builder model (Auto picks best model for the Planner's tier!)
        const isAutoBuilder = settingsRef.current.agyModel.toLowerCase() === 'auto';
        const targetBuilder = isAutoBuilder
          ? selectBestBuilderForTier(route.tier, agyHealthRef.current.models)
          : {
              slug: settingsRef.current.agyModel,
              effort:
                parseAgyModelSelection(settingsRef.current.agyModel, agyHealthRef.current.models)
                  .effort ?? settingsRef.current.agyEffort,
              label: parseAgyModelSelection(
                settingsRef.current.agyModel,
                agyHealthRef.current.models,
              ).shortLabel,
            };

        if (tid) {
          upsertTurnStep(tid, {
            id: `gem_${tid}`,
            phase: 'thinking',
            title: isAutoBuilder
              ? `Planned with ${gemLabel} · selected ${targetBuilder.label}`
              : `${gemLabel} finished planning`,
            status: 'done',
            timestamp: Date.now(),
          });
          // Immediately add an active running Builder step (0ms dead gap!) and clear draft text
          upsertTurnStep(tid, {
            id: `agy_boot_${tid}`,
            phase: 'working',
            title: `${targetBuilder.label} is starting...`,
            status: 'running',
            timestamp: Date.now(),
          });
          updateTurn(tid, (t) => ({
            ...t,
            stage: 'agy_executing',
            stageDetail: `${targetBuilder.label} is working...`,
            resolvedAgyModel: targetBuilder.slug,
            assistantText: '',
          }));
        }

        const blocks = parsed.fileBlocks.map(
          (b) =>
            `### File: ${b.path}\n\`\`\`${b.isDiff ? 'diff' : b.language}\n${b.content.trimEnd()}\n\`\`\``,
        );
        const verify = settingsRef.current.verifyCommand.trim();
        const attNote = activeTurnAttachmentsNoteRef.current;
        const prompt = [
          'Execute this approved plan from Gemini in the workspace. Apply edits cleanly and report exact results concisely.',
          attNote ? `\nAttached items:\n${attNote}` : '',
          parsed.summary ? `\nSummary:\n${parsed.summary}` : '',
          parsed.steps.length
            ? `\nSteps:\n${parsed.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
            : '',
          blocks.length
            ? `\nFiles:\n${blocks.join('\n\n')}`
            : `\nResponse:\n${cleanMarkdown.slice(0, 18000)}`,
          verify
            ? `\nVerification: Run \`${verify}\` and report pass/fail.`
            : parsed.shellCommands.length
              ? `\nVerification: Run ${parsed.shellCommands
                  .slice(0, 2)
                  .map((c) => `\`${c}\``)
                  .join(', ')} and report pass/fail.`
              : '',
        ]
          .filter(Boolean)
          .join('\n');

        void runAgyPromptInternal(prompt, 'handoff', {
          overrideModel: targetBuilder.slug,
          overrideEffort: targetBuilder.effort,
          routingReason: route.reason,
          extraDirs:
            activeTurnExtraDirsRef.current.length > 0 ? activeTurnExtraDirsRef.current : undefined,
        });
        return;
      }

      setPipelineStage('done');
      const doneMsg =
        perm === 'plan'
          ? 'Plan ready.'
          : perm === 'ask' && parsed.fileBlocks.length > 0
            ? 'Edits ready — review and click Apply Changes or Run with Antigravity.'
            : parsed.fileBlocks.length > 0
              ? `Prepared ${parsed.fileBlocks.length} file edit(s).`
              : 'Response ready.';
      setPipelineDetail(doneMsg);
      if (tid) {
        upsertTurnStep(tid, {
          id: `gem_${tid}`,
          phase: 'thinking',
          title: `${gemLabel} finished${parsed.fileBlocks.length > 0 ? ` (${parsed.fileBlocks.length} file${parsed.fileBlocks.length === 1 ? '' : 's'})` : ''}`,
          status: 'done',
          timestamp: Date.now(),
        });
        updateTurn(tid, (t) => ({
          ...t,
          stage: 'done',
          stageDetail: doneMsg,
          assistantText: cleanMarkdown,
          workSteps: t.workSteps.map((s) =>
            s.status === 'running' ? { ...s, status: 'done' } : s,
          ),
          completedAt: Date.now(),
        }));
      }
    },
    [api, notify, refreshTelemetry, refreshWorkspace, runAgyPromptInternal, updateTurn, upsertTurnStep],
  );

  const setSidebarOpen = useCallback(
    (open: boolean) => {
      setSidebarOpenState(open);
      void updateSettings({ sidebarOpen: open });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api],
  );

  const isBusyNow = useCallback(() => {
    const st = pipelineStageRef.current;
    return (
      agyRunningRef.current ||
      st === 'packing' ||
      st === 'gemini_thinking' ||
      st === 'parsing' ||
      st === 'agy_executing' ||
      st === 'reviewing'
    );
  }, []);

  const refreshHistory = useCallback(async () => {
    if (!api) return;
    const list = await api.history.list();
    setChatSessions(list);
  }, [api]);

  const refreshSavedWorkspaces = useCallback(async () => {
    if (!api) return;
    const list = await api.workspace.listSaved();
    setSavedWorkspaces(list);
  }, [api]);

  const flushActiveChatSave = useCallback(async (): Promise<ChatSessionSummary | null> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!api || turnsRef.current.length === 0) return null;

    let id = activeChatIdRef.current;
    const isNew = !id;
    if (!id) {
      id = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeChatIdRef.current = id;
      setActiveChatId(id);
    }

    const curTurns = turnsRef.current;
    const meta = activeChatMetaRef.current;
    const createdAt = meta.createdAt || curTurns[0]?.createdAt || Date.now();
    if (!meta.createdAt) {
      activeChatMetaRef.current.createdAt = createdAt;
    }

    const s = settingsRef.current;
    const record: ChatSessionRecord = {
      id,
      title: meta.titleLocked ? meta.title : '',
      titleLocked: meta.titleLocked || undefined,
      workspaceRoot: s.workspaceRoot ?? null,
      workspaceName: getWsName(s.workspaceRoot),
      createdAt,
      updatedAt: Date.now(),
      turnCount: curTurns.length,
      preview: '',
      combo: s.combo,
      geminiModel: s.geminiModel,
      geminiEffort: s.geminiEffort,
      agyModel: s.agyModel,
      agyEffort: s.agyEffort,
      agyConversationId: agyConvRef.current,
      plannerConversationId: plannerConvRef.current,
      compactedContextSummary: compactedContextRef.current,
      turns: curTurns,
    };

    const summary = await api.history.save(record);
    activeChatMetaRef.current = {
      createdAt: summary.createdAt,
      title: summary.title,
      titleLocked: Boolean(summary.titleLocked),
    };
    setChatSessions((prev) =>
      [summary, ...prev.filter((item) => item.id !== summary.id)].sort(
        (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
      ),
    );
    if (isNew || settingsRef.current.lastActiveChatId !== id) {
      void updateSettings({ lastActiveChatId: id });
    }
    return summary;
  }, [api, updateSettings]);

  const hydrateSessionIntoView = useCallback((session: ChatSessionRecord | null) => {
    if (!session) {
      setActiveChatId(null);
      activeChatIdRef.current = null;
      activeChatMetaRef.current = { createdAt: 0, title: '', titleLocked: false };
      setTurns([]);
      activeTurnIdRef.current = null;
      setHandoff(null);
      setSelectedHandoffPaths([]);
      setDiffPreviews([]);
      setAgyEvents([]);
      setAgyConversationId(null);
      agyConvRef.current = null;
      setPlannerConversationId(null);
      plannerConvRef.current = null;
      plannerStreamRawRef.current = { turnId: '', raw: '' };
      plannerThoughtStartRef.current = { turnId: '', at: 0 };
      capabilitiesSentChatIdRef.current = null;
      compactedContextRef.current = null;
      lastBuilderSummaryRef.current = '';
      setLastAutoContext(null);
      setLastSentTask('');
      setLastCapturedMarkdown('');
      setPipelineStage('idle');
      setPipelineDetail('');
      return;
    }

    const loadedTurns = session.turns ?? [];
    const lastTurn = loadedTurns[loadedTurns.length - 1] ?? null;

    setActiveChatId(session.id);
    activeChatIdRef.current = session.id;
    activeChatMetaRef.current = {
      createdAt: session.createdAt,
      title: session.title,
      titleLocked: Boolean(session.titleLocked),
    };
    setTurns(loadedTurns);
    activeTurnIdRef.current = lastTurn?.id ?? null;
    setAgyConversationId(session.agyConversationId ?? null);
    agyConvRef.current = session.agyConversationId ?? null;
    setPlannerConversationId(session.plannerConversationId ?? null);
    plannerConvRef.current = session.plannerConversationId ?? null;
    plannerStreamRawRef.current = { turnId: '', raw: '' };
    plannerThoughtStartRef.current = { turnId: '', at: 0 };
    capabilitiesSentChatIdRef.current = null;
    compactedContextRef.current = session.compactedContextSummary ?? null;
    lastBuilderSummaryRef.current = '';
    setLastSentTask(lastTurn?.userText ?? '');
    setLastCapturedMarkdown(lastTurn?.geminiMarkdown ?? '');
    setHandoff(lastTurn?.handoff ?? null);
    setSelectedHandoffPaths(lastTurn?.selectedPaths ?? []);
    setDiffPreviews(lastTurn?.diffPreviews ?? []);
    setLastAutoContext(lastTurn?.autoContext ?? null);
    setAgyEvents([]);
    setPipelineStage('idle');
    setPipelineDetail('');
  }, []);

  // Auto-save active chat session (debounced during streaming, immediate on completion/error)
  useEffect(() => {
    if (!api || hydratingRef.current || turns.length === 0) return;
    const latest = turns[turns.length - 1];
    const settled = latest?.stage === 'done' || latest?.stage === 'error';

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    if (settled) {
      void flushActiveChatSave();
    } else {
      saveTimerRef.current = setTimeout(() => {
        void flushActiveChatSave();
      }, 450);
    }

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [api, turns, agyConversationId, flushActiveChatSave]);

  // Keep latest callbacks accessible from single-subscription IPC listeners
  dispatchFeedbackRef.current = dispatchFeedbackInternal;
  ingestMarkdownRef.current = ingestMarkdown;

  // One-time initial app hydration & silent planner prewarm
  useEffect(() => {
    if (!api || didInitialHydrateRef.current) return;
    didInitialHydrateRef.current = true;

    void (async () => {
      try {
        const s = await api.app.getSettings();
        settingsRef.current = s;
        setSettings(s);
        setSidebarOpenState(typeof s.sidebarOpen === 'boolean' ? s.sidebarOpen : true);

        const [authState, savedList, historyList] = await Promise.all([
          api.auth.getState(),
          api.workspace.listSaved(),
          api.history.list(),
        ]);
        setGeminiAccounts(authState.accounts);
        setActiveGeminiAccountId(authState.activeGeminiAccountId);
        setAccountRouting(authState.routing);
        setSavedWorkspaces(savedList);
        setChatSessions(historyList);

        if (s.lastActiveChatId && historyList.some((h) => h.id === s.lastActiveChatId)) {
          const loaded = await api.history.get(s.lastActiveChatId);
          const sameWorkspace =
            !s.workspaceRoot ||
            normalizeWsKey(loaded?.workspaceRoot) === normalizeWsKey(s.workspaceRoot);
          if (loaded && sameWorkspace && !activeTurnIdRef.current) {
            hydrateSessionIntoView(loaded);
          }
        }

        await refreshTelemetry();
        const firstHealth = await refreshAgyHealth(false);
        if (firstHealth?.status === 'error') {
          setTimeout(() => {
            void refreshAgyHealth(true);
          }, 3000);
        } else if (firstHealth?.status === 'ready') {
          void api.agy.getUsage(false).then((u) => setAgyUsage(u)).catch(() => {});
          if (s.geminiConnector === 'unified-oauth') {
            setTimeout(() => {
              const cur = settingsRef.current;
              if (
                cur.geminiConnector === 'unified-oauth' &&
                agyHealthRef.current.status === 'ready' &&
                !activeTurnIdRef.current
              ) {
                void api.agy
                  .prewarmPlanner({
                    workspaceRoot: cur.workspaceRoot ?? '',
                    model: cur.geminiModel,
                    effort: (cur.geminiEffort as AgyEffort) || 'medium',
                    conversationId: plannerConvRef.current,
                  })
                  .catch(() => {});
              }
            }, 900);
          }
        }
        await refreshBridgeAndCompanion();
        void refreshCapabilities(false);
        if (s.workspaceRoot) {
          await refreshWorkspace(s.workspaceRoot);
        }
        const gStatus = await api.gemini.getStatus();
        setGeminiStatus(gStatus);
      } finally {
        hydratingRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // Persistent IPC event listeners (subscribe once per app lifetime)
  useEffect(() => {
    if (!api) return;

    const unsubs = [
      api.auth.onStateChanged((st) => {
        setGeminiAccounts(st.accounts);
        setActiveGeminiAccountId(st.activeGeminiAccountId);
        setAccountRouting(st.routing);
      }),
      api.gemini.onStatus((st) => {
        setGeminiStatus(st);
        if (st.detectedEmail && st.activeAccountId) {
          setGeminiAccounts((prev) =>
            prev.map((a) =>
              a.id === st.activeAccountId
                ? {
                    ...a,
                    email: st.detectedEmail ?? a.email,
                    status: st.rateLimited ? 'rate_limited' : st.state === 'signed_out' ? 'signed_out' : 'signed_in',
                  }
                : a,
            ),
          );
        }
      }),
      api.gemini.onCaptured((cap) => {
        if (cap.ok && cap.markdown) {
          void ingestMarkdownRef.current(cap.markdown, 'Gemini');
        }
      }),
      api.bridge.onStatus((st) => setBridgeStatus(st)),
      api.bridge.onMcpActivity((evt) => {
        setMcpActivity((prev) => [evt, ...prev.filter((p) => p.id !== evt.id)].slice(0, 12));
        if (evt.source === 'Auto-Failover') {
          void api.gemini.listAccounts().then((res) => {
            setGeminiAccounts(res.accounts);
            setActiveGeminiAccountId(res.activeAccountId);
          });
        }
        if (evt.phase === 'started') {
          setPipelineStage('gemini_thinking');
          setPipelineDetail(`Antigravity → Gemini (${evt.model || 'active'})`);
          if (evt.source === 'Auto-Failover') {
            void refreshTelemetry();
          }
        } else if (evt.phase === 'completed') {
          setPipelineStage('done');
          setPipelineDetail(`Returned reply to Antigravity (${Math.round((evt.durationMs ?? 0) / 1000)}s)`);
          void refreshTelemetry();
        } else {
          setPipelineStage('error');
          setPipelineDetail(evt.preview);
          void refreshTelemetry();
        }
      }),
      api.companion.onClipboardCapture((md) => {
        void ingestMarkdownRef.current(md, 'Clipboard');
      }),
      api.geminiCli.onDelta((chunk) => {
        if (chunk.stream === 'done') {
          setCliRunning(false);
        } else {
          setCliOutput((prev) => prev + chunk.text);
        }
      }),
      api.gemini.onWebEvent((evt) => {
        const tid = evt.turnId || activeTurnIdRef.current;
        if (!tid || tid !== activeTurnIdRef.current) return;
        const turnModelId = turnsRef.current.find((t) => t.id === tid)?.geminiModel;
        const gemLabel = formatGeminiModelLabel(
          turnModelId || settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        const stepId = `gem_${tid}`;

        if (evt.kind === 'meta' && evt.text) {
          setPipelineDetail(evt.text);
          updateTurn(tid, (t) => {
            const idx = t.workSteps.findIndex((s) => s.id === stepId);
            const nextSteps = t.workSteps.slice();
            if (idx >= 0) {
              nextSteps[idx] = { ...nextSteps[idx], title: evt.text || nextSteps[idx].title, status: 'running' };
            } else {
              nextSteps.push({
                id: stepId,
                phase: 'thinking',
                kind: 'thought',
                title: evt.text || `Thinking with Gemini Chat...`,
                status: 'running',
                timestamp: Date.now(),
                startedAt: Date.now(),
              });
            }
            return { ...t, stageDetail: evt.text || t.stageDetail, workSteps: nextSteps };
          });
          return;
        }

        if (evt.kind === 'thought' && evt.text) {
          if (plannerThoughtStartRef.current.turnId !== tid) {
            plannerThoughtStartRef.current = { turnId: tid, at: Date.now() };
          }
          const title = `Thinking with Gemini Chat (${gemLabel})...`;
          setPipelineDetail(title);
          updateTurn(tid, (t) => ({
            ...t,
            stageDetail: title,
            plannerThought: `${t.plannerThought ?? ''}${evt.text ?? ''}`,
          }));
          return;
        }

        if (evt.kind === 'text' && evt.text) {
          if (plannerStreamRawRef.current.turnId !== tid) {
            plannerStreamRawRef.current = { turnId: tid, raw: '' };
          }
          plannerStreamRawRef.current.raw += evt.text;
          const split = splitThinkingStream(plannerStreamRawRef.current.raw, true);
          const visibleText = stripRoutingDirective(split.answer, true);
          const detailText = split.isInsideThinking
            ? `Thinking with Gemini Chat (${gemLabel})...`
            : `Gemini Chat is writing...`;
          setPipelineDetail(detailText);
          updateTurn(tid, (t) => {
            const idx = t.workSteps.findIndex((s) => s.id === stepId);
            const nextSteps = t.workSteps.slice();
            if (idx >= 0) {
              nextSteps[idx] = { ...nextSteps[idx], title: detailText, status: 'running' };
            }
            return {
              ...t,
              stageDetail: detailText,
              plannerThought: split.thought || t.plannerThought,
              assistantText: visibleText,
              workSteps: nextSteps,
            };
          });
        }
      }),
      api.agy.onPlannerEvent((evt) => {
        const tid = evt.turnId || activeTurnIdRef.current;
        if (!tid || tid !== activeTurnIdRef.current) return;
        if (evt.conversationId) {
          plannerConvRef.current = evt.conversationId;
          setPlannerConversationId(evt.conversationId);
        }
        const gemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        const stepId = `gem_${tid}`;

        if (evt.kind === 'meta' && evt.text) {
          const title = /starting/i.test(evt.text)
            ? `Starting ${gemLabel}...`
            : /sending/i.test(evt.text)
              ? `Sending to ${gemLabel}...`
              : `Thinking with ${gemLabel}...`;
          setPipelineDetail(title);
          updateTurn(tid, (t) => {
            const idx = t.workSteps.findIndex((s) => s.id === stepId);
            const nextSteps = t.workSteps.slice();
            if (idx >= 0) {
              nextSteps[idx] = { ...nextSteps[idx], title, status: 'running' };
            } else {
              nextSteps.push({
                id: stepId,
                phase: 'thinking',
                title,
                status: 'running',
                timestamp: Date.now(),
              });
            }
            return { ...t, stageDetail: title, workSteps: nextSteps };
          });
          return;
        }

        if (evt.kind === 'thought') {
          const title = `Thinking with ${gemLabel}...`;
          setPipelineDetail(title);
          if (plannerThoughtStartRef.current.turnId !== tid) {
            plannerThoughtStartRef.current = { turnId: tid, at: Date.now() };
          }
          const delta = evt.text ?? '';
          updateTurn(tid, (t) => {
            const idx = t.workSteps.findIndex((s) => s.id === stepId);
            const nextSteps = t.workSteps.slice();
            if (idx >= 0) {
              nextSteps[idx] = {
                ...nextSteps[idx],
                kind: 'thought',
                title,
                status: 'running',
                durationSeconds: evt.durationSeconds ?? nextSteps[idx].durationSeconds,
              };
            }
            return {
              ...t,
              stageDetail: title,
              plannerThought: delta ? `${t.plannerThought ?? ''}${delta}` : t.plannerThought,
              plannerThinkingTokens: evt.thinkingTokens ?? t.plannerThinkingTokens,
              workSteps: nextSteps,
            };
          });
          return;
        }

        if (evt.kind === 'text' && evt.text) {
          if (plannerStreamRawRef.current.turnId !== tid) {
            plannerStreamRawRef.current = { turnId: tid, raw: '' };
          }
          plannerStreamRawRef.current.raw += evt.text;
          const split = splitThinkingStream(plannerStreamRawRef.current.raw, true);
          const visibleText = stripRoutingDirective(split.answer, true);
          if (split.isInsideThinking && plannerThoughtStartRef.current.turnId !== tid) {
            plannerThoughtStartRef.current = { turnId: tid, at: Date.now() };
          }
          const detailText = split.isInsideThinking
            ? `Thinking with ${gemLabel}...`
            : `${gemLabel} is writing...`;
          setPipelineDetail(detailText);
          updateTurn(tid, (t) => {
            const idx = t.workSteps.findIndex((s) => s.id === stepId);
            const nextSteps = t.workSteps.slice();
            if (idx >= 0) {
              nextSteps[idx] = {
                ...nextSteps[idx],
                title: detailText,
                status: 'running',
                durationSeconds: evt.durationSeconds ?? nextSteps[idx].durationSeconds,
              };
            }
            return {
              ...t,
              stageDetail: detailText,
              plannerThought: split.thought || t.plannerThought,
              plannerThoughtDurationSec:
                !split.isInsideThinking &&
                plannerThoughtStartRef.current.turnId === tid &&
                plannerThoughtStartRef.current.at > 0 &&
                !t.plannerThoughtDurationSec &&
                (split.thought || t.plannerThought)
                  ? Math.max(0.5, (Date.now() - plannerThoughtStartRef.current.at) / 1000)
                  : t.plannerThoughtDurationSec,
              plannerThinkingTokens: evt.thinkingTokens ?? t.plannerThinkingTokens,
              assistantText: visibleText,
              workSteps: nextSteps,
            };
          });
        }
      }),
      api.agy.onEvent((evt) => {
        if (evt.conversationId) {
          agyConvRef.current = evt.conversationId;
          setAgyConversationId(evt.conversationId);
        }
        const tid = activeTurnIdRef.current;
        if (evt.kind === 'error') {
          const isIntermediateStepError = evt.isFinalResult === false && evt.stepIndex !== undefined;
          if (!isIntermediateStepError) {
            agyHadErrorRef.current = true;
            lastAgyErrRef.current = evt.text ?? 'Antigravity encountered an issue';
            const quotaErr = detectAgyQuotaError(evt.text ?? '');
            if (quotaErr.limited) {
              notify('warning', `${quotaErr.reason}. Open Settings to switch accounts.`);
            }
          }
        }
        if (evt.kind !== 'meta') {
          setAgyEvents((prev) => [...prev.slice(-99), evt]);
        }

        if (tid) {
          if (
            builderBootMarkedRef.current !== evt.runId &&
            (evt.kind === 'thought' || evt.kind === 'tool_use' || evt.kind === 'text' || evt.kind === 'tool_result')
          ) {
            builderBootMarkedRef.current = evt.runId;
            updateTurn(tid, (t) => {
              const bootId = `agy_boot_${tid}`;
              const idx = t.workSteps.findIndex((s) => s.id === bootId);
              if (idx < 0 || t.workSteps[idx].status !== 'running') return t;
              const nextSteps = t.workSteps.slice();
              const builderLabel = formatFriendlyModelLabel(
                t.resolvedAgyModel || t.agyModel,
                agyHealthRef.current.models,
              );
              nextSteps[idx] = {
                ...nextSteps[idx],
                title: `${builderLabel} connected`,
                status: 'done',
              };
              return { ...t, workSteps: nextSteps };
            });
          }

          if (evt.kind === 'thought' && evt.text) {
            const thoughtStepId = `${evt.runId}_thought_${evt.stepIndex ?? 0}`;
            updateTurn(tid, (t) => {
              const nextSteps = t.workSteps.slice();
              const idx = nextSteps.findIndex((s) => s.id === thoughtStepId);
              if (idx >= 0) {
                const prev = nextSteps[idx];
                const merged = `${prev.detail ?? ''}${evt.text ?? ''}`;
                nextSteps[idx] = {
                  ...prev,
                  detail: merged,
                  durationSeconds: evt.durationSeconds ?? prev.durationSeconds,
                  meta: evt.thinkingTokens ? `${evt.thinkingTokens} tokens` : prev.meta,
                  status: 'running',
                };
              } else {
                nextSteps.push({
                  id: thoughtStepId,
                  phase: 'thinking',
                  kind: 'thought',
                  title: 'Thinking through changes',
                  detail: evt.text ?? '',
                  status: 'running',
                  timestamp: evt.timestamp || Date.now(),
                  startedAt: evt.timestamp || Date.now(),
                  durationSeconds: evt.durationSeconds,
                  meta: evt.thinkingTokens ? `${evt.thinkingTokens} tokens` : undefined,
                });
              }
              return { ...t, workSteps: nextSteps };
            });
          } else if (evt.kind === 'error' && evt.stepIndex !== undefined) {
            const targetStepId = `${evt.runId}_step_${evt.stepIndex}`;
            updateTurn(tid, (t) => {
              const idx = t.workSteps.findIndex((s) => s.id === targetStepId);
              if (idx < 0) return t;
              const nextSteps = t.workSteps.slice();
              nextSteps[idx] = {
                ...nextSteps[idx],
                status: 'error',
                durationSeconds: evt.durationSeconds ?? nextSteps[idx].durationSeconds,
                detail: (evt.text ?? '').trim() || nextSteps[idx].detail,
              };
              return { ...t, workSteps: nextSteps };
            });
          } else {
            const step = formatAgyEventToWorkStep(evt, evt.runId);
            if (step) {
              upsertTurnStep(tid, step);
              if (evt.kind === 'tool_use') {
                setPipelineDetail(step.title);
                updateTurn(tid, (t) => ({ ...t, stageDetail: step.title }));
              }
            } else if (evt.kind === 'tool_result') {
              const targetStepId =
                evt.stepIndex !== undefined ? `${evt.runId}_step_${evt.stepIndex}` : null;
              const now = Date.now();
              updateTurn(tid, (t) => {
                const nextSteps = t.workSteps.slice();
                if (targetStepId) {
                  const idx = nextSteps.findIndex((s) => s.id === targetStepId);
                  if (idx >= 0) {
                    const prev = nextSteps[idx];
                    const dur =
                      evt.durationSeconds ??
                      (prev.startedAt ? Math.max(0.1, (now - prev.startedAt) / 1000) : undefined);
                    nextSteps[idx] = {
                      ...prev,
                      status: 'done',
                      completedAt: now,
                      durationSeconds: dur,
                      detail: evt.toolResult ? evt.toolResult.slice(0, 1200) : prev.detail,
                    };
                    return { ...t, workSteps: nextSteps };
                  }
                }
                for (let i = nextSteps.length - 1; i >= 0; i -= 1) {
                  if (nextSteps[i].status === 'running' && nextSteps[i].id.startsWith(evt.runId)) {
                    const prev = nextSteps[i];
                    const dur =
                      evt.durationSeconds ??
                      (prev.startedAt ? Math.max(0.1, (now - prev.startedAt) / 1000) : undefined);
                    nextSteps[i] = {
                      ...prev,
                      status: 'done',
                      completedAt: now,
                      durationSeconds: dur,
                      detail: evt.toolResult ? evt.toolResult.slice(0, 1200) : prev.detail,
                    };
                    break;
                  }
                }
                return { ...t, workSteps: nextSteps };
              });
            } else if (evt.kind === 'text' && evt.text) {
              updateTurn(tid, (t) => ({
                ...t,
                assistantText: `${t.assistantText}${evt.text ?? ''}`,
              }));
            }
          }
        }

        if (evt.kind === 'done') {
          setAgyRunning(false);
          void refreshWorkspace();
          const ok = evt.exitCode === 0 && !agyHadErrorRef.current;
          if (ok && tid) {
            const doneTurn = turnsRef.current.find((t) => t.id === tid);
            if (doneTurn) {
              const touched = doneTurn.handoff?.fileBlocks.map((b) => b.path).slice(0, 6) ?? [];
              const outcomeSummary = (doneTurn.assistantText || evt.text || 'Completed')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 220);
              lastBuilderSummaryRef.current = touched.length
                ? `Files: ${touched.join(', ')}\nOutcome: ${outcomeSummary}`
                : outcomeSummary;
              if (settingsRef.current.workspaceRoot) {
                void api.brief
                  .recordTurn(settingsRef.current.workspaceRoot, {
                    turnId: tid,
                    timestamp: Date.now(),
                    userRequest: doneTurn.userText.slice(0, 140),
                    outcome: outcomeSummary.slice(0, 200),
                    touchedFiles: touched,
                  })
                  .then((b) => {
                    if (b) setProjectBrief(b);
                  })
                  .catch(() => {});
              }
            }
          }
          const maxGoalRounds = activeTurnGoalModeRef.current ? 3 : 2;
          const allowAutoRepair =
            !ok &&
            settingsRef.current.autoHandoff &&
            (activeTurnGoalModeRef.current || settingsRef.current.combo === 'think-build-review') &&
            autoRoundsRef.current < maxGoalRounds;
          if (allowAutoRepair) {
            autoRoundsRef.current += 1;
            const roundLabel = activeTurnGoalModeRef.current
              ? `Goal · Repair round ${autoRoundsRef.current}/${maxGoalRounds}`
              : `Reviewing issue with Gemini (attempt ${autoRoundsRef.current}/2)`;
            if (tid) {
              upsertTurnStep(tid, {
                id: `rev_${Date.now()}`,
                phase: 'thinking',
                kind: 'thought',
                title: roundLabel,
                status: 'running',
                timestamp: Date.now(),
              });
              updateTurn(tid, (t) => ({
                ...t,
                goalRound: activeTurnGoalModeRef.current ? autoRoundsRef.current : t.goalRound,
                goalMaxRounds: activeTurnGoalModeRef.current ? maxGoalRounds : t.goalMaxRounds,
              }));
            }
            void dispatchFeedbackRef.current('error', lastAgyErrRef.current || evt.text);
          } else {
            if (tid) {
              const fallbackDoneText =
                ok && evt.text && evt.text !== 'Finished' ? evt.text : '';
              updateTurn(tid, (t) => ({
                ...t,
                stage: ok ? 'done' : 'error',
                stageDetail: ok
                  ? 'Completed.'
                  : lastAgyErrRef.current || evt.text || 'Interrupted before finishing.',
                assistantText:
                  t.assistantText.trim().length > 0
                    ? t.assistantText
                    : fallbackDoneText || t.assistantText,
                error: ok
                  ? null
                  : lastAgyErrRef.current || evt.text || 'Something interrupted Antigravity while working.',
                workSteps: t.workSteps.map((s) =>
                  s.status === 'running' ? { ...s, status: ok ? 'done' : 'error' } : s,
                ),
                completedAt: Date.now(),
              }));
            }
            setPipelineStage(ok ? 'done' : 'error');
            setPipelineDetail(
              ok
                ? 'Finished.'
                : lastAgyErrRef.current || 'Stopped with an error.',
            );
          }
        }
      }),
      api.terminal.onEvent((evt) => {
        setTerminalLogs((prev) => [...prev.slice(-500), evt]);
        if (evt.stream === 'system') {
          termBufRef.current = evt.text;
          setTerminalRunning(true);
        } else if (evt.stream === 'stdout' || evt.stream === 'stderr') {
          termBufRef.current += evt.text;
        } else if (evt.stream === 'exit') {
          setTerminalRunning(false);
          setLastTerminalExitCode(evt.exitCode ?? null);
          if (evt.exitCode !== 0) {
            setLastTerminalError(termBufRef.current.slice(-10000));
            setAttachLastError(true);
          }
          void refreshWorkspace();
        }
      }),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, [
    api,
    notify,
    refreshTelemetry,
    refreshWorkspace,
    updateTurn,
    upsertTurnStep,
  ]);

  const selectCombo = useCallback(
    async (combo: WorkflowCombo) => {
      const meta = WORKFLOW_COMBOS.find((c) => c.id === combo);
      if (!meta) return;
      const liveModels = agyHealthRef.current.models;
      const resolvedAgy =
        meta.defaultAgyModel === 'auto'
          ? { slug: 'auto', effort: meta.defaultAgyEffort }
          : resolvePreferredAgyModel(
              combo === 'fast-pair'
                ? ['gemini-4-hydrogen-low', 'gemini-helium-low']
                : combo === 'think-build-review'
                  ? ['gemini-4-neon-high', 'gemini-helium-high', 'gemini-4-carbon-high']
                  : combo === 'agy-solo'
                    ? ['gemini-helium-high', 'gemini-4-neon-high']
                    : [meta.defaultAgyModel],
              meta.defaultAgyEffort,
              liveModels,
            );
      const preferredGeminiIds =
        combo === 'think-build-review'
          ? ['gemini-neon', 'neon', 'gemini-3-pro', 'pro']
          : combo === 'fast-pair'
            ? ['gemini-helium', 'helium', 'gemini-hydrogen', 'hydrogen', 'fast']
            : ['gemini-helium', 'helium', 'gemini-3-flash', 'thinking'];
      const resolvedGemini = resolvePreferredGeminiModel(
        preferredGeminiIds,
        meta.defaultGeminiEffort,
        geminiStatusRef.current.discoveredModels,
        geminiStatusRef.current.discoveredThinkingLevels,
      );

      await updateSettings({
        combo,
        geminiModel: resolvedGemini.modelId,
        geminiEffort: resolvedGemini.thinkingLevel,
        agyModel: resolvedAgy.slug,
        agyEffort: resolvedAgy.effort,
      });

      if (api && meta.usesGemini) {
        if (settingsRef.current.geminiConnector === 'unified-oauth') {
          if (!isBusyNow()) {
            void api.agy
              .prewarmPlanner({
                workspaceRoot: settingsRef.current.workspaceRoot ?? '',
                model: resolvedGemini.modelId,
                effort: resolvedGemini.thinkingLevel as AgyEffort,
                conversationId: plannerConvRef.current,
              })
              .catch(() => {});
          }
        } else if (
          settingsRef.current.geminiConnector === 'gemini-web' ||
          settingsRef.current.geminiConnector === 'embedded' ||
          settingsRef.current.geminiConnector === 'chrome-bridge'
        ) {
          void api.gemini.selectModel(resolvedGemini.modelId, resolvedGemini.thinkingLevel);
        }
      }
    },
    [api, isBusyNow, updateSettings],
  );

  const selectConnector = useCallback(
    async (connector: GeminiConnectorType) => {
      await updateSettings({ geminiConnector: connector });
      if (api) {
        const [gSt] = await Promise.all([
          api.gemini.getStatus(),
          refreshBridgeAndCompanion(),
        ]);
        setGeminiStatus(gSt);
      }
    },
    [api, refreshBridgeAndCompanion, updateSettings],
  );

  const selectGeminiModel = useCallback(
    async (model: string) => {
      const supportedLevels = getSupportedGeminiThinkingLevels(
        model,
        geminiStatusRef.current.discoveredModels,
        geminiStatusRef.current.discoveredThinkingLevels,
      );
      const effectiveLevel = pickNearestThinkingLevel(settingsRef.current.geminiEffort, supportedLevels);
      await updateSettings({ geminiModel: model, geminiEffort: effectiveLevel });
      if (!api) return;
      if (settingsRef.current.geminiConnector === 'gemini-web') {
        void api.gemini.selectModel(model, effectiveLevel);
        return;
      }
      if (settingsRef.current.geminiConnector === 'unified-oauth') {
        if (!isBusyNow()) {
          void api.agy
            .prewarmPlanner({
              workspaceRoot: settingsRef.current.workspaceRoot ?? '',
              model,
              effort: effectiveLevel as AgyEffort,
              conversationId: plannerConvRef.current,
            })
            .catch(() => {});
        }
        return;
      }
      if (
        settingsRef.current.geminiConnector === 'embedded' ||
        settingsRef.current.geminiConnector === 'chrome-bridge'
      ) {
        await api.gemini.selectModel(model, effectiveLevel);
        if (settingsRef.current.geminiConnector === 'embedded') {
          const authState = await api.auth.getState();
          setGeminiAccounts(authState.accounts);
          setActiveGeminiAccountId(authState.activeGeminiAccountId);
          setAccountRouting(authState.routing);
        }
      }
    },
    [api, isBusyNow, updateSettings],
  );

  const selectGeminiEffort = useCallback(
    async (effort: GeminiEffort) => {
      await updateSettings({ geminiEffort: effort });
      if (!api) return;
      if (settingsRef.current.geminiConnector === 'gemini-web') {
        void api.gemini.selectModel(settingsRef.current.geminiModel, effort);
        return;
      }
      if (settingsRef.current.geminiConnector === 'unified-oauth') {
        if (!isBusyNow()) {
          void api.agy
            .prewarmPlanner({
              workspaceRoot: settingsRef.current.workspaceRoot ?? '',
              model: settingsRef.current.geminiModel,
              effort: effort as AgyEffort,
              conversationId: plannerConvRef.current,
            })
            .catch(() => {});
        }
        return;
      }
      if (
        settingsRef.current.geminiConnector === 'embedded' ||
        settingsRef.current.geminiConnector === 'chrome-bridge'
      ) {
        await api.gemini.selectModel(settingsRef.current.geminiModel, effort);
      }
    },
    [api, isBusyNow, updateSettings],
  );

  const selectAgyModelFamily = useCallback(
    async (familyId: string) => {
      if (familyId.toLowerCase() === 'auto') {
        await updateSettings({ agyModel: 'auto' });
        return;
      }
      const resolved = resolveAgyModelSlug(
        familyId,
        settingsRef.current.agyEffort,
        agyHealthRef.current.models,
      );
      await updateSettings({
        agyModel: resolved.slug,
        agyEffort: resolved.effort,
      });
    },
    [updateSettings],
  );

  const selectAgyEffort = useCallback(
    async (effort: AgyEffort) => {
      const current = parseAgyModelSelection(
        settingsRef.current.agyModel,
        agyHealthRef.current.models,
      );
      const resolved = resolveAgyModelSlug(current.familyId, effort, agyHealthRef.current.models);
      await updateSettings({
        agyModel: resolved.slug,
        agyEffort: resolved.effort,
      });
    },
    [updateSettings],
  );

  const selectPermissionMode = useCallback(
    async (mode: PermissionMode) => {
      const meta = PERMISSION_MODES.find((m) => m.id === mode);
      if (!meta) return;
      await updateSettings({
        permissionMode: mode,
        agyMode: meta.agyMode,
        autoHandoff: meta.autoHandoff,
      });
    },
    [updateSettings],
  );

  const switchGeminiAccount = useCallback(
    async (accountId: string) => {
      if (!api) return;
      const res = await api.gemini.switchAccount(accountId);
      setGeminiAccounts(res.accounts);
      setActiveGeminiAccountId(res.activeAccountId);
      notify(res.ok ? 'success' : 'warning', res.message);
    },
    [api, notify],
  );

  const addGeminiAccount = useCallback(
    async (label?: string) => {
      if (!api) return;
      const res = await api.gemini.addAccount(label);
      setGeminiAccounts(res.accounts);
      setActiveGeminiAccountId(res.activeAccountId);
      notify('info', `Added ${res.created.label}. Click "Sign in to Gemini" to connect it.`);
    },
    [api, notify],
  );

  const removeGeminiAccount = useCallback(
    async (accountId: string) => {
      if (!api) return;
      const res = await api.gemini.removeAccount(accountId);
      setGeminiAccounts(res.accounts);
      setActiveGeminiAccountId(res.activeAccountId);
    },
    [api],
  );

  const clearGeminiRateLimit = useCallback(
    async (accountId: string) => {
      if (!api) return;
      const res = await api.gemini.clearRateLimit(accountId);
      setGeminiAccounts(res.accounts);
      setActiveGeminiAccountId(res.activeAccountId);
      notify('success', 'Cleared rate-limit cooldown.');
    },
    [api, notify],
  );

  const updateAccountRouting = useCallback(
    async (partial: Partial<AccountRoutingConfig>) => {
      if (!api) return;
      const next = await api.auth.updateRouting(partial);
      setGeminiAccounts(next.accounts);
      setActiveGeminiAccountId(next.activeGeminiAccountId);
      setAccountRouting(next.routing);
    },
    [api],
  );

  const connectBothAccounts = useCallback(
    async (accountId: string) => {
      if (!api) return;
      setAuthBusyAccountId(accountId);
      try {
        const res = await api.auth.connectBoth(accountId);
        const next = await api.auth.getState();
        setGeminiAccounts(next.accounts);
        setActiveGeminiAccountId(next.activeGeminiAccountId);
        setAccountRouting(next.routing);
        if (res.ok) {
          await refreshAgyHealth();
          notify('success', res.message);
        } else if (res.canceled) {
          notify('info', res.message);
        } else {
          notify('warning', res.message);
        }
      } finally {
        setAuthBusyAccountId(null);
      }
    },
    [api, notify, refreshAgyHealth],
  );

  const connectGeminiAccount = useCallback(
    async (accountId: string) => {
      if (!api) return;
      setAuthBusyAccountId(accountId);
      try {
        const res = await api.auth.connectGeminiOnly(accountId);
        const next = await api.auth.getState();
        setGeminiAccounts(next.accounts);
        setActiveGeminiAccountId(next.activeGeminiAccountId);
        setAccountRouting(next.routing);
        setGeminiStatus(await api.gemini.getStatus());
        if (res.ok) {
          notify('success', res.message);
        } else if (res.canceled) {
          notify('info', res.message);
        } else {
          notify('warning', res.message);
        }
      } finally {
        setAuthBusyAccountId(null);
      }
    },
    [api, notify],
  );

  const connectAgyAccount = useCallback(
    async (accountId: string) => {
      if (!api) return;
      setAuthBusyAccountId(accountId);
      try {
        const res = await api.auth.connectAgyOnly(accountId);
        const next = await api.auth.getState();
        setGeminiAccounts(next.accounts);
        setActiveGeminiAccountId(next.activeGeminiAccountId);
        setAccountRouting(next.routing);
        if (res.ok) {
          await refreshAgyHealth();
          notify('success', res.message);
        } else if (res.canceled) {
          notify('info', res.message);
        } else {
          notify('warning', res.message);
        }
      } finally {
        setAuthBusyAccountId(null);
      }
    },
    [api, notify, refreshAgyHealth],
  );

  const markActiveAgyAccount = useCallback(
    async (accountId: string | null) => {
      if (!api) return;
      const next = await api.auth.markActiveAgyAccount(accountId);
      setGeminiAccounts(next.accounts);
      setActiveGeminiAccountId(next.activeGeminiAccountId);
      setAccountRouting(next.routing);
      notify('success', accountId ? 'Marked current Antigravity CLI account.' : 'Cleared Antigravity account tag.');
    },
    [api, notify],
  );

  const agyAccountMismatch = isAgyAccountMismatch(accountRouting);

  const attachWorkspaceToCurrentChat = useCallback(
    async (dirPath: string): Promise<string | null> => {
      if (!api || !dirPath) return null;
      const res = await api.workspace.open(dirPath);
      settingsRef.current = res.settings;
      setSettings(res.settings);
      setSavedWorkspaces(res.workspaces);
      setPinnedFiles([]);
      setLastAutoContext(null);
      await refreshWorkspace(dirPath);
      void refreshCapabilities(false);
      await flushActiveChatSave();
      notify('success', `Connected ${getWsName(dirPath) ?? dirPath} to this chat.`);
      return dirPath;
    },
    [api, flushActiveChatSave, notify, refreshCapabilities, refreshWorkspace],
  );

  const pickAndAttachWorkspace = useCallback(async (): Promise<string | null> => {
    if (!api) return null;
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before connecting a project.');
      return null;
    }
    const picked = await api.workspace.pickDirectory();
    if (!picked) return null;
    return attachWorkspaceToCurrentChat(picked);
  }, [api, attachWorkspaceToCurrentChat, isBusyNow, notify]);

  const createAndAttachProject = useCallback(
    async (suggestedName?: string): Promise<string | null> => {
      if (!api) return null;
      if (isBusyNow()) {
        notify('warning', 'Stop the current run before creating a project.');
        return null;
      }
      const res = await api.workspace.createNew({ suggestedName });
      if (res.canceled || !res.path) return null;
      settingsRef.current = res.settings;
      setSettings(res.settings);
      setSavedWorkspaces(res.workspaces);
      setPinnedFiles([]);
      setLastAutoContext(null);
      await refreshWorkspace(res.path);
      void refreshCapabilities(false);
      await flushActiveChatSave();
      notify('success', `Created & connected ${getWsName(res.path) ?? res.path}.`);
      return res.path;
    },
    [api, flushActiveChatSave, isBusyNow, notify, refreshCapabilities, refreshWorkspace],
  );

  const detachWorkspaceFromCurrentChat = useCallback(async () => {
    if (!api) return;
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before detaching the project.');
      return;
    }
    const res = await api.workspace.close();
    settingsRef.current = res.settings;
    setSettings(res.settings);
    setSavedWorkspaces(res.workspaces);
    setPinnedFiles([]);
    setFileTree([]);
    setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });
    setProjectBrief(null);
    await flushActiveChatSave();
    notify('info', 'Chat detached — now standalone.');
  }, [api, flushActiveChatSave, isBusyNow, notify]);

  const switchWorkspace = useCallback(
    async (dirPath: string) => {
      if (!api || !dirPath) return;
      if (isBusyNow()) {
        notify('warning', 'Stop the current run before switching workspaces.');
        return;
      }
      // If current chat is empty OR standalone, attach the chosen project to this chat cleanly
      if (turnsRef.current.length === 0 || !settingsRef.current.workspaceRoot) {
        await attachWorkspaceToCurrentChat(dirPath);
        return;
      }
      await flushActiveChatSave();
      const res = await api.workspace.open(dirPath);
      settingsRef.current = res.settings;
      setSettings(res.settings);
      setSavedWorkspaces(res.workspaces);
      setPinnedFiles([]);
      setPendingAttachments([]);
      setLastAutoContext(null);
      await refreshWorkspace(dirPath);
      void refreshCapabilities(false);

      const targetKey = normalizeWsKey(dirPath);
      const latestForWs = chatSessionsRef.current.find(
        (c) => normalizeWsKey(c.workspaceRoot) === targetKey,
      );
      if (latestForWs) {
        const loaded = await api.history.get(latestForWs.id);
        if (loaded) {
          hydrateSessionIntoView(loaded);
          await updateSettings({ lastActiveChatId: loaded.id });
          if (settingsRef.current.geminiConnector === 'unified-oauth') {
            void api.agy
              .resetSessionWorkers({
                workspaceRoot: dirPath,
                plannerModel: settingsRef.current.geminiModel,
                plannerEffort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
                plannerConversationId: loaded.plannerConversationId ?? null,
                prewarm: true,
              })
              .catch(() => {});
          }
          return;
        }
      }

      hydrateSessionIntoView(null);
      await updateSettings({ lastActiveChatId: null });
    },
    [api, attachWorkspaceToCurrentChat, flushActiveChatSave, hydrateSessionIntoView, isBusyNow, notify, refreshCapabilities, refreshWorkspace, updateSettings],
  );

  const pickWorkspace = useCallback(async () => {
    if (!api) return;
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before switching workspaces.');
      return;
    }
    const picked = await api.workspace.pickDirectory();
    if (!picked) return;
    await switchWorkspace(picked);
  }, [api, isBusyNow, notify, switchWorkspace]);

  const closeWorkspace = useCallback(async () => {
    if (!api) return;
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before closing the workspace.');
      return;
    }
    await flushActiveChatSave();
    const res = await api.workspace.close();
    settingsRef.current = res.settings;
    setSettings(res.settings);
    setSavedWorkspaces(res.workspaces);
    setPinnedFiles([]);
    setFileTree([]);
    setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });

    const curId = activeChatIdRef.current;
    const curSummary = curId ? chatSessionsRef.current.find((c) => c.id === curId) : null;
    if (curSummary?.workspaceRoot) {
      hydrateSessionIntoView(null);
      await updateSettings({ lastActiveChatId: null });
      void api.gemini.newChat();
    }
  }, [api, flushActiveChatSave, hydrateSessionIntoView, isBusyNow, notify, updateSettings]);

  const togglePinWorkspace = useCallback(
    async (dirPath: string) => {
      if (!api) return;
      const updated = await api.workspace.togglePin(dirPath);
      setSavedWorkspaces(updated);
    },
    [api],
  );

  const removeSavedWorkspace = useCallback(
    async (dirPath: string) => {
      if (!api) return;
      const wasActive =
        normalizeWsKey(settingsRef.current.workspaceRoot) === normalizeWsKey(dirPath);
      const res = await api.workspace.removeSaved(dirPath);
      settingsRef.current = res.settings;
      setSettings(res.settings);
      setSavedWorkspaces(res.workspaces);
      if (wasActive) {
        setPinnedFiles([]);
        setFileTree([]);
        setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });
      }
      notify('info', 'Removed workspace from list (folder files were kept).');
    },
    [api, notify],
  );

  const selectChatSession = useCallback(
    async (sessionId: string) => {
      if (!api) return;
      if (isBusyNow()) {
        notify('warning', 'Stop the current run before switching chats.');
        return;
      }
      if (sessionId === activeChatIdRef.current && turnsRef.current.length > 0) {
        return;
      }
      await flushActiveChatSave();
      const loaded = await api.history.get(sessionId);
      if (!loaded) {
        await refreshHistory();
        notify('warning', 'Could not load that chat session.');
        return;
      }

      if (loaded.workspaceRoot) {
        if (normalizeWsKey(loaded.workspaceRoot) !== normalizeWsKey(settingsRef.current.workspaceRoot)) {
          const wsList = await api.workspace.listSaved();
          setSavedWorkspaces(wsList);
          const match = wsList.find(
            (w) => normalizeWsKey(w.path) === normalizeWsKey(loaded.workspaceRoot),
          );
          if (match && match.exists === false) {
            notify('warning', `Workspace folder was moved: ${loaded.workspaceName ?? loaded.workspaceRoot}`);
          } else {
            const opened = await api.workspace.open(loaded.workspaceRoot);
            settingsRef.current = opened.settings;
            setSettings(opened.settings);
            setSavedWorkspaces(opened.workspaces);
            setPinnedFiles([]);
            await refreshWorkspace(loaded.workspaceRoot);
          }
        }
      } else if (settingsRef.current.workspaceRoot) {
        const closed = await api.workspace.close();
        settingsRef.current = closed.settings;
        setSettings(closed.settings);
        setSavedWorkspaces(closed.workspaces);
        setPinnedFiles([]);
        setFileTree([]);
        setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });
        setProjectBrief(null);
      }

      hydrateSessionIntoView(loaded);
      await updateSettings({ lastActiveChatId: loaded.id });
      if (settingsRef.current.geminiConnector === 'unified-oauth') {
        void api.agy
          .resetSessionWorkers({
            workspaceRoot: loaded.workspaceRoot ?? '',
            plannerModel: settingsRef.current.geminiModel,
            plannerEffort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
            plannerConversationId: loaded.plannerConversationId ?? null,
            prewarm: true,
          })
          .catch(() => {});
      }
    },
    [api, flushActiveChatSave, hydrateSessionIntoView, isBusyNow, notify, refreshHistory, refreshWorkspace, updateSettings],
  );

  const renameChatSession = useCallback(
    async (sessionId: string, title: string) => {
      if (!api) return;
      const updated = await api.history.rename(sessionId, title);
      if (!updated) return;
      setChatSessions((prev) => prev.map((s) => (s.id === sessionId ? updated : s)));
      if (activeChatIdRef.current === sessionId) {
        activeChatMetaRef.current.title = updated.title;
        activeChatMetaRef.current.titleLocked = true;
      }
    },
    [api],
  );

  const deleteChatSession = useCallback(
    async (sessionId: string) => {
      if (!api) return;
      if (isBusyNow() && activeChatIdRef.current === sessionId) {
        notify('warning', 'Stop the current run before deleting the active chat.');
        return;
      }
      await api.history.delete(sessionId);
      setChatSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeChatIdRef.current === sessionId) {
        hydrateSessionIntoView(null);
        await updateSettings({ lastActiveChatId: null });
      }
    },
    [api, hydrateSessionIntoView, isBusyNow, notify, updateSettings],
  );

  const togglePinnedFile = useCallback((relPath: string) => {
    setPinnedFiles((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath],
    );
  }, []);

  const togglePinnedFolder = useCallback(
    (folderRelPath: string) => {
      const collectFiles = (nodes: FileTreeNode[], out: string[] = []): string[] => {
        for (const n of nodes) {
          if (n.isDirectory && n.children) collectFiles(n.children, out);
          else if (!n.isDirectory) out.push(n.path);
        }
        return out;
      };
      const findDir = (nodes: FileTreeNode[]): FileTreeNode | null => {
        for (const n of nodes) {
          if (n.path === folderRelPath && n.isDirectory) return n;
          if (n.isDirectory && n.children) {
            const found = findDir(n.children);
            if (found) return found;
          }
        }
        return null;
      };
      const dir = findDir(fileTree);
      if (!dir?.children) return;
      const folderFiles = collectFiles(dir.children).slice(0, 25);
      if (folderFiles.length === 0) return;
      setPinnedFiles((prev) => {
        const allPinned = folderFiles.every((f) => prev.includes(f));
        if (allPinned) {
          const drop = new Set(folderFiles);
          return prev.filter((p) => !drop.has(p));
        }
        const merged = new Set([...prev, ...folderFiles]);
        return Array.from(merged);
      });
    },
    [fileTree],
  );

  const clearPinnedFiles = useCallback(() => setPinnedFiles([]), []);

  const mergeIngestedAttachments = useCallback(
    async (items: ChatAttachment[]) => {
      if (!items || items.length === 0) return;
      // Smooth first-time drop UX: if no project is open and user drops a single folder, open it!
      if (
        !settingsRef.current.workspaceRoot &&
        items.length === 1 &&
        items[0].kind === 'folder' &&
        !items[0].error
      ) {
        await switchWorkspace(items[0].path);
        notify('success', `Opened ${items[0].name} as your active project.`);
        return;
      }

      const errored = items.filter((i) => i.error);
      if (errored.length > 0) {
        notify('warning', `${errored[0].name}: ${errored[0].error}`);
      }
      setPendingAttachments((prev) => {
        const seen = new Set(prev.map((a) => normalizeWsKey(a.path)));
        const next = [...prev];
        for (const item of items) {
          const key = normalizeWsKey(item.path);
          if (seen.has(key)) continue;
          seen.add(key);
          next.push(item);
          if (next.length >= 12) break;
        }
        return next;
      });
    },
    [notify, switchWorkspace],
  );

  const addAttachmentsFromPaths = useCallback(
    async (paths: string[]) => {
      if (!api || paths.length === 0) return;
      const items = await api.attachments.ingestPaths(paths, settingsRef.current.workspaceRoot);
      await mergeIngestedAttachments(items);
    },
    [api, mergeIngestedAttachments],
  );

  const pickAttachmentFiles = useCallback(async () => {
    if (!api) return;
    const items = await api.attachments.pickFiles(settingsRef.current.workspaceRoot);
    await mergeIngestedAttachments(items);
  }, [api, mergeIngestedAttachments]);

  const pickAttachmentFolders = useCallback(async () => {
    if (!api) return;
    const items = await api.attachments.pickFolders(settingsRef.current.workspaceRoot);
    await mergeIngestedAttachments(items);
  }, [api, mergeIngestedAttachments]);

  const removePendingAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearPendingAttachments = useCallback(() => setPendingAttachments([]), []);

  const openAttachmentAsProject = useCallback(
    async (att: ChatAttachment) => {
      const target = att.kind === 'zip' ? att.extractedPath : att.kind === 'folder' ? att.path : null;
      if (!target) return;
      setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id));
      await switchWorkspace(target);
      notify('success', `Opened ${att.name} as your active project.`);
    },
    [notify, switchWorkspace],
  );

  const toggleHandoffPath = useCallback((relPath: string) => {
    setSelectedHandoffPaths((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath],
    );
  }, []);

  const fixAgySettings = useCallback(async () => {
    if (!api) return;
    const res = await api.agy.fixSettings();
    setAgyHealth(res);
    notify('success', res.message);
  }, [api, notify]);

  const launchAgyLogin = useCallback(async () => {
    if (!api) return;
    const res = await api.agy.launchLogin();
    notify(res.ok ? 'info' : 'error', res.message);
  }, [api, notify]);

  const startBrowserGeminiSignIn = useCallback(async () => {
    if (!api) return;
    const nextOptimistic = { ...settingsRef.current, geminiConnector: 'chrome-bridge' as GeminiConnectorType };
    settingsRef.current = nextOptimistic;
    setSettings(nextOptimistic);
    await api.bridge.openBrowserSignIn();
    const [bSt, gSt] = await Promise.all([api.bridge.getStatus(), api.gemini.getStatus()]);
    if (bSt) setBridgeStatus(bSt);
    setGeminiStatus(gSt);
    if (!bSt || bSt.connectedClients === 0) {
      setSettingsOpen(true);
      notify('info', 'Opened Gemini in your browser. Load the TwinPilot extension once to connect automatically.');
    } else if (gSt.state === 'signed_out') {
      notify('info', 'Sign in to Google in your Chrome/Edge Gemini tab to finish connecting.');
    } else {
      notify('success', 'Gemini is connected in your browser.');
    }
  }, [api, notify, setSettingsOpen]);

  const compactActiveChat = useCallback(async () => {
    if (!api) return;
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before compacting this chat.');
      return;
    }
    const existingTurns = turnsRef.current.filter((t) => !t.isCompactSummary);
    if (existingTurns.length === 0) {
      notify('info', 'Nothing to compact yet.');
      return;
    }

    const digestLines = existingTurns.slice(-14).map((t, idx) => {
      const userLine = t.userText.replace(/\s+/g, ' ').trim().slice(0, 180);
      const ansLine = (t.assistantText || t.stageDetail || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 260);
      const files = t.handoff?.fileBlocks.map((b) => b.path).slice(0, 5) ?? [];
      return `${idx + 1}. User: ${userLine}\n   Outcome: ${ansLine}${files.length ? `\n   Files: ${files.join(', ')}` : ''}`;
    });

    const deterministicSummary = [
      '### Compacted Context',
      compactedContextRef.current ? compactedContextRef.current.slice(0, 600) : '',
      ...digestLines.slice(-8),
    ]
      .filter(Boolean)
      .join('\n');

    let summaryMarkdown = deterministicSummary;
    const compactTurnId = `turn_${Date.now()}_compact`;
    activeTurnIdRef.current = compactTurnId;
    setPipelineStage('gemini_thinking');
    setPipelineDetail('Compacting conversation context...');

    setTurns((prev) => [
      ...prev,
      {
        id: compactTurnId,
        userText: '/compact',
        createdAt: Date.now(),
        stage: 'gemini_thinking',
        stageDetail: 'Summarizing conversation...',
        autoContext: null,
        geminiModel: settingsRef.current.geminiModel,
        geminiEffort: settingsRef.current.geminiEffort,
        agyModel: settingsRef.current.agyModel,
        agyEffort: settingsRef.current.agyEffort,
        geminiMarkdown: '',
        handoff: null,
        diffPreviews: [],
        selectedPaths: [],
        workSteps: [
          {
            id: `cmp_${compactTurnId}`,
            phase: 'thinking',
            kind: 'context',
            title: 'Summarizing conversation history',
            status: 'running',
            timestamp: Date.now(),
          },
        ],
        assistantText: '',
        isCompactSummary: true,
        appliedCount: 0,
        undoBatchId: null,
        error: null,
      },
    ]);

    if (settingsRef.current.geminiConnector === 'gemini-web') {
      try {
        const res = await api.gemini.runWebPrompt({
          prompt: [
            'Summarize this conversation into a concise handoff brief so we can continue in a fresh context window with zero lost memory.',
            'Include bullet sections: Goal, Decisions Made, Files Touched, and Open Next Steps.',
            '',
            digestLines.join('\n\n'),
          ].join('\n'),
          modelLabel: settingsRef.current.geminiModel,
          effort: 'low',
        });
        if (res.ok && res.markdown.trim()) {
          summaryMarkdown = stripRoutingDirective(splitThinkingStream(res.markdown, false).answer || res.markdown, false).trim();
        }
      } catch {
        // Keep deterministic summary on transient error
      }
      void api.gemini.newChat();
    } else if (settingsRef.current.geminiConnector === 'unified-oauth') {
      try {
        const res = await api.agy.runPlannerPrompt({
          prompt: [
            'Summarize this conversation into a concise handoff brief so we can continue in a fresh context window with zero lost memory.',
            'Include bullet sections: Goal, Decisions Made, Files Touched, and Open Next Steps.',
            'Do NOT call tools or emit route comments.',
            '',
            digestLines.join('\n\n'),
          ].join('\n'),
          workspaceRoot: settingsRef.current.workspaceRoot ?? '',
          model: settingsRef.current.geminiModel,
          effort: 'low',
          conversationId: null,
        });
        if (res.ok && res.markdown.trim()) {
          summaryMarkdown = stripRoutingDirective(splitThinkingStream(res.markdown, false).answer || res.markdown, false).trim();
        }
      } catch {
        // Keep deterministic summary on transient error
      }
    }

    compactedContextRef.current = summaryMarkdown.slice(0, 6000);
    capabilitiesSentChatIdRef.current = null;
    setAgyConversationId(null);
    agyConvRef.current = null;
    setPlannerConversationId(null);
    plannerConvRef.current = null;
    plannerStreamRawRef.current = { turnId: '', raw: '' };
    lastBuilderSummaryRef.current = '';

    void api.agy
      .resetSessionWorkers({
        workspaceRoot: settingsRef.current.workspaceRoot ?? '',
        plannerModel: settingsRef.current.geminiModel,
        plannerEffort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
        plannerConversationId: null,
        prewarm: true,
      })
      .catch(() => {});

    updateTurn(compactTurnId, (t) => ({
      ...t,
      stage: 'done',
      stageDetail: 'Context compacted — fresh context window ready.',
      assistantText: summaryMarkdown,
      workSteps: [
        {
          id: `cmp_${compactTurnId}`,
          phase: 'done',
          kind: 'context',
          title: `Compacted ${existingTurns.length} turn${existingTurns.length === 1 ? '' : 's'} into handoff brief`,
          status: 'done',
          timestamp: Date.now(),
        },
      ],
      completedAt: Date.now(),
    }));
    setPipelineStage('done');
    setPipelineDetail('Context compacted.');
    notify('success', 'Context compacted — continuing with a fresh window.');
  }, [api, isBusyNow, notify, updateTurn]);

  const startNewChat = useCallback(() => {
    if (isBusyNow()) {
      notify('warning', 'Stop the current run before starting a new chat.');
      return;
    }
    void (async () => {
      setPendingAttachments([]);
      activeTurnPlanOnlyRef.current = false;
      activeTurnGoalModeRef.current = false;
      await flushActiveChatSave();
      if (api) {
        const closed = await api.workspace.close();
        settingsRef.current = closed.settings;
        setSettings(closed.settings);
        setSavedWorkspaces(closed.workspaces);
      }
      setPinnedFiles([]);
      setFileTree([]);
      setGitSummary({ isGitRepo: false, branch: '', statusLines: [], diffText: '' });
      setProjectBrief(null);
      hydrateSessionIntoView(null);
      await updateSettings({ lastActiveChatId: null });
      void api?.gemini.newChat();
    })();
  }, [api, flushActiveChatSave, hydrateSessionIntoView, isBusyNow, notify, updateSettings]);

  const sendPrompt = useCallback(
    async (overrideTask?: string) => {
      if (isBusyNow()) return;
      const rawTask = (overrideTask ?? taskInput).trim();
      const turnAttachments = overrideTask ? [] : [...pendingAttachmentsRef.current];
      if (!rawTask && turnAttachments.length === 0) return;
      if (!api) {
        notify('info', 'Run inside TwinPilot Desktop to execute.');
        return;
      }

      // Parse leading Antigravity-style /commands (supports chaining like "/plan /goal ...")
      const parsedSlash = parseSlashInput(rawTask, slashCommands);
      let commandMode: 'plan' | 'goal' | 'review' | null = null;
      let customWorkflowNote: string | null = null;
      let shouldCompactFirst = false;

      if (parsedSlash.commands.length > 0) {
        let handledImmediateOnly = false;
        for (const cmd of parsedSlash.commands) {
          if (cmd.name === 'new') {
            setTaskInput('');
            startNewChat();
            return;
          }
          if (cmd.name === 'tools') {
            setTaskInput('');
            setCapabilitiesDrawerOpen(true);
            handledImmediateOnly = true;
            continue;
          }
          if (cmd.name === 'brief') {
            setTaskInput('');
            if (settingsRef.current.workspaceRoot) {
              setBriefDrawerOpen(true);
            } else {
              notify('info', 'Connect a project folder first to view its Project Brief & Rules.');
            }
            handledImmediateOnly = true;
            continue;
          }
          if (cmd.name === 'project') {
            setTaskInput('');
            if (cmd.arg === 'detach') {
              await detachWorkspaceFromCurrentChat();
            } else if (cmd.arg === 'new' || cmd.arg === 'create') {
              await createAndAttachProject();
            } else {
              await pickAndAttachWorkspace();
            }
            handledImmediateOnly = true;
            continue;
          }
          if (cmd.name === 'compact') {
            shouldCompactFirst = true;
            handledImmediateOnly = true;
            continue;
          }
          if (cmd.name === 'plan') {
            commandMode = 'plan';
            handledImmediateOnly = false;
            continue;
          }
          if (cmd.name === 'goal') {
            commandMode = 'goal';
            handledImmediateOnly = false;
            continue;
          }
          if (cmd.name === 'review') {
            commandMode = 'review';
            handledImmediateOnly = false;
            continue;
          }
          if (cmd.def?.workflowInstructions) {
            customWorkflowNote = [customWorkflowNote, cmd.def.workflowInstructions]
              .filter(Boolean)
              .join('\n\n');
            handledImmediateOnly = false;
          }
        }

        if (shouldCompactFirst) {
          setTaskInput('');
          await compactActiveChat();
          if (!parsedSlash.remainder && !commandMode && !customWorkflowNote) {
            return;
          }
        } else if (handledImmediateOnly && !parsedSlash.remainder && !commandMode && !customWorkflowNote) {
          return;
        }
      }

      const task =
        parsedSlash.remainder ||
        (commandMode === 'review'
          ? 'Review the current git diff and recent changes for bugs, regressions, or edge cases.'
          : turnAttachments.length > 0
            ? 'Inspect the attached items and summarize what is inside and how we can work on them.'
            : '');
      if (!task) {
        if (commandMode === 'plan') {
          notify('info', 'Type what to plan after /plan (e.g. "/plan add dark mode").');
        } else if (commandMode === 'goal') {
          notify('info', 'Type your objective after /goal (e.g. "/goal build and test the API").');
        }
        return;
      }

      if (commandMode === 'review' && !settingsRef.current.workspaceRoot && turnAttachments.length === 0) {
        notify('info', 'Connect a project folder (or attach files) before running /review.');
        return;
      }

      activeTurnPlanOnlyRef.current = commandMode === 'plan';
      activeTurnGoalModeRef.current = commandMode === 'goal';

      const attachmentSummaries: ChatAttachmentSummary[] = turnAttachments.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.name,
        path: a.path,
        sizeBytes: a.sizeBytes,
        fileCount: a.fileCount,
        extractedPath: a.extractedPath ?? null,
        isInsideWorkspace: a.isInsideWorkspace,
        error: a.error,
      }));
      const wsKey = normalizeWsKey(settingsRef.current.workspaceRoot);
      const extraDirs = Array.from(
        new Set(
          turnAttachments
            .map((a) => a.addDirPath?.trim())
            .filter((d): d is string => Boolean(d) && normalizeWsKey(d) !== wsKey),
        ),
      ).slice(0, 6);
      activeTurnExtraDirsRef.current = extraDirs;
      activeTurnAttachmentsNoteRef.current = turnAttachments
        .map((a) => {
          if (a.kind === 'zip' && a.extractedPath) {
            return `- ZIP ${a.name} (extracted to: ${a.extractedPath})`;
          }
          return `- ${a.kind.toUpperCase()} ${a.name} (${a.path})`;
        })
        .join('\n');

      if (!overrideTask && turnAttachments.length > 0) {
        setPendingAttachments([]);
      }

      autoRoundsRef.current = 0;
      const turnId = `turn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      activeTurnIdRef.current = turnId;
      plannerStreamRawRef.current = { turnId, raw: '' };
      plannerThoughtStartRef.current = { turnId, at: 0 };
      lastSentTaskRef.current = task;
      const combo = settingsRef.current.combo;
      const usesGemini = combo !== 'agy-solo' || commandMode !== null;
      const hasWorkspace = Boolean(settingsRef.current.workspaceRoot);
      const fastChat =
        usesGemini &&
        !commandMode &&
        !customWorkflowNote &&
        turnAttachments.length === 0 &&
        pinnedFiles.length === 0 &&
        !attachLastError &&
        isFastConversationalPrompt(task);
      const leanStandalone =
        usesGemini &&
        !hasWorkspace &&
        !commandMode &&
        !customWorkflowNote &&
        turnAttachments.length === 0 &&
        pinnedFiles.length === 0 &&
        !attachLastError &&
        isLeanStandalonePrompt(task);
      const isGeminiWebTurn = settingsRef.current.geminiConnector === 'gemini-web';
      const shouldUseFastHelium =
        isGeminiWebTurn &&
        (fastChat || (leanStandalone && combo !== 'think-build-review')) &&
        /neon|pro|ultra|deep/i.test(settingsRef.current.geminiModel);
      const turnGeminiModel = shouldUseFastHelium
        ? 'gemini-helium'
        : settingsRef.current.geminiModel;
      const turnGeminiEffort: GeminiEffort = shouldUseFastHelium
        ? 'low'
        : settingsRef.current.geminiEffort;
      const gemLabel = shouldUseFastHelium
        ? 'Helium · Fast'
        : formatGeminiModelLabel(
            turnGeminiModel,
            geminiStatusRef.current.discoveredModels,
          );
      const newTurn: ChatTurn = {
        id: turnId,
        userText: rawTask || task,
        attachments: attachmentSummaries.length > 0 ? attachmentSummaries : undefined,
        createdAt: Date.now(),
        stage: usesGemini ? (fastChat || !hasWorkspace ? 'gemini_thinking' : 'packing') : 'agy_executing',
        stageDetail: usesGemini
          ? fastChat || !hasWorkspace
            ? `Thinking with ${gemLabel}...`
            : 'Reading relevant project files...'
          : 'Antigravity is starting...',
        autoContext: null,
        geminiModel: usesGemini ? turnGeminiModel : '',
        geminiEffort: usesGemini ? turnGeminiEffort : undefined,
        agyModel: settingsRef.current.agyModel,
        agyEffort: settingsRef.current.agyEffort,
        geminiMarkdown: '',
        handoff: null,
        diffPreviews: [],
        selectedPaths: [],
        commandMode,
        goalRound: commandMode === 'goal' ? 1 : undefined,
        goalMaxRounds: commandMode === 'goal' ? 3 : undefined,
        workSteps: usesGemini
          ? [
              fastChat || !hasWorkspace
                ? {
                    id: `gem_${turnId}`,
                    phase: 'thinking',
                    kind: 'thought',
                    title: `Thinking with ${gemLabel}...`,
                    status: 'running',
                    timestamp: Date.now(),
                    startedAt: Date.now(),
                  }
                : {
                    id: `ctx_${turnId}`,
                    phase: 'context',
                    kind: 'context',
                    title: 'Selecting relevant project files',
                    status: 'running',
                    timestamp: Date.now(),
                    startedAt: Date.now(),
                  },
            ]
          : [],
        assistantText: '',
        appliedCount: 0,
        undoBatchId: null,
        error: null,
      };

      setTurns((prev) => [...prev, newTurn]);
      setLastSentTask(task);
      setTaskInput('');

      // Quick Edit mode goes directly to Antigravity (unless overridden by /plan, /goal, or /review)
      if (!usesGemini) {
        let soloPrompt = task;
        const root = settingsRef.current.workspaceRoot;
        if (root && projectBrief) {
          const prefixParts: string[] = [];
          if (projectBrief.rulesMarkdown.trim()) {
            prefixParts.push(`## Project Rules\n${projectBrief.rulesMarkdown.trim()}`);
          }
          if (projectBrief.meta.accountHandoffPending || turnsRef.current.length <= 1) {
            if (projectBrief.meta.accountHandoffPending) {
              prefixParts.push(
                `## Account Switch Handoff\nContinuing work on a new Google account (switched from ${projectBrief.meta.handoffFromEmail || 'previous account'}).`,
              );
            }
            if (projectBrief.briefMarkdown.trim()) {
              prefixParts.push(`## Project Brief\n${projectBrief.briefMarkdown.trim().slice(0, 4500)}`);
            }
          }
          if (prefixParts.length > 0) {
            soloPrompt = `${prefixParts.join('\n\n')}\n\n## Request\n${task}`;
          }
          if (activeTurnAttachmentsNoteRef.current) {
            soloPrompt = `## Attached Items\n${activeTurnAttachmentsNoteRef.current}\n\n${soloPrompt}`;
          }
          if (projectBrief.meta.accountHandoffPending) {
            void api.brief.clearHandoffPending(root);
            setProjectBrief((prev) =>
              prev ? { ...prev, meta: { ...prev.meta, accountHandoffPending: false, handoffFromEmail: null } } : prev,
            );
          }
        }
        await runAgyPromptInternal(soloPrompt, 'solo', {
          extraDirs: extraDirs.length > 0 ? extraDirs : undefined,
        });
        return;
      }

      if (!fastChat && hasWorkspace) {
        setPipelineStage('packing');
        setPipelineDetail('Selecting relevant project files...');
      } else {
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Thinking with ${gemLabel}...`);
      }

      const isFollowUpTurn = turnsRef.current.length > 0 && !projectBrief?.meta.accountHandoffPending;
      const chatKey = activeChatIdRef.current ?? '__unsaved__';
      const packed = await api.workspace.autoPackPrompt({
        rootDir: settingsRef.current.workspaceRoot ?? '',
        userTask: task,
        combo,
        pinnedPaths: pinnedFiles,
        includeGitStatus,
        includeGitDiff: includeGitDiff || commandMode === 'review',
        lastError: attachLastError ? lastTerminalError : '',
        autoAttach: autoAttachEnabled,
        geminiEffort: turnGeminiEffort,
        customTemplate: settingsRef.current.handoffTemplate,
        recentBuilderNote: lastBuilderSummaryRef.current || undefined,
        attachments: turnAttachments.length > 0 ? turnAttachments : undefined,
        commandMode,
        compactedContext: compactedContextRef.current,
        customWorkflowNote,
        isFollowUp: isFollowUpTurn,
        capabilitiesAlreadySent: capabilitiesSentChatIdRef.current === chatKey,
      });
      if (packed.capabilitiesSent) {
        capabilitiesSentChatIdRef.current = chatKey;
      }

      setLastAutoContext(packed.autoContext);
      if (!fastChat && hasWorkspace) {
        upsertTurnStep(turnId, {
          id: `ctx_${turnId}`,
          phase: 'context',
          kind: 'context',
          title:
            packed.attachedCount > 0
              ? `Selected ${packed.attachedCount} relevant file${packed.attachedCount === 1 ? '' : 's'}`
              : 'Using project overview',
          detail: packed.autoContext.selectedPaths.join('\n') || undefined,
          status: 'done',
          timestamp: Date.now(),
        });
      }
      void refreshTelemetry();

      const conn = settingsRef.current.geminiConnector;
      if (conn === 'gemini-web') {
        const turnModelLabel = turnGeminiModel;
        const turnEffort: GeminiEffort = turnGeminiEffort;
        const activeGemLabel = gemLabel;
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Thinking with Gemini Chat (${activeGemLabel})...`);
        upsertTurnStep(turnId, {
          id: `gem_${turnId}`,
          phase: 'thinking',
          kind: 'thought',
          title: `Thinking with Gemini Chat (${activeGemLabel})`,
          status: 'running',
          timestamp: Date.now(),
          startedAt: Date.now(),
        });
        updateTurn(turnId, (t) => ({
          ...t,
          autoContext: packed.autoContext,
          stage: 'gemini_thinking',
          stageDetail: `Thinking with Gemini Chat (${activeGemLabel})...`,
        }));
        const root = settingsRef.current.workspaceRoot ?? '';
        let res = await api.gemini.runWebPrompt({
          prompt: packed.prompt,
          modelLabel: turnModelLabel,
          effort: turnEffort,
          turnId,
        });
        // Retry once cleanly if rate-limit triggered auto-failover to another Gemini Chat account
        if (!res.ok && res.rateLimited && settingsRef.current.autoFailoverAccount) {
          const authAfter = await api.auth.getState();
          setGeminiAccounts(authAfter.accounts);
          setActiveGeminiAccountId(authAfter.activeGeminiAccountId);
          plannerStreamRawRef.current = { turnId, raw: '' };
          res = await api.gemini.runWebPrompt({
            prompt: packed.prompt,
            modelLabel: turnModelLabel,
            effort: turnEffort,
            turnId,
          });
        }
        if (activeTurnIdRef.current !== turnId) return;

        // Automatic 1-round-trip Gemini Chat -> Antigravity Capabilities query handshake
        if (res.ok && res.markdown) {
          const askDirective = parseAskAgyDirective(res.markdown);
          if (askDirective) {
            const labelParts = [
              ...askDirective.mcp,
              ...askDirective.skills,
              askDirective.rules ? 'rules' : '',
            ].filter(Boolean);
            const capStepId = `cap_${turnId}`;
            upsertTurnStep(turnId, {
              id: capStepId,
              phase: 'context',
              kind: 'skill',
              title: `Checking Antigravity capabilities (${labelParts.slice(0, 3).join(', ')})`,
              status: 'running',
              timestamp: Date.now(),
              startedAt: Date.now(),
            });
            const inspected = await api.capabilities.inspect(askDirective, root || null);
            upsertTurnStep(turnId, {
              id: capStepId,
              phase: 'context',
              kind: 'skill',
              title: inspected.summary,
              detail: inspected.markdown.slice(0, 1200) || undefined,
              status: inspected.ok ? 'done' : 'error',
              timestamp: Date.now(),
            });
            if (inspected.ok) {
              plannerStreamRawRef.current = { turnId, raw: '' };
              res = await api.gemini.runWebPrompt({
                prompt: [
                  'Here are the exact Antigravity capability details you requested:',
                  '',
                  inspected.markdown,
                  '',
                  'Now answer the user and finalize your plan cleanly (do NOT emit another ask_agy tag).',
                ].join('\n'),
                modelLabel: settingsRef.current.geminiModel,
                effort: settingsRef.current.geminiEffort,
                turnId,
              });
              if (activeTurnIdRef.current !== turnId) return;
            }
          }
        }

        void refreshTelemetry();
        if (res.ok && res.markdown) {
          await ingestMarkdown(res.markdown, `Gemini Chat (${activeGemLabel})`, {
            durationSeconds: res.durationMs ? Math.max(0.5, res.durationMs / 1000) : undefined,
            modelLabelOverride: activeGemLabel,
          });
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.error || 'Could not reach Gemini Chat.');
          upsertTurnStep(turnId, {
            id: `gem_${turnId}`,
            phase: 'error',
            kind: 'error',
            title: res.needsSignIn ? 'Sign in to Gemini Chat' : 'Could not reach Gemini Chat',
            detail: res.error || 'Open Settings to sign in to Gemini Chat.',
            status: 'error',
            timestamp: Date.now(),
          });
          updateTurn(turnId, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: res.needsSignIn ? 'Sign in needed.' : 'Gemini Chat interrupted.',
            error: res.error || 'Could not reach Gemini Chat.',
            completedAt: Date.now(),
          }));
          notify('warning', res.error || 'Could not reach Gemini Chat.');
        }
      } else if (conn === 'unified-oauth') {
        const activeGemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Thinking with ${activeGemLabel}...`);
        upsertTurnStep(turnId, {
          id: `gem_${turnId}`,
          phase: 'thinking',
          kind: 'thought',
          title: `Thinking with ${activeGemLabel}`,
          status: 'running',
          timestamp: Date.now(),
          startedAt: Date.now(),
        });
        updateTurn(turnId, (t) => ({
          ...t,
          autoContext: packed.autoContext,
          stage: 'gemini_thinking',
          stageDetail: `Thinking with ${activeGemLabel}...`,
        }));
        const root = settingsRef.current.workspaceRoot ?? '';
        if (root && projectBrief?.meta.accountHandoffPending) {
          void api.brief.clearHandoffPending(root);
          setProjectBrief((prev) =>
            prev ? { ...prev, meta: { ...prev.meta, accountHandoffPending: false, handoffFromEmail: null } } : prev,
          );
        }
        let res = await api.agy.runPlannerPrompt({
          prompt: packed.prompt,
          workspaceRoot: root,
          model: settingsRef.current.geminiModel,
          effort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
          conversationId: plannerConvRef.current,
          extraDirs: extraDirs.length > 0 ? extraDirs : undefined,
          turnId,
        });
        if (res.conversationId) {
          plannerConvRef.current = res.conversationId;
          setPlannerConversationId(res.conversationId);
        }
        if (activeTurnIdRef.current !== turnId) return;

        // Automatic 1-round-trip Planner -> Antigravity Capabilities query handshake
        if (res.ok && res.markdown) {
          const askDirective = parseAskAgyDirective(res.markdown);
          if (askDirective) {
            const labelParts = [
              ...askDirective.mcp,
              ...askDirective.skills,
              askDirective.rules ? 'rules' : '',
            ].filter(Boolean);
            const capStepId = `cap_${turnId}`;
            upsertTurnStep(turnId, {
              id: capStepId,
              phase: 'context',
              kind: 'skill',
              title: `Checking Antigravity capabilities (${labelParts.slice(0, 3).join(', ')})`,
              status: 'running',
              timestamp: Date.now(),
              startedAt: Date.now(),
            });
            const inspected = await api.capabilities.inspect(askDirective, root || null);
            upsertTurnStep(turnId, {
              id: capStepId,
              phase: 'context',
              kind: 'skill',
              title: inspected.summary,
              detail: inspected.markdown.slice(0, 1200) || undefined,
              status: inspected.ok ? 'done' : 'error',
              timestamp: Date.now(),
            });
            if (inspected.ok) {
              plannerStreamRawRef.current = { turnId, raw: '' };
              res = await api.agy.runPlannerPrompt({
                prompt: [
                  'Here are the exact Antigravity capability details you requested:',
                  '',
                  inspected.markdown,
                  '',
                  'Now answer the user and finalize your plan cleanly (do NOT emit another ask_agy tag).',
                ].join('\n'),
                workspaceRoot: root,
                model: settingsRef.current.geminiModel,
                effort: (settingsRef.current.geminiEffort as AgyEffort) || 'medium',
                conversationId: plannerConvRef.current,
                extraDirs: extraDirs.length > 0 ? extraDirs : undefined,
                turnId,
              });
              if (res.conversationId) {
                plannerConvRef.current = res.conversationId;
                setPlannerConversationId(res.conversationId);
              }
              if (activeTurnIdRef.current !== turnId) return;
            }
          }
        }

        await refreshTelemetry();
        if (res.ok && res.markdown) {
          await ingestMarkdown(res.markdown, activeGemLabel, {
            durationSeconds: res.durationMs ? Math.max(0.5, res.durationMs / 1000) : undefined,
          });
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.error || 'Could not reach Gemini Planner.');
          upsertTurnStep(turnId, {
            id: `gem_${turnId}`,
            phase: 'error',
            kind: 'error',
            title: 'Could not reach Gemini Planner',
            detail: res.error || 'Sign in with Google and try again.',
            status: 'error',
            timestamp: Date.now(),
          });
          updateTurn(turnId, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: 'Planner interrupted.',
            error: res.error || 'Could not complete planning step.',
            completedAt: Date.now(),
          }));
          notify('warning', res.error || 'Could not complete planning step.');
        }
      } else if (conn === 'embedded') {
        const gemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatus.discoveredModels,
        );
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Thinking with ${gemLabel}...`);
        upsertTurnStep(turnId, {
          id: `gem_${turnId}`,
          phase: 'thinking',
          title: `Thinking with ${gemLabel}`,
          status: 'running',
          timestamp: Date.now(),
        });
        updateTurn(turnId, (t) => ({
          ...t,
          autoContext: packed.autoContext,
          stage: 'gemini_thinking',
          stageDetail: `Thinking with ${gemLabel}...`,
        }));
        const res = await api.gemini.injectPrompt(
          packed.prompt,
          settingsRef.current.autoSubmitGemini,
        );
        if (!res.ok) {
          setPipelineStage('error');
          setPipelineDetail(res.message);
          upsertTurnStep(turnId, {
            id: `gem_${turnId}`,
            phase: 'error',
            title: 'Could not reach Gemini',
            detail: res.message,
            status: 'error',
            timestamp: Date.now(),
          });
          updateTurn(turnId, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: 'Sign in needed.',
            error: res.message,
            completedAt: Date.now(),
          }));
          notify('warning', res.message);
        }
      } else if (conn === 'chrome-bridge') {
        const gemLabel = formatGeminiModelLabel(
          settingsRef.current.geminiModel,
          geminiStatusRef.current.discoveredModels,
        );
        setPipelineStage('gemini_thinking');
        setPipelineDetail(`Thinking with ${gemLabel} in your browser...`);
        upsertTurnStep(turnId, {
          id: `gem_${turnId}`,
          phase: 'thinking',
          title: `Thinking with ${gemLabel}`,
          status: 'running',
          timestamp: Date.now(),
        });
        updateTurn(turnId, (t) => ({
          ...t,
          autoContext: packed.autoContext,
          stage: 'gemini_thinking',
          stageDetail: `Thinking with ${gemLabel} in your browser...`,
        }));
        const res = await api.bridge.injectPrompt(
          packed.prompt,
          settingsRef.current.autoSubmitGemini,
        );
        if (!res.ok) {
          setPipelineStage('error');
          setPipelineDetail(res.message);
          upsertTurnStep(turnId, {
            id: `gem_${turnId}`,
            phase: 'error',
            title: 'Could not reach Gemini browser tab',
            detail: res.message,
            status: 'error',
            timestamp: Date.now(),
          });
          updateTurn(turnId, (t) => ({
            ...t,
            stage: 'error',
            stageDetail: 'Connect your browser tab.',
            error: res.message,
            completedAt: Date.now(),
          }));
          notify('warning', res.message);
        }
      } else if (conn === 'desktop-companion') {
        await api.app.copyText(packed.prompt);
        setPipelineStage('gemini_thinking');
        setPipelineDetail('Prompt copied — paste in Gemini Desktop.');
        notify('success', `Prepared ${packed.attachedCount} file(s) for Gemini Desktop.`);
      } else if (conn === 'gemini-cli') {
        setCliOutput('');
        setCliRunning(true);
        setPipelineStage('gemini_thinking');
        setPipelineDetail('Thinking with Gemini...');
        const res = await api.geminiCli.runPrompt({
          prompt: packed.prompt,
          model: settingsRef.current.geminiCliModel,
          workspaceRoot: settingsRef.current.workspaceRoot,
        });
        setCliRunning(false);
        if (res.ok && res.text) {
          await ingestMarkdown(res.text, 'Gemini');
        } else {
          setPipelineStage('error');
          setPipelineDetail(res.error || 'Gemini encountered an error.');
          updateTurn(turnId, (t) => ({
            ...t,
            stage: 'error',
            error: res.error || 'Gemini encountered an error.',
            completedAt: Date.now(),
          }));
        }
      }
    },
    [
      api,
      attachLastError,
      autoAttachEnabled,
      compactActiveChat,
      createAndAttachProject,
      detachWorkspaceFromCurrentChat,
      includeGitDiff,
      includeGitStatus,
      ingestMarkdown,
      isBusyNow,
      lastTerminalError,
      notify,
      pickAndAttachWorkspace,
      pinnedFiles,
      projectBrief,
      refreshTelemetry,
      runAgyPromptInternal,
      setBriefDrawerOpen,
      setCapabilitiesDrawerOpen,
      slashCommands,
      startNewChat,
      taskInput,
      updateTurn,
      upsertTurnStep,
    ],
  );

  const captureFromGemini = useCallback(async () => {
    if (!api) return;
    const conn = settingsRef.current.geminiConnector;
    const res =
      conn === 'chrome-bridge'
        ? await api.bridge.captureLatest()
        : conn === 'embedded'
          ? await api.gemini.captureLatest()
          : { ok: false, markdown: '', message: 'Use Clipboard Auto-Ingest or Paste in this mode.' };
    if (res.ok && res.markdown) {
      await ingestMarkdown(res.markdown, conn === 'chrome-bridge' ? 'Chrome Tab' : 'Gemini');
    } else {
      notify('warning', res.message);
    }
  }, [api, ingestMarkdown, notify]);

  const executeHandoffInAgy = useCallback(async () => {
    if (!handoff) return;
    const chosen = handoff.fileBlocks.filter((b) => selectedHandoffPaths.includes(b.path));
    const lines: string[] = [
      'Execute the approved engineering plan from Gemini in this workspace. Keep edits surgical.',
    ];
    if (handoff.summary) lines.push(`\nSummary:\n${handoff.summary}`);
    if (handoff.steps.length > 0) {
      lines.push(`\nSteps:\n${handoff.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
    }
    if (chosen.length > 0) {
      lines.push('\nFiles:');
      for (const b of chosen) {
        lines.push(
          `\n### File: ${b.path}\n\`\`\`${b.isDiff ? 'diff' : b.language}\n${b.content.trimEnd()}\n\`\`\``,
        );
      }
    } else {
      lines.push(`\nResponse:\n${handoff.rawMarkdown.slice(0, 18000)}`);
    }
    await runAgyPromptInternal(lines.join('\n'), 'handoff', { userApproved: true });
  }, [handoff, runAgyPromptInternal, selectedHandoffPaths]);

  const cancelActiveRun = useCallback(async () => {
    const tid = activeTurnIdRef.current;
    activeTurnIdRef.current = null;
    if (tid) {
      updateTurn(tid, (t) => ({
        ...t,
        stage: 'error',
        stageDetail: 'Stopped.',
        error: 'Stopped by user.',
        workSteps: t.workSteps.map((s) =>
          s.status === 'running' ? { ...s, status: 'error' } : s,
        ),
        completedAt: Date.now(),
      }));
    }
    setAgyRunning(false);
    setCliRunning(false);
    setPipelineStage('idle');
    setPipelineDetail('Stopped.');
    await api?.gemini.cancelWebPrompt();
    await api?.agy.cancelPlanner();
    await api?.agy.cancel();
    await api?.geminiCli.cancel();
  }, [api, updateTurn]);

  const clearActivity = useCallback(() => {
    hydrateSessionIntoView(null);
  }, [hydrateSessionIntoView]);

  const toggleTurnFilePath = useCallback((turnId: string, relPath: string) => {
    updateTurn(turnId, (t) => ({
      ...t,
      selectedPaths: t.selectedPaths.includes(relPath)
        ? t.selectedPaths.filter((p) => p !== relPath)
        : [...t.selectedPaths, relPath],
    }));
  }, [updateTurn]);

  const applyTurnDirectly = useCallback(
    async (turnId: string) => {
      if (!api) return;
      const turn = turnsRef.current.find((t) => t.id === turnId);
      const root = settingsRef.current.workspaceRoot;
      if (!turn?.handoff || !root) {
        notify('warning', 'Open a project folder first.');
        return;
      }
      const chosen = turn.handoff.fileBlocks.filter((b) => turn.selectedPaths.includes(b.path));
      if (chosen.length === 0) return;
      const result = await api.workspace.applyBlocks(root, chosen);
      await refreshTelemetry();
      await refreshWorkspace(root);
      if (result.ok) {
        updateTurn(turnId, (t) => ({
          ...t,
          appliedCount: result.appliedPaths.length,
          undoBatchId: result.batchId,
        }));
        notify('success', `Applied ${result.appliedPaths.length} file(s).`);
      } else {
        notify('error', result.skipped[0]?.reason || 'Could not apply edits.');
      }
    },
    [api, notify, refreshTelemetry, refreshWorkspace, updateTurn],
  );

  const executeTurnInAgy = useCallback(
    async (turnId: string) => {
      const turn = turnsRef.current.find((t) => t.id === turnId);
      if (!turn) return;
      activeTurnIdRef.current = turnId;
      activeTurnPlanOnlyRef.current = false;
      const chosen = turn.handoff
        ? turn.handoff.fileBlocks.filter((b) => turn.selectedPaths.includes(b.path))
        : [];
      const lines: string[] = [
        'Execute the approved plan from Gemini in this workspace. Keep edits surgical.',
      ];
      if (turn.handoff?.summary) lines.push(`\nSummary:\n${turn.handoff.summary}`);
      if (turn.handoff && turn.handoff.steps.length > 0) {
        lines.push(`\nSteps:\n${turn.handoff.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
      }
      if (chosen.length > 0) {
        lines.push('\nFiles:');
        for (const b of chosen) {
          lines.push(
            `\n### File: ${b.path}\n\`\`\`${b.isDiff ? 'diff' : b.language}\n${b.content.trimEnd()}\n\`\`\``,
          );
        }
      } else {
        const refText = (turn.handoff?.rawMarkdown || turn.geminiMarkdown || turn.assistantText).slice(0, 18000);
        lines.push(`\nResponse:\n${refText}`);
      }
      updateTurn(turnId, (t) => ({
        ...t,
        needsWorkspaceToBuild: false,
        assistantText: '',
      }));
      await runAgyPromptInternal(lines.join('\n'), 'handoff', { userApproved: true });
    },
    [runAgyPromptInternal, updateTurn],
  );

  const connectWorkspaceAndBuildTurn = useCallback(
    async (
      turnId: string,
      mode: 'pick' | 'create' | 'existing',
      existingPath?: string,
    ) => {
      const turn = turnsRef.current.find((t) => t.id === turnId);
      let attached: string | null = null;
      if (mode === 'existing' && existingPath) {
        attached = await attachWorkspaceToCurrentChat(existingPath);
      } else if (mode === 'create') {
        attached = await createAndAttachProject(turn?.suggestedProjectName);
      } else {
        attached = await pickAndAttachWorkspace();
      }
      if (!attached) return;
      await executeTurnInAgy(turnId);
    },
    [attachWorkspaceToCurrentChat, createAndAttachProject, executeTurnInAgy, pickAndAttachWorkspace],
  );

  const applySelectedDirectly = useCallback(async () => {
    if (!api || !handoff) return;
    const root = settingsRef.current.workspaceRoot;
    if (!root) {
      notify('warning', 'Open a project folder first.');
      return;
    }
    const chosen = handoff.fileBlocks.filter((b) => selectedHandoffPaths.includes(b.path));
    if (chosen.length === 0) return;
    const result = await api.workspace.applyBlocks(root, chosen);
    await refreshTelemetry();
    await refreshWorkspace(root);
    if (result.ok) {
      setPipelineStage('done');
      setPipelineDetail(`Applied ${result.appliedPaths.length} file(s) directly (0 AGY tokens).`);
      notify('success', `Applied ${result.appliedPaths.length} file(s) directly (0 AGY).`);
    } else {
      notify('error', result.skipped[0]?.reason || 'No files applied.');
    }
  }, [api, handoff, notify, refreshTelemetry, refreshWorkspace, selectedHandoffPaths]);

  const undoLastApply = useCallback(async () => {
    if (!api) return;
    const root = settingsRef.current.workspaceRoot;
    const latest = undoHistory.find((h) => h.workspaceRoot === root) ?? undoHistory[0];
    if (!root || !latest) return;
    const res = await api.workspace.undoApply(root, latest.batchId);
    await refreshWorkspace(root);
    notify(res.ok ? 'success' : 'error', res.message);
  }, [api, notify, refreshWorkspace, undoHistory]);

  const runTerminalCommand = useCallback(
    async (cmd: string) => {
      if (!api || !cmd.trim()) return;
      const root = settingsRef.current.workspaceRoot;
      if (!root) {
        notify('warning', 'Open a project folder first.');
        return;
      }
      setActiveTab('changes');
      await api.terminal.run({ command: cmd.trim(), workspaceRoot: root });
    },
    [api, notify],
  );

  const cancelTerminal = useCallback(async () => {
    await api?.terminal.cancel();
    setTerminalRunning(false);
  }, [api]);

  const resetTelemetry = useCallback(async () => {
    if (!api) return;
    setTelemetry(await api.app.resetTelemetry());
  }, [api]);

  const launchAndSnapCompanion = useCallback(async () => {
    if (!api) return;
    const res = await api.companion.launchAndSnap();
    notify(res.ok ? 'success' : 'error', res.message);
    await refreshBridgeAndCompanion();
  }, [api, notify, refreshBridgeAndCompanion]);

  return (
    <StudioContext.Provider
      value={{
        isElectron,
        settings,
        telemetry,
        agyHealth,
        agyUsage,
        projectBrief,
        capabilities,
        slashCommands,
        geminiStatus,
        bridgeStatus,
        companionStatus,
        geminiCliStatus,
        geminiAccounts,
        activeGeminiAccountId,
        accountRouting,
        agyAccountMismatch,
        authBusyAccountId,
        authBusy,
        fileTree,
        pinnedFiles,
        pendingAttachments,
        autoAttachEnabled,
        lastAutoContext,
        includeGitStatus,
        includeGitDiff,
        attachLastError,
        gitSummary,
        taskInput,
        lastSentTask,
        lastCapturedMarkdown,
        handoff,
        selectedHandoffPaths,
        diffPreviews,
        undoHistory,
        agyEvents,
        agyRunning,
        agyConversationId,
        terminalLogs,
        terminalRunning,
        lastTerminalError,
        lastTerminalExitCode,
        pipelineStage,
        pipelineDetail,
        mcpActivity,
        activeTab,
        turns,
        activeChatId,
        chatSessions,
        savedWorkspaces,
        sidebarOpen,
        briefDrawerOpen,
        capabilitiesDrawerOpen,
        changesDrawerOpen,
        usageDrawerOpen,
        filesDrawerOpen,
        settingsOpen,
        cliOutput,
        cliRunning,
        toasts,
        setTaskInput,
        setActiveTab,
        setSidebarOpen,
        setBriefDrawerOpen,
        setCapabilitiesDrawerOpen,
        setChangesDrawerOpen,
        setUsageDrawerOpen,
        setFilesDrawerOpen,
        setSettingsOpen,
        refreshCapabilities,
        refreshProjectBrief,
        saveProjectBrief,
        saveProjectRules,
        setBriefSyncToFolder,
        refreshAgyUsage,
        signInUnified,
        signInGeminiWeb,
        switchUnifiedAccount,
        startNewChat,
        compactActiveChat,
        attachWorkspaceToCurrentChat,
        pickAndAttachWorkspace,
        createAndAttachProject,
        detachWorkspaceFromCurrentChat,
        connectWorkspaceAndBuildTurn,
        refreshHistory,
        refreshSavedWorkspaces,
        selectChatSession,
        renameChatSession,
        deleteChatSession,
        switchWorkspace,
        closeWorkspace,
        togglePinWorkspace,
        removeSavedWorkspace,
        toggleTurnFilePath,
        applyTurnDirectly,
        executeTurnInAgy,
        setAutoAttachEnabled,
        setIncludeGitStatus,
        setIncludeGitDiff,
        setAttachLastError,
        togglePinnedFile,
        togglePinnedFolder,
        clearPinnedFiles,
        addAttachmentsFromPaths,
        pickAttachmentFiles,
        pickAttachmentFolders,
        removePendingAttachment,
        clearPendingAttachments,
        openAttachmentAsProject,
        toggleHandoffPath,
        updateSettings,
        selectCombo,
        selectConnector,
        selectGeminiModel,
        selectGeminiEffort,
        selectAgyModelFamily,
        selectAgyEffort,
        selectPermissionMode,
        switchGeminiAccount,
        addGeminiAccount,
        removeGeminiAccount,
        clearGeminiRateLimit,
        updateAccountRouting,
        connectBothAccounts,
        connectGeminiAccount,
        connectAgyAccount,
        markActiveAgyAccount,
        pickWorkspace,
        refreshWorkspace: () => refreshWorkspace(),
        refreshAgyHealth,
        refreshGeminiModels,
        fixAgySettings,
        launchAgyLogin,
        startBrowserGeminiSignIn,
        sendPrompt,
        captureFromGemini,
        ingestMarkdown,
        executeHandoffInAgy,
        cancelActiveRun,
        clearActivity,
        applySelectedDirectly,
        undoLastApply,
        runTerminalCommand,
        cancelTerminal,
        sendFeedbackToGemini: (mode) => dispatchFeedbackInternal(mode),
        resetTelemetry,
        notify,
        dismissToast,
        refreshBridgeAndCompanion,
        launchAndSnapCompanion,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error('useStudio must be used inside StudioProvider');
  return ctx;
}

export type { AgyEffort, AgyMode };
