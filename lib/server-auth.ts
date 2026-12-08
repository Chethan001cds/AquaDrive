import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { User } from "./types";

export interface ServerLoginResult {
  success: boolean;
  status: number;
  user?: User;
  session?: {
    access_token: string;
    refresh_token: string;
  };
  error?: string;
}

/**
 * Extracts email and password from either a JSON body or form-encoded POST submission.
 */
export async function parseCredentialsFromRequest(
  request: Request
): Promise<{ email: string; password: string; isFormSubmission: boolean } | null> {
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return null;
    return {
      email: typeof body.email === "string" ? body.email : "",
      password: typeof body.password === "string" ? body.password : "",
      isFormSubmission: false,
    };
  }

  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const formData = await request.formData().catch(() => null);
    if (!formData) return null;
    const email = formData.get("email");
    const password = formData.get("password");
    return {
      email: typeof email === "string" ? email : "",
      password: typeof password === "string" ? password : "",
      isFormSubmission: true,
    };
  }

  return null;
}

/**
 * Authenticates a user server-side against Supabase Auth using POST credentials.
 * Optionally enforces a required role (e.g. "admin").
 */
export async function authenticateWithPassword(
  rawEmail: string,
  password: string,
  requiredRole?: User["role"]
): Promise<ServerLoginResult> {
  const cleanEmail = rawEmail.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return {
      success: false,
      status: 400,
      error: "Email and password are required.",
    };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.error(
      "[Auth API] Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
    );
    return {
      success: false,
      status: 500,
      error: "Server authentication configuration is missing.",
    };
  }

  const serverClient = createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data, error } = await serverClient.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error) {
    console.warn(`[Auth API] Sign-in failed for ${cleanEmail}: ${error.message}`);
    const msg = error.message.toLowerCase();
    if (msg.includes("email not confirmed")) {
      return {
        success: false,
        status: 401,
        error:
          "Email is not confirmed yet. Please confirm the account in Supabase Dashboard → Authentication → Users.",
      };
    }
    if (msg.includes("invalid login credentials")) {
      return {
        success: false,
        status: 401,
        error: "Invalid email or password.",
      };
    }
    return {
      success: false,
      status: 401,
      error: error.message || "Invalid email or password.",
    };
  }

  if (!data.user || !data.session) {
    return {
      success: false,
      status: 401,
      error: "Login failed. No session was created.",
    };
  }

  const meta = data.user.user_metadata || {};
  const appMeta = data.user.app_metadata || {};
  const role =
    (appMeta.role as User["role"]) ||
    (meta.role as User["role"]) ||
    "customer";

  if (requiredRole && role !== requiredRole) {
    return {
      success: false,
      status: 403,
      error:
        requiredRole === "admin"
          ? `Access denied. Account role is "${role}", admin credentials required.`
          : `Access denied. ${requiredRole} credentials required.`,
    };
  }

  return {
    success: true,
    status: 200,
    user: {
      id: data.user.id,
      email: data.user.email || cleanEmail,
      full_name:
        (meta.full_name as string) || (meta.name as string) || "Customer",
      phone: (meta.phone as string) || "",
      role,
      is_active: true,
      created_at: new Date().toISOString(),
    },
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    },
  };
}

/**
 * Shared POST handler for login API endpoints.
 */
export async function handleLoginPost(
  request: Request,
  fallbackPath: string,
  requiredRole?: User["role"]
): Promise<NextResponse> {
  try {
    const parsed = await parseCredentialsFromRequest(request);
    if (!parsed) {
      return NextResponse.json(
        { success: false, error: "Invalid request body." },
        { status: 400 }
      );
    }

    const result = await authenticateWithPassword(
      parsed.email,
      parsed.password,
      requiredRole
    );

    // If a native HTML form submitted before JS hydrated, redirect cleanly without credentials in the URL
    if (parsed.isFormSubmission) {
      const targetUrl = new URL(fallbackPath, request.url);
      targetUrl.searchParams.set(
        "error",
        result.error || "Please wait for the page to finish loading and sign in again."
      );
      return NextResponse.redirect(targetUrl, { status: 303 });
    }

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      user: result.user,
      session: result.session,
    });
  } catch (err) {
    console.error("[Auth API] Unexpected error during POST login:", err);
    return NextResponse.json(
      { success: false, error: "An unexpected error occurred during login." },
      { status: 500 }
    );
  }
}

