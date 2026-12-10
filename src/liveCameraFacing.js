export function getLiveCameraFacing(settings, fallback = 'user') {
  const facingMode = settings?.facingMode;
  return facingMode === 'user' || facingMode === 'environment' ? facingMode : fallback;
}
