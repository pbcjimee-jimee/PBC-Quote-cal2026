import Decimal from 'decimal.js'
import { calculateMainQuoteTotals } from '@/lib/quote-calculation-totals'
import { DEFAULT_PRICING_SETTINGS } from '@/lib/calculator'
import { describe, expect, it } from 'vitest'
import {
  createAiDraftMaterialItem,
  planAiDraftApplication,
  reallocateAiLinePrices,
  restoreAiOptionLineLinks,
  type AiDraftSelection,
} from '@/components/quote-form/ai-draft-apply'
import type { AreaFormulaSelections, JobberQuoteLineItemDraft, QuoteOptionItem } from '@/components/quote-form/types'
import { getQuoteOptionImportFingerprint } from '@/components/quote-form/jobber-option-mapping'
import type { AiQuoteDraft, AiQuoteDraftPublicLine, AiQuoteDraftWorkItem } from '@/lib/ai-quote/types'
import type { AreaRecord } from '@/lib/areas/types'
import type { QuoteLineTemplateRecord } from '@/lib/quote-line-templates/types'

const product: AiQuoteDraftWorkItem['product'] = {
  id: 'paint-1', name: 'Wall paint', manufacturer: 'Dulux', type: 'Paint', unit: '4L',
  marketPrice: '80.00', rrpPrice: '90.00', actualPrice: '50.00',
  colorCode: null, active: true, productCode: 'WALL',
}

function workItem(overrides: Partial<AiQuoteDraftWorkItem> = {}): AiQuoteDraftWorkItem {
  return {
    id: 'work-1', optionalItemId: null, product, areaScope: 'interior', areaName: 'Bedroom 1',
    quantity: '2.50', workingDays: '3.25', labourPerDay: '2.00', rationale: 'Two coats', photoAdjustment: null,
    ...overrides,
  }
}

function publicLine(overrides: Partial<AiQuoteDraftPublicLine> = {}): AiQuoteDraftPublicLine {
  return {
    id: 'draft-line-1', kind: 'text', productServiceId: 'service-1',
    name: 'Paint walls', description: 'Prepare and paint walls', quantity: '2.00',
    priceSource: 'none', priceWeight: 0, catalogUnitPrice: null,
    taxable: false, areaName: 'Bedroom 1', rationale: 'Requested work',
    ...overrides,
  }
}

function draft(overrides: Partial<AiQuoteDraft> = {}): AiQuoteDraft {
  return {
    summary: 'Paint bedroom', findings: [], photoFindings: [], questions: [], warnings: [],
    areas: [{ scope: 'interior', name: 'Bedroom 1' }],
    publicLines: [publicLine()], optionalItems: [], workItems: [workItem()],
    formulaSelections: [{ scope: 'interior', selectedMin: 3, selectedMax: 5, rationale: 'Typical work' }],
    ...overrides,
  }
}

function selection(overrides: Partial<AiDraftSelection> = {}): AiDraftSelection {
  return {
    areas: new Set(['interior:Bedroom 1']), publicLines: new Set(['draft-line-1']),
    optionalItems: new Set(),
    workItems: new Set(['work-1']), formulaScopes: new Set(['interior']), photoAdjustments: new Set(),
    ...overrides,
  }
}

function current() {
  const areaFormulaSelections: AreaFormulaSelections = {
    interior: { selectedMin: 1, selectedMax: 2 },
    exterior: { selectedMin: 2, selectedMax: 4 },
    roof: { selectedMin: 4, selectedMax: 5 },
  }
  return { materials: [], options: [] as QuoteOptionItem[], aiLineMeta: {}, jobberQuoteLines: [], areaFormulaSelections, areas: [] as AreaRecord[] }
}

function formLine(overrides: Partial<JobberQuoteLineItemDraft> = {}): JobberQuoteLineItemDraft {
  return {
    id: 'manual-1', kind: 'line_item', name: 'Manual line', description: '',
    quantity: '1', unitPrice: '17.25', taxable: true, clientVisible: true,
    ...overrides,
  }
}

const bedroom: AreaRecord = {
  id: 'area-1', scope: 'interior', name: 'Bedroom 1', active: true, position: 0,
}

function template(names = ['Vivid white', 'EXCEPTIONS']): QuoteLineTemplateRecord {
  return {
    id: 'basic', name: 'Basic tam', active: true, createdAt: '', updatedAt: '',
    items: names.map((name, position) => ({
      id: `item-${position}`, templateId: 'basic', kind: 'text', name,
      description: position === 0 ? 'Saved template wording\n  Keep spacing' : null,
      quantity: null, unitPrice: null, taxable: true, clientVisible: true,
      linkedProductOrServiceId: position === 0 ? 'template-service' : null,
      position, createdAt: '', updatedAt: '',
    })),
  }
}

function generateLineIds() {
  let id = 0
  return () => `new-line-${++id}`
}

