import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { ChildCare } from "@/models/index"
import { requireAuth } from "@/lib/authMiddleware"
import { listChildCareForUser } from "@/lib/listChildCare"
import { notifyParents } from "@/lib/pushNotifications"

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error
  try {
    await connectDB()
    const studentId = req.nextUrl.searchParams.get("studentId")
    const type = req.nextUrl.searchParams.get("type")
    const items = await listChildCareForUser(user, { studentId, type })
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
    const item = await ChildCare.create({
      ...data,
      studentId: String(data.studentId || ""),
      studentName: String(data.studentName || ""),
      tenantId: user.tenantId || data.tenantId || "default",
    })
    const studentId = String(item.studentId || "").trim()
    const careType = String((item as any).type || data.type || "update").toLowerCase()
    if (studentId && (careType === "meal" || careType === "nap")) {
      const label = careType === "meal" ? "Meal update" : "Nap update"
      const detail = String(
        (item as any).notes ||
          (item as any).note ||
          data.notes ||
          data.food ||
          data.duration ||
          "A new childcare update was logged."
      ).slice(0, 160)
      void notifyParents({
        title: `${label}: ${item.studentName || "Your child"}`,
        body: detail,
        type: "journal",
        link: "/home",
        data: { studentId, careType },
        tenantId: String(item.tenantId || user.tenantId || ""),
        createdBy: String(user.name || ""),
        studentIds: [studentId],
      }).catch((err) => console.error("[childcare] notify failed:", err))
    }
    return NextResponse.json(item, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
