export type WorkflowCombo =
  | 'architect-execute'
  | 'fast-pair'
  | 'think-build-review'
  | 'direct-apply'
  | 'agy-solo';

export type GeminiConnectorType =
  | 'gemini-web'
  | 'unified-oauth'
  | 'embedded'
  | 'chrome-bridge'
  | 'desktop-companion'
  | 'gemini-cli';

export type GeminiModelPreset = 'Thinking' | 'Pro' | 'Fast' | string;

export type GeminiEffort =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  | (string & {});

export interface GeminiModelInfo {
  id: string;
  label: string;
  subtitle?: string;
  tier: 'fast' | 'balanced' | 'flagship';
  switcherMatch: string[];
  thinkingLevels?: string[];
  liveDetected?: boolean;
}

export type AgyEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type AgyMode = 'accept-edits' | 'auto' | 'plan';

export type PermissionMode = 'plan' | 'ask' | 'pilot' | 'auto';

export interface PermissionModeMeta {
  id: PermissionMode;
  label: string;
  shortLabel: string;
  description: string;
  agyMode: AgyMode;
  autoHandoff: boolean;
  skipPermissions: boolean;
  caution?: boolean;
}

export interface AgyModelInfo {
  id: string;
  label: string;
  tier: 'fast' | 'balanced' | 'flagship' | 'orchestrator' | 'alias';
  note?: string;
}

export type AgyAuthStatus =
  | 'ready'
  | 'needs_login'
  | 'api_key_mode'
  | 'missing_cli'
  | 'error';

export type AccountSyncMode = 'split' | 'synced';

export type GeminiRoleModelKey = 'Thinking' | 'Pro' | 'Fast';

export interface GeminiAccountProfile {
  id: string;
  label: string;
  partition: string;
  email: string | null;
  status: 'signed_in' | 'signed_out' | 'rate_limited' | 'unknown';
  rateLimitedUntil: number | null;
  lastUsedAt: number | null;
  agyConnected?: boolean;
}

export interface AccountRoutingConfig {
  syncMode: AccountSyncMode;
  executorAccountId: string | null;
  activeAgyAccountId: string | null;
  modelAccounts: Record<GeminiRoleModelKey, string | null>;
}

export interface UnifiedAuthState {
  accounts: GeminiAccountProfile[];
  activeGeminiAccountId: string;
  routing: AccountRoutingConfig;
}

export interface UnifiedAuthResult {
  ok: boolean;
  canceled?: boolean;
  accountId: string;
  email?: string | null;
  agyConnected?: boolean;
  message: string;
}

export interface AgyUsageQuotaItem {
  group: string;
  windowLabel: string;
  remainingPct: number | null;
  statusText: string;
  resetsAt: string | null;
}

export interface AgyLiveUsage {
  ok: boolean;
  fetchedAt: number;
  email: string | null;
  items: AgyUsageQuotaItem[];
  error?: string;
}

export interface BriefTurnSummary {
  turnId: string;
  timestamp: number;
  userRequest: string;
  outcome: string;
  touchedFiles: string[];
}

export interface ProjectBriefMeta {
  projectPath: string;
  projectName: string;
  detectedStack: string[];
  generatedAt: number;
  updatedAt: number;
  lastAccountEmail: string | null;
  syncToProjectFolder: boolean;
  accountHandoffPending: boolean;
  handoffFromEmail: string | null;
  recentTurns: BriefTurnSummary[];
}

export interface ProjectBriefData {
  projectPath: string;
  briefMarkdown: string;
  rulesMarkdown: string;
  meta: ProjectBriefMeta;
  storageDir: string;
  repoMirrorDir: string | null;
}

export interface AgyHealthStatus {
  status: AgyAuthStatus;
  agyPath: string | null;
  settingsPath: string;
  message: string;
  models: AgyModelInfo[];
  liveDetected: boolean;
  detectedAccount?: string | null;
}

