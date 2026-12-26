import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildGeminiWebStatus,
  computeTextDelta,
  findInstalledRealBrowser,
  getGeminiProfileDir,
  hasSavedGeminiProfile,
  isModelSelectionSatisfied,
  isProbeAuthenticated,
  sanitizeProfileAccountId,
  shouldSettleStream,
} from '../electron/services/geminiWebSessionService';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  }
});

describe('geminiWebSessionService', () => {
  it('sanitizes profile account IDs and detects saved profiles safely', () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-gweb-'));
    tempDirs.push(userData);

    expect(sanitizeProfileAccountId('acct-1')).toBe('acct-1');
    expect(sanitizeProfileAccountId('../evil/acct_2')).toBe('evilacct_2');
    expect(hasSavedGeminiProfile(userData, 'acct-1')).toBe(false);

    const profileDir = getGeminiProfileDir(userData, 'acct-1');
    fs.mkdirSync(path.join(profileDir, 'Default', 'Network'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'Default', 'Network', 'Cookies'), 'dummy-cookies');
    expect(hasSavedGeminiProfile(userData, 'acct-1')).toBe(true);
  });

  it('prefers installed Chrome over Edge and reports unavailable if missing', () => {
    const chromeWin = findInstalledRealBrowser((p) => p.toLowerCase().endsWith('chrome.exe'));
    expect(chromeWin.installed).toBe(true);
    expect(chromeWin.name).toBe('Google Chrome');

    const edgeWin = findInstalledRealBrowser((p) => p.toLowerCase().endsWith('msedge.exe'));
    expect(edgeWin.installed).toBe(true);
    expect(edgeWin.name).toBe('Microsoft Edge');

    const missing = findInstalledRealBrowser(() => false);
    expect(missing.installed).toBe(false);
    expect(missing.path).toBeNull();
  });

  it('builds honest Gemini Chat statuses for signed_out, ready, generating, and unavailable', () => {
    expect(
      buildGeminiWebStatus({
        probe: null,
        accountId: 'acct-1',
        browserInstalled: false,
      }).state,
    ).toBe('unavailable');

    expect(
      buildGeminiWebStatus({
        probe: null,
        accountId: 'acct-1',
        browserInstalled: true,
        headlessRunning: false,
      }).state,
    ).toBe('signed_out');

    const ready = buildGeminiWebStatus({
      probe: {
        ok: true,
        hasComposer: true,
        hasSignIn: false,
        generating: false,
        modelLabel: 'Helium',
        thinkingLabel: 'Medium',
        acctLabel: 'Google Account: Bassam (bassam@example.com)',
        detectedEmail: 'bassam@example.com',
        bannerText: '',
        url: 'https://gemini.google.com/app',
        emptyBody: false,
      },
      accountId: 'acct-1',
      browserInstalled: true,
      headlessRunning: true,
    });
    expect(ready.connector).toBe('gemini-web');
    expect(ready.state).toBe('ready');
    expect(ready.detectedEmail).toBe('bassam@example.com');
    expect(ready.detectedModel).toBe('Helium');

    const gen = buildGeminiWebStatus({
      probe: {
        ok: true,
        hasComposer: true,
        hasSignIn: false,
        generating: true,
        modelLabel: 'Helium',
        thinkingLabel: null,
        acctLabel: '',
        detectedEmail: 'bassam@example.com',
        bannerText: '',
        url: 'https://gemini.google.com/app',
        emptyBody: false,
      },
      accountId: 'acct-1',
      browserInstalled: true,
      headlessRunning: true,
    });
    expect(gen.state).toBe('generating');
  });

  it('never treats a signed-out guest composer or stale fallbackEmail as signed in', () => {
    const guestProbe = {
      ok: true,
      hasComposer: true,
      hasSignIn: false,
      hasGoogleAccount: false,
      generating: false,
      modelLabel: null,
      thinkingLabel: null,
      acctLabel: '',
      detectedEmail: null,
      bannerText: '',
      url: 'https://gemini.google.com/app',
      emptyBody: false,
    };
    expect(isProbeAuthenticated(guestProbe)).toBe(false);
    expect(
      buildGeminiWebStatus({
        probe: guestProbe,
        accountId: 'acct-1',
        fallbackEmail: 'stale@gmail.com',
        browserInstalled: true,
        headlessRunning: true,
      }).state,
    ).toBe('signed_out');

    expect(
      isProbeAuthenticated({
        ...guestProbe,
        hasGoogleAccount: true,
        url: 'https://accounts.google.com/ServiceLogin',
      }),
    ).toBe(false);

    expect(
      isProbeAuthenticated({
        ...guestProbe,
        hasGoogleAccount: true,
        detectedEmail: 'real@gmail.com',
        hasSignIn: true,
      }),
    ).toBe(false);

    expect(
      isProbeAuthenticated({
        ...guestProbe,
        hasGoogleAccount: true,
        detectedEmail: 'real@gmail.com',
      }),
    ).toBe(true);
  });

  it('computes clean incremental streaming text deltas', () => {
    expect(computeTextDelta('', 'Hello')).toBe('Hello');
    expect(computeTextDelta('Hello', 'Hello world')).toBe(' world');
    expect(computeTextDelta('Hello', 'Hello')).toBe('');
    expect(computeTextDelta('Hello wor', 'Hello world!')).toBe('ld!');
  });

  it('skips redundant model menu switching when cached or alias matches', () => {
    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'high',
        currentModelLabel: 'Pro',
      }),
    ).toBe(true);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-helium',
        desiredEffort: 'low',
        currentModelLabel: 'Fast',
      }),
    ).toBe(true);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'high',
        currentModelLabel: 'Other',
        lastApplied: { accountId: 'acct-1', modelLabel: 'gemini-neon', effort: 'high' },
      }),
    ).toBe(true);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'high',
        currentModelLabel: 'Fast',
        lastApplied: { accountId: 'acct-1', modelLabel: 'gemini-helium', effort: 'low' },
      }),
    ).toBe(false);

    // Must detect thinking-level mismatches on the same model (Arabic & English labels)
    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'low',
        currentModelLabel: 'Neon\nمرتفع',
      }),
    ).toBe(false);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-helium',
        desiredEffort: 'low',
        currentModelLabel: 'Helium\nمتوسط',
      }),
    ).toBe(false);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'low',
        currentModelLabel: 'Neon',
        lastApplied: { accountId: 'acct-1', modelLabel: 'gemini-neon', effort: 'high' },
      }),
    ).toBe(false);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'high',
        currentModelLabel: 'Neon\nمرتفع',
      }),
    ).toBe(true);

    expect(
      isModelSelectionSatisfied({
        accountId: 'acct-1',
        desiredModel: 'gemini-neon',
        desiredEffort: 'high',
        currentModelLabel: 'Neon',
      }),
    ).toBe(false);
  });

  it('settles streaming immediately when finished action buttons appear', () => {
    expect(
      shouldSettleStream({
        generating: true,
        sawNewResponse: true,
        hasContent: true,
        hasFinishedActions: true,
        stableTicks: 2,
        sawGenerating: true,
      }),
    ).toBe(false);

    expect(
      shouldSettleStream({
        generating: false,
        sawNewResponse: true,
        hasContent: true,
        hasFinishedActions: true,
        stableTicks: 1,
        sawGenerating: true,
      }),
    ).toBe(true);

    expect(
      shouldSettleStream({
        generating: false,
        sawNewResponse: true,
        hasContent: true,
        hasFinishedActions: false,
        stableTicks: 1,
        sawGenerating: true,
      }),
    ).toBe(false);

    expect(
      shouldSettleStream({
        generating: false,
        sawNewResponse: true,
        hasContent: true,
        hasFinishedActions: false,
        stableTicks: 2,
        sawGenerating: true,
      }),
    ).toBe(true);
  });

  it('guards against double-paste and multi-line truncation in geminiWebSessionService', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'electron/services/geminiWebSessionService.ts'),
      'utf8',
    );
    expect(src).not.toContain("new ClipboardEvent('paste'");
    expect(src).toContain("Input.insertText");
    expect(src).toContain("document.createElement('p')");
    expect(src).toContain("document.querySelectorAll('model-response').length");
    expect(src).toContain('const isFresh = snap.count > baseCount;');
    expect(src).toContain('gem-menu-item');
    expect(src).toContain('إرسال');
    expect(src).toContain('إيقاف');
    expect(src).toContain('مستوى');
    expect(src).toContain('async prewarm(');
    // Regression guards for v2.1.1: no outer container fallback, skip hidden Luminous export spans,
    // detect <pending-response>, and advance status immediately after send
    expect(src).not.toMatch(/querySelector\('\.markdown'\)\s*\|\|\s*container\s*;/);
    expect(src).toContain('only-show-to-message-actions');
    expect(src).toContain('pending-response, thinking-dots-animation');
    expect(src).toContain('Sent · Waiting for ');
    expect(src).toContain('is thinking deeply...');
  });
});
