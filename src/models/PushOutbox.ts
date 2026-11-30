import { Schema, Document, model, models } from "mongoose"

export interface IPushOutbox extends Document {
  userId: string
  tenantId?: string
  title: string
  body: string
  type: string
  link?: string
  data?: Record<string, string>
  deliveredAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const PushOutboxSchema = new Schema<IPushOutbox>(
  {
    userId: { type: String, required: true, index: true },
    tenantId: { type: String, index: true },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    type: { type: String, default: "system" },
    link: { type: String },
    data: { type: Schema.Types.Mixed, default: {} },
    deliveredAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
)

PushOutboxSchema.index({ userId: 1, deliveredAt: 1, createdAt: -1 })

export const PushOutbox =
  models.PushOutbox || model<IPushOutbox>("PushOutbox", PushOutboxSchema)
