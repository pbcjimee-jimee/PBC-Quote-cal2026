import Decimal from 'decimal.js'
import type { JobberQuoteFinancialSummary } from '@/lib/jobber/mapper'
import type { AreaSubtotalBreakdown, MainPayable, UnassignedSubtotalGroup } from './quote-calculation-totals'

export interface ScopeNoticeProps {
  basis?: MainPayable['basis']
  unassigned?: UnassignedSubtotalGroup
}

export function ScopeNotice({ basis, unassigned }: ScopeNoticeProps) {
  if (!unassigned?.count) return null
  if (basis === 'overall') {
    return <p className="pbc-field__hint mt-3">No areas assigned. The overall formula includes all materials and labour.</p>
  }
  return (
    <p className="pbc-alert pbc-alert--warning mt-3">
      {unassigned.count} unassigned {unassigned.count === 1 ? 'material is' : 'materials are'} excluded from the subtotal
      {' '}(RRP ${unassigned.materialMarket.toFixed(2)}, {unassigned.labourDays.toString()} person-days).
      Assign an Interior, Exterior, or Roof area to include them.
    </p>
  )
}

interface FinalSummaryProps {
  labourTotal: Decimal
  materialTotal: Decimal
  areaBreakdown: AreaSubtotalBreakdown
  payable?: MainPayable
  jobberFinancialSummary: JobberQuoteFinancialSummary | null
  framed?: boolean
  className?: string
}

function formatJobberMoney(value: number): string {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
  }).format(value)
}

function formatMargin(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(1)}%`
}

function getMarginBarWidth(value: number | null): string {
  if (value === null) return '0%'
  return `${Math.min(Math.max(value, 0), 100)}%`
}

export function getMarginBarTone(value: number | null): string {
  if (value === null) return 'bg-[var(--muted-2)]'
  if (value < 20) return 'bg-[var(--danger)]'
  if (value < 35) return 'bg-amber-500'
  return 'bg-[var(--success)]'
}

export function FinalSummary({
  labourTotal,
  materialTotal,
  areaBreakdown,
  payable,
  jobberFinancialSummary,
  framed = true,
  className = '',
}: FinalSummaryProps) {
  const visibleSubtotal = payable?.subtotal ?? areaBreakdown.finalSubtotal
  const visibleFinalTotal = payable?.finalTotal ?? areaBreakdown.finalTotal
  const gstTotal = visibleFinalTotal.toDecimalPlaces(2).sub(visibleSubtotal.toDecimalPlaces(2))
  const sectionClassName = `${framed ? 'pbc-card pbc-summary' : 'pbc-summary'} ${className}`.trim()

  return (
    <section className={sectionClassName}>
      <div className="pbc-summary__hero">
        <span className="pbc-summary__heroLabel">Final subtotal</span>
        <div className="pbc-summary__heroValue mono">${visibleSubtotal.toFixed(2)}</div>
        <p className="pbc-summary__heroSub">{payable?.basis === 'overall' ? 'Ex GST.' : 'Ex GST. Interior, exterior, and roof are calculated separately.'}</p>
      </div>
      <div className="pbc-summary__rows">
        <div className="pbc-srow pbc-srow--strong"><span>Final subtotal</span><span className="mono">${visibleSubtotal.toFixed(2)}</span></div>
        <div className="pbc-srow"><span>GST 10%</span><span className="mono">${gstTotal.toFixed(2)}</span></div>
        <div className="pbc-srow pbc-srow--strong"><span>Inc GST</span><span className="mono">${visibleFinalTotal.toFixed(2)}</span></div>
        <ScopeNotice basis={payable?.basis} unassigned={areaBreakdown.unassigned} />
      </div>
      <details className="pbc-summary-breakdown">
        <summary>Labour, materials and area breakdown</summary>
        <div className="pbc-summary__rows">
          <div className="pbc-srow"><span>Labour total</span><span className="mono">${labourTotal.toFixed(2)}</span></div>
          <div className="pbc-srow"><span>Material total</span><span className="mono">${materialTotal.toFixed(2)}</span></div>
        </div>
      <div className="pbc-summary__chips">
        <span className="pbc-statchip">Interior subtotal <b className="mono">${areaBreakdown.interior.subtotal.toFixed(2)}</b></span>
        <span className="pbc-statchip">Exterior subtotal <b className="mono">${areaBreakdown.exterior.subtotal.toFixed(2)}</b></span>
        <span className="pbc-statchip">Roof subtotal <b className="mono">${areaBreakdown.roof.subtotal.toFixed(2)}</b></span>
      </div>
      {jobberFinancialSummary ? (
        <div className="border-t border-[var(--border-soft)] px-[22px] pb-5 pt-4">
          <div className="flex items-center justify-between gap-3">
            <span className="pbc-paneltitle">Jobber profit</span>
            <span className="pbc-moneytext text-sm">
              {formatMargin(jobberFinancialSummary.profitMarginPercent)}
            </span>
          </div>
          <div className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="text-[var(--muted)]">Quote total</span>
              <span className="pbc-moneytext">{formatJobberMoney(jobberFinancialSummary.quoteTotal)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[var(--muted)]">Expenses total</span>
              <span className="pbc-moneytext">{formatJobberMoney(jobberFinancialSummary.expensesTotal)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[var(--muted)]">Profit</span>
              <span className="pbc-moneytext">{formatJobberMoney(jobberFinancialSummary.profit)}</span>
            </div>
          </div>
          <div className="mt-4">
            <div className="mb-1 flex items-center justify-between text-xs text-[var(--muted)]">
              <span>Profit margin</span>
              <span className="font-mono">{formatMargin(jobberFinancialSummary.profitMarginPercent)}</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-[var(--surface-soft)]">
              <div
                className={`h-full rounded-full ${getMarginBarTone(jobberFinancialSummary.profitMarginPercent)}`}
                style={{ width: getMarginBarWidth(jobberFinancialSummary.profitMarginPercent) }}
              />
            </div>
          </div>
        </div>
      ) : null}
      </details>
    </section>
  )
}
