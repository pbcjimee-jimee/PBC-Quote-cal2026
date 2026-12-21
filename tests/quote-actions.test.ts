import { beforeEach, describe, expect, it, vi } from 'vitest'
import { revalidatePath } from 'next/cache'
import { createQuote, deleteQuote, duplicateQuote, findSavedQuoteForJobberQuote, getQuote, refreshJobberQuoteSnapshot, retryJobberQuoteSync, updateQuote } from '@/lib/actions/quotes'
import { createProduct, updateProduct } from '@/lib/actions/products'
import { resetDevData } from '@/lib/dev-data'

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}))
vi.mock('server-only', () => ({}))

describe('quote actions', () => {
  it('keeps the manual price marker and verbatim description on dev save and duplicate', async () => {
    const description = '    Retain this line\n  and this.\n'
    const jobberQuoteLines = [{ name: 'Total', kind: 'line_item', quantity: 1, unitPrice: 0, manualUnitPrice: true, description }]
    const created = await createQuote({ workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [], jobberQuoteLines })
    if (!created.ok) throw new Error(created.error)
    const duplicate = await duplicateQuote(created.data.id)
    if (!duplicate.ok) throw new Error(duplicate.error)
    for (const id of [created.data.id, duplicate.data.id]) {
      expect(await getQuote(id)).toMatchObject({ data: { jobberQuoteLines: [{ description, unitPrice: '0.00', manualUnitPrice: true }] } })
    }
  })

  it('duplicates legacy quote labour without multiplying or rounding the crew twice', async () => {
    const created = await createQuote({ workingDays: 3.25, labourPerDay: 1.5, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [] })
    if (!created.ok) throw new Error(created.error)
    const duplicate = await duplicateQuote(created.data.id)
    if (!duplicate.ok) throw new Error(duplicate.error)
    expect(await getQuote(duplicate.data.id)).toMatchObject({ data: {
      workingDays: '3.25', labourPerDay: '4.88', subtotal: '2437.50', finalTotal: '2681.25',
    } })
  })

  it('rounds each public line before summing the stored revision amount', async () => {
    const jobberQuoteLines = ['Paint', 'Trim'].map(name => ({ name, kind: 'line_item', quantity: 0.5, unitPrice: 1.01 }))
    const created = await createQuote({ workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [], jobberQuoteLines })
    if (!created.ok) throw new Error(created.error)
    expect(await getQuote(created.data.id)).toMatchObject({ data: {
      jobberQuoteLines: [{ totalPrice: '0.51' }, { totalPrice: '0.51' }],
      priceRevisions: [{ newJobberLinesTotal: '1.02' }],
    } })
  })

  it('prices fractional unassigned quantities using the cent-rounded material sum before GST', async () => {
    const item = { productNameSnapshot: 'Paint', quantity: 0.5, marketPriceSnapshot: 10.09, actualPriceSnapshot: 10.09, isCustom: true, position: 0 }
    const created = await createQuote({ workingDays: 0, labourPerDay: 0, materialMarket: 5.045, materialActual: 5.045, selectedMin: 1, selectedMax: 1, items: [item] })
    if (!created.ok) throw new Error(created.error)
    expect(await getQuote(created.data.id)).toMatchObject({ data: { subtotal: '5.05', finalTotal: '5.56' } })
  })

  it('keeps unassigned labour and materials in the overall amount until a scope is assigned', async () => {
    const item = { productNameSnapshot: 'Paint', quantity: 1, marketPriceSnapshot: 100, actualPriceSnapshot: 100, isCustom: true, position: 0, workingDays: 1, labourPerDay: 1 }
    const input = { workingDays: 1, labourPerDay: 1, materialMarket: 100, materialActual: 100, selectedMin: 1, selectedMax: 1, items: [item] }
    const created = await createQuote(input)
    if (!created.ok) throw new Error(created.error)
    const id = created.data.id
    expect(await getQuote(id)).toMatchObject({ data: { subtotal: '600.00', finalTotal: '660.00' } })
    const freeRow = { ...item, areaScopeSnapshot: 'roof', marketPriceSnapshot: 0, actualPriceSnapshot: 0, workingDays: 0, position: 1 }
    expect(await updateQuote({ ...input, id, items: [item, freeRow] })).toMatchObject({ ok: true })
    expect(await getQuote(id)).toMatchObject({ data: { subtotal: '0.00', finalTotal: '0.00' } })
  })

  it('reports that dev saves never start a requested sync', async () => {
    const input = { workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [] }
    const created = await createQuote({ ...input, syncJobber: true })
    expect(created).toMatchObject({ ok: true, data: { syncStarted: false } })
    if (!created.ok) throw new Error(created.error)
    expect(await updateQuote({ ...input, id: created.data.id, syncJobber: true })).toMatchObject({ ok: true, data: { syncStarted: false } })
    const plain = await updateQuote({ ...input, id: created.data.id })
    if (!plain.ok) throw new Error(plain.error)
    expect(plain.data).not.toHaveProperty('syncStarted')
  })

  it('blocks Job sync in dev create and update while preserving local saves', async () => {
    const jobberSnapshot = {
      jobberQuoteId: 'job-123', sourceType: 'job', quoteNumber: '123', createdAt: '2026-11-12T00:00:00Z', customerName: 'Job customer',
      customerAddress: '12 Paint St', workType: 'Interior', areaSqft: null, customerType: 'Residential', sourceUrl: 'https://secure.getjobber.com/jobs/123',
      productsAndServices: [], jobExpenses: [], jobExpensesError: null,
      financialSummary: { quoteTotal: 0, expensesTotal: 0, profit: 0, profitMarginPercent: null },
    }
    const input = { jobberQuoteId: 'job-123', jobberSnapshot, workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [] }
    const refusal = { ok: false, code: 'VALIDATION', error: 'Loaded from a Jobber Job. Jobber sync is available only for quotes loaded as a Quote.' }
    expect(await createQuote({ ...input, syncJobber: true })).toEqual(refusal)
    const created = await createQuote(input)
    if (!created.ok) throw new Error(created.error)
    const id = created.data.id
    expect(await createQuote({ ...input, jobberSnapshot: undefined, syncJobber: true, replaceExistingQuoteId: id })).toEqual(refusal)
    expect(await updateQuote({ ...input, id, syncJobber: true })).toEqual(refusal)
    expect(await updateQuote({ ...input, id, jobberSnapshot: undefined, syncJobber: true })).toEqual(refusal)
    expect((await updateQuote({ ...input, id, jobberSnapshot: undefined, syncJobber: false })).ok).toBe(true)
    expect((await createQuote({ ...input, syncJobber: false, replaceExistingQuoteId: id })).ok).toBe(true)
  })

  it('requires explicit replacement in dev mode and preserves saved data until confirmed', async () => {
    const input = { customerName: 'Original', jobberQuoteId: 'phase-1-quote', workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [], memos: [{ body: 'Keep this memo', position: 0 }] }
    const created = await createQuote(input)
    if (!created.ok) throw new Error(created.error)
    expect(await findSavedQuoteForJobberQuote({ jobberQuoteId: input.jobberQuoteId })).toEqual({ ok: true, data: { id: created.data.id, inTrash: false } })
    for (const replaceExistingQuoteId of [undefined, 'wrong-id']) {
      expect(await createQuote({ ...input, customerName: 'Replacement', memos: [], replaceExistingQuoteId })).toMatchObject({ ok: false, code: 'EXISTING_QUOTE', existingQuoteId: created.data.id })
    }
    expect(await getQuote(created.data.id)).toMatchObject({ ok: true, data: { customerName: 'Original', version: 1, memos: [expect.objectContaining({ body: 'Keep this memo' })] } })
    expect(await createQuote({ ...input, customerName: 'Replacement', memos: [], replaceExistingQuoteId: created.data.id })).toEqual({ ok: true, data: { id: created.data.id } })
    expect(await getQuote(created.data.id)).toMatchObject({ ok: true, data: { customerName: 'Replacement', version: 2, memos: [] } })
    const duplicate = await duplicateQuote(created.data.id)
    expect(duplicate.ok).toBe(true)
    if (duplicate.ok) expect(duplicate.data.id).not.toBe(created.data.id)
    expect(await deleteQuote(created.data.id, 2)).toMatchObject({ ok: true })
    expect(await findSavedQuoteForJobberQuote({ jobberQuoteId: input.jobberQuoteId })).toEqual({ ok: true, data: { id: created.data.id, inTrash: true } })
    expect(await createQuote({ ...input, replaceExistingQuoteId: created.data.id })).toMatchObject({ ok: false, error: expect.stringContaining('Trash') })
    expect(await findSavedQuoteForJobberQuote({ quoteNumber: 'unsaved' })).toEqual({ ok: true, data: null })
  })
  it('rejects an AI run in dev no-auth mode instead of saving unverifiable provenance', async () => {
    const input = { workingDays: 0, labourPerDay: 0, materialMarket: 0, materialActual: 0, selectedMin: 1, selectedMax: 1, items: [], aiDraftRunId: '00000000-0000-4000-8000-000000000001' }
    expect(await createQuote(input)).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(await updateQuote({ ...input, id: 'quote-1' })).toMatchObject({ ok: false, code: 'VALIDATION' })
  })
  it('round-trips Timber comparisons and duplicates with fresh keys and current Aqua pricing', async () => {
    const product = await createProduct({ productLine: 'Synthetic Aquanamel', rrpPrice: 30 })
    if (!product.ok) throw new Error(product.error)
    const logicalKey = '00000000-0000-4000-8000-000000000231'
    const key = '00000000-0000-4000-8000-000000000431'
    const input = { customerName: 'Timber round trip', workingDays: 0, labourPerDay: 0,
      materialMarket: 10, materialActual: 10, selectedMin: 1, selectedMax: 1, jobberSaveMode: 'priced_line_items',
      items: [{ logicalKey, timberRole: 'finish', productNameSnapshot: 'Base trim', marketPriceSnapshot: 10,
        actualPriceSnapshot: 10, quantity: 1, workingDays: 0, labourPerDay: 0, areaId: 'interior-1', areaScopeSnapshot: 'interior', isCustom: true }],
      paintComparisons: [{ version: 1, key, alternatives: [{ targetLogicalKey: logicalKey, previousRole: 'finish', acknowledgedSourceProductId: null,
        product: { productId: product.data.id, name: 'Aqua', marketPrice: '30', actualPrice: '999' },
        quantity: { mode: 'inherit', value: '1' }, workingDays: { mode: 'inherit', value: '0' }, labourPerDay: { mode: 'inherit', value: '0' } }] }],
      jobberQuoteLines: [{ kind: 'line_item', name: 'Choose Aqua', quantity: 1, unitPrice: 999, paintComparisonKey: key, jobberLineItemId: 'old-remote' }],
    }
    const created = await createQuote(input)
    if (!created.ok) throw new Error(created.error)
    await updateProduct({ id: product.data.id, rrpPrice: 50 })
    const updated = await updateQuote({ ...input, id: created.data.id, expectedVersion: 1 })
    if (!updated.ok) throw new Error(updated.error)
    const saved = await getQuote(created.data.id)
    if (!saved.ok || !saved.data) throw new Error('Missing quote')
    expect(saved.data.paintComparisons?.[0].alternatives[0].product?.actualPrice).toBe('30.00')
    expect(saved.data.paintComparisons?.[0].result?.differenceSubtotal).toBe('20.00')
    expect(saved.data.jobberQuoteLines[0].unitPrice).toBe('20.00')
    const duplicated = await duplicateQuote(created.data.id)
    if (!duplicated.ok) throw new Error(duplicated.error)
    const copy = await getQuote(duplicated.data.id)
    if (!copy.ok || !copy.data) throw new Error('Missing copy')
    expect(copy.data.items[0].logicalKey).not.toBe(logicalKey)
    expect(copy.data.items[0].timberRole).toBe('finish')
    expect(copy.data.paintComparisons?.[0].key).not.toBe(key)
    expect(copy.data.paintComparisons?.[0].alternatives[0].targetLogicalKey).toBe(copy.data.items[0].logicalKey)
    expect(copy.data.paintComparisons?.[0].alternatives[0].product?.actualPrice).toBe('50.00')
    expect(copy.data.jobberQuoteLines[0]).toMatchObject({ jobberLineItemId: null,
      paintComparisonKey: copy.data.paintComparisons?.[0].key, unitPrice: '40.00', optional: true, selected: false })
  })
  beforeEach(() => {
    resetDevData()
    vi.mocked(revalidatePath).mockClear()
  })

  it('updates a saved quote through the action layer', async () => {
    const created = await createQuote({
      customerName: 'Before Customer',
      workingDays: 1,
      labourPerDay: 1,
      materialMarket: 10,
      materialActual: 10,
      selectedMin: 1,
      selectedMax: 1,
      items: [],
    })
    if (!created.ok) throw new Error(created.error)

    const updated = await updateQuote({
      id: created.data.id,
      customerName: 'After Customer',
      customerAddress: '2 After St',
      workingDays: 2,
      labourPerDay: 2,
      materialMarket: 60,
      materialActual: 60,
      selectedMin: 4,
      selectedMax: 1,
      items: [
        {
          productNameSnapshot: 'Updated material',
          marketPriceSnapshot: 30,
          actualPriceSnapshot: 30,
          quantity: 2,
          isCustom: true,
          position: 0,
        },
      ],
    })

    expect(updated.ok).toBe(true)
    const fetched = await getQuote(created.data.id)
    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.customerName).toBe('After Customer')
      expect(fetched.data.items[0].productNameSnapshot).toBe('Updated material')
    }
    expect(revalidatePath).toHaveBeenCalledWith('/quotes')
    expect(revalidatePath).toHaveBeenCalledWith(`/quotes/${created.data.id}`)
  })

  it('stores optional quote add-ons separately from the main quote total', async () => {
    const created = await createQuote({
      customerName: 'Options Customer',
      workingDays: 1,
      labourPerDay: 1,
      materialMarket: 100,
      materialActual: 100,
      selectedMin: 1,
      selectedMax: 1,
      items: [],
      options: [
        {
          title: 'Option 1 - Garage door repaint',
          selectedMin: 1,
          selectedMax: 1,
          items: [
            {
              productNameSnapshot: 'Garage paint',
              marketPriceSnapshot: 50,
              actualPriceSnapshot: 50,
              quantity: 1,
              workingDays: 1,
              labourPerDay: 1,
              isCustom: true,
              position: 0,
            },
          ],
          position: 0,
        },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    const fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.finalTotal).toBe('660.00')
      expect(fetched.data.options).toHaveLength(1)
      expect(fetched.data.options[0].title).toBe('Option 1 - Garage door repaint')
      expect(fetched.data.options[0].finalTotal).toBe('605.00')
      expect(fetched.data.options[0].items[0].productNameSnapshot).toBe('Garage paint')
    }
  })

  it('stores area-specific formula selections and sums area subtotals for the main final subtotal', async () => {
    const created = await createQuote({
      customerName: 'Area Formula Customer',
      workingDays: 0,
      labourPerDay: 0,
      materialMarket: 300,
      materialActual: 300,
      selectedMin: 1,
      selectedMax: 1,
      areaFormulaSelections: {
        interior: { selectedMin: 5, selectedMax: 5 },
        exterior: { selectedMin: 1, selectedMax: 1 },
        roof: { selectedMin: 1, selectedMax: 1 },
      },
      items: [
        {
          productNameSnapshot: 'Interior wall paint',
          marketPriceSnapshot: 100,
          actualPriceSnapshot: 100,
          quantity: 1,
          workingDays: 2,
          labourPerDay: 1,
          areaScopeSnapshot: 'interior',
          isCustom: true,
          position: 0,
        },
        {
          productNameSnapshot: 'Exterior trim paint',
          marketPriceSnapshot: 200,
          actualPriceSnapshot: 200,
          quantity: 1,
          workingDays: 3,
          labourPerDay: 1,
          areaScopeSnapshot: 'exterior',
          isCustom: true,
          position: 1,
        },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    const fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.interiorSelectedMin).toBe(5)
      expect(fetched.data.interiorSelectedMax).toBe(5)
      expect(fetched.data.exteriorSelectedMin).toBe(1)
      expect(fetched.data.exteriorSelectedMax).toBe(1)
      expect(fetched.data.subtotal).toBe('2928.57')
      expect(fetched.data.finalTotal).toBe('3221.43')
    }
  })

  it('persists roof formula selections separately from the legacy quote selection', async () => {
    const created = await createQuote({
      customerName: 'Roof Formula Customer',
      workingDays: 0,
      labourPerDay: 0,
      materialMarket: 120,
      materialActual: 120,
      selectedMin: 4,
      selectedMax: 1,
      areaFormulaSelections: {
        interior: { selectedMin: 4, selectedMax: 1 },
        exterior: { selectedMin: 4, selectedMax: 1 },
        roof: { selectedMin: 2, selectedMax: 5 },
      },
      items: [
        {
          productNameSnapshot: 'Roof membrane',
          marketPriceSnapshot: 120,
          actualPriceSnapshot: 120,
          quantity: 1,
          workingDays: 2,
          labourPerDay: 1,
          areaScopeSnapshot: 'roof',
          isCustom: true,
          position: 0,
        },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    let fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.selectedMin).toBe(4)
      expect(fetched.data.selectedMax).toBe(1)
      expect(fetched.data.roofSelectedMin).toBe(2)
      expect(fetched.data.roofSelectedMax).toBe(5)
      expect(fetched.data.subtotal).toBe('2145.71')
      expect(fetched.data.finalTotal).toBe('2360.29')
    }

    const updated = await updateQuote({
      id: created.data.id,
      customerName: 'Roof Formula Customer',
      workingDays: 0,
      labourPerDay: 0,
      materialMarket: 120,
      materialActual: 120,
      selectedMin: 4,
      selectedMax: 1,
      areaFormulaSelections: {
        interior: { selectedMin: 4, selectedMax: 1 },
        exterior: { selectedMin: 4, selectedMax: 1 },
        roof: { selectedMin: 3, selectedMax: 3 },
      },
      items: [
        {
          productNameSnapshot: 'Roof membrane',
          marketPriceSnapshot: 120,
          actualPriceSnapshot: 120,
          quantity: 1,
          workingDays: 2,
          labourPerDay: 1,
          areaScopeSnapshot: 'roof',
          isCustom: true,
          position: 0,
        },
      ],
    })

    expect(updated.ok).toBe(true)
    fetched = await getQuote(created.data.id)
    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.roofSelectedMin).toBe(3)
      expect(fetched.data.roofSelectedMax).toBe(3)
      expect(fetched.data.subtotal).toBe('2171.43')
      expect(fetched.data.finalTotal).toBe('2388.57')
    }
  })

  it('duplicates a quote without Jobber links and refreshes product material prices from current RRP', async () => {
    const product = await createProduct({
      name: 'Duplicate refresh paint',
      manufacturer: 'PBC',
      productLine: 'Interior Paint',
      unit: '4L',
      rrpPrice: 100,
    })
    if (!product.ok) throw new Error(product.error)

    const source = await createQuote({
      customerName: 'Duplicate Customer',
      customerAddress: '11 Copy Lane',
      jobberQuoteId: 'jobber-quote-123',
      jobberSnapshot: {
        jobberQuoteId: 'jobber-quote-123',
        sourceType: 'quote',
        quoteNumber: 'Q123',
        createdAt: '2026-06-26T00:00:00.000Z',
        customerName: 'Duplicate Customer',
        customerAddress: '11 Copy Lane',
        workType: 'Roof',
        areaSqft: 500,
        customerType: 'Residential',
        sourceUrl: 'https://secure.getjobber.com/quotes/Q123',
        productsAndServices: [],
        jobExpenses: [],
        jobExpensesError: null,
        financialSummary: {
          quoteTotal: 1500,
          expensesTotal: 0,
          profit: 1500,
          profitMarginPercent: 100,
        },
      },
      jobberSaveMode: 'priced_line_items',
      jobberQuoteLines: [
        {
          kind: 'line_item',
          name: 'Public painting line',
          description: 'Copied without Jobber id',
          quantity: 1,
          unitPrice: 900,
          taxable: true,
          clientVisible: true,
          jobberLineItemId: 'jobber-line-visible',
          linkedProductOrServiceId: 'catalog-service-1',
          position: 0,
        },
        {
          kind: 'line_item',
          name: 'Deleted Jobber line',
          quantity: 1,
          unitPrice: 100,
          taxable: true,
          clientVisible: false,
          jobberLineItemId: 'jobber-line-deleted',
          position: 1,
        },
      ],
      areaSqft: 500,
      workType: 'Roof',
      workingDays: 0,
      labourPerDay: 0,
      materialMarket: 50,
      materialActual: 50,
      selectedMin: 4,
      selectedMax: 1,
      areaFormulaSelections: {
        interior: { selectedMin: 4, selectedMax: 1 },
        exterior: { selectedMin: 4, selectedMax: 1 },
        roof: { selectedMin: 2, selectedMax: 5 },
      },
      items: [
        {
          productId: product.data.id,
          productNameSnapshot: 'Old duplicate paint name',
          marketPriceSnapshot: 50,
          actualPriceSnapshot: 50,
          quantity: 2,
          workingDays: 2,
          labourPerDay: 1,
          areaNameSnapshot: 'Roof',
          areaScopeSnapshot: 'roof',
          isCustom: false,
          position: 0,
        },
      ],
      options: [
        {
          title: 'Option 1 - Fascia',
          selectedMin: 1,
          selectedMax: 1,
          items: [
            {
              productId: product.data.id,
              productNameSnapshot: 'Old option paint name',
              marketPriceSnapshot: 25,
              actualPriceSnapshot: 25,
              quantity: 1,
              workingDays: 1,
              labourPerDay: 1,
              areaScopeSnapshot: 'exterior',
              isCustom: false,
              position: 0,
            },
          ],
          position: 0,
        },
      ],
      memos: [{ body: 'Keep this internal memo.', position: 0 }],
    })
    if (!source.ok) throw new Error(source.error)

    const updatedProduct = await updateProduct({
      id: product.data.id,
      rrpPrice: 150,
    })
    if (!updatedProduct.ok) throw new Error(updatedProduct.error)

    const duplicated = await duplicateQuote(source.data.id)
    expect(duplicated.ok).toBe(true)
    if (!duplicated.ok) throw new Error(duplicated.error)
    expect(duplicated.data.id).not.toBe(source.data.id)

    const copied = await getQuote(duplicated.data.id)
    expect(copied.ok).toBe(true)
    if (copied.ok && copied.data) {
      expect(copied.data.customerName).toBe('Duplicate Customer')
      expect(copied.data.customerAddress).toBe('11 Copy Lane')
      expect(copied.data.workType).toBe('Roof')
      expect(copied.data.jobberQuoteId).toBeNull()
      expect(copied.data.jobberSnapshot).toBeNull()
      expect(copied.data.jobberSyncStatus).toBe('not_synced')
      expect(copied.data.roofSelectedMin).toBe(2)
      expect(copied.data.roofSelectedMax).toBe(5)
      expect(copied.data.items[0]).toEqual(expect.objectContaining({
        productId: product.data.id,
        productNameSnapshot: 'Duplicate refresh paint',
        marketPriceSnapshot: '150.00',
        actualPriceSnapshot: '150.00',
        quantity: '2.00',
        areaNameSnapshot: 'Roof',
        areaScopeSnapshot: 'roof',
      }))
      expect(copied.data.options[0].items[0]).toEqual(expect.objectContaining({
        productId: product.data.id,
        productNameSnapshot: 'Duplicate refresh paint',
        marketPriceSnapshot: '150.00',
        actualPriceSnapshot: '150.00',
      }))
      expect(copied.data.jobberQuoteLines).toHaveLength(1)
      expect(copied.data.jobberQuoteLines[0]).toEqual(expect.objectContaining({
        name: 'Public painting line',
        jobberLineItemId: null,
        linkedProductOrServiceId: 'catalog-service-1',
        clientVisible: true,
      }))
      expect(copied.data.jobberQuoteLines.map((line) => line.jobberLineItemId)).not.toContain('jobber-line-deleted')
      expect(copied.data.memos[0].body).toBe('Keep this internal memo.')
    }
  })

  it('stores multiple app-only internal memos with the quote', async () => {
    const created = await createQuote({
      customerName: 'Memo Customer',
      workingDays: 1,
      labourPerDay: 1,
      materialMarket: 10,
      materialActual: 10,
      selectedMin: 1,
      selectedMax: 1,
      items: [],
      memos: [
        { body: '  Call before arriving.  ', position: 1 },
        { body: 'Use side gate access.', position: 0 },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    const fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.memos.map((memo) => memo.body)).toEqual([
        'Use side gate access.',
        'Call before arriving.',
      ])
      expect(fetched.data.jobberQuoteLines).toHaveLength(0)
    }
  })

  it('stores public Jobber lines separately from internal material rows', async () => {
    const created = await createQuote({
      customerName: 'Jobber Line Customer',
      workingDays: 1,
      labourPerDay: 1,
      materialMarket: 80,
      materialActual: 50,
      selectedMin: 1,
      selectedMax: 1,
      items: [
        {
          productNameSnapshot: 'Internal paint material',
          marketPriceSnapshot: 80,
          actualPriceSnapshot: 50,
          quantity: 1,
          isCustom: true,
          position: 0,
        },
      ],
      jobberSaveMode: 'priced_line_items',
      jobberQuoteLines: [
        {
          kind: 'line_item',
          name: 'Exterior painting',
          description: 'Public service line',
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
          description: 'Materials are tracked internally only.',
          taxable: false,
          clientVisible: true,
          position: 1,
        },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    const fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.items).toHaveLength(1)
      expect(fetched.data.items[0].productNameSnapshot).toBe('Internal paint material')
      expect(fetched.data.jobberSaveMode).toBe('priced_line_items')
      expect(fetched.data.jobberQuoteLines.map((line) => line.name)).toEqual(['Exterior painting', 'Scope notes'])
      expect(fetched.data.jobberQuoteLines[0].totalPrice).toBe('2500.00')
      expect(fetched.data.jobberQuoteLines[0]).not.toHaveProperty('actualPriceSnapshot')
    }
  })

  it('stores main labour column totals while pricing formulas use summed main row labour days', async () => {
    const created = await createQuote({
      customerName: 'Main Labour Customer',
      workingDays: 999,
      labourPerDay: 999,
      materialMarket: 60,
      materialActual: 60,
      selectedMin: 1,
      selectedMax: 1,
      items: [
        {
          productNameSnapshot: 'Main wall paint',
          marketPriceSnapshot: 40,
          actualPriceSnapshot: 40,
          quantity: 1,
          workingDays: 2,
          labourPerDay: 1,
          isCustom: true,
          position: 0,
        },
        {
          productNameSnapshot: 'Main trim paint',
          marketPriceSnapshot: 20,
          actualPriceSnapshot: 20,
          quantity: 1,
          workingDays: 1,
          labourPerDay: 2,
          isCustom: true,
          position: 1,
        },
      ],
      options: [
        {
          title: 'Option 1 - Excluded labour',
          selectedMin: 1,
          selectedMax: 1,
          items: [
            {
              productNameSnapshot: 'Option paint',
              marketPriceSnapshot: 999,
              actualPriceSnapshot: 999,
              quantity: 1,
              workingDays: 10,
              labourPerDay: 10,
              isCustom: true,
              position: 0,
            },
          ],
          position: 0,
        },
      ],
    })
    if (!created.ok) throw new Error(created.error)

    const fetched = await getQuote(created.data.id)

    expect(fetched.ok).toBe(true)
    if (fetched.ok && fetched.data) {
      expect(fetched.data.workingDays).toBe('3.00')
      expect(fetched.data.labourPerDay).toBe('4.00')
      expect(fetched.data.formula1Total).toBe('2060.00')
      expect(fetched.data.finalTotal).toBe('2266.00')
    }
  })

  it('deletes a saved quote through the action layer', async () => {
    const created = await createQuote({
      customerName: 'Delete Customer',
      workingDays: 1,
      labourPerDay: 1,
      materialMarket: 0,
      materialActual: 0,
      selectedMin: 1,
      selectedMax: 1,
      items: [],
    })
    if (!created.ok) throw new Error(created.error)

    const deleted = await deleteQuote(created.data.id, 1)

    expect(deleted.ok).toBe(true)
    const fetched = await getQuote(created.data.id)
    expect(fetched.ok).toBe(true)
    if (fetched.ok) expect(fetched.data).toBeNull()
    expect(revalidatePath).toHaveBeenCalledWith('/quotes')
  })

  it('rejects failed Jobber sync retry without a quote id', async () => {
    const result = await retryJobberQuoteSync(' ')

    expect(result).toEqual({ ok: false, error: 'Invalid quote id' })
  })

  it('rejects Jobber snapshot refresh without a quote id', async () => {
    const result = await refreshJobberQuoteSnapshot(' ')

    expect(result).toEqual({ ok: false, error: 'Quote id is required' })
  })
})