describe('planAiDraftApplication', () => {
  it.each([true, false])('applies photo-adjusted labour only when selected (%s)', include => {
    const item = workItem({ workingDays: '2', labourPerDay: '1', photoAdjustment: { workingDays: '3', labourPerDay: '3', reason: 'High ceiling', photoRefs: [7, 8] } })
    const result = planAiDraftApplication({ draft: draft({ workItems: [item] }), selection: selection({ photoAdjustments: new Set(include ? ['work-1'] : []) }), mode: 'append', current: current() }).build([bedroom])
    expect(result.materials[0]).toMatchObject({ workingDays: include ? '3' : '2', labourPerDay: include ? '3' : '1', memo: '' })
    expect(item.workingDays).toBe('2')
  })
  it('reuses existing areas regardless of case and surrounding spaces', () => {
    const plan = planAiDraftApplication({
      draft: draft({ areas: [{ scope: 'interior', name: 'bedroom 1 ' }], workItems: [workItem({ areaName: ' BEDROOM 1 ' })] }),
      selection: selection({ areas: new Set(['interior:bedroom 1 ']) }), mode: 'append',
      current: { ...current(), areas: [bedroom] },
    })

    expect(plan.areasToCreate).toEqual([])
    expect(plan.build([bedroom]).materials[0]).toMatchObject({
      areaId: 'area-1', areaName: 'Bedroom 1', areaScope: 'interior',
    })
  })

  it('deduplicates missing areas and keeps identical names in different scopes distinct', () => {
    const plan = planAiDraftApplication({
      draft: draft({
        areas: [{ scope: 'interior', name: ' Bedroom 1 ' }, { scope: 'interior', name: 'bedroom 1' }, { scope: 'exterior', name: 'Bedroom 1' }],
      }),
      selection: selection({ areas: new Set(['interior: Bedroom 1 ', 'interior:bedroom 1', 'exterior:Bedroom 1']) }),
      mode: 'append', current: current(),
    })

    expect(plan.areasToCreate).toEqual([
      { scope: 'interior', name: 'Bedroom 1' }, { scope: 'exterior', name: 'Bedroom 1' },
    ])
  })

  it('creates an unselected missing area required by a selected work item', () => {
    const plan = planAiDraftApplication({
      draft: draft(), selection: selection({ areas: new Set() }), mode: 'append', current: current(),
    })

    expect(plan.areasToCreate).toEqual([{ scope: 'interior', name: 'Bedroom 1' }])
    expect(plan.build([bedroom]).materials[0].areaId).toBe('area-1')
  })

  it('replaces regenerated work once without doubling labour or money', () => {
    const first = planAiDraftApplication({ draft: draft(), selection: selection(), mode: 'append', current: current() }).build([bedroom])
    const secondPlan = planAiDraftApplication({
      draft: draft({ workItems: [workItem({ id: 'regenerated' })] }),
      selection: selection({ workItems: new Set(['regenerated']) }), mode: 'replace',
      current: { ...current(), ...first, areas: [bedroom] },
    })
    const second = secondPlan.build([bedroom])
    const totals = (state: typeof first) => calculateMainQuoteTotals({ ...state, selectedMin: 3, selectedMax: 5, settings: DEFAULT_PRICING_SETTINGS })
    expect([second.materials.length, totals(second).materialLabour.labourDays.toString(), totals(second).payable.finalTotal.toFixed(2)])
      .toEqual([1, '6.5', '4643.57'])
    expect(totals(second).payable.finalTotal.eq(totals(first).payable.finalTotal)).toBe(true)
    expect(second.totalLineId).toBe(first.totalLineId)
    expect(secondPlan.review.replaceCounts).toEqual({ materials: 1, lines: 1, options: 0 })
    expect(second.aiAppliedRows.materialIds).toEqual([second.materials[0].id])
    expect(second.aiAppliedRows.lineIds).toContain(second.appliedLineIds[0])
  })

  it.each(['replace', 'append'] as const)('defaults to keeping normalized room/product matches in %s and requires explicit addition', mode => {
    const existing = createAiDraftMaterialItem(workItem(), { ...bedroom, name: '  BEDroom   1  ' })
    const input = { draft: draft(), selection: selection({ formulaScopes: new Set(), publicLines: new Set() }), mode,
      current: { ...current(), materials: [existing] }, generateId: () => { throw new Error('preview must not generate IDs') } }
    const plan = planAiDraftApplication(input)
    expect(plan.review).toMatchObject({ duplicateWorkItemIds: ['work-1'], hasChanges: false })
    expect(plan.areasToCreate).toEqual([])
    const added = planAiDraftApplication({ ...input, generateId: generateLineIds(), addSeparately: new Set(['work-1']) })
    expect(added.review.hasChanges).toBe(true)
    expect(added.build([bedroom]).materials).toHaveLength(2)
  })

  it('keeps distinct rooms and multiple operations in the same new draft', () => {
    const workItems = [workItem(), workItem({ id: 'second' }), workItem({ id: 'other', areaName: 'Bedroom 2' })]
    const input = { draft: draft({ workItems }), selection: selection({ workItems: new Set(workItems.map(item => item.id)) }),
      mode: 'replace' as const, current: current() }
    expect(planAiDraftApplication(input).build([bedroom]).materials).toHaveLength(3)
    const protectedRow = { ...createAiDraftMaterialItem(workItem(), bedroom), logicalKey: 'timber' }
    const previous = createAiDraftMaterialItem(workItem(), { ...bedroom, name: 'Existing' })
    const protectedState = { ...current(), materials: [protectedRow, previous], protectedMaterialKeys: new Set(['timber']),
      aiAppliedRows: { materialIds: [protectedRow.id, previous.id], lineIds: [], optionLinks: [] } }
    const plan = planAiDraftApplication({ ...input, current: protectedState })
    expect(plan.review.duplicateWorkItemIds).toEqual(['work-1', 'second'])
    expect(plan.build([bedroom]).materials.map(row => row.areaName)).toEqual([bedroom.name, 'Bedroom 2'])
    const blocked = planAiDraftApplication({ ...input, current: protectedState, selection: selection() })
    expect(blocked.review.replaceCounts.materials).toBe(0)
    expect(blocked.build([bedroom]).materials).toEqual(protectedState.materials)
  })

  it('only applies selected items and keeps existing materials', () => {
    const existing = createAiDraftMaterialItem(workItem(), bedroom)
    const plan = planAiDraftApplication({
      draft: draft({
        areas: [{ scope: 'roof', name: 'Roof' }],
        workItems: [workItem(), workItem({ id: 'unselected-work', areaScope: 'roof', areaName: 'Roof' })],
        publicLines: [publicLine(), publicLine({ id: 'unselected-line' })],
      }),
      selection: selection({ areas: new Set(), formulaScopes: new Set() }), mode: 'append',
      current: { ...current(), materials: [existing] }, generateId: generateLineIds(), addSeparately: new Set(['work-1']),
    })
    const result = plan.build([bedroom])

    expect(plan.areasToCreate).toEqual([{ scope: 'interior', name: 'Bedroom 1' }])
    expect(result.materials).toHaveLength(2)
    expect(result.materials[0]).toBe(existing)
    expect(result.jobberQuoteLines.map((line) => line.id)).toEqual(['new-line-1', 'new-line-2'])
    expect(result.appliedLineIds).toEqual(['new-line-1'])
    expect(result.areaFormulaSelections).toEqual(current().areaFormulaSelections)
  })

  it('appends public lines after existing lines with fresh injectable ids', () => {
    const existing = formLine()
    const plan = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append',
      current: { ...current(), jobberQuoteLines: [existing] }, generateId: generateLineIds(),
    })
    const result = plan.build([bedroom])

    expect(result.jobberQuoteLines.map((line) => line.id)).toEqual(['manual-1', 'new-line-1', 'new-line-2'])
    expect(result.jobberQuoteLines[0]).toBe(existing)
    expect(result.appliedLineIds).toEqual(['new-line-1'])
  })

  it('protects manual, comparison and Jobber-linked lines and only replaces known generated rows', () => {
    const linked = formLine({ id: 'linked-1', jobberLineItemId: 'jobber-line-1', optional: true })
    const plan = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'replace',
      current: { ...current(), jobberQuoteLines: [formLine(), linked, formLine({ id: 'manual-2' }),
        formLine({ id: 'comparison', paintComparisonKey: 'paint' }), formLine({ id: 'generated' })],
        aiAppliedRows: { materialIds: [], lineIds: ['linked-1', 'comparison', 'generated'], optionLinks: [] } },
      generateId: generateLineIds(),
    })
    const result = plan.build([bedroom])

    expect(result.jobberQuoteLines.map((line) => line.id)).toEqual(['manual-1', 'linked-1', 'manual-2', 'comparison', 'new-line-1', 'new-line-2'])
    expect(result.jobberQuoteLines[1]).toBe(linked)
  })

  it('copies catalog linking and tax flags while leaving initial unit prices zero', () => {
    const result = planAiDraftApplication({
      draft: draft({ publicLines: [publicLine(), publicLine({ id: 'text-1', name: 'Eaves', productServiceId: null })] }),
      selection: selection({ publicLines: new Set(['draft-line-1', 'text-1']) }), mode: 'append', current: current(),
    }).build([bedroom])

    expect(result.jobberQuoteLines[0]).toMatchObject({
      kind: 'text', name: 'Paint walls', description: 'Prepare and paint walls', quantity: '2.00',
      linkedProductOrServiceId: 'service-1', taxable: false, clientVisible: true, unitPrice: '0.00',
    })
    expect(result.jobberQuoteLines[1]).toMatchObject({ kind: 'text', taxable: false, clientVisible: true, unitPrice: '0.00' })
    expect(result.jobberQuoteLines[1].linkedProductOrServiceId).toBeUndefined()
    expect(result.jobberQuoteLines.every((line) => !line.jobberLineItemId)).toBe(true)
    expect(result.appliedLineIds).toEqual(result.jobberQuoteLines.slice(0, 2).map((line) => line.id))
  })

  it('adds just one valid Total when a Basic line also has a Total label', () => {
    const basic = template(['Total ex GST'])
    basic.items[0] = { ...basic.items[0], kind: 'line_item', quantity: '1', clientVisible: true }
    const next = planAiDraftApplication({ draft: draft(), selection: selection(), mode: 'append', current: current(), templates: [basic] }).build([bedroom])
    expect(next.jobberQuoteLines.filter(line => /^total\b/i.test(line.name))).toHaveLength(1)
    expect(next.jobberQuoteLines.at(-1)?.id).toBe(next.totalLineId)
  })

  it('appends AI scope, the first Basic template in supplied order and one priced Total last', () => {
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append', current: current(),
      templates: [{ ...template(['Other terms']), name: 'Other' }, template(), template(['Later basic terms'])],
    }).build([bedroom])

    expect(result.jobberQuoteLines.map(line => line.name)).toEqual(['Paint walls', 'Vivid white', 'EXCEPTIONS', 'Total'])
    expect(result.jobberQuoteLines[1]).toMatchObject({
      kind: 'text', description: 'Saved template wording\n  Keep spacing', quantity: '1', unitPrice: '0',
      taxable: false, clientVisible: true, linkedProductOrServiceId: 'template-service',
    })
    expect(result.jobberQuoteLines[2]).toMatchObject({ description: '', linkedProductOrServiceId: undefined })
    expect(result.jobberQuoteLines.at(-1)).toMatchObject({
      id: result.totalLineId, kind: 'line_item', name: 'Total', description: '', quantity: '1',
      unitPrice: '0.00', taxable: true, clientVisible: true,
    })
    expect(result).toMatchObject({ basicTemplateApplied: true, removedDuplicateCount: 0 })
    expect(result.appliedLineIds).toEqual([result.jobberQuoteLines[0].id])
  })

  it('keeps the saved template version instead of an AI duplicate and preserves applied id order', () => {
    const lines = [publicLine({ id: 'terms', name: ' vivid  WHITE ' }), publicLine(),
      publicLine({ id: 'duplicate', name: ' paint\tWALLS ' }), publicLine({ id: 'eaves', name: 'Eaves' })]
    const result = planAiDraftApplication({
      draft: draft({ publicLines: lines }), selection: selection({ publicLines: new Set(lines.map(line => line.id)) }),
      mode: 'append', current: current(), templates: [template()], generateId: generateLineIds(),
    }).build([bedroom])

    expect(result.jobberQuoteLines.map(line => line.name)).toEqual(['Paint walls', 'Eaves', 'Vivid white', 'EXCEPTIONS', 'Total'])
    expect(result.jobberQuoteLines[2].description).toBe('Saved template wording\n  Keep spacing')
    expect(result.appliedLineIds).toEqual(['new-line-1', 'new-line-2'])
    expect(result.removedDuplicateCount).toBe(2)
  })

  it('reuses and moves a kept Jobber-linked Total line to the end without losing its identities', () => {
    const total = formLine({ id: 'existing-total', name: ' TOTAL ex GST ', jobberLineItemId: 'jobber-total' })
    const linked = formLine({ id: 'linked-scope', kind: 'text', name: 'Existing scope', jobberLineItemId: 'jobber-scope' })
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'replace',
      current: { ...current(), jobberQuoteLines: [total, formLine(), linked] }, templates: [template()],
    }).build([bedroom])

    expect(result.jobberQuoteLines.map(line => line.name)).toEqual(['Manual line', 'Existing scope', 'Paint walls', 'Vivid white', 'EXCEPTIONS', ' TOTAL ex GST '])
    expect(result.aiAppliedRows.lineIds).toEqual(result.appliedLineIds)
    expect(result.jobberQuoteLines.at(-1)).toBe(total)
    expect(result.totalLineId).toBe('existing-total')
  })

  it('preserves all existing duplicates and skips only new conflicting names', () => {
    const first = formLine({ name: ' Existing  scope ' })
    const linked = formLine({ id: 'linked', name: 'existing scope', jobberLineItemId: 'jobber-scope' })
    const result = planAiDraftApplication({
      draft: draft({ publicLines: [publicLine({ name: 'existing scope' })] }), selection: selection(), mode: 'append',
      current: { ...current(), jobberQuoteLines: [first, formLine({ id: 'duplicate', name: 'existing\tscope' }), linked] },
      templates: [template(['EXISTING SCOPE'])],
    }).build([bedroom])

    expect(result.jobberQuoteLines.map(line => line.id)).toEqual(['manual-1', 'duplicate', 'linked', result.totalLineId])
    expect(result.removedDuplicateCount).toBe(2)
    expect(result.appliedLineIds).toEqual([])
  })

  it.each([
    { label: 'omitted', templates: undefined }, { label: 'empty', templates: [] },
    { label: 'unmatched', templates: [{ ...template(), name: 'Other' }] },
  ])('adds Total safely without a Basic template: $label', ({ templates }) => {
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append', current: current(), templates,
    }).build([bedroom])

    expect(result.jobberQuoteLines.map(line => line.name)).toEqual(['Paint walls', 'Total'])
    expect(result.basicTemplateApplied).toBe(false)
  })

  it.each([{ clientVisible: false }, { quantity: '0' }, { quantity: '-1' }])('creates a visible positive-quantity Total instead of reusing %j', overrides => {
    const existing = formLine({ id: 'unusable-total', name: 'Total', unitPrice: '0.00', ...overrides })
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append',
      current: { ...current(), jobberQuoteLines: [existing] },
    }).build([bedroom])
    expect(result.jobberQuoteLines[0]).toBe(existing)
    expect(result.totalLineId).not.toBe(existing.id)
    expect(result.jobberQuoteLines.at(-1)).toMatchObject({ name: 'Total', clientVisible: true, quantity: '1' })
    const allocated = reallocateAiLinePrices(result.jobberQuoteLines, {
      [result.totalLineId!]: { priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null },
    }, '1100')
    expect(allocated.lines[0]).toBe(existing)
    expect(allocated.lines.at(-1)?.unitPrice).toBe('1000.00')
  })

  it('keeps an optional Total separate from the main Total line', () => {
    const optional = formLine({ name: 'Total (option)', optional: true, jobberLineItemId: 'jobber-option' })
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append', current: { ...current(), jobberQuoteLines: [optional] },
    }).build([bedroom])

    expect(result.jobberQuoteLines[0]).toBe(optional)
    expect(result.jobberQuoteLines.at(-1)?.name).toBe('Total')
    expect(result.totalLineId).not.toBe(optional.id)
  })

  it('generates fresh public and material identities each time a draft is applied', () => {
    const plan = planAiDraftApplication({ draft: draft(), selection: selection(), mode: 'append', current: current() })
    const first = plan.build([bedroom])
    const second = plan.build([bedroom])

    expect(first.jobberQuoteLines[0].id).toMatch(/^[0-9a-f-]{36}$/)
    expect(first.jobberQuoteLines[0].id).not.toBe(second.jobberQuoteLines[0].id)
    expect(first.jobberQuoteLines[0].id).not.toBe('draft-line-1')
    expect(first.materials[0].id).not.toBe(second.materials[0].id)
    expect(first.materials[0].logicalKey).toBe(first.materials[0].id)
  })

  it('overrides formula selections only for selected scopes without mutating the current state', () => {
    const state = current()
    const result = planAiDraftApplication({
      draft: draft({ formulaSelections: [
        { scope: 'interior', selectedMin: 3, selectedMax: 5, rationale: '' },
        { scope: 'roof', selectedMin: 1, selectedMax: 2, rationale: '' },
      ] }),
      selection: selection(), mode: 'append', current: state,
    }).build([bedroom])

    expect(result.areaFormulaSelections).toEqual({
      interior: { selectedMin: 3, selectedMax: 5 },
      exterior: { selectedMin: 2, selectedMax: 4 }, roof: { selectedMin: 4, selectedMax: 5 },
    })
    expect(state).toEqual(current())
  })
})

