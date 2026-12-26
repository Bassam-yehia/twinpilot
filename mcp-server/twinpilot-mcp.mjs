#!/usr/bin/env node
/**
 * TwinPilot Gemini MCP Server (stdio, zero dependencies).
 *
 * Lets Antigravity hand heavy thinking, architecture, code drafting, and code
 * review directly to the user's local Gemini App (via TwinPilot's loopback RPC
 * server on 127.0.0.1:47822) — 100% on the user's machine with zero repo uploads.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const DEFAULT_PORT = Number(process.env.TWINPILOT_RPC_PORT || 47822);
function resolveTwinPilotExe() {
  const installedPath = path.join(
    process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local'),
    'Programs',
    'TwinPilot',
    'TwinPilot.exe',
  );
  const candidates = [
    installedPath,
    process.env.TWINPILOT_EXE || '',
    path.join(
      process.env.USERPROFILE || '',
      '.gemini',
      'antigravity',
      'scratch',
      'twinpilot',
      'dist-release',
      'win-unpacked',
      'TwinPilot.exe',
    ),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || installedPath;
}

const DEFAULT_EXE = resolveTwinPilotExe();
const MAX_LOCAL_FILE_BYTES = 120 * 1024;
const PROTOCOL_VERSION = '2024-11-05';

function readTwinPilotState() {
  const overrideState = process.env.TWINPILOT_STATE_FILE;
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  const candidates = overrideState
    ? [overrideState]
    : [
        path.join(appData, 'twinpilot', 'twinpilot-state.json'),
        path.join(appData, 'TwinPilot', 'twinpilot-state.json'),
      ];

  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        return {
          token: String(parsed?.settings?.bridgeToken || ''),
          port: Number(process.env.TWINPILOT_RPC_PORT || parsed?.settings?.rpcPort || DEFAULT_PORT),
        };
      } catch {
        // try next
      }
    }
  }
  return {
    token: process.env.TWINPILOT_BRIDGE_TOKEN || '',
    port: DEFAULT_PORT,
  };
}

function httpJson(method, urlPath, bodyObj, timeoutMs = 15000) {
  const { token, port } = readTwinPilotState();
  return new Promise((resolve, reject) => {
    if (!token) {
      reject(
        new Error(
          'TwinPilot bridge token not found. Launch TwinPilot Desktop once (gemini_launch) to initialize local state.',
        ),
      );
      return;
    }

    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: {
          'x-twinpilot-token': token,
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            json = { ok: false, message: text || `HTTP ${res.statusCode}` };
          }
          resolve({ status: res.statusCode || 0, data: json });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`TwinPilot local RPC timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });
    req.on('error', (err) => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function ensureTwinPilotRunning(autoLaunch = true) {
  try {
    const res = await httpJson('GET', '/health', null, 2500);
    if (res.status === 200) return res.data;
  } catch {
    // not running yet
  }

  if (!autoLaunch) {
    throw new Error(
      'TwinPilot local bridge is not running. Call gemini_launch or run Launch-TwinPilot.bat.',
    );
  }

  if (!fs.existsSync(DEFAULT_EXE)) {
    throw new Error(`TwinPilot executable not found at: ${DEFAULT_EXE}`);
  }

  const child = spawn(DEFAULT_EXE, [], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    await sleep(600);
    try {
      const res = await httpJson('GET', '/health', null, 2500);
      if (res.status === 200) return res.data;
    } catch {
      // keep polling
    }
  }
  throw new Error('Launched TwinPilot.exe, but the local RPC bridge (127.0.0.1:47822) did not respond within 18s.');
}

function readLocalFiles(filePaths = []) {
  const results = [];
  for (const rawPath of filePaths.slice(0, 12)) {
    const target = String(rawPath || '').trim();
    if (!target) continue;
    try {
      if (!fs.existsSync(target)) {
        results.push({ path: target, error: 'File does not exist' });
        continue;
      }
      const stat = fs.statSync(target);
      if (!stat.isFile()) {
        results.push({ path: target, error: 'Not a regular file' });
        continue;
      }
      const buf = fs.readFileSync(target);
      if (buf.subarray(0, Math.min(1024, buf.length)).includes(0)) {
        results.push({ path: target, error: 'Binary file skipped' });
        continue;
      }
      const truncated = buf.length > MAX_LOCAL_FILE_BYTES;
      const content = buf.subarray(0, MAX_LOCAL_FILE_BYTES).toString('utf8');
      results.push({ path: target, content, truncated });
    } catch (err) {
      results.push({ path: target, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

function formatFilesSection(files) {
  if (!files.length) return '';
  const parts = [];
  for (const f of files) {
    if (f.error) {
      parts.push(`### File: ${f.path}\n(skipped: ${f.error})`);
      continue;
    }
    const ext = path.extname(f.path).replace('.', '').toLowerCase() || 'text';
    const note = f.truncated ? ' (truncated to 120KB)' : '';
    parts.push(`### File: ${f.path}${note}\n\`\`\`${ext}\n${f.content.trimEnd()}\n\`\`\``);
  }
  return `\n\n## Local Context Files\n\n${parts.join('\n\n')}`;
}

const TOOLS = [
  {
    name: 'gemini_status',
    description:
      'Check TwinPilot local bridge health, active Gemini connector (embedded app or Chrome/Edge tab bridge), sign-in status, and detected Gemini model.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'gemini_launch',
    description:
      'Launch the local TwinPilot Desktop window (so the user can sign in once to Gemini App or watch Antigravity handoffs live).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'gemini_select_model',
    description:
      'Switch the active Gemini App model (e.g. "Thinking", "Pro", or "Fast") inside TwinPilot or the linked Chrome/Edge Gemini tab.',
    inputSchema: {
      type: 'object',
      properties: {
        model: {
          type: 'string',
          description: 'Gemini model label to select: "Thinking", "Pro", or "Fast".',
        },
      },
      required: ['model'],
    },
  },
  {
    name: 'gemini_accounts',
    description:
      'List all configured Gemini App account profiles, Antigravity account status, syncMode ("split" or "synced"), and role-based account routing (executor, Thinking, Pro, Fast). Both split-account (A/B) and single-account synced flows are supported.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'gemini_switch_account',
    description:
      'Switch the active Gemini App account profile by email, label, id, or "next" (picks the next non-rate-limited account automatically when a limit hits).',
    inputSchema: {
      type: 'object',
      properties: {
        account: {
          type: 'string',
          description: 'Account email, label, id, or "next" to rotate to the next available profile.',
        },
      },
      required: ['account'],
    },
  },
  {
    name: 'gemini_ask',
    description:
      'Send a prompt straight to the user\'s local Gemini App (via TwinPilot) and wait for Gemini\'s full Markdown reply. 100% local, zero repo uploads.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Prompt to send to Gemini App.' },
        model: { type: 'string', description: 'Optional model to select first: "Thinking", "Pro", or "Fast".' },
        new_chat: { type: 'boolean', description: 'Start a fresh Gemini chat before sending.' },
        timeout_sec: { type: 'number', description: 'Max seconds to wait for completion (default 180).' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'gemini_architect',
    description:
      'Delegate heavy reasoning, architecture planning, and code drafting to the user\'s local Gemini App (default "Thinking"). Reads specified local files directly off disk — no repo upload needed — and returns structured code blocks & steps for Antigravity to execute.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Engineering task or feature description.' },
        file_paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Absolute paths of relevant local files to include as context.',
        },
        model: { type: 'string', description: 'Gemini model to use (default "Thinking").' },
        new_chat: { type: 'boolean', description: 'Start a fresh Gemini chat before asking.' },
        timeout_sec: { type: 'number', description: 'Max seconds to wait (default 180).' },
      },
      required: ['task'],
    },
  },
  {
    name: 'gemini_review',
    description:
      'Delegate bug root-cause diagnosis or senior code review of a local git diff / error log to the user\'s Gemini App (default "Pro") and return exact fixes for Antigravity to apply.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'What to diagnose or review.' },
        diff_or_error: { type: 'string', description: 'Git diff text, compiler error, or failing test log.' },
        file_paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional absolute paths to local source files related to the issue.',
        },
        model: { type: 'string', description: 'Gemini model to use (default "Pro").' },
        timeout_sec: { type: 'number', description: 'Max seconds to wait (default 180).' },
      },
      required: ['task', 'diff_or_error'],
    },
  },
];

function textResult(text, isError = false) {
  return {
    content: [{ type: 'text', text }],
    ...(isError ? { isError: true } : {}),
  };
}

async function handleToolCall(name, args = {}) {
  try {
    if (name === 'gemini_status') {
      try {
        const res = await httpJson('GET', '/health', null, 5000);
        return textResult(JSON.stringify(res.data, null, 2), res.status !== 200);
      } catch (err) {
        return textResult(
          JSON.stringify(
            {
              ok: false,
              running: false,
              message: err instanceof Error ? err.message : String(err),
              hint: 'Call gemini_launch to start TwinPilot Desktop.',
            },
            null,
            2,
          ),
        );
      }
    }

    if (name === 'gemini_launch') {
      const health = await ensureTwinPilotRunning(true);
      return textResult(JSON.stringify({ ok: true, launched: true, health }, null, 2));
    }

    if (name === 'gemini_select_model') {
      await ensureTwinPilotRunning(true);
      const model = String(args.model || '').trim();
      if (!model) return textResult('Missing required argument: model', true);
      const res = await httpJson('POST', '/select-model', { model }, 15000);
      return textResult(JSON.stringify(res.data, null, 2), !res.data?.ok);
    }

    if (name === 'gemini_accounts') {
      await ensureTwinPilotRunning(true);
      const res = await httpJson('GET', '/accounts', null, 8000);
      return textResult(JSON.stringify(res.data, null, 2), res.status !== 200);
    }

    if (name === 'gemini_switch_account') {
      await ensureTwinPilotRunning(true);
      const account = String(args.account || 'next').trim();
      const res = await httpJson('POST', '/switch-account', { account }, 10000);
      return textResult(JSON.stringify(res.data, null, 2), !res.data?.ok);
    }

    if (name === 'gemini_ask') {
      await ensureTwinPilotRunning(true);
      const prompt = String(args.prompt || '').trim();
      if (!prompt) return textResult('Missing required argument: prompt', true);
      const timeoutMs = Math.max(5000, Math.min(300000, Number(args.timeout_sec || 180) * 1000));
      const res = await httpJson(
        'POST',
        '/ask',
        {
          prompt,
          model: args.model ? String(args.model) : undefined,
          newChat: Boolean(args.new_chat),
          timeoutMs,
          source: 'Antigravity MCP (gemini_ask)',
        },
        timeoutMs + 10000,
      );
      if (!res.data?.ok) {
        return textResult(res.data?.message || 'Gemini call failed.', true);
      }
      return textResult(res.data.markdown);
    }

    if (name === 'gemini_architect') {
      await ensureTwinPilotRunning(true);
      const task = String(args.task || '').trim();
      if (!task) return textResult('Missing required argument: task', true);
      const files = readLocalFiles(Array.isArray(args.file_paths) ? args.file_paths : []);
      const model = args.model ? String(args.model) : 'Thinking';
      const prompt = [
        '# Antigravity Delegation — Architecture & Code Request',
        `## Task\n${task}`,
        formatFilesSection(files),
        '## Output Format',
        '1. Give a concise numbered execution plan.',
        '2. For each file to create or update, precede the fenced code block with `### File: path/to/file.ext` and provide complete drop-in code.',
        '3. List verification commands in a short shell code block.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const timeoutMs = Math.max(5000, Math.min(300000, Number(args.timeout_sec || 180) * 1000));
      const res = await httpJson(
        'POST',
        '/ask',
        {
          prompt,
          model,
          newChat: Boolean(args.new_chat),
          timeoutMs,
          source: 'Antigravity MCP (gemini_architect)',
        },
        timeoutMs + 10000,
      );
      if (!res.data?.ok) {
        return textResult(res.data?.message || 'gemini_architect failed.', true);
      }
      return textResult(res.data.markdown);
    }

    if (name === 'gemini_review') {
      await ensureTwinPilotRunning(true);
      const task = String(args.task || '').trim();
      const diffOrError = String(args.diff_or_error || '').trim();
      if (!task || !diffOrError) {
        return textResult('Both "task" and "diff_or_error" are required.', true);
      }
      const files = readLocalFiles(Array.isArray(args.file_paths) ? args.file_paths : []);
      const model = args.model ? String(args.model) : 'Pro';
      const prompt = [
        '# Antigravity Delegation — Root-Cause & Code Review',
        `## Goal\n${task}`,
        `## Diff / Error Output\n\`\`\`text\n${diffOrError.slice(0, 24000)}\n\`\`\``,
        formatFilesSection(files),
        '## Output Format',
        'Identify bugs, root cause, edge cases, and provide exact corrected code blocks preceded by `### File: path/to/file.ext`.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const timeoutMs = Math.max(5000, Math.min(300000, Number(args.timeout_sec || 180) * 1000));
      const res = await httpJson(
        'POST',
        '/ask',
        {
          prompt,
          model,
          timeoutMs,
          source: 'Antigravity MCP (gemini_review)',
        },
        timeoutMs + 10000,
      );
      if (!res.data?.ok) {
        return textResult(res.data?.message || 'gemini_review failed.', true);
      }
      return textResult(res.data.markdown);
    }

    return textResult(`Unknown tool: ${name}`, true);
  } catch (err) {
    return textResult(err instanceof Error ? err.message : String(err), true);
  }
}

// Stdio MCP JSON-RPC transport (supports both newline-delimited JSON and Content-Length framing)
let useContentLength = false;
let recvBuffer = Buffer.alloc(0);

function sendMessage(msg) {
  const json = JSON.stringify(msg);
  if (useContentLength) {
    const header = `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n`;
    process.stdout.write(header + json);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function handleRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications have no id
  if (method === 'notifications/initialized' || method === 'initialized') {
    return;
  }

  if (method === 'initialize') {
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: 'twinpilot-gemini',
          version: '1.5.2',
        },
      },
    });
    return;
  }

  if (method === 'ping') {
    sendMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    });
    return;
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    const result = await handleToolCall(name, args);
    sendMessage({
      jsonrpc: '2.0',
      id,
      result,
    });
    return;
  }

  if (id !== undefined && id !== null) {
    sendMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

function drainBuffer() {
  while (recvBuffer.length > 0) {
    const str = recvBuffer.toString('utf8');
    if (str.startsWith('Content-Length:')) {
      useContentLength = true;
      const headerEnd = recvBuffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = recvBuffer.subarray(0, headerEnd).toString('utf8');
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        recvBuffer = recvBuffer.subarray(headerEnd + 4);
        continue;
      }
      const length = Number(m[1]);
      const msgStart = headerEnd + 4;
      if (recvBuffer.length < msgStart + length) return;
      const body = recvBuffer.subarray(msgStart, msgStart + length).toString('utf8');
      recvBuffer = recvBuffer.subarray(msgStart + length);
      try {
        void handleRpcMessage(JSON.parse(body));
      } catch {
        // ignore malformed frame
      }
    } else {
      const nlIdx = recvBuffer.indexOf('\n');
      if (nlIdx === -1) return;
      const line = recvBuffer.subarray(0, nlIdx).toString('utf8').trim();
      recvBuffer = recvBuffer.subarray(nlIdx + 1);
      if (!line) continue;
      try {
        void handleRpcMessage(JSON.parse(line));
      } catch {
        // ignore non-JSON line
      }
    }
  }
}

process.stdin.on('data', (chunk) => {
  recvBuffer = Buffer.concat([recvBuffer, chunk]);
  drainBuffer();
});

process.stdin.on('end', () => {
  process.exit(0);
});
