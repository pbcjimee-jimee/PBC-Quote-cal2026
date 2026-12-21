import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { QuoteForm } from '@/components/quote-form/quote-form'
import { createEmptyQuoteFormDraft, getQuoteDraftStorageKey } from '@/components/quote-form/quote-draft'
import { createQuote, findSavedQuoteForJobberQuote, updateQuote } from '@/lib/actions/quotes'
import { searchProducts } from '@/lib/actions/products'
import { createArea } from '@/lib/actions/areas'
import type { AiQuoteAvailability } from '@/lib/ai-quote/config'
import type { AiQuoteDraft } from '@/lib/ai-quote/types'
import type { QuoteLineTemplateRecord } from '@/lib/quote-line-templates/types'
import Decimal from 'decimal.js'
import { calculateMainQuoteTotals } from '@/components/quote-form/quote-calculation-totals'
import { calculateQuoteOptionTotals } from '@/components/quote-form/quote-option-totals'
import { buildQuoteSavePayload } from '@/components/quote-form/quote-save-payload'
import { DEFAULT_PRICING_SETTINGS } from '@/lib/calculator'
import type { QuoteRecord } from '@/lib/dev-data'
import { installTestDom, TestElement } from '@/tests/helpers/test-dom'

const routerPushMock = vi.hoisted(() => vi.fn())
const routerPrefetchMock = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPushMock, prefetch: routerPrefetchMock }),
}))
vi.mock('@/lib/actions/quotes', () => ({
  createQuote: vi.fn(),
  findSavedQuoteForJobberQuote: vi.fn().mockResolvedValue({ ok: true, data: null }),
  refreshJobberQuoteSnapshot: vi.fn(),
  updateQuote: vi.fn(),
}))
vi.mock('@/lib/actions/products', () => ({ searchProducts: vi.fn() }))
vi.mock('@/lib/actions/areas', () => ({ createArea: vi.fn() }))

class MemoryStorage {
  private readonly values = new Map<string, string>()

  get length() { return this.values.size }
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
  removeItem(key: string) { this.values.delete(key) }
  clear() { this.values.clear() }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null }
}

type TestElementRuntime = TestElement & {
  focus(options?: FocusOptions): void
  scrollIntoView(options?: ScrollIntoViewOptions): void
  querySelector(selector: string): TestElement | null
  querySelectorAll(selector: string): TestElement[]
  getAttributeNames(): string[]
}

function getDescendants(element: TestElement): TestElement[] {
  return element.childNodes.flatMap((node) => (
    node instanceof TestElement ? [node, ...getDescendants(node)] : []
  ))
}

function installElementRuntime() {
  const prototype = TestElement.prototype as unknown as TestElementRuntime
  const originals = {
    focus: prototype.focus,
    scrollIntoView: prototype.scrollIntoView,
    querySelector: prototype.querySelector,
    querySelectorAll: prototype.querySelectorAll,
    getAttributeNames: prototype.getAttributeNames,
  }

  prototype.focus = function focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this
  }
  prototype.scrollIntoView = () => undefined
  prototype.getAttributeNames = function getAttributeNames() {
    return Array.from(this.attributes.keys())
  }
  prototype.querySelector = function querySelector(selector: string) {
    const descendants = getDescendants(this)
    const attributeMatch = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
    if (attributeMatch) {
      const [, name, value] = attributeMatch
      return descendants.find((element) => (
        value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value
      )) ?? null
    }
    return descendants.find((element) => element.tagName === selector.toUpperCase()) ?? null
  }
  prototype.querySelectorAll = function querySelectorAll(selector: string) {
    const attributeMatch = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/)
    if (attributeMatch) {
      const [, name, value] = attributeMatch
      return getDescendants(this).filter((element) => (
        value === undefined ? element.hasAttribute(name) : element.getAttribute(name) === value
      ))
    }
    return originals.querySelectorAll.call(this, selector)
  }

  return () => {
    for (const [name, value] of Object.entries(originals)) {
      if (value) Reflect.set(prototype, name, value)
      else Reflect.deleteProperty(prototype, name)
    }
  }
}

function createQuoteRecord(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: 'quote-workspace-1', version: 1,
    customerName: 'Existing customer', customerAddress: '10 Main St',
    jobberQuoteId: null, jobberSaveMode: 'priced_line_items', jobberSyncStatus: 'not_synced',
    jobberLastSyncedAt: null, jobberSyncError: null, jobberSnapshotRefreshedAt: null,
    jobberSnapshotChangeStatus: 'unknown', jobberSnapshotChangeSummary: [], jobberSnapshotRefreshError: null,
    areaSqft: null, workType: 'Interior', workingDays: '0', labourPerDay: '0',
    formula1Total: '0', formula2Total: '0', formula3Total: '0', formula4Total: '0', formula5Total: '0',
    selectedMin: 4, selectedMax: 1, subtotal: '0', finalTotal: '0',
    pricingSettingsSnapshot: DEFAULT_PRICING_SETTINGS,
    createdAt: '2026-09-24T00:00:00.000Z', createdBy: 'user-1',
    createdByName: 'Test User', createdByEmail: 'test@example.com',
    items: [], jobberQuoteLines: [], options: [], memos: [], priceRevisions: [], jobberSnapshot: null,
    ...overrides,
  }
}

function createOptionRecord(id: string, title: string, position: number): QuoteRecord['options'][number] {
  return {
    id, quoteId: 'quote-workspace-1', title,
    workingDays: '0', labourPerDay: '0', materialMarket: '0', materialActual: '0',
    formula1Total: '0', formula2Total: '0', formula3Total: '0', formula4Total: '0', formula5Total: '0',
    selectedMin: 4, selectedMax: 1, subtotal: '0', finalTotal: '0', position, items: [],
  }
}

function findElement(container: TestElement, tagName: string, predicate: (element: TestElement) => boolean) {
  return container.querySelectorAll(tagName).find(predicate)
}

function findWorkspace(container: TestElement, section: string) {
  return [...container.querySelectorAll('section'), ...container.querySelectorAll('aside')].find((element) => (
    element.getAttribute('data-workspace-section') === section
  ))
}

function findButton(container: TestElement, label: string) {
  return findElement(container, 'button', (button) => button.textContent.trim() === label)
}

async function confirmJobberSync(container: TestElement) {
  const dialog = findElement(container, 'div', element => element.getAttribute('role') === 'dialog')!
  expect(dialog.textContent).toContain('Send these changes to Jobber?')
  await act(async () => findButton(dialog, 'Save & Sync to Jobber')!.dispatchEvent(new Event('click', { bubbles: true })))
}

function findAncestorWithAttribute(element: TestElement | undefined, name: string): TestElement | undefined {
  let current = element?.parentElement ?? null
  while (current) {
    if (current.hasAttribute(name)) return current
    current = current.parentElement
  }
  return undefined
}

