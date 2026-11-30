import { cert, getApps, initializeApp } from "firebase-admin/app"
import { getMessaging } from "firebase-admin/messaging"
import { DeviceToken } from "@/models/DeviceToken"
import { PushOutbox } from "@/models/PushOutbox"
import { Student } from "@/models/Student"
import { Notification } from "@/models/index"
import { journalVisibleToClass } from "@/lib/listJournals"
import { parseNoticeDate } from "@/lib/schoolNotices"

type PushPayload = {
  title: string
  body: string
  type?: string
  link?: string
  data?: Record<string, string>
}

let initTried = false
let initOk = false

function ensureFirebase() {
  if (initTried) return initOk
  initTried = true

  try {
    if (getApps().length > 0) {
      initOk = true
      return true
    }

    const jsonRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
    const path = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim()
    const projectId =
      process.env.FIREBASE_PROJECT_ID?.trim() || "arkakids-2abb5"

    if (jsonRaw) {
      const parsed = JSON.parse(jsonRaw)
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || projectId,
      })
      initOk = true
      return true
    }

    if (path) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const parsed = require(path)
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || projectId,
      })
      initOk = true
      return true
    }

    // Legacy server key path — handled in sendViaLegacy below.
    if (process.env.FIREBASE_SERVER_KEY?.trim()) {
      initOk = true
      return true
    }

    console.warn(
      "[push] No Firebase credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVER_KEY."
    )
    initOk = false
    return false
  } catch (err) {
    console.error("[push] Firebase init failed:", err)
    initOk = false
    return false
  }
}