export interface AgyStreamEvent {
  id: string;
  timestamp: number;
  kind:
    | 'meta'
    | 'thought'
    | 'text'
    | 'tool_use'
    | 'tool_result'
    | 'error'
    | 'done';
  text?: string;
  toolName?: string;
  toolArgs?: string;
  toolResult?: string;
  stepIndex?: number;
  durationSeconds?: number;
  thinkingTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  conversationId?: string;
  exitCode?: number | null;
  isFinalResult?: boolean;
  raw?: string;
}

export interface ParsedFileBlock {
  id: string;
  path: string;
  language: string;
  content: string;
  isDiff: boolean;
  sourceHint: 'fence' | 'heading' | 'comment' | 'diff-header';
}

export interface ParsedHandoff {
  rawMarkdown: string;
  summary: string;
  steps: string[];
  fileBlocks: ParsedFileBlock[];
  shellCommands: string[];
  parsedAt: number;
}

export interface DiffPreviewItem {
  id: string;
  path: string;
  status: 'create' | 'modify' | 'delete' | 'diff-patch' | 'unsafe';
  unifiedDiff: string;
  additions: number;
  deletions: number;
  error?: string;
  originalContent: string;
  newContent: string;
}

export interface UndoEntry {
  batchId: string;
  timestamp: number;
  workspaceRoot: string;
  files: Array<{
    path: string;
    existed: boolean;
    previousContent: string;
  }>;
}

export interface ApplyResult {
  ok: boolean;
  batchId: string | null;
  appliedPaths: string[];
  skipped: Array<{ path: string; reason: string }>;
}

export interface FileTreeNode {
  name: string;
  path: string; // relative posix path
  isDirectory: boolean;
  size?: number;
  children?: FileTreeNode[];
}

export interface GitSummary {
  isGitRepo: boolean;
  branch: string;
  statusLines: string[];
  diffText: string;
}

export interface TerminalEvent {
  runId: string;
  stream: 'stdout' | 'stderr' | 'system' | 'exit';
  text: string;
  exitCode?: number | null;
  timestamp: number;
}

export interface GeminiStatus {
  connector: GeminiConnectorType;
  state:
    | 'ready'
    | 'signed_out'
    | 'generating'
    | 'disconnected'
    | 'loading'
    | 'unavailable';
  detectedModel: string | null;
  availableModels: string[];
  discoveredModels?: GeminiModelInfo[];
  discoveredThinkingLevels?: string[];
  detectedThinkingLevel?: string | null;
  detail: string;
  url?: string;
  detectedEmail?: string | null;
  detectedName?: string | null;
  activeAccountId?: string;
  rateLimited?: boolean;
  rateLimitReason?: string | null;
}

export interface BridgeStatus {
  running: boolean;
  port: number;
  connectedClients: number;
  token: string;
  extensionPath: string;
  lastClientUrl?: string;
  detectedEmail?: string | null;
  tabReady?: boolean;
}

export interface GeminiCliStatus {
  installed: boolean;
  path: string | null;
  version: string | null;
}

export interface DesktopCompanionStatus {
  installed: boolean;
  path: string | null;
  running: boolean;
  clipboardWatch: boolean;
}

export interface UsageBucket {
  promptsToGemini: number;
  promptsToAgy: number;
  directApplies: number;
  filesDirectlyPatched: number;
  estimatedTokensOffloaded: number;
  reviewLoopsCompleted: number;
  geminiByModel: {
    Thinking: number;
    Pro: number;
    Fast: number;
    Other: number;
  };
}

export interface AccountUsageStats {
  todayDate: string;
  geminiToday: number;
  geminiTotal: number;
  agyToday: number;
  agyTotal: number;
  estimatedTokensToday: number;
  estimatedTokensTotal: number;
  rateLimitHitsToday: number;
  rateLimitHitsTotal: number;
  lastUsedAt: number | null;
}

export interface TelemetrySnapshot {
  promptsToGemini: number;
  promptsToAgy: number;
  directApplies: number;
  filesDirectlyPatched: number;
  estimatedTokensOffloaded: number;
  reviewLoopsCompleted: number;
  sessionStartedAt: number;
  todayDate: string;
  session: UsageBucket;
  today: UsageBucket;
  allTime: UsageBucket;
  byAccount: Record<string, AccountUsageStats>;
}

