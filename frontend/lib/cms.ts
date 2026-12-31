import defaultContent from '@/content/landing-default.json'
import { tryGetSupabaseAdminClient } from '@backend/index'
import { getSuperAdminServiceClient } from '@/lib/supabase/super-admin'

export interface HeroContent {
  eyebrow: string
  badge: string
  title: string
  titleHighlight: string
  description: string
  ctaText: string
  ctaSecondaryText: string
  trustNote: string
}

export interface FeatureItem {
  number?: string
  icon: string
  label?: string
  title: string
  description: string
  tone: 'blue' | 'purple' | 'green' | 'orange' | 'cyan' | 'pink'
  detail?: string
}

export interface AIInsightContent {
  eyebrow: string
  title: string
  titleHighlight: string
  description: string
  checklist: string[]
}

export interface StepItem {
  number: string
  icon: string
  label: string
  title: string
  description: string
  detail: string
}

export interface ContactContent {
  whatsappNumber: string
  whatsappMessage: string
  eyebrow: string
  heading: string
  description: string
  buttonText: string
}

export interface TrialBannerContent {
  pill: string
  title: string
  titleHighlight: string
  description: string
  ctaText: string
  footnote: string
}

export interface FAQItem {
  question: string
  answer: string
}

export interface PackageItem {
  id?: string
  name: string
  description: string
  priceLabel: string
  priceSublabel: string
  featured?: boolean
  badge?: string
  features: string[]
}

export interface PublicSubscriptionPlan {
  id: string
  name: string
  description: string
  price: number
  duration_days: number
  max_users: number
  features: string[]
}

export interface PricingSectionContent {
  eyebrow: string
  title: string
  titleHighlight: string
  description: string
  buttonText: string
  packages: PackageItem[]
}

export interface FooterContent {
  tagline: string
  copyright: string
}

export interface LandingCMSContent {
  hero: HeroContent
  features: FeatureItem[]
  aiInsight: AIInsightContent
  steps: StepItem[]
  contact: ContactContent
  trialBanner: TrialBannerContent
  pricing: PricingSectionContent
  faqs: FAQItem[]
  footer: FooterContent
  updatedAt?: string
  updatedBy?: string
}

export function getDefaultLandingContent(): LandingCMSContent {
  return JSON.parse(JSON.stringify(defaultContent)) as LandingCMSContent
}

function pickAllowedCMSFields(raw: Record<string, unknown>): Partial<LandingCMSContent> {
  const allowed: Partial<LandingCMSContent> = {}
  if (raw.hero && typeof raw.hero === 'object') allowed.hero = raw.hero as HeroContent
  if (Array.isArray(raw.features)) allowed.features = raw.features as FeatureItem[]
  if (raw.aiInsight && typeof raw.aiInsight === 'object') allowed.aiInsight = raw.aiInsight as AIInsightContent
  if (Array.isArray(raw.steps)) allowed.steps = raw.steps as StepItem[]
  if (raw.contact && typeof raw.contact === 'object') allowed.contact = raw.contact as ContactContent
  if (raw.trialBanner && typeof raw.trialBanner === 'object') allowed.trialBanner = raw.trialBanner as TrialBannerContent
  if (raw.pricing && typeof raw.pricing === 'object') allowed.pricing = raw.pricing as PricingSectionContent
  if (Array.isArray(raw.faqs)) allowed.faqs = raw.faqs as FAQItem[]
  if (raw.footer && typeof raw.footer === 'object') allowed.footer = raw.footer as FooterContent
  return allowed
}

function stripEmDash<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/(\S)[ \t]*\u2014[ \t]*(\S)/g, '$1, $2').replace(/\u2014/g, '').trim() as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripEmDash(item)) as T
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = stripEmDash(v)
    }
    return out as T
  }
  return value
}

const MAX_CMS_BYTES = 100_000

function isValidString(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.length <= maxLen
}

