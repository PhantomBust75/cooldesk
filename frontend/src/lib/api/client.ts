import type { SessionState } from "@/types/auth";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

const SESSION_STORAGE_KEY = "cooldesk.session";

export class ApiError extends Error {
  public readonly status: number;
  public readonly payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

function readSessionFromStorage(): SessionState | null {
  if (typeof window === "undefined") {
    return null;
  }

  const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as SessionState;
  } catch {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    return null;
  }
}

// Guards against every in-flight request redirecting at once when a token
// expires (a page can easily have several queries in flight together).
let isRedirectingToLogin = false;

function redirectToExpiredLogin(): void {
  if (typeof window === "undefined" || isRedirectingToLogin) {
    return;
  }
  // Login itself calls apiClient with `auth: false`, so this only ever runs
  // for requests that carried a token — never for a failed login attempt.
  if (window.location.pathname === "/login") {
    return;
  }

  isRedirectingToLogin = true;
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
  const next = encodeURIComponent(window.location.pathname || "/dashboard");
  window.location.assign(`/login?next=${next}&expired=1`);
}

type RequestOptions = {
  auth?: boolean;
  body?: unknown;
  headers?: Record<string, string>;
  params?: Record<string, string | number | boolean | undefined | null>;
};

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { auth = true, body, headers = {}, params } = options;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const queryString = params
    ? new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => [k, String(v)]),
      ).toString()
    : '';
  const fullPath = queryString ? `${normalizedPath}?${queryString}` : normalizedPath;

  // A file upload sends FormData, and the browser writes its own multipart Content-Type.
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const requestHeaders: Record<string, string> = {
    ...(isForm ? {} : { "Content-Type": "application/json" }),
    ...headers,
  };

  if (auth) {
    const session = readSessionFromStorage();
    if (session?.accessToken) {
      requestHeaders.Authorization = `Bearer ${session.accessToken}`;
    }
  }

  const response = await fetch(`${API_BASE_URL}${fullPath}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    cache: "no-store",
  });

  const textPayload = await response.text();
  const payload = textPayload ? safelyParseJson(textPayload) : null;

  if (!response.ok) {
    // 401 on an authenticated request means the token is missing/expired/invalid
    // (all three guards throw UnauthorizedException for that) — not a bad
    // password, since login always calls this with `auth: false`.
    if (response.status === 401 && auth) {
      redirectToExpiredLogin();
    }

    const message =
      typeof payload === "object" &&
      payload !== null &&
      "message" in payload &&
      typeof (payload as { message: unknown }).message === "string"
        ? (payload as { message: string }).message
        : `Request failed with status ${response.status}`;

    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}

export type StreamEvent = { type: string; data: string };

// Reads a server-sent event stream. EventSource cannot send the session token, so this uses fetch.
// Resolves when the server ends the stream; rejects when the connection fails or is refused.
async function stream(path: string, onEvent: (event: StreamEvent) => void, signal: AbortSignal): Promise<void> {
  const session = readSessionFromStorage();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      Accept: "text/event-stream",
      ...(session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
    },
    cache: "no-store",
    signal,
  });
  if (!response.ok || !response.body) {
    if (response.status === 401) {
      redirectToExpiredLogin();
    }
    throw new ApiError(`Request failed with status ${response.status}`, response.status, null);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      let type = "message";
      const data: string[] = [];
      for (const line of buffer.slice(0, end).split("\n")) {
        if (line.startsWith("event:")) type = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      onEvent({ type, data: data.join("\n") });
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
    }
  }
}

function safelyParseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export const apiClient = {
  get: <T>(path: string, options?: Omit<RequestOptions, "body">) =>
    request<T>("GET", path, options),
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "body">) =>
    request<T>("POST", path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "body">) =>
    request<T>("PATCH", path, { ...options, body }),
  stream,
  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "body">) =>
    request<T>("PUT", path, { ...options, body }),
  delete: <T>(path: string, options?: RequestOptions) =>
    request<T>("DELETE", path, options),
};

export { SESSION_STORAGE_KEY };
