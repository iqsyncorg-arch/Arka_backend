import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { requireAuth } from "@/lib/authMiddleware"
import { canAccessStudent, forbiddenStudentResponse } from "@/lib/studentAccess"
import {
  ensureStudentPin,
  isHashedPin,
  isPlainPin,
  setHashedPinFields,
  toPublicStudent,
} from "@/lib/studentPin"

type Params = { params: Promise<{ id: string }> }

async function loadAuthorizedStudent(req: NextRequest, id: string) {
  const auth = requireAuth(req)
  if (auth.error) return { error: auth.error as NextResponse }
  await connectDB()
  const student = await Student.findById(id)
  if (!student) {
    return { error: NextResponse.json({ message: "Student not found" }, { status: 404 }) }
  }
  if (!canAccessStudent(auth.user, student)) {
    return { error: forbiddenStudentResponse() }
  }
  return { user: auth.user, student }
}

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  const result = await loadAuthorizedStudent(req, id)
  if (result.error) return result.error

  try {
    const student = result.student!
    const existing = String(student.pin || student.password || "").trim()
    if (!isPlainPin(existing) && !isHashedPin(existing)) {
      const plain = ensureStudentPin()
      await setHashedPinFields(student, plain)
      await student.save()
      return NextResponse.json(toPublicStudent(student, { pinOnce: plain }))
    }
    if (isPlainPin(existing)) {
      await setHashedPinFields(student, existing)
      await student.save()
    }
    return NextResponse.json(toPublicStudent(student))
  } catch (err: any) {
    return NextResponse.json({ message: "Failed to load student" }, { status: 500 })
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { id } = await params
  const result = await loadAuthorizedStudent(req, id)
  if (result.error) return result.error

  try {
    const data = await req.json()
    let pinOnce: string | undefined
    if (data.pin || data.password) {
      pinOnce = ensureStudentPin(data.pin || data.password)
      const hash = await setHashedPinFields({}, pinOnce)
      data.pin = hash
      data.password = hash
    } else {
      delete data.pin
      delete data.password
    }

    // Parents may only update a safe subset of their own profile fields.
    if (result.user!.role === "student") {
      const allowed = [
        "parentName",
        "parentEmail",
        "parentPhone",
        "address",
        "emergencyContact",
        "pickupPerson",
        "photoUrl",
      ]
      const safe: Record<string, unknown> = {}
      for (const key of allowed) {
        if (key in data) safe[key] = data[key]
      }
      const student = await Student.findByIdAndUpdate(id, safe, {
        new: true,
        runValidators: true,
      })
      if (!student) return NextResponse.json({ message: "Student not found" }, { status: 404 })
      return NextResponse.json(toPublicStudent(student))
    }

    const student = await Student.findByIdAndUpdate(id, data, {
      new: true,
      runValidators: true,
    })
    if (!student) return NextResponse.json({ message: "Student not found" }, { status: 404 })
    return NextResponse.json(toPublicStudent(student, pinOnce ? { pinOnce } : undefined))
  } catch (err: any) {
    return NextResponse.json({ message: "Failed to update student" }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params
  const result = await loadAuthorizedStudent(req, id)
  if (result.error) return result.error

  if (result.user!.role === "student") {
    return NextResponse.json(
      { message: "Use account deletion endpoint from the parent app" },
      { status: 403 }
    )
  }

  try {
    await Student.findByIdAndDelete(id)
    return new NextResponse(null, { status: 204 })
  } catch (err: any) {
    return NextResponse.json({ message: "Failed to delete student" }, { status: 500 })
  }
}
