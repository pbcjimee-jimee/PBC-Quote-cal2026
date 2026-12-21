import type { AreaRecord } from '@/lib/areas/types'
import type { PaintComparisonWritePolicy, TimberRole } from '@/lib/paint-comparison-types'

export type FormulaNumber = 1 | 2 | 3 | 4 | 5
export type AreaScope = 'interior' | 'exterior' | 'roof'
export type JobberSaveMode = 'priced_line_items' | 'description_total'
export type JobberQuoteLineKind = 'line_item' | 'text'
export type AreaCreateResult = { ok: true; data: AreaRecord } | { ok: false; error: string }

export interface FormulaSelection {
  selectedMin: FormulaNumber
  selectedMax: FormulaNumber
}

export interface AreaFormulaSelections {
  interior: FormulaSelection
  exterior: FormulaSelection
  roof: FormulaSelection
}

export interface JobberQuoteLineItemDraft {
  id: string
  kind: JobberQuoteLineKind
  name: string
  description: string
  quantity: string
  unitPrice: string
  manualUnitPrice?: boolean
  taxable: boolean
  clientVisible: boolean
  jobberLineItemId?: string
  linkedProductOrServiceId?: string
  optional?: boolean | null
  recommended?: boolean | null
  selected?: boolean | null
  optionalWritePolicy?: PaintComparisonWritePolicy
  recommendedWritePolicy?: PaintComparisonWritePolicy
  paintComparisonKey?: string
}

export interface MaterialItem {
  id: string
  logicalKey?: string
  timberRole?: TimberRole
  productId?: string
  name: string
  manufacturer?: string | null
  type?: string | null
  unit?: string
  category?: string | null
  productLine?: string | null
  base?: string | null
  sheen?: string | null
  volumeLitres?: string | null
  productCode?: string | null
  memo?: string
  marketPrice: string
  actualPrice: string
  quantity: string
  workingDays: string
  labourPerDay: string
  areaId?: string
  areaName?: string
  areaScope?: AreaScope
  isCustom: boolean
}

export interface QuoteOptionItem {
  id: string
  title: string
  materials: MaterialItem[]
  selectedMin: FormulaNumber
  selectedMax: FormulaNumber
  isExpanded: boolean
  sourceJobberLineItemIds?: string[]
}

export interface QuoteMemoItem {
  id: string
  body: string
}
