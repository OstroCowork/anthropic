'use strict';

/**
 * Anthropic Provider Adapter (adapter.cjs)
 * Owns Anthropic Messages API (/v1/messages) request formatting, headers,
 * SSE stream parsing (text_delta, thinking_delta, input_json_delta, usage),
 * non-streaming response parsing, and /v1/models discovery.
 */

function normalizeRoot(baseUrl) {
  return String(baseUrl || 'https://api.anthropic.com/v1').trim().replace(/\/+$/, '');
}

function convertTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  return tools
    .map((t) => {
      const fn = t && t.function ? t.function : t;
      if (!fn || !fn.name) return null;
      return {
        name: String(fn.name),
        description: String(fn.description || ''),
        input_schema: fn.parameters || { type: 'object', properties: {} },
      };
    })
    .filter(Boolean);
}

function convertMessages(messages) {
  const systemParts = [];
  const out = [];
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || 'user');
    if (role === 'system') {
      if (typeof m.content === 'string' && m.content.trim()) {
        systemParts.push(m.content);
      }
      continue;
    }
    if (role === 'tool') {
      out.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: String(m.tool_call_id || 'tool_call'),
            content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''),
          },
        ],
      });
      continue;
    }
    if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const blocks = [];
      if (typeof m.content === 'string' && m.content.trim()) {
        blocks.push({ type: 'text', text: m.content });
      }
      for (const tc of m.tool_calls) {
        let parsedInput = {};
        try {
          parsedInput = JSON.parse((tc.function && tc.function.arguments) || '{}');
        } catch {
          parsedInput = {};
        }
        blocks.push({
          type: 'tool_use',
          id: String(tc.id || 'toolu_0'),
          name: String((tc.function && tc.function.name) || ''),
          input: parsedInput,
        });
      }
      out.push({ role: 'assistant', content: blocks });
      continue;
    }
    out.push({
      role: role === 'assistant' ? 'assistant' : 'user',
      content: m.content == null ? '' : m.content,
    });
  }
  return { system: systemParts.join('\n\n'), messages: out };
}

function buildRequest(input) {
  const root = normalizeRoot(input.baseUrl);
  const url = root.endsWith('/messages')
    ? root
    : root.endsWith('/v1')
      ? `${root}/messages`
      : `${root}/v1/messages`;

  const headers = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  const key = String(input.apiKey || '').trim();
  if (key) {
    headers['x-api-key'] = key;
    headers['Authorization'] = `Bearer ${key}`;
  }

  const converted = convertMessages(input.messages);
  const anthropicTools = convertTools(input.tools);
  const body = {
    model: input.model,
    max_tokens: Number(input.maxTokens) > 0 ? Number(input.maxTokens) : 8192,
    stream: input.stream !== false,
    ...(converted.system ? { system: converted.system } : {}),
    messages: converted.messages,
    ...(anthropicTools.length > 0 ? { tools: anthropicTools } : {}),
  };

  return { url, method: 'POST', headers, body };
}

