import { describe, expect, it } from 'vitest';
import { AgyStreamParser } from '../electron/services/agyStreamParser';

describe('AgyStreamParser', () => {
  it('handles NDJSON events split across arbitrary chunks', () => {
    const parser = new AgyStreamParser();
    const part1 = parser.push('{"type":"init","conversation_id":"conv-123","model":"Hydrogen"}\n{"type":"thin');
    expect(part1).toHaveLength(1);
    expect(part1[0].kind).toBe('meta');
    expect(part1[0].conversationId).toBe('conv-123');

    const part2 = parser.push(
      'king","delta":"Checking imports..."}\n{"type":"tool_use","name":"edit_file","input":{"path":"a.ts"}}\n',
    );
    expect(part2).toHaveLength(2);
    expect(part2[0].kind).toBe('thought');
    expect(part2[0].text).toBe('Checking imports...');
    expect(part2[1].kind).toBe('tool_use');
    expect(part2[1].toolName).toBe('edit_file');
  });

  it('parses tool_result, error, done, and plain text fallback lines', () => {
    const parser = new AgyStreamParser();
    const events = [
      ...parser.push('{"type":"tool_result","name":"run_command","output":"ok"}\n'),
      ...parser.push('{"type":"error","error":{"message":"Quota exceeded"}}\n'),
      ...parser.push('{"type":"result","response":"All edits complete"}\n'),
      ...parser.push('Plain diagnostic line'),
      ...parser.flush(),
    ];

    expect(events.map((e) => e.kind)).toEqual(['tool_result', 'error', 'done', 'text']);
    expect(events[1].text).toBe('Quota exceeded');
    expect(events[2].text).toBe('All edits complete');
    expect(events[3].text).toBe('Plain diagnostic line');
  });

  it('parses live agy 1.6+ stream-json init, step_update, and result events', () => {
    const parser = new AgyStreamParser();
    const events = [
      ...parser.push(
        '{"event":"init","conversation_id":"conv-live","init":{"model":"gemini-helium-medium","permission_mode":"request-review"}}\n',
      ),
      ...parser.push(
        '{"event":"step_update","step_update":{"conversation_id":"conv-live","step_type":"user_input","state":"DONE"}}\n',
      ),
      ...parser.push(
        '{"event":"step_update","step_update":{"conversation_id":"conv-live","step_type":"thinking","thinking_delta":"Analyzing..."}}\n',
      ),
      ...parser.push(
        '{"event":"step_update","step_update":{"conversation_id":"conv-live","step_type":"agent_response","state":"ACTIVE","text_delta":"Hel"}}\n',
      ),
      ...parser.push(
        '{"event":"step_update","step_update":{"conversation_id":"conv-live","step_type":"agent_response","state":"DONE","text_delta":"lo"}}\n',
      ),
      ...parser.push(
        '{"event":"result","result":{"conversation_id":"conv-live","status":"SUCCESS","response":"Hello"}}\n',
      ),
      ...parser.push(
        '{"event":"result","result":{"conversation_id":"conv-live","status":"ERROR","error":"Model unavailable"}}\n',
      ),
      ...parser.flush(),
    ];

    expect(events.map((e) => e.kind)).toEqual([
      'meta',
      'meta',
      'thought',
      'text',
      'text',
      'done',
      'error',
    ]);
    expect(events[0].conversationId).toBe('conv-live');
    expect(events[2].text).toBe('Analyzing...');
    expect(`${events[3].text}${events[4].text}`).toBe('Hello');
    expect(events[5].text).toBe('Hello');
    expect(events[6].text).toBe('Model unavailable');
  });

  it('extracts thinking_tokens, duration_seconds, and nested tool_info error messages', () => {
    const parser = new AgyStreamParser();
    const events = [
      ...parser.push(
        '{"event":"step_update","step_update":{"step_index":1,"step_type":"agent_response","state":"DONE","text_delta":"Hi","duration_seconds":3.17,"usage":{"input_tokens":100,"output_tokens":20,"thinking_tokens":274}}}\n',
      ),
      ...parser.push(
        '{"event":"step_update","step_update":{"step_index":2,"step_type":"tool","state":"ERROR","duration_seconds":0.15,"tool_info":{"name":"run_command","error":{"type":"TOOL_ERROR","message":"permission check failed"}}}}\n',
      ),
      ...parser.flush(),
    ];

    expect(events[0].thinkingTokens).toBe(274);
    expect(events[0].durationSeconds).toBe(3.17);
    expect(events[1].kind).toBe('error');
    expect(events[1].isFinalResult).toBe(false);
    expect(events[1].text).toBe('permission check failed');
  });
});
