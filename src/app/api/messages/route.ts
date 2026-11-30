import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Message } from "@/models/index"
import { requireAuth, tenantFilter } from "@/lib/authMiddleware"
import { notifyMessageToParent } from "@/lib/pushNotifications"

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error
  try {
    await connectDB()
    const items = await Message.find(tenantFilter(user)).sort({ createdAt: -1 })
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
    const item = await Message.create({ ...data, tenantId: user.tenantId || data.tenantId })
    // Staff → parent messages / announcements
    if (user.role !== "student") {
      void notifyMessageToParent({
        subject: String(item.subject || ""),
        body: String(item.body || ""),
        toId: String(item.toId || ""),
        to: String(item.to || ""),
        from: String(item.from || user.name || "School"),
        messageId: String(item._id),
        type: String(item.type || "direct"),
        tenantId: String(item.tenantId || user.tenantId || ""),
      }).catch((err) => console.error("[messages] notify failed:", err))
    }
    return NextResponse.json(item, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