describe('AI optional item application', () => {
  const optionalItem = { id: 'optional-1', name: 'Extra ceiling', description: 'Paint the ceiling', areaName: 'Bedroom 1', rationale: 'Optional work requested' }
  const optionWork = workItem({ id: 'option-work', optionalItemId: optionalItem.id, photoAdjustment: { workingDays: '4', labourPerDay: '3', reason: 'Access', photoRefs: [1] } })

  it('creates a normal priced line before Basic and a separate calculation card with adjusted labour', () => {
    const result = planAiDraftApplication({
      draft: draft({ optionalItems: [optionalItem], workItems: [workItem(), optionWork] }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set(['work-1', optionWork.id]), photoAdjustments: new Set([optionWork.id]) }),
      mode: 'append', templates: [template()], current: current(), generateId: generateLineIds(),
    }).build([bedroom])
    expect(result.materials).toHaveLength(1)
    expect(result.jobberQuoteLines.map(line => line.name)).toEqual(['Paint walls', 'Extra ceiling', 'Vivid white', 'EXCEPTIONS', 'Total'])
    expect(result.jobberQuoteLines[1]).toEqual({
      id: 'new-line-2', kind: 'line_item', name: optionalItem.name, description: optionalItem.description,
      quantity: '1', unitPrice: '0.00', taxable: true, clientVisible: true,
      optional: false, recommended: false, selected: false, optionalWritePolicy: 'set_false', recommendedWritePolicy: 'set_false',
    })
    expect(result.options).toHaveLength(1)
    expect(result.options[0]).toMatchObject({ id: 'new-line-3', title: optionalItem.name, selectedMin: 3, selectedMax: 5, isExpanded: true,
      materials: [{ memo: '', areaId: bedroom.id, workingDays: '4', labourPerDay: '3' }] })
    expect(result.optionLineLinks).toEqual([{ lineId: 'new-line-2', optionId: 'new-line-3' }])
  })

  it.each([
    { scopes: ['roof', 'interior', 'interior'], selected: true, picks: [3, 5] },
    { scopes: ['roof', 'interior'], selected: true, picks: [4, 5] },
    { scopes: ['interior'], selected: false, picks: [1, 2] },
    { scopes: ['exterior'], selected: true, picks: [2, 4] },
    { scopes: [], selected: true, picks: [4, 1] },
  ] as const)('uses the dominant scope, first scope on ties and current/default formula fallback: %j', ({ scopes, selected, picks }) => {
    const items = scopes.map((areaScope, index) => workItem({ id: `optional-work-${index}`, optionalItemId: optionalItem.id, areaScope }))
    const result = planAiDraftApplication({
      draft: draft({ optionalItems: [optionalItem], workItems: items }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set(items.map(item => item.id)), formulaScopes: new Set(selected ? ['interior', 'exterior', 'roof'] : []) }),
      mode: 'append', current: current(),
    }).build([bedroom])
    expect([result.options[0].selectedMin, result.options[0].selectedMax]).toEqual(picks)
  })

  it.each(['existing', 'Basic', 'AI'] as const)('skips both the line and card for a duplicate %s name', duplicate => {
    const result = planAiDraftApplication({
      draft: draft({ optionalItems: [optionalItem], workItems: [optionWork], publicLines: duplicate === 'AI' ? [publicLine({ name: optionalItem.name })] : [] }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set([optionWork.id]) }), mode: 'append',
      templates: duplicate === 'Basic' ? [template([' EXTRA   CEILING '])] : [],
      current: { ...current(), jobberQuoteLines: duplicate === 'existing' ? [formLine({ name: ' extra CEILING ' })] : [] },
    }).build([bedroom])
    expect(result.options).toEqual([])
    expect(result.materials).toEqual([])
    expect(result.optionLineLinks).toEqual([])
    expect(result.removedDuplicateCount).toBe(1)
  })

  it.each(['append', 'replace'] as const)('keeps Jobber-linked and manual options while %s handles linked editable options', mode => {
    const options = ['editable-option', 'jobber-option', 'manual-option'].map(id => ({ id, title: id, materials: [], selectedMin: 4 as const, selectedMax: 1 as const, isExpanded: false }))
    const result = planAiDraftApplication({
      draft: draft(), selection: selection(), mode,
      current: { ...current(), options, jobberQuoteLines: [formLine({ id: 'editable' }), formLine({ id: 'linked', name: 'Linked', jobberLineItemId: 'jobber-1' })],
        aiLineMeta: { editable: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'editable-option' }, linked: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'jobber-option' } } },
    }).build([bedroom])
    expect(result.options).toEqual(options)
    expect(options).toHaveLength(3)
  })

  it('applies the last formula per scope consistently and ignores a net no-op', () => {
    const formulaSelections = [...draft().formulaSelections, { scope: 'interior' as const, selectedMin: 1 as const, selectedMax: 2 as const, rationale: '' }]
    const input = { draft: draft({ formulaSelections, optionalItems: [optionalItem], workItems: [optionWork], publicLines: [] }),
      mode: 'replace' as const, current: current() }
    expect(planAiDraftApplication({ ...input, selection: selection() }).review.hasChanges).toBe(false)
    const selected = selection({ workItems: new Set([optionWork.id]), optionalItems: new Set([optionalItem.id]) })
    const next = planAiDraftApplication({ ...input, selection: selected }).build([bedroom])
    expect(next.options[0]).toMatchObject(next.areaFormulaSelections.interior)
  })

  it('retains the exact existing description on replacement by service ID or normalized name, including options', () => {
    const selected = selection({ optionalItems: new Set([optionalItem.id]) })
    const original = '  Original wording\n\n  Two coats.  '
    const first = planAiDraftApplication({ draft: draft({ publicLines: [publicLine({ description: original })], optionalItems: [optionalItem] }),
      selection: selected, current: current(), mode: 'append' }).build([bedroom])
    const { lineId, optionId } = first.optionLineLinks[0]
    const next = planAiDraftApplication({
      draft: draft({ publicLines: [publicLine({ name: 'Renamed service', description: 'Rewritten' })],
        optionalItems: [{ ...optionalItem, name: ' EXTRA  Ceiling ', description: 'Rewritten' }] }),
      selection: selected, mode: 'replace', current: { ...current(), ...first,
        aiLineMeta: { [lineId]: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId } } },
    }).build([bedroom])
    expect(next.jobberQuoteLines.map(line => line.description)).toEqual([original, optionalItem.description, ''])
  })

  it('allows switching names between replaced public lines and options without losing either', () => {
    const selected = selection({ optionalItems: new Set([optionalItem.id]) })
    const first = planAiDraftApplication({ draft: draft({ optionalItems: [optionalItem] }), selection: selected, current: current(), mode: 'append' }).build([bedroom])
    const { lineId, optionId } = first.optionLineLinks[0]
    const plan = planAiDraftApplication({
      draft: draft({ publicLines: [publicLine({ name: optionalItem.name })], optionalItems: [{ ...optionalItem, name: 'Paint walls' }] }),
      selection: selected, mode: 'replace', current: { ...current(), ...first,
        aiLineMeta: { [lineId]: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId } } },
    })
    expect(plan.review.skippedNames).toEqual([])
    expect(plan.build([bedroom]).jobberQuoteLines.map(row => row.name)).toEqual([optionalItem.name, 'Paint walls', 'Total'])
  })

  it.each(['owned', 'imported', 'linked', 'edited'] as const)('only replaces a complete unprotected AI option pair: %s', status => {
    const input = { draft: draft({ optionalItems: [optionalItem], workItems: [optionWork], publicLines: [] }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set([optionWork.id]) }), mode: 'replace' as const }
    const first = planAiDraftApplication({ ...input, current: current() }).build([bedroom])
    const { lineId, optionId } = first.optionLineLinks[0]
    if (status === 'linked') first.jobberQuoteLines[0].jobberLineItemId = 'linked'
    if (status === 'imported') first.options[0].sourceJobberLineItemIds = ['imported']
    if (status === 'edited') first.aiAppliedRows.optionLinks = []
    const plan = planAiDraftApplication({ ...input, current: { ...current(), ...first,
      aiLineMeta: { [lineId]: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId } } } })
    expect(plan.review.replaceCounts.options).toBe(status === 'owned' ? 1 : 0)
    const second = plan.build([bedroom])
    expect(second.options).toHaveLength(1)
    expect(second.options[0].id === optionId).toBe(status !== 'owned')
    expect(second.jobberQuoteLines.some(row => row.id === lineId)).toBe(status !== 'owned')
    expect(plan.review.hasChanges).toBe(status === 'owned')
  })

  it('applies nothing from a deselected optional item even when its work items remain selected', () => {
    const plan = planAiDraftApplication({
      draft: draft({ areas: [], publicLines: [], optionalItems: [optionalItem], workItems: [optionWork] }),
      selection: selection({ areas: new Set(), workItems: new Set([optionWork.id]) }), mode: 'append', current: current(),
    })
    const result = plan.build([])
    expect(plan.areasToCreate).toEqual([])
    expect(result.materials).toEqual([])
    expect(result.options).toEqual([])
    expect(result.jobberQuoteLines).toEqual([])
    expect(result.areaFormulaSelections.interior).toEqual({ selectedMin: 3, selectedMax: 5 })
  })

  it('allows optional cards without selected materials and defaults their formula picks', () => {
    const result = planAiDraftApplication({
      draft: draft({ optionalItems: [optionalItem], workItems: [optionWork] }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set() }), mode: 'append', current: current(),
    }).build([])
    expect(result.options[0]).toMatchObject({ materials: [], selectedMin: 4, selectedMax: 1 })
  })

  it('protects orphan option cards with the same normalized title', () => {
    const options: QuoteOptionItem[] = [
      { id: 'orphan-1', title: ' EXTRA  ceiling ', materials: [], selectedMin: 4, selectedMax: 1, isExpanded: false },
      { id: 'orphan-2', title: 'Extra ceiling', materials: [], selectedMin: 4, selectedMax: 1, isExpanded: false },
      { id: 'unrelated', title: 'Other work', materials: [], selectedMin: 4, selectedMax: 1, isExpanded: false },
    ]
    const result = planAiDraftApplication({
      draft: draft({ optionalItems: [optionalItem], workItems: [optionWork] }),
      selection: selection({ optionalItems: new Set([optionalItem.id]), workItems: new Set([optionWork.id]) }),
      mode: 'append', current: { ...current(), options },
    }).build([bedroom])
    expect(result.options).toEqual(options)
    expect(result.optionLineLinks).toEqual([])
    expect(result.jobberQuoteLines.some(line => line.name === optionalItem.name)).toBe(false)
    expect(options).toHaveLength(3)
  })
})

