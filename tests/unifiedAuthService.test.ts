import { describe, expect, it } from 'vitest';
import {
  extractOAuthUrlFromOutput,
  isAgyOAuthCallbackUrl,
} from '../electron/services/unifiedAuthService';
import {
  buildAgyRunArgs,
  normalizeAgyModelId,
  parseModelsOutput,
} from '../electron/services/agyService';

describe('unifiedAuthService helpers', () => {
  it('extracts official Google OAuth URL from real agy acp --login stdout', () => {
    const sampleStdout = `Open this link in a browser to log in with Google:

  https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com&code_challenge=abc123&code_challenge_method=S256&prompt=consent&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=xyz

Then paste the authorization code, or the full URL of the page you land on, and press Enter:`;

    const extracted = extractOAuthUrlFromOutput(sampleStdout);
    expect(extracted).toBe(
      'https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com&code_challenge=abc123&code_challenge_method=S256&prompt=consent&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=xyz',
    );
    expect(extractOAuthUrlFromOutput('No URL here')).toBeNull();
  });

  it('recognizes only valid Antigravity OAuth callback URLs carrying a code', () => {
    expect(
      isAgyOAuthCallbackUrl('https://antigravity.google/oauth-callback?state=xyz&code=4/0AfJohX123'),
    ).toBe(true);
    expect(
      isAgyOAuthCallbackUrl('https://antigravity.google/oauth-callback?state=xyz'),
    ).toBe(false);
    expect(
      isAgyOAuthCallbackUrl('https://accounts.google.com/o/oauth2/auth?code=123'),
    ).toBe(false);
    expect(isAgyOAuthCallbackUrl('not-a-url')).toBe(false);
  });
});

describe('agyService model parsing', () => {
  it('parses tab-separated agy models output with clean display labels and exact slugs', () => {
    const raw = `Fetching available models...
gemini-4-neon-high\tGemini Neon (High)
gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)
gemini-pro-orchestrator\tOrchestrator (Carbon)
flash\tFast alias`;

    const models = parseModelsOutput(raw);
    expect(models).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', tier: 'flagship', note: undefined },
      { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)', tier: 'fast', note: undefined },
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', tier: 'orchestrator', note: undefined },
      { id: 'flash', label: 'Fast alias', tier: 'alias', note: undefined },
    ]);
  });

  it('maps legacy v1.0.0 model names to valid CLI slugs', () => {
    expect(normalizeAgyModelId('Gemini 4 Hydrogen')).toBe('gemini-4-hydrogen-medium');
    expect(normalizeAgyModelId('Gemini 4 Neon')).toBe('gemini-4-neon-high');
    expect(normalizeAgyModelId('gemini-4-carbon-high')).toBe('gemini-4-carbon-high');
    expect(normalizeAgyModelId('')).toBe('gemini-4-hydrogen-medium');
  });

  it('builds agy CLI args with --print immediately before prompt and avoids --mode auto warning', () => {
    const planArgs = buildAgyRunArgs({
      prompt: 'Explain this file',
      workspaceRoot: '',
      model: 'gemini-helium-medium',
      effort: 'medium',
      mode: 'plan',
      skipPermissions: false,
    });
    const printIdx = planArgs.indexOf('--print');
    expect(printIdx).toBeGreaterThan(-1);
    expect(planArgs[printIdx + 1]).toBe('Explain this file');
    expect(planArgs).not.toContain('--disable-slash-commands');
    expect(planArgs).toContain('--mode');
    expect(planArgs).toContain('plan');
    expect(planArgs).not.toContain('--dangerously-skip-permissions');

    const autoArgs = buildAgyRunArgs({
      prompt: 'Apply edits',
      workspaceRoot: '',
      model: 'gemini-4-hydrogen-low',
      effort: 'low',
      mode: 'auto',
      skipPermissions: true,
    });
    expect(autoArgs).toContain('--dangerously-skip-permissions');
    expect(autoArgs).toContain('accept-edits');
    expect(autoArgs).not.toContain('auto');
    expect(autoArgs[autoArgs.indexOf('--print') + 1]).toBe('Apply edits');
  });
});
