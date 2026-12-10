import { useEffect, useRef, useState } from 'react';
import { collection, deleteDoc, doc, writeBatch, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, limit, runTransaction } from 'firebase/firestore';
import { Room, RoomEvent, ConnectionQuality } from 'livekit-client';
import { db } from './firebase';
import { isTouchDoubleTap } from './liveGestures';
import { formatLiveDuration } from './liveDuration';
import { getLiveConnectionQualityLabel } from './liveConnectionQuality';
import { filterLiveStreams } from './liveDiscovery';
import { filterLiveQuestions } from './liveQuestions';
import { uploadToCloudinary } from './cloudinary';
import { stopMediaStreamTracks } from './liveMediaCleanup';
import { shouldConnectAsGuest } from './liveGuestSession';
import { canAttemptInitialLiveJoin } from './liveDeepLink';
import { getLiveCameraFacing } from './liveCameraFacing';

const tokenEndpoint = import.meta.env.VITE_LIVEKIT_TOKEN_URL || '';
const livekitUrl = import.meta.env.VITE_LIVEKIT_WS_URL || '';

export default function LivePanel({ user, profile, onBack, initialStreamId = '' }) {
  const [streams, setStreams] = useState([]);
  const [streamsLoaded, setStreamsLoaded] = useState(false);
  const [liveSearch, setLiveSearch] = useState('');
  const [liveCategoryFilter, setLiveCategoryFilter] = useState('All');
  const initialJoinAttempted = useRef(false);
  const [initialJoinFailed, setInitialJoinFailed] = useState(false);
  const [activeStream, setActiveStream] = useState(null);
  const [title, setTitle] = useState('');
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [liveCategory, setLiveCategory] = useState('Talk');
  const [overlayTheme, setOverlayTheme] = useState('neon');
  const [overlayLayout, setOverlayLayout] = useState('lower-third');
  const [overlayName, setOverlayName] = useState(profile?.displayName || profile?.fullName || user?.displayName || 'FACEBOOM Creator');
  const [overlayTitle, setOverlayTitle] = useState('Live on FACEBOOM');
  const [overlayAccessKey, setOverlayAccessKey] = useState('');
  const [overlaySound, setOverlaySound] = useState(false);
  const [overlaySoundStyle, setOverlaySoundStyle] = useState('chime');
  const [overlayTestNonce, setOverlayTestNonce] = useState(0);
  const [overlayTestType, setOverlayTestType] = useState('comment');
  const overlayEventRefs = useRef([]);
  const [previewStream, setPreviewStream] = useState(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewRequestId = useRef(0);
  const [cameraInputs, setCameraInputs] = useState([]);
  const [microphoneInputs, setMicrophoneInputs] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [selectedMicrophoneId, setSelectedMicrophoneId] = useState('');
  const previewVideoRef = useRef(null);
  const [comments, setComments] = useState([]);
  const [livePoll, setLivePoll] = useState(null);
  const [pollVotes, setPollVotes] = useState([]);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionDraft, setPollOptionDraft] = useState('Yes, No');
  const [pollBusy, setPollBusy] = useState(false);
  const pollActionLock = useRef(false);
  const [liveQuestions, setLiveQuestions] = useState([]);
  const [questionDraft, setQuestionDraft] = useState('');
  const [questionBusy, setQuestionBusy] = useState(false);
  const [qnaBusy, setQnaBusy] = useState(false);
  const [qnaShowClosed, setQnaShowClosed] = useState(false);
  const lastQuestionAt = useRef(0);
  const [giftEvents, setGiftEvents] = useState([]);
  const [giftBusy, setGiftBusy] = useState(false);
  const [reportReason, setReportReason] = useState('spam');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [guestRequests, setGuestRequests] = useState([]);
  const [myGuestRequest, setMyGuestRequest] = useState(null);
  const guestConnectStarted = useRef(false);
  const guestConnectStreamId = useRef('');
  const roomRef = useRef(null);
  const [roomMode, setRoomMode] = useState('');
  const [guestJoinFailed, setGuestJoinFailed] = useState(false);
  const [heartEvents, setHeartEvents] = useState([]);
  const lastHeartAt = useRef(0);
  const lastStageTapAt = useRef(0);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [participantCount, setParticipantCount] = useState(1);
  const [liveParticipants, setLiveParticipants] = useState([]);
  const [removingParticipantUid, setRemovingParticipantUid] = useState('');
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [cameraFacing, setCameraFacing] = useState('user');
  const [cameraSwitchBusy, setCameraSwitchBusy] = useState(false);
  const [cameraControlBusy, setCameraControlBusy] = useState(false);
  const [microphoneControlBusy, setMicrophoneControlBusy] = useState(false);
  const cameraControlLock = useRef(false);
  const microphoneControlLock = useRef(false);
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true);
  const [room, setRoom] = useState(null);
  const videoHostRef = useRef(null);
  const stageCardRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewerMuted, setViewerMuted] = useState(true);
  const [viewerVolume, setViewerVolume] = useState(0.8);
  const viewerMutedRef = useRef(true);
  const [mediaTracks, setMediaTracks] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [liveClockNow, setLiveClockNow] = useState(Date.now());
  const [connectionQuality, setConnectionQuality] = useState(ConnectionQuality.Unknown);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const liveReady = Boolean(tokenEndpoint && livekitUrl);

  useEffect(() => {
    if (!previewVideoRef.current) return undefined;
    previewVideoRef.current.srcObject = previewStream;
    if (previewStream) previewVideoRef.current.play().catch(() => {});
    return () => {
      if (previewVideoRef.current) previewVideoRef.current.srcObject = null;
    };
  }, [previewStream]);

  useEffect(() => () => {
    stopMediaStreamTracks(previewStream);
  }, [previewStream]);

  useEffect(() => {
    if (!coverFile) { setCoverPreview(''); return undefined; }
    const previewUrl = URL.createObjectURL(coverFile);
    setCoverPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [coverFile]);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  async function startPreLivePreview(cameraId = selectedCameraId, microphoneId = selectedMicrophoneId) {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera and microphone access is not supported in this browser. Use an updated browser with camera permissions enabled.');
      return;
    }
    const requestId = ++previewRequestId.current;
    setPreviewBusy(true);
    setError('');
    setStatus('');
    let nextPreview = null;
    try {
      const constraints = {
        video: cameraId ? { deviceId: { exact: cameraId } } : { facingMode: 'user' },
        audio: microphoneId ? { deviceId: { exact: microphoneId } } : true
      };
      nextPreview = await navigator.mediaDevices.getUserMedia(constraints);
      if (requestId !== previewRequestId.current) {
        stopMediaStreamTracks(nextPreview);
        return;
      }
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (requestId !== previewRequestId.current) {
        stopMediaStreamTracks(nextPreview);
        return;
      }
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      const microphones = devices.filter((device) => device.kind === 'audioinput');
      setCameraInputs(cameras);
      setMicrophoneInputs(microphones);
      const videoSettings = nextPreview.getVideoTracks()[0]?.getSettings?.();
      const actualCameraId = videoSettings?.deviceId || cameraId || '';
      const actualMicrophoneId = nextPreview.getAudioTracks()[0]?.getSettings?.().deviceId || microphoneId || '';
      setCameraFacing(getLiveCameraFacing(videoSettings));
      setSelectedCameraId(actualCameraId);
      setSelectedMicrophoneId(actualMicrophoneId);
      const acceptedPreview = nextPreview;
      setPreviewStream((previous) => {
        stopMediaStreamTracks(previous);
        return acceptedPreview;
      });
      setPreviewReady(true);
      setStatus('Camera and microphone are ready. Check your framing and sound before going live.');
      nextPreview = null;
    } catch (err) {
      if (requestId !== previewRequestId.current) {
        stopMediaStreamTracks(nextPreview);
        return;
      }
      console.error('Pre-live camera setup:', err);
      setPreviewReady(false);
      const messages = {
        NotAllowedError: 'Camera or microphone permission was denied. Allow access in your browser settings and try again.',
        NotFoundError: 'No camera or microphone was found. Connect a device and try again.',
        NotReadableError: 'Your camera or microphone is already being used by another app. Close that app and retry.',
        OverconstrainedError: 'The selected camera or microphone is unavailable. Choose another device.'
      };
      setError(messages[err?.name] || 'Could not start your camera and microphone preview.');
    } finally {
      if (requestId === previewRequestId.current) setPreviewBusy(false);
      stopMediaStreamTracks(nextPreview);
    }
  }
  function stopPreLivePreview() {
    previewRequestId.current += 1;
    previewStream?.getTracks().forEach((track) => track.stop());
    setPreviewStream(null);
    setPreviewReady(false);
    setPreviewBusy(false);
  }

  useEffect(() => () => {
    previewRequestId.current += 1;
  }, []);

  async function toggleLiveFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stageCardRef.current?.requestFullscreen) await stageCardRef.current.requestFullscreen();
      else setStatus('Your browser does not support native full screen. The live room is already using the full available screen.');
    } catch (err) {
      console.warn('Live fullscreen:', err);
      setError('Full-screen mode was blocked by your browser. You can continue watching in the immersive view.');
    }
  }

  useEffect(() => {
    const liveQuery = query(collection(db, 'liveStreams'), where('status', '==', 'live'));
    return onSnapshot(liveQuery, (snapshot) => {
      setStreams(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setStreamsLoaded(true);
    }, (err) => {
      console.error('Live streams:', err);
      setStreamsLoaded(true);
      setError('Unable to load live broadcasts.');
    });
  }, []);


  useEffect(() => {
    if (!canAttemptInitialLiveJoin({ initialStreamId, attempted: initialJoinAttempted.current, failed: initialJoinFailed, streamsLoaded, busy, activeStream })) return;
    initialJoinAttempted.current = true;
    const sharedStream = streams.find((stream) => stream.id === initialStreamId && stream.status === 'live');
    if (!sharedStream) {
      setError('This shared live broadcast has ended or is no longer available.');
      setInitialJoinFailed(true);
      return;
    }
    joinBroadcast(sharedStream).then((joined) => { if (!joined) setInitialJoinFailed(true); });
  }, [initialStreamId, streamsLoaded, streams, busy, activeStream, initialJoinFailed]);

  async function shareLiveBroadcast() {
    if (!activeStream) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?live=${encodeURIComponent(activeStream.id)}`;
    const shareData = {
      title: `${activeStream.hostName} is live on FACEBOOM`,
      text: activeStream.title || 'Join this live broadcast on FACEBOOM.',
      url: shareUrl
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        setStatus('Live broadcast shared.');
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setStatus('Live link copied. Share it with your friends.');
      } else {
        window.prompt('Copy this FACEBOOM Live link:', shareUrl);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Share live broadcast:', err);
        setError('Could not share this live broadcast. Please try again.');
      }
    }
  }

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!activeStream) return undefined;
    setLiveClockNow(Date.now());
    const clock = setInterval(() => setLiveClockNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [activeStream?.id]);

  useEffect(() => {
    if (!activeStream) return undefined;
    const streamRef = doc(db, 'liveStreams', activeStream.id);
    return onSnapshot(streamRef, (snapshot) => {
      if (!snapshot.exists()) return;
      setActiveStream((current) => current?.id === activeStream.id
        ? { ...current, ...snapshot.data() }
        : current);
    }, (err) => console.warn('Live stream updates:', err));
  }, [activeStream?.id]);

  useEffect(() => {
    if (!activeStream || activeStream.hostUid !== user.uid) return undefined;
    const heartbeat = () => updateDoc(doc(db, 'liveStreams', activeStream.id), { lastHeartbeat: serverTimestamp() })
      .catch((err) => console.warn('Live heartbeat:', err));
    heartbeat();
    const interval = setInterval(heartbeat, 25000);
    return () => clearInterval(interval);
  }, [activeStream?.id, activeStream?.hostUid, user.uid]);

  useEffect(() => {
    if (!activeStream || activeStream.hostUid !== user.uid) {
      setGuestRequests([]);
      return undefined;
    }
    return onSnapshot(collection(db, 'liveStreams', activeStream.id, 'guestRequests'), (snapshot) => {
      setGuestRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (err) => {
      console.error('Live guest requests:', err);
      setError('Unable to load guest requests.');
    });
  }, [activeStream?.id, activeStream?.hostUid, user.uid]);

  useEffect(() => {
    if (!activeStream || activeStream.hostUid === user.uid) {
      setMyGuestRequest(null);
      return undefined;
    }
    if (guestConnectStreamId.current !== activeStream.id) {
      guestConnectStreamId.current = activeStream.id;
      guestConnectStarted.current = false;
      setGuestJoinFailed(false);
    }
    const requestRef = doc(db, 'liveStreams', activeStream.id, 'guestRequests', user.uid);
    return onSnapshot(requestRef, async (snapshot) => {
      const request = snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
      setMyGuestRequest(request);
      if (shouldConnectAsGuest({
        requestStatus: request?.status,
        roomMode,
        connecting: guestConnectStarted.current || guestJoinFailed
      })) {
        guestConnectStarted.current = true;
        setGuestJoinFailed(false);
        try {
          await connectToStream(activeStream, 'guest');
          setStatus('The host approved your request. You have joined the live session as a guest.');
        } catch (err) {
          guestConnectStarted.current = false;
          setGuestJoinFailed(true);
          setError(err.message || 'Could not join as a guest. Use the retry button to try again.');
        }
      }
    }, (err) => console.error('Your live guest request:', err));
  }, [activeStream?.id, activeStream?.hostUid, user.uid, room, roomMode, guestJoinFailed]);

  useEffect(() => {
    if (!activeStream) {
      setComments([]);
      return undefined;
    }
    // Keep the real-time listener bounded for long or busy broadcasts.
    // Fetch the newest comments, then reverse them for chronological display.
    const commentsQuery = query(
      collection(db, 'liveStreams', activeStream.id, 'comments'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    let initialSnapshot = true;
    return onSnapshot(commentsQuery, (snapshot) => {
      setComments(snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .reverse());
      if (initialSnapshot) {
        initialSnapshot = false;
        return;
      }
      if (activeStream.hostUid === user.uid && activeStream.overlayAccessKey) {
        snapshot.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const comment = change.doc.data();
          publishOverlayAlert(activeStream.id, activeStream.overlayAccessKey, `comment_${change.doc.id}`, 'comment', {
            displayName: comment.senderName || 'A viewer',
            message: comment.text || ''
          });
        });
      }
    }, (err) => {
      console.error('Live comments:', err);
      setError('Unable to load live comments.');
    });
  }, [activeStream?.id, activeStream?.hostUid, activeStream?.overlayAccessKey, user.uid]);

  useEffect(() => {
    if (!activeStream) {
      setLivePoll(null);
      setPollVotes([]);
      return undefined;
    }
    let unsubscribeVotes = () => {};
    const pollsQuery = query(
      collection(db, 'liveStreams', activeStream.id, 'polls'),
      orderBy('createdAt', 'desc'),
      limit(1)
    );
    const unsubscribePoll = onSnapshot(pollsQuery, (snapshot) => {
      unsubscribeVotes();
      const pollDoc = snapshot.docs[0];
      if (!pollDoc) {
        setLivePoll(null);
        setPollVotes([]);
        return;
      }
      const nextPoll = { id: pollDoc.id, ...pollDoc.data() };
      setLivePoll(nextPoll);
      unsubscribeVotes = onSnapshot(
        collection(db, 'liveStreams', activeStream.id, 'polls', pollDoc.id, 'votes'),
        (voteSnapshot) => setPollVotes(voteSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }))),
        (err) => {
          console.error('Live poll votes:', err);
          setError('Unable to load live poll results.');
        }
      );
    }, (err) => {
      console.error('Live polls:', err);
      setError('Unable to load the live poll.');
    });
    return () => {
      unsubscribePoll();
      unsubscribeVotes();
    };
  }, [activeStream?.id]);

  useEffect(() => {
    if (!activeStream) {
      setLiveQuestions([]);
      return undefined;
    }
    const questionsQuery = query(
      collection(db, 'liveStreams', activeStream.id, 'questions'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    return onSnapshot(questionsQuery, (snapshot) => {
      setLiveQuestions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }, (err) => {
      console.error('Live Q&A questions:', err);
      setError('Unable to load live audience questions.');
    });
  }, [activeStream?.id]);

  useEffect(() => {
    if (!activeStream) { setGiftEvents([]); return undefined; }
    const giftsQuery = query(
      collection(db, 'liveStreams', activeStream.id, 'giftEvents'),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    let initialSnapshot = true;
    return onSnapshot(giftsQuery, (snapshot) => {
      setGiftEvents(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      if (initialSnapshot) {
        initialSnapshot = false;
        return;
      }
      if (activeStream?.hostUid === user.uid && activeStream.overlayAccessKey) {
        snapshot.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const gift = change.doc.data();
          publishOverlayAlert(activeStream.id, activeStream.overlayAccessKey, `gift_${change.doc.id}`, 'gift', {
            displayName: gift.senderName || 'A viewer',
            message: `sent ${gift.giftName || 'a gift'}`,
            emoji: gift.emoji || '🎁'
          });
        });
      }
    }, (err) => {
      console.error('Live gifts:', err);
      setError('Unable to load live gifts.');
    });
  }, [activeStream?.id, activeStream?.hostUid, activeStream?.overlayAccessKey, user.uid]);

  useEffect(() => {
    if (!activeStream) { setHeartEvents([]); return undefined; }
    const heartsQuery = query(
      collection(db, 'liveStreams', activeStream.id, 'heartEvents'),
      orderBy('createdAt', 'desc'),
      limit(12)
    );
    let initialSnapshot = true;
    return onSnapshot(heartsQuery, (snapshot) => {
      setHeartEvents(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      if (initialSnapshot) {
        initialSnapshot = false;
        return;
      }
      if (activeStream.hostUid === user.uid && activeStream.overlayAccessKey) {
        snapshot.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const heart = change.doc.data();
          publishOverlayAlert(activeStream.id, activeStream.overlayAccessKey, `heart_${change.doc.id}`, 'heart', {
            displayName: heart.senderName || 'A viewer',
            message: 'sent a heart'
          });
        });
      }
    }, (err) => {
      console.error('Live hearts:', err);
      setError('Unable to load live reactions.');
    });
  }, [activeStream?.id, activeStream?.hostUid, activeStream?.overlayAccessKey, user.uid]);

  useEffect(() => {
    videoHostRef.current?.querySelectorAll('audio, video').forEach((element) => {
      element.volume = viewerVolume;
    });
  }, [viewerVolume, mediaTracks]);

  useEffect(() => {
    if (!videoHostRef.current) return undefined;
    const host = videoHostRef.current;
    host.replaceChildren();
    const attached = [];
    mediaTracks.forEach((track) => {
      const element = track.attach();
      element.volume = viewerVolume;
      if (element.tagName === 'VIDEO') {
        element.autoplay = true;
        element.playsInline = true;
        element.controls = false;
        element.muted = viewerMutedRef.current;
        element.style.width = '100%';
        element.style.height = '68vh';
        element.style.maxHeight = '720px';
        element.style.minHeight = '320px';
        element.style.objectFit = 'cover';
        element.style.background = '#111';
      } else {
        element.autoplay = true;
        element.muted = viewerMutedRef.current;
      }
      host.appendChild(element);
      attached.push(track);
    });
    return () => attached.forEach((track) => track.detach().forEach((element) => element.remove()));
  }, [mediaTracks, activeStream?.id]);

  useEffect(() => () => {
    if (room && roomRef.current === room) {
      roomRef.current = null;
      room.disconnect();
    }
  }, [room]);

  function updateParticipants(currentRoom) {
    const participants = Array.from(currentRoom.remoteParticipants.values()).map((participant) => ({
      identity: participant.identity,
      name: participant.name || participant.identity
    }));
    setLiveParticipants(participants);
    setParticipantCount(1 + participants.length);
  }

  async function removeLiveViewer(participant) {
    if (!activeStream || activeStream.hostUid !== user.uid || !participant?.identity || removingParticipantUid) return;
    if (guestRequests.some((request) => request.uid === participant.identity && request.status === 'approved')) {
      setError('Use Guest requests to revoke and remove an approved guest.');
      return;
    }
    setRemovingParticipantUid(participant.identity);
    setError('');
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: 'remove_viewer', streamId: activeStream.id, viewerUid: participant.identity })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not remove this viewer.');
      setStatus(`Removed ${participant.name || 'viewer'} from this live broadcast.`);
      if (room) updateParticipants(room);
    } catch (err) {
      console.error('Remove live viewer:', err);
      setError(err.message || 'Could not remove this viewer.');
    } finally {
      setRemovingParticipantUid('');
    }
  }

  async function publishOverlayAlert(streamId, overlayKey, eventId, eventType, details = {}) {
    if (!streamId || !overlayKey || !eventId) return;
    try {
      const eventRef = doc(db, 'liveStreams', streamId, 'overlayFeeds', overlayKey, 'events', eventId);
      await setDoc(eventRef, {
        eventType,
        displayName: String(details.displayName || '').slice(0, 80),
        message: String(details.message || '').slice(0, 180),
        emoji: String(details.emoji || '').slice(0, 8),
        viewerCount: Number.isInteger(details.viewerCount) ? Math.max(0, Math.min(details.viewerCount, 100000)) : 0,
        createdAt: serverTimestamp()
      });
      overlayEventRefs.current.push(eventRef);
      while (overlayEventRefs.current.length > 12) {
        const expiredRef = overlayEventRefs.current.shift();
        await deleteDoc(expiredRef).catch((cleanupError) => console.warn('OBS overlay alert cleanup:', cleanupError));
      }
    } catch (err) {
      console.warn('OBS overlay alert could not be published:', err);
    }
  }

  function toggleViewerSound() {
    const nextMuted = !viewerMutedRef.current;
    viewerMutedRef.current = nextMuted;
    setViewerMuted(nextMuted);
    videoHostRef.current?.querySelectorAll('audio, video').forEach((element) => {
      element.muted = nextMuted;
    });
  }


  async function connectToStream(stream, mode, deviceOptions = {}) {
    if (!tokenEndpoint || !livekitUrl) {
      throw new Error('FACEBOOM Live is not connected yet. The LiveKit and secure token service settings must be added first.');
    }
    const idToken = await user.getIdToken();
    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ streamId: stream.id, mode })
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const message = payload.error || 'Could not authorize this live session.';
      const diagnostic = typeof payload.diagnostic === 'string' ? payload.diagnostic : '';
      throw new Error(diagnostic ? `${message} (diagnostic: ${diagnostic})` : message);
    }
    const payload = await response.json();
    const nextRoom = new Room({ adaptiveStream: true, dynacast: true });
    nextRoom.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (participant.sid === nextRoom.localParticipant.sid) setConnectionQuality(quality);
    });
    nextRoom.on(RoomEvent.Reconnecting, () => setIsReconnecting(true));
    nextRoom.on(RoomEvent.Reconnected, () => setIsReconnecting(false));
    nextRoom.on(RoomEvent.TrackSubscribed, (track) => setMediaTracks((all) => [...all, track]));
    nextRoom.on(RoomEvent.TrackUnsubscribed, (track) => setMediaTracks((all) => all.filter((item) => item !== track)));
    nextRoom.on(RoomEvent.ParticipantConnected, () => {
      updateParticipants(nextRoom);
      if (mode === 'host' && stream.overlayAccessKey) {
        publishOverlayAlert(stream.id, stream.overlayAccessKey, `viewer_${window.crypto.randomUUID()}`, 'viewer', {
          displayName: 'A new viewer',
          message: 'joined the live',
          viewerCount: 1 + nextRoom.remoteParticipants.size
        });
      }
    });
    nextRoom.on(RoomEvent.ParticipantDisconnected, () => updateParticipants(nextRoom));
    nextRoom.on(RoomEvent.Disconnected, () => {
      if (roomRef.current !== nextRoom) return;
      roomRef.current = null;
      setRoomMode('');
      setIsReconnecting(false);
      setConnectionQuality(ConnectionQuality.Unknown);
      setMediaTracks([]);
      setParticipantCount(1);
      setLiveParticipants([]);
      setActiveStream(null);
      if (mode === 'host') setOverlayAccessKey('');
      setRoom(null);
    });
    const previousRoom = roomRef.current;
    if (previousRoom) {
      roomRef.current = null;
      setRoom(null);
      setRoomMode('');
      setMediaTracks([]);
      previousRoom.disconnect();
    }
    try {
      await nextRoom.connect(livekitUrl, payload.token);
      if (mode === 'host' || mode === 'guest') {
        await Promise.all([
          nextRoom.localParticipant.setCameraEnabled(true, deviceOptions.cameraDeviceId ? { deviceId: deviceOptions.cameraDeviceId } : undefined),
          nextRoom.localParticipant.setMicrophoneEnabled(true, deviceOptions.microphoneDeviceId ? { deviceId: deviceOptions.microphoneDeviceId } : undefined)
        ]);
        setCameraEnabled(true);
        setMicrophoneEnabled(true);
        nextRoom.localParticipant.videoTrackPublications.forEach((publication) => {
          if (publication.track) setMediaTracks((all) => [...all, publication.track]);
        });
      }
    } catch (connectionError) {
      nextRoom.disconnect();
      throw connectionError;
    }
    roomRef.current = nextRoom;
    setRoom(nextRoom);
    setRoomMode(mode);
    setConnectionQuality(nextRoom.localParticipant.connectionQuality || ConnectionQuality.Unknown);
    setIsReconnecting(false);
    updateParticipants(nextRoom);
  }

  async function startBroadcast(event) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    if (!previewReady || !previewStream?.getVideoTracks().some((track) => track.readyState === 'live') || !previewStream?.getAudioTracks().some((track) => track.readyState === 'live')) {
      setError('Start and check your camera and microphone preview before going live.');
      return;
    }
    if (coverFile && (!coverFile.type.startsWith('image/') || coverFile.size > 5 * 1024 * 1024)) {
      setError('Choose an image no larger than 5 MB for your live cover.');
      return;
    }
    setBusy(true); setError(''); setStatus('');
    let streamRef = null;
    stopPreLivePreview();
    try {
      const uploadedCover = coverFile ? await uploadToCloudinary(coverFile) : null;
      streamRef = doc(collection(db, 'liveStreams'));
      const stream = {
        id: streamRef.id,
        hostUid: user.uid,
        hostName: profile.fullName || user.displayName || 'FACEBOOM member',
        title: title.trim(),
        category: liveCategory,
        coverImageURL: uploadedCover?.url || '',
        qnaEnabled: false,
        status: 'live'
      };
      await setDoc(streamRef, {
        hostUid: stream.hostUid, hostName: stream.hostName, title: stream.title,
        category: stream.category, coverImageURL: stream.coverImageURL,
        qnaEnabled: false, status: 'live', createdAt: serverTimestamp(), lastHeartbeat: serverTimestamp()
      });
      const overlayKey = window.crypto.randomUUID();
      overlayEventRefs.current = [];
      await setDoc(doc(db, 'liveStreams', stream.id, 'overlayFeeds', overlayKey), {
        hostUid: user.uid,
        createdAt: serverTimestamp()
      });
      const hostStream = { ...stream, overlayAccessKey: overlayKey };
      await connectToStream(hostStream, 'host', {
        cameraDeviceId: selectedCameraId,
        microphoneDeviceId: selectedMicrophoneId
      });
      setOverlayAccessKey(overlayKey);
      setActiveStream(hostStream);
      setStatus('You are live. Copy the OBS URL with live alerts from the Live Studio controls.');
    } catch (err) {
      console.error('Start broadcast:', err);
      if (streamRef) await updateDoc(streamRef, { status: 'ended', endedAt: serverTimestamp() }).catch(() => {});
      setOverlayAccessKey('');
      setError(err.message || 'Could not start your broadcast.');
    } finally { setBusy(false); }
  }

  async function joinBroadcast(stream) {
    if (busy) return;
    setBusy(true); setError(''); setStatus('');
    try {
      await connectToStream(stream, 'viewer');
      setActiveStream(stream);
      setStatus(`You are watching ${stream.hostName}'s live broadcast.`);
      return true;
    } catch (err) {
      console.error('Join broadcast:', err);
      setError(err.message || 'Could not join this broadcast.');
      return false;
    } finally { setBusy(false); }
  }

  async function requestToJoinAsGuest() {
    if (!activeStream || activeStream.hostUid === user.uid || myGuestRequest?.status === 'pending') return;
    try {
      await setDoc(doc(db, 'liveStreams', activeStream.id, 'guestRequests', user.uid), {
        uid: user.uid, displayName: profile.fullName || user.displayName || 'FACEBOOM member',
        status: 'pending', createdAt: serverTimestamp()
      });
      setStatus('Your request has been sent. Wait for the host to approve it.');
    } catch (err) { console.error('Request to join live:', err); setError('Could not send your guest request.'); }
  }

  async function removeApprovedGuest(request) {
    if (!activeStream || activeStream.hostUid !== user.uid || !['approved', 'revoked'].includes(request.status)) return;
    try {
      if (request.status === 'approved') {
        await updateDoc(doc(db, 'liveStreams', activeStream.id, 'guestRequests', request.uid), {
          status: 'revoked', respondedAt: serverTimestamp()
        });
      }
      const idToken = await user.getIdToken();
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: 'remove_guest', streamId: activeStream.id, guestUid: request.uid })
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'The guest approval was revoked, but the current connection could not be removed. Retry the disconnect.');
      }
      setStatus(`Removed ${request.displayName || 'the guest'} from your live broadcast.`);
    } catch (err) {
      console.error('Remove live guest:', err);
      setError(err.message || 'Could not remove the guest. You can retry the disconnect.');
    }
  }

  async function respondToGuestRequest(request, statusValue) {
    if (!activeStream || activeStream.hostUid !== user.uid || !['approved', 'rejected'].includes(statusValue)) return;
    try {
      await updateDoc(doc(db, 'liveStreams', activeStream.id, 'guestRequests', request.uid), { status: statusValue, respondedAt: serverTimestamp() });
      setStatus(statusValue === 'approved' ? `Approved ${request.displayName} to join.` : `Declined ${request.displayName}'s request.`);
    } catch (err) { console.error('Respond to guest request:', err); setError('Could not update the guest request.'); }
  }

  async function toggleCamera() {
    if (!room || cameraControlLock.current) return;
    cameraControlLock.current = true;
    setCameraControlBusy(true);
    try {
      const nextEnabled = !cameraEnabled;
      await room.localParticipant.setCameraEnabled(nextEnabled);
      setCameraEnabled(nextEnabled);
    } catch (err) {
      console.error('Toggle live camera:', err);
      setError('Could not change the camera setting.');
    } finally {
      cameraControlLock.current = false;
      setCameraControlBusy(false);
    }
  }

  async function toggleMicrophone() {
    if (!room || microphoneControlLock.current) return;
    microphoneControlLock.current = true;
    setMicrophoneControlBusy(true);
    try {
      const nextEnabled = !microphoneEnabled;
      await room.localParticipant.setMicrophoneEnabled(nextEnabled);
      setMicrophoneEnabled(nextEnabled);
    } catch (err) {
      console.error('Toggle live microphone:', err);
      setError('Could not change the microphone setting.');
    } finally {
      microphoneControlLock.current = false;
      setMicrophoneControlBusy(false);
    }
  }

  async function switchCameraFacing() {
    if (!room || !cameraEnabled || cameraSwitchBusy || cameraControlLock.current) return;
    cameraControlLock.current = true;
    setCameraControlBusy(true);
    setCameraSwitchBusy(true);
    setError('');
    try {
      const videoPublication = [...room.localParticipant.videoTrackPublications.values()].find((publication) => publication.track);
      const videoTrack = videoPublication?.track;
      if (!videoTrack || typeof videoTrack.restartTrack !== 'function') {
        setError('Camera switching is not available in this browser.');
        return;
      }
      const nextFacing = cameraFacing === 'user' ? 'environment' : 'user';
      await videoTrack.restartTrack({ facingMode: nextFacing });
      const actualFacing = getLiveCameraFacing(
        videoTrack.mediaStreamTrack?.getSettings?.(),
        nextFacing
      );
      setCameraFacing(actualFacing);
      setStatus(actualFacing === 'environment' ? 'Switched to the back camera.' : 'Switched to the front camera.');
    } catch (err) {
      console.error('Switch live camera:', err);
      setError('Could not switch cameras. Check browser camera permissions and try again.');
    } finally {
      cameraControlLock.current = false;
      setCameraControlBusy(false);
      setCameraSwitchBusy(false);
    }
  }

  async function leaveBroadcast() {
    const activeRoom = roomRef.current;
    roomRef.current = null;
    if (activeRoom) activeRoom.disconnect();
    setRoom(null);
    setRoomMode('');
    setMediaTracks([]);
    setActiveStream(null);
    setStatus('You left the live broadcast.');
  }

  async function exitLiveRoom() {
    if (!activeStream) {
      onBack();
      return;
    }
    if (activeStream.hostUid === user.uid) {
      const confirmed = window.confirm('End your FACEBOOM Live broadcast and disconnect everyone watching?');
      if (!confirmed) return;
      const ended = await endBroadcast();
      if (ended) onBack();
      return;
    }
    await leaveBroadcast();
    onBack();
  }

  async function endBroadcast() {
    if (!activeStream || activeStream.hostUid !== user.uid) return;
    setBusy(true);
    try {
      const idToken = await user.getIdToken();
      const response = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: 'end_broadcast', streamId: activeStream.id })
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Could not disconnect everyone from the live room.');
      }
      await updateDoc(doc(db, 'liveStreams', activeStream.id), { status: 'ended', endedAt: serverTimestamp() });
      const activeRoom = roomRef.current;
      roomRef.current = null;
      if (activeRoom) activeRoom.disconnect();
      setRoom(null); setRoomMode(''); setMediaTracks([]); setActiveStream(null); setOverlayAccessKey('');
      setStatus('Your broadcast has ended and everyone has been disconnected.');
      return true;
    } catch (err) {
      console.error('End live broadcast:', err);
      setError(err.message || 'Could not end the broadcast cleanly. Please try again.');
      return false;
    } finally { setBusy(false); }
  }

  async function togglePinnedComment(comment) {
    if (!activeStream || activeStream.hostUid !== user.uid) return;
    const isSamePinned = activeStream.pinnedCommentText === comment?.text
      && activeStream.pinnedCommentSenderName === comment?.senderName;
    const update = {
      pinnedCommentText: isSamePinned ? null : comment.text,
      pinnedCommentSenderName: isSamePinned ? null : comment.senderName,
      pinnedBy: user.uid,
      pinnedAt: serverTimestamp()
    };
    try {
      await updateDoc(doc(db, 'liveStreams', activeStream.id), update);
      setActiveStream((current) => ({ ...current, ...update, pinnedAt: null }));
      setStatus(isSamePinned ? 'Pinned comment removed.' : 'Comment pinned for everyone watching.');
    } catch (err) {
      console.error('Pin live comment:', err);
      setError('Could not update the pinned comment.');
    }
  }

  // Commit each live interaction together with its server-enforced limiter.
  // The Firestore rules validate both writes atomically, so direct client writes
  // cannot bypass the per-member pacing limit.
  async function writeLiveEvent(eventType, collectionName, eventData) {
    if (!activeStream) throw new Error('No active live broadcast.');
    const eventRef = doc(collection(db, 'liveStreams', activeStream.id, collectionName));
    const limiterRef = doc(db, 'liveStreams', activeStream.id, 'liveRateLimits', user.uid);
    await runTransaction(db, async (transaction) => {
      const limiterSnapshot = await transaction.get(limiterRef);
      const lastActionAt = limiterSnapshot.exists() ? limiterSnapshot.data().lastActionAt : null;
      if (lastActionAt?.toMillis && Date.now() - lastActionAt.toMillis() < 700) {
        throw new Error('Please wait a moment before sending another live interaction.');
      }
      transaction.set(eventRef, { ...eventData, createdAt: serverTimestamp() });
      transaction.set(limiterRef, {
        uid: user.uid,
        eventType,
        eventId: eventRef.id,
        lastActionAt: serverTimestamp()
      });
    });
  }

  async function toggleLiveQna() {
    if (!activeStream || activeStream.hostUid !== user.uid || qnaBusy) return;
    const nextEnabled = !activeStream.qnaEnabled;
    setQnaBusy(true);
    setError('');
    try {
      await updateDoc(doc(db, 'liveStreams', activeStream.id), { qnaEnabled: nextEnabled });
      setActiveStream((current) => ({ ...current, qnaEnabled: nextEnabled }));
      setStatus(nextEnabled ? 'Live Q&A is open. Viewers can now submit questions.' : 'Live Q&A is paused.');
    } catch (err) {
      console.error('Toggle live Q&A:', err);
      setError('Could not update Live Q&A.');
    } finally {
      setQnaBusy(false);
    }
  }

  async function submitLiveQuestion(event) {
    event.preventDefault();
    if (!activeStream || activeStream.hostUid === user.uid || !activeStream.qnaEnabled || questionBusy) return;
    const textValue = questionDraft.trim();
    if (!textValue || textValue.length > 300) {
      setError('Write a question between 1 and 300 characters.');
      return;
    }
    if (Date.now() - lastQuestionAt.current < 10000) {
      setError('Please wait 10 seconds before sending another question.');
      return;
    }
    setQuestionBusy(true);
    setError('');
    const questionRef = doc(collection(db, 'liveStreams', activeStream.id, 'questions'));
    const limiterRef = doc(db, 'liveStreams', activeStream.id, 'questionRateLimits', user.uid);
    try {
      await runTransaction(db, async (transaction) => {
        const limiterSnapshot = await transaction.get(limiterRef);
        const lastQuestionAt = limiterSnapshot.exists() ? limiterSnapshot.data().lastQuestionAt : null;
        if (lastQuestionAt?.toMillis && Date.now() - lastQuestionAt.toMillis() < 10000) {
          throw new Error('Please wait 10 seconds before sending another live question.');
        }
        transaction.set(questionRef, {
          senderUid: user.uid,
          senderName: profile.fullName || user.displayName || 'FACEBOOM member',
          text: textValue,
          status: 'open',
          pinned: false,
          createdAt: serverTimestamp()
        });
        transaction.set(limiterRef, {
          uid: user.uid,
          questionId: questionRef.id,
          lastQuestionAt: serverTimestamp()
        });
      });
      lastQuestionAt.current = Date.now();
      setQuestionDraft('');
      setStatus('Your question was sent to the host.');
    } catch (err) {
      console.error('Submit live question:', err);
      setError(err.message?.includes('10 seconds') ? err.message : 'Could not send your question. The host may have paused Q&A.');
    } finally {
      setQuestionBusy(false);
    }
  }

  async function moderateLiveQuestion(question, action) {
    if (!activeStream || activeStream.hostUid !== user.uid || question.status !== 'open') return;
    const update = { updatedAt: serverTimestamp() };
    if (action === 'pin') update.pinned = !question.pinned;
    if (action === 'answer') {
      update.status = 'answered';
      update.pinned = false;
    }
    if (action === 'dismiss') {
      update.status = 'dismissed';
      update.pinned = false;
    }
    try {
      await updateDoc(doc(db, 'liveStreams', activeStream.id, 'questions', question.id), update);
      setStatus(action === 'pin' ? (question.pinned ? 'Question unpinned.' : 'Question pinned.') : action === 'answer' ? 'Question marked as answered.' : 'Question dismissed.');
    } catch (err) {
      console.error('Moderate live question:', err);
      setError('Could not update this live question.');
    }
  }

  async function createLivePoll(event) {
    event.preventDefault();
    if (!activeStream || activeStream.hostUid !== user.uid || pollBusy || pollActionLock.current || livePoll?.status === 'open') return;
    pollActionLock.current = true;
    const question = pollQuestion.trim();
    const options = pollOptionDraft.split(',').map((option) => option.trim()).filter(Boolean);
    if (!question || question.length > 120 || options.length < 2 || options.length > 4
      || options.some((option) => option.length > 40)
      || new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
      setError('Enter a question and 2–4 different options (each up to 40 characters).');
      return;
    }
    setPollBusy(true);
    setError('');
    try {
      const pollRef = doc(collection(db, 'liveStreams', activeStream.id, 'polls'));
      await setDoc(pollRef, {
        hostUid: user.uid,
        question,
        options,
        status: 'open',
        createdAt: serverTimestamp()
      });
      setPollQuestion('');
      setPollOptionDraft('Yes, No');
      setStatus('Your live poll is now open for viewers.');
    } catch (err) {
      console.error('Create live poll:', err);
      setError('Could not create the live poll.');
    } finally {
      pollActionLock.current = false;
      setPollBusy(false);
    }
  }

  async function closeLivePoll() {
    if (!activeStream || activeStream.hostUid !== user.uid || !livePoll || livePoll.status !== 'open' || pollBusy || pollActionLock.current) return;
    pollActionLock.current = true;
    setPollBusy(true);
    try {
      await updateDoc(doc(db, 'liveStreams', activeStream.id, 'polls', livePoll.id), {
        status: 'closed',
        closedAt: serverTimestamp()
      });
      setStatus('The live poll is closed.');
    } catch (err) {
      console.error('Close live poll:', err);
      setError('Could not close the live poll.');
    } finally {
      pollActionLock.current = false;
      setPollBusy(false);
    }
  }

  async function castLivePollVote(option) {
    if (!activeStream || !livePoll || livePoll.status !== 'open' || pollBusy
      || activeStream.hostUid === user.uid || pollVotes.some((vote) => vote.id === user.uid)
      || pollActionLock.current) return;
    pollActionLock.current = true;
    setPollBusy(true);
    try {
      await setDoc(doc(db, 'liveStreams', activeStream.id, 'polls', livePoll.id, 'votes', user.uid), {
        uid: user.uid,
        option,
        createdAt: serverTimestamp()
      });
      setStatus('Your vote has been counted.');
    } catch (err) {
      console.error('Vote in live poll:', err);
      setError('Your vote could not be submitted. You may already have voted.');
    } finally {
      pollActionLock.current = false;
      setPollBusy(false);
    }
  }

  async function sendComment(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!activeStream || !text || text.length > 500) return;
    try {
      await writeLiveEvent('comment', 'comments', {
        senderId: user.uid,
        senderName: profile.fullName || user.displayName || 'FACEBOOM member',
        text
      });
      setDraft('');
    } catch (err) {
      console.error('Send live comment:', err);
      setError(err.message || 'Your comment could not be sent.');
    }
  }

  const freeGifts = [
    { id: 'heart', name: 'Heart', emoji: '❤️' },
    { id: 'rose', name: 'Rose', emoji: '🌹' },
    { id: 'clap', name: 'Clap', emoji: '👏' },
    { id: 'star', name: 'Star', emoji: '⭐' }
  ];

  async function sendFreeGift(gift) {
    if (!activeStream || giftBusy) return;
    setGiftBusy(true);
    setError('');
    try {
      await writeLiveEvent('gift', 'giftEvents', {
        senderId: user.uid,
        senderName: profile.fullName || user.displayName || 'FACEBOOM member',
        giftId: gift.id,
        giftName: gift.name,
        emoji: gift.emoji,
        kind: 'free'
      });
    } catch (err) {
      console.error('Send free live gift:', err);
      setError('Your gift could not be sent. Please try again.');
    } finally {
      setGiftBusy(false);
    }
  }

  function handleLiveStagePointerUp(event) {
    if (event.pointerType !== 'touch' || event.target.closest('button, input, textarea, form, a')) return;
    const currentTime = Date.now();
    if (isTouchDoubleTap(event.pointerType, lastStageTapAt.current, currentTime)) {
      lastStageTapAt.current = 0;
      sendHeart();
    } else {
      lastStageTapAt.current = currentTime;
    }
  }

  async function sendHeart() {
    if (!activeStream) return;
    const currentTime = Date.now();
    // Client-side pacing keeps the UI responsive; server-side rate limiting
    // is still required before this can be treated as abuse-resistant.
    if (currentTime - lastHeartAt.current < 700) return;
    lastHeartAt.current = currentTime;
    try {
      await writeLiveEvent('heart', 'heartEvents', {
        senderId: user.uid,
        senderName: profile.fullName || user.displayName || 'FACEBOOM member'
      });
    } catch (err) {
      console.error('Send live reaction:', err);
      setError('Your reaction could not be sent.');
    }
  }

  async function reportLiveBroadcast(event) {
    event.preventDefault();
    if (!activeStream || activeStream.hostUid === user.uid || reportBusy) return;
    setReportBusy(true);
    setError('');
    try {
      const reportRef = doc(collection(db, 'reports'));
      const batch = writeBatch(db);
      batch.set(reportRef, {
        reporterId: user.uid,
        targetUid: activeStream.hostUid,
        contentType: 'live_stream',
        contentId: activeStream.id,
        reason: reportReason,
        details: reportDetails.trim(),
        status: 'open',
        createdAt: serverTimestamp()
      });
      batch.set(doc(db, 'reportRateLimits', user.uid), {
        lastReportAt: serverTimestamp(),
        lastReportId: reportRef.id
      });
      await batch.commit();
      setReportDetails('');
      setStatus('Thank you. Your report has been sent to the FACEBOOM moderation team.');
    } catch (err) {
      console.error('Report live broadcast:', err);
      setError('Your report could not be sent. Please try again.');
    } finally {
      setReportBusy(false);
    }
  }

  const button = { border: 0, borderRadius: 8, padding: '10px 14px', background: '#1877f2', color: '#fff', fontWeight: 700, cursor: 'pointer' };
  const muted = { ...button, background: '#eef2f7', color: '#263445' };
  const card = { background: '#fff', borderRadius: 12, padding: 18, marginBottom: 14, boxShadow: '0 1px 5px rgba(0,0,0,.07)' };
  const orderedLiveQuestions = filterLiveQuestions(liveQuestions, { includeClosed: activeStream?.hostUid !== user.uid || qnaShowClosed });
  const discoverableStreams = filterLiveStreams(streams, { search: liveSearch, category: liveCategoryFilter, now, excludeHostUid: user.uid });

  const obsOverlayUrl = (() => {
    const url = new URL('/obs-overlay.html', window.location.origin);
    url.searchParams.set('theme', overlayTheme);
    url.searchParams.set('layout', overlayLayout);
    url.searchParams.set('name', overlayName.trim() || 'FACEBOOM Creator');
    url.searchParams.set('title', overlayTitle.trim() || title.trim() || 'Live on FACEBOOM');
    if (overlaySound) url.searchParams.set('sound', '1');
    if (overlaySound) url.searchParams.set('soundStyle', overlaySoundStyle);
    if (activeStream?.hostUid === user.uid && overlayAccessKey) {
      url.searchParams.set('stream', activeStream.id);
      url.searchParams.set('key', overlayAccessKey);
    }
    return url.toString();
  })();

  const obsOverlayPreviewUrl = (() => {
    const url = new URL(obsOverlayUrl);
    if (overlayTestNonce > 0) url.searchParams.set('demo', overlayTestType);
    return url.toString();
  })();

  async function copyObsOverlayUrl() {
    try {
      await navigator.clipboard.writeText(obsOverlayUrl);
      setStatus(activeStream && overlayAccessKey ? 'OBS URL with live comment, gift and viewer alerts copied.' : 'OBS Browser Source URL copied. Paste it into OBS.');
    } catch (err) {
      console.warn('Copy OBS overlay URL:', err);
      window.prompt('Copy your free FACEBOOM OBS overlay URL:', obsOverlayUrl);
    }
  }

  return (
    <section className={`fb-live-panel fb-live-tiktok${activeStream ? " is-live-room" : ""}`}>
      <style>{`
        @keyframes faceboomHeartFloat {
          0% { opacity: 0; transform: translateY(18px) scale(.6); }
          20% { opacity: 1; }
          100% { opacity: 0; transform: translateY(-72px) scale(1.25); }
        }
        @keyframes faceboomGiftPop {
          0% { opacity: 0; transform: translateY(10px) scale(.72); }
          65% { opacity: 1; transform: translateY(-2px) scale(1.08); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div className="fb-live-topbar" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <div><h2 style={{ color: '#1877f2', margin: 0 }}>🔴 FACEBOOM Live</h2><p style={{ color: '#687684', margin: '5px 0 0' }}>Broadcast live and watch other members.</p></div>
        <button type="button" style={muted} onClick={exitLiveRoom}>{activeStream ? (activeStream.hostUid === user.uid ? (busy ? 'Ending…' : 'End broadcast & exit') : 'Leave Live & exit') : 'Back to Home'}</button>
      </div>
      {!liveReady && <p role="status" style={{ color: '#7a4b00', background: '#fff7e6', border: '1px solid #f0d28a', padding: 12, borderRadius: 8 }}>Live video is not connected yet. The LiveKit and secure token service setup must be completed before members can start or watch broadcasts.</p>}
      {error && <p role="alert" style={{ color: '#b42318', background: '#fff1f0', padding: 10, borderRadius: 8 }}>{error}</p>}
      {initialJoinFailed && initialStreamId && <button type="button" style={muted} onClick={() => { initialJoinAttempted.current = false; setInitialJoinFailed(false); setError(''); }}>Retry opening shared live broadcast</button>}
      {status && <p role="status" style={{ color: '#187a3d' }}>{status}</p>}
      {activeStream ? (
        <div ref={stageCardRef} className="fb-live-stage-card" style={card}>
          <div className="fb-live-stage-heading" style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div><strong style={{ color: '#ff6682' }}>● LIVE</strong><span className={`fb-live-connection-quality${isReconnecting ? ' is-reconnecting' : ''}`} role="status" aria-live="polite" style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 8, padding: '3px 7px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: isReconnecting || connectionQuality === ConnectionQuality.Lost || connectionQuality === ConnectionQuality.Poor ? '#fff1f0' : '#eef5ff', color: isReconnecting || connectionQuality === ConnectionQuality.Lost || connectionQuality === ConnectionQuality.Poor ? '#b42318' : '#315b86' }}>{isReconnecting ? '↻ Reconnecting…' : getLiveConnectionQualityLabel(connectionQuality)}</span><h3 style={{ margin: '5px 0' }}>{activeStream.title}</h3><p style={{ margin: 0 }}>Hosted by {activeStream.hostName} · 👥 {participantCount} watching · ⏱ Live for {formatLiveDuration(activeStream.createdAt, liveClockNow)}</p></div>
            <div className="fb-live-stage-actions">
              <button type="button" aria-label="Toggle full screen" title={isFullscreen ? 'Exit full screen' : 'Enter full screen'} onClick={toggleLiveFullscreen}>{isFullscreen ? '⤢ Exit' : '⛶ Full screen'}</button>
              {activeStream.hostUid !== user.uid && <>
                <button type="button" aria-label={viewerMuted ? 'Turn live sound on' : 'Mute live sound'} onClick={toggleViewerSound}>{viewerMuted ? '🔇 Sound on' : '🔊 Mute'}</button>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#fff', fontSize: 12 }} title="Live volume">🔊
                  <input type="range" aria-label="Live volume" min="0" max="1" step="0.05" value={viewerVolume} onChange={(event) => setViewerVolume(Number(event.target.value))} style={{ width: 88 }} />
                </label>
              </>}
              <button type="button" aria-label="Share live broadcast" onClick={shareLiveBroadcast}>↗ Share</button>
              <button type="button" aria-label={activeStream.hostUid === user.uid ? "End broadcast and exit" : "Leave live and exit"} title={activeStream.hostUid === user.uid ? "End broadcast and exit" : "Leave live and exit"} onClick={exitLiveRoom} disabled={busy}>✕</button>
            </div>
          </div>
          <div className="fb-live-video-stage" style={{ position: 'relative', touchAction: 'manipulation' }} onDoubleClick={sendHeart} onPointerUp={handleLiveStagePointerUp} title="Double-click or double-tap the video to send a heart">
            <div ref={videoHostRef} className="fb-live-video-host" style={{ minHeight: 220, background: activeStream.coverImageURL ? `linear-gradient(#0002, #0002), url("${activeStream.coverImageURL}") center / cover` : '#111', borderRadius: 10, overflow: 'hidden', display: 'grid', gap: 4, gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', alignItems: 'center' }} />
            <div className="fb-live-floating-hearts" aria-live="polite" style={{ position: 'absolute', right: 18, bottom: 14, display: 'flex', flexDirection: 'column-reverse', gap: 4, pointerEvents: 'none' }}>
              {heartEvents.slice(0, 5).map((heart) => (
                <span key={heart.id} style={{ fontSize: 27, animation: 'faceboomHeartFloat 1800ms ease-out both' }} title={heart.senderName || 'Live reaction'}>❤️</span>
              ))}
            </div>
            <div className="fb-live-overlay">
              <div className="fb-live-overlay-host">
                <span className="fb-live-badge">● LIVE</span>
                <strong>{activeStream.hostName}</strong>
                <small>{participantCount} watching</small>
              </div>
              <div className="fb-live-overlay-actions">
                <button type="button" aria-label="Send a heart" onClick={sendHeart}>❤️</button>
                <span>{heartEvents.length ? heartEvents.length : ''}</span>
                <button type="button" aria-label="Send a free rose" disabled={giftBusy} onClick={() => sendFreeGift(freeGifts[1])}>🌹</button>
                <button type="button" aria-label="Send a free star" disabled={giftBusy} onClick={() => sendFreeGift(freeGifts[3])}>⭐</button>
              </div>
              <div className="fb-live-overlay-chat" aria-live="polite">
                {comments.slice(-5).map((comment) => (
                  <p key={comment.id}><strong>{comment.senderName || 'Member'}</strong> {comment.text}</p>
                ))}
                {comments.length === 0 && <p className="fb-live-chat-hint">Say hello to the host.</p>}
              </div>
              <form className="fb-live-overlay-form" onSubmit={sendComment}>
                <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={500} placeholder="Add a comment..." aria-label="Add a live comment" />
                <button type="submit" disabled={!draft.trim()}>Send</button>
              </form>
            </div>
          </div>
          <div className="fb-live-tools-drawer" role="region" tabIndex={0} aria-label="Live controls and creator tools. Scroll horizontally to browse tools.">
          {activeStream.hostUid === user.uid ? (
            <>
            <div className="fb-live-guest-requests" style={{ marginTop: 14, padding: 12, border: '1px solid #d7e3f5', borderRadius: 9, background: '#f5f9ff' }}>
              <strong>Guest requests</strong>
              {guestRequests.filter((request) => ['pending', 'approved', 'revoked'].includes(request.status)).length === 0
                ? <p style={{ margin: '6px 0 0', color: '#687684', fontSize: 13 }}>No guest requests.</p>
                : guestRequests.filter((request) => ['pending', 'approved', 'revoked'].includes(request.status)).map((request) => (
                  <div key={request.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 9 }}>
                    <span>{request.displayName || 'FACEBOOM member'} — {request.status === 'pending' ? 'wants to join' : request.status === 'approved' ? 'connected as a guest' : 'approval revoked'}</span>
                    <span>{request.status === 'pending' ? <><button type="button" style={button} onClick={() => respondToGuestRequest(request, 'approved')}>Approve</button><button type="button" style={{ ...muted, marginLeft: 6 }} onClick={() => respondToGuestRequest(request, 'rejected')}>Decline</button></> : request.status === 'approved' || request.status === 'revoked' ? <button type="button" style={{ ...muted, marginLeft: 6 }} onClick={() => removeApprovedGuest(request)}>{request.status === 'approved' ? 'Remove guest' : 'Retry disconnect'}</button> : null}</span>
                  </div>
                ))}
            </div>
            <div className="fb-live-guest-requests" style={{ marginTop: 12, padding: 12, border: '1px solid #d7e3f5', borderRadius: 9, background: '#f5f9ff' }}>
              <strong>Live viewers</strong>
              {liveParticipants.filter((participant) => !guestRequests.some((request) => request.uid === participant.identity && request.status === 'approved')).length === 0
                ? <p style={{ margin: '6px 0 0', color: '#687684', fontSize: 13 }}>No regular viewers are connected.</p>
                : liveParticipants.filter((participant) => !guestRequests.some((request) => request.uid === participant.identity && request.status === 'approved')).map((participant) => (
                  <div key={participant.identity} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 9 }}>
                    <span>{participant.name || 'FACEBOOM member'}</span>
                    <button type="button" style={muted} disabled={removingParticipantUid === participant.identity || Boolean(removingParticipantUid)} onClick={() => removeLiveViewer(participant)}>{removingParticipantUid === participant.identity ? 'Removing…' : 'Remove viewer'}</button>
                  </div>
                ))}
              <small style={{ display: 'block', marginTop: 8, color: '#687684' }}>Removing a viewer disconnects them from this broadcast. It does not block their FACEBOOM account.</small>
            </div>
            </>
          ) : (
            <div style={{ marginTop: 12 }}>
              {!room && (!myGuestRequest || ['rejected', 'revoked'].includes(myGuestRequest.status)) && (
                <button type="button" style={muted} onClick={requestToJoinAsGuest}>
                  🙋 {myGuestRequest ? 'Request to join again' : 'Request to join on screen'}
                </button>
              )}
              {!room && myGuestRequest?.status === 'pending' && <span style={{ color: '#8a5a20', fontSize: 13 }}>Your guest request is waiting for the host.</span>}
              {!room && myGuestRequest?.status === 'rejected' && <span style={{ color: '#a52a2a', fontSize: 13 }}>The host declined your request. You can send another request.</span>}
              {!room && myGuestRequest?.status === 'revoked' && <span style={{ color: '#a52a2a', fontSize: 13 }}>Your previous guest approval was revoked. You can request to join again.</span>}
              {myGuestRequest?.status === 'approved' && roomMode !== 'guest' && !guestJoinFailed && <span role="status" style={{ color: '#8a5a20', fontSize: 13 }}>The host approved you. Connecting your guest camera and microphone…</span>}
              {guestJoinFailed && myGuestRequest?.status === 'approved' && <button type="button" style={muted} onClick={() => { guestConnectStarted.current = false; setGuestJoinFailed(false); }}>Retry joining as a guest</button>}
              {room && roomMode === 'guest' && <span style={{ color: '#187a3d', fontSize: 13 }}>You are connected as a guest.</span>}
            </div>
          )}
          {room && <div className="fb-live-host-controls" aria-label="Your live audio and video controls" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            <button type="button" style={muted} onClick={toggleMicrophone} disabled={microphoneControlBusy} aria-pressed={!microphoneEnabled}>{microphoneControlBusy ? 'Changing microphone…' : microphoneEnabled ? '🎙️ Mute microphone' : '🔇 Turn microphone on'}</button>
            <button type="button" style={muted} onClick={toggleCamera} disabled={cameraControlBusy} aria-pressed={!cameraEnabled}>{cameraControlBusy ? 'Changing camera…' : cameraEnabled ? '📷 Turn camera off' : '📷 Turn camera on'}</button>
            <button type="button" style={muted} onClick={switchCameraFacing} disabled={!cameraEnabled || cameraSwitchBusy || cameraControlBusy}>{cameraSwitchBusy ? 'Switching camera…' : cameraFacing === 'user' ? '🔄 Switch to back camera' : '🔄 Switch to front camera'}</button>
          </div>}
          {activeStream.hostUid === user.uid
            ? <div className="fb-live-obs-live-actions">
                <button type="button" onClick={copyObsOverlayUrl}>Copy OBS URL with live alerts</button>
                <small>Includes automatic comment, free gift and new viewer alerts{overlaySound ? ' with sound effects' : ''}. Replace the pre-live Browser Source URL with this one while live.</small>
                <button type="button" style={{ ...button, background: '#c62828', marginTop: 4 }} disabled={busy} onClick={endBroadcast}>End Live</button>
              </div>
            : <button type="button" style={{ ...muted, marginTop: 12 }} onClick={leaveBroadcast}>Leave Live</button>}
          <section className="fb-live-qna-panel" aria-label="Live audience Q&A">
            <div className="fb-live-qna-heading">
              <div>
                <h3>🙋 Live Q&A</h3>
                <p>Let viewers send questions for you to answer during the broadcast.</p>
                {activeStream.hostUid === user.uid && (
                  <p className="fb-live-qna-count" role="status">
                    {liveQuestions.filter((question) => question.status === 'open').length} awaiting · {liveQuestions.length} recent
                  </p>
                )}
              </div>
              {activeStream.hostUid === user.uid
                ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" disabled={qnaBusy} onClick={toggleLiveQna}>{qnaBusy ? 'Updating…' : activeStream.qnaEnabled ? 'Pause Q&A' : 'Open Q&A'}</button>
                    <button type="button" style={muted} aria-pressed={!qnaShowClosed} onClick={() => setQnaShowClosed((value) => !value)}>{qnaShowClosed ? 'Show open only' : 'Show all questions'}</button>
                  </div>
                : <span className={activeStream.qnaEnabled ? 'is-open' : 'is-paused'}>{activeStream.qnaEnabled ? 'QUESTIONS OPEN' : 'Q&A PAUSED'}</span>}
            </div>
            {activeStream.hostUid !== user.uid && activeStream.qnaEnabled && (
              <form className="fb-live-qna-form" onSubmit={submitLiveQuestion}>
                <input value={questionDraft} onChange={(event) => setQuestionDraft(event.target.value.slice(0, 300))} maxLength={300} placeholder="Ask the host a question…" aria-label="Your live question" />
                <button type="submit" disabled={questionBusy || !questionDraft.trim()}>{questionBusy ? 'Sending…' : 'Send question'}</button>
                <small>One question every 10 seconds. Your question is visible to people in this live room.</small>
              </form>
            )}
            <div className="fb-live-qna-list" aria-live="polite" aria-relevant="additions text">
              {orderedLiveQuestions.length === 0 && liveQuestions.length > 0 && (
                <p className="fb-live-qna-empty">
                  No open questions. Switch to all questions to review answered or closed questions.
                </p>
              )}
              {orderedLiveQuestions.slice(0, 12).map((question) => (
                <article className={question.pinned ? 'fb-live-qna-question is-pinned' : 'fb-live-qna-question'} key={question.id}>
                  <div className="fb-live-qna-question-copy">
                    {question.pinned && <span className="fb-live-qna-pin">📌 PINNED</span>}
                    <strong>{question.senderName || 'FACEBOOM member'}</strong>
                    <p>{question.text}</p>
                    <small>{question.status === 'answered' ? '✓ Answered' : question.status === 'dismissed' ? 'Closed by host' : 'Waiting for the host'}</small>
                  </div>
                  {activeStream.hostUid === user.uid && question.status === 'open' && (
                    <div className="fb-live-qna-actions">
                      <button type="button" onClick={() => moderateLiveQuestion(question, 'pin')}>{question.pinned ? 'Unpin' : 'Pin'}</button>
                      <button type="button" onClick={() => moderateLiveQuestion(question, 'answer')}>Answered</button>
                      <button type="button" onClick={() => moderateLiveQuestion(question, 'dismiss')}>Dismiss</button>
                    </div>
                  )}
                </article>
              ))}
              {liveQuestions.length === 0 && <p className="fb-live-qna-empty">{activeStream.qnaEnabled ? 'No questions yet. Invite viewers to ask you something.' : 'No questions yet.'}</p>}
            </div>
          </section>
          <section className="fb-live-poll-panel" aria-label="Live audience poll">
            {activeStream.hostUid === user.uid && (!livePoll || livePoll.status !== 'open') && (
              <form onSubmit={createLivePoll} className="fb-live-poll-create">
                <h3>Create a live poll</h3>
                <input value={pollQuestion} onChange={(event) => setPollQuestion(event.target.value)} maxLength={120} placeholder="Ask your viewers a question" aria-label="Poll question" required />
                <input value={pollOptionDraft} onChange={(event) => setPollOptionDraft(event.target.value)} maxLength={180} placeholder="Options separated by commas" aria-label="Poll options separated by commas" required />
                <small>Enter 2–4 options, separated by commas.</small>
                <button type="submit" disabled={pollBusy || !pollQuestion.trim()}> {pollBusy ? 'Creating…' : 'Start poll'}</button>
              </form>
            )}
            {livePoll && (
              <div className="fb-live-poll-results">
                <div className="fb-live-poll-heading"><strong>📊 {livePoll.question}</strong><span>{livePoll.status === 'open' ? 'LIVE POLL' : 'POLL CLOSED'}</span></div>
                <small className="fb-live-poll-privacy-note">Poll votes are visible to people in this live room. Do not use this poll for sensitive or anonymous voting.</small>
                {livePoll.options.map((option) => {
                  const count = pollVotes.filter((vote) => vote.option === option).length;
                  const total = pollVotes.length;
                  const percent = total ? Math.round((count / total) * 100) : 0;
                  return (
                    <div className="fb-live-poll-option" key={option}>
                      <div className="fb-live-poll-option-label"><span>{option}</span><strong>{percent}% · {count}</strong></div>
                      <div className="fb-live-poll-bar"><span style={{ width: `${percent}%` }} /></div>
                      {activeStream.hostUid !== user.uid && livePoll.status === 'open' && !pollVotes.some((vote) => vote.id === user.uid) && (
                        <button type="button" disabled={pollBusy} onClick={() => castLivePollVote(option)}>Vote</button>
                      )}
                    </div>
                  );
                })}
                <p>{pollVotes.length} {pollVotes.length === 1 ? 'vote' : 'votes'} · {livePoll.status === 'open' ? 'Voting is open' : 'Voting has ended'}</p>
                {activeStream.hostUid === user.uid && livePoll.status === 'open' && <button type="button" className="fb-live-poll-close" disabled={pollBusy} onClick={closeLivePoll}>Close poll</button>}
                {activeStream.hostUid !== user.uid && pollVotes.some((vote) => vote.id === user.uid) && <small>Your vote has been recorded.</small>}
              </div>
            )}
          </section>
          <div className="fb-live-gift-panel" style={{ marginTop: 18, padding: 14, borderRadius: 10, background: '#fff8ed', border: '1px solid #f5dfbd' }}>
            <h3 style={{ margin: '0 0 10px' }}>Send a free gift</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {freeGifts.map((gift) => (
                <button key={gift.id} type="button" style={{ ...muted, background: '#fff', border: '1px solid #e8d7bd' }} disabled={giftBusy} onClick={() => sendFreeGift(gift)}>
                  <span style={{ fontSize: 20, marginRight: 6 }}>{gift.emoji}</span>{gift.name}
                </button>
              ))}
            </div>
            <p style={{ color: '#8a5a20', fontSize: 12, margin: '9px 0 0' }}>These gifts are free and do not use money or create creator earnings.</p>
            <div aria-live="polite" style={{ marginTop: 10, display: 'grid', gap: 5 }}>
              {giftEvents.map((gift) => (
                <div key={gift.id} style={{ fontSize: 14, color: '#59452e', animation: 'faceboomGiftPop 650ms ease-out both' }}>
                  <strong>{gift.senderName || 'A member'}</strong> sent {gift.emoji} {gift.giftName}
                </div>
              ))}
              {giftEvents.length === 0 && <span style={{ color: '#8a755d', fontSize: 13 }}>No gifts yet. Be the first to send one!</span>}
            </div>
          </div>
          {activeStream.pinnedCommentText && (
            <div className="fb-live-pinned-comment" style={{ marginTop: 16, padding: 12, borderRadius: 9, background: '#eef5ff', border: '1px solid #c9dcfa' }}>
              <strong>📌 Pinned comment</strong>
              <p style={{ margin: '5px 0 0', overflowWrap: 'anywhere' }}>{activeStream.pinnedCommentText}</p>
              <small style={{ color: '#536579' }}>— {activeStream.pinnedCommentSenderName || 'FACEBOOM member'}</small>
              {activeStream.hostUid === user.uid && <button type="button" style={{ ...muted, display: 'block', marginTop: 8 }} onClick={() => togglePinnedComment({ text: activeStream.pinnedCommentText, senderName: activeStream.pinnedCommentSenderName })}>Unpin comment</button>}
            </div>
          )}
          {activeStream.hostUid !== user.uid && (
            <form className="fb-live-report-form" onSubmit={reportLiveBroadcast} style={{ marginTop: 16, padding: 12, border: '1px solid #f0c9c9', borderRadius: 9, background: '#fffafa' }}>
              <strong style={{ color: '#9b2525' }}>Report this live broadcast</strong>
              <p style={{ margin: '5px 0 9px', color: '#687684', fontSize: 13 }}>Use this if the broadcast appears to violate FACEBOOM rules. Reports are private.</p>
              <select value={reportReason} onChange={(event) => setReportReason(event.target.value)} style={{ padding: 9, border: '1px solid #ccd2d8', borderRadius: 7, marginRight: 8 }}>
                <option value="spam">Spam or scam</option>
                <option value="harassment">Harassment or bullying</option>
                <option value="hate">Hateful content</option>
                <option value="violence">Violence or threats</option>
                <option value="sexual">Sexual content</option>
                <option value="privacy">Privacy violation</option>
                <option value="other">Other</option>
              </select>
              <input value={reportDetails} onChange={(event) => setReportDetails(event.target.value)} maxLength={1000} placeholder="Optional details (max 1,000 characters)" style={{ width: '100%', boxSizing: 'border-box', padding: 10, marginTop: 8, border: '1px solid #ccd2d8', borderRadius: 7 }} />
              <button type="submit" disabled={reportBusy} style={{ ...button, background: '#a52a2a', marginTop: 9 }}>{reportBusy ? 'Sending report...' : 'Submit private report'}</button>
            </form>
          )}
          {activeStream.hostUid === user.uid && comments.length > 0 && (
            <div className="fb-live-moderation-tools">
              <strong>Comment moderation</strong>
              <div>{comments.slice(-5).map((comment) => (
                <p key={comment.id}><span>{comment.senderName}: {comment.text}</span>
                  <button type="button" onClick={() => togglePinnedComment(comment)}>
                    {activeStream.pinnedCommentText === comment.text && activeStream.pinnedCommentSenderName === comment.senderName ? 'Unpin' : 'Pin'}
                  </button>
                </p>
              ))}</div>
            </div>
          )}
          </div>
        </div>
      ) : (
        <>
          <form className="fb-live-create-card" onSubmit={startBroadcast} style={card}>
            <h3>FACEBOOM Live Studio</h3>
            <p style={{ color: '#687684', fontSize: 13, marginTop: 0 }}>Set up your camera, microphone and cover before your broadcast becomes visible to other members.</p>
            <section className="fb-live-obs-studio" aria-label="Free animated OBS overlays">
              <div className="fb-live-obs-heading">
                <div><span className="fb-live-obs-kicker">FREE CREATOR TOOL</span><h4>🎬 Animated OBS overlays</h4><p>Choose a look, copy the Browser Source URL into OBS, then use OBS Virtual Camera as your FACEBOOM camera.</p></div>
                <span className="fb-live-obs-free">FREE</span>
              </div>
              <div className="fb-live-obs-controls">
                <label>Overlay style
                  <select value={overlayTheme} onChange={(event) => setOverlayTheme(event.target.value)}>
                    <option value="neon">Neon Pulse</option>
                    <option value="ocean">Ocean Glow</option>
                    <option value="sunset">Sunset Motion</option>
                  </select>
                </label>
                <label>Overlay layout
                  <select value={overlayLayout} onChange={(event) => setOverlayLayout(event.target.value)}>
                    <option value="lower-third">Animated lower third</option>
                    <option value="frame">Animated stream frame</option>
                    <option value="vertical">Vertical live layout</option>
                  </select>
                </label>
                <label>Creator name
                  <input value={overlayName} onChange={(event) => setOverlayName(event.target.value.slice(0, 48))} maxLength={48} placeholder="Your creator name" />
                </label>
                <label>Live title
                  <input value={overlayTitle} onChange={(event) => setOverlayTitle(event.target.value.slice(0, 72))} maxLength={72} placeholder="Your live title" />
                </label>
                <label className="fb-live-obs-sound-toggle">
                  <input type="checkbox" checked={overlaySound} onChange={(event) => setOverlaySound(event.target.checked)} />
                  Play a free sound effect for each OBS alert
                </label>
                <label className="fb-live-obs-sound-style">Alert sound style
                  <select value={overlaySoundStyle} onChange={(event) => setOverlaySoundStyle(event.target.value)} disabled={!overlaySound}>
                    <option value="classic">Classic tone</option>
                    <option value="chime">Bright chime</option>
                    <option value="arcade">Arcade double-tone</option>
                  </select>
                </label>
              </div>
              <div className="fb-live-obs-preview-wrap">
                <iframe key={overlayTestNonce} className="fb-live-obs-preview" src={obsOverlayPreviewUrl} title="Animated FACEBOOM OBS overlay preview" loading="lazy" />
              </div>
              <div className="fb-live-obs-actions">
                <button type="button" onClick={copyObsOverlayUrl}>Copy OBS Browser Source URL</button>
                <label className="fb-live-obs-test-select">Test alert type
                  <select value={overlayTestType} onChange={(event) => setOverlayTestType(event.target.value)}>
                    <option value="comment">Comment</option>
                    <option value="gift">Gift</option>
                    <option value="viewer">New viewer</option>
                    <option value="heart">Heart reaction</option>
                  </select>
                </label>
                <button type="button" style={muted} onClick={() => setOverlayTestNonce((value) => value + 1)}>Preview test alert</button>
                <span>OBS Browser Source: 1920 × 1080 (use 1080 × 1920 for vertical scenes).</span>
                <small>Test alerts only appear in this preview; they do not create live events or notify viewers.</small>
              </div>
              <ol className="fb-live-obs-steps">
                <li>In OBS, add a <strong>Browser</strong> source and paste the copied URL.</li>
                <li>Set the source size to <strong>1920 × 1080</strong>, or <strong>1080 × 1920</strong> for vertical.</li>
                <li>Start <strong>OBS Virtual Camera</strong>, then refresh the camera list in this studio.</li>
                <li>Select <strong>OBS Virtual Camera</strong> as your FACEBOOM camera and start your private preview.</li>
              </ol>
              <p className="fb-live-obs-note">The overlay is transparent and runs locally in OBS. No paid assets, subscriptions, or third-party overlay account are required. Keep OBS open while you broadcast.</p>
            </section>
            <div className="fb-live-preflight">
              <div className="fb-live-preview-frame">
                {previewStream
                  ? <video ref={previewVideoRef} autoPlay muted playsInline aria-label="Your private camera preview" />
                  : <div className="fb-live-preview-placeholder"><span aria-hidden="true">📷</span><strong>Camera preview</strong><small>Your preview is private until you go live.</small></div>}
                {previewStream && <span className="fb-live-preview-private">PRIVATE PREVIEW</span>}
              </div>
              <div className="fb-live-device-controls">
                <div>
                  <label htmlFor="fb-live-camera-device">Camera</label>
                  <select id="fb-live-camera-device" value={selectedCameraId} onChange={(event) => setSelectedCameraId(event.target.value)} disabled={!previewReady || previewBusy}>
                    {cameraInputs.length === 0 && <option value="">Default camera</option>}
                    {cameraInputs.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="fb-live-mic-device">Microphone</label>
                  <select id="fb-live-mic-device" value={selectedMicrophoneId} onChange={(event) => setSelectedMicrophoneId(event.target.value)} disabled={!previewReady || previewBusy}>
                    {microphoneInputs.length === 0 && <option value="">Default microphone</option>}
                    {microphoneInputs.map((device, index) => <option key={device.deviceId || index} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
                  </select>
                </div>
              </div>
              <div className="fb-live-preflight-actions">
                <button type="button" style={muted} onClick={() => startPreLivePreview()} disabled={previewBusy}>{previewBusy ? 'Checking devices…' : previewReady ? 'Refresh preview' : 'Start camera & microphone preview'}</button>
                {previewReady && <button type="button" style={muted} onClick={() => startPreLivePreview(selectedCameraId, selectedMicrophoneId)} disabled={previewBusy}>Apply selected devices</button>}
                {previewReady && <button type="button" style={muted} onClick={stopPreLivePreview}>Turn preview off</button>}
              </div>
              <p className="fb-live-device-status" role="status">{previewReady ? '✓ Camera ready · ✓ Microphone ready · Preview is private' : 'Camera and microphone have not been checked yet.'}</p>
            </div>
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Give your live broadcast a title" required style={{ width: '100%', padding: 12, margin: '12px 0', border: '1px solid #ccd2d8', borderRadius: 8 }} />
            <label style={{ display: 'block', margin: '4px 0 8px', fontWeight: 600 }}>Live category</label>
            <select value={liveCategory} onChange={(event) => setLiveCategory(event.target.value)} style={{ width: '100%', padding: 12, marginBottom: 12, border: '1px solid #ccd2d8', borderRadius: 8 }}>
              {['Talk', 'Music', 'Gaming', 'Education', 'Lifestyle', 'Entertainment', 'Sports', 'Other'].map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
            <label style={{ display: 'block', margin: '4px 0 8px', fontWeight: 600 }}>Live cover picture (optional)</label>
            <input type="file" accept="image/*" aria-label="Choose live cover picture" onChange={(event) => {
              const file = event.target.files?.[0] || null;
              if (file && (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024)) {
                setError('Choose an image no larger than 5 MB.');
                event.target.value = '';
                setCoverFile(null);
                return;
              }
              setError('');
              setCoverFile(file);
            }} style={{ display: 'block', width: '100%', marginBottom: 10 }} />
            {coverPreview && <div style={{ marginBottom: 12 }}>
              <img src={coverPreview} alt="Live cover preview" style={{ display: 'block', width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: 10 }} />
              <button type="button" style={muted} onClick={() => setCoverFile(null)}>Remove cover</button>
            </div>}
            <button type="submit" style={button} disabled={busy || !liveReady || !previewReady}>{busy ? 'Uploading cover and connecting...' : '🔴 Go Live'}</button>
            <p style={{ color: '#687684', fontSize: 13, marginTop: 10 }}>Your camera preview stays private. FACEBOOM creates the public live broadcast only after you press Go Live.</p>
          </form>
          <div className="fb-live-discovery-card" style={card}>
            <h3>Live now</h3>
            <div className="fb-live-discovery-filters" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(130px, .55fr)', gap: 8, margin: '10px 0 14px' }}>
              <input type="search" value={liveSearch} onChange={(event) => setLiveSearch(event.target.value.slice(0, 80))} maxLength={80} placeholder="Search creators or live titles" aria-label="Search live creators or titles" style={{ minWidth: 0, padding: 10, border: '1px solid #ccd2d8', borderRadius: 8 }} />
              <select value={liveCategoryFilter} onChange={(event) => setLiveCategoryFilter(event.target.value)} aria-label="Filter live broadcasts by category" style={{ minWidth: 0, padding: 10, border: '1px solid #ccd2d8', borderRadius: 8 }}>
                {['All', 'Talk', 'Music', 'Gaming', 'Education', 'Lifestyle', 'Entertainment', 'Sports', 'Other'].map((category) => <option key={category} value={category}>{category === 'All' ? 'All categories' : category}</option>)}
              </select>
            </div>
            {discoverableStreams.length === 0
              ? <p style={{ color: '#687684', marginTop: 10 }}>{streamsLoaded ? (liveSearch.trim() || liveCategoryFilter !== 'All' ? 'No live broadcasts match your search. Try another title, creator or category.' : 'No members are live right now.') : 'Loading live broadcasts…'}</p>
              : discoverableStreams.map((stream) => <div key={stream.id} className="fb-live-discovery-row" style={{ borderTop: '1px solid #edf0f2', padding: '13px 0', display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
              {stream.coverImageURL ? <img src={stream.coverImageURL} alt="" loading="lazy" style={{ width: 112, height: 72, objectFit: 'cover', borderRadius: 8, background: '#e9edf2', flexShrink: 0 }} /> : <div aria-hidden="true" style={{ width: 112, height: 72, borderRadius: 8, background: '#eef2f7', display: 'grid', placeItems: 'center', flexShrink: 0 }}>🔴</div>}
              <div><strong style={{ color: '#d93025' }}>● LIVE</strong><h4>{stream.title}</h4><p style={{ color: '#687684', fontSize: 13, margin: '3px 0' }}>{stream.hostName}</p><small style={{ color: '#687684' }}>{stream.category || 'Live'}</small></div>
            </div><button type="button" style={button} disabled={busy || !liveReady} onClick={() => joinBroadcast(stream)}>Watch Live</button></div>)}
          </div>
        </>
      )}
    </section>
  );
}
