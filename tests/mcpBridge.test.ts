import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalRpcServer } from '../electron/services/localRpcServer';

const activeServers: LocalRpcServer[] = [];
const tempFiles: string[] = [];

afterEach(() => {
  while (activeServers.length) activeServers.pop()!.stop();
  while (tempFiles.length) {
    const f = tempFiles.pop()!;
    try {
      fs.rmSync(f, { force: true });
    } catch {
      // ignore
    }
  }
});

function postJson(port: number, urlPath: string, token: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'x-twinpilot-token': token,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            data: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
          });
        });
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

describe('LocalRpcServer & twinpilot-gemini MCP server', () => {
  it('rejects unauthorized requests and completes authenticated /ask round-trips', async () => {
    const activities: string[] = [];
    const server = new LocalRpcServer(0, {
      getToken: () => 'secret-token-123',
      getConnector: () => 'embedded',
      getGeminiStatus: async () => ({
        connector: 'embedded',
        state: 'ready',
        detectedModel: 'Thinking',
        availableModels: ['Thinking', 'Pro', 'Fast'],
        detail: 'Ready',
      }),
      getBridgeStatus: () => ({
        running: true,
        port: 47821,
        connectedClients: 0,
        token: 'secret-token-123',
        extensionPath: '',
      }),
      selectModel: async (m) => ({ ok: true, message: `Switched to ${m}` }),
      newChat: async () => ({ ok: true, message: 'New chat' }),
      getAccounts: async () => ({
        activeAccountId: 'acct-1',
        accounts: [],
        mismatchedAccountsOk: true,
      }),
      switchAccount: async (acct) => ({ ok: true, activeAccountId: acct, message: `Switched to ${acct}` }),
      askAndWait: async ({ prompt, model }) => ({
        ok: true,
        markdown: `Echo(${model ?? 'default'}): ${prompt.slice(0, 40)}`,
        model: model ?? 'Thinking',
        message: 'Completed',
        durationMs: 42,
      }),
      recordPrompt: () => {},
      onActivity: (ev) => activities.push(ev.phase),
    });
    const port = await server.start();
    activeServers.push(server);

    const bad = await postJson(port, '/ask', 'wrong-token', { prompt: 'hi' });
    expect(bad.status).toBe(401);

    const good = await postJson(port, '/ask', 'secret-token-123', {
      prompt: 'Design retry helper',
      model: 'Thinking',
    });
    expect(good.status).toBe(200);
    expect(good.data.ok).toBe(true);
    expect(String(good.data.markdown)).toContain('Echo(Thinking): Design retry helper');
    expect(activities).toEqual(['started', 'completed']);
  });

  it('serves MCP initialize, tools/list, and gemini_status + gemini_architect over stdio', async () => {
    const server = new LocalRpcServer(0, {
      getToken: () => 'mcp-test-tok',
      getConnector: () => 'embedded',
      getGeminiStatus: async () => ({
        connector: 'embedded',
        state: 'ready',
        detectedModel: 'Thinking',
        availableModels: ['Thinking', 'Pro', 'Fast'],
        detail: 'Mock ready',
      }),
      getBridgeStatus: () => ({
        running: true,
        port: 47821,
        connectedClients: 0,
        token: 'mcp-test-tok',
        extensionPath: '',
      }),
      selectModel: async (m) => ({ ok: true, message: `Selected ${m}` }),
      newChat: async () => ({ ok: true, message: 'ok' }),
      getAccounts: async () => ({
        activeAccountId: 'acct-1',
        accounts: [{ id: 'acct-1', label: 'Account 1', email: 'work@gmail.com', status: 'signed_in' }],
        mismatchedAccountsOk: true,
      }),
      switchAccount: async (acct) => ({ ok: true, activeAccountId: 'acct-2', message: `Switched to ${acct}` }),
      askAndWait: async ({ prompt, model }) => ({
        ok: true,
        markdown: `ARCHITECT(${model}): received ${prompt.includes('const demo = 1') ? 'LOCAL_FILE_OK' : 'MISSING'}`,
        model: model ?? 'Thinking',
        message: 'Completed',
        durationMs: 12,
      }),
      recordPrompt: () => {},
      onActivity: () => {},
    });
    const port = await server.start();
    activeServers.push(server);

    const stateFile = path.join(os.tmpdir(), `tp-state-${Date.now()}.json`);
    const sampleFile = path.join(os.tmpdir(), `tp-local-${Date.now()}.ts`);
    fs.writeFileSync(
      stateFile,
      JSON.stringify({ settings: { bridgeToken: 'mcp-test-tok', rpcPort: port } }),
    );
    fs.writeFileSync(sampleFile, 'export const demo = 1;\n');
    tempFiles.push(stateFile, sampleFile);

    const mcpPath = path.resolve('mcp-server/twinpilot-mcp.mjs');
    const child = spawn(process.execPath, [mcpPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        TWINPILOT_STATE_FILE: stateFile,
        TWINPILOT_RPC_PORT: String(port),
      },
    });

    const responses = new Map<number, Record<string, unknown>>();
    let buf = '';
    const waiters: Array<() => void> = [];
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) {
        if (!l.trim()) continue;
        const msg = JSON.parse(l) as { id?: number } & Record<string, unknown>;
        if (typeof msg.id === 'number') responses.set(msg.id, msg);
      }
      while (waiters.length) waiters.pop()!();
    });

    const sendAndWait = async (id: number, method: string, params?: Record<string, unknown>) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      const deadline = Date.now() + 5000;
      while (!responses.has(id) && Date.now() < deadline) {
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 40);
        });
      }
      return responses.get(id);
    };

    try {
      const init = await sendAndWait(1, 'initialize', { protocolVersion: '2024-11-05' });
      expect((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe('twinpilot-gemini');

      const list = await sendAndWait(2, 'tools/list');
      const toolNames = ((list?.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);
      expect(toolNames).toEqual([
        'gemini_status',
        'gemini_launch',
        'gemini_select_model',
        'gemini_accounts',
        'gemini_switch_account',
        'gemini_ask',
        'gemini_architect',
        'gemini_review',
      ]);

      const acctsCall = await sendAndWait(5, 'tools/call', { name: 'gemini_accounts', arguments: {} });
      const acctsText = ((acctsCall?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) ?? '';
      expect(acctsText).toContain('"mismatchedAccountsOk": true');
      expect(acctsText).toContain('work@gmail.com');

      const switchCall = await sendAndWait(6, 'tools/call', {
        name: 'gemini_switch_account',
        arguments: { account: 'next' },
      });
      const switchText = ((switchCall?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) ?? '';
      expect(switchText).toContain('"ok": true');

      const statusCall = await sendAndWait(3, 'tools/call', { name: 'gemini_status', arguments: {} });
      const statusText = ((statusCall?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) ?? '';
      expect(statusText).toContain('"connector": "embedded"');

      const archCall = await sendAndWait(4, 'tools/call', {
        name: 'gemini_architect',
        arguments: { task: 'Extend demo', file_paths: [sampleFile], model: 'Thinking' },
      });
      const archText = ((archCall?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) ?? '';
      expect(archText).toContain('ARCHITECT(Thinking): received LOCAL_FILE_OK');
    } finally {
      child.kill();
    }
  });
});
