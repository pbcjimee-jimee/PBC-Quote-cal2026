import OpenAI from 'openai'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createOpenAIClient, runStructuredOpenAIRequest, type StructuredRequest } from '@/lib/ai-quote/openai'

const request: StructuredRequest<{ answer: number }> = {
  model: 'gpt-6.3-astra',
  schema: z.object({ answer: z.number().max(10) }),
  system: ['private instructions', 'private catalog'],
  messages: [{ role: 'user', content: 'private memo' }],
  maxTokens: 32000,
}
const usage = { inputTokens: 30, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40 }
const text = (value: string) => ({ type: 'output_text', text: value })
const message = (...content: unknown[]) => ({ type: 'message', role: 'assistant', status: 'completed', content })
function terminal(overrides: Record<string, unknown> = {}, type = 'response.completed') {
  return {
    type, response: {
      model: 'gpt-6.3-astra-2026-12-01', status: 'completed', output: [message(text('{"answer":3}'))],
      usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 30, cache_write_tokens: 40 } },
      ...overrides,
    },
  }
}
function sse(events: unknown[]) {
  return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } })
}
function offline(...events: unknown[]) {
  const send = vi.fn<typeof fetch>().mockResolvedValue(sse(events))
  const client = new OpenAI({ apiKey: 'test-only', maxRetries: 0, fetch: send, logLevel: 'off' })
  return { client, send }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('OpenAI quote client', () => {
  it('uses the server key and the official API, blocks redirects and never enables debug logging', () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-only')
    vi.stubEnv('OPENAI_LOG', 'debug')
    vi.stubEnv('OPENAI_BASE_URL', 'https://invalid.example.test')
    const client = createOpenAIClient()
    expect(client).toBeInstanceOf(OpenAI)
    expect(client.apiKey).toBe('test-only')
    expect(client.baseURL).toBe('https://api.openai.com/v1')
    expect(client.fetchOptions?.redirect).toBe('error')
    expect(client.maxRetries).toBe(2)
    expect(client.logLevel).toBe('off')
  })

  it.each(['gpt-6.3-astra', 'gpt-6.2-sol'] as const)('sends %s to Responses with high effort and validated output', async model => {
    const snapshot = model + '-2026-12-01'
    const { client, send } = offline({ type: 'response.output_text.delta', delta: 'not final' }, terminal({ model: snapshot }))
    const original = structuredClone({ system: request.system, messages: request.messages })
    const result = await runStructuredOpenAIRequest(client, { ...request, model })
    expect(result).toEqual({ ok: true, data: { answer: 3 }, usage, model: snapshot })
    expect(send).toHaveBeenCalledOnce()
    const [url, init] = send.mock.calls[0]
    expect(String(url)).toBe('https://api.openai.com/v1/responses')
    const body = JSON.parse(String(init?.body))
    expect(body).toMatchObject({
      model, reasoning: { effort: 'high' }, stream: true, store: false, max_output_tokens: 32000, service_tier: 'default',
      prompt_cache_options: { mode: 'explicit', ttl: '30m' },
      text: { format: { type: 'json_schema', strict: true, schema: {
        type: 'object', required: ['answer'], additionalProperties: false, properties: { answer: { type: 'number' } },
      } } },
    })
    expect(body.input).toEqual([
      { role: 'developer', content: [
        { type: 'input_text', text: 'private instructions' },
        { type: 'input_text', text: 'private catalog', prompt_cache_breakpoint: { mode: 'explicit' } },
      ] },
      ...original.messages,
    ])
    expect(request).toMatchObject(original)
    expect(body).not.toHaveProperty('tools')
  })

  it('retains usage but never applies a result produced by a different model', async () => {
    const { client } = offline(terminal())
    expect(await runStructuredOpenAIRequest(client, { ...request, model: 'gpt-6.2-sol' })).toEqual({
      ok: false, errorCode: 'invalid_output', usage, model: 'gpt-6.3-astra-2026-12-01',
    })
  })

  it('ignores commentary when parsing the final answer and rejects commentary alone', async () => {
    const commentary = { ...message(text('{"answer":2}')), phase: 'commentary' }
    const final = { ...message(text('{"answer":3}')), phase: 'final_answer' }
    const { client } = offline(terminal({ output: [commentary, final] }))
    expect(await runStructuredOpenAIRequest(client, request)).toMatchObject({ ok: true, data: { answer: 3 } })
    const onlyCommentary = offline(terminal({ output: [commentary] }))
    expect(await runStructuredOpenAIRequest(onlyCommentary.client, request)).toMatchObject({ ok: false, errorCode: 'invalid_output' })
  })

  it('forwards image data in order without including it in the explicit cache prefix', async () => {
    const { client, send } = offline(terminal())
    const content = [{ type: 'input_text', text: 'photo 01' },
      { type: 'input_image', image_url: 'data:image/png;base64,AA==', detail: 'auto' }] as const
    await runStructuredOpenAIRequest(client, { ...request, messages: [{ role: 'user', content: [...content] }] })
    const body = JSON.parse(String(send.mock.calls[0][1]?.body))
    expect(body.input[1]).toEqual({ role: 'user', content })
    expect(JSON.stringify(body.input[0])).not.toContain('base64')
  })

  it('ignores reasoning and joins output text once, with no cache breakdown', async () => {
    const { client } = offline(terminal({ output: [{ type: 'reasoning' }, message(text('{"answer":'), text('4}'))],
      usage: { input_tokens: 8, output_tokens: 9 } }))
    expect(await runStructuredOpenAIRequest(client, request)).toMatchObject({ ok: true, data: { answer: 4 },
      usage: { inputTokens: 8, outputTokens: 9, cacheReadTokens: 0, cacheWriteTokens: 0 } })
  })

  it.each([
    [terminal({ output: [message({ type: 'refusal', refusal: 'private reason' })] }), 'refusal'],
    [terminal({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }, 'response.incomplete'), 'max_tokens'],
    [terminal({ status: 'incomplete', incomplete_details: { reason: 'content_filter' } }, 'response.incomplete'), 'refusal'],
    [terminal({ status: 'failed', error: { code: 'rate_limit_exceeded' } }, 'response.failed'), 'rate_limited'],
    [terminal({ status: 'failed', error: { code: 'server_error' } }, 'response.failed'), 'api_error'],
    [terminal({ status: 'in_progress' }), 'invalid_output'],
    [terminal({ output: [] }), 'invalid_output'],
    [terminal({ output: [{ ...message(text('{"answer":3}')), status: 'incomplete' }] }), 'invalid_output'],
  ] as const)('rejects unsafe terminal state %# and retains usage', async (event, errorCode) => {
    const { client } = offline(event)
    expect(await runStructuredOpenAIRequest(client, request)).toEqual({
      ok: false, errorCode, usage, model: 'gpt-6.3-astra-2026-12-01',
    })
  })

  it.each(['{"answer":11}', '{"answer":"3"}', '{broken', '', 'not JSON'])('revalidates %s locally', async value => {
    const { client } = offline(terminal({ output: [message(text(value))] }))
    expect(await runStructuredOpenAIRequest(client, request)).toMatchObject({ ok: false, errorCode: 'invalid_output', usage })
  })

  it.each([
    ['rate_limit_exceeded', 'rate_limited'],
    ['server_error', 'api_error'],
  ])('maps named SSE errors from the SDK without exposing the provider message (%s)', async (code, errorCode) => {
    const { client, send } = offline()
    const payload = JSON.stringify({ type: 'error', code, message: 'private memo' })
    send.mockResolvedValueOnce(new Response('event: error\ndata: ' + payload + '\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    }))
    expect(await runStructuredOpenAIRequest(client, request)).toEqual({ ok: false, errorCode, model: null, usage: null })
  })

  it('ends an in-flight request when the caller cancels it', async () => {
    const { client, send } = offline()
    const controller = new AbortController()
    send.mockImplementationOnce(async (_, init) => {
      controller.abort()
      init?.signal?.throwIfAborted()
      return sse([terminal()])
    })
    expect(await runStructuredOpenAIRequest(client, { ...request, signal: controller.signal }))
      .toMatchObject({ ok: false, errorCode: 'timeout' })
  })

  it('rejects a stream ending before a terminal response even if a delta looks complete', async () => {
    const { client } = offline({ type: 'response.output_text.delta', delta: '{"answer":3}' })
    expect(await runStructuredOpenAIRequest(client, request)).toMatchObject({ ok: false, errorCode: 'invalid_output' })
  })

  it('does not send a cancelled request or an assistant prefill', async () => {
    const { client, send } = offline()
    expect(await runStructuredOpenAIRequest(client, { ...request, signal: AbortSignal.abort() })).toMatchObject({ errorCode: 'timeout' })
    const invalid = { ...request, messages: [{ role: 'assistant', content: '{' }] } as unknown as typeof request
    expect(await runStructuredOpenAIRequest(client, invalid)).toMatchObject({ errorCode: 'invalid_output' })
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    [new OpenAI.RateLimitError(429, {}, 'limited', new Headers()), 'rate_limited'],
    [new OpenAI.APIConnectionTimeoutError(), 'timeout'],
    [new OpenAI.APIConnectionError({ message: 'failed' }), 'timeout'],
    [new OpenAI.APIUserAbortError(), 'timeout'],
    [new DOMException('cancelled', 'AbortError'), 'timeout'],
    [new DOMException('timed out', 'TimeoutError'), 'timeout'],
    [new OpenAI.APIError(500, {}, 'server error', new Headers()), 'api_error'],
    [new Error('private memo'), 'api_error'],
  ] as const)('classifies transport failure %# without returning details', async (error, errorCode) => {
    const { client } = offline()
    vi.spyOn(client.responses, 'create').mockImplementation(() => { throw error })
    expect(await runStructuredOpenAIRequest(client, request)).toEqual({ ok: false, errorCode, model: null, usage: null })
  })

  it('never logs instructions, memo or HTTP errors', async () => {
    const spies = ['error', 'log', 'warn', 'info', 'debug'].map(method =>
      vi.spyOn(console, method as 'error').mockImplementation(() => {}))
    const { client, send } = offline(terminal())
    await runStructuredOpenAIRequest(client, request)
    send.mockResolvedValueOnce(Response.json({ error: { message: 'private memo' } }, { status: 403 }))
    expect(await runStructuredOpenAIRequest(client, request)).toMatchObject({ ok: false, errorCode: 'api_error' })
    spies.forEach(spy => expect(spy).not.toHaveBeenCalled())
  })
})
