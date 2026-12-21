import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  applyQuoteLineTemplateToDrafts,
  applyProductServiceToLine,
  getJobberLineErrorKey,
  getProductServiceDragScrollStep,
  getProductServiceMatches,
  JobberProductServiceEditor,
  reorderJobberQuoteLines,
} from '@/components/quote-form/jobber-product-service-editor'
import type { JobberQuoteLineItemDraft } from '@/components/quote-form/types'
import type { ProductServiceRecord } from '@/lib/product-services/types'

describe('JobberProductServiceEditor', () => {
  const lines: JobberQuoteLineItemDraft[] = [
    {
      id: 'line-1',
      kind: 'line_item',
      name: 'Exterior repaint',
      description: 'Prepare, prime, and paint exterior walls',
      quantity: '2',
      unitPrice: '1500.00',
      taxable: true,
      clientVisible: true,
    },
    {
      id: 'text-1',
      kind: 'text',
      name: 'Access notes',
      description: 'Crew needs side gate access.',
      quantity: '1',
      unitPrice: '0',
      taxable: false,
      clientVisible: false,
    },
  ]

  it('renders priced line item editor without Description + Total or Build Option Set modes', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      onChange: () => undefined,
    }))

    expect(markup).toContain('Product / Service')
    expect(markup).not.toContain('Priced Line Items')
    expect(markup).not.toContain('Description + Total')
    expect(markup).not.toContain('Build Option Set')
  })

  it('renders editable priced line item fields and text rows without price fields', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      onChange: () => undefined,
    }))

    expect(markup).toContain('aria-label="Line item name"')
    expect(markup).toContain('value="Exterior repaint"')
    expect(markup).toContain('Prepare, prime, and paint exterior walls')
    expect(markup).toContain('Qty')
    expect(markup).toContain('Unit price')
    expect(markup).toContain('Taxable')
    expect(markup).toContain('Client visible')
    expect(markup).toContain('aria-label="Text title"')
    expect(markup).toContain('Access notes')
    expect(markup).toContain('Crew needs side gate access.')
    expect(markup).not.toContain('aria-label="Text unit price"')
  })

  it('marks one controlled mobile editor and summarizes the other public rows', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      editingLineId: 'line-1',
      onEditingLineChange: () => undefined,
      onChange: () => undefined,
    }))

    expect(markup.match(/data-mobile-editing="true"/g)).toHaveLength(1)
    expect(markup.match(/data-mobile-editing="false"/g)).toHaveLength(1)
    expect(markup).toContain('aria-label="Edit Access notes"')
    expect(markup).toContain('Done editing')
  })

  it('keeps controlled editing attached to the same line id after a functional reorder', () => {
    const reordered = reorderJobberQuoteLines(lines, 'line-1', 'text-1', 'after')
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: reordered,
      editingLineId: 'line-1',
      onEditingLineChange: () => undefined,
      onChange: () => undefined,
    }))

    const selectedRow = markup.match(/<div data-mobile-editing="true"[\s\S]*?<div data-mobile-editing="false"/)?.[0]
      ?? markup.match(/<div data-mobile-editing="true"[\s\S]*$/)?.[0]
    expect(selectedRow).toContain('Exterior repaint')
    expect(selectedRow).not.toContain('aria-label="Edit Access notes"')
  })

  it.each([undefined, 'line-1', 'text-1'])('adds stable error keys on desktop and the controlled mobile editor (%s)', editingLineId => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      editingLineId,
      onChange: () => undefined,
    }))

    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'name')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'description')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'quantity')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'unitPrice')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'taxable')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('line-1', 'clientVisible')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('text-1', 'name')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('text-1', 'description')}"`)
    expect(markup).toContain(`data-error-key="${getJobberLineErrorKey('text-1', 'clientVisible')}"`)
  })

  it('keeps the Product Service row list scrollable for long saved Jobber quotes', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      onChange: () => undefined,
    }))

    expect(markup).toContain('product-service-scroll-list')
    expect(markup).toContain('pbc-product-service-scroll')
    expect(markup).not.toContain('max-h-[30rem]')
    expect(markup).toContain('overflow-y-auto')
  })

  it('calculates Product Service drag auto-scroll only near the row list edges', () => {
    const container = { top: 100, bottom: 500, height: 400 }

    expect(getProductServiceDragScrollStep(container, 120)).toBeLessThan(0)
    expect(getProductServiceDragScrollStep(container, 480)).toBeGreaterThan(0)
    expect(getProductServiceDragScrollStep(container, 300)).toBe(0)
  })

  it('renders Add Line Item and Add Text controls', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: [],
      templates: [
        {
          id: 'template-1',
          name: 'Standard terms',
          active: true,
          createdAt: '2026-05-19T00:00:00.000Z',
          updatedAt: '2026-05-19T00:00:00.000Z',
          items: [
            {
              id: 'template-item-1',
              templateId: 'template-1',
              kind: 'text',
              name: 'Dulux Accredited Painting Company',
              description: 'Accreditation paragraph',
              quantity: null,
              unitPrice: null,
              taxable: false,
              clientVisible: true,
              linkedProductOrServiceId: null,
              position: 0,
              createdAt: '2026-05-19T00:00:00.000Z',
              updatedAt: '2026-05-19T00:00:00.000Z',
            },
          ],
        },
      ],
      onChange: () => undefined,
    }))

    expect(markup).toContain('Template')
    expect(markup).toContain('sr-only')
    expect(markup).toContain('pbc-publiclines__toolbar')
    expect(markup).toContain('pbc-publiclines__select')
    expect(markup).toContain('pbc-publiclines__button')
    expect(markup).toContain('Standard terms')
    expect(markup).toContain('Add Line Item')
    expect(markup).toContain('Add Text')
    expect(markup).toContain('These are the public Jobber-facing lines that will be updated from this quote.')
  })

  it('renders accessible drag handles for priced and text lines', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      onChange: () => undefined,
    }))

    expect(markup).toContain('draggable="true"')
    expect(markup).toContain('aria-label="Drag Exterior repaint"')
    expect(markup).toContain('aria-label="Drag Access notes"')
    expect(markup).toContain('title="Drag to reorder. Use arrow keys to move."')
    expect(markup).toContain('aria-keyshortcuts="ArrowUp ArrowDown"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).not.toContain('touch-none')
    expect(markup).toContain('cursor-grab')
  })

  it('renders compact delete buttons and one-step move controls for both line types', () => {
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: lines,
      onChange: () => undefined,
    }))

    expect(markup).toContain('aria-label="Drag Exterior repaint"')
    expect(markup).toContain('aria-label="Delete Exterior repaint"')
    expect(markup).toContain('aria-label="Delete Access notes"')
    expect(markup).toContain('pbc-iconbtn--compact')
    expect(markup).toContain('d="M4.5 5.5h11')
    expect(markup).not.toContain('>X</button>')
    expect(markup).toContain('aria-label="Move Exterior repaint up"')
    expect(markup).toContain('aria-label="Move Exterior repaint down"')
    expect(markup).toContain('aria-label="Move Access notes up"')
    expect(markup).toContain('aria-label="Move Access notes down"')
    expect(markup).not.toContain('>Delete</button>')
  })

  it('does not open product service matches until the line item name field is active', () => {
    const productServices: ProductServiceRecord[] = [
      {
        id: 'service-1',
        name: 'Ceiling',
        description: 'All interior ceilings',
        category: 'Service',
        unitPrice: '14.50',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
      {
        id: 'service-2',
        name: 'Walls',
        description: 'All interior ceilings',
        category: 'Service',
        unitPrice: '13.00',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
    ]
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: [{ ...lines[0], name: 'ceil' }],
      productServices,
      onChange: () => undefined,
    }))

    expect(markup).not.toContain('Product / Service dropdown')
    expect(markup).not.toContain('Walls')
    expect(markup).not.toContain('Search Product &amp; Service')
    expect(markup).not.toContain('aria-label="Search product or service catalog"')
  })

  it('does not open product service matches until the text title field is active', () => {
    const productServices: ProductServiceRecord[] = [
      {
        id: 'service-1',
        name: 'Dulux Accredited Painting Company',
        description: 'Accreditation paragraph',
        category: 'Service',
        unitPrice: '0.00',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: false,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: false,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
      {
        id: 'service-2',
        name: 'Touch up',
        description: 'Dulux Accredited Painting Company',
        category: 'Service',
        unitPrice: '0.00',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: false,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: false,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
    ]
    const markup = renderToStaticMarkup(createElement(JobberProductServiceEditor, {
      value: [{ ...lines[1], name: 'accredited' }],
      productServices,
      onChange: () => undefined,
    }))

    expect(markup).not.toContain('Product / Service dropdown')
    expect(markup).not.toContain('Touch up')
    expect(markup).not.toContain('Unit price')
  })

  it('filters product services by title tokens only', () => {
    const matches = getProductServiceMatches('ceil', [
      {
        id: 'service-1',
        name: 'Ceiling',
        description: 'All interior ceilings',
        category: 'Service',
        unitPrice: '14.50',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
      {
        id: 'service-2',
        name: 'Walls',
        description: 'All interior ceilings',
        category: 'Service',
        unitPrice: '13.00',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
    ])

    expect(matches.map((match) => match.name)).toEqual(['Ceiling'])
  })

  it('returns every matching catalog title for the scrollable dropdown', () => {
    const productServices: ProductServiceRecord[] = Array.from({ length: 8 }, (_, index) => ({
      id: `service-${index + 1}`,
      name: `Interior Wall Service ${index + 1}`,
      description: 'Wall preparation and painting',
      category: 'Service',
      unitPrice: '100.00',
      unitCost: '0.00',
      bookable: false,
      durationMinutes: null,
      quantityEnabled: true,
      minimumQuantity: null,
      maximumQuantity: null,
      taxable: true,
      active: true,
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
    }))

    const matches = getProductServiceMatches('wall', productServices)

    expect(matches.map((match) => match.name)).toEqual(productServices.map((item) => item.name))
  })

  it('returns an exact product service name match so a fully typed catalog entry can still be applied', () => {
    const matches = getProductServiceMatches('Ceiling', [
      {
        id: 'service-1',
        name: 'Ceiling',
        description: 'All interior ceilings',
        category: 'Service',
        unitPrice: '14.50',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
      {
        id: 'service-2',
        name: 'Walls',
        description: 'Ceiling paint description',
        category: 'Service',
        unitPrice: '13.00',
        unitCost: '0.00',
        bookable: false,
        durationMinutes: null,
        quantityEnabled: true,
        minimumQuantity: null,
        maximumQuantity: null,
        taxable: true,
        active: true,
        createdAt: '2026-05-19T00:00:00.000Z',
        updatedAt: '2026-05-19T00:00:00.000Z',
      },
    ])

    expect(matches.map((match) => match.name)).toEqual(['Ceiling'])
  })

  it('fills a priced line from a product service without linking an internal id to Jobber', () => {
    const filled = applyProductServiceToLine({ ...lines[0], manualUnitPrice: true }, {
      id: 'service-1',
      name: 'Ceiling',
      description: 'All interior ceilings',
      category: 'Service',
      unitPrice: '14.50',
      unitCost: '0.00',
      bookable: false,
      durationMinutes: null,
      quantityEnabled: true,
      minimumQuantity: '1.00',
      maximumQuantity: null,
      taxable: true,
      active: true,
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
    })

    expect(filled).toMatchObject({
      name: 'Ceiling',
      description: 'All interior ceilings',
      quantity: '1.00',
      unitPrice: '14.50',
      taxable: true,
    })
    expect(filled.manualUnitPrice).not.toBe(true)
    expect(filled.linkedProductOrServiceId).toBeUndefined()
  })

  it('fills a text line from a product service without carrying price or tax into the text item', () => {
    const filled = applyProductServiceToLine(lines[1], {
      id: 'service-1',
      name: 'Dulux Accredited Painting Company',
      description: 'Accreditation paragraph',
      category: 'Service',
      unitPrice: '14.50',
      unitCost: '0.00',
      bookable: false,
      durationMinutes: null,
      quantityEnabled: true,
      minimumQuantity: '2.00',
      maximumQuantity: null,
      taxable: true,
      active: true,
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
    })

    expect(filled).toMatchObject({
      kind: 'text',
      name: 'Dulux Accredited Painting Company',
      description: 'Accreditation paragraph',
      quantity: '1',
      unitPrice: '0',
      taxable: false,
    })
  })

  it('reorders line items before or after a target without replacing no-op arrays', () => {
    const reorderedBefore = reorderJobberQuoteLines(lines, 'text-1', 'line-1')
    const reorderedAfter = reorderJobberQuoteLines(lines, 'line-1', 'text-1', 'after')

    expect(reorderedBefore.map((line) => line.id)).toEqual(['text-1', 'line-1'])
    expect(reorderedAfter.map((line) => line.id)).toEqual(['text-1', 'line-1'])
    expect(reorderJobberQuoteLines(lines, 'line-1', 'text-1', 'before')).toBe(lines)
    expect(reorderJobberQuoteLines(lines, 'text-1', 'line-1', 'after')).toBe(lines)
    expect(reorderJobberQuoteLines(lines, 'missing', 'line-1')).toBe(lines)
    expect(lines.map((line) => line.id)).toEqual(['line-1', 'text-1'])
  })

  it('appends template items to existing quote lines without removing saved lines', () => {
    const nextLines = applyQuoteLineTemplateToDrafts(lines, {
      id: 'template-1',
      name: 'Common inclusions',
      active: true,
      createdAt: '2026-05-19T00:00:00.000Z',
      updatedAt: '2026-05-19T00:00:00.000Z',
      items: [
        {
          id: 'template-item-1',
          templateId: 'template-1',
          kind: 'line_item',
          name: 'Total',
          description: 'All labour and materials',
          quantity: '1',
          unitPrice: '3459.83',
          taxable: true,
          clientVisible: true,
          linkedProductOrServiceId: null,
          position: 0,
          createdAt: '2026-05-19T00:00:00.000Z',
          updatedAt: '2026-05-19T00:00:00.000Z',
        },
        {
          id: 'template-item-2',
          templateId: 'template-1',
          kind: 'text',
          name: 'Contract / Disclaimer',
          description: 'Quote terms',
          quantity: null,
          unitPrice: null,
          taxable: false,
          clientVisible: true,
          linkedProductOrServiceId: null,
          position: 1,
          createdAt: '2026-05-19T00:00:00.000Z',
          updatedAt: '2026-05-19T00:00:00.000Z',
        },
      ],
    })

    expect(nextLines).toHaveLength(4)
    expect(nextLines[0]).toEqual(lines[0])
    expect(nextLines[1]).toEqual(lines[1])
    expect(nextLines.map((line) => line.name)).toEqual([
      'Exterior repaint',
      'Access notes',
      'Total',
      'Contract / Disclaimer',
    ])
    expect(nextLines.slice(2).every((line) => line.jobberLineItemId === undefined)).toBe(true)
  })
})
