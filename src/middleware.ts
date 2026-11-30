import { NextRequest, NextResponse } from "next/server"

function allowedOrigins(): string[] {
  const fromEnv = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  if (fromEnv.length) return fromEnv
  return [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:4000",
    "http://127.0.0.1:4000",
  ]
}

function corsHeaders(req: NextRequest): HeadersInit {
  const origin = req.headers.get("origin") || ""
  const allowed = allowedOrigins()
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  }
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin
  }
  return headers
}

export function middleware(req: NextRequest) {
  if (req.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: corsHeaders(req),
    })
  }

  const res = NextResponse.next()
  const headers = corsHeaders(req)
  for (const [key, value] of Object.entries(headers)) {
    res.headers.set(key, value)
  }
  return res
}

export const config = {
  matcher: "/api/:path*",
}
