-- Which app sent each ping: CoolDesk, Kaze Browser, or a standalone surface.
-- Additive: rows before this (and pings from older apps) are CoolDesk.
ALTER TABLE pings ADD COLUMN product TEXT NOT NULL DEFAULT 'cooldesk';
CREATE INDEX IF NOT EXISTS idx_pings_product_date ON pings(product, date);
