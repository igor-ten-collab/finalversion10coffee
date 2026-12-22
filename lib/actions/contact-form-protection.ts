import { headers } from "next/headers"

export type ContactFormKind = "service" | "training"

const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000
const MAX_REQUESTS_PER_IP = 5
const MAX_REQUESTS_PER_EMAIL = 3
const MIN_FORM_FILL_MS = 2 * 1000
const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000

type RateLimitInput = {
  form: ContactFormKind
  ip: string | null
  email: string | null
  now?: number
}

export function isContactFormTimingValid(value: string, now = Date.now()): boolean {
  if (!/^\d+$/.test(value)) return false
  const startedAt = Number(value)
  if (!Number.isSafeInteger(startedAt)) return false
  const elapsed = now - startedAt
  return elapsed >= MIN_FORM_FILL_MS && elapsed <= MAX_FORM_AGE_MS
}

export function createContactFormRateLimiter() {
  const attempts = new Map<string, number[]>()

  function recentAttempts(key: string, now: number) {
    return (attempts.get(key) ?? []).filter(timestamp => now - timestamp < RATE_LIMIT_WINDOW_MS)
  }

  return {
    check({ form, ip, email, now = Date.now() }: RateLimitInput): boolean {
      const buckets = [
        ip ? { key: `${form}:ip:${ip}`, limit: MAX_REQUESTS_PER_IP } : null,
        email ? { key: `${form}:email:${email}`, limit: MAX_REQUESTS_PER_EMAIL } : null,
      ].filter((bucket): bucket is { key: string; limit: number } => bucket !== null)

      const recent = buckets.map(bucket => ({ ...bucket, timestamps: recentAttempts(bucket.key, now) }))
      if (recent.some(bucket => bucket.timestamps.length >= bucket.limit)) return false

      for (const bucket of recent) attempts.set(bucket.key, [...bucket.timestamps, now])

      if (attempts.size > 1000) {
        for (const [key] of attempts) {
          const timestamps = recentAttempts(key, now)
          if (timestamps.length === 0) attempts.delete(key)
          else attempts.set(key, timestamps)
        }
      }

      return true
    },
  }
}

const globalForContactForms = globalThis as unknown as {
  contactFormRateLimiter?: ReturnType<typeof createContactFormRateLimiter>
}

const contactFormRateLimiter = globalForContactForms.contactFormRateLimiter
  ??= createContactFormRateLimiter()

export async function allowContactFormSubmission(form: ContactFormKind, email: string): Promise<boolean> {
  const requestHeaders = await headers()
  const forwardedIp = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim()
  const realIp = requestHeaders.get("x-real-ip")?.trim()
  const normalizedEmail = email.trim().toLowerCase() || null

  return contactFormRateLimiter.check({
    form,
    ip: forwardedIp || realIp || null,
    email: normalizedEmail,
  })
}