export interface WorkspaceEntry {
  path: string;
  name: string;
  lastOpenedAt: number;
  pinned?: boolean;
  exists?: boolean;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  titleLocked?: boolean;
  workspaceRoot: string | null;
  workspaceName: string | null;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  preview: string;
  combo: WorkflowCombo;
  geminiModel: string;
  agyModel: string;
  agyConversationId: string | null;
  plannerConversationId?: string | null;
}

export interface ChatSessionRecord extends ChatSessionSummary {
  geminiEffort?: GeminiEffort;
  agyEffort?: AgyEffort;
  compactedContextSummary?: string | null;
  turns: ChatTurn[];
}

export interface AppSettings {
  workspaceRoot: string | null;
  recentWorkspaces: string[];
  savedWorkspaces?: WorkspaceEntry[];
  sidebarOpen?: boolean;
  lastActiveChatId?: string | null;
  combo: WorkflowCombo;
  geminiConnector: GeminiConnectorType;
  geminiModel: GeminiModelPreset;
  geminiEffort: GeminiEffort;
  agyModel: string;
  agyEffort: AgyEffort;
  agyMode: AgyMode;
  permissionMode: PermissionMode;
  autoHandoff: boolean;
  autoSubmitGemini: boolean;
  autoWatchGemini: boolean;
  clipboardWatch: boolean;
  continueAgySession: boolean;
  handoffTemplate: string;
  verifyCommand: string;
  bridgePort: number;
  rpcPort: number;
  bridgeToken: string;
  geminiCliModel: string;
  geminiAccounts: GeminiAccountProfile[];
  activeGeminiAccountId: string;
  autoFailoverAccount: boolean;
  accountRouting: AccountRoutingConfig;
  agyAccountLabel: string;
  closeToTray: boolean;
  launchAtLogin: boolean;
  migratedUnifiedOAuthV16?: boolean;
  migratedAutoRouterV17?: boolean;
  migratedGeminiWebV20?: boolean;
  windowBounds?: {
    x?: number;
    y?: number;
    width: number;
    height: number;
    maximized?: boolean;
  };
}

export interface SystemStatus {
  isPackaged: boolean;
  launchAtLogin: boolean;
  closeToTray: boolean;
  exePath: string;
  logPath: string;
  version: string;
}

export interface BoundsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PromptPreset {
  id: string;
  label: string;
  description: string;
  template: string;
  recommendedCombo: WorkflowCombo;
  recommendedGeminiModel: GeminiModelPreset;
  recommendedAgyEffort: AgyEffort;
}

export interface WorkflowComboMeta {
  id: WorkflowCombo;
  label: string;
  shortLabel: string;
  description: string;
  bestFor: string;
  usesGemini: boolean;
  usesAgy: boolean;
  defaultGeminiModel: GeminiModelPreset;
  defaultGeminiEffort: GeminiEffort;
  defaultAgyModel: string;
  defaultAgyEffort: AgyEffort;
}

export interface GeminiInjectResult {
  ok: boolean;
  message: string;
  submitted?: boolean;
}

export interface GeminiCaptureResult {
  ok: boolean;
  markdown: string;
  message: string;
  model?: string | null;
}

export type PipelineStage =
  | 'idle'
  | 'packing'
  | 'gemini_thinking'
  | 'parsing'
  | 'agy_executing'
  | 'reviewing'
  | 'done'
  | 'error';

export interface McpActivityEvent {
  id: string;
  phase: 'started' | 'completed' | 'failed';
  source: string;
  model: string | null;
  preview: string;
  durationMs?: number;
  timestamp: number;
}

export interface AutoContextSelection {
  selectedPaths: string[];
  reasonSummary: string;
  scores: Array<{ path: string; reason: string }>;
}

export type ChatWorkStepKind =
  | 'thought'
  | 'read'
  | 'edit'
  | 'search'
  | 'command'
  | 'mcp'
  | 'skill'
  | 'context'
  | 'plan'
  | 'error';

