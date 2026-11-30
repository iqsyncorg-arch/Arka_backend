import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { requireAuth, tenantFilter } from "@/lib/authMiddleware"
import {
  ensureStudentPin,
  isHashedPin,
  isPlainPin,
  setHashedPinFields,
  toPublicStudent,
} from "@/lib/studentPin"

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const students = await Student.find(tenantFilter(user)).sort({ createdAt: -1 })

    const hydrated = []
    for (const student of students) {
      const existing = String((student as any).pin || (student as any).password || "").trim()
      if (!isPlainPin(existing) && !isHashedPin(existing)) {
        const plain = ensureStudentPin()
        await setHashedPinFields(student, plain)
        await student.save()
        // One-time reveal only when we just generated a missing PIN.
        hydrated.push(toPublicStudent(student, { pinOnce: plain }))
        continue
      }
      if (isPlainPin(existing)) {
        await setHashedPinFields(student, existing)
        await student.save()
      }
      hydrated.push(toPublicStudent(student))
    }

    return NextResponse.json(hydrated)
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const data = await req.json()
    const plain = ensureStudentPin(data.pin || data.password)
    const hash = await setHashedPinFields({}, plain)
    const student = await Student.create({
      ...data,
      tenantId: user.tenantId || data.tenantId,
      pin: hash,
      password: hash,
    })
    return NextResponse.json(toPublicStudent(student, { pinOnce: plain }), { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
