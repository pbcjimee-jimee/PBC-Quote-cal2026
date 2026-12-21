import { z } from 'zod'
import Decimal from 'decimal.js'
import { getSafeJobberUrl } from '@/lib/jobber/url'

const PUBLIC_LINE_DESCRIPTION_MAX_LENGTH = 4000
const PRICING_MARGIN_MIN_MESSAGE = 'Margins must be 0% or higher'
const PRICING_MARGIN_MAX_MESSAGE = 'Margins must be less than 100%'
const pricingMarginSchema = z.number()
  .min(0, { message: PRICING_MARGIN_MIN_MESSAGE })
  .lt(1, { message: PRICING_MARGIN_MAX_MESSAGE })

const workingDaysSchema = z.number({ error: 'Enter valid working days.' })
  .nonnegative('Working days must be 0 or more.')
  .max(999.99, 'Working days must be 999.99 or less.')
const labourPerDaySchema = z.number({ error: 'Enter valid labour per day.' })
  .nonnegative('Labour per day must be 0 or more.')
  .max(999.99, 'Labour per day must be 999.99 or less.')

export const jobberQuoteSnapshotSchema = z.object({
  jobberQuoteId: z.string(),
  sourceType: z.enum(['quote', 'job']),
  quoteNumber: z.string(),
  createdAt: z.string(),
  customerName: z.string(),
  customerAddress: z.string(),
  workType: z.string(),
  areaSqft: z.number().int().nonnegative().nullable(),
  customerType: z.string(),
  sourceUrl: z.string(),
  productsAndServices: z.array(z.object({
    id: z.string(),
    name: z.string(),
    category: z.string(),
    description: z.string(),
    quantity: z.number(),
    unitPrice: z.number(),
    totalPrice: z.number(),
    linkedName: z.string().nullable(),
    textOnly: z.boolean().optional(),
    optional: z.boolean().nullable().optional(),
    recommended: z.boolean().nullable().optional(),
    selected: z.boolean().nullable().optional(),
  })),
  jobExpenses: z.array(z.object({
    jobId: z.string(),
    jobNumber: z.number(),
    jobTitle: z.string(),
    jobStatus: z.string(),
    jobUrl: z.string(),
    expenses: z.array(z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
      date: z.string(),
      total: z.number().nullable(),
      enteredBy: z.string().nullable(),
      paidBy: z.string().nullable(),
      reimbursableTo: z.string().nullable(),
    })),
  })),
  jobExpensesError: z.string().nullable(),
  loadWarnings: z.array(z.string().max(200)).max(8).optional(),
  financialSummary: z.object({
    quoteTotal: z.number(),
    expensesTotal: z.number(),
    profit: z.number(),
    profitMarginPercent: z.number().nullable(),
  }),
})

const jobberUrlSchema = z.string().refine(value => value === '' || getSafeJobberUrl(value) !== null, {
  message: 'Jobber links must use HTTPS on getjobber.com',
})
// Legacy snapshots remain readable; URL restrictions apply only when saving.
const jobberQuoteSnapshotInputSchema = jobberQuoteSnapshotSchema.extend({
  sourceUrl: jobberUrlSchema,
  jobExpenses: z.array(jobberQuoteSnapshotSchema.shape.jobExpenses.element.extend({ jobUrl: jobberUrlSchema })),
})

