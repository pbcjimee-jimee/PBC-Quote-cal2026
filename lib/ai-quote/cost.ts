import Decimal from 'decimal.js'
import { getAiEvalModelKey } from '@/lib/ai-quote/models'
import type { AiUsage } from '@/lib/ai-quote/types'

// USD per million tokens. Historical runs retain their original rates.
function rates(model: string, longContext: boolean) {
  if (model === 'claude-sonnet-5-5') return { input: '2', output: '10', read: '0.20', write: '2.5' }
  if (model === 'claude-opus-5-5') return { input: '4', output: '20', read: '0.20', write: '5' }
  if (getAiEvalModelKey(model) === 'sol') {
    return longContext
      ? { input: '4', output: '15', read: '0.20', write: '5' }
      : { input: '2', output: '10', read: '0.10', write: '2.5' }
  }
  return longContext
    ? { input: '16', output: '60', read: '0.80', write: '20' }
    : { input: '8', output: '40', read: '0.40', write: '10' }
}

export function estimateCostUsd(usage: AiUsage, model: string): string {
  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
  const rate = rates(model, totalInput > 272_000)
  return new Decimal(usage.inputTokens).mul(rate.input)
    .add(new Decimal(usage.outputTokens).mul(rate.output))
    .add(new Decimal(usage.cacheReadTokens).mul(rate.read))
    .add(new Decimal(usage.cacheWriteTokens).mul(rate.write))
    .div('1000000')
    .toFixed(4, Decimal.ROUND_HALF_UP)
}
