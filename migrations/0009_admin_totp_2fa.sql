-- MS Estética Animal — autenticação em duas etapas (TOTP) para o painel admin.
-- Preserva administradores e sessões existentes; o 2FA é ativado no próximo login.

ALTER TABLE admins ADD COLUMN totp_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE admins ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admins ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
