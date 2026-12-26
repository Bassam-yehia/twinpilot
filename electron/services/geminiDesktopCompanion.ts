import fs from 'node:fs';
import path from 'node:path';
import { clipboard, screen } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { DesktopCompanionStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

export class GeminiDesktopCompanionService {
  private watchTimer: NodeJS.Timeout | null = null;
  private lastClipboard = '';
  private enabled = false;
  private onClipboardCapture: (markdown: string) => void;

  constructor(onClipboardCapture: (markdown: string) => void) {
    this.onClipboardCapture = onClipboardCapture;
  }

  findGeminiExe(): string | null {
    const candidates = [
      path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Gemini', 'Gemini.exe'),
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) return c;
    }
    return null;
  }

  async isRunning(): Promise<boolean> {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-Command', "(Get-Process -Name 'Gemini' -ErrorAction SilentlyContinue | Measure-Object).Count"],
        { windowsHide: true, timeout: 4000 },
      );
      return Number(stdout.trim()) > 0;
    } catch {
      return false;
    }
  }

  async getStatus(): Promise<DesktopCompanionStatus> {
    const exe = this.findGeminiExe();
    return {
      installed: Boolean(exe),
      path: exe,
      running: await this.isRunning(),
      clipboardWatch: this.enabled,
    };
  }

  async launchAndSnap(twinPilotBoundsSetter: (x: number, y: number, w: number, h: number) => void): Promise<{
    ok: boolean;
    message: string;
  }> {
    const exe = this.findGeminiExe();
    if (!exe) {
      return {
        ok: false,
        message: 'Gemini.exe was not found in %LOCALAPPDATA%\\Google\\Gemini.',
      };
    }

    const workArea = screen.getPrimaryDisplay().workArea;
    const leftWidth = Math.round(workArea.width * 0.56);
    const rightWidth = workArea.width - leftWidth;

    twinPilotBoundsSetter(workArea.x, workArea.y, leftWidth, workArea.height);

    try {
      const child = spawn(exe, [], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }

    // Best-effort snap of Gemini desktop window to the right side of the primary display
    const rx = workArea.x + leftWidth;
    const ry = workArea.y;
    const rw = rightWidth;
    const rh = workArea.height;
    const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinSnap {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
Start-Sleep -Milliseconds 1200
$p = Get-Process | Where-Object { $_.ProcessName -match '^Gemini$' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) {
  [WinSnap]::MoveWindow($p.MainWindowHandle, ${rx}, ${ry}, ${rw}, ${rh}, $true) | Out-Null
  [WinSnap]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
}
`;
    execFile('powershell.exe', ['-NoProfile', '-Command', psScript], { windowsHide: true }, () => {});

    return {
      ok: true,
      message: 'Launched Gemini.exe and arranged TwinPilot + Gemini side-by-side.',
    };
  }

  setClipboardWatch(enabled: boolean): void {
    this.enabled = enabled;
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
    if (!enabled) return;

    this.lastClipboard = clipboard.readText();
    this.watchTimer = setInterval(() => {
      const current = clipboard.readText();
      if (!current || current === this.lastClipboard) return;
      this.lastClipboard = current;
      // Only auto-ingest content that looks like a structured Gemini response (code fence or file header)
      if (current.includes('```') || /^###\s+File:/m.test(current)) {
        this.onClipboardCapture(current);
      }
    }, 900);
  }

  destroy(): void {
    this.setClipboardWatch(false);
  }
}
