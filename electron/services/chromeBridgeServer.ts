import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import type {
  BridgeStatus,
  GeminiCaptureResult,
  GeminiEffort,
  GeminiInjectResult,
  GeminiModelInfo,
  GeminiStatus,
} from '../../shared/types';
import {
  DEFAULT_GEMINI_MODELS,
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

const EXTENSION_FILES = [
  'manifest.json',
  'background.js',
  'content.js',
  'popup.html',
  'popup.js',
  'README.md',
];

export function syncChromeBridgeExtensionDir(
  sourceDir: string,
  targetDir: string,
  config: { port: number; token: string },
): string {
  fs.mkdirSync(targetDir, { recursive: true });
  if (sourceDir && fs.existsSync(sourceDir) && path.resolve(sourceDir) !== path.resolve(targetDir)) {
    for (const fileName of EXTENSION_FILES) {
      const src = path.join(sourceDir, fileName);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(targetDir, fileName));
      }
    }
  }
  const configPath = path.join(targetDir, 'bridge-config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({ port: config.port, token: config.token }, null, 2),
    'utf8',
  );
  return targetDir;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  timer: NodeJS.Timeout;
}

interface TabStatusProbe {
  ok?: boolean;
  hasTab?: boolean;
  state?: GeminiStatus['state'];
  hasComposer?: boolean;
  hasSignIn?: boolean;
  generating?: boolean;
  modelLabel?: string | null;
  thinkingLabel?: string | null;
  acctLabel?: string;
  detectedEmail?: string | null;
  bannerText?: string;
  url?: string;
  emptyBody?: boolean;
  detail?: string;
}

export class ChromeBridgeServer {
  private wss: WebSocketServer | null = null;
  private clients = new Set<WebSocket>();
  private port: number;
  private token: string;
  private extensionPath: string;
  private lastClientUrl: string | undefined;
  private detectedEmail: string | null = null;
  private detectedModel: string | null = null;
  private detectedThinkingLevel: string | null = null;
  private tabReady = false;
  private discoveredModels: GeminiModelInfo[] = [];
  private discoveredThinkingLevels: string[] = [];
  private lastGeminiStatus: GeminiStatus | null = null;
  private lastProbe: TabStatusProbe | null = null;
  private discovering = false;
  private pending = new Map<string, PendingRpc>();
  private onStatusCb: (status: BridgeStatus) => void;
  private onCapturedCb: (capture: GeminiCaptureResult) => void;
  private onGeminiStatusCb?: (status: GeminiStatus) => void;

  constructor(
    port: number,
    token: string,
    extensionPath: string,
    onStatus: (status: BridgeStatus) => void,
    onCaptured: (capture: GeminiCaptureResult) => void,
    onGeminiStatus?: (status: GeminiStatus) => void,
  ) {
    this.port = port;
    this.token = token;
    this.extensionPath = extensionPath;
    this.onStatusCb = onStatus;
    this.onCapturedCb = onCaptured;
    this.onGeminiStatusCb = onGeminiStatus;
  }

