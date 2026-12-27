import { createClient, type User } from "@supabase/supabase-js";

/**
 * 서버(API 라우트)에서 요청 헤더의 Supabase access token을 검증합니다.
 *
 * 클라이언트는 로그인 세션을 localStorage/sessionStorage에 보관하므로
 * 쿠키 대신 `Authorization: Bearer <access_token>` 헤더로 토큰을 보냅니다.
 * 토큰이 없거나 유효하지 않으면 null을 돌려줍니다.
 */
export async function getVerifiedUser(request: Request): Promise<User | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL 또는 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY(ANON_KEY)가 설정되지 않았습니다.",
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match?.[1]?.trim();
  if (!token) return null;

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null;
  }
}
