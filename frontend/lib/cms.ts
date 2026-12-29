import defaultContent from '@/content/landing-default.json'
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

export async function getLandingCMSContent(): Promise<LandingCMSContent> {
  const fallback = getDefaultLandingContent()

  // 1. Read authoritative CMS content from Supabase (whitelisting only public fields)
  try {
    const admin = getSuperAdminServiceClient()
    const { data, error } = await admin
      .from('landing_cms_content')
      .select('content, updated_at, updated_by')
      .eq('id', 'default')
      .maybeSingle()

    if (!error && data?.content && typeof data.content === 'object') {
      return stripEmDash({
        ...fallback,
        ...pickAllowedCMSFields(data.content as Record<string, unknown>),
        updatedAt: data.updated_at,
        updatedBy: data.updated_by,
      })
    }
  } catch {
    // Fallback to static default if database unavailable
  }

  // 2. Fallback to factory default (avoid reading mutable disk JSON on serverless)
  return stripEmDash(fallback)
}

export async function saveLandingCMSContent(
  content: LandingCMSContent,
  userId?: string | null
): Promise<{ success: boolean; data: LandingCMSContent; error?: string }> {
  const cleanFields = pickAllowedCMSFields(content as unknown as Record<string, unknown>)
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
): Promise<{ success: boolean; data: LandingCMSContent }> {
  const factory = getDefaultLandingContent()
  return await saveLandingCMSContent(factory, userId)
}

export async function getPublicSubscriptionPlans(): Promise<PublicSubscriptionPlan[]> {
  try {
    const admin = getSuperAdminServiceClient()
    const { data, error } = await admin
      .from('subscription_plans')
      .select('id, name, description, price, duration_days, max_users, features')
      .eq('is_active', true)
      .order('price', { ascending: true })

    if (error || !Array.isArray(data)) return []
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
  } catch {
    return []
  }
}
