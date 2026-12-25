-- Set while a TUS client sends bytes, so two of them cannot write to one upload at the same time.
ALTER TABLE uploads ADD COLUMN locked_until TIMESTAMPTZ;
