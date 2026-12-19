import "server-only";

/**
 * Errors carry a stable machine code. The client translates `errors.<code>`
 * into the user's language, so server responses never contain English-only UI text.
 */
export class AppError extends Error {
  constructor(
    public code: string,
    public status = 400,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const unauthorized = () => new AppError("unauthorized", 401);
export const forbidden = () => new AppError("forbidden", 403);
export const notFound = () => new AppError("not_found", 404);
export const rateLimited = (retryAfter: number) => new AppError("rate_limited", 429, { retryAfter });
