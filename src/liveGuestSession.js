export function shouldConnectAsGuest({ requestStatus, roomMode, connecting = false }) {
  return requestStatus === 'approved' && roomMode !== 'guest' && !connecting;
}