  private buildStatusFromProbe(probe: TabStatusProbe | null): GeminiStatus {
    const mergedModels = mergeGeminiModels(
      this.discoveredModels.length > 0 ? this.discoveredModels : undefined,
    );
    const rawModels = this.discoveredModels.length > 0 ? this.discoveredModels : undefined;
    const rawLevels =
      this.discoveredThinkingLevels.length > 0 ? this.discoveredThinkingLevels : undefined;

    if (this.clients.size === 0) {
      return {
        connector: 'chrome-bridge',
        state: 'disconnected',
        detectedModel: null,
        detectedThinkingLevel: null,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: 'Open Gemini in Chrome/Edge with the TwinPilot extension.',
        detectedEmail: null,
        detectedName: null,
      };
    }

    if (!probe || probe.hasTab === false || probe.state === 'disconnected') {
      return {
        connector: 'chrome-bridge',
        state: 'disconnected',
        detectedModel: null,
        detectedThinkingLevel: null,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: probe?.detail || 'Extension connected — open gemini.google.com/app in your browser.',
        url: probe?.url || this.lastClientUrl,
        detectedEmail: this.detectedEmail,
      };
    }

    const acct = parseGoogleAccountAriaLabel(probe.acctLabel ?? '');
    const email = probe.detectedEmail ?? acct.email ?? this.detectedEmail ?? null;
    if (email) this.detectedEmail = email;
    if (probe.url) this.lastClientUrl = probe.url;
    if (probe.modelLabel !== undefined) this.detectedModel = probe.modelLabel ?? null;

    const thinkingLevel = probe.thinkingLabel
      ? normalizeDiscoveredThinkingToken(probe.thinkingLabel) ?? probe.thinkingLabel
      : this.detectedThinkingLevel;
    if (probe.thinkingLabel) {
      this.detectedThinkingLevel = thinkingLevel ?? null;
    }

    const limitCheck = detectGeminiRateLimit(probe.bannerText ?? '');
    const url = probe.url || this.lastClientUrl || '';

    if (url.includes('accounts.google.com') || url.includes('/signin')) {
      return {
        connector: 'chrome-bridge',
        state: 'signed_out',
        detectedModel: null,
        detectedThinkingLevel: null,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: 'Sign in to Google in your Chrome/Edge Gemini tab.',
        url,
        detectedEmail: null,
        detectedName: null,
      };
    }

    if (probe.emptyBody) {
      return {
        connector: 'chrome-bridge',
        state: 'loading',
        detectedModel: this.detectedModel,
        detectedThinkingLevel: thinkingLevel,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: 'Waiting for Gemini tab to finish loading...',
        url,
        detectedEmail: email,
        detectedName: acct.name,
      };
    }

    if (probe.hasSignIn && !email) {
      return {
        connector: 'chrome-bridge',
        state: 'signed_out',
        detectedModel: null,
        detectedThinkingLevel: null,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: 'Sign in to Gemini in your Chrome/Edge browser tab.',
        url,
        detectedEmail: null,
        detectedName: null,
      };
    }

    if (probe.generating) {
      return {
        connector: 'chrome-bridge',
        state: 'generating',
        detectedModel: this.detectedModel,
        detectedThinkingLevel: thinkingLevel,
        availableModels: mergedModels.map((m) => m.label),
        discoveredModels: rawModels,
        discoveredThinkingLevels: rawLevels,
        detail: 'Gemini is generating a response in your browser...',
        url,
        detectedEmail: email,
        detectedName: acct.name,
        rateLimited: limitCheck.limited,
        rateLimitReason: limitCheck.reason,
      };
    }

    const ready = Boolean(probe.hasComposer && !probe.hasSignIn);
    return {
      connector: 'chrome-bridge',
      state: ready ? 'ready' : 'loading',
      detectedModel: this.detectedModel,
      detectedThinkingLevel: thinkingLevel,
      availableModels: mergedModels.map((m) => m.label),
      discoveredModels: rawModels,
      discoveredThinkingLevels: rawLevels,
      detail: limitCheck.limited
        ? limitCheck.reason || 'Gemini usage limit reached.'
        : ready
          ? `Ready in browser${email ? ` (${email})` : ''}.`
          : 'Waiting for Gemini composer in your browser tab...',
      url,
      detectedEmail: email,
      detectedName: acct.name,
      rateLimited: limitCheck.limited,
      rateLimitReason: limitCheck.reason,
    };
  }

  private applyProbe(probe: TabStatusProbe | null): GeminiStatus {
    this.lastProbe = probe;
    const prevEmail = this.detectedEmail;
    const prevReady = this.tabReady;
    const status = this.buildStatusFromProbe(probe);
    this.tabReady = status.state === 'ready' || status.state === 'generating';
    this.lastGeminiStatus = status;
    this.onGeminiStatusCb?.(status);
    if (prevEmail !== this.detectedEmail || prevReady !== this.tabReady) {
      this.onStatusCb(this.getStatus());
    }
    return status;
  }

