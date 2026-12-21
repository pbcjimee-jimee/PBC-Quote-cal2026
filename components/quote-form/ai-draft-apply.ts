import Decimal from 'decimal.js'
import { decimalFromInput } from '@/lib/quote-labour'
import { publicLineTotal } from '@/lib/public-line-money'
import {
  allocatePublicLinePrices,
  type AllocationResult,
} from '@/lib/ai-quote/price-allocation'
import type { AiPriceSource, AiQuoteDraft, AiQuoteDraftWorkItem, AiScope } from '@/lib/ai-quote/types'
import type { AreaRecord } from '@/lib/areas/types'
import type { QuoteLineTemplateRecord } from '@/lib/quote-line-templates/types'
import { createProductMaterialItem } from './material-item-factory'
import { getQuoteOptionImportFingerprint } from './jobber-option-mapping'
import type { AiAppliedRows, QuoteFormDraft } from './quote-draft'
import type { AreaFormulaSelections, JobberQuoteLineItemDraft, MaterialItem, QuoteOptionItem } from './types'

export interface AiDraftSelection {
  areas: Set<string>
  publicLines: Set<string>
  optionalItems: Set<string>
  workItems: Set<string>
  formulaScopes: Set<AiScope>
  photoAdjustments: Set<string>
}

export type AiLineApplyMode = 'append' | 'replace'

export interface AiDraftApplyPlan {
  review: {
    replaceCounts: { materials: number; lines: number; options: number }
    protectedCount: number
    duplicateWorkItemIds: string[]
    skippedNames: string[]
    hasChanges: boolean
  }
  areasToCreate: Array<{ scope: AiScope; name: string }>
  build(areas: AreaRecord[], preview?: boolean): {
    aiAppliedRows: AiAppliedRows
    materials: MaterialItem[]
    options: QuoteOptionItem[]
    optionLineLinks: Array<{ lineId: string; optionId: string }>
    jobberQuoteLines: JobberQuoteLineItemDraft[]
    areaFormulaSelections: AreaFormulaSelections
    appliedLineIds: string[]
    totalLineId: string | null
    removedDuplicateCount: number
    basicTemplateApplied: boolean
  }
}

function areaKey(scope: AiScope, name: string): string {
  return `${scope}:${lineKey(name)}`
}

function lineKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function createAiDraftMaterialItem(
  workItem: AiQuoteDraftWorkItem,
  area: { id?: string; name: string; scope: AiScope },
  includePhotoAdjustment = false,
  id?: string,
): MaterialItem {
  const adjustment = includePhotoAdjustment ? workItem.photoAdjustment : null
  return {
    ...createProductMaterialItem(workItem.product, id),
    quantity: workItem.quantity,
    workingDays: adjustment?.workingDays ?? workItem.workingDays,
    labourPerDay: adjustment?.labourPerDay ?? workItem.labourPerDay,
    areaId: area.id,
    areaName: area.name,
    areaScope: area.scope,
    memo: '',
  }
}

export function isMainTotalLine(line: JobberQuoteLineItemDraft): boolean {
  return line.kind === 'line_item' && line.optional !== true && line.clientVisible !== false
    && !line.paintComparisonKey && /^total\b/i.test(line.name.trim()) && decimalFromInput(line.quantity).gt(0)
}

