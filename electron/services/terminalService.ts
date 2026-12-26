import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { TerminalEvent } from '../../shared/types';

export class TerminalService {
  private activeProc: ChildProcess | null = null;

  run(
    command: string,
    workspaceRoot: string,
    onEvent: (event: TerminalEvent) => void,
  ): { runId: string } {
    if (this.activeProc) this.cancel();
    const runId = `term_${randomUUID().slice(0, 8)}`;

    const cwd = workspaceRoot && fs.existsSync(workspaceRoot) ? workspaceRoot : process.cwd();
    onEvent({
      runId,
      stream: 'system',
      text: `> ${command}\n`,
      timestamp: Date.now(),
    });

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      {
        cwd,
        windowsHide: true,
        env: { ...process.env },
      },
    );
    this.activeProc = child;

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      onEvent({ runId, stream: 'stdout', text: chunk, timestamp: Date.now() });
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      onEvent({ runId, stream: 'stderr', text: chunk, timestamp: Date.now() });
    });

    child.on('error', (err) => {
      onEvent({ runId, stream: 'stderr', text: `${err.message}\n`, timestamp: Date.now() });
    });

    child.on('close', (code) => {
      this.activeProc = null;
      onEvent({
        runId,
        stream: 'exit',
        text: `Process exited with code ${code ?? 'unknown'}\n`,
        exitCode: code,
        timestamp: Date.now(),
      });
    });

    return { runId };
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
