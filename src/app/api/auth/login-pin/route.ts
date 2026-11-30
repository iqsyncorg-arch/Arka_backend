import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Student } from "@/models/Student"
import { signToken } from "@/lib/authMiddleware"
import { checkRateLimit } from "@/lib/rateLimit"
import {
  ensureStudentPin,
  isHashedPin,
  isPlainPin,
  setHashedPinFields,
  verifyStudentPin,
} from "@/lib/studentPin"

export async function POST(req: NextRequest) {
  try {
    await connectDB()
    const body = await req.json()
    const mobile = String(body.mobile || body.phone || "").trim()
    const pin = String(body.pin || body.password || "").trim()

    if (!mobile || !pin) {
      return NextResponse.json(
        { message: "Mobile number and PIN are required" },
        { status: 400 }
      )
    }

    if (!/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { message: "Enter the 4-digit login PIN" },
        { status: 400 }
      )
    }

    const cleanMobile = mobile.replace(/\D/g, "").slice(-10)
    if (cleanMobile.length < 10) {
      return NextResponse.json(
        { message: "Enter a valid 10-digit mobile number" },
        { status: 400 }
      )
    }

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown"
    const rate = checkRateLimit(`login-pin:${ip}:${cleanMobile}`, {
      limit: 8,
      windowMs: 15 * 60 * 1000,
    })
    if (!rate.allowed) {
      return NextResponse.json(
        { message: "Too many login attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec) },
        }
      )
    }

    const candidates = await Student.find({
      $or: [
        { phone: { $regex: cleanMobile } },
        { parentPhone: { $regex: cleanMobile } },
      ],
      status: { $ne: "deleted" },
    }).lean()

    if (!candidates.length) {
      return NextResponse.json(
        { message: "Number not registered. Please contact school." },
        { status: 404 }
      )
    }

    // Ensure every candidate has a usable PIN (hash or migrate plaintext).
    for (const row of candidates as any[]) {
      const existing = String(row.pin || row.password || "").trim()
      if (isHashedPin(existing) || isPlainPin(existing)) continue
      const generated = ensureStudentPin()
      const hash = await setHashedPinFields({}, generated)
      row.pin = hash
      row.password = hash
      await Student.updateOne({ _id: row._id }, { $set: { pin: hash, password: hash } })
    }

    let matched: any = null
    for (const row of candidates as any[]) {
      if (await verifyStudentPin(pin, row.pin, row.password)) {
        matched = row
        break
      }
    }

    if (!matched) {
      return NextResponse.json({ message: "Incorrect PIN. Please try again." }, { status: 401 })
    }

    // Migrate legacy plaintext PIN to hash after successful login.
    const stored = String(matched.pin || matched.password || "").trim()
    if (isPlainPin(stored)) {
      const hash = await setHashedPinFields({}, pin)
      await Student.updateOne(
        { _id: matched._id },
        { $set: { pin: hash, password: hash } }
      )
    }

    if (String(matched.status || "active") !== "active") {
      return NextResponse.json(
        { message: "This account is not active. Please contact school." },
        { status: 403 }
      )
    }

    const token = signToken({
      id: String(matched._id),
      email: matched.parentEmail || matched.email || `${cleanMobile}@arkakids.com`,
      role: "student",
      tenantId: matched.tenantId,
      name: matched.parentName || matched.name,
    })

    return NextResponse.json({
      token,
      user: {
        id: String(matched._id),
        name: matched.parentName || matched.name,
        email: matched.parentEmail || matched.email,
        role: "student",
        tenantId: matched.tenantId,
        avatar: matched.photoUrl,
        childName: matched.name,
        className: matched.className || "",
        rollNumber:
          matched.rollNumber ||
          matched.rollNo ||
          matched.studentCode ||
          "",
        centerName: "Arka Kids",
      },
    })
  } catch (err: any) {
    return NextResponse.json(
      { message: "Failed to login" },
      { status: 500 }
    )
  }
}
