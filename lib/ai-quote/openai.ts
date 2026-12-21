import 'server-only'
import OpenAI from 'openai'
import { zodTextFormat } from 'openai/helpers/zod'
import type { ResponseUsage } from 'openai/resources/responses/responses'
import type { z } from 'zod'
import { AI_EVAL_MODELS, getAiEvalModelKey } from '@/lib/ai-quote/models'
import type { AiUsage } from '@/lib/ai-quote/types'

export type AiErrorCode = 'refusal' | 'max_tokens' | 'invalid_output' | 'rate_limited' | 'timeout' | 'api_error'

export type StructuredResult<T> =
  | { ok: true; data: T; usage: AiUsage; model: string }
  | { ok: false; errorCode: AiErrorCode; usage: AiUsage | null; model: string | null }

export interface QuotePrompt {
  system: string[]
  messages: Array<{
    role: 'user'
    content: string | Array<
      | { type: 'input_text'; text: string }
      | { type: 'input_image'; image_url: string; detail: 'auto' }
    >
  }>
}

export interface StructuredRequest<T> extends QuotePrompt {
  model: (typeof AI_EVAL_MODELS)[keyof typeof AI_EVAL_MODELS]
  schema: z.ZodType<T>
  maxTokens: number
  signal?: AbortSignal
}

export function createOpenAIClient(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new Error('OpenAI is not configured.')
  return new OpenAI({
    apiKey,
    baseURL: 'https://api.openai.com/v1',
    fetchOptions: { redirect: 'error' },
    maxRetries: 2,
    logLevel: 'off',
  })
}

function normalizeUsage(usage: ResponseUsage): AiUsage {
  // Responses includes both cache buckets in input_tokens. The app prices each bucket separately.
  const cacheReadTokens = usage.input_tokens_details?.cached_tokens ?? 0
  const cacheWriteTokens = usage.input_tokens_details?.cache_write_tokens ?? 0
  return {
    inputTokens: Math.max(0, usage.input_tokens - cacheReadTokens - cacheWriteTokens),
    outputTokens: usage.output_tokens,
    cacheReadTokens,
    cacheWriteTokens,
  }
}

export async function runStructuredOpenAIRequest<T>(
  client: OpenAI,
  request: StructuredRequest<T>,
): Promise<StructuredResult<T>> {
  let usage: AiUsage | null = null
  let model: string | null = null
  const failure = (errorCode: AiErrorCode): StructuredResult<T> => ({ ok: false, errorCode, usage, model })

  if (request.signal?.aborted) return failure('timeout')
  if (!request.messages.length || request.messages.some(message => message.role !== 'user')) return failure('invalid_output')

  // Leave room for photo collection and run persistence within the routes' 300s limit.
  const deadline = AbortSignal.timeout(225_000)
  const signal = request.signal ? AbortSignal.any([request.signal, deadline]) : deadline
  try {
    const stream = await client.responses.create({
      model: request.model,
      store: false,
      stream: true,
      service_tier: 'default',
      reasoning: { effort: 'high' },
      max_output_tokens: request.maxTokens,
      prompt_cache_options: { mode: 'explicit', ttl: '30m' },
      input: [
        {
          role: 'developer',
          content: request.system.map((text, index) => ({
            type: 'input_text' as const,
            text,
            ...(index === request.system.length - 1 ? { prompt_cache_breakpoint: { mode: 'explicit' as const } } : {}),
          })),
        },
        ...request.messages,
      ],
      text: { format: zodTextFormat(request.schema, 'quote_result') },
    }, { signal })

    // Deltas may be partial or precede a refusal. Only a completed response can become a draft.
    for await (const event of stream) {
      if (event.type === 'error') return failure(event.code === 'rate_limit_exceeded' ? 'rate_limited' : 'api_error')
      if (event.type !== 'response.completed' && event.type !== 'response.failed' && event.type !== 'response.incomplete') continue
      const response = event.response
      model = response.model
      if (response.usage) usage = normalizeUsage(response.usage)
      if (signal.aborted) return failure('timeout')
      if (event.type === 'response.failed' || response.error) {
        return failure(response.error?.code === 'rate_limit_exceeded' ? 'rate_limited' : 'api_error')
      }
      if (response.incomplete_details?.reason === 'max_output_tokens') return failure('max_tokens')
      if (response.incomplete_details?.reason === 'content_filter') return failure('refusal')
      const modelKey = getAiEvalModelKey(model)
      if (event.type !== 'response.completed' || response.status !== 'completed' || !usage
        || !modelKey || AI_EVAL_MODELS[modelKey] !== request.model) {
        return failure('invalid_output')
      }
      let text = ''
      for (const item of response.output) {
        if (item.type === 'reasoning' || (item.type === 'message' && item.phase === 'commentary')) continue
        if (item.type !== 'message' || item.status !== 'completed') return failure('invalid_output')
        for (const part of item.content) {
          if (part.type === 'refusal') return failure('refusal')
          text += part.text
        }
      }
      let output: unknown
      try {
        output = JSON.parse(text)
      } catch {
        return failure('invalid_output')
      }
      const parsed = request.schema.safeParse(output)
      if (!parsed.success) return failure('invalid_output')
      return { ok: true, data: parsed.data, usage, model }
    }
    return failure(signal.aborted ? 'timeout' : 'invalid_output')
  } catch (error) {
    if (signal.aborted || error instanceof OpenAI.APIConnectionError || error instanceof OpenAI.APIUserAbortError
      || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
      return failure('timeout')
    }
    if (error instanceof OpenAI.RateLimitError || (error instanceof OpenAI.APIError && error.code === 'rate_limit_exceeded')) {
      return failure('rate_limited')
    }
    return failure('api_error')
  }
}