const quoteItemSchema = z.object({
  logicalKey: z.string().uuid().optional(),
  timberRole: z.enum(['none', 'shared', 'finish']).optional(),
  sourceItemId: z.string().min(1).max(100).optional(),
  productId: z.string().uuid().optional(),
  productNameSnapshot: z.string({ error: 'Enter a material name.' }).min(1, 'Enter a material name.'),
  memo: z.string().max(4000, 'Material memo must be 4000 characters or fewer.').optional(),
  marketPriceSnapshot: z.number({ error: 'Enter a valid market price.' })
    .nonnegative('Market price must be 0 or more.').max(99999999.99, 'Market price must be 99,999,999.99 or less.'),
  actualPriceSnapshot: z.number({ error: 'Enter a valid actual price.' })
    .nonnegative('Actual price must be 0 or more.').max(99999999.99, 'Actual price must be 99,999,999.99 or less.'),
  quantity: z.number({ error: 'Enter a valid quantity.' })
    .positive('Quantity must be greater than 0.').max(99999999.99, 'Quantity must be 99,999,999.99 or less.'),
  workingDays: workingDaysSchema.optional(),
  labourPerDay: labourPerDaySchema.optional(),
  areaId: z.string().min(1).optional(),
  areaNameSnapshot: z.string().min(1).optional(),
  areaScopeSnapshot: z.enum(['interior', 'exterior', 'roof']).optional(),
  isCustom: z.boolean().default(false),
  position: z.number().int().nonnegative().default(0),
})

const formulaSelectionSchema = z.object({
  selectedMin: z.number().int('Choose a formula from 1 to 5.').min(1, 'Choose a formula from 1 to 5.').max(5, 'Choose a formula from 1 to 5.') as z.ZodType<1 | 2 | 3 | 4 | 5>,
  selectedMax: z.number().int('Choose a formula from 1 to 5.').min(1, 'Choose a formula from 1 to 5.').max(5, 'Choose a formula from 1 to 5.') as z.ZodType<1 | 2 | 3 | 4 | 5>,
})

const quoteOptionSchema = z.object({
  title: z.string().trim().min(1, 'Enter an option title.'),
  selectedMin: formulaSelectionSchema.shape.selectedMin,
  selectedMax: formulaSelectionSchema.shape.selectedMax,
  items: z.array(quoteItemSchema).default([]),
  position: z.number().int().nonnegative().default(0),
})

const areaFormulaSelectionsSchema = z.object({
  interior: formulaSelectionSchema,
  exterior: formulaSelectionSchema,
  roof: formulaSelectionSchema.optional(),
})

const quoteMemoSchema = z.object({
  body: z.string().trim().min(1, 'Enter a memo.').max(4000, 'Memo must be 4000 characters or fewer.'),
  position: z.number().int().nonnegative().default(0),
})

export const jobberSaveModeSchema = z.enum(['priced_line_items', 'description_total'])

const jobberSnapshotChangeSummaryItemSchema = z.object({
  field: z.enum(['customer', 'address', 'workType', 'customerType', 'financialSummary', 'lineItems']),
  label: z.string().trim().min(1),
  before: z.string(),
  after: z.string(),
})

export const jobberQuoteLineSchema = z.object({
  kind: z.enum(['line_item', 'text']),
  name: z.string({ error: 'Enter a line name.' }).trim().min(1, 'Enter a line name.').max(200, 'Line name must be 200 characters or fewer.'),
  description: z.string().max(PUBLIC_LINE_DESCRIPTION_MAX_LENGTH, 'Line description must be 4000 characters or fewer.').optional(),
  manualUnitPrice: z.boolean().optional(),
  quantity: z.number({ error: 'Enter a valid quantity.' }).nonnegative('Quantity must be 0 or more.')
    .max(99999999.99, 'Quantity must be 99,999,999.99 or less.').optional(),
  unitPrice: z.number({ error: 'Enter a valid unit price.' }).finite('Enter a valid unit price.')
    .min(-99999999.99, 'Unit price must be -99,999,999.99 or more.').max(99999999.99, 'Unit price must be 99,999,999.99 or less.').optional(),
  totalPrice: z.number({ error: 'Enter a valid line total.' }).finite('Enter a valid line total.')
    .min(-99999999.99, 'Line total must be -99,999,999.99 or more.').max(99999999.99, 'Line total must be 99,999,999.99 or less.').optional(),
  optional: z.boolean().nullable().optional(),
  recommended: z.boolean().nullable().optional(),
  selected: z.boolean().nullable().optional(),
  optionalWritePolicy: z.enum(['preserve', 'set_true', 'set_false']).optional(),
  recommendedWritePolicy: z.enum(['preserve', 'set_true', 'set_false']).optional(),
  paintComparisonKey: z.string().uuid().optional(),
  taxable: z.boolean().default(true),
  clientVisible: z.boolean().default(true),
  jobberLineItemId: z.string().trim().min(1).optional(),
  linkedProductOrServiceId: z.string().trim().min(1).optional(),
  position: z.number().int().nonnegative().default(0),
}).superRefine((line, context) => {
  if (line.kind !== 'line_item') return

  if (line.quantity === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['quantity'],
      message: 'Enter a line quantity.',
    })
  }

  if (line.unitPrice === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['unitPrice'],
      message: 'Enter a line unit price.',
    })
  }
})

