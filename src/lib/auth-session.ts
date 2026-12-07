import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { formatErrorDetails } from "./error-details";

export class InvalidSessionError extends Error {
  constructor(message = "Please sign in again.") {
    super(message);
    this.name = "InvalidSessionError";
  }
}

function invalidSession(message?: string) {
  const error = new InvalidSessionError(message);
  redirectToSignIn(error);
  return error;
}

function errorFields(error: unknown) {
  if (!error || typeof error !== "object") return {};
  return error as { code?: unknown; status?: unknown; name?: unknown; message?: unknown };
}

export function isAuthenticationError(error: unknown): boolean {
  const fields = errorFields(error);
  const code = String(fields.code ?? "");
  const status = Number(fields.status ?? 0);
  const name = String(fields.name ?? "");
  const message = String(fields.message ?? error ?? "");
  return error instanceof InvalidSessionError
    || code === "42501"
    || code === "PGRST301"
    || code === "PGRST302"
    || status === 401
    || name.startsWith("Auth")
    || /(?:JWT|refresh token|session).*(?:expired|invalid|missing|revoked)|(?:invalid|missing) (?:JWT|session|refresh token)/i.test(message);
}

export async function requireActiveSession(supabase: SupabaseClient): Promise<Session> {
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    if (isAuthenticationError(error)) throw invalidSession(formatErrorDetails(error));
    throw error;
  }
  if (!data.session?.user || !data.session.refresh_token) throw invalidSession();

  let session = data.session;
  let refreshed = false;
  const refresh = async () => {
    const result = await supabase.auth.refreshSession({ refresh_token: session.refresh_token });
    if (result.error || !result.data.session?.user || !result.data.session.refresh_token) {
      throw invalidSession(result.error ? formatErrorDetails(result.error) : undefined);
    }
    session = result.data.session;
    refreshed = true;
  };

  if (!session.expires_at || session.expires_at <= Math.floor(Date.now() / 1000) + 120) await refresh();
  let userResult = await supabase.auth.getUser(session.access_token);
  if (userResult.error && isAuthenticationError(userResult.error) && !refreshed) {
    await refresh();
    userResult = await supabase.auth.getUser(session.access_token);
  }
  if (userResult.error) {
    if (isAuthenticationError(userResult.error)) throw invalidSession(formatErrorDetails(userResult.error));
    throw userResult.error;
  }
  if (!userResult.data.user) throw invalidSession();
  return { ...session, user: userResult.data.user };
}

export function redirectToSignIn(error: unknown): boolean {
  if (!isAuthenticationError(error) || typeof window === "undefined" || window.location.pathname === "/login") return false;
  try { window.sessionStorage.setItem("sj-session-expired", "1"); } catch { /* storage may be disabled */ }
  window.location.replace("/login?reason=session");
  return true;
}
