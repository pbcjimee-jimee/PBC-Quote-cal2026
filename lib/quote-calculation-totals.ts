import Decimal from 'decimal.js'
import type { QuoteInput } from './validators'
import {
  calculateAllFormulas,
  calculateFinal,
  calculateRoofFormulaResults,
  calculateRoofSubtotal,
  calculateSubtotal,
  type FormulaResult,
  type PricingSettings,
} from '@/lib/calculator'
import { calculateDisplayLabourTotals, calculateLabourTotals, decimalFromInput, type LabourTotals, type LegacyQuoteLabour } from '@/lib/quote-labour'
import type { AreaFormulaSelections, AreaScope, FormulaNumber, FormulaSelection, MaterialItem } from '@/components/quote-form/types'

interface MainQuoteTotalsInput {
  materials: MaterialItem[]
  legacyLabour?: LegacyQuoteLabour
  selectedMin: FormulaNumber
  selectedMax: FormulaNumber
  areaFormulaSelections?: AreaFormulaSelections
  settings: PricingSettings
}

interface AreaSubtotalBreakdownInput {
  materials: MaterialItem[]
  selectedMin: FormulaNumber
  selectedMax: FormulaNumber
  areaFormulaSelections?: AreaFormulaSelections
  settings: PricingSettings
}

export interface AreaSubtotalGroup {
  scope: AreaScope
  selectedMin: FormulaNumber
  selectedMax: FormulaNumber
  materialMarket: Decimal
  materialActual: Decimal
  labour: LabourTotals
  results: FormulaResult[]
  subtotal: Decimal
  finalTotal: Decimal
}

export interface UnassignedSubtotalGroup {
  count: number
  materialMarket: Decimal
  labourDays: Decimal
}

export interface AreaSubtotalBreakdown {
  interior: AreaSubtotalGroup
  exterior: AreaSubtotalGroup
  roof: AreaSubtotalGroup
  finalSubtotal: Decimal
  finalTotal: Decimal
  unassigned: UnassignedSubtotalGroup
}

type AreaFormulaInput = Pick<QuoteInput, 'selectedMin' | 'selectedMax' | 'areaFormulaSelections' | 'items'>

export function getAreaFormulaSelections(input: AreaFormulaInput): { interior: FormulaSelection; exterior: FormulaSelection; roof: FormulaSelection } {
  const fallback = { selectedMin: input.selectedMin, selectedMax: input.selectedMax }
  return {
    interior: input.areaFormulaSelections?.interior ?? fallback,
    exterior: input.areaFormulaSelections?.exterior ?? fallback,
    roof: input.areaFormulaSelections?.roof ?? fallback,
  }
}

export function calculateAreaSubtotalFromInputItems(
  items: QuoteInput['items'],
  selection: FormulaSelection,
  scope: 'interior' | 'exterior' | 'roof',
  settings: PricingSettings
): Decimal {
  const scopedItems = items.filter((item) => item.areaScopeSnapshot === scope)
  const labour = calculateLabourTotals(scopedItems)
  const materialMarket = scopedItems.reduce(
    (total, item) => total.add(new Decimal(item.marketPriceSnapshot).mul(item.quantity)),
    new Decimal(0)
  )
  const materialActual = scopedItems.reduce(
    (total, item) => total.add(new Decimal(item.actualPriceSnapshot).mul(item.quantity)),
    new Decimal(0)
  )
  if (scope === 'roof') {
    return calculateRoofSubtotal({ labourDays: labour.labourDays, materialMarket, materialActual }, settings, selection.selectedMin, selection.selectedMax)
  }

  const formulaResults = calculateAllFormulas(
    {
      workingDays: labour.labourDays,
      labourPerDay: 1,
      materialMarket,
      materialActual,
    },
    settings
  )
  return calculateSubtotal(formulaResults, selection.selectedMin, selection.selectedMax)
}

export interface MainPayable {
  basis: 'overall' | 'grouped'
  subtotal: Decimal
  finalTotal: Decimal
}

export function resolveMainPayable(hasAssignedRows: boolean, overall: Decimal, grouped: Decimal): MainPayable {
  const subtotal = hasAssignedRows ? grouped : overall
  return { basis: hasAssignedRows ? 'grouped' : 'overall', subtotal, finalTotal: calculateFinal(subtotal) }
}

export function calculateSavedMainPayable(input: AreaFormulaInput, formulas: FormulaResult[], settings: PricingSettings): MainPayable {
  const selections = getAreaFormulaSelections(input)
  const assigned = input.items.some(item =>
    item.areaScopeSnapshot === 'interior' || item.areaScopeSnapshot === 'exterior' || item.areaScopeSnapshot === 'roof'
  )
  const grouped = assigned
    ? calculateAreaSubtotalFromInputItems(input.items, selections.interior, 'interior', settings)
      .add(calculateAreaSubtotalFromInputItems(input.items, selections.exterior, 'exterior', settings))
      .add(calculateAreaSubtotalFromInputItems(input.items, selections.roof, 'roof', settings))
    : new Decimal(0)
  return resolveMainPayable(assigned, calculateSubtotal(formulas, input.selectedMin, input.selectedMax), grouped)
}

export interface MainQuoteTotals {
  payable: MainPayable
  payableMaterial: Decimal
  materialMarket: Decimal
  materialActual: Decimal
  materialLabour: LabourTotals
  totalWorkingDays: Decimal
  totalLabourPerDay: Decimal
  totalLabourDays: Decimal
  results: FormulaResult[]
  subtotal: Decimal
  subtotalLabour: Decimal
  finalTotal: Decimal
  areaBreakdown: AreaSubtotalBreakdown
}

