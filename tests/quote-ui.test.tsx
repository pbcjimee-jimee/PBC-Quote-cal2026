import { act, createElement } from 'react'
import type { Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import Decimal from 'decimal.js'
import { describe, expect, it, vi } from 'vitest'
import { CustomerPanel, JobberQuoteSummary } from '@/components/quote-form/customer-panel'
import { FinalSummary } from '@/components/quote-form/final-summary'
import { FormulaResults } from '@/components/quote-form/formula-results'
import { AreaPickerDropdown, MaterialRow, updateMaterialRrp } from '@/components/quote-form/material-row'
import { MaterialsPanel, assignMaterialToActiveArea } from '@/components/quote-form/materials-panel'
import { OptionTotalsSummary } from '@/components/quote-form/option-totals-summary'
import { QuoteOptionsPanel } from '@/components/quote-form/quote-options-panel'
import {
  getQuoteUnexpectedSaveErrorMessage,
  getQuoteNavigationGuardTarget,
  importJobberOptionCandidateIntoOptions,
  getNextDeletedJobberLineItemIds,
  QuoteForm,
  shouldRunDraftGuard,
} from '@/components/quote-form/quote-form'
import { JobberOptionImport } from '@/components/quote-form/jobber-option-import'
import { buildQuoteSavePayload, calculateJobberSyncPreview, saveQuoteFormPayload } from '@/components/quote-form/quote-save-payload'
import { createEmptyQuoteFormDraft, parseQuoteFormDraft, sanitizeQuoteFormDraftForStorage } from '@/components/quote-form/quote-draft'
import { calculateMainQuoteTotals, type AreaSubtotalBreakdown } from '@/components/quote-form/quote-calculation-totals'
import { calculateQuoteOptionTotals } from '@/components/quote-form/quote-option-totals'
import { createProductMaterialItem } from '@/components/quote-form/material-item-factory'
import type { QuoteOptionItem } from '@/components/quote-form/types'
import type { JobberOptionImportCandidate } from '@/components/quote-form/jobber-option-mapping'
import { QuoteDetailView } from '@/components/quote-detail/quote-detail-view'
import { OverviewQuoteRow, QuoteCard } from '@/components/quote-list/quote-card'
import { MonthFilterSelect } from '@/components/quote-list/month-filter-select'
import { getMonthFilterHref, groupQuotesByYearMonth, filterQuotesByMonth } from '@/app/(app)/quotes/page'
import type { QuoteRecord } from '@/lib/dev-data'
import { createQuote, updateQuote } from '@/lib/actions/quotes'
import { installTestDom, type TestElement } from '@/tests/helpers/test-dom'

const routerPushMock = vi.hoisted(() => vi.fn())
const routerPrefetchMock = vi.hoisted(() => vi.fn())
const resolveQuoteProductPricesMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/actions/jobber-sync-recovery', () => ({
  getJobberSyncRecovery: vi.fn(),
  recoverJobberQuoteSync: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: routerPushMock,
    prefetch: routerPrefetchMock,
  }),
}))

vi.mock('@/lib/actions/quotes', () => ({
  createQuote: vi.fn(),
  refreshJobberQuoteSnapshot: vi.fn(),
  retryJobberQuoteSync: vi.fn(),
  updateQuote: vi.fn(),
}))

vi.mock('@/lib/actions/jobber-sync', () => ({
  getJobberSyncState: vi.fn(),
  checkJobberQuoteSync: vi.fn(),
}))

vi.mock('@/lib/actions/products', async () => {
  const actual = await vi.importActual<typeof import('@/lib/actions/products')>('@/lib/actions/products')
  return {
    ...actual,
    resolveQuoteProductPrices: resolveQuoteProductPricesMock,
  }
})

