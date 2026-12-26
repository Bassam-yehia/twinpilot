import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { GeminiCliStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

export class GeminiCliService {
  private activeProc: ChildProcess | null = null;

  async getStatus(): Promise<GeminiCliStatus> {
    try {
      const { stdout } = await execFileAsync('where.exe', ['gemini'], {
        windowsHide: true,
        timeout: 4000,
      });
      const cliPath = stdout.split(/\r?\n/)[0]?.trim() || null;
      if (!cliPath) return { installed: false, path: null, version: null };

      let version: string | null = null;
      try {
        const vRes = await execFileAsync(cliPath, ['--version'], {
          windowsHide: true,
          timeout: 5000,
        });
        version = vRes.stdout.trim() || null;
      } catch {
        version = null;
      }
      return { installed: true, path: cliPath, version };
    } catch {
      return { installed: false, path: null, version: null };
    }
  }

  runPrompt(
    args: { prompt: string; model: string; workspaceRoot?: string | null },
    onDelta: (chunk: { stream: 'stdout' | 'stderr' | 'done'; text: string }) => void,
  ): Promise<{ ok: boolean; text: string; error?: string }> {
    if (this.activeProc) this.cancel();

    return new Promise((resolve) => {
      const cliArgs: string[] = [];
      if (args.model.trim()) {
        cliArgs.push('--model', args.model.trim());
      }
      cliArgs.push('-p', args.prompt);

      let output = '';
      let errBuf = '';

      try {
        const child = spawn('gemini', cliArgs, {
          cwd: args.workspaceRoot ?? process.cwd(),
          shell: true,
          windowsHide: true,
        });
        this.activeProc = child;

        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (chunk: string) => {
          output += chunk;
          onDelta({ stream: 'stdout', text: chunk });
        });

        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data', (chunk: string) => {
          errBuf += chunk;
          onDelta({ stream: 'stderr', text: chunk });
        });

        child.on('error', (err) => {
          this.activeProc = null;
          onDelta({ stream: 'done', text: err.message });
          resolve({ ok: false, text: output, error: err.message });
        });

        child.on('close', (code) => {
          this.activeProc = null;
          onDelta({ stream: 'done', text: '' });
          if (code === 0) {
            resolve({ ok: true, text: output });
          } else {
            resolve({
              ok: false,
              text: output,
              error: errBuf.trim() || `Gemini CLI exited with code ${code ?? 'unknown'}`,
            });
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        resolve({ ok: false, text: '', error: msg });
      }
    });
  }

  cancel(): void {
    const proc = this.activeProc;
    if (!proc || !proc.pid) return;
    const pid = proc.pid;
    this.activeProc = null;
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      proc.kill();
    }
  }
}
