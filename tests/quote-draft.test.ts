import { describe, expect, it } from 'vitest'
import {
  clearLocalQuoteDrafts,
  createEmptyQuoteFormDraft,
  getQuoteDraftStorageKey,
  getComparableQuoteDraftValue,
  hasMeaningfulQuoteDraft,
  isLocalDraftJobberQuoteDraft,
  parseQuoteFormDraft,
  readQuoteFormDraftFromStorage,
  sanitizeQuoteFormDraftForStorage,
} from '@/components/quote-form/quote-draft'

describe('quote form draft persistence', () => {
  it('round trips generated IDs and discards only broken ownership information', () => {
    const rows = { materialIds: ['m'], lineIds: ['l'], optionLinks: [{ lineId: 'o-line', optionId: 'o' }] }
    const line = { id: 'l', kind: 'text' as const, name: 'Walls', description: '', quantity: '1', unitPrice: '0', taxable: false, clientVisible: true }
    const meta = { priceSource: 'none' as const, priceWeight: 0, catalogUnitPrice: null }
    const stored = sanitizeQuoteFormDraftForStorage({ ...createEmptyQuoteFormDraft(), updatedAt: '2026-11-12T00:00:00Z',
      aiDraftRunId: '00000000-0000-4000-8000-000000000001', aiAppliedRows: rows, customerName: 'Preserved',
      materials: [{ id: 'm', productId: 'p', name: 'Paint', quantity: '1', workingDays: '1', labourPerDay: '1', marketPrice: '1', actualPrice: '1', isCustom: false }],
      aiLineMeta: { l: meta, 'o-line': { ...meta, optionId: 'o' } },
      jobberQuoteLines: [line, { ...line, id: 'o-line', kind: 'line_item', name: 'Extra' }],
      options: [{ id: 'o', title: 'Extra', materials: [], selectedMin: 1, selectedMax: 1, isExpanded: true }],
    })
    const read = (aiAppliedRows: unknown) => parseQuoteFormDraft(JSON.stringify({ ...stored, aiAppliedRows }), new Date('2026-11-12T01:00:00Z'))
    expect(read(stored.aiAppliedRows)?.aiAppliedRows).toEqual(rows)
    for (const invalid of [undefined, null, {}, { ...rows, materialIds: ['missing'] }, { ...rows, lineIds: ['l', 'l'] },
      { ...rows, optionLinks: [{ optionId: 'o', lineId: 'l' }] }, { ...rows, optionLinks: [...rows.optionLinks, ...rows.optionLinks] }]) {
      const restored = read(invalid)
      expect(restored?.aiAppliedRows).toBeUndefined()
      expect(restored?.customerName).toBe('Preserved')
      expect(restored?.aiDraftRunId).toBe(stored.aiDraftRunId)
    }
  })

  it.each([7, null, undefined])('round-trips base quote version %s without changing the draft schema', baseQuoteVersion => {
    const draft = { ...createEmptyQuoteFormDraft(), baseQuoteVersion, updatedAt: '2026-11-12T00:00:00.000Z' }
    const stored = sanitizeQuoteFormDraftForStorage(draft)
    const parsed = parseQuoteFormDraft(JSON.stringify(stored), new Date('2026-11-12T01:00:00.000Z'))
    expect(stored.version).toBe(3)
    expect(stored.baseQuoteVersion).toBe(baseQuoteVersion ?? null)
    expect(parsed?.baseQuoteVersion).toBe(baseQuoteVersion ?? null)
  })

  it.each([1, 2, 3])('reads pre-existing schema %s drafts without a base version as null', version => {
    const draft = { ...createEmptyQuoteFormDraft(), version, baseQuoteVersion: undefined, updatedAt: '2026-11-12T00:00:00.000Z' }
    expect(parseQuoteFormDraft(JSON.stringify(draft), new Date('2026-11-12T01:00:00.000Z'))?.baseQuoteVersion).toBeNull()
  })

  it('does not treat the base version as an edit or meaningful quote input', () => {
    const pristine = createEmptyQuoteFormDraft()
    expect(getComparableQuoteDraftValue({ ...pristine, baseQuoteVersion: 7 })).toBe(getComparableQuoteDraftValue(pristine))
    expect(hasMeaningfulQuoteDraft({ ...pristine, baseQuoteVersion: 7 })).toBe(false)
  })
  it.each([undefined, 'option-1'])('loads saved AI metadata with optional optionId %s', optionId => {
    const metadata = { priceSource: 'none' as const, priceWeight: 0, catalogUnitPrice: null, ...(optionId === undefined ? {} : { optionId }) }
    const draft = { ...createEmptyQuoteFormDraft(), aiLineMeta: { 'ai-line': metadata }, updatedAt: '2026-11-12T00:00:00.000Z' }
    const stored = sanitizeQuoteFormDraftForStorage(draft)
    const parsed = parseQuoteFormDraft(JSON.stringify(stored), new Date('2026-11-12T01:00:00.000Z'))
    expect(parsed?.aiLineMeta).toEqual({ 'ai-line': metadata })
  })
  it('uses separate draft keys for new and existing quotes', () => {
    expect(getQuoteDraftStorageKey('user-a')).toBe('pbc-quote-draft:user-a:new')
    expect(getQuoteDraftStorageKey('user-a', 'quote-1')).toBe('pbc-quote-draft:user-a:quote-1')
    expect(getQuoteDraftStorageKey('user-b', 'quote-1')).not.toBe(getQuoteDraftStorageKey('user-a', 'quote-1'))
  })

  it.each([1, 2, 3])('restores version %s only for its owner and removes rejected drafts', (version) => {
    const key = getQuoteDraftStorageKey('user-b')
    const entries = new Map<string, string>()
    const storage = {
      getItem: (key: string) => entries.get(key) ?? null,
      removeItem: (key: string) => { entries.delete(key) },
    }
    const draft = {
      ...createEmptyQuoteFormDraft(), version, customerName: 'Private customer',
      updatedAt: '2026-10-21T00:00:00.000Z',
    }
    const now = new Date('2026-10-21T01:00:00.000Z')
    entries.set(key, JSON.stringify({ ...draft, ownerId: 'user-a' }))
    expect(readQuoteFormDraftFromStorage(storage, key, 'user-b', now)).toBeNull()
    expect(entries.has(key)).toBe(false)

    entries.set(key, JSON.stringify(draft))
    entries.set('pbc-quote-draft:new', JSON.stringify(draft))
    expect(readQuoteFormDraftFromStorage(storage, key, 'user-b', now)).toBeNull()
    expect(entries.size).toBe(0)

    entries.set(key, JSON.stringify({ ...draft, ownerId: 'user-b' }))
    expect(readQuoteFormDraftFromStorage(storage, key, 'user-b', now)?.customerName).toBe('Private customer')
    expect(entries.has(key)).toBe(true)
  })

  it('ignores empty drafts but keeps meaningful quote input', () => {
    expect(hasMeaningfulQuoteDraft(createEmptyQuoteFormDraft())).toBe(false)
    expect(hasMeaningfulQuoteDraft({
      ...createEmptyQuoteFormDraft(),
      customerName: 'Jane Customer',
    })).toBe(true)
    expect(hasMeaningfulQuoteDraft({
      ...createEmptyQuoteFormDraft(),
      options: [
        {
          id: 'option-1',
          title: 'Option 1',
          materials: [],
          selectedMin: 4,
          selectedMax: 1,
          isExpanded: true,
        },
      ],
    })).toBe(true)
    expect(hasMeaningfulQuoteDraft({
      ...createEmptyQuoteFormDraft(),
      memos: [{ id: 'memo-1', body: 'Internal access note' }],
    })).toBe(true)
    expect(hasMeaningfulQuoteDraft({
      ...createEmptyQuoteFormDraft(),
      areaFormulaSelections: {
        interior: { selectedMin: 5, selectedMax: 5 },
        exterior: { selectedMin: 4, selectedMax: 1 },
        roof: { selectedMin: 4, selectedMax: 1 },
      },
    })).toBe(true)
  })

  it('parses valid saved drafts and rejects invalid stored payloads', () => {
    const draft = {
      ...createEmptyQuoteFormDraft(),
      customerName: 'Jane Customer',
      workingDays: '2.5',
      materials: [
        {
          id: 'item-1',
          name: 'Primer',
          memo: 'Main material memo',
          marketPrice: '55.50',
          actualPrice: '55.50',
          quantity: '2',
          workingDays: '0',
          labourPerDay: '0',
          isCustom: true,
        },
      ],
      options: [
        {
          id: 'option-1',
          title: 'Option 1',
          selectedMin: 4,
          selectedMax: 1,
          isExpanded: true,
          sourceJobberLineItemIds: ['jobber-heading-1', 'jobber-line-1'],
          materials: [
            {
              id: 'option-item-1',
              name: 'Door paint',
              memo: 'Option material memo',
              marketPrice: '88.00',
              actualPrice: '88.00',
              quantity: '1',
              workingDays: '0',
              labourPerDay: '0',
              isCustom: true,
            },
          ],
        },
      ],
      memos: [
        { id: 'memo-1', body: 'Call before arriving.' },
        { id: 'memo-2', body: 'Use side gate access.' },
      ],
      areaFormulaSelections: {
        interior: { selectedMin: 5 as const, selectedMax: 5 as const },
        exterior: { selectedMin: 1 as const, selectedMax: 1 as const },
        roof: { selectedMin: 4 as const, selectedMax: 1 as const },
      },
      updatedAt: '2026-05-15T00:00:00.000Z',
    }

    expect(parseQuoteFormDraft(JSON.stringify(draft), new Date('2026-05-16T00:00:00.000Z'))).toEqual({ ...draft, options: draft.options.map((option) => ({ ...option, isExpanded: false })) })
    expect(parseQuoteFormDraft('not json')).toBeNull()
    expect(parseQuoteFormDraft(JSON.stringify({ ...draft, workingDays: '/' }))).toBeNull()
    expect(parseQuoteFormDraft(JSON.stringify({
      ...draft,
      memos: [{ id: 'memo-1', body: 123 }],
    }))).toBeNull()
  })

  it('defaults missing material memos in legacy drafts to empty strings', () => {
    const legacyDraft = {
      ...createEmptyQuoteFormDraft(),
      materials: [{
        id: 'legacy-item-1',
        name: 'Legacy paint',
        marketPrice: '45.00',
        actualPrice: '40.00',
        quantity: '1',
        workingDays: '0',
        labourPerDay: '0',
        isCustom: true,
      }],
      options: [{
        id: 'legacy-option-1',
        title: 'Legacy option',
        selectedMin: 4 as const,
        selectedMax: 1 as const,
        isExpanded: false,
        materials: [{
          id: 'legacy-option-item-1',
          name: 'Legacy option paint',
          marketPrice: '60.00',
          actualPrice: '50.00',
          quantity: '1',
          workingDays: '0',
          labourPerDay: '0',
          isCustom: true,
        }],
      }],
      updatedAt: '2026-05-15T00:00:00.000Z',
    }

    const restored = parseQuoteFormDraft(
      JSON.stringify(legacyDraft),
      new Date('2026-05-16T00:00:00.000Z')
    )

    expect(restored?.materials[0].memo).toBe('')
    expect(restored?.options[0].materials[0].memo).toBe('')
  })

  it('preserves Jobber public line editor state', () => {
    const draft = {
      ...createEmptyQuoteFormDraft(),
      jobberSaveMode: 'description_total' as const,
      jobberQuoteLines: [
        {
          id: 'jobber-line-1',
          kind: 'line_item' as const,
          name: 'Exterior deck',
          description: 'Public Jobber line',
          quantity: '1',
          unitPrice: '2500.00',
          taxable: true,
          clientVisible: true,
          linkedProductOrServiceId: 'product-or-service-1',
        },
        {
          id: 'jobber-text-1',
          kind: 'text' as const,
          name: 'Scope notes',
          description: 'Material prices stay internal.',
          quantity: '1',
          unitPrice: '0',
          taxable: false,
          clientVisible: true,
        },
      ],
      updatedAt: '2026-05-19T00:00:00.000Z',
    }

    expect(parseQuoteFormDraft(JSON.stringify(draft), new Date('2026-05-20T00:00:00.000Z'))).toEqual(draft)
    expect(hasMeaningfulQuoteDraft(draft)).toBe(true)
    expect(parseQuoteFormDraft(JSON.stringify({
      ...draft,
      jobberQuoteLines: [{ ...draft.jobberQuoteLines[0], unitPrice: '/' }],
    }))).toBeNull()
  })

  it('leaves missing option source Jobber IDs undefined', () => {
    const draft = {
      ...createEmptyQuoteFormDraft(),
      options: [
        {
          id: 'option-1',
          title: 'Option 1',
          selectedMin: 4 as const,
          selectedMax: 1 as const,
          isExpanded: true,
          materials: [],
        },
      ],
      updatedAt: '2026-06-25T00:00:00.000Z',
    }

    expect(
      parseQuoteFormDraft(JSON.stringify(draft), new Date('2026-06-26T00:00:00.000Z'))
        ?.options[0]?.sourceJobberLineItemIds
    ).toBeUndefined()
  })

  it('rejects drafts with missing, invalid, or expired updatedAt metadata', () => {
    const now = new Date('2026-06-26T00:00:00.000Z')
    const freshDraft = {
      ...createEmptyQuoteFormDraft(),
      customerName: 'Jane Customer',
      updatedAt: '2026-06-20T00:00:00.000Z',
    }

    expect(parseQuoteFormDraft(JSON.stringify(freshDraft), now)).toEqual(freshDraft)
    expect(parseQuoteFormDraft(JSON.stringify({ ...freshDraft, updatedAt: '2026-06-18T23:59:59.999Z' }), now)).toBeNull()
    expect(parseQuoteFormDraft(JSON.stringify({ ...freshDraft, updatedAt: '2026-06-27T00:00:00.000Z' }), now)).toBeNull()
    expect(parseQuoteFormDraft(JSON.stringify({ ...freshDraft, updatedAt: 'not a date' }), now)).toBeNull()

    const missingUpdatedAt: Record<string, unknown> = { ...freshDraft }
    delete missingUpdatedAt.updatedAt
    expect(parseQuoteFormDraft(JSON.stringify(missingUpdatedAt), now)).toBeNull()
  })

  it('purges invalid or expired raw draft payloads from local storage when read', () => {
    const key = getQuoteDraftStorageKey('user-a', 'quote-1')
    const entries = new Map<string, string>([
      [key, JSON.stringify({
        ...createEmptyQuoteFormDraft(),
        customerName: 'Expired Customer',
        ownerId: 'user-a',
        updatedAt: '2026-06-18T23:59:59.999Z',
        jobberQuoteDraft: {
          financialSummary: { profit: 123 },
          jobExpenses: [{ expenses: [{ title: 'Old private expense' }] }],
        },
      })],
    ])
    const storage = {
      getItem(storageKey: string) {
        return entries.get(storageKey) ?? null
      },
      removeItem(storageKey: string) {
        entries.delete(storageKey)
      },
    }

    expect(readQuoteFormDraftFromStorage(storage, key, 'user-a', new Date('2026-06-26T00:00:00.000Z'))).toBeNull()
    expect(entries.has(key)).toBe(false)
  })

  it('preserves the public draft schema while sanitizing Jobber fetch-only data', () => {
    const draft = {
      ...createEmptyQuoteFormDraft(),
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      workType: 'Exterior repaint',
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
            textOnly: false,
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
      updatedAt: '2026-06-25T00:00:00.000Z',
    }

    const storedDraft = sanitizeQuoteFormDraftForStorage(draft)
    const storedJson = JSON.stringify(storedDraft)

    expect(storedDraft).toMatchObject({
      version: 3,
      customerName: 'Jane Customer',
      customerAddress: '10 Main St',
      workType: 'Exterior repaint',
      workingDays: '0',
      labourPerDay: '0',
      selectedMin: 4,
      selectedMax: 1,
    })
    expect(storedJson).toContain('Exterior repaint')
    expect(storedJson).toContain('Jane Customer')
    expect(storedJson).not.toContain('jobExpenses')
    expect(storedJson).not.toContain('financialSummary')
    expect(storedJson).not.toContain('Paint supplies')
    expect(storedJson).not.toContain('profitMarginPercent')

    const parsedDraft = parseQuoteFormDraft(storedJson, new Date('2026-06-26T00:00:00.000Z'))
    expect(parsedDraft?.jobberQuoteDraft).toMatchObject({
      jobberQuoteId: 'encoded-quote-id',
      productsAndServices: [
        expect.objectContaining({ id: 'line-item-1', name: 'Exterior repaint' }),
      ],
      jobExpenses: [],
      jobExpensesError: expect.any(String),
    })
    expect(isLocalDraftJobberQuoteDraft(parsedDraft?.jobberQuoteDraft ?? null)).toBe(true)
  })

  it('removes all local quote draft keys without touching unrelated local storage', () => {
    const entries = new Map<string, string>([
      ['pbc-quote-draft:new', 'new draft'],
      ['pbc-quote-draft:quote-1', 'quote draft'],
      ['pbc-sidebar-collapsed', 'true'],
    ])
    const storage = {
      get length() {
        return entries.size
      },
      key(index: number) {
        return Array.from(entries.keys())[index] ?? null
      },
      removeItem(key: string) {
        entries.delete(key)
      },
    }

    expect(clearLocalQuoteDrafts(storage)).toBe(2)
    expect(Array.from(entries.keys())).toEqual(['pbc-sidebar-collapsed'])
  })
})
