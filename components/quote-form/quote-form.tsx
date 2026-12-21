'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import { findSavedQuoteForJobberQuote } from '@/lib/actions/quotes'
import { useRouter } from 'next/navigation'
import { parsePublicLineMoney, signedPublicDecimalFromInput } from '@/lib/public-line-money'
import type { PricingSettings } from '@/lib/calculator'
import type { QuoteRecord } from '@/lib/dev-data'
import { getLegacyQuoteLabour } from '@/lib/quote-labour'
import { createArea } from '@/lib/actions/areas'
import { resolveQuoteProductPrices } from '@/lib/actions/products'
import { Icons } from '@/components/ui/icons'
import { CustomerPanel, type JobberRefreshPreview } from './customer-panel'
import { AiDraftPanel, type AiDraftPanelProps } from './ai-draft-panel'
import { isMainTotalLine, planAiDraftApplication, reallocateAiLinePrices, restoreAiOptionLineLinks, type AiDraftApplyPlan } from './ai-draft-apply'
import type { AiQuoteAvailability } from '@/lib/ai-quote/config'
import type { DraftJobberContext } from '@/lib/ai-quote/types'
import { MaterialsPanel, type MaterialReorderUpdater } from './materials-panel'
import { PaintComparisonPanel } from './paint-comparison-panel'
import { applyPaintComparisonLine, refreshPaintComparisonLines, mergePaintComparisonLinesAfterFetch } from './paint-comparison-lines'
import { calculatePaintComparison, reconcilePaintComparison, restoreMaterialTimberRole, setMaterialTimberRole } from '@/lib/quote-paint-comparison'
import type { PaintComparison, TimberRole } from '@/lib/paint-comparison-types'
import { FormulaResults } from './formula-results'
import { QuoteWorkspaceNav } from './quote-workspace-nav'
import { createQuoteMobileState, revealQuoteUiTarget, getQuoteErrorKey, type QuoteFormIssue, type QuoteWorkspaceSection, type QuoteMobileState } from './quote-mobile-state'
import { getQuoteFormIssues } from './quote-form-preflight'
import { FinalSummary } from './final-summary'
import {
  clearLocalQuoteDrafts,
  createEmptyQuoteFormDraft,
  getQuoteDraftStorageKey,
  hasMeaningfulQuoteDraft,
  getComparableQuoteDraftValue,
  sanitizeQuoteFormDraftForStorage,
  type QuoteFormDraft,
} from './quote-draft'
import { useQuoteDraftPersistence } from './use-quote-draft-persistence'
import { applyOptionMaterialReorder, QuoteOptionsPanel } from './quote-options-panel'
import {
  applyTrustedLinkedProductPrices,
  appendMainMaterialsOption,
  hasCopyableMainMaterials,
} from './main-materials-option-copy'
import { OptionTotalsSummary } from './option-totals-summary'
import { calculateMainQuoteTotals } from './quote-calculation-totals'
import type { AreaCreateResult, AreaFormulaSelections, AreaScope, FormulaNumber, JobberQuoteLineItemDraft, MaterialItem, QuoteMemoItem, QuoteOptionItem } from './types'
import { JobberProductServiceEditor, type JobberQuoteLinesChange } from './jobber-product-service-editor'
import { JobberOptionImport } from './jobber-option-import'
import {
  buildJobberOptionImportCandidates,
  convertJobberOptionCandidateToQuoteOption,
  isJobberOptionCandidateAlreadyImported,
  type JobberOptionImportCandidate,
} from './jobber-option-mapping'
import { mapJobberDraftLineItemsToState } from './jobber-line-state'
import { QuoteMemosPanel } from './quote-memos-panel'
import { calculateQuoteOptionTotals } from './quote-option-totals'
import {
  mapJobberQuoteLinesToState,
  mapQuoteItemsToMaterials,
  mapQuoteMemosToState,
  mapQuoteOptionsToState,
} from './quote-record-mappers'
import { calculateJobberSyncPreview, saveQuoteFormPayload, type QuoteFormSavePayloadInput } from './quote-save-payload'
import { buildJobberSyncPlan } from './jobber-sync-plan'
import { JobberSyncConfirmDialog } from './jobber-sync-confirm-dialog'
import type { AreaRecord } from '@/lib/areas/types'
import { AREA_SCOPE_SORT_ORDER, AREA_SCOPES, AREA_SCOPE_LABELS } from '@/lib/areas/constants'
import type {
  JobberQuoteDraft,
  JobberQuoteDraftExpense,
  JobberQuoteFinancialSummary,
  JobberQuoteDraftJobExpenses,
  JobberQuoteDraftLineItem,
} from '@/lib/jobber/mapper'
import { getVisibleJobberQuoteLookupAfterFetch } from '@/lib/jobber/quote-lookup'
import { diffJobberSnapshots } from '@/lib/jobber/snapshot-diff'
import type { ProductServiceRecord } from '@/lib/product-services/types'
import type { QuoteLineTemplateRecord } from '@/lib/quote-line-templates/types'

interface QuoteFormProps {
  aiReviewPending?: boolean
  aiAvailability?: AiQuoteAvailability
  hasActiveAiKnowledge?: boolean
  userId?: string
  settings: PricingSettings
  areas: AreaRecord[]
  productServices?: ProductServiceRecord[]
  quoteLineTemplates?: QuoteLineTemplateRecord[]
  initialQuote?: QuoteRecord
  jobberEnabled?: boolean
  jobberNotice?: string
}

type JobberQuoteResponse =
  | { ok: true; data: JobberQuoteDraft }
  | { ok: false; error: string }

type JobberLookupType = 'quote' | 'job'
type QuoteSaveAction = 'local' | 'sync'

const QUOTE_MOBILE_ACTIONS_QUERY = '(max-width: 1023.98px)'
const JOB_SOURCE_SYNC_NOTICE = 'Loaded from a Jobber Job. Jobber sync is available only for quotes loaded as a Quote.'

function subscribeToQuoteActionLayout(onChange: () => void): () => void {
  const media = window.matchMedia?.(QUOTE_MOBILE_ACTIONS_QUERY)
  media?.addEventListener?.('change', onChange)
  return () => media?.removeEventListener?.('change', onChange)
}

function getQuoteMobileActionsSnapshot(): boolean {
  return window.matchMedia?.(QUOTE_MOBILE_ACTIONS_QUERY).matches ?? false
}

function getComparableDraftValue(draft: QuoteFormDraft): string {
  return getComparableQuoteDraftValue(draft)
}

export function shouldRunDraftGuard(isDirty: boolean, isNavigating: boolean): boolean {
  return isDirty && !isNavigating
}

export function getQuoteNavigationGuardTarget({
  isDirty,
  isNavigating,
  targetHref,
  currentHref,
}: {
  isDirty: boolean
  isNavigating: boolean
  targetHref: string
  currentHref: string
}): string | null {
  if (!shouldRunDraftGuard(isDirty, isNavigating)) return null

  let targetUrl: URL
  let currentUrl: URL
  try {
    targetUrl = new URL(targetHref, currentHref)
    currentUrl = new URL(currentHref)
  } catch {
    return null
  }

  if (targetUrl.origin !== currentUrl.origin) return null

  const targetPath = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`
  const currentPath = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
  return targetPath === currentPath ? null : targetPath
}

export function getQuoteUnexpectedSaveErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message : 'Unable to save quote.'
}

function isJobberQuoteResponse(value: unknown): value is JobberQuoteResponse {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (record.ok === false) return typeof record.error === 'string'
  if (record.ok !== true || typeof record.data !== 'object' || record.data === null) return false
  const data = record.data as Record<string, unknown>
  return (
    typeof data.jobberQuoteId === 'string' &&
    (data.sourceType === 'quote' || data.sourceType === 'job') &&
    typeof data.quoteNumber === 'string' &&
    typeof data.createdAt === 'string' &&
    typeof data.customerName === 'string' &&
    typeof data.customerAddress === 'string' &&
    typeof data.workType === 'string' &&
    (data.areaSqft === null || typeof data.areaSqft === 'number') &&
    typeof data.customerType === 'string' &&
    typeof data.sourceUrl === 'string' &&
    Array.isArray(data.productsAndServices) &&
    data.productsAndServices.every(isJobberQuoteDraftLineItem) &&
    Array.isArray(data.jobExpenses) &&
    data.jobExpenses.every(isJobberQuoteDraftJobExpenses) &&
    (data.jobExpensesError === null || typeof data.jobExpensesError === 'string') &&
    (data.loadWarnings === undefined || (Array.isArray(data.loadWarnings) && data.loadWarnings.every(warning => typeof warning === 'string'))) &&
    isJobberQuoteFinancialSummary(data.financialSummary)
  )
}

function isJobberQuoteDraftLineItem(value: unknown): value is JobberQuoteDraftLineItem {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    typeof record.category === 'string' &&
    typeof record.description === 'string' &&
    typeof record.quantity === 'number' &&
    typeof record.unitPrice === 'number' &&
    typeof record.totalPrice === 'number' &&
    (record.linkedName === null || typeof record.linkedName === 'string') &&
    (record.textOnly === undefined || typeof record.textOnly === 'boolean')
  )
}

function isJobberQuoteDraftJobExpenses(value: unknown): value is JobberQuoteDraftJobExpenses {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.jobId === 'string' &&
    typeof record.jobNumber === 'number' &&
    typeof record.jobTitle === 'string' &&
    typeof record.jobStatus === 'string' &&
    typeof record.jobUrl === 'string' &&
    Array.isArray(record.expenses) &&
    record.expenses.every(isJobberQuoteDraftExpense)
  )
}

function isJobberQuoteDraftExpense(value: unknown): value is JobberQuoteDraftExpense {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    typeof record.description === 'string' &&
    typeof record.date === 'string' &&
    (record.total === null || typeof record.total === 'number') &&
    (record.enteredBy === null || typeof record.enteredBy === 'string') &&
    (record.paidBy === null || typeof record.paidBy === 'string') &&
    (record.reimbursableTo === null || typeof record.reimbursableTo === 'string')
  )
}

function isJobberQuoteFinancialSummary(value: unknown): value is JobberQuoteFinancialSummary {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.quoteTotal === 'number' &&
    typeof record.expensesTotal === 'number' &&
    typeof record.profit === 'number' &&
    (record.profitMarginPercent === null || typeof record.profitMarginPercent === 'number')
  )
}

function createClientId(prefix: string): string {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`
}

