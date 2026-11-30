import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { SupportTicket } from "@/models/index"
import { requireAuth } from "@/lib/authMiddleware"
import { notifyParents } from "@/lib/pushNotifications"

type Params = { params: Promise<{ id: string }> }

function serialize(doc: any) {
  const t = typeof doc.toObject === "function" ? doc.toObject() : doc
  return {
    ...t,
    id: String(t._id),
    _id: String(t._id),
    status: String(t.status || "open").replace("in_progress", "in-progress"),
    messages: Array.isArray(t.messages)
      ? t.messages.map((m: any) => ({
          senderId: m.senderId || "",
          senderName: m.senderName || m.sender || "User",
          senderRole: m.senderRole || "parent",
          text: m.text || "",
          time: m.time || "",
        }))
      : [],
  }
}

export async function GET(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error
  const { id } = await params
  try {
    await connectDB()
    const ticket = await SupportTicket.findById(id)
    if (!ticket) return NextResponse.json({ message: "Not found" }, { status: 404 })

    if (user.role === "student") {
      const owns =
        String(ticket.createdById || "") === String(user.id) ||
        String(ticket.createdBy || "") === String(user.name || "")
      if (!owns) {
        return NextResponse.json({ message: "Not found" }, { status: 404 })
      }
    }

    return NextResponse.json(serialize(ticket))
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error
  const { id } = await params
  try {
    await connectDB()
    const data = await req.json()
    const ticket = await SupportTicket.findById(id)
    if (!ticket) return NextResponse.json({ message: "Not found" }, { status: 404 })

    if (data.status) {
      const status = String(data.status).replace("in-progress", "in_progress")
      ticket.status = status as any
    }
    if (data.priority) ticket.priority = data.priority
    if (data.subject) ticket.subject = data.subject

    // Legacy single response field → also append as a chat message.
    const reply = String(data.response || data.reply || "").trim()
    if (reply) {
      ticket.response = reply
      ticket.messages = ticket.messages || []
      ticket.messages.push({
        senderId: user.id,
        senderName: user.name || "Admin",
        senderRole: user.role === "super_admin" ? "admin" : "staff",
        text: reply,
        time: new Date().toISOString(),
      })
      ticket.message = reply
      if (String(ticket.status) === "open") ticket.status = "in_progress"

      if (ticket.createdById) {
        void notifyParents({
          title: "Support reply",
          body: reply.slice(0, 160),
          type: "message",
          link: "/support",
          data: { ticketId: String(ticket._id) },
          tenantId: String(ticket.tenantId || user.tenantId || ""),
          createdBy: user.name,
          studentIds: [String(ticket.createdById)],
        }).catch((err) => console.error("[support] notify failed:", err))
      }
    }

    await ticket.save()
    return NextResponse.json(serialize(ticket))
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
