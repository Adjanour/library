/**
 * Errors shown to people. `message` is the human sentence, `detail` keeps
 * the raw technical cause (status line, browser fetch error) for the small
 * mono line under it — friendly on the surface, honest underneath.
 */
export class ApiError extends Error {
  readonly status?: number;
  readonly detail: string;

  constructor(message: string, detail: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.detail = detail;
    this.status = status;
  }
}

export function unreachableError(detail: string): ApiError {
  return new ApiError(
    "Can't reach the Library runtime. Is it running on port 3000?",
    detail,
  );
}

export function httpStatusError(status: number, statusText: string): ApiError {
  const detail = `${status} ${statusText}`.trim();
  if (status === 502 || status === 503 || status === 504) {
    return new ApiError(
      "Can't reach the Library runtime. Is it running on port 3000?",
      detail,
      status,
    );
  }
  if (status === 404) {
    return new ApiError('That item no longer exists in the library.', detail, status);
  }
  if (status === 401 || status === 403) {
    return new ApiError('The Library runtime refused this request.', detail, status);
  }
  if (status >= 500) {
    return new ApiError('The Library runtime ran into a problem.', detail, status);
  }
  return new ApiError(`Request failed (${status}).`, detail, status);
}

export function describeApiError(
  cause: unknown,
  fallback: string,
): { message: string; detail?: string } {
  if (cause instanceof ApiError) {
    return {
      message: cause.message,
      detail: cause.detail && cause.detail !== cause.message ? cause.detail : undefined,
    };
  }
  if (cause instanceof Error) return { message: fallback, detail: cause.message };
  return { message: fallback };
}