describe('quote form pricing UI', () => {
  it('shows saved snapshot truncation warnings on the detail page', () => {
    const warnings = ['Only the first 100 line items were loaded from Jobber.', 'Only the first 5 jobs were loaded from Jobber.', 'Only the first 25 expenses were loaded for Job #42; totals may be incomplete.']
    const jobberSnapshot = {
      jobberQuoteId: 'jobber-1', sourceType: 'quote' as const, quoteNumber: '123', createdAt: '2026-11-12',
      customerName: 'Customer', customerAddress: '', workType: '', areaSqft: null, customerType: '', sourceUrl: '',
      productsAndServices: [], jobExpenses: [], jobExpensesError: null, loadWarnings: warnings,
      financialSummary: { quoteTotal: 0, expensesTotal: 0, profit: 0, profitMarginPercent: null },
    }
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: { ...quoteRecord, jobberSnapshot } }))
    for (const warning of warnings) {
      expect(markup).toContain(`<p class="pbc-alert pbc-alert--warning" role="status">${warning}</p>`)
    }
  })
  const quoteRecord: QuoteRecord = {
    id: 'quote-id-1',
    version: 1,
    customerName: 'Jane Customer',
    customerAddress: '10 Main St',
    jobberQuoteId: 'encoded-quote-id',
    jobberSaveMode: 'priced_line_items',
    jobberSyncStatus: 'not_synced',
    jobberLastSyncedAt: null,
    jobberSyncError: null,
    jobberSnapshotRefreshedAt: null,
    jobberSnapshotChangeStatus: 'unknown',
    jobberSnapshotChangeSummary: [],
    jobberSnapshotRefreshError: null,
    areaSqft: null,
    workType: 'Exterior',
    workingDays: '5.00',
    labourPerDay: '2.00',
    formula1Total: '2500.00',
    formula2Total: '2600.00',
    formula3Total: '2700.00',
    formula4Total: '2400.00',
    formula5Total: '2450.00',
    selectedMin: 4,
    selectedMax: 3,
    subtotal: '2550.00',
    finalTotal: '2550.00',
    pricingSettingsSnapshot: {
      f1LabourRate: 500,
      f2LabourRate: 460,
      f3LabourRate: 460,
      f4LabourRate: 380,
      f5LabourRate: 380,
      roofLabourRate: 700,
      f2Margin: 0.3,
      f3Margin: 0.3,
      f4Margin: 0.25,
      f5Margin: 0.3,
    },
    createdAt: '2026-05-14T00:00:00Z',
    createdBy: 'user-1',
    createdByName: 'Mia Kang',
    createdByEmail: 'mia@example.com',
    items: [],
    jobberQuoteLines: [],
    options: [],
    memos: [],
    priceRevisions: [],
    jobberSnapshot: null,
  }

  const jobberOptionCandidate: JobberOptionImportCandidate = {
    id: 'heading-1|line-1',
    title: 'Option 1',
    sourceLineIds: ['heading-1', 'line-1'],
    total: 450.25,
    lines: [
      {
        id: 'line-1',
        name: 'Garage repaint',
        category: 'SERVICE',
        description: '',
        quantity: 1,
        unitPrice: 450.25,
        totalPrice: 450.25,
        linkedName: null,
        textOnly: false,
      },
    ],
  }

  function renderQuoteOptionsPanel(
    canCopyMaterials: boolean,
    options: { isCopyingMaterials?: boolean; copyMaterialsError?: string | null } = {}
  ) {
    return renderToStaticMarkup(
      createElement(QuoteOptionsPanel, {
        options: [],
        optionTotals: {},
        areas: [],
        canCopyMaterials,
        isCopyingMaterials: options.isCopyingMaterials ?? false,
        copyMaterialsError: options.copyMaterialsError ?? null,
        onCopyMaterials: () => undefined,
        onAddOption: () => undefined,
        onChangeOption: () => undefined,
        onRemoveOption: () => undefined,
      })
    )
  }

  it('disables Materials copy when Main Materials is empty', () => {
    const markup = renderQuoteOptionsPanel(false)
    const copyButton = markup.match(/<button[^>]*>Copy Materials to Option<\/button>/)?.[0]

    expect(copyButton).toBeDefined()
    expect(copyButton).toContain('disabled=""')
    expect(copyButton).toContain('aria-describedby="materials-copy-unavailable"')
    expect(markup).toContain('id="materials-copy-unavailable"')
    expect(markup).toContain('>Add at least one material first.</p>')
  })

  it('enables Materials copy when Main Materials contains any row', () => {
    const markup = renderQuoteOptionsPanel(true)
    const copyButton = markup.match(/<button[^>]*>Copy Materials to Option<\/button>/)?.[0]

    expect(copyButton).toBeDefined()
    expect(copyButton).not.toContain('disabled')
  })

  it('disables Materials copy during trusted-price lookup without showing the empty-state hint', () => {
    const markup = renderQuoteOptionsPanel(true, { isCopyingMaterials: true })
    const copyButton = markup.match(/<button[^>]*>Copy Materials to Option<\/button>/)?.[0]

    expect(copyButton).toContain('disabled=""')
    expect(copyButton).toContain('aria-busy="true"')
    expect(markup).not.toContain('Add at least one material first.')
  })

  it('shows a trusted-price lookup error beside the copy action', () => {
    const markup = renderQuoteOptionsPanel(true, { copyMaterialsError: 'Catalog lookup failed.' })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('Catalog lookup failed.')
  })

  it('enables copying Main Materials without any public price lines', () => {
    const markup = renderToStaticMarkup(createElement(QuoteForm, {
      settings: quoteRecord.pricingSettingsSnapshot,
      areas: [],
      productServices: [],
      quoteLineTemplates: [],
      initialQuote: {
        ...quoteRecord,
        items: [{
          id: 'main-material-1',
          quoteId: quoteRecord.id,
          productId: null,
          productNameSnapshot: 'Main material',
          marketPriceSnapshot: '1250.00',
          actualPriceSnapshot: '1000.00',
          quantity: '1',
          workingDays: '0',
          labourPerDay: '0',
          areaId: null,
          areaNameSnapshot: null,
          areaScopeSnapshot: null,
          isCustom: true,
          position: 0,
        }],
        jobberQuoteLines: [],
      },
    }))
    const copyButton = markup.match(/<button[^>]*>Copy Materials to Option<\/button>/)?.[0]

    expect(copyButton).toBeDefined()
    expect(copyButton).not.toContain('disabled')
  })

  it('keeps Materials copy disabled when only public price lines exist', () => {
    const markup = renderToStaticMarkup(createElement(QuoteForm, {
      settings: quoteRecord.pricingSettingsSnapshot,
      areas: [],
      productServices: [],
      quoteLineTemplates: [],
      initialQuote: {
        ...quoteRecord,
        items: [],
        jobberQuoteLines: [{
          id: 'public-line-1',
          quoteId: quoteRecord.id,
          kind: 'line_item',
          name: 'Public price only',
          description: '',
          quantity: '1.00',
          unitPrice: '1250.00',
          totalPrice: '1250.00',
          taxable: true,
          clientVisible: true,
          jobberLineItemId: null,
          linkedProductOrServiceId: null,
          position: 0,
          createdAt: '2026-08-26T00:00:00.000Z',
          updatedAt: '2026-08-26T00:00:00.000Z',
        }],
      },
    }))
    const copyButton = markup.match(/<button[^>]*>Copy Materials to Option<\/button>/)?.[0]

    expect(copyButton).toBeDefined()
    expect(copyButton).toContain('disabled=""')
  })

  it('appends fresh expanded Options without changing the public price list or main subtotal', async () => {
    resolveQuoteProductPricesMock.mockReset()
    resolveQuoteProductPricesMock.mockResolvedValue({
      ok: true,
      data: [{
        productId: '00000000-0000-4000-8000-000000000001',
        trustedPrice: '150.00',
      }],
    })
    const { cleanup, document: testDocument } = installTestDom()
    Object.assign(window, {
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      history: { pushState: () => undefined },
      location: { protocol: 'http:', href: 'http://localhost/quotes/quote-id-1/edit' },
      setTimeout: globalThis.setTimeout.bind(globalThis),
    })
    const container = testDocument.createElement('div')
    testDocument.body.appendChild(container)
    let root: Root | null = null

    function findByClass(className: string): TestElement | undefined {
      return [...container.querySelectorAll('div'), ...container.querySelectorAll('section')].find((element) => (
        element.getAttribute('class')?.split(' ').includes(className)
      ))
    }

    function getOptionCards(): TestElement[] {
      return container.querySelectorAll('div').filter((element) => (
        element.getAttribute('class')?.split(' ').includes('pbc-optioncard')
      ))
    }

    function findCopyButton(): TestElement | undefined {
      return container.querySelectorAll('button').find((button) => (
        button.textContent === 'Copy Materials to Option'
      ))
    }

    function getPublicLineSnapshot(publicLineList: TestElement | undefined) {
      return {
        inputs: publicLineList?.querySelectorAll('input').map((input) => ({
          id: input.getAttribute('id'),
          type: input.type,
          value: input.value,
          checked: input.checked,
        })),
        descriptions: publicLineList?.querySelectorAll('textarea').map((textarea) => textarea.value),
      }
    }

    try {
      const { createRoot } = await import('react-dom/client')
      root = createRoot(container as unknown as Element)
      await act(async () => {
        root!.render(createElement(QuoteForm, {
          settings: quoteRecord.pricingSettingsSnapshot,
          areas: [{ id: 'interior-area', scope: 'interior', name: 'Walls', active: true, position: 0 }],
          productServices: [],
          quoteLineTemplates: [],
          initialQuote: {
            ...quoteRecord,
            selectedMin: 1,
            selectedMax: 1,
            items: [{
              id: 'main-material-1',
              quoteId: quoteRecord.id,
              productId: '00000000-0000-4000-8000-000000000001',
              productNameSnapshot: 'Main material',
              marketPriceSnapshot: '120.40',
              actualPriceSnapshot: '100.00',
              quantity: '2',
              workingDays: '0',
              labourPerDay: '0',
              areaId: 'interior-area',
              areaNameSnapshot: 'Walls',
              areaScopeSnapshot: 'interior',
              isCustom: false,
              position: 0,
            }],
            jobberQuoteLines: [
              {
                id: 'public-line-1',
                quoteId: quoteRecord.id,
                kind: 'line_item',
                name: 'Main painting price',
                description: 'Walls and ceilings',
                quantity: '1.00',
                unitPrice: '1250.00',
                totalPrice: '1250.00',
                taxable: true,
                clientVisible: true,
                jobberLineItemId: null,
                linkedProductOrServiceId: null,
                position: 0,
                createdAt: '2026-08-26T00:00:00.000Z',
                updatedAt: '2026-08-26T00:00:00.000Z',
              },
              {
                id: 'public-line-2',
                quoteId: quoteRecord.id,
                kind: 'line_item',
                name: 'Door painting',
                description: '',
                quantity: '2',
                unitPrice: '200.00',
                totalPrice: '400.00',
                taxable: false,
                clientVisible: true,
                jobberLineItemId: null,
                linkedProductOrServiceId: null,
                position: 1,
                createdAt: '2026-08-26T00:00:00.000Z',
                updatedAt: '2026-08-26T00:00:00.000Z',
              },
            ],
          },
        }))
      })
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

      const publicLineList = findByClass('product-service-scroll-list')
      const mainSummary = findByClass('pbc-summary')
      const publicLineSnapshot = getPublicLineSnapshot(publicLineList)
      const mainSubtotalSnapshot = mainSummary?.textContent
      expect(publicLineSnapshot).toEqual({
        inputs: [
          { id: 'public-line-1-name', type: '', value: 'Main painting price', checked: false },
          { id: null, type: '', value: '1.00', checked: false },
          { id: null, type: '', value: '1250.00', checked: false },
          { id: null, type: 'checkbox', value: '', checked: true },
          { id: null, type: 'checkbox', value: '', checked: true },
          { id: 'public-line-2-name', type: '', value: 'Door painting', checked: false },
          { id: null, type: '', value: '2', checked: false },
          { id: null, type: '', value: '200.00', checked: false },
          { id: null, type: 'checkbox', value: '', checked: false },
          { id: null, type: 'checkbox', value: '', checked: true },
        ],
        descriptions: ['Walls and ceilings', ''],
      })
      expect(mainSubtotalSnapshot).toContain('Final subtotal$240.80')

      const copyButton = findCopyButton()
      expect(copyButton?.disabled).toBe(false)
      if (!copyButton) return

      await act(async () => {
        copyButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      const firstCards = getOptionCards()
      const firstTitle = firstCards[0]?.querySelectorAll('input').find((input) => (
        input.getAttribute('id')?.endsWith('-title')
      ))
      const firstOptionInputValues = firstCards[0]?.querySelectorAll('input').map((input) => input.value) ?? []
      expect(firstCards).toHaveLength(1)
      expect(firstOptionInputValues).toContain('Main material')
      expect(firstOptionInputValues).toContain('120.40')
      expect(firstOptionInputValues).not.toContain('Main painting price')
      expect(firstOptionInputValues).not.toContain('Door painting')
      expect(firstCards[0]?.textContent).toContain('$428.57')
      expect(firstCards[0]?.textContent).not.toContain('$285.71')
      expect(resolveQuoteProductPricesMock).toHaveBeenCalledWith({
        productIds: ['00000000-0000-4000-8000-000000000001'],
      })
      expect(firstCards[0]?.querySelectorAll('div').some((element) => (
        element.getAttribute('class')?.split(' ').includes('pbc-optioncard__body')
      ))).toBe(true)
      expect(firstTitle?.value).toBe('Option 1')
      expect(firstTitle?.getAttribute('id')).toMatch(/^option-.+-title$/)

      await act(async () => {
        copyButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      const secondCards = getOptionCards()
      const secondTitle = secondCards[1]?.querySelectorAll('input').find((input) => (
        input.getAttribute('id')?.endsWith('-title')
      ))
      expect(secondCards).toHaveLength(2)
      expect(secondTitle?.value).toBe('Option 2')
      expect(secondTitle?.getAttribute('id')).not.toBe(firstTitle?.getAttribute('id'))
      expect(secondCards[0]?.querySelectorAll('div').some((element) => (
        element.getAttribute('class')?.split(' ').includes('pbc-optioncard__body')
      ))).toBe(true)
      expect(secondCards[1]?.querySelectorAll('div').some((element) => (
        element.getAttribute('class')?.split(' ').includes('pbc-optioncard__body')
      ))).toBe(true)
      expect(getPublicLineSnapshot(publicLineList)).toEqual(publicLineSnapshot)
      expect(mainSummary?.textContent).toBe(mainSubtotalSnapshot)

      let resolvePendingLookup!: (result: { ok: false; error: string }) => void
      const pendingLookup = new Promise<{ ok: false; error: string }>((resolve) => {
        resolvePendingLookup = resolve
      })
      resolveQuoteProductPricesMock.mockReturnValueOnce(pendingLookup)
      await act(async () => {
        copyButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        await Promise.resolve()
      })
      const saveButton = container.querySelectorAll('button').find((button) => button.textContent.includes('Save changes'))
      expect(copyButton.disabled).toBe(true)
      expect(saveButton?.disabled).toBe(true)

      await act(async () => {
        resolvePendingLookup({ ok: false, error: 'Catalog lookup failed.' })
        await pendingLookup
      })
      expect(getOptionCards()).toHaveLength(2)
      expect(container.querySelectorAll('p').find((element) => element.getAttribute('role') === 'alert')?.textContent)
        .toBe('Catalog lookup failed.')
    } finally {
      if (root) await act(async () => root?.unmount())
      cleanup()
    }
  })

  it('passes only Jobber refresh fields from quote detail to the client panel', async () => {
    let receivedQuote: unknown
    vi.resetModules()
    vi.doMock('@/components/quote-detail/jobber-refresh-panel', () => ({
      JobberRefreshPanel: ({ quote }: { quote: unknown }) => {
        receivedQuote = quote
        return null
      },
    }))

    try {
      const { QuoteDetailView: IsolatedQuoteDetailView } = await import('@/components/quote-detail/quote-detail-view')

      renderToStaticMarkup(createElement(IsolatedQuoteDetailView, { quote: quoteRecord }))

      expect(receivedQuote).toEqual({
        id: 'quote-id-1',
        jobberQuoteId: 'encoded-quote-id',
        jobberSnapshotRefreshedAt: null,
        jobberSnapshotRefreshError: null,
        jobberSnapshotChangeStatus: 'unknown',
        jobberSnapshotChangeSummary: [],
      })
    } finally {
      vi.doUnmock('@/components/quote-detail/jobber-refresh-panel')
      vi.resetModules()
    }
  })

  it('keeps quote form panels on the shared design system instead of legacy visual Tailwind', () => {
    const files = [
      'components/quote-form/customer-panel.tsx',
      'components/quote-form/formula-results.tsx',
      'components/quote-form/material-row.tsx',
      'components/quote-form/quote-memos-panel.tsx',
      'components/quote-form/quote-options-panel.tsx',
      'components/quote-form/jobber-option-import.tsx',
      'components/quote-form/jobber-product-service-editor.tsx',
    ]
    const legacyPatterns = [
      'rounded-lg border border-slate-200',
      'rounded-lg border border-[var(--border)] bg-white',
      'rounded-lg border border-dashed border-slate-200 bg-slate-50',
      'text-slate-400',
      'bg-slate-50',
      'shadow-sm',
    ]

    for (const file of files) {
      const source = readFileSync(file, 'utf8')

      expect(source).toContain('pbc-')
      for (const legacyPattern of legacyPatterns) {
        expect(source, `${file} still contains ${legacyPattern}`).not.toContain(legacyPattern)
      }
    }
  })

  function createAreaBreakdown(
    subtotal: Decimal,
    finalTotal: Decimal = subtotal,
    unassignedCount = 0
  ): AreaSubtotalBreakdown {
    const zero = new Decimal(0)

    return {
      interior: {
        scope: 'interior',
        selectedMin: 1,
        selectedMax: 1,
        materialMarket: zero,
        materialActual: zero,
        labour: { workingDays: zero, labourPerDay: zero, labourDays: zero },
        results: [],
        subtotal,
        finalTotal,
      },
      exterior: {
        scope: 'exterior',
        selectedMin: 1,
        selectedMax: 1,
        materialMarket: zero,
        materialActual: zero,
        labour: { workingDays: zero, labourPerDay: zero, labourDays: zero },
        results: [],
        subtotal: zero,
        finalTotal: zero,
      },
      roof: {
        scope: 'roof',
        selectedMin: 1,
        selectedMax: 1,
        materialMarket: zero,
        materialActual: zero,
        labour: { workingDays: zero, labourPerDay: zero, labourDays: zero },
        results: [],
        subtotal: zero,
        finalTotal: zero,
      },
      finalSubtotal: subtotal,
      finalTotal,
      unassigned: {
        count: unassignedCount,
        materialMarket: zero,
        labourDays: zero,
      },
    }
  }

  it('shows edit and delete actions on quote cards', () => {
    const markup = renderToStaticMarkup(createElement(QuoteCard, { quote: quoteRecord }))

    expect(markup).toContain('data-intent-link="true"')
    expect(markup).toContain('View')
    expect(markup).toContain('Edit')
    expect(markup).toContain(`/quotes/${quoteRecord.id}/edit`)
    expect(markup).toContain('Duplicate')
    expect(markup).toContain('<form')
    expect(markup).not.toContain(`/quotes/${quoteRecord.id}/duplicate`)
    expect(markup).toContain('Delete')
  })

  it.each([null, 'Jobber needs attention', ''])('shows a visible Sync issue tag only for a non-null error: %s', jobberSyncError => {
    const markup = renderToStaticMarkup(createElement(OverviewQuoteRow, { quote: { ...quoteRecord, jobberSyncError } }))
    expect(markup.includes('Sync issue')).toBe(jobberSyncError !== null)
    expect(markup).toContain('Exterior')
    if (jobberSyncError !== null) expect(markup).toContain('class="pbc-tag pbc-tag--warning">Sync issue</span>')
    if (jobberSyncError) expect(markup).not.toContain(jobberSyncError)
  })

  it('uses an app confirmation dialog before deleting a quote', () => {
    const source = readFileSync('components/quote-list/quote-delete-button.tsx', 'utf8')

    expect(source).not.toContain('window.confirm')
    expect(source).toContain('pbc-dialogbackdrop')
    expect(source).toContain('role="dialog"')
    expect(source).toContain('Cancel')
    expect(source).toContain('Move to Trash')
    expect(source).toContain('restore it from Trash')
  })

  it('groups overview quotes by created year and month', () => {
    const groups = groupQuotesByYearMonth([
      { ...quoteRecord, id: 'quote-june-1', createdAt: '2026-06-21T00:00:00.000Z' },
      { ...quoteRecord, id: 'quote-june-2', createdAt: '2026-06-02T00:00:00.000Z' },
      { ...quoteRecord, id: 'quote-may-1', createdAt: '2026-05-14T00:00:00.000Z' },
      { ...quoteRecord, id: 'quote-previous-year', createdAt: '2025-12-31T00:00:00.000Z' },
    ])

    expect(groups).toEqual([
      {
        year: '2026',
        months: [
          {
            key: '2026-06',
            label: 'June',
            month: '06',
            quotes: [
              expect.objectContaining({ id: 'quote-june-1' }),
              expect.objectContaining({ id: 'quote-june-2' }),
            ],
          },
          {
            key: '2026-05',
            label: 'May',
            month: '05',
            quotes: [expect.objectContaining({ id: 'quote-may-1' })],
          },
        ],
      },
      {
        year: '2025',
        months: [
          {
            key: '2025-12',
            label: 'December',
            month: '12',
            quotes: [expect.objectContaining({ id: 'quote-previous-year' })],
          },
        ],
      },
    ])
  })

  it('filters overview quotes by selected month and keeps search params in filter links', () => {
    const quotes = [
      { ...quoteRecord, id: 'quote-june-1', createdAt: '2026-06-21T00:00:00.000Z' },
      { ...quoteRecord, id: 'quote-may-1', createdAt: '2026-05-14T00:00:00.000Z' },
    ]

    expect(filterQuotesByMonth(quotes, '2026-05')).toEqual([
      expect.objectContaining({ id: 'quote-may-1' }),
    ])
    expect(filterQuotesByMonth(quotes, '')).toHaveLength(2)
    expect(getMonthFilterHref('2026-05', 'q=Daniel')).toBe('/quotes?q=Daniel&month=2026-05')
    expect(getMonthFilterHref(null, 'q=Daniel&month=2026-05')).toBe('/quotes?q=Daniel')
  })

  it('groups overview quotes in one pass without repeated array searches', () => {
    const source = readFileSync('app/(app)/quotes/page.tsx', 'utf8')
    const functionStart = source.indexOf('export function groupQuotesByYearMonth')
    const functionEnd = source.indexOf('export default async function QuotesPage')
    const functionSource = source.slice(functionStart, functionEnd)

    expect(functionStart).toBeGreaterThan(-1)
    expect(functionSource).toContain('new Map<string, QuoteYearGroup>()')
    expect(functionSource).not.toContain('.find(')
  })

  it('renders quote year and month filters as dropdowns without option counts', () => {
    const markup = renderToStaticMarkup(createElement(MonthFilterSelect, {
      currentYear: '2026',
      currentMonth: '2026-06',
      currentSearch: 'q=Daniel&year=2026&month=2026-06',
      yearOptions: [{ year: '2026', count: 30 }],
      options: [
        { key: '2026-06', month: '06', label: 'June', year: '2026', count: 21 },
        { key: '2026-05', month: '05', label: 'May', year: '2026', count: 9 },
      ],
    }))

    expect(markup).toContain('pbc-filtergroup')
    expect(markup).toContain('<select')
    expect(markup).toContain('Filter quotes by year')
    expect(markup).toContain('Filter quotes by month')
    expect(markup).toContain('value="2026-06"')
    expect(markup).toContain('All years')
    expect(markup).toContain('All months')
    expect(markup).toContain('June')
    expect(markup).toContain('May')
    expect(markup).not.toContain('All months (30)')
    expect(markup).not.toContain('June (21)')
    expect(markup).not.toContain('May (9)')
    expect(markup).not.toContain('pbc-monthfilter ')
  })

  it('defers off-screen month group rendering on the quote overview', () => {
    const css = readFileSync('app/styles/components.css', 'utf8')
    const monthBlockIndex = css.indexOf('.pbc-qmonth {')

    expect(monthBlockIndex).toBeGreaterThan(-1)
    expect(css.slice(monthBlockIndex, monthBlockIndex + 180)).toContain('content-visibility: auto')
    expect(css.slice(monthBlockIndex, monthBlockIndex + 180)).toContain('contain-intrinsic-size')
  })

  it('reuses quote list date formatters across overview rows', () => {
    const source = readFileSync('components/quote-list/quote-card.tsx', 'utf8')

    expect(source).toContain('const OVERVIEW_DATE_FORMATTER = new Intl.DateTimeFormat')
    expect(source).toContain('OVERVIEW_DATE_FORMATTER.format')
    expect(source).not.toContain('const savedDate = new Intl.DateTimeFormat')
  })

  it('does not use structural overflow hidden on shared page containers', () => {
    const pageSource = readFileSync('app/(app)/quotes/page.tsx', 'utf8')
    const css = readFileSync('app/styles/components.css', 'utf8')

    expect(pageSource).not.toContain('pbc-listcard--overview')
    expect(css).not.toContain('.pbc-optioncard { overflow: hidden;')
    expect(css).not.toContain('.pbc-list { border: 1px solid var(--border); border-radius: 11px; overflow: hidden;')
    expect(css).not.toContain('.pbc-materialrow { min-width: 0; overflow: hidden;')
    expect(css).not.toContain('.pbc-listcard { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow); overflow: hidden;')
    expect(css).not.toContain('.pbc-summary { overflow: hidden;')
    expect(css).not.toContain('.pbc-settings .pbc-card { overflow: hidden;')
  })

  it('keeps the quote save action sticky while editing long forms', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: quoteRecord,
      })
    )

    expect(markup).toContain('Save changes')
    expect(markup).toContain('Save &amp; Sync to Jobber')
    expect(markup).toContain('pbc-topbar')
    expect(markup).toContain('pbc-btn pbc-btn--primary')
  })

  it('marks Formula Low and High labels as mobile-sized choices', () => {
    const markup = renderToStaticMarkup(createElement(FormulaResults, {
      results: [{
        formulaNum: 1,
        name: 'Standard labour',
        total: new Decimal('500.00'),
      }],
      selectedMin: 1,
      selectedMax: 1,
      onSelectedMinChange: vi.fn(),
      onSelectedMaxChange: vi.fn(),
    }))

    expect(markup.match(/pbc-formulachoice/g)).toHaveLength(2)
  })

  it('marks only the top local Save as redundant on mobile', () => {
    const markup = renderToStaticMarkup(createElement(QuoteForm, {
      settings: quoteRecord.pricingSettingsSnapshot,
      areas: [],
      productServices: [],
      quoteLineTemplates: [],
      initialQuote: quoteRecord,
    }))
    const topbar = markup.slice(markup.indexOf('pbc-topbar'), markup.indexOf('pbc-page'))
    const mobileBar = markup.slice(markup.indexOf('pbc-mobile-totalbar'))

    expect(topbar).toContain('pbc-topbar__local-save')
    expect(topbar).toContain('Save &amp; Sync to Jobber')
    expect(mobileBar).toContain('Save')
    expect(mobileBar).not.toContain('pbc-topbar__local-save')
  })

  it('disables Jobber sync until a fetched Jobber quote id is available', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
      })
    )

    expect(markup).toContain('disabled="" title="Fetch a Jobber quote before syncing"')
    expect(markup).toContain('Save &amp; Sync to Jobber')
  })

  it('enables Jobber sync for saved quotes with a real Jobber quote id', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: quoteRecord,
      })
    )

    expect(markup).toContain('title="Save app changes and update Jobber"')
    expect(markup).not.toContain('disabled="" title="Save app changes and update Jobber"')
  })

  it('uses a guarded Jobber refresh action instead of Fetch on saved quote edits', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [],
            jobExpenses: [],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 0,
              expensesTotal: 0,
              profit: 0,
              profitMarginPercent: null,
            },
          },
        },
      })
    )

    expect(markup).toContain('Refresh from Jobber')
    expect(markup).not.toContain('>Fetch</button>')
    expect(markup).toContain('Preview Jobber changes before applying them to this saved quote.')
  })

  it('keeps Fetch on new quotes', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
      })
    )

    expect(markup).toContain('>Fetch</button>')
    expect(markup).not.toContain('Refresh from Jobber')
  })

  it('routes edit-mode Jobber refresh through diff preview before applying fetched data', () => {
    const source = readFileSync('components/quote-form/quote-form.tsx', 'utf8')

    expect(source).toContain('diffJobberSnapshots(jobberQuoteDraft, payload.data)')
    expect(source).toContain('setJobberRefreshMetadata({')
    expect(source).toContain('setJobberRefreshPreview({')
    expect(source).toContain('if (initialQuote) {')
    expect(source).toContain('return')
    expect(source.indexOf('setJobberRefreshPreview({')).toBeLessThan(source.indexOf('applyJobberDraftToForm(payload.data, lookup)'))
  })

  it('renders one quote editor tree with responsive work areas', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: quoteRecord,
      })
    )

    expect(markup).toContain('pbc-editgrid')
    expect(markup).toContain('pbc-workspace')
    expect(markup).toContain('pbc-calcstack')
    expect(markup).toContain('pbc-card pbc-card--pad pbc-calcpanel')
    expect(markup).toContain('pbc-quote-workspace')
    expect(markup).toContain('data-workspace-section="work" data-active="true"')
    expect(markup).not.toContain('quote-input-flow')
    expect(markup).not.toContain('quote-scroll-section')
    expect(markup).not.toContain('quote-info-section')
    expect(markup).not.toContain('quote-work-items-section')
    expect(markup).toContain('product-service-scroll-list')
    expect(markup).toContain('Public Product / Service Lines')

    const customerIndex = markup.indexOf('Customer Info')
    const productIndex = markup.indexOf('Public Product / Service Lines')
    const materialsIndex = markup.indexOf('Materials')
    expect(customerIndex).toBeGreaterThan(-1)
    expect(productIndex).toBeGreaterThan(customerIndex)
    expect(materialsIndex).toBeGreaterThan(productIndex)

    const calculationIndex = markup.indexOf('Calculation')
    const calculationMarkup = markup.slice(calculationIndex, markup.indexOf('Final subtotal', calculationIndex))
    const calculationClassChunk = markup.slice(Math.max(calculationIndex - 320, 0), calculationIndex)
    expect(calculationClassChunk).not.toContain('overflow-y-auto')
    expect(calculationClassChunk).not.toContain('max-h')
    expect(calculationMarkup).toContain('pbc-ministat')
    expect(calculationMarkup).not.toContain('<input')
  })

  it('shows option import preview when a Jobber snapshot has option candidates', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [
              {
                id: 'heading-1',
                name: 'Option 1',
                category: 'TEXT',
                description: '',
                quantity: 1,
                unitPrice: 0,
                totalPrice: 0,
                linkedName: null,
                textOnly: true,
              },
              {
                id: 'line-1',
                name: 'Garage repaint',
                category: 'SERVICE',
                description: '',
                quantity: 1,
                unitPrice: 450.25,
                totalPrice: 450.25,
                linkedName: null,
                textOnly: false,
              },
            ],
            jobExpenses: [],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 450.25,
              expensesTotal: 0,
              profit: 450.25,
              profitMarginPercent: 100,
            },
          },
        },
      })
    )

    expect(markup).toContain('Jobber option import')
    expect(markup).toContain('Review detected Jobber option lines before adding them to PBC options.')
    expect(markup).toContain('Option 1')
    expect(markup).toContain('1 Jobber lines | $450.25')
    expect(markup).toContain('Import as option')
  })

  it('does not render option import candidates for ordinary Jobber line items', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [
              {
                id: 'line-1',
                name: 'Interior painting',
                category: 'SERVICE',
                description: '',
                quantity: 1,
                unitPrice: 1200,
                totalPrice: 1200,
                linkedName: null,
                textOnly: false,
              },
            ],
            jobExpenses: [],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 1200,
              expensesTotal: 0,
              profit: 1200,
              profitMarginPercent: 100,
            },
          },
        },
      })
    )

    expect(markup).not.toContain('Jobber option import')
    expect(markup).not.toContain('Import as option')
  })

  it('maps an imported Jobber option candidate to a PBC option with material amount', () => {
    let nextId = 0
    const options = importJobberOptionCandidateIntoOptions([], jobberOptionCandidate, (prefix) => {
      nextId += 1
      return `${prefix}-${nextId}`
    })

    expect(options).toHaveLength(1)
    expect(options[0]?.title).toBe('Option 1')
    expect(options[0]?.selectedMin).toBe(1)
    expect(options[0]?.selectedMax).toBe(1)
    expect(options[0]?.sourceJobberLineItemIds).toEqual(['heading-1', 'line-1'])
    expect(options[0]?.materials).toMatchObject([
      {
        name: 'Garage repaint',
        marketPrice: '450.25',
        actualPrice: '450.25',
        quantity: '1',
        workingDays: '0',
        labourPerDay: '0',
        isCustom: true,
      },
    ])
  })

  it('disables and prevents importing the same Jobber option candidate twice', () => {
    let nextId = 0
    const createId = (prefix: string) => {
      nextId += 1
      return `${prefix}-${nextId}`
    }
    const importedOptions = importJobberOptionCandidateIntoOptions([], jobberOptionCandidate, createId)
    const preventedOptions = importJobberOptionCandidateIntoOptions(importedOptions, jobberOptionCandidate, createId)
    const markup = renderToStaticMarkup(
      createElement(JobberOptionImport, {
        candidates: [jobberOptionCandidate],
        existingOptions: importedOptions,
        onImportCandidate: () => undefined,
      })
    )

    expect(preventedOptions).toBe(importedOptions)
    expect(markup).toContain('Imported')
    expect(markup).toContain('disabled=""')
    expect(markup).not.toContain('Import as option')
  })

  it('treats a saved and restored matching Jobber option as already imported without source ids', () => {
    const restoredOption: QuoteOptionItem = {
      id: 'saved-option-1',
      title: '  option   1  ',
      selectedMin: 1,
      selectedMax: 1,
      isExpanded: false,
      materials: [
        {
          id: 'saved-option-item-1',
          name: '  Garage   repaint  ',
          marketPrice: '450.25',
          actualPrice: '450.25',
          quantity: '1.00',
          workingDays: '0.00',
          labourPerDay: '0.00',
          isCustom: true,
        },
      ],
    }
    let nextId = 0
    const createId = (prefix: string) => {
      nextId += 1
      return `${prefix}-${nextId}`
    }
    const currentOptions = [restoredOption]
    const preventedOptions = importJobberOptionCandidateIntoOptions(currentOptions, jobberOptionCandidate, createId)
    const markup = renderToStaticMarkup(
      createElement(JobberOptionImport, {
        candidates: [jobberOptionCandidate],
        existingOptions: currentOptions,
        onImportCandidate: () => undefined,
      })
    )

    expect(preventedOptions).toBe(currentOptions)
    expect(preventedOptions).toHaveLength(1)
    expect(preventedOptions[0]).toBe(restoredOption)
    expect(markup).toContain('Imported')
    expect(markup).toContain('disabled=""')
    expect(markup).not.toContain('Import as option')
  })

  it('disables draft guard effects once navigation has been confirmed', () => {
    expect(shouldRunDraftGuard(true, false)).toBe(true)
    expect(shouldRunDraftGuard(true, true)).toBe(false)
    expect(shouldRunDraftGuard(false, false)).toBe(false)
  })

  it('blocks dirty same-origin quote navigation while allowing current and external links', () => {
    const currentHref = 'http://localhost:3000/quotes/quote-id-1/edit'

    expect(getQuoteNavigationGuardTarget({
      isDirty: true,
      isNavigating: false,
      currentHref,
      targetHref: 'http://localhost:3000/quotes/quote-id-1',
    })).toBe('/quotes/quote-id-1')
    expect(getQuoteNavigationGuardTarget({
      isDirty: true,
      isNavigating: false,
      currentHref,
      targetHref: currentHref,
    })).toBeNull()
    expect(getQuoteNavigationGuardTarget({
      isDirty: true,
      isNavigating: false,
      currentHref,
      targetHref: 'https://secure.getjobber.com/quotes/3535',
    })).toBeNull()
    expect(getQuoteNavigationGuardTarget({
      isDirty: false,
      isNavigating: false,
      currentHref,
      targetHref: 'http://localhost:3000/quotes',
    })).toBeNull()
  })

  it('renders a cancel action on quote edit so leaving can use the unsaved-change guard', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: quoteRecord,
      })
    )

    expect(markup).toContain('Cancel')
    expect(markup).toContain('Save changes')
  })

  it('shows a clear local drafts action near quote draft controls', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: quoteRecord,
      })
    )

    expect(markup).toContain('Clear local drafts')
  })

  it.each([
    ['4321.428571', '4321.43', '0.00'],
    ['4321.431', '4321.43', '0.00'],
    ['4321.428571', '4321.42', '0.01'],
    ['4321.428571', '4321.44', '-0.01'],
    ['4321.425', '4321.424', '0.01'],
  ])('compares displayed cents in the sync preview: %s minus %s = %s', (pbcSubtotal, jobberTotal, difference) => {
    const preview = calculateJobberSyncPreview({
      pbcSubtotal, jobberQuoteLines: [{ kind: 'line_item', quantity: '1', unitPrice: jobberTotal }],
    })
    expect(preview.pbcSubtotal.toString()).toBe(pbcSubtotal)
    expect(preview.jobberPublicLineTotal.eq(new Decimal(jobberTotal).toDecimalPlaces(2))).toBe(true)
    expect(preview.difference.toString()).toBe(new Decimal(difference).toString())
    if (difference === '0.00') expect(preview.difference.isNegative()).toBe(false)
  })

  it('rounds each public line as saved before adding up the Sync preview', () => {
    const line = { kind: 'line_item' as const, quantity: '0.5', unitPrice: '1.01' }
    const preview = calculateJobberSyncPreview({ pbcSubtotal: 100, jobberQuoteLines: [
      line, line, { ...line, quantity: '1', unitPrice: '98.99' },
    ] })
    expect(preview.jobberPublicLineTotal.toFixed(2)).toBe('100.01')
    expect(preview.difference.toFixed(2)).toBe('-0.01')
  })

  it('calculates the Jobber sync preview from public lines with Decimal precision', () => {
    const preview = calculateJobberSyncPreview({
      pbcSubtotal: new Decimal('1000.10'),
      jobberQuoteLines: [
        {
          kind: 'line_item',
          name: 'Prep',
          description: '',
          quantity: '1.20',
          unitPrice: '100.05',
          taxable: true,
          clientVisible: true,
        },
        {
          kind: 'text',
          name: 'Scope',
          description: 'Public note',
          quantity: '',
          unitPrice: '',
          taxable: false,
          clientVisible: true,
        },
        {
          kind: 'line_item',
          name: 'Paint',
          description: '',
          quantity: '2',
          unitPrice: '125.10',
          taxable: true,
          clientVisible: true,
        },
        {
          kind: 'line_item',
          name: 'Hidden actual cost note',
          description: '',
          quantity: '99',
          unitPrice: '99',
          taxable: false,
          clientVisible: false,
        },
      ],
    })

    expect(preview.pbcSubtotal.toFixed(2)).toBe('1000.10')
    expect(preview.jobberPublicLineTotal.toFixed(2)).toBe('370.26')
    expect(preview.difference.toFixed(2)).toBe('629.84')
  })

  it('shows a Jobber sync preview before saving when a Jobber quote is linked', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          subtotal: '1000.00',
          items: [
            {
              id: 'item-1',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Interior paint',
              marketPriceSnapshot: '500.00',
              actualPriceSnapshot: '500.00',
              quantity: '1.00',
              workingDays: '1.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Living',
              areaScopeSnapshot: 'interior',
              isCustom: true,
              position: 0,
            },
          ],
          jobberQuoteId: 'encoded-quote-id',
          jobberQuoteLines: [
            {
              id: 'line-1',
              quoteId: quoteRecord.id,
              kind: 'line_item',
              name: 'Public painting service',
              description: 'Visible quote line',
              quantity: '1.00',
              unitPrice: '750.00',
              totalPrice: '750.00',
              taxable: true,
              clientVisible: true,
              jobberLineItemId: null,
              linkedProductOrServiceId: null,
              position: 0,
              createdAt: '2026-06-26T00:00:00.000Z',
              updatedAt: '2026-06-26T00:00:00.000Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Jobber sync preview')
    expect(markup).toContain('PBC subtotal ex GST')
    expect(markup).toContain('Jobber public line total')
    expect(markup).toContain('Difference')
    expect(markup).toContain('$750.00')
  })

  it('marks hidden persisted Jobber lines for deletion and clears them when visible again', () => {
    const currentLines = [
      {
        id: 'draft-line-1',
        kind: 'line_item' as const,
        name: 'Existing public line',
        description: '',
        quantity: '1',
        unitPrice: '750',
        taxable: true,
        clientVisible: true,
        jobberLineItemId: 'jobber-line-1',
        linkedProductOrServiceId: undefined,
      },
    ]

    expect(getNextDeletedJobberLineItemIds([], currentLines, [
      { ...currentLines[0], clientVisible: false },
    ])).toEqual(['jobber-line-1'])
    expect(getNextDeletedJobberLineItemIds(['jobber-line-1'], currentLines, currentLines)).toEqual([])
  })

  it('does not send sanitized local Jobber drafts as saved Jobber snapshots', () => {
    const storedDraft = sanitizeQuoteFormDraftForStorage({
      ...createEmptyQuoteFormDraft(),
      jobberQuoteId: 'encoded-quote-id',
      jobberQuoteLookup: '2345',
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      workType: 'Exterior',
      jobberQuoteDraft: {
        jobberQuoteId: 'encoded-quote-id',
        sourceType: 'quote' as const,
        quoteNumber: '2345',
        createdAt: '2026-05-13T01:23:45Z',
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        workType: 'Exterior',
        areaSqft: null,
        customerType: 'Real Estate',
        sourceUrl: 'https://secure.getjobber.com/quotes/2345',
        productsAndServices: [],
        jobExpenses: [],
        jobExpensesError: null,
        financialSummary: {
          quoteTotal: 2500,
          expensesTotal: 200,
          profit: 2300,
          profitMarginPercent: 92,
        },
      },
      updatedAt: '2026-06-25T00:00:00.000Z',
    })
    const parsedDraft = parseQuoteFormDraft(JSON.stringify(storedDraft), new Date('2026-06-26T00:00:00.000Z'))

    const payload = buildQuoteSavePayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: 'encoded-quote-id',
      jobberQuoteLookup: '2345',
      jobberQuoteDraft: parsedDraft?.jobberQuoteDraft ?? null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Exterior',
      selectedMin: 4,
      selectedMax: 1,
      materials: [],
      options: [],
      memos: [],
    })

    expect(payload.jobberSnapshot).toBeUndefined()
  })

  it('does not include Jobber option source ids in the quote save payload', () => {
    const payload = buildQuoteSavePayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: 'encoded-quote-id',
      jobberQuoteLookup: '2345',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Exterior',
      selectedMin: 4,
      selectedMax: 1,
      materials: [],
      options: [
        {
          id: 'option-1',
          title: 'Option 1',
          selectedMin: 1,
          selectedMax: 1,
          isExpanded: true,
          sourceJobberLineItemIds: ['heading-1', 'line-1'],
          materials: [
            {
              id: 'option-item-1',
              name: 'Garage repaint',
              marketPrice: '450.25',
              actualPrice: '450.25',
              quantity: '1',
              workingDays: '0',
              labourPerDay: '0',
              isCustom: true,
            },
          ],
        },
      ],
      memos: [],
    })

    expect(payload.options).toEqual([
      {
        title: 'Option 1',
        selectedMin: 1,
        selectedMax: 1,
        position: 0,
        items: [
          {
            sourceItemId: 'option-item-1',
            productId: undefined,
            productNameSnapshot: 'Garage repaint',
            memo: '',
            marketPriceSnapshot: 450.25,
            actualPriceSnapshot: 450.25,
            quantity: 1,
            workingDays: 0,
            labourPerDay: 0,
            areaId: undefined,
            areaNameSnapshot: undefined,
            areaScopeSnapshot: undefined,
            isCustom: true,
            position: 0,
          },
        ],
      },
    ])
    expect(JSON.stringify(payload.options)).not.toContain('sourceJobberLineItemIds')
  })

  it('shows total labour as the sum of material row working days times labour', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          items: [
            {
              id: 'item-1',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Prep',
              marketPriceSnapshot: '0.00',
              actualPriceSnapshot: '0.00',
              quantity: '1.00',
              workingDays: '0.50',
              labourPerDay: '2.00',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: null,
              isCustom: true,
              position: 0,
            },
            {
              id: 'item-2',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Coats',
              marketPriceSnapshot: '0.00',
              actualPriceSnapshot: '0.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '3.00',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: null,
              isCustom: true,
              position: 1,
            },
            {
              id: 'item-3',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Finish',
              marketPriceSnapshot: '0.00',
              actualPriceSnapshot: '0.00',
              quantity: '1.00',
              workingDays: '2.50',
              labourPerDay: '2.00',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: null,
              isCustom: true,
              position: 2,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Total Working Days')
    expect(markup).toContain('<b class="mono">5.00</b>')
    expect(markup).toContain('Total Labour Days')
    expect(markup).toContain('<b class="mono">12.00</b>')
  })

  it('shows interior, exterior, and final subtotal ex GST in the quote form summary', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          items: [
            {
              id: 'item-interior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Interior paint',
              marketPriceSnapshot: '100.00',
              actualPriceSnapshot: '100.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Bedroom',
              areaScopeSnapshot: 'interior',
              isCustom: true,
              position: 0,
            },
            {
              id: 'item-exterior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Exterior paint',
              marketPriceSnapshot: '200.00',
              actualPriceSnapshot: '200.00',
              quantity: '1.00',
              workingDays: '3.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Fence',
              areaScopeSnapshot: 'exterior',
              isCustom: true,
              position: 1,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Interior subtotal')
    expect(markup).toContain('$1285.24')
    expect(markup).toContain('Exterior subtotal')
    expect(markup).toContain('$1988.57')
    expect(markup).toContain('Final subtotal')
    expect(markup).toContain('$3273.81')
    expect(markup).toContain('Ex GST')
  })

  it('shows only the active area formula selector and sums area subtotals', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          selectedMin: 1,
          selectedMax: 1,
          interiorSelectedMin: 5,
          interiorSelectedMax: 5,
          exteriorSelectedMin: 1,
          exteriorSelectedMax: 1,
          items: [
            {
              id: 'item-interior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Interior wall paint',
              marketPriceSnapshot: '100.00',
              actualPriceSnapshot: '100.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Bedroom',
              areaScopeSnapshot: 'interior',
              isCustom: true,
              position: 0,
            },
            {
              id: 'item-exterior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Exterior trim paint',
              marketPriceSnapshot: '200.00',
              actualPriceSnapshot: '200.00',
              quantity: '1.00',
              workingDays: '3.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Fence',
              areaScopeSnapshot: 'exterior',
              isCustom: true,
              position: 1,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Interior Formula Results')
    expect(markup).not.toContain('Exterior Formula Results')
    expect(markup).toContain('$1228.57')
    expect(markup).toContain('$2928.57')
  })

  it('initializes the roof formula selector from saved roof selections on edit', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [{ id: 'area-roof', scope: 'roof', name: 'Roof', active: true, position: 0 }],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          selectedMin: 4,
          selectedMax: 1,
          roofSelectedMin: 2,
          roofSelectedMax: 5,
          items: [
            {
              id: 'item-roof',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Roof membrane',
              marketPriceSnapshot: '120.00',
              actualPriceSnapshot: '120.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.00',
              areaId: 'area-roof',
              areaNameSnapshot: 'Roof',
              areaScopeSnapshot: 'roof',
              isCustom: true,
              position: 0,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Roof Formula Results')
    expect(markup).toContain('Roof subtotal <b class="mono">$2145.71</b>')
    expect(markup).not.toContain('Roof subtotal <b class="mono">$1753.33</b>')
  })

  it('routes newly saved quotes directly to their detail page', () => {
    const source = readFileSync('components/quote-form/quote-form.tsx', 'utf8')

    expect(source).toContain('initialQuote ? quoteTargetPath : `/quotes/${result.data.id}`')
    expect(source).not.toContain('router.push(quoteTargetPath)')
  })

  it('saves custom material actual price snapshots separately from RRP', async () => {
    const createQuoteMock = vi.mocked(createQuote)
    createQuoteMock.mockResolvedValueOnce({ ok: true, data: { id: 'created-quote-id' } })

    await saveQuoteFormPayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: '',
      jobberQuoteLookup: '',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Interior',
      selectedMin: 4,
      selectedMax: 3,
      materials: [
        {
          id: 'material-1',
          name: 'Actual price paint',
          marketPrice: '100.00',
          actualPrice: '42.25',
          quantity: '1',
          workingDays: '1',
          labourPerDay: '1',
          isCustom: true,
        },
      ],
      options: [],
      memos: [],
    })

    expect(createQuoteMock).toHaveBeenCalledWith(expect.objectContaining({
      syncJobber: false,
      items: [
        expect.objectContaining({
          marketPriceSnapshot: 100,
          actualPriceSnapshot: 42.25,
        }),
      ],
    }))
  })

  it('keeps new linked main and option formula inputs aligned with the trusted save basis', () => {
    const product = {
      id: '00000000-0000-4000-8000-000000000951',
      name: 'Catalog paint',
      manufacturer: 'Dulux',
      type: 'Paint',
      unit: '4L',
      marketPrice: '150.00',
      actualPrice: '80.00',
      colorCode: null,
      active: true,
      price: '80.00',
      rrpPrice: '150.00',
    }
    const mainMaterial = createProductMaterialItem(product)
    const optionMaterial = createProductMaterialItem(product)
    const option: QuoteOptionItem = {
      id: 'option-1',
      title: 'Option 1',
      materials: [optionMaterial],
      selectedMin: 3,
      selectedMax: 3,
      isExpanded: true,
    }
    const mainTotals = calculateMainQuoteTotals({
      materials: [mainMaterial],
      selectedMin: 3,
      selectedMax: 3,
      settings: quoteRecord.pricingSettingsSnapshot,
    })
    const optionTotals = calculateQuoteOptionTotals([option], quoteRecord.pricingSettingsSnapshot)
    const payload = buildQuoteSavePayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      customerName: 'Parity Customer',
      customerAddress: '',
      jobberQuoteId: '',
      jobberQuoteLookup: '',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Interior',
      selectedMin: 3,
      selectedMax: 3,
      materials: [mainMaterial],
      options: [option],
      memos: [],
    })

    expect(mainMaterial.actualPrice).toBe('150.00')
    expect(mainTotals.materialActual.toNumber()).toBe(payload.items[0].actualPriceSnapshot)
    expect(optionTotals['option-1'].materialActual.toNumber()).toBe(payload.options[0].items[0].actualPriceSnapshot)
    expect(payload.items[0].actualPriceSnapshot).toBe(150)
    expect(payload.options[0].items[0].actualPriceSnapshot).toBe(150)
  })

  it('includes main and option material memos in the quote save payload without adding Jobber lines', () => {
    const payload = buildQuoteSavePayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      customerName: 'Memo Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: '',
      jobberQuoteLookup: '',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [{
        id: 'jobber-line-1',
        kind: 'line_item',
        name: 'Painting service',
        description: 'Public scope only',
        quantity: '1',
        unitPrice: '500',
        taxable: true,
        clientVisible: true,
      }],
      workType: 'Interior',
      selectedMin: 4,
      selectedMax: 3,
      materials: [{
        id: 'material-1',
        name: 'Main paint',
        memo: 'Main material memo',
        marketPrice: '100.00',
        actualPrice: '80.00',
        quantity: '1',
        workingDays: '1',
        labourPerDay: '1',
        isCustom: true,
      }],
      options: [{
        id: 'option-1',
        title: 'Option 1',
        selectedMin: 4,
        selectedMax: 3,
        isExpanded: true,
        materials: [{
          id: 'option-material-1',
          name: 'Option paint',
          memo: 'Option material memo',
          marketPrice: '50.00',
          actualPrice: '40.00',
          quantity: '1',
          workingDays: '0',
          labourPerDay: '0',
          isCustom: true,
        }],
      }],
      memos: [],
    })

    expect(payload.items[0].memo).toBe('Main material memo')
    expect(payload.items[0].sourceItemId).toBe('material-1')
    expect(payload.options[0].items[0].memo).toBe('Option material memo')
    expect(payload.options[0].items[0].sourceItemId).toBe('option-material-1')
    expect(payload.jobberQuoteLines).toHaveLength(1)
    expect(JSON.stringify(payload.jobberQuoteLines)).not.toContain('material memo')
  })

  it('passes explicit Jobber sync intent when saving an edited quote', async () => {
    const updateQuoteMock = vi.mocked(updateQuote)
    updateQuoteMock.mockResolvedValueOnce({ ok: true, data: { id: quoteRecord.id } })

    await saveQuoteFormPayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      initialQuoteId: quoteRecord.id,
      initialQuoteVersion: quoteRecord.version,
      syncJobber: true,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: 'encoded-quote-id',
      jobberQuoteLookup: '3535',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Interior',
      selectedMin: 4,
      selectedMax: 3,
      materials: [],
      options: [],
      memos: [],
    })

    expect(updateQuoteMock).toHaveBeenCalledWith(expect.objectContaining({
      id: quoteRecord.id,
      expectedVersion: quoteRecord.version,
      syncJobber: true,
    }))
  })

  it('does not promote a Jobber lookup number into the saved Jobber quote id', async () => {
    const createQuoteMock = vi.mocked(createQuote)
    createQuoteMock.mockResolvedValueOnce({ ok: true, data: { id: 'created-quote-id' } })

    await saveQuoteFormPayload({
      settings: quoteRecord.pricingSettingsSnapshot,
      syncJobber: false,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      jobberQuoteId: '',
      jobberQuoteLookup: '3535',
      jobberQuoteDraft: null,
      deletedJobberLineItemIds: [],
      jobberQuoteLines: [],
      workType: 'Interior',
      selectedMin: 4,
      selectedMax: 3,
      materials: [],
      options: [],
      memos: [],
    })

    expect(createQuoteMock).toHaveBeenCalledWith(expect.objectContaining({
      jobberQuoteId: undefined,
      syncJobber: false,
    }))
  })

  it('passes saved templates into the Product / Service editor', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [
          {
            id: 'template-1',
            name: 'Standard terms',
            active: true,
            createdAt: '2026-05-19T00:00:00.000Z',
            updatedAt: '2026-05-19T00:00:00.000Z',
            items: [],
          },
        ],
      })
    )

    expect(markup).toContain('Template')
    expect(markup).toContain('Standard terms')
  })

  it('shows a stable save error message when quote save rejects without an Error', () => {
    expect(getQuoteUnexpectedSaveErrorMessage(undefined)).toBe('Unable to save quote.')
    expect(getQuoteUnexpectedSaveErrorMessage(new Error('Jobber sync failed'))).toBe('Jobber sync failed')
  })

  it('shows the GST-exclusive subtotal, GST and inclusive total before the expandable breakdown', () => {
    const markup = renderToStaticMarkup(
      createElement(FinalSummary, {
        labourTotal: new Decimal('1200'),
        materialTotal: new Decimal('255.74'),
        areaBreakdown: createAreaBreakdown(new Decimal('1455.74'), new Decimal('1601.31')),
        jobberFinancialSummary: null,
      })
    )

    expect(markup).toContain('Labour total')
    expect(markup).toContain('$1200.00')
    expect(markup).toContain('Material total')
    expect(markup).toContain('$255.74')
    expect(markup).toContain('GST 10%')
    expect(markup).toContain('$145.57')
    expect(markup).toContain('Final subtotal')
    expect(markup).toContain('$1455.74')
    expect(markup).toContain('Ex GST')
    expect(markup).toContain('Inc GST')
    expect(markup).toContain('$1601.31')
    expect(markup.indexOf('GST 10%')).toBeLessThan(markup.indexOf('Inc GST'))
    expect(markup.indexOf('Inc GST')).toBeLessThan(markup.indexOf('Material total'))
  })

  it('uses the shared design-system card styling for final subtotal', () => {
    const markup = renderToStaticMarkup(
      createElement(FinalSummary, {
        labourTotal: new Decimal('1200'),
        materialTotal: new Decimal('255.74'),
        areaBreakdown: createAreaBreakdown(new Decimal('1455.74'), new Decimal('1601.31')),
        jobberFinancialSummary: null,
      })
    )

    expect(markup).toContain('pbc-card')
    expect(markup).toContain('pbc-summary')
    expect(markup).toContain('pbc-summary__hero')
    expect(markup).toContain('pbc-summary__rows')
    expect(markup).toContain('pbc-summary__chips')
    expect(markup).not.toContain('rounded-lg border border-[var(--border)] bg-white p-4')
  })

  it('uses shared design-system panel and mini-stat classes in materials', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [],
        areas: [{ id: 'area-1', scope: 'interior', name: 'Interior', active: true, position: 0 }],
        areaBreakdown: createAreaBreakdown(new Decimal('0')),
        areaFormulaSelections: {
          interior: { selectedMin: 1, selectedMax: 1 },
          exterior: { selectedMin: 1, selectedMax: 1 },
          roof: { selectedMin: 1, selectedMax: 1 },
        },
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
        onAreaFormulaSelectionChange: () => undefined,
      })
    )

    expect(markup).toContain('pbc-panelhead')
    expect(markup).toContain('pbc-toggle')
    expect(markup).toContain('pbc-ministats')
    expect(markup).toContain('pbc-ministat')
    expect(markup).toContain('pbc-empty')
  })

  it('does not show the legacy overall subtotal when grouped area subtotals differ', () => {
    const markup = renderToStaticMarkup(
      createElement(FinalSummary, {
        labourTotal: new Decimal('500'),
        materialTotal: new Decimal('100'),
        areaBreakdown: createAreaBreakdown(new Decimal('600.00'), new Decimal('660.00')),
        jobberFinancialSummary: null,
      })
    )

    expect(markup).toContain('Final subtotal')
    expect(markup).toContain('$600.00')
    expect(markup).not.toContain('Subtotal price')
    expect(markup).not.toContain('Total price')
    expect(markup).not.toContain('$999.99')
  })

  it('balances displayed GST after rounding the subtotal and total to cents', () => {
    const markup = renderToStaticMarkup(createElement(FinalSummary, {
      labourTotal: new Decimal(0), materialTotal: new Decimal(100), areaBreakdown: createAreaBreakdown(new Decimal(0)),
      payable: { basis: 'overall', subtotal: new Decimal('757.142857'), finalTotal: new Decimal('832.857143') },
      jobberFinancialSummary: null,
    }))
    for (const amount of ['$757.14', '$75.72', '$832.86']) expect(markup).toContain(amount)
  })

  it('warns when material rows are not assigned to interior or exterior subtotals', () => {
    const markup = renderToStaticMarkup(
      createElement(FinalSummary, {
        labourTotal: new Decimal('1200'),
        materialTotal: new Decimal('255.74'),
        areaBreakdown: createAreaBreakdown(new Decimal('1455.74'), new Decimal('1601.31'), 2),
        jobberFinancialSummary: null,
      })
    )

    expect(markup).toContain('2 unassigned materials')
    expect(markup).toContain('Interior, Exterior, or Roof area')
  })

  it('shows Jobber quote total, expenses total, and profit margin in the right summary', () => {
    const markup = renderToStaticMarkup(
      createElement(FinalSummary, {
        labourTotal: new Decimal('1200'),
        materialTotal: new Decimal('255.74'),
        areaBreakdown: createAreaBreakdown(new Decimal('1455.74')),
        jobberFinancialSummary: {
          quoteTotal: 1500,
          expensesTotal: 300,
          profit: 1200,
          profitMarginPercent: 80,
        },
      })
    )

    expect(markup).toContain('Jobber profit')
    expect(markup).toContain('Quote total')
    expect(markup).toContain('$1,500.00')
    expect(markup).toContain('Expenses total')
    expect(markup).toContain('$300.00')
    expect(markup).toContain('Profit')
    expect(markup).toContain('$1,200.00')
    expect(markup).toContain('Profit margin')
    expect(markup).toContain('80.0%')
  })

  it('shows option totals separately from the main quote final total', () => {
    const markup = renderToStaticMarkup(
      createElement(OptionTotalsSummary, {
        options: [
          { id: 'option-1', title: 'Option 1 - Garage door repaint', subtotal: new Decimal('550'), finalTotal: new Decimal('550') },
          { id: 'option-2', title: 'Option 2 - Fence staining', subtotal: new Decimal('1240'), finalTotal: new Decimal('1240') },
        ],
      })
    )

    expect(markup).toContain('Optional Add-ons')
    expect(markup).toContain('Option 1 - Garage door repaint')
    expect(markup).toContain('$550.00')
    expect(markup).toContain('Option 2 - Fence staining')
    expect(markup).toContain('$1240.00')
    expect(markup).toContain('not included in main total')
  })

  it('shows option subtotal ex GST instead of GST-inclusive option final total', () => {
    const markup = renderToStaticMarkup(
      createElement(OptionTotalsSummary, {
        options: [
          {
            id: 'option-1',
            title: 'Option 1 - Garage door repaint',
            subtotal: new Decimal('500.00'),
            finalTotal: new Decimal('550.00'),
          },
        ],
      })
    )

    expect(markup).toContain('$500.00')
    expect(markup).not.toContain('$550.00')
    expect(markup).toContain('Ex GST')
  })

  it('edits only a single RRP price for material rows', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialRow, {
        item: {
          id: 'item-1',
          name: 'Dulux Acratex Roof Membrane Satin Monument 15L',
          manufacturer: 'Dulux',
          unit: '15L',
          marketPrice: '255.74',
          actualPrice: '255.74',
          quantity: '1',
          workingDays: '2',
          labourPerDay: '1',
          areaId: 'area-eaves',
          areaName: 'Eaves',
          areaScope: 'exterior',
          isCustom: false,
        },
        areas: [
          { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
          { id: 'area-fascia', scope: 'exterior', name: 'Fascia', active: true, position: 1 },
        ],
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('RRP')
    expect(markup).toContain('Area')
    expect(markup).toContain('Working Days')
    expect(markup).toContain('Labour / Day')
    expect(markup).toContain('Eaves')
    expect(markup).toContain('value="Exterior - Eaves"')
    expect(markup).toContain('pbc-materialrow')
    expect(markup).toContain('pbc-materialrow__head')
    expect(markup).toContain('pbc-materialrow__fields')
    expect(markup).toContain('pbc-materialrow__fields--pricing')
    expect(markup).toContain('pbc-materialrow__area')
    expect(markup).toContain('pbc-areapicker')
    expect(markup).not.toContain('xl:grid-cols-[4.25rem_5.25rem_minmax(8rem,1fr)_6.25rem_6.25rem]')
    expect(markup).toContain('pbc-field min-w-0')
    expect(markup).toContain('pbc-input min-w-0')
    expect(markup).not.toContain('Market')
    expect(markup).not.toContain('Actual')
  })

  it('does not overwrite selected material actual cost when editing visible RRP', () => {
    const item = updateMaterialRrp({
      id: 'item-1',
      name: 'Selected material',
      marketPrice: '99.00',
      actualPrice: '80.00',
      quantity: '1',
      workingDays: '1',
      labourPerDay: '1',
      isCustom: false,
    }, '0')

    expect(item.marketPrice).toBe('0')
    expect(item.actualPrice).toBe('80.00')
  })

  it('uses a material-style area picker instead of the native select menu', () => {
    const props: Parameters<typeof MaterialRow>[0] & {
      onCreateArea: (scope: 'interior' | 'exterior', name: string) => Promise<unknown>
    } = {
      item: {
        id: 'item-1',
        name: 'Dulux Ceiling White 15L',
        marketPrice: '231.53',
        actualPrice: '231.53',
        quantity: '1',
        workingDays: '0',
        labourPerDay: '0',
        areaId: 'area-ceiling',
        areaName: 'Ceiling',
        areaScope: 'interior',
        isCustom: false,
      },
      areas: [
        { id: 'area-ceiling', scope: 'interior', name: 'Ceiling', active: true, position: 0 },
      ],
      areaScope: 'interior',
      onCreateArea: async () => ({
        ok: true,
        data: { id: 'area-trim', scope: 'interior', name: 'Trim', active: true, position: 1 },
      }),
      onChange: () => undefined,
      onRemove: () => undefined,
    }
    const markup = renderToStaticMarkup(createElement(MaterialRow, props))

    expect(markup).toContain('pbc-areapicker')
    expect(markup).toContain('value="Interior - Ceiling"')
    expect(markup).not.toContain('<select')
    expect(markup).not.toContain('value="__add_area__"')
    expect(markup).not.toContain('>Add area</button>')
    expect(markup).not.toContain('pbc-addrow')
  })

  it('matches the material search dropdown UI when adding a custom area', () => {
    const markup = renderToStaticMarkup(
      createElement(AreaPickerDropdown, {
        query: 'Trim',
        areas: [],
        canCreate: true,
        isCreating: false,
        onSelect: () => undefined,
        onClear: () => undefined,
        onCreate: () => undefined,
      })
    )

    expect(markup).toContain('pbc-areapicker__dropdown')
    expect(markup).toContain('pbc-dropdown')
    expect(markup).toContain('pbc-dropdownitem font-semibold text-[var(--primary)]')
    expect(markup).toContain('Add &quot;Trim&quot; as custom area')
    expect(markup).not.toContain('pbc-btn--primary')
    expect(markup).not.toContain('<select')
  })

  it('uses container-based responsive material row CSS instead of viewport-only grid widths', () => {
    const css = readFileSync('app/styles/components.css', 'utf8')
    const rowCssIndex = css.indexOf('.pbc-materialrow {')
    const listCssIndex = css.indexOf('.pbc-materiallist {')
    const searchCssIndex = css.indexOf('.pbc-materialsearch {')
    const hiddenNoticeCssIndex = css.indexOf('.pbc-materialhiddennotice {')
    const formulaCssIndex = css.indexOf('.pbc-materialformula {')

    expect(rowCssIndex).toBeGreaterThan(-1)
    expect(css.slice(rowCssIndex, rowCssIndex + 260)).toContain('container-type: inline-size')
    expect(css).toContain('@container (min-width: 420px)')
    expect(css).toContain('@container (min-width: 680px)')
    expect(css).toContain('.pbc-materialrow__fields')
    expect(listCssIndex).toBeGreaterThan(-1)
    expect(css.slice(listCssIndex, listCssIndex + 120)).toContain('gap: 14px')
    expect(searchCssIndex).toBeGreaterThan(-1)
    expect(css.slice(searchCssIndex, searchCssIndex + 120)).toContain('margin-bottom: 16px')
    expect(hiddenNoticeCssIndex).toBeGreaterThan(-1)
    expect(css.slice(hiddenNoticeCssIndex, hiddenNoticeCssIndex + 120)).toContain('margin-top: 14px')
    expect(formulaCssIndex).toBeGreaterThan(-1)
    expect(css.slice(formulaCssIndex, formulaCssIndex + 120)).toContain('margin-top: 18px')
  })

  it('keeps material search and hidden filter notices spaced away from material rows', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [
          {
            id: 'item-1',
            name: 'Interior paint',
            marketPrice: '82',
            actualPrice: '82',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-bedroom',
            areaName: 'Bedroom',
            areaScope: 'interior',
            isCustom: false,
          },
          {
            id: 'item-2',
            name: 'Exterior paint',
            marketPrice: '90',
            actualPrice: '90',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-eaves',
            areaName: 'Eaves',
            areaScope: 'exterior',
            isCustom: false,
          },
        ],
        areas: [
          { id: 'area-bedroom', scope: 'interior', name: 'Bedroom', active: true, position: 0 },
          { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
        ],
        areaBreakdown: createAreaBreakdown(new Decimal('100')),
        areaFormulaSelections: {
          interior: { selectedMin: 1, selectedMax: 1 },
          exterior: { selectedMin: 1, selectedMax: 1 },
          roof: { selectedMin: 1, selectedMax: 1 },
        },
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
        onAreaFormulaSelectionChange: () => undefined,
      })
    )

    expect(markup).toContain('pbc-materialsearch')
    expect(markup).toContain('pbc-materiallist')
    expect(markup).toContain('pbc-materialhiddennotice')
    expect(markup).toContain('pbc-materialformula')
    expect(markup).toContain('Interior Formula Results')
    expect(markup).toContain('1 material row is hidden by the Interior filter')
    expect(markup).toContain('pbc-hiddenmatlist')
    expect(markup).toContain('Exterior paint')
    expect(markup).toContain('Exterior - Eaves')
    expect(markup).toContain('$90.00')
    expect(markup).toContain('aria-label="Remove hidden material Exterior paint"')
  })

  it('filters quote area dropdowns by the selected interior or exterior scope', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [
          {
            id: 'item-1',
            name: 'Dulux Wash&Wear Low Sheen Vivid White 4L',
            marketPrice: '82',
            actualPrice: '82',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-bedroom',
            areaName: 'Bedroom',
            areaScope: 'interior',
            isCustom: false,
          },
        ],
        areas: [
          { id: 'area-bedroom', scope: 'interior', name: 'Bedroom', active: true, position: 0 },
          { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
        ],
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('Interior')
    expect(markup).toContain('Exterior')
    expect(markup).toContain('Bedroom')
    expect(markup).not.toContain('Eaves')
  })

  it('shows only the active material section when materials span interior and exterior scopes', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [
          {
            id: 'item-1',
            name: 'Interior paint',
            marketPrice: '82',
            actualPrice: '82',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-bedroom',
            areaName: 'Bedroom',
            areaScope: 'interior',
            isCustom: false,
          },
          {
            id: 'item-2',
            name: 'Exterior paint',
            marketPrice: '95',
            actualPrice: '95',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-eaves',
            areaName: 'Eaves',
            areaScope: 'exterior',
            isCustom: false,
          },
        ],
        areas: [
          { id: 'area-bedroom', scope: 'interior', name: 'Bedroom', active: true, position: 0 },
          { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
        ],
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('Interior - Bedroom')
    expect(markup).toContain('Exterior - Eaves')
    expect(markup).toContain('1 material row is hidden by the Interior filter')
  })

  it('filters visible material rows to the active interior or exterior material section', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [
          {
            id: 'item-1',
            name: 'Interior paint',
            marketPrice: '82',
            actualPrice: '82',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-bedroom',
            areaName: 'Bedroom',
            areaScope: 'interior',
            isCustom: false,
          },
          {
            id: 'item-2',
            name: 'Exterior paint',
            marketPrice: '95',
            actualPrice: '95',
            quantity: '1',
            workingDays: '1',
            labourPerDay: '1',
            areaId: 'area-eaves',
            areaName: 'Eaves',
            areaScope: 'exterior',
            isCustom: false,
          },
        ],
        areas: [
          { id: 'area-bedroom', scope: 'interior', name: 'Bedroom', active: true, position: 0 },
          { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
        ],
        areaBreakdown: createAreaBreakdown(new Decimal('1188.00')),
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('Interior paint')
    expect(markup).toContain('Exterior paint')
    expect(markup).toContain('pbc-hiddenmatlist')
    expect(markup).toContain('Exterior - Eaves')
    expect(markup).toContain('aria-label="Remove hidden material Exterior paint"')
    expect(markup).not.toContain('aria-label="Remove Exterior paint"')
    expect(markup).toContain('Interior material')
    expect(markup).toContain('$82.00')
    expect(markup).toContain('Interior subtotal')
    expect(markup).toContain('$1188.00')
    expect(markup).toContain('Interior Labour Days')
    expect(markup).not.toContain('Final subtotal')
    expect(markup).toContain('Collapse')
  })

  it('assigns new materials to the active material area before adding them', () => {
    const material = assignMaterialToActiveArea(
      {
        id: 'item-1',
        name: 'New exterior paint',
        marketPrice: '95',
        actualPrice: '95',
        quantity: '1',
        workingDays: '0',
        labourPerDay: '0',
        isCustom: true,
      },
      'exterior',
      [
        { id: 'area-bedroom', scope: 'interior', name: 'Bedroom', active: true, position: 0 },
        { id: 'area-eaves', scope: 'exterior', name: 'Eaves', active: true, position: 0 },
      ]
    )

    expect(material.areaId).toBe('area-eaves')
    expect(material.areaName).toBe('Eaves')
    expect(material.areaScope).toBe('exterior')
  })

  it('shows only the active area labour summary under Materials', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialsPanel, {
        materials: [
          {
            id: 'item-1',
            name: 'Interior prep',
            marketPrice: '0',
            actualPrice: '0',
            quantity: '1',
            workingDays: '2',
            labourPerDay: '1.5',
            areaScope: 'interior',
            isCustom: true,
          },
          {
            id: 'item-2',
            name: 'Exterior prep',
            marketPrice: '0',
            actualPrice: '0',
            quantity: '1',
            workingDays: '3',
            labourPerDay: '2',
            areaScope: 'exterior',
            isCustom: true,
          },
        ],
        areas: [],
        onAdd: () => undefined,
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('Labour by area')
    expect(markup).toContain('Interior labour')
    expect(markup).not.toContain('Exterior labour')
    expect(markup).toContain('Working Days')
    expect(markup).toContain('Labour / Day')
    expect(markup).toContain('Labour Days')
    expect(markup).toContain('2.00')
    expect(markup).toContain('1.50')
    expect(markup).toContain('3.00')
    expect(markup).not.toContain('6.00')
    expect(markup).not.toContain('Assigned labour total')
    expect(markup).not.toContain('9.00')
  })

  it('keeps area labour details out of the right Calculation panel', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          items: [
            {
              id: 'item-interior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Interior labour',
              marketPriceSnapshot: '0.00',
              actualPriceSnapshot: '0.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.50',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: 'interior',
              isCustom: true,
              position: 0,
            },
            {
              id: 'item-exterior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Exterior labour',
              marketPriceSnapshot: '0.00',
              actualPriceSnapshot: '0.00',
              quantity: '1.00',
              workingDays: '3.00',
              labourPerDay: '2.00',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: 'exterior',
              isCustom: true,
              position: 1,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Total Working Days')
    expect(markup).toContain('Total Labour Days')
    expect(markup).not.toContain('Area labour')
    expect(markup).not.toContain('Interior total')
    expect(markup).not.toContain('Exterior total')
  })

  it('renders material names as editable fields', () => {
    const markup = renderToStaticMarkup(
      createElement(MaterialRow, {
        item: {
          id: 'item-1',
          name: 'Custom material',
          marketPrice: '10',
          actualPrice: '10',
          quantity: '1',
          workingDays: '1',
          labourPerDay: '1',
          isCustom: true,
        },
        areas: [],
        onChange: () => undefined,
        onRemove: () => undefined,
      })
    )

    expect(markup).toContain('aria-label="Material name"')
    expect(markup).toContain('value="Custom material"')
  })

  it('restores a saved material memo into the editable quote form', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          items: [{
            id: 'item-1',
            quoteId: quoteRecord.id,
            productId: null,
            productNameSnapshot: 'Custom material',
            marketPriceSnapshot: '10.00',
            actualPriceSnapshot: '8.00',
            quantity: '1.00',
            workingDays: '1.00',
            labourPerDay: '1.00',
            areaId: null,
            areaNameSnapshot: null,
            areaScopeSnapshot: 'interior',
            isCustom: true,
            memo: 'Mask the sandstone edge.',
            position: 0,
          }],
        },
      })
    )

    expect(markup).toContain('aria-label="Material memo"')
    expect(markup).toContain('maxLength="4000"')
    expect(markup).toContain('Mask the sandstone edge.')
  })

  it('enables drag reordering for materials in the quote form', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteForm, {
        settings: quoteRecord.pricingSettingsSnapshot,
        areas: [],
        productServices: [],
        quoteLineTemplates: [],
        initialQuote: {
          ...quoteRecord,
          items: [{
            id: 'item-drag-1',
            quoteId: quoteRecord.id,
            productId: null,
            productNameSnapshot: 'Main quote paint',
            marketPriceSnapshot: '10.00',
            actualPriceSnapshot: '8.00',
            quantity: '1.00',
            workingDays: '1.00',
            labourPerDay: '1.00',
            areaId: null,
            areaNameSnapshot: null,
            areaScopeSnapshot: 'interior',
            isCustom: true,
            memo: '',
            position: 0,
          }],
        },
      })
    )

    expect(markup).toContain('aria-label="Drag Main quote paint"')
    expect(markup).toContain('draggable="true"')
  })

  it('shows Jobber customer type without the area sqft field', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('Customer Type')
    expect(markup).toContain('Real Estate')
    expect(markup).not.toContain('Area Sqft')
    expect(markup).not.toContain('Area sqft')
  })

  it('lets the user choose whether the Jobber lookup is a quote or job number', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'job',
        jobberQuoteId: '6789',
        workType: 'Exterior',
        customerType: 'Residential',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('Quote')
    expect(markup).toContain('Job')
    expect(markup).toContain('Jobber Job Number or URL')
  })

  it('shows a reconnect action when Jobber quote fetch needs a reconnect', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Residential',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: 'Jobber connection expired. Reconnect Jobber from Settings.',
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('Reconnect Jobber')
    expect(markup).toContain('/api/jobber/connect')
  })

  it('blocks Jobber lookup and reconnect controls when Jobber is disabled', () => {
    const notice = 'Jobber is disabled in this preview environment.'
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Residential',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: 'Jobber connection expired. Reconnect Jobber from Settings.',
        jobberQuoteDraft: null,
        jobberEnabled: false,
        jobberNotice: notice,
      })
    )

    expect(markup).toContain(notice)
    expect(markup).not.toContain('/api/jobber/connect')
    expect(markup).toContain('disabled="" title="Jobber is disabled in this preview environment."')
  })

  it('keeps the customer and Jobber lookup fields aligned in the first customer row', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Residential',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('pbc-customerline')
    expect(markup).toContain('pbc-customerline__customer')
    expect(markup).toContain('pbc-customerline__lookup')
    expect(markup).toContain('pbc-customerline__mode')
    expect(markup).toContain('pbc-customerline__action')
  })

  it('shows expenses from a converted Jobber job in the quote summary', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: {
          jobberQuoteId: 'encoded-quote-id',
          sourceType: 'quote',
          quoteNumber: '2345',
          createdAt: '2026-05-13T01:23:45Z',
          customerName: 'Jane Customer',
          customerAddress: '10 Main St',
          workType: 'Exterior',
          areaSqft: null,
          customerType: 'Real Estate',
          sourceUrl: 'https://secure.getjobber.com/quotes/2345',
          productsAndServices: [],
          jobExpensesError: null,
          financialSummary: {
            quoteTotal: 0,
            expensesTotal: 245.5,
            profit: -245.5,
            profitMarginPercent: null,
          },
          jobExpenses: [
            {
              jobId: 'job-id-1',
              jobNumber: 6789,
              jobTitle: 'Exterior repaint job',
              jobStatus: 'ACTIVE',
              jobUrl: 'https://secure.getjobber.com/jobs/6789',
              expenses: [
                {
                  id: 'expense-id-1',
                  title: 'Paint supplies',
                  description: 'Primer and rollers',
                  date: '2026-05-14T00:00:00Z',
                  total: 245.5,
                  enteredBy: 'Admin User',
                  paidBy: 'Painter One',
                  reimbursableTo: null,
                },
              ],
            },
          ],
        },
      })
    )

    expect(markup).toContain('Job Expenses')
    expect(markup).toContain('Job #6789')
    expect(markup).toContain('Paint supplies')
    expect(markup).toContain('$245.50')
  })

  it('renders fetched Jobber detail as a collapsible compact snapshot', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: {
          jobberQuoteId: 'encoded-quote-id',
          sourceType: 'quote',
          quoteNumber: '2345',
          createdAt: '2026-05-13T01:23:45Z',
          customerName: 'Jane Customer',
          customerAddress: '10 Main St',
          workType: 'Exterior',
          areaSqft: null,
          customerType: 'Real Estate',
          sourceUrl: 'https://secure.getjobber.com/quotes/2345',
          productsAndServices: [
            {
              id: 'line-1',
              name: 'Exterior repaint',
              category: 'SERVICE',
              description: '',
              quantity: 1,
              unitPrice: 1200,
              totalPrice: 1200,
              linkedName: null,
              textOnly: false,
            },
          ],
          jobExpensesError: null,
          financialSummary: {
            quoteTotal: 1200,
            expensesTotal: 245.5,
            profit: 954.5,
            profitMarginPercent: 79.5,
          },
          jobExpenses: [],
        },
      })
    )

    expect(markup).toContain('<details')
    expect(markup).toContain('<summary')
    expect(markup).toContain('Original Jobber detail')
    expect(markup).toContain('Jobber quote')
    expect(markup).toContain('2345')
    expect(markup).toContain('Exterior repaint')
  })

  it('shows a manual confirm panel when refreshed Jobber data differs', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onApplyJobberRefreshChanges: () => undefined,
        onKeepCurrentJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberActionMode: 'refresh',
        jobberRefreshPreview: {
          status: 'changed',
          refreshedAt: '2026-06-30T00:53:00.000Z',
          summary: [
            {
              field: 'customer',
              label: 'Customer changed',
              before: 'Jane Customer',
              after: 'Jane B Customer',
            },
          ],
        },
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('Jobber changes detected')
    expect(markup).toContain('Customer changed')
    expect(markup).toContain('Jane Customer -&gt; Jane B Customer')
    expect(markup).toContain('Apply Jobber changes')
    expect(markup).toContain('Keep current quote')
  })

  it('shows a no-change status when refreshed Jobber data matches the saved snapshot', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberActionMode: 'refresh',
        jobberRefreshPreview: {
          status: 'unchanged',
          refreshedAt: '2026-06-30T00:53:00.000Z',
          summary: [],
        },
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('No changes since last refresh - 30 June 2026, 10:53 am')
    expect(markup).not.toContain('Apply Jobber changes')
  })

  it('lets the user apply a refreshed Jobber snapshot when there is no previous snapshot to diff', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onApplyJobberRefreshChanges: () => undefined,
        onKeepCurrentJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberActionMode: 'refresh',
        jobberRefreshPreview: {
          status: 'unknown',
          refreshedAt: '2026-06-30T00:53:00.000Z',
          summary: [],
        },
        jobberQuoteDraft: null,
      })
    )

    expect(markup).toContain('Jobber refreshed')
    expect(markup).toContain('Apply Jobber changes')
    expect(markup).toContain('Keep current quote')
  })

  it('shows a reconnect action when Jobber hides job expenses due to permissions', () => {
    const markup = renderToStaticMarkup(
      createElement(CustomerPanel, {
        customerName: 'Jane Customer',
        customerAddress: '10 Main St',
        jobberLookupType: 'quote',
        jobberQuoteId: '2345',
        workType: 'Exterior',
        customerType: 'Real Estate',
        onCustomerNameChange: () => undefined,
        onCustomerAddressChange: () => undefined,
        onJobberQuoteIdChange: () => undefined,
        onJobberLookupTypeChange: () => undefined,
        onFetchJobberQuote: () => undefined,
        onWorkTypeChange: () => undefined,
        isFetchingJobberQuote: false,
        jobberFetchError: null,
        jobberQuoteDraft: {
          jobberQuoteId: 'encoded-quote-id',
          sourceType: 'quote',
          quoteNumber: '2345',
          createdAt: '2026-05-13T01:23:45Z',
          customerName: 'Jane Customer',
          customerAddress: '10 Main St',
          workType: 'Exterior',
          areaSqft: null,
          customerType: 'Real Estate',
          sourceUrl: 'https://secure.getjobber.com/quotes/2345',
          productsAndServices: [],
          jobExpenses: [],
          jobExpensesError: 'Jobber hid Job or Expense data due to permissions. Turn on Jobs Read and Expenses Read, save the app, then Reconnect Jobber so the current token receives the new access.',
          financialSummary: {
            quoteTotal: 0,
            expensesTotal: 0,
            profit: 0,
            profitMarginPercent: null,
          },
        },
      })
    )

    expect(markup).toContain('Reconnect Jobber')
    expect(markup).toContain('/api/jobber/connect')
  })

  it('shows saved Jobber fetch data on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [
              {
                id: 'line-item-1',
                name: 'Exterior repaint',
                category: 'SERVICE',
                description: 'Walls and trim',
                quantity: 1,
                unitPrice: 2500,
                totalPrice: 2500,
                linkedName: null,
              },
            ],
            jobExpenses: [
              {
                jobId: 'job-id-1',
                jobNumber: 6789,
                jobTitle: 'Exterior repaint job',
                jobStatus: 'ACTIVE',
                jobUrl: 'https://secure.getjobber.com/jobs/6789',
                expenses: [
                  {
                    id: 'expense-id-1',
                    title: 'Paint supplies',
                    description: 'Primer',
                    date: '2026-05-14T00:00:00Z',
                    total: 245.5,
                    enteredBy: 'Admin User',
                    paidBy: 'Painter One',
                    reimbursableTo: null,
                  },
                ],
              },
            ],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 2500,
              expensesTotal: 245.5,
              profit: 2254.5,
              profitMarginPercent: 90.2,
            },
          },
        },
      })
    )

    expect(markup).toContain('Jobber Data')
    expect(markup).toContain('Created date')
    expect(markup).toContain('Product / Service')
    expect(markup).toContain('Exterior repaint')
    expect(markup).toContain('Job Expenses')
    expect(markup).toContain('Paint supplies')
    expect(markup).toContain('Jobber profit')
    expect(markup).toContain('90.2%')
  })

  it('does not mount Jobber status or refresh controls on quote detail in preview', () => {
    const notice = 'Jobber is disabled in this preview environment.'
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
        },
        jobberEnabled: false,
        jobberNotice: notice,
      })
    )

    expect(markup).toContain(notice)
    expect(markup).not.toContain('Loading Jobber sync status')
    expect(markup).toContain('disabled="" title="Jobber is disabled in this preview environment."')
  })

  it('shows the Jobber refresh timestamp on quote detail pages in Sydney time', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshotRefreshedAt: '2026-06-29T01:30:00.000Z',
        },
      })
    )

    expect(markup).toContain('Jobber Data')
    expect(markup).toContain('Last refreshed from Jobber: 29 June 2026, 11:30 am')
    expect(markup).not.toContain('Not refreshed yet')
  })

  it('keeps quote detail topbar read-only without duplicated edit or duplicate actions', () => {
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteRecord }))
    const topbarMarkup = markup.slice(markup.indexOf('pbc-topbar'), markup.indexOf('pbc-page'))
    const bodyHeaderMarkup = markup.slice(markup.indexOf('pbc-pagehead pbc-pagehead--detail'), markup.indexOf('pbc-dgrid'))

    expect(topbarMarkup).toContain('Read-only')
    expect(topbarMarkup).toContain('Quotes')
    expect(topbarMarkup).not.toContain('Edit quote')
    expect(topbarMarkup).not.toContain('Duplicate')
    expect(bodyHeaderMarkup).toContain('Edit')
    expect(bodyHeaderMarkup).toContain('Duplicate')
    expect(markup).toContain('Delete')
  })

  it('shows the calculation card on read-only quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          workingDays: '1.00',
          labourPerDay: '1.00',
        },
      })
    )
    const summaryIndex = markup.indexOf('Summary')
    const formulaIndex = markup.indexOf('Formula results')
    const calculationIndex = markup.indexOf('pbc-calcpanel')
    const calculationMarkup = markup.slice(calculationIndex, markup.indexOf('pbc-summary__heroLabel'))
    const leadMarkup = markup.slice(markup.indexOf('pbc-dlead'), markup.indexOf('pbc-summary__heroLabel'))

    expect(leadMarkup).toContain('pbc-dstack')
    expect(calculationMarkup).toContain('pbc-calcpanel')
    expect(calculationMarkup).toContain('Total Working Days')
    expect(calculationMarkup).toContain('Total Labour Days')
    expect(calculationMarkup).toContain('1.00')
    expect(summaryIndex).toBeLessThan(formulaIndex)
    expect(formulaIndex).toBeLessThan(calculationIndex)
  })

  it.each([true, false])('shows the original daily crew for fractional labour, legacy: %s', legacy => {
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, {
      quote: {
        ...quoteRecord, workingDays: '0.25', labourPerDay: '0.38', legacyDailyCrew: legacy ? '1.51' : undefined,
        items: legacy ? [] : [{
          id: 'work', quoteId: quoteRecord.id, productId: null, productNameSnapshot: 'Work',
          marketPriceSnapshot: '0', actualPriceSnapshot: '0', quantity: '1', workingDays: '0.25', labourPerDay: '1.51',
          areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0,
        }],
      },
    }))
    const summary = markup.slice(markup.indexOf('Labour per day'), markup.indexOf('Total man-days'))
    expect(summary).toContain('1.51')
  })

  it('shows detail summary labour and material totals with corrected labour labels', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          workingDays: '5.00',
          labourPerDay: '12.50',
          items: [
            {
              id: 'item-summary',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Summary paint',
              marketPriceSnapshot: '100.00',
              actualPriceSnapshot: '80.00',
              quantity: '1.00',
              workingDays: '5.00',
              labourPerDay: '2.50',
              areaId: null,
              areaNameSnapshot: 'Bedroom',
              areaScopeSnapshot: 'interior',
              isCustom: true,
              position: 0,
            },
          ],
        },
      })
    )
    const summaryMarkup = markup.slice(markup.indexOf('Summary'), markup.indexOf('Formula results'))
    const formulaMarkup = markup.slice(markup.indexOf('Formula results'), markup.indexOf('pbc-summary__heroLabel'))

    expect(summaryMarkup).toContain('Total working days')
    expect(summaryMarkup).toContain('5.00')
    expect(summaryMarkup).toContain('Labour per day')
    expect(summaryMarkup).toContain('2.50')
    expect(summaryMarkup).toContain('Total man-days')
    expect(summaryMarkup).toContain('12.50')
    expect(summaryMarkup).not.toContain('62.50')
    expect(summaryMarkup).toContain('Final subtotal ex GST')
    expect(summaryMarkup).toContain('Material total')
    expect(summaryMarkup).toContain('$100.00')
    expect(summaryMarkup).toContain('Total Labour')
    expect(summaryMarkup).toContain('$2450.00')
    expect(formulaMarkup).toContain('Total Labour')
    expect(formulaMarkup).toContain('$2450.00')
  })

  it('shows the human Jobber quote number in summary before falling back to encoded ID', () => {
    const withQuoteNumberMarkup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [],
            jobExpenses: [],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 0,
              expensesTotal: 0,
              profit: 0,
              profitMarginPercent: null,
            },
          },
        },
      })
    )
    const fallbackMarkup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshot: null,
        },
      })
    )

    expect(withQuoteNumberMarkup).toContain('Jobber quote')
    expect(withQuoteNumberMarkup).toContain('#2345')
    expect(withQuoteNumberMarkup).not.toContain('Jobber ID')
    expect(fallbackMarkup).toContain('Jobber ID')
    expect(fallbackMarkup).toContain('#encoded-quote-id')
  })

  it('surfaces read-only Jobber refresh status in summary without duplicating the refresh button', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshotRefreshedAt: '2026-06-29T01:30:00.000Z',
          jobberSnapshotChangeStatus: 'changed',
        },
      })
    )
    const summaryMarkup = markup.slice(markup.indexOf('Summary'), markup.indexOf('Formula results'))

    expect(summaryMarkup).toContain('Jobber status')
    expect(summaryMarkup).toContain('Changed since last refresh')
    expect(summaryMarkup).toContain('29 June 2026, 11:30 am')
    expect(summaryMarkup).not.toContain('Refresh from Jobber')
    expect(markup).toContain('Refresh from Jobber')
  })

  it('falls back when the Jobber refresh timestamp is invalid', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshotRefreshedAt: 'not-a-date',
        },
      })
    )

    expect(markup).toContain('Last refreshed from Jobber: Not refreshed yet')
    expect(markup).not.toContain('Invalid Date')
  })

  it('shows the Jobber refresh action when a quote is linked to Jobber', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
        },
      })
    )

    expect(markup).toContain('Jobber Data')
    expect(markup).toContain('Refresh from Jobber')
    expect(markup).toContain('Not refreshed yet')
  })

  it('shows a Jobber snapshot change warning with summary rows on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshotChangeStatus: 'changed',
          jobberSnapshotChangeSummary: [
            {
              field: 'customer',
              label: 'Customer changed',
              before: 'Jane Customer',
              after: 'Jane B Customer',
            },
            {
              field: 'financialSummary',
              label: 'Jobber quote total changed',
              before: '$2500.00',
              after: '$2750.00',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Jobber changed since the previous snapshot.')
    expect(markup).toContain('Customer changed: Jane Customer -&gt; Jane B Customer')
    expect(markup).toContain('Jobber quote total changed: $2500.00 -&gt; $2750.00')
    expect(markup).toContain('pbc-alert pbc-alert--warning')
  })

  it('shows persisted Jobber refresh errors on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSnapshotRefreshError: 'Jobber API timeout.',
        },
      })
    )

    expect(markup).toContain('Jobber API timeout.')
    expect(markup).toContain('pbc-alert pbc-alert--danger')
    expect(markup).toContain('role="alert"')
  })

  it('keeps Jobber original Product Service items scrollable in the quote summary', () => {
    const markup = renderToStaticMarkup(
      createElement(JobberQuoteSummary, {
        quote: {
          jobberQuoteId: 'encoded-quote-id',
          sourceType: 'quote',
          quoteNumber: '2345',
          createdAt: '2026-05-13T01:23:45Z',
          customerName: 'Jane Customer',
          customerAddress: '10 Main St',
          workType: 'Exterior',
          areaSqft: null,
          customerType: 'Real Estate',
          sourceUrl: 'https://secure.getjobber.com/quotes/2345',
          productsAndServices: [
            {
              id: 'line-item-1',
              name: 'Exterior repaint',
              category: 'SERVICE',
              description: 'Walls and trim',
              quantity: 1,
              unitPrice: 2500,
              totalPrice: 2500,
              linkedName: null,
            },
          ],
          jobExpenses: [],
          jobExpensesError: null,
          financialSummary: {
            quoteTotal: 2500,
            expensesTotal: 0,
            profit: 2500,
            profitMarginPercent: 100,
          },
        },
      })
    )

    expect(markup).toContain('pbc-jobber-original-scroll')
    expect(markup).not.toContain('max-h-80')
  })

  it('lets the Jobber original scroll class override the shared list overflow rule', () => {
    const css = readFileSync('app/styles/components.css', 'utf8')
    const listScrollIndex = css.indexOf('.pbc-list.pbc-jobber-original-scroll {')

    expect(listScrollIndex).toBeGreaterThan(-1)
    expect(css.slice(listScrollIndex, listScrollIndex + 180)).toContain('overflow-y: auto')
  })

  it('hides Jobber profit on quote detail pages when job expenses are unavailable', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [],
            jobExpenses: [],
            jobExpensesError: 'Jobber hid Job or Expense data due to permissions.',
            financialSummary: {
              quoteTotal: 2500,
              expensesTotal: 245.5,
              profit: 2254.5,
              profitMarginPercent: 90.2,
            },
          },
        },
      })
    )

    expect(markup).not.toContain('Jobber profit')
    expect(markup).not.toContain('Profit margin')
    expect(markup).not.toContain('90.2%')
  })

  it('shows app-saved Product / Service line items on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteLines: [
            {
              id: 'app-line-1',
              quoteId: quoteRecord.id,
              kind: 'text',
              name: 'Ceiling',
              description: 'All interior ceiling\n2 coats of Dulux ceiling paint',
              quantity: '1.00',
              unitPrice: '0.00',
              totalPrice: '0.00',
              taxable: false,
              clientVisible: true,
              jobberLineItemId: 'jobber-line-1',
              linkedProductOrServiceId: null,
              position: 0,
              createdAt: '2026-05-19T00:00:00Z',
              updatedAt: '2026-05-19T00:00:00Z',
            },
            {
              id: 'app-line-2',
              quoteId: quoteRecord.id,
              kind: 'line_item',
              name: 'Total',
              description: 'Public quote total',
              quantity: '1.00',
              unitPrice: '3478.93',
              totalPrice: '3478.93',
              taxable: true,
              clientVisible: true,
              jobberLineItemId: 'jobber-line-2',
              linkedProductOrServiceId: null,
              position: 1,
              createdAt: '2026-05-19T00:00:00Z',
              updatedAt: '2026-05-19T00:00:00Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('App Product / Service')
    expect(markup).toContain('Ceiling')
    expect(markup).toContain('All interior ceiling')
    expect(markup).toContain('Total')
    expect(markup).toContain('$3478.93')
  })

  it('fails closed while the durable Jobber status is loading instead of authorizing a legacy retry', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteId: 'encoded-quote-id',
          jobberSyncStatus: 'failed',
          jobberSyncError: 'Jobber rejected the saved line item.',
          jobberQuoteLines: [
            {
              id: 'app-line-1',
              quoteId: quoteRecord.id,
              kind: 'line_item',
              name: 'Total',
              description: 'Public quote total',
              quantity: '1.00',
              unitPrice: '1000.00',
              totalPrice: '1000.00',
              taxable: true,
              clientVisible: true,
              jobberLineItemId: null,
              linkedProductOrServiceId: null,
              position: 0,
              createdAt: '2026-06-26T00:00:00.000Z',
              updatedAt: '2026-06-26T00:00:00.000Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Checking the durable record')
    expect(markup).not.toContain('Jobber rejected the saved line item.')
    expect(markup).not.toContain('Retry sync')
  })

  it('shows saved internal memos on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          memos: [
            {
              id: 'memo-1',
              quoteId: quoteRecord.id,
              body: 'Call before arriving.\nUse the side gate.',
              position: 0,
              createdAt: '2026-05-28T00:00:00Z',
              updatedAt: '2026-05-28T00:00:00Z',
              createdBy: 'user-1',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Internal Memos')
    expect(markup).toContain('Memo 1')
    expect(markup).toContain('Call before arriving.')
    expect(markup).toContain('Use the side gate.')
  })

  it('shows quote-local material memos on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          items: [{
            id: 'item-1',
            quoteId: quoteRecord.id,
            productId: null,
            productNameSnapshot: 'Custom paint',
            marketPriceSnapshot: '100.00',
            actualPriceSnapshot: '80.00',
            quantity: '1.00',
            workingDays: '1.00',
            labourPerDay: '1.00',
            areaId: null,
            areaNameSnapshot: null,
            areaScopeSnapshot: 'interior',
            isCustom: true,
            memo: 'Detail material memo',
            position: 0,
          }],
          options: [{
            id: 'option-1',
            quoteId: quoteRecord.id,
            title: 'Optional garage',
            workingDays: '0.00',
            labourPerDay: '0.00',
            materialMarket: '50.00',
            materialActual: '40.00',
            formula1Total: '50.00',
            formula2Total: '50.00',
            formula3Total: '71.43',
            formula4Total: '50.00',
            formula5Total: '71.43',
            selectedMin: 1,
            selectedMax: 1,
            subtotal: '50.00',
            finalTotal: '55.00',
            position: 0,
            items: [{
              id: 'option-item-1',
              optionId: 'option-1',
              productId: null,
              productNameSnapshot: 'Option paint',
              marketPriceSnapshot: '50.00',
              actualPriceSnapshot: '40.00',
              quantity: '1.00',
              workingDays: '0.00',
              labourPerDay: '0.00',
              areaId: null,
              areaNameSnapshot: null,
              areaScopeSnapshot: 'interior',
              isCustom: true,
              memo: 'Option detail material memo',
              position: 0,
            }],
          }],
        },
      })
    )

    expect(markup).toContain('Detail material memo')
    expect(markup).toContain('Option detail material memo')
  })

  it('shows price history on quote detail pages when revisions exist', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          priceRevisions: [
            {
              id: 'revision-1',
              quoteId: quoteRecord.id,
              revisionNumber: 1,
              eventType: 'created',
              previousSubtotal: null,
              previousFinalTotal: null,
              newSubtotal: '2550.00',
              newFinalTotal: '2805.00',
              previousJobberLinesTotal: null,
              newJobberLinesTotal: null,
              previousOptionsSubtotal: null,
              newOptionsSubtotal: '500.00',
              previousOptionsFinalTotal: null,
              newOptionsFinalTotal: '550.00',
              changedBy: 'user-1',
              changedByName: 'Mia Kang',
              changedByEmail: 'mia@example.com',
              changedAt: '2026-06-20T01:00:00.000Z',
            },
            {
              id: 'revision-2',
              quoteId: quoteRecord.id,
              revisionNumber: 2,
              eventType: 'updated',
              previousSubtotal: '2550.00',
              previousFinalTotal: '2805.00',
              newSubtotal: '3000.00',
              newFinalTotal: '3300.00',
              previousJobberLinesTotal: null,
              newJobberLinesTotal: null,
              previousOptionsSubtotal: '500.00',
              newOptionsSubtotal: '700.00',
              previousOptionsFinalTotal: '550.00',
              newOptionsFinalTotal: '770.00',
              changedBy: 'user-2',
              changedByName: null,
              changedByEmail: 'estimator@example.com',
              changedAt: '2026-06-21T02:30:00.000Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Price History')
    expect(markup).toContain('Revision 1')
    expect(markup).toContain('Created')
    expect(markup).toContain('$2550.00')
    expect(markup).toContain('$3000.00')
    expect(markup).toContain('+$450.00')
    expect(markup).toContain('Options')
    expect(markup).toContain('Options $500.00')
    expect(markup).toContain('$700.00')
    expect(markup).toContain('+$200.00')
    expect(markup).not.toContain('$2805.00')
    expect(markup).not.toContain('$3300.00')
    expect(markup).toContain('estimator@example.com')
  })

  it('collapses older price history beyond the latest revision on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          priceRevisions: [
            {
              id: 'revision-1',
              quoteId: quoteRecord.id,
              revisionNumber: 1,
              eventType: 'created',
              previousSubtotal: null,
              previousFinalTotal: null,
              newSubtotal: '2550.00',
              newFinalTotal: '2805.00',
              previousJobberLinesTotal: null,
              newJobberLinesTotal: null,
              previousOptionsSubtotal: null,
              newOptionsSubtotal: null,
              previousOptionsFinalTotal: null,
              newOptionsFinalTotal: null,
              changedBy: 'user-1',
              changedByName: 'Mia Kang',
              changedByEmail: 'mia@example.com',
              changedAt: '2026-06-20T01:00:00.000Z',
            },
            {
              id: 'revision-2',
              quoteId: quoteRecord.id,
              revisionNumber: 2,
              eventType: 'updated',
              previousSubtotal: '2550.00',
              previousFinalTotal: '2805.00',
              newSubtotal: '3000.00',
              newFinalTotal: '3300.00',
              previousJobberLinesTotal: null,
              newJobberLinesTotal: null,
              previousOptionsSubtotal: null,
              newOptionsSubtotal: null,
              previousOptionsFinalTotal: null,
              newOptionsFinalTotal: null,
              changedBy: 'user-2',
              changedByName: null,
              changedByEmail: 'estimator@example.com',
              changedAt: '2026-06-21T02:30:00.000Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('Revision 2')
    expect(markup).toContain('Show older 1 revision')
    expect(markup).toContain('pbc-detailmore')
    expect(markup.indexOf('Revision 2')).toBeLessThan(markup.indexOf('Show older 1 revision'))
    expect(markup.indexOf('Show older 1 revision')).toBeLessThan(markup.indexOf('Revision 1'))
  })

  it('wraps the saved Jobber snapshot details without hiding the refresh action', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberSnapshot: {
            jobberQuoteId: 'encoded-quote-id',
            sourceType: 'quote',
            quoteNumber: '2345',
            createdAt: '2026-05-13T01:23:45Z',
            customerName: 'Jane Customer',
            customerAddress: '10 Main St',
            workType: 'Exterior',
            areaSqft: null,
            customerType: 'Real Estate',
            sourceUrl: 'https://secure.getjobber.com/quotes/2345',
            productsAndServices: [],
            jobExpenses: [],
            jobExpensesError: null,
            financialSummary: {
              quoteTotal: 0,
              expensesTotal: 0,
              profit: 0,
              profitMarginPercent: null,
            },
          },
        },
      })
    )

    expect(markup).toContain('Refresh from Jobber')
    expect(markup).toContain('Show saved Jobber snapshot')
    expect(markup).toContain('Created date')
    expect(markup.indexOf('Refresh from Jobber')).toBeLessThan(markup.indexOf('Show saved Jobber snapshot'))
  })

  it('collapses long app product and service descriptions on quote detail pages', () => {
    const longDescription = 'Long public scope. '.repeat(24)
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          jobberQuoteLines: [
            {
              id: 'line-long-description',
              quoteId: quoteRecord.id,
              jobberLineItemId: null,
              kind: 'text',
              name: 'Long scope',
              description: longDescription,
              quantity: null,
              unitPrice: null,
              totalPrice: null,
              taxable: false,
              clientVisible: true,
              linkedProductOrServiceId: null,
              position: 0,
              createdAt: '2026-05-14T00:00:00Z',
              updatedAt: '2026-05-14T00:00:00Z',
            },
          ],
        },
      })
    )

    expect(markup).toContain('pbc-detaildesc')
    expect(markup).toContain('Show description')
    expect(markup).toContain(longDescription.trim())
  })

  it('shows saved option totals on quote detail pages without changing the main final total', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          finalTotal: '2550.00',
          options: [
            {
              id: 'option-1',
              quoteId: quoteRecord.id,
              title: 'Option 1 - Garage door repaint',
              workingDays: '1.00',
              labourPerDay: '1.00',
              materialMarket: '50.00',
              materialActual: '50.00',
              formula1Total: '550.00',
              formula2Total: '648.00',
              formula3Total: '663.00',
              formula4Total: '525.00',
              formula5Total: '559.00',
              selectedMin: 1,
              selectedMax: 1,
              subtotal: '550.00',
              finalTotal: '550.00',
              position: 0,
              items: [],
            },
          ],
        },
      })
    )

    expect(markup).toContain('Final')
    expect(markup).toContain('$2550.00')
    expect(markup).toContain('Optional Add-ons')
    expect(markup).toContain('Option 1 - Garage door repaint')
    expect(markup).toContain('$550.00')
    expect(markup).toContain('not included in main total')
  })

  it('shows edit and delete actions on quote detail pages', () => {
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteRecord }))

    expect(markup).toContain('Edit')
    expect(markup).toContain(`/quotes/${quoteRecord.id}/edit`)
    expect(markup).toContain('Duplicate')
    expect(markup).toContain('<form')
    expect(markup).not.toContain(`/quotes/${quoteRecord.id}/duplicate`)
    expect(markup).toContain('Delete')
  })

  it('shows who created each quote on quote cards and detail pages', () => {
    const cardMarkup = renderToStaticMarkup(createElement(QuoteCard, { quote: quoteRecord }))
    const detailMarkup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteRecord }))

    expect(cardMarkup).toContain('Created by Mia Kang')
    expect(detailMarkup).toContain('Created by')
    expect(detailMarkup).toContain('Mia Kang')
  })

  it('shows subtotal on the card and separates the saved GST and total on detail without rows', () => {
    const quoteWithGstIncludedTotal = {
      ...quoteRecord,
      subtotal: '1455.74',
      finalTotal: '1601.31',
    }

    const cardMarkup = renderToStaticMarkup(createElement(QuoteCard, { quote: quoteWithGstIncludedTotal }))
    const detailMarkup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteWithGstIncludedTotal }))

    expect(cardMarkup).toContain('$1455.74')
    expect(cardMarkup).not.toContain('$1601.31')
    expect(detailMarkup).toContain('$1455.74')
    expect(detailMarkup).toContain('GST 10%</span><b class="mono">$145.57')
    expect(detailMarkup).toContain('Total (Inc GST)</span><b class="mono">$1601.31')
  })

  it('uses the final subtotal summary as the only detail total hero', () => {
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteRecord }))

    expect(markup).not.toContain('Final quote - inc GST')
    expect(markup).toContain('pbc-summary__heroLabel">Final subtotal')
    expect(markup).toContain('pbc-card pbc-summary')
  })

  it('shows the saved area formula selection on quote detail pages', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          workType: 'Exterior',
          selectedMin: 4,
          selectedMax: 1,
          interiorSelectedMin: 4,
          interiorSelectedMax: 1,
          exteriorSelectedMin: 2,
          exteriorSelectedMax: 3,
          items: [
            {
              id: 'item-exterior',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Exterior assigned row',
              marketPriceSnapshot: '100.00',
              actualPriceSnapshot: '100.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Fence',
              areaScopeSnapshot: 'exterior',
              isCustom: true,
              position: 0,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Range F2-F3')
    expect(markup).toContain('Exterior selected subtotal')
    expect(markup).not.toContain('Range F4-F1')
  })

  it('shows roof formula results on quote detail pages when roof rows exist', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteDetailView, {
        quote: {
          ...quoteRecord,
          workType: 'Roof',
          selectedMin: 4,
          selectedMax: 1,
          roofSelectedMin: 2,
          roofSelectedMax: 5,
          items: [
            {
              id: 'item-roof',
              quoteId: quoteRecord.id,
              productId: null,
              productNameSnapshot: 'Roof membrane',
              marketPriceSnapshot: '120.00',
              actualPriceSnapshot: '120.00',
              quantity: '1.00',
              workingDays: '2.00',
              labourPerDay: '1.00',
              areaId: null,
              areaNameSnapshot: 'Roof',
              areaScopeSnapshot: 'roof',
              isCustom: true,
              position: 0,
            },
          ],
        },
      })
    )

    expect(markup).toContain('Roof selected subtotal')
    expect(markup).toContain('Range F2-F5')
    expect(markup).not.toContain('Interior selected subtotal')
    expect(markup).not.toContain('Exterior selected subtotal')
  })

  it('displays stored amounts including GST on detail when no scope was assigned', () => {
    const quote: QuoteRecord = { ...quoteRecord, subtotal: '600.00', finalTotal: '660.00',
      items: [{ id: 'unassigned', quoteId: quoteRecord.id, productId: null, productNameSnapshot: 'Paint',
        marketPriceSnapshot: '100', actualPriceSnapshot: '100', quantity: '1', workingDays: '1', labourPerDay: '1',
        areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0 }] }
    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote }))
    expect(markup).toContain('$600.00')
    expect(markup).toContain('$60.00')
    expect(markup).toContain('$660.00')
    expect(markup).toContain('overall formula')
  })

  it('uses grouped area subtotal as the detail final subtotal when unassigned rows exist', () => {
    const quoteWithUnassignedRows = {
      ...quoteRecord,
      subtotal: '999.99',
      finalTotal: '1099.99',
      selectedMin: 1 as const,
      selectedMax: 1 as const,
      items: [
        {
          id: 'item-interior',
          quoteId: quoteRecord.id,
          productId: null,
          productNameSnapshot: 'Interior assigned row',
          marketPriceSnapshot: '10.00',
          actualPriceSnapshot: '10.00',
          quantity: '1.00',
          workingDays: '1.00',
          labourPerDay: '1.00',
          areaId: null,
          areaNameSnapshot: 'Bedroom',
          areaScopeSnapshot: 'interior' as const,
          isCustom: true,
          position: 0,
        },
        {
          id: 'item-unassigned',
          quoteId: quoteRecord.id,
          productId: null,
          productNameSnapshot: 'Unassigned row',
          marketPriceSnapshot: '400.00',
          actualPriceSnapshot: '400.00',
          quantity: '1.00',
          workingDays: '1.00',
          labourPerDay: '1.00',
          areaId: null,
          areaNameSnapshot: null,
          areaScopeSnapshot: null,
          isCustom: true,
          position: 1,
        },
      ],
    }

    const markup = renderToStaticMarkup(createElement(QuoteDetailView, { quote: quoteWithUnassignedRows }))

    expect(markup).toContain('Final subtotal ex GST')
    expect(markup).toContain('$510.00')
    expect(markup).toContain('Labour total</span><span class="mono">$500.00')
    expect(markup).toContain('Material total</span><span class="mono">$10.00')
    expect(markup).toContain('RRP $400.00')
    expect(markup).not.toContain('$999.99')
    expect(markup).not.toContain('$1099.99')
  })
})
