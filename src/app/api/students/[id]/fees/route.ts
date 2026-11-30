import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { requireAuth } from "@/lib/authMiddleware"
import { canAccessStudent, forbiddenStudentResponse } from "@/lib/studentAccess"
import { notifyFeesUpdated } from "@/lib/pushNotifications"
import { toPublicStudent } from "@/lib/studentPin"

type Params = { params: Promise<{ id: string }> }

// GET /api/students/[id]/fees
export async function GET(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error

  const { id } = await params
  try {
    await connectDB()
    const student = await Student.findById(id)
    if (!student) return NextResponse.json({ message: "Student not found" }, { status: 404 })
    if (!canAccessStudent(user, student)) return forbiddenStudentResponse()

    return NextResponse.json({
      studentId: String(student._id),
      fees: student.fees || {},
    })
  } catch {
    return NextResponse.json({ message: "Failed to load fees" }, { status: 500 })
  }
}

// PUT /api/students/[id]/fees
export async function PUT(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error

  if (user.role === "student") {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 })
  }

  const { id } = await params
  try {
    await connectDB()
    const existing = await Student.findById(id)
    if (!existing) return NextResponse.json({ message: "Student not found" }, { status: 404 })
    if (!canAccessStudent(user, existing)) return forbiddenStudentResponse()

    const feeData = await req.json()
    const student = await Student.findByIdAndUpdate(
      id,
      { $set: { fees: feeData } },
      { new: true, runValidators: true }
    )
    if (!student) return NextResponse.json({ message: "Student not found" }, { status: 404 })

    void notifyFeesUpdated({
      studentId: String(student._id),
      studentName: String(student.name || ""),
      feesPaid: student.fees?.feesPaid,
      feesTotal: student.fees?.feesTotal,
      nextDueDate: student.fees?.nextDueDate,
      tenantId: String(student.tenantId || user?.tenantId || ""),
      createdBy: String(user?.name || ""),
    }).catch((err) => console.error("[fees] notify failed:", err))

    return NextResponse.json(toPublicStudent(student))
  } catch {
    return NextResponse.json({ message: "Failed to update fees" }, { status: 500 })
  }
}
