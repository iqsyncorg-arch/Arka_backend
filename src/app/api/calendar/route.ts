import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { CalendarEvent } from "@/models/index"
import { requireAuth, tenantFilter } from "@/lib/authMiddleware"
import { notifyCalendarEvent } from "@/lib/pushNotifications"

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error
  try {
    await connectDB()
    const items = await CalendarEvent.find(tenantFilter(user)).sort({ createdAt: -1 })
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
    const item = await CalendarEvent.create({ ...data, tenantId: user.tenantId || data.tenantId })
    void notifyCalendarEvent({
      title: String(item.title || "School event"),
      date: String(item.date || ""),
      description: String(item.description || ""),
      className: String(item.className || ""),
      eventId: String(item._id),
      type: String(item.type || "event"),
      tenantId: String(item.tenantId || user.tenantId || ""),
      createdBy: String(user.name || ""),
    }).catch((err) => console.error("[calendar] notify failed:", err))
    return NextResponse.json(item, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
