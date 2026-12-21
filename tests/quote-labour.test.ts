import { describe, expect, it } from 'vitest'
import { calculateLabourTotals, decimalFromInput } from '@/components/quote-form/labour-totals'
import { getLegacyQuoteLabour } from '@/lib/quote-labour'

describe('quote labour totals', () => {
  it('does not revive legacy quote labour after removing line labour or entering new crew values', () => {
    const quote = { workingDays: '2', labourPerDay: '6', items: [{ workingDays: '0', labourPerDay: '0' }] }
    expect(getLegacyQuoteLabour(quote, [])).toBeUndefined()
    expect(getLegacyQuoteLabour({ ...quote, items: [] }, [{ workingDays: '1', labourPerDay: '2' }])).toBeUndefined()
  })

  it('sums visible working days and labour per day, and calculates labour days per line', () => {
    const totals = calculateLabourTotals([
      { workingDays: '2', labourPerDay: '1' },
      { workingDays: '1', labourPerDay: '2' },
    ])

    expect(totals.workingDays.toFixed(2)).toBe('3.00')
    expect(totals.labourPerDay.toFixed(2)).toBe('3.00')
    expect(totals.labourDays.toFixed(2)).toBe('4.00')
  })

  it('treats invalid decimal text as zero instead of throwing during live typing', () => {
    expect(decimalFromInput('/').toFixed(2)).toBe('0.00')
    expect(decimalFromInput('.').toFixed(2)).toBe('0.00')
  })
})
