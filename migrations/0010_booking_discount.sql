-- MS Estética Animal — desconto promocional/voucher nas solicitações.
-- Preserva os dados existentes: solicitações sem desconto ficam com 0 e nota vazia.

ALTER TABLE bookings ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN discount_note TEXT NOT NULL DEFAULT '';
