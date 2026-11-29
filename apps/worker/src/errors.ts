/**
 * Domain error for media processing jobs.
 * Non-retryable errors route straight to the dead-letter queue without wasting retries.
 */
export class ProcessingError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, retryable = true) {
    super(message);
    this.name = "ProcessingError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function extractErrorInfo(error: unknown): {
  code: string;
  message: string;
  retryable: boolean;
} {
  if (error instanceof ProcessingError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  if (error instanceof Error) {
    return {
      code: "processing_failed",
      message: error.message,
      retryable: true,
    };
  }
  return {
    code: "processing_failed",
    message: String(error),
    retryable: true,
  };
}
