-- What the provider gave for this sign-in, encrypted: the ID token to sign out there, and the
-- refresh token to ask now and then whether the person may still sign in.
ALTER TABLE user_sessions
  ADD COLUMN id_token_wrapped TEXT,
  ADD COLUMN refresh_token_wrapped TEXT,
  ADD COLUMN provider_checked_at TIMESTAMPTZ;