function sortQuoteAreas(nextAreas: AreaRecord[]): AreaRecord[] {
  return [...nextAreas].sort((left, right) => {
    const scopeDifference = AREA_SCOPE_SORT_ORDER[left.scope] - AREA_SCOPE_SORT_ORDER[right.scope]
    if (scopeDifference !== 0) return scopeDifference
    if (left.position !== right.position) return left.position - right.position
    return left.name.localeCompare(right.name)
  })
}

export function importJobberOptionCandidateIntoOptions(
  current: QuoteOptionItem[],
  candidate: JobberOptionImportCandidate,
  createId: (prefix: string) => string
): QuoteOptionItem[] {
  if (isJobberOptionCandidateAlreadyImported(candidate, current)) return current
  return [
    ...current,
    convertJobberOptionCandidateToQuoteOption(candidate, createId),
  ]
}

function getInitialAreaFormulaSelections(initialQuote: QuoteRecord | undefined): AreaFormulaSelections {
  const fallbackMin = initialQuote?.selectedMin ?? 4
  const fallbackMax = initialQuote?.selectedMax ?? 1

  return {
    interior: {
      selectedMin: initialQuote?.interiorSelectedMin ?? fallbackMin,
      selectedMax: initialQuote?.interiorSelectedMax ?? fallbackMax,
    },
    exterior: {
      selectedMin: initialQuote?.exteriorSelectedMin ?? fallbackMin,
      selectedMax: initialQuote?.exteriorSelectedMax ?? fallbackMax,
    },
    roof: {
      selectedMin: initialQuote?.roofSelectedMin ?? fallbackMin,
      selectedMax: initialQuote?.roofSelectedMax ?? fallbackMax,
    },
  }
}

type JobberSyncPreviewValue = ReturnType<typeof calculateJobberSyncPreview>

function JobberSyncPreviewCard({ preview }: { preview: JobberSyncPreviewValue }) {
  const difference = preview.difference
  const differenceLabel = difference.isNegative()
    ? `-$${difference.abs().toFixed(2)}`
    : `$${difference.toFixed(2)}`

  return (
    <details className="pbc-card pbc-card--pad pbc-sync-preview">
      <summary>Jobber sync preview · Difference {differenceLabel}</summary>
      <div className="pbc-summary__rows">
        <div className="pbc-srow">
          <span>PBC subtotal ex GST</span>
          <span className="mono">${preview.pbcSubtotal.toFixed(2)}</span>
        </div>
        <div className="pbc-srow">
          <span>Jobber public line total</span>
          <span className="mono">${preview.jobberPublicLineTotal.toFixed(2)}</span>
        </div>
        <div className="pbc-srow">
          <span>Unselected Optional difference · Ex GST</span>
          <span className="mono">{preview.optionalLineTotal.isNegative() ? '−' : '+'}${preview.optionalLineTotal.abs().toFixed(2)}</span>
        </div>
        <div className="pbc-srow pbc-srow--strong">
          <span>Public total with Optional selected · Ex GST</span>
          <span className="mono">${preview.withOptionalTotal.toFixed(2)}</span>
        </div>
        <div className="pbc-srow pbc-srow--strong">
          <span>Difference</span>
          <span className="mono">{differenceLabel}</span>
        </div>
      </div>
    </details>
  )
}

function getSavedJobberLineItemId(line: JobberQuoteLineItemDraft): string | null {
  return typeof line.jobberLineItemId === 'string' && line.jobberLineItemId.trim().length > 0
    ? line.jobberLineItemId
    : null
}

export function getNextDeletedJobberLineItemIds(
  currentDeletedIds: string[],
  currentLines: JobberQuoteLineItemDraft[],
  nextLines: JobberQuoteLineItemDraft[]
): string[] {
  const visibleNextJobberLineIds = new Set(nextLines
    .filter((line) => line.clientVisible !== false)
    .map(getSavedJobberLineItemId)
    .filter((id): id is string => id !== null))
  const hiddenNextJobberLineIds = nextLines
    .filter((line) => line.clientVisible === false)
    .map(getSavedJobberLineItemId)
    .filter((id): id is string => id !== null)
  const removedJobberLineIds = currentLines
    .map(getSavedJobberLineItemId)
    .filter((id): id is string => id !== null && !visibleNextJobberLineIds.has(id))
  const merged = new Set([...currentDeletedIds, ...removedJobberLineIds, ...hiddenNextJobberLineIds])

  for (const id of visibleNextJobberLineIds) {
    merged.delete(id)
  }

  return Array.from(merged)
}