function calculateMaterialMarketTotal(materials: MaterialItem[]): Decimal {
  return materials.reduce(
    (total, item) => total.add(decimalFromInput(item.marketPrice).mul(decimalFromInput(item.quantity))),
    new Decimal(0)
  )
}

function calculateMaterialActualTotal(materials: MaterialItem[]): Decimal {
  return materials.reduce(
    (total, item) => total.add(decimalFromInput(item.actualPrice).mul(decimalFromInput(item.quantity))),
    new Decimal(0)
  )
}

function calculateScopedGroup(
  scope: AreaScope,
  materials: MaterialItem[],
  selection: FormulaSelection,
  settings: PricingSettings
): AreaSubtotalGroup {
  const scopedMaterials = materials.filter((item) => item.areaScope === scope)
  const materialMarket = calculateMaterialMarketTotal(scopedMaterials)
  const materialActual = calculateMaterialActualTotal(scopedMaterials)
  const labour = calculateLabourTotals(scopedMaterials)
  if (scope === 'roof') {
    const results = calculateRoofFormulaResults({ labourDays: labour.labourDays, materialMarket, materialActual }, settings)
    const subtotal = calculateRoofSubtotal(
      { labourDays: labour.labourDays, materialMarket, materialActual },
      settings,
      selection.selectedMin,
      selection.selectedMax
    )
    return {
      scope,
      selectedMin: selection.selectedMin,
      selectedMax: selection.selectedMax,
      materialMarket,
      materialActual,
      labour,
      results,
      subtotal,
      finalTotal: calculateFinal(subtotal),
    }
  }

  const results = calculateAllFormulas(
    {
      workingDays: labour.labourDays,
      labourPerDay: 1,
      materialMarket,
      materialActual,
    },
    settings
  )
  const subtotal = calculateSubtotal(results, selection.selectedMin, selection.selectedMax)

  return {
    scope,
    selectedMin: selection.selectedMin,
    selectedMax: selection.selectedMax,
    materialMarket,
    materialActual,
    labour,
    results,
    subtotal,
    finalTotal: calculateFinal(subtotal),
  }
}

export function calculateAreaSubtotalBreakdown({
  materials,
  selectedMin,
  selectedMax,
  areaFormulaSelections,
  settings,
}: AreaSubtotalBreakdownInput): AreaSubtotalBreakdown {
  const fallbackSelection = { selectedMin, selectedMax }
  const interior = calculateScopedGroup('interior', materials, areaFormulaSelections?.interior ?? fallbackSelection, settings)
  const exterior = calculateScopedGroup('exterior', materials, areaFormulaSelections?.exterior ?? fallbackSelection, settings)
  const roof = calculateScopedGroup('roof', materials, areaFormulaSelections?.roof ?? fallbackSelection, settings)
  const unassignedMaterials = materials.filter((item) => item.areaScope !== 'interior' && item.areaScope !== 'exterior' && item.areaScope !== 'roof')
  const unassignedLabour = calculateLabourTotals(unassignedMaterials)
  const finalSubtotal = interior.subtotal.add(exterior.subtotal).add(roof.subtotal)

  return {
    interior,
    exterior,
    roof,
    finalSubtotal,
    finalTotal: calculateFinal(finalSubtotal),
    unassigned: {
      count: unassignedMaterials.length,
      materialMarket: calculateMaterialMarketTotal(unassignedMaterials),
      labourDays: unassignedLabour.labourDays,
    },
  }
}

export function calculateMainQuoteTotals({
  materials,
  legacyLabour,
  selectedMin,
  selectedMax,
  areaFormulaSelections,
  settings,
}: MainQuoteTotalsInput): MainQuoteTotals {
  const materialMarket = calculateMaterialMarketTotal(materials)
  const materialActual = calculateMaterialActualTotal(materials)
  const materialLabour = legacyLabour
    ? calculateDisplayLabourTotals(legacyLabour.workingDays, legacyLabour.labourPerDay, [])
    : calculateLabourTotals(materials)
  const results = calculateAllFormulas(
    {
      workingDays: materialLabour.labourDays,
      labourPerDay: 1,
      materialMarket,
      materialActual,
    },
    settings
  )
  const subtotal = calculateSubtotal(results, selectedMin, selectedMax)
  const finalTotal = calculateFinal(subtotal)
  const areaBreakdown = calculateAreaSubtotalBreakdown({
    materials,
    selectedMin,
    selectedMax,
    areaFormulaSelections,
    settings,
  })
  const assigned = materials.length > areaBreakdown.unassigned.count
  // The save path rounds the combined material snapshot before pricing the overall quote.
  const overall = !assigned && (materialMarket.dp() > 2 || materialActual.dp() > 2)
    ? calculateSubtotal(calculateAllFormulas({
      workingDays: materialLabour.labourDays,
      labourPerDay: 1,
      materialMarket: materialMarket.toDecimalPlaces(2),
      materialActual: materialActual.toDecimalPlaces(2),
    }, settings), selectedMin, selectedMax)
    : subtotal
  const payable = resolveMainPayable(assigned, overall, areaBreakdown.finalSubtotal)
  const payableMaterial = (assigned ? materialMarket.sub(areaBreakdown.unassigned.materialMarket) : materialMarket).toDecimalPlaces(2)
  const subtotalLabour = Decimal.max(payable.subtotal.toDecimalPlaces(2).sub(payableMaterial), 0)

  return {
    payable,
    payableMaterial,
    materialMarket,
    materialActual,
    materialLabour,
    totalWorkingDays: materialLabour.workingDays,
    totalLabourPerDay: materialLabour.labourDays,
    totalLabourDays: materialLabour.labourDays,
    results,
    subtotal,
    subtotalLabour,
    finalTotal,
    areaBreakdown,
  }
}
