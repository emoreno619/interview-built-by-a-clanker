export const sessionExpiredEvent = "storefront:session-expired";

const API_BASE = "http://localhost:3001";

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function getToken(): string | null {
  return localStorage.getItem("auth_token");
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const publicAuth = path === "/auth/login" || path === "/auth/register";
  const token = publicAuth ? null : getToken();
  const headers: Record<string, string> = {
    ...(options.body != null ? { "Content-Type": "application/json" } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    if (response.status === 401 && token && token === getToken()) {
      window.dispatchEvent(new Event(sessionExpiredEvent));
    }
    const body = await response.json().catch(() => ({}));
    const message = typeof body.error === "string"
      ? body.error
      : [...(body.error?.formErrors ?? []), ...Object.values(body.error?.fieldErrors ?? {}).flat()].join(". ");
    throw new ApiError(
      response.status,
      message || `Request failed: ${response.status}`,
    );
  }

  return response.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),

  post: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    }),

  put: <T>(path: string, body?: unknown) =>
    request<T>(path, {
      method: "PUT",
      body: body ? JSON.stringify(body) : undefined,
    }),

  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

export { ApiError };
