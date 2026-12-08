export function isAccountEligible(fields, now = Date.now()) {
  const status = fields?.accountStatus?.stringValue;
  if (status === 'active') return true;
  if (status !== 'suspended') return false;

  const suspensionUntil = fields?.suspensionUntil?.timestampValue;
  if (typeof suspensionUntil !== 'string' || !suspensionUntil) return false;
  const suspensionExpiry = Date.parse(suspensionUntil);
  return Number.isFinite(suspensionExpiry) && suspensionExpiry <= now;
}
