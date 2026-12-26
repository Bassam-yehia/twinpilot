import { BrowserWindow, shell } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import type { GeminiAccountProfile, UnifiedAuthResult } from '../../shared/types';
import { parseGoogleAccountAriaLabel } from './accountManager';
import type { AgyService } from './agyService';

const GEMINI_SIGNIN_URL =
  'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fgemini.google.com%2Fapp';

export interface UnifiedAuthHooks {
  onOverlayChange: (open: boolean) => void;
  onAccountUpdated: (
    accountId: string,
    info: {
      email?: string | null;
      status?: GeminiAccountProfile['status'];
      agyConnected?: boolean;
    },
  ) => void;
}

/**
 * Extracts the official Google OAuth authorization URL printed by `agy acp --login`.
 */
export function extractOAuthUrlFromOutput(text: string): string | null {
  const cleaned = String(text ?? '');
  const match = cleaned.match(/https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s"'<>]+/);
  if (!match) return null;
  return match[0].replace(/[),.;]+$/, '');
}

/**
 * Checks whether a navigated/redirected URL is the official Antigravity OAuth callback
 * carrying an authorization code.
 */
export function isAgyOAuthCallbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl ?? '').trim());
    if (parsed.hostname.toLowerCase() !== 'antigravity.google') return false;
    if (!parsed.pathname.startsWith('/oauth-callback')) return false;
    const code = parsed.searchParams.get('code');
    return Boolean(code && code.trim().length > 0);
  } catch {
    return false;
  }
}

export class UnifiedAuthService {
  private mainWindow: BrowserWindow;
  private agyService: AgyService;
  private hooks: UnifiedAuthHooks;
  private activeAuthAbort: (() => void) | null = null;

  constructor(mainWindow: BrowserWindow, agyService: AgyService, hooks: UnifiedAuthHooks) {
    this.mainWindow = mainWindow;
    this.agyService = agyService;
    this.hooks = hooks;
  }

  destroy(): void {
    if (this.activeAuthAbort) {
      this.activeAuthAbort();
      this.activeAuthAbort = null;
    }
  }

  private cancelPreviousFlow(): void {
    if (this.activeAuthAbort) {
      try {
        this.activeAuthAbort();
      } catch {
        // ignore
      }
      this.activeAuthAbort = null;
    }
  }

  private killChildTree(child: ChildProcess | null): void {
    if (!child || !child.pid) return;
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
  }

