import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { SupportTicket } from "@/models/index"
import { requireAuth } from "@/lib/authMiddleware"
import { expandTenantIds } from "@/lib/listSchoolNotices"

function serialize(doc: any) {
  const t = typeof doc.toObject === "function" ? doc.toObject() : doc
  const status = String(t.status || "open").replace("in_progress", "in-progress")
  return {
    ...t,
    id: String(t._id),
    _id: String(t._id),
    status,
    messages: Array.isArray(t.messages)
      ? t.messages.map((m: any) => ({
          senderId: m.senderId || "",
          senderName: m.senderName || m.sender || "User",
          senderRole: m.senderRole || (m.sender === "admin" ? "admin" : "parent"),
          text: m.text || "",
          time: m.time || "",
        }))
      : [],
  }
}

function nowIso() {
  return new Date().toISOString()
}

export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error
  try {
    await connectDB()
    const mine = new URL(req.url).searchParams.get("mine") === "1"

    let filter: Record<string, unknown> = {}
    if (user.role === "student" || mine) {
      filter = {
        $or: [{ createdById: user.id }, { createdBy: user.name }],
      }
    } else if (user.role !== "super_admin") {
      // Staff JWTs often use center name ("Arka Salem"); parent tickets store center _id.
      const tenantIds = await expandTenantIds([user.tenantId].filter(Boolean).map(String))
      filter = tenantIds.length > 0 ? { tenantId: { $in: tenantIds } } : { tenantId: user.tenantId }
    }

    const tickets = await SupportTicket.find(filter).sort({ updatedAt: -1 }).limit(100)
    return NextResponse.json(tickets.map(serialize))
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
    const text = String(data.message || data.text || "").trim()
    const subject = String(data.subject || "Support chat").trim() || "Support chat"

    if (!text && !data.openChat) {
      return NextResponse.json({ message: "Message is required" }, { status: 400 })
    }

    // Parents: always reuse the same Parent Chat thread so history is kept
    // (even after admin marks it resolved/closed).
    if (user.role === "student" || data.openChat) {
      const threads = await SupportTicket.find({
        createdById: user.id,
        category: "Parent Chat",
      })
        .sort({ updatedAt: -1 })
        .limit(20)

      // Prefer the thread with the most messages (real history), not a fresh empty one.
      const existing =
        [...threads].sort((a: any, b: any) => {
          const msgDelta = (b.messages?.length || 0) - (a.messages?.length || 0)
          if (msgDelta !== 0) return msgDelta
          return (
            new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()
          )
        })[0] || null

      if (existing) {
        let dirty = false
        const status = String(existing.status || "")
        if (["resolved", "closed"].includes(status)) {
          existing.status = "open"
          dirty = true
        }
        if (text) {
          existing.messages = existing.messages || []
          existing.messages.push({
            senderId: user.id,
            senderName: user.name || "Parent",
            senderRole: "parent",
            text,
            time: nowIso(),
          })
          existing.message = text
          existing.status = "open"
          dirty = true
        }
        if (dirty) await existing.save()

        // Drop empty duplicate threads created by older "open only" logic.
        const keepId = String(existing._id)
        const dupIds = threads
          .filter((t: any) => String(t._id) !== keepId)
          .filter((t: any) => (t.messages?.length || 0) <= 1)
          .map((t: any) => t._id)
        if (dupIds.length) {
          await SupportTicket.deleteMany({ _id: { $in: dupIds } }).catch(() => null)
        }

        return NextResponse.json(serialize(existing), { status: 200 })
      }
    }

    const firstMessage = text
      ? {
          senderId: user.id,
          senderName: user.name || "User",
          senderRole:
            user.role === "student"
              ? ("parent" as const)
              : user.role === "super_admin"
                ? ("admin" as const)
                : ("staff" as const),
          text,
          time: nowIso(),
        }
      : {
          senderId: "system",
          senderName: "Arka Kids",
          senderRole: "system" as const,
          text: "Chat started. How can we help you?",
          time: nowIso(),
        }

    const ticket = await SupportTicket.create({
      subject,
      category: data.category || (user.role === "student" ? "Parent Chat" : "General"),
      priority: data.priority || "medium",
      message: text || firstMessage.text,
      status: "open",
      tenantId: user.tenantId,
      createdBy: user.name,
      createdById: user.id,
      messages: [firstMessage],
    })

    return NextResponse.json(serialize(ticket), { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
