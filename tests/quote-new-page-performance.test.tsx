import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  connection: vi.fn(async () => undefined),
  getPricingSettings: vi.fn(),
  listAreas: vi.fn(),
  listProductServices: vi.fn(),
  listQuoteLineTemplates: vi.fn(),
  quoteForm: vi.fn(() => null),
}))

vi.mock('next/server', () => ({ connection: mocks.connection }))
vi.mock('@/lib/actions/settings', () => ({ getPricingSettings: mocks.getPricingSettings }))
vi.mock('@/lib/actions/areas', () => ({ listAreas: mocks.listAreas }))
vi.mock('@/lib/actions/product-services', () => ({ listProductServices: mocks.listProductServices }))
vi.mock('@/lib/actions/quote-line-templates', () => ({ listQuoteLineTemplates: mocks.listQuoteLineTemplates }))
vi.mock('@/components/quote-form/quote-form', () => ({ QuoteForm: mocks.quoteForm }))

import QuoteNewPage from '@/app/(app)/quotes/new/page'

describe('new quote initial load', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getPricingSettings.mockResolvedValue({ ok: false, error: 'fallback' })
    mocks.listAreas.mockResolvedValue({ ok: true, data: [] })
    mocks.listProductServices.mockResolvedValue({ ok: true, data: [] })
    mocks.listQuoteLineTemplates.mockResolvedValue({ ok: true, data: [] })
  })

  it('stops prerendering before starting request-dependent lookups', async () => {
    const prerenderSignal = new Error('Request required')
    mocks.connection.mockRejectedValueOnce(prerenderSignal)

    await expect(QuoteNewPage()).rejects.toBe(prerenderSignal)

    expect(mocks.getPricingSettings).not.toHaveBeenCalled()
    expect(mocks.listAreas).not.toHaveBeenCalled()
    expect(mocks.listQuoteLineTemplates).not.toHaveBeenCalled()
  })

  it('does not block the initial server render on the full Product and Service catalogue', async () => {
    await QuoteNewPage()

    expect(mocks.listProductServices).not.toHaveBeenCalled()
  })
})
