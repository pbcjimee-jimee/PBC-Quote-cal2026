import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PRICING_SETTINGS } from '@/lib/calculator'

const mocks = vi.hoisted(() => {
  class MockJobberApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message)
      this.name = 'JobberApiError'
    }
  }
  class MockJobberLineSyncPartialError extends Error {
    constructor(message: string, readonly syncedLineItems: Array<{ sourcePosition: number; jobberLineItemId: string }>) {
      super(message)
      this.name = 'JobberLineSyncPartialError'
    }
  }

  return {
    createClient: vi.fn(),
    hasPendingAiReview: vi.fn(),
    enforceAiReviewGate: vi.fn(),
    linkRunAndConfirmReview: vi.fn(),
    createServiceClient: vi.fn(),
    getPricingSettings: vi.fn(),
    isDevNoAuthMode: vi.fn(),
    requireAllowedUser: vi.fn(),
    revalidatePath: vi.fn(),
    after: vi.fn(),
    runJobberSyncOperation: vi.fn(),
    getJobberSyncOperationForQuote: vi.fn(),
    requestJobberSyncOperation: vi.fn(),
    getJobberConfig: vi.fn(),
    getMissingGraphqlConfigKeys: vi.fn(),
    getUsableSharedJobberConnectionToken: vi.fn(),
    refreshSharedJobberConnectionToken: vi.fn(),
    requireSharedJobberConnectionOwnerId: vi.fn((token: { ownerUserId?: string }) => {
      if (!token.ownerUserId) throw new Error('Unable to identify Jobber connection owner')
      return token.ownerUserId
    }),
    fetchJobberQuote: vi.fn(),
    fetchJobberQuoteJobs: vi.fn(),
    syncJobberQuoteLineItems: vi.fn(),
    mapJobberQuoteToDraft: vi.fn(),
    JobberApiError: MockJobberApiError,
    JobberLineSyncPartialError: MockJobberLineSyncPartialError,
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/ai-quote/runs', () => ({
  hasPendingAiReview: mocks.hasPendingAiReview,
  enforceAiReviewGate: mocks.enforceAiReviewGate,
  linkRunAndConfirmReview: mocks.linkRunAndConfirmReview,
}))

vi.mock('@/lib/actions/settings', () => ({
  getPricingSettings: mocks.getPricingSettings,
}))

vi.mock('@/lib/actions/types', async () => {
  const actual = await vi.importActual<typeof import('@/lib/actions/types')>('@/lib/actions/types')
  return {
    ...actual,
    isDevNoAuthMode: mocks.isDevNoAuthMode,
  }
})

vi.mock('@/lib/security/require-app-user', () => ({
  requireRole: mocks.requireAllowedUser,
}))

vi.mock('next/cache', () => ({
  revalidatePath: mocks.revalidatePath,
}))

vi.mock('next/server', () => ({
  after: mocks.after,
}))

vi.mock('@/lib/jobber/sync-runner', () => ({
  runJobberSyncOperation: mocks.runJobberSyncOperation,
  getJobberSyncOperationForQuote: mocks.getJobberSyncOperationForQuote,
  requestJobberSyncOperation: mocks.requestJobberSyncOperation,
}))

vi.mock('@/lib/jobber/config', () => ({
  getJobberConfig: mocks.getJobberConfig,
  getMissingGraphqlConfigKeys: mocks.getMissingGraphqlConfigKeys,
}))

vi.mock('@/lib/jobber/tokens', () => ({
  getUsableSharedJobberConnectionToken: mocks.getUsableSharedJobberConnectionToken,
  refreshSharedJobberConnectionToken: mocks.refreshSharedJobberConnectionToken,
  requireSharedJobberConnectionOwnerId: mocks.requireSharedJobberConnectionOwnerId,
}))

vi.mock('@/lib/jobber/client', () => ({
  fetchJobberQuote: mocks.fetchJobberQuote,
  fetchJobberQuoteJobs: mocks.fetchJobberQuoteJobs,
  syncJobberQuoteLineItems: mocks.syncJobberQuoteLineItems,
  JobberApiError: mocks.JobberApiError,
  JobberLineSyncPartialError: mocks.JobberLineSyncPartialError,
}))

vi.mock('@/lib/jobber/mapper', () => ({
  mapJobberQuoteToDraft: mocks.mapJobberQuoteToDraft,
}))

import type { JobberQuoteDraft } from '@/lib/jobber/mapper'
import { createQuote, deleteQuote, duplicateQuote, findSavedQuoteForJobberQuote, getQuote, refreshJobberQuoteSnapshot, retryJobberQuoteSync, searchQuotes, updateQuote } from '@/lib/actions/quotes'

const quoteId = '00000000-0000-4000-8000-000000000101'

const previousJobberSnapshot: JobberQuoteDraft = {
  jobberQuoteId: 'jobber-quote-id',
  sourceType: 'quote',
  quoteNumber: '3535',
  createdAt: '2026-05-19T00:00:00Z',
  customerName: 'Supabase Customer',
  customerAddress: '1 Paint St',
  workType: 'Interior',
  areaSqft: null,
  customerType: 'Residential',
  sourceUrl: 'https://secure.getjobber.com/quotes/3535',
  productsAndServices: [
    {
      id: 'line-1',
      name: 'Interior repaint',
      category: 'SERVICE',
      description: 'Walls',
      quantity: 1,
      unitPrice: 100,
      totalPrice: 100,
      linkedName: null,
    },
  ],
  jobExpenses: [],
  jobExpensesError: null,
  financialSummary: {
    quoteTotal: 100,
    expensesTotal: 0,
    profit: 100,
    profitMarginPercent: 100,
  },
}

const changedJobberSnapshot: JobberQuoteDraft = {
  ...previousJobberSnapshot,
  productsAndServices: [
    {
      ...previousJobberSnapshot.productsAndServices[0],
      unitPrice: 180,
      totalPrice: 180,
    },
  ],
  financialSummary: {
    ...previousJobberSnapshot.financialSummary,
    quoteTotal: 180,
    profit: 180,
  },
}

const quoteRow = {
  id: quoteId,
  version: 1,
  customer_name: 'Supabase Customer',
  customer_address: '1 Paint St',
  jobber_quote_id: null,
  jobber_snapshot: null,
  jobber_save_mode: 'priced_line_items',
  jobber_sync_status: 'not_synced',
  jobber_last_synced_at: null,
  jobber_sync_error: null,
  area_sqft: null,
  work_type: null,
  working_days: '1.00',
  labour_per_day: '1.00',
  formula1_total: '510.00',
  formula2_total: '608.00',
  formula3_total: '611.00',
  formula4_total: '485.00',
  formula5_total: '507.00',
  selected_min: 1,
  selected_max: 1,
  interior_selected_min: 1,
  interior_selected_max: 1,
  exterior_selected_min: 1,
  exterior_selected_max: 1,
  roof_selected_min: 1,
  roof_selected_max: 1,
  subtotal: '510.00',
  final_total: '561.00',
  pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
  created_by: 'user-1',
  created_at: '2026-05-15T00:00:00.000Z',
  updated_by: 'user-1',
  updated_at: '2026-05-15T00:00:00.000Z',
  quote_items: [
    {
      id: '00000000-0000-4000-8000-000000000201',
      quote_id: quoteId,
      product_id: null,
      product_name_snapshot: 'Brush',
      market_price_snapshot: '10.00',
      actual_price_snapshot: '10.00',
      quantity: '1.00',
      working_days: null,
      labour_per_day: null,
      area_id: null,
      area_name_snapshot: null,
      area_scope_snapshot: null,
      is_custom: true,
      position: 0,
    },
  ],
  jobber_quote_lines: [
    {
      id: '00000000-0000-4000-8000-000000000301',
      quote_id: quoteId,
      kind: 'line_item',
      name: 'Public painting service',
      description: 'Visible Jobber line',
      quantity: '2.00',
      unit_price: '1250.00',
      total_price: '2500.00',
      taxable: true,
      client_visible: true,
      jobber_line_item_id: null,
      linked_product_or_service_id: 'jobber-product-1',
      position: 0,
      created_at: '2026-05-15T00:00:00.000Z',
      updated_at: '2026-05-15T00:00:00.000Z',
    },
  ],
  quote_options: [],
  quote_memos: [],
  quote_price_revisions: [
    {
      id: '00000000-0000-4000-8000-000000000601',
      quote_id: quoteId,
      revision_number: 1,
      event_type: 'created',
      previous_subtotal: null,
      previous_final_total: null,
      new_subtotal: '510.00',
      new_final_total: '561.00',
      previous_jobber_lines_total: null,
      new_jobber_lines_total: '2500.00',
      changed_by: 'user-1',
      changed_at: '2026-05-15T00:00:00.000Z',
    },
  ],
}

const quoteInput = {
  expectedVersion: 1,
  customerName: 'Supabase Customer',
  customerAddress: '1 Paint St',
  workingDays: 1,
  labourPerDay: 1,
  materialMarket: 10,
  materialActual: 10,
  selectedMin: 1,
  selectedMax: 1,
  areaFormulaSelections: {
    interior: { selectedMin: 1, selectedMax: 1 },
    exterior: { selectedMin: 1, selectedMax: 1 },
    roof: { selectedMin: 2, selectedMax: 5 },
  },
  items: [
    {
      productNameSnapshot: 'Brush',
      marketPriceSnapshot: 10,
      actualPriceSnapshot: 10,
      quantity: 1,
      isCustom: true,
      position: 0,
    },
  ],
}

const quoteInputWithJobberLines = {
  ...quoteInput,
  jobberSaveMode: 'priced_line_items',
  jobberQuoteLines: [
    {
      kind: 'line_item',
      name: 'Public painting service',
      description: 'Visible Jobber line',
      quantity: 2,
      unitPrice: 1250,
      taxable: true,
      clientVisible: true,
      linkedProductOrServiceId: 'jobber-product-1',
      position: 0,
    },
    {
      kind: 'text',
      name: 'Scope notes',
      description: 'No internal materials in Jobber',
      taxable: false,
      clientVisible: true,
      position: 1,
    },
  ],
}

function createAuthUser(user: unknown = { id: 'user-1' }) {
  return {
    getUser: vi.fn(async () => ({ data: { user }, error: null })),
  }
}

function createSelectSingleBuilder(response: unknown) {
  const builder = {
    select: vi.fn((columns?: string) => {
      void columns
      return builder
    }),
    eq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    single: vi.fn(async () => response),
    maybeSingle: vi.fn(async () => response),
  }
  return builder
}

function createThenableBuilder(response: unknown) {
  const builder = {
    select: vi.fn(() => builder),
    update: vi.fn(() => builder),
    delete: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    in: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    or: vi.fn(() => builder),
    ilike: vi.fn(() => builder),
    then: (resolve: (value: unknown) => unknown) => resolve(response),
  }
  return builder
}


function persistenceFixture(row: unknown = quoteRow) {
  const quote = createSelectSingleBuilder({ data: row, error: null })
  const revisions = createThenableBuilder({ data: [{ revision_number: 1 }], error: null })
  const from = vi.fn((table: string) => {
    if (table === 'quotes') return quote
    if (table === 'quote_items') return createThenableBuilder({ data: [], error: null }) as never
    if (table === 'quote_price_revisions') return revisions
    throw new Error('Unexpected direct database access: ' + table)
  })
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<{ data: unknown; error: { message: string; code?: string } | null }> => {
    void args
    return {
      data: name === 'find_quote_by_jobber_identity'
        ? []
        : name === 'create_quote_with_jobber_sync'
          ? quoteId
          : name === 'get_jobber_sync_operation'
            ? { id: '00000000-0000-4000-8000-000000000701', status: 'queued' }
            : [{ id: quoteId, version: 2 }],
      error: null,
    }
  })
  mocks.createClient.mockResolvedValue({ from, rpc })
  return { quote, from, rpc }
}

function rpcPayload(rpc: ReturnType<typeof persistenceFixture>['rpc'], name = 'update_quote_with_jobber_sync'): Record<string, unknown> {
  return rpc.mock.calls.find(([called]) => called === name)?.[1].payload as Record<string, unknown>
}