function parseStreamLine(line, state) {
  const trimmed = String(line || '').trim();
  if (!trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return { done: true };

  let evt;
  try {
    evt = JSON.parse(payload);
  } catch {
    return null;
  }

  if (evt.type === 'message_start' && evt.message && evt.message.usage) {
    const u = evt.message.usage;
    state.inputTokens = u.input_tokens || 0;
    return {
      usage: {
        prompt_tokens: u.input_tokens || 0,
        cache_read_input_tokens: u.cache_read_input_tokens || 0,
        cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
      },
    };
  }

  if (evt.type === 'content_block_start' && evt.content_block && evt.content_block.type === 'tool_use') {
    const idx = typeof evt.index === 'number' ? evt.index : 0;
    return {
      toolCalls: [
        {
          index: idx,
          id: String(evt.content_block.id || `toolu_${idx}`),
          name: String(evt.content_block.name || ''),
          argumentsDelta: '',
        },
      ],
    };
  }

  if (evt.type === 'content_block_delta' && evt.delta) {
    if (evt.delta.type === 'text_delta' && evt.delta.text) {
      return { delta: String(evt.delta.text) };
    }
    if (evt.delta.type === 'thinking_delta' && evt.delta.thinking) {
      return { reasoningDelta: String(evt.delta.thinking) };
    }
    if (evt.delta.type === 'input_json_delta' && typeof evt.delta.partial_json === 'string') {
      const idx = typeof evt.index === 'number' ? evt.index : 0;
      return {
        toolCalls: [{ index: idx, argumentsDelta: evt.delta.partial_json }],
      };
    }
  }

  if (evt.type === 'message_delta' && evt.usage) {
    return {
      usage: {
        prompt_tokens: state.inputTokens || 0,
        completion_tokens: evt.usage.output_tokens || 0,
      },
    };
  }

  if (evt.type === 'message_stop') return { done: true };
  return null;
}

function parseResponse(rawJson) {
  const blocks = Array.isArray(rawJson && rawJson.content) ? rawJson.content : [];
  let content = '';
  let reasoning = '';
  const toolCalls = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') content += b.text;
    if (b.type === 'thinking' && typeof b.thinking === 'string') reasoning += b.thinking;
    if (b.type === 'tool_use') {
      toolCalls.push({
        id: String(b.id || `toolu_${toolCalls.length}`),
        name: String(b.name || ''),
        arguments: JSON.stringify(b.input || {}),
      });
    }
  }
  const u = rawJson && rawJson.usage ? rawJson.usage : undefined;
  return {
    content,
    reasoning,
    toolCalls,
    usage: u
      ? {
          prompt_tokens: u.input_tokens || 0,
          completion_tokens: u.output_tokens || 0,
          cache_read_input_tokens: u.cache_read_input_tokens || 0,
          cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
        }
      : undefined,
  };
}

function buildModelsRequest(baseUrl, apiKey) {
  const root = normalizeRoot(baseUrl);
  const url = root.endsWith('/v1') ? `${root}/models` : `${root}/v1/models`;
  const headers = { 'anthropic-version': '2023-06-01' };
  if (apiKey && String(apiKey).trim()) headers['x-api-key'] = String(apiKey).trim();
  return { url, headers };
}

function parseModelsResponse(rawJson) {
  const list = Array.isArray(rawJson && rawJson.data) ? rawJson.data : [];
  return list
    .filter((m) => m && typeof m.id === 'string')
    .map((m) => ({ id: m.id, name: m.display_name || m.id }));
}

function heuristicTiers(list, fallback) {
  const pick = (regex) => list.find((m) => regex.test(m));
  const reasoningModel = pick(/(opus|thinking|extended|claude-4)/i) || fallback;
  const codingModel = pick(/(sonnet|coder|dev)/i) || fallback;
  const fastModel = pick(/(haiku|mini|instant|fast)/i) || fallback;
  return {
    reasoning: { modelId: reasoningModel, effort: 'high' },
    coding: { modelId: codingModel, effort: 'medium' },
    fast: { modelId: fastModel, effort: 'low' },
  };
}

function clampSuggestionSet(obj, list, fallbackSet, allowed, defaultModel) {
  let validCount = 0;
  const pickSlot = (tier, defEffort) => {
    const raw = obj && obj[tier];
    const id = raw && typeof raw.modelId === 'string' ? raw.modelId.trim() : '';
    const eff = raw && typeof raw.effort === 'string' ? raw.effort.trim().toLowerCase() : '';
    const effort = eff === 'low' || eff === 'medium' || eff === 'high' ? eff : defEffort;
    if (id && allowed.has(id)) {
      validCount += 1;
      return { modelId: id, effort };
    }
    const fb = fallbackSet[tier] && allowed.has(fallbackSet[tier].modelId) ? fallbackSet[tier].modelId : defaultModel;
    return { modelId: fb, effort };
  };
  const set = {
    reasoning: pickSlot('reasoning', 'high'),
    coding: pickSlot('coding', 'medium'),
    fast: pickSlot('fast', 'low'),
  };
  return validCount > 0 ? set : null;
}