  /**
   * Opens a clean Google sign-in window scoped strictly to the account's isolated
   * Electron session partition (`persist:gemini*`). Auto-closes the moment Gemini
   * reports a signed-in composer or Google Account email.
   */
  async ensureGeminiSignedIn(profile: GeminiAccountProfile): Promise<{
    ok: boolean;
    canceled?: boolean;
    email?: string | null;
    message: string;
  }> {
    this.cancelPreviousFlow();

    return new Promise((resolve) => {
      let settled = false;
      let pollTimer: NodeJS.Timeout | null = null;
      const startedAt = Date.now();

      const win = new BrowserWindow({
        width: 560,
        height: 700,
        parent: this.mainWindow.isDestroyed() ? undefined : this.mainWindow,
        modal: false,
        title: `Sign in to Google — ${profile.label}`,
        backgroundColor: '#121518',
        autoHideMenuBar: true,
        webPreferences: {
          partition: profile.partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });

      const finish = (result: {
        ok: boolean;
        canceled?: boolean;
        email?: string | null;
        message: string;
      }) => {
        if (settled) return;
        settled = true;
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        this.activeAuthAbort = null;
        if (!win.isDestroyed()) {
          win.close();
        }
        resolve(result);
      };

      this.activeAuthAbort = () =>
        finish({ ok: false, canceled: true, message: 'Google sign-in canceled.' });

      win.webContents.setWindowOpenHandler(({ url }) => {
        const isGoogle =
          url.includes('accounts.google.') ||
          url.includes('gemini.google.') ||
          url.includes('myaccount.google.');
        if (isGoogle) {
          void win.loadURL(url);
          return { action: 'deny' };
        }
        shell.openExternal(url).catch(() => {});
        return { action: 'deny' };
      });

      win.on('closed', () => {
        finish({ ok: false, canceled: true, message: 'Google sign-in canceled.' });
      });

      pollTimer = setInterval(async () => {
        if (settled || win.isDestroyed()) return;
        const url = win.webContents.getURL();
        if (!url.includes('gemini.google.com') || url.includes('accounts.google.com')) return;
        try {
          const probe = (await win.webContents.executeJavaScript(`
            (() => {
              const composer = document.querySelector('rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea[aria-label*="prompt" i], textarea[placeholder*="Ask Gemini" i]');
              const signInBtn = Array.from(document.querySelectorAll('a, button')).find(el => {
                const label = (el.textContent || el.getAttribute('aria-label') || '').trim();
                const href = (el.getAttribute('href') || '').toLowerCase();
                return /^sign in$/i.test(label) || href.includes('accounts.google.com/servicelogin');
              });
              const acctEl = document.querySelector('a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="Google Account:" i], img[alt*="Google Account" i]');
              const acctLabel = acctEl ? (acctEl.getAttribute('aria-label') || acctEl.getAttribute('title') || acctEl.getAttribute('alt') || '') : '';
              return {
                hasComposer: Boolean(composer),
                hasSignIn: Boolean(signInBtn),
                hasAvatar: Boolean(acctEl),
                acctLabel
              };
            })();
          `)) as { hasComposer: boolean; hasSignIn: boolean; hasAvatar: boolean; acctLabel: string };
          const acct = parseGoogleAccountAriaLabel(probe.acctLabel);
          const confirmedSignedIn =
            !probe.hasSignIn &&
            (Boolean(acct.email) || (probe.hasComposer && probe.hasAvatar && Date.now() - startedAt > 3000));
          if (confirmedSignedIn) {
            const finalEmail = acct.email ?? profile.email ?? null;
            this.hooks.onAccountUpdated(profile.id, {
              email: finalEmail,
              status: 'signed_in',
            });
            finish({
              ok: true,
              email: finalEmail,
              message: `Signed in to Gemini${finalEmail ? ` (${finalEmail})` : ''}.`,
            });
          }
        } catch {
          // page navigating
        }
      }, 1000);

      void win.loadURL(GEMINI_SIGNIN_URL);
    });
  }

  /**
   * Browserless One-Account Unified Google OAuth using official `agy login`.
   * Opens only Google's OAuth approval page in the default browser — never gemini.google.com.
   * Once approved, the browser can be closed immediately.
   */
  async signInUnified(): Promise<{
    ok: boolean;
    canceled?: boolean;
    email: string | null;
    message: string;
  }> {
    this.cancelPreviousFlow();

    const agyPath = this.agyService.findAgyExecutable();
    if (!agyPath) {
      return {
        ok: false,
        email: null,
        message: 'Antigravity CLI (agy.exe) was not found on this machine.',
      };
    }

    this.hooks.onOverlayChange(true);
    try {
      return await this.runOfficialAgyLogin(agyPath);
    } finally {
      this.hooks.onOverlayChange(false);
    }
  }

  /**
   * Signs out of the current Google OAuth account cleanly via `agy logout`,
   * then launches official `agy login` for the next account.
   */
  async switchUnifiedAccount(): Promise<{
    ok: boolean;
    canceled?: boolean;
    previousEmail: string | null;
    email: string | null;
    message: string;
  }> {
    this.cancelPreviousFlow();

    const agyPath = this.agyService.findAgyExecutable();
    if (!agyPath) {
      return {
        ok: false,
        previousEmail: null,
        email: null,
        message: 'Antigravity CLI (agy.exe) was not found on this machine.',
      };
    }

    const before = await this.agyService.checkLoginStatus().catch(() => ({
      signedIn: false,
      email: null,
    }));

    this.hooks.onOverlayChange(true);
    try {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 15_000);
        try {
          const out = spawn(agyPath, ['logout'], {
            windowsHide: true,
            stdio: 'ignore',
            env: { ...process.env },
          });
          out.on('close', finish);
          out.on('error', finish);
        } catch {
          finish();
        }
      });

