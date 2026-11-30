import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { Journal } from "@/models/index"
import { requireAuth } from "@/lib/authMiddleware"
import { notifyJournalPosted } from "@/lib/pushNotifications"

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { error } = requireAuth(req)
  if (error) return error
  const { id } = await params
  try {
    await connectDB()
    const item = await Journal.findById(id)
    if (!item) return NextResponse.json({ message: "Not found" }, { status: 404 })
    return NextResponse.json(item)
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
    const media = Array.isArray(data.media) ? data.media : undefined
    const photos = media
      ? media.map((m: any) => m?.src).filter(Boolean)
      : data.photos
    const patch: Record<string, unknown> = { ...data }
    if (data.note != null && data.content == null) patch.content = data.note
    if (data.author != null && data.postedBy == null) patch.postedBy = data.author
    if (photos) patch.photos = photos
    if (media) patch.media = media
    if (data.className != null || data.batch != null) {
      patch.className = String(data.className || data.batch || "").trim()
    }

    const item = await Journal.findByIdAndUpdate(id, patch, { new: true })
    if (!item) return NextResponse.json({ message: "Not found" }, { status: 404 })

    void notifyJournalPosted({
      title: String(item.title || media?.[0]?.label || "Classroom update"),
      note: String(item.content || data.note || ""),
      className: String(item.className || ""),
      journalId: String(item._id),
      tenantId: String(item.tenantId || user.tenantId || ""),
      createdBy: String(item.postedBy || user.name || "Teacher"),
      isUpdate: true,
    }).catch((err) => console.error("[journal] notify failed:", err))

    return NextResponse.json(item)
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { error } = requireAuth(req)
  if (error) return error
  const { id } = await params
  try {
    await connectDB()
    await Journal.findByIdAndDelete(id)
    return new NextResponse(null, { status: 204 })
  } catch (err: any) {
    return NextResponse.json({ message: err.message }, { status: 500 })
  }
}
