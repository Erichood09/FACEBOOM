export function filterLiveStreams(streams, options = {}) {
  const search = String(options.search || '').trim().toLocaleLowerCase();
  const category = String(options.category || 'All');
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const excludeHostUid = options.excludeHostUid || '';

  return (Array.isArray(streams) ? streams : [])
    .filter((stream) => {
      if (!stream || stream.status !== 'live' || stream.hostUid === excludeHostUid) return false;
      const heartbeat = stream.lastHeartbeat;
      const heartbeatMs = typeof heartbeat?.toMillis === 'function'
        ? heartbeat.toMillis()
        : Number.NaN;
      if (!Number.isFinite(heartbeatMs) || now - heartbeatMs >= 90000 || heartbeatMs > now + 30000) return false;
      if (category !== 'All' && (stream.category || 'Live') !== category) return false;
      if (!search) return true;
      return [stream.title, stream.hostName, stream.category]
        .some((value) => String(value || '').toLocaleLowerCase().includes(search));
    })
    .sort((a, b) => b.lastHeartbeat.toMillis() - a.lastHeartbeat.toMillis());
}
