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

export async function POST(req: NextRequest, { params }: Params) {
  const { user, error } = requireAuth(req)
  if (error) return error

  const { id } = await params
  try {
    await connectDB()
    const body = await req.json()
    const text = String(body.text || body.message || "").trim()
    if (!text) {
      return NextResponse.json({ message: "Message text is required" }, { status: 400 })
    }

    const ticket = await SupportTicket.findById(id)
    if (!ticket) {
      return NextResponse.json({ message: "Ticket not found" }, { status: 404 })
    }

    // Parents may only chat on their own tickets.
    if (user.role === "student") {
      const owns =
        String(ticket.createdById || "") === String(user.id) ||
        String(ticket.createdBy || "") === String(user.name || "")
      if (!owns) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 })
      }
    }

    const isParent = user.role === "student"
    const senderRole = isParent
      ? "parent"
      : user.role === "super_admin"
        ? "admin"
        : "staff"

    ticket.messages = ticket.messages || []
    ticket.messages.push({
      senderId: user.id,
      senderName: user.name || (isParent ? "Parent" : "Admin"),
      senderRole,
      text,
      time: new Date().toISOString(),
    })
    ticket.message = text
    if (!isParent && String(ticket.status) === "open") {
      ticket.status = "in_progress"
    }
    if (isParent && ["resolved", "closed"].includes(String(ticket.status))) {
      ticket.status = "open"
    }
    await ticket.save()

    // Notify the parent when staff/admin replies.
    if (!isParent && ticket.createdById) {
      void notifyParents({
        title: "Support reply",
        body: text.slice(0, 160),
        type: "message",
        link: "/support",
        data: { ticketId: String(ticket._id) },
        tenantId: String(ticket.tenantId || user.tenantId || ""),
        createdBy: user.name,
        studentIds: [String(ticket.createdById)],
      }).catch((err) => console.error("[support] notify failed:", err))
    }

    return NextResponse.json(serialize(ticket))
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
