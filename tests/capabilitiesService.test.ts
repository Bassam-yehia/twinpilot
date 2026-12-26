import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildCapabilitiesManifestForPrompt,
  inspectCapabilitiesDetail,
  scanAntigravityCapabilities,
} from '../electron/services/capabilitiesService';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup issues
    }
  }
});

describe('capabilitiesService', () => {
  it('discovers MCP servers, skills, rules, plugins, and custom workflows', () => {
    const geminiHome = makeTempDir('tp-caps-home-');
    const configDir = path.join(geminiHome, 'config');
    const skillDir = path.join(configDir, 'skills', 'godot-engine-mastery');
    const mcpCacheDir = path.join(geminiHome, 'antigravity', 'mcp', 'blender');
    const pluginDir = path.join(configDir, 'plugins', 'figma');
    const workflowDir = path.join(configDir, 'workflows');

    fs.mkdirSync(skillDir, { recursive: true });
    fs.mkdirSync(mcpCacheDir, { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'skills', 'figma-use'), { recursive: true });
    fs.mkdirSync(workflowDir, { recursive: true });

    fs.writeFileSync(
      path.join(configDir, 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          blender: { command: 'blender-mcp.exe', args: ['serve'] },
          'twinpilot-gemini': { command: 'node', args: ['twinpilot-mcp.mjs'] },
        },
      }),
    );
    fs.writeFileSync(
      path.join(mcpCacheDir, 'mesh_model.json'),
      JSON.stringify({ description: 'Create and edit 3D meshes in Blender.' }),
    );
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: godot-engine-mastery\ndescription: Professional Godot 4.x engineering and GDScript architecture standard.\n---\n# Godot Mastery\nUse static typing.',
    );
    fs.writeFileSync(
      path.join(configDir, 'AGENTS.md'),
      '# Global Engineering Standards\n## Safety\nAlways verify before reporting completion.',
    );
    fs.writeFileSync(
      path.join(pluginDir, 'plugin.json'),
      JSON.stringify({ name: 'figma', version: '2.0.0' }),
    );
    fs.writeFileSync(
      path.join(pluginDir, 'skills', 'figma-use', 'SKILL.md'),
      '---\nname: figma-use\ndescription: Programmatic Figma canvas editing.\n---\n# Figma Use',
    );
    fs.writeFileSync(
      path.join(workflowDir, 'ship.md'),
      '---\ndescription: Run full release checklist\n---\nRun typecheck and tests first.',
    );

    const snapshot = scanAntigravityCapabilities({ geminiHome, forceRefresh: true });
    expect(snapshot.mcpServers.some((m) => m.name === 'blender' && m.tools.includes('mesh_model'))).toBe(true);
    expect(snapshot.skills.some((s) => s.name === 'godot-engine-mastery')).toBe(true);
    expect(snapshot.skills.some((s) => s.name === 'figma-use' && s.source === 'plugin')).toBe(true);
    expect(snapshot.rules.some((r) => r.filePath.endsWith('AGENTS.md'))).toBe(true);
    expect(snapshot.plugins.some((p) => p.name === 'figma' && p.skillCount === 1)).toBe(true);
    expect(snapshot.customWorkflows.some((w) => w.name === 'ship')).toBe(true);

    // Manifest should include blender and exclude twinpilot-gemini to prevent self-recursion
    const manifest = buildCapabilitiesManifestForPrompt(snapshot, 'Build a Godot 3D scene in blender');
    expect(manifest).toContain('blender');
    expect(manifest).toContain('godot-engine-mastery');
    expect(manifest).not.toContain('twinpilot-gemini');
    expect(manifest).toContain('twinpilot:ask_agy');

    // Inspect returns full skill + MCP schema + global rules
    const inspected = inspectCapabilitiesDetail(
      snapshot,
      { skills: ['godot-engine-mastery'], mcp: ['blender'], rules: true },
      geminiHome,
    );
    expect(inspected.ok).toBe(true);
    expect(inspected.loadedSkills).toEqual(['godot-engine-mastery']);
    expect(inspected.loadedMcp).toEqual(['blender']);
    expect(inspected.loadedRules).toBe(true);
    expect(inspected.markdown).toContain('Create and edit 3D meshes in Blender.');
    expect(inspected.markdown).toContain('Use static typing.');
  });
});