const comparisonDecimal = z.string().regex(/^\d+(?:\.\d{1,2})?$/).refine((value) => Number.isFinite(Number(value)))
const comparisonFieldSchema = z.object({ mode: z.enum(['inherit', 'override']), value: z.string().max(100) })
export const paintComparisonSchema = z.object({
  version: z.literal(1),
  key: z.string().uuid(),
  alternatives: z.array(z.object({
    targetLogicalKey: z.string().uuid(),
    previousRole: z.enum(['shared', 'finish']),
    acknowledgedSourceProductId: z.string().nullable(),
    product: z.object({ productId: z.string().uuid(), name: z.string().min(1),
      marketPrice: comparisonDecimal, actualPrice: comparisonDecimal }).optional(),
    quantity: comparisonFieldSchema,
    workingDays: comparisonFieldSchema,
    labourPerDay: comparisonFieldSchema,
  })),
})

export const quoteSchema = z.object({
  replaceExistingQuoteId: z.string().trim().min(1).max(100).optional(),
  aiDraftRunId: z.string().uuid().optional(),
  aiReviewConfirmed: z.boolean().optional(),
  paintComparisons: z.array(paintComparisonSchema).max(1).default([]),
  expectedVersion: z.number().int().positive().optional(),
  syncJobber: z.boolean().optional(),
  customerName: z.string().optional(),
  customerAddress: z.string().optional(),
  jobberQuoteId: z.string().optional(),
  jobberSnapshot: jobberQuoteSnapshotInputSchema.optional(),
  jobberSnapshotRefreshedAt: z.string().datetime({ offset: true }).optional(),
  jobberSnapshotChangeStatus: z.enum(['unknown', 'unchanged', 'changed']).optional(),
  jobberSnapshotChangeSummary: z.array(jobberSnapshotChangeSummaryItemSchema).max(8).optional(),
  jobberSaveMode: jobberSaveModeSchema.optional(),
  jobberQuoteLines: z.array(jobberQuoteLineSchema).default([]),
  deletedJobberLineItemIds: z.array(z.string().trim().min(1)).default([]),
  areaSqft: z.number({ error: 'Enter a valid area.' }).int('Area must be a whole number.').nonnegative('Area must be 0 or more.').optional(),
  workType: z.string().optional(),
  workingDays: z.number({ error: 'Enter valid total working days.' })
    .nonnegative('Total working days must be 0 or more.').max(999.99, 'Total working days must be 999.99 or less.'),
  labourPerDay: z.number({ error: 'Enter valid total labour days.' })
    .nonnegative('Total labour days must be 0 or more.').max(999.99, 'Total labour days must be 999.99 or less.'),
  materialMarket: z.number({ error: 'Enter a valid material market total.' })
    .nonnegative('Material market total must be 0 or more.').max(99999999.99, 'Material market total must be 99,999,999.99 or less.'),
  materialActual: z.number({ error: 'Enter a valid material actual total.' })
    .nonnegative('Material actual total must be 0 or more.').max(99999999.99, 'Material actual total must be 99,999,999.99 or less.'),
  selectedMin: formulaSelectionSchema.shape.selectedMin,
  selectedMax: formulaSelectionSchema.shape.selectedMax,
  areaFormulaSelections: areaFormulaSelectionsSchema.optional(),
  items: z.array(quoteItemSchema),
  options: z.array(quoteOptionSchema).default([]),
  memos: z.array(quoteMemoSchema).default([]),
}).superRefine((quote, context) => {
  const keys = new Set<string>()
  quote.items.forEach((item, index) => {
    if (item.logicalKey && keys.has(item.logicalKey)) context.addIssue({ code: 'custom', path: ['items', index, 'logicalKey'], message: 'Duplicate material logical key' })
    if (item.logicalKey) keys.add(item.logicalKey)
    if (item.timberRole && item.timberRole !== 'none' && (!item.areaId || item.areaScopeSnapshot !== 'interior' || !item.logicalKey)) {
      context.addIssue({ code: 'custom', path: ['items', index, 'timberRole'], message: 'Timber materials require an Interior area and logical key' })
    }
    if (quote.paintComparisons.length) {
      for (const field of ['marketPriceSnapshot', 'actualPriceSnapshot', 'quantity', 'workingDays', 'labourPerDay'] as const) {
        if (item[field] !== undefined && new Decimal(item[field]).decimalPlaces() > 2) context.addIssue({ code: 'custom', path: ['items', index, field], message: 'Timber comparison inputs allow at most two decimal places' })
      }
    }
  })
  quote.options.forEach((option, optionIndex) => option.items.forEach((item, index) => {
    if (item.timberRole && item.timberRole !== 'none') context.addIssue({ code: 'custom', path: ['options', optionIndex, 'items', index, 'timberRole'], message: 'Normal options cannot contain Timber comparison markers' })
  }))
  quote.paintComparisons.forEach((comparison, index) => {
    const targets = new Set<string>()
    comparison.alternatives.forEach((alternative, alternativeIndex) => {
      if (targets.has(alternative.targetLogicalKey) || !keys.has(alternative.targetLogicalKey)) context.addIssue({ code: 'custom', path: ['paintComparisons', index, 'alternatives', alternativeIndex, 'targetLogicalKey'], message: 'Comparison target must reference one unique Main material' })
      targets.add(alternative.targetLogicalKey)
    })
  })
})

