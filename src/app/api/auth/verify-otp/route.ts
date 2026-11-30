import { NextResponse } from "next/server"

/**
 * Legacy OTP login is disabled. Parents must use mobile + PIN via /auth/login-pin.
 */
export async function POST() {
  return NextResponse.json(
    {
      message:
        "OTP login has been disabled. Please sign in with your mobile number and 4-digit PIN.",
    },
    { status: 410 }
  )
}