async function suggestTiers(req, fetchFn) {
  const imported = Array.isArray(req && req.importedModels) ? req.importedModels : Array.isArray(req) ? req : [];
  const list = Array.from(new Set(imported.map((m) => String(m || '').trim()).filter(Boolean)));
  if (list.length === 0) throw new Error('No imported models found for this provider. Fetch or add models first.');
  const allowed = new Set(list);
  const rawDefault = req && typeof req.defaultModel === 'string' ? req.defaultModel.trim() : '';
  const fallback = rawDefault && allowed.has(rawDefault) ? rawDefault : list[0];
  const pluginSet = heuristicTiers(list, fallback);
  const cleanUrl = req && typeof req.baseUrl === 'string' ? req.baseUrl.trim() : '';
  const cleanKey = req && typeof req.apiKey === 'string' ? req.apiKey.trim() : '';
  const providerId = (req && req.providerId) || 'anthropic';
  const httpFetch = typeof fetchFn === 'function' ? fetchFn : fetch;

  if (cleanUrl && cleanKey) {
    try {
      const httpReq = buildRequest({
        baseUrl: cleanUrl,
        apiKey: cleanKey,
        model: fallback,
        stream: false,
        effort: 'low',
        tools: [],
        messages: [
          { role: 'system', content: 'Return strict JSON only. Use only model IDs listed by the user.' },
          {
            role: 'user',
            content:
              `Classify ONLY from these imported model IDs into reasoning/coding/fast tiers: ${JSON.stringify(list)}\n` +
              'Every "modelId" MUST be copied verbatim from the array above. ' +
              'Respond ONLY with raw JSON: {"reasoning":{"modelId":"...","effort":"high"},"coding":{"modelId":"...","effort":"medium"},"fast":{"modelId":"...","effort":"low"}}',
          },
        ],
      });
      const res = await httpFetch(httpReq.url, {
        method: httpReq.method,
        headers: httpReq.headers,
        body: JSON.stringify(httpReq.body),
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const parsed = parseResponse(await res.json());
        const clean = String(parsed.content || '').replace(/```json|```/gi, '').trim();
        const start = clean.indexOf('{');
        const end = clean.lastIndexOf('}');
        if (start !== -1 && end > start) {
          const obj = JSON.parse(clean.slice(start, end + 1));
          const aiSet = clampSuggestionSet(obj, list, pluginSet, allowed, fallback);
          if (aiSet) return { tierMap: { providerId, ...aiSet }, source: 'ai', usedProvider: 'anthropic', usedModel: fallback };
        }
      }
    } catch {
      // fall back to plugin heuristic
    }
  }
  return { tierMap: { providerId, ...pluginSet }, source: 'plugin' };
}

function applyPromptCache(input) {
  const nextBody = { ...(input.body || {}) };
  if (input.toolChoice && Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
    nextBody.tool_choice = input.toolChoice === 'none' ? { type: 'none' } : { type: 'auto' };
  }
  let cacheApplied = false;
  if (typeof nextBody.system === 'string' && nextBody.system.length >= 256) {
    nextBody.system = [{ type: 'text', text: nextBody.system, cache_control: { type: 'ephemeral' } }];
    cacheApplied = true;
  }
  if (Array.isArray(nextBody.tools) && nextBody.tools.length > 0) {
    nextBody.tools = nextBody.tools.map((t, idx) =>
      idx === nextBody.tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t
    );
    cacheApplied = true;
  }
  if (Array.isArray(nextBody.messages) && nextBody.messages.length >= 2) {
    const msgs = nextBody.messages.map((m) => ({ ...m }));
    const bpIdx = msgs.length - 1;
    const target = msgs[bpIdx];
    if (target && typeof target.content === 'string' && target.content.length >= 256) {
      msgs[bpIdx] = { ...target, content: [{ type: 'text', text: target.content, cache_control: { type: 'ephemeral' } }] };
      nextBody.messages = msgs;
      cacheApplied = true;
    } else if (target && Array.isArray(target.content) && target.content.length > 0) {
      const blocks = target.content.map((b, idx) =>
        idx === target.content.length - 1 && b && typeof b === 'object'
          ? { ...b, cache_control: { type: 'ephemeral' } }
          : b
      );
      msgs[bpIdx] = { ...target, content: blocks };
      nextBody.messages = msgs;
      cacheApplied = true;
    }
  }
  return { body: nextBody, headers: input.headers, cacheApplied };
}

module.exports = {
  id: 'anthropic',
  buildRequest,
  applyPromptCache,
  parseStreamLine,
  parseResponse,
  buildModelsRequest,
  parseModelsResponse,
  suggestTiers,
};
