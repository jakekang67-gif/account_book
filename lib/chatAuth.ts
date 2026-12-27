import { supabase } from "@/lib/supabase";

/**
 * /api/chat 요청 헤더를 만듭니다.
 * 현재 로그인 세션의 access token을 `Authorization: Bearer ...`로 함께 보냅니다.
 * (세션이 만료 직전이면 supabase-js가 먼저 자동 갱신합니다.)
 */
export async function getChatRequestHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // 세션을 읽지 못해도 요청은 보내고, 서버가 401로 응답하게 둡니다.
  }
  return headers;
}