describe('restoreAiOptionLineLinks', () => {
  function option(id: string, title: string): QuoteOptionItem {
    return { id, title, materials: [], selectedMin: 4, selectedMax: 1, isExpanded: false }
  }

  it('does not link Jobber-imported custom options or overwrite their line prices and keeps them reserved for Total', () => {
    const imported: QuoteOptionItem = { ...option('imported-option', 'Optional ceiling'), sourceJobberLineItemIds: ['jobber-1'],
      materials: [{ id: 'imported-material', name: 'Ceiling painting', marketPrice: '250.00', actualPrice: '250.00',
        quantity: '1', workingDays: '0', labourPerDay: '0', isCustom: true }],
    }
    expect(getQuoteOptionImportFingerprint(imported)).not.toBeNull()
    const existing = formLine({ id: 'existing-line', name: ' OPTIONAL   CEILING ', unitPrice: '325.00', jobberLineItemId: 'jobber-1' })
    const lines = [existing, formLine({ id: 'total', name: 'Total' })]
    const metadata = { total: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null } }
    const restored = restoreAiOptionLineLinks(lines, [imported], metadata)
    expect(restored).toEqual(metadata)
    expect(restored).not.toHaveProperty(existing.id)
    const result = reallocateAiLinePrices(lines, restored, '1100', { [imported.id]: '250.00' })
    expect(result.lines[0]).toBe(existing)
    expect(result.lines.map(line => line.unitPrice)).toEqual(['325.00', '675.00'])
  })

  it('restores saved option links without subtracting their prices from Total and keeps unrelated manual prices reserved', () => {
    const lines = [formLine({ id: 'extra', name: ' EXTRA   ceiling ', unitPrice: '250.00' }),
      formLine({ id: 'empty', name: 'Optional trim', unitPrice: '87.40' }), formLine({ id: 'total', name: 'Total' })]
    const metadata = { total: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null } }
    const restored = restoreAiOptionLineLinks(lines, [option('calculated', 'Extra ceiling'), option('manual', ' optional TRIM ')], metadata)
    expect(restored).toEqual({ ...metadata,
      extra: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'calculated' },
      empty: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'manual' },
    })
    const result = reallocateAiLinePrices(lines, restored, '1100', { calculated: '300.00' })
    expect(result.lines.map(line => line.unitPrice)).toEqual(['300.00', '87.40', '1000.00'])
    const withManual = reallocateAiLinePrices([...lines, formLine({ unitPrice: '75.00', quantity: '2' })], restored, '1100', { calculated: '300.00' })
    expect(withManual.lines.map(line => line.unitPrice)).toEqual(['300.00', '87.40', '850.00', '75.00'])
    expect(metadata).toEqual({ total: { priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null } })
  })

  it.each([
    { kind: 'text' as const }, { clientVisible: false }, { optional: true },
    { paintComparisonKey: 'timber' }, { paintComparisonKey: '' },
    { name: ' Total' }, { name: 'TOTAL Ex GST' }, { name: 'Totality' },
  ])('never restores ineligible, paint comparison or Total lines: %j', overrides => {
    const line = formLine({ name: 'Extra', ...overrides })
    expect(restoreAiOptionLineLinks([line], [option('option-1', line.name)], {})).toEqual({})
  })

  it('preserves existing metadata and links each option at most once in line order', () => {
    const existing = { priceSource: 'none' as const, priceWeight: 0, catalogUnitPrice: null, optionId: 'linked' }
    const metadata = { existing }
    const lines = [formLine({ id: 'existing', name: 'Extra' }), formLine({ id: 'first', name: 'Extra' }), formLine({ id: 'second', name: 'Extra' })]
    const restored = restoreAiOptionLineLinks(lines, [option('linked', 'Extra'), option('available', 'Extra')], metadata)
    expect(restored).toEqual({ existing, first: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'available' } })
    expect(restored.existing).toBe(existing)
    expect(metadata).toEqual({ existing })
  })
})

