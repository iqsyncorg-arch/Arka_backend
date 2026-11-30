import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { requireAuth } from "@/lib/authMiddleware"
import { PushOutbox } from "@/models/PushOutbox"

/**
 * GET /api/push-outbox
 * Returns undelivered in-app push items for the logged-in parent.
 */
export async function GET(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const items = await PushOutbox.find({
      userId: user!.id,
      deliveredAt: null,
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    return NextResponse.json({
      items: items.map((n) => ({
        id: String(n._id),
        title: n.title,
        body: n.body,
        type: n.type || "system",
        link: n.link || "",
        data: n.data || {},
        createdAt: n.createdAt,
      })),
    })
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || "Failed to load push outbox" },
      { status: 500 }
    )
  }
}

/**
 * POST /api/push-outbox
 * Body: { ids: string[] } — mark items as delivered on this device.
 */
export async function POST(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const body = await req.json().catch(() => ({}))
    const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : []
    if (ids.length === 0) {
      return NextResponse.json({ ok: true, updated: 0 })
    }

    const result = await PushOutbox.updateMany(
      { _id: { $in: ids }, userId: user!.id, deliveredAt: null },
      { $set: { deliveredAt: new Date() } }
    )

    return NextResponse.json({ ok: true, updated: result.modifiedCount || 0 })
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || "Failed to ack push outbox" },
      { status: 500 }
    )
  }
}
