// src/components/console/client.ts — the one fetch helper the console's client
// components use. Every route this agent owns answers with the foundation
// `ApiError` envelope on failure, so the message the operator sees is the
// message the server actually sent — never an invented "something went wrong".

import type { ApiError } from "@/contracts/api";

export interface ApiResult<T> {
  readonly ok: boolean;
  readonly status: number;
  readonly data: T | null;
  readonly error: string | null;
}

function messageOf(body: unknown, status: number): string {
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as ApiError).error === "object" &&
    typeof (body as ApiError).error.message === "string"
  ) {
    return (body as ApiError).error.message;
  }
  return `The server refused that request (${status}).`;
}

export async function callApi<T>(
  url: string,
  init: { method: string; body?: unknown },
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      cache: "no-store",
      headers:
        init.body === undefined ? {} : { "content-type": "application/json" },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      data: null,
      error: "The request never reached the server. Nothing was changed.",
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      data: null,
      error: messageOf(body, response.status),
    };
  }
  return { ok: true, status: response.status, data: body as T, error: null };
}
