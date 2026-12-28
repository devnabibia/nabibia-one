-- One row per M-Pesa prompt, so money received can be matched to sales.
CREATE TABLE mpesa_payments (
  checkout_request_id TEXT PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id),
  phone        TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed')),
  sale_id      BIGINT UNIQUE REFERENCES sales(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_mpesa_created ON mpesa_payments(created_at);
