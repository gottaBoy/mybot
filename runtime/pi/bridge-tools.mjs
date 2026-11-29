import { readFile } from 'node:fs/promises'
import { AuthStorage } from './node_modules/@earendil-works/pi-coding-agent/dist/core/auth-storage.js'
import { ModelRuntime } from './node_modules/@earendil-works/pi-coding-agent/dist/core/model-runtime.js'

const VERSION = '1.5.0'
const MAX_BYTES = 1024 * 1024
const MAX_TEXT = 32768
const MAX_ARGS = 16384
const provider = 'mybot-explicit'
const abort = new AbortController()
let requests = 0
let events = 0
let httpStatus = null
let requestFailure = null
let usageSeen = false
let wireUsage = { input: null, output: null, native: null, read: null, write: null }
let interrupted = false
const failure = (code) => Object.assign(new Error(code), { safeCode: code })
const invalid = () => { throw failure('pi_tools_invalid_input') }
const responseInvalid = () => { throw failure('pi_tools_invalid_response') }
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const object = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key))
const count = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null
const text = (value, maximum = MAX_BYTES) => typeof value === 'string' &&
  Buffer.byteLength(value) <= maximum && !value.includes('\0') &&
  !/[\uD800-\uDFFF]/u.test(value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ''))
const id = (value) => text(value, 640) && value.length >= 1 && [...value].length <= 160 && !/[\x00-\x1f]/.test(value)
const name = (value) => text(value, 80) && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(value)
const jsonSize = (value) => Buffer.byteLength(JSON.stringify(value))