export interface ChatWorkStep {
  id: string;
  phase: 'context' | 'thinking' | 'working' | 'applying' | 'checking' | 'done' | 'error';
  kind?: ChatWorkStepKind;
  title: string;
  detail?: string;
  status: 'running' | 'done' | 'error';
  timestamp: number;
  startedAt?: number;
  completedAt?: number;
  durationSeconds?: number;
  meta?: string;
}

export interface DiscoveredMcpServer {
  name: string;
  type: 'stdio' | 'http' | 'plugin';
  enabled: boolean;
  source: 'global' | 'plugin';
  pluginName?: string;
  commandSummary?: string;
  tools: string[];
  toolCount: number;
}

export interface DiscoveredSkill {
  id: string;
  name: string;
  description: string;
  source: 'user' | 'builtin' | 'plugin' | 'workspace';
  pluginName?: string;
  skillPath: string;
}

export interface DiscoveredRule {
  id: string;
  title: string;
  source: 'global' | 'workspace';
  filePath: string;
  headings: string[];
  excerpt: string;
  charCount: number;
}

export interface DiscoveredPlugin {
  name: string;
  version?: string;
  enabled: boolean;
  skillCount: number;
  mcpCount: number;
  path: string;
}

export interface CustomWorkflowCommand {
  name: string;
  description: string;
  source: 'global' | 'workspace';
  filePath: string;
  instructions: string;
}

export interface AntigravityCapabilitiesSnapshot {
  scannedAt: number;
  workspaceRoot: string | null;
  mcpServers: DiscoveredMcpServer[];
  skills: DiscoveredSkill[];
  rules: DiscoveredRule[];
  plugins: DiscoveredPlugin[];
  customWorkflows: CustomWorkflowCommand[];
}

export interface CapabilitiesInspectQuery {
  skills?: string[];
  mcp?: string[];
  rules?: boolean;
}

export interface CapabilitiesInspectResult {
  ok: boolean;
  summary: string;
  markdown: string;
  loadedSkills: string[];
  loadedMcp: string[];
  loadedRules: boolean;
}

export type ChatAttachmentKind = 'folder' | 'zip' | 'file' | 'image' | 'document' | 'binary';

export interface ChatAttachmentSummary {
  id: string;
  kind: ChatAttachmentKind;
  name: string;
  path: string;
  sizeBytes: number;
  fileCount?: number;
  extractedPath?: string | null;
  isInsideWorkspace?: boolean;
  error?: string;
}

export interface ChatAttachment extends ChatAttachmentSummary {
  /** External directory to forward via agy --add-dir when outside workspaceRoot */
  addDirPath?: string | null;
  /** Compact data URL thumbnail for image chips (<= 1.5MB) */
  previewDataUrl?: string | null;
  /** Directory tree excerpt for folder/zip attachments */
  treeLines?: string[];
  /** Readable text content or top text excerpts (capped) for Planner prompt */
  excerpts?: Array<{ path: string; content: string; truncated?: boolean }>;
}

export interface ChatTurn {
  id: string;
  userText: string;
  attachments?: ChatAttachmentSummary[];
  createdAt: number;
  completedAt?: number;
  stage: PipelineStage;
  stageDetail: string;
  autoContext: AutoContextSelection | null;
  geminiModel: string;
  geminiEffort?: GeminiEffort;
  agyModel: string;
  agyEffort?: AgyEffort;
  resolvedAgyModel?: string;
  routingAction?: 'direct' | 'build';
  routingReason?: string;
  geminiMarkdown: string;
  handoff: ParsedHandoff | null;
  diffPreviews: DiffPreviewItem[];
  selectedPaths: string[];
  workSteps: ChatWorkStep[];
  assistantText: string;
  plannerThought?: string;
  plannerThoughtDurationSec?: number;
  plannerThinkingTokens?: number;
  commandMode?: 'plan' | 'goal' | 'review' | null;
  goalRound?: number;
  goalMaxRounds?: number;
  isCompactSummary?: boolean;
  needsWorkspaceToBuild?: boolean;
  suggestedProjectName?: string;
  appliedCount: number;
  undoBatchId?: string | null;
  error?: string | null;
}

