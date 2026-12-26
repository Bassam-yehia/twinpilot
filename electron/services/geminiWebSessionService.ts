import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import WebSocket from 'ws';
import type {
  AgyStreamEvent,
  GeminiAccountProfile,
  GeminiEffort,
  GeminiModelInfo,
  GeminiStatus,
  UnifiedAuthResult,
} from '../../shared/types';
import {
  mergeGeminiModels,
  normalizeDiscoveredThinkingToken,
  parseDiscoveredGeminiDom,
  resolveGeminiWebSwitchTarget,
  resolveThinkingLevelSwitchTargets,
} from '../../shared/modelCatalog';
import {
  detectGeminiRateLimit,
  parseGoogleAccountAriaLabel,
} from './accountManager';

export interface InstalledBrowserInfo {
  installed: boolean;
  name: string | null;
  path: string | null;
}

export interface GeminiWebProbe {
  ok: boolean;
  hasComposer: boolean;
  hasSignIn: boolean;
  hasGoogleAccount?: boolean;
  generating: boolean;
  modelLabel: string | null;
  thinkingLabel: string | null;
  acctLabel: string;
  detectedEmail: string | null;
  bannerText: string;
  url: string;
  emptyBody: boolean;
}

export interface GeminiWebPromptResult {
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
}

export interface GeminiWebCallbacks {
  onStatus: (status: GeminiStatus) => void;
  onAccountDetected?: (
    accountId: string,
    info: { email?: string | null; status?: GeminiAccountProfile['status'] },
  ) => void;
  onRateLimitHit?: (
    accountId: string,
    reason: string,
  ) => Promise<GeminiAccountProfile | null>;
}

interface ManagedBrowserProc {
  proc: ChildProcess;
  pid: number;
  port: number;
  accountId: string;
  profileDir: string;
  visible: boolean;
  client: CdpPageClient | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  lastAppliedSelection: { accountId: string; modelLabel: string; effort: string } | null;
}

const GEMINI_APP_URL = 'https://gemini.google.com/app';
const GEMINI_SIGN_IN_URL = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fgemini.google.com%2Fapp';
const HEADLESS_IDLE_TTL_MS = 30 * 60_000;
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const STREAM_POLL_MS = 60;
const STREAM_TIMEOUT_MS = 180_000;

function detectSwitcherThinkingLevel(label: string): string | null {
  const cleaned = String(label ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const direct = normalizeDiscoveredThinkingToken(cleaned);
  if (direct) return direct;
  const parts = String(label ?? '')
    .split(/[\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    const token = normalizeDiscoveredThinkingToken(parts[i]);
    if (token) return token;
  }
  const trailing = cleaned.match(/\b(off|minimal|low|medium|high|xhigh|max)\s*$/i);
  if (trailing) return trailing[1].toLowerCase();
  return null;
}

/**
 * Checks whether the active Gemini Chat tab already satisfies the desired model/effort
 * without wasting time clicking through the dropdown menu on every message.
 */
export function isModelSelectionSatisfied(args: {
  accountId: string;
  desiredModel?: string | null;
  desiredEffort?: string | null;
  currentModelLabel?: string | null;
  lastApplied?: { accountId: string; modelLabel: string; effort: string } | null;
  discoveredModels?: GeminiModelInfo[];
}): boolean {
  const desiredModel = String(args.desiredModel ?? '').trim();
  if (!desiredModel) return true;
  const desiredEffort = String(args.desiredEffort ?? 'medium').trim().toLowerCase();

  if (
    args.lastApplied &&
    args.lastApplied.accountId === args.accountId &&
    args.lastApplied.modelLabel.toLowerCase() === desiredModel.toLowerCase() &&
    args.lastApplied.effort.toLowerCase() === desiredEffort
  ) {
    return true;
  }

  // If we previously applied a different effort on this same tab, force re-sync
  if (
    args.lastApplied &&
    args.lastApplied.accountId === args.accountId &&
    args.lastApplied.effort.toLowerCase() !== desiredEffort
  ) {
    return false;
  }

  const rawLabel = String(args.currentModelLabel ?? '').trim();
  const cur = rawLabel.toLowerCase();
  if (!cur) return false;
  const candidates = resolveGeminiWebSwitchTarget(
    desiredModel,
    desiredEffort as GeminiEffort,
    args.discoveredModels,
  );
  const modelMatches = candidates.some((c) => {
    const low = c.toLowerCase();
    return low.length >= 2 && (cur === low || cur.includes(low));
  });
  if (!modelMatches) return false;

  // Adaptive mode manages thinking depth automatically
  if (desiredModel.toLowerCase().includes('adaptive') || cur.includes('adaptive') || /المُ?تكي[ّ]?ف/.test(rawLabel)) {
    return true;
  }

  const detectedLevel = detectSwitcherThinkingLevel(rawLabel);
  if (detectedLevel) {
    return detectedLevel === desiredEffort;
  }

  // Modern Gemini switcher omits level suffix ONLY when set to default/low;
  // legacy single-word labels ('Pro', 'Fast') do not expose a separate level suffix.
  const isModernFamilyLabel = /\b(helium|neon|hydrogen|carbon)\b/i.test(rawLabel);
  if (isModernFamilyLabel && desiredEffort !== 'low') {
    return false;
  }

  return true;
}

/**
 * Returns true when a streaming response has finished and can settle cleanly.
 */
export function shouldSettleStream(args: {
  generating: boolean;
  sawNewResponse: boolean;
  hasContent: boolean;
  hasFinishedActions?: boolean;
  stableTicks: number;
  sawGenerating: boolean;
}): boolean {
  if (args.generating || !args.sawNewResponse || !args.hasContent) return false;
  if (args.hasFinishedActions) return args.stableTicks >= 1;
  return args.stableTicks >= (args.sawGenerating ? 2 : 2);
}

/**
 * Returns true ONLY when the DOM probe proves the tab is genuinely signed in
 * to a Google account on gemini.google.com (not a guest landing page or OAuth screen).
 */
export function isProbeAuthenticated(probe: GeminiWebProbe | null | undefined): boolean {
  if (!probe || probe.emptyBody) return false;
  const url = String(probe.url ?? '');
  if (!url.startsWith('https://gemini.google.com/')) return false;
  if (probe.hasSignIn) return false;
  if (!probe.hasComposer) return false;
  const acct = parseGoogleAccountAriaLabel(probe.acctLabel ?? '');
  const hasLiveAccount = Boolean(probe.hasGoogleAccount || probe.detectedEmail || acct.email);
  return hasLiveAccount;
}

export function sanitizeProfileAccountId(accountId: string): string {
  const cleaned = String(accountId ?? 'acct-1')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return (cleaned || 'acct-1').slice(0, 64);
}

export function getGeminiProfileDir(userDataDir: string, accountId: string): string {
  return path.join(userDataDir, 'gemini-profiles', sanitizeProfileAccountId(accountId));
}

export function hasSavedGeminiProfile(userDataDir: string, accountId: string): boolean {
  const dir = getGeminiProfileDir(userDataDir, accountId);
  if (!fs.existsSync(dir)) return false;
  const cookieCandidates = [
    path.join(dir, 'Default', 'Network', 'Cookies'),
    path.join(dir, 'Default', 'Cookies'),
    path.join(dir, 'Default', 'Preferences'),
  ];
  return cookieCandidates.some((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).size > 0;
    } catch {
      return false;
    }
  });
}