function jsonValue(value, depth = 0) {
  if (depth > 32) return false
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'string') return text(value)
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => jsonValue(item, depth + 1))
  return record(value) && Object.entries(value).every(([key, item]) => text(key) && jsonValue(item, depth + 1))
}
function nativeUsage(value) {
  return object(value, ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens', 'cost']) &&
    ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'].every((key) => count(value[key]) !== null) &&
    value.totalTokens === value.input + value.output + value.cacheRead + value.cacheWrite &&
    object(value.cost, ['input', 'output', 'cacheRead', 'cacheWrite', 'total']) &&
    Object.values(value.cost).every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0)
}
function toolCall(value) {
  return object(value, ['type', 'id', 'name', 'arguments']) && value.type === 'toolCall' &&
    id(value.id) && name(value.name) && record(value.arguments) &&
    jsonValue(value.arguments) && jsonSize(value.arguments) <= MAX_ARGS
}
function assistant(value, model) {
  if (!object(value, ['role', 'content', 'api', 'provider', 'model', 'usage', 'stopReason', 'timestamp']) ||
      value.role !== 'assistant' || value.api !== 'openai-completions' || value.provider !== provider ||
      value.model !== model || count(value.timestamp) === null || !nativeUsage(value.usage) ||
      !['stop', 'length', 'toolUse'].includes(value.stopReason) ||
      !Array.isArray(value.content) || value.content.length < 1 || value.content.length > 64) return false
  const calls = value.content.filter((part) => part.type === 'toolCall')
  const body = value.content.filter((part) => part.type === 'text').map((part) => part.text).join('')
  return value.content.every((part) => toolCall(part) ||
      object(part, ['type', 'text']) && part.type === 'text' && text(part.text, MAX_TEXT)) &&
    text(body, MAX_TEXT) && (calls.length || body.trim()) && calls.length <= 16 &&
    new Set(calls.map((call) => call.id)).size === calls.length &&
    (value.stopReason === 'length' || Boolean(calls.length) === (value.stopReason === 'toolUse'))
}
function transcript(messages, model) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 64) return false
  const pending = new Map()
  const seen = new Set()
  let user = false
  let loop = false
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]
    if (!record(message)) return false
    if (['system', 'user'].includes(message.role)) {
      if (!object(message, ['role', 'content', 'timestamp']) || loop ||
          message.role === 'system' && index !== 0 || message.role === 'user' && user ||
          count(message.timestamp) === null ||
          !(text(message.content) || Array.isArray(message.content) && message.content.length > 0 &&
            message.content.every((part) => object(part, ['type', 'text']) && part.type === 'text' && text(part.text))))
        return false
      user ||= message.role === 'user'
    } else if (message.role === 'assistant') {
      if (!user || pending.size || !assistant(message, model) || message.stopReason !== 'toolUse') return false
      loop = true
      for (const call of message.content.filter((part) => part.type === 'toolCall')) {
        if (seen.has(call.id)) return false
        seen.add(call.id)
        pending.set(call.id, call.name)
      }
    } else if (message.role === 'toolResult') {
      const keys = ['role', 'toolCallId', 'toolName', 'content', 'isError', 'timestamp']
      if (!object(message, Object.hasOwn(message, 'details') ? [...keys, 'details'] : keys) ||
          !pending.has(message.toolCallId) || pending.get(message.toolCallId) !== message.toolName ||
          typeof message.isError !== 'boolean' || count(message.timestamp) === null ||
          !Array.isArray(message.content) || !message.content.length || jsonSize(message.content) > 131072 ||
          !message.content.every((part) => object(part, ['type', 'text']) && part.type === 'text' && text(part.text, 65536)) ||
          Object.hasOwn(message, 'details') && (!record(message.details) || !jsonValue(message.details) ||
            jsonSize(message.details) > MAX_ARGS)) return false
      pending.delete(message.toolCallId)
    } else return false
  }
  return user && pending.size === 0
}
function tools(value) {
  if (!Array.isArray(value) || value.length !== 2) return false
  const [read, search] = value
  // The declarations originate in pi_harness, but this boundary also rejects
  // executable properties, new tool names and schema expansion.
  return value.every((tool) => object(tool, ['name', 'description', 'parameters']) && text(tool.description, 512)) &&
    read.name === 'read_selected_file' && search.name === 'search_selected_text' &&
    JSON.stringify(read.parameters) === JSON.stringify({
      type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 400 } },
      required: ['path'], additionalProperties: false,
    }) && JSON.stringify(search.parameters) === JSON.stringify({
      type: 'object', properties: {
        query: { type: 'string', minLength: 1, maxLength: 2000 },
        max_matches: { type: 'integer', minimum: 1, maximum: 50 },
      }, required: ['query', 'max_matches'], additionalProperties: false,
    })
}
function wireCounts(value) {
  const result = { input: null, output: null, native: null, read: null, write: null }
  if (!record(value)) return result
  result.output = count(value.completion_tokens)
  const prompt = count(value.prompt_tokens)
  const details = Object.hasOwn(value, 'prompt_tokens_details') ? value.prompt_tokens_details : {}
  if (prompt === null || !record(details)) return result
  const reads = [
    [details, 'cached_tokens'], [value, 'prompt_cache_hit_tokens'], [value, 'cached_tokens'],
  ].filter(([parent, key]) => Object.hasOwn(parent, key)).map(([parent, key]) => count(parent[key]))
  let read = reads.length ? reads[0] : null
  let write = Object.hasOwn(details, 'cache_write_tokens') ? count(details.cache_write_tokens) : null
  if (reads.some((item) => item === null || item !== read) ||
      Object.hasOwn(details, 'cache_write_tokens') && write === null ||
      (read ?? 0) > prompt || (write ?? 0) > prompt - (read ?? 0)) return result
  if (prompt === 0) { read ??= 0; write ??= 0 }
  return { input: prompt, output: result.output,
    native: read !== null && write !== null ? prompt - read - write : null, read, write }
}
function diagnostics(unknown = false) {
  return {
    sdk_version: VERSION, requests, events, http_status: httpStatus,
    fixed_tools: true, resources_disabled: true, session_in_memory: true,
    retries_disabled: true, cache_warming_disabled: true, outcome_unknown: unknown,
  }
}
for (const [sig, exit] of [['SIGTERM', 143], ['SIGINT', 130]]) {
  process.on(sig, () => { interrupted = true; abort.abort(); process.exit(exit) })
}