export interface TwinPilotAPI {
  app: {
    getSettings: () => Promise<AppSettings>;
    updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
    getTelemetry: () => Promise<TelemetrySnapshot>;
    resetTelemetry: () => Promise<TelemetrySnapshot>;
    openExternal: (url: string) => Promise<void>;
    revealPath: (targetPath: string) => Promise<void>;
    copyText: (text: string) => Promise<boolean>;
    getSystemStatus: () => Promise<SystemStatus>;
    getPathForFile: (file: File) => string;
    quitApp: () => Promise<void>;
  };
  attachments: {
    ingestPaths: (paths: string[], workspaceRoot?: string | null) => Promise<ChatAttachment[]>;
    pickFiles: (workspaceRoot?: string | null) => Promise<ChatAttachment[]>;
    pickFolders: (workspaceRoot?: string | null) => Promise<ChatAttachment[]>;
  };
  workspace: {
    pickDirectory: () => Promise<string | null>;
    createNew: (args?: {
      suggestedName?: string;
      parentDir?: string;
    }) => Promise<{
      canceled: boolean;
      path: string | null;
      settings: AppSettings;
      workspaces: WorkspaceEntry[];
    }>;
    listSaved: () => Promise<WorkspaceEntry[]>;
    open: (dirPath: string) => Promise<{ settings: AppSettings; workspaces: WorkspaceEntry[] }>;
    close: () => Promise<{ settings: AppSettings; workspaces: WorkspaceEntry[] }>;
    togglePin: (dirPath: string) => Promise<WorkspaceEntry[]>;
    removeSaved: (dirPath: string) => Promise<{ settings: AppSettings; workspaces: WorkspaceEntry[] }>;
    scanTree: (rootDir: string) => Promise<FileTreeNode[]>;
    readFiles: (
      rootDir: string,
      relPaths: string[],
    ) => Promise<Array<{ path: string; content: string; truncated: boolean; error?: string }>>;
    getGitSummary: (rootDir: string) => Promise<GitSummary>;
    parseResponse: (markdown: string) => Promise<ParsedHandoff>;
    previewApply: (rootDir: string, blocks: ParsedFileBlock[]) => Promise<DiffPreviewItem[]>;
    applyBlocks: (rootDir: string, blocks: ParsedFileBlock[]) => Promise<ApplyResult>;
    undoApply: (rootDir: string, batchId: string) => Promise<{ ok: boolean; restored: string[]; removed: string[]; message: string }>;
    getUndoHistory: () => Promise<Array<{ batchId: string; timestamp: number; workspaceRoot: string; fileCount: number }>>;
    packPrompt: (args: {
      rootDir: string;
      userTask: string;
      combo: WorkflowCombo;
      relPaths: string[];
      includeGitStatus: boolean;
      includeGitDiff: boolean;
      lastError: string;
      geminiEffort?: GeminiEffort;
      customTemplate?: string;
    }) => Promise<{ prompt: string; estimatedTokens: number; attachedCount: number }>;
    autoPackPrompt: (args: {
      rootDir: string;
      userTask: string;
      combo: WorkflowCombo;
      pinnedPaths: string[];
      includeGitStatus: boolean;
      includeGitDiff: boolean;
      lastError: string;
      autoAttach: boolean;
      geminiEffort?: GeminiEffort;
      customTemplate?: string;
      recentBuilderNote?: string;
      attachments?: ChatAttachment[];
      commandMode?: 'plan' | 'goal' | 'review' | null;
      compactedContext?: string | null;
      customWorkflowNote?: string | null;
      isFollowUp?: boolean;
      capabilitiesAlreadySent?: boolean;
    }) => Promise<{
      prompt: string;
      estimatedTokens: number;
      attachedCount: number;
      autoContext: AutoContextSelection;
      capabilitiesSent?: boolean;
    }>;
  };
  capabilities: {
    get: (workspaceRoot?: string | null, forceRefresh?: boolean) => Promise<AntigravityCapabilitiesSnapshot>;
    inspect: (
      query: CapabilitiesInspectQuery,
      workspaceRoot?: string | null,
    ) => Promise<CapabilitiesInspectResult>;
  };
  agy: {
    getHealth: (forceRefresh?: boolean) => Promise<AgyHealthStatus>;
    getUsage: (forceRefresh?: boolean) => Promise<AgyLiveUsage>;
    fixSettings: () => Promise<AgyHealthStatus>;
    launchLogin: () => Promise<{ ok: boolean; message: string }>;
    runPrompt: (args: {
      prompt: string;
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      mode: AgyMode;
      skipPermissions?: boolean;
      conversationId?: string | null;
      extraDirs?: string[];
      recordSource?: 'handoff' | 'solo' | 'verify';
    }) => Promise<{ runId: string; ok: boolean; message?: string }>;
    runPlannerPrompt: (args: {
      prompt: string;
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      conversationId?: string | null;
      extraDirs?: string[];
      turnId?: string;
    }) => Promise<{
      ok: boolean;
      markdown: string;
      model: string;
      conversationId?: string | null;
      error?: string;
      durationMs: number;
    }>;
    prewarmPlanner: (args: {
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      conversationId?: string | null;
    }) => Promise<{ ok: boolean }>;
    prewarmBuilder: (args: {
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      mode: AgyMode;
      skipPermissions?: boolean;
      conversationId?: string | null;
    }) => Promise<{ ok: boolean }>;
    resetSessionWorkers: (args?: {
      workspaceRoot?: string;
      plannerModel?: string;
      plannerEffort?: AgyEffort;
      plannerConversationId?: string | null;
      prewarm?: boolean;
    }) => Promise<{ ok: boolean }>;
    cancel: () => Promise<void>;
    cancelPlanner: () => Promise<void>;
    onEvent: (cb: (event: AgyStreamEvent & { runId: string }) => void) => () => void;
    onPlannerEvent: (cb: (event: AgyStreamEvent & { turnId?: string }) => void) => () => void;
  };
  gemini: {
    setBounds: (bounds: BoundsRect | null) => Promise<void>;
    setOverlayOpen: (open: boolean) => Promise<void>;
    reload: () => Promise<void>;
    newChat: () => Promise<void>;
    goHome: () => Promise<void>;
    openDevTools: () => Promise<void>;
    openWorkerWindow: () => Promise<void>;
    getStatus: () => Promise<GeminiStatus>;
    refreshModels: () => Promise<GeminiStatus>;
    injectPrompt: (text: string, autoSubmit: boolean) => Promise<GeminiInjectResult>;
    selectModel: (modelLabel: string, effort?: GeminiEffort) => Promise<{ ok: boolean; message: string; activeModel?: string | null }>;
    captureLatest: () => Promise<GeminiCaptureResult>;
    setAutoWatch: (enabled: boolean) => Promise<void>;
    listAccounts: () => Promise<{ accounts: GeminiAccountProfile[]; activeAccountId: string }>;
    addAccount: (label?: string) => Promise<{ accounts: GeminiAccountProfile[]; activeAccountId: string; created: GeminiAccountProfile }>;
    removeAccount: (accountId: string) => Promise<{ accounts: GeminiAccountProfile[]; activeAccountId: string }>;
    switchAccount: (accountId: string) => Promise<{ ok: boolean; accounts: GeminiAccountProfile[]; activeAccountId: string; message: string }>;
    clearRateLimit: (accountId: string) => Promise<{ accounts: GeminiAccountProfile[]; activeAccountId: string }>;
    getBrowserInfo: () => Promise<{ installed: boolean; name: string | null; path: string | null }>;
    runWebPrompt: (args: {
      prompt: string;
      modelLabel?: string;
      effort?: GeminiEffort;
      turnId?: string;
    }) => Promise<{
      ok: boolean;
      markdown: string;
      thought: string;
      model: string | null;
      detectedEmail?: string | null;
      needsSignIn?: boolean;
      rateLimited?: boolean;
      rateLimitReason?: string | null;
      canceled?: boolean;
      error?: string;
      durationMs: number;
    }>;
    cancelWebPrompt: () => Promise<void>;
    onWebEvent: (cb: (event: AgyStreamEvent & { turnId?: string }) => void) => () => void;
    onStatus: (cb: (status: GeminiStatus) => void) => () => void;
    onCaptured: (cb: (capture: GeminiCaptureResult) => void) => () => void;
  };
  bridge: {
    getStatus: () => Promise<BridgeStatus>;
    regenerateToken: () => Promise<BridgeStatus>;
    openExtensionFolder: () => Promise<void>;
    openBrowserSignIn: () => Promise<{ ok: boolean; extensionPath: string; message: string }>;
    injectPrompt: (text: string, autoSubmit: boolean) => Promise<GeminiInjectResult>;
    selectModel: (
      modelLabel: string,
      effort?: GeminiEffort,
    ) => Promise<{
      ok: boolean;
      message: string;
      activeModel?: string | null;
      activeThinkingLevel?: string | null;
    }>;
    captureLatest: () => Promise<GeminiCaptureResult>;
    onStatus: (cb: (status: BridgeStatus) => void) => () => void;
    onMcpActivity: (cb: (event: McpActivityEvent) => void) => () => void;
  };
  companion: {
    getStatus: () => Promise<DesktopCompanionStatus>;
    launchAndSnap: () => Promise<{ ok: boolean; message: string }>;
    setClipboardWatch: (enabled: boolean) => Promise<void>;
    onClipboardCapture: (cb: (markdown: string) => void) => () => void;
  };
  geminiCli: {
    getStatus: () => Promise<GeminiCliStatus>;
    runPrompt: (args: {
      prompt: string;
      model: string;
      workspaceRoot?: string | null;
    }) => Promise<{ ok: boolean; text: string; error?: string }>;
    cancel: () => Promise<void>;
    onDelta: (cb: (chunk: { stream: 'stdout' | 'stderr' | 'done'; text: string }) => void) => () => void;
  };
  auth: {
    getState: () => Promise<UnifiedAuthState>;
    updateRouting: (partial: Partial<AccountRoutingConfig>) => Promise<UnifiedAuthState>;
    signInGeminiWeb: (accountId?: string) => Promise<UnifiedAuthResult>;
    signInUnified: () => Promise<{
      ok: boolean;
      canceled?: boolean;
      email: string | null;
      message: string;
    }>;
    switchUnifiedAccount: (args?: {
      projectPath?: string | null;
      recentTurns?: BriefTurnSummary[];
    }) => Promise<{
      ok: boolean;
      canceled?: boolean;
      previousEmail: string | null;
      email: string | null;
      message: string;
    }>;
    connectBoth: (accountId: string) => Promise<UnifiedAuthResult>;
    connectGeminiOnly: (accountId: string) => Promise<UnifiedAuthResult>;
    connectAgyOnly: (accountId: string) => Promise<UnifiedAuthResult>;
    markActiveAgyAccount: (accountId: string | null) => Promise<UnifiedAuthState>;
    onStateChanged: (cb: (state: UnifiedAuthState) => void) => () => void;
  };
  brief: {
    get: (projectPath: string) => Promise<ProjectBriefData | null>;
    refresh: (projectPath: string) => Promise<ProjectBriefData | null>;
    saveBrief: (projectPath: string, markdown: string) => Promise<ProjectBriefData | null>;
    saveRules: (projectPath: string, markdown: string) => Promise<ProjectBriefData | null>;
    setSyncToFolder: (projectPath: string, enabled: boolean) => Promise<ProjectBriefData | null>;
    recordTurn: (projectPath: string, summary: BriefTurnSummary) => Promise<ProjectBriefData | null>;
    clearHandoffPending: (projectPath: string) => Promise<void>;
  };
  history: {
    list: (opts?: { workspaceRoot?: string | null; query?: string }) => Promise<ChatSessionSummary[]>;
    get: (sessionId: string) => Promise<ChatSessionRecord | null>;
    save: (session: ChatSessionRecord) => Promise<ChatSessionSummary>;
    rename: (sessionId: string, title: string) => Promise<ChatSessionSummary | null>;
    delete: (sessionId: string) => Promise<{ ok: boolean }>;
  };
  terminal: {
    run: (args: { command: string; workspaceRoot: string }) => Promise<{ runId: string }>;
    cancel: () => Promise<void>;
    onEvent: (cb: (event: TerminalEvent) => void) => () => void;
  };
}