export type QuoteInput = z.infer<typeof quoteSchema>
export type JobberSaveModeInput = z.infer<typeof jobberSaveModeSchema>
export type JobberQuoteLineInput = z.infer<typeof jobberQuoteLineSchema>

export function formatQuoteValidationError(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? 'Enter valid quote values.'
  const remaining = error.issues.length - 1
  return `Check the quote values: ${message}${remaining > 0 ? ` (+${remaining} more)` : ''}`
}

export const quoteLineTemplateItemSchema = z.object({
  kind: z.enum(['line_item', 'text']),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(PUBLIC_LINE_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  quantity: z.number().nonnegative().optional(),
  unitPrice: z.number().nonnegative().optional(),
  taxable: z.boolean().default(true),
  clientVisible: z.boolean().default(true),
  linkedProductOrServiceId: z.string().trim().min(1).nullable().optional(),
  position: z.number().int().nonnegative().default(0),
}).superRefine((item, context) => {
  if (item.kind !== 'line_item') return

  if (item.quantity === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['quantity'],
      message: 'Template line item quantity is required',
    })
  }

  if (item.unitPrice === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['unitPrice'],
      message: 'Template line item unit price is required',
    })
  }
})

export const quoteLineTemplateCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  items: z.array(quoteLineTemplateItemSchema).default([]),
})

export const quoteLineTemplateUpdateSchema = quoteLineTemplateCreateSchema.extend({
  id: z.string().uuid().or(z.string().min(1)),
})

export const quoteLineTemplateDeleteSchema = z.object({
  id: z.string().uuid().or(z.string().min(1)),
})

export type QuoteLineTemplateCreateInput = z.infer<typeof quoteLineTemplateCreateSchema>
export type QuoteLineTemplateUpdateInput = z.infer<typeof quoteLineTemplateUpdateSchema>
export type QuoteLineTemplateItemInput = z.infer<typeof quoteLineTemplateItemSchema>

