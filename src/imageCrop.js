export function getImageCropRect(sourceWidth, sourceHeight, aspectRatio, x = 50, y = 50, zoom = 1) {
  if (![sourceWidth, sourceHeight, aspectRatio].every(Number.isFinite)
    || sourceWidth <= 0 || sourceHeight <= 0 || aspectRatio <= 0) {
    throw new RangeError('Image dimensions and crop aspect ratio must be positive finite numbers.');
  }
  let width = sourceWidth;
  let height = sourceHeight;
  if (sourceWidth / sourceHeight > aspectRatio) width = sourceHeight * aspectRatio;
  else height = sourceWidth / aspectRatio;
  const safeZoom = Math.min(3, Math.max(1, Number(zoom) || 1));
  width /= safeZoom;
  height /= safeZoom;
  const maxX = Math.max(0, sourceWidth - width);
  const maxY = Math.max(0, sourceHeight - height);
  const safeX = Math.min(100, Math.max(0, Number(x) || 0));
  const safeY = Math.min(100, Math.max(0, Number(y) || 0));
  return { x: maxX * safeX / 100, y: maxY * safeY / 100, width, height };
}


export function getDraggedCropPosition(currentX, currentY, deltaX, deltaY) {
  if (![currentX, currentY, deltaX, deltaY].every(Number.isFinite)) {
    throw new RangeError('Crop positions and drag deltas must be finite numbers.');
  }
  return {
    x: Math.min(100, Math.max(0, currentX - deltaX)),
    y: Math.min(100, Math.max(0, currentY - deltaY))
  };
}
