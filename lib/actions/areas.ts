'use server'

import { revalidatePath } from 'next/cache'
import { safeErrorMessage } from './action-error'
import { areaDeleteSchema, areaSchema, areaUpdateSchema, type AreaInput } from '@/lib/validators'
import { requireRole } from '@/lib/security/require-app-user'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/supabase/types'
import type { AreaRecord } from '@/lib/areas/types'
import type { ActionResult } from './types'
import { isDevNoAuthMode } from './types'

type AreaRow = Database['public']['Tables']['quote_areas']['Row']

function rowToArea(row: AreaRow): AreaRecord {
  return {
    id: row.id,
    scope: row.scope,
    name: row.name,
    active: row.active,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function revalidateAreaConsumers(): void {
  revalidatePath('/settings')
  revalidatePath('/quotes/new')
}

export async function listAreas(): Promise<ActionResult<AreaRecord[]>> {
  if (isDevNoAuthMode()) {
    const { listDevAreas } = await import('@/lib/dev-data')
    return { ok: true, data: listDevAreas() }
  }

  try {
    const allowedUser = await requireRole('admin')
    if (!allowedUser.ok) return allowedUser

    const supabase = await createClient()
    const { data, error } = await supabase
      .from('quote_areas')
      .select('*')
      .eq('active', true)
      .order('scope', { ascending: true })
      .order('position', { ascending: true })
      .order('name', { ascending: true })

    if (error) return { ok: false, error: safeErrorMessage(error, 'areas.listAreas') }
    return { ok: true, data: data.map(rowToArea) }
  } catch (error) {
    return { ok: false, error: safeErrorMessage(error, 'areas.listAreas') }
  }
}

async function findMatchingArea(supabase: Awaited<ReturnType<typeof createClient>>, area: AreaInput): Promise<AreaRecord | null> {
  const literalName = area.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const { data, error } = await supabase.from('quote_areas').select('*')
    .eq('scope', area.scope).regexIMatch('name', `^[[:space:]]*${literalName}[[:space:]]*$`)
    .order('active', { ascending: false }).order('id').limit(1).maybeSingle()
  if (error) throw error
  return data ? rowToArea(data) : null
}

export async function createArea(input: unknown, onDuplicate: 'reject' | 'reuse' = 'reject'): Promise<ActionResult<AreaRecord>> {
  const parsed = areaSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message }
  }

  if (isDevNoAuthMode()) {
    const { createDevArea } = await import('@/lib/dev-data')
    const area = createDevArea(parsed.data)
    revalidateAreaConsumers()
    return { ok: true, data: area }
  }

  try {
    const allowedUser = await requireRole('admin')
    if (!allowedUser.ok) return allowedUser

    const supabase = await createClient()
    if (onDuplicate === 'reuse') {
      const existing = await findMatchingArea(supabase, parsed.data)
      if (existing) return { ok: true, data: existing }
    }
    const { data, error } = await supabase
      .from('quote_areas')
      .insert({
        scope: parsed.data.scope,
        name: parsed.data.name,
        active: true,
        position: 0,
      })
      .select('*')
      .single()

    if (onDuplicate === 'reuse' && error?.code === '23505') {
      // Another request may have created this area after the lookup.
      const existing = await findMatchingArea(supabase, parsed.data)
      if (existing) return { ok: true, data: existing }
    }
    if (error) return { ok: false, error: safeErrorMessage(error, 'areas.createArea') }
    revalidateAreaConsumers()
    return { ok: true, data: rowToArea(data) }
  } catch (error) {
    return { ok: false, error: safeErrorMessage(error, 'areas.createArea') }
  }
}

export async function updateArea(input: unknown): Promise<ActionResult<AreaRecord>> {
  const parsed = areaUpdateSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message }
  }

  if (isDevNoAuthMode()) {
    const { updateDevArea } = await import('@/lib/dev-data')
    const area = updateDevArea(parsed.data)
    if (!area) return { ok: false, error: 'Area not found' }
    revalidateAreaConsumers()
    return { ok: true, data: area }
  }

  try {
    const allowedUser = await requireRole('admin')
    if (!allowedUser.ok) return allowedUser

    const supabase = await createClient()
    const { data, error } = await supabase
      .from('quote_areas')
      .update({
        scope: parsed.data.scope,
        name: parsed.data.name,
        active: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('*')
      .single()

    if (error) return { ok: false, error: safeErrorMessage(error, 'areas.updateArea') }
    revalidateAreaConsumers()
    return { ok: true, data: rowToArea(data) }
  } catch (error) {
    return { ok: false, error: safeErrorMessage(error, 'areas.updateArea') }
  }
}

export async function deleteArea(input: unknown): Promise<ActionResult<AreaRecord>> {
  const parsed = areaDeleteSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message }
  }

  if (isDevNoAuthMode()) {
    const { deleteDevArea } = await import('@/lib/dev-data')
    const area = deleteDevArea(parsed.data.id)
    if (!area) return { ok: false, error: 'Area not found' }
    revalidateAreaConsumers()
    return { ok: true, data: area }
  }

  try {
    const allowedUser = await requireRole('admin')
    if (!allowedUser.ok) return allowedUser

    const supabase = await createClient()
    const { data, error } = await supabase
      .from('quote_areas')
      .update({
        active: false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('*')
      .single()

    if (error) return { ok: false, error: safeErrorMessage(error, 'areas.deleteArea') }
    revalidateAreaConsumers()
    return { ok: true, data: rowToArea(data) }
  } catch (error) {
    return { ok: false, error: safeErrorMessage(error, 'areas.deleteArea') }
  }
}
