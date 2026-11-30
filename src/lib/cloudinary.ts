import { v2 as cloudinary, UploadApiResponse, UploadApiErrorResponse } from "cloudinary"

const cloudName =
  process.env.CLOUDINARY_CLOUD_NAME ||
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
  "dn98ovhm7"
const apiKey = process.env.CLOUDINARY_API_KEY || ""
const apiSecret = process.env.CLOUDINARY_API_SECRET || ""

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true,
  // Large phone photos / short videos need more than the SDK default.
  timeout: 120_000,
})

export { cloudinary }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function uploadOnce(
  buffer: Buffer,
  options?: {
    folder?: string
    publicId?: string
    resourceType?: "auto" | "image" | "video" | "raw"
  }
): Promise<UploadApiResponse> {
  const folder = options?.folder || "arka_kids/daily_journal"
  const resourceType = options?.resourceType || "auto"
  const isImage = resourceType === "image" || resourceType === "auto"

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: resourceType,
        public_id: options?.publicId,
        timeout: 120_000,
        chunk_size: 6_000_000,
        // Keep journal media light so uploads finish reliably on slow links.
        ...(isImage
          ? {
              transformation: [
                { width: 1600, height: 1600, crop: "limit" },
                { quality: "auto:good", fetch_format: "auto" },
              ],
            }
          : {}),
      },
      (error: UploadApiErrorResponse | undefined, result: UploadApiResponse | undefined) => {
        if (error || !result) {
          return reject(
            error || new Error("Cloudinary upload failed with empty result")
          )
        }
        resolve(result)
      }
    )

    uploadStream.end(buffer)
  })
}

export async function uploadToCloudinary(
  buffer: Buffer,
  options?: {
    folder?: string
    publicId?: string
    resourceType?: "auto" | "image" | "video" | "raw"
  }
): Promise<UploadApiResponse> {
  const maxAttempts = 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await uploadOnce(buffer, options)
    } catch (err: any) {
      lastError = err
      const msg = String(err?.message || err || "")
      const retriable =
        /timeout|timed out|socket|ECONNRESET|ENOTFOUND|EAI_AGAIN|499|502|503|504/i.test(
          msg
        ) || Number(err?.http_code) === 499
      console.warn(
        `[cloudinary] upload attempt ${attempt}/${maxAttempts} failed:`,
        msg
      )
      if (!retriable || attempt === maxAttempts) break
      await sleep(700 * attempt)
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Cloudinary upload failed")
}