export const pricingSettingsSchema = z.object({
  f1LabourRate: z.number().nonnegative(),
  f2LabourRate: z.number().nonnegative(),
  f3LabourRate: z.number().nonnegative(),
  f4LabourRate: z.number().nonnegative(),
  f5LabourRate: z.number().nonnegative(),
  roofLabourRate: z.number().nonnegative(),
  f2Margin: pricingMarginSchema,
  f3Margin: pricingMarginSchema,
  f4Margin: pricingMarginSchema,
  f5Margin: pricingMarginSchema,
})

export type PricingSettingsInput = z.infer<typeof pricingSettingsSchema>

export const productSearchSchema = z.object({
  query: z.string().min(1).max(100),
  limit: z.number().int().positive().max(200).default(20),
})

export const quoteProductPriceResolveSchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(500),
})

export const productCreateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  manufacturer: z.string().trim().min(1).max(120).nullable().optional(),
  type: z.string().trim().min(1).max(200).nullable().optional(),
  productLine: z.string().trim().min(1).max(200),
  base: z.string().trim().min(1).max(120).nullable().optional(),
  sheen: z.string().trim().min(1).max(120).nullable().optional(),
  unit: z.string().trim().min(1).max(40).optional(),
  volumeLitres: z.coerce.number().nonnegative().optional(),
  rrpPrice: z.coerce.number().nonnegative(),
})

export const productUpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(200).optional(),
  manufacturer: z.string().trim().min(1).max(120).nullable().optional(),
  type: z.string().trim().min(1).max(200).nullable().optional(),
  productLine: z.string().trim().min(1).max(200).nullable().optional(),
  base: z.string().trim().min(1).max(120).nullable().optional(),
  sheen: z.string().trim().min(1).max(120).nullable().optional(),
  unit: z.string().trim().min(1).max(40).optional(),
  volumeLitres: z.coerce.number().nonnegative().optional(),
  rrpPrice: z.coerce.number().nonnegative().optional(),
})

export const productDeleteSchema = z.object({
  id: z.string().uuid(),
})

export const productImportSchema = z.object({
  csvText: z.string().trim().min(1),
})

export const productServiceSearchSchema = z.object({
  query: z.string().max(100).default(''),
  limit: z.number().int().positive().max(300).default(100),
  match: z.enum(['all', 'name']).default('all'),
})

export const productServiceCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(PUBLIC_LINE_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  unitPrice: z.coerce.number().nonnegative(),
  unitCost: z.coerce.number().nonnegative().nullable().optional(),
  bookable: z.boolean().default(false),
  durationMinutes: z.coerce.number().int().nonnegative().nullable().optional(),
  quantityEnabled: z.boolean().default(false),
  minimumQuantity: z.coerce.number().nonnegative().nullable().optional(),
  maximumQuantity: z.coerce.number().nonnegative().nullable().optional(),
  taxable: z.boolean().default(true),
  active: z.boolean().default(true),
})

export const productServiceUpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(PUBLIC_LINE_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  unitPrice: z.coerce.number().nonnegative().optional(),
  unitCost: z.coerce.number().nonnegative().nullable().optional(),
  bookable: z.boolean().optional(),
  durationMinutes: z.coerce.number().int().nonnegative().nullable().optional(),
  quantityEnabled: z.boolean().optional(),
  minimumQuantity: z.coerce.number().nonnegative().nullable().optional(),
  maximumQuantity: z.coerce.number().nonnegative().nullable().optional(),
  taxable: z.boolean().optional(),
  active: z.boolean().optional(),
})

export const productServiceDeleteSchema = z.object({
  id: z.string().uuid(),
})

export const productServiceImportSchema = z.object({
  csvText: z.string().trim().min(1),
})

export const inventoryStatusSchema = z.enum(['in_stock', 'out', 'unknown'])

