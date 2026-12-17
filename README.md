# Anthropic (`anthropic`)

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./provider.json)
[![Version](https://img.shields.io/badge/version-v1.0.0-green.svg)](./CHANGELOG.md)
[![Type](https://img.shields.io/badge/type-providers-purple.svg)](https://marketplace.ostrojs.com/providers/anthropic)
[![Category](https://img.shields.io/badge/category-cloud--llm-orange.svg)](https://marketplace.ostrojs.com/providers/anthropic)
[![Marketplace](https://img.shields.io/badge/Marketplace-providers%2Fanthropic-0ea5e9.svg)](https://marketplace.ostrojs.com/providers/anthropic)
[![Team](https://img.shields.io/badge/team-%40OstroCowork%2Fproviders-181717.svg)](https://github.com/OstroCowork)

> Official Anthropic Claude provider supporting Claude Sonnet 4.5, Opus 4.5, and Haiku 4.5 with prompt caching and extended thinking.

- **Marketplace**: [https://marketplace.ostrojs.com/providers/anthropic](https://marketplace.ostrojs.com/providers/anthropic)
- **Maintainer Team**: `@OstroCowork/providers`

## Endpoint & Protocol

| Field | Value |
| :--- | :--- |
| **Default Base URL** | `https://api.anthropic.com/v1` |
| **Provider Type / Protocol** | `anthropic` (Anthropic Messages API) |
| **Auth Type** | `api_key` |
| **Entry Point** | `adapter.cjs` |
| **Publisher Tier** | `official_default` |
| **Audience** | `system_only` |
| **Removable** | `true` |

## Adapter Implementation (`adapter.cjs`)

Exports `id: 'anthropic'` along with `buildRequest`, `parseStreamLine`, `parseResponse`, `buildModelsRequest`, and `parseModelsResponse`:

- **Request Formatting (`buildRequest`)**:
  - Normalizes `baseUrl` (default `https://api.anthropic.com/v1`) and targets `${root}/messages` when ending in `/v1`, `root` if already ending in `/messages`, or `${root}/v1/messages` otherwise.
  - Sends `Content-Type: application/json` and `anthropic-version: 2023-06-01`; when `apiKey` is provided, sets both `x-api-key` and `Authorization: Bearer <apiKey>`.
  - Translates OpenAI-style messages via `convertMessages`: extracts `system` messages into top-level `system` (joined by `\n\n`), maps `role: 'tool'` entries to `user` `tool_result` blocks, and converts `assistant` `tool_calls` into `text` + `tool_use` content blocks.
  - Translates tool definitions via `convertTools` to Anthropic `{ name, description, input_schema }` format and sets `max_tokens: 8192` and `stream: input.stream !== false`.
- **Streaming & SSE Parsing (`parseStreamLine`)**:
  - Parses `data:` SSE lines (`[DONE]` or empty payload returns `{ done: true }`).
  - Handles `message_start` (captures `state.inputTokens` and emits `prompt_tokens`, `cache_read_input_tokens`, and `cache_creation_input_tokens`).
  - Handles `content_block_start` (`tool_use`), `content_block_delta` (`text_delta` → `delta`, `thinking_delta` → `reasoningDelta`, `input_json_delta` → `toolCalls` `argumentsDelta`), `message_delta` (emits `prompt_tokens` and `completion_tokens`), and `message_stop`.
- **Non-Streaming Parsing (`parseResponse`)**:
  - Aggregates `text`, `thinking`, and `tool_use` blocks from `rawJson.content` and maps `rawJson.usage` (`prompt_tokens`, `completion_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`).
- **Model Discovery (`buildModelsRequest` / `parseModelsResponse`)**:
  - Queries `GET` `${root}/models` (or `${root}/v1/models`) with `anthropic-version: 2023-06-01` and optional `x-api-key`.
  - Maps `rawJson.data` entries to `{ id, name: m.display_name || m.id }`.

## Efforts & Capabilities

- **Supported Efforts**: `low`, `medium`, `high`
- **Tier Defaults**:
  - `reasoning`: `claude-opus-4-5-20251101` (`effort: "high"`)
  - `coding`: `claude-sonnet-4-5-20250929` (`effort: "medium"`)
  - `fast`: `claude-haiku-4-5-20251001` (`effort: "low"`)

## Supported Models

| Model ID | Display Name | Default |
| :--- | :--- | :---: |
| `claude-sonnet-4-5-20250929` | Claude Sonnet 4.5 | Yes |
| `claude-opus-4-5-20251101` | Claude Opus 4.5 | No |
| `claude-haiku-4-5-20251001` | Claude Haiku 4.5 | No |
| `claude-3-7-sonnet-latest` | Claude 3.7 Sonnet | No |

## Package Files

| File | Purpose |
| :--- | :--- |
| `provider.json` | Extension manifest, default models, tier defaults, and repository metadata |
| `adapter.cjs` | Anthropic Messages API request builder, SSE/response parser, and model discovery adapter |
| `README.md` | Package documentation |
| `CHANGELOG.md` | Version release history |

## Install

```text
ostro-cowork://install?type=providers&slug=anthropic&repo=https://github.com/OstroCowork/anthropic
```

---

© 2026 Amar Kumar Singh (OstroJS / Ostro Cowork) — Apache-2.0
