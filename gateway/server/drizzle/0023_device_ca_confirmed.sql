-- The fingerprint of the CA a trusted device last confirmed it trusts, so the CA panel
-- can show which devices have the new CA during the overlap.
ALTER TABLE "trusted_devices" ADD COLUMN "ca_confirmed_fingerprint" text;