async function sendViaLegacy(tokens: string[], payload: PushPayload) {
  const key = process.env.FIREBASE_SERVER_KEY?.trim()
  if (!key) return { success: 0, failure: tokens.length }

  const res = await fetch("https://fcm.googleapis.com/fcm/send", {
    method: "POST",
    headers: {
      Authorization: `key=${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      registration_ids: tokens,
      priority: "high",
      notification: {
        title: payload.title,
        body: payload.body,
        sound: "default",
      },
      data: {
        title: payload.title,
        body: payload.body,
        type: payload.type || "system",
        link: payload.link || "",
        ...(payload.data || {}),
      },
    }),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    console.error("[push] legacy FCM failed:", res.status, text)
    return { success: 0, failure: tokens.length }
  }

  const json = (await res.json().catch(() => ({}))) as {
    success?: number
    failure?: number
  }
  return {
    success: Number(json.success || 0),
    failure: Number(json.failure || 0),
  }
}

async function sendViaAdmin(tokens: string[], payload: PushPayload) {
  if (getApps().length === 0) return { success: 0, failure: tokens.length }

  const messaging = getMessaging()
  const data: Record<string, string> = {
    title: payload.title,
    body: payload.body,
    type: payload.type || "system",
    link: payload.link || "",
    ...(payload.data || {}),
  }

  // FCM data values must be strings.
  for (const [k, v] of Object.entries(data)) {
    data[k] = String(v ?? "")
  }

  const result = await messaging.sendEachForMulticast({
    tokens,
    notification: {
      title: payload.title,
      body: payload.body,
    },
    data,
    android: {
      priority: "high",
      notification: {
        channelId: "arka_kids_alerts",
        sound: "default",
        priority: "high",
      },
    },
    apns: {
      payload: {
        aps: {
          sound: "default",
          badge: 1,
        },
      },
    },
  })

  // Drop invalid tokens so future sends stay clean.
  const stale: string[] = []
  result.responses.forEach((r: { success: boolean; error?: { code?: string } }, i: number) => {
    if (!r.success) {
      const code = r.error?.code || ""
      if (
        code.includes("registration-token-not-registered") ||
        code.includes("invalid-registration-token")
      ) {
        stale.push(tokens[i])
      }
    }
  })
  if (stale.length) {
    await DeviceToken.updateMany(
      { token: { $in: stale } },
      { $set: { active: false } }
    )
  }

  return { success: result.successCount, failure: result.failureCount }
}

/** Send FCM to specific user ids (parent JWT id = student _id). */
export async function sendPushToUserIds(
  userIds: string[],
  payload: PushPayload
): Promise<{ success: number; failure: number; tokens: number }> {
  const ids = [...new Set(userIds.map(String).filter(Boolean))]
  if (ids.length === 0) return { success: 0, failure: 0, tokens: 0 }

  const docs = await DeviceToken.find({
    userId: { $in: ids },
    active: true,
  })
    .select("token")
    .lean()

  const tokens = [
    ...new Set(docs.map((d) => String(d.token || "").trim()).filter(Boolean)),
  ]
  if (tokens.length === 0) {
    console.warn("[push] No active device tokens for users:", ids.length)
    return { success: 0, failure: 0, tokens: 0 }
  }

  ensureFirebase()

  // Prefer Admin SDK when initialized with a service account.
  if (getApps().length > 0) {
    const r = await sendViaAdmin(tokens, payload)
    console.log(
      `[push] admin sent ok=${r.success} fail=${r.failure} tokens=${tokens.length}`
    )
    return { ...r, tokens: tokens.length }
  }

  if (process.env.FIREBASE_SERVER_KEY?.trim()) {
    // Legacy API accepts max 1000 registration_ids per request.
    let success = 0
    let failure = 0
    for (let i = 0; i < tokens.length; i += 500) {
      const chunk = tokens.slice(i, i + 500)
      const r = await sendViaLegacy(chunk, payload)
      success += r.success
      failure += r.failure
    }
    console.log(
      `[push] legacy sent ok=${success} fail=${failure} tokens=${tokens.length}`
    )
    return { success, failure, tokens: tokens.length }
  }

  console.warn("[push] Skipped FCM send — credentials missing")
  return { success: 0, failure: tokens.length, tokens: tokens.length }
}

function studentAliases(s: { className?: unknown; section?: unknown; classId?: unknown }) {
  return [s.className, s.section, s.classId].filter(Boolean).map(String)
}

/** Active students whose class matches the homework batch label. */
export async function findStudentIdsForBatch(
  batch: string,
  _tenantId?: string
): Promise<string[]> {
  const label = String(batch || "").trim()
  if (!label) return []

  // Do NOT filter by tenantId — the same class label exists under both
  // center ObjectIds and display names (e.g. "Arka Salem"), and parents
  // log in against a different student document than staff may assign from.
  const students = await Student.find({
    $or: [{ status: "active" }, { status: { $exists: false } }, { status: null }],
  })
    .select("_id className classId section")
    .lean()

  return students
    .filter((s) => journalVisibleToClass(label, studentAliases(s)))
    .map((s) => String(s._id))
}

/** Also include every logged-in parent device whose child is in this batch. */
async function findActiveDeviceUserIdsForBatch(batch: string): Promise<string[]> {
  const label = String(batch || "").trim()
  if (!label) return []

  const tokens = await DeviceToken.find({ active: true }).select("userId").lean()
  const userIds = [
    ...new Set(tokens.map((t) => String(t.userId || "")).filter(Boolean)),
  ]
  if (userIds.length === 0) return []

  const objectIds = userIds.filter((id) => /^[a-f\d]{24}$/i.test(id))
  const students = await Student.find({
    _id: { $in: objectIds },
  })
    .select("_id className classId section")
    .lean()

  return students
    .filter((s) => journalVisibleToClass(label, studentAliases(s)))
    .map((s) => String(s._id))
}

async function enqueueOutbox(
  userIds: string[],
  payload: PushPayload,
  tenantId?: string
) {
  const ids = [...new Set(userIds.map(String).filter(Boolean))]
  if (ids.length === 0) return 0
  const docs = ids.map((userId) => ({
    userId,
    tenantId: tenantId || "",
    title: payload.title,
    body: payload.body,
    type: payload.type || "system",
    link: payload.link || "",
    data: payload.data || {},
    deliveredAt: null,
  }))
  await PushOutbox.insertMany(docs, { ordered: false })
  return docs.length
}

async function allActiveDeviceUserIds(): Promise<string[]> {
  const tokens = await DeviceToken.find({ active: true }).select("userId").lean()
  return [...new Set(tokens.map((t) => String(t.userId || "")).filter(Boolean))]
}

/** Resolve parent/student user ids for a push audience. */
export async function resolveParentAudience(opts: {
  batches?: string[]
  studentIds?: string[]
  allParents?: boolean
}): Promise<string[]> {
  const ids = new Set<string>((opts.studentIds || []).map(String).filter(Boolean))

  if (opts.allParents) {
    for (const id of await allActiveDeviceUserIds()) ids.add(id)
    const students = await Student.find({
      $or: [{ status: "active" }, { status: { $exists: false } }, { status: null }],
    })
      .select("_id")
      .lean()
    for (const s of students) ids.add(String(s._id))
    return [...ids]
  }

  for (const batch of opts.batches || []) {
    const label = String(batch || "").trim()
    if (!label) continue
    for (const id of await findStudentIdsForBatch(label)) ids.add(id)
    for (const id of await findActiveDeviceUserIdsForBatch(label)) ids.add(id)
  }

  if (ids.size === 0) {
    for (const id of await allActiveDeviceUserIds()) ids.add(id)
  }
  return [...ids]
}

export type NotifyParentsOpts = {
  title: string
  body: string
  type?: string
  link?: string
  data?: Record<string, string>
  tenantId?: string
  createdBy?: string
  batches?: string[]
  studentIds?: string[]
  allParents?: boolean
  /** Also write a school notice row (shows in Notices API). */
  createSchoolNotice?: boolean
  targetBatchNames?: string[]
}

/** Core parent notify: outbox (+ optional school notice) + FCM when configured. */
export async function notifyParents(opts: NotifyParentsOpts) {
  const payload: PushPayload = {
    title: opts.title,
    body: opts.body,
    type: opts.type || "system",
    link: opts.link || "",
    data: opts.data || {},
  }

  if (opts.createSchoolNotice) {
    try {
      const batchNames =
        opts.targetBatchNames ||
        (opts.allParents ? ["All batches"] : opts.batches || [])
      await Notification.create({
        title: opts.title,
        description: opts.body,
        type: opts.type || "info",
        targetRoles: ["student"],
        link: opts.link,
        isSchoolNotice: true,
        targetBatchIds: opts.allParents ? ["all"] : [],
        targetBatchNames: batchNames,
        noticeDate: parseNoticeDate(new Date().toISOString()),
        createdBy: opts.createdBy || "System",
        tenantId: opts.tenantId,
      })
    } catch (err) {
      console.error("[push] Failed to create school notice:", err)
    }
  }

  const studentIds = await resolveParentAudience({
    batches: opts.batches,
    studentIds: opts.studentIds,
    allParents: opts.allParents,
  })

  console.log(
    `[push] type=${payload.type} audience=${studentIds.length} title="${payload.title}"`
  )

  const queued = await enqueueOutbox(studentIds, payload, opts.tenantId)
  const fcm = await sendPushToUserIds(studentIds, payload)
  return { ...fcm, queued, audience: studentIds.length }
}

export async function notifyHomeworkAssigned(opts: {
  title: string
  instructions?: string
  activity?: string
  batch: string
  dueDate?: string
  homeworkId?: string
  tenantId?: string
  createdBy?: string
}) {
  const batch = String(opts.batch || "").trim()
  const title = `New homework: ${opts.title || "Activity"}`
  const bodyParts = [
    opts.activity ? `${opts.activity}` : "",
    batch ? `for ${batch}` : "",
    opts.dueDate ? `· due ${opts.dueDate}` : "",
  ].filter(Boolean)
  const body =
    bodyParts.join(" ") ||
    String(opts.instructions || "A new homework was assigned.").slice(0, 160)

  return notifyParents({
    title,
    body,
    type: "homework",
    link: opts.homeworkId ? `/homework/${opts.homeworkId}` : "/homework",
    data: { homeworkId: String(opts.homeworkId || ""), batch },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    batches: batch ? [batch] : [],
    createSchoolNotice: true,
    targetBatchNames: batch ? [batch] : [],
  })
}

export async function notifyJournalPosted(opts: {
  title: string
  note?: string
  className?: string
  journalId?: string
  tenantId?: string
  createdBy?: string
  isUpdate?: boolean
}) {
  const batch = String(opts.className || "").trim()
  const moment = String(opts.title || "Classroom update").trim()
  const verb = opts.isUpdate ? "updated" : "posted"
  return notifyParents({
    title: `Daily Journal ${verb}`,
    body: `${moment}${batch ? ` · ${batch}` : ""}${
      opts.note ? ` — ${String(opts.note).replace(/\s+/g, " ").slice(0, 100)}` : ""
    }`.slice(0, 180),
    type: "journal",
    link: opts.journalId ? `/journal/${opts.journalId}` : "/journal",
    data: {
      journalId: String(opts.journalId || ""),
      batch,
      kind: "daily_journal",
    },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    batches: batch ? [batch] : undefined,
    allParents: !batch,
    createSchoolNotice: true,
    targetBatchNames: batch ? [batch] : ["All batches"],
  })
}

export async function notifySchoolNoticeCreated(opts: {
  title: string
  description: string
  type?: string
  noticeId?: string
  tenantId?: string
  createdBy?: string
  targetBatchNames?: string[]
  allBatches?: boolean
}) {
  const names = (opts.targetBatchNames || []).map(String).filter(Boolean)
  const all =
    opts.allBatches ||
    names.length === 0 ||
    names.some((n) => /all batches/i.test(n))
  return notifyParents({
    title: opts.title,
    body: String(opts.description || "").slice(0, 180),
    type: opts.type || "notice",
    link: opts.noticeId ? `/notices/${opts.noticeId}` : "/notices",
    data: { noticeId: String(opts.noticeId || "") },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    batches: all ? undefined : names,
    allParents: all,
    createSchoolNotice: false, // already created by caller
  })
}

export async function notifyAttendanceAlerts(opts: {
  date: string
  className?: string
  records: Array<{ entityId?: string; name?: string; status?: string }>
  tenantId?: string
  createdBy?: string
}) {
  const absent = (opts.records || []).filter((r) => {
    const s = String(r.status || "").toLowerCase()
    return s === "absent" || s === "leave" || s === "late"
  })
  if (absent.length === 0) return { success: 0, failure: 0, queued: 0, audience: 0 }

  const results = await Promise.all(
    absent.map((r) => {
      const studentId = String(r.entityId || "").trim()
      if (!studentId) return Promise.resolve({ success: 0, failure: 0, queued: 0, audience: 0 })
      const status = String(r.status || "absent")
      const label =
        status.toLowerCase() === "late"
          ? "marked late"
          : status.toLowerCase() === "leave"
            ? "on leave"
            : "marked absent"
      return notifyParents({
        title: `Attendance: ${r.name || "Your child"}`,
        body: `${r.name || "Your child"} was ${label} on ${opts.date}.`,
        type: "attendance",
        link: "/attendance",
        data: {
          studentId,
          date: opts.date,
          status,
          className: String(opts.className || ""),
        },
        tenantId: opts.tenantId,
        createdBy: opts.createdBy,
        studentIds: [studentId],
      })
    })
  )

  return results.reduce(
    (acc, r) => ({
      success: acc.success + (r.success || 0),
      failure: acc.failure + (r.failure || 0),
      queued: acc.queued + (r.queued || 0),
      audience: acc.audience + (r.audience || 0),
    }),
    { success: 0, failure: 0, queued: 0, audience: 0 }
  )
}

export async function notifyLeaveReviewed(opts: {
  childId?: string
  childName?: string
  status: string
  fromDate?: string
  toDate?: string
  tenantId?: string
  createdBy?: string
}) {
  const studentId = String(opts.childId || "").trim()
  if (!studentId) return { success: 0, failure: 0, queued: 0, audience: 0 }
  const status = String(opts.status || "").toLowerCase()
  if (!["approved", "rejected", "cancelled"].includes(status)) {
    return { success: 0, failure: 0, queued: 0, audience: 0 }
  }
  const name = opts.childName || "Your child"
  const range =
    opts.fromDate && opts.toDate
      ? `${opts.fromDate} → ${opts.toDate}`
      : opts.fromDate || ""
  return notifyParents({
    title: `Leave ${status}`,
    body: `${name}'s leave request was ${status}${range ? ` (${range})` : ""}.`,
    type: "leave",
    link: "/leave",
    data: { studentId, status },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    studentIds: [studentId],
  })
}

export async function notifyCalendarEvent(opts: {
  title: string
  date: string
  description?: string
  className?: string
  eventId?: string
  type?: string
  tenantId?: string
  createdBy?: string
}) {
  const batch = String(opts.className || "").trim()
  return notifyParents({
    title: `Calendar: ${opts.title}`,
    body: `${opts.date}${opts.description ? ` · ${opts.description}` : ""}`.slice(0, 160),
    type: opts.type || "event",
    link: opts.eventId ? `/calendar/${opts.eventId}` : "/calendar",
    data: { eventId: String(opts.eventId || ""), date: opts.date, batch },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    batches: batch ? [batch] : undefined,
    allParents: !batch,
    createSchoolNotice: true,
    targetBatchNames: batch ? [batch] : ["All batches"],
  })
}

export async function notifyMessageToParent(opts: {
  subject?: string
  body: string
  toId?: string
  to?: string
  from?: string
  messageId?: string
  type?: string
  tenantId?: string
}) {
  const toId = String(opts.toId || "").trim()
  const studentIds = toId ? [toId] : []
  // Announcements without toId → all parents
  const allParents = !toId || String(opts.type || "") === "announcement"
  return notifyParents({
    title: opts.subject || `Message from ${opts.from || "school"}`,
    body: String(opts.body || "").slice(0, 180),
    type: "message",
    link: opts.messageId ? `/messages/${opts.messageId}` : "/messages",
    data: { messageId: String(opts.messageId || ""), toId },
    tenantId: opts.tenantId,
    createdBy: opts.from,
    studentIds: allParents ? undefined : studentIds,
    allParents,
  })
}

export async function notifyFeesUpdated(opts: {
  studentId: string
  studentName?: string
  feesPaid?: number
  feesTotal?: number
  nextDueDate?: string | null
  tenantId?: string
  createdBy?: string
}) {
  const studentId = String(opts.studentId || "").trim()
  if (!studentId) return { success: 0, failure: 0, queued: 0, audience: 0 }
  const due = opts.nextDueDate ? ` Next due: ${opts.nextDueDate}.` : ""
  const paid =
    opts.feesPaid != null && opts.feesTotal != null
      ? ` Paid ₹${opts.feesPaid} of ₹${opts.feesTotal}.`
      : ""
  return notifyParents({
    title: `Fees update: ${opts.studentName || "Your child"}`,
    body: `Fee details were updated.${paid}${due}`.trim(),
    type: "fees",
    link: "/fees",
    data: { studentId },
    tenantId: opts.tenantId,
    createdBy: opts.createdBy,
    studentIds: [studentId],
  })
}
