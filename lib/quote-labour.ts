import Decimal from 'decimal.js'

function isCompleteDecimalText(value: string): boolean {
  return /^(?:\d+\.?\d*|\.\d+)$/.test(value)
}

export interface LabourLineInput {
  workingDays?: Decimal | number | string | null
  labourPerDay?: Decimal | number | string | null
}

export interface LegacyQuoteLabour {
  workingDays: string
  labourPerDay: string
}

function hasLineLabour(lines: LabourLineInput[]): boolean {
  return lines.some(line => line.workingDays != null || line.labourPerDay != null)
}

export function getLegacyQuoteLabour(
  quote: (LegacyQuoteLabour & { items: LabourLineInput[]; legacyDailyCrew?: string }) | undefined,
  materials: LabourLineInput[] = []
): LegacyQuoteLabour | undefined {
  if (!quote || hasLineLabour(quote.items)) return
  if (materials.some(line => !decimalFromInput(line.workingDays).isZero() || !decimalFromInput(line.labourPerDay).isZero())) return

  // QuoteRecord displays person-days. Prefer the original crew to avoid dividing a rounded total.
  const days = decimalFromInput(quote.workingDays)
  const crew = quote.legacyDailyCrew ?? (days.isZero() ? '0' : decimalFromInput(quote.labourPerDay).div(days).toFixed(2))
  if (days.isZero() && decimalFromInput(crew).isZero()) return
  return { workingDays: quote.workingDays, labourPerDay: crew }
}

export interface LabourTotals {
  workingDays: Decimal
  labourPerDay: Decimal
  labourDays: Decimal
}

export function decimalFromInput(value: Decimal | number | string | null | undefined): Decimal {
  if (value instanceof Decimal) return value

  const text = String(value ?? '').trim()
  if (text === '' || !isCompleteDecimalText(text)) return new Decimal(0)

  return new Decimal(text)
}

export function calculateLabourTotals(lines: LabourLineInput[]): LabourTotals {
  return lines.reduce<LabourTotals>(
    (totals, line) => {
      const workingDays = decimalFromInput(line.workingDays)
      const labourPerDay = decimalFromInput(line.labourPerDay)

      return {
        workingDays: totals.workingDays.add(workingDays),
        labourPerDay: totals.labourPerDay.add(labourPerDay),
        labourDays: totals.labourDays.add(workingDays.mul(labourPerDay)),
      }
    },
    {
      workingDays: new Decimal(0),
      labourPerDay: new Decimal(0),
      labourDays: new Decimal(0),
    }
  )
}

export function calculateFormulaLabourDays(
  workingDays: Decimal | number | string,
  labourPerDay: Decimal | number | string,
  lines: LabourLineInput[]
): Decimal {
  if (!hasLineLabour(lines)) return decimalFromInput(workingDays).mul(decimalFromInput(labourPerDay))

  return calculateLabourTotals(lines).labourDays
}

export function calculateDisplayLabourTotals(
  workingDays: Decimal | number | string,
  labourPerDay: Decimal | number | string,
  lines: LabourLineInput[]
): LabourTotals & { legacyDailyCrew?: Decimal } {
  if (!hasLineLabour(lines)) {
    const totalWorkingDays = decimalFromInput(workingDays)
    const legacyDailyCrew = decimalFromInput(labourPerDay)
    const totalLabour = totalWorkingDays.mul(legacyDailyCrew)

    return {
      workingDays: totalWorkingDays,
      labourPerDay: totalLabour,
      labourDays: totalLabour,
      legacyDailyCrew,
    }
  }

  const totals = calculateLabourTotals(lines)

  return {
    workingDays: totals.workingDays,
    labourPerDay: totals.labourDays,
    labourDays: totals.labourDays,
  }
}
