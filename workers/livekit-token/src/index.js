import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { isAccountEligible } from '../../shared/accountStatus.js';

const DEFAULT_FIREBASE_PROJECT_ID = 'faceboom-46273';
const FIREBASE_PROJECT_IDS = (env) => (env.FIREBASE_PROJECT_IDS || DEFAULT_FIREBASE_PROJECT_ID).split(',').map((value) => value.trim()).filter(Boolean);
const FIREBASE_KEYS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

function json(body, status = 200, origin = '*') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' }
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowedOrigins = (env.FACEBOOM_ORIGINS || env.FACEBOOM_ORIGIN || '').split(',').map((value) => value.trim()).filter(Boolean);
    if (!allowedOrigins.includes(origin)) return json({ error: 'Origin not allowed.' }, 403, origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' } });
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, origin);

    let diagnosticStage = 'read_firebase_token';
    try {
      const authorization = request.headers.get('Authorization') || '';
      const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!idToken) return json({ error: 'Sign in to FACEBOOM first.' }, 401, origin);

      diagnosticStage = 'verify_firebase_token';
      let payload;
      let verifiedProjectId = '';
      for (const projectId of FIREBASE_PROJECT_IDS(env)) {
        try {
          const verified = await jwtVerify(idToken, FIREBASE_KEYS, {
            issuer: `https://securetoken.google.com/${projectId}`,
            audience: projectId
          });
          payload = verified.payload;
          verifiedProjectId = projectId;
          break;
        } catch {
          // Try the next explicitly allowlisted Firebase project.
        }
      }
      if (!payload || !verifiedProjectId) return json({ error: 'Invalid account token.' }, 401, origin);
      const uid = payload.sub;
      if (!uid || typeof uid !== 'string') return json({ error: 'Invalid account token.' }, 401, origin);

      diagnosticStage = 'read_live_request';
      const body = await request.json();
      const streamId = String(body.streamId || '');
      const mode = body.mode;
      const action = body.action || '';
      const isRemoveGuestAction = action === 'remove_guest';
      const isRemoveViewerAction = action === 'remove_viewer';
      const isEndBroadcastAction = action === 'end_broadcast';
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(streamId)
        || (!isRemoveGuestAction && !isRemoveViewerAction && !isEndBroadcastAction && !['host', 'viewer', 'guest'].includes(mode))
        || (action && !isRemoveGuestAction && !isRemoveViewerAction && !isEndBroadcastAction)) {
        return json({ error: 'Invalid live session.' }, 400, origin);
      }

      diagnosticStage = 'load_user_profile';
      const profileResponse = await fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/users/${uid}`, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (!profileResponse.ok) return json({ error: 'Could not verify your FACEBOOM account.' }, 403, origin);
      diagnosticStage = 'read_user_profile';
      const profileDocument = await profileResponse.json();
      if (!isAccountEligible(profileDocument.fields)) {
        return json({ error: 'Your account cannot join a live broadcast.' }, 403, origin);
      }

      diagnosticStage = 'load_live_stream';
      const streamResponse = await fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/liveStreams/${streamId}`, {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (!streamResponse.ok) return json({ error: 'This live broadcast is no longer available.' }, 404, origin);
      diagnosticStage = 'read_live_stream';
      const streamDocument = await streamResponse.json();
      const streamStatus = streamDocument.fields?.status?.stringValue;
      const hostUid = streamDocument.fields?.hostUid?.stringValue;
      const lastHeartbeat = streamDocument.fields?.lastHeartbeat?.timestampValue || '';
      const isHost = uid === hostUid;


      // A viewer or guest must not receive a room token when either member
      // has blocked the other. Read both block directions using the caller's
      // Firebase token; fail closed on unexpected lookup failures.
      if (!isHost && (mode === 'viewer' || mode === 'guest')) {
        diagnosticStage = 'check_live_block_relationship';
        const blockPaths = [
          `users/${uid}/blocked/${hostUid}`,
          `users/${uid}/blockedBy/${hostUid}`
        ];
        const blockResponses = await Promise.all(blockPaths.map((path) =>
          fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/${path}`, {
            headers: { Authorization: `Bearer ${idToken}` }
          })
        ));
        if (blockResponses.some((response) => response.status !== 200 && response.status !== 404)) {
          return json({ error: 'Unable to verify live broadcast privacy settings.' }, 403, origin);
        }
        if (blockResponses.some((response) => response.ok)) {
          return json({ error: 'You cannot join this broadcast because a block restriction is active.' }, 403, origin);
        }
      }
      if (isEndBroadcastAction) {
        if (!isHost) return json({ error: 'Only the host can end this broadcast.' }, 403, origin);
        if (streamStatus !== 'live' || !lastHeartbeat || Date.now() - Date.parse(lastHeartbeat) > 90000) {
          return json({ error: 'This broadcast is no longer active.' }, 410, origin);
        }
        diagnosticStage = 'disconnect_live_room';
        const roomService = new RoomServiceClient(env.LIVEKIT_SERVER_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
        const roomName = `faceboom-${streamId}`;
        const rooms = await roomService.listRooms([roomName]);
        if (rooms.some((liveRoom) => liveRoom.name === roomName)) await roomService.deleteRoom(roomName);
        return json({ ended: true, roomDeleted: rooms.some((liveRoom) => liveRoom.name === roomName) }, 200, origin);
      }
      if (streamStatus !== 'live' || !lastHeartbeat || Date.now() - Date.parse(lastHeartbeat) > 90000) {
        return json({ error: 'This broadcast is no longer active.' }, 410, origin);
      }
      if (isRemoveViewerAction) {
        if (!isHost) return json({ error: 'Only the host can remove a viewer.' }, 403, origin);
        const viewerUid = String(body.viewerUid || '');
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(viewerUid) || viewerUid === uid) {
          return json({ error: 'Invalid viewer account.' }, 400, origin);
        }
        diagnosticStage = 'verify_viewer_is_not_approved_guest';
        const guestResponse = await fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/liveStreams/${streamId}/guestRequests/${viewerUid}`, {
          headers: { Authorization: `Bearer ${idToken}` }
        });
        if (!guestResponse.ok && guestResponse.status !== 404) {
          return json({ error: 'Unable to verify the viewer role.' }, 403, origin);
        }
        if (guestResponse.ok) {
          const guestDocument = await guestResponse.json();
          if (guestDocument.fields?.status?.stringValue === 'approved') {
            return json({ error: 'Use the guest controls to revoke and remove an approved guest.' }, 409, origin);
          }
        }
        diagnosticStage = 'remove_live_viewer';
        const roomService = new RoomServiceClient(env.LIVEKIT_SERVER_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
        const roomName = `faceboom-${streamId}`;
        const participants = await roomService.listParticipants(roomName);
        const viewerIsConnected = participants.some((participant) => participant.identity === viewerUid);
        if (viewerIsConnected) await roomService.removeParticipant(roomName, viewerUid);
        return json({ removed: true, wasConnected: viewerIsConnected }, 200, origin);
      }
      if (isRemoveGuestAction) {
        if (!isHost) return json({ error: 'Only the host can remove a live guest.' }, 403, origin);
        const guestUid = String(body.guestUid || '');
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(guestUid) || guestUid === uid) {
          return json({ error: 'Invalid guest account.' }, 400, origin);
        }
        diagnosticStage = 'verify_guest_revocation';
        const guestResponse = await fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/liveStreams/${streamId}/guestRequests/${guestUid}`, {
          headers: { Authorization: `Bearer ${idToken}` }
        });
        if (!guestResponse.ok) return json({ error: 'Guest request was not found.' }, 404, origin);
        const guestDocument = await guestResponse.json();
        if (guestDocument.fields?.status?.stringValue !== 'revoked') {
          return json({ error: 'Revoke the guest approval before disconnecting the guest.' }, 409, origin);
        }
        diagnosticStage = 'remove_live_guest';
        const roomService = new RoomServiceClient(env.LIVEKIT_SERVER_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
        const roomName = `faceboom-${streamId}`;
        const participants = await roomService.listParticipants(roomName);
        const guestIsConnected = participants.some((participant) => participant.identity === guestUid);
        if (guestIsConnected) await roomService.removeParticipant(roomName, guestUid);
        return json({ removed: true, wasConnected: guestIsConnected }, 200, origin);
      }
      if ((mode === 'host' && !isHost) || ((mode === 'viewer' || mode === 'guest') && isHost)) {
        return json({ error: 'You are not authorized for this live session.' }, 403, origin);
      }
      if (mode === 'guest') {
        diagnosticStage = 'verify_guest_approval';
        const guestResponse = await fetch(`https://firestore.googleapis.com/v1/projects/${verifiedProjectId}/databases/(default)/documents/liveStreams/${streamId}/guestRequests/${uid}`, { headers: { Authorization: `Bearer ${idToken}` } });
        if (!guestResponse.ok) return json({ error: 'Guest approval was not found.' }, 403, origin);
        const guestDocument = await guestResponse.json();
        if (guestDocument.fields?.status?.stringValue !== 'approved') return json({ error: 'The host has not approved your guest request.' }, 403, origin);
      }

      diagnosticStage = 'sign_livekit_token_check_secrets';
      const accessToken = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
        identity: uid,
        name: profileDocument.fields?.fullName?.stringValue || 'FACEBOOM member',
        ttl: mode === 'guest' ? '5m' : '1h'
      });
      accessToken.addGrant({
        roomJoin: true,
        room: `faceboom-${streamId}`,
        canPublish: mode === 'host' || mode === 'guest',
        canSubscribe: true,
        canPublishData: mode === 'host' || mode === 'guest'
      });
      const token = await accessToken.toJwt();
      return json({ token }, 200, origin);
    } catch (error) {
      console.error('Live token failure stage:', diagnosticStage, 'error name:', error?.name || 'UnknownError');
      return json({ error: 'Unable to authorize this live session.', diagnostic: diagnosticStage }, 500, origin);
    }
  }
};
