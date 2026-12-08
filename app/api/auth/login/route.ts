import { NextResponse } from "next/server";
import { handleLoginPost } from "../../../../lib/server-auth";

/**
 * POST /api/auth/login
 * Authenticates users via HTTP POST so credentials are never sent in URL query params.
 */
export async function POST(request: Request) {
  return handleLoginPost(request, "/auth/login");
}

/**
 * Reject GET requests cleanly so credentials can never be submitted via query parameters.
 */
export async function GET(request: Request) {
  return NextResponse.redirect(new URL("/auth/login", request.url), {
    status: 303,
  });
}

