import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { requireAuth } from "@/lib/authMiddleware"

/**
 * Parent account deletion (Play policy). Soft-deletes the student record and
 * clears parent contact fields used for login.
 */
export async function POST(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  if (user.role !== "student") {
    return NextResponse.json(
      { message: "Only parent accounts can be deleted from the app" },
      { status: 403 }
    )
  }

  try {
    await connectDB()
    const student = await Student.findById(user.id)
    if (!student) {
      return NextResponse.json({ message: "Account not found" }, { status: 404 })
    }

    student.status = "deleted"
    student.phone = undefined
    student.parentPhone = undefined
    student.parentEmail = undefined
    student.email = undefined
    student.pin = undefined
    student.password = undefined
    await student.save()

    try {
      const { DeviceToken } = await import("@/models/DeviceToken")
      await DeviceToken.updateMany(
        { userId: String(user.id) },
        { $set: { active: false } }
      )
    } catch {
      // optional
    }

    return NextResponse.json({ message: "Account deleted" })
  } catch (err: any) {
    return NextResponse.json({ message: "Failed to delete account" }, { status: 500 })
  }
}