function findOptionCard(container: TestElement, title: string) {
  const titleInput = findElement(container, 'input', (input) => input.value === title)
  return findAncestorWithAttribute(titleInput, 'data-expanded')
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function mountQuoteForm(options: {
  userId?: string
  storage?: MemoryStorage
  initialQuote?: QuoteRecord
  areas?: { id: string; scope: 'interior' | 'exterior' | 'roof'; name: string; active: boolean; position: number }[]
  viewportWidth?: number
  jobberEnabled?: boolean
  jobberNotice?: string
  aiAvailability?: AiQuoteAvailability
  aiReviewPending?: boolean
  quoteLineTemplates?: QuoteLineTemplateRecord[]
} = {}) {
  const installed = installTestDom()
  const restoreElementRuntime = installElementRuntime()
  const storage = options.storage ?? new MemoryStorage()
  Object.assign(window, {
    confirm: vi.fn(() => true),
    cancelAnimationFrame: vi.fn(),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    history: { pushState: vi.fn() },
    location: {
      protocol: 'http:',
      href: options.initialQuote ? `http://localhost/quotes/${options.initialQuote.id}/edit` : 'http://localhost/quotes/new',
    },
    requestAnimationFrame: vi.fn(() => 1),
    scrollBy: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    matchMedia: vi.fn((query: string) => ({
      matches: query === '(max-width: 720px)' ? (options.viewportWidth ?? 1280) <= 720 : query === '(max-width: 1023.98px)' ? (options.viewportWidth ?? 1280) < 1024 : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  })
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })

  const container = installed.document.createElement('div')
  installed.document.body.appendChild(container)
  const root = createRoot(container as unknown as Element)
  await act(async () => {
    root.render(createElement(QuoteForm, {
      userId: options.userId ?? 'user-a',
      settings: DEFAULT_PRICING_SETTINGS,
      areas: options.areas ?? [], productServices: [], quoteLineTemplates: options.quoteLineTemplates ?? [],
      initialQuote: options.initialQuote,
      jobberEnabled: options.jobberEnabled,
      jobberNotice: options.jobberNotice,
      aiAvailability: options.aiAvailability ?? { enabled: true },
      hasActiveAiKnowledge: true,
      aiReviewPending: options.aiReviewPending,
    }))
  })
  await settle()

  return {
    container, document: installed.document, root, storage,
    async cleanup() {
      await act(async () => root.unmount())
      restoreElementRuntime()
      installed.cleanup()
    },
  }
}

describe('quote workspace structure', () => {
  it.each([
    { existing: true, baseQuoteVersion: 3, stale: true },
    { existing: true, baseQuoteVersion: null, stale: true },
    { existing: true, baseQuoteVersion: undefined, stale: true },
    { existing: true, baseQuoteVersion: 4, stale: false },
    { existing: false, baseQuoteVersion: null, stale: false },
    { existing: false, baseQuoteVersion: 3, stale: false },
  ])('renders the appropriate draft banner: existing=$existing base=$baseQuoteVersion', async ({ existing, baseQuoteVersion, stale }) => {
    const storage = new MemoryStorage()
    const initialQuote = existing ? createQuoteRecord({ version: 4 }) : undefined
    const updatedAt = new Date().toISOString()
    const date = new Date(updatedAt).toLocaleString('en-AU')
    storage.setItem(getQuoteDraftStorageKey('user-a', initialQuote?.id), JSON.stringify({
      ...createEmptyQuoteFormDraft(), baseQuoteVersion, ownerId: 'user-a', customerName: 'Recovered customer', updatedAt,
    }))
    const mounted = await mountQuoteForm({ storage, initialQuote })
    try {
      expect(mounted.container.textContent).toContain(stale
        ? `This draft was made from an older version of this quote (${date}). Restoring it replaces newer saved changes when you save, and may remove Jobber lines added since.`
        : `Unsaved draft found from ${date}.`)
      expect(findButton(mounted.container, stale ? 'Restore anyway' : 'Restore Draft')).toBeDefined()
      expect(findButton(mounted.container, stale ? 'Restore anyway' : 'Restore Draft')?.parentElement?.parentElement?.getAttribute('class'))
        .toBe(`pbc-alert pbc-alert--warning${stale ? ' pbc-alert--stack' : ''}`)
      expect(findButton(mounted.container, stale ? 'Restore Draft' : 'Restore anyway')).toBeUndefined()
      expect(findButton(mounted.container, 'Discard')).toBeDefined()
      await act(async () => findButton(mounted.container, stale ? 'Restore anyway' : 'Restore Draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(findWorkspace(mounted.container, 'details')?.querySelectorAll('input')[0].value).toBe('Recovered customer')
      expect(mounted.container.textContent).not.toContain('This draft was made from an older version')
    } finally { await mounted.cleanup() }
  })

  it('leaves an untouched saved quote pristine and writes its base version after an edit', async () => {
    const initialQuote = createQuoteRecord({ version: 8 })
    const mounted = await mountQuoteForm({ initialQuote })
    const storageKey = getQuoteDraftStorageKey('user-a', initialQuote.id)
    try {
      window.dispatchEvent(new Event('pagehide'))
      expect(mounted.storage.getItem(storageKey)).toBeNull()
      const input = findWorkspace(mounted.container, 'details')!.querySelectorAll('input')[0]
      await act(async () => { input.value = 'Updated customer'; input.dispatchEvent(new Event('input', { bubbles: true })) })
      window.dispatchEvent(new Event('pagehide'))
      expect(JSON.parse(mounted.storage.getItem(storageKey)!)).toMatchObject({ baseQuoteVersion: 8, customerName: 'Updated customer' })
    } finally { await mounted.cleanup() }
  })
  it.each([375, 1280])('locks sync for a non-owner pending review and keeps local Save available at %spx', async viewportWidth => {
    const mounted = await mountQuoteForm({
      aiAvailability: { enabled: false, reason: 'not_allowed', message: 'AI quoting is not enabled for your account.' },
      viewportWidth, aiReviewPending: true, initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-1' }),
    })
    try {
      expect(mounted.container.textContent).not.toContain('Draft with AI')
      expect(mounted.container.textContent).not.toContain('AI quoting is not enabled for your account.')
      expect(mounted.container.textContent).not.toContain('I reviewed the AI draft lines and prices')
      expect(mounted.container.querySelectorAll('input').filter(input => input.getAttribute('aria-label') === 'I reviewed the AI draft lines and prices')).toHaveLength(0)
      expect(mounted.container.textContent).toContain('AI draft waiting for owner review. Save is available; Jobber sync is locked.')
      expect(mounted.container.querySelectorAll('p').filter(element => element.getAttribute('role') === 'status' && element.textContent.includes('AI draft waiting for owner review.')).length).toBe(1)
      expect(findButton(mounted.container, 'Save')?.disabled).toBe(false)
      expect(findButton(mounted.container, 'Save & Sync to Jobber')?.disabled).toBe(true)
      expect(findButton(mounted.container, 'Save & Sync')?.disabled).toBe(true)
    } finally { await mounted.cleanup() }
  })

  it.each([375, 1280])('requires one review checkbox before either Sync button but keeps Save available at %spx', async viewportWidth => {
    vi.mocked(updateQuote).mockReset().mockResolvedValueOnce({ ok: false, error: 'Hold for inspection' }).mockResolvedValueOnce({ ok: true, data: { id: 'quote-workspace-1' } })
    const mounted = await mountQuoteForm({ viewportWidth, aiReviewPending: true, initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-1' }) })
    try {
      const controls = mounted.container.querySelectorAll('input').filter(input => input.getAttribute('aria-label') === 'I reviewed the AI draft lines and prices')
      expect(controls).toHaveLength(1)
      const checkbox = controls[0]
      expect(checkbox.parentElement?.parentElement?.getAttribute('class')).toContain(viewportWidth === 375 ? 'pbc-mobile-totalbar' : 'pbc-topbar__right')
      expect(checkbox.checked).toBe(false)
      expect(findButton(mounted.container, 'Save')?.disabled).toBe(false)
      expect(findButton(mounted.container, 'Save & Sync')?.disabled).toBe(true)
      expect(findButton(mounted.container, 'Save & Sync to Jobber')?.disabled).toBe(true)
      await act(async () => findButton(mounted.container, 'Save')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: false, aiReviewConfirmed: false }))
      await act(async () => { checkbox.checked = true; checkbox.dispatchEvent(new Event('change', { bubbles: true })) })
      expect(findButton(mounted.container, 'Save & Sync')?.disabled).toBe(false)
      await act(async () => findButton(mounted.container, 'Save & Sync')!.dispatchEvent(new Event('click', { bubbles: true })))
      await confirmJobberSync(mounted.container)
      expect(updateQuote).toHaveBeenLastCalledWith(expect.objectContaining({ syncJobber: true, aiReviewConfirmed: true }))
      expect(mounted.container.querySelectorAll('input').find(input => input.getAttribute('aria-label') === 'I reviewed the AI draft lines and prices')?.checked).toBe(false)
    } finally { await mounted.cleanup() }
  })

  it.each([false, true])('preserves legacy quote labour on save with an unpriced material: %s', async withMaterial => {
    vi.mocked(updateQuote).mockReset().mockResolvedValueOnce({ ok: false, error: 'Held for inspection' })
    const initialQuote = createQuoteRecord({
      workingDays: '2.00', labourPerDay: '6.00', selectedMin: 1, selectedMax: 1,
      items: withMaterial ? [{ id: 'material-1', quoteId: 'quote-workspace-1', productId: null, productNameSnapshot: 'Paint',
        marketPriceSnapshot: '0', actualPriceSnapshot: '0', quantity: '1', workingDays: null, labourPerDay: null,
        areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0 }] : [],
    })
    const mounted = await mountQuoteForm({ initialQuote })
    try {
      const review = findWorkspace(mounted.container, 'review')!.textContent
      expect(review).toContain('$3000.00')
      expect(review).toContain('$3300.00')
      await act(async () => findButton(mounted.container, 'Save changes')!.dispatchEvent(new Event('click', { bubbles: true })))
      const saved = vi.mocked(updateQuote).mock.calls[0][0] as ReturnType<typeof buildQuoteSavePayload>
      expect(saved).toMatchObject({ workingDays: 2, labourPerDay: 3 })
      expect(saved.items).toHaveLength(withMaterial ? 1 : 0)
      if (withMaterial) {
        expect(saved.items[0].workingDays).toBeUndefined()
        expect(saved.items[0].labourPerDay).toBeUndefined()
      }
    } finally { await mounted.cleanup() }
  })

  it.each([375, 1280])('matches review, mobile bar and sync for unassigned materials at %i', async viewportWidth => {
    vi.mocked(createQuote).mockClear()
    vi.mocked(updateQuote).mockClear()
    const initialQuote = createQuoteRecord({ jobberQuoteId: 'jobber-1', selectedMin: 1, selectedMax: 1,
      items: [{ id: 'material-1', quoteId: 'quote-workspace-1', productId: null, productNameSnapshot: 'Paint',
        marketPriceSnapshot: '100', actualPriceSnapshot: '100', quantity: '1', workingDays: '1', labourPerDay: '1',
        areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0 }] })
    const mounted = await mountQuoteForm({ initialQuote, viewportWidth })
    try {
      const review = findWorkspace(mounted.container, 'review')!.textContent
      const mobile = findElement(mounted.container, 'button', b => b.getAttribute('aria-label') === 'Review totals')!.textContent
      for (const section of [review, mobile]) {
        expect(section).toContain('$600.00')
        expect(section).toContain('$660.00')
      }
      expect(review).toContain('overall formula')
      await act(async () => findButton(mounted.container, 'Save & Sync')!.dispatchEvent(new Event('click', { bubbles: true })))
      const dialog = findElement(mounted.container, 'div', e => e.getAttribute('role') === 'dialog')!
      expect(dialog.textContent).toContain('PBC subtotal ex GST$600.00')
      expect(dialog.textContent).toContain('overall formula')
      await act(async () => findButton(dialog, 'Cancel')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(createQuote).not.toHaveBeenCalled()
      expect(updateQuote).not.toHaveBeenCalled()
    } finally { await mounted.cleanup() }
  })

  it('does not show AI review controls for a manual quote', async () => {
    const mounted = await mountQuoteForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-1' }) })
    try {
      expect(mounted.container.textContent).not.toContain('I reviewed the AI draft lines and prices')
      expect(findButton(mounted.container, 'Save & Sync')?.disabled).toBe(false)
    } finally { await mounted.cleanup() }
  })

  it('restores AI run provenance, requires review and forwards it when saving locally', async () => {
    vi.mocked(createQuote).mockReset().mockResolvedValueOnce({ ok: false, error: 'Hold for inspection' })
    const storage = new MemoryStorage()
    const aiDraftRunId = '00000000-0000-4000-8000-000000000001'
    storage.setItem(getQuoteDraftStorageKey('user-a'), JSON.stringify({ ...createEmptyQuoteFormDraft(), ownerId: 'user-a', aiDraftRunId, updatedAt: new Date().toISOString() }))
    const mounted = await mountQuoteForm({ storage })
    try {
      await act(async () => findButton(mounted.container, 'Restore Draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(mounted.container.textContent).toContain('I reviewed the AI draft lines and prices')
      await act(async () => findButton(mounted.container, 'Save')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(createQuote).toHaveBeenCalledWith(expect.objectContaining({ aiDraftRunId, aiReviewConfirmed: false, syncJobber: false }))
    } finally { await mounted.cleanup() }
  })

  const aiDraft: AiQuoteDraft = {
    summary: 'Bedroom repaint', findings: [], photoFindings: [], questions: [], warnings: [], optionalItems: [],
    areas: [{ scope: 'interior', name: 'Bedroom' }, { scope: 'interior', name: 'Hallway' }],
    publicLines: [{ id: 'ai-line', kind: 'text', name: 'AI wall painting', description: '', quantity: '1', productServiceId: null, priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, taxable: false, areaName: 'Bedroom', rationale: 'Requested.' }],
    workItems: [{ id: 'ai-work', optionalItemId: null, product: { id: 'paint-1', name: 'AI wall paint', manufacturer: 'Dulux', type: 'Paint', unit: '4L', marketPrice: '80', rrpPrice: '90', actualPrice: '50', colorCode: null, active: true, productCode: 'WALL' }, areaScope: 'interior', areaName: 'Bedroom', quantity: '2', workingDays: '3', labourPerDay: '2', rationale: 'Two coats.', photoAdjustment: null }],
    formulaSelections: [{ scope: 'interior', selectedMin: 4, selectedMax: 1, rationale: 'Standard.' }],
  }

  async function aiClick(container: TestElement, label: string) {
    await act(async () => findButton(container, label)!.dispatchEvent(new Event('click', { bubbles: true })))
  }

  async function aiGenerate(container: TestElement) {
    const notes = container.querySelectorAll('textarea').find(element => element.getAttribute('placeholder')?.startsWith('e.g. Interior repaint:'))!
    await act(async () => { notes.value = 'Paint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
    await aiClick(container, findButton(container, 'Create new draft') ? 'Create new draft' : 'Create draft')
  }

  async function aiStored(storage: MemoryStorage) {
    await act(async () => window.dispatchEvent(new Event('pagehide')))
    return JSON.parse(storage.getItem(getQuoteDraftStorageKey('user-a'))!) as ReturnType<typeof createEmptyQuoteFormDraft>
  }

  async function chooseReplace(container: TestElement) {
    const radio = findElement(container, 'input', input => input.getAttribute('type') === 'radio' && input.parentElement?.textContent.includes('Replace previous AI items') === true)!
    await act(async () => { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })) })
  }

  it('protects a manual quantity across a new draft, replacement and restoration', async () => {
    const originalFetch = globalThis.fetch
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    let run = 0
    globalThis.fetch = vi.fn().mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-00000000000' + (++run), draft: { ...aiDraft, areas: [area] },
    } }) }))
    const storage = new MemoryStorage()
    let mounted = await mountQuoteForm({ areas: [area], storage })
    try {
      await aiGenerate(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      const first = await aiStored(storage)
      expect(first.aiAppliedRows?.materialIds).toEqual([first.materials[0].id])
      await aiGenerate(mounted.container)
      await chooseReplace(mounted.container)
      expect(mounted.container.textContent).toContain('1 material')
      await aiClick(mounted.container, 'Apply to quote')
      const second = await aiStored(storage)
      expect(second.materials).toHaveLength(1)
      expect(second.materials[0].id).not.toBe(first.materials[0].id)
      expect(second.jobberQuoteLines.at(-1)).toEqual(first.jobberQuoteLines.at(-1))
      const editedId = second.materials[0].id
      const qty = findElement(mounted.container, 'input', field => field.getAttribute('data-error-key')?.endsWith(editedId + ':quantity') === true)!
      await act(async () => { qty.value = '3'; qty.dispatchEvent(new Event('input', { bubbles: true })) })
      await aiGenerate(mounted.container)
      await chooseReplace(mounted.container)
      expect(mounted.container.textContent).toContain('Keep existing')
      await aiClick(mounted.container, 'Apply to quote')
      const after = await aiStored(storage)
      expect(after.materials).toMatchObject([{ id: editedId, quantity: '3' }])
      expect(after.aiAppliedRows?.materialIds).toEqual([])
      await mounted.cleanup()
      mounted = await mountQuoteForm({ areas: [area], storage })
      await aiClick(mounted.container, 'Restore Draft')
      await aiGenerate(mounted.container)
      await chooseReplace(mounted.container)
      expect(mounted.container.textContent).toContain('Keep existing')
      await aiClick(mounted.container, 'Discard')
      const restored = await aiStored(storage)
      expect(restored.materials).toMatchObject([{ id: editedId, quantity: '3' }])
      expect(restored.aiAppliedRows).toEqual(after.aiAppliedRows)
      expect(restored.aiDraftRunId).toBe(after.aiDraftRunId)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('keeps the allocation after clearing and retyping the Total quantity', async () => {
    const originalFetch = globalThis.fetch
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, areas: [area] },
    } }) })
    const mounted = await mountQuoteForm({ areas: [area] })
    try {
      await aiGenerate(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      const total = (await aiStored(mounted.storage)).jobberQuoteLines.at(-1)!
      const qty = findElement(mounted.container, 'input', field => field.getAttribute('data-error-key') === 'public:' + total.id + ':quantity')!
      for (const value of ['', '2']) {
        await act(async () => { qty.value = value; qty.dispatchEvent(new Event('input', { bubbles: true })) })
      }
      await aiClick(mounted.container, 'Recalculate AI prices')
      const after = await aiStored(mounted.storage)
      expect(after.jobberQuoteLines.at(-1)).toMatchObject({ id: total.id, quantity: '2', unitPrice: new Decimal(total.unitPrice).div(2).toFixed(2) })
      expect(after.aiAppliedRows?.lineIds).not.toContain(total.id)
      expect(window.confirm).toHaveBeenCalledOnce()
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('keeps a hidden former Total out of the allocation for the new visible Total', async () => {
    const originalFetch = globalThis.fetch
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, areas: [area] },
    } }) })
    const mounted = await mountQuoteForm({ areas: [area] })
    try {
      await aiGenerate(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      const first = await aiStored(mounted.storage)
      const oldTotal = first.jobberQuoteLines.at(-1)!
      const visible = findElement(mounted.container, 'input', field => field.getAttribute('data-error-key') === 'public:' + oldTotal.id + ':clientVisible')!
      await act(async () => { visible.checked = false; visible.dispatchEvent(new Event('change', { bubbles: true })) })
      await aiGenerate(mounted.container)
      await chooseReplace(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      await aiClick(mounted.container, 'Recalculate AI prices')
      const second = await aiStored(mounted.storage)
      expect(second.jobberQuoteLines.at(-1)).toMatchObject({ name: 'Total', clientVisible: true, unitPrice: oldTotal.unitPrice })
      expect(second.jobberQuoteLines.find(row => row.id === oldTotal.id)).toEqual({ ...oldTotal, clientVisible: false })
      expect(second.aiLineMeta?.[oldTotal.id]).toBeUndefined()
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['777', '-50', '+50', '0.00'])('keeps a manually entered Total of %s on recalculation, replacement and draft restore', async manual => {
    const originalFetch = globalThis.fetch
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    vi.mocked(createQuote).mockReset().mockResolvedValue({ ok: false, error: 'Hold for inspection' })
    const draft = { ...aiDraft, workItems: [{ ...aiDraft.workItems[0],
      product: { ...aiDraft.workItems[0].product, id: '00000000-0000-4000-8000-000000000002' },
    }] }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...draft, areas: [area] },
    } }) })
    const storage = new MemoryStorage()
    let mounted = await mountQuoteForm({ areas: [area], storage })
    try {
      await aiGenerate(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      const first = await aiStored(storage)
      const total = first.jobberQuoteLines.at(-1)!
      const price = findElement(mounted.container, 'input', field => field.getAttribute('data-error-key') === 'public:' + total.id + ':unitPrice')!
      await act(async () => { price.value = manual; price.dispatchEvent(new Event('input', { bubbles: true })) })
      const before = await aiStored(mounted.storage)
      expect(before.jobberQuoteLines.at(-1)?.unitPrice).toBe(manual)
      expect(before.aiAppliedRows?.lineIds).not.toContain(total.id)
      await aiClick(mounted.container, 'Recalculate AI prices')
      expect((await aiStored(mounted.storage)).jobberQuoteLines).toEqual(before.jobberQuoteLines)
      expect(mounted.container.textContent).toContain('Manual Total kept.')
      expect(window.confirm).not.toHaveBeenCalled()
      await mounted.cleanup()
      mounted = await mountQuoteForm({ areas: [area], storage })
      await aiClick(mounted.container, 'Restore Draft')
      vi.mocked(createArea).mockReset().mockResolvedValue({ ok: true, data: { id: 'hall', name: 'Hallway', scope: 'interior', active: true, position: 1 } })
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
        runId: '00000000-0000-4000-8000-000000000002', draft,
      } }) })
      await aiGenerate(mounted.container)
      await chooseReplace(mounted.container)
      await aiClick(mounted.container, 'Apply to quote')
      expect(window.confirm).not.toHaveBeenCalled()
      expect(createArea).toHaveBeenCalledOnce()
      const reapplied = await aiStored(storage)
      expect(reapplied.jobberQuoteLines.filter(line => line.name === 'Total')).toEqual([before.jobberQuoteLines.at(-1)])
      expect(reapplied.aiDraftRunId).not.toBe(before.aiDraftRunId)
      await aiClick(mounted.container, 'Recalculate AI prices')
      expect((await aiStored(storage)).jobberQuoteLines.at(-1)).toEqual(before.jobberQuoteLines.at(-1))
      await aiClick(mounted.container, 'Save')
      expect(createQuote).toHaveBeenCalledWith(expect.objectContaining({ jobberQuoteLines: expect.arrayContaining([
        expect.objectContaining({ name: 'Total', manualUnitPrice: true, unitPrice: new Decimal(manual).toNumber() }),
      ]) }))
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['edit', 'discard'])('blocks duplicate Apply and save and ignores late area creation after %s', async action => {
    const originalFetch = globalThis.fetch
    vi.mocked(createQuote).mockClear()
    vi.mocked(updateQuote).mockClear()
    let release!: (value: Awaited<ReturnType<typeof createArea>>) => void
    vi.mocked(createArea).mockReset().mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, areas: [aiDraft.areas[0]] },
    } }) })
    const mounted = await mountQuoteForm()
    try {
      await aiGenerate(mounted.container)
      const apply = findButton(mounted.container, 'Apply to quote')!
      await act(async () => { for (let i = 0; i < 2; i++) apply.dispatchEvent(new Event('click', { bubbles: true })) })
      expect(createArea).toHaveBeenCalledTimes(1)
      expect(findButton(mounted.container, 'Save quote')?.disabled).toBe(true)
      if (action === 'edit') {
        const field = findWorkspace(mounted.container, 'details')!.querySelectorAll('input')[0]
        await act(async () => { field.value = 'Changed'; field.dispatchEvent(new Event('input', { bubbles: true })) })
      } else await aiClick(mounted.container, 'Discard')
      await act(async () => release({ ok: true, data: { id: 'area', name: 'Bedroom', scope: 'interior', active: true, position: 0 } }))
      const after = await aiStored(mounted.storage)
      if (action === 'edit') {
        expect(after.customerName).toBe('Changed')
        expect(after.materials).toEqual([])
        expect(after.aiDraftRunId).toBeNull()
        expect(mounted.container.textContent).toContain('Quote changed')
      } else expect(after).toBeNull()
      expect(createQuote).not.toHaveBeenCalled()
      expect(updateQuote).not.toHaveBeenCalled()
      expect(mounted.container.textContent).not.toContain('AI draft applied -')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['interior', 'roof'] as const)('allocates AI Total using displayed per-area %s picks on apply and recalculate', async scope => {
    const originalFetch = globalThis.fetch
    const selectedMin = scope === 'roof' ? 1 : 3
    const selectedMax = scope === 'roof' ? 2 : 5
    const area = { id: 'ai-area', name: 'Bedroom', scope, active: true, position: 0 }
    const draft = { ...aiDraft, areas: [{ scope, name: 'Bedroom' }],
      workItems: [{ ...aiDraft.workItems[0], product: { ...aiDraft.workItems[0].product, id: '00000000-0000-4000-8000-000000000002' }, areaScope: scope }],
      formulaSelections: [{ scope, selectedMin, selectedMax, rationale: 'Area specific.' }] }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft } }) })
    vi.mocked(createQuote).mockReset().mockResolvedValue({ ok: false, error: 'Hold for inspection' })
    const mounted = await mountQuoteForm({ areas: [area] })
    try {
      const notes = mounted.container.querySelectorAll('textarea')[0]
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      for (const recalculate of [false, true]) {
        if (recalculate) await act(async () => findButton(mounted.container, 'Recalculate AI prices')!.dispatchEvent(new Event('click', { bubbles: true })))
        await act(async () => window.dispatchEvent(new Event('pagehide')))
        const stored = JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))!)
        const totals = calculateMainQuoteTotals({ materials: stored.materials, selectedMin: stored.selectedMin, selectedMax: stored.selectedMax, areaFormulaSelections: stored.areaFormulaSelections, settings: DEFAULT_PRICING_SETTINGS })
        expect(totals.finalTotal.eq(totals.areaBreakdown.finalTotal)).toBe(false)
        expect(mounted.container.textContent).toContain(`$${totals.areaBreakdown.finalSubtotal.toFixed(2)}`)
        expect(new Decimal(stored.jobberQuoteLines.at(-1).unitPrice).toFixed(2)).toBe(totals.areaBreakdown.finalSubtotal.toFixed(2))
      }
      await act(async () => findButton(mounted.container, 'Save quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      const saved = vi.mocked(createQuote).mock.calls[0][0] as ReturnType<typeof buildQuoteSavePayload>
      expect(saved.jobberQuoteLines.at(-1)?.unitPrice).toBeGreaterThan(0)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('keeps manual option prices and typed descriptions while recalculating untouched amounts', async () => {
    const originalFetch = globalThis.fetch
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    const optional = { id: 'opt', name: 'Trim', description: 'Original trim', areaName: 'Bedroom', rationale: '' }
    const optionWork = { ...aiDraft.workItems[0], id: 'opt-work', optionalItemId: optional.id }
    const draft = { ...aiDraft, areas: [area], optionalItems: [optional], workItems: [...aiDraft.workItems, optionWork] }
    globalThis.fetch = vi.fn().mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft,
    } }) }))
    const mounted = await mountQuoteForm({ areas: [area] })
    try {
      const { container, storage } = mounted
      await aiGenerate(container)
      await aiClick(container, 'Apply to quote')
      const [text, option, total] = (await aiStored(storage)).jobberQuoteLines
      const original = '  Keep line 1.\n\n    Line 2.  '
      const edit = async (id: string, field: 'description' | 'unitPrice', value: string) => {
        const input = findElement(container, field === 'description' ? 'textarea' : 'input',
          el => el.getAttribute('data-error-key') === 'public:' + id + ':' + field)!
        await act(async () => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })) })
      }
      await edit(text.id, 'description', original)
      await edit(total.id, 'description', original)
      await edit(option.id, 'unitPrice', '321.40')
      await aiClick(container, 'Recalculate AI prices')
      expect((await aiStored(storage)).jobberQuoteLines[1].unitPrice).toBe('321.40')
      draft.workItems = [{ ...aiDraft.workItems[0], workingDays: '7' }, optionWork]
      await aiGenerate(container)
      await chooseReplace(container)
      await aiClick(container, 'Apply to quote')
      const reapplied = await aiStored(storage)
      expect(reapplied.jobberQuoteLines).toHaveLength(3)
      expect(reapplied.jobberQuoteLines[0]).toMatchObject({ id: text.id, description: original })
      expect(reapplied.jobberQuoteLines[1]).toMatchObject({ id: option.id, unitPrice: '321.40', description: optional.description })
      expect(reapplied.jobberQuoteLines[2]).toMatchObject({ id: total.id, description: original })
      expect(new Decimal(reapplied.jobberQuoteLines[2].unitPrice).gt(total.unitPrice)).toBe(true)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('applies AI optional calculations separately, recalculates their lines and preserves prices after card deletion', async () => {
    const originalFetch = globalThis.fetch
    const optional = { id: 'optional-1', name: 'Optional ceiling', description: 'Paint the ceiling', areaName: 'Bedroom', rationale: 'Optional request.' }
    const empty = { ...optional, id: 'optional-2', name: 'Optional trim' }
    const optionWork = { ...aiDraft.workItems[0], id: 'optional-work', optionalItemId: optional.id, workingDays: '1.75', labourPerDay: '1' }
    const draft = { ...aiDraft, areas: [aiDraft.areas[0]], optionalItems: [optional, empty], workItems: [...aiDraft.workItems, optionWork] }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft } }) })
    const mounted = await mountQuoteForm({ areas: [{ id: 'ai-area', name: 'Bedroom', scope: 'interior', active: true, position: 0 }] })
    try {
      const notes = mounted.container.querySelectorAll('textarea')[0]
      await act(async () => { notes.value = 'Repaint bedroom and optional ceiling'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      await settle()
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      const readDraft = () => JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))!) as ReturnType<typeof createEmptyQuoteFormDraft>
      const stored = readDraft()
      const main = calculateMainQuoteTotals({ materials: stored.materials, selectedMin: stored.selectedMin, selectedMax: stored.selectedMax, areaFormulaSelections: stored.areaFormulaSelections, settings: DEFAULT_PRICING_SETTINGS })
      const option = stored.options[0]
      const subtotal = calculateQuoteOptionTotals(stored.options, DEFAULT_PRICING_SETTINGS)[option.id].subtotal.toFixed(2)
      expect(stored.materials).toHaveLength(1)
      expect(stored.materials[0].memo).toBe('')
      expect(option.materials).toHaveLength(1)
      expect(option.materials[0].memo).toBe('')
      expect(stored.jobberQuoteLines.map(line => line.name)).toEqual(['AI wall painting', optional.name, empty.name, 'Total'])
      expect(stored.jobberQuoteLines[1]).toMatchObject({ unitPrice: subtotal, optional: false, optionalWritePolicy: 'set_false', recommended: false, recommendedWritePolicy: 'set_false', selected: false })
      expect(stored.aiLineMeta?.[stored.jobberQuoteLines[1].id]).toEqual({ priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: option.id })
      expect(stored.jobberQuoteLines.at(-1)?.unitPrice).toBe(main.areaBreakdown.finalSubtotal.toFixed(2))
      expect(mounted.container.textContent).toContain('2 optional items priced separately in Options.')
      expect(mounted.container.textContent).toContain('Enter a price for optional items without a calculation.')
      const manualPrice = findElement(mounted.container, 'input', input => input.getAttribute('data-error-key') === `public:${stored.jobberQuoteLines[2].id}:unitPrice`)!
      expect(manualPrice).toBeDefined()
      await act(async () => { manualPrice.value = '175.50'; manualPrice.dispatchEvent(new Event('input', { bubbles: true })) })
      const title = findElement(mounted.container, 'input', input => input.getAttribute('id') === `${option.id}-title`)
      const card = findAncestorWithAttribute(title, 'data-expanded')!
      const days = findElement(card, 'input', input => input.value === '1.75')!
      expect(days).toBeDefined()
      await act(async () => { days.value = '3.5'; days.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Recalculate AI prices')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      const recalculated = readDraft()
      expect(recalculated.aiAppliedRows?.optionLinks).toEqual([])
      const newSubtotal = calculateQuoteOptionTotals(recalculated.options, DEFAULT_PRICING_SETTINGS)[option.id].subtotal.toFixed(2)
      expect(new Decimal(newSubtotal).gt(subtotal)).toBe(true)
      expect(recalculated.jobberQuoteLines[1].unitPrice).toBe(newSubtotal)
      expect(recalculated.jobberQuoteLines[2].unitPrice).toBe('175.50')
      expect(recalculated.jobberQuoteLines.at(-1)?.unitPrice).toBe(stored.jobberQuoteLines.at(-1)?.unitPrice)
      const remove = findElement(card, 'button', button => button.getAttribute('aria-label') === `Delete ${optional.name}`)!
      await act(async () => remove.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Recalculate AI prices')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      const deleted = readDraft()
      expect(deleted.options).toHaveLength(1)
      expect(deleted.jobberQuoteLines[1].unitPrice).toBe(newSubtotal)
      expect(deleted.jobberQuoteLines[2].unitPrice).toBe('175.50')
      expect(deleted.jobberQuoteLines.at(-1)?.unitPrice).toBe(stored.jobberQuoteLines.at(-1)?.unitPrice)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['saved', 'before apply'] as const)('protects manual Total and option prices on the first AI apply (%s)', async source => {
    const originalFetch = globalThis.fetch
    const option = createOptionRecord('trim-opt', 'Trim', 0)
    option.items = [{ id: 'old-paint', optionId: option.id, productId: null, productNameSnapshot: 'Trim paint',
      marketPriceSnapshot: '100', actualPriceSnapshot: '90', quantity: '1', workingDays: '2', labourPerDay: '1',
      areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0 }]
    const saved = source === 'saved'
    const initialQuote = createQuoteRecord({ options: [option], jobberQuoteLines: ['Total', 'Trim'].map((name, position) => ({
      id: name, quoteId: 'quote-workspace-1', kind: 'line_item', name, description: '  Do not rewrite.\n  ' + name,
      quantity: '1', unitPrice: saved ? '150.00' : '0.00', manualUnitPrice: saved, totalPrice: null, taxable: true,
      clientVisible: true, jobberLineItemId: null, linkedProductOrServiceId: null, position, createdAt: '', updatedAt: '',
    })) })
    const area = { id: 'bedroom', scope: 'interior' as const, name: 'Bedroom', active: true, position: 0 }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, areas: [area] },
    } }) })
    const mounted = await mountQuoteForm({ initialQuote, areas: [area] })
    try {
      const { container, storage } = mounted
      if (!saved) for (const name of ['Total', 'Trim']) {
        const price = findElement(container, 'input', field => field.getAttribute('data-error-key') === 'public:' + name + ':unitPrice')!
        await act(async () => { price.value = '150.00'; price.dispatchEvent(new Event('input', { bubbles: true })) })
      }
      await aiGenerate(container)
      await aiClick(container, 'Apply to quote')
      await aiClick(container, 'Recalculate AI prices')
      expect(window.confirm).not.toHaveBeenCalled()
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      const restored = JSON.parse(storage.getItem(getQuoteDraftStorageKey('user-a', initialQuote.id))!) as ReturnType<typeof createEmptyQuoteFormDraft>
      for (const line of initialQuote.jobberQuoteLines) {
        expect(restored.jobberQuoteLines.find(row => row.id === line.id)).toMatchObject({
          unitPrice: '150.00', description: line.description, manualUnitPrice: true,
        })
      }
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each([false, true])('restores saved optional line links on AI apply while preserving empty-option prices and manual reservations (manual: %s)', async includeManual => {
    const originalFetch = globalThis.fetch
    const savedLine = (id: string, name: string, unitPrice: string): QuoteRecord['jobberQuoteLines'][number] => ({
      id, quoteId: 'quote-workspace-1', kind: 'line_item', name, description: '', quantity: '1', unitPrice, totalPrice: unitPrice,
      taxable: true, clientVisible: true, jobberLineItemId: `jobber-${id}`, linkedProductOrServiceId: null,
      position: 0, createdAt: '', updatedAt: '', optional: false,
    })
    const options = [createOptionRecord('old-empty', 'Optional trim', 0), createOptionRecord('old-calculated', 'Optional ceiling', 1)]
    options[1].items = [{ id: 'old-paint', optionId: options[1].id, productId: null, productNameSnapshot: 'Ceiling paint',
      marketPriceSnapshot: '80', actualPriceSnapshot: '50', quantity: '2', workingDays: '1', labourPerDay: '1',
      areaId: null, areaNameSnapshot: null, areaScopeSnapshot: null, isCustom: true, position: 0 }]
    const initialQuote = createQuoteRecord({ options, jobberQuoteLines: [
      savedLine('empty-line', ' OPTIONAL   TRIM ', '175.50'), savedLine('calculated-line', 'Optional ceiling', '300.00'),
      savedLine('old-total', 'Total', '1000.00'), ...(includeManual ? [savedLine('manual-line', 'Unrelated service', '100.00')] : []),
    ] })
    const draft = { ...aiDraft, areas: [aiDraft.areas[0]] }
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft } }) })
    const mounted = await mountQuoteForm({ initialQuote, areas: [{ id: 'ai-area', name: 'Bedroom', scope: 'interior', active: true, position: 0 }] })
    try {
      const notes = mounted.container.querySelectorAll('textarea')[0]
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      for (const recalculate of [false, true]) {
        if (recalculate) await act(async () => findButton(mounted.container, 'Recalculate AI prices')!.dispatchEvent(new Event('click', { bubbles: true })))
        await act(async () => window.dispatchEvent(new Event('pagehide')))
        const stored = JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a', initialQuote.id))!) as ReturnType<typeof createEmptyQuoteFormDraft>
        const main = calculateMainQuoteTotals({ materials: stored.materials, selectedMin: stored.selectedMin, selectedMax: stored.selectedMax, areaFormulaSelections: stored.areaFormulaSelections, settings: DEFAULT_PRICING_SETTINGS })
        expect(stored.aiLineMeta?.['empty-line']).toEqual({ priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId: 'old-empty' })
        expect(stored.aiLineMeta?.['calculated-line']?.optionId).toBe('old-calculated')
        expect(stored.aiLineMeta?.['old-total']?.optionId).toBeUndefined()
        expect(stored.aiLineMeta?.['manual-line']).toBeUndefined()
        expect(stored.jobberQuoteLines.find(line => line.id === 'empty-line')?.unitPrice).toBe('175.50')
        expect(stored.jobberQuoteLines.find(line => line.id === 'calculated-line')?.unitPrice).toBe(calculateQuoteOptionTotals(stored.options, DEFAULT_PRICING_SETTINGS)['old-calculated'].subtotal.toFixed(2))
        expect(stored.jobberQuoteLines.at(-1)?.unitPrice).toBe(main.areaBreakdown.finalSubtotal.sub(includeManual ? '100' : '0').toFixed(2))
      }
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['create', 'update'] as const)('keeps AI provenance after %s warnings and retries the saved quote with its current version', async mode => {
    routerPushMock.mockClear()
    const aiDraftRunId = '00000000-0000-4000-8000-000000000001'
    const id = mode === 'create' ? 'new-ai-quote' : 'quote-workspace-1'
    const initialQuote = mode === 'update' ? createQuoteRecord({ version: 3 }) : undefined
    const version = mode === 'create' ? 1 : 4
    const warning = 'Quote saved, but the AI review record could not be updated.'
    vi.mocked(createQuote).mockReset().mockResolvedValueOnce({ ok: true, data: { id, warning, savedVersion: version } })
    vi.mocked(updateQuote).mockReset()
    if (mode === 'update') vi.mocked(updateQuote).mockResolvedValueOnce({ ok: true, data: { id, warning, savedVersion: version } })
    vi.mocked(updateQuote).mockResolvedValueOnce({ ok: true, data: { id, warning, savedVersion: version + 1 } })
      .mockResolvedValueOnce({ ok: true, data: { id } })
    const storage = new MemoryStorage()
    storage.setItem(getQuoteDraftStorageKey('user-a', initialQuote?.id), JSON.stringify({ ...createEmptyQuoteFormDraft(), baseQuoteVersion: initialQuote?.version ?? null, ownerId: 'user-a', aiDraftRunId, updatedAt: new Date().toISOString() }))
    const mounted = await mountQuoteForm({ storage, initialQuote })
    try {
      await act(async () => findButton(mounted.container, 'Restore Draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      const save = () => findButton(mounted.container, initialQuote ? 'Save changes' : 'Save quote')!
      await act(async () => save().dispatchEvent(new Event('click', { bubbles: true })))
      expect(routerPushMock).not.toHaveBeenCalled()
      expect(findElement(mounted.container, 'div', element => element.getAttribute('role') === 'alert' && element.textContent === warning)).toBeDefined()
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      expect(JSON.parse(storage.getItem(getQuoteDraftStorageKey('user-a', initialQuote?.id))!)).toMatchObject({ aiDraftRunId, baseQuoteVersion: version })
      await act(async () => save().dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenLastCalledWith(expect.objectContaining({ id, expectedVersion: version, aiDraftRunId }))
      expect(routerPushMock).not.toHaveBeenCalled()
      await act(async () => save().dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenLastCalledWith(expect.objectContaining({ id, expectedVersion: version + 1, aiDraftRunId }))
      expect(routerPushMock).toHaveBeenCalledWith(`/quotes/${id}`)
      expect(createQuote).toHaveBeenCalledTimes(mode === 'create' ? 1 : 0)
    } finally { await mounted.cleanup() }
  })

  it('continues normal navigation for a non-AI save warning', async () => {
    routerPushMock.mockClear()
    vi.mocked(createQuote).mockReset().mockResolvedValueOnce({ ok: true, data: { id: 'manual-quote', warning: 'Saved with notice' } })
    const mounted = await mountQuoteForm()
    try {
      await act(async () => findButton(mounted.container, 'Save quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(routerPushMock).toHaveBeenCalledWith('/quotes/manual-quote')
    } finally { await mounted.cleanup() }
  })

  it.each([true, false])('passes the Jobber photo lookup and recalculates Total with the selected labour (photo adjustment: %s)', async include => {
    const originalFetch = globalThis.fetch
    const photoDraft: AiQuoteDraft = { ...aiDraft, areas: [aiDraft.areas[0]], workItems: [{ ...aiDraft.workItems[0], product: { ...aiDraft.workItems[0].product, id: '00000000-0000-4000-8000-000000000002' }, workingDays: '2', labourPerDay: '1', photoAdjustment: { workingDays: '3', labourPerDay: '3', reason: 'High ceiling', photoRefs: [7] } }] }
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, data: { connected: true, selected: { id: 'folder-1', name: 'quote 3000 - Main St' }, candidates: [], photoCount: 8 } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: 'photo-run', photoLabels: [], skippedCount: 0 } }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft: photoDraft } }) })
    globalThis.fetch = fetchMock
    vi.mocked(updateQuote).mockReset().mockResolvedValue({ ok: false, error: 'Held for inspection' })
    const initialQuote = createQuoteRecord({ jobberQuoteId: 'jobber-1', jobberSnapshot: {
      jobberQuoteId: 'jobber-1', sourceType: 'quote', quoteNumber: '3000', createdAt: '2026-10-31', customerName: 'Client', customerAddress: 'Old address', workType: 'Interior', areaSqft: null, customerType: 'Residential', sourceUrl: '', productsAndServices: [], jobExpenses: [], jobExpensesError: null,
      financialSummary: { quoteTotal: 0, expensesTotal: 0, profit: 0, profitMarginPercent: null },
    } })
    const mounted = await mountQuoteForm({ initialQuote, areas: [{ id: '00000000-0000-4000-8000-000000000003', name: 'Bedroom', scope: 'interior', active: true, position: 0 }] })
    try {
      expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/photos/folders')
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ quoteNumber: '3000', address: '10 Main St' })
      const notes = mounted.container.querySelectorAll('textarea').find(element => element.getAttribute('placeholder')?.startsWith('e.g. Interior repaint:'))!
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      if (!include) {
        const checkbox = findElement(mounted.container, 'input', input => input.getAttribute('aria-label')?.startsWith('Include photo adjustment for') === true)!
        await act(async () => { checkbox.checked = false; checkbox.dispatchEvent(new Event('change', { bubbles: true })) })
      }
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Save changes')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenCalledOnce()
      const saved = vi.mocked(updateQuote).mock.calls[0][0] as ReturnType<typeof buildQuoteSavePayload>
      expect(saved.items[0]).toMatchObject({ workingDays: include ? 3 : 2, labourPerDay: include ? 3 : 1 })
      const material = { id: 'material-1', name: 'AI wall paint', marketPrice: '90', actualPrice: '90', isCustom: false, quantity: '2', workingDays: include ? '3' : '2', labourPerDay: include ? '3' : '1', areaScope: 'interior' as const, areaName: 'Bedroom' }
      const totals = calculateMainQuoteTotals({ materials: [material], selectedMin: 4, selectedMax: 1, areaFormulaSelections: { interior: { selectedMin: 4, selectedMax: 1 }, exterior: { selectedMin: 4, selectedMax: 1 }, roof: { selectedMin: 4, selectedMax: 1 } }, settings: DEFAULT_PRICING_SETTINGS })
      expect(new Decimal(saved.jobberQuoteLines.at(-1)!.unitPrice).toFixed(2)).toBe(totals.finalTotal.div('1.10').toFixed(2))
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each([false, true])('applies AI areas, materials and allocated prices atomically (area failure: %s)', async (failArea) => {
    const originalFetch = globalThis.fetch
    vi.mocked(createArea).mockReset()
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft: aiDraft } }) })
    vi.mocked(createArea).mockImplementationOnce(async (_area, onDuplicate) => onDuplicate === 'reuse'
      ? { ok: true, data: { id: 'ai-area-1', name: 'Bedroom', scope: 'interior', active: false, position: 0 } }
      : { ok: false, error: 'This record already exists.' })
      .mockResolvedValueOnce(failArea ? { ok: false, error: 'Area unavailable' } : { ok: true, data: { id: 'ai-area-2', name: 'Hallway', scope: 'interior', active: true, position: 1 } })
    const mounted = await mountQuoteForm()
    try {
      const notes = mounted.container.querySelectorAll('textarea').find(element => element.getAttribute('placeholder')?.startsWith('e.g. Interior repaint:'))!
      expect(notes).toBeDefined()
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      await settle()
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      if (failArea) {
        expect(mounted.container.textContent).toContain('Unable to apply')
        expect(mounted.container.textContent).not.toContain('AI draft applied -')
        expect(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))).toBeNull()
        vi.mocked(createArea).mockResolvedValueOnce({ ok: true, data: { id: 'ai-area-2', name: 'Hallway', scope: 'interior', active: true, position: 1 } })
        await act(async () => findButton(mounted.container, 'Try again')!.dispatchEvent(new Event('click', { bubbles: true })))
        expect(createArea).toHaveBeenCalledTimes(3)
        expect(mounted.container.textContent).toContain('AI draft applied -')
      } else {
        const stored = JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))!)
        expect(stored.aiDraftRunId).toBe('00000000-0000-4000-8000-000000000001')
        expect(stored.materials[0]).toMatchObject({ name: 'AI wall paint', areaId: 'ai-area-1', quantity: '2' })
        const totals = calculateMainQuoteTotals({ materials: stored.materials, selectedMin: stored.selectedMin, selectedMax: stored.selectedMax, areaFormulaSelections: stored.areaFormulaSelections, settings: DEFAULT_PRICING_SETTINGS })
        expect(stored.jobberQuoteLines[0]).toMatchObject({ kind: 'text', unitPrice: '0.00' })
        expect(stored.jobberQuoteLines.at(-1)).toMatchObject({ name: 'Total', quantity: '1', kind: 'line_item' })
        expect(stored.aiLineMeta[stored.jobberQuoteLines.at(-1).id]).toEqual({ priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null })
        expect(new Decimal(stored.jobberQuoteLines.at(-1).unitPrice).toFixed(2)).toBe(totals.finalTotal.div('1.10').toFixed(2))
        expect(mounted.container.textContent).toContain('AI draft applied -')
        const itemDays = findElement(mounted.container, 'input', input => input.value === '3')
        expect(findElement(mounted.container, 'p', element => element.textContent === 'AI prices recalculated. Basic template not found.')?.getAttribute('class')).toContain('pbc-alert--success')
        expect(itemDays).toBeDefined()
        await act(async () => { itemDays!.value = '6'; itemDays!.dispatchEvent(new Event('input', { bubbles: true })) })
        await act(async () => findButton(mounted.container, 'Recalculate AI prices')!.dispatchEvent(new Event('click', { bubbles: true })))
        await act(async () => window.dispatchEvent(new Event('pagehide')))
        const recalculated = JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))!)
        expect(recalculated.jobberQuoteLines[0].unitPrice).toBe('0.00')
        expect(new Decimal(recalculated.jobberQuoteLines.at(-1).unitPrice).gt(stored.jobberQuoteLines.at(-1).unitPrice)).toBe(true)
      }
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('passes Basic templates to AI application, reports duplicates and tracks only applied lines', async () => {
    const originalFetch = globalThis.fetch
    const publicLines = [{ ...aiDraft.publicLines[0], id: 'duplicate', name: ' vivid  WHITE ' }, ...aiDraft.publicLines]
    const quoteLineTemplates: QuoteLineTemplateRecord[] = [{
      id: 'basic', name: 'Basic tam', active: true, createdAt: '', updatedAt: '', items: [{
        id: 'basic-item', templateId: 'basic', kind: 'text', name: 'Vivid white', description: 'Saved wording',
        quantity: null, unitPrice: null, taxable: false, clientVisible: true, linkedProductOrServiceId: null,
        position: 0, createdAt: '', updatedAt: '',
      }],
    }]
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: {
      runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, publicLines, areas: [], workItems: [] },
    } }) })
    const mounted = await mountQuoteForm({ quoteLineTemplates })
    try {
      const notes = mounted.container.querySelectorAll('textarea').find(element => element.getAttribute('placeholder')?.startsWith('e.g. Interior repaint:'))!
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => window.dispatchEvent(new Event('pagehide')))
      const stored = JSON.parse(mounted.storage.getItem(getQuoteDraftStorageKey('user-a'))!)
      expect(stored.jobberQuoteLines.map((line: { name: string }) => line.name)).toEqual(['AI wall painting', 'Vivid white', 'Total'])
      expect(stored.jobberQuoteLines[1].description).toBe('Saved wording')
      expect(Object.keys(stored.aiLineMeta).sort()).toEqual([stored.jobberQuoteLines[0].id, stored.jobberQuoteLines[2].id].sort())
      expect(stored.aiLineMeta[stored.jobberQuoteLines[0].id]).toEqual({ priceSource: 'none', priceWeight: 0, catalogUnitPrice: null })
      expect(mounted.container.textContent).toContain('Skipped 1 duplicate line.')
      expect(mounted.container.textContent).not.toContain('Basic template not found.')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('keeps allocation problems styled as warnings', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { runId: '00000000-0000-4000-8000-000000000001', draft: { ...aiDraft, areas: [], workItems: [] } } }) })
    const mounted = await mountQuoteForm()
    try {
      const notes = mounted.container.querySelectorAll('textarea').find(element => element.getAttribute('placeholder')?.startsWith('e.g. Interior repaint:'))!
      await act(async () => { notes.value = 'Repaint bedroom'; notes.dispatchEvent(new Event('input', { bubbles: true })) })
      await act(async () => findButton(mounted.container, 'Create draft')!.dispatchEvent(new Event('click', { bubbles: true })))
      await act(async () => findButton(mounted.container, 'Apply to quote')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(findElement(mounted.container, 'p', element => element.textContent === 'Add materials and labour before recalculating AI prices. Basic template not found.')?.getAttribute('class')).toContain('pbc-alert--warning')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('does not offer another user’s draft or an unowned legacy draft', async () => {
    const storage = new MemoryStorage()
    const draft = { ...createEmptyQuoteFormDraft(), customerName: 'Private A', updatedAt: new Date().toISOString() }
    storage.setItem(getQuoteDraftStorageKey('user-a'), JSON.stringify({ ...draft, ownerId: 'user-a' }))
    storage.setItem('pbc-quote-draft:new', JSON.stringify(draft))
    const mounted = await mountQuoteForm({ userId: 'user-b', storage })
    try {
      expect(findButton(mounted.container, 'Restore Draft')).toBeUndefined()
      expect(mounted.container.textContent).not.toContain('Private A')
      expect(storage.getItem('pbc-quote-draft:new')).toBeNull()
    } finally {
      await mounted.cleanup()
    }
  })

  it.each(['Restore Draft', 'Discard'])('keeps the same owner’s %s action working', async (action) => {
    const storage = new MemoryStorage()
    const key = getQuoteDraftStorageKey('user-a')
    storage.setItem(key, JSON.stringify({
      ...createEmptyQuoteFormDraft(), ownerId: 'user-a', customerName: 'Restored A', updatedAt: new Date().toISOString(),
    }))
    const mounted = await mountQuoteForm({ storage })
    try {
      const button = findButton(mounted.container, action)
      expect(button).toBeDefined()
      await act(async () => button!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(findButton(mounted.container, 'Restore Draft')).toBeUndefined()
      const customerInput = findWorkspace(mounted.container, 'details')?.querySelectorAll('input')[0]
      expect(customerInput?.value).toBe(action === 'Restore Draft' ? 'Restored A' : '')
      if (action === 'Discard') {
        window.dispatchEvent(new Event('pagehide'))
        expect(storage.getItem(key)).toBeNull()
      }
    } finally {
      await mounted.cleanup()
    }
  })

  const timberSourceKey = '00000000-0000-4000-8000-000000000401'
  const timberComparisonKey = '00000000-0000-4000-8000-000000000402'
  const timberAreaId = '00000000-0000-4000-8000-000000000403'
  const timberProductId = '00000000-0000-4000-8000-000000000404'
  function createTimberQuote(hasProduct = true): QuoteRecord {
    return createQuoteRecord({ selectedMin: 1, selectedMax: 1, items: [{ id: timberSourceKey, logicalKey: timberSourceKey, timberRole: 'finish', quoteId: 'quote-workspace-1', productId: null, productNameSnapshot: 'Super source', marketPriceSnapshot: '20', actualPriceSnapshot: '20', quantity: '1', workingDays: '0', labourPerDay: '0', areaId: timberAreaId, areaNameSnapshot: 'Doors', areaScopeSnapshot: 'interior', isCustom: true, position: 0 }], paintComparisons: [{ version: 1, key: timberComparisonKey, alternatives: [{ targetLogicalKey: timberSourceKey, previousRole: 'finish', acknowledgedSourceProductId: null, product: hasProduct ? { productId: timberProductId, name: 'Aqua product', marketPrice: '10', actualPrice: '10' } : undefined, quantity: { mode: 'inherit', value: '1' }, workingDays: { mode: 'inherit', value: '0' }, labourPerDay: { mode: 'inherit', value: '0' } }] }], jobberQuoteLines: hasProduct ? [{ id: 'generated', quoteId: 'quote-workspace-1', kind: 'line_item', name: 'Aqua adjustment', description: 'Customer copy', quantity: '1', unitPrice: '-10', totalPrice: '-10', taxable: true, clientVisible: true, position: 0, jobberLineItemId: 'remote-adjustment', linkedProductOrServiceId: null, paintComparisonKey: timberComparisonKey, optional: true, selected: false, createdAt: '2026-10-14T00:00:00Z', updatedAt: '2026-10-14T00:00:00Z' }] : [] })
  }
  it('removes comparison markers and preserves remote deletion intent when removing the comparison', async () => {
    vi.mocked(updateQuote).mockReset().mockResolvedValue({ ok: false, error: 'Held for inspection' })
    const mounted = await mountQuoteForm({ initialQuote: createTimberQuote(), areas: [{ id: timberAreaId, scope: 'interior', name: 'Doors', active: true, position: 0 }] })
    try {
      await act(async () => findButton(mounted.container, 'Remove comparison and its Optional')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(mounted.container.textContent).not.toContain('Timber paint comparison')
      await act(async () => findButton(mounted.container, 'Save changes')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenCalledWith(expect.objectContaining({ paintComparisons: [], jobberQuoteLines: [], deletedJobberLineItemIds: ['remote-adjustment'], items: [expect.objectContaining({ timberRole: 'none', logicalKey: timberSourceKey })] }))
    } finally { await mounted.cleanup() }
  })
  it('does not recreate a manually deleted generated Optional when Main changes', async () => {
    vi.mocked(updateQuote).mockReset().mockResolvedValue({ ok: false, error: 'Held for inspection' })
    const mounted = await mountQuoteForm({ initialQuote: createTimberQuote(), areas: [{ id: timberAreaId, scope: 'interior', name: 'Doors', active: true, position: 0 }] })
    try {
      await act(async () => findElement(mounted.container, 'button', button => button.getAttribute('aria-label') === 'Delete Aqua adjustment')!.dispatchEvent(new Event('click', { bubbles: true })))
      const quantity = findElement(mounted.container, 'input', input => input.getAttribute('data-error-key') === `work:main:${timberSourceKey}:quantity`)!
      quantity.value = '2'
      await act(async () => quantity.dispatchEvent(new Event('input', { bubbles: true })))
      expect(mounted.container.textContent).not.toContain('Calculated Optional')
      await act(async () => findButton(mounted.container, 'Save changes')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).toHaveBeenCalledWith(expect.objectContaining({ jobberQuoteLines: [], deletedJobberLineItemIds: ['remote-adjustment'] }))
    } finally { await mounted.cleanup() }
  })
  it('keeps Timber details open when selecting the last required Aqua product completes the calculation', async () => {
    vi.mocked(searchProducts).mockReset().mockResolvedValue({ ok: true, data: [{ id: timberProductId, name: 'Aqua product', manufacturer: null, type: null, marketPrice: '10', actualPrice: '10', unit: 'each', active: true, colorCode: null }] })
    const mounted = await mountQuoteForm({ initialQuote: createTimberQuote(false), areas: [{ id: timberAreaId, scope: 'interior', name: 'Doors', active: true, position: 0 }] })
    try {
      const details = findElement(mounted.container, 'details', element => element.getAttribute('class') === 'pbc-paint-details')!
      expect(details.hasAttribute('open')).toBe(true)
      const search = findElement(mounted.container, 'input', input => input.getAttribute('data-error-key') === `work:main:${timberSourceKey}:comparison`)!
      search.value = 'Aqua'
      await act(async () => search.dispatchEvent(new Event('input', { bubbles: true })))
      await act(async () => new Promise(resolve => setTimeout(resolve, 230)))
      const result = findElement(mounted.container, 'button', button => button.getAttribute('role') === 'option' && button.textContent.includes('Aqua product'))!
      await act(async () => result.dispatchEvent(new Event('click', { bubbles: true })))
      expect(mounted.container.textContent).not.toContain('Aqua product required')
      expect(details.hasAttribute('open')).toBe(true)
    } finally { await mounted.cleanup() }
  })
  it.each(['main', 'option'] as const)('replaces a saved %s material in place and saves the new product price', async (scope) => {
    const item = {
      id: 'saved-material', quoteId: 'quote-workspace-1', productId: 'old-product',
      productNameSnapshot: 'Dulux Ceiling White 15L', marketPriceSnapshot: '180', actualPriceSnapshot: '180',
      quantity: '2', workingDays: '1', labourPerDay: '2', areaId: '00000000-0000-4000-8000-000000000301',
      areaNameSnapshot: 'Ceiling', areaScopeSnapshot: 'interior' as const,
      memo: 'Keep two coats', isCustom: false, position: 0,
    }
    const option = { ...createOptionRecord('option-1', 'Optional ceiling', 0), items: [{ ...item, optionId: 'option-1' }] }
    vi.mocked(searchProducts).mockReset().mockResolvedValue({ ok: true, data: [{
      id: '00000000-0000-4000-8000-000000000302', name: 'Dulux Ceiling White 1L', manufacturer: 'Dulux', type: 'Paint',
      unit: '1L', marketPrice: '45.90', actualPrice: '20', colorCode: null, active: true,
    }] })
    vi.mocked(updateQuote).mockReset().mockResolvedValue({ ok: false, error: 'Save held for inspection.' })
    const mounted = await mountQuoteForm({
      viewportWidth: 360,
      initialQuote: createQuoteRecord(scope === 'main' ? { items: [item] } : { options: [option] }),
      areas: [{ id: '00000000-0000-4000-8000-000000000301', scope: 'interior', name: 'Ceiling', active: true, position: 0 }],
    })
    try {
      if (scope === 'option') {
        const expand = findButton(findOptionCard(mounted.container, 'Optional ceiling')!, 'Expand')!
        await act(async () => expand.dispatchEvent(new Event('click', { bubbles: true })))
      }
      const edit = findElement(mounted.container, 'button', (button) => button.getAttribute('aria-label') === 'Edit Dulux Ceiling White 15L')!
      await act(async () => edit.dispatchEvent(new Event('click', { bubbles: true })))
      const name = findElement(mounted.container, 'input', (input) => input.getAttribute('aria-label') === 'Material name')!
      name.value = 'Dulux Ceiling White 1'
      await act(async () => name.dispatchEvent(new Event('input', { bubbles: true })))
      await act(async () => new Promise((resolve) => setTimeout(resolve, 230)))
      expect(searchProducts).toHaveBeenLastCalledWith({ query: 'Dulux Ceiling White 1', limit: 8 })
      const match = findElement(mounted.container, 'button', (button) => button.getAttribute('role') === 'option')!
      expect(match.textContent).toContain('Dulux Ceiling White 1L')
      await act(async () => match.dispatchEvent(new Event('click', { bubbles: true })))
      const replacementName = findElement(mounted.container, 'input', (input) => input.getAttribute('aria-label') === 'Material name')!
      expect(replacementName.value).toBe('Dulux Ceiling White 1L')
      expect(findAncestorWithAttribute(replacementName, 'data-editing')?.getAttribute('data-editing')).toBe('true')
      const save = findButton(mounted.container, 'Save changes')!
      await act(async () => save.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      expect(updateQuote).toHaveBeenCalledTimes(1)
      const payload = vi.mocked(updateQuote).mock.calls[0]?.[0] as {
        items: Record<string, unknown>[]; options: { items: Record<string, unknown>[] }[]
      }
      const savedItems = scope === 'main' ? payload.items : payload.options[0].items
      expect(savedItems).toHaveLength(1)
      expect(savedItems[0]).toMatchObject({
        productId: '00000000-0000-4000-8000-000000000302', productNameSnapshot: 'Dulux Ceiling White 1L',
        marketPriceSnapshot: 45.9, actualPriceSnapshot: 45.9,
        quantity: 2, workingDays: 1, labourPerDay: 2,
        areaId: '00000000-0000-4000-8000-000000000301', memo: 'Keep two coats',
      })
      expect(savedItems[0].sourceItemId).not.toBe('saved-material')
    } finally {
      await mounted.cleanup()
    }
  })
  it('offers three category buttons, permanent Review and direct footer save actions', () => {
    const html = renderToStaticMarkup(createElement(QuoteForm, { settings: DEFAULT_PRICING_SETTINGS, areas: [], productServices: [] }))
    for (const section of ['details', 'work', 'public', 'review']) {
      expect(html.match(new RegExp(`data-workspace-section="${section}"`, 'g'))).toHaveLength(1)
    }
    expect(html).toContain('Work &amp; materials')
    expect(html).toContain('data-workspace-section="details" data-active="true"')
    expect(html).toContain('Review totals')
    const navigation = html.match(/<nav[^>]*aria-label="Quote workspace"[\s\S]*?<\/nav>/)?.[0] ?? ''
    expect(navigation.match(/<button/g)).toHaveLength(3)
    expect(navigation).not.toContain('<select')
    expect(navigation).not.toContain('>Review<')
    expect(navigation).toContain('aria-controls="quote-workspace-work"')
    expect(html).toContain('data-workspace-section="review" data-active="true"')
    expect(html).not.toContain('pbc-totalbar-more')
    expect(html).toContain('>Save &amp; Sync</button>')
  })

  it('keeps entered values and the persisted domain draft unchanged across workspace navigation', async () => {
    const mounted = await mountQuoteForm()
    try {
      const customerInput = findWorkspace(mounted.container, 'details')?.querySelectorAll('input')[0]
      expect(customerInput).toBeDefined()
      if (!customerInput) return
      customerInput.value = 'Draft customer'
      await act(async () => customerInput.dispatchEvent(new Event('input', { bubbles: true })))
      await act(async () => new Promise((resolve) => setTimeout(resolve, 340)))

      const draftKey = getQuoteDraftStorageKey('user-a')
      const draftBeforeNavigation = mounted.storage.getItem(draftKey)
      expect(draftBeforeNavigation).not.toBeNull()
      const pricingShortcut = findButton(mounted.container, 'Products & pricing')
      expect(pricingShortcut).toBeDefined()
      if (!pricingShortcut) return
      await act(async () => pricingShortcut.dispatchEvent(new Event('click', { bubbles: true })))
      await settle()
      expect(findWorkspace(mounted.container, 'public')?.getAttribute('data-active')).toBe('true')
      expect(mounted.document.activeElement).toBe(findWorkspace(mounted.container, 'public'))
      expect(customerInput.value).toBe('Draft customer')
      expect(mounted.storage.getItem(draftKey)).toBe(draftBeforeNavigation)
      for (const [section, label] of [['work', 'Work & materials'], ['details', 'Details'], ['public', 'Public quote']]) {
        const category = findButton(mounted.container, label)
        expect(category).toBeDefined()
        if (!category) return
        await act(async () => category.dispatchEvent(new Event('click', { bubbles: true })))
        await settle()
        expect(findWorkspace(mounted.container, section)?.getAttribute('data-active')).toBe('true')
        expect(category.getAttribute('aria-pressed')).toBe('true')
        expect(findWorkspace(mounted.container, 'review')?.getAttribute('data-active')).toBe('true')
        expect(customerInput.value).toBe('Draft customer')
        expect(mounted.storage.getItem(draftKey)).toBe(draftBeforeNavigation)
      }
      const review = findElement(mounted.container, 'button', (button) => button.getAttribute('aria-label') === 'Review totals')
      expect(review).toBeDefined()
      if (!review) return
      await act(async () => review.dispatchEvent(new Event('click', { bubbles: true })))
      await settle()
      expect(findWorkspace(mounted.container, 'public')?.getAttribute('data-active')).toBe('true')
      expect(mounted.document.activeElement).toBe(findWorkspace(mounted.container, 'review'))
      expect(mounted.storage.getItem(draftKey)).toBe(draftBeforeNavigation)
    } finally {
      await mounted.cleanup()
    }
  })

  it('reveals and focuses an invalid hidden Roof material before save', async () => {
    vi.mocked(updateQuote).mockReset()
    const quote = createQuoteRecord({ items: [{
      id: 'roof-material', quoteId: 'quote-workspace-1', productId: null,
      productNameSnapshot: 'Roof coating', marketPriceSnapshot: '100', actualPriceSnapshot: '80',
      quantity: '0', workingDays: '1', labourPerDay: '1', areaId: 'roof-area',
      areaNameSnapshot: 'Roof', areaScopeSnapshot: 'roof', isCustom: true, position: 0,
    }] })
    const mounted = await mountQuoteForm({ initialQuote: quote, areas: [{ id: 'roof-area', scope: 'roof', name: 'Roof', active: true, position: 0 }] })
    try {
      const save = findButton(mounted.container, 'Save changes')
      expect(save).toBeDefined()
      if (!save) return
      await act(async () => save.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await settle()

      expect(vi.mocked(updateQuote)).not.toHaveBeenCalled()
      expect(findWorkspace(mounted.container, 'work')?.getAttribute('data-active')).toBe('true')
      const quantity = findElement(mounted.container, 'input', (input) => input.getAttribute('data-error-key') === 'work:main:roof-material:quantity')
      expect(quantity).toBeDefined()
      expect(mounted.document.activeElement).toBe(quantity)
      expect(findAncestorWithAttribute(quantity, 'data-editing')?.getAttribute('data-editing')).toBe('true')
      expect(findElement(mounted.container, 'button', (button) => button.textContent === 'Roof' && button.getAttribute('aria-pressed') === 'true')).toBeDefined()
    } finally {
      await mounted.cleanup()
    }
  })

  it('expands the hidden option scope and editor for an invalid option material', async () => {
    vi.mocked(updateQuote).mockReset()
    const quote = createQuoteRecord({ options: [{
      id: 'option-roof', quoteId: 'quote-workspace-1', title: 'Roof option',
      workingDays: '1', labourPerDay: '1', materialMarket: '100', materialActual: '80',
      formula1Total: '0', formula2Total: '0', formula3Total: '0', formula4Total: '0', formula5Total: '0',
      selectedMin: 4, selectedMax: 1, subtotal: '0', finalTotal: '0', position: 0,
      items: [{
        id: 'option-roof-material', optionId: 'option-roof', productId: null,
        productNameSnapshot: 'Option coating', marketPriceSnapshot: '100', actualPriceSnapshot: '80',
        quantity: '0', workingDays: '1', labourPerDay: '1', areaId: 'roof-area',
        areaNameSnapshot: 'Roof', areaScopeSnapshot: 'roof', isCustom: true, position: 0,
      }],
    }] })
    const mounted = await mountQuoteForm({ initialQuote: quote, areas: [{ id: 'roof-area', scope: 'roof', name: 'Roof', active: true, position: 0 }] })
    try {
      const save = findButton(mounted.container, 'Save changes')
      expect(save).toBeDefined()
      if (!save) return
      await act(async () => save.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await settle()

      expect(vi.mocked(updateQuote)).not.toHaveBeenCalled()
      expect(findWorkspace(mounted.container, 'work')?.getAttribute('data-active')).toBe('true')
      expect(findButton(mounted.container, 'Collapse')).toBeDefined()
      const quantity = findElement(mounted.container, 'input', (input) => input.getAttribute('data-error-key') === 'work:option-roof:option-roof-material:quantity')
      expect(quantity).toBeDefined()
      expect(mounted.document.activeElement).toBe(quantity)
      expect(findAncestorWithAttribute(quantity, 'data-editing')?.getAttribute('data-editing')).toBe('true')
    } finally {
      await mounted.cleanup()
    }
  })

  it('allows local save but guards sync when no saved Jobber id exists', async () => {
    const createQuoteMock = vi.mocked(createQuote)
    createQuoteMock.mockReset()
    let resolveSave: ((value: { ok: false; error: string }) => void) | undefined
    createQuoteMock.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve }))
    const mounted = await mountQuoteForm()
    try {
      const localSave = findButton(mounted.container, 'Save')
      const syncSave = findButton(mounted.container, 'Save & Sync')
      expect(localSave?.disabled).toBe(false)
      expect(syncSave?.disabled).toBe(true)
      if (!localSave) return
      await act(async () => {
        localSave.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
        await Promise.resolve()
      })
      expect(createQuoteMock).toHaveBeenCalledTimes(1)
      expect(createQuoteMock).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: false }))
      expect(localSave.disabled).toBe(true)
      expect(syncSave?.disabled).toBe(true)
      await act(async () => {
        resolveSave?.({ ok: false, error: 'Save held for retry.' })
        await Promise.resolve()
      })
      await settle()
    } finally {
      await mounted.cleanup()
    }
  })

  it('keeps local quote editing and Save available while preview blocks Jobber actions', async () => {
    const updateQuoteMock = vi.mocked(updateQuote)
    updateQuoteMock.mockReset()
    updateQuoteMock.mockResolvedValueOnce({ ok: false, error: 'Save held for inspection.' })
    const notice = 'Jobber is disabled in this preview environment.'
    const mounted = await mountQuoteForm({
      initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-quote-1' }),
      jobberEnabled: false,
      jobberNotice: notice,
    })

    try {
      const localSave = findButton(mounted.container, 'Save')
      const syncSave = findButton(mounted.container, 'Save & Sync')
      const refresh = findButton(mounted.container, 'Refresh from Jobber')
      const addOption = findButton(mounted.container, 'Add Option')
      const addLineItem = findButton(mounted.container, 'Add Line Item')

      expect(mounted.container.textContent).toContain(notice)
      expect(localSave?.disabled).toBe(false)
      expect(syncSave?.disabled).toBe(true)
      expect(refresh?.disabled).toBe(true)
      expect(addOption?.disabled).toBe(false)
      expect(addLineItem?.disabled).toBe(false)

      await act(async () => {
        syncSave?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      expect(updateQuoteMock).not.toHaveBeenCalled()

      await act(async () => {
        localSave?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      expect(updateQuoteMock).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: false }))
    } finally {
      await mounted.cleanup()
    }
  })

  it('guards both save actions while an explicit Jobber sync is pending', async () => {
    const updateQuoteMock = vi.mocked(updateQuote)
    updateQuoteMock.mockReset()
    let resolveSave: ((value: { ok: false; error: string }) => void) | undefined
    updateQuoteMock.mockImplementationOnce(() => new Promise((resolve) => { resolveSave = resolve }))
    const mounted = await mountQuoteForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-quote-1' }) })
    try {
      const localSave = findButton(mounted.container, 'Save')
      const syncSave = findButton(mounted.container, 'Save & Sync')
      expect(localSave?.disabled).toBe(false)
      expect(syncSave?.disabled).toBe(false)
      if (!syncSave) return
      await act(async () => {
        syncSave.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
        await Promise.resolve()
      })
      expect(updateQuoteMock).not.toHaveBeenCalled()
      await confirmJobberSync(mounted.container)
      expect(updateQuoteMock).toHaveBeenCalledTimes(1)
      expect(updateQuoteMock).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: true }))
      expect(localSave?.disabled).toBe(true)
      expect(syncSave.disabled).toBe(true)
      await act(async () => {
        resolveSave?.({ ok: false, error: 'Sync held for retry.' })
        await Promise.resolve()
      })
      await settle()
    } finally {
      await mounted.cleanup()
    }
  })

  it('preserves entered values and moves to Review when save fails', async () => {
    routerPushMock.mockReset()
    vi.mocked(createQuote).mockReset()
    vi.mocked(createQuote).mockResolvedValueOnce({ ok: false, error: 'Version conflict. Reload and try again.' })
    const mounted = await mountQuoteForm()
    try {
      const customerInput = findWorkspace(mounted.container, 'details')?.querySelectorAll('input')[0]
      expect(customerInput).toBeDefined()
      if (!customerInput) return
      customerInput.value = 'Keep this customer'
      await act(async () => customerInput.dispatchEvent(new Event('input', { bubbles: true })))
      const save = findButton(mounted.container, 'Save quote')
      expect(save).toBeDefined()
      if (!save) return
      await act(async () => {
        save.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
        await Promise.resolve()
      })
      await settle()

      expect(customerInput.value).toBe('Keep this customer')
      expect(findWorkspace(mounted.container, 'review')?.getAttribute('data-active')).toBe('true')
      expect(findWorkspace(mounted.container, 'details')?.getAttribute('data-active')).toBe('true')
      expect(mounted.document.activeElement?.getAttribute('data-error-key')).toBe('review:form:summary')
      expect(mounted.container.textContent).toContain('Version conflict. Reload and try again.')
      expect(routerPushMock).not.toHaveBeenCalled()
    } finally {
      await mounted.cleanup()
    }
  })

  it('does not mark the quote dirty when only option expansion changes', async () => {
    routerPushMock.mockReset()
    const quote = createQuoteRecord({ options: [{
      id: 'option-1', quoteId: 'quote-workspace-1', title: 'Optional fence',
      workingDays: '0', labourPerDay: '0', materialMarket: '0', materialActual: '0',
      formula1Total: '0', formula2Total: '0', formula3Total: '0', formula4Total: '0', formula5Total: '0',
      selectedMin: 4, selectedMax: 1, subtotal: '0', finalTotal: '0', position: 0, items: [],
    }] })
    const mounted = await mountQuoteForm({ initialQuote: quote })
    try {
      const expand = findButton(mounted.container, 'Expand')
      expect(expand).toBeDefined()
      if (!expand) return
      await act(async () => expand.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      expect(findButton(mounted.container, 'Collapse')).toBeDefined()

      const beforeUnload = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(beforeUnload)
      expect(beforeUnload.defaultPrevented).toBe(false)
      expect(mounted.storage.getItem(getQuoteDraftStorageKey('user-a', quote.id))).toBeNull()

      const cancel = findButton(mounted.container, 'Cancel')
      expect(cancel).toBeDefined()
      if (!cancel) return
      await act(async () => cancel.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      expect(routerPushMock).toHaveBeenCalledWith(`/quotes/${quote.id}`)
      expect(findElement(mounted.container, 'div', (element) => element.getAttribute('role') === 'dialog')).toBeUndefined()
    } finally {
      await mounted.cleanup()
    }
  })

  it('keeps multiple option editors open independently on desktop', async () => {
    const quote = createQuoteRecord({ options: [
      createOptionRecord('option-1', 'Optional fence', 0),
      createOptionRecord('option-2', 'Optional gate', 1),
    ] })
    const mounted = await mountQuoteForm({ initialQuote: quote, viewportWidth: 1280 })
    try {
      const firstCard = findOptionCard(mounted.container, 'Optional fence')
      const secondCard = findOptionCard(mounted.container, 'Optional gate')
      const firstExpand = firstCard ? findButton(firstCard, 'Expand') : undefined
      const secondExpand = secondCard ? findButton(secondCard, 'Expand') : undefined
      expect(firstExpand).toBeDefined()
      expect(secondExpand).toBeDefined()
      if (!firstExpand || !secondExpand) return

      await act(async () => firstExpand.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await act(async () => secondExpand.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))

      expect(findOptionCard(mounted.container, 'Optional fence')?.getAttribute('data-expanded')).toBe('true')
      expect(findOptionCard(mounted.container, 'Optional gate')?.getAttribute('data-expanded')).toBe('true')
    } finally {
      await mounted.cleanup()
    }
  })

  it('keeps only the most recently opened option editor open on mobile', async () => {
    const quote = createQuoteRecord({ options: [
      createOptionRecord('option-1', 'Optional fence', 0),
      createOptionRecord('option-2', 'Optional gate', 1),
    ] })
    const mounted = await mountQuoteForm({ initialQuote: quote, viewportWidth: 390 })
    try {
      const firstCard = findOptionCard(mounted.container, 'Optional fence')
      const secondCard = findOptionCard(mounted.container, 'Optional gate')
      const firstExpand = firstCard ? findButton(firstCard, 'Expand') : undefined
      const secondExpand = secondCard ? findButton(secondCard, 'Expand') : undefined
      expect(firstExpand).toBeDefined()
      expect(secondExpand).toBeDefined()
      if (!firstExpand || !secondExpand) return

      await act(async () => firstExpand.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await act(async () => secondExpand.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))

      expect(findOptionCard(mounted.container, 'Optional fence')?.getAttribute('data-expanded')).toBe('false')
      expect(findOptionCard(mounted.container, 'Optional gate')?.getAttribute('data-expanded')).toBe('true')
    } finally {
      await mounted.cleanup()
    }
  })

  it('opens each newly added option while keeping only the newest one open on mobile', async () => {
    const mounted = await mountQuoteForm({ viewportWidth: 390 })
    try {
      const addOption = findButton(mounted.container, 'Add Option')
      expect(addOption).toBeDefined()
      if (!addOption) return

      await act(async () => addOption.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await settle()
      expect(findOptionCard(mounted.container, 'Option 1')?.getAttribute('data-expanded')).toBe('true')

      await act(async () => addOption.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })))
      await settle()
      expect(findOptionCard(mounted.container, 'Option 1')?.getAttribute('data-expanded')).toBe('false')
      expect(findOptionCard(mounted.container, 'Option 2')?.getAttribute('data-expanded')).toBe('true')
    } finally {
      await mounted.cleanup()
    }
  })
})

