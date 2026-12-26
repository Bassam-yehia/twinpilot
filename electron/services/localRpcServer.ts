import http from 'node:http';
import type {
  BridgeStatus,
  GeminiConnectorType,
  GeminiStatus,
  McpActivityEvent,
} from '../../shared/types';

export interface AskAndWaitArgs {
  prompt: string;
  model?: string;
  newChat?: boolean;
  timeoutMs?: number;
}

export interface AskAndWaitResult {
  ok: boolean;
  markdown: string;
  model?: string | null;
  message: string;
  durationMs: number;
}

export interface LocalRpcCallbacks {
  getVersion?: () => string;
  getToken: () => string;
  getConnector: () => GeminiConnectorType;
  getGeminiStatus: () => Promise<GeminiStatus>;
  getBridgeStatus: () => BridgeStatus;
  selectModel: (model: string) => Promise<{ ok: boolean; message: string }>;
  newChat: () => Promise<{ ok: boolean; message: string }>;
  getAccounts: () => Promise<Record<string, unknown>>;
  switchAccount: (account: string) => Promise<{ ok: boolean; message: string; activeAccountId?: string }>;
  askAndWait: (args: AskAndWaitArgs) => Promise<AskAndWaitResult>;
  recordPrompt: (estimatedTokens: number, meta?: { model?: string }) => void;
  onActivity: (event: McpActivityEvent) => void;
}

export class LocalRpcServer {
  private server: http.Server | null = null;
  private port: number;
  private cb: LocalRpcCallbacks;

  constructor(port: number, callbacks: LocalRpcCallbacks) {
    this.port = port;
    this.cb = callbacks;
  }

  start(): Promise<number> {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.on('error', (err) => {
        reject(err);
      });
      server.listen(this.port, '127.0.0.1', () => {
        this.server = server;
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        resolve(this.port);
      });
    });
  }

  getPort(): number {
    return this.port;
  }

  isRunning(): boolean {
    return Boolean(this.server);
  }

  stop(): void {
    if (!this.server) return;
    try {
      this.server.close();
    } catch {
      // ignore
    }
    this.server = null;
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const sendJson = (status: number, body: unknown) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
    };

    const providedToken = req.headers['x-twinpilot-token'];
    const expectedToken = this.cb.getToken();
    if (!expectedToken || providedToken !== expectedToken) {
      sendJson(401, { ok: false, error: 'Unauthorized: invalid x-twinpilot-token' });
      return;
    }

    const urlPath = (req.url ?? '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/health') {
        // Guard against slow WebContentsView executeJavaScript probes blocking /health
        let geminiStatus: GeminiStatus;
        try {
          geminiStatus = await Promise.race([
            this.cb.getGeminiStatus(),
            new Promise<GeminiStatus>((resolve) =>
              setTimeout(
                () =>
                  resolve({
                    connector: this.cb.getConnector(),
                    state: 'loading',
                    detectedModel: null,
                    availableModels: ['Gemini Helium', 'Gemini Neon'],
                    detail: 'Gemini pane is still loading...',
                  }),
                1200,
              ),
            ),
          ]);
        } catch {
          geminiStatus = {
            connector: this.cb.getConnector(),
            state: 'loading',
            detectedModel: null,
            availableModels: ['Gemini Helium', 'Gemini Neon'],
            detail: 'Gemini pane unavailable yet.',
          };
        }
        const bridgeStatus = this.cb.getBridgeStatus();
        sendJson(200, {
          ok: true,
          app: 'TwinPilot',
          version: this.cb.getVersion ? this.cb.getVersion() : '1.6.0',
          connector: this.cb.getConnector(),
          geminiStatus,
          bridgeStatus,
          rpcPort: this.port,
        });
        return;
      }

      const body = req.method === 'POST' ? await readJsonBody(req) : {};

      if (req.method === 'GET' && urlPath === '/accounts') {
        const info = await this.cb.getAccounts();
        sendJson(200, { ok: true, ...info });
        return;
      }

      if (req.method === 'POST' && urlPath === '/switch-account') {
        const account = typeof body.account === 'string' ? body.account.trim() : 'next';
        const out = await this.cb.switchAccount(account);
        sendJson(out.ok ? 200 : 404, out);
        return;
      }

      if (req.method === 'POST' && urlPath === '/select-model') {
        const model = typeof body.model === 'string' ? body.model.trim() : '';
        if (!model) {
          sendJson(400, { ok: false, message: 'Missing "model" string.' });
          return;
        }
        const out = await this.cb.selectModel(model);
        sendJson(200, out);
        return;
      }

      if (req.method === 'POST' && urlPath === '/new-chat') {
        const out = await this.cb.newChat();
        sendJson(200, out);
        return;
      }

      if (req.method === 'POST' && urlPath === '/ask') {
        const prompt = typeof body.prompt === 'string' ? body.prompt : '';
        if (!prompt.trim()) {
          sendJson(400, { ok: false, markdown: '', message: 'Missing non-empty "prompt".', durationMs: 0 });
          return;
        }
        const model = typeof body.model === 'string' ? body.model.trim() : undefined;
        const newChat = Boolean(body.newChat);
        const timeoutMs =
          typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
            ? Math.max(5000, Math.min(300_000, body.timeoutMs))
            : 180_000;
        const source = typeof body.source === 'string' ? body.source : 'Antigravity MCP';
        const preview = prompt.replace(/\s+/g, ' ').trim().slice(0, 140);

        const reqId = `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        this.cb.onActivity({
          id: reqId,
          phase: 'started',
          source,
          model: model ?? null,
          preview,
          timestamp: Date.now(),
        });

        this.cb.recordPrompt(Math.ceil(prompt.length / 4), { model });
        const result = await this.cb.askAndWait({ prompt, model, newChat, timeoutMs });

        this.cb.onActivity({
          id: reqId,
          phase: result.ok ? 'completed' : 'failed',
          source,
          model: result.model ?? model ?? null,
          preview: result.ok ? preview : result.message,
          durationMs: result.durationMs,
          timestamp: Date.now(),
        });

        sendJson(result.ok ? 200 : 502, result);
        return;
      }

      sendJson(404, { ok: false, error: `Unknown endpoint: ${req.method} ${urlPath}` });
    } catch (err) {
      sendJson(500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}
