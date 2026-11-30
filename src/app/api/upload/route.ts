import { NextRequest, NextResponse } from "next/server"
import { uploadToCloudinary } from "@/lib/cloudinary"

export const runtime = "nodejs"
// Allow slow Cloudinary uploads (phone photos / short videos).
export const maxDuration = 120

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const file = formData.get("file") as File | null
    const scope =
      (formData.get("scope") as string) ||
      req.nextUrl.searchParams.get("scope") ||
      "journal"

    if (!file) {
      return NextResponse.json({ message: "No file provided" }, { status: 400 })
    }

    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)

    // Guard against multi‑minute uploads of huge camera originals.
    const maxBytes = file.type.startsWith("video/")
      ? 80 * 1024 * 1024
      : 25 * 1024 * 1024
    if (buffer.byteLength > maxBytes) {
      return NextResponse.json(
        {
          message: file.type.startsWith("video/")
            ? "Video is too large (max 80MB). Please use a shorter clip."
            : "Image is too large (max 25MB). Please choose a smaller photo.",
        },
        { status: 413 }
      )
    }

    const folderMap: Record<string, string> = {
      journal: "arka_kids/daily_journal",
      classroom: "arka_kids/classroom",
      documents: "arka_kids/documents",
      homework: "arka_kids/homework",
      hr: "arka_kids/hr",
      resources: "arka_kids/resources",
      avatars: "arka_kids/avatars",
      branding: "arka_kids/branding",
    }
    const folder = folderMap[scope] || `arka_kids/${scope}`

    const isVideo = file.type.startsWith("video/")
    const uploadResult = await uploadToCloudinary(buffer, {
      folder,
      resourceType: isVideo ? "video" : "image",
    })

    return NextResponse.json({
      url: uploadResult.secure_url,
      secure_url: uploadResult.secure_url,
      public_id: uploadResult.public_id,
      fileName: file.name,
      size: uploadResult.bytes || file.size,
      format: uploadResult.format,
      resource_type: uploadResult.resource_type,
      kind: isVideo ? "video" : "photo",
      uploadedAt: new Date().toISOString(),
    })
  } catch (error: any) {
    console.error("Cloudinary API Route Error:", error)
    const timedOut = /timeout|timed out|499/i.test(String(error?.message || ""))
    return NextResponse.json(
      {
        message: timedOut
          ? "Upload timed out. Please try a smaller photo or check your internet, then retry."
          : error?.message || "Failed to upload file to Cloudinary",
      },
      { status: timedOut ? 504 : 500 }
    )
  }
}
