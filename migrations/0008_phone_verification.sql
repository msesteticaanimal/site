-- MS Estética Animal — verificação de posse do telefone por código OTP.
-- Códigos e tokens são armazenados apenas como hash; nenhum dado existente é apagado.

CREATE TABLE IF NOT EXISTS phone_otp_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_normalized TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  code_salt TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_phone_otp_codes_phone
  ON phone_otp_codes (phone_normalized, created_at);

CREATE INDEX IF NOT EXISTS idx_phone_otp_codes_expires
  ON phone_otp_codes (expires_at);

CREATE TABLE IF NOT EXISTS phone_verifications (
  token_hash TEXT PRIMARY KEY,
  phone_normalized TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_phone_verifications_phone
  ON phone_verifications (phone_normalized, expires_at);
