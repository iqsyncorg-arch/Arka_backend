import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { requireAuth } from "@/lib/authMiddleware"
import { canAccessStudent, forbiddenStudentResponse } from "@/lib/studentAccess"
import { ensureStudentPin, setHashedPinFields, toPublicStudent } from "@/lib/studentPin"

type Params = { params: Promise<{ id: string }> }

/** Staff-only: regenerate parent login PIN and return it once. */
export async function POST(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error

  if (user.role === "student") {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 })
  }

  const { id } = await params
  try {
    await connectDB()
    const student = await Student.findById(id)
    if (!student) return NextResponse.json({ message: "Student not found" }, { status: 404 })
    if (!canAccessStudent(user, student)) return forbiddenStudentResponse()

    const body = await req.json().catch(() => ({}))
    const plain = ensureStudentPin(body?.pin || body?.password)
    await setHashedPinFields(student, plain)
    await student.save()

    return NextResponse.json(toPublicStudent(student, { pinOnce: plain }))
  } catch (err: any) {
    return NextResponse.json({ message: "Failed to reset PIN" }, { status: 500 })
  }
}
