export function stopMediaStreamTracks(stream) {
  const tracks = stream?.getTracks?.() || [];
  tracks.forEach((track) => track.stop());
}
