export function isTouchDoubleTap(pointerType, previousTapAt, currentTime, maxInterval = 320) {
  return pointerType === 'touch'
    && Number.isFinite(previousTapAt)
    && Number.isFinite(currentTime)
    && previousTapAt > 0
    && currentTime >= previousTapAt
    && currentTime - previousTapAt <= maxInterval;
}
