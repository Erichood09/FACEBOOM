export function canAttemptInitialLiveJoin({ initialStreamId, attempted, failed, streamsLoaded, busy, activeStream }) {
  return Boolean(initialStreamId) && !attempted && !failed && streamsLoaded && !busy && !activeStream;
}