export function planAiDraftApplication(input: {
  draft: AiQuoteDraft
  selection: AiDraftSelection
  mode: AiLineApplyMode
  addSeparately?: ReadonlySet<string>
  templates?: QuoteLineTemplateRecord[]
  current: {
    aiAppliedRows?: AiAppliedRows
    protectedMaterialKeys?: ReadonlySet<string>
    materials: MaterialItem[]
    options: QuoteOptionItem[]
    aiLineMeta: NonNullable<QuoteFormDraft['aiLineMeta']>
    jobberQuoteLines: JobberQuoteLineItemDraft[]
    areaFormulaSelections: AreaFormulaSelections
    areas: AreaRecord[]
  }
  generateId?: () => string
}): AiDraftApplyPlan {
  const { draft, selection, mode, current } = input
  const replace = mode === 'replace'
  const owned = current.aiAppliedRows
  const replaceableMaterials = new Set(current.materials.filter(row =>
    owned?.materialIds.includes(row.id) && !row.isCustom && (!row.timberRole || row.timberRole === 'none')
    && !current.protectedMaterialKeys?.has(row.logicalKey ?? row.id)
  ).map(row => row.id))
  const duplicateKeys = new Set(current.materials.filter(row =>
    row.productId && row.areaScope && row.areaName && (!replace || !replaceableMaterials.has(row.id))
  ).map(row => `${areaKey(row.areaScope!, row.areaName!)}:${row.productId}`))
  const duplicateWorkItemIds: string[] = []
  const mainWork = draft.workItems.filter(item => {
    if (item.optionalItemId !== null || !selection.workItems.has(item.id)) return false
    if (!duplicateKeys.has(`${areaKey(item.areaScope, item.areaName)}:${item.product.id}`)) return true
    duplicateWorkItemIds.push(item.id)
    return input.addSeparately?.has(item.id)
  })
  const removeMaterials = replace && mainWork.length > 0 ? replaceableMaterials : new Set<string>()
  const keepMaterials = current.materials.filter(row => !removeMaterials.has(row.id))

  const basicTemplate = input.templates?.find(template => /basic/i.test(template.name))
  const templateKeys = new Set(basicTemplate?.items.map(line => lineKey(line.name)))
  const existingTotal = current.jobberQuoteLines.find(line => isMainTotalLine(line) && !current.aiLineMeta[line.id]?.optionId)
  const canReplace = (line: JobberQuoteLineItemDraft) =>
    !line.manualUnitPrice && !line.jobberLineItemId && line.paintComparisonKey === undefined && line !== existingTotal
  const publicIds = new Set(current.jobberQuoteLines.filter(line =>
    owned?.lineIds.includes(line.id) && canReplace(line) && !current.aiLineMeta[line.id]?.optionId
  ).map(line => line.id))
  const pairs = (owned?.optionLinks ?? []).filter(({ lineId, optionId }) => {
    const option = current.options.find(row => row.id === optionId)
    const line = current.jobberQuoteLines.find(row => row.id === lineId)
    return line && canReplace(line) && option && !option.sourceJobberLineItemIds?.length && getQuoteOptionImportFingerprint(option) === null
      && current.aiLineMeta[lineId]?.optionId === optionId
      && !Object.entries(current.aiLineMeta).some(([id, meta]) => id !== lineId && meta.optionId === optionId)
  })
  // A category is only removed if at least one new row survives name checks.
  // If all are blocked, put its names back before deciding the other category.
  function chooseRows(removeLines: Set<string>, removePairs: AiAppliedRows['optionLinks']) {
    const keepOptions = current.options.filter(row => !removePairs.some(pair => pair.optionId === row.id))
    const keepLines = current.jobberQuoteLines.filter(row => !removeLines.has(row.id) && !removePairs.some(pair => pair.lineId === row.id))
    const names = new Set([...templateKeys, ...keepLines.map(line => lineKey(line.name)), ...keepOptions.map(option => lineKey(option.title))])
    const skippedNames: string[] = []
    function acceptName(name: string) {
      const key = lineKey(name)
      if (names.has(key) || /^total\b/.test(key)) {
        skippedNames.push(name)
        return false
      }
      names.add(key)
      return true
    }
    const publicLines = draft.publicLines.filter(line => selection.publicLines.has(line.id) && acceptName(line.name))
    const optionalItems = draft.optionalItems.filter(item => selection.optionalItems.has(item.id) && acceptName(item.name))
    return { keepOptions, keepLines, skippedNames, publicLines, optionalItems }
  }
  const removeLines = replace && selection.publicLines.size ? new Set(publicIds) : new Set<string>()
  let removePairs = replace && selection.optionalItems.size ? pairs : []
  let chosen = chooseRows(removeLines, removePairs)
  while ((removeLines.size && !chosen.publicLines.length) || (removePairs.length && !chosen.optionalItems.length)) {
    if (!chosen.publicLines.length) removeLines.clear()
    if (!chosen.optionalItems.length) removePairs = []
    chosen = chooseRows(removeLines, removePairs)
  }
  const { keepOptions, keepLines, skippedNames, publicLines, optionalItems } = chosen
  const replacedLines = current.jobberQuoteLines.filter(line =>
    removeLines.has(line.id) || removePairs.some(pair => pair.lineId === line.id))
  function existingDescription(name: string, serviceId?: string | null) {
    const byName = replacedLines.find(line => lineKey(line.name) === lineKey(name))
    if (byName) return byName.description
    const linked = serviceId ? replacedLines.filter(line => line.linkedProductOrServiceId === serviceId) : []
    return linked.length === 1 ? linked[0].description : undefined
  }
  const workItems = [...mainWork, ...draft.workItems.filter(item =>
    selection.workItems.has(item.id) && optionalItems.some(option => option.id === item.optionalItemId))]
  const areaFormulaSelections = { ...current.areaFormulaSelections }
  for (const { scope, selectedMin, selectedMax } of draft.formulaSelections) {
    if (selection.formulaScopes.has(scope)) areaFormulaSelections[scope] = { selectedMin, selectedMax }
  }
  const formulaChanged = [...selection.formulaScopes].some(scope => {
    const previous = current.areaFormulaSelections[scope]
    const next = areaFormulaSelections[scope]
    return previous.selectedMin !== next.selectedMin || previous.selectedMax !== next.selectedMax
  })
  const hasNewRows = mainWork.length + publicLines.length + optionalItems.length > 0
  const review = {
    replaceCounts: { materials: removeMaterials.size, lines: removeLines.size, options: removePairs.length },
    protectedCount: keepMaterials.length + keepLines.length + keepOptions.length,
    duplicateWorkItemIds, skippedNames, hasChanges: hasNewRows || formulaChanged,
  }
  const knownAreaKeys = new Set(current.areas.map((area) => areaKey(area.scope, area.name)))
  const areasToCreate: AiDraftApplyPlan['areasToCreate'] = []
  const requiredAreas = [
    ...draft.areas.filter((area) => selection.areas.has(`${area.scope}:${area.name}`)),
    ...workItems.map((item) => ({ scope: item.areaScope, name: item.areaName })),
  ]

  for (const area of hasNewRows ? requiredAreas : []) {
    const key = areaKey(area.scope, area.name)
    if (!knownAreaKeys.has(key)) {
      areasToCreate.push({ scope: area.scope, name: area.name.trim() })
      knownAreaKeys.add(key)
    }
  }

  return {
    review,
    areasToCreate,
    build(areas, preview = false) {
      let index = 0
      const generateId = preview ? () => `preview-${++index}` : input.generateId ?? (() => crypto.randomUUID())
      if (!hasNewRows) return {
        materials: current.materials, options: current.options, jobberQuoteLines: current.jobberQuoteLines,
        areaFormulaSelections, aiAppliedRows: owned ?? { materialIds: [], lineIds: [], optionLinks: [] },
        appliedLineIds: [], optionLineLinks: [], totalLineId: null,
        removedDuplicateCount: skippedNames.length, basicTemplateApplied: false,
      }
      const areaRecords = new Map([...current.areas, ...areas].map((area) => [areaKey(area.scope, area.name), area]))
      function createMaterial(item: AiQuoteDraftWorkItem) {
        const area = areaRecords.get(areaKey(item.areaScope, item.areaName))
        return createAiDraftMaterialItem(item, area ?? { scope: item.areaScope, name: item.areaName.trim() },
          selection.photoAdjustments.has(item.id), preview ? generateId() : undefined)
      }
      const materials = mainWork.map(createMaterial)
      const jobberQuoteLines = keepLines.filter(row => row !== existingTotal)
      const options = [...keepOptions]
      const optionLineLinks: AiAppliedRows['optionLinks'] = []
      const appliedLineIds: string[] = []
      let removedDuplicateCount = skippedNames.length
      for (const line of publicLines) {
        const id = generateId()
        appliedLineIds.push(id)
        jobberQuoteLines.push({
          id, kind: line.kind, name: line.name,
          description: existingDescription(line.name, line.productServiceId) ?? line.description,
          quantity: line.quantity, unitPrice: '0.00', taxable: line.taxable, clientVisible: true,
          linkedProductOrServiceId: line.productServiceId ?? undefined,
        })
      }
      for (const item of optionalItems) {
        const optionWorkItems = workItems.filter(workItem => workItem.optionalItemId === item.id)
        const scopeCounts = new Map<AiScope, number>()
        for (const workItem of optionWorkItems) {
          scopeCounts.set(workItem.areaScope, (scopeCounts.get(workItem.areaScope) ?? 0) + 1)
        }
        const scope = [...scopeCounts].sort((a, b) => b[1] - a[1])[0]?.[0]
        const formula = scope ? areaFormulaSelections[scope] : { selectedMin: 4 as const, selectedMax: 1 as const }
        const lineId = generateId()
        const optionId = generateId()
        jobberQuoteLines.push({
          id: lineId, kind: 'line_item', name: item.name, description: existingDescription(item.name) ?? item.description,
          quantity: '1', unitPrice: '0.00', taxable: true, clientVisible: true,
          optional: false, recommended: false, selected: false,
          optionalWritePolicy: 'set_false', recommendedWritePolicy: 'set_false',
        })
        options.push({
          id: optionId, title: item.name, materials: optionWorkItems.map(createMaterial),
          selectedMin: formula.selectedMin, selectedMax: formula.selectedMax, isExpanded: true,
        })
        optionLineLinks.push({ lineId, optionId })
      }
      const seenKeys = new Set(jobberQuoteLines.map(line => lineKey(line.name)))
      if (existingTotal) seenKeys.add(lineKey(existingTotal.name))
      for (const line of basicTemplate?.items ?? []) {
        const key = lineKey(line.name)
        if (seenKeys.has(key) || (line.kind === 'line_item' && /^total\b/.test(key))) {
          removedDuplicateCount++
          continue
        }
        seenKeys.add(key)
        jobberQuoteLines.push({
          id: generateId(), kind: line.kind, name: line.name,
          description: existingDescription(line.name, line.linkedProductOrServiceId) ?? line.description ?? '',
          quantity: line.quantity ?? '1', unitPrice: line.unitPrice ?? '0',
          taxable: line.kind === 'line_item' ? line.taxable : false, clientVisible: line.clientVisible,
          linkedProductOrServiceId: line.linkedProductOrServiceId ?? undefined,
        })
      }
      const totalLine: JobberQuoteLineItemDraft = existingTotal ?? {
        id: generateId(), kind: 'line_item', name: 'Total', description: '', quantity: '1',
        unitPrice: '0.00', taxable: true, clientVisible: true,
      }
      jobberQuoteLines.push(totalLine)
      const aiAppliedRows: AiAppliedRows = {
        materialIds: [...keepMaterials.filter(row => replaceableMaterials.has(row.id)), ...materials].map(row => row.id),
        lineIds: [
          ...keepLines.filter(row => publicIds.has(row.id)).map(row => row.id),
          ...appliedLineIds,
          ...(!existingTotal || owned?.lineIds.includes(existingTotal.id) ? [totalLine.id] : []),
        ],
        optionLinks: [...pairs.filter(pair => !removePairs.includes(pair)), ...optionLineLinks],
      }

      return {
        aiAppliedRows,
        materials: [...keepMaterials, ...materials],
        options,
        optionLineLinks,
        jobberQuoteLines,
        areaFormulaSelections,
        appliedLineIds,
        totalLineId: totalLine.id,
        removedDuplicateCount,
        basicTemplateApplied: Boolean(basicTemplate),
      }
    },
  }
}

