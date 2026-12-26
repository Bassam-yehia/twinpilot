import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import type {
  AgyEffort,
  AgyHealthStatus,
  AgyLiveUsage,
  AgyMode,
  AgyModelInfo,
  AgyStreamEvent,
  AgyUsageQuotaItem,
} from '../../shared/types';
import { AgyStreamParser } from './agyStreamParser';

const execFileAsync = promisify(execFile);

export const FALLBACK_AGY_MODELS: AgyModelInfo[] = [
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
];

const LEGACY_MODEL_MAP: Record<string, string> = {
  'Gemini 4 Hydrogen': 'gemini-4-hydrogen-medium',
  'Gemini 4 Carbon': 'gemini-4-carbon-medium',
  'Gemini 4 Neon': 'gemini-4-neon-high',
  Orchestrator: 'gemini-pro-orchestrator',
};

export function normalizeAgyModelId(model?: string | null): string {
  const trimmed = String(model ?? '').trim();
  if (!trimmed) return 'gemini-4-hydrogen-medium';
  if (trimmed.toLowerCase() === 'auto') return 'gemini-helium-medium';
  return LEGACY_MODEL_MAP[trimmed] ?? trimmed;
}

export function normalizeExtraDirs(
  extraDirs?: string[],
  workspaceRoot?: string | null,
): string[] {
  if (!Array.isArray(extraDirs) || extraDirs.length === 0) return [];
  const wsKey = workspaceRoot ? path.resolve(workspaceRoot).toLowerCase() : '';
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of extraDirs) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    const key = resolved.toLowerCase();
    if (wsKey && key === wsKey) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
    if (out.length >= 6) break;
  }
  out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return out;
}

export function buildAgyRunArgs(args: {
  prompt: string;
  workspaceRoot: string;
  model: string;
  effort: AgyEffort;
  mode: AgyMode;
  skipPermissions?: boolean;
  conversationId?: string | null;
  extraDirs?: string[];
}): string[] {
  // On Windows 10, --mode auto prints a sandbox-unavailable warning and falls back anyway;
  // --mode accept-edits + --dangerously-skip-permissions cleanly grants full autopilot.
  const effectiveMode: AgyMode = args.skipPermissions ? 'accept-edits' : args.mode;
  const cliArgs: string[] = [
    '--output-format',
    'stream-json',
    '--mode',
    effectiveMode,
  ];

  // Live agy.exe 1.6+ ignores --mode plan when --disable-slash-commands is also passed.
  if (effectiveMode !== 'plan') {
    cliArgs.push('--disable-slash-commands');
  }

  if (args.skipPermissions) {
    cliArgs.push('--dangerously-skip-permissions');
  }

  const resolvedModel = normalizeAgyModelId(args.model);
  if (resolvedModel) {
    cliArgs.push('--model', resolvedModel);
  }
  if (args.effort) {
    cliArgs.push('--effort', args.effort);
  }
  if (args.conversationId) {
    cliArgs.push('--conversation', args.conversationId);
  }
  for (const dir of normalizeExtraDirs(args.extraDirs, args.workspaceRoot)) {
    cliArgs.push('--add-dir', dir);
  }
  // --print consumes the immediately following argument as the prompt text.
  cliArgs.push('--print', args.prompt);
  return cliArgs;
}

export function buildAgyPlannerStreamArgs(args: {
  model: string;
  effort: AgyEffort;
  conversationId?: string | null;
  extraDirs?: string[];
  workspaceRoot?: string;
}): string[] {
  const cliArgs: string[] = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--mode',
    'plan',
  ];
  const resolvedModel = normalizeAgyModelId(args.model);
  if (resolvedModel) {
    cliArgs.push('--model', resolvedModel);
  }
  if (args.effort) {
    cliArgs.push('--effort', args.effort);
  }
  if (args.conversationId && args.conversationId.trim()) {
    cliArgs.push('--conversation', args.conversationId.trim());
  }
  for (const dir of normalizeExtraDirs(args.extraDirs, args.workspaceRoot)) {
    cliArgs.push('--add-dir', dir);
  }
  return cliArgs;
}

export function buildAgyBuilderStreamArgs(args: {
  model: string;
  effort: AgyEffort;
  mode: AgyMode;
  skipPermissions?: boolean;
  conversationId?: string | null;
  extraDirs?: string[];
  workspaceRoot?: string;
}): string[] {
  const effectiveMode: AgyMode = args.skipPermissions ? 'accept-edits' : args.mode;
  const cliArgs: string[] = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--mode',
    effectiveMode,
  ];
  // Live agy.exe 1.6+ ignores --mode plan when --disable-slash-commands is also passed.
  if (effectiveMode !== 'plan') {
    cliArgs.push('--disable-slash-commands');
  }
  if (args.skipPermissions) {
    cliArgs.push('--dangerously-skip-permissions');
  }
  const resolvedModel = normalizeAgyModelId(args.model);
  if (resolvedModel) {
    cliArgs.push('--model', resolvedModel);
  }
  if (args.effort) {
    cliArgs.push('--effort', args.effort);
  }
  if (args.conversationId && args.conversationId.trim()) {
    cliArgs.push('--conversation', args.conversationId.trim());
  }
  for (const dir of normalizeExtraDirs(args.extraDirs, args.workspaceRoot)) {
    cliArgs.push('--add-dir', dir);
  }
  return cliArgs;
}