      this.agyService.invalidateCaches();
      const loginRes = await this.runOfficialAgyLogin(agyPath);
      return {
        ok: loginRes.ok,
        canceled: loginRes.canceled,
        previousEmail: before.email,
        email: loginRes.email,
        message: loginRes.message,
      };
    } finally {
      this.hooks.onOverlayChange(false);
    }
  }

  private runOfficialAgyLogin(agyPath: string): Promise<{
    ok: boolean;
    canceled?: boolean;
    email: string | null;
    message: string;
  }> {
    return new Promise((resolve) => {
      let settled = false;
      let stdoutBuf = '';
      let stderrBuf = '';
      let timeoutTimer: NodeJS.Timeout | null = null;

      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.NO_BROWSER;

      const child = spawn(agyPath, ['login'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });

      const finish = (result: {
        ok: boolean;
        canceled?: boolean;
        email: string | null;
        message: string;
      }) => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        this.activeAuthAbort = null;
        if (!child.killed && child.exitCode === null) {
          this.killChildTree(child);
        }
        resolve(result);
      };

      this.activeAuthAbort = () =>
        finish({
          ok: false,
          canceled: true,
          email: null,
          message: 'Google sign-in canceled.',
        });

      timeoutTimer = setTimeout(() => {
        finish({
          ok: false,
          email: null,
          message: 'Timed out waiting for Google sign-in approval. Please try again.',
        });
      }, 180_000);

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
      });
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrBuf += chunk;
      });
      child.on('error', (err) => {
        finish({
          ok: false,
          email: null,
          message: err.message || 'Failed to launch Google sign-in.',
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        if (code === 0) {
          this.agyService.invalidateCaches();
          void Promise.all([
            this.agyService.checkLoginStatus(),
            this.agyService.getHealthAndModels(true),
            this.agyService.getLiveUsage(true),
          ])
            .then(([status, health]) => {
              const email = status.email ?? health.detectedAccount ?? null;
              finish({
                ok: true,
                email,
                message: email
                  ? `Signed in as ${email}. Both Gemini and Antigravity are ready.`
                  : 'Signed in with Google. Both Gemini and Antigravity are ready.',
              });
            })
            .catch(() => {
              finish({
                ok: true,
                email: null,
                message: 'Signed in with Google. Both Gemini and Antigravity are ready.',
              });
            });
          return;
        }
        const errLine = `${stderrBuf}\n${stdoutBuf}`
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('I12'))
          .slice(-2)
          .join(' ');
        finish({
          ok: false,
          email: null,
          message: errLine || `Google sign-in did not finish (code ${code ?? 'unknown'}).`,
        });
      });
    });
  }

  /**
   * Signs in strictly to Gemini App for a single account profile without launching
   * Antigravity OAuth.
   */
  async connectGeminiOnly(profile: GeminiAccountProfile): Promise<UnifiedAuthResult> {
    this.hooks.onOverlayChange(true);
    try {
      const res = await this.ensureGeminiSignedIn(profile);
      return {
        ok: res.ok,
        canceled: res.canceled,
        accountId: profile.id,
        email: res.email ?? profile.email,
        message: res.message,
      };
    } finally {
      this.hooks.onOverlayChange(false);
    }
  }

  /**
   * Launches official `agy acp --login` using the user's real default system browser
   * (zero embedded-webview OAuth blocks, zero visible CLI window).
   */
  async connectAgyWithPartition(profile: GeminiAccountProfile): Promise<UnifiedAuthResult> {
    this.cancelPreviousFlow();

    const agyPath = this.agyService.findAgyExecutable();
    if (!agyPath) {
      return {
        ok: false,
        accountId: profile.id,
        email: profile.email,
        message: 'Antigravity CLI (agy.exe) was not found on this machine.',
      };
    }

    this.hooks.onOverlayChange(true);
    try {
      return await this.runAgySystemBrowserLogin(agyPath, profile);
    } finally {
      this.hooks.onOverlayChange(false);
    }
  }

  private runAgySystemBrowserLogin(
    agyPath: string,
    profile: GeminiAccountProfile,
  ): Promise<UnifiedAuthResult> {
    return new Promise((resolve) => {
      let settled = false;
      let stdoutBuf = '';
      let stderrBuf = '';
      let timeoutTimer: NodeJS.Timeout | null = null;

      // Do NOT set NO_BROWSER=1: let agy.exe open the user's real default browser
      // so Google OAuth works natively without embedded-webview blocks.
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.NO_BROWSER;

      const child = spawn(agyPath, ['acp', '--login'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });

      const finish = (result: UnifiedAuthResult) => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
        this.activeAuthAbort = null;
        if (!child.killed && child.exitCode === null) {
          this.killChildTree(child);
        }
        resolve(result);
      };

      this.activeAuthAbort = () =>
        finish({
          ok: false,
          canceled: true,
          accountId: profile.id,
          email: profile.email,
          message: 'Antigravity sign-in canceled.',
        });

      timeoutTimer = setTimeout(() => {
        finish({
          ok: false,
          accountId: profile.id,
          email: profile.email,
          message: 'Timed out waiting for Antigravity sign-in in your browser. Please try again.',
        });
      }, 180_000);

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
      });

      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrBuf += chunk;
      });

      child.on('error', (err) => {
        finish({
          ok: false,
          accountId: profile.id,
          email: profile.email,
          message: err.message || 'Failed to launch Antigravity sign-in.',
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        if (code === 0) {
          void this.agyService
            .getHealthAndModels(true)
            .then((health) => {
              const detectedEmail = health.detectedAccount ?? profile.email ?? null;
              this.hooks.onAccountUpdated(profile.id, {
                agyConnected: true,
                ...(detectedEmail && !profile.email ? { email: detectedEmail } : {}),
              });
              finish({
                ok: true,
                accountId: profile.id,
                email: detectedEmail,
                agyConnected: true,
                message: detectedEmail
                  ? `Antigravity connected as ${detectedEmail}.`
                  : `Antigravity connected to ${profile.email || profile.label}.`,
              });
            })
            .catch(() => {
              this.hooks.onAccountUpdated(profile.id, { agyConnected: true });
              finish({
                ok: true,
                accountId: profile.id,
                email: profile.email,
                agyConnected: true,
                message: `Antigravity connected to ${profile.email || profile.label}.`,
              });
            });
          return;
        }

        const errLine = `${stderrBuf}\n${stdoutBuf}`
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('I12'))
          .slice(-2)
          .join(' ');
        finish({
          ok: false,
          accountId: profile.id,
          email: profile.email,
          message: errLine || `Antigravity sign-in did not finish (code ${code ?? 'unknown'}).`,
        });
      });
    });
  }

  /**
   * Signs in to Gemini first inside the account's isolated Electron partition, then
   * launches official Antigravity browser sign-in cleanly.
   */
  async connectBoth(profile: GeminiAccountProfile): Promise<UnifiedAuthResult> {
    this.hooks.onOverlayChange(true);
    try {
      let current = profile;
      if (current.status !== 'signed_in' || !current.email) {
        const gemRes = await this.ensureGeminiSignedIn(current);
        if (!gemRes.ok) {
          return {
            ok: false,
            canceled: gemRes.canceled,
            accountId: current.id,
            email: current.email,
            message: gemRes.message,
          };
        }
        current = {
          ...current,
          email: gemRes.email ?? current.email,
          status: 'signed_in',
        };
      }

      const agyPath = this.agyService.findAgyExecutable();
      if (!agyPath) {
        return {
          ok: false,
          accountId: current.id,
          email: current.email,
          message: 'Signed in to Gemini, but agy.exe was not found on this machine.',
        };
      }
      return await this.runAgySystemBrowserLogin(agyPath, current);
    } finally {
      this.hooks.onOverlayChange(false);
    }
  }
}
