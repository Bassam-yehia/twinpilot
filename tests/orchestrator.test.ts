import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_COMBOS,
  buildAgyExecutionPrompt,
  buildReviewFeedbackPrompt,
  packPromptForGemini,
} from '../electron/services/orchestrator';
import { parseGeminiResponse } from '../electron/services/handoffParser';

describe('orchestrator', () => {
  it('exposes all 5 expected workflow combos', () => {
    expect(WORKFLOW_COMBOS.map((c) => c.id)).toEqual([
      'architect-execute',
      'fast-pair',
      'think-build-review',
      'direct-apply',
      'agy-solo',
    ]);
  });

  it('adds geminiEffort instructions for low, high, and max thinking levels', () => {
    const lowPrompt = packPromptForGemini({
      userTask: 'Fix typo',
      combo: 'fast-pair',
      workspaceName: 'demo-app',
      fileTreeLines: [],
      files: [],
      geminiEffort: 'low',
    });
    expect(lowPrompt).toContain('Thinking Level: Low');

    const highPrompt = packPromptForGemini({
      userTask: 'Refactor auth',
      combo: 'think-build-review',
      workspaceName: 'demo-app',
      fileTreeLines: [],
      files: [],
      geminiEffort: 'high',
    });
    expect(highPrompt).toContain('Thinking Level: High');

    const maxPrompt = packPromptForGemini({
      userTask: 'Re-architect state store',
      combo: 'think-build-review',
      workspaceName: 'demo-app',
      fileTreeLines: [],
      files: [],
      geminiEffort: 'max',
    });
    expect(maxPrompt).toContain('Thinking Level: Max');
  });

  it('packs context files, git diff, errors, and output rules into a Gemini prompt', () => {
    const prompt = packPromptForGemini({
      userTask: 'Add retry helper',
      combo: 'architect-execute',
      workspaceName: 'demo-app',
      fileTreeLines: ['src/', '  index.ts'],
      files: [{ path: 'src/index.ts', content: 'export const ok = true;\n' }],
      gitStatus: ['M src/index.ts'],
      gitDiff: '-old\n+new',
      lastError: 'TypeError: boom',
    });

    expect(prompt).toContain('demo-app');
    expect(prompt).toContain('Add retry helper');
    expect(prompt).toContain('### File: src/index.ts');
    expect(prompt).toContain('TypeError: boom');
    expect(prompt).toContain('### File: relative/path/to/file.ext');
  });

  it('builds token-efficient execution prompt for Antigravity from parsed handoff', () => {
    const handoff = parseGeminiResponse(`Plan summary.
1. Update a.ts
### File: src/a.ts
\`\`\`ts
export const a = 2;
\`\`\`
\`\`\`bash
npm test
\`\`\`
`);
    const prompt = buildAgyExecutionPrompt(handoff, ['src/a.ts'], 'architect-execute');
    expect(prompt).toContain('Execute the approved engineering plan from Gemini');
    expect(prompt).toContain('### File: src/a.ts');
    expect(prompt).toContain('npm test');
  });

  it('injects projectRules, accountHandoffNote, and projectBrief into Gemini and Antigravity prompts', () => {
    const prompt = packPromptForGemini({
      userTask: 'Continue refactor',
      combo: 'architect-execute',
      workspaceName: 'demo-app',
      fileTreeLines: [],
      files: [],
      projectRules: '- Always keep edits surgical.',
      accountHandoffNote: 'Switched from a@gmail.com to b@gmail.com.',
      projectBrief: '# Project Brief — demo-app\nStack: Electron, React',
    });
    expect(prompt).toContain('## Project Rules');
    expect(prompt).toContain('Always keep edits surgical');
    expect(prompt).toContain('## Account Switch Handoff');
    expect(prompt).toContain('a@gmail.com');
    expect(prompt).toContain('## Project Brief');
    expect(prompt).toContain('Stack: Electron, React');

    const handoff = parseGeminiResponse('1. Edit a.ts\n### File: src/a.ts\n```ts\nexport const x = 1;\n```');
    const execPrompt = buildAgyExecutionPrompt(handoff, ['src/a.ts'], 'architect-execute', undefined, {
      projectRules: '- Preserve existing UI.',
      projectBrief: '# Brief',
      accountHandoffNote: 'Just switched account.',
    });
    expect(execPrompt).toContain('## Project Rules');
    expect(execPrompt).toContain('Preserve existing UI.');
    expect(execPrompt).toContain('## Account Switch Handoff');
    expect(execPrompt).toContain('## Project Brief');
  });

  it('builds review feedback prompt indicating exit status', () => {
    const failPrompt = buildReviewFeedbackPrompt({
      originalTask: 'Fix auth',
      gitDiff: '+broken()',
      terminalOutput: 'ReferenceError: broken',
      exitCode: 1,
    });
    expect(failPrompt).toContain('FAILED (exit code 1)');
    expect(failPrompt).toContain('ReferenceError: broken');
  });
});