export function findInstalledRealBrowser(
  existsFn: (p: string) => boolean = fs.existsSync,
): InstalledBrowserInfo {
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA ?? '';
  const candidates: Array<{ name: string; filePath: string }> = [
    { name: 'Google Chrome', filePath: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Google Chrome', filePath: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Google Chrome', filePath: path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') },
    { name: 'Microsoft Edge', filePath: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
    { name: 'Microsoft Edge', filePath: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
  ];
  for (const c of candidates) {
    if (c.filePath && existsFn(c.filePath)) {
      return { installed: true, name: c.name, path: c.filePath };
    }
  }
  return { installed: false, name: null, path: null };
}

export function buildGeminiWebStatus(args: {
  probe: GeminiWebProbe | null;
  accountId: string;
  discoveredModels?: GeminiModelInfo[];
  discoveredThinkingLevels?: string[];
  fallbackEmail?: string | null;
  browserInstalled?: boolean;
  headlessRunning?: boolean;
}): GeminiStatus {
  const merged = mergeGeminiModels(
    args.discoveredModels && args.discoveredModels.length > 0 ? args.discoveredModels : undefined,
  );
  const rawModels =
    args.discoveredModels && args.discoveredModels.length > 0 ? args.discoveredModels : undefined;
  const rawLevels =
    args.discoveredThinkingLevels && args.discoveredThinkingLevels.length > 0
      ? args.discoveredThinkingLevels
      : undefined;

  if (args.browserInstalled === false) {
    return {
      connector: 'gemini-web',
      state: 'unavailable',
      detectedModel: null,
      detectedThinkingLevel: null,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: 'Install Google Chrome or Microsoft Edge to connect Gemini Chat.',
      activeAccountId: args.accountId,
    };
  }

  const probe = args.probe;
  if (!probe) {
    return {
      connector: 'gemini-web',
      state: args.headlessRunning ? 'loading' : 'signed_out',
      detectedModel: null,
      detectedThinkingLevel: null,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: args.headlessRunning
        ? 'Starting background Gemini Chat...'
        : 'Sign in once in Chrome to connect Gemini Chat.',
      detectedEmail: args.fallbackEmail ?? null,
      activeAccountId: args.accountId,
    };
  }

  const acct = parseGoogleAccountAriaLabel(probe.acctLabel ?? '');
  const liveEmail = probe.detectedEmail ?? acct.email ?? null;
  const hasLiveAuth = Boolean(probe.hasGoogleAccount || liveEmail);
  const email = hasLiveAuth ? (liveEmail ?? args.fallbackEmail ?? null) : null;
  const thinkingLevel = probe.thinkingLabel
    ? normalizeDiscoveredThinkingToken(probe.thinkingLabel) ?? probe.thinkingLabel
    : null;
  const limitCheck = detectGeminiRateLimit(probe.bannerText ?? '');
  const url = probe.url || '';

  if (url.includes('accounts.google.com') || url.includes('/signin')) {
    return {
      connector: 'gemini-web',
      state: 'signed_out',
      detectedModel: null,
      detectedThinkingLevel: null,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: 'Sign in to Gemini Chat in Chrome.',
      url,
      detectedEmail: null,
      activeAccountId: args.accountId,
    };
  }

  if (probe.emptyBody) {
    return {
      connector: 'gemini-web',
      state: 'loading',
      detectedModel: probe.modelLabel,
      detectedThinkingLevel: thinkingLevel,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: 'Loading Gemini Chat in background...',
      url,
      detectedEmail: email,
      detectedName: acct.name,
      activeAccountId: args.accountId,
    };
  }

  if (probe.hasSignIn || (!hasLiveAuth && probe.hasComposer)) {
    return {
      connector: 'gemini-web',
      state: 'signed_out',
      detectedModel: null,
      detectedThinkingLevel: null,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: 'Sign in once in Chrome to connect Gemini Chat.',
      url,
      detectedEmail: null,
      activeAccountId: args.accountId,
    };
  }

  if (probe.generating && hasLiveAuth) {
    return {
      connector: 'gemini-web',
      state: 'generating',
      detectedModel: probe.modelLabel,
      detectedThinkingLevel: thinkingLevel,
      availableModels: merged.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: 'Gemini Chat is replying in the background...',
      url,
      detectedEmail: email,
      detectedName: acct.name,
      rateLimited: limitCheck.limited,
      rateLimitReason: limitCheck.reason,
      activeAccountId: args.accountId,
    };
  }

  const ready = isProbeAuthenticated(probe);
  return {
    connector: 'gemini-web',
    state: ready ? 'ready' : 'loading',
    detectedModel: ready ? probe.modelLabel : null,
    detectedThinkingLevel: ready ? thinkingLevel : null,
    availableModels: merged.map((m) => m.label),
    discoveredModels: rawModels,
    discoveredThinkingLevels: rawLevels,
    detail: limitCheck.limited
      ? limitCheck.reason || 'Gemini Chat usage limit reached.'
      : ready
        ? `Ready in background${email ? ` (${email})` : ''}.`
        : 'Waiting for Gemini Chat to load...',
    url,
    detectedEmail: email,
    detectedName: acct.name,
    rateLimited: limitCheck.limited,
    rateLimitReason: limitCheck.reason,
    activeAccountId: args.accountId,
  };
}

export function computeTextDelta(previous: string, next: string): string {
  if (!next) return '';
  if (!previous) return next;
  if (next.startsWith(previous)) return next.slice(previous.length);
  // If DOM reformatted slightly mid-stream, find longest common prefix
  let i = 0;
  const max = Math.min(previous.length, next.length);
  while (i < max && previous[i] === next[i]) i += 1;
  return next.slice(i);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr !== 'object') {
        srv.close();
        reject(new Error('Could not allocate free localhost port.'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function killProcTree(pid: number | undefined): void {
  if (!pid || pid <= 0) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {
    // process may already have exited
  }
}

class CdpPageClient {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.on('message', (data) => {
      let msg: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || 'CDP command error'));
        } else {
          entry.resolve(msg.result);
        }
      }
    });
    this.ws.on('close', () => {
      this.closed = true;
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
    });
    this.ws.on('error', () => {
      this.closed = true;
    });
  }

  static async connect(port: number, urlHint = 'gemini.google.com', timeoutMs = 15_000): Promise<CdpPageClient> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json`);
        if (res.ok) {
          const list = (await res.json()) as Array<{
            type?: string;
            url?: string;
            webSocketDebuggerUrl?: string;
          }>;
          const target =
            list.find(
              (t) => t.type === 'page' && t.webSocketDebuggerUrl && String(t.url ?? '').includes(urlHint),
            ) ??
            list.find(
              (t) =>
                t.type === 'page' &&
                t.webSocketDebuggerUrl &&
                (String(t.url ?? '').includes('gemini.google.com') ||
                  String(t.url ?? '').includes('accounts.google.com')),
            ) ??
            list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
          if (target?.webSocketDebuggerUrl) {
            const ws = new WebSocket(target.webSocketDebuggerUrl);
            await new Promise<void>((resolve, reject) => {
              const t = setTimeout(() => reject(new Error('CDP WebSocket timeout')), 6000);
              ws.once('open', () => {
                clearTimeout(t);
                resolve();
              });
              ws.once('error', (err) => {
                clearTimeout(t);
                reject(err);
              });
            });
            return new CdpPageClient(ws);
          }
        }
      } catch {
        // retry until ready
      }
      await sleep(250);
    }
    throw new Error('Timed out connecting to background browser.');
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    if (!this.isOpen()) {
      return Promise.reject(new Error('CDP socket is closed'));
    }
    this.seq += 1;
    const id = this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string, timeoutMs = 15_000): Promise<T> {
    const res = await this.call<{
      result?: { value?: T };
      exceptionDetails?: { text?: string };
    }>(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      timeoutMs,
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Browser eval error');
    }
    return res.result?.value as T;
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const PROBE_DOM_SCRIPT = `(() => {
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const NAV_SKIP_RE = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task|دردشة|مهمة|الإعدادات)$/i;
  const findSwitcher = () => {
    const direct = document.querySelector('[data-test-id="bard-mode-menu-button"], [data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i], button[aria-label*="أداة اختيار الوضع"]');
    if (direct && isVisible(direct)) return direct;
    const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return btns.find((el) => {
      if (el.closest('bard-sidenav, nav')) return false;
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const aria = (el.getAttribute('aria-label') || '').trim();
      if (NAV_SKIP_RE.test(txt) || NAV_SKIP_RE.test(aria)) return false;
      return /\\b(helium|neon|hydrogen|carbon|adaptive|gemini\\s+\\d|thinking|fast|pro)\\b|المُ?تكي[ّ]?ف/i.test(txt + ' ' + aria);
    }) || null;
  };
  const findThinkingBtn = () => {
    const direct = document.querySelector('button[aria-label*="thinking" i], [data-test-id*="thinking" i] button, [data-test-id*="thinking" i], button[aria-label*="reasoning" i], button[aria-label*="effort" i], button[aria-label*="التفكير"]');
    if (direct && isVisible(direct) && !direct.closest('bard-sidenav, nav')) return direct;
    return null;
  };
  const isGeneratingNow = () => {
    const nodes = document.querySelectorAll('button[aria-label*="Stop" i], button[mattooltip*="Stop" i], button[aria-label*="إيقاف"], button.stop-button, mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop"]');
    for (const el of nodes) {
      if (isVisible(el)) return true;
    }
    return false;
  };
  const emptyBody = !document.body || document.body.childElementCount === 0;
  const composer = document.querySelector('rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea[aria-label*="prompt" i], textarea[placeholder*="Ask Gemini" i]');
  const signInBtn = Array.from(document.querySelectorAll('a, button')).find((el) => {
    const label = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    const aria = (el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
    const href = (el.getAttribute('href') || '').toLowerCase();
    return (
      /^(sign in|log in|تسجيل الدخول)$/i.test(label) ||
      /^(sign in|log in|تسجيل الدخول)$/i.test(aria) ||
      href.includes('accounts.google.com/servicelogin')
    );
  });
  const modelBtn = findSwitcher();
  const modelLabel = modelBtn ? (modelBtn.innerText || modelBtn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : null;
  const thinkBtn = findThinkingBtn();
  const thinkingLabel = thinkBtn ? (thinkBtn.innerText || thinkBtn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : null;
  const acctEl = document.querySelector('a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="Google Account:" i], a[aria-label*="حساب Google"], button[aria-label*="حساب Google"], [aria-label*="حساب Google"], img[alt*="Google Account" i], img[alt*="حساب Google"], a[href*="SignOutOptions" i], a[href*="myaccount.google.com" i]');
  const acctLabel = acctEl ? (acctEl.getAttribute('aria-label') || acctEl.getAttribute('title') || acctEl.getAttribute('alt') || '') : '';
  const emailMatch = acctLabel.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/);
  const detectedEmail = emailMatch ? emailMatch[0].toLowerCase() : null;
  const hasGoogleAccount = Boolean(detectedEmail || acctEl || document.querySelector('img[src*="googleusercontent.com/a/"]'));
  const bannerEl = document.querySelector('[role="alert"], .quota-banner, .limit-banner, .snackbar-container, mat-snack-bar-container');
  const bannerText = bannerEl ? (bannerEl.innerText || '').trim().slice(0, 400) : '';
  return {
    ok: true,
    hasComposer: Boolean(composer),
    hasSignIn: Boolean(signInBtn),
    hasGoogleAccount,
    generating: isGeneratingNow(),
    modelLabel,
    thinkingLabel,
    acctLabel,
    detectedEmail,
    bannerText,
    url: location.href,
    emptyBody,
  };
})()`;

const CAPTURE_LATEST_SCRIPT = `(() => {
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const isGeneratingNow = () => {
    const nodes = document.querySelectorAll('button[aria-label*="Stop" i], button[mattooltip*="Stop" i], button[aria-label*="إيقاف"], button.stop-button, mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop"]');
    for (const el of nodes) {
      if (isVisible(el)) return true;
    }
    return false;
  };
  const SKIP_CLASS_RE = /\\b(only-show-to-message-actions|sequence-export-header|cdk-visually-hidden|visually-hidden|sr-only|thoughts-container|thoughts-content|thought-content|response-container-header|response-container-footer)\\b/;
  const SKIP_TAGS = new Set(['script', 'style', 'svg', 'button', 'model-thoughts', 'thinking-overlay', 'message-actions', 'copy-button', 'mat-icon']);
  const stripBidi = (s) => (s || '').replace(/[\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]/g, '');
  const nodeToMarkdown = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return stripBidi(node.textContent || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return '';
    if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return '';
    const cls = typeof node.className === 'string' ? node.className : '';
    if (cls && SKIP_CLASS_RE.test(cls)) return '';
    if (tag === 'pre') {
      const codeEl = node.querySelector('code');
      const rawCode = codeEl ? codeEl.textContent : node.textContent;
      let lang = '';
      const m = codeEl?.className?.match(/language-([a-zA-Z0-9_+#-]+)/);
      if (m) lang = m[1];
      return '\\n\`\`\`' + lang + '\\n' + stripBidi(rawCode || '').replace(/\\n+$/, '') + '\\n\`\`\`\\n';
    }
    if (tag === 'code') {
      if (node.closest('pre')) return stripBidi(node.textContent || '');
      return '\`' + stripBidi(node.textContent || '') + '\`';
    }
    if (/^h[1-6]$/.test(tag)) {
      return '\\n' + '#'.repeat(Number(tag[1])) + ' ' + Array.from(node.childNodes).map(nodeToMarkdown).join('').trim() + '\\n';
    }
    if (tag === 'li') {
      const prefix = node.parentElement?.tagName.toLowerCase() === 'ol' ? '1. ' : '- ';
      return prefix + Array.from(node.childNodes).map(nodeToMarkdown).join('').trim() + '\\n';
    }
    if (tag === 'p' || tag === 'div' || tag === 'section') {
      const inner = Array.from(node.childNodes).map(nodeToMarkdown).join('');
      return inner.endsWith('\\n') ? inner : inner + '\\n';
    }
    if (tag === 'br') return '\\n';
    if (tag === 'strong' || tag === 'b') {
      const inner = Array.from(node.childNodes).map(nodeToMarkdown).join('');
      return inner.trim() ? '**' + inner + '**' : inner;
    }
    if (tag === 'em' || tag === 'i') {
      const inner = Array.from(node.childNodes).map(nodeToMarkdown).join('');
      return inner.trim() ? '*' + inner + '*' : inner;
    }
    return Array.from(node.childNodes).map(nodeToMarkdown).join('');
  };
  const extractThinkingStatus = (scope) => {
    if (!scope) return '';
    const el = scope.querySelector('.response-container-header-processing-state, thinking-overlay, model-thoughts .thought-header, .thoughts-header, [data-test-id*="thought-header" i]');
    if (!el) return '';
    return stripBidi(el.innerText || el.textContent || '')
      .replace(/^(show|hide)\\s+thinking\\s*/i, '')
      .replace(/^(إظهار|إخفاء)\\s+التفكير\\s*/i, '')
      .replace(/^قال\\s+Gemini\\s*/i, '')
      .replace(/\\s+/g, ' ')
      .trim()
      .slice(0, 120);
  };

  const responses = Array.from(document.querySelectorAll('model-response'));
  const generating = isGeneratingNow();
  const pendingEl = document.querySelector('pending-response, thinking-dots-animation');
  const hasPending = Boolean(pendingEl);
  const bannerEl = document.querySelector('[role="alert"], .quota-banner, .limit-banner, .snackbar-container, mat-snack-bar-container');
  const bannerText = bannerEl ? (bannerEl.innerText || '').trim().slice(0, 400) : '';

  if (responses.length === 0) {
    return {
      ok: false,
      count: 0,
      markdown: '',
      thought: '',
      thinkingStatus: extractThinkingStatus(document.querySelector('pending-response')),
      generating,
      hasPending,
      hasFinishedActions: false,
      bannerText,
      detectedEmail: null,
    };
  }
  const container = responses[responses.length - 1];
  // Never fall back to outer container — before <message-content> mounts it only holds thinking status headers
  const contentNode =
    container.querySelector('message-content') ||
    container.querySelector('.markdown') ||
    null;
  let thought = '';
  const thoughtEl = container.querySelector('model-thoughts, .thoughts-content, .thought-content, [data-test-id*="thought" i]');
  if (thoughtEl) {
    thought = stripBidi(thoughtEl.textContent || '')
      .replace(/^(show|hide)\\s+thinking\\s*/i, '')
      .replace(/^(إظهار|إخفاء)\\s+التفكير\\s*/i, '')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
  }
  const thinkingStatus = extractThinkingStatus(container) || extractThinkingStatus(document.querySelector('pending-response'));
  // Locale-independent completion check: action buttons (copy / thumbs / share) only become visible once done
  const actionBtns = Array.from(container.querySelectorAll('message-actions button, copy-button button'));
  const hasFinishedActions = actionBtns.some(isVisible);
  const markdown = contentNode
    ? stripBidi(nodeToMarkdown(contentNode)).replace(/\\n{3,}/g, '\\n\\n').trim()
    : '';
  return {
    ok: Boolean(markdown || thought),
    count: responses.length,
    markdown,
    thought,
    thinkingStatus,
    generating,
    hasPending,
    hasFinishedActions,
    bannerText,
    detectedEmail: null,
  };
})()`;

const DISCOVER_MODELS_SCRIPT = `(async () => {
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const NAV_SKIP_RE = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task|دردشة|مهمة|الإعدادات)$/i;
  const findSwitcher = () => {
    const direct = document.querySelector('[data-test-id="bard-mode-menu-button"], [data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i], button[aria-label*="أداة اختيار الوضع"]');
    if (direct && isVisible(direct)) return direct;
    const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return btns.find((el) => {
      if (el.closest('bard-sidenav, nav')) return false;
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const aria = (el.getAttribute('aria-label') || '').trim();
      if (NAV_SKIP_RE.test(txt) || NAV_SKIP_RE.test(aria)) return false;
      return /\\b(helium|neon|hydrogen|carbon|adaptive|gemini\\s+\\d|thinking|fast|pro)\\b|المُ?تكي[ّ]?ف/i.test(txt + ' ' + aria);
    }) || null;
  };
  const getMenuNodes = () => {
    const all = Array.from(document.querySelectorAll('gem-menu-item, [role="menuitemradio"], [role="menuitem"], [role="option"], mat-option, .cdk-overlay-pane button')).filter(isVisible);
    return all.filter((el) => {
      const tid = (el.getAttribute('data-test-id') || '').toLowerCase();
      if (tid.includes('upload') || tid.includes('drive')) return false;
      if (el.closest('bard-sidenav, nav, input-area-v2 .upload-card, .uploader-button-container')) return false;
      return Boolean(el.closest('gem-menu, [role="menu"], .cdk-overlay-pane, .mat-mdc-menu-panel') || tid.startsWith('bard-mode-option-'));
    });
  };
  const closeMenus = async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    if (document.querySelector('gem-menu')) {
      document.body.click();
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const menuItems = [];
  const thinkingItems = [];
  // Wait up to 8s for the model switcher button to hydrate (it loads ~2-3s after the composer)
  let switcher = findSwitcher();
  if (!switcher) {
    const start = Date.now();
    while (!switcher && Date.now() - start < 8000) {
      await new Promise((r) => setTimeout(r, 200));
      switcher = findSwitcher();
    }
  }
  if (switcher) {
    switcher.click();
    let nodes = [];
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 120));
      nodes = getMenuNodes();
      if (nodes.length > 0) break;
    }
    for (const el of nodes) {
      const tid = (el.getAttribute('data-test-id') || '').trim();
      const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      const lines = (el.innerText || el.textContent || '').split('\\n').map((s) => s.trim()).filter(Boolean);
      if (!text) continue;
      if (tid.toLowerCase().includes('upsell')) continue;
      if (/thinking\\s*level|مستوى\\s*التفكير/i.test(text)) continue;
      menuItems.push({
        title: lines[0] || text,
        subtitle: lines.slice(1).join(' ').trim(),
        dataTestId: tid || undefined,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      });
    }
    // Check Thinking Level submenu inside the open <gem-menu>
    const thinkTrigger = nodes.find((el) => /thinking\\s*level|مستوى\\s*التفكير/i.test(el.innerText || el.textContent || ''));
    if (thinkTrigger) {
      thinkTrigger.click();
      await new Promise((r) => setTimeout(r, 280));
      const subNodes = getMenuNodes();
      for (const el of subNodes) {
        const tid = (el.getAttribute('data-test-id') || '').toLowerCase();
        if (tid.startsWith('bard-mode-option-')) continue;
        const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!txt || /thinking\\s*level|مستوى\\s*التفكير/i.test(txt)) continue;
        thinkingItems.push(txt);
      }
    }
    await closeMenus();
  }
  return { ok: true, menuItems, thinkingItems };
})()`;

export class GeminiWebSessionService {
  private readonly userDataDir: string;
  private readonly cb: GeminiWebCallbacks;
  private headless: ManagedBrowserProc | null = null;
  private headlessPromise: Promise<ManagedBrowserProc> | null = null;
  private signInProc: ManagedBrowserProc | null = null;
  private discoveredByAccount = new Map<
    string,
    { models: GeminiModelInfo[]; thinkingLevels: string[] }
  >();
  private activeCancel = false;
  private activeSignInCanceled = false;
  private promptRunning = false;
  private destroyed = false;

  constructor(userDataDir: string, callbacks: GeminiWebCallbacks) {
    this.userDataDir = userDataDir;
    this.cb = callbacks;
  }

  getBrowserInfo(): InstalledBrowserInfo {
    return findInstalledRealBrowser();
  }

  hasSavedProfile(accountId: string): boolean {
    return hasSavedGeminiProfile(this.userDataDir, accountId);
  }

  private clearIdleTimer(proc: ManagedBrowserProc | null): void {
    if (proc?.idleTimer) {
      clearTimeout(proc.idleTimer);
      proc.idleTimer = null;
    }
  }

  private resetIdleTimer(proc: ManagedBrowserProc): void {
    this.clearIdleTimer(proc);
    proc.idleTimer = setTimeout(() => {
      if (this.headless === proc && !this.promptRunning) {
        this.stopHeadless();
      }
    }, HEADLESS_IDLE_TTL_MS);
  }

  private async gracefulCloseBrowser(managed: ManagedBrowserProc | null): Promise<void> {
    if (!managed) return;
    this.clearIdleTimer(managed);
    if (managed.proc.exitCode === null) {
      try {
        const client = await this.ensureClient(managed, 2000).catch(() => null);
        if (client && client.isOpen()) {
          await client.call('Browser.close', {}, 2500).catch(() => {});
        }
      } catch {
        // proceed to wait/fallback
      }
      const start = Date.now();
      while (managed.proc.exitCode === null && Date.now() - start < 5000) {
        await sleep(150);
      }
    }
    managed.client?.close();
    if (managed.proc.exitCode === null) {
      killProcTree(managed.pid);
    }
  }

  stopHeadless(): void {
    const h = this.headless;
    this.headless = null;
    if (!h) return;
    this.clearIdleTimer(h);
    h.client?.close();
    killProcTree(h.pid);
  }

  stopSignIn(): void {
    const s = this.signInProc;
    this.signInProc = null;
    if (!s) return;
    s.client?.close();
    killProcTree(s.pid);
  }

  destroy(): void {
    this.destroyed = true;
    this.activeCancel = true;
    this.activeSignInCanceled = true;
    this.stopHeadless();
    this.stopSignIn();
  }

  private async spawnManagedBrowser(
    accountId: string,
    visible: boolean,
    initialUrl: string = GEMINI_APP_URL,
  ): Promise<ManagedBrowserProc> {
    const browser = this.getBrowserInfo();
    if (!browser.installed || !browser.path) {
      throw new Error('Google Chrome or Microsoft Edge is required for Gemini Chat.');
    }
    const profileDir = getGeminiProfileDir(this.userDataDir, accountId);
    fs.mkdirSync(profileDir, { recursive: true });
    const port = await findFreePort();

    const args = [
      ...(visible
        ? ['--window-size=1020,760']
        : [
            '--headless=new',
            '--disable-gpu',
            '--window-size=1280,900',
            '--disable-background-networking',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
          ]),
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      initialUrl,
    ];

    const proc = spawn(browser.path, args, {
      stdio: 'ignore',
      windowsHide: !visible,
      detached: false,
    });
    if (!proc.pid) {
      throw new Error('Could not launch background browser.');
    }

    const managed: ManagedBrowserProc = {
      proc,
      pid: proc.pid,
      port,
      accountId,
      profileDir,
      visible,
      client: null,
      idleTimer: null,
      lastAppliedSelection: null,
    };
    proc.once('exit', () => {
      if (this.headless === managed) {
        this.clearIdleTimer(managed);
        managed.client?.close();
        this.headless = null;
      }
      if (this.signInProc === managed) {
        managed.client?.close();
        this.signInProc = null;
      }
    });
    return managed;
  }

  private async ensureClient(managed: ManagedBrowserProc, timeoutMs = 15_000): Promise<CdpPageClient> {
    if (managed.client && managed.client.isOpen()) {
      return managed.client;
    }
    const client = await CdpPageClient.connect(managed.port, 'gemini.google.com', timeoutMs);
    managed.client = client;
    return client;
  }

  async ensureHeadless(account: GeminiAccountProfile): Promise<ManagedBrowserProc> {
    if (this.destroyed) {
      throw new Error('Gemini Chat service is shutting down.');
    }
    if (
      this.headless &&
      this.headless.accountId === account.id &&
      this.headless.proc.exitCode === null
    ) {
      try {
        await this.ensureClient(this.headless, 5000);
        this.resetIdleTimer(this.headless);
        return this.headless;
      } catch {
        this.stopHeadless();
      }
    }

    // Single-flight guard: prevent concurrent probeStatus/prewarm/runPrompt from spawning competing Chrome instances
    if (this.headlessPromise) {
      const pending = await this.headlessPromise;
      if (pending.accountId === account.id && pending.proc.exitCode === null) {
        this.resetIdleTimer(pending);
        return pending;
      }
    }

    const launchPromise = (async () => {
      if (this.headless) {
        this.stopHeadless();
        await sleep(300);
      }

      const managed = await this.spawnManagedBrowser(account.id, false);
      this.headless = managed;
      try {
        const client = await this.ensureClient(managed, 18_000);
        // Wait briefly for Gemini Chat shell hydration
        const start = Date.now();
        while (Date.now() - start < 10_000) {
          try {
            const probe = await client.eval<GeminiWebProbe>(PROBE_DOM_SCRIPT, 6000);
            if (probe && !probe.emptyBody && (probe.hasComposer || probe.hasSignIn || probe.url.includes('accounts.google.com'))) {
              break;
            }
          } catch {
            // still navigating
          }
          await sleep(150);
        }
        this.resetIdleTimer(managed);
        return managed;
      } catch (err) {
        this.stopHeadless();
        throw err;
      }
    })();

    this.headlessPromise = launchPromise;
    try {
      return await launchPromise;
    } finally {
      if (this.headlessPromise === launchPromise) {
        this.headlessPromise = null;
      }
    }
  }

  async probeStatus(account: GeminiAccountProfile, opts?: { spawnIfMissing?: boolean }): Promise<GeminiStatus> {
    const browser = this.getBrowserInfo();
    const cached = this.discoveredByAccount.get(account.id);
    if (!browser.installed) {
      const st = buildGeminiWebStatus({
        probe: null,
        accountId: account.id,
        discoveredModels: cached?.models,
        discoveredThinkingLevels: cached?.thinkingLevels,
        fallbackEmail: account.email,
        browserInstalled: false,
      });
      this.cb.onStatus(st);
      return st;
    }

    if (
      (!this.headless || this.headless.accountId !== account.id) &&
      !opts?.spawnIfMissing &&
      !this.hasSavedProfile(account.id)
    ) {
      const st = buildGeminiWebStatus({
        probe: null,
        accountId: account.id,
        discoveredModels: cached?.models,
        discoveredThinkingLevels: cached?.thinkingLevels,
        fallbackEmail: account.email,
        browserInstalled: true,
        headlessRunning: false,
      });
      this.cb.onStatus(st);
      return st;
    }

    try {
      const managed = await this.ensureHeadless(account);
      const client = await this.ensureClient(managed, 8000);
      const probe = await client.eval<GeminiWebProbe>(PROBE_DOM_SCRIPT, 8000);
      const status = buildGeminiWebStatus({
        probe,
        accountId: account.id,
        discoveredModels: cached?.models,
        discoveredThinkingLevels: cached?.thinkingLevels,
        fallbackEmail: account.email,
        browserInstalled: true,
        headlessRunning: true,
      });
      if (status.detectedEmail || status.state === 'ready' || status.state === 'signed_out') {
        this.cb.onAccountDetected?.(account.id, {
          email: status.detectedEmail,
          status:
            status.state === 'ready' || status.state === 'generating'
              ? 'signed_in'
              : status.state === 'signed_out'
                ? 'signed_out'
                : undefined,
        });
      }
      this.cb.onStatus(status);
      return status;
    } catch {
      const st = buildGeminiWebStatus({
        probe: null,
        accountId: account.id,
        discoveredModels: cached?.models,
        discoveredThinkingLevels: cached?.thinkingLevels,
        fallbackEmail: account.email,
        browserInstalled: true,
        headlessRunning: false,
      });
      this.cb.onStatus(st);
      return st;
    }
  }

  async prewarm(
    account: GeminiAccountProfile,
    preferredModel?: string,
    preferredEffort?: GeminiEffort,
  ): Promise<GeminiStatus | null> {
    if (this.destroyed || this.promptRunning || !this.hasSavedProfile(account.id)) return null;
    try {
      const status = await this.refreshModels(account);
      if (this.promptRunning || this.destroyed) return status;
      if ((status.state === 'ready' || status.state === 'generating') && preferredModel) {
        await this.selectModel(account, preferredModel, preferredEffort).catch(() => {});
      }
      return status;
    } catch {
      return null;
    }
  }

  async refreshModels(account: GeminiAccountProfile): Promise<GeminiStatus> {
    if (this.promptRunning) {
      return this.probeStatus(account, { spawnIfMissing: false });
    }
    const status = await this.probeStatus(account, { spawnIfMissing: true });
    if (status.state !== 'ready' && status.state !== 'generating') {
      return status;
    }
    if (this.promptRunning) return status;
    try {
      const managed = await this.ensureHeadless(account);
      const client = await this.ensureClient(managed, 8000);
      if (this.promptRunning) return status;
      const raw = await client.eval<{
        ok: boolean;
        menuItems?: Array<{ title: string; subtitle?: string; dataTestId?: string; disabled?: boolean }>;
        thinkingItems?: string[];
      }>(DISCOVER_MODELS_SCRIPT, 18_000);
      if (this.promptRunning) return status;
      if (raw?.ok) {
        const parsed = parseDiscoveredGeminiDom({
          menuItems: raw.menuItems ?? [],
          thinkingItems: raw.thinkingItems ?? [],
        });
        if (parsed.models.length > 0 || parsed.thinkingLevels.length > 0) {
          this.discoveredByAccount.set(account.id, {
            models: parsed.models,
            thinkingLevels: parsed.thinkingLevels,
          });
        }
      }
    } catch {
      // keep previous discovered list on transient DOM hiccup
    }
    return this.probeStatus(account);
  }

  async selectModel(
    account: GeminiAccountProfile,
    modelLabel: string,
    effort?: GeminiEffort,
  ): Promise<{ ok: boolean; message: string; activeModel?: string | null; activeThinkingLevel?: string | null }> {
    try {
      const managed = await this.ensureHeadless(account);
      const client = await this.ensureClient(managed, 8000);
      const cached = this.discoveredByAccount.get(account.id);
      const targetCandidates = resolveGeminiWebSwitchTarget(
        modelLabel,
        effort ?? 'medium',
        cached?.models,
      );
      const levelCandidates = effort ? resolveThinkingLevelSwitchTargets(effort) : [];
      const payload = JSON.stringify({
        modelLabel,
        modelCandidates: targetCandidates,
        levelCandidates,
      });

      const res = await client.eval<{
        ok: boolean;
        message: string;
        activeModel?: string | null;
        activeThinkingLevel?: string | null;
      }>(`(async () => {
        const params = ${payload};
        const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const NAV_SKIP_RE = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task|دردشة|مهمة|الإعدادات)$/i;
        const findSwitcher = () => {
          const direct = document.querySelector('[data-test-id="bard-mode-menu-button"], [data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i], button[aria-label*="أداة اختيار الوضع"]');
          if (direct && isVisible(direct)) return direct;
          const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
          return btns.find((el) => {
            if (el.closest('bard-sidenav, nav')) return false;
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
            const aria = (el.getAttribute('aria-label') || '').trim();
            if (NAV_SKIP_RE.test(txt) || NAV_SKIP_RE.test(aria)) return false;
            return /\\b(helium|neon|hydrogen|carbon|adaptive|gemini\\s+\\d|thinking|fast|pro)\\b|المُ?تكي[ّ]?ف/i.test(txt + ' ' + aria);
          }) || null;
        };
        const getMenuNodes = () => {
          const all = Array.from(document.querySelectorAll('gem-menu-item, [role="menuitemradio"], [role="menuitem"], [role="option"], mat-option, .cdk-overlay-pane button')).filter(isVisible);
          return all.filter((el) => {
            const tid = (el.getAttribute('data-test-id') || '').toLowerCase();
            if (tid.includes('upsell') || tid.includes('upload') || tid.includes('drive')) return false;
            if (el.closest('bard-sidenav, nav, .uploader-button-container')) return false;
            return Boolean(el.closest('gem-menu, [role="menu"], .cdk-overlay-pane, .mat-mdc-menu-panel') || tid.startsWith('bard-mode-option-'));
          });
        };
        const closeMenus = async () => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await waitFor(() => !document.querySelector('gem-menu'), 240, 30);
          if (document.querySelector('gem-menu')) {
            document.body.click();
            await waitFor(() => !document.querySelector('gem-menu'), 200, 30);
          }
        };
        const waitFor = async (cond, maxMs = 600, stepMs = 30) => {
          const end = Date.now() + maxMs;
          while (Date.now() < end) {
            const val = cond();
            if (val) return val;
            await new Promise((r) => setTimeout(r, stepMs));
          }
          return cond();
        };
        const findBestMatch = (els, terms) => {
          for (const term of terms) {
            if (!term) continue;
            const exact = els.find((el) => {
              const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              return txt === term || txt.replace(/^gemini\\s+/i, '') === term;
            });
            if (exact) return { el: exact, term };
          }
          for (const term of terms) {
            if (!term || term.length < 2) continue;
            const partial = els.find((el) => {
              const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              return txt.length > 0 && txt.length < 160 && txt.includes(term);
            });
            if (partial) return { el: partial, term };
          }
          return null;
        };

        const switcher = findSwitcher();
        if (!switcher) return { ok: false, message: 'Model picker not visible yet. Sign in to Gemini Chat first.' };
        const wantList = (params.modelCandidates || []).map((s) => String(s).toLowerCase());
        const currentBtnTxt = (switcher.innerText || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        const modelAlreadyActive = wantList.some((w) => w.length >= 2 && (currentBtnTxt === w || currentBtnTxt.includes(w)));

        let activeModel = modelAlreadyActive ? (switcher.innerText || '').trim() : null;
        switcher.click();
        let items = await waitFor(() => {
          const n = getMenuNodes();
          return n.length > 0 ? n : null;
        }, 600, 30) || [];
        if (!modelAlreadyActive) {
          const modelItems = items.filter((el) => !/thinking\\s*level|مستوى\\s*التفكير/i.test(el.innerText || el.textContent || ''));
          const modelMatch = findBestMatch(modelItems, wantList);
          if (modelMatch) {
            activeModel = (modelMatch.el.innerText || '').replace(/\\s+/g, ' ').trim();
            modelMatch.el.click();
            await waitFor(() => {
              const sw = findSwitcher();
              const txt = (sw?.innerText || '').toLowerCase();
              return wantList.some((w) => w.length >= 2 && txt.includes(w)) || getMenuNodes().length === 0;
            }, 500, 30);
          } else {
            await closeMenus();
            return { ok: false, message: 'Model "' + (params.modelLabel || wantList[0] || '') + '" not available on your Gemini Chat plan.' };
          }
        }

        let activeThinkingLevel = null;
        const wantLevels = (params.levelCandidates || []).map((s) => String(s).toLowerCase());
        if (wantLevels.length > 0) {
          items = getMenuNodes();
          if (items.length === 0) {
            // Clicking the model radio closed <gem-menu>; reopen to set Thinking Level
            const sw2 = findSwitcher();
            if (sw2) {
              sw2.click();
              items = await waitFor(() => {
                const n = getMenuNodes();
                return n.length > 0 ? n : null;
              }, 600, 30) || [];
            }
          }
          let thinkTrigger = items.find((el) => /thinking\\s*level|مستوى\\s*التفكير/i.test(el.innerText || el.textContent || ''));
          if (thinkTrigger) {
            thinkTrigger.click();
            const subNodes = await waitFor(() => {
              const s = getMenuNodes().filter((el) => {
                const tid = (el.getAttribute('data-test-id') || '').toLowerCase();
                return !tid.startsWith('bard-mode-option-') && !/thinking\\s*level|مستوى\\s*التفكير/i.test(el.innerText || el.textContent || '');
              });
              return s.length > 0 ? s : null;
            }, 600, 30) || [];
            const levelMatch = findBestMatch(subNodes, wantLevels);
            if (levelMatch) {
              activeThinkingLevel = (levelMatch.el.innerText || '').replace(/\\s+/g, ' ').trim();
              if (levelMatch.el.getAttribute('aria-checked') !== 'true') {
                levelMatch.el.click();
                await waitFor(() => !document.querySelector('gem-menu'), 300, 30);
              }
            }
          }
        }
        await closeMenus();
        return { ok: true, message: activeThinkingLevel ? 'Selected ' + activeModel + ' (' + activeThinkingLevel + ')' : 'Selected ' + activeModel, activeModel, activeThinkingLevel };
      })()`, 12_000);

      if (res.ok) {
        managed.lastAppliedSelection = {
          accountId: account.id,
          modelLabel,
          effort: String(effort ?? 'medium').toLowerCase(),
        };
      }
      return res;
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Could not switch Gemini Chat model.',
      };
    }
  }

  async newChat(account: GeminiAccountProfile): Promise<{ ok: boolean; message: string }> {
    if (!this.headless || this.headless.accountId !== account.id) {
      return { ok: true, message: 'Ready for a new Gemini Chat.' };
    }
    try {
      const client = await this.ensureClient(this.headless, 6000);
      const usedSpaClick = await client.eval<boolean>(`(() => {
        const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const iconBtn = Array.from(document.querySelectorAll('[data-test-id*="new-chat" i], a[href="/app"], button, a')).find((el) => {
          if (!isVisible(el)) return false;
          const aria = (el.getAttribute('aria-label') || '').trim();
          const txt = (el.innerText || '').trim();
          const hasEditIcon = Boolean(el.querySelector('mat-icon[data-mat-icon-name="edit_square"], mat-icon[fonticon="edit_square"]'));
          return (
            hasEditIcon ||
            /^(new chat|محادثة جديدة)$/i.test(aria) ||
            /^(new chat|محادثة جديدة)$/i.test(txt) ||
            el.matches('[data-test-id*="new-chat" i]')
          );
        });
        if (iconBtn) { iconBtn.click(); return true; }
        location.href = ${JSON.stringify(GEMINI_APP_URL)};
        return false;
      })()`, 8000);
      if (!usedSpaClick && this.headless) {
        this.headless.lastAppliedSelection = null;
      }
      return { ok: true, message: 'Started a fresh Gemini Chat.' };
    } catch {
      return { ok: false, message: 'Could not start a new Gemini Chat tab.' };
    }
  }

  async signInAccount(account: GeminiAccountProfile): Promise<UnifiedAuthResult> {
    const browser = this.getBrowserInfo();
    if (!browser.installed) {
      return {
        ok: false,
        accountId: account.id,
        message: 'Google Chrome or Microsoft Edge was not found on this computer.',
      };
    }

    // Release any headless profile lock before launching visible sign-in Chrome
    this.activeSignInCanceled = false;
    this.stopSignIn();
    if (this.headless && this.headless.accountId === account.id) {
      const oldHeadless = this.headless;
      this.headless = null;
      await this.gracefulCloseBrowser(oldHeadless);
      await sleep(300);
    }

    let managed: ManagedBrowserProc;
    try {
      managed = await this.spawnManagedBrowser(account.id, true, GEMINI_SIGN_IN_URL);
      this.signInProc = managed;
    } catch (err) {
      return {
        ok: false,
        accountId: account.id,
        message: err instanceof Error ? err.message : 'Could not open browser for sign-in.',
      };
    }

    let detectedEmail: string | null = null;
    let consecutiveAuthPolls = 0;
    const start = Date.now();
    try {
      while (Date.now() - start < SIGN_IN_TIMEOUT_MS && !this.activeSignInCanceled && !this.destroyed) {
        if (managed.proc.exitCode !== null) {
          // User closed the sign-in browser manually — verify if cookies saved before closing!
          await sleep(450);
          const check = await this.probeStatus(account, { spawnIfMissing: true });
          if (check.state === 'ready' || check.state === 'generating') {
            await this.refreshModels(account).catch(() => {});
            return {
              ok: true,
              accountId: account.id,
              email: check.detectedEmail,
              message: `Connected to Gemini Chat${check.detectedEmail ? ` (${check.detectedEmail})` : ''} — running invisibly in background.`,
            };
          }
          this.cb.onAccountDetected?.(account.id, { status: 'signed_out' });
          return {
            ok: false,
            canceled: true,
            accountId: account.id,
            message: 'Sign-in window closed before completing Google sign-in.',
          };
        }

        try {
          const client = await this.ensureClient(managed, 4000);
          const probe = await client.eval<GeminiWebProbe>(PROBE_DOM_SCRIPT, 4000);
          if (isProbeAuthenticated(probe)) {
            consecutiveAuthPolls += 1;
            const acct = parseGoogleAccountAriaLabel(probe.acctLabel ?? '');
            detectedEmail = probe.detectedEmail ?? acct.email ?? detectedEmail;
            if (consecutiveAuthPolls >= 2) {
              // Give Chrome a moment to finish writing session cookies, then close gracefully
              await sleep(1000);
              if (this.signInProc === managed) {
                this.signInProc = null;
              }
              await this.gracefulCloseBrowser(managed);
              await sleep(450);

              // Immediately start invisible headless background worker & discover real models!
              const finalStatus = await this.refreshModels(account);
              const email = finalStatus.detectedEmail ?? detectedEmail;
              if (finalStatus.state === 'ready' || finalStatus.state === 'generating') {
                return {
                  ok: true,
                  accountId: account.id,
                  email,
                  message: `Signed in to Gemini Chat${email ? ` (${email})` : ''} — running invisibly in background.`,
                };
              }
              return {
                ok: true,
                accountId: account.id,
                email: detectedEmail,
                message: `Signed in to Gemini Chat${detectedEmail ? ` (${detectedEmail})` : ''} — background tab is still loading.`,
              };
            }
          } else {
            consecutiveAuthPolls = 0;
          }
        } catch {
          consecutiveAuthPolls = 0;
        }
        await sleep(900);
      }

      if (this.signInProc === managed) {
        this.signInProc = null;
      }
      await this.gracefulCloseBrowser(managed);
      return {
        ok: false,
        canceled: true,
        accountId: account.id,
        message: 'Gemini Chat sign-in timed out or was canceled.',
      };
    } finally {
      if (this.signInProc === managed) {
        this.stopSignIn();
      }
    }
  }

  cancelActivePrompt(): void {
    this.activeCancel = true;
    if (!this.headless?.client || !this.headless.client.isOpen()) return;
    void this.headless.client
      .eval(`(() => {
        const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const btn = Array.from(document.querySelectorAll('button[aria-label*="Stop" i], button[mattooltip*="Stop" i], button[aria-label*="إيقاف"], button.stop-button, button:has(mat-icon[data-mat-icon-name="stop"])')).find(isVisible);
        btn?.click();
      })()`, 2500)
      .catch(() => {});
  }

  async runPrompt(
    args: {
      account: GeminiAccountProfile;
      prompt: string;
      modelLabel?: string;
      effort?: GeminiEffort;
      turnId?: string;
    },
    onEvent?: (evt: AgyStreamEvent) => void,
  ): Promise<GeminiWebPromptResult> {
    const startedAt = Date.now();
    this.activeCancel = false;
    this.promptRunning = true;

    const emit = (evt: Omit<AgyStreamEvent, 'id' | 'timestamp'>) => {
      onEvent?.({
        id: `gweb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        ...evt,
      });
    };

    try {
      emit({ kind: 'meta', text: 'Sending to Gemini Chat...' });
      const managed = await this.ensureHeadless(args.account);
      const client = await this.ensureClient(managed, 10_000);
      const cached = this.discoveredByAccount.get(args.account.id);

      // Fast path: check auth + baseline <model-response> count in one CDP round-trip
      const prep = await client.eval<{
        ok: boolean;
        needsSignIn?: boolean;
        error?: string;
        modelLabel?: string | null;
        detectedEmail?: string | null;
        baseCount?: number;
      }>(`(async () => {
        const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const NAV_SKIP_RE = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task|دردشة|مهمة|الإعدادات)$/i;
        const findSwitcher = () => {
          const direct = document.querySelector('[data-test-id="bard-mode-menu-button"], [data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i], button[aria-label*="أداة اختيار الوضع"]');
          if (direct && isVisible(direct)) return direct;
          const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
          return btns.find((el) => {
            if (el.closest('bard-sidenav, nav')) return false;
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
            const aria = (el.getAttribute('aria-label') || '').trim();
            if (NAV_SKIP_RE.test(txt) || NAV_SKIP_RE.test(aria)) return false;
            return /\\b(helium|neon|hydrogen|carbon|adaptive|gemini\\s+\\d|thinking|fast|pro)\\b|المُ?تكي[ّ]?ف/i.test(txt + ' ' + aria);
          }) || null;
        };
        const url = location.href || '';
        const signInBtn = Array.from(document.querySelectorAll('a, button')).find((el) => {
          const label = (el.textContent || '').replace(/\\s+/g, ' ').trim();
          const aria = (el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
          const href = (el.getAttribute('href') || '').toLowerCase();
          return /^(sign in|log in|تسجيل الدخول)$/i.test(label) || /^(sign in|log in|تسجيل الدخول)$/i.test(aria) || href.includes('accounts.google.com/servicelogin');
        });
        const acctEl = document.querySelector('a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="Google Account:" i], a[aria-label*="حساب Google"], button[aria-label*="حساب Google"], [aria-label*="حساب Google"], img[alt*="Google Account" i], img[alt*="حساب Google"], a[href*="SignOutOptions" i], a[href*="myaccount.google.com" i]');
        const acctLabel = acctEl ? (acctEl.getAttribute('aria-label') || acctEl.getAttribute('title') || acctEl.getAttribute('alt') || '') : '';
        const emailMatch = acctLabel.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/);
        const detectedEmail = emailMatch ? emailMatch[0].toLowerCase() : null;
        const hasAuth = Boolean(detectedEmail || acctEl || document.querySelector('img[src*="googleusercontent.com/a/"]'));
        if (url.includes('accounts.google.com') || signInBtn || !hasAuth) {
          return { ok: false, needsSignIn: true, detectedEmail: null, error: 'Sign in to Gemini Chat once to continue (uses your Gemini Chat quota).' };
        }
        const modelBtn = findSwitcher();
        const modelLabel = modelBtn ? (modelBtn.innerText || modelBtn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : null;
        // Count <model-response> identically to CAPTURE_LATEST_SCRIPT so Turn 2+ never mismatches
        const baseCount = document.querySelectorAll('model-response').length;
        return { ok: true, modelLabel, detectedEmail, baseCount };
      })()`, 8000);

      if (!prep?.ok) {
        if (prep?.needsSignIn) {
          this.cb.onAccountDetected?.(args.account.id, { status: 'signed_out' });
          this.cb.onStatus(
            buildGeminiWebStatus({
              probe: {
                ok: true,
                hasComposer: true,
                hasSignIn: true,
                hasGoogleAccount: false,
                generating: false,
                modelLabel: null,
                thinkingLabel: null,
                acctLabel: '',
                detectedEmail: null,
                bannerText: '',
                url: GEMINI_APP_URL,
                emptyBody: false,
              },
              accountId: args.account.id,
              browserInstalled: true,
              headlessRunning: true,
            }),
          );
        }
        return {
          ok: false,
          markdown: '',
          thought: '',
          model: null,
          needsSignIn: Boolean(prep?.needsSignIn),
          error: prep?.error || 'Sign in to Gemini Chat once to continue.',
          durationMs: Date.now() - startedAt,
        };
      }

      // Only open the model dropdown when the desired model/effort actually changed
      const alreadyMatched = isModelSelectionSatisfied({
        accountId: args.account.id,
        desiredModel: args.modelLabel,
        desiredEffort: args.effort,
        currentModelLabel: prep.modelLabel,
        lastApplied: managed.lastAppliedSelection,
        discoveredModels: cached?.models,
      });
      if (!alreadyMatched && args.modelLabel) {
        await this.selectModel(args.account, args.modelLabel, args.effort).catch(() => {});
      }

      const baseCount = prep.baseCount ?? 0;
      const rawDesired = String(args.modelLabel ?? prep.modelLabel ?? '').toLowerCase();
      const displayModel = rawDesired.includes('neon')
        ? 'Neon'
        : rawDesired.includes('adaptive') || /المُ?تكي[ّ]?ف/.test(rawDesired)
          ? 'Adaptive'
          : rawDesired.includes('helium')
            ? 'Helium'
            : (prep.modelLabel?.split(/[\r\n]+/)[0]?.trim() || 'Gemini Chat');
      const isNeon = /neon/i.test(displayModel);

      // Normalize CRLF -> LF; collapse multi-line insert + click into ONE CDP eval for minimal latency
      const normalizedPrompt = args.prompt.replace(/\r\n/g, '\n');
      let injected: { ok: boolean; error?: string; sentLen?: number } | null = null;

      if (normalizedPrompt.includes('\n')) {
        injected = await client.eval<{ ok: boolean; error?: string; sentLen?: number }>(`(async () => {
          const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
          const findSendBtn = () => {
            const direct = document.querySelector('button.send-button, button[data-test-id*="send" i], button[aria-label*="Send" i], button[mattooltip*="Send" i], button[aria-label*="إرسال"], button:has(mat-icon[data-mat-icon-name="arrow_upward"]), button:has(mat-icon[data-mat-icon-name="send"]), button:has(mat-icon[fonticon="send"])');
            if (direct && isVisible(direct)) return direct;
            const areaBtns = Array.from(document.querySelectorAll('input-area-v2 button, .input-area-container button')).filter(isVisible);
            return areaBtns.find((b) => {
              const icon = b.querySelector('mat-icon');
              const name = (icon?.getAttribute('data-mat-icon-name') || icon?.getAttribute('fonticon') || icon?.textContent || '').trim().toLowerCase();
              return name === 'arrow_upward' || name === 'send';
            }) || null;
          };
          const composer = document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
          if (!composer) return { ok: false, error: 'Gemini Chat composer not found.' };
          composer.focus();
          const text = ${JSON.stringify(normalizedPrompt)};
          if (composer.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(composer, text);
            else composer.value = text;
            composer.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            while (composer.firstChild) composer.removeChild(composer.firstChild);
            for (const line of text.split('\\n')) {
              const p = document.createElement('p');
              if (line.length > 0) p.textContent = line;
              else p.appendChild(document.createElement('br'));
              composer.appendChild(p);
            }
            composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: null }));
            composer.dispatchEvent(new Event('change', { bubbles: true }));
          }
          const sentLen = ((composer.value ?? composer.innerText ?? composer.textContent) || '').trim().length;
          if (sentLen === 0) return { ok: false, error: 'Prompt text could not be inserted into Gemini Chat.' };
          let sendBtn = null;
          for (let i = 0; i < 20; i++) {
            sendBtn = findSendBtn();
            if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') break;
            await new Promise((r) => setTimeout(r, 20));
          }
          if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
            sendBtn.click();
          } else {
            composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          }
          return { ok: true, sentLen };
        })()`, 10_000);
      } else {
        // Focus & clear composer first, then insert single-line text cleanly via CDP Input.insertText
        const focusRes = await client.eval<{ ok: boolean; isTextarea?: boolean; error?: string }>(`(() => {
          const composer = document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
          if (!composer) return { ok: false, error: 'Gemini Chat composer not found.' };
          composer.focus();
          if (composer.tagName === 'TEXTAREA') {
            const text = ${JSON.stringify(normalizedPrompt)};
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(composer, text);
            else composer.value = text;
            composer.dispatchEvent(new Event('input', { bubbles: true }));
            return { ok: true, isTextarea: true };
          }
          document.execCommand('selectAll', false, null);
          document.execCommand('delete', false, null);
          return { ok: true, isTextarea: false };
        })()`, 8000);

        if (!focusRes?.ok) {
          return {
            ok: false,
            markdown: '',
            thought: '',
            model: prep.modelLabel ?? null,
            error: focusRes?.error || 'Gemini Chat composer not found.',
            durationMs: Date.now() - startedAt,
          };
        }

        if (!focusRes.isTextarea) {
          await client.call('Input.insertText', { text: normalizedPrompt }, 8000);
        }

        injected = await client.eval<{ ok: boolean; error?: string; sentLen?: number }>(`(async () => {
          const isVisible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
          const findSendBtn = () => {
            const direct = document.querySelector('button.send-button, button[data-test-id*="send" i], button[aria-label*="Send" i], button[mattooltip*="Send" i], button[aria-label*="إرسال"], button:has(mat-icon[data-mat-icon-name="arrow_upward"]), button:has(mat-icon[data-mat-icon-name="send"]), button:has(mat-icon[fonticon="send"])');
            if (direct && isVisible(direct)) return direct;
            const areaBtns = Array.from(document.querySelectorAll('input-area-v2 button, .input-area-container button')).filter(isVisible);
            return areaBtns.find((b) => {
              const icon = b.querySelector('mat-icon');
              const name = (icon?.getAttribute('data-mat-icon-name') || icon?.getAttribute('fonticon') || icon?.textContent || '').trim().toLowerCase();
              return name === 'arrow_upward' || name === 'send';
            }) || null;
          };
          const composer = document.querySelector('rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
          if (!composer) return { ok: false, error: 'Gemini Chat composer not found.' };
          const sentLen = ((composer.value ?? composer.innerText ?? composer.textContent) || '').trim().length;
          if (sentLen === 0) return { ok: false, error: 'Prompt text could not be inserted into Gemini Chat.' };
          let sendBtn = null;
          for (let i = 0; i < 20; i++) {
            sendBtn = findSendBtn();
            if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') break;
            await new Promise((r) => setTimeout(r, 20));
          }
          if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
            sendBtn.click();
          } else {
            composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          }
          return { ok: true, sentLen };
        })()`, 10_000);
      }

      if (!injected?.ok) {
        return {
          ok: false,
          markdown: '',
          thought: '',
          model: prep.modelLabel ?? null,
          error: injected?.error || 'Could not send message to Gemini Chat.',
          durationMs: Date.now() - startedAt,
        };
      }

      // Immediately advance status past "Sending to Gemini Chat..." so users know the prompt reached Gemini
      emit({
        kind: 'meta',
        text: isNeon
          ? 'Sent · Neon is thinking deeply...'
          : `Sent · Waiting for ${displayModel}...`,
      });

      let prevMarkdown = '';
      let prevThought = '';
      let sawGenerating = false;
      let sawPendingStatus = false;
      let lastThinkingStatus = '';
      let sawNewResponse = false;
      let lastSig = '';
      let stableTicks = 0;

      while (Date.now() - startedAt < STREAM_TIMEOUT_MS) {
        if (this.activeCancel || this.destroyed) {
          return {
            ok: false,
            markdown: prevMarkdown,
            thought: prevThought,
            model: prep.modelLabel ?? null,
            canceled: true,
            error: 'Stopped by user.',
            durationMs: Date.now() - startedAt,
          };
        }

        await sleep(STREAM_POLL_MS);
        const snap = await client.eval<{
          ok: boolean;
          count: number;
          markdown: string;
          thought: string;
          thinkingStatus?: string;
          generating: boolean;
          hasPending?: boolean;
          hasFinishedActions?: boolean;
          bannerText: string;
          detectedEmail: string | null;
        }>(CAPTURE_LATEST_SCRIPT, 8000);

        if (snap.generating) {
          sawGenerating = true;
        }

        const limitHit = detectGeminiRateLimit(snap.bannerText ?? '');
        if (limitHit.limited) {
          void this.cb.onRateLimitHit?.(args.account.id, limitHit.reason || 'Gemini Chat limit reached');
          return {
            ok: false,
            markdown: '',
            thought: prevThought,
            model: prep.modelLabel ?? null,
            rateLimited: true,
            rateLimitReason: limitHit.reason,
            error: limitHit.reason || 'Gemini Chat usage limit reached.',
            durationMs: Date.now() - startedAt,
          };
        }

        if (!sawPendingStatus && (snap.hasPending || snap.generating)) {
          sawPendingStatus = true;
          emit({
            kind: 'meta',
            text: isNeon
              ? 'Neon is thinking deeply...'
              : `${displayModel} is thinking...`,
          });
        }

        const liveHeadline = (snap.thinkingStatus ?? '').trim();
        if (liveHeadline && liveHeadline !== lastThinkingStatus && !prevMarkdown) {
          lastThinkingStatus = liveHeadline;
          emit({ kind: 'meta', text: `${displayModel} · ${liveHeadline}` });
          if (!snap.thought) {
            emit({ kind: 'thought', text: `${prevThought ? '\n' : ''}${liveHeadline}` });
          }
        }

        const curSig = `${snap.markdown.length}:${snap.markdown.slice(-100)}`;
        const isFresh = snap.count > baseCount;
        if (!isFresh) {
          continue;
        }
        sawNewResponse = true;

        const tDelta = computeTextDelta(prevThought, snap.thought);
        if (tDelta) {
          prevThought = snap.thought;
          emit({ kind: 'thought', text: tDelta });
        }

        const mDelta = computeTextDelta(prevMarkdown, snap.markdown);
        if (mDelta) {
          prevMarkdown = snap.markdown;
          emit({ kind: 'text', text: mDelta });
        }

        if (!snap.generating && sawNewResponse && (snap.markdown.length > 0 || snap.thought.length > 0)) {
          if (curSig === lastSig) {
            stableTicks += 1;
          } else {
            lastSig = curSig;
            stableTicks = 1;
          }
          if (
            shouldSettleStream({
              generating: snap.generating,
              sawNewResponse,
              hasContent: snap.markdown.length > 0 || snap.thought.length > 0,
              hasFinishedActions: snap.hasFinishedActions,
              stableTicks,
              sawGenerating,
            })
          ) {
            this.resetIdleTimer(managed);
            // Return immediately — never block the user waiting for an extra post-reply DOM probe
            return {
              ok: true,
              markdown: prevMarkdown || snap.markdown,
              thought: prevThought || snap.thought,
              model: prep.modelLabel ?? args.modelLabel ?? null,
              detectedEmail: prep.detectedEmail ?? args.account.email,
              durationMs: Date.now() - startedAt,
            };
          }
        }
      }

      return {
        ok: prevMarkdown.length > 0,
        markdown: prevMarkdown,
        thought: prevThought,
        model: prep.modelLabel ?? null,
        error: prevMarkdown ? undefined : 'Timed out waiting for Gemini Chat reply.',
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        markdown: '',
        thought: '',
        model: null,
        error: err instanceof Error ? err.message : 'Gemini Chat background error.',
        durationMs: Date.now() - startedAt,
      };
    } finally {
      this.promptRunning = false;
    }
  }
}