try {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || major === 22 && minor < 19) throw failure('pi_tools_not_available')
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > MAX_BYTES) invalid()
    chunks.push(chunk)
  }
  const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  if (!object(input, ['endpoint', 'model', 'api_key', 'messages', 'tools', 'max_tokens', 'timeout_ms']) ||
      !text(input.model, 150) || !input.model || input.model !== input.model.trim() ||
      /[\x00-\x1f]/.test(input.model) || !text(input.api_key, 8192) ||
      count(input.max_tokens) === null || input.max_tokens < 1 || input.max_tokens > 16384 ||
      count(input.timeout_ms) === null || input.timeout_ms < 1 || input.timeout_ms > 300000 ||
      !text(input.endpoint) || /[\x00-\x20]/.test(input.endpoint) ||
      !tools(input.tools) || !transcript(input.messages, input.model)) invalid()
  const endpoint = new URL(input.endpoint)
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash) invalid()
  const expectedUrl = `${endpoint.href.replace(/\/$/, '')}/chat/completions`
  const installed = JSON.parse(await readFile(new URL('./node_modules/@earendil-works/pi-coding-agent/package.json', import.meta.url)))
  if (installed.version !== VERSION) throw failure('pi_tools_not_available')
  const runtime = await ModelRuntime.create({
    credentials: AuthStorage.inMemory(), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  })
  runtime.registerProvider(provider, {
    baseUrl: endpoint.href.replace(/\/$/, ''), api: 'openai-completions', authHeader: Boolean(input.api_key),
    models: [{
      id: input.model, name: input.model, api: 'openai-completions', reasoning: false, input: ['text'],
      contextWindow: 1048576, maxTokens: input.max_tokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { maxTokensField: 'max_tokens', supportsStore: false, supportsDeveloperRole: false },
    }],
  })
  await runtime.setRuntimeApiKey(provider, input.api_key || 'mybot-no-key')
  const model = runtime.getModel(provider, input.model)
  if (!model) throw failure('pi_tools_not_available')
  const messages = structuredClone(input.messages)
  if (messages[0].role !== 'system') messages.unshift({ role: 'system', content: '', timestamp: 0 })
  messages[0].toolsAdded = input.tools
  const wireCalls = new Map()
  const wireIds = new Set()
  const rejectWire = () => {
    requestFailure = 'pi_tools_invalid_response'
    responseInvalid()
  }
  const stream = runtime.streamSimple(model, { messages }, {
    signal: abort.signal, maxTokens: input.max_tokens, maxRetries: 0, maxRetryDelayMs: 0,
    timeoutMs: input.timeout_ms, cacheRetention: 'none', reasoning: 'off', transport: 'sse',
    identity: { attribution: null }, env: {},
    fetch: async (url, init) => {
      if (String(url) !== expectedUrl || init?.method !== 'POST' || requests !== 0)
        throw failure('pi_tools_policy_violation')
      requests++
      const headers = new Headers(init.headers)
      if (!input.api_key) headers.delete('authorization')
      const response = await fetch(url, { ...init, headers, redirect: 'manual' })
      httpStatus = response.status
      if (!response.ok) {
        await response.body?.cancel()
        requestFailure = 'pi_tools_provider_rejected'
        throw failure(requestFailure)
      }
      if (!response.body) throw failure('pi_tools_invalid_response')
      let bytes = 0
      const reader = response.body.getReader()
      return new Response(new ReadableStream({
        async pull(controller) {
          try {
            const item = await reader.read()
            if (item.done) { controller.close(); return }
            bytes += item.value.byteLength
            if (bytes > MAX_BYTES) {
              requestFailure = 'pi_tools_output_limit'
              await reader.cancel()
              throw failure(requestFailure)
            }
            controller.enqueue(item.value)
          } catch (reason) { controller.error(reason) }
        },
        cancel: () => reader.cancel(),
      }), { status: response.status, headers: response.headers })
    },
    onProviderStreamEvent: (data) => {
      if (!record(data) || !Array.isArray(data.choices) || data.choices.length > 1) rejectWire()
      const delta = data.choices[0]?.delta
      if (delta?.content !== undefined && delta.content !== null && !text(delta.content)) rejectWire()
      if (delta?.tool_calls !== undefined) {
        if (!Array.isArray(delta.tool_calls)) rejectWire()
        for (const fragment of delta.tool_calls) {
          if (!record(fragment) || count(fragment.index) === null || fragment.index > 15 ||
              fragment.type !== undefined && fragment.type !== 'function' ||
              fragment.function !== undefined && !record(fragment.function)) rejectWire()
          const current = wireCalls.get(fragment.index) ?? { id: null, name: null, arguments: '' }
          if (fragment.id !== undefined) {
            if (!id(fragment.id) || current.id !== null && current.id !== fragment.id ||
                current.id === null && wireIds.has(fragment.id)) rejectWire()
            current.id = fragment.id
            wireIds.add(fragment.id)
          }
          if (fragment.function?.name !== undefined) {
            if (!name(fragment.function.name) || current.name !== null && current.name !== fragment.function.name)
              rejectWire()
            current.name = fragment.function.name
          }
          if (fragment.function?.arguments !== undefined) {
            if (!text(fragment.function.arguments, MAX_ARGS)) rejectWire()
            current.arguments += fragment.function.arguments
            if (Buffer.byteLength(current.arguments) > MAX_ARGS) rejectWire()
          }
          wireCalls.set(fragment.index, current)
        }
      }
      if (data?.usage !== undefined && data.usage !== null) {
        usageSeen = true
        wireUsage = wireCounts(data.usage)
      }
    },
  })
  let answer
  for await (const event of stream) {
    events++
    if (event.type === 'done') answer = event.message
    if (event.type === 'error') throw failure(requestFailure ?? 'pi_tools_connection_outcome_unknown')
  }
  if (requests !== 1 || !answer) responseInvalid()
  if (!['stop', 'length', 'toolUse'].includes(answer.stopReason)) responseInvalid()
  const content = []
  for (const part of answer.content) {
    if (part.type === 'thinking') continue
    if (part.type === 'text' && text(part.text, MAX_TEXT)) {
      content.push({ type: 'text', text: part.text })
    } else if (part.type === 'toolCall' && !part.argumentsError && !part.namespace) {
      const call = { type: 'toolCall', id: part.id, name: part.name, arguments: part.arguments }
      if (!toolCall(call)) responseInvalid()
      content.push(call)
    } else throw failure(part.type === 'text' ? 'pi_tools_output_limit' : 'pi_tools_invalid_response')
  }
  const body = content.filter((part) => part.type === 'text').map((part) => part.text).join('')
  if (Buffer.byteLength(body) > MAX_TEXT) throw failure('pi_tools_output_limit')
  const calls = content.filter((part) => part.type === 'toolCall').map(({ id, name, arguments: args }) => ({
    id, name, arguments: args,
  }))
  if (calls.length !== wireCalls.size) responseInvalid()
  for (const wire of wireCalls.values()) {
    let args
    try { args = JSON.parse(wire.arguments) } catch { responseInvalid() }
    const call = calls.find((item) => item.id === wire.id)
    if (!record(args) || !call || call.name !== wire.name ||
        JSON.stringify(call.arguments) !== JSON.stringify(args)) responseInvalid()
  }
  if (!body.trim() && !calls.length) throw failure('pi_tools_empty_response')
  const previousIds = new Set(input.messages.filter((item) => item.role === 'assistant')
    .flatMap((item) => item.content.filter((part) => part.type === 'toolCall').map((part) => part.id)))
  if (calls.some((call) => previousIds.has(call.id))) responseInvalid()
  const sdkUsage = usageSeen ? answer.usage : null
  if (wireUsage.input !== null && (
    wireUsage.native !== null && count(sdkUsage?.input) !== wireUsage.native ||
    wireUsage.read !== null && count(sdkUsage?.cacheRead) !== wireUsage.read ||
    wireUsage.write !== null && count(sdkUsage?.cacheWrite) !== wireUsage.write
  )) wireUsage = { ...wireUsage, input: null, native: null, read: null, write: null }
  if (wireUsage.output !== null && count(sdkUsage?.output) !== wireUsage.output) wireUsage.output = null
  // Native Pi messages require numeric usage, even when the SDK synthesized
  // zeros. Only the nullable public wire counters are accounting evidence.
  const usage = Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite']
    .map((key) => [key, count(answer.usage?.[key]) ?? 0]))
  usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  usage.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  const message = {
    role: answer.role, content, api: answer.api, provider: answer.provider,
    model: answer.model, usage, stopReason: answer.stopReason, timestamp: answer.timestamp,
  }
  if (!assistant(message, input.model)) responseInvalid()
  const result = JSON.stringify({
    message, text: body.trim(), tool_calls: calls, model: answer.model,
    input_tokens: wireUsage.input, output_tokens: wireUsage.output, truncated: answer.stopReason === 'length',
    diagnostics: {
      ...diagnostics(), native_input_tokens: wireUsage.native, cache_read_tokens: wireUsage.read,
      cache_write_tokens: wireUsage.write, cache_tokens_are_input_subset: true, usage_reported: usageSeen,
    },
  }) + '\n'
  if (Buffer.byteLength(result) > MAX_BYTES) throw failure('pi_tools_output_limit')
  process.stdout.write(result)
} catch (reason) {
  abort.abort()
  const allowed = [
    'pi_tools_not_available', 'pi_tools_invalid_input', 'pi_tools_policy_violation',
    'pi_tools_provider_rejected', 'pi_tools_output_limit', 'pi_tools_invalid_response',
    'pi_tools_empty_response', 'pi_tools_connection_outcome_unknown',
  ]
  const code = allowed.includes(reason?.safeCode) ? reason.safeCode :
    requestFailure ?? (requests ? 'pi_tools_connection_outcome_unknown' : 'pi_tools_invalid_input')
  if (!interrupted) process.stdout.write(JSON.stringify({
    error: code, diagnostics: diagnostics(requests > 0),
  }) + '\n')
  process.exitCode = 1
}
