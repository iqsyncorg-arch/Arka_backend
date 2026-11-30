import bcrypt from "bcryptjs"

/** 4-digit parent-app login PIN (1000–9999). */
export function generateStudentPin(): string {
  return String(Math.floor(1000 + Math.random() * 9000))
}

export function ensureStudentPin(raw?: string | null): string {
  const pin = String(raw || "").trim()
  if (/^\d{4}$/.test(pin)) return pin
  return generateStudentPin()
}

export function isPlainPin(value?: string | null): boolean {
  return /^\d{4}$/.test(String(value || "").trim())
}

export function isHashedPin(value?: string | null): boolean {
  const v = String(value || "").trim()
  return /^\$2[aby]?\$\d{2}\$/.test(v)
}

export async function hashStudentPin(pin: string): Promise<string> {
  const normalized = ensureStudentPin(pin)
  return bcrypt.hash(normalized, 12)
}

/**
 * Verifies a candidate PIN against stored pin/password.
 * Supports legacy plaintext 4-digit values and bcrypt hashes.
 */
export async function verifyStudentPin(
  candidate: string,
  storedPin?: string | null,
  storedPassword?: string | null
): Promise<boolean> {
  const pin = String(candidate || "").trim()
  if (!/^\d{4}$/.test(pin)) return false

  const values = [storedPin, storedPassword]
    .map((v) => String(v || "").trim())
    .filter(Boolean)

  for (const stored of values) {
    if (isPlainPin(stored) && stored === pin) return true
    if (isHashedPin(stored)) {
      try {
        if (await bcrypt.compare(pin, stored)) return true
      } catch {
        // ignore malformed hash
      }
    }
  }
  return false
}

/** Persist PIN as bcrypt hash in both pin and password fields. */
export async function setHashedPinFields(
  target: { pin?: string; password?: string; save?: () => Promise<unknown> } | Record<string, unknown>,
  plainPin: string
): Promise<string> {
  const hash = await hashStudentPin(plainPin)
  ;(target as any).pin = hash
  ;(target as any).password = hash
  return hash
}

/** Public student JSON without secrets. Optionally include one-time plaintext reveal. */
export function toPublicStudent(doc: any, options?: { pinOnce?: string }) {
  const obj = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc }
  delete obj.pin
  delete obj.password
  const id = String(obj._id || obj.id || "")
  return {
    ...obj,
    id,
    hasPin: true,
    ...(options?.pinOnce ? { pinOnce: options.pinOnce, pin: options.pinOnce, password: options.pinOnce } : {}),
  }
}
