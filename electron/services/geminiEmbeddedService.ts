import { BrowserWindow, shell } from 'electron';
import type {
  BoundsRect,
  GeminiAccountProfile,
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

export { normalizeDiscoveredThinkingToken, parseDiscoveredGeminiDom };

const GEMINI_URL = 'https://gemini.google.com/app';

interface ProfileEntry {
  profile: GeminiAccountProfile;
  window: BrowserWindow;
}

export interface GeminiEmbeddedCallbacks {
  onStatus: (status: GeminiStatus) => void;
  onCaptured: (capture: GeminiCaptureResult) => void;
  onAccountDetected?: (
    accountId: string,
    info: { email?: string | null; status?: GeminiAccountProfile['status'] },
  ) => void;
  onRateLimitHit?: (accountId: string, reason: string) => Promise<GeminiAccountProfile | null>;
}

export class GeminiEmbeddedService {
  private windows = new Map<string, ProfileEntry>();
  private activeProfile: GeminiAccountProfile;
  private destroying = false;
  private autoWatchEnabled = false;
  private hostVisible = true;
  private autoWatchTimer: NodeJS.Timeout | null = null;
  private lastStatusKey = '';
  private lastAccountKey = '';
  private lastSeenSignature = '';
  private pendingSignature = '';
  private stableTicks = 0;
  private awaitingNewResponse = false;
  private baselineSignature = '';
  private wasGenerating = false;
  private discoveredModelsByAccount = new Map<string, GeminiModelInfo[]>();
  private discoveredThinkingLevelsByAccount = new Map<string, string[]>();
  private discoveringAccountIds = new Set<string>();
  private cb: GeminiEmbeddedCallbacks;

  constructor(
    _mainWindow: BrowserWindow,
    initialProfile: GeminiAccountProfile,
    callbacks: GeminiEmbeddedCallbacks,
  ) {
    this.activeProfile = initialProfile;
    this.cb = callbacks;
  }

  getActiveAccountId(): string {
    return this.activeProfile.id;
  }

  private getActiveWindow(): BrowserWindow | null {
    const win = this.windows.get(this.activeProfile.id)?.window ?? null;
    return win && !win.isDestroyed() ? win : null;
  }

  ensureWindow(profile: GeminiAccountProfile = this.activeProfile): BrowserWindow {
    const existing = this.windows.get(profile.id);
    if (existing && !existing.window.isDestroyed()) {
      existing.profile = profile;
      return existing.window;
    }

    const win = new BrowserWindow({
      show: false,
      skipTaskbar: true,
      width: 1120,
      height: 820,
      title: `Gemini Background View — ${profile.label}`,
      backgroundColor: '#121518',
      autoHideMenuBar: true,
      webPreferences: {
        partition: profile.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true,
      },
    });

    // Keep background worker alive if the user closes the optional troubleshooting window
    win.on('close', (e) => {
      if (!this.destroying) {
        e.preventDefault();
        win.setSkipTaskbar(true);
        win.hide();
      }
    });

    // Handle Google OAuth popup windows inside the SAME isolated account partition
    win.webContents.setWindowOpenHandler(({ url }) => {
      const isGoogleAuth =
        url.includes('accounts.google.') ||
        url.includes('gemini.google.') ||
        url.includes('myaccount.google.');
      if (isGoogleAuth) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 680,
            title: `Sign in with Google — ${profile.label}`,
            backgroundColor: '#121518',
            autoHideMenuBar: true,
            webPreferences: {
              partition: profile.partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });

    win.webContents.on('did-start-loading', () => {
      if (this.activeProfile.id !== profile.id) return;
      this.cb.onStatus({
        connector: 'embedded',
        state: 'loading',
        detectedModel: null,
        availableModels: [],
        detail: `Loading ${profile.label}...`,
        url: win.webContents.getURL(),
        activeAccountId: profile.id,
        detectedEmail: profile.email,
      });
    });

    win.webContents.on('did-finish-load', () => {
      if (this.activeProfile.id === profile.id) {
        void this.emitCurrentStatus();
      }
    });

    win.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
      if (errorCode === -3 || this.activeProfile.id !== profile.id) return;
      this.cb.onStatus({
        connector: 'embedded',
        state: 'unavailable',
        detectedModel: null,
        availableModels: [],
        detail: `Load error (${errorCode}): ${errorDescription}`,
        url: validatedURL,
        activeAccountId: profile.id,
        detectedEmail: profile.email,
      });
    });

    void win.loadURL(GEMINI_URL);
    this.windows.set(profile.id, { profile, window: win });
    return win;
  }

  ensureView(profile: GeminiAccountProfile = this.activeProfile): BrowserWindow {
    return this.ensureWindow(profile);
  }

  showWindow(): void {
    const win = this.ensureWindow(this.activeProfile);
    if (win.isDestroyed()) return;
    win.setSkipTaskbar(false);
    win.show();
    win.focus();
  }

  hideWindow(): void {
    const win = this.getActiveWindow();
    if (!win) return;
    win.setSkipTaskbar(true);
    win.hide();
  }

  setHostVisible(visible: boolean): void {
    this.hostVisible = visible;
    if (visible) {
      this.wakePoll(800);
    } else if (!this.awaitingNewResponse && !this.wasGenerating) {
      this.clearWatchTimer();
    }
  }

  private clearWatchTimer(): void {
    if (this.autoWatchTimer) {
      clearTimeout(this.autoWatchTimer);
      this.autoWatchTimer = null;
    }
  }

  private wakePoll(delayMs = 1500): void {
    if (!this.autoWatchEnabled || this.destroying) return;
    this.clearWatchTimer();
    this.autoWatchTimer = setTimeout(() => {
      void this.runWatchTick();
    }, delayMs);
  }

  private emitAccountIfChanged(
    accountId: string,
    info: { email?: string | null; status?: GeminiAccountProfile['status'] },
  ): void {
    const key = `${accountId}|${info.email ?? ''}|${info.status ?? ''}`;
    if (key === this.lastAccountKey) return;
    this.lastAccountKey = key;
    this.cb.onAccountDetected?.(accountId, info);
  }

  private emitStatusIfChanged(status: GeminiStatus, force = false): void {
    const key = `${status.state}|${status.detectedModel ?? ''}|${status.detectedThinkingLevel ?? ''}|${status.detectedEmail ?? ''}|${status.activeAccountId ?? ''}|${Boolean(status.rateLimited)}|${status.discoveredModels?.length ?? 0}|${status.discoveredThinkingLevels?.length ?? 0}`;
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.cb.onStatus(status);
  }

  switchAccount(profile: GeminiAccountProfile): void {
    const prevId = this.activeProfile.id;
    this.activeProfile = profile;
    // Keep only ONE hidden Chromium renderer alive in RAM at a time.
    if (prevId !== profile.id) {
      this.removeAccountView(prevId);
    }
    this.discoveredModelsByAccount.delete(profile.id);
    this.discoveredThinkingLevelsByAccount.delete(profile.id);
    this.lastStatusKey = '';
    this.lastAccountKey = '';
    this.lastSeenSignature = '';
    this.pendingSignature = '';
    this.stableTicks = 0;
    this.awaitingNewResponse = false;
    this.wasGenerating = false;
    this.ensureWindow(profile);
    void this.emitCurrentStatus(true);
    this.wakePoll(1500);
  }

  removeAccountView(accountId: string): void {
    const entry = this.windows.get(accountId);
    if (!entry) return;
    try {
      if (!entry.window.isDestroyed()) {
        entry.window.destroy();
      }
    } catch {
      // ignore
    }
    this.windows.delete(accountId);
  }

  setBounds(_bounds: BoundsRect | null): void {
    // No-op in v1.2.0: Gemini runs in a hidden background BrowserWindow.
  }

  setOverlayOpen(_open: boolean): void {
    // No-op in v1.2.0: hidden BrowserWindow never clips HTML drawers/modals.
  }

  reload(): void {
    this.getActiveWindow()?.webContents.reload();
  }

  newChat(): void {
    const win = this.ensureWindow(this.activeProfile);
    void win.loadURL(GEMINI_URL);
  }

  goHome(): void {
    const win = this.ensureWindow(this.activeProfile);
    void win.loadURL(GEMINI_URL);
  }

  openDevTools(): void {
    this.showWindow();
    this.getActiveWindow()?.webContents.openDevTools({ mode: 'detach' });
  }

  async getStatus(): Promise<GeminiStatus> {
    const profile = this.activeProfile;
    const view = this.getActiveWindow();
    if (!view) {
      const cachedModels = this.discoveredModelsByAccount.get(profile.id);
      const cachedLevels = this.discoveredThinkingLevelsByAccount.get(profile.id);
      const models = mergeGeminiModels(cachedModels);
      return {
        connector: 'embedded',
        state: 'disconnected',
        detectedModel: null,
        availableModels: models.map((m) => m.label),
        discoveredModels: cachedModels && cachedModels.length > 0 ? cachedModels : undefined,
        discoveredThinkingLevels: cachedLevels && cachedLevels.length > 0 ? cachedLevels : undefined,
        detail: `${profile.label} is starting in the background.`,
        activeAccountId: profile.id,
        detectedEmail: profile.email,
      };
    }

    const url = view.webContents.getURL();
    if (url.includes('accounts.google.com') || url.includes('signin')) {
      this.cb.onAccountDetected?.(profile.id, { status: 'signed_out' });
      return {
        connector: 'embedded',
        state: 'signed_out',
        detectedModel: null,
        availableModels: [],
        detail: `Sign in to activate ${profile.label}.`,
        url,
        activeAccountId: profile.id,
        detectedEmail: profile.email,
      };
    }

    try {
      const probe = (await view.webContents.executeJavaScript(`
        (() => {
          const emptyBody = !document.body || document.body.childElementCount === 0;
          const composer = document.querySelector('rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea[aria-label*="prompt" i], textarea[placeholder*="Ask Gemini" i]');
          const signInBtn = Array.from(document.querySelectorAll('a, button')).find(el => {
            const label = (el.textContent || el.getAttribute('aria-label') || '').trim();
            const href = (el.getAttribute('href') || '').toLowerCase();
            return /^sign in$/i.test(label) || href.includes('accounts.google.com/servicelogin');
          });
          const stopBtn = document.querySelector('button[aria-label*="Stop" i], button[mattooltip*="Stop" i]');
          const findSwitcher = () => {
            const direct = document.querySelector(
              '[data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i]'
            );
            if (direct) return direct;
            const navSkip = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task)$/i;
            const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
            return btns.find(el => {
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) return false;
              if (el.closest('bard-sidenav, nav')) return false;
              const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              if (navSkip.test(txt) || navSkip.test(aria)) return false;
              return /\\b(helium|neon|hydrogen|carbon|gemini\\s+\\d|thinking|fast|pro)\\b/i.test(txt + ' ' + aria);
            }) || null;
          };
          const modelBtn = findSwitcher();
          const modelLabel = modelBtn ? (modelBtn.innerText || modelBtn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : null;
          const thinkBtn = document.querySelector(
            'button[aria-label*="thinking" i], [data-test-id*="thinking" i] button, [data-test-id*="thinking" i], button[aria-label*="reasoning" i], button[aria-label*="effort" i]'
          );
          const thinkingLabel = thinkBtn ? (thinkBtn.innerText || thinkBtn.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 48) : null;
          const acctEl = document.querySelector('a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="Google Account:" i], img[alt*="Google Account" i]');
          const acctLabel = acctEl ? (acctEl.getAttribute('aria-label') || acctEl.getAttribute('title') || acctEl.getAttribute('alt') || '') : '';
          const bannerEl = document.querySelector('[role="alert"], .quota-banner, .limit-banner, .snackbar-container, mat-snack-bar-container');
          const bannerText = bannerEl ? (bannerEl.innerText || '').trim().slice(0, 400) : '';
          return {
            hasComposer: Boolean(composer),
            hasSignIn: Boolean(signInBtn),
            generating: Boolean(stopBtn),
            modelLabel,
            thinkingLabel,
            acctLabel,
            bannerText,
            url: location.href,
            emptyBody
          };
        })();
      `)) as {
        hasComposer: boolean;
        hasSignIn: boolean;
        generating: boolean;
        modelLabel: string | null;
        thinkingLabel: string | null;
        acctLabel: string;
        bannerText: string;
        url: string;
        emptyBody: boolean;
      };

      const acct = parseGoogleAccountAriaLabel(probe.acctLabel);
      const limitCheck = detectGeminiRateLimit(probe.bannerText);
      const detectedEmail = acct.email ?? profile.email ?? null;
      if (detectedEmail && detectedEmail !== profile.email) {
        this.activeProfile = { ...this.activeProfile, email: detectedEmail };
      }

      const rawDiscoveredModels = this.discoveredModelsByAccount.get(profile.id);
      const rawDiscoveredLevels = this.discoveredThinkingLevelsByAccount.get(profile.id);
      const discoveredModels = mergeGeminiModels(rawDiscoveredModels);
      const detectedThinkingLevel = probe.thinkingLabel
        ? normalizeDiscoveredThinkingToken(probe.thinkingLabel) ?? probe.thinkingLabel
        : null;

      if (probe.emptyBody) {
        return {
          connector: 'embedded',
          state: 'loading',
          detectedModel: probe.modelLabel,
          detectedThinkingLevel,
          availableModels: discoveredModels.map((m) => m.label),
          discoveredModels: rawDiscoveredModels?.length ? rawDiscoveredModels : undefined,
          discoveredThinkingLevels: rawDiscoveredLevels?.length ? rawDiscoveredLevels : undefined,
          detail: 'Waiting for Gemini App UI...',
          url: probe.url,
          activeAccountId: profile.id,
          detectedEmail,
          detectedName: acct.name,
        };
      }

      if (probe.hasSignIn && !acct.email) {
        this.emitAccountIfChanged(profile.id, { status: 'signed_out' });
        return {
          connector: 'embedded',
          state: 'signed_out',
          detectedModel: null,
          detectedThinkingLevel: null,
          availableModels: discoveredModels.map((m) => m.label),
          discoveredModels: rawDiscoveredModels?.length ? rawDiscoveredModels : undefined,
          discoveredThinkingLevels: rawDiscoveredLevels?.length ? rawDiscoveredLevels : undefined,
          detail: `Sign in with Google to connect ${profile.label}.`,
          url: probe.url,
          activeAccountId: profile.id,
          detectedEmail: null,
          detectedName: null,
        };
      }

      if ((probe.hasComposer && !probe.hasSignIn) || acct.email) {
        this.emitAccountIfChanged(profile.id, {
          email: acct.email,
          status: limitCheck.limited ? 'rate_limited' : 'signed_in',
        });
      }

      if (probe.generating) {
        return {
          connector: 'embedded',
          state: 'generating',
          detectedModel: probe.modelLabel,
          detectedThinkingLevel,
          availableModels: discoveredModels.map((m) => m.label),
          discoveredModels: rawDiscoveredModels?.length ? rawDiscoveredModels : undefined,
          discoveredThinkingLevels: rawDiscoveredLevels?.length ? rawDiscoveredLevels : undefined,
          detail: 'Gemini is generating a response...',
          url: probe.url,
          activeAccountId: profile.id,
          detectedEmail,
          detectedName: acct.name,
          rateLimited: limitCheck.limited,
          rateLimitReason: limitCheck.reason,
        };
      }

      if (probe.hasComposer && !probe.hasSignIn && !this.discoveredModelsByAccount.has(profile.id)) {
        void this.discoverAvailableModels(profile.id);
      }

      return {
        connector: 'embedded',
        state: probe.hasComposer && !probe.hasSignIn ? 'ready' : 'loading',
        detectedModel: probe.modelLabel,
        detectedThinkingLevel,
        availableModels: discoveredModels.map((m) => m.label),
        discoveredModels: rawDiscoveredModels?.length ? rawDiscoveredModels : undefined,
        discoveredThinkingLevels: rawDiscoveredLevels?.length ? rawDiscoveredLevels : undefined,
        detail: limitCheck.limited
          ? limitCheck.reason || 'Gemini usage limit reached.'
          : probe.hasComposer && !probe.hasSignIn
            ? `Ready${detectedEmail ? ` (${detectedEmail})` : ''}.`
            : 'Waiting for Gemini composer...',
        url: probe.url,
        activeAccountId: profile.id,
        detectedEmail,
        detectedName: acct.name,
        rateLimited: limitCheck.limited,
        rateLimitReason: limitCheck.reason,
      };
    } catch {
      return {
        connector: 'embedded',
        state: 'loading',
        detectedModel: null,
        availableModels: DEFAULT_GEMINI_MODELS.map((m) => m.label),
        detail: 'Connecting to Gemini web view...',
        url,
        activeAccountId: profile.id,
        detectedEmail: profile.email,
      };
    }
  }

  private async emitCurrentStatus(force = false): Promise<void> {
    const status = await this.getStatus();
    this.emitStatusIfChanged(status, force);
  }

  async injectPrompt(text: string, autoSubmit: boolean): Promise<GeminiInjectResult> {
    const view = this.ensureWindow(this.activeProfile);
    if (!view || view.isDestroyed()) {
      return { ok: false, message: 'Gemini background worker is not ready yet.' };
    }
    try {
      view.webContents.setBackgroundThrottling(false);
    } catch {
      // ignore
    }

    // Wait briefly for Gemini web UI to finish cold loading after boot or account switch.
    const readyDeadline = Date.now() + 8000;
    while (Date.now() < readyDeadline) {
      const st = await this.getStatus();
      if (st.state === 'signed_out') {
        try {
          view.webContents.setBackgroundThrottling(true);
        } catch {
          // ignore
        }
        return {
          ok: false,
          message: `Sign in to Gemini in Settings (${this.activeProfile.label}) before sending a prompt.`,
        };
      }
      if (st.state === 'ready' || st.state === 'generating') break;
      await delay(400);
    }

    if (autoSubmit) {
      try {
        const existing = await this.captureLatestResponse();
        this.baselineSignature =
          existing.ok && existing.markdown
            ? `${existing.markdown.length}:${existing.markdown.slice(-120)}`
            : '';
      } catch {
        this.baselineSignature = '';
      }
      this.awaitingNewResponse = true;
      this.pendingSignature = '';
      this.stableTicks = 0;
      this.wasGenerating = false;
      this.wakePoll(1500);
    }
    const serialized = JSON.stringify(text);
    const submitFlag = autoSubmit ? 'true' : 'false';

    try {
      return (await view.webContents.executeJavaScript(`
        (async () => {
          const promptText = ${serialized};
          const autoSubmit = ${submitFlag};
          const composer = document.querySelector(
            'rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea'
          );
          if (!composer) {
            return { ok: false, message: 'Could not find Gemini composer box. Ensure you are signed in.' };
          }
          composer.focus();
          if (composer.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(composer, promptText);
            else composer.value = promptText;
            composer.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            document.execCommand('selectAll', false, null);
            const inserted = document.execCommand('insertText', false, promptText);
            if (!inserted) {
              composer.textContent = promptText;
              composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText, inputType: 'insertText' }));
            }
          }
          if (!autoSubmit) {
            return { ok: true, submitted: false, message: 'Prompt inserted into Gemini composer.' };
          }
          await new Promise(r => setTimeout(r, 180));
          const sendBtn = document.querySelector(
            'button[aria-label*="Send" i], button.send-button, button[mattooltip*="Send" i]'
          );
          if (sendBtn && !sendBtn.disabled) {
            sendBtn.click();
            return { ok: true, submitted: true, message: 'Prompt sent to Gemini App.' };
          }
          return { ok: true, submitted: false, message: 'Prompt inserted. Press Enter in Gemini to send.' };
        })();
      `)) as GeminiInjectResult;
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async discoverAvailableModels(accountId = this.activeProfile.id): Promise<GeminiModelInfo[]> {
    if (this.discoveringAccountIds.has(accountId)) {
      return mergeGeminiModels(this.discoveredModelsByAccount.get(accountId));
    }
    const entry = this.windows.get(accountId);
    const view = entry && !entry.window.isDestroyed() ? entry.window : null;
    if (!view) return DEFAULT_GEMINI_MODELS;

    this.discoveringAccountIds.add(accountId);
    try {
      const raw = (await view.webContents.executeJavaScript(`
        (async () => {
          const isVisible = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };
          const navSkip = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task)$/i;
          const findSwitcher = () => {
            const direct = document.querySelector(
              '[data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i]'
            );
            if (direct && isVisible(direct)) return direct;
            const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
            return btns.find(el => {
              if (el.closest('bard-sidenav, nav')) return false;
              const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              if (navSkip.test(txt) || navSkip.test(aria)) return false;
              return /\\b(helium|neon|hydrogen|carbon|gemini\\s+\\d|thinking|fast|pro)\\b/i.test(txt + ' ' + aria);
            }) || null;
          };
          const findThinkingBtn = () => {
            const direct = document.querySelector(
              'button[aria-label*="thinking" i], [data-test-id*="thinking" i] button, [data-test-id*="thinking" i], button[aria-label*="reasoning" i], button[aria-label*="effort" i]'
            );
            if (direct && isVisible(direct) && !direct.closest('bard-sidenav, nav')) return direct;
            return null;
          };
          const closeMenus = async () => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            document.body.click();
            await new Promise(r => setTimeout(r, 100));
          };

          const menuItems = [];
          const thinkingItems = [];
          const switcher = findSwitcher();
          if (switcher) {
            switcher.click();
            await new Promise(r => setTimeout(r, 320));
            const overlay = document.querySelector('.cdk-overlay-container') || document.body;
            const nodes = Array.from(overlay.querySelectorAll(
              '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button'
            )).filter(isVisible);
            for (const el of nodes) {
              const lines = (el.innerText || el.textContent || '')
                .split('\\n')
                .map(s => s.trim())
                .filter(Boolean);
              if (!lines.length) continue;
              menuItems.push({ title: lines[0], subtitle: lines[1] || '' });
            }
            await closeMenus();
          }

          // Collect visible thinking-level pills or dedicated thinking-level menu items
          const inlineLevelEls = Array.from(document.querySelectorAll('button, [role="radio"], [role="tab"], [role="option"]')).filter(isVisible);
          for (const el of inlineLevelEls) {
            if (el.closest('bard-sidenav, nav')) continue;
            const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
            if (/^(off|none|minimal|min|low|medium|balanced|high|xhigh|extra\\s*high|max|dynamic)$/i.test(txt)) {
              thinkingItems.push(txt);
            }
          }

          const thinkBtn = findThinkingBtn();
          if (thinkBtn && thinkBtn !== switcher) {
            thinkBtn.click();
            await new Promise(r => setTimeout(r, 260));
            const overlay = document.querySelector('.cdk-overlay-container') || document.body;
            const nodes = Array.from(overlay.querySelectorAll(
              '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button'
            )).filter(isVisible);
            for (const el of nodes) {
              const line = (el.innerText || el.textContent || '').split('\\n').map(s => s.trim()).filter(Boolean)[0] || '';
              if (line) thinkingItems.push(line);
            }
            await closeMenus();
          }

          return { menuItems, thinkingItems };
        })();
      `)) as {
        menuItems: Array<{ title: string; subtitle: string }>;
        thinkingItems: string[];
      };

      const parsed = parseDiscoveredGeminiDom(raw);
      if (parsed.models.length > 0) {
        this.discoveredModelsByAccount.set(accountId, parsed.models);
      }
      if (parsed.thinkingLevels.length > 0) {
        this.discoveredThinkingLevelsByAccount.set(accountId, parsed.thinkingLevels);
      }
      if (
        (parsed.models.length > 0 || parsed.thinkingLevels.length > 0) &&
        this.activeProfile.id === accountId
      ) {
        void this.emitCurrentStatus(true);
      }
      return mergeGeminiModels(this.discoveredModelsByAccount.get(accountId));
    } catch {
      return DEFAULT_GEMINI_MODELS;
    } finally {
      this.discoveringAccountIds.delete(accountId);
    }
  }

  async refreshModels(accountId = this.activeProfile.id): Promise<GeminiStatus> {
    this.discoveredModelsByAccount.delete(accountId);
    this.discoveredThinkingLevelsByAccount.delete(accountId);
    const status = await this.getStatus();
    if (status.state === 'ready') {
      await this.discoverAvailableModels(accountId);
      const updated = await this.getStatus();
      this.emitStatusIfChanged(updated, true);
      return updated;
    }
    this.emitStatusIfChanged(status, true);
    return status;
  }

  async selectModel(
    modelLabel: string,
    thinkingLevel: GeminiEffort = 'medium',
  ): Promise<{ ok: boolean; message: string; activeModel?: string | null; activeThinkingLevel?: string | null }> {
    const view = this.getActiveWindow();
    if (!view) {
      return { ok: false, message: 'Gemini background worker is not ready.' };
    }
    const discovered = this.discoveredModelsByAccount.get(this.activeProfile.id);
    const modelCandidates = resolveGeminiWebSwitchTarget(modelLabel, thinkingLevel, discovered);
    const levelCandidates = resolveThinkingLevelSwitchTargets(thinkingLevel);
    const targetList = JSON.stringify(modelCandidates);
    const levelList = JSON.stringify(levelCandidates);
    try {
      return (await view.webContents.executeJavaScript(`
        (async () => {
          const wantList = ${targetList};
          const wantLevels = ${levelList};
          const isVisible = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };
          const navSkip = /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task)$/i;
          const findSwitcher = () => {
            const direct = document.querySelector(
              '[data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i]'
            );
            if (direct && isVisible(direct)) return direct;
            const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
            return btns.find(el => {
              if (el.closest('bard-sidenav, nav')) return false;
              const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              if (navSkip.test(txt) || navSkip.test(aria)) return false;
              return /\\b(helium|neon|hydrogen|carbon|gemini\\s+\\d|thinking|fast|pro)\\b/i.test(txt + ' ' + aria);
            }) || null;
          };
          const findThinkingBtn = () => {
            const direct = document.querySelector(
              'button[aria-label*="thinking" i], [data-test-id*="thinking" i] button, [data-test-id*="thinking" i], button[aria-label*="reasoning" i], button[aria-label*="effort" i]'
            );
            if (direct && isVisible(direct) && !direct.closest('bard-sidenav, nav')) return direct;
            return null;
          };
          const findBestMatch = (els, terms) => {
            for (const term of terms) {
              const exact = els.find(el => {
                const line = (el.innerText || el.textContent || '').split('\\n').map(s => s.trim()).filter(Boolean)[0] || '';
                const low = line.toLowerCase();
                return low === term || low.replace(/^gemini\\s+/i, '') === term;
              });
              if (exact) return { el: exact, term };
            }
            for (const term of terms) {
              const partial = els.find(el => {
                const txt = (el.innerText || el.textContent || '').toLowerCase();
                return txt.length > 0 && txt.length < 160 && txt.includes(term);
              });
              if (partial) return { el: partial, term };
            }
            return null;
          };
          const closeMenus = async () => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            document.body.click();
            await new Promise(r => setTimeout(r, 100));
          };

          const switcher = findSwitcher();
          if (!switcher) {
            return { ok: false, message: 'Model picker not visible yet. Sign in to Gemini first.' };
          }
          switcher.click();
          await new Promise(r => setTimeout(r, 260));
          const overlay = document.querySelector('.cdk-overlay-container') || document.body;
          const items = Array.from(overlay.querySelectorAll(
            '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button, button'
          )).filter(isVisible);

          const modelMatch = findBestMatch(items, wantList);
          let activeModel = null;
          let matchedTerm = '';
          if (modelMatch) {
            matchedTerm = modelMatch.term;
            activeModel = (modelMatch.el.innerText || '').trim().split('\\n')[0];
            modelMatch.el.click();
            await new Promise(r => setTimeout(r, 200));
          } else {
            await closeMenus();
            return { ok: false, message: 'Model option "' + (wantList[0] || '') + '" not found.' };
          }

          // Step 2: Select native Thinking Level when present (either inside open menu or dedicated trigger)
          let activeThinkingLevel = null;
          if (wantLevels.length > 0) {
            const afterOverlay = document.querySelector('.cdk-overlay-container');
            const afterItems = afterOverlay
              ? Array.from(afterOverlay.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], button')).filter(isVisible)
              : [];
            let levelMatch = findBestMatch(afterItems, wantLevels);
            if (!levelMatch) {
              const inlineControls = Array.from(document.querySelectorAll('button, [role="radio"], [role="tab"]')).filter(el => {
                if (!isVisible(el) || el.closest('bard-sidenav, nav')) return false;
                const line = (el.innerText || '').trim().toLowerCase();
                return /^(off|none|minimal|min|low|medium|balanced|high|xhigh|extra\\s*high|max|dynamic)$/.test(line);
              });
              levelMatch = findBestMatch(inlineControls, wantLevels);
            }
            if (!levelMatch) {
              const thinkBtn = findThinkingBtn();
              if (thinkBtn && thinkBtn !== switcher) {
                thinkBtn.click();
                await new Promise(r => setTimeout(r, 220));
                const tOverlay = document.querySelector('.cdk-overlay-container') || document.body;
                const tItems = Array.from(tOverlay.querySelectorAll(
                  '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button'
                )).filter(isVisible);
                levelMatch = findBestMatch(tItems, wantLevels);
              }
            }
            if (levelMatch) {
              activeThinkingLevel = (levelMatch.el.innerText || '').trim().split('\\n')[0];
              levelMatch.el.click();
              await new Promise(r => setTimeout(r, 140));
            }
          }

          await closeMenus();
          return {
            ok: true,
            message: activeThinkingLevel
              ? 'Switched Gemini model (' + matchedTerm + ') and thinking level (' + activeThinkingLevel + ')'
              : 'Switched Gemini model (' + matchedTerm + ')',
            activeModel,
            activeThinkingLevel
          };
        })();
      `)) as { ok: boolean; message: string; activeModel?: string | null; activeThinkingLevel?: string | null };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async captureLatestResponse(): Promise<GeminiCaptureResult> {
    const view = this.getActiveWindow();
    if (!view) {
      return { ok: false, markdown: '', message: 'Gemini background worker is not ready.' };
    }
    try {
      return (await view.webContents.executeJavaScript(`
        (() => {
          function nodeToMarkdown(node) {
            if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
            if (node.nodeType !== Node.ELEMENT_NODE) return '';
            const tag = node.tagName.toLowerCase();
            if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'button') return '';
            if (tag === 'pre') {
              const codeEl = node.querySelector('code');
              const rawCode = codeEl ? codeEl.textContent : node.textContent;
              let lang = '';
              const langAttr = codeEl?.className?.match(/language-([a-zA-Z0-9_+#-]+)/);
              if (langAttr) lang = langAttr[1];
              return '\\n\`\`\`' + lang + '\\n' + (rawCode || '').replace(/\\n+$/, '') + '\\n\`\`\`\\n';
            }
            if (tag === 'code') {
              if (node.closest('pre')) return node.textContent || '';
              return '\`' + (node.textContent || '') + '\`';
            }
            if (/^h[1-6]$/.test(tag)) {
              const lvl = Number(tag[1]);
              return '\\n' + '#'.repeat(lvl) + ' ' + Array.from(node.childNodes).map(nodeToMarkdown).join('').trim() + '\\n';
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
              return '**' + Array.from(node.childNodes).map(nodeToMarkdown).join('') + '**';
            }
            return Array.from(node.childNodes).map(nodeToMarkdown).join('');
          }

          const selectors = [
            'model-response message-content',
            'model-response .markdown',
            '.response-container-content .markdown',
            'message-content .markdown',
            '[data-test-id="model-response"]'
          ];
          let candidates = [];
          for (const sel of selectors) {
            const found = Array.from(document.querySelectorAll(sel));
            if (found.length > 0) {
              candidates = found;
              break;
            }
          }
          if (candidates.length === 0) {
            return { ok: false, markdown: '', message: 'No Gemini response found yet.' };
          }
          const latest = candidates[candidates.length - 1];
          const md = nodeToMarkdown(latest).replace(/\\n{3,}/g, '\\n\\n').trim();
          if (!md) {
            return { ok: false, markdown: '', message: 'Latest response was empty.' };
          }
          const modelBtn = document.querySelector('button[aria-label*="model" i], bard-mode-switcher button');
          const model = modelBtn ? (modelBtn.innerText || '').trim().split('\\n')[0] : null;
          return { ok: true, markdown: md, message: 'Captured latest Gemini response.', model };
        })();
      `)) as GeminiCaptureResult;
    } catch (err) {
      return { ok: false, markdown: '', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async askAndWait(
    args: {
      prompt: string;
      model?: string;
      thinkingLevel?: GeminiEffort;
      newChat?: boolean;
      timeoutMs?: number;
    },
    attempt = 0,
  ): Promise<{
    ok: boolean;
    markdown: string;
    model?: string | null;
    message: string;
    durationMs: number;
  }> {
    const start = Date.now();
    this.ensureView(this.activeProfile);
    const initialStatus = await this.getStatus();
    if (initialStatus.state === 'signed_out') {
      return {
        ok: false,
        markdown: '',
        message: `Sign in to Google Gemini inside TwinPilot (${this.activeProfile.label}) first.`,
        durationMs: Date.now() - start,
      };
    }

    if (initialStatus.rateLimited && attempt < 2 && this.cb.onRateLimitHit) {
      const next = await this.cb.onRateLimitHit(
        this.activeProfile.id,
        initialStatus.rateLimitReason || 'Rate limit detected',
      );
      if (next) {
        this.switchAccount(next);
        await delay(1800);
        return this.askAndWait(args, attempt + 1);
      }
    }

    if (args.newChat) {
      this.newChat();
      await delay(1800);
    }
    if (args.model) {
      await this.selectModel(args.model, args.thinkingLevel ?? 'medium');
      await delay(250);
    }

    const beforeCap = await this.captureLatestResponse();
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
      await delay(1000);
      const st = await this.getStatus();
      if (st.state === 'signed_out') {
        return {
          ok: false,
          markdown: '',
          message: 'Gemini session signed out while waiting for reply.',
          durationMs: Date.now() - start,
        };
      }
      if (st.rateLimited && attempt < 2 && this.cb.onRateLimitHit) {
        const next = await this.cb.onRateLimitHit(
          this.activeProfile.id,
          st.rateLimitReason || 'Gemini limit banner detected',
        );
        if (next) {
          this.switchAccount(next);
          await delay(1800);
          return this.askAndWait(args, attempt + 1);
        }
      }
      if (st.state === 'generating') {
        sawGenerating = true;
        stableCount = 0;
        pendingSig = '';
        continue;
      }

      if (st.state !== 'ready') continue;
      const cap = await this.captureLatestResponse();
      if (!cap.ok || !cap.markdown) continue;
      const sig = `${cap.markdown.length}:${cap.markdown.slice(-120)}`;
      if (!sawGenerating && sig === beforeSig) continue;

      if (sig === pendingSig) stableCount += 1;
      else {
        pendingSig = sig;
        stableCount = 1;
      }

      if (stableCount >= 2) {
        const replyLimit = detectGeminiRateLimit(cap.markdown);
        if (replyLimit.limited && attempt < 2 && this.cb.onRateLimitHit) {
          const next = await this.cb.onRateLimitHit(
            this.activeProfile.id,
            replyLimit.reason || 'Gemini quota reply detected',
          );
          if (next) {
            this.switchAccount(next);
            await delay(1800);
            return this.askAndWait(args, attempt + 1);
          }
        }
        this.lastSeenSignature = sig;
        this.awaitingNewResponse = false;
        this.wasGenerating = false;
        this.cb.onCaptured(cap);
        return {
          ok: true,
          markdown: cap.markdown,
          model: cap.model ?? args.model ?? null,
          message: replyLimit.limited ? replyLimit.reason || 'Limit reached' : 'Completed',
          durationMs: Date.now() - start,
        };
      }
    }

    return {
      ok: false,
      markdown: '',
      message: `Timed out waiting for Gemini reply after ${Math.round(timeoutMs / 1000)}s.`,
      durationMs: Date.now() - start,
    };
  }

  setAutoWatch(enabled: boolean): void {
    this.autoWatchEnabled = enabled;
    this.clearWatchTimer();
    if (!enabled) return;
    if (this.hostVisible || this.awaitingNewResponse || this.wasGenerating) {
      this.wakePoll(2500);
    }
  }

  private async runWatchTick(): Promise<void> {
    if (!this.autoWatchEnabled || this.destroying) return;
    const isActivelyWaiting = this.awaitingNewResponse || this.wasGenerating;
    if (!this.hostVisible && !isActivelyWaiting) {
      this.clearWatchTimer();
      return;
    }

    const view = this.getActiveWindow();
    if (!view) {
      this.wakePoll(this.hostVisible ? 45_000 : 120_000);
      return;
    }

    try {
      const status = await this.getStatus();
      this.emitStatusIfChanged(status);
      if (status.state === 'generating') {
        this.wasGenerating = true;
        this.stableTicks = 0;
        this.pendingSignature = '';
        this.wakePoll(1500);
        return;
      }
      if (status.state !== 'ready' || (!this.wasGenerating && !this.awaitingNewResponse)) {
        if (!this.awaitingNewResponse && !this.wasGenerating) {
          try {
            view.webContents.setBackgroundThrottling(true);
          } catch {
            // ignore
          }
        }
        this.wakePoll(isActivelyWaiting ? 1500 : 45_000);
        return;
      }

      const capture = await this.captureLatestResponse();
      if (!capture.ok || !capture.markdown) {
        this.wakePoll(1500);
        return;
      }
      const sig = `${capture.markdown.length}:${capture.markdown.slice(-120)}`;

      if (this.awaitingNewResponse && !this.wasGenerating && sig === this.baselineSignature) {
        this.wakePoll(1500);
        return;
      }
      if (sig === this.lastSeenSignature && !this.awaitingNewResponse) {
        this.wakePoll(45_000);
        return;
      }

      if (sig === this.pendingSignature) this.stableTicks += 1;
      else {
        this.pendingSignature = sig;
        this.stableTicks = 1;
      }

      if (this.stableTicks >= 2) {
        this.wasGenerating = false;
        this.awaitingNewResponse = false;
        this.pendingSignature = '';
        this.stableTicks = 0;
        this.lastSeenSignature = sig;
        try {
          view.webContents.setBackgroundThrottling(true);
        } catch {
          // ignore
        }

        const limitHit = detectGeminiRateLimit(capture.markdown);
        if (limitHit.limited && this.cb.onRateLimitHit) {
          const next = await this.cb.onRateLimitHit(
            this.activeProfile.id,
            limitHit.reason || 'Rate limit reached',
          );
          if (next) {
            this.switchAccount(next);
            return;
          }
        }
        this.cb.onCaptured(capture);
        this.wakePoll(this.hostVisible ? 45_000 : 120_000);
        return;
      }
      this.wakePoll(1500);
    } catch {
      this.wakePoll(isActivelyWaiting ? 2000 : 45_000);
    }
  }

  releaseWindows(): void {
    this.clearWatchTimer();
    this.lastStatusKey = '';
    this.awaitingNewResponse = false;
    this.wasGenerating = false;
    this.pendingSignature = '';
    this.stableTicks = 0;
    for (const entry of this.windows.values()) {
      try {
        if (!entry.window.isDestroyed()) {
          entry.window.destroy();
        }
      } catch {
        // ignore
      }
    }
    this.windows.clear();
  }

  destroy(): void {
    this.destroying = true;
    this.setAutoWatch(false);
    this.releaseWindows();
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