function validateCMSSchema(raw: Record<string, unknown>): string | null {
  try {
    if (JSON.stringify(raw).length > MAX_CMS_BYTES) {
      return 'Ukuran data CMS melebihi batas maksimal 100KB.'
    }
  } catch {
    return 'Format data CMS tidak valid.'
  }

  if (raw.hero !== undefined) {
    if (!raw.hero || typeof raw.hero !== 'object' || Array.isArray(raw.hero)) return 'Data Hero tidak valid.'
    const hero = raw.hero as Record<string, unknown>
    for (const key of ['eyebrow', 'badge', 'title', 'titleHighlight', 'description', 'ctaText', 'ctaSecondaryText', 'trustNote']) {
      if (hero[key] !== undefined && !isValidString(hero[key], 1000)) return `Field hero.${key} tidak valid.`
    }
  }
  if (raw.features !== undefined) {
    if (!Array.isArray(raw.features) || raw.features.length > 20) return 'Daftar fitur maksimal 20 item.'
    for (const item of raw.features) {
      if (!item || typeof item !== 'object' || !isValidString((item as Record<string, unknown>).title, 200) || !isValidString((item as Record<string, unknown>).description, 1000)) {
        return 'Item fitur tidak valid.'
      }
    }
  }
  if (raw.steps !== undefined) {
    if (!Array.isArray(raw.steps) || raw.steps.length > 20) return 'Daftar langkah maksimal 20 item.'
  }
  if (raw.faqs !== undefined) {
    if (!Array.isArray(raw.faqs) || raw.faqs.length > 50) return 'Daftar FAQ maksimal 50 item.'
    for (const item of raw.faqs) {
      if (!item || typeof item !== 'object' || !isValidString((item as Record<string, unknown>).question, 500) || !isValidString((item as Record<string, unknown>).answer, 2000)) {
        return 'Item FAQ tidak valid.'
      }
    }
  }
  if (raw.contact !== undefined) {
    if (!raw.contact || typeof raw.contact !== 'object' || Array.isArray(raw.contact)) return 'Data kontak tidak valid.'
    const contact = raw.contact as Record<string, unknown>
    if (contact.whatsappNumber !== undefined && (typeof contact.whatsappNumber !== 'string' || contact.whatsappNumber.length > 25)) {
      return 'Nomor WhatsApp tidak valid.'
    }
  }
  if (raw.pricing !== undefined) {
    if (!raw.pricing || typeof raw.pricing !== 'object' || Array.isArray(raw.pricing)) return 'Data pricing tidak valid.'
    const pricing = raw.pricing as Record<string, unknown>
    if (pricing.packages !== undefined && (!Array.isArray(pricing.packages) || pricing.packages.length > 10)) {
      return 'Daftar paket maksimal 10 item.'
    }
  }
  return null
}

export async function getLandingCMSContent(includeMeta = false): Promise<LandingCMSContent> {
  const fallback = getDefaultLandingContent()

  // 1. Read authoritative CMS content from Supabase (whitelisting only public fields)
  const admin = tryGetSupabaseAdminClient()
  if (admin) {
    try {
      const { data, error } = await admin
        .from('landing_cms_content')
        .select('content, updated_at, updated_by')
        .eq('id', 'default')
        .maybeSingle()

      if (error) {
        console.error('Supabase landing_cms_content read error:', error.message)
      } else if (data?.content && typeof data.content === 'object') {
        const merged = stripEmDash({
          ...fallback,
          ...pickAllowedCMSFields(data.content as Record<string, unknown>),
          updatedAt: data.updated_at,
          ...(includeMeta ? { updatedBy: data.updated_by } : {}),
        })
        if (!includeMeta) {
          delete merged.updatedBy
        }
        return merged
      }
    } catch (err) {
      console.error('Supabase landing_cms_content connection error:', err)
    }
  }

  // 2. Fallback to factory default (avoid reading mutable disk JSON on serverless)
  const clean = stripEmDash(fallback)
  if (!includeMeta) delete clean.updatedBy
  return clean
}

export async function saveLandingCMSContent(
  content: LandingCMSContent,
  userId?: string | null
): Promise<{ success: boolean; data: LandingCMSContent; error?: string }> {
  const cleanFields = pickAllowedCMSFields(content as unknown as Record<string, unknown>)
  const validationError = validateCMSSchema(cleanFields as unknown as Record<string, unknown>)
  if (validationError) {
    return { success: false, data: getDefaultLandingContent(), error: validationError }
  }

  const payload: LandingCMSContent = {
    ...getDefaultLandingContent(),
    ...cleanFields,
    updatedAt: new Date().toISOString(),
    updatedBy: userId || 'super_admin',
  }

  try {
    const admin = getSuperAdminServiceClient()
    const { error } = await admin
      .from('landing_cms_content')
      .upsert({
        id: 'default',
        content: payload,
        updated_by: userId || null,
        updated_at: payload.updatedAt,
      })

    if (error) {
      console.error('Supabase landing_cms_content upsert error:', error.message)
      return { success: false, data: payload, error: 'Gagal menyimpan konten CMS ke database.' }
    }

    return { success: true, data: payload }
  } catch (dbErr) {
    console.error('Supabase landing_cms_content connection error:', dbErr)
    return { success: false, data: payload, error: 'Koneksi ke database CMS gagal.' }
  }
}

export async function resetLandingCMSContent(
  userId?: string | null
): Promise<{ success: boolean; data: LandingCMSContent; error?: string }> {
  const factory = getDefaultLandingContent()
  return await saveLandingCMSContent(factory, userId)
}

export async function getPublicSubscriptionPlans(): Promise<PublicSubscriptionPlan[]> {
  const admin = tryGetSupabaseAdminClient()
  if (!admin) return []

  try {
    const { data, error } = await admin
      .from('subscription_plans')
      .select('id, name, description, price, duration_days, max_users, features')
      .eq('is_active', true)
      .order('price', { ascending: true })

    if (error) {
      console.error('getPublicSubscriptionPlans error:', error.message)
      return []
    }
    if (!Array.isArray(data)) return []
    return stripEmDash(
      data.map((plan) => ({
        id: String(plan.id),
        name: String(plan.name ?? ''),
        description: String(plan.description ?? ''),
        price: Number(plan.price ?? 0),
        duration_days: Number(plan.duration_days ?? 30),
        max_users: Number(plan.max_users ?? 1),
        features: Array.isArray(plan.features) ? plan.features.map(String) : [],
      }))
    )
  } catch (err) {
    console.error('getPublicSubscriptionPlans connection error:', err)
    return []
  }
}
