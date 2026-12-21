import { describe, expect, it } from 'vitest'
import { estimateCostUsd } from '@/lib/ai-quote/cost'
import type { AiUsage } from '@/lib/ai-quote/types'

const emptyUsage: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

describe('estimateCostUsd', () => {
  it('combines input, output, cache read and cache write costs', () => {
    expect(estimateCostUsd({
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cacheReadTokens: 500_000,
      cacheWriteTokens: 200_000,
    }, 'claude-opus-5-5')).toBe('7.1000')
  })

  it.each([
    ['inputTokens', '4.0000'],
    ['outputTokens', '20.0000'],
    ['cacheReadTokens', '0.2000'],
    ['cacheWriteTokens', '5.0000'],
  ] as const)('uses the confirmed %s rate', (field, expected) => {
    expect(estimateCostUsd({ ...emptyUsage, [field]: 1_000_000 }, 'claude-opus-5-5')).toBe(expected)
  })

  it.each([
    ['inputTokens', '2.0000'],
    ['outputTokens', '10.0000'],
    ['cacheReadTokens', '0.2000'],
    ['cacheWriteTokens', '2.5000'],
  ] as const)('uses the Sonnet %s rate', (field, expected) => {
    expect(estimateCostUsd({ ...emptyUsage, [field]: 1_000_000 }, 'claude-sonnet-5-5')).toBe(expected)
  })

  it.each([
    ['gpt-6.3-astra', '0.0144'],
    ['gpt-6.3-astra-2026-12-01', '0.0144'],
    ['gpt-6.2-sol', '0.0036'],
    ['gpt-6.2-sol-2026-12-01', '0.0036'],
  ])('bills ordinary input, output, cache reads and 30 minute writes separately for %s', (model, cost) => {
    expect(estimateCostUsd({ inputTokens: 1000, outputTokens: 100,
      cacheReadTokens: 1000, cacheWriteTokens: 200 }, model)).toBe(cost)
  })

  it.each([
    ['gpt-6.3-astra', '2.2160', '4.4120'],
    ['gpt-6.2-sol', '0.5540', '1.1030'],
  ])('bills the entire %s request at long-context rates only above 272K input, including cache', (model, standard, long) => {
    const usage = { ...emptyUsage, inputTokens: 272000, outputTokens: 1000 }
    expect(estimateCostUsd(usage, model)).toBe(standard)
    expect(estimateCostUsd({ ...usage, cacheReadTokens: 1 }, model)).toBe(long)
  })

  it('uses conservative Astra rates for an unknown model', () => {
    expect(estimateCostUsd({ inputTokens: 1_000_000, outputTokens: 100_000,
      cacheReadTokens: 500_000, cacheWriteTokens: 200_000 }, 'unknown-model')).toBe('26.4000')
  })

  it('returns zero with four decimal places for no usage', () => {
    expect(estimateCostUsd(emptyUsage, 'claude-opus-5-5')).toBe('0.0000')
  })

  it('rounds only after combining all token costs', () => {
    expect(estimateCostUsd({
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 100,
      cacheWriteTokens: 8,
    }, 'claude-opus-5-5')).toBe('0.0001')
  })
})
