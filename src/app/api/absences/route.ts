import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Absence } from "@/models/index"
import { requireAuth, tenantFilter } from "@/lib/authMiddleware"
import { notifyParents } from "@/lib/pushNotifications"

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error
  try {
    await connectDB()
    const items = await Absence.find(tenantFilter(user)).sort({ createdAt: -1 })
    return NextResponse.json(items)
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
    const item = await Absence.create({ ...data, tenantId: user.tenantId || data.tenantId })
    const studentId = String((item as any).studentId || data.studentId || "").trim()
    if (studentId) {
      void notifyParents({
        title: `Absence noted: ${(item as any).studentName || data.studentName || "Your child"}`,
        body: String((item as any).reason || data.reason || "An absence was recorded.").slice(0, 160),
        type: "attendance",
        link: "/attendance",
        data: { studentId },
        tenantId: String(item.tenantId || user.tenantId || ""),
        createdBy: String(user.name || ""),
        studentIds: [studentId],
      }).catch((err) => console.error("[absences] notify failed:", err))
    }
    return NextResponse.json(item, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