export function QuoteForm({
  aiReviewPending = false,
  aiAvailability = { enabled: false, reason: 'missing_key', message: 'AI quoting is not configured. Contact an administrator.' },
  hasActiveAiKnowledge = false,
  userId,
  settings,
  areas,
  productServices,
  quoteLineTemplates = [],
  initialQuote,
  jobberEnabled = true,
  jobberNotice = 'Jobber is unavailable.',
}: QuoteFormProps) {
  const [mobileState, setMobileState] = useState<QuoteMobileState>(() => ({
    ...createQuoteMobileState(Boolean(initialQuote)),
    activeMainScope: (initialQuote ? mapQuoteItemsToMaterials(initialQuote).find((item) => item.areaScope)?.areaScope : areas[0]?.scope) ?? 'interior',
  }))
  const [formIssues, setFormIssues] = useState<QuoteFormIssue[]>([])
  const formRootRef = useRef<HTMLElement>(null)
  const saveRequestRef = useRef(false)
  const [syncConfirmationTrigger, setSyncConfirmationTrigger] = useState<HTMLButtonElement | null>(null)
  const syncTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [initialLineNames] = useState(() => new Map(initialQuote?.jobberQuoteLines.flatMap(line => line.jobberLineItemId ? [[line.jobberLineItemId, line.name] as const] : [])))
  const knownOptionIdsRef = useRef(new Set(initialQuote?.options.map((option) => option.id) ?? []))
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [quoteAreas, setQuoteAreas] = useState(() => sortQuoteAreas(areas))
  const [aiDraftRunId, setAiDraftRunId] = useState<string | null>(null)
  const [savedAiQuote, setSavedAiQuote] = useState<{ id: string; version: number } | null>(null)
  const [aiReviewConfirmed, setAiReviewConfirmed] = useState(false)
  const hasAiReview = Boolean(aiDraftRunId) || aiReviewPending
  const requiresOwnerReview = hasAiReview && !aiAvailability.enabled && aiAvailability.reason === 'not_allowed'
  const isAiSyncBlocked = hasAiReview && (requiresOwnerReview || !aiReviewConfirmed)
  const useMobileActions = useSyncExternalStore(subscribeToQuoteActionLayout, getQuoteMobileActionsSnapshot, () => false)
  const [aiLineMeta, setAiLineMeta] = useState<NonNullable<QuoteFormDraft['aiLineMeta']>>({})
  const [aiAppliedRows, setAiAppliedRows] = useState<QuoteFormDraft['aiAppliedRows']>()
  const [isApplyingAi, setIsApplyingAi] = useState(false)
  const aiFormRevision = useRef(0)
  const [aiPriceNotice, setAiPriceNotice] = useState('')
  const [aiPriceNoticeSuccess, setAiPriceNoticeSuccess] = useState(false)
  const aiApplyRequestRef = useRef(false)
  const createdAiAreasRef = useRef<AreaRecord[]>([])
  const [customerName, setCustomerName] = useState(initialQuote?.customerName ?? '')
  const [customerAddress, setCustomerAddress] = useState(initialQuote?.customerAddress ?? '')
  const [jobberLookupType, setJobberLookupType] = useState<JobberLookupType>(initialQuote?.jobberSnapshot?.sourceType ?? 'quote')
  const [jobberQuoteLookup, setJobberQuoteLookup] = useState(initialQuote?.jobberSnapshot?.quoteNumber ?? initialQuote?.jobberQuoteId ?? '')
  const [jobberQuoteId, setJobberQuoteId] = useState(initialQuote?.jobberQuoteId ?? '')
  const [workType, setWorkType] = useState(initialQuote?.workType ?? '')
  const [customerType, setCustomerType] = useState(initialQuote?.jobberSnapshot?.customerType ?? '')
  const [rawJobberQuoteLines, setJobberQuoteLines] = useState<JobberQuoteLineItemDraft[]>(initialQuote ? mapJobberQuoteLinesToState(initialQuote) : [])
  const [deletedJobberLineItemIds, setDeletedJobberLineItemIds] = useState<string[]>([])
  const [materials, setMaterials] = useState<MaterialItem[]>(initialQuote ? mapQuoteItemsToMaterials(initialQuote) : [])
  const [rawPaintComparison, setPaintComparison] = useState<PaintComparison | null>(initialQuote?.paintComparisons?.[0] ?? null)
  const [timberAnnouncement, setTimberAnnouncement] = useState('')
  const [workingDays, setWorkingDays] = useState(initialQuote?.workingDays ?? '0')
  const [labourPerDay, setLabourPerDay] = useState(initialQuote?.labourPerDay ?? '0')
  const [options, setOptions] = useState<QuoteOptionItem[]>(initialQuote ? mapQuoteOptionsToState(initialQuote) : [])
  const [memos, setMemos] = useState<QuoteMemoItem[]>(initialQuote ? mapQuoteMemosToState(initialQuote) : [])
  const [selectedMin, setSelectedMin] = useState<FormulaNumber>(initialQuote?.selectedMin ?? 4)
  const [selectedMax, setSelectedMax] = useState<FormulaNumber>(initialQuote?.selectedMax ?? 1)
  const [areaFormulaSelections, setAreaFormulaSelections] = useState<AreaFormulaSelections>(() => getInitialAreaFormulaSelections(initialQuote))
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedJobberQuote, setSavedJobberQuote] = useState<{ id: string; inTrash: boolean; quoteNumber: string } | null>(null)
  const [replacement, setReplacement] = useState<{ id: string; action: QuoteSaveAction } | null>(null)
  const replacementTriggerRef = useRef<HTMLElement | null>(null)
  const replacementCancelRef = useRef<HTMLButtonElement>(null)
  const replacementOpenRef = useRef<HTMLButtonElement>(null)
  const replacementConfirmRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!replacement) return
    replacementCancelRef.current?.focus?.()
    const trigger = replacementTriggerRef.current
    return () => trigger?.focus?.()
  }, [replacement])
  const [pendingSaveAction, setPendingSaveAction] = useState<QuoteSaveAction | null>(null)
  const [jobberFetchError, setJobberFetchError] = useState<string | null>(null)
  const [copyMaterialsError, setCopyMaterialsError] = useState<string | null>(null)
  const [isCopyingMaterials, setIsCopyingMaterials] = useState(false)
  const [isFetchingJobberQuote, setIsFetchingJobberQuote] = useState(false)
  const [jobberQuoteDraft, setJobberQuoteDraft] = useState<JobberQuoteDraft | null>(initialQuote?.jobberSnapshot ?? null)
  const [jobberRefreshPreview, setJobberRefreshPreview] = useState<(JobberRefreshPreview & { draft: JobberQuoteDraft }) | null>(null)
  const [jobberRefreshMetadata, setJobberRefreshMetadata] = useState<JobberRefreshPreview | null>(() => (
    initialQuote?.jobberSnapshotRefreshedAt
      ? {
          status: initialQuote.jobberSnapshotChangeStatus,
          summary: initialQuote.jobberSnapshotChangeSummary,
          refreshedAt: initialQuote.jobberSnapshotRefreshedAt,
        }
      : null
  ))
  const [availableDraft, setAvailableDraft] = useState<QuoteFormDraft | null>(null)
  const [draftMessage, setDraftMessage] = useState<string | null>(null)
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null)
  const [hasCheckedStoredDraft, setHasCheckedStoredDraft] = useState(false)
  const isNavigatingRef = useRef(false)
  const copyMaterialsRequestRef = useRef(false)
  const paintComparison = useMemo(() => rawPaintComparison ? reconcilePaintComparison(materials, rawPaintComparison) : null, [materials, rawPaintComparison])
  const paintCalculation = useMemo(() => paintComparison ? calculatePaintComparison({ materials, comparison: paintComparison, settings, selectedMin, selectedMax, areaFormulaSelections }) : null, [materials, paintComparison, settings, selectedMin, selectedMax, areaFormulaSelections])
  const jobberQuoteLines = useMemo(() => paintComparison && paintCalculation?.status === 'ready' && paintCalculation.differenceSubtotal ? refreshPaintComparisonLines(rawJobberQuoteLines, paintComparison.key, paintCalculation.differenceSubtotal.toFixed(2)) : rawJobberQuoteLines, [rawJobberQuoteLines, paintComparison, paintCalculation])

  function changeWorkspaceSection(section: QuoteWorkspaceSection) {
    setMobileState((current) => ({ ...current, activeSection: section === 'review' ? current.activeSection : section, focusTarget: { section, field: 'section' } }))
  }

  useEffect(() => {
    const target = mobileState.focusTarget
    if (!target) return
    const timeoutId = window.setTimeout(() => {
      const root = formRootRef.current
      const key = getQuoteErrorKey(target)
      const field = root ? Array.from(root.querySelectorAll<HTMLElement>('[data-error-key]')).find((element) => element.getAttribute('data-error-key') === key) : null
      const section = root?.querySelector<HTMLElement>(`[data-workspace-section="${target.section}"]`)
      const element = field ?? section
      let ancestor = element?.parentElement
      while (ancestor && ancestor !== root) {
        if (ancestor.tagName === 'DETAILS') (ancestor as HTMLDetailsElement).open = true
        ancestor = ancestor.parentElement
      }
      element?.focus({ preventScroll: true })
      element?.scrollIntoView?.({ block: 'start', behavior: 'auto' })
      setMobileState((current) => current.focusTarget === target ? { ...current, focusTarget: null } : current)
    }, 0)
    return () => window.clearTimeout(timeoutId)
  }, [mobileState.focusTarget])

  useEffect(() => {
    const added = options.find((option) => !knownOptionIdsRef.current.has(option.id))
    knownOptionIdsRef.current = new Set(options.map((option) => option.id))
    if (!added) return
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) {
        setMobileState((current) => ({
          ...current,
          expandedOptionId: added.id,
          expandedOptionIds: current.expandedOptionIds.includes(added.id)
            ? current.expandedOptionIds
            : [...current.expandedOptionIds, added.id],
        }))
      }
    })
    return () => { cancelled = true }
  }, [options])

  useEffect(() => {
    const invalidKeys = new Set(formIssues.map(getQuoteErrorKey))
    formRootRef.current?.querySelectorAll<HTMLElement>('[data-error-key]').forEach((element) => {
      const invalid = invalidKeys.has(element.getAttribute('data-error-key') ?? '')
      if (invalid) element.setAttribute('data-preflight-invalid', 'true')
      else element.removeAttribute('data-preflight-invalid')
      const descriptions = (element.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== 'quote-field-errors')
      if (invalid) descriptions.push('quote-field-errors')
      if (descriptions.length) element.setAttribute('aria-describedby', descriptions.join(' '))
      else element.removeAttribute('aria-describedby')
    })
  }, [formIssues, mobileState])

  const draftStorageKey = useMemo(() => getQuoteDraftStorageKey(userId ?? '', initialQuote?.id), [initialQuote?.id, userId])
  const quoteTargetPath = initialQuote ? `/quotes/${initialQuote.id}` : '/quotes'
  const cancelTargetPath = quoteTargetPath
  const baseQuoteVersion = savedAiQuote?.version ?? initialQuote?.version ?? null
  const isStaleDraft = Boolean(initialQuote && availableDraft && availableDraft.baseQuoteVersion !== baseQuoteVersion)

  const currentDraft = useMemo<QuoteFormDraft>(() => ({
    ...createEmptyQuoteFormDraft(),
    baseQuoteVersion,
    aiDraftRunId,
    aiLineMeta,
    aiAppliedRows,
    customerName,
    customerAddress,
    jobberLookupType,
    jobberQuoteLookup,
    jobberQuoteId,
    workType,
    customerType,
    jobberSaveMode: 'priced_line_items',
    jobberQuoteLines,
    paintComparison,
    deletedJobberLineItemIds,
    materials,
    options,
    memos,
    workingDays,
    labourPerDay,
    selectedMin,
    selectedMax,
    areaFormulaSelections,
    jobberQuoteDraft,
    updatedAt: new Date().toISOString(),
  }), [
    baseQuoteVersion,
    aiDraftRunId,
    aiLineMeta,
    aiAppliedRows,
    areaFormulaSelections,
    customerAddress,
    customerName,
    customerType,
    jobberQuoteLines,
    paintComparison,
    deletedJobberLineItemIds,
    jobberLookupType,
    jobberQuoteDraft,
    jobberQuoteId,
    jobberQuoteLookup,
    labourPerDay,
    materials,
    memos,
    options,
    selectedMax,
    selectedMin,
    workType,
    workingDays,
  ])

  const currentComparableDraft = useMemo(() => getComparableDraftValue(currentDraft), [currentDraft])
  useLayoutEffect(() => {
    aiFormRevision.current++
  }, [currentComparableDraft, baseQuoteVersion, draftStorageKey, aiReviewConfirmed, quoteAreas])
  const [initialComparableDraft] = useState(currentComparableDraft)
  const isDirty = hasCheckedStoredDraft &&
    currentComparableDraft !== initialComparableDraft &&
    hasMeaningfulQuoteDraft(currentDraft)

  const {
    flushDraft,
    clearDraft: clearPersistedDraft,
    readDraft,
  } = useQuoteDraftPersistence({
    ownerId: userId,
    storageKey: draftStorageKey,
    draft: currentDraft,
    enabled: isDirty,
    delayMs: 300,
    sanitize: sanitizeQuoteFormDraftForStorage,
  })

  const persistDraft = useCallback(() => {
    flushDraft()
    setDraftMessage('Draft saved locally.')
  }, [flushDraft])

  const clearDraft = useCallback(() => {
    clearPersistedDraft()
    setDraftMessage(null)
  }, [clearPersistedDraft])

  const clearAllLocalDrafts = useCallback(() => {
    if (typeof window === 'undefined') return
    let hadCurrentDraft = false
    try {
      hadCurrentDraft = window.localStorage.getItem(draftStorageKey) !== null
    } catch {
      hadCurrentDraft = false
    }
    clearPersistedDraft()
    const removedCount = clearLocalQuoteDrafts(window.localStorage) + (hadCurrentDraft ? 1 : 0)
    setAvailableDraft(null)
    setDraftMessage(removedCount > 0 ? 'Local drafts cleared.' : 'No local drafts to clear.')
  }, [clearPersistedDraft, draftStorageKey])

  const legacyLabour = useMemo(() => getLegacyQuoteLabour(initialQuote, materials), [initialQuote, materials])
  const totals = useMemo(() => {
    return calculateMainQuoteTotals({
      materials,
      legacyLabour,
      selectedMin,
      selectedMax,
      areaFormulaSelections,
      settings,
    })
  }, [areaFormulaSelections, legacyLabour, materials, selectedMax, selectedMin, settings])

  useEffect(() => {
    const storedDraft = readDraft()
    const timeoutId = window.setTimeout(() => {
      if (storedDraft && hasMeaningfulQuoteDraft(storedDraft)) {
        setAvailableDraft(storedDraft)
      }
      setHasCheckedStoredDraft(true)
    }, 0)
    return () => window.clearTimeout(timeoutId)
  }, [draftStorageKey, readDraft])

  useEffect(() => {
    if (!shouldRunDraftGuard(isDirty, isNavigatingRef.current)) return

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      flushDraft()
      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [flushDraft, isDirty])

  useEffect(() => {
    if (!shouldRunDraftGuard(isDirty, isNavigatingRef.current)) return

    function handleDocumentClick(event: MouseEvent) {
      if (
        isNavigatingRef.current ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }

      const target = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(target instanceof HTMLAnchorElement)) return

      const guardedTarget = getQuoteNavigationGuardTarget({
        isDirty,
        isNavigating: isNavigatingRef.current,
        targetHref: target.href,
        currentHref: window.location.href,
      })
      if (guardedTarget === null) return

      event.preventDefault()
      setPendingNavigation(guardedTarget)
    }

    document.addEventListener('click', handleDocumentClick, true)
    return () => document.removeEventListener('click', handleDocumentClick, true)
  }, [isDirty])

  useEffect(() => {
    if (!shouldRunDraftGuard(isDirty, isNavigatingRef.current)) return

    window.history.pushState({ quoteDraftGuard: true }, '', window.location.href)

    function handlePopState() {
      if (isNavigatingRef.current) return
      window.history.pushState({ quoteDraftGuard: true }, '', window.location.href)
      setPendingNavigation(cancelTargetPath)
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [cancelTargetPath, isDirty])

  function restoreDraft(draft: QuoteFormDraft) {
    setAiReviewConfirmed(false)
    setAiDraftRunId(draft.aiDraftRunId ?? null)
    setAiLineMeta(draft.aiLineMeta ?? {})
    setAiAppliedRows(draft.baseQuoteVersion === baseQuoteVersion && (!initialQuote || (initialQuote.jobberQuoteId ?? '') === draft.jobberQuoteId)
      ? draft.aiAppliedRows : undefined)
    setCustomerName(draft.customerName)
    setCustomerAddress(draft.customerAddress)
    setJobberLookupType(draft.jobberLookupType)
    setJobberQuoteLookup(draft.jobberQuoteLookup)
    setJobberQuoteId(draft.jobberQuoteId)
    setWorkType(draft.workType)
    setCustomerType(draft.customerType)
    setJobberQuoteLines(draft.jobberQuoteLines)
    setPaintComparison(draft.paintComparison)
    setDeletedJobberLineItemIds(draft.deletedJobberLineItemIds ?? [])
    setMaterials(draft.materials)
    setOptions(draft.options)
    setMemos(draft.memos)
    setWorkingDays(draft.workingDays)
    setLabourPerDay(draft.labourPerDay)
    setSelectedMin(draft.selectedMin)
    setSelectedMax(draft.selectedMax)
    setAreaFormulaSelections(draft.areaFormulaSelections)
    setJobberQuoteDraft(draft.jobberQuoteDraft)
    setJobberRefreshMetadata(null)
    setAvailableDraft(null)
    setDraftMessage('Draft restored.')
  }

  function discardStoredDraft() {
    clearDraft()
    setAvailableDraft(null)
  }

  function navigateTo(target: string) {
    isNavigatingRef.current = true
    setPendingNavigation(null)
    router.push(target)
  }

  function requestNavigation(target: string) {
    if (isDirty) {
      setPendingNavigation(target)
      return
    }

    navigateTo(target)
  }

  function saveDraftAndLeave() {
    persistDraft()
    navigateTo(pendingNavigation ?? '/quotes')
  }

  function leaveWithoutDraft() {
    isNavigatingRef.current = true
    clearDraft()
    navigateTo(pendingNavigation ?? '/quotes')
  }

  const optionTotals = useMemo(() => calculateQuoteOptionTotals(options, settings), [options, settings])
  const canCopyMaterials = useMemo(
    () => hasCopyableMainMaterials(materials),
    [materials]
  )
  const shouldShowJobberSyncPreview = jobberQuoteId.trim().length > 0 ||
    jobberQuoteLookup.trim().length > 0 ||
    jobberQuoteLines.length > 0
  const hasJobberTarget = jobberQuoteId.trim().length > 0 ||
    deletedJobberLineItemIds.length > 0
  const isJobSource = jobberQuoteDraft?.sourceType === 'job'
  const canSyncJobberQuote = jobberEnabled && hasJobberTarget && !isJobSource
  const jobberSyncPlan = useMemo(() => {
    const knownLineNames = new Map(initialLineNames)
    for (const line of jobberQuoteDraft?.productsAndServices ?? []) knownLineNames.set(line.id, line.name)
    return buildJobberSyncPlan({ lines: jobberQuoteLines, deletedJobberLineItemIds, knownLineNames })
  }, [initialLineNames, jobberQuoteDraft, jobberQuoteLines, deletedJobberLineItemIds])
  const jobberSyncPreview = useMemo(() => calculateJobberSyncPreview({
    pbcSubtotal: totals.payable.subtotal,
    jobberQuoteLines,
  }), [jobberQuoteLines, totals.payable.subtotal])

  const optionPanelTotals = useMemo(() => Object.fromEntries(
    options.map((option) => {
      const totalsForOption = optionTotals[option.id]
      return [
        option.id,
        {
          results: totalsForOption.results,
          subtotal: totalsForOption.subtotal.toFixed(2),
          finalTotal: totalsForOption.finalTotal.toFixed(2),
          materialTotal: totalsForOption.materialMarket.toFixed(2),
          workingDays: totalsForOption.labour.workingDays.toFixed(2),
          labourPerDay: totalsForOption.labour.labourDays.toFixed(2),
          areaBreakdown: totalsForOption.areaBreakdown,
        },
      ]
    })
  ), [optionTotals, options])

  const optionSummaryItems = useMemo(() => options.map((option, index) => ({
    id: option.id,
    title: option.title.trim() || `Option ${index + 1}`,
    subtotal: optionTotals[option.id].subtotal,
    finalTotal: optionTotals[option.id].finalTotal,
    interiorSubtotal: optionTotals[option.id].areaBreakdown.interior.subtotal,
    exteriorSubtotal: optionTotals[option.id].areaBreakdown.exterior.subtotal,
    roofSubtotal: optionTotals[option.id].areaBreakdown.roof.subtotal,
  })), [optionTotals, options])
  const jobberOptionCandidates = useMemo(
    () => buildJobberOptionImportCandidates(jobberQuoteDraft?.productsAndServices ?? []),
    [jobberQuoteDraft]
  )

  function addMaterial(item: MaterialItem) {
    setMaterials((current) => [...current, item])
  }

  function protectMaterial(id: string) {
    setAiAppliedRows(rows => rows && { ...rows, materialIds: rows.materialIds.filter(materialId => materialId !== id) })
  }

  function changeTimberRole(item: MaterialItem, role: TimberRole | 'restore') {
    protectMaterial(item.id)
    const source = { ...item, logicalKey: item.logicalKey ?? crypto.randomUUID() }
    const comparison = paintComparison ?? { version: 1 as const, key: crypto.randomUUID(), alternatives: [] }
    const next = role === 'restore' ? restoreMaterialTimberRole(source, comparison) : setMaterialTimberRole(source, comparison, role)
    setMaterials(current => current.map(existing => existing.id === item.id ? next.material : existing))
    setPaintComparison(next.comparison)
    setTimberAnnouncement(role === 'none' ? 'Excluded from Timber comparison. Main material and Aqua inputs retained.' : 'Added to Timber comparison. Main calculation unchanged.')
  }

  function viewPaintComparison() {
    setMobileState(current => revealQuoteUiTarget(current, { section: 'work', field: 'comparison' }))
  }

  function changeMaterial(item: MaterialItem, previousId = item.id) {
    protectMaterial(previousId)
    setMaterials((current) => current.map((existing) => existing.id === previousId ? item : existing))
  }

  function removeMaterial(id: string) {
    protectMaterial(id)
    setMaterials((current) => current.filter((item) => item.id !== id))
  }

  async function createQuoteArea(scope: AreaScope, name: string): Promise<AreaCreateResult> {
    const result = await createArea({ scope, name })
    if (result.ok) {
      setQuoteAreas((current) => {
        const nextAreas = current.some((area) => area.id === result.data.id)
          ? current.map((area) => area.id === result.data.id ? result.data : area)
          : [...current, result.data]
        return sortQuoteAreas(nextAreas)
      })
    }
    return result
  }

  function addOption() {
    setOptions((current) => [
      ...current,
      {
        id: createClientId('option'),
        title: `Option ${current.length + 1}`,
        materials: [],
        selectedMin: 4,
        selectedMax: 1,
        isExpanded: true,
      },
    ])
  }

  async function copyMaterialsToOption() {
    if (copyMaterialsRequestRef.current) return

    const sourceMaterials = materials.map((material) => ({ ...material }))
    const productIds = Array.from(new Set(sourceMaterials.flatMap((material) => (
      material.productId ? [material.productId] : []
    ))))
    setCopyMaterialsError(null)

    if (productIds.length === 0) {
      setOptions((current) => appendMainMaterialsOption(current, sourceMaterials, createClientId))
      return
    }

    copyMaterialsRequestRef.current = true
    setIsCopyingMaterials(true)
    try {
      const result = await resolveQuoteProductPrices({ productIds })
      if (!result.ok) {
        setCopyMaterialsError(result.error)
        return
      }

      const trustedMaterials = applyTrustedLinkedProductPrices(sourceMaterials, result.data)
      if (!trustedMaterials) {
        setCopyMaterialsError('Unable to verify linked material pricing. Refresh the quote and try again.')
        return
      }

      setOptions((current) => appendMainMaterialsOption(current, trustedMaterials, createClientId))
    } catch {
      setCopyMaterialsError('Unable to verify linked material pricing. Refresh the quote and try again.')
    } finally {
      copyMaterialsRequestRef.current = false
      setIsCopyingMaterials(false)
    }
  }

  function protectOption(id: string) {
    setAiAppliedRows(rows => rows && { ...rows, optionLinks: rows.optionLinks.filter(link => link.optionId !== id) })
  }

  function changeOption(option: QuoteOptionItem) {
    protectOption(option.id)
    setOptions((current) => current.map((existing) => existing.id === option.id ? option : existing))
  }

  function reorderOptionMaterials(optionId: string, update: MaterialReorderUpdater) {
    protectOption(optionId)
    setOptions((current) => applyOptionMaterialReorder(current, optionId, update))
  }

  function removeOption(id: string) {
    protectOption(id)
    setOptions((current) => current.filter((option) => option.id !== id))
  }

  function importJobberOptionCandidate(candidate: JobberOptionImportCandidate) {
    setOptions((current) => importJobberOptionCandidateIntoOptions(current, candidate, createClientId))
  }

  function addMemo() {
    setMemos((current) => [...current, { id: createClientId('memo'), body: '' }])
  }

  function changeMemo(memo: QuoteMemoItem) {
    setMemos((current) => current.map((existing) => existing.id === memo.id ? memo : existing))
  }

  function removeMemo(id: string) {
    setMemos((current) => current.filter((memo) => memo.id !== id))
  }

  function changeAreaFormulaSelection(scope: keyof AreaFormulaSelections, field: 'selectedMin' | 'selectedMax', value: FormulaNumber) {
    setAreaFormulaSelections((current) => ({
      ...current,
      [scope]: {
        ...current[scope],
        [field]: value,
      },
    }))
  }

  function changeJobberQuoteLines(update: JobberQuoteLinesChange, fromAi = false) {
    const nextLines = typeof update === 'function' ? update(jobberQuoteLines) : update
    if (!fromAi && aiDraftRunId) {
      const next = new Map(nextLines.map(line => [line.id, line]))
      const edited = new Set(jobberQuoteLines.filter(line => JSON.stringify(line) !== JSON.stringify(next.get(line.id))).map(line => line.id))
      setAiAppliedRows(rows => rows && {
        ...rows, lineIds: rows.lineIds.filter(id => !edited.has(id)),
        optionLinks: rows.optionLinks.filter(link => !edited.has(link.lineId)),
      })
      setAiLineMeta(meta => Object.fromEntries(Object.entries(meta).filter(([id, entry]) => {
        const line = next.get(id)
        return line && (!edited.has(id) || entry.optionId || entry.priceSource === 'allocated')
      })))
    }
    setDeletedJobberLineItemIds(current => getNextDeletedJobberLineItemIds(current, jobberQuoteLines, nextLines))
    setJobberQuoteLines(nextLines)
  }

  const aiJobberContext: DraftJobberContext | null = jobberQuoteDraft ? {
    jobberQuoteId: jobberQuoteDraft.jobberQuoteId,
    workType: jobberQuoteDraft.workType,
    customerType: jobberQuoteDraft.customerType,
    areaSqft: jobberQuoteDraft.areaSqft,
    existingLines: jobberQuoteDraft.productsAndServices.slice(0, 60).map(line => ({
      name: line.name, description: line.description, quantity: line.quantity, unitPrice: line.unitPrice,
    })),
  } : null

  function describeAiAllocation({ lines, result }: ReturnType<typeof reallocateAiLinePrices>): string {
    if (lines.find(isMainTotalLine)?.manualUnitPrice) return 'Manual Total kept. Check the Jobber sync preview for any difference.'
    if (result.status === 'allocated') return result.residual === '0.00' ? 'AI prices recalculated.' : `AI prices recalculated. Review the rounding difference of $${result.residual}.`
    if (result.reason === 'catalog_exceeds_total') return 'Catalog lines exceed the calculated total. Review the lines and prices.'
    if (result.reason === 'no_total') return 'Add materials and labour before recalculating AI prices.'
    return 'AI prices could not be fully allocated. Review the quote line prices.'
  }

  function describeAiOptions(lines: JobberQuoteLineItemDraft[], metadata: NonNullable<QuoteFormDraft['aiLineMeta']>): string {
    const optionalLines = lines.filter(line => metadata[line.id]?.optionId !== undefined)
    return [
      optionalLines.length > 0 ? `${optionalLines.length} optional ${optionalLines.length === 1 ? 'item' : 'items'} priced separately in Options.` : '',
      optionalLines.some(line => line.manualUnitPrice) ? 'Manual option prices kept.' : '',
      optionalLines.some(line => !line.manualUnitPrice && signedPublicDecimalFromInput(line.unitPrice).isZero()) ? 'Enter a price for optional items without a calculation.' : '',
    ].filter(Boolean).join(' ')
  }

  function getAiOptionSubtotals(quoteOptions: QuoteOptionItem[], totalsByOption: ReturnType<typeof calculateQuoteOptionTotals>): Record<string, string> {
    return Object.fromEntries(quoteOptions.filter(option => option.materials.length > 0)
      .map(option => [option.id, totalsByOption[option.id].subtotal.toFixed(2)]))
  }

  function planDraft(input: Parameters<AiDraftPanelProps['onApply']>[0], areas = quoteAreas) {
    return planAiDraftApplication({
      ...input, templates: quoteLineTemplates,
      current: {
        materials, options, aiLineMeta, aiAppliedRows, jobberQuoteLines, areaFormulaSelections, areas,
        protectedMaterialKeys: new Set(paintComparison?.alternatives.map(entry => entry.targetLogicalKey)),
      },
    })
  }

  function confirmExistingPrices(lines: JobberQuoteLineItemDraft[]) {
    const automatic = new Set([...(aiAppliedRows?.lineIds ?? []), ...(aiAppliedRows?.optionLinks.map(link => link.lineId) ?? [])])
    const next = new Map(lines.map(line => [line.id, line]))
    const changes = jobberQuoteLines.filter(line => {
      const updated = next.get(line.id)
      if (!updated || automatic.has(line.id) || updated.unitPrice === line.unitPrice) return false
      const before = parsePublicLineMoney(line.unitPrice)
      const after = parsePublicLineMoney(updated.unitPrice)
      return !before.ok || !after.ok || !before.value.eq(after.value)
    })
    return !changes.length || window.confirm(`Recalculate existing prices for ${changes.map(line => line.name).join(', ')}? This will replace any manual prices on these lines.`)
  }

  function priceDraft(next: ReturnType<AiDraftApplyPlan['build']>) {
    if (!next.totalLineId) return null
    let metadata: NonNullable<QuoteFormDraft['aiLineMeta']> = Object.fromEntries(
      Object.entries(aiLineMeta).filter(([id, entry]) => entry.priceSource !== 'allocated' && next.jobberQuoteLines.some(line => line.id === id)),
    )
    next.appliedLineIds.forEach(id => {
      metadata[id] = { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null }
    })
    next.optionLineLinks.forEach(({ lineId, optionId }) => {
      metadata[lineId] = { priceSource: 'none', priceWeight: 0, catalogUnitPrice: null, optionId }
    })
    metadata[next.totalLineId] = { priceSource: 'allocated', priceWeight: 100, catalogUnitPrice: null }
    metadata = restoreAiOptionLineLinks(next.jobberQuoteLines, next.options, metadata)
    const nextTotals = calculateMainQuoteTotals({
      materials: next.materials, legacyLabour: getLegacyQuoteLabour(initialQuote, next.materials),
      selectedMin, selectedMax, areaFormulaSelections: next.areaFormulaSelections, settings,
    })
    const nextOptionTotals = calculateQuoteOptionTotals(next.options, settings)
    const allocated = reallocateAiLinePrices(next.jobberQuoteLines, metadata, nextTotals.payable.finalTotal,
      getAiOptionSubtotals(next.options, nextOptionTotals))
    return { metadata, allocated }
  }

  const applyAiDraft: AiDraftPanelProps['onApply'] = async input => {
    if (aiApplyRequestRef.current || saveRequestRef.current || copyMaterialsRequestRef.current || isFetchingJobberQuote) return 'stale'
    const { runId, signal } = input
    const revision = aiFormRevision.current
    const stale = () => signal?.aborted || revision !== aiFormRevision.current
    const updatedAreas = [...quoteAreas, ...createdAiAreasRef.current.filter(created => !quoteAreas.some(area => area.id === created.id))]
    const plan = planDraft(input, updatedAreas)
    if (!plan.review.hasChanges || stale()) return 'stale'
    aiApplyRequestRef.current = true
    setIsApplyingAi(true)
    try {
      const previewNeeded = plan.areasToCreate.length > 0 && jobberQuoteLines.length > 0
      if (previewNeeded) {
        const preview = priceDraft(plan.build(updatedAreas, true))
        if (preview && !confirmExistingPrices(preview.allocated.lines)) return 'cancelled'
      }
      for (const area of plan.areasToCreate) {
        const result = await createArea(area, 'reuse')
        if (result.ok) createdAiAreasRef.current.push(result.data)
        if (stale()) return 'stale'
        if (!result.ok) throw new Error('Unable to create quote area')
        updatedAreas.push(result.data)
      }
      const next = plan.build(updatedAreas)
      const prices = priceDraft(next)
      if (!prices) {
        setAreaFormulaSelections(next.areaFormulaSelections)
        setAiDraftRunId(runId)
        setAiReviewConfirmed(false)
        setAiPriceNotice('Formula picks applied. Review the prices before saving.')
        setAiPriceNoticeSuccess(false)
        return
      }
      const { metadata, allocated } = prices
      if (!previewNeeded && !confirmExistingPrices(allocated.lines)) return 'cancelled'
      if (stale()) return 'stale'
      setQuoteAreas(sortQuoteAreas(updatedAreas.filter(area => area.active)))
      setMaterials(next.materials)
      setOptions(next.options)
      changeJobberQuoteLines(allocated.lines, true)
      setAiAppliedRows(next.aiAppliedRows)
      setAreaFormulaSelections(next.areaFormulaSelections)
      setAiLineMeta(metadata)
      setAiDraftRunId(runId)
      setAiReviewConfirmed(false)
      setAiPriceNotice([
        describeAiAllocation(allocated),
        describeAiOptions(allocated.lines, metadata),
        next.removedDuplicateCount > 0 ? `Skipped ${next.removedDuplicateCount} duplicate ${next.removedDuplicateCount === 1 ? 'line' : 'lines'}.` : '',
        next.basicTemplateApplied ? '' : 'Basic template not found.',
      ].filter(Boolean).join(' '))
      setAiPriceNoticeSuccess(allocated.result.status === 'allocated' && allocated.result.residual === '0.00')
      createdAiAreasRef.current = []
    } finally {
      aiApplyRequestRef.current = false
      setIsApplyingAi(false)
    }
  }

  function recalculateAiPrices() {
    const mainTotal = jobberQuoteLines.find(line => aiLineMeta[line.id]?.priceSource === 'allocated' && isMainTotalLine(line))
    const metadata = Object.fromEntries(Object.entries(aiLineMeta).filter(([id, entry]) => entry.priceSource !== 'allocated' || id === mainTotal?.id))
    const allocated = reallocateAiLinePrices(jobberQuoteLines, metadata, totals.payable.finalTotal,
      getAiOptionSubtotals(options, optionTotals))
    if (!confirmExistingPrices(allocated.lines)) return
    changeJobberQuoteLines(allocated.lines, true)
    setAiReviewConfirmed(false)
    setAiPriceNotice([describeAiAllocation(allocated), describeAiOptions(allocated.lines, metadata)].filter(Boolean).join(' '))
    setAiPriceNoticeSuccess(allocated.result.status === 'allocated' && allocated.result.residual === '0.00')
  }

  function applyJobberDraftToForm(draft: JobberQuoteDraft, lookup: string) {
    setJobberQuoteId(draft.jobberQuoteId)
    setJobberQuoteLookup(jobberLookupType === 'job'
      ? draft.quoteNumber.replace(/^Job #/, '')
      : getVisibleJobberQuoteLookupAfterFetch(lookup, draft.quoteNumber)
    )
    setCustomerName(draft.customerName)
    setCustomerAddress(draft.customerAddress)
    setWorkType(draft.workType)
    setCustomerType(draft.customerType)
    setJobberQuoteDraft(draft)
    setJobberRefreshMetadata(null)
    const fetchedLines = mapJobberDraftLineItemsToState(draft.productsAndServices)
    const sameQuote = draft.jobberQuoteId === jobberQuoteId
    const refreshedLines = mergePaintComparisonLinesAfterFetch(sameQuote ? jobberQuoteLines : jobberQuoteLines.map(line => line.paintComparisonKey ? { ...line, jobberLineItemId: undefined, optional: true, recommended: false, selected: false, optionalWritePolicy: 'set_true', recommendedWritePolicy: 'set_false' } : line), fetchedLines, sameQuote ? deletedJobberLineItemIds : [])
    if (!sameQuote) {
      setAiPriceNotice(aiApplyRequestRef.current || aiDraftRunId ? 'Quote changed. Review the items and prices again before applying.' : '')
      setAiPriceNoticeSuccess(false)
      setDeletedJobberLineItemIds([])
      setAiAppliedRows(undefined)
      setAiLineMeta({})
      setAiReviewConfirmed(false)
    } else {
      setAiAppliedRows(rows => rows && { ...rows, lineIds: [], optionLinks: [] })
      setAiLineMeta(meta => Object.fromEntries(Object.entries(meta).filter(([id]) => refreshedLines.some(line => line.id === id))))
    }
    setJobberQuoteLines(refreshedLines)
  }

  function applyJobberRefreshChanges() {
    if (!jobberRefreshPreview) return
    applyJobberDraftToForm(jobberRefreshPreview.draft, jobberQuoteLookup.trim())
    setJobberRefreshMetadata({
      status: jobberRefreshPreview.status,
      summary: jobberRefreshPreview.summary,
      refreshedAt: jobberRefreshPreview.refreshedAt,
    })
    setJobberRefreshPreview(null)
  }

  function keepCurrentJobberQuote() {
    setJobberRefreshPreview(null)
  }

  async function fetchJobberQuote() {
    if (!jobberEnabled) return
    const lookup = jobberQuoteLookup.trim()
    setJobberFetchError(null)
    setJobberRefreshPreview(null)
    setSavedJobberQuote(null)
    if (!lookup) {
      setJobberFetchError(`Enter a Jobber ${jobberLookupType === 'job' ? 'Job' : 'Quote'} number first.`)
      return
    }

    setIsFetchingJobberQuote(true)
    try {
      const response = await fetch(`/api/jobber/quote/${encodeURIComponent(lookup)}?type=${jobberLookupType}`)
      const payload: unknown = await response.json()
      if (!isJobberQuoteResponse(payload)) {
        setJobberFetchError('Jobber returned an unexpected response.')
        return
      }
      if (!payload.ok) {
        setJobberFetchError(payload.error)
        return
      }

      if (initialQuote) {
        const diff = diffJobberSnapshots(jobberQuoteDraft, payload.data)
        const refreshedAt = new Date().toISOString()
        setJobberRefreshMetadata({
          status: diff.status,
          summary: diff.summary,
          refreshedAt,
        })
        setJobberRefreshPreview({
          ...diff,
          draft: payload.data,
          refreshedAt,
        })
        return
      }

      applyJobberDraftToForm(payload.data, lookup)
      try {
        const saved = await findSavedQuoteForJobberQuote({ jobberQuoteId: payload.data.jobberQuoteId, quoteNumber: payload.data.quoteNumber })
        if (saved.ok && saved.data) setSavedJobberQuote({ ...saved.data, quoteNumber: payload.data.quoteNumber })
      } catch {
        // Saving checks the identity again if this advisory lookup is unavailable.
      }
    } catch {
      setJobberFetchError('Unable to fetch Jobber quote.')
    } finally {
      setIsFetchingJobberQuote(false)
    }
  }

  function saveQuote(action: QuoteSaveAction = 'local', replaceExistingQuoteId?: string, syncConfirmed = false) {
    if (aiApplyRequestRef.current) return
    if (action === 'sync' && !canSyncJobberQuote) return
    if (action === 'sync' && isAiSyncBlocked) return
    if (copyMaterialsRequestRef.current || saveRequestRef.current) return
    if (!replaceExistingQuoteId && !syncConfirmed) replacementTriggerRef.current = action === 'sync' ? syncTriggerRef.current : document.activeElement instanceof HTMLElement ? document.activeElement : null

    const input: QuoteFormSavePayloadInput = {
      aiDraftRunId: aiDraftRunId ?? undefined,
      aiReviewConfirmed: hasAiReview ? aiReviewConfirmed : undefined,
      settings, initialQuoteId: savedAiQuote?.id ?? initialQuote?.id, initialQuoteVersion: savedAiQuote?.version ?? initialQuote?.version,
      replaceExistingQuoteId,
      syncJobber: action === 'sync', customerName, customerAddress, jobberQuoteId, jobberQuoteLookup,
      jobberQuoteDraft, jobberSnapshotRefreshedAt: jobberRefreshMetadata?.refreshedAt ?? null,
      jobberSnapshotChangeStatus: jobberRefreshMetadata?.status, jobberSnapshotChangeSummary: jobberRefreshMetadata?.summary,
      deletedJobberLineItemIds, jobberQuoteLines, workType, selectedMin, selectedMax,
      areaFormulaSelections, materials, legacyLabour, options, memos, paintComparison,
    }
    const issues = getQuoteFormIssues(input)
    setFormIssues(issues)
    if (issues.length) {
      setSaveError('Check the highlighted quote fields before saving.')
      setMobileState((current) => revealQuoteUiTarget(current, issues[0]))
      return
    }
    setSaveError(null)
    if (action === 'sync' && !syncConfirmed && !replaceExistingQuoteId) {
      setSyncConfirmationTrigger(syncTriggerRef.current)
      return
    }
    saveRequestRef.current = true
    setPendingSaveAction(action)
    startTransition(async () => {
      try {
        const result = await saveQuoteFormPayload(input)

        if (result.ok) {
          setAiReviewConfirmed(false)
          if (result.data.warning && hasAiReview && !requiresOwnerReview) {
            if (result.data.savedVersion !== undefined) {
              setSavedAiQuote({ id: result.data.id, version: result.data.savedVersion })
            }
            setSaveError(result.data.warning)
            setMobileState((current) => revealQuoteUiTarget(current, { section: 'review', field: 'summary' }))
            return
          }
          clearDraft()
          isNavigatingRef.current = true
          router.push(action === 'sync' && result.data.syncStarted === false
            ? `/quotes/${result.data.id}?sync=not-started`
            : initialQuote ? quoteTargetPath : `/quotes/${result.data.id}`)
        } else {
          if (!initialQuote && result.code === 'EXISTING_QUOTE' && result.existingQuoteId) {
            setReplacement({ id: result.existingQuoteId, action })
            return
          }
          setSaveError(result.error)
          setMobileState((current) => revealQuoteUiTarget(current, { section: 'review', field: 'summary' }))
        }
      } catch (error) {
        setSaveError(getQuoteUnexpectedSaveErrorMessage(error))
        setMobileState((current) => revealQuoteUiTarget(current, { section: 'review', field: 'summary' }))
      } finally {
        setPendingSaveAction(null)
        saveRequestRef.current = false
      }
    })
  }

  const localSaveLabel = isPending && pendingSaveAction === 'local'
    ? 'Saving...'
    : initialQuote ? 'Save changes' : 'Save quote'
  const jobberSaveLabel = isPending && pendingSaveAction === 'sync'
    ? 'Saving & syncing...'
    : 'Save & Sync to Jobber'
  const mobileSaveLabel = isPending && pendingSaveAction === 'local' ? 'Saving...' : 'Save'
  const isSaveBlocked = isPending || isCopyingMaterials || isApplyingAi
  const aiReviewControl = requiresOwnerReview ? (
    <p role="status" className="pbc-bodytext basis-full max-w-64">
      AI draft waiting for owner review. Save is available; Jobber sync is locked.
    </p>
  ) : hasAiReview ? (
    <label className="pbc-ai-review-check">
      <input
        type="checkbox"
        aria-label="I reviewed the AI draft lines and prices"
        checked={aiReviewConfirmed}
        disabled={isPending}
        onChange={event => setAiReviewConfirmed(event.target.checked)}
      />
      <span>I reviewed the AI draft lines and prices</span>
    </label>
  ) : null

  return (
    <main ref={formRootRef} className="pbc-quote-form">
      <header className="pbc-topbar">
        <div className="pbc-crumb">
          <button type="button" onClick={() => requestNavigation('/quotes')}>Quotes</button>
          {Icons.arrowDown({ size: 14 })}
          <b>{initialQuote ? 'Edit Quote' : 'New Quote'}</b>
        </div>
        <div className="pbc-topbar__right">
          <button type="button" onClick={() => requestNavigation(cancelTargetPath)} disabled={isPending} className="pbc-btn pbc-btn--ghost">
            Cancel
          </button>
          {!useMobileActions ? aiReviewControl : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => saveQuote('local')}
              disabled={isSaveBlocked}
              className="pbc-btn pbc-btn--primary pbc-topbar__local-save"
            >
              {Icons.check({ size: 15 })} {localSaveLabel}
            </button>
            <button
              type="button"
              onClick={event => { syncTriggerRef.current = event.currentTarget; saveQuote('sync') }}
              disabled={isSaveBlocked || !canSyncJobberQuote || isAiSyncBlocked}
              title={isJobSource ? JOB_SOURCE_SYNC_NOTICE : requiresOwnerReview ? 'AI draft waiting for owner review.' : isAiSyncBlocked ? 'Confirm the AI draft review before syncing to Jobber.' : !jobberEnabled ? jobberNotice : canSyncJobberQuote ? 'Save app changes and update Jobber' : 'Fetch a Jobber quote before syncing'}
              className="pbc-btn pbc-btn--ghost"
            >
              {Icons.refresh({ size: 15 })} {jobberSaveLabel}
            </button>
          </div>
        </div>
      </header>

      <div className="pbc-page">
      <div className="pbc-pagehead">
        <h1>{initialQuote ? 'Edit Quote' : 'New Quote'}</h1>
        <p>Build the quote, compare formulas, and lock the final total.</p>
      </div>

      {!jobberEnabled ? (
        <p className="pbc-alert pbc-alert--warning" role="status">{jobberNotice}</p>
      ) : null}

      <QuoteWorkspaceNav activeSection={mobileState.activeSection} onSectionChange={changeWorkspaceSection} issues={formIssues} />
      {formIssues.length ? <p id="quote-field-errors" className="pbc-alert pbc-alert--danger" role="alert">{formIssues.length} field {formIssues.length === 1 ? 'needs' : 'need'} attention. {formIssues[0].message}</p> : null}
      {availableDraft ? (
        <div className={`pbc-alert pbc-alert--warning${isStaleDraft ? ' pbc-alert--stack' : ''}`}>
          <span>{isStaleDraft
            ? `This draft was made from an older version of this quote (${new Date(availableDraft.updatedAt).toLocaleString('en-AU')}). Restoring it replaces newer saved changes when you save, and may remove Jobber lines added since.`
            : `Unsaved draft found from ${new Date(availableDraft.updatedAt).toLocaleString('en-AU')}.`}</span>
          <span className="pbc-alert__actions">
            <button type="button" onClick={() => restoreDraft(availableDraft)} className="pbc-btn pbc-btn--primary pbc-btn--sm">
              {isStaleDraft ? 'Restore anyway' : 'Restore Draft'}
            </button>
            <button type="button" onClick={discardStoredDraft} className="pbc-btn pbc-btn--ghost pbc-btn--sm">
              Discard
            </button>
          </span>
        </div>
      ) : null}
      {draftMessage ? <p className="pbc-alert pbc-alert--success">{draftMessage}</p> : null}
      <details className="pbc-draft-tools">
        <summary>Draft tools</summary>
        <button type="button" onClick={clearAllLocalDrafts} className="pbc-btn pbc-btn--ghost pbc-btn--sm">
          Clear local drafts
        </button>
      </details>

      <div className="pbc-editgrid pbc-quote-workspace">
        <section id="quote-workspace-details" className="pbc-workspace pbc-quote-workspace-section" data-workspace-section="details" data-active={mobileState.activeSection === 'details'} tabIndex={-1} aria-label="Details">
          <CustomerPanel
            customerName={customerName}
            customerAddress={customerAddress}
            jobberLookupType={jobberLookupType}
            jobberQuoteId={jobberQuoteLookup}
            workType={workType}
            customerType={customerType}
            onCustomerNameChange={setCustomerName}
            onCustomerAddressChange={setCustomerAddress}
            onJobberLookupTypeChange={setJobberLookupType}
            onJobberQuoteIdChange={setJobberQuoteLookup}
            onFetchJobberQuote={fetchJobberQuote}
            onEditPublicQuote={() => changeWorkspaceSection('public')}
            onApplyJobberRefreshChanges={applyJobberRefreshChanges}
            onKeepCurrentJobberQuote={keepCurrentJobberQuote}
            onWorkTypeChange={setWorkType}
            isFetchingJobberQuote={isFetchingJobberQuote}
            jobberFetchError={jobberFetchError}
            jobberQuoteDraft={jobberQuoteDraft}
            jobberActionMode={initialQuote ? 'refresh' : 'fetch'}
            jobberRefreshPreview={jobberRefreshPreview}
            jobberEnabled={jobberEnabled}
            jobberNotice={jobberNotice}
          />
          {isJobSource ? <p role="status" className="pbc-alert pbc-alert--warning">{JOB_SOURCE_SYNC_NOTICE}</p> : null}
          {!initialQuote && savedJobberQuote ? (
            <div role="alert" className="pbc-alert pbc-alert--warning pbc-alert--stack">
              <span>{savedJobberQuote.inTrash
                ? 'A quote for this Jobber quote is in Trash. Restore it before saving.'
                : `A saved quote already exists for Jobber quote ${savedJobberQuote.quoteNumber}. Saving here would replace its materials, options and memos.`}</span>
              <span className="pbc-alert__actions">
                <button type="button" className="pbc-btn pbc-btn--ghost pbc-btn--sm" onClick={() => requestNavigation(savedJobberQuote.inTrash ? '/quotes/trash' : `/quotes/${savedJobberQuote.id}`)}>
                  {savedJobberQuote.inTrash ? 'Open Trash' : 'Open saved quote'}
                </button>
              </span>
            </div>
          ) : null}
          {aiAvailability.enabled || aiAvailability.reason !== 'not_allowed' ? <AiDraftPanel
            availability={aiAvailability}
            hasActiveKnowledge={hasActiveAiKnowledge}
            jobberContext={aiJobberContext}
            photoLookup={jobberQuoteDraft ? { quoteNumber: jobberQuoteDraft.quoteNumber, address: customerAddress } : null}
            key={jobberQuoteId}
            onReview={input => planDraft(input).review}
            appliedRunId={aiDraftRunId}
            onApply={applyAiDraft}
            onReallocate={recalculateAiPrices}
          /> : null}
          {aiPriceNotice ? <p className={`pbc-alert ${aiPriceNoticeSuccess ? 'pbc-alert--success' : 'pbc-alert--warning'}`} role="status" aria-live="polite">{aiPriceNotice}</p> : null}
        </section>
        <section id="quote-workspace-public" className="pbc-workspace pbc-quote-workspace-section" data-workspace-section="public" data-active={mobileState.activeSection === 'public'} tabIndex={-1} aria-label="Public quote">
          <JobberProductServiceEditor
            editingLineId={mobileState.editingPublicLineId}
            onEditingLineChange={(id) => setMobileState((current) => ({ ...current, editingPublicLineId: id }))}
            value={jobberQuoteLines}
            productServices={productServices}
            templates={quoteLineTemplates}
            onChange={changeJobberQuoteLines}
          />
        </section>
        <section id="quote-workspace-work" className="pbc-workspace pbc-quote-workspace-section" data-workspace-section="work" data-active={mobileState.activeSection === 'work'} tabIndex={-1} aria-label="Work and materials">
          <JobberOptionImport
            candidates={jobberOptionCandidates}
            existingOptions={options}
            onImportCandidate={importJobberOptionCandidate}
          />
          <MaterialsPanel
            onTimberRoleChange={changeTimberRole}
            onViewComparison={viewPaintComparison}
            activeScope={mobileState.activeMainScope}
            onActiveScopeChange={(scope) => setMobileState((current) => ({ ...current, activeMainScope: scope }))}
            editingItemId={mobileState.editingMainMaterialId}
            onEditingItemChange={(id) => setMobileState((current) => ({ ...current, editingMainMaterialId: id }))}
            onReview={() => changeWorkspaceSection('review')}
            materials={materials}
            areas={quoteAreas}
            areaBreakdown={totals.areaBreakdown}
            areaFormulaSelections={areaFormulaSelections}
            onAdd={addMaterial}
            onChange={changeMaterial}
            onRemove={removeMaterial}
            onReorder={setMaterials}
            onCreateArea={createQuoteArea}
            onAreaFormulaSelectionChange={changeAreaFormulaSelection}
          />
          <p className="sr-only" role="status" aria-live="polite">{timberAnnouncement}</p>
          {paintComparison ? <PaintComparisonPanel
            materials={materials} comparison={paintComparison} settings={settings} selectedMin={selectedMin} selectedMax={selectedMax} areaFormulaSelections={areaFormulaSelections} lines={jobberQuoteLines}
            onChange={setPaintComparison}
            onApply={amount => changeJobberQuoteLines(applyPaintComparisonLine(jobberQuoteLines, paintComparison.key, amount, () => createClientId('paint-line')))}
            onRemoveOptional={() => changeJobberQuoteLines(jobberQuoteLines.filter(line => line.paintComparisonKey !== paintComparison.key))}
            onRemoveComparison={() => { changeJobberQuoteLines(jobberQuoteLines.filter(line => line.paintComparisonKey !== paintComparison.key)); setMaterials(current => current.map(item => ({ ...item, timberRole: 'none' }))); setPaintComparison(null) }}
            onEditMain={item => setMobileState(current => revealQuoteUiTarget(current, { section: 'work', entityId: item.id, scope: item.areaScope ?? 'unassigned', field: 'name' }))}
            onViewFormulas={() => setMobileState(current => ({ ...current, activeMainScope: 'interior', focusTarget: { section: 'review', field: 'section' } }))}
            onExcludeMaterial={item => changeTimberRole(item, 'none')}
            onReturnToInterior={item => { const area = quoteAreas.find(area => area.scope === 'interior'); changeMaterial({ ...item, areaScope: 'interior', areaId: area?.id, areaName: area?.name }) }}
          /> : null}
          <QuoteOptionsPanel
            expandedOptionId={mobileState.expandedOptionId}
            onExpandedOptionChange={(id) => setMobileState((current) => ({ ...current, expandedOptionId: id }))}
            expandedOptionIds={mobileState.expandedOptionIds}
            onExpandedOptionIdsChange={(ids) => setMobileState((current) => ({ ...current, expandedOptionIds: ids }))}
            optionScopes={mobileState.optionScopes}
            onOptionScopeChange={(id, scope) => setMobileState((current) => ({ ...current, optionScopes: { ...current.optionScopes, [id]: scope } }))}
            editingOptionMaterial={mobileState.editingOptionMaterial}
            onEditingOptionMaterialChange={(value) => setMobileState((current) => ({ ...current, editingOptionMaterial: value }))}
            options={options}
            optionTotals={optionPanelTotals}
            areas={quoteAreas}
            canCopyMaterials={canCopyMaterials}
            isCopyingMaterials={isCopyingMaterials}
            copyMaterialsError={copyMaterialsError}
            onCopyMaterials={copyMaterialsToOption}
            onAddOption={addOption}
            onChangeOption={changeOption}
            onUpdateOption={(id, update) => {
              protectOption(id)
              setOptions((current) => current.map((option) => option.id === id ? update(option) : option))
            }}
            onReorderOptionMaterials={reorderOptionMaterials}
            onRemoveOption={removeOption}
            onCreateArea={createQuoteArea}
          />
        </section>

        <aside className="pbc-calcstack pbc-quote-workspace-section" data-workspace-section="review" data-active="true" tabIndex={-1} aria-label="Review">
          {saveError ? <div role="alert" tabIndex={-1} data-error-key="review:form:summary" className="pbc-alert pbc-alert--danger">{saveError}</div> : null}
          <FinalSummary
            payable={totals.payable}
            labourTotal={totals.subtotalLabour}
            materialTotal={totals.payableMaterial}
            areaBreakdown={totals.areaBreakdown}
            jobberFinancialSummary={jobberQuoteDraft && !jobberQuoteDraft.jobExpensesError ? jobberQuoteDraft.financialSummary : null}
          />
          <OptionTotalsSummary options={optionSummaryItems} />
          <section className="pbc-card pbc-card--pad">
            <h2 className="pbc-paneltitle">Review formulas</h2>
            <div className="pbc-toggle" aria-label="Formula area">
              {AREA_SCOPES.map((scope) => <button key={scope} type="button" aria-pressed={mobileState.activeMainScope === scope} className={mobileState.activeMainScope === scope ? 'is-on' : ''} onClick={() => setMobileState((current) => ({ ...current, activeMainScope: scope }))}>{AREA_SCOPE_LABELS[scope]}</button>)}
            </div>
            {mobileState.activeMainScope === 'unassigned' ? <button type="button" className="pbc-btn pbc-btn--ghost" onClick={() => changeWorkspaceSection('work')}>Assign material areas to review formulas</button> : <FormulaResults
              title={`${AREA_SCOPE_LABELS[mobileState.activeMainScope]} Formula Results`}
              results={totals.areaBreakdown[mobileState.activeMainScope].results}
              selectedMin={areaFormulaSelections[mobileState.activeMainScope].selectedMin}
              selectedMax={areaFormulaSelections[mobileState.activeMainScope].selectedMax}
              onSelectedMinChange={(value) => { if (mobileState.activeMainScope !== 'unassigned') changeAreaFormulaSelection(mobileState.activeMainScope, 'selectedMin', value) }}
              onSelectedMaxChange={(value) => { if (mobileState.activeMainScope !== 'unassigned') changeAreaFormulaSelection(mobileState.activeMainScope, 'selectedMax', value) }}
              namePrefix={`materials-${mobileState.activeMainScope}`}
            />}
          </section>
          <section className="pbc-card pbc-card--pad pbc-calcpanel">
            <h2 className="pbc-paneltitle">Calculation</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="pbc-ministat">
                <span>Total Working Days</span>
                <b className="mono">{totals.totalWorkingDays.toFixed(2)}</b>
              </div>
              <div className="pbc-ministat">
                <span>Total Labour Days</span>
                <b className="mono">{totals.totalLabourPerDay.toFixed(2)}</b>
              </div>
            </div>
            {totals.totalWorkingDays.gt(365) ? <p className="text-sm text-[var(--warning)]">Over 365 days - double check.</p> : null}
          </section>

          {shouldShowJobberSyncPreview ? <JobberSyncPreviewCard preview={jobberSyncPreview} /> : null}
          <details className="pbc-quote-memos"><summary>Internal memos · {memos.length}</summary><QuoteMemosPanel memos={memos} onAddMemo={addMemo} onChangeMemo={changeMemo} onRemoveMemo={removeMemo} /></details>
        </aside>
      </div>
      <div className={`pbc-mobile-totalbar pbc-mobile-totalbar--workspace${hasAiReview ? ' pbc-mobile-totalbar--ai-review' : ''}`}>
        {useMobileActions ? aiReviewControl : null}
        <button type="button" className="pbc-totalbar-review" aria-label="Review totals" onClick={() => changeWorkspaceSection('review')}>
          <span>Final subtotal</span>
          <b className="mono">${totals.payable.subtotal.toFixed(2)}</b>
          <span>Inc GST ${totals.payable.finalTotal.toFixed(2)}</span>
        </button>
        <button type="button" onClick={() => saveQuote('local')} disabled={isSaveBlocked} className="pbc-btn pbc-btn--primary pbc-btn--sm">
          {Icons.check({ size: 14 })} {mobileSaveLabel}
        </button>
        <button type="button" onClick={event => { syncTriggerRef.current = event.currentTarget; saveQuote('sync') }} disabled={isSaveBlocked || !canSyncJobberQuote || isAiSyncBlocked} title={isJobSource ? JOB_SOURCE_SYNC_NOTICE : requiresOwnerReview ? 'AI draft waiting for owner review.' : isAiSyncBlocked ? 'Confirm the AI draft review before syncing to Jobber.' : !jobberEnabled ? jobberNotice : undefined} aria-label={jobberSaveLabel} className="pbc-btn pbc-btn--ghost pbc-btn--sm">
          {isPending && pendingSaveAction === 'sync' ? 'Syncing...' : 'Save & Sync'}
        </button>
      </div>
      {syncConfirmationTrigger ? <JobberSyncConfirmDialog
        plan={jobberSyncPlan}
        preview={jobberSyncPreview}
        basis={totals.payable.basis}
        unassigned={totals.areaBreakdown.unassigned}
        isEditMode={Boolean(initialQuote)}
        returnFocusTo={syncConfirmationTrigger}
        onCancel={() => setSyncConfirmationTrigger(null)}
        onConfirm={() => { setSyncConfirmationTrigger(null); saveQuote('sync', undefined, true) }}
      /> : null}
      {replacement ? (
        <div className="pbc-dialogbackdrop" role="presentation">
          <div role="dialog" aria-modal="true" aria-labelledby="replace-quote-title" aria-describedby="replace-quote-description" className="pbc-dialog"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setReplacement(null)
              if (event.key === 'Tab') {
                event.preventDefault()
                const buttons = [replacementCancelRef.current, replacementOpenRef.current, replacementConfirmRef.current]
                const index = buttons.findIndex(button => button === document.activeElement)
                buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus?.()
              }
            }}
          >
            <h2 id="replace-quote-title">Replace the saved quote?</h2>
            <p id="replace-quote-description">A saved quote already exists for this Jobber quote. Replacing it overwrites its materials, options, public lines and memos with what is on this screen. This cannot be undone.</p>
            <div className="pbc-dialog__actions">
              <button ref={replacementCancelRef} type="button" className="pbc-btn pbc-btn--ghost" onClick={() => setReplacement(null)}>Cancel</button>
              <button ref={replacementOpenRef} type="button" className="pbc-btn pbc-btn--ghost" onClick={() => { setReplacement(null); requestNavigation(`/quotes/${replacement.id}`) }}>Open saved quote</button>
              <button ref={replacementConfirmRef} type="button" className="pbc-btn pbc-btn--danger" onClick={() => { setReplacement(null); saveQuote(replacement.action, replacement.id) }}>Replace saved quote</button>
            </div>
          </div>
        </div>
      ) : null}
      {pendingNavigation ? (
        <div className="pbc-dialogbackdrop">
          <div role="dialog" aria-modal="true" aria-labelledby="leave-dialog-title" aria-describedby="leave-dialog-description" className="pbc-dialog">
            <h2 id="leave-dialog-title">Save draft before leaving?</h2>
            <p id="leave-dialog-description">You have unsaved quote changes. Save a local draft so this quote can be restored when you return.</p>
            <div className="pbc-dialog__actions">
              <button type="button" onClick={() => setPendingNavigation(null)} className="pbc-btn pbc-btn--ghost">
                Cancel
              </button>
              <button type="button" onClick={leaveWithoutDraft} className="pbc-btn pbc-btn--danger">
                Leave without draft
              </button>
              <button type="button" onClick={saveDraftAndLeave} className="pbc-btn pbc-btn--primary">
                Save draft
              </button>
            </div>
          </div>
        </div>
      ) : null}
      </div>
    </main>
  )
}