export const inventorySearchSchema = z.object({
  query: z.string().max(100).default(''),
  status: inventoryStatusSchema.optional(),
  category: z.string().max(120).refine((value) => value.trim().length > 0, {
    message: 'Category must not be blank',
  }).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().positive().max(50).default(50),
  fetchAll: z.boolean().default(false),
  excludeOut: z.boolean().default(false),
})

export const inventoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().max(120).nullable().optional(),
  brand: z.string().trim().max(120).nullable().optional(),
  modelSpecification: z.string().trim().max(200).nullable().optional(),
  colour: z.string().trim().max(160).nullable().optional(),
  sizeOrSerial: z.string().trim().max(120).nullable().optional(),
  quantity: z.coerce.number().nonnegative().default(1),
  purchaseDate: z.string().trim().max(20).nullable().optional(),
  usedDate: z.string().trim().max(20).nullable().optional(),
  usedLocationText: z.string().trim().max(500).nullable().optional(),
  status: inventoryStatusSchema.default('in_stock'),
  notes: z.string().trim().max(1000).nullable().optional(),
  sourceYear: z.string().trim().max(20).nullable().optional(),
  active: z.boolean().default(true),
})

export const inventoryUpdateSchema = inventoryCreateSchema.partial().extend({
  id: z.string().uuid(),
})

export const inventoryMovementSchema = z.object({
  id: z.string().uuid(),
  quantity: z.coerce.number().finite().nonnegative().optional(),
  usedDate: z.string().trim().max(20).nullable().optional(),
  usedLocationText: z.string().trim().max(500).nullable().optional(),
  status: z.enum(['in_stock', 'out', 'unknown']).optional(),
}).refine(
  ({ quantity, usedDate, usedLocationText, status }) =>
    [quantity, usedDate, usedLocationText, status].some((value) => value !== undefined),
  { message: 'No movement fields to update' }
)

export const inventoryDeleteSchema = z.object({
  id: z.string().uuid(),
})

export const inventoryImportSchema = z.object({
  csvText: z.string().trim().min(1),
  sourceYear: z.string().trim().max(20).nullable().optional(),
})

export type InventoryCreateInput = z.infer<typeof inventoryCreateSchema>
export type InventoryUpdateInput = z.infer<typeof inventoryUpdateSchema>
export type InventorySearchInput = z.infer<typeof inventorySearchSchema>

export const areaSchema = z.object({
  scope: z.enum(['interior', 'exterior', 'roof']),
  name: z.string().trim().min(1).max(80),
})

export const areaUpdateSchema = areaSchema.extend({
  id: z.string().trim().min(1),
})

export const areaDeleteSchema = z.object({
  id: z.string().trim().min(1),
})

export type AreaInput = z.infer<typeof areaSchema>

export const draftJobberContextSchema = z.object({
  jobberQuoteId: z.string().max(200).nullable(),
  workType: z.string().max(200),
  customerType: z.string().max(200),
  areaSqft: z.number().nullable(),
  existingLines: z.array(z.object({
    name: z.string().max(200),
    description: z.string().max(4000),
    quantity: z.number(),
    unitPrice: z.number(),
  })).max(60),
})

export const aiQuoteDraftRequestSchema = z.object({
  memo: z.string().trim().min(1).max(8000),
  jobberContext: draftJobberContextSchema.nullable(),
  photoAnalysisRunId: z.string().uuid().optional(),
})

export const aiPhotoFoldersRequestSchema = z.object({
  quoteNumber: z.string().trim().max(200),
  address: z.string().trim().max(200),
})

export const aiPhotoAnalysisRequestSchema = z.object({
  folderId: z.string().trim().min(1).max(200),
  memo: z.string().trim().max(8000),
  jobberContext: draftJobberContextSchema.nullable(),
})

export const aiEvalMemoRequestSchema = z.object({
  setLabel: z.string().trim().min(1).max(60),
  quoteId: z.string().uuid(),
})

export const aiEvalRunRequestSchema = z.object({
  caseId: z.string().uuid(),
  model: z.enum(['sonnet', 'opus']).default('sonnet'),
})