export function restoreAiOptionLineLinks(
  lines: JobberQuoteLineItemDraft[],
  options: QuoteOptionItem[],
  aiLineMeta: NonNullable<QuoteFormDraft['aiLineMeta']>,
): NonNullable<QuoteFormDraft['aiLineMeta']> {
  const metadata = { ...aiLineMeta }
  const linkedOptionIds = new Set(Object.values(metadata).map(meta => meta.optionId))
  for (const line of lines) {
    if (line.kind !== 'line_item' || Object.hasOwn(metadata, line.id) || line.clientVisible === false
      || line.optional === true || line.paintComparisonKey !== undefined || /^total/i.test(lineKey(line.name))) continue
    const option = options.find(option => !linkedOptionIds.has(option.id) && lineKey(option.title) === lineKey(line.name)
      && getQuoteOptionImportFingerprint(option) === null)
    if (!option) continue
    metadata[line.id] = { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: option.id }
    linkedOptionIds.add(option.id)
  }
  return metadata
}

export function reallocateAiLinePrices(
  lines: JobberQuoteLineItemDraft[],
  aiLineMeta: Record<string, { priceSource: AiPriceSource; priceWeight: number; catalogUnitPrice: string | null; optionId?: string }>,
  finalTotal: Decimal.Value,
  optionSubtotals?: Record<string, string>,
): { lines: JobberQuoteLineItemDraft[]; result: AllocationResult } {
  const aiLines = lines.filter(line => !line.manualUnitPrice && Object.hasOwn(aiLineMeta, line.id)
    && aiLineMeta[line.id].optionId === undefined)
  const reservedExGst = lines.reduce((total, line) => (
    (!Object.hasOwn(aiLineMeta, line.id) || (line.manualUnitPrice && aiLineMeta[line.id].optionId === undefined))
      && line.kind === 'line_item'
      && line.clientVisible !== false && line.optional !== true
      ? total.add(publicLineTotal(line) ?? 0)
      : total
  ), new Decimal(0))
  const result = allocatePublicLinePrices(aiLines.map((line) => ({
    id: line.id,
    kind: line.kind,
    quantity: line.quantity,
    ...aiLineMeta[line.id],
  })), finalTotal, reservedExGst)

  return {
    lines: lines.map((line) => {
      const meta = aiLineMeta[line.id]
      if (line.manualUnitPrice || !Object.hasOwn(aiLineMeta, line.id)) return line
      if (meta.optionId !== undefined) {
        const subtotal = optionSubtotals?.[meta.optionId]
        return subtotal === undefined ? line : { ...line, unitPrice: new Decimal(subtotal).toFixed(2) }
      }
      return { ...line, unitPrice: result.unitPrices[line.id] }
    }),
    result,
  }
}
