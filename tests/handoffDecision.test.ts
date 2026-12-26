import { describe, expect, it } from 'vitest';
import {
  isFastConversationalPrompt,
  isLeanStandalonePrompt,
  isTrivialGreeting,
  mentionsAntigravityCapabilities,
  parseAskAgyDirective,
  parseRoutingDirective,
  resolveTurnRoute,
  shouldAutoHandoffToBuilder,
  splitThinkingStream,
  stripRoutingDirective,
} from '../shared/handoffDecision';
import type { ParsedHandoff } from '../shared/types';

function makeHandoff(overrides: Partial<ParsedHandoff> = {}): ParsedHandoff {
  return {
    rawMarkdown: '',
    summary: '',
    steps: [],
    fileBlocks: [],
    shellCommands: [],
    parsedAt: 0,
    ...overrides,
  };
}

describe('handoffDecision', () => {
  it('skips Builder handoff for bare greetings with no file blocks', () => {
    expect(isTrivialGreeting('hi')).toBe(true);
    expect(isTrivialGreeting('Hello!')).toBe(true);
    expect(shouldAutoHandoffToBuilder('hi', makeHandoff({ rawMarkdown: 'Hi there!' }))).toBe(false);
    expect(
      shouldAutoHandoffToBuilder(
        'hi',
        makeHandoff({
          rawMarkdown: '1. Confirm workspace loaded.',
          steps: ['Confirm workspace loaded.'],
        }),
      ),
    ).toBe(false);
  });

  it('skips Builder handoff for explanation/question prompts with no file blocks', () => {
    expect(
      shouldAutoHandoffToBuilder(
        'Explain the architecture',
        makeHandoff({ rawMarkdown: 'The app uses Electron + React.' }),
      ),
    ).toBe(false);
  });

  it('skips Builder handoff when Planner explicitly states no files need changes', () => {
    expect(
      shouldAutoHandoffToBuilder(
        'Check my project status',
        makeHandoff({
          rawMarkdown: 'No files were created or updated. Everything looks clean.',
          steps: ['Review workspace status.'],
        }),
      ),
    ).toBe(false);
  });

  it('hands off to Builder when file blocks or shell commands are present', () => {
    expect(
      shouldAutoHandoffToBuilder(
        'hi',
        makeHandoff({
          fileBlocks: [
            {
              id: 'b1',
              path: 'src/a.ts',
              language: 'ts',
              content: 'export const x = 1;',
              isDiff: false,
              sourceHint: 'heading',
            },
          ],
        }),
      ),
    ).toBe(true);

    expect(
      shouldAutoHandoffToBuilder(
        'run checks',
        makeHandoff({ shellCommands: ['npm test'] }),
      ),
    ).toBe(true);
  });

  it('hands off to Builder for actionable tasks with numbered steps', () => {
    expect(
      shouldAutoHandoffToBuilder(
        'Fix login bug',
        makeHandoff({
          rawMarkdown: '1. Update auth token validation.\n2. Re-run tests.',
          steps: ['Update auth token validation.', 'Re-run tests.'],
        }),
      ),
    ).toBe(true);
  });

  it('fast-paths casual conversational prompts and rejects file/action prompts', () => {
    expect(isFastConversationalPrompt('hi')).toBe(true);
    expect(isFastConversationalPrompt('Hello!')).toBe(true);
    expect(isFastConversationalPrompt('What can you do?')).toBe(true);
    expect(isFastConversationalPrompt('Fix src/app.ts')).toBe(false);
    expect(isFastConversationalPrompt('hi, can you update math.js?')).toBe(false);
  });

  it('parses and strips think-first routing directives including partial streaming tails', () => {
    const raw =
      'Here is your answer.\n\n<!-- twinpilot:route action=direct tier=fast reason=simple question -->';
    expect(parseRoutingDirective(raw)).toEqual({
      action: 'direct',
      tier: 'fast',
      reason: 'simple question',
      explicit: true,
    });
    expect(stripRoutingDirective(raw, false)).toBe('Here is your answer.');
    expect(stripRoutingDirective('Hello world\n<!-- twinpilot:rou', true)).toBe('Hello world');
    expect(stripRoutingDirective('Hello world <!--', true)).toBe('Hello world');

    const buildRaw =
      '1. Update math.js\n\n<!-- twinpilot:route action=build tier=fast reason=small single-file tweak -->';
    const route = resolveTurnRoute('Add subtract to math.js', makeHandoff({ rawMarkdown: buildRaw, steps: ['Update math.js'] }));
    expect(route).toEqual({
      action: 'build',
      tier: 'fast',
      reason: 'small single-file tweak',
      explicit: true,
    });

    const directRoute = resolveTurnRoute(
      'Explain math.js',
      makeHandoff({ rawMarkdown: raw }),
    );
    expect(directRoute.action).toBe('direct');
  });

  it('parses ask_agy directives and excludes twinpilot-gemini self-calls', () => {
    const raw =
      'Checking capabilities first.\n<!-- twinpilot:ask_agy skills=godot-engine-mastery,authentic-human-design mcp=blender,twinpilot-gemini rules=global -->';
    expect(parseAskAgyDirective(raw)).toEqual({
      skills: ['godot-engine-mastery', 'authentic-human-design'],
      mcp: ['blender'],
      rules: true,
    });
    expect(stripRoutingDirective(raw, false)).toBe('Checking capabilities first.');
  });

  it('splits streaming <thinking> blocks cleanly without leaking partial tags', () => {
    expect(splitThinkingStream('<thi', true)).toEqual({
      thought: '',
      answer: '',
      isInsideThinking: false,
    });
    expect(splitThinkingStream('<thinking>- Plan step 1\n- Check MCP</thi', true)).toEqual({
      thought: '- Plan step 1\n- Check MCP',
      answer: '',
      isInsideThinking: true,
    });
    expect(splitThinkingStream('<thinking>Reason here</thinking>\n\nFinal reply.', false)).toEqual({
      thought: 'Reason here',
      answer: 'Final reply.',
      isInsideThinking: false,
    });
  });

  it('routes general standalone Q&A to the lean direct prompt path', () => {
    expect(isLeanStandalonePrompt('Explain the difference between TCP and UDP')).toBe(true);
    expect(isLeanStandalonePrompt('What is a closure in programming?')).toBe(true);
    expect(isLeanStandalonePrompt('I mean from the gemini chat or antigravity chat')).toBe(true);
    expect(
      isLeanStandalonePrompt(
        'okay the repopnse that comes from you take too much time to the TwinPiolt bridge cna you solve it',
      ),
    ).toBe(true);
    expect(isLeanStandalonePrompt('Build a calculator html file')).toBe(false);
    expect(isLeanStandalonePrompt('What Antigravity MCP servers are installed?')).toBe(false);
    expect(isLeanStandalonePrompt('Check src/index.ts for errors')).toBe(false);
    expect(mentionsAntigravityCapabilities('I mean from the gemini chat or antigravity chat')).toBe(false);
    expect(mentionsAntigravityCapabilities('What Antigravity MCP servers are installed?')).toBe(true);
    expect(mentionsAntigravityCapabilities('List my Antigravity skills')).toBe(true);
    expect(mentionsAntigravityCapabilities('Use blender to model a chair')).toBe(true);
    expect(mentionsAntigravityCapabilities('Explain photosynthesis')).toBe(false);
  });
});
