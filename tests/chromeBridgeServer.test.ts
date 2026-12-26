import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { BridgeStatus, GeminiCaptureResult, GeminiStatus } from '../shared/types';
import {
  ChromeBridgeServer,
  syncChromeBridgeExtensionDir,
} from '../electron/services/chromeBridgeServer';

const activeServers: ChromeBridgeServer[] = [];
const activeClients: WebSocket[] = [];
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twinpilot-bridge-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (activeClients.length) {
    try {
      activeClients.pop()!.close();
    } catch {
      // ignore
    }
  }
  while (activeServers.length) {
    activeServers.pop()!.stop();
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('chrome-bridge manifest & auto-pairing sync', () => {
  it('uses valid MV3 host_permissions with no ws:// scheme and required permissions', () => {
    const manifestPath = path.resolve('chrome-bridge/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      version: string;
      permissions: string[];
      host_permissions: string[];
    };

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe('1.5.2');
    expect(manifest.permissions).toEqual(
      expect.arrayContaining(['storage', 'tabs', 'alarms', 'scripting']),
    );
    expect(manifest.host_permissions).toContain('https://gemini.google.com/*');
    expect(manifest.host_permissions.some((p) => p.startsWith('ws://'))).toBe(false);
  });

  it('copies extension files and writes auto-paired bridge-config.json', () => {
    const srcDir = path.resolve('chrome-bridge');
    const targetDir = path.join(makeTempDir(), 'chrome-bridge');
    syncChromeBridgeExtensionDir(srcDir, targetDir, { port: 47821, token: 'tok-abc-123' });

    expect(fs.existsSync(path.join(targetDir, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'background.js'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'content.js'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'popup.html'))).toBe(true);
    expect(fs.existsSync(path.join(targetDir, 'popup.js'))).toBe(true);

    const cfg = JSON.parse(fs.readFileSync(path.join(targetDir, 'bridge-config.json'), 'utf8')) as {
      port: number;
      token: string;
    };
    expect(cfg).toEqual({ port: 47821, token: 'tok-abc-123' });
  });
});

describe('ChromeBridgeServer v1.5.2 parity', () => {
  it('handles hello auth, geminiStatus push, live model discovery, selectModel thinking level, capture, and token rotation', async () => {
    const extDir = path.join(makeTempDir(), 'chrome-bridge');
    fs.mkdirSync(extDir, { recursive: true });
    fs.writeFileSync(
      path.join(extDir, 'bridge-config.json'),
      JSON.stringify({ port: 0, token: 'init-token' }),
      'utf8',
    );

    const statuses: BridgeStatus[] = [];
    const geminiStatuses: GeminiStatus[] = [];
    const captures: GeminiCaptureResult[] = [];
    const receivedRpcs: Array<{ method: string; params: Record<string, unknown> }> = [];

    const server = new ChromeBridgeServer(
      0,
      'init-token',
      extDir,
      (st) => statuses.push(st),
      (cap) => captures.push(cap),
      (gst) => geminiStatuses.push(gst),
    );
    server.start();
    activeServers.push(server);

    await new Promise((r) => setTimeout(r, 80));
    const port = server.getPort();
    expect(port).toBeGreaterThan(0);

    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    activeClients.push(ws);

    const welcomePromise = new Promise<Record<string, unknown>>((resolve) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        if (msg.type === 'welcome') {
          resolve(msg);
          return;
        }
        if (msg.type === 'rpc') {
          const method = String(msg.method);
          const params = (msg.params ?? {}) as Record<string, unknown>;
          receivedRpcs.push({ method, params });

          if (method === 'getStatus') {
            ws.send(
              JSON.stringify({
                type: 'response',
                id: msg.id,
                payload: {
                  ok: true,
                  hasTab: true,
                  hasComposer: true,
                  hasSignIn: false,
                  generating: false,
                  modelLabel: 'Gemini Helium',
                  thinkingLabel: 'Medium',
                  detectedEmail: 'dev@example.com',
                  url: 'https://gemini.google.com/app',
                },
              }),
            );
          } else if (method === 'discoverModels') {
            ws.send(
              JSON.stringify({
                type: 'response',
                id: msg.id,
                payload: {
                  ok: true,
                  menuItems: [
                    { title: 'Gemini Helium', subtitle: 'Fast & sharp' },
                    { title: 'Gemini Neon', subtitle: 'Deep reasoning' },
                  ],
                  thinkingItems: ['Low', 'Medium', 'High', 'Max'],
                },
              }),
            );
          } else if (method === 'selectModel') {
            ws.send(
              JSON.stringify({
                type: 'response',
                id: msg.id,
                payload: {
                  ok: true,
                  message: 'Switched',
                  activeModel: 'Gemini Neon',
                  activeThinkingLevel: 'High',
                },
              }),
            );
          }
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });

    ws.send(JSON.stringify({ type: 'hello', token: 'init-token', url: 'https://gemini.google.com/app' }));
    const welcome = await welcomePromise;
    expect(welcome.version).toBe('1.5.2');

    // Push live status directly from extension
    ws.send(
      JSON.stringify({
        type: 'geminiStatus',
        hasTab: true,
        hasComposer: true,
        hasSignIn: false,
        generating: false,
        modelLabel: 'Gemini Helium',
        thinkingLabel: 'Medium',
        detectedEmail: 'dev@example.com',
        url: 'https://gemini.google.com/app',
      }),
    );
    await new Promise((r) => setTimeout(r, 80));

    const latestStatus = await server.getGeminiStatus();
    expect(latestStatus.connector).toBe('chrome-bridge');
    expect(latestStatus.state).toBe('ready');
    expect(latestStatus.detectedEmail).toBe('dev@example.com');

    // Discover live Helium/Neon models & thinking levels
    const refreshed = await server.refreshModels();
    expect(refreshed.discoveredModels?.map((m) => m.label)).toEqual(['Gemini Helium', 'Gemini Neon']);
    expect(refreshed.discoveredThinkingLevels).toEqual(['low', 'medium', 'high', 'max']);

    // Two-step model + thinking level selection
    const selectRes = await server.selectModel('gemini-neon', 'high');
    expect(selectRes.ok).toBe(true);
    expect(selectRes.activeModel).toBe('Gemini Neon');
    expect(selectRes.activeThinkingLevel).toBe('High');
    const selectRpc = receivedRpcs.find((r) => r.method === 'selectModel');
    expect(selectRpc?.params.modelCandidates).toContain('gemini neon');
    expect(selectRpc?.params.levelCandidates).toContain('high');

    // Captured response forwarded
    ws.send(
      JSON.stringify({
        type: 'responseCaptured',
        markdown: 'Hello from browser Gemini',
        model: 'Gemini Neon',
        detectedEmail: 'dev@example.com',
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(captures[0]?.markdown).toBe('Hello from browser Gemini');

    // Token rotation updates bridge-config.json on disk
    server.setToken('rotated-token-999');
    const rotatedCfg = JSON.parse(
      fs.readFileSync(path.join(extDir, 'bridge-config.json'), 'utf8'),
    ) as { token: string };
    expect(rotatedCfg.token).toBe('rotated-token-999');
    expect(geminiStatuses.length).toBeGreaterThan(0);
    expect(statuses.length).toBeGreaterThan(0);
  });
});
