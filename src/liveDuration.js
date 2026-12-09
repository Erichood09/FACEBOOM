export function formatLiveDuration(createdAt, now = Date.now()) {
  let startedAt = null;
  try {
    if (createdAt && typeof createdAt.toMillis === 'function') {
      startedAt = createdAt.toMillis();
    } else if (createdAt instanceof Date) {
      startedAt = createdAt.getTime();
    } else if (typeof createdAt === 'number') {
      startedAt = createdAt;
    }
  } catch {
    startedAt = null;
  }

  if (!Number.isFinite(startedAt) || startedAt <= 0 || !Number.isFinite(now) || now < startedAt) {
    return 'Starting';
  }

  const totalSeconds = Math.floor((now - startedAt) / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const twoDigits = (value) => String(value).padStart(2, '0');

  return hours > 0
    ? `${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}`
    : `${twoDigits(Math.floor(totalSeconds / 60))}:${twoDigits(seconds)}`;
}
