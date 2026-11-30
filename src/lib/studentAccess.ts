import { NextResponse } from "next/server"
import type { JwtPayload } from "@/lib/authMiddleware"

/** Staff roles that may manage any student within their tenant. */
const STAFF_ROLES = new Set([
  "super_admin",
  "owner",
  "admin",
  "coordinator",
  "trainer",
  "teacher",
  "bde",
  "staff",
])

export function canAccessStudent(
  user: JwtPayload,
  student: { _id?: unknown; id?: unknown; tenantId?: string | null }
): boolean {
  const studentId = String(student._id || student.id || "")
  if (!studentId) return false

  if (user.role === "super_admin") return true

  if (user.role === "student") {
    return String(user.id) === studentId
  }

  if (STAFF_ROLES.has(user.role)) {
    if (!user.tenantId) return false
    return String(student.tenantId || "") === String(user.tenantId)
  }

  return false
}

export function forbiddenStudentResponse() {
  return NextResponse.json({ message: "Forbidden" }, { status: 403 })
}
