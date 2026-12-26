import type { AgyStreamEvent } from '../../shared/types';

let eventSeq = 0;
function nextId(): string {
  eventSeq += 1;
  return `agy_evt_${Date.now()}_${eventSeq}`;
}

/**
 * Stateful NDJSON parser for `agy --output-format stream-json`.
 * Supports both legacy `{ type: ... }` events and live agy 1.6+
 * `{ event: "init" | "step_update" | "result", ... }` events.
 */
export class AgyStreamParser {
  private buffer = '';

  push(chunk: string): AgyStreamEvent[] {
    this.buffer += chunk;
    const events: AgyStreamEvent[] = [];
    const lines = this.buffer.split(/\r?\n/);
    // Retain final incomplete line in buffer
    this.buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      events.push(this.parseLine(trimmed));
    }
    return events;
  }

  flush(): AgyStreamEvent[] {
    const trimmed = this.buffer.trim();
    this.buffer = '';
    if (!trimmed) return [];
    return [this.parseLine(trimmed)];
  }

  private parseLine(line: string): AgyStreamEvent {
    const now = Date.now();
    if (!line.startsWith('{')) {
      return {
        id: nextId(),
        timestamp: now,
        kind: 'text',
        text: line,
        raw: line,
      };
    }

    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return {
        id: nextId(),
        timestamp: now,
        kind: 'text',
        text: line,
        raw: line,
      };
    }

    const type = String(obj.type ?? obj.event ?? obj.kind ?? '').toLowerCase();
    const convId =
      typeof obj.conversation_id === 'string'
        ? obj.conversation_id
        : typeof obj.conversationId === 'string'
          ? obj.conversationId
          : typeof obj.session_id === 'string'
            ? obj.session_id
            : undefined;

    if (type === 'init' || type === 'session' || type === 'meta') {
      const initObj =
        obj.init && typeof obj.init === 'object' ? (obj.init as Record<string, unknown>) : null;
      const model =
        typeof initObj?.model === 'string'
          ? initObj.model
          : typeof obj.model === 'string'
            ? obj.model
            : null;
      return {
        id: nextId(),
        timestamp: now,
        kind: 'meta',
        conversationId: convId,
        text: model ? `Connected to ${model}` : 'Session started',
        raw: line,
      };
    }

    // Live agy.exe 1.6+ stream-json `step_update` envelope
    if (type === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
      const su = obj.step_update as Record<string, unknown>;
      const stepConvId =
        typeof su.conversation_id === 'string' ? su.conversation_id : convId;
      const stepType = String(su.step_type ?? '').toLowerCase();
      const state = String(su.state ?? '').toUpperCase();
      const stepIndex = typeof su.step_index === 'number' ? su.step_index : undefined;
      const durationSeconds =
        typeof su.duration_seconds === 'number' ? su.duration_seconds : undefined;
      const usageObj =
        su.usage && typeof su.usage === 'object' ? (su.usage as Record<string, unknown>) : null;
      const thinkingTokens =
        typeof usageObj?.thinking_tokens === 'number' ? usageObj.thinking_tokens : undefined;
      const inputTokens =
        typeof usageObj?.input_tokens === 'number' ? usageObj.input_tokens : undefined;
      const outputTokens =
        typeof usageObj?.output_tokens === 'number' ? usageObj.output_tokens : undefined;
      const toolInfoObj =
        su.tool_info && typeof su.tool_info === 'object'
          ? (su.tool_info as Record<string, unknown>)
          : null;

      if (su.error || state === 'ERROR' || toolInfoObj?.error) {
        const errPayload = su.error ?? toolInfoObj?.error ?? su.text_delta ?? su.message ?? 'Step failed';
        const errMessage =
          errPayload && typeof errPayload === 'object' && 'message' in errPayload
            ? String((errPayload as { message: unknown }).message)
            : extractText(errPayload) || 'Step failed';
        return {
          id: nextId(),
          timestamp: now,
          kind: 'error',
          stepIndex,
          durationSeconds,
          conversationId: stepConvId,
          isFinalResult: false,
          text: errMessage,
          raw: line,
        };
      }

      if (su.thinking_delta !== undefined || stepType.includes('thinking') || stepType.includes('thought')) {
        return {
          id: nextId(),
          timestamp: now,
          kind: 'thought',
          stepIndex,
          durationSeconds,
          thinkingTokens,
          inputTokens,
          outputTokens,
          conversationId: stepConvId,
          text: extractText(su.thinking_delta ?? su.text_delta ?? su.content),
          raw: line,
        };
      }

      if (su.tool_call || su.tool_name || toolInfoObj || stepType.includes('tool')) {
        const tc =
          su.tool_call && typeof su.tool_call === 'object'
            ? (su.tool_call as Record<string, unknown>)
            : null;
        const toolName = String(
          su.tool_name ?? toolInfoObj?.name ?? tc?.name ?? tc?.tool_name ?? su.name ?? 'tool',
        );
        if (state === 'DONE') {
          const resRaw = su.tool_result ?? su.output ?? toolInfoObj?.output ?? toolInfoObj?.result;
          return {
            id: nextId(),
            timestamp: now,
            kind: 'tool_result',
            stepIndex,
            durationSeconds,
            conversationId: stepConvId,
            toolName,
            toolResult:
              typeof resRaw === 'string' ? resRaw : resRaw ? JSON.stringify(resRaw, null, 2) : '',
            raw: line,
          };
        }
        const argsRaw =
          su.tool_args ??
          toolInfoObj?.parameters ??
          toolInfoObj?.args ??
          tc?.args ??
          tc?.input ??
          tc?.arguments ??
          su.args;
        return {
          id: nextId(),
          timestamp: now,
          kind: 'tool_use',
          stepIndex,
          durationSeconds,
          conversationId: stepConvId,
          toolName,
          toolArgs:
            typeof argsRaw === 'string' ? argsRaw : argsRaw ? JSON.stringify(argsRaw, null, 2) : '',
          raw: line,
        };
      }

      if (stepType === 'agent_response') {
        return {
          id: nextId(),
          timestamp: now,
          kind: 'text',
          stepIndex,
          durationSeconds,
          thinkingTokens,
          inputTokens,
          outputTokens,
          conversationId: stepConvId,
          text: typeof su.text_delta === 'string' ? su.text_delta : '',
          raw: line,
        };
      }

      if (typeof su.text_delta === 'string' && su.text_delta.length > 0 && stepType !== 'user_input') {
        return {
          id: nextId(),
          timestamp: now,
          kind: 'text',
          stepIndex,
          conversationId: stepConvId,
          text: su.text_delta,
          raw: line,
        };
      }

      return {
        id: nextId(),
        timestamp: now,
        kind: 'meta',
        stepIndex,
        conversationId: stepConvId,
        raw: line,
      };
    }

    if (type.includes('thought') || type.includes('thinking') || type.includes('reasoning')) {
      return {
        id: nextId(),
        timestamp: now,
        kind: 'thought',
        conversationId: convId,
        text: extractText(obj.delta ?? obj.text ?? obj.content ?? obj.thought),
        raw: line,
      };
    }

    if (type === 'tool_use' || type === 'tool_call' || type === 'function_call') {
      const toolName = String(obj.name ?? obj.tool ?? obj.tool_name ?? 'tool');
      const argsRaw = obj.input ?? obj.args ?? obj.arguments ?? obj.parameters;
      const toolArgs =
        typeof argsRaw === 'string' ? argsRaw : argsRaw ? JSON.stringify(argsRaw, null, 2) : '';
      return {
        id: nextId(),
        timestamp: now,
        kind: 'tool_use',
        conversationId: convId,
        toolName,
        toolArgs,
        raw: line,
      };
    }

    if (type === 'tool_result' || type === 'function_response') {
      const toolName =
        typeof obj.name === 'string' ? obj.name : typeof obj.tool === 'string' ? obj.tool : undefined;
      const resRaw = obj.output ?? obj.result ?? obj.content ?? obj.response;
      const toolResult =
        typeof resRaw === 'string' ? resRaw : resRaw ? JSON.stringify(resRaw, null, 2) : '';
      return {
        id: nextId(),
        timestamp: now,
        kind: 'tool_result',
        conversationId: convId,
        toolName,
        toolResult,
        raw: line,
      };
    }

    if (type === 'error' || (obj.error && type !== 'result')) {
      const errObj = obj.error;
      const errText =
        typeof errObj === 'string'
          ? errObj
          : errObj && typeof errObj === 'object' && 'message' in errObj
            ? String((errObj as { message: unknown }).message)
            : extractText(obj.message ?? obj.text ?? obj.detail ?? line);
      return {
        id: nextId(),
        timestamp: now,
        kind: 'error',
        conversationId: convId,
        text: errText,
        raw: line,
      };
    }

    if (type === 'result' || type === 'done' || type === 'complete') {
      const resObj =
        obj.result && typeof obj.result === 'object'
          ? (obj.result as Record<string, unknown>)
          : null;
      const resConvId =
        typeof resObj?.conversation_id === 'string' ? resObj.conversation_id : convId;
      const status = typeof resObj?.status === 'string' ? resObj.status.toUpperCase() : null;

      if (resObj?.error || (status && status !== 'SUCCESS')) {
        return {
          id: nextId(),
          timestamp: now,
          kind: 'error',
          conversationId: resConvId,
          text: extractText(
            resObj?.error ?? resObj?.message ?? obj.error ?? 'Antigravity could not complete the request.',
          ),
          isFinalResult: true,
          raw: line,
        };
      }

      const resultText = extractText(
        resObj?.response ?? resObj?.text ?? obj.result ?? obj.response ?? obj.text ?? obj.content,
      );
      const resUsage =
        resObj?.usage && typeof resObj.usage === 'object'
          ? (resObj.usage as Record<string, unknown>)
          : null;
      return {
        id: nextId(),
        timestamp: now,
        kind: 'done',
        conversationId: resConvId,
        durationSeconds:
          typeof resObj?.duration_seconds === 'number' ? resObj.duration_seconds : undefined,
        thinkingTokens:
          typeof resUsage?.thinking_tokens === 'number' ? resUsage.thinking_tokens : undefined,
        inputTokens:
          typeof resUsage?.input_tokens === 'number' ? resUsage.input_tokens : undefined,
        outputTokens:
          typeof resUsage?.output_tokens === 'number' ? resUsage.output_tokens : undefined,
        text: resultText,
        isFinalResult: true,
        raw: line,
      };
    }

    // Standard message / delta objects
    const text = extractText(
      obj.delta ?? obj.text ?? obj.content ?? obj.message ?? obj.response ?? '',
    );
    return {
      id: nextId(),
      timestamp: now,
      kind: text ? 'text' : 'meta',
      conversationId: convId,
      text: text || undefined,
      raw: line,
    };
  }
}

function extractText(val: unknown): string {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'text' in item) {
          return String((item as { text: unknown }).text);
        }
        return '';
      })
      .join('');
  }
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (typeof rec.text === 'string') return rec.text;
    if (typeof rec.content === 'string') return rec.content;
  }
  return '';
}