describe('quote actions against Supabase', () => {
  describe.each(['create', 'update'] as const)('%s input and calculated limits', mode => {
    const save = (input: Record<string, unknown>) => mode === 'create' ? createQuote(input) : updateQuote({ ...input, id: quoteId })
    const tooLarge = { ok: false, code: 'VALIDATION', error: 'One of the calculated totals is too large to save. Check working days, labour and prices.' }
    const material = quoteInput.items[0]
    const option = { title: 'Extra', selectedMin: 1, selectedMax: 1, items: [material] }

    it('round trips a manual unit price and exact description across a save and reload with new line IDs', async () => {
      const { rpc } = persistenceFixture()
      const description = '  Keep this\n\n  exactly.  '
      const jobberQuoteLines = [
        { kind: 'line_item', name: 'Total', quantity: 1, unitPrice: 400, position: 1 },
        { kind: 'line_item', name: 'Extra', quantity: 1, unitPrice: 0, manualUnitPrice: true, description, position: 0 },
      ]
      expect(await save({ ...quoteInput, jobberQuoteLines })).toMatchObject({ ok: true })
      const saved = rpcPayload(rpc, mode + '_quote_with_jobber_sync')
      const rows = saved.jobber_lines as Record<string, unknown>[]
      expect(rows[1].description).toBe(description)
      persistenceFixture({ ...quoteRow, ...(saved.quote as object), jobber_quote_lines: rows.map((row, i) => ({ ...row, id: 'new-' + i })) })
      const restored = await getQuote(quoteId)
      if (!restored.ok || !restored.data) throw new Error('Load failed')
      expect(restored.data.jobberQuoteLines[0]).toMatchObject({ name: 'Extra', manualUnitPrice: true, description, unitPrice: '0.00' })
      expect(restored.data.jobberQuoteLines[1].manualUnitPrice).not.toBe(true)
      expect(restored.data.pricingSettingsSnapshot).toEqual(DEFAULT_PRICING_SETTINGS)
    })

    it('saves legacy quote labour as the original daily crew for the next read', async () => {
      const { rpc } = persistenceFixture()
      expect(await save({ ...quoteInput, workingDays: 2, labourPerDay: 3, materialMarket: 0, materialActual: 0, items: [] })).toMatchObject({ ok: true })
      expect(rpcPayload(rpc, mode + '_quote_with_jobber_sync').quote).toMatchObject({
        working_days: '2.00', labour_per_day: '3.00', subtotal: '3000.00', final_total: '3300.00',
      })
    })

    it('rounds the verified unassigned material sum before GST', async () => {
      const { rpc } = persistenceFixture()
      const items = [{ ...material, quantity: 0.5, marketPriceSnapshot: 10.09, workingDays: 0 }]
      expect(await save({ ...quoteInput, items })).toMatchObject({ ok: true })
      expect(rpcPayload(rpc, mode + '_quote_with_jobber_sync').quote).toMatchObject({ subtotal: '5.05', final_total: '5.56' })
    })

    it.each([false, true])('saves the correct main totals with a free assigned row present: %s', async assigned => {
      const { rpc } = persistenceFixture()
      const items = [{ ...material, marketPriceSnapshot: 100, workingDays: 1, labourPerDay: 1 },
        ...(assigned ? [{ ...material, areaScopeSnapshot: 'interior', marketPriceSnapshot: 0, workingDays: 0, labourPerDay: 1, position: 1 }] : [])]
      expect(await save({ ...quoteInput, items, materialMarket: 100 })).toMatchObject({ ok: true })
      expect(rpcPayload(rpc, mode + '_quote_with_jobber_sync').quote).toMatchObject({
        subtotal: assigned ? '0.00' : '600.00', final_total: assigned ? '0.00' : '660.00',
      })
    })

    it.each([
      [{ workingDays: -1 }, 'Check the quote values: Total working days must be 0 or more.'],
      [{ workingDays: -1, labourPerDay: -1 }, 'Check the quote values: Total working days must be 0 or more. (+1 more)'],
      [{ items: [{ ...material, quantity: 0 }] }, 'Check the quote values: Quantity must be greater than 0.'],
    ])('returns summarized validation errors without database access', async (invalid, error) => {
      expect(await save({ ...quoteInput, ...invalid })).toEqual({ ok: false, code: 'VALIDATION', error })
      expect(mocks.createClient).not.toHaveBeenCalled()
    })

    it.each([
      ['summed working days', { items: [1, 2].map(() => ({ ...material, workingDays: 500, labourPerDay: 0 })) }],
      ['summed labour days', { items: [{ ...material, workingDays: 500, labourPerDay: 2 }] }],
      ['quote-level labour product', { workingDays: 500, labourPerDay: 2 }],
      ['material market total', { items: [{ ...material, marketPriceSnapshot: 60000000, actualPriceSnapshot: 0, quantity: 2 }] }],
      ['material actual total', { items: [{ ...material, actualPriceSnapshot: 60000000, quantity: 2 }] }],
      ['unselected formula total', { items: [{ ...material, actualPriceSnapshot: 80000000 }] }],
      ['GST final total', { workingDays: 0, items: [{ ...material, marketPriceSnapshot: 91000000, actualPriceSnapshot: 0 }] }],
      ['option working days', { options: [{ ...option, items: [1, 2].map(() => ({ ...material, workingDays: 500, labourPerDay: 0 })) }] }],
      ['option labour days', { options: [{ ...option, items: [{ ...material, workingDays: 500, labourPerDay: 2 }] }] }],
      ['option material market total', { options: [{ ...option, items: [{ ...material, marketPriceSnapshot: 60000000, actualPriceSnapshot: 0, quantity: 2 }] }] }],
      ['option material actual total', { options: [{ ...option, items: [{ ...material, actualPriceSnapshot: 60000000, quantity: 2 }] }] }],
      ['option unselected formula total', { options: [{ ...option, items: [{ ...material, actualPriceSnapshot: 80000000 }] }] }],
      ['option GST final total', { options: [{ ...option, items: [{ ...material, marketPriceSnapshot: 91000000, actualPriceSnapshot: 0 }] }] }],
      ['combined option subtotals', { options: [1, 2].map(() => ({ ...option, items: [{ ...material, marketPriceSnapshot: 60000000, actualPriceSnapshot: 0 }] })) }],
      ['combined option final totals', { options: [1, 2].map(() => ({ ...option, items: [{ ...material, marketPriceSnapshot: 46000000, actualPriceSnapshot: 0 }] })) }],
    ])('refuses over-limit %s before the save RPC', async (_label, invalid) => {
      const { rpc } = persistenceFixture()
      expect(await save({ ...quoteInput, ...invalid })).toEqual(tooLarge)
      expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(false)
      expect(mocks.after).not.toHaveBeenCalled()
      expect(mocks.linkRunAndConfirmReview).not.toHaveBeenCalled()
    })

    it.each(['main', 'option'])('refuses a roof %s subtotal above the column limit', async section => {
      const settings = { ...DEFAULT_PRICING_SETTINGS, roofLabourRate: 60000000 }
      mocks.getPricingSettings.mockResolvedValue({ ok: true, data: settings })
      const { rpc } = persistenceFixture({ ...quoteRow, pricing_settings_snapshot: settings })
      const items = [{ ...material, areaId: 'roof', areaScopeSnapshot: 'roof', workingDays: 2, labourPerDay: 1 }]
      const input = section === 'main'
        ? { ...quoteInput, items, areaFormulaSelections: { ...quoteInput.areaFormulaSelections, roof: { selectedMin: 1, selectedMax: 1 } } }
        : { ...quoteInput, options: [{ ...option, items }] }
      expect(await save(input)).toEqual(tooLarge)
      expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(false)
    })

    it.each([
      ['working and labour days', { workingDays: 999.99, labourPerDay: 1 }],
      ['option working and labour days', { options: [{ ...option, items: [{ ...material, workingDays: 999.99, labourPerDay: 1 }] }] }],
      ['final total', { workingDays: 0, items: [{ ...material, marketPriceSnapshot: 90909090.9, actualPriceSnapshot: 0 }] }],
      ['option final total', { options: [{ ...option, items: [{ ...material, marketPriceSnapshot: 90909090.9, actualPriceSnapshot: 0 }] }] }],
    ])('accepts %s exactly at the column limit', async (_label, valid) => {
      const { rpc } = persistenceFixture()
      expect((await save({ ...quoteInput, ...valid })).ok).toBe(true)
      expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(true)
    })

    it('accepts an unselected formula exactly at the monetary limit', async () => {
      const settings = { ...DEFAULT_PRICING_SETTINGS, f5LabourRate: 99999989.99, f5Margin: 0 }
      mocks.getPricingSettings.mockResolvedValue({ ok: true, data: settings })
      const { rpc } = persistenceFixture({ ...quoteRow, pricing_settings_snapshot: settings })
      expect((await save(quoteInput)).ok).toBe(true)
      expect(rpcPayload(rpc, `${mode}_quote_with_jobber_sync`)).toMatchObject({ quote: { formula5_total: '99999999.99' } })
    })

    it.each([
      ['22003', 'numeric field overflow', tooLarge],
      ['P0001', 'QUOTE_VERSION_CONFLICT', { ok: false, error: 'Quote was changed by someone else. Refresh and try again.' }],
      ['XX000', 'private database details', { ok: false, error: 'Unable to change this quote. Refresh and try again.' }],
    ])('maps RPC error %s without changing other error handling', async (code, message, expected) => {
      const { rpc } = persistenceFixture()
      rpc.mockResolvedValue({ data: null, error: { code, message } })
      expect(await save(quoteInput)).toEqual(expected)
      expect(rpc).toHaveBeenCalledWith(`${mode}_quote_with_jobber_sync`, expect.anything())
      expect(mocks.after).not.toHaveBeenCalled()
    })
  })

  const jobSourceMessage = 'Loaded from a Jobber Job. Jobber sync is available only for quotes loaded as a Quote.'
  it.each(['create', 'update'] as const)('%s: refuses sync for a Job payload before persisting or scheduling', async mode => {
    const { rpc } = persistenceFixture()
    const input = { ...quoteInput, id: quoteId, syncJobber: true, jobberSnapshot: { ...previousJobberSnapshot, sourceType: 'job' } }
    expect(await (mode === 'create' ? createQuote(input) : updateQuote(input))).toEqual({ ok: false, code: 'VALIDATION', error: jobSourceMessage })
    expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(false)
    expect(mocks.after).not.toHaveBeenCalled()
  })

  it('refuses update sync using the saved source when the payload omits its snapshot', async () => {
    const { quote, rpc } = persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    expect(await updateQuote({ ...quoteInput, id: quoteId, syncJobber: true })).toEqual({ ok: false, code: 'VALIDATION', error: jobSourceMessage })
    expect(quote.select).toHaveBeenCalledWith(expect.stringContaining('jobber_source_type:jobber_snapshot->>sourceType'))
    expect(rpc.mock.calls.some(([name]) => name === 'update_quote_with_jobber_sync')).toBe(false)
    expect(mocks.after).not.toHaveBeenCalled()
  })

  it.each([undefined, quoteId])('create refuses an existing saved Job without a payload snapshot (replacement %s)', async replaceExistingQuoteId => {
    const { quote, rpc } = persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId, version: 8, deleted_at: null }], error: null })
    expect(await createQuote({ ...quoteInput, jobberQuoteId: 'job-id', syncJobber: true, replaceExistingQuoteId })).toEqual({ ok: false, code: 'VALIDATION', error: jobSourceMessage })
    expect(quote.select).toHaveBeenCalledWith('jobber_source_type:jobber_snapshot->>sourceType')
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(mocks.after).not.toHaveBeenCalled()
  })

  it('stops a replacement sync if the saved source lookup fails', async () => {
    const { quote, rpc } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId, version: 8, deleted_at: null }], error: null })
    quote.single.mockResolvedValueOnce({ data: null, error: { message: 'private detail' } })
    expect(await createQuote({ ...quoteInput, jobberQuoteId: 'job-id', syncJobber: true, replaceExistingQuoteId: quoteId })).toEqual({ ok: false, error: 'Unable to load the saved quote. Please refresh and try again.' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('uses the supplied Quote snapshot instead of the saved Job snapshot when syncing', async () => {
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    expect((await updateQuote({ ...quoteInput, id: quoteId, syncJobber: true, jobberSnapshot: previousJobberSnapshot })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ sync_requested: true })
  })

  it.each(['create', 'update'] as const)('%s: allows local saving of a Job snapshot', async mode => {
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    const input = { ...quoteInput, id: quoteId, syncJobber: false, jobberSnapshot: { ...previousJobberSnapshot, sourceType: 'job' } }
    expect((await (mode === 'create' ? createQuote(input) : updateQuote(input))).ok).toBe(true)
    expect(rpcPayload(rpc, `${mode}_quote_with_jobber_sync`)).toMatchObject({ sync_requested: false, quote: { jobber_snapshot: { sourceType: 'job' } } })
  })

  it('allows a local update without a snapshot for a saved Job', async () => {
    persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    expect((await updateQuote({ ...quoteInput, id: quoteId, syncJobber: false })).ok).toBe(true)
  })

  it('refuses retry for a saved Job before requesting or running a sync operation', async () => {
    const { quote } = persistenceFixture({ ...quoteRow, jobber_source_type: 'job' })
    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: false, code: 'VALIDATION', error: jobSourceMessage })
    expect(quote.select).toHaveBeenCalledWith('id, version, jobber_source_type:jobber_snapshot->>sourceType')
    expect(mocks.requestJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
  })

  const aiDraftRunId = '00000000-0000-4000-8000-000000000801'
  it.each(['create', 'update'] as const)('%s: runs the AI gate before the save RPC and blocks unconfirmed sync', async mode => {
    const { rpc } = persistenceFixture()
    mocks.enforceAiReviewGate.mockResolvedValueOnce({ ok: false, code: 'VALIDATION', error: 'Confirm the AI draft review before syncing to Jobber.' })
    const result = mode === 'create'
      ? await createQuote({ ...quoteInput, aiDraftRunId, syncJobber: true })
      : await updateQuote({ ...quoteInput, id: quoteId, aiDraftRunId, syncJobber: true })
    expect(result).toEqual({ ok: false, code: 'VALIDATION', error: 'Confirm the AI draft review before syncing to Jobber.' })
    expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(false)
    expect(mocks.linkRunAndConfirmReview).not.toHaveBeenCalled()
    expect(mocks.enforceAiReviewGate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'user-1', quoteId: mode === 'create' ? null : quoteId, aiDraftRunId, syncJobber: true, aiOwner: false }))
  })
  it.each(['create', 'update'] as const)('%s: derives AI ownership from the authenticated account, with profile fallback', async mode => {
    for (const [email, profileEmail, aiOwner] of [
      ['JIMEE@PAINTBUDDYCO.COM.AU', 'other@example.test', true],
      ['other@example.test', 'jimee@paintbuddyco.com.au', false],
      [undefined, 'jimee@paintbuddyco.com.au', true],
    ] as const) {
      persistenceFixture()
      mocks.requireAllowedUser.mockResolvedValueOnce({ ok: true, user: { id: 'user-1', email }, profile: { email: profileEmail } })
      const input = { ...quoteInput, aiReviewConfirmed: true }
      expect((mode === 'create' ? await createQuote(input) : await updateQuote({ ...input, id: quoteId })).ok).toBe(true)
      expect(mocks.enforceAiReviewGate).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ aiOwner }))
      expect(mocks.linkRunAndConfirmReview).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ aiOwner }))
    }
  })
  it.each(['create', 'update'] as const)('%s: rejects non-owner sync through the real gate even with forged review confirmation', async mode => {
    const { enforceAiReviewGate } = await vi.importActual<typeof import('@/lib/ai-quote/runs')>('@/lib/ai-quote/runs')
    mocks.enforceAiReviewGate.mockImplementationOnce(enforceAiReviewGate)
    const { rpc } = persistenceFixture()
    rpc.mockImplementation(async name => ({ data: name === 'quote_has_pending_ai_review' ? true : [], error: null }))
    const input = { ...quoteInput, syncJobber: true, aiReviewConfirmed: true }
    const result = mode === 'create'
      ? await createQuote({ ...input, aiDraftRunId })
      : await updateQuote({ ...input, id: quoteId })
    expect(result).toEqual({ ok: false, code: 'VALIDATION', error: 'This quote has an AI draft waiting for the owner to review. Save is available; Jobber sync stays locked until it is reviewed.' })
    expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(false)
    expect(mocks.linkRunAndConfirmReview).not.toHaveBeenCalled()
    expect(mocks.after).not.toHaveBeenCalled()
  })
  it('checks saved-quote review even if the request omits the AI run ID', async () => {
    persistenceFixture()
    mocks.enforceAiReviewGate.mockResolvedValueOnce({ ok: false, code: 'VALIDATION', error: 'Confirm the AI draft review before syncing to Jobber.' })
    expect(await updateQuote({ ...quoteInput, id: quoteId, syncJobber: true })).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(mocks.enforceAiReviewGate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ quoteId, aiDraftRunId: undefined, syncJobber: true }))
  })
  it.each(['create', 'update'] as const)('%s: links an AI run only after a successful local save without confirming it', async mode => {
    const { rpc } = persistenceFixture()
    mocks.linkRunAndConfirmReview.mockImplementationOnce(async () => {
      expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(true)
    })
    const input = { ...quoteInput, aiDraftRunId }
    expect((mode === 'create' ? await createQuote(input) : await updateQuote({ ...input, id: quoteId })).ok).toBe(true)
    expect(mocks.linkRunAndConfirmReview).toHaveBeenCalledWith(expect.anything(), { quoteId, aiDraftRunId, confirm: false, userId: 'user-1', aiOwner: false })
  })
  it.each(['create', 'update'] as const)('%s: preserves a successful save and returns a safe warning when AI bookkeeping fails', async mode => {
    const { rpc } = persistenceFixture()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.linkRunAndConfirmReview.mockRejectedValueOnce(new Error('private database detail'))
    try {
      const input = { ...quoteInput, aiDraftRunId, syncJobber: true, aiReviewConfirmed: true }
      const result = mode === 'create' ? await createQuote(input) : await updateQuote({ ...input, id: quoteId })
      expect(result).toMatchObject({ ok: true, data: { id: quoteId, savedVersion: mode === 'create' ? 1 : quoteInput.expectedVersion + 1, warning: expect.stringContaining('AI review') } })
      expect(JSON.stringify(result)).not.toContain('private database detail')
      expect(mocks.linkRunAndConfirmReview).toHaveBeenCalledWith(expect.anything(), { quoteId, aiDraftRunId, confirm: true, userId: 'user-1', aiOwner: false })
      expect(rpc.mock.calls.some(([name]) => name === `${mode}_quote_with_jobber_sync`)).toBe(true)
      expect(log).toHaveBeenCalled()
      expect(mocks.after).toHaveBeenCalled()
    } finally { log.mockRestore() }
  })
  const logicalKey = '00000000-0000-4000-8000-000000000211'
  const comparisonKey = '00000000-0000-4000-8000-000000000411'
  const aquaProductId = '00000000-0000-4000-8000-000000000911'
  const comparisonInput = { ...quoteInput, workingDays: 0, labourPerDay: 0,
    items: [{ ...quoteInput.items[0], logicalKey, timberRole: 'finish', areaId: 'area-1', areaScopeSnapshot: 'interior', workingDays: 0, labourPerDay: 0 }],
    paintComparisons: [{ version: 1, key: comparisonKey, alternatives: [{ targetLogicalKey: logicalKey,
      previousRole: 'finish', acknowledgedSourceProductId: null,
      product: { productId: aquaProductId, name: 'Aqua', marketPrice: '30.00', actualPrice: '999.00' },
      quantity: { mode: 'inherit', value: '1' }, workingDays: { mode: 'inherit', value: '0' }, labourPerDay: { mode: 'inherit', value: '0' },
    }] }],
    jobberQuoteLines: [{ kind: 'line_item', name: 'Aqua choice', quantity: 9, unitPrice: 999,
      paintComparisonKey: comparisonKey }],
  }
  it('recalculates generated prices from full scenarios and trusted catalog Aqua snapshots', async () => {
    const { rpc, from } = persistenceFixture()
    const productQuery = createThenableBuilder({ data: [{ id: aquaProductId, name: 'Aqua', rrp_price: '30.00' }], error: null })
    from.mockImplementation((table) => { if (table === 'products') return productQuery as never; if (table === 'quote_items') return createThenableBuilder({ data: [], error: null }) as never; throw new Error(table) })
    const result = await createQuote(comparisonInput)
    expect(result.ok).toBe(true)
    expect(rpcPayload(rpc, 'create_quote_with_jobber_sync')).toMatchObject({
      quote: { paint_comparisons: [{ alternatives: [{ product: { actualPrice: '30.00' } }],
        result: { superSubtotal: '10.00', aquaSubtotal: '30.00', differenceSubtotal: '20.00' } }] },
      jobber_lines: [{ quantity: '1.00', unit_price: '20.00', total_price: '20.00', optional: true,
        recommended: false, selected: false, optional_write_policy: 'set_true' }],
    })
  })
  it('allows incomplete comparison saves only when no generated public price is applied', async () => {
    const { rpc } = persistenceFixture()
    const input = { ...comparisonInput, paintComparisons: [{ ...comparisonInput.paintComparisons[0],
      alternatives: [{ ...comparisonInput.paintComparisons[0].alternatives[0], product: undefined }] }] }
    expect((await createQuote({ ...input, jobberQuoteLines: [] })).ok).toBe(true)
    rpc.mockClear()
    expect((await createQuote(input)).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('pins existing Aqua actual snapshots by comparison, logical target and product identity', async () => {
    const storedComparison = { ...comparisonInput.paintComparisons[0], alternatives: [{ ...comparisonInput.paintComparisons[0].alternatives[0],
      product: { ...comparisonInput.paintComparisons[0].alternatives[0].product, actualPrice: '8.00' } }] }
    const { rpc, quote } = persistenceFixture({ ...quoteRow, paint_comparisons: [storedComparison],
      quote_items: [{ ...quoteRow.quote_items[0], logical_key: logicalKey }] })
    const productQuery = createThenableBuilder({ data: [{ id: aquaProductId, name: 'Aqua', rrp_price: '50.00' }], error: null })
    const revisions = createThenableBuilder({ data: [], error: null })
    mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : table === 'quote_price_revisions' ? revisions : quote, rpc })
    const result = await updateQuote({ ...comparisonInput, id: quoteId })
    expect(result.ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ quote: { paint_comparisons: [{ alternatives: [{ product: { actualPrice: '8.00' } }] }] } })
  })
  it('refuses client Aqua snapshots when no trusted saved or current product is available', async () => {
    const { rpc } = persistenceFixture()
    const productQuery = createThenableBuilder({ data: [], error: null })
    mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : createThenableBuilder({ data: [], error: null }), rpc })
    expect((await createQuote(comparisonInput)).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('records a public baseline price revision without charging unselected signed Optionals', async () => {
    const { rpc } = persistenceFixture()
    const result = await updateQuote({ ...quoteInput, id: quoteId,
      jobberQuoteLines: [{ kind: 'line_item', name: 'Updated public', quantity: 1, unitPrice: 2600 },
        { kind: 'line_item', name: 'Optional discount', quantity: 1, unitPrice: -150, optional: true, selected: false }],
    })
    expect(result.ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ price_revision: { previous_jobber_lines_total: '2500.00', new_jobber_lines_total: '2600.00' } })
  })
  it('rejects a logical key owned by another quote independently of snapshot source identity', async () => {
    const { rpc } = persistenceFixture()
    mocks.createClient.mockResolvedValue({ from: () => createThenableBuilder({ data: [{ logical_key: logicalKey, quote_id: 'another-quote' }], error: null }), rpc })
    const result = await createQuote({ ...quoteInput, items: [{ ...quoteInput.items[0], logicalKey }] })
    expect(result.ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('saves review-needed comparisons without Optional but rejects stale applied prices', async () => {
    const { rpc } = persistenceFixture()
    const productQuery = createThenableBuilder({ data: [{ id: aquaProductId, name: 'Aqua', rrp_price: '30.00' }], error: null })
    mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : createThenableBuilder({ data: [], error: null }), rpc })
    const input = { ...comparisonInput, paintComparisons: [{ ...comparisonInput.paintComparisons[0],
      alternatives: [{ ...comparisonInput.paintComparisons[0].alternatives[0], acknowledgedSourceProductId: 'old-source-product' }] }] }
    expect((await createQuote({ ...input, jobberQuoteLines: [] })).ok).toBe(true)
    rpc.mockClear()
    expect((await createQuote(input)).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('returns a clear restoration error for unsupported stored JSONB versions', async () => {
    persistenceFixture({ ...quoteRow, paint_comparisons: [{ version: 2, key: comparisonKey, alternatives: [] }] })
    expect(await getQuote(quoteId)).toMatchObject({ ok: false, error: expect.stringContaining('Unsupported saved Timber comparison') })
  })
  it.each([
    { role: 'finish', mode: 'inherit', value: '' },
    { role: 'none', mode: 'override', value: '0.333' },
    { role: 'shared', mode: 'override', value: '' },
  ])('persists and restores dormant remembered Aqua input $role/$mode/$value', async ({ role, mode, value }) => {
    const comparison = { ...comparisonInput.paintComparisons[0], alternatives: [{ ...comparisonInput.paintComparisons[0].alternatives[0], quantity: { mode, value } }] }
    const { rpc, quote } = persistenceFixture()
    const productQuery = createThenableBuilder({ data: [{ id: aquaProductId, name: 'Aqua', rrp_price: '30.00' }], error: null })
    mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : table === 'quotes' ? quote : createThenableBuilder({ data: [], error: null }), rpc })
    const result = await createQuote({ ...comparisonInput, items: [{ ...comparisonInput.items[0], timberRole: role }], paintComparisons: [comparison], jobberQuoteLines: role === 'finish' ? comparisonInput.jobberQuoteLines : [] })
    expect(result.ok).toBe(true)
    expect(rpcPayload(rpc, 'create_quote_with_jobber_sync')).toMatchObject({ quote: { paint_comparisons: [{ alternatives: [{ quantity: { mode, value } }] }] } })
    const stored = rpcPayload(rpc, 'create_quote_with_jobber_sync').quote as { paint_comparisons: unknown }
    persistenceFixture({ ...quoteRow, paint_comparisons: stored.paint_comparisons })
    const restored = await getQuote(quoteId)
    expect(restored.ok).toBe(true)
    if (restored.ok) expect(restored.data?.paintComparisons?.[0].alternatives[0].quantity).toEqual({ mode, value })
    if (mode === 'override') {
      const reactivated = persistenceFixture({ ...quoteRow, paint_comparisons: stored.paint_comparisons,
        quote_items: [{ ...quoteRow.quote_items[0], logical_key: logicalKey }] })
      mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : reactivated.quote, rpc: reactivated.rpc })
      const invalid = await updateQuote({ ...comparisonInput, id: quoteId, paintComparisons: [comparison], jobberQuoteLines: [] })
      expect(invalid.ok).toBe(false)
      expect(reactivated.rpc).not.toHaveBeenCalled()
    } else {
      expect(rpcPayload(rpc, 'create_quote_with_jobber_sync')).toMatchObject({ jobber_lines: [{ unit_price: '20.00' }] })
    }
  })
  it('rejects malformed Aqua overrides once the finish role makes them effective', async () => {
    const { rpc } = persistenceFixture()
    const productQuery = createThenableBuilder({ data: [{ id: aquaProductId, name: 'Aqua', rrp_price: '30.00' }], error: null })
    mocks.createClient.mockResolvedValue({ from: (table: string) => table === 'products' ? productQuery : createThenableBuilder({ data: [], error: null }), rpc })
    const comparison = { ...comparisonInput.paintComparisons[0], alternatives: [{ ...comparisonInput.paintComparisons[0].alternatives[0], quantity: { mode: 'override', value: '0.333' } }] }
    expect((await createQuote({ ...comparisonInput, paintComparisons: [comparison], jobberQuoteLines: [] })).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('keeps manual prices distinct when a caller omits line positions', async () => {
    const { rpc } = persistenceFixture()
    const jobberQuoteLines = [
      { kind: 'line_item', name: 'Trim', quantity: 1, unitPrice: 200, manualUnitPrice: true },
      { kind: 'line_item', name: 'Total', quantity: 1, unitPrice: 1500 },
    ]
    expect((await createQuote({ ...quoteInput, jobberQuoteLines })).ok).toBe(true)
    const saved = rpcPayload(rpc, 'create_quote_with_jobber_sync')
    persistenceFixture({ ...quoteRow, ...(saved.quote as object), jobber_quote_lines: saved.jobber_lines })
    const restored = await getQuote(quoteId)
    if (!restored.ok || !restored.data) throw new Error('Load failed')
    expect(restored.data.jobberQuoteLines.map(line => !!line.manualUnitPrice)).toEqual([true, false])
  })

  it('rounds each public line before summing the RPC revision amount', async () => {
    const { rpc } = persistenceFixture()
    const jobberQuoteLines = ['Paint', 'Trim'].map(name => ({ name, kind: 'line_item', quantity: 0.5, unitPrice: 1.01 }))
    expect((await createQuote({ ...quoteInput, jobberQuoteLines })).ok).toBe(true)
    expect(rpcPayload(rpc, 'create_quote_with_jobber_sync')).toMatchObject({
      jobber_lines: [{ total_price: '0.51' }, { total_price: '0.51' }],
      price_revision: { new_jobber_lines_total: '1.02' },
    })
  })

  it('persists signed optional policy and logical keys through the atomic save boundary', async () => {
    const { rpc } = persistenceFixture()
    const result = await createQuote({ ...quoteInput,
      items: [{ ...quoteInput.items[0], logicalKey: '00000000-0000-4000-8000-000000000201', timberRole: 'none' }],
      jobberQuoteLines: [{ kind: 'line_item', name: 'Discount', quantity: 1, unitPrice: -150,
        optional: true, recommended: false, selected: false, optionalWritePolicy: 'set_true', recommendedWritePolicy: 'set_false' }],
    })
    expect(result.ok).toBe(true)
    expect(rpcPayload(rpc, 'create_quote_with_jobber_sync')).toMatchObject({
      quote: { paint_comparisons: [] }, items: [{ logical_key: '00000000-0000-4000-8000-000000000201', timber_role: 'none' }],
      jobber_lines: [{ unit_price: '-150.00', optional: true, optional_write_policy: 'set_true' }],
      price_revision: { new_jobber_lines_total: '0.00' },
    })
  })
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.hasPendingAiReview.mockReset().mockResolvedValue(false)
    mocks.enforceAiReviewGate.mockReset().mockResolvedValue({ ok: true, data: null })
    mocks.linkRunAndConfirmReview.mockReset().mockResolvedValue(undefined)
    mocks.syncJobberQuoteLineItems.mockReset()
    mocks.fetchJobberQuote.mockReset()
    mocks.createClient.mockReset()
    mocks.createServiceClient.mockReset()
    mocks.after.mockReset()
    mocks.runJobberSyncOperation.mockReset().mockResolvedValue({ status: 'succeeded' })
    mocks.getJobberSyncOperationForQuote.mockReset()
    mocks.requestJobberSyncOperation.mockReset()
    mocks.isDevNoAuthMode.mockReturnValue(false)
    mocks.requireAllowedUser.mockResolvedValue({
      ok: true,
      user: {
        id: 'user-1',
        email: 'owner@example.com',
        userMetadata: { full_name: 'Mia Kang' },
        appMetadata: {},
      },
    })
    mocks.getPricingSettings.mockResolvedValue({ ok: true, data: DEFAULT_PRICING_SETTINGS })
    mocks.getJobberConfig.mockReturnValue({
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'http://localhost:3000/api/jobber/callback',
      graphqlVersion: '2025-04-16',
      accessToken: '',
    })
    mocks.getMissingGraphqlConfigKeys.mockReturnValue([])
    mocks.getUsableSharedJobberConnectionToken.mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresAt: null,
      ownerUserId: 'user-1',
    })
    mocks.refreshSharedJobberConnectionToken.mockResolvedValue({
      accessToken: 'refreshed-access-token',
      refreshToken: 'new-refresh-token',
      expiresAt: null,
      ownerUserId: 'user-1',
    })
    mocks.syncJobberQuoteLineItems.mockResolvedValue({
      deletedLineItemIds: ['old-line-1'],
      createdLineItemIds: ['new-line-1'],
      editedLineItemIds: [],
      syncedLineItems: [],
    })
    mocks.fetchJobberQuote.mockResolvedValue({ id: 'jobber-quote-id', lineItems: { nodes: [] } })
    mocks.fetchJobberQuoteJobs.mockResolvedValue({ nodes: [] })
    mocks.mapJobberQuoteToDraft.mockReturnValue({
      jobberQuoteId: 'jobber-quote-id',
      sourceType: 'quote',
      quoteNumber: '3535',
      createdAt: '2026-05-19T00:00:00Z',
      customerName: 'Supabase Customer',
      customerAddress: '1 Paint St',
      workType: 'Interior',
      areaSqft: null,
      customerType: 'Residential',
      sourceUrl: 'https://secure.getjobber.com/quotes/3535',
      productsAndServices: [
        {
          id: 'new-line-1',
          name: 'Synced product',
          category: 'SERVICE',
          description: 'Updated after write-back',
          quantity: 1,
          unitPrice: 100,
          totalPrice: 100,
          linkedName: null,
        },
      ],
      jobExpenses: [],
      jobExpensesError: null,
      financialSummary: {
        quoteTotal: 100,
        expensesTotal: 0,
        profit: 100,
        profitMarginPercent: 100,
      },
    })
    mocks.getJobberSyncOperationForQuote.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000701',
      quote_id: quoteId,
      quote_version: 1,
      jobber_quote_id: 'jobber-quote-id',
      desired_payload: {},
      status: 'queued',
      lease_expires_at: null,
      attempt_count: 0,
      failure_code: null,
      result: null,
      steps: [],
    })
    mocks.createServiceClient.mockResolvedValue({
      auth: {
        admin: {
          getUserById: vi.fn(async () => ({
            data: {
              user: {
                id: 'user-1',
                email: 'owner@example.com',
                user_metadata: { full_name: 'Mia Kang' },
                app_metadata: {},
              },
            },
            error: null,
          })),
        },
      },
    })
  })


  it('creates the parent, materials, public lines, memos and initial revision in one RPC', async () => {
    const { rpc, from } = persistenceFixture()
    expect(await createQuote({ ...quoteInputWithJobberLines, memos: [{ body: '  Call before arriving.  ', position: 0 }] })).toEqual({ ok: true, data: { id: quoteId } })
    const payload = rpcPayload(rpc, 'create_quote_with_jobber_sync')
    expect(payload).toMatchObject({
      quote: { customer_name: 'Supabase Customer', created_by: 'user-1', final_total: '561.00', roof_selected_min: 2, roof_selected_max: 5, jobber_sync_status: 'not_synced' },
      items: [{ product_name_snapshot: 'Brush' }],
      memos: [{ body: 'Call before arriving.', created_by: 'user-1', position: 0 }],
      jobber_lines: [{ name: 'Public painting service', unit_price: '1250.00', total_price: '2500.00' }, { name: 'Scope notes', unit_price: null, total_price: null }],
      price_revision: { revision_number: 1, event_type: 'created', previous_final_total: null, new_final_total: '561.00', changed_by: 'user-1' },
      sync_requested: false,
      deleted_jobber_line_item_ids: [],
    })
    expect(payload.jobber_lines).not.toEqual(expect.arrayContaining([expect.objectContaining({ actual_price_snapshot: expect.anything() })]))
    expect(from).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/quotes')
  })

  it('updates the confirmed existing identity using its observed version and the same parent ID', async () => {
    const { rpc } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId, version: 8, deleted_at: null }], error: null })
    expect((await createQuote({ ...quoteInput, replaceExistingQuoteId: quoteId, jobberQuoteId: 'encoded-jobber-id', jobberSnapshot: previousJobberSnapshot })).ok).toBe(true)
    expect(rpc).toHaveBeenCalledWith('find_quote_by_jobber_identity', { jobber_id: 'encoded-jobber-id', snapshot: previousJobberSnapshot })
    expect(rpcPayload(rpc)).toMatchObject({ id: quoteId, expected_version: 8, quote: { jobber_quote_id: 'encoded-jobber-id' } })
    expect(rpc.mock.calls.some(([name]) => name === 'create_quote_with_jobber_sync')).toBe(false)
  })

  it.each([undefined, 'different-quote'])('refuses an existing identity without matching replacement confirmation (%s)', async replaceExistingQuoteId => {
    const { rpc, from } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId, version: 8, deleted_at: null }], error: null })
    expect(await createQuote({ ...quoteInput, jobberQuoteId: 'encoded-jobber-id', replaceExistingQuoteId })).toEqual({
      ok: false, code: 'EXISTING_QUOTE', existingQuoteId: quoteId,
      error: 'A saved quote already exists for this Jobber quote. Open the saved quote to edit it, or confirm replacing it.',
    })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(from).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it.each([false, true])('finds a saved Jobber quote with inTrash=%s through the identity RPC', async inTrash => {
    const { rpc, from } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId, version: 8, deleted_at: inTrash ? '2026-11-12' : null }], error: null })
    expect(await findSavedQuoteForJobberQuote({ jobberQuoteId: 'encoded-jobber-id', quoteNumber: '3535' })).toEqual({ ok: true, data: { id: quoteId, inTrash } })
    expect(mocks.requireAllowedUser).toHaveBeenCalledWith('admin')
    expect(rpc).toHaveBeenCalledWith('find_quote_by_jobber_identity', { jobber_id: 'encoded-jobber-id', snapshot: { quoteNumber: '3535' } })
    expect(from).not.toHaveBeenCalled()
  })

  it('returns null for an unsaved identity and rejects failed or ambiguous lookups', async () => {
    const { rpc } = persistenceFixture()
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: '3535' })).toEqual({ ok: true, data: null })
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'private database error' } })
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: '3535' })).toEqual({ ok: false, error: 'Unable to check saved Jobber quotes. Please try again.' })
    rpc.mockResolvedValueOnce({ data: [{ id: quoteId }, { id: 'another' }], error: null })
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: '3535' })).toMatchObject({ ok: false, error: expect.stringContaining('duplicate') })
  })

  it('requires admin access and validates saved-identity inputs', async () => {
    const denied = { ok: false as const, code: 'FORBIDDEN' as const, error: 'Admin access required.' }
    mocks.requireAllowedUser.mockResolvedValueOnce(denied)
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: '3535' })).toEqual(denied)
    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: 3535 })).toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it.each([
    [[{ id: quoteId, version: 2, deleted_at: '2026-09-16' }], 'Trash'],
    [[{ id: quoteId, version: 1, deleted_at: null }, { id: 'another', version: 1, deleted_at: null }], 'duplicate'],
    [[{ id: quoteId, version: 1, deleted_at: null }, { id: 'another', version: 2, deleted_at: '2026-09-16' }], 'Trash'],
  ])('blocks archived or ambiguous Jobber imports before writing', async (rows, expected) => {
    const { rpc, from } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: rows, error: null })
    expect(await createQuote({ ...quoteInput, jobberSnapshot: previousJobberSnapshot })).toMatchObject({ ok: false, error: expect.stringContaining(expected) })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(from).not.toHaveBeenCalled()
  })

  it('fails closed when identity lookup fails', async () => {
    const { rpc } = persistenceFixture()
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'lookup failed' } })
    expect((await createQuote({ ...quoteInput, jobberQuoteId: 'linked' })).ok).toBe(false)
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('records a price revision when main totals change', async () => {
    const { rpc } = persistenceFixture()
    expect((await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1, workingDays: 2 })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ expected_version: 1, price_revision: {
      revision_number: 2, event_type: 'updated', previous_final_total: '561.00', new_final_total: '1111.00',
      previous_options_subtotal: null, new_options_subtotal: null, changed_by: 'user-1',
    } })
  })

  it('records option totals in the same atomic save', async () => {
    const { rpc } = persistenceFixture({ ...quoteRow, quote_options: [{ subtotal: '300.00', final_total: '330.00' }] })
    expect((await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1, options: [{
      title: 'Option 1', selectedMin: 1, selectedMax: 1,
      items: [{ ...quoteInput.items[0], marketPriceSnapshot: 100, actualPriceSnapshot: 100, workingDays: 1, labourPerDay: 1 }],
    }] })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ price_revision: {
      previous_options_subtotal: '300.00', new_options_subtotal: '600.00', previous_options_final_total: '330.00', new_options_final_total: '660.00',
    } })
  })

  it('saves unchanged pricing without adding a price revision', async () => {
    const { rpc, from, quote } = persistenceFixture({ ...quoteRow, jobber_quote_lines: [] })
    expect((await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1, customerName: 'Same Price Customer' })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ price_revision: null, quote: { customer_name: 'Same Price Customer' } })
    expect(from).not.toHaveBeenCalledWith('quote_price_revisions')
    expect(quote.is).toHaveBeenCalledWith('deleted_at', null)
  })

  it.each(['create', 'update'])('does not perform compensating deletes when the %s transaction fails', async (operation) => {
    const { rpc, from } = persistenceFixture({ ...quoteRow, jobber_quote_lines: [] })
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'memo insert failed' } })
    const result = operation === 'create' ? await createQuote(quoteInput) : await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1 })
    expect(result.ok).toBe(false)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(from.mock.calls.every(([table]) => table === 'quotes')).toBe(true)
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it('requires an administrator before saving or reading quotes', async () => {
    mocks.requireAllowedUser.mockResolvedValue({ ok: false, error: 'Admin access required' })
    expect((await createQuote(quoteInput)).ok).toBe(false)
    expect((await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1 })).ok).toBe(false)
    expect((await searchQuotes()).ok).toBe(false)
    expect((await getQuote(quoteId)).ok).toBe(false)
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('treats product-linked main and option items as non-custom and pins trusted actual prices on create', async () => {
    const productId = '00000000-0000-4000-8000-000000000902'
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Catalog paint name',
        market_price: '150.00',
        actual_price: '80.00',
        price: '80.00',
        rrp_price: '150.00',
      }],
      error: null,
    })
    const from = vi.fn((table: string) => {
      if (table === 'products') return productQuery
      throw new Error(`unexpected table ${table}`)
    })
    const rpc = vi.fn(async () => ({ data: quoteId, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await createQuote({
      ...quoteInput,
      items: [{
        productId,
        productNameSnapshot: 'Quote-local paint label',
        marketPriceSnapshot: 125,
        actualPriceSnapshot: 999,
        quantity: 1,
        isCustom: true,
        position: 0,
      }],
      options: [{
        title: 'Option 1',
        selectedMin: 1,
        selectedMax: 1,
        position: 0,
        items: [{
          productId,
          productNameSnapshot: 'Quote-local option paint',
          marketPriceSnapshot: 75,
          actualPriceSnapshot: 777,
          quantity: 1,
          isCustom: true,
          position: 0,
        }],
      }],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('create_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        items: [expect.objectContaining({
          product_id: productId,
          product_name_snapshot: 'Quote-local paint label',
          market_price_snapshot: '125.00',
          actual_price_snapshot: '150.00',
          is_custom: false,
        })],
        options: [expect.objectContaining({
          items: [expect.objectContaining({
            product_id: productId,
            product_name_snapshot: 'Quote-local option paint',
            market_price_snapshot: '75.00',
            actual_price_snapshot: '150.00',
            is_custom: false,
          })],
        })],
      }),
    })
  })

  it('persists edited name, RRP, and memo for an existing catalog item while retaining its saved actual price', async () => {
    const sourceItemId = '00000000-0000-4000-8000-000000000201'
    const productId = '00000000-0000-4000-8000-000000000901'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '600.00',
        final_total: '660.00',
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [{
          id: sourceItemId,
          product_id: productId,
          product_name_snapshot: 'Saved paint',
          market_price_snapshot: '100.00',
          actual_price_snapshot: '80.00',
          position: 0,
        }],
        quote_options: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Current catalog paint',
        market_price: '150.00',
        actual_price: '80.00',
        price: null,
        rrp_price: '150.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      materialMarket: 125,
      materialActual: 80,
      items: [{
        sourceItemId,
        productId,
        productNameSnapshot: 'Edited quote-local paint',
        marketPriceSnapshot: 125,
        actualPriceSnapshot: 999,
        quantity: 1,
        workingDays: 1,
        labourPerDay: 1,
        areaScopeSnapshot: 'interior',
        isCustom: false,
        memo: 'Protect the timber trim.',
        position: 0,
      }],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        quote: expect.objectContaining({
          formula1_total: '625.00',
          subtotal: '625.00',
        }),
        items: [
          expect.objectContaining({
            product_name_snapshot: 'Edited quote-local paint',
            market_price_snapshot: '125.00',
            actual_price_snapshot: '80.00',
            memo: 'Protect the timber trim.',
          }),
        ],
      }),
    })
  })

  it('keeps an existing Main snapshot while pinning its fresh copied Option row to the current product price', async () => {
    const sourceItemId = '00000000-0000-4000-8000-000000000201'
    const freshOptionItemId = '00000000-0000-4000-8000-000000000202'
    const productId = '00000000-0000-4000-8000-000000000901'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '600.00',
        final_total: '660.00',
        quote_options: [],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [{
          id: sourceItemId,
          product_id: productId,
          actual_price_snapshot: '80.00',
        }],
        quote_options: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Current catalog paint',
        market_price: '150.00',
        actual_price: '80.00',
        price: null,
        rrp_price: '150.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [{
        sourceItemId,
        productId,
        productNameSnapshot: 'Saved Main paint',
        marketPriceSnapshot: 125,
        actualPriceSnapshot: 999,
        quantity: 1,
        isCustom: false,
        position: 0,
      }],
      options: [{
        title: 'Option 1',
        selectedMin: 3,
        selectedMax: 3,
        position: 0,
        items: [{
          sourceItemId: freshOptionItemId,
          productId,
          productNameSnapshot: 'Copied Option paint',
          marketPriceSnapshot: 125,
          actualPriceSnapshot: 999,
          quantity: 1,
          isCustom: false,
          position: 0,
        }],
      }],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        items: [expect.objectContaining({
          product_id: productId,
          actual_price_snapshot: '80.00',
        })],
        options: [expect.objectContaining({
          items: [expect.objectContaining({
            product_id: productId,
            actual_price_snapshot: '150.00',
          })],
        })],
      }),
    })
  })

  it('retains a main item actual snapshot by sourceItemId after an earlier row is deleted and positions are reindexed', async () => {
    const removedItemId = '00000000-0000-4000-8000-000000000211'
    const retainedItemId = '00000000-0000-4000-8000-000000000212'
    const removedProductId = '00000000-0000-4000-8000-000000000911'
    const retainedProductId = '00000000-0000-4000-8000-000000000912'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
        quote_options: [],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [
          {
            id: removedItemId,
            product_id: removedProductId,
            product_name_snapshot: 'Removed paint',
            market_price_snapshot: '40.00',
            actual_price_snapshot: '11.00',
            position: 0,
          },
          {
            id: retainedItemId,
            product_id: retainedProductId,
            product_name_snapshot: 'Retained paint',
            market_price_snapshot: '50.00',
            actual_price_snapshot: '22.00',
            position: 1,
          },
        ],
        quote_options: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: retainedProductId,
        name: 'Current retained paint',
        market_price: '900.00',
        actual_price: '700.00',
        price: '700.00',
        rrp_price: '900.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [{
        sourceItemId: retainedItemId,
        productId: retainedProductId,
        productNameSnapshot: 'Edited retained paint',
        marketPriceSnapshot: 55,
        actualPriceSnapshot: 999,
        quantity: 1,
        isCustom: false,
        position: 0,
      }],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        items: [expect.objectContaining({
          product_id: retainedProductId,
          actual_price_snapshot: '22.00',
          position: 0,
        })],
      }),
    })
  })

  it('retains each duplicate-product main snapshot by sourceItemId when rows are reordered', async () => {
    const firstItemId = '00000000-0000-4000-8000-000000000221'
    const secondItemId = '00000000-0000-4000-8000-000000000222'
    const productId = '00000000-0000-4000-8000-000000000921'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
        quote_options: [],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [
          {
            id: firstItemId,
            product_id: productId,
            product_name_snapshot: 'First coat',
            market_price_snapshot: '40.00',
            actual_price_snapshot: '11.00',
            position: 0,
          },
          {
            id: secondItemId,
            product_id: productId,
            product_name_snapshot: 'Second coat',
            market_price_snapshot: '50.00',
            actual_price_snapshot: '22.00',
            position: 1,
          },
        ],
        quote_options: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Current catalog paint',
        market_price: '300.00',
        actual_price: '200.00',
        price: '200.00',
        rrp_price: '300.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [
        {
          sourceItemId: secondItemId,
          productId,
          productNameSnapshot: 'Second coat moved first',
          marketPriceSnapshot: 55,
          actualPriceSnapshot: 999,
          quantity: 1,
          isCustom: false,
          position: 0,
        },
        {
          sourceItemId: firstItemId,
          productId,
          productNameSnapshot: 'First coat moved second',
          marketPriceSnapshot: 45,
          actualPriceSnapshot: 888,
          quantity: 1,
          isCustom: false,
          position: 1,
        },
      ],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        items: [
          expect.objectContaining({ actual_price_snapshot: '22.00', position: 0 }),
          expect.objectContaining({ actual_price_snapshot: '11.00', position: 1 }),
        ],
      }),
    })
  })

  it('rejects duplicate reuse of one owned sourceItemId across linked rows', async () => {
    const sourceItemId = '00000000-0000-4000-8000-000000000223'
    const productId = '00000000-0000-4000-8000-000000000922'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
        quote_options: [],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [{
          id: sourceItemId,
          product_id: productId,
          actual_price_snapshot: '22.00',
        }],
        quote_options: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Current catalog paint',
        market_price: '300.00',
        actual_price: '200.00',
        price: '200.00',
        rrp_price: '300.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [
        {
          sourceItemId,
          productId,
          productNameSnapshot: 'First row',
          marketPriceSnapshot: 55,
          actualPriceSnapshot: 999,
          quantity: 1,
          isCustom: false,
          position: 0,
        },
        {
          sourceItemId,
          productId,
          productNameSnapshot: 'Duplicated identity',
          marketPriceSnapshot: 65,
          actualPriceSnapshot: 888,
          quantity: 1,
          isCustom: false,
          position: 1,
        },
      ],
    })

    expect(result.ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each(['main', 'option'] as const)(
    'rejects removing productId from an owned linked %s source item',
    async (kind) => {
      const sourceItemId = kind === 'main'
        ? '00000000-0000-4000-8000-000000000224'
        : '00000000-0000-4000-8000-000000000234'
      const productId = kind === 'main'
        ? '00000000-0000-4000-8000-000000000923'
        : '00000000-0000-4000-8000-000000000933'
      const existingQuote = createSelectSingleBuilder({
        data: {
          pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
          subtotal: '510.00',
          final_total: '561.00',
          quote_options: kind === 'option' ? [{ subtotal: '300.00', final_total: '330.00' }] : [],
        },
        error: null,
      })
      const linkedSnapshot = {
        id: sourceItemId,
        product_id: productId,
        actual_price_snapshot: '22.00',
      }
      const existingSnapshots = createSelectSingleBuilder({
        data: {
          quote_items: kind === 'main' ? [linkedSnapshot] : [],
          quote_options: kind === 'option'
            ? [{ quote_option_items: [linkedSnapshot] }]
            : [],
        },
        error: null,
      })
      const latestRevision = createThenableBuilder({ data: [], error: null })
      const builders: Record<string, unknown[]> = {
        quotes: [existingQuote, existingSnapshots],
        quote_price_revisions: [latestRevision],
      }
      const from = vi.fn((table: string) => {
        const builder = builders[table]?.shift()
        if (!builder) throw new Error(`unexpected table ${table}`)
        return builder
      })
      const rpc = vi.fn(async () => ({ data: null, error: null }))
      mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })
      const tamperedItem = {
        sourceItemId,
        productNameSnapshot: 'Tampered custom row',
        marketPriceSnapshot: 999,
        actualPriceSnapshot: 888,
        quantity: 1,
        isCustom: true,
        position: 0,
      }

      const result = await updateQuote({
        id: quoteId,
        ...quoteInput,
        items: kind === 'main' ? [tamperedItem] : [],
        options: kind === 'option'
          ? [{
              title: 'Option 1',
              selectedMin: 1,
              selectedMax: 1,
              position: 0,
              items: [tamperedItem],
            }]
          : [],
      })

      expect(result.ok).toBe(false)
      expect(rpc).not.toHaveBeenCalled()
    }
  )

  it('retains each option item actual snapshot by sourceItemId when duplicate-product rows are reordered', async () => {
    const optionId = '00000000-0000-4000-8000-000000000431'
    const firstItemId = '00000000-0000-4000-8000-000000000231'
    const secondItemId = '00000000-0000-4000-8000-000000000232'
    const productId = '00000000-0000-4000-8000-000000000931'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
        quote_options: [{ subtotal: '300.00', final_total: '330.00' }],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: {
        quote_items: [],
        quote_options: [{
          id: optionId,
          position: 0,
          quote_option_items: [
            {
              id: firstItemId,
              product_id: productId,
              product_name_snapshot: 'Option first coat',
              market_price_snapshot: '60.00',
              actual_price_snapshot: '33.00',
              position: 0,
            },
            {
              id: secondItemId,
              product_id: productId,
              product_name_snapshot: 'Option second coat',
              market_price_snapshot: '70.00',
              actual_price_snapshot: '44.00',
              position: 1,
            },
          ],
        }],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: productId,
        name: 'Current option paint',
        market_price: '300.00',
        actual_price: '200.00',
        price: '200.00',
        rrp_price: '300.00',
      }],
      error: null,
    })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [],
      options: [{
        title: 'Option 1',
        selectedMin: 1,
        selectedMax: 1,
        position: 0,
        items: [
          {
            sourceItemId: secondItemId,
            productId,
            productNameSnapshot: 'Option second coat moved first',
            marketPriceSnapshot: 75,
            actualPriceSnapshot: 999,
            quantity: 1,
            isCustom: false,
            position: 0,
          },
          {
            sourceItemId: firstItemId,
            productId,
            productNameSnapshot: 'Option first coat moved second',
            marketPriceSnapshot: 65,
            actualPriceSnapshot: 888,
            quantity: 1,
            isCustom: false,
            position: 1,
          },
        ],
      }],
    })

    expect(result).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', {
      payload: expect.objectContaining({
        options: [expect.objectContaining({
          items: [
            expect.objectContaining({ actual_price_snapshot: '44.00', position: 0 }),
            expect.objectContaining({ actual_price_snapshot: '33.00', position: 1 }),
          ],
        })],
      }),
    })
  })

  it('rejects an unresolved linked product when sourceItemId is not owned by the quote', async () => {
    const productId = '00000000-0000-4000-8000-000000000941'
    const unownedItemId = '00000000-0000-4000-8000-000000000241'
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
        quote_options: [],
      },
      error: null,
    })
    const existingSnapshots = createSelectSingleBuilder({
      data: { quote_items: [], quote_options: [] },
      error: null,
    })
    const productQuery = createThenableBuilder({ data: [], error: null })
    const latestRevision = createThenableBuilder({ data: [], error: null })
    const builders: Record<string, unknown[]> = {
      quotes: [existingQuote, existingSnapshots],
      products: [productQuery],
      quote_price_revisions: [latestRevision],
    }
    const from = vi.fn((table: string) => {
      const builder = builders[table]?.shift()
      if (!builder) throw new Error(`unexpected table ${table}`)
      return builder
    })
    const rpc = vi.fn(async () => ({ data: null, error: null }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
      items: [{
        sourceItemId: unownedItemId,
        productId,
        productNameSnapshot: 'Tampered missing paint',
        marketPriceSnapshot: 999,
        actualPriceSnapshot: 888,
        quantity: 1,
        isCustom: false,
        position: 0,
      }],
    })

    expect(result.ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('returns a conflict error when the update RPC detects a stale quote version', async () => {
    const existingQuote = createSelectSingleBuilder({
      data: {
        pricing_settings_snapshot: DEFAULT_PRICING_SETTINGS,
        subtotal: '510.00',
        final_total: '561.00',
      },
      error: null,
    })
    const from = vi.fn((table: string) => {
      if (table === 'quotes') return existingQuote
      throw new Error(`unexpected table ${table}`)
    })
    const rpc = vi.fn(async () => ({
      data: null,
      error: { message: 'QUOTE_VERSION_CONFLICT' },
    }))
    mocks.createClient.mockResolvedValueOnce({ auth: createAuthUser(), from, rpc })

    const result = await updateQuote({
      id: quoteId,
      ...quoteInput,
    })

    expect(result).toEqual({
      ok: false,
      error: 'Quote was changed by someone else. Refresh and try again.',
    })
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', expect.objectContaining({
      payload: expect.objectContaining({
        id: quoteId,
        expected_version: 1,
      }),
    }))
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()
  })


  it('replaces ordered public lines and memos in the save payload without direct child writes', async () => {
    const { rpc, from } = persistenceFixture()
    expect((await updateQuote({ ...quoteInputWithJobberLines, id: quoteId, expectedVersion: 1, memos: [{ body: 'Keep this memo' }] })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ jobber_lines: [{ position: 0 }, { position: 1 }], memos: [{ body: 'Keep this memo' }] })
    expect(from.mock.calls.every(([table]) => table === 'quotes')).toBe(true)
  })

  it('saves linked Jobber changes locally unless synchronization is requested', async () => {
    const { rpc } = persistenceFixture()
    expect((await updateQuote({ ...quoteInputWithJobberLines, id: quoteId, expectedVersion: 1, jobberQuoteId: 'jobber-quote-id' })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ quote: { jobber_quote_id: 'jobber-quote-id' } })
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()
  })

  it('keeps ordinary create and update saves working in Vercel Preview', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    const { rpc } = persistenceFixture()

    try {
      await expect(createQuote(quoteInput)).resolves.toEqual({ ok: true, data: { id: quoteId } })
      await expect(updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1 }))
        .resolves.toEqual({ ok: true, data: { id: quoteId } })
    } finally {
      vi.unstubAllEnvs()
    }

    expect(rpc).toHaveBeenCalledWith('create_quote_with_jobber_sync', expect.objectContaining({
      payload: expect.objectContaining({ sync_requested: false }),
    }))
    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', expect.objectContaining({
      payload: expect.objectContaining({ sync_requested: false }),
    }))
  })

  it('rejects Save & Sync in Vercel Preview before any quote database access', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')

    try {
      await expect(createQuote({ ...quoteInput, syncJobber: true })).resolves.toEqual({
        ok: false,
        error: 'Jobber is disabled in this preview environment.',
      })
      await expect(updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1, syncJobber: true }))
        .resolves.toEqual({
          ok: false,
          error: 'Jobber is disabled in this preview environment.',
        })
    } finally {
      vi.unstubAllEnvs()
    }

    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(mocks.getPricingSettings).not.toHaveBeenCalled()
    expect(mocks.after).not.toHaveBeenCalled()
  })

  it('persists edit-form snapshot refresh metadata with the quote', async () => {
    const { rpc } = persistenceFixture()
    expect((await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: 1, jobberSnapshot: changedJobberSnapshot,
      jobberSnapshotRefreshedAt: '2026-05-19T01:00:00.000Z', jobberSnapshotChangeStatus: 'changed', jobberSnapshotChangeSummary: [],
    })).ok).toBe(true)
    expect(rpcPayload(rpc)).toMatchObject({ quote: { jobber_snapshot: changedJobberSnapshot, jobber_snapshot_refreshed_at: '2026-05-19T01:00:00.000Z', jobber_snapshot_change_status: 'changed' } })
  })

  it('commits Save & Sync intent transactionally before scheduling an operation-only worker', async () => {
    const operationId = '00000000-0000-4000-8000-000000000701'
    const { rpc } = persistenceFixture()

    expect((await updateQuote({
      ...quoteInputWithJobberLines,
      id: quoteId,
      expectedVersion: 6,
      jobberQuoteId: 'jobber-quote-id',
      deletedJobberLineItemIds: ['deleted-before-save'],
      syncJobber: true,
    })).ok).toBe(true)

    expect(rpc).toHaveBeenCalledWith('update_quote_with_jobber_sync', expect.objectContaining({
      payload: expect.objectContaining({
        sync_requested: true,
        deleted_jobber_line_item_ids: ['deleted-before-save'],
      }),
    }))
    expect(mocks.getJobberSyncOperationForQuote).toHaveBeenCalledWith(expect.any(Object), quoteId)
    expect(mocks.after).toHaveBeenCalledTimes(1)
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()

    const scheduled = mocks.after.mock.calls[0]?.[0] as (() => Promise<void>) | undefined
    expect(scheduled).toBeTypeOf('function')
    await scheduled?.()
    expect(mocks.runJobberSyncOperation).toHaveBeenCalledWith(operationId, expect.any(Object))
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      deletedJobberLineItemIds: expect.anything(),
    }))
  })

  it.each(['create', 'update'])('reports whether %s scheduled a requested sync, and omits the flag for plain Save', async (mode) => {
    persistenceFixture()
    const save = (syncJobber: boolean) => mode === 'create'
      ? createQuote({ ...quoteInput, syncJobber })
      : updateQuote({ ...quoteInput, id: quoteId, syncJobber })
    expect(await save(false)).toMatchObject({ ok: true, data: { id: quoteId } })
    const plain = await save(false)
    if (plain.ok) expect(plain.data).not.toHaveProperty('syncStarted')
    expect(await save(true)).toMatchObject({ ok: true, data: { syncStarted: true } })
    mocks.getJobberSyncOperationForQuote.mockResolvedValueOnce(null)
    expect(await save(true)).toMatchObject({ ok: true, data: { syncStarted: false } })
    mocks.getJobberSyncOperationForQuote.mockResolvedValueOnce({ status: 'running' })
    expect(await save(true)).toMatchObject({ ok: true, data: { syncStarted: false } })
    mocks.getJobberSyncOperationForQuote.mockRejectedValueOnce(new Error('private lookup error'))
    expect(await save(true)).toMatchObject({ ok: true, data: { syncStarted: false } })
    mocks.after.mockImplementationOnce(() => { throw new Error('scheduler unavailable') })
    expect(await save(true)).toMatchObject({ ok: true, data: { syncStarted: false } })
  })

  const syncOutcomes = [
    { result: { status: 'retryable', reason: 'preflight_failed', detail: 'reconnect_required', message: 'Nothing was sent to Jobber. The Jobber connection needs attention: reconnect Jobber in Settings, then retry the sync.' }, message: 'Nothing was sent to Jobber. The Jobber connection needs attention: reconnect Jobber in Settings, then retry the sync.' },
    { result: { status: 'retryable', reason: 'preflight_failed' }, message: 'Nothing was sent to Jobber. Retry the sync.' },
    { result: { status: 'blocked', reason: 'mutation_begun', detail: 'network', message: 'Jobber sync stopped partway and its result is uncertain. Use Check Jobber on this quote before doing anything else.' }, message: 'Jobber sync stopped partway and its result is uncertain. Use Check Jobber on this quote before doing anything else.' },
    { result: { status: 'blocked', reason: 'mutation_begun' }, message: 'Jobber sync stopped partway and its result is uncertain. Use Check Jobber on this quote before doing anything else.' },
    { result: { status: 'failed', reason: 'readback_failed' }, message: 'Jobber sync could not be confirmed. Use Check Jobber on this quote before doing anything else.' },
    { result: { status: 'succeeded' }, message: null },
    { result: { status: 'not_claimed', reason: 'claim_not_acquired' }, message: null },
  ]

  it.each(syncOutcomes)('persists only failure summaries after scheduled sync: $result.status', async ({ result, message }) => {
    const { rpc } = persistenceFixture()
    mocks.runJobberSyncOperation.mockResolvedValueOnce(result)
    const saved = await updateQuote({ ...quoteInput, id: quoteId, syncJobber: true })
    expect(saved).toMatchObject({ ok: true, data: { syncStarted: true } })
    const scheduled = mocks.after.mock.calls[0][0] as () => Promise<void>
    await scheduled()
    if (message) {
      expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', {
        target_quote_id: quoteId, expected_version: 1, changes: { jobber_sync_error: message },
      })
    } else expect(rpc).not.toHaveBeenCalledWith('apply_quote_jobber_result', expect.anything())
  })

  it.each(syncOutcomes)('returns and persists the retry result summary: $result.status', async ({ result, message }) => {
    const { rpc } = persistenceFixture()
    const operation = await mocks.getJobberSyncOperationForQuote()
    mocks.requestJobberSyncOperation.mockResolvedValueOnce(operation)
    mocks.runJobberSyncOperation.mockResolvedValueOnce(result)
    const retried = await retryJobberQuoteSync(quoteId)
    if (result.status === 'succeeded') expect(retried).toEqual({ ok: true, data: { id: quoteId } })
    else expect(retried).toEqual({ ok: false, error: result.status === 'not_claimed'
      ? 'Jobber sync is already running. This page updates when it finishes.' : message })
    if (message) expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', {
      target_quote_id: quoteId, expected_version: operation.quote_version, changes: { jobber_sync_error: message },
    })
    else expect(rpc).not.toHaveBeenCalledWith('apply_quote_jobber_result', expect.anything())
  })

  it.each(['error result', 'rejection'])('ignores a summary write %s without losing the safe retry message', async (failure) => {
    const { rpc } = persistenceFixture()
    mocks.requestJobberSyncOperation.mockResolvedValueOnce(await mocks.getJobberSyncOperationForQuote())
    mocks.runJobberSyncOperation.mockResolvedValueOnce({ status: 'retryable', reason: 'preflight_failed', message: 'Nothing was sent to Jobber. Retry the sync.' })
    if (failure === 'rejection') rpc.mockRejectedValueOnce(new Error('secret database error'))
    else rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret database error' } })
    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: false, error: 'Nothing was sent to Jobber. Retry the sync.' })
  })

  it('keeps durable intent queued when the best-effort scheduler callback never runs', async () => {
    const { rpc } = persistenceFixture()

    expect((await createQuote({
      ...quoteInputWithJobberLines,
      jobberQuoteId: 'jobber-quote-id',
      syncJobber: true,
    })).ok).toBe(true)

    expect(rpc).toHaveBeenCalledWith('create_quote_with_jobber_sync', expect.objectContaining({
      payload: expect.objectContaining({ sync_requested: true }),
    }))
    expect(mocks.after).toHaveBeenCalledTimes(1)
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()
  })

  it.each([
    ['jimee@paintbuddyco.com.au', 'Confirm the AI draft review with Save & Sync before sending to Jobber.'],
    ['admin@example.com', 'This quote has an AI draft waiting for the owner to review. Save is available; Jobber sync stays locked until it is reviewed.'],
  ])('blocks pending AI review retry for %s before enqueueing', async (email, error) => {
    persistenceFixture()
    mocks.requireAllowedUser.mockResolvedValue({ ok: true, user: { id: 'user-1', email } })
    mocks.hasPendingAiReview.mockResolvedValue(true)
    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: false, error })
    expect(mocks.requestJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
  })

  it('fails closed when the retry AI review RPC fails', async () => {
    persistenceFixture()
    mocks.hasPendingAiReview.mockRejectedValue(new Error('RPC unavailable'))
    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: false, error: 'Unable to retry Jobber sync safely. Please try again.' })
    expect(mocks.requestJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
  })

  it('allows retry without pending AI review', async () => {
    persistenceFixture()
    const operation = await mocks.getJobberSyncOperationForQuote()
    mocks.requestJobberSyncOperation.mockResolvedValue(operation)
    mocks.runJobberSyncOperation.mockResolvedValue({ status: 'succeeded' })
    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: true, data: { id: quoteId } })
    expect(mocks.requestJobberSyncOperation).toHaveBeenCalledOnce()
    expect(mocks.runJobberSyncOperation).toHaveBeenCalledWith(operation.id, expect.any(Object))
  })

  it('blocks a non-owner duplicating a pending AI quote', async () => {
    const { rpc } = persistenceFixture()
    mocks.hasPendingAiReview.mockResolvedValue(true)
    expect(await duplicateQuote(quoteId)).toEqual({ ok: false, error: 'This quote has an AI draft waiting for the owner to review. Duplicate it after the review.' })
    expect(rpc).not.toHaveBeenCalledWith('create_quote_with_jobber_sync', expect.anything())
  })

  it('allows the AI owner to duplicate a pending AI quote', async () => {
    const { rpc } = persistenceFixture()
    mocks.requireAllowedUser.mockResolvedValue({ ok: true, user: { id: 'user-1', email: 'jimee@paintbuddyco.com.au' } })
    mocks.hasPendingAiReview.mockResolvedValue(true)
    expect((await duplicateQuote(quoteId)).ok).toBe(true)
    expect(rpc).toHaveBeenCalledWith('create_quote_with_jobber_sync', expect.anything())
  })

  it('fails closed when duplicate AI review verification fails', async () => {
    const { rpc } = persistenceFixture()
    mocks.hasPendingAiReview.mockRejectedValue(new Error('RPC unavailable'))
    expect(await duplicateQuote(quoteId)).toEqual({ ok: false, error: 'Unable to verify the AI draft review. Please try again.' })
    expect(rpc).not.toHaveBeenCalledWith('create_quote_with_jobber_sync', expect.anything())
  })

  it('does not run a duplicate retry request whose immutable operation already succeeded', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    mocks.requestJobberSyncOperation.mockResolvedValueOnce({
      ...await mocks.getJobberSyncOperationForQuote(),
      status: 'succeeded',
      result: { syncedLineItems: [], expectedLineItems: [], deletedLineItemIds: [] },
    })

    expect(await retryJobberQuoteSync(quoteId)).toEqual({ ok: true, data: { id: quoteId } })
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()
  })

  it('rejects Retry and snapshot refresh in Vercel Preview before reading a quote', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')

    try {
      await expect(retryJobberQuoteSync(quoteId)).resolves.toEqual({
        ok: false,
        error: 'Jobber is disabled in this preview environment.',
      })
      await expect(refreshJobberQuoteSnapshot(quoteId)).resolves.toEqual({
        ok: false,
        error: 'Jobber is disabled in this preview environment.',
      })
    } finally {
      vi.unstubAllEnvs()
    }

    expect(mocks.requireAllowedUser).not.toHaveBeenCalled()
    expect(mocks.createClient).not.toHaveBeenCalled()
    expect(mocks.requestJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.fetchJobberQuote).not.toHaveBeenCalled()
  })

  it('blocks a legacy failed quote without a journal instead of blindly resending it', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id', jobber_sync_status: 'failed' })
    mocks.requestJobberSyncOperation.mockResolvedValueOnce({
      ...await mocks.getJobberSyncOperationForQuote(),
      status: 'reconciliation_required',
      failure_code: 'legacy_unjournaled',
      result: null,
    })

    expect(await retryJobberQuoteSync(quoteId)).toEqual({
      ok: false,
      error: expect.stringContaining('Check Jobber'),
    })
    expect(mocks.runJobberSyncOperation).not.toHaveBeenCalled()
    expect(mocks.syncJobberQuoteLineItems).not.toHaveBeenCalled()
  })

  it('returns the safe priced/text mismatch explanation after a zero-write preflight', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    const operation = await mocks.getJobberSyncOperationForQuote()
    mocks.requestJobberSyncOperation.mockResolvedValueOnce(operation)
    mocks.runJobberSyncOperation.mockResolvedValueOnce({
      status: 'retryable',
      reason: 'line_kind_mismatch',
      operation: { ...operation, status: 'retryable', failure_code: 'line_kind_mismatch' },
    })

    const result = await retryJobberQuoteSync(quoteId)
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('Nothing was sent to Jobber'),
    })
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('priced/text types'),
    })
  })

  it('duplicates a Supabase quote with refreshed product RRP and no copied Jobber identifiers', async () => {
    const duplicateProductId = '00000000-0000-4000-8000-000000000901'
    const duplicateQuoteId = '00000000-0000-4000-8000-000000000902'
    const sourceQuoteSelect = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        jobber_quote_id: 'jobber-quote-id',
        jobber_snapshot: { jobberQuoteId: 'jobber-quote-id' },
        jobber_sync_status: 'failed',
        jobber_sync_error: 'old failure',
        work_type: 'Roof',
        selected_min: 4,
        selected_max: 1,
        roof_selected_min: 2,
        roof_selected_max: 5,
        quote_items: [
          {
            ...quoteRow.quote_items[0],
            product_id: duplicateProductId,
            product_name_snapshot: 'Old product name',
            market_price_snapshot: '50.00',
            actual_price_snapshot: '50.00',
            quantity: '2.00',
            working_days: '2.00',
            labour_per_day: '1.00',
            area_name_snapshot: 'Roof',
            area_scope_snapshot: 'roof',
          },
        ],
        jobber_quote_lines: [
          {
            ...quoteRow.jobber_quote_lines[0],
            jobber_line_item_id: 'old-jobber-line-id',
            linked_product_or_service_id: 'jobber-product-1',
          },
          {
            ...quoteRow.jobber_quote_lines[0],
            id: '00000000-0000-4000-8000-000000000303',
            name: 'Hidden old line',
            client_visible: false,
            jobber_line_item_id: 'old-hidden-line-id',
            position: 1,
          },
        ],
        quote_options: [],
        quote_memos: [],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: duplicateProductId,
        name: 'Current RRP paint',
        market_price: '150.00',
        actual_price: '120.00',
        price: null,
        rrp_price: '150.00',
      }],
      error: null,
    })
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => { void name; void args; return { data: duplicateQuoteId, error: null } })
    const duplicateActionFrom = vi.fn((table: string) => {
      if (table === 'products') return productQuery
      throw new Error(`unexpected duplicate action table ${table}`)
    })
    const getQuoteFrom = vi.fn((table: string) => {
      if (table === 'quotes') return sourceQuoteSelect
      throw new Error(`unexpected get quote table ${table}`)
    })
    const createQuoteFrom = vi.fn((table: string) => {
      if (table === 'products') return productQuery
      if (table === 'quote_items') return createThenableBuilder({ data: [], error: null })
      throw new Error(`unexpected create quote table ${table}`)
    })
    mocks.createClient
      .mockResolvedValueOnce({ auth: createAuthUser(), from: duplicateActionFrom })
      .mockResolvedValueOnce({ from: getQuoteFrom })
      .mockResolvedValueOnce({ auth: createAuthUser(), from: createQuoteFrom, rpc })

    const result = await duplicateQuote(quoteId)

    expect(result).toEqual({ ok: true, data: { id: duplicateQuoteId } })
    expect(productQuery.select).toHaveBeenCalledWith('id, name, market_price, actual_price, price, rrp_price')
    expect(productQuery.in).toHaveBeenCalledWith('id', [duplicateProductId])
    const payload = rpcPayload(rpc, 'create_quote_with_jobber_sync')
    expect(payload.quote).toEqual(expect.objectContaining({
      customer_name: 'Supabase Customer',
      jobber_quote_id: null,
      jobber_snapshot: null,
      jobber_sync_status: 'not_synced',
      roof_selected_min: 2,
      roof_selected_max: 5,
    }))
    expect(payload.items).toEqual([
      expect.objectContaining({
        product_id: duplicateProductId,
        product_name_snapshot: 'Current RRP paint',
        market_price_snapshot: '150.00',
        actual_price_snapshot: '150.00',
        quantity: '2.00',
        area_name_snapshot: 'Roof',
        area_scope_snapshot: 'roof',
      }),
    ])
    expect(payload.jobber_lines).toEqual([
      expect.objectContaining({
        name: 'Public painting service',
        jobber_line_item_id: null,
        linked_product_or_service_id: 'jobber-product-1',
      }),
    ])
    expect(payload.jobber_lines).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Hidden old line' }),
    ]))
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/quotes')
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/quotes/${quoteId}`)
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/quotes/${duplicateQuoteId}`)
  })

  it('returns product lookup errors when duplicating a Supabase quote', async () => {
    const duplicateProductId = '00000000-0000-4000-8000-000000000901'
    const sourceQuoteSelect = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        quote_items: [{ ...quoteRow.quote_items[0], product_id: duplicateProductId }],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({ data: null, error: new Error('product lookup failed') })
    mocks.createClient
      .mockResolvedValueOnce({
        auth: createAuthUser(),
        from: vi.fn((table: string) => {
          if (table === 'products') return productQuery
          throw new Error(`unexpected duplicate action table ${table}`)
        }),
      })
      .mockResolvedValueOnce({
        from: vi.fn((table: string) => {
          if (table === 'quotes') return sourceQuoteSelect
          throw new Error(`unexpected get quote table ${table}`)
        }),
      })

    const result = await duplicateQuote(quoteId)

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Unable to complete this request\. Please try again\. \(Ref: [a-f0-9]{12}\)$/) })
  })

  it('returns createQuote errors when duplicating a Supabase quote fails at insert', async () => {
    const duplicateProductId = '00000000-0000-4000-8000-000000000901'
    const sourceQuoteSelect = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        quote_items: [{ ...quoteRow.quote_items[0], product_id: duplicateProductId }],
      },
      error: null,
    })
    const productQuery = createThenableBuilder({
      data: [{
        id: duplicateProductId,
        name: 'Current catalog paint',
        market_price: '150.00',
        actual_price: '80.00',
        price: '80.00',
        rrp_price: '150.00',
      }],
      error: null,
    })
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'duplicate insert failed' } })
    mocks.createClient
      .mockResolvedValueOnce({
        auth: createAuthUser(),
        from: vi.fn((table: string) => {
          if (table === 'products') return productQuery
          throw new Error(`unexpected duplicate action table ${table}`)
        }),
      })
      .mockResolvedValueOnce({
        from: vi.fn((table: string) => {
          if (table === 'quotes') return sourceQuoteSelect
          throw new Error(`unexpected get quote table ${table}`)
        }),
      })
      .mockResolvedValueOnce({
        auth: createAuthUser(), rpc,
        from: vi.fn((table: string) => {
          if (table === 'products') return productQuery
          if (table === 'quote_items') return createThenableBuilder({ data: [], error: null })
          throw new Error(`unexpected create quote table ${table}`)
        }),
      })

    const result = await duplicateQuote(quoteId)

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('Unable') })
  })

  it('rejects quote updates without an id before touching Supabase', async () => {
    const result = await updateQuote(quoteInput)

    expect(result).toEqual({ ok: false, error: 'Quote id is required' })
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('requires an observed version before updating in every environment', async () => {
    const { from, rpc } = persistenceFixture()
    expect(await updateQuote({ ...quoteInput, id: quoteId, expectedVersion: undefined }))
      .toEqual({ ok: false, error: 'Quote version is required. Refresh and try again.' })
    expect(from).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('rejects Jobber snapshot refresh without an id before touching Supabase', async () => {
    const result = await refreshJobberQuoteSnapshot(' ')

    expect(result).toEqual({ ok: false, error: 'Quote id is required' })
    expect(mocks.createClient).not.toHaveBeenCalled()
  })


  it('rejects snapshot refresh for missing and unlinked quotes', async () => {
    persistenceFixture(null)
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(false)
    persistenceFixture()
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(false)
    expect(mocks.fetchJobberQuote).not.toHaveBeenCalled()
  })

  it.each([['changed', changedJobberSnapshot], ['unchanged', previousJobberSnapshot]] as const)('stores %s snapshot metadata using the versioned result RPC', async (status, fresh) => {
    const { rpc, quote } = persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id', jobber_snapshot: previousJobberSnapshot })
    mocks.mapJobberQuoteToDraft.mockReturnValueOnce(fresh)
    expect(await refreshJobberQuoteSnapshot(quoteId)).toEqual({ ok: true, data: { id: quoteId, status } })
    expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', expect.objectContaining({ target_quote_id: quoteId, expected_version: 1,
      changes: expect.objectContaining({ jobber_snapshot: fresh, jobber_snapshot_change_status: status }),
    }))
    expect(quote.is).toHaveBeenCalledWith('deleted_at', null)
  })

  it('refreshes snapshots against the shared token owner', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    mocks.fetchJobberQuote.mockRejectedValueOnce(new mocks.JobberApiError('expired', 401))
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(true)
    expect(mocks.refreshSharedJobberConnectionToken).toHaveBeenCalledWith('refresh-token', expect.any(Object), 'user-1')
    expect(mocks.fetchJobberQuoteJobs).toHaveBeenCalledWith('jobber-quote-id', expect.objectContaining({ accessToken: 'refreshed-access-token' }), true)
  })

  const refreshedJobs = { nodes: [{
    id: 'job-1', jobNumber: 12, title: 'Painting', jobStatus: 'ACTIVE', jobberWebUri: 'https://secure.getjobber.com/jobs/12',
    expenses: { nodes: [{ id: 'expense-1', title: 'Paint', description: null, date: '2026-11-12', total: 25.5,
      enteredBy: null, paidBy: null, reimbursableTo: null }] },
  }] }

  it('includes refreshed jobs and expenses in the saved snapshot and profit calculation', async () => {
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id', jobber_snapshot: previousJobberSnapshot })
    const actualMapper = await vi.importActual<typeof import('@/lib/jobber/mapper')>('@/lib/jobber/mapper')
    mocks.mapJobberQuoteToDraft.mockImplementationOnce(actualMapper.mapJobberQuoteToDraft)
    mocks.fetchJobberQuote.mockResolvedValueOnce({
      id: 'jobber-quote-id', quoteNumber: '3535', title: null, message: null, createdAt: '2026-11-12',
      jobberWebUri: previousJobberSnapshot.sourceUrl, client: null, property: null,
      lineItems: { nodes: previousJobberSnapshot.productsAndServices.map(line => ({ ...line, linkedProductOrService: null })) },
    })
    mocks.fetchJobberQuoteJobs.mockResolvedValueOnce(refreshedJobs)
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(true)
    expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', expect.objectContaining({ changes: expect.objectContaining({
      jobber_snapshot: expect.objectContaining({
        jobExpenses: [expect.objectContaining({ jobId: 'job-1', expenses: [expect.objectContaining({ total: 25.5 })] })],
        jobExpensesError: null,
        financialSummary: { quoteTotal: 100, expensesTotal: 25.5, profit: 74.5, profitMarginPercent: 74.5 },
      }),
    }) }))
  })

  it.each(['request', 'retry', 'token refresh'] as const)('keeps saved expenses when the jobs %s fails', async failure => {
    const jobExpenses = [{ jobId: 'old-job', jobNumber: 10, jobTitle: '', jobStatus: 'ACTIVE', jobUrl: '',
      expenses: [{ id: 'old-cost', title: 'Saved paint', description: '', date: '2026-11-11', total: 40,
        enteredBy: null, paidBy: null, reimbursableTo: null }] }]
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id', jobber_snapshot: { ...previousJobberSnapshot, jobExpenses } })
    mocks.mapJobberQuoteToDraft.mockReturnValueOnce(changedJobberSnapshot)
    mocks.fetchJobberQuoteJobs.mockRejectedValueOnce(failure === 'request' ? new Error('private detail') : new mocks.JobberApiError('private detail', 401))
    if (failure === 'retry') mocks.fetchJobberQuoteJobs.mockRejectedValueOnce(new mocks.JobberApiError('still expired', 401))
    if (failure === 'token refresh') mocks.refreshSharedJobberConnectionToken.mockRejectedValueOnce(new Error('private token error'))
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(true)
    expect(mocks.fetchJobberQuoteJobs).toHaveBeenCalledTimes(failure === 'retry' ? 2 : 1)
    expect(mocks.refreshSharedJobberConnectionToken).toHaveBeenCalledTimes(failure === 'request' ? 0 : 1)
    expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', expect.objectContaining({ changes: expect.objectContaining({
      jobber_snapshot: expect.objectContaining({ jobExpenses,
        jobExpensesError: 'Job expenses could not be refreshed from Jobber. Showing the last saved expenses.',
        financialSummary: { quoteTotal: 180, expensesTotal: 40, profit: 140, profitMarginPercent: 77.8 },
      }), jobber_snapshot_refresh_error: null,
    }) }))
  })

  it('refreshes once and retries a 401 from the jobs read with the new token', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    mocks.fetchJobberQuoteJobs.mockRejectedValueOnce(new mocks.JobberApiError('expired', 401)).mockResolvedValueOnce(refreshedJobs)
    expect((await refreshJobberQuoteSnapshot(quoteId)).ok).toBe(true)
    expect(mocks.refreshSharedJobberConnectionToken).toHaveBeenCalledTimes(1)
    expect(mocks.fetchJobberQuote).toHaveBeenCalledTimes(1)
    expect(mocks.fetchJobberQuoteJobs).toHaveBeenNthCalledWith(2, 'jobber-quote-id', expect.objectContaining({ accessToken: 'refreshed-access-token' }), true)
    expect(mocks.mapJobberQuoteToDraft).toHaveBeenCalledWith(expect.objectContaining({ jobs: refreshedJobs }))
  })

  it('rejects Job-sourced snapshots without calling Jobber or writing a refresh error', async () => {
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id', jobber_snapshot: { ...previousJobberSnapshot, sourceType: 'job' } })
    expect(await refreshJobberQuoteSnapshot(quoteId)).toEqual({ ok: false, error: 'This quote was loaded from a Jobber Job. Use Refresh from Jobber on the Edit page.' })
    expect(mocks.fetchJobberQuote).not.toHaveBeenCalled()
    expect(mocks.fetchJobberQuoteJobs).not.toHaveBeenCalled()
    expect(mocks.getUsableSharedJobberConnectionToken).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('fails clearly when the shared token owner cannot be resolved', async () => {
    persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    mocks.getUsableSharedJobberConnectionToken.mockResolvedValueOnce({ accessToken: 'token', refreshToken: 'refresh' })
    mocks.fetchJobberQuote.mockRejectedValueOnce(new mocks.JobberApiError('expired', 401))
    expect(await refreshJobberQuoteSnapshot(quoteId)).toMatchObject({ ok: false, error: expect.stringMatching(/^Unable to refresh the Jobber quote\. Check the Jobber connection and try again\. \(Ref: [a-f0-9]{12}\)$/) })
  })

  it('stores refresh errors with the original version and rejects late success results', async () => {
    const { rpc } = persistenceFixture({ ...quoteRow, jobber_quote_id: 'jobber-quote-id' })
    mocks.fetchJobberQuote.mockRejectedValueOnce(new Error('Jobber timeout'))
    expect(await refreshJobberQuoteSnapshot(quoteId)).toEqual({ ok: false, error: expect.stringMatching(/^Unable to refresh the Jobber quote\. Check the Jobber connection and try again\. \(Ref: [a-f0-9]{12}\)$/) })
    expect(rpc).toHaveBeenCalledWith('apply_quote_jobber_result', { target_quote_id: quoteId, expected_version: 1, changes: { jobber_snapshot_refresh_error: expect.stringMatching(/^Unable to refresh the Jobber quote\. Check the Jobber connection and try again\. \(Ref: [a-f0-9]{12}\)$/) } })
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'QUOTE_DELETED' } })
    expect(await refreshJobberQuoteSnapshot(quoteId)).toMatchObject({ ok: false, error: expect.stringContaining('Trash') })
  })

  it('keeps the legacy delete action safe and requires a version', async () => {
    const { rpc, from } = persistenceFixture()
    expect((await deleteQuote(quoteId)).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
    expect(await deleteQuote(quoteId, 1)).toEqual({ ok: true, data: { id: quoteId } })
    expect(rpc).toHaveBeenCalledWith('soft_delete_quote', { target_quote_id: quoteId, expected_version: 1 })
    expect(from).not.toHaveBeenCalled()
    mocks.requireAllowedUser.mockResolvedValueOnce({ ok: false, error: 'Admin access required' })
    expect((await deleteQuote(quoteId, 1)).ok).toBe(false)
  })

  it('searches the lightweight overview by human-readable Jobber quote number', async () => {
    const searchBuilder = createThenableBuilder({ data: [quoteRow], error: null })
    mocks.createClient.mockResolvedValueOnce({
      from: vi.fn(() => searchBuilder),
    })

    const result = await searchQuotes('# 3535')

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data[0].items).toEqual([])
      expect(result.data[0].options).toEqual([])
      expect(result.data[0].priceRevisions).toEqual([])
      expect(result.data[0].jobberSaveMode).toBe('priced_line_items')
      expect(result.data[0].createdByName).toBeNull()
      expect(result.data[0].createdByEmail).toBeNull()
    }
    expect(searchBuilder.or).toHaveBeenCalledWith(
      'customer_name.ilike."%3535%",customer_address.ilike."%3535%",jobber_quote_id.ilike."%3535%",jobber_snapshot->>quoteNumber.ilike."%3535%"'
    )
    expect(searchBuilder.ilike).not.toHaveBeenCalled()
    expect(searchBuilder.limit).toHaveBeenCalledWith(100)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('preserves punctuation when building the overview search filter', async () => {
    const searchBuilder = createThenableBuilder({ data: [quoteRow], error: null })
    mocks.createClient.mockResolvedValueOnce({
      from: vi.fn(() => searchBuilder),
    })

    await searchQuotes('Unit #5, 12.5 Main St')

    expect(searchBuilder.or).toHaveBeenCalledWith(
      'customer_name.ilike."%Unit #5, 12.5 Main St%",customer_address.ilike."%Unit #5, 12.5 Main St%",jobber_quote_id.ilike."%Unit #5, 12.5 Main St%",jobber_snapshot->>quoteNumber.ilike."%Unit #5, 12.5 Main St%"'
    )
  })

  it('treats Postgres ILIKE metacharacters as literal search text', async () => {
    const cases = [
      { query: '100% Painting', escaped: '100\\\\% Painting' },
      { query: 'A_B', escaped: 'A\\\\_B' },
      { query: 'A\\B', escaped: 'A\\\\\\\\B' },
    ]

    for (const testCase of cases) {
      const searchBuilder = createThenableBuilder({ data: [quoteRow], error: null })
      mocks.createClient.mockResolvedValueOnce({
        from: vi.fn(() => searchBuilder),
      })

      await searchQuotes(testCase.query)

      expect(searchBuilder.or).toHaveBeenCalledWith(
        expect.stringContaining(`customer_name.ilike."%${testCase.escaped}%"`)
      )
    }
  })

  it('treats the PostgREST asterisk wildcard alias as literal search text', async () => {
    const searchBuilder = createThenableBuilder({ data: [quoteRow], error: null })
    mocks.createClient.mockResolvedValueOnce({
      from: vi.fn(() => searchBuilder),
    })

    await searchQuotes('A*B')

    expect(searchBuilder.or).toHaveBeenCalledWith(
      'customer_name.imatch.".*A\\\\*B.*",customer_address.imatch.".*A\\\\*B.*",jobber_quote_id.imatch.".*A\\\\*B.*",jobber_snapshot->>quoteNumber.imatch.".*A\\\\*B.*"'
    )
  })

  it('returns Supabase errors when quote search fails', async () => {
    const searchBuilder = createThenableBuilder({ data: null, error: new Error('quote search failed') })
    mocks.createClient.mockResolvedValueOnce({
      from: vi.fn(() => searchBuilder),
    })

    const result = await searchQuotes()

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Unable to complete this request\. Please try again\. \(Ref: [a-f0-9]{12}\)$/) })
    expect(searchBuilder.or).not.toHaveBeenCalled()
  })

  it('falls back to the list query shape when quote options are not migrated yet', async () => {
    const detailBuilder = createSelectSingleBuilder({
      data: null,
      error: { message: "Could not find a relationship between 'quotes' and 'quote_options'" },
    })
    const fallbackBuilder = createSelectSingleBuilder({ data: quoteRow, error: null })
    const from = vi.fn(() => from.mock.calls.length === 1 ? detailBuilder : fallbackBuilder)
    mocks.createClient.mockResolvedValueOnce({ from })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.id).toBe(quoteId)
      expect(result.data?.items).toHaveLength(1)
      expect(result.data?.jobberQuoteLines[0].name).toBe('Public painting service')
      expect(result.data?.createdByName).toBe('Mia Kang')
      expect(result.data?.priceRevisions?.[0]).toEqual(expect.objectContaining({
        revisionNumber: 1,
        eventType: 'created',
        previousFinalTotal: null,
        newFinalTotal: '561.00',
        changedByName: 'Mia Kang',
        changedByEmail: 'owner@example.com',
      }))
    }
  })

  it('requests every field needed to map quote detail without wildcard selects', async () => {
    const detailBuilder = createSelectSingleBuilder({ data: quoteRow, error: null })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    await getQuote(quoteId)

    expect(detailBuilder.select).toHaveBeenCalledWith([
      'id',
      'version',
      'customer_name',
      'customer_address',
      'jobber_quote_id',
      'jobber_snapshot',
      'jobber_save_mode',
      'jobber_sync_status',
      'jobber_last_synced_at',
      'jobber_sync_error',
      'jobber_snapshot_refreshed_at',
      'jobber_snapshot_change_status',
      'jobber_snapshot_change_summary',
      'jobber_snapshot_refresh_error',
      'area_sqft',
      'work_type',
      'working_days',
      'labour_per_day',
      'formula1_total',
      'formula2_total',
      'formula3_total',
      'formula4_total',
      'formula5_total',
      'selected_min',
      'selected_max',
      'interior_selected_min',
      'interior_selected_max',
      'exterior_selected_min',
      'exterior_selected_max',
      'roof_selected_min',
      'roof_selected_max',
      'subtotal',
      'final_total',
      'pricing_settings_snapshot',
      'paint_comparisons',
      'created_by',
      'created_at',
      'quote_items(id, quote_id, logical_key, timber_role, product_id, product_name_snapshot, memo, market_price_snapshot, actual_price_snapshot, quantity, working_days, labour_per_day, area_id, area_name_snapshot, area_scope_snapshot, is_custom, position)',
      'quote_options(id, quote_id, title, working_days, labour_per_day, material_market, material_actual, formula1_total, formula2_total, formula3_total, formula4_total, formula5_total, selected_min, selected_max, subtotal, final_total, position, quote_option_items(id, option_id, product_id, product_name_snapshot, memo, market_price_snapshot, actual_price_snapshot, quantity, working_days, labour_per_day, area_id, area_name_snapshot, area_scope_snapshot, is_custom, position))',
      'jobber_quote_lines(id, quote_id, optional, recommended, selected, optional_write_policy, recommended_write_policy, paint_comparison_key, kind, name, description, quantity, unit_price, total_price, taxable, client_visible, jobber_line_item_id, linked_product_or_service_id, position, created_at, updated_at)',
      'quote_memos(id, quote_id, body, position, created_by, created_at, updated_at)',
      'quote_price_revisions(id, quote_id, revision_number, event_type, previous_subtotal, previous_final_total, new_subtotal, new_final_total, previous_jobber_lines_total, new_jobber_lines_total, previous_options_subtotal, new_options_subtotal, previous_options_final_total, new_options_final_total, changed_by, changed_at)',
    ].join(', '))
  })

  it('reuses the allowed user profile for current-user quote details without an Auth Admin lookup', async () => {
    mocks.requireAllowedUser.mockResolvedValueOnce({
      ok: true,
      user: {
        id: 'user-1',
        email: 'owner@example.com',
        userMetadata: { full_name: 'Mia Direct' },
        appMetadata: {},
      },
    })
    const detailBuilder = createSelectSingleBuilder({ data: quoteRow, error: null })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.createdByName).toBe('Mia Direct')
      expect(result.data?.priceRevisions[0]?.changedByName).toBe('Mia Direct')
    }
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('loads non-current quote detail users in one authenticated app-profile query', async () => {
    mocks.requireAllowedUser.mockResolvedValueOnce({
      ok: true,
      user: {
        id: 'user-1',
        email: 'owner@example.com',
        userMetadata: { full_name: 'Mia Direct' },
        appMetadata: {},
      },
    })
    const detailBuilder = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        quote_price_revisions: [
          ...quoteRow.quote_price_revisions,
          {
            ...quoteRow.quote_price_revisions[0],
            id: '00000000-0000-4000-8000-000000000602',
            revision_number: 2,
            event_type: 'updated',
            changed_by: 'user-2',
          },
          {
            ...quoteRow.quote_price_revisions[0],
            id: '00000000-0000-4000-8000-000000000603',
            revision_number: 3,
            event_type: 'updated',
            changed_by: 'user-3',
          },
        ],
      },
      error: null,
    })
    const profileQuery = createThenableBuilder({
      data: [
        { id: 'user-2', email: 'two@example.com', display_name: 'User Two', role: 'admin' },
        { id: 'user-3', email: 'three@example.com', display_name: 'User Three', role: 'supervisor' },
      ],
      error: null,
    })
    mocks.createClient
      .mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })
      .mockResolvedValueOnce({ from: vi.fn(() => profileQuery) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.priceRevisions[1]?.changedByName).toBe('User Two')
      expect(result.data?.priceRevisions[2]?.changedByName).toBe('User Three')
    }
    expect(profileQuery.in).toHaveBeenCalledWith('id', ['user-2', 'user-3'])
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('uses Auth Admin only for quote detail users absent from active app profiles', async () => {
    mocks.requireAllowedUser.mockResolvedValueOnce({
      ok: true,
      user: {
        id: 'user-1',
        email: 'owner@example.com',
        userMetadata: { full_name: 'Mia Direct' },
        appMetadata: {},
      },
    })
    const getUserById = vi.fn(async (userId: string) => ({
      data: {
        user: {
          id: userId,
          email: 'legacy@example.com',
          user_metadata: { full_name: 'Legacy Estimator' },
          app_metadata: {},
        },
      },
      error: null,
    }))
    mocks.createServiceClient.mockResolvedValueOnce({ auth: { admin: { getUserById } } })
    const detailBuilder = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        quote_price_revisions: [
          ...quoteRow.quote_price_revisions,
          {
            ...quoteRow.quote_price_revisions[0],
            id: '00000000-0000-4000-8000-000000000602',
            revision_number: 2,
            event_type: 'updated',
            changed_by: 'user-2',
          },
          {
            ...quoteRow.quote_price_revisions[0],
            id: '00000000-0000-4000-8000-000000000603',
            revision_number: 3,
            event_type: 'updated',
            changed_by: 'user-3',
          },
        ],
      },
      error: null,
    })
    const profileQuery = createThenableBuilder({
      data: [
        { id: 'user-2', email: 'two@example.com', display_name: 'User Two', role: 'admin' },
      ],
      error: null,
    })
    mocks.createClient
      .mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })
      .mockResolvedValueOnce({ from: vi.fn(() => profileQuery) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.createdByName).toBe('Mia Direct')
      expect(result.data?.priceRevisions[1]?.changedByName).toBe('User Two')
      expect(result.data?.priceRevisions[2]?.changedByName).toBe('Legacy Estimator')
    }
    expect(profileQuery.in).toHaveBeenCalledWith('id', ['user-2', 'user-3'])
    expect(getUserById).toHaveBeenCalledTimes(1)
    expect(getUserById).toHaveBeenCalledWith('user-3')
  })

  it('normalizes numeric Supabase decimal values before sending quote data to the edit form', async () => {
    const detailBuilder = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        working_days: 3,
        labour_per_day: 3,
        formula1_total: 1599,
        subtotal: 1599,
        final_total: 1758.9,
        quote_items: [
          {
            ...quoteRow.quote_items[0],
            market_price_snapshot: 99,
            actual_price_snapshot: 99,
            quantity: 1,
            working_days: 3,
            labour_per_day: 3,
          },
        ],
        jobber_quote_lines: [
          {
            ...quoteRow.jobber_quote_lines[0],
            quantity: 1,
            unit_price: 1281.88,
            total_price: 1281.88,
          },
        ],
        quote_options: [
          {
            id: '00000000-0000-4000-8000-000000000401',
            quote_id: quoteId,
            title: 'Option 1',
            working_days: 1,
            labour_per_day: 2,
            material_market: 50,
            material_actual: 45,
            formula1_total: 500,
            formula2_total: 510,
            formula3_total: 520,
            formula4_total: 530,
            formula5_total: 540,
            selected_min: 1,
            selected_max: 1,
            subtotal: 500,
            final_total: 550,
            position: 0,
            quote_option_items: [
              {
                ...quoteRow.quote_items[0],
                option_id: '00000000-0000-4000-8000-000000000401',
                market_price_snapshot: 50,
                actual_price_snapshot: 45,
                quantity: 1,
                working_days: 1,
                labour_per_day: 2,
              },
            ],
          },
        ],
      },
      error: null,
    })

    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok && result.data) {
      expect(result.data.workingDays).toBe('3.00')
      expect(result.data.labourPerDay).toBe('9.00')
      expect(result.data.items[0].marketPriceSnapshot).toBe('99.00')
      expect(result.data.items[0].quantity).toBe('1.00')
      expect(result.data.items[0].workingDays).toBe('3.00')
      expect(result.data.jobberQuoteLines[0].unitPrice).toBe('1281.88')
      expect(result.data.options[0].items[0].marketPriceSnapshot).toBe('50.00')
      expect(result.data.options[0].items[0].labourPerDay).toBe('2.00')
    }
  })

  it('loads main and option material memos from saved quote item snapshots', async () => {
    const optionId = '00000000-0000-4000-8000-000000000401'
    const detailBuilder = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        quote_items: [{
          ...quoteRow.quote_items[0],
          memo: 'Main material memo',
        }],
        quote_options: [{
          id: optionId,
          quote_id: quoteId,
          title: 'Option 1',
          working_days: '1.00',
          labour_per_day: '1.00',
          material_market: '50.00',
          material_actual: '45.00',
          formula1_total: '550.00',
          formula2_total: '650.00',
          formula3_total: '700.00',
          formula4_total: '500.00',
          formula5_total: '525.00',
          selected_min: 1,
          selected_max: 1,
          subtotal: '550.00',
          final_total: '605.00',
          position: 0,
          quote_option_items: [{
            ...quoteRow.quote_items[0],
            option_id: optionId,
            memo: 'Option material memo',
          }],
        }],
      },
      error: null,
    })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok && result.data) {
      expect(result.data.items[0].memo).toBe('Main material memo')
      expect(result.data.options[0].items[0].memo).toBe('Option material memo')
    }
  })

  it('fills missing pricing snapshot fields for legacy quotes', async () => {
    const legacyPricingSettingsSnapshot = {
      f1LabourRate: 500,
      f2LabourRate: 460,
      f3LabourRate: 460,
      f4LabourRate: 380,
      f5LabourRate: 380,
      f2Margin: 0.3,
      f3Margin: 0.3,
      f4Margin: 0.25,
      f5Margin: 0.25,
    }
    const detailBuilder = createSelectSingleBuilder({
      data: {
        ...quoteRow,
        pricing_settings_snapshot: legacyPricingSettingsSnapshot,
      },
      error: null,
    })

    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.pricingSettingsSnapshot).toEqual({
        ...legacyPricingSettingsSnapshot,
        roofLabourRate: 700,
      })
    }
  })

  it('falls back without memos while preserving detail child relations when quote memos are not migrated yet', async () => {
    const detailBuilder = createSelectSingleBuilder({
      data: null,
      error: { message: "Could not find a relationship between 'quotes' and 'quote_memos'" },
    })
    const fallbackBuilder = createSelectSingleBuilder({
      data: { ...quoteRow, quote_memos: undefined },
      error: null,
    })
    const from = vi.fn(() => from.mock.calls.length === 1 ? detailBuilder : fallbackBuilder)
    mocks.createClient.mockResolvedValueOnce({ from })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    const fallbackSelect = fallbackBuilder.select.mock.calls[0]?.[0]
    expect(fallbackSelect).not.toContain('*')
    expect(fallbackSelect).not.toContain('quote_memos(')
    expect(fallbackSelect).toContain('quote_items(id, quote_id')
    expect(fallbackSelect).toContain('quote_price_revisions(id, quote_id')
    if (result.ok) {
      expect(result.data?.jobberQuoteLines[0].name).toBe('Public painting service')
      expect(result.data?.memos).toEqual([])
    }
  })

  it('derives displayed labour totals from saved material rows when loading older quotes', async () => {
    const olderQuoteRow = {
      ...quoteRow,
      working_days: '999.00',
      labour_per_day: '999.00',
      quote_items: [
        {
          ...quoteRow.quote_items[0],
          working_days: '0.50',
          labour_per_day: '1.00',
          position: 0,
        },
        {
          ...quoteRow.quote_items[0],
          id: '00000000-0000-4000-8000-000000000202',
          product_name_snapshot: 'Second saved row',
          working_days: '0.50',
          labour_per_day: '1.00',
          position: 1,
        },
      ],
    }
    const detailBuilder = createSelectSingleBuilder({ data: olderQuoteRow, error: null })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data?.workingDays).toBe('1.00')
      expect(result.data?.labourPerDay).toBe('1.00')
    }
  })

  it('returns non-migration Supabase errors when quote detail loading fails', async () => {
    const detailBuilder = createSelectSingleBuilder({
      data: null,
      error: { message: 'quote detail failed' },
    })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^Unable to complete this request\. Please try again\. \(Ref: [a-f0-9]{12}\)$/) })
  })

  it('returns null data when quote detail lookup finds no rows', async () => {
    const detailBuilder = createSelectSingleBuilder({
      data: null,
      error: {
        code: 'PGRST116',
        message: 'JSON object requested, multiple (or no) rows returned',
      },
    })
    mocks.createClient.mockResolvedValueOnce({ from: vi.fn(() => detailBuilder) })

    const result = await getQuote(quoteId)

    expect(result).toEqual({ ok: true, data: null })
  })
})
