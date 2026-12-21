import type { QuoteRecord } from '@/lib/dev-data'
import type { JobberQuoteLineItemDraft, MaterialItem, QuoteMemoItem, QuoteOptionItem } from './types'

type SavedMaterialItem = {
  id: string
  logicalKey?: string
  timberRole?: MaterialItem['timberRole']
  productId: string | null
  productNameSnapshot: string
  memo?: string
  marketPriceSnapshot: string
  actualPriceSnapshot: string
  quantity: string
  workingDays: string | null
  labourPerDay: string | null
  areaId: string | null
  areaNameSnapshot: string | null
  areaScopeSnapshot: 'interior' | 'exterior' | 'roof' | null
  isCustom: boolean
}

export function mapSavedItemsToMaterials(items: SavedMaterialItem[]): MaterialItem[] {
  return items.map((item) => ({
    id: item.id,
    logicalKey: item.logicalKey,
    timberRole: item.timberRole ?? 'none',
    productId: item.productId ?? undefined,
    name: item.productNameSnapshot,
    memo: item.memo ?? '',
    marketPrice: item.marketPriceSnapshot,
    actualPrice: item.actualPriceSnapshot,
    quantity: item.quantity,
    workingDays: item.workingDays ?? '0',
    labourPerDay: item.labourPerDay ?? '0',
    areaId: item.areaId ?? undefined,
    areaName: item.areaNameSnapshot ?? undefined,
    areaScope: item.areaScopeSnapshot ?? undefined,
    isCustom: item.isCustom,
  }))
}

export function mapQuoteItemsToMaterials(quote: QuoteRecord): MaterialItem[] {
  return mapSavedItemsToMaterials(quote.items)
}

export function mapQuoteOptionsToState(quote: QuoteRecord): QuoteOptionItem[] {
  return quote.options.map((option) => ({
    id: option.id,
    title: option.title,
    selectedMin: option.selectedMin,
    selectedMax: option.selectedMax,
    isExpanded: false,
    materials: mapSavedItemsToMaterials(option.items),
  }))
}

export function mapQuoteMemosToState(quote: QuoteRecord): QuoteMemoItem[] {
  return quote.memos.map((memo) => ({
    id: memo.id,
    body: memo.body,
  }))
}

export function mapJobberQuoteLinesToState(quote: QuoteRecord): JobberQuoteLineItemDraft[] {
  return quote.jobberQuoteLines.map((line) => ({
    id: line.id,
    kind: line.kind,
    name: line.name,
    description: line.description ?? '',
    quantity: line.quantity ?? '1',
    unitPrice: line.unitPrice ?? '0',
    manualUnitPrice: line.manualUnitPrice,
    taxable: line.taxable,
    clientVisible: line.clientVisible,
    jobberLineItemId: line.jobberLineItemId ?? undefined,
    linkedProductOrServiceId: line.linkedProductOrServiceId ?? undefined,
    optional: line.optional,
    recommended: line.recommended,
    selected: line.selected,
    optionalWritePolicy: line.paintComparisonKey ? 'set_true' : line.jobberLineItemId ? 'preserve' : line.optionalWritePolicy ?? (line.optional === true ? 'set_true' : line.optional === false ? 'set_false' : 'preserve'),
    recommendedWritePolicy: line.jobberLineItemId ? 'preserve' : line.recommendedWritePolicy ?? (line.recommended === true ? 'set_true' : line.recommended === false ? 'set_false' : 'preserve'),
    paintComparisonKey: line.paintComparisonKey ?? undefined,
  }))
}
