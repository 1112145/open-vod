-- The time step of the last code that was accepted, so that no code works twice.
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