describe('Jobber sync preflight and confirmation', () => {
  const jobSnapshot: NonNullable<QuoteRecord['jobberSnapshot']> = {
    jobberQuoteId: 'job-123', sourceType: 'job', quoteNumber: '123', createdAt: '2026-11-12T00:00:00Z',
    customerName: 'Job customer', customerAddress: '12 Paint St', workType: 'Interior', areaSqft: null,
    customerType: 'Residential', sourceUrl: 'https://secure.getjobber.com/jobs/123', productsAndServices: [],
    jobExpenses: [], jobExpensesError: null,
    financialSummary: { quoteTotal: 0, expensesTotal: 0, profit: 0, profitMarginPercent: null },
  }
  const savedLine: QuoteRecord['jobberQuoteLines'][number] = {
    id: 'saved-line', quoteId: 'quote-workspace-1', kind: 'line_item', name: 'Saved name', description: '',
    quantity: '1', unitPrice: '10', totalPrice: '10', taxable: true, clientVisible: true, position: 0,
    jobberLineItemId: 'saved-remote', linkedProductOrServiceId: null, createdAt: '2026-11-12', updatedAt: '2026-11-12',
  }

  it.each(['Save & Sync to Jobber', 'Save & Sync'])('preflight prevents %s from opening the dialog', async label => {
    vi.mocked(updateQuote).mockReset()
    const mounted = await mountQuoteForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'quote-123', jobberQuoteLines: [{ ...savedLine, quantity: '1,5' }] }) })
    try {
      await act(async () => findButton(mounted.container, label)!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(mounted.container.textContent).toContain('Check the highlighted quote fields before saving.')
      expect(mounted.container.textContent).not.toContain('Send these changes to Jobber?')
      expect(updateQuote).not.toHaveBeenCalled()
    } finally { await mounted.cleanup() }
  })

  it.each(['Save & Sync to Jobber', 'Save & Sync'])('%s can cancel without saving and restores its own trigger', async label => {
    vi.mocked(updateQuote).mockReset()
    const mounted = await mountQuoteForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'quote-123' }) })
    try {
      const trigger = findButton(mounted.container, label)!
      await act(async () => trigger.dispatchEvent(new Event('click', { bubbles: true })))
      const dialog = findElement(mounted.container, 'div', element => element.getAttribute('role') === 'dialog')!
      await act(async () => findButton(dialog, 'Cancel')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(updateQuote).not.toHaveBeenCalled()
      expect(mounted.container.textContent).not.toContain('Send these changes to Jobber?')
      expect(mounted.document.activeElement).toBe(trigger)
    } finally { await mounted.cleanup() }
  })

  it('uses snapshot names and initially saved names for hidden rows, with the calculated totals', async () => {
    const mounted = await mountQuoteForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'quote-123',
      jobberSnapshot: { ...jobSnapshot, sourceType: 'quote', productsAndServices: [{ id: 'snapshot-remote', name: 'Snapshot name', category: 'SERVICE', description: '', quantity: 1, unitPrice: 10, totalPrice: 10, linkedName: null }] },
      jobberQuoteLines: [
        { ...savedLine, clientVisible: false },
        { ...savedLine, id: 'snapshot-line', jobberLineItemId: 'snapshot-remote', name: 'Edited name', clientVisible: false },
        { ...savedLine, id: 'visible-line', jobberLineItemId: 'visible-remote' },
      ],
    }) })
    try {
      await act(async () => findButton(mounted.container, 'Save & Sync')!.dispatchEvent(new Event('click', { bubbles: true })))
      const dialog = findElement(mounted.container, 'div', element => element.getAttribute('role') === 'dialog')!
      for (const text of ['Delete 2 line(s) from Jobber', 'Saved name', 'Snapshot name', 'Update 1 existing line(s)', '$0.00', '$10.00', '-$10.00']) expect(dialog.textContent).toContain(text)
      expect(dialog.textContent).not.toContain('Edited name')
    } finally { await mounted.cleanup() }
  })

  it.each(['saved', 'fetched'] as const)('disables both Sync actions for a %s Job while local Save remains available', async source => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: jobSnapshot }) })
    vi.mocked(createQuote).mockReset().mockResolvedValue({ ok: false, error: 'Held for inspection' })
    vi.mocked(updateQuote).mockReset().mockResolvedValue({ ok: false, error: 'Held for inspection' })
    vi.mocked(findSavedQuoteForJobberQuote).mockReset().mockResolvedValue({ ok: true, data: null })
    const mounted = await mountQuoteForm({ initialQuote: source === 'saved' ? createQuoteRecord({ jobberQuoteId: 'job-123', jobberSnapshot: jobSnapshot }) : undefined })
    try {
      if (source === 'fetched') {
        const lookup = findElement(mounted.container, 'input', input => input.getAttribute('data-error-key') === 'details:form:jobberQuoteId')!
        await act(async () => { lookup.value = '123'; lookup.dispatchEvent(new Event('input', { bubbles: true })) })
        await act(async () => findButton(mounted.container, 'Fetch')!.dispatchEvent(new Event('click', { bubbles: true })))
      }
      const notice = 'Loaded from a Jobber Job. Jobber sync is available only for quotes loaded as a Quote.'
      for (const label of ['Save & Sync to Jobber', 'Save & Sync']) {
        const button = findButton(mounted.container, label)!
        expect(button.disabled).toBe(true)
        expect(button.getAttribute('title')).toBe(notice)
      }
      expect(findWorkspace(mounted.container, 'details')?.textContent).toContain(notice)
      expect(findButton(mounted.container, 'Save')?.disabled).toBe(false)
      await act(async () => findButton(mounted.container, 'Save')!.dispatchEvent(new Event('click', { bubbles: true })))
      expect(source === 'saved' ? updateQuote : createQuote).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: false }))
      expect(mounted.container.textContent).not.toContain('Send these changes to Jobber?')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })
})

