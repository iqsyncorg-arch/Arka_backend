import { NextRequest, NextResponse } from "next/server"
import connectDB from "@/lib/mongodb"
import { requireAuth } from "@/lib/authMiddleware"
import { DeviceToken } from "@/models/DeviceToken"

/**
 * POST /api/device-tokens
 * Saves / refreshes the caller's FCM device token securely against their user id.
 */
export async function POST(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const body = await req.json()
    const token = String(body.token || "").trim()
    if (!token) {
      return NextResponse.json({ message: "token is required" }, { status: 400 })
    }

    const platform = (["android", "ios", "web"].includes(body.platform)
      ? body.platform
      : "unknown") as "android" | "ios" | "web" | "unknown"

    const doc = await DeviceToken.findOneAndUpdate(
      { token },
      {
        $set: {
          userId: user!.id,
          tenantId: user!.tenantId || "",
          token,
          platform,
          deviceId: body.deviceId ? String(body.deviceId) : undefined,
          appVersion: body.appVersion ? String(body.appVersion) : undefined,
          lastSeenAt: new Date(),
          active: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    )

    return NextResponse.json({
      ok: true,
      id: String(doc._id),
      userId: doc.userId,
      platform: doc.platform,
      lastSeenAt: doc.lastSeenAt,
    })
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || "Failed to save device token" },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/device-tokens
 * Marks the given token inactive (logout / uninstall).
 */
export async function DELETE(req: NextRequest) {
  const { user, error } = requireAuth(req)
  if (error) return error

  try {
    await connectDB()
    const body = await req.json().catch(() => ({}))
    const token = String(body.token || "").trim()
    if (!token) {
      return NextResponse.json({ message: "token is required" }, { status: 400 })
    }

    await DeviceToken.updateOne(
      { token, userId: user!.id },
      { $set: { active: false, lastSeenAt: new Date() } }
    )
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json(
      { message: err.message || "Failed to remove device token" },
      { status: 500 }
    )
  }
}
