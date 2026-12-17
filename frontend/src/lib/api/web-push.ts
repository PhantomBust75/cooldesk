import { apiClient } from "@/lib/api/client";

export type WebPushAudience = "user" | "dealer";

function endpoint(audience: WebPushAudience): string {
  return audience === "dealer" ? "/dealer/notifications/web-push-token" : "/notifications/web-push-token";
}

export function registerWebPushToken(
  audience: WebPushAudience,
  token: string,
  installationId: string,
): Promise<{ ok: true }> {
  return apiClient.post<{ ok: true }>(endpoint(audience), { token, installationId });
}

export function removeWebPushToken(
  audience: WebPushAudience,
  installationId: string,
): Promise<{ ok: true }> {
  return apiClient.delete<{ ok: true }>(endpoint(audience), { body: { installationId } });
}