describe('new quote replacement confirmation', () => {
  const fetchedQuote = {
    jobberQuoteId: 'jobber-123', sourceType: 'quote', quoteNumber: '123', createdAt: '2026-11-12T00:00:00Z',
    customerName: 'Fetched customer', customerAddress: '12 Paint St', workType: 'Interior', areaSqft: null,
    customerType: 'Residential', sourceUrl: 'https://secure.getjobber.com/quotes/123', productsAndServices: [],
    jobExpenses: [], jobExpensesError: null,
    financialSummary: { quoteTotal: 0, expensesTotal: 0, profit: 0, profitMarginPercent: null },
  }
  const refusal = { ok: false as const, code: 'EXISTING_QUOTE' as const, existingQuoteId: 'saved-123', error: 'Confirmation required' }

  function dialogButton(container: TestElement, label: string) {
    const dialog = findElement(container, 'div', element => element.getAttribute('role') === 'dialog')
    return dialog ? findButton(dialog, label) : undefined
  }

  function mountReplacementForm(options: Parameters<typeof mountQuoteForm>[0] = {}) {
    return mountQuoteForm({ aiAvailability: { enabled: false, reason: 'not_allowed', message: 'AI quoting is not enabled for your account.' }, ...options })
  }

  async function click(container: TestElement, label: string) {
    const button = dialogButton(container, label) ?? findButton(container, label)!
    await act(async () => button.dispatchEvent(new Event('click', { bubbles: true })))
  }

  async function fetchQuote(container: TestElement) {
    const lookup = findElement(container, 'input', input => input.getAttribute('data-error-key') === 'details:form:jobberQuoteId')!
    await act(async () => { lookup.value = '123'; lookup.dispatchEvent(new Event('input', { bubbles: true })) })
    await click(container, 'Fetch')
  }

  it.each([{ loadWarnings: undefined }, { loadWarnings: [] }, { loadWarnings: ['Only the first 100 line items were loaded from Jobber.', 'Only the first 5 jobs were loaded from Jobber.'] }])('accepts optional fetch warnings and renders status alerts: $loadWarnings', async ({ loadWarnings }) => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: { ...fetchedQuote, loadWarnings } }) })
    const mounted = await mountReplacementForm()
    try {
      await fetchQuote(mounted.container)
      expect(mounted.container.textContent).not.toContain('Jobber returned an unexpected response.')
      expect(findWorkspace(mounted.container, 'details')?.querySelectorAll('input')[0].value).toBe('Fetched customer')
      for (const warning of loadWarnings ?? []) {
        const alert = findElement(mounted.container, 'p', element => element.textContent === warning)
        expect(alert?.getAttribute('role')).toBe('status')
        expect(alert?.getAttribute('class')).toContain('pbc-alert pbc-alert--warning')
      }
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each([{ loadWarnings: null }, { loadWarnings: 'warning' }, { loadWarnings: [123] }])('rejects malformed loadWarnings in a Jobber response: $loadWarnings', async ({ loadWarnings }) => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: { ...fetchedQuote, loadWarnings } }) })
    const mounted = await mountReplacementForm()
    try {
      await fetchQuote(mounted.container)
      expect(mounted.container.textContent).toContain('Jobber returned an unexpected response.')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  async function key(container: TestElement, key: string, shiftKey = false) {
    const dialog = findElement(container, 'div', element => element.getAttribute('role') === 'dialog')!
    const event = new Event('keydown', { bubbles: true, cancelable: true })
    Object.assign(event, { key, shiftKey })
    await act(async () => dialog.dispatchEvent(event))
  }

  it.each([
    { existing: false, syncRequested: true, syncStarted: false },
    { existing: false, syncRequested: true, syncStarted: true },
    { existing: false, syncRequested: true, syncStarted: undefined },
    { existing: false, syncRequested: false, syncStarted: false },
    { existing: true, syncRequested: true, syncStarted: false },
    { existing: true, syncRequested: true, syncStarted: true },
    { existing: true, syncRequested: true, syncStarted: undefined },
    { existing: true, syncRequested: false, syncStarted: false },
  ])('navigates after save: existing=$existing requested=$syncRequested started=$syncStarted', async ({ existing, syncRequested, syncStarted }) => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: fetchedQuote }) })
    vi.mocked(findSavedQuoteForJobberQuote).mockReset().mockResolvedValue({ ok: true, data: null })
    const initialQuote = existing ? createQuoteRecord({ jobberQuoteId: 'jobber-123' }) : undefined
    const id = initialQuote?.id ?? 'saved-result'
    const save = vi.mocked(existing ? updateQuote : createQuote)
    save.mockReset().mockResolvedValue({ ok: true, data: { id, ...(syncStarted !== undefined ? { syncStarted } : {}) } })
    routerPushMock.mockClear()
    const mounted = await mountReplacementForm({ initialQuote })
    try {
      if (!existing) await fetchQuote(mounted.container)
      await click(mounted.container, syncRequested ? 'Save & Sync' : 'Save')
      if (syncRequested) await confirmJobberSync(mounted.container)
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ syncJobber: syncRequested }))
      expect(routerPushMock).toHaveBeenCalledWith(`/quotes/${id}${syncRequested && syncStarted === false ? '?sync=not-started' : ''}`)
    } finally {
      await mounted.cleanup()
      globalThis.fetch = originalFetch
    }
  })

  it.each(['Save quote', 'Save & Sync to Jobber', 'Save', 'Save & Sync'])('confirms and repeats %s with the same payload and exact replacement ID', async label => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: fetchedQuote }) })
    vi.mocked(findSavedQuoteForJobberQuote).mockReset().mockResolvedValue({ ok: true, data: null })
    vi.mocked(createQuote).mockReset().mockResolvedValueOnce(refusal).mockResolvedValueOnce({ ok: true, data: { id: 'saved-123' } })
    routerPushMock.mockClear()
    const mounted = await mountReplacementForm({ viewportWidth: label.includes('quote') || label.includes('Jobber') ? 1280 : 375 })
    try {
      await fetchQuote(mounted.container)
      const trigger = findButton(mounted.container, label)!
      mounted.document.activeElement = trigger
      await click(mounted.container, label)
      if (label.includes('Sync')) {
        expect(createQuote).not.toHaveBeenCalled()
        await confirmJobberSync(mounted.container)
      } else {
        expect(mounted.container.textContent).not.toContain('Send these changes to Jobber?')
      }
      expect(createQuote).toHaveBeenCalledTimes(1)
      const dialog = findElement(mounted.container, 'div', element => element.getAttribute('role') === 'dialog')!
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.textContent).toContain('Replace the saved quote?')
      expect(dialog.textContent).toContain('A saved quote already exists for this Jobber quote. Replacing it overwrites its materials, options, public lines and memos with what is on this screen. This cannot be undone.')
      expect(mounted.document.activeElement).toBe(dialogButton(mounted.container, 'Cancel'))
      await key(mounted.container, 'Tab')
      expect(mounted.document.activeElement).toBe(findButton(mounted.container, 'Open saved quote'))
      await key(mounted.container, 'Tab')
      expect(mounted.document.activeElement).toBe(findButton(mounted.container, 'Replace saved quote'))
      await key(mounted.container, 'Tab')
      expect(mounted.document.activeElement).toBe(dialogButton(mounted.container, 'Cancel'))
      await key(mounted.container, 'Tab', true)
      expect(mounted.document.activeElement).toBe(findButton(mounted.container, 'Replace saved quote'))
      await click(mounted.container, 'Replace saved quote')
      expect(createQuote).toHaveBeenCalledTimes(2)
      expect(vi.mocked(createQuote).mock.calls[1][0]).toEqual({ ...vi.mocked(createQuote).mock.calls[0][0] as object, replaceExistingQuoteId: 'saved-123' })
      expect(createQuote).toHaveBeenLastCalledWith(expect.objectContaining({ syncJobber: label.includes('Sync') }))
      expect(routerPushMock).toHaveBeenCalledWith('/quotes/saved-123')
      expect(mounted.container.textContent).not.toContain('Replace the saved quote?')
      expect(mounted.container.textContent).not.toContain('Send these changes to Jobber?')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it.each(['Cancel', 'Escape'])('dismisses with %s without writing again and restores trigger focus', async method => {
    vi.mocked(createQuote).mockReset().mockResolvedValue(refusal)
    const mounted = await mountReplacementForm()
    try {
      const trigger = findButton(mounted.container, 'Save quote')!
      mounted.document.activeElement = trigger
      await click(mounted.container, 'Save quote')
      if (method === 'Escape') await key(mounted.container, 'Escape')
      else await click(mounted.container, 'Cancel')
      expect(createQuote).toHaveBeenCalledTimes(1)
      expect(mounted.container.textContent).not.toContain('Replace the saved quote?')
      expect(mounted.document.activeElement).toBe(trigger)
    } finally { await mounted.cleanup() }
  })

  it('opens the saved quote from the dialog through the unsaved-changes guard', async () => {
    vi.mocked(createQuote).mockReset().mockResolvedValue(refusal)
    routerPushMock.mockClear()
    const mounted = await mountReplacementForm()
    try {
      const customer = findElement(mounted.container, 'input', input => input.getAttribute('data-error-key') === 'details:form:customerName')!
      await act(async () => { customer.value = 'Unsaved changes'; customer.dispatchEvent(new Event('input', { bubbles: true })) })
      await click(mounted.container, 'Save quote')
      await click(mounted.container, 'Open saved quote')
      expect(mounted.container.textContent).toContain('Save draft before leaving?')
      expect(routerPushMock).not.toHaveBeenCalled()
      await click(mounted.container, 'Leave without draft')
      expect(routerPushMock).toHaveBeenCalledWith('/quotes/saved-123')
      expect(createQuote).toHaveBeenCalledTimes(1)
    } finally { await mounted.cleanup() }
  })

  it.each([false, true])('shows a saved quote warning after Fetch with inTrash=%s and guards navigation', async inTrash => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: fetchedQuote }) })
    vi.mocked(findSavedQuoteForJobberQuote).mockReset().mockResolvedValue({ ok: true, data: { id: 'saved-123', inTrash } })
    routerPushMock.mockClear()
    const mounted = await mountReplacementForm()
    try {
      await fetchQuote(mounted.container)
      expect(findSavedQuoteForJobberQuote).toHaveBeenCalledWith({ jobberQuoteId: 'jobber-123', quoteNumber: '123' })
      const details = findWorkspace(mounted.container, 'details')!
      expect(details.textContent).toContain(inTrash
        ? 'A quote for this Jobber quote is in Trash. Restore it before saving.'
        : 'A saved quote already exists for Jobber quote 123. Saving here would replace its materials, options and memos.')
      const banner = findButton(details, inTrash ? 'Open Trash' : 'Open saved quote')?.parentElement?.parentElement
      expect(banner?.getAttribute('class')).toBe('pbc-alert pbc-alert--warning pbc-alert--stack')
      expect(banner?.getAttribute('role')).toBe('alert')
      await click(mounted.container, inTrash ? 'Open Trash' : 'Open saved quote')
      expect(routerPushMock).not.toHaveBeenCalled()
      expect(mounted.container.textContent).toContain('Save draft before leaving?')
      await click(mounted.container, 'Leave without draft')
      expect(routerPushMock).toHaveBeenCalledWith(inTrash ? '/quotes/trash' : '/quotes/saved-123')
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('clears a previous warning on another Fetch and ignores advisory lookup failures', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValueOnce({ json: async () => ({ ok: true, data: fetchedQuote }) })
      .mockResolvedValueOnce({ json: async () => ({ ok: true, data: { ...fetchedQuote, jobberQuoteId: 'jobber-456', quoteNumber: '456' } }) })
    vi.mocked(findSavedQuoteForJobberQuote).mockReset().mockResolvedValueOnce({ ok: true, data: { id: 'saved-123', inTrash: false } }).mockRejectedValueOnce(new Error('unavailable'))
    const mounted = await mountReplacementForm()
    try {
      await fetchQuote(mounted.container)
      expect(mounted.container.textContent).toContain('A saved quote already exists for Jobber quote 123.')
      await fetchQuote(mounted.container)
      expect(mounted.container.textContent).not.toContain('A saved quote already exists for Jobber quote')
      expect(mounted.container.textContent).not.toContain('Unable to fetch Jobber quote.')
      expect(findButton(mounted.container, 'Save quote')?.disabled).toBe(false)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })

  it('does not run the advisory lookup or replacement flow in Edit mode', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ ok: true, data: fetchedQuote }) })
    vi.mocked(findSavedQuoteForJobberQuote).mockClear()
    vi.mocked(updateQuote).mockReset().mockResolvedValueOnce(refusal)
    const mounted = await mountReplacementForm({ initialQuote: createQuoteRecord({ jobberQuoteId: 'jobber-123' }) })
    try {
      await click(mounted.container, 'Refresh from Jobber')
      expect(findSavedQuoteForJobberQuote).not.toHaveBeenCalled()
      await click(mounted.container, 'Save changes')
      expect(mounted.container.textContent).not.toContain('Replace the saved quote?')
      expect(mounted.container.textContent).toContain(refusal.error)
    } finally { await mounted.cleanup(); globalThis.fetch = originalFetch }
  })
})
