import Decimal from 'decimal.js'
import { decimalFromInput } from './quote-labour'

type LineAmount = Decimal | number | string | null

// Each public line is persisted at cent precision before the quote is summed.
export function publicLineTotal(line: { quantity?: LineAmount; unitPrice?: LineAmount; totalPrice?: LineAmount }): Decimal | undefined {
  if (line.totalPrice != null && String(line.totalPrice).trim() !== '') {
    return signedPublicDecimalFromInput(line.totalPrice).toDecimalPlaces(2)
  }
  if (line.quantity == null || line.unitPrice == null) return undefined
  return decimalFromInput(line.quantity).mul(signedPublicDecimalFromInput(line.unitPrice)).toDecimalPlaces(2)
}

export type PublicLineMoneyResult =
  | { ok: true; value: Decimal }
  | { ok: false; error: 'invalid_money' | 'money_out_of_range' }

export function parsePublicLineMoney(value: Decimal | number | string | null | undefined): PublicLineMoneyResult {
  const parsed = parseSignedDecimal(value)
  if (!parsed) return { ok: false, error: 'invalid_money' }
  if (parsed.abs().gt('99999999.99')) return { ok: false, error: 'money_out_of_range' }
  return { ok: true, value: parsed }
}

export function signedPublicDecimalFromInput(value: Decimal | number | string | null | undefined): Decimal {
  return parseSignedDecimal(value) ?? new Decimal(0)
}

function parseSignedDecimal(value: Decimal | number | string | null | undefined): Decimal | null {
  if (value instanceof Decimal) return value.isFinite() ? value : null
  const text = String(value ?? '').trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null
  const parsed = new Decimal(text)
  return parsed.isFinite() ? parsed : null
}
