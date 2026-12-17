# Changelog

## 1.0.0
- Initial baseline release of the official `anthropic` provider package (`provider.json` + `adapter.cjs`).
- Implemented Anthropic Messages API (`/v1/messages`) request formatting with system-prompt extraction, `tool_use` / `tool_result` message mapping, `anthropic-version: 2023-06-01`, and `x-api-key` + `Authorization: Bearer` headers.
- Added SSE stream parsing (`text_delta`, `thinking_delta`, `input_json_delta`, `message_start` cache/input token usage, `message_delta` output token usage), non-streaming response parsing, and `/v1/models` discovery.
- Configured default Claude 4.5 / 3.7 models (`claude-sonnet-4-5-20250929`, `claude-opus-4-5-20251101`, `claude-haiku-4-5-20251001`, `claude-3-7-sonnet-latest`) and `tierDefaults` (`reasoning`, `coding`, `fast`).
