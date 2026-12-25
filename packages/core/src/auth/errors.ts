export type AuthErrorCode =
  | "invalid_credentials"
  | "too_many_attempts"
  | "provider_disabled"
  | "sign_in_failed"
  | "no_role"
  | "email_not_verified"
  | "not_invited"
  | "invalid_api_token"
  | "invalid_code"
  | "two_factor_enabled"
  | "two_factor_not_set_up"
  | "two_factor_required"
  | "invalid_link"
  | "password_too_short"
  | "password_too_long"
  | "email_taken"
  | "last_owner"
  | "role_managed_by_provider";

/** A sign-in or account rule that refused a request. The message is safe to show to people. */
export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}