describe('createAiDraftMaterialItem', () => {
  it('uses product snapshots with AI quantity, labour, canonical area and an empty memo', () => {
    const item = createAiDraftMaterialItem(workItem(), bedroom)

    expect(item).toMatchObject({
      productId: 'paint-1', name: 'Wall paint', manufacturer: 'Dulux', type: 'Paint', unit: '4L',
      productCode: 'WALL', marketPrice: '90.00', actualPrice: '90.00', isCustom: false,
      timberRole: 'none', quantity: '2.50', workingDays: '3.25', labourPerDay: '2.00',
      areaId: 'area-1', areaName: 'Bedroom 1', areaScope: 'interior', memo: '',
    })
  })

  it('omits even a long rationale and supports an area without id', () => {
    const item = createAiDraftMaterialItem(workItem({ rationale: 'a'.repeat(600) }), { scope: 'roof', name: 'Roof' })

    expect(item.memo).toBe('')
    expect(item.areaId).toBeUndefined()
    expect(item.areaName).toBe('Roof')
    expect(item.areaScope).toBe('roof')
  })
})

describe('reallocateAiLinePrices', () => {
  it('protects manual option prices without deducting them from Main or freezing other options', () => {
    const lines = [formLine({ id: 'a', manualUnitPrice: true, unitPrice: '0' }),
      formLine({ id: 'b', manualUnitPrice: true, unitPrice: '-35.00' }), formLine({ id: 'c' }),
      formLine({ id: 'total', name: 'Total' }), formLine({ id: 'regular', manualUnitPrice: true, unitPrice: '25' })]
    const option = (optionId: string) => ({ priceSource: 'none' as const, priceWeight: 0, catalogUnitPrice: null, optionId })
    const metadata = { a: option('x'), b: option('y'), c: option('z'),
      regular: { priceSource: 'catalog' as const, priceWeight: 0, catalogUnitPrice: '500.00' },
      total: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null } }
    const next = reallocateAiLinePrices(lines, metadata, '1100', { x: '250', y: '99', z: '120' })
    expect(next.lines.map(line => line.unitPrice)).toEqual(['0', '-35.00', '120.00', '975.00', '25'])
    expect(next.result.unitPrices).toEqual({ total: '975.00' })
  })

  it('skips a manual Total and still prices automatic options even with no main calculation', () => {
    const lines = [formLine({ id: 'total', name: 'Total', manualUnitPrice: true, unitPrice: '875' }),
      formLine({ id: 'option', name: 'Trim' })]
    const next = reallocateAiLinePrices(lines, {
      total: { priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null },
      option: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'x' },
    }, '0', { x: '45' })
    expect(next.lines.map(line => line.unitPrice)).toEqual(['875', '45.00'])
    expect(next.result.unitPrices).not.toHaveProperty('total')
    expect(next.result.status).toBe('skipped')
  })

  it('preserves a manual empty-option price while updating a calculated option and excluding both from Total', () => {
    const lines = [formLine({ id: 'empty', unitPrice: '175.50' }), formLine({ id: 'calculated', unitPrice: '200' }), formLine({ id: 'total', name: 'Total' })]
    const result = reallocateAiLinePrices(lines, {
      empty: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'empty-option' },
      calculated: { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'calculated-option' },
      total: { priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null },
    }, '1100', { 'calculated-option': '350.25' })
    expect(result.lines.map(line => line.unitPrice)).toEqual(['175.50', '350.25', '1000.00'])
    expect(result.lines[0]).toBe(lines[0])
  })
  it('prices linked option lines from the subtotal without reserving or allocating Main Total', () => {
    const lines = [formLine({ unitPrice: '100.00' }), formLine({ id: 'option', name: 'Extra', unitPrice: '250.00' }), formLine({ id: 'total', name: 'Total' })]
    const metadata = {
      option: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null, optionId: 'option-1' },
      total: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null },
    }
    const result = reallocateAiLinePrices(lines, metadata, '1100', { 'option-1': '432.126' })
    expect(result.lines.map(line => line.unitPrice)).toEqual(['100.00', '432.13', '900.00'])
    expect(result.result.unitPrices).not.toHaveProperty('option')
    const deleted = reallocateAiLinePrices(result.lines, metadata, '2200', {})
    expect(deleted.lines.map(line => line.unitPrice)).toEqual(['100.00', '432.13', '1900.00'])
    expect(reallocateAiLinePrices(result.lines, metadata, '2200').lines[1]).toBe(result.lines[1])
    expect(reallocateAiLinePrices(lines, metadata, '1100', { 'option-1': '0' }).lines[1].unitPrice).toBe('0.00')
  })
  it('puts the whole allocatable ex-GST amount on Total and keeps AI text at zero on recalculation', () => {
    const built = planAiDraftApplication({
      draft: draft(), selection: selection(), mode: 'append', templates: [template()],
      current: { ...current(), jobberQuoteLines: [formLine({ unitPrice: '300.00' }), formLine({ id: 'option', name: 'Extra option', optional: true, unitPrice: '50.00' })] },
    }).build([bedroom])
    const metadata = {
      [built.appliedLineIds[0]]: { priceSource: 'none' as const, priceWeight: 0, catalogUnitPrice: null },
      [built.totalLineId!]: { priceSource: 'allocated' as const, priceWeight: 100, catalogUnitPrice: null },
    }
    const allocated = reallocateAiLinePrices(built.jobberQuoteLines, metadata, '1100')
    expect(allocated.lines.map(line => line.unitPrice)).toEqual(['300.00', '50.00', '0.00', '0', '0', '700.00'])
    expect(allocated.result.status).toBe('allocated')
    expect(reallocateAiLinePrices(allocated.lines, metadata, '2200').lines.at(-1)?.unitPrice).toBe('1700.00')
  })
  it('only reallocates AI lines, preserving manual prices and ignoring stale metadata', () => {
    const manual = formLine({ unitPrice: '900.00' })
    const lines = [manual, formLine({ id: 'ai-catalog', quantity: '2' }), formLine({ id: 'ai-weighted' }), formLine({ id: 'ai-text', kind: 'text' })]
    const original = structuredClone(lines)
    const result = reallocateAiLinePrices(lines, {
      'ai-catalog': { priceSource: 'catalog', catalogUnitPrice: '20.00', priceWeight: 0 },
      'ai-weighted': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 2 },
      'ai-text': { priceSource: 'none', catalogUnitPrice: null, priceWeight: 100 },
      stale: { priceSource: 'catalog', catalogUnitPrice: '9999.00', priceWeight: 0 },
    }, new Decimal('1100.00'))

    expect(result.result).toEqual({
      status: 'allocated', unitPrices: { 'ai-catalog': '20.00', 'ai-weighted': '60.00', 'ai-text': '0.00' }, residual: '0.00',
    })
    expect(result.lines.map((line) => line.unitPrice)).toEqual(['900.00', '20.00', '60.00', '0.00'])
    expect(result.lines[0]).toBe(manual)
    expect(lines).toEqual(original)
  })

  it('reserves a manual line total and allocates only the remaining total by AI weights', () => {
    const manual = formLine({ unitPrice: '300.00' })
    const lines = [manual, formLine({ id: 'ai-a' }), formLine({ id: 'ai-b' })]
    const original = structuredClone(lines)
    const result = reallocateAiLinePrices(lines, {
      'ai-a': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 60 },
      'ai-b': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 40 },
    }, '1100')

    expect(result.result).toEqual({
      status: 'allocated', unitPrices: { 'ai-a': '420.00', 'ai-b': '280.00' }, residual: '0.00',
    })
    expect(result.lines.map((line) => line.unitPrice)).toEqual(['300.00', '420.00', '280.00'])
    expect(result.lines[0]).toBe(manual)
    expect(lines).toEqual(original)
  })

  it('rounds each public line before reserving manual amounts for Total', () => {
    const lines = ['a', 'b'].map(id => formLine({ id, unitPrice: '1.01', quantity: '0.5' }))
    const result = reallocateAiLinePrices([...lines, formLine({ id: 'remaining', name: 'Total' })], {
      remaining: { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 100 },
    }, '110')
    expect(result.lines.at(-1)?.unitPrice).toBe('98.98')
  })

  it('sums manual unit prices times fractional quantities using decimal arithmetic', () => {
    const result = reallocateAiLinePrices([
      formLine({ unitPrice: '100.10', quantity: '2.5' }),
      formLine({ id: 'manual-2', unitPrice: '49.75', jobberLineItemId: 'jobber-line-2' }),
      formLine({ id: 'ai-a' }),
    ], {
      'ai-a': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 1 },
    }, '1100')

    expect(result.lines.map((line) => line.unitPrice)).toEqual(['100.10', '49.75', '700.00'])
  })

  it.each([
    { kind: 'text' as const },
    { clientVisible: false },
    { optional: true, selected: true },
  ])('excludes manual text, hidden or optional lines from the reserved amount: %j', (overrides) => {
    const manual = formLine({ unitPrice: '300.00', ...overrides })
    const result = reallocateAiLinePrices([manual, formLine({ id: 'ai-a' })], {
      'ai-a': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 1 },
    }, '1100')

    expect(result.lines[0]).toBe(manual)
    expect(result.lines[1].unitPrice).toBe('1000.00')
  })

  it.each([false, null, undefined])('reserves manual lines unless optional is explicitly true: %s', (optional) => {
    const result = reallocateAiLinePrices([
      formLine({ unitPrice: '300.00', optional }), formLine({ id: 'ai-a' }),
    ], {
      'ai-a': { priceSource: 'allocated', catalogUnitPrice: null, priceWeight: 1 },
    }, '1100')

    expect(result.lines[1].unitPrice).toBe('700.00')
  })

  it('returns allocation warnings without changing unrelated manual lines', () => {
    const manual = formLine()
    const result = reallocateAiLinePrices([manual, formLine({ id: 'ai-catalog' })], {
      'ai-catalog': { priceSource: 'catalog', catalogUnitPrice: '200.00', priceWeight: 0 },
    }, '110.00')

    expect(result.result).toEqual({ status: 'skipped', reason: 'catalog_exceeds_total', unitPrices: { 'ai-catalog': '200.00' } })
    expect(result.lines[0]).toBe(manual)
    expect(result.lines[1].unitPrice).toBe('200.00')
  })

  it('leaves every line untouched when no line id is present in AI metadata', () => {
    const manual = formLine()
    const result = reallocateAiLinePrices([manual], {}, '110.00')

    expect(result.lines).toEqual([manual])
    expect(result.lines[0]).toBe(manual)
    expect(result.result).toEqual({ status: 'skipped', reason: 'no_weights', unitPrices: {} })
  })
})