  private async refreshStatusAndModels(): Promise<void> {
    if (this.clients.size === 0) return;
    try {
      const status = await this.getGeminiStatus();
      if (status.state === 'ready' && this.discoveredModels.length === 0) {
        await this.refreshModels();
      }
    } catch {
      // ignore initial probe timeout
    }
  }

  start(): void {
    if (this.wss) return;
    try {
      const wss = new WebSocketServer({
        host: '127.0.0.1',
        port: this.port,
      });
      this.wss = wss;

      wss.on('connection', (ws) => {
        let authenticated = false;

        const authTimeout = setTimeout(() => {
          if (!authenticated) ws.close(4001, 'Auth timeout');
        }, 5000);

        ws.on('message', (data) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.type === 'hello') {
            if (msg.token !== this.token) {
              ws.send(JSON.stringify({ type: 'error', message: 'Invalid bridge token' }));
              ws.close(4003, 'Invalid token');
              return;
            }
            authenticated = true;
            clearTimeout(authTimeout);
            this.clients.add(ws);
            if (typeof msg.url === 'string') this.lastClientUrl = msg.url;
            ws.send(JSON.stringify({ type: 'welcome', app: 'TwinPilot', version: '1.5.2' }));
            this.onStatusCb(this.getStatus());
            setTimeout(() => {
              void this.refreshStatusAndModels();
            }, 350);
            return;
          }

          if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
            return;
          }

          if (!authenticated) return;

          if (msg.type === 'response' && typeof msg.id === 'string') {
            const p = this.pending.get(msg.id);
            if (p) {
              clearTimeout(p.timer);
              this.pending.delete(msg.id);
              p.resolve(msg.payload);
            }
            return;
          }

          if (msg.type === 'geminiStatus') {
            const probe: TabStatusProbe = {
              ok: true,
              hasTab: msg.hasTab !== false,
              state: typeof msg.state === 'string' ? (msg.state as GeminiStatus['state']) : undefined,
              hasComposer: Boolean(msg.hasComposer),
              hasSignIn: Boolean(msg.hasSignIn),
              generating: Boolean(msg.generating),
              modelLabel: typeof msg.modelLabel === 'string' ? msg.modelLabel : null,
              thinkingLabel: typeof msg.thinkingLabel === 'string' ? msg.thinkingLabel : null,
              acctLabel: typeof msg.acctLabel === 'string' ? msg.acctLabel : '',
              detectedEmail: typeof msg.detectedEmail === 'string' ? msg.detectedEmail : null,
              bannerText: typeof msg.bannerText === 'string' ? msg.bannerText : '',
              url: typeof msg.url === 'string' ? msg.url : undefined,
              emptyBody: Boolean(msg.emptyBody),
              detail: typeof msg.detail === 'string' ? msg.detail : undefined,
            };
            const st = this.applyProbe(probe);
            if (st.state === 'ready' && this.discoveredModels.length === 0) {
              void this.refreshModels();
            }
            return;
          }

          if (msg.type === 'responseCaptured') {
            const markdown = typeof msg.markdown === 'string' ? msg.markdown : '';
            if (typeof msg.detectedEmail === 'string' && msg.detectedEmail) {
              this.detectedEmail = msg.detectedEmail;
            }
            if (markdown) {
              this.onCapturedCb({
                ok: true,
                markdown,
                message: 'Captured from Chrome/Edge Gemini tab',
                model: typeof msg.model === 'string' ? msg.model : null,
              });
            }
          }
        });

        ws.on('close', () => {
          clearTimeout(authTimeout);
          this.clients.delete(ws);
          if (this.clients.size === 0) {
            this.tabReady = false;
            this.lastProbe = null;
            this.detectedEmail = null;
            const disconnected = this.buildStatusFromProbe(null);
            this.lastGeminiStatus = disconnected;
            this.onGeminiStatusCb?.(disconnected);
          }
          this.onStatusCb(this.getStatus());
        });

        ws.on('error', () => {
          this.clients.delete(ws);
          if (this.clients.size === 0) {
            this.tabReady = false;
            this.lastProbe = null;
          }
          this.onStatusCb(this.getStatus());
        });
      });

      wss.on('error', () => {
        this.wss = null;
        this.onStatusCb(this.getStatus());
      });

      this.onStatusCb(this.getStatus());
    } catch {
      this.wss = null;
    }
  }

  private writeConfigFile(): void {
    try {
      if (this.extensionPath && fs.existsSync(this.extensionPath)) {
        fs.writeFileSync(
          path.join(this.extensionPath, 'bridge-config.json'),
          JSON.stringify({ port: this.port, token: this.token }, null, 2),
          'utf8',
        );
      }
    } catch {
      // ignore if directory not writable
    }
  }

  setExtensionPath(extensionPath: string): void {
    this.extensionPath = extensionPath;
  }

  setToken(newToken: string): BridgeStatus {
    this.token = newToken;
    this.writeConfigFile();
    for (const c of this.clients) {
      c.close(4004, 'Token rotated');
    }
    this.clients.clear();
    this.tabReady = false;
    this.lastProbe = null;
    const status = this.getStatus();
    this.onStatusCb(status);
    return status;
  }

  getPort(): number {
    const addr = this.wss?.address();
    if (addr && typeof addr === 'object') return addr.port;
    return this.port;
  }

  getStatus(): BridgeStatus {
    return {
      running: Boolean(this.wss),
      port: this.getPort(),
      connectedClients: this.clients.size,
      token: this.token,
      extensionPath: this.extensionPath,
      lastClientUrl: this.lastClientUrl,
      detectedEmail: this.detectedEmail,
      tabReady: this.tabReady,
    };
  }

  private callFirstClient<T>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 10_000,
  ): Promise<T> {
    const client = Array.from(this.clients).find((c) => c.readyState === 1);
    if (!client) {
      return Promise.reject(
        new Error('No Chrome/Edge Gemini bridge tab connected. Open gemini.google.com with the TwinPilot extension loaded.'),
      );
    }

    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Bridge RPC "${method}" timed out.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        timer,
      });
      client.send(JSON.stringify({ type: 'rpc', id, method, params }));
    });
  }

  async getGeminiStatus(): Promise<GeminiStatus> {
    if (this.clients.size === 0) {
      const disconnected = this.buildStatusFromProbe(null);
      this.lastGeminiStatus = disconnected;
      return disconnected;
    }
    try {
      const probe = await this.callFirstClient<TabStatusProbe>('getStatus', {}, 3000);
      return this.applyProbe(probe);
    } catch {
      return this.lastGeminiStatus ?? this.buildStatusFromProbe(this.lastProbe);
    }
  }

  async refreshModels(): Promise<GeminiStatus> {
    if (this.clients.size === 0) {
      const st = this.buildStatusFromProbe(null);
      this.onGeminiStatusCb?.(st);
      return st;
    }
    if (this.discovering) {
      return this.lastGeminiStatus ?? this.buildStatusFromProbe(this.lastProbe);
    }
    this.discovering = true;
    try {
      const raw = await this.callFirstClient<{
        ok?: boolean;
        menuItems?: Array<{ title: string; subtitle?: string }>;
        thinkingItems?: string[];
      }>('discoverModels', {}, 8000);
      if (raw && (Array.isArray(raw.menuItems) || Array.isArray(raw.thinkingItems))) {
        const parsed = parseDiscoveredGeminiDom({
          menuItems: raw.menuItems,
          thinkingItems: raw.thinkingItems,
        });
        if (parsed.models.length > 0) {
          this.discoveredModels = parsed.models;
        }
        if (parsed.thinkingLevels.length > 0) {
          this.discoveredThinkingLevels = parsed.thinkingLevels;
        }
      }
    } catch {
      // keep previously cached models if discovery fails
    } finally {
      this.discovering = false;
    }
    const fresh = await this.getGeminiStatus();
    this.onGeminiStatusCb?.(fresh);
    return fresh;
  }

  async injectPrompt(text: string, autoSubmit: boolean): Promise<GeminiInjectResult> {
    try {
      return await this.callFirstClient<GeminiInjectResult>('injectPrompt', { text, autoSubmit });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async selectModel(
    modelLabel: string,
    thinkingLevel: GeminiEffort = 'medium',
  ): Promise<{
    ok: boolean;
    message: string;
    activeModel?: string | null;
    activeThinkingLevel?: string | null;
  }> {
    const modelCandidates = resolveGeminiWebSwitchTarget(
      modelLabel,
      thinkingLevel,
      this.discoveredModels.length > 0 ? this.discoveredModels : undefined,
    );
    const levelCandidates = resolveThinkingLevelSwitchTargets(thinkingLevel);
    try {
      return await this.callFirstClient<{
        ok: boolean;
        message: string;
        activeModel?: string | null;
        activeThinkingLevel?: string | null;
      }>('selectModel', {
        modelLabel,
        modelCandidates,
        thinkingLevel,
        levelCandidates,
      });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async newChat(): Promise<{ ok: boolean; message: string }> {
    try {
      return await this.callFirstClient<{ ok: boolean; message: string }>('newChat', {});
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async captureLatest(): Promise<GeminiCaptureResult> {
    try {
      return await this.callFirstClient<GeminiCaptureResult>('captureLatest', {});
    } catch (err) {
      return {
        ok: false,
        markdown: '',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async askAndWait(args: {
    prompt: string;
    model?: string;
    thinkingLevel?: GeminiEffort;
    newChat?: boolean;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    markdown: string;
    model?: string | null;
    message: string;
    durationMs: number;
  }> {
    const start = Date.now();
    if (this.clients.size === 0) {
      return {
        ok: false,
        markdown: '',
        message: 'No Chrome/Edge Gemini bridge tab is connected.',
        durationMs: Date.now() - start,
      };
    }

    if (args.newChat) {
      await this.newChat();
      await new Promise((r) => setTimeout(r, 1500));
    }

    if (args.model) {
      await this.selectModel(args.model, args.thinkingLevel ?? 'medium');
      await new Promise((r) => setTimeout(r, 250));
    }

    const beforeCap = await this.captureLatest();
    const beforeSig =
      beforeCap.ok && beforeCap.markdown
        ? `${beforeCap.markdown.length}:${beforeCap.markdown.slice(-120)}`
        : '';

    const injectRes = await this.injectPrompt(args.prompt, true);
    if (!injectRes.ok) {
      return {
        ok: false,
        markdown: '',
        message: injectRes.message,
        durationMs: Date.now() - start,
      };
    }

    const timeoutMs = args.timeoutMs ?? 180_000;
    let sawGenerating = false;
    let pendingSig = '';
    let stableCount = 0;

    while (Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 1200));
      const st = await this.getGeminiStatus();
      if (st.state === 'signed_out') {
        return {
          ok: false,
          markdown: '',
          message: 'Gemini browser tab is signed out.',
          durationMs: Date.now() - start,
        };
      }
      if (st.state === 'generating') {
        sawGenerating = true;
        pendingSig = '';
        stableCount = 0;
        continue;
      }
      const cap = await this.captureLatest();
      if (!cap.ok || !cap.markdown) continue;
      const sig = `${cap.markdown.length}:${cap.markdown.slice(-120)}`;
      if (!sawGenerating && sig === beforeSig) continue;
      if (sig === pendingSig) {
        stableCount += 1;
      } else {
        pendingSig = sig;
        stableCount = 1;
      }
      if (stableCount >= 2) {
        this.onCapturedCb(cap);
        return {
          ok: true,
          markdown: cap.markdown,
          model: cap.model ?? args.model ?? null,
          message: 'Completed',
          durationMs: Date.now() - start,
        };
      }
    }

    return {
      ok: false,
      markdown: '',
      message: `Timed out waiting for Chrome/Edge Gemini reply after ${Math.round(timeoutMs / 1000)}s.`,
      durationMs: Date.now() - start,
    };
  }

  getDefaultModels(): GeminiModelInfo[] {
    return DEFAULT_GEMINI_MODELS;
  }

  stop(): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
    }
    this.pending.clear();
    for (const c of this.clients) {
      c.close();
    }
    this.clients.clear();
    this.tabReady = false;
    this.wss?.close();
    this.wss = null;
  }
}