export function parseAgyLoginStatus(raw: string): { signedIn: boolean; email: string | null } {
  const cleaned = stripAnsi(String(raw ?? '')).trim();
  if (!cleaned) return { signedIn: false, email: null };
  const lower = cleaned.toLowerCase();
  if (
    lower.includes('not signed in') ||
    lower.includes('signed out') ||
    lower.includes('please sign in') ||
    lower.includes('not authenticated')
  ) {
    return { signedIn: false, email: null };
  }
  const signedInMatch = cleaned.match(
    /signed\s+in\s+as\s+([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i,
  );
  if (signedInMatch?.[1]) {
    return { signedIn: true, email: signedInMatch[1].toLowerCase() };
  }
  const emailMatch = cleaned.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (emailMatch?.[0] && /signed\s+in|authenticated/i.test(cleaned)) {
    return { signedIn: true, email: emailMatch[0].toLowerCase() };
  }
  return { signedIn: /signed\s+in/i.test(cleaned), email: null };
}

export function parseAgyUsageOutput(raw: string): AgyUsageQuotaItem[] {
  const cleaned = stripAnsi(String(raw ?? '')).trim();
  if (!cleaned) return [];
  const items: AgyUsageQuotaItem[] = [];
  for (const line of cleaned.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t').map((p) => p.trim());
    if (parts.length < 3) continue;
    const [group, windowLabel, statusText, resetsAtRaw] = parts;
    if (!group || !windowLabel || !statusText) continue;
    const pctMatch = statusText.match(/(\d+(?:\.\d+)?)\s*%/);
    const remainingPct = pctMatch
      ? Math.max(0, Math.min(100, Math.round(Number(pctMatch[1]))))
      : null;
    items.push({
      group,
      windowLabel,
      remainingPct,
      statusText,
      resetsAt: resetsAtRaw && resetsAtRaw.length > 0 ? resetsAtRaw : null,
    });
  }
  return items;
}

interface PlannerTurnState {
  start: number;
  model: string;
  textBuf: string;
  finalResultText: string;
  errors: string[];
  settled: boolean;
  conversationId: string | null;
  onEvent?: (event: AgyStreamEvent) => void;
  resolve: (result: {
    ok: boolean;
    markdown: string;
    model: string;
    conversationId: string | null;
    error?: string;
    durationMs: number;
  }) => void;
}

interface PlannerWorkerState {
  proc: ChildProcess;
  key: string;
  initialized: boolean;
  conversationId: string | null;
  turnCount: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  parser: AgyStreamParser;
  stderrParser: AgyStreamParser;
  activeTurn: PlannerTurnState | null;
}

interface BuilderTurnState {
  runId: string;
  start: number;
  emittedText: boolean;
  emittedError: boolean;
  emittedDone: boolean;
  finalResultText: string;
  stderrErrors: string[];
  conversationId: string | null;
  onEvent: (event: AgyStreamEvent & { runId: string }) => void;
}

interface BuilderWorkerState {
  proc: ChildProcess;
  key: string;
  initialized: boolean;
  conversationId: string | null;
  turnCount: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  parser: AgyStreamParser;
  stderrParser: AgyStreamParser;
  activeTurn: BuilderTurnState | null;
}

export class AgyService {
  private activeProcess: ChildProcess | null = null;
  private activeRunId: string | null = null;
  private plannerWorker: PlannerWorkerState | null = null;
  private builderWorker: BuilderWorkerState | null = null;
  private healthInFlight: Promise<AgyHealthStatus> | null = null;
  private cachedHealth: { at: number; value: AgyHealthStatus } | null = null;
  private cachedUsage: { at: number; value: AgyLiveUsage } | null = null;
  private usageInFlight: Promise<AgyLiveUsage> | null = null;
  private lastLiveModels: AgyModelInfo[] | null = null;
  private static readonly HEALTH_CACHE_MS = 30 * 60_000;
  private static readonly USAGE_CACHE_MS = 60_000;
  private static readonly PLANNER_IDLE_TTL_MS = 10 * 60_000;
  private static readonly BUILDER_IDLE_TTL_MS = 10 * 60_000;

  invalidateCaches(): void {
    this.cachedHealth = null;
    this.cachedUsage = null;
    this.disposeWarmWorkers();
  }

  async checkLoginStatus(): Promise<{ signedIn: boolean; email: string | null }> {
    const agyPath = this.findAgyExecutable();
    if (!agyPath) return { signedIn: false, email: null };
    try {
      const { stdout, stderr } = await execFileAsync(agyPath, ['login', '--status'], {
        timeout: 8000,
        windowsHide: true,
        env: { ...process.env },
      });
      const parsed = parseAgyLoginStatus(`${stdout}\n${stderr}`);
      if (parsed.signedIn) {
        return {
          signedIn: true,
          email: parsed.email ?? detectSignedInAgyEmail(),
        };
      }
      return parsed;
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      // agy login --status exits with code 1 when explicitly signed out
      if (code === 1) {
        return { signedIn: false, email: null };
      }
      const msg = extractExecError(err);
      const parsed = parseAgyLoginStatus(msg);
      if (parsed.signedIn) return parsed;
      const lower = msg.toLowerCase();
      if (lower.includes('not signed in') || lower.includes('signed out')) {
        return { signedIn: false, email: null };
      }
      const fallbackEmail = detectSignedInAgyEmail();
      return { signedIn: Boolean(fallbackEmail), email: fallbackEmail };
    }
  }

  async getLiveUsage(forceRefresh = false): Promise<AgyLiveUsage> {
    if (
      !forceRefresh &&
      this.cachedUsage &&
      Date.now() - this.cachedUsage.at < AgyService.USAGE_CACHE_MS
    ) {
      return this.cachedUsage.value;
    }
    if (!forceRefresh && this.usageInFlight) {
      return this.usageInFlight;
    }

    const promise = this.fetchLiveUsage().finally(() => {
      if (this.usageInFlight === promise) {
        this.usageInFlight = null;
      }
    });
    this.usageInFlight = promise;
    const result = await promise;
    if (result.ok) {
      this.cachedUsage = { at: Date.now(), value: result };
    }
    return result;
  }

  private async fetchLiveUsage(): Promise<AgyLiveUsage> {
    const agyPath = this.findAgyExecutable();
    const fetchedAt = Date.now();
    if (!agyPath) {
      return {
        ok: false,
        fetchedAt,
        email: null,
        items: [],
        error: 'Antigravity CLI is not installed on this computer.',
      };
    }

    try {
      const [status, usageOut] = await Promise.all([
        this.checkLoginStatus().catch(() => ({ signedIn: false, email: null })),
        execFileAsync(agyPath, ['usage'], {
          timeout: 20000,
          windowsHide: true,
          env: { ...process.env },
        }),
      ]);
      const items = parseAgyUsageOutput(`${usageOut.stdout}\n${usageOut.stderr}`);
      return {
        ok: true,
        fetchedAt,
        email: status.email ?? detectSignedInAgyEmail(),
        items,
      };
    } catch (err) {
      const msg = stripAnsi(extractExecError(err));
      return {
        ok: false,
        fetchedAt,
        email: this.cachedHealth?.value.detectedAccount ?? null,
        items: [],
        error: isAuthRequiredMessage(msg.toLowerCase())
          ? 'Sign in with Google to view live quota.'
          : msg || 'Could not load live quota.',
      };
    }
  }

  getSettingsPath(): string {
    return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
  }

  findAgyExecutable(): string | null {
    const candidates = [
      path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) return c;
    }
    return null;
  }

  private readSettingsJson(): Record<string, unknown> | null {
    const p = this.getSettingsPath();
    if (!fs.existsSync(p)) return null;
    try {
      const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  fixSettingsProvider(): AgyHealthStatus {
    const settingsPath = this.getSettingsPath();
    const bakPath = `${settingsPath}.bak`;
    if (fs.existsSync(settingsPath)) {
      if (!fs.existsSync(bakPath)) {
        fs.copyFileSync(settingsPath, bakPath);
      }
      const parsed = this.readSettingsJson() ?? {};
      delete parsed.modelProvider;
      fs.writeFileSync(settingsPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
    }
    return {
      status: 'needs_login',
      agyPath: this.findAgyExecutable(),
      settingsPath,
      message: 'Removed modelProvider from settings.json (backup saved). Refreshing health...',
      models: FALLBACK_AGY_MODELS,
      liveDetected: false,
    };
  }

  async getHealthAndModels(forceRefresh = false): Promise<AgyHealthStatus> {
    if (
      !forceRefresh &&
      this.cachedHealth &&
      this.cachedHealth.value.status === 'ready' &&
      Date.now() - this.cachedHealth.at < AgyService.HEALTH_CACHE_MS
    ) {
      return this.cachedHealth.value;
    }
    if (!forceRefresh) {
      const settingsPath = this.getSettingsPath();
      const agyPath = this.findAgyExecutable();
      if (!agyPath) {
        return {
          status: 'missing_cli',
          agyPath: null,
          settingsPath,
          message: 'Antigravity is not installed on this computer yet.',
          models: this.lastLiveModels ?? FALLBACK_AGY_MODELS,
          liveDetected: false,
        };
      }
      const settings = this.readSettingsJson();
      if (settings && settings.modelProvider === 'gemini' && !process.env.GEMINI_API_KEY) {
        return {
          status: 'api_key_mode',
          agyPath,
          settingsPath,
          message:
            'settings.json sets modelProvider to "gemini" without GEMINI_API_KEY. Click "Use Antigravity Account" to switch back.',
          models: this.lastLiveModels ?? FALLBACK_AGY_MODELS,
          liveDetected: false,
        };
      }
      const status = await this.checkLoginStatus();
      if (status.signedIn) {
        const models = this.lastLiveModels ?? FALLBACK_AGY_MODELS;
        const instant: AgyHealthStatus = {
          status: 'ready',
          agyPath,
          settingsPath,
          message: `Connected (${models.length} models ready).`,
          models,
          liveDetected: Boolean(this.lastLiveModels),
          detectedAccount: status.email,
        };
        this.cachedHealth = { at: Date.now(), value: instant };
        return instant;
      }
      return {
        status: 'needs_login',
        agyPath,
        settingsPath,
        message: 'Sign in with Google to connect Gemini and Antigravity.',
        models: this.lastLiveModels ?? FALLBACK_AGY_MODELS,
        liveDetected: false,
        detectedAccount: null,
      };
    }
    if (!forceRefresh && this.healthInFlight) {
      return this.healthInFlight;
    }
    const promise = this.fetchHealthAndModels().finally(() => {
      if (this.healthInFlight === promise) {
        this.healthInFlight = null;
      }
    });
    this.healthInFlight = promise;
    const result = await promise;
    if (result.status === 'ready' && result.liveDetected) {
      this.lastLiveModels = result.models;
      this.cachedHealth = { at: Date.now(), value: result };
    }
    return result;
  }

  private async fetchHealthAndModels(): Promise<AgyHealthStatus> {
    const settingsPath = this.getSettingsPath();
    const agyPath = this.findAgyExecutable();
    if (!agyPath) {
      return {
        status: 'missing_cli',
        agyPath: null,
        settingsPath,
        message: 'Antigravity is not installed on this computer yet.',
        models: FALLBACK_AGY_MODELS,
        liveDetected: false,
      };
    }

    const settings = this.readSettingsJson();
    if (settings && settings.modelProvider === 'gemini' && !process.env.GEMINI_API_KEY) {
      return {
        status: 'api_key_mode',
        agyPath,
        settingsPath,
        message:
          'settings.json sets modelProvider to "gemini" without GEMINI_API_KEY. Click "Use Antigravity Account" to switch back.',
        models: FALLBACK_AGY_MODELS,
        liveDetected: false,
      };
    }

    try {
      const loginStatus = await this.checkLoginStatus();
      if (!loginStatus.signedIn) {
        this.cachedHealth = null;
        return {
          status: 'needs_login',
          agyPath,
          settingsPath,
          message: 'Sign in with Google to connect Gemini and Antigravity.',
          models: FALLBACK_AGY_MODELS,
          liveDetected: false,
          detectedAccount: null,
        };
      }

      const { stdout, stderr } = await execFileAsync(agyPath, ['models'], {
        timeout: 25000,
        windowsHide: true,
        env: { ...process.env },
      });
      const combined = stripAnsi(`${stdout}\n${stderr}`).trim();
      const lower = combined.toLowerCase();

      if (isAuthRequiredMessage(lower)) {
        return {
          status: 'needs_login',
          agyPath,
          settingsPath,
          message: 'Sign in with Google to connect Gemini and Antigravity.',
          models: FALLBACK_AGY_MODELS,
          liveDetected: false,
          detectedAccount: null,
        };
      }

      if (lower.includes('modelprovider is set to "gemini"')) {
        return {
          status: 'api_key_mode',
          agyPath,
          settingsPath,
          message: combined,
          models: FALLBACK_AGY_MODELS,
          liveDetected: false,
        };
      }

      const detectedAccount = loginStatus.email ?? detectSignedInAgyEmail();
      const parsedModels = parseModelsOutput(stripAnsi(stdout || combined));
      if (parsedModels.length > 0) {
        return {
          status: 'ready',
          agyPath,
          settingsPath,
          message: `Connected (${parsedModels.length} live model(s) detected).`,
          models: parsedModels,
          liveDetected: true,
          detectedAccount,
        };
      }

      return {
        status: 'ready',
        agyPath,
        settingsPath,
        message: combined || 'Antigravity CLI responded cleanly.',
        models: FALLBACK_AGY_MODELS,
        liveDetected: false,
        detectedAccount,
      };
    } catch (err) {
      const msg = stripAnsi(extractExecError(err));
      const lower = msg.toLowerCase();
      if (isAuthRequiredMessage(lower)) {
        return {
          status: 'needs_login',
          agyPath,
          settingsPath,
          message: 'Sign in with Google to connect Antigravity.',
          models: FALLBACK_AGY_MODELS,
          liveDetected: false,
        };
      }
      if (lower.includes('modelprovider is set to "gemini"')) {
        return {
          status: 'api_key_mode',
          agyPath,
          settingsPath,
          message: msg,
          models: FALLBACK_AGY_MODELS,
          liveDetected: false,
        };
      }
      const code = (err as { code?: unknown } | null)?.code;
      const isCrash =
        code === 3221225477 ||
        code === -1073741819 ||
        code === '3221225477';
      return {
        status: 'error',
        agyPath,
        settingsPath,
        message: isCrash
          ? 'Antigravity encountered a startup issue and needs to be repaired or restarted.'
          : msg || 'Could not load Antigravity models.',
        models: FALLBACK_AGY_MODELS,
        liveDetected: false,
      };
    }
  }

  launchLogin(): { ok: boolean; message: string } {
    return {
      ok: false,
      message: 'Use in-app Google sign-in from Account Settings.',
    };
  }

  private buildBuilderKey(args: {
    workspaceRoot: string;
    model: string;
    effort: AgyEffort;
    mode: AgyMode;
    skipPermissions?: boolean;
    extraDirs?: string[];
  }): string {
    const effectiveMode: AgyMode = args.skipPermissions ? 'accept-edits' : args.mode;
    const dirsKey = normalizeExtraDirs(args.extraDirs, args.workspaceRoot).join('|').toLowerCase();
    return `${(args.workspaceRoot || '').trim().toLowerCase()}::${normalizeAgyModelId(args.model)}::${args.effort}::${effectiveMode}::${args.skipPermissions ? 'skip' : 'ask'}::${dirsKey}`;
  }

  private resetBuilderIdleTimer(worker: BuilderWorkerState): void {
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    worker.idleTimer = setTimeout(() => {
      if (this.builderWorker === worker && !worker.activeTurn) {
        this.disposeBuilderWorker();
      }
    }, AgyService.BUILDER_IDLE_TTL_MS);
  }

  private finalizeBuilderTurn(
    worker: BuilderWorkerState,
    opts: { ok: boolean; exitCode: number | null; text?: string; error?: string },
  ): void {
    const turn = worker.activeTurn;
    if (!turn || turn.emittedDone) return;
    turn.emittedDone = true;
    worker.activeTurn = null;
    if (this.activeRunId === turn.runId) {
      this.activeRunId = null;
    }

    const convId = turn.conversationId ?? worker.conversationId ?? undefined;

    if (!opts.ok && !turn.emittedError) {
      const errMsg =
        opts.error ||
        turn.stderrErrors[turn.stderrErrors.length - 1] ||
        `Antigravity exited with code ${opts.exitCode ?? 'unknown'}.`;
      turn.emittedError = true;
      turn.onEvent({
        id: `err_close_${turn.runId}`,
        runId: turn.runId,
        timestamp: Date.now(),
        kind: 'error',
        conversationId: convId,
        text: errMsg,
      });
    }

    const doneText = opts.ok
      ? !turn.emittedText && (opts.text || turn.finalResultText)
        ? (opts.text || turn.finalResultText)
        : 'Finished'
      : opts.error ||
        turn.stderrErrors[turn.stderrErrors.length - 1] ||
        `Exited with code ${opts.exitCode ?? 'unknown'}`;

    turn.onEvent({
      id: `done_${turn.runId}`,
      runId: turn.runId,
      timestamp: Date.now(),
      kind: 'done',
      conversationId: convId,
      exitCode: opts.exitCode ?? (opts.ok ? 0 : 1),
      text: doneText,
    });

    if (this.builderWorker === worker) {
      this.resetBuilderIdleTimer(worker);
    }
  }

  private spawnBuilderWorker(args: {
    agyPath: string;
    workspaceRoot: string;
    model: string;
    effort: AgyEffort;
    mode: AgyMode;
    skipPermissions?: boolean;
    conversationId?: string | null;
    extraDirs?: string[];
    key: string;
  }): BuilderWorkerState {
    const cliArgs = buildAgyBuilderStreamArgs({
      model: args.model,
      effort: args.effort,
      mode: args.mode,
      skipPermissions: args.skipPermissions,
      conversationId: args.conversationId,
      extraDirs: args.extraDirs,
      workspaceRoot: args.workspaceRoot,
    });

    const proc = spawn(args.agyPath, cliArgs, {
      cwd:
        args.workspaceRoot && fs.existsSync(args.workspaceRoot)
          ? args.workspaceRoot
          : process.cwd(),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    const worker: BuilderWorkerState = {
      proc,
      key: args.key,
      initialized: false,
      conversationId: args.conversationId?.trim() || null,
      turnCount: 0,
      idleTimer: null,
      parser: new AgyStreamParser(),
      stderrParser: new AgyStreamParser(),
      activeTurn: null,
    };

    const isBenignStderr = (raw: string): boolean => {
      const t = raw.trim();
      if (!t) return true;
      if (/^warning:/i.test(t)) return true;
      if (/^[IWD]\d{4}\s/.test(t)) return true;
      return false;
    };

    const isRealStderrError = (raw: string): boolean => {
      const lower = raw.toLowerCase();
      return (
        /\berror[:\s]/i.test(raw) ||
        lower.includes('please sign in') ||
        lower.includes('resource_exhausted') ||
        lower.includes('quota') ||
        lower.includes('429') ||
        lower.includes('failed')
      );
    };

    const handleStdout = (evt: AgyStreamEvent) => {
      if (evt.conversationId) {
        worker.conversationId = evt.conversationId;
        if (worker.activeTurn) {
          worker.activeTurn.conversationId = evt.conversationId;
        }
      }
      if (evt.kind === 'meta' && evt.text?.startsWith('Connected to')) {
        worker.initialized = true;
      }

      const turn = worker.activeTurn;
      if (!turn || turn.emittedDone) return;

      if (evt.kind === 'done') {
        if (evt.text && evt.text.trim()) {
          turn.finalResultText = evt.text;
        }
        if (evt.isFinalResult) {
          this.finalizeBuilderTurn(worker, {
            ok: true,
            exitCode: 0,
            text: turn.finalResultText,
          });
        }
        return;
      }

      if (evt.kind === 'text' && evt.text) {
        turn.emittedText = true;
      }
      if (evt.kind === 'error') {
        if (evt.isFinalResult || evt.stepIndex === undefined) {
          turn.emittedError = true;
          if (evt.text) turn.stderrErrors.push(evt.text);
        }
      }

      turn.onEvent({ ...evt, runId: turn.runId });

      if (evt.isFinalResult && evt.kind === 'error') {
        this.finalizeBuilderTurn(worker, {
          ok: false,
          exitCode: 1,
          error: evt.text || 'Antigravity could not complete the request.',
        });
      }
    };

    const handleStderr = (evt: AgyStreamEvent) => {
      const txt = (evt.text ?? '').trim();
      if (!txt || isBenignStderr(txt)) return;
      const turn = worker.activeTurn;
      if (!turn || turn.emittedDone) return;
      if (evt.kind === 'error' || isRealStderrError(txt)) {
        turn.stderrErrors.push(txt);
        turn.emittedError = true;
        turn.onEvent({ ...evt, runId: turn.runId, kind: 'error', text: txt });
        return;
      }
      turn.onEvent({ ...evt, runId: turn.runId, kind: 'meta', text: txt });
    };

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      for (const evt of worker.parser.push(chunk)) {
        handleStdout(evt);
      }
    });

    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      for (const evt of worker.stderrParser.push(chunk)) {
        handleStderr(evt);
      }
    });

    proc.on('error', (err) => {
      if (this.builderWorker === worker) {
        this.builderWorker = null;
      }
      if (worker.idleTimer) {
        clearTimeout(worker.idleTimer);
        worker.idleTimer = null;
      }
      if (worker.activeTurn && !worker.activeTurn.emittedDone) {
        this.finalizeBuilderTurn(worker, {
          ok: false,
          exitCode: 1,
          error: err.message,
        });
      }
    });

    proc.on('close', (code) => {
      for (const evt of worker.parser.flush()) {
        handleStdout(evt);
      }
      for (const evt of worker.stderrParser.flush()) {
        handleStderr(evt);
      }
      if (worker.idleTimer) {
        clearTimeout(worker.idleTimer);
        worker.idleTimer = null;
      }
      const wasActive = this.builderWorker === worker;
      if (wasActive) {
        this.builderWorker = null;
      }
      if (worker.activeTurn && !worker.activeTurn.emittedDone) {
        this.finalizeBuilderTurn(worker, {
          ok: code === 0,
          exitCode: code,
          error:
            !wasActive
              ? 'Stopped.'
              : worker.activeTurn.stderrErrors[worker.activeTurn.stderrErrors.length - 1] ||
                (code === 0 ? undefined : `Antigravity exited with code ${code ?? 'unknown'}.`),
        });
      }
    });

    this.builderWorker = worker;
    this.resetBuilderIdleTimer(worker);
    return worker;
  }

  prewarmBuilder(args: {
    workspaceRoot: string;
    model: string;
    effort: AgyEffort;
    mode: AgyMode;
    skipPermissions?: boolean;
    conversationId?: string | null;
  }): { ok: boolean } {
    if (process.env.TWINPILOT_NO_PREWARM === '1') {
      return { ok: true };
    }
    const agyPath = this.findAgyExecutable();
    if (!agyPath) return { ok: false };

    const key = this.buildBuilderKey(args);
    const wantConv = args.conversationId?.trim() || null;
    if (
      this.builderWorker &&
      this.builderWorker.key === key &&
      this.builderWorker.proc.stdin?.writable &&
      this.builderWorker.proc.exitCode === null &&
      ((wantConv && this.builderWorker.conversationId === wantConv) ||
        (!wantConv && this.builderWorker.turnCount === 0))
    ) {
      if (!this.builderWorker.activeTurn) {
        this.resetBuilderIdleTimer(this.builderWorker);
      }
      return { ok: true };
    }

    if (this.builderWorker?.activeTurn) {
      return { ok: true };
    }

    this.disposeBuilderWorker();
    try {
      this.spawnBuilderWorker({
        agyPath,
        workspaceRoot: args.workspaceRoot,
        model: args.model,
        effort: args.effort,
        mode: args.mode,
        skipPermissions: args.skipPermissions,
        conversationId: wantConv,
        key,
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  disposeBuilderWorker(): void {
    const worker = this.builderWorker;
    if (!worker) return;
    this.builderWorker = null;
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    if (worker.activeTurn && !worker.activeTurn.emittedDone) {
      this.finalizeBuilderTurn(worker, {
        ok: false,
        exitCode: 1,
        error: 'Stopped.',
      });
    }
    try {
      worker.proc.stdin?.end();
    } catch {
      // ignore
    }
    this.killChildProcessTree(worker.proc);
  }

  runPrompt(
    args: {
      prompt: string;
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      mode: AgyMode;
      skipPermissions?: boolean;
      conversationId?: string | null;
      extraDirs?: string[];
    },
    onEvent: (event: AgyStreamEvent & { runId: string }) => void,
  ): { runId: string; ok: boolean; message?: string } {
    const agyPath = this.findAgyExecutable();
    if (!agyPath) {
      return { runId: '', ok: false, message: 'Antigravity is not available on this computer.' };
    }

    if (this.activeProcess) {
      this.cancel();
    }
    if (this.builderWorker?.activeTurn) {
      this.disposeBuilderWorker();
    }

    const runId = `agy_${randomUUID().slice(0, 8)}`;
    this.activeRunId = runId;

    const key = this.buildBuilderKey(args);
    const wantConv = args.conversationId?.trim() || null;
    const isFreshNull = args.conversationId === null;
    const canReuse =
      Boolean(this.builderWorker) &&
      this.builderWorker!.key === key &&
      Boolean(this.builderWorker!.proc.stdin?.writable) &&
      this.builderWorker!.proc.exitCode === null &&
      (wantConv
        ? this.builderWorker!.conversationId === wantConv
        : isFreshNull
          ? this.builderWorker!.turnCount === 0
          : true);

    if (!canReuse && this.builderWorker) {
      this.disposeBuilderWorker();
    }

    let worker: BuilderWorkerState;
    try {
      worker = canReuse
        ? this.builderWorker!
        : this.spawnBuilderWorker({
            agyPath,
            workspaceRoot: args.workspaceRoot,
            model: args.model,
            effort: args.effort,
            mode: args.mode,
            skipPermissions: args.skipPermissions,
            conversationId: wantConv,
            extraDirs: args.extraDirs,
            key,
          });
    } catch (err) {
      this.activeRunId = null;
      return {
        runId,
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }

    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }

    worker.turnCount += 1;
    worker.activeTurn = {
      runId,
      start: Date.now(),
      emittedText: false,
      emittedError: false,
      emittedDone: false,
      finalResultText: '',
      stderrErrors: [],
      conversationId: worker.conversationId,
      onEvent,
    };

    onEvent({
      id: `start_${runId}`,
      runId,
      timestamp: Date.now(),
      kind: 'meta',
      conversationId: worker.conversationId ?? undefined,
      text:
        canReuse && worker.initialized
          ? 'Connected — applying changes...'
          : 'Starting Antigravity worker...',
    });

    const payload =
      JSON.stringify({
        event: 'user',
        message: { role: 'user', content: args.prompt },
      }) + '\n';

    try {
      worker.proc.stdin?.write(payload);
      return { runId, ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.finalizeBuilderTurn(worker, { ok: false, exitCode: 1, error: msg });
      this.disposeBuilderWorker();
      return { runId, ok: false, message: msg };
    }
  }

  private buildPlannerKey(
    workspaceRoot: string,
    model: string,
    effort: AgyEffort,
    extraDirs?: string[],
  ): string {
    const dirsKey = normalizeExtraDirs(extraDirs, workspaceRoot).join('|').toLowerCase();
    return `${(workspaceRoot || '').trim().toLowerCase()}::${normalizeAgyModelId(model)}::${effort}::${dirsKey}`;
  }

  private resetPlannerIdleTimer(worker: PlannerWorkerState): void {
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    worker.idleTimer = setTimeout(() => {
      if (this.plannerWorker === worker && !worker.activeTurn) {
        this.disposeWarmWorkers();
      }
    }, AgyService.PLANNER_IDLE_TTL_MS);
  }

  private finalizePlannerTurn(
    worker: PlannerWorkerState,
    result: {
      ok: boolean;
      markdown: string;
      model: string;
      conversationId: string | null;
      error?: string;
      durationMs: number;
    },
  ): void {
    const turn = worker.activeTurn;
    if (!turn || turn.settled) return;
    turn.settled = true;
    worker.activeTurn = null;
    turn.resolve(result);
    if (this.plannerWorker === worker) {
      this.resetPlannerIdleTimer(worker);
    }
  }

  private killChildProcessTree(proc: ChildProcess | null): void {
    if (!proc || !proc.pid) return;
    const pid = proc.pid;
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  }

  private spawnPlannerWorker(args: {
    agyPath: string;
    workspaceRoot: string;
    model: string;
    effort: AgyEffort;
    conversationId?: string | null;
    extraDirs?: string[];
    key: string;
  }): PlannerWorkerState {
    const cliArgs = buildAgyPlannerStreamArgs({
      model: args.model,
      effort: args.effort,
      conversationId: args.conversationId,
      extraDirs: args.extraDirs,
      workspaceRoot: args.workspaceRoot,
    });
    const proc = spawn(args.agyPath, cliArgs, {
      cwd:
        args.workspaceRoot && fs.existsSync(args.workspaceRoot)
          ? args.workspaceRoot
          : process.cwd(),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    const worker: PlannerWorkerState = {
      proc,
      key: args.key,
      initialized: false,
      conversationId: args.conversationId?.trim() || null,
      turnCount: 0,
      idleTimer: null,
      parser: new AgyStreamParser(),
      stderrParser: new AgyStreamParser(),
      activeTurn: null,
    };

    const handleParsed = (evt: AgyStreamEvent, isStderr: boolean) => {
      if (evt.conversationId) {
        worker.conversationId = evt.conversationId;
        if (worker.activeTurn) {
          worker.activeTurn.conversationId = evt.conversationId;
        }
      }
      if (evt.kind === 'meta' && evt.text?.startsWith('Connected to')) {
        worker.initialized = true;
        worker.activeTurn?.onEvent?.({
          ...evt,
          text: 'Thinking...',
        });
        return;
      }

      const turn = worker.activeTurn;
      if (!turn || turn.settled) return;

      if (evt.kind === 'text' && !isStderr && evt.text) {
        turn.textBuf += evt.text;
      }
      if (evt.kind === 'done' && evt.text && evt.text.trim()) {
        turn.finalResultText = evt.text;
      }
      if (evt.kind === 'error' && evt.text) {
        turn.errors.push(evt.text.trim());
      }

      turn.onEvent?.(evt);

      if (evt.isFinalResult && !isStderr) {
        const markdown = turn.textBuf.trim() || turn.finalResultText.trim();
        const convId = turn.conversationId ?? worker.conversationId;
        if (evt.kind === 'done' && markdown) {
          this.finalizePlannerTurn(worker, {
            ok: true,
            markdown,
            model: turn.model,
            conversationId: convId,
            durationMs: Date.now() - turn.start,
          });
        } else {
          this.finalizePlannerTurn(worker, {
            ok: false,
            markdown,
            model: turn.model,
            conversationId: convId,
            error:
              turn.errors[turn.errors.length - 1] ||
              (evt.kind === 'done'
                ? 'Planner returned an empty response.'
                : 'Planner could not complete the request.'),
            durationMs: Date.now() - turn.start,
          });
        }
      }
    };

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      for (const evt of worker.parser.push(chunk)) {
        handleParsed(evt, false);
      }
    });

    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      for (const evt of worker.stderrParser.push(chunk)) {
        const t = (evt.text ?? '').trim();
        if (!t || /^warning:/i.test(t) || /^[IWD]\d{4}\s/.test(t)) continue;
        if (
          evt.kind === 'error' ||
          /\berror[:\s]/i.test(t) ||
          /quota|resource_exhausted|429|sign in/i.test(t)
        ) {
          handleParsed({ ...evt, kind: 'error' }, true);
        }
      }
    });

    proc.on('error', (err) => {
      if (this.plannerWorker === worker) {
        this.plannerWorker = null;
      }
      if (worker.idleTimer) {
        clearTimeout(worker.idleTimer);
        worker.idleTimer = null;
      }
      const turn = worker.activeTurn;
      if (turn && !turn.settled) {
        this.finalizePlannerTurn(worker, {
          ok: false,
          markdown: turn.textBuf.trim() || turn.finalResultText.trim(),
          model: turn.model,
          conversationId: turn.conversationId ?? worker.conversationId,
          error: err.message,
          durationMs: Date.now() - turn.start,
        });
      }
    });

    proc.on('close', (code) => {
      for (const evt of worker.parser.flush()) {
        handleParsed(evt, false);
      }
      for (const evt of worker.stderrParser.flush()) {
        const t = (evt.text ?? '').trim();
        if (t && (evt.kind === 'error' || /\berror[:\s]/i.test(t))) {
          worker.activeTurn?.errors.push(t);
        }
      }
      if (worker.idleTimer) {
        clearTimeout(worker.idleTimer);
        worker.idleTimer = null;
      }
      const wasActive = this.plannerWorker === worker;
      if (wasActive) {
        this.plannerWorker = null;
      }
      const turn = worker.activeTurn;
      if (turn && !turn.settled) {
        const markdown = turn.textBuf.trim() || turn.finalResultText.trim();
        this.finalizePlannerTurn(worker, {
          ok: code === 0 && Boolean(markdown),
          markdown,
          model: turn.model,
          conversationId: turn.conversationId ?? worker.conversationId,
          error:
            turn.errors[turn.errors.length - 1] ||
            (!wasActive
              ? 'Canceled.'
              : code === 0
                ? 'Planner returned an empty response.'
                : `Planner exited with code ${code ?? 'unknown'}.`),
          durationMs: Date.now() - turn.start,
        });
      }
    });

    this.plannerWorker = worker;
    this.resetPlannerIdleTimer(worker);
    return worker;
  }

  prewarmPlanner(args: {
    workspaceRoot: string;
    model: string;
    effort: AgyEffort;
    conversationId?: string | null;
  }): { ok: boolean } {
    if (process.env.TWINPILOT_NO_PREWARM === '1') {
      return { ok: true };
    }
    const agyPath = this.findAgyExecutable();
    if (!agyPath) return { ok: false };

    const key = this.buildPlannerKey(args.workspaceRoot, args.model, args.effort);
    const wantConv = args.conversationId?.trim() || null;
    if (
      this.plannerWorker &&
      this.plannerWorker.key === key &&
      this.plannerWorker.proc.stdin?.writable &&
      this.plannerWorker.proc.exitCode === null &&
      ((wantConv && this.plannerWorker.conversationId === wantConv) ||
        (!wantConv && this.plannerWorker.turnCount === 0))
    ) {
      if (!this.plannerWorker.activeTurn) {
        this.resetPlannerIdleTimer(this.plannerWorker);
      }
      return { ok: true };
    }

    // Do not interrupt an in-flight planner turn on prewarm
    if (this.plannerWorker?.activeTurn) {
      return { ok: true };
    }

    this.disposePlannerWorker();
    try {
      this.spawnPlannerWorker({
        agyPath,
        workspaceRoot: args.workspaceRoot,
        model: args.model,
        effort: args.effort,
        conversationId: wantConv,
        key,
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  disposePlannerWorker(): void {
    const worker = this.plannerWorker;
    if (!worker) return;
    this.plannerWorker = null;
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    const turn = worker.activeTurn;
    if (turn && !turn.settled) {
      turn.settled = true;
      worker.activeTurn = null;
      turn.resolve({
        ok: false,
        markdown: turn.textBuf.trim() || turn.finalResultText.trim(),
        model: turn.model,
        conversationId: turn.conversationId ?? worker.conversationId,
        error: 'Canceled.',
        durationMs: Date.now() - turn.start,
      });
    }
    try {
      worker.proc.stdin?.end();
    } catch {
      // ignore
    }
    this.killChildProcessTree(worker.proc);
  }

  disposeWarmWorkers(): void {
    this.disposePlannerWorker();
    this.disposeBuilderWorker();
  }

  resetSessionWorkers(args?: {
    workspaceRoot?: string;
    plannerModel?: string;
    plannerEffort?: AgyEffort;
    plannerConversationId?: string | null;
    prewarm?: boolean;
  }): { ok: boolean } {
    this.disposeBuilderWorker();

    if (args?.prewarm && args.plannerModel && args.plannerEffort) {
      const targetRoot = args.workspaceRoot ?? '';
      const targetKey = this.buildPlannerKey(targetRoot, args.plannerModel, args.plannerEffort);
      const wantConv = args.plannerConversationId?.trim() || null;
      const canKeepPristine =
        Boolean(this.plannerWorker) &&
        !this.plannerWorker!.activeTurn &&
        this.plannerWorker!.turnCount === 0 &&
        this.plannerWorker!.key === targetKey &&
        this.plannerWorker!.proc.stdin?.writable &&
        this.plannerWorker!.proc.exitCode === null &&
        ((!wantConv && !this.plannerWorker!.conversationId) ||
          (wantConv !== null && this.plannerWorker!.conversationId === wantConv) ||
          (!wantConv && !this.plannerWorker!.initialized));
      if (canKeepPristine && this.plannerWorker) {
        this.resetPlannerIdleTimer(this.plannerWorker);
        return { ok: true };
      }
      this.disposePlannerWorker();
      return this.prewarmPlanner({
        workspaceRoot: targetRoot,
        model: args.plannerModel,
        effort: args.plannerEffort,
        conversationId: wantConv,
      });
    }

    this.disposePlannerWorker();
    return { ok: true };
  }

  runPlannerPrompt(
    args: {
      prompt: string;
      workspaceRoot: string;
      model: string;
      effort: AgyEffort;
      conversationId?: string | null;
      extraDirs?: string[];
    },
    onEvent?: (event: AgyStreamEvent) => void,
  ): Promise<{
    ok: boolean;
    markdown: string;
    model: string;
    conversationId: string | null;
    error?: string;
    durationMs: number;
  }> {
    const start = Date.now();
    const agyPath = this.findAgyExecutable();
    if (!agyPath) {
      return Promise.resolve({
        ok: false,
        markdown: '',
        model: args.model,
        conversationId: null,
        error: 'Antigravity CLI is not installed on this computer.',
        durationMs: 0,
      });
    }

    if (this.plannerWorker?.activeTurn) {
      this.cancelPlanner();
    }

    const key = this.buildPlannerKey(args.workspaceRoot, args.model, args.effort, args.extraDirs);
    const wantConv = args.conversationId?.trim() || null;
    const isFreshNull = args.conversationId === null;
    const canReuse =
      Boolean(this.plannerWorker) &&
      this.plannerWorker!.key === key &&
      Boolean(this.plannerWorker!.proc.stdin?.writable) &&
      this.plannerWorker!.proc.exitCode === null &&
      (wantConv
        ? this.plannerWorker!.conversationId === wantConv
        : isFreshNull
          ? this.plannerWorker!.turnCount === 0
          : true);

    if (!canReuse && this.plannerWorker) {
      this.disposePlannerWorker();
    }

    let worker: PlannerWorkerState;
    try {
      worker = canReuse
        ? this.plannerWorker!
        : this.spawnPlannerWorker({
            agyPath,
            workspaceRoot: args.workspaceRoot,
            model: args.model,
            effort: args.effort,
            conversationId: wantConv,
            extraDirs: args.extraDirs,
            key,
          });
    } catch (err) {
      return Promise.resolve({
        ok: false,
        markdown: '',
        model: args.model,
        conversationId: null,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      });
    }

    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }

    onEvent?.({
      id: `meta_${start}`,
      timestamp: start,
      kind: 'meta',
      text:
        canReuse && worker.initialized
          ? 'Sending to Gemini Planner...'
          : 'Starting Gemini Planner...',
    });

    worker.turnCount += 1;
    return new Promise((resolve) => {
      worker.activeTurn = {
        start,
        model: args.model,
        textBuf: '',
        finalResultText: '',
        errors: [],
        settled: false,
        conversationId: worker.conversationId,
        onEvent,
        resolve,
      };

      const payload =
        JSON.stringify({
          event: 'user',
          message: { role: 'user', content: args.prompt },
        }) + '\n';

      try {
        worker.proc.stdin?.write(payload);
      } catch (err) {
        this.finalizePlannerTurn(worker, {
          ok: false,
          markdown: '',
          model: args.model,
          conversationId: worker.conversationId,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - start,
        });
        this.disposePlannerWorker();
      }
    });
  }

  cancelPlanner(): void {
    this.disposePlannerWorker();
  }

  cancel(): void {
    this.disposeBuilderWorker();
    const proc = this.activeProcess;
    if (!proc || !proc.pid) return;
    this.activeProcess = null;
    this.activeRunId = null;
    this.killChildProcessTree(proc);
  }
}

export function parseModelsOutput(raw: string): AgyModelInfo[] {
  const models: AgyModelInfo[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const cleaned = line
      .replace(/\x1b\[[0-9;]*m/g, '')
      .replace(/^[\s\-*•]+/, '')
      .trim();
    if (!cleaned) continue;
    if (/^(fetching|available models|error:|please sign in|usage:)/i.test(cleaned)) continue;
    // agy models emits `<slug>\t<Display Label>` (or 2+ spaces separator)
    const parts = cleaned.split(/\t|\s{2,}/).filter(Boolean);
    const id = parts[0]?.trim();
    if (!id || id.length > 80 || seen.has(id)) continue;
    seen.add(id);
    const label = parts[1]?.trim() || id;
    const note = parts.slice(2).join(' ').trim() || undefined;
    const lower = id.toLowerCase();
    let tier: AgyModelInfo['tier'] = 'balanced';
    if (lower === 'flash' || lower === 'flash_lite' || lower === 'pro') tier = 'alias';
    else if (lower.includes('orchestrator')) tier = 'orchestrator';
    else if (lower.includes('helium')) tier = 'balanced';
    else if (lower.includes('hydrogen') || lower.includes('flash_lite')) tier = 'fast';
    else if (lower.includes('neon') || lower.includes('claude-opus') || lower.includes('pro')) tier = 'flagship';
    models.push({ id, label, tier, note });
  }
  return models;
}

export function detectSignedInAgyEmail(logDirOverride?: string): string | null {
  try {
    const logDir = logDirOverride ?? path.join(os.homedir(), '.gemini', 'antigravity-cli', 'log');
    if (!fs.existsSync(logDir)) return null;
    const files = fs
      .readdirSync(logDir)
      .filter((name) => /^(cli|acp-login)-.*\.log$/i.test(name))
      .map((name) => {
        const full = path.join(logDir, name);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((item): item is { full: string; mtimeMs: number } => Boolean(item))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 6);

    for (const file of files) {
      const fd = fs.openSync(file.full, 'r');
      try {
        const stat = fs.fstatSync(fd);
        const readSize = Math.min(stat.size, 64 * 1024);
        if (readSize <= 0) continue;
        const buf = Buffer.alloc(readSize);
        fs.readSync(fd, buf, 0, readSize, 0);
        const text = buf.toString('utf8');
        const match = text.match(/OAuth:\s*authenticated successfully as\s+([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i)
          ?? text.match(/applyAuthResult:\s*email=([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i);
        if (match?.[1]) {
          return match[1].toLowerCase();
        }
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    // ignore unreadable log directory
  }
  return null;
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

function isAuthRequiredMessage(lower: string): boolean {
  return (
    lower.includes('please sign in') ||
    lower.includes('sign in to view') ||
    lower.includes('not authenticated') ||
    lower.includes('login required')
  );
}

function extractExecError(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err);
  const rec = err as { stderr?: string; stdout?: string; message?: string };
  return [rec.stderr, rec.stdout, rec.message].filter(Boolean).join('\n').trim();
}
