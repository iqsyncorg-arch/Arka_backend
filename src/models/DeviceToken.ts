import { Schema, Document, model, models } from "mongoose"

export interface IDeviceToken extends Document {
  userId: string
  tenantId?: string
  token: string
  platform: "android" | "ios" | "web" | "unknown"
  deviceId?: string
  appVersion?: string
  lastSeenAt: Date
  active: boolean
}

const DeviceTokenSchema = new Schema<IDeviceToken>(
  {
    userId: { type: String, required: true, index: true },
    tenantId: { type: String, index: true },
    token: { type: String, required: true, unique: true, index: true },
    platform: {
      type: String,
      enum: ["android", "ios", "web", "unknown"],
      default: "unknown",
    },
    deviceId: { type: String },
    appVersion: { type: String },
    lastSeenAt: { type: Date, default: Date.now },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
)

DeviceTokenSchema.index({ userId: 1, active: 1 })

export const DeviceToken =
  models.DeviceToken || model<IDeviceToken>("DeviceToken", DeviceTokenSchema)
