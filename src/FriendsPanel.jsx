import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  documentId,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  limit,
  startAfter,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { db } from './firebase';
import SafetyActions from './SafetyActions';
import ShareActions from './ShareActions';

function PresenceIndicator({ uid }) {
  const [online, setOnline] = useState(false);
  useEffect(() => {
    if (!uid) {
      setOnline(false);
      return undefined;
    }
    const unsubscribe = onSnapshot(doc(db, 'users', uid, 'presence', 'current'), (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : null;
      const lastActive = data?.lastActiveAt?.toMillis?.() || 0;
      setOnline(Boolean(data?.isOnline && lastActive && Date.now() - lastActive < 130000));
    }, () => setOnline(false));
    return () => unsubscribe();
  }, [uid]);
  if (!online) return null;
  return <span className="fb-presence-indicator"><i aria-hidden="true" />Active now</span>;
}

const publicProfile = (data, uid) => ({
  uid,
  fullName: data.fullName || 'FACEBOOM User',
  username: data.username || '',
  country: data.country || '',
  bio: data.bio || '',
  photoURL: data.photoURL || '',
  coverPhotoURL: data.coverPhotoURL || ''
});

export default function FriendsPanel({ user, profile, onBack, onOpenProfile }) {
  const [activeTab, setActiveTab] = useState('discover');
  const [searchText, setSearchText] = useState('');
  const [people, setPeople] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [liveFriends, setLiveFriends] = useState([]);
  const [olderFriends, setOlderFriends] = useState([]);
  const [friendsCursor, setFriendsCursor] = useState(null);
  const [olderFriendsCursor, setOlderFriendsCursor] = useState(null);
  const [friendsHasMore, setFriendsHasMore] = useState(true);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [loadingMoreFriends, setLoadingMoreFriends] = useState(false);
  const [blockedUserIds, setBlockedUserIds] = useState([]);
  const [blockedByUserIds, setBlockedByUserIds] = useState([]);
  const [blockListsLoaded, setBlockListsLoaded] = useState(false);
  const [blockListsFailed, setBlockListsFailed] = useState(false);
  const [blockedPeople, setBlockedPeople] = useState([]);
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return undefined;
    setBlockListsLoaded(false);
    setBlockListsFailed(false);
    setBlockedUserIds([]);
    setBlockedByUserIds([]);
    setBlockedPeople([]);
    setPeople([]);
    setIncoming([]);
    setOutgoing([]);
    setLiveFriends([]);
    setOlderFriends([]);
    setFriendsCursor(null);
    setOlderFriendsCursor(null);
    setFriendsHasMore(true);
    setFriendsLoaded(false);
    setLoadingMoreFriends(false);
    setBusyId('');
    setLoadingPeople(true);
    let active = true;
    let failed = false;
    let ownBlocksLoaded = false;
    let incomingBlocksLoaded = false;
    const markLoaded = () => {
      if (active && !failed && ownBlocksLoaded && incomingBlocksLoaded) setBlockListsLoaded(true);
    };
    const unsubscribeOwn = onSnapshot(collection(db, 'users', user.uid, 'blocked'), (snapshot) => {
      if (!active || failed) return;
      setBlockedUserIds(snapshot.docs.map((item) => item.id));
      ownBlocksLoaded = true;
      markLoaded();
    }, (err) => {
      if (!active) return;
      failed = true;
      setBlockListsFailed(true);
      setPeople([]);
      setLoadingPeople(false);
      setError('Your block list could not be checked, so member discovery is paused to protect your privacy. Refresh the page to try again.');
      console.error('Load own block list:', err);
    });
    const unsubscribeIncoming = onSnapshot(collection(db, 'users', user.uid, 'blockedBy'), (snapshot) => {
      if (!active || failed) return;
      setBlockedByUserIds(snapshot.docs.map((item) => item.id));
      incomingBlocksLoaded = true;
      markLoaded();
    }, (err) => {
      if (!active) return;
      failed = true;
      setBlockListsFailed(true);
      setPeople([]);
      setLoadingPeople(false);
      setError('Your block list could not be checked, so member discovery is paused to protect your privacy. Refresh the page to try again.');
      console.error('Load incoming block relationships:', err);
    });
    return () => {
      active = false;
      unsubscribeOwn();
      unsubscribeIncoming();
    };
  }, [user]);

  useEffect(() => {
    if (!user) return undefined;

    const incomingQuery = query(
      collection(db, 'friendRequests'),
      where('toUid', '==', user.uid),
      where('status', '==', 'pending')
    );
    const outgoingQuery = query(
      collection(db, 'friendRequests'),
      where('fromUid', '==', user.uid),
      where('status', '==', 'pending')
    );
    const friendsRef = query(
      collection(db, 'users', user.uid, 'friends'),
      orderBy('friendSince', 'desc'),
      orderBy(documentId(), 'asc'),
      limit(50)
    );

    let active = true;
    const unsubIncoming = onSnapshot(incomingQuery, (snapshot) => {
      if (!active) return;
      setIncoming(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.status === 'pending'));
    }, (err) => {
      if (active) setError(err.message || 'Unable to load friend requests.');
    });

    const unsubOutgoing = onSnapshot(outgoingQuery, (snapshot) => {
      if (!active) return;
      setOutgoing(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).filter((item) => item.status === 'pending'));
    }, (err) => {
      if (active) setError(err.message || 'Unable to load sent requests.');
    });

    const unsubFriends = onSnapshot(friendsRef, (snapshot) => {
      if (!active) return;
      setLiveFriends(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setFriendsCursor(snapshot.docs.at(-1) || null);
      setFriendsLoaded(true);
      setFriendsHasMore(snapshot.docs.length === 50);
    }, (err) => {
      if (!active) return;
      setFriendsLoaded(true);
      setError(err.message || 'Unable to load your friends.');
    });

    return () => {
      active = false;
      unsubIncoming();
      unsubOutgoing();
      unsubFriends();
    };
  }, [user]);

  async function loadPeople(isCurrent = () => true) {
    if (blockListsFailed) {
      setLoadingPeople(false);
      return;
    }
    if (!blockListsLoaded) {
      setLoadingPeople(true);
      return;
    }
    setLoadingPeople(true);
    setError('');
    const hiddenIds = [...new Set([...blockedUserIds, ...blockedByUserIds])];
    try {
      const directory = collection(db, 'publicProfiles');
      // Firestore's not-in operator accepts at most 10 values. Exclude the
      // first 10 server-side, then filter every blocked ID in filteredPeople.
      const directoryQuery = hiddenIds.length > 0
        ? query(directory, where(documentId(), 'not-in', hiddenIds.slice(0, 10)))
        : directory;
      const snapshot = await getDocs(directoryQuery);
      if (!isCurrent()) return;
      setPeople(snapshot.docs
        .filter((item) => item.id !== user.uid)
        .map((item) => publicProfile(item.data(), item.id)));
    } catch (err) {
      console.error('Find friends error:', err);
      if (isCurrent()) setError('Unable to search for people. Your Firestore access rules may need updating.');
    } finally {
      if (isCurrent()) setLoadingPeople(false);
    }
  }

  useEffect(() => {
    let active = true;
    loadPeople(() => active);
    // Refresh directory results when either side of a block relationship changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { active = false; };
  }, [user.uid, blockedUserIds, blockedByUserIds, blockListsLoaded, blockListsFailed]);

  const filteredPeople = useMemo(() => {
    const term = searchText.trim().toLowerCase();
    const hiddenIds = new Set([...blockedUserIds, ...blockedByUserIds]);
    const availablePeople = people.filter((person) => !hiddenIds.has(person.uid));
    if (!term) return availablePeople;
    return availablePeople.filter((person) =>
      `${person.fullName} ${person.username} ${person.country}`.toLowerCase().includes(term)
    );
  }, [people, searchText, blockedUserIds, blockedByUserIds]);

  useEffect(() => {
    let active = true;

    async function loadBlockedPeople() {
      if (blockedUserIds.length === 0) {
        setBlockedPeople([]);
        return;
      }

      try {
        // A blocked member's public profile is intentionally unreadable under
        // the security rules. Use the private block record for a safe label.
        const profiles = await Promise.all(blockedUserIds.map(async (uid) => {
          const snapshot = await getDoc(doc(db, 'users', user.uid, 'blocked', uid));
          const data = snapshot.exists() ? snapshot.data() : {};
          return {
            uid,
            fullName: data.fullName || 'FACEBOOM Member',
            username: '',
            country: '',
            bio: '',
            photoURL: '',
            coverPhotoURL: ''
          };
        }));
        if (active) setBlockedPeople(profiles);
      } catch (err) {
        console.error('Load blocked member records:', err);
        if (active) setError('Unable to load your block list. Please refresh the page.');
      }
    }

    loadBlockedPeople();
    return () => { active = false; };
  }, [blockedUserIds, user.uid]);

  const friendsById = new Map([...liveFriends, ...olderFriends].map((friend) => [friend.uid || friend.id, friend]));
  const friends = [...friendsById.values()];
  const visibleFriends = (blockListsFailed ? [] : friends).filter((friend) =>
    !blockedUserIds.includes(friend.uid || friend.id)
    && !blockedByUserIds.includes(friend.uid || friend.id)
  );

  const searchTerm = searchText.trim().toLowerCase();
  const filteredFriends = visibleFriends.filter((friend) =>
    `${friend.fullName || ''} ${friend.username || ''} ${friend.country || ''}`.toLowerCase().includes(searchTerm)
  );
  // Do not expose stale request identities while block state is loading or
  // unavailable. Hide requests in either direction of a block relationship.
  const blockStateReady = blockListsLoaded && !blockListsFailed;
  const hiddenRequestMemberIds = new Set([...blockedUserIds, ...blockedByUserIds]);
  const filteredIncoming = (blockStateReady ? incoming : []).filter((request) =>
    !hiddenRequestMemberIds.has(request.fromUid)
    && !isFriend(request.fromUid)
    && `${request.fromName || ''} ${request.fromUsername || ''}`.toLowerCase().includes(searchTerm)
  );
  const filteredOutgoing = (blockStateReady ? outgoing : []).filter((request) =>
    !hiddenRequestMemberIds.has(request.toUid)
    && !isFriend(request.toUid)
    && `${request.toName || ''} ${request.toUsername || ''}`.toLowerCase().includes(searchTerm)
  );

  async function loadOlderFriends() {
    if (loadingMoreFriends || !friendsHasMore) return;
    const cursor = olderFriendsCursor || friendsCursor;
    if (!cursor) {
      setFriendsHasMore(false);
      return;
    }
    setLoadingMoreFriends(true);
    setError('');
    try {
      const nextPage = await getDocs(query(
        collection(db, 'users', user.uid, 'friends'),
        orderBy('friendSince', 'desc'),
        orderBy(documentId(), 'asc'),
        startAfter(cursor),
        limit(50)
      ));
      const page = nextPage.docs.map((item) => ({ id: item.id, ...item.data() }));
      setOlderFriends((current) => {
        const merged = new Map(current.map((friend) => [friend.uid || friend.id, friend]));
        page.forEach((friend) => merged.set(friend.uid || friend.id, friend));
        return [...merged.values()];
      });
      setOlderFriendsCursor(nextPage.docs.at(-1) || cursor);
      setFriendsHasMore(nextPage.docs.length === 50);
    } catch (err) {
      console.error('Load older friends:', err);
      setError(err.message || 'Unable to load older friends. Please try again.');
    } finally {
      setLoadingMoreFriends(false);
    }
  }

  function isFriend(uid) {
    return friends.some((friend) => friend.uid === uid || friend.id === uid);
  }

  function incomingRequest(uid) {
    return incoming.find((request) => request.fromUid === uid);
  }

  function outgoingRequest(uid) {
    return outgoing.find((request) => request.toUid === uid);
  }

  async function sendRequest(person) {
    if (!blockListsLoaded || blockListsFailed) {
      setError('Friend requests are paused until your block list has been verified. Please wait and try again.');
      return;
    }
    if (blockedUserIds.includes(person.uid) || blockedByUserIds.includes(person.uid)) {
      setError('You cannot send a friend request to this member.');
      return;
    }
    setBusyId(person.uid);
    setError('');
    setMessage('');
    try {
      const requestId = `${user.uid}_${person.uid}`;
      const requestRef = doc(db, 'friendRequests', requestId);
      const reverseRequestRef = doc(db, 'friendRequests', `${person.uid}_${user.uid}`);

      // Older versions could leave a terminal request document behind after
      // its button disappeared. Remove only this sender's non-pending record
      // so a fresh request can be created with the canonical pair ID.
      const priorRequest = await getDoc(requestRef);
      if (priorRequest.exists()) {
        const priorData = priorRequest.data();
        if (priorData.status === 'pending') {
          throw new Error('Your friend request is already pending.');
        }
        if (priorData.status === 'accepted') {
          throw new Error('This friend request was already accepted. Refresh your friends list.');
        }
        if (priorData.fromUid === user.uid && priorData.toUid === person.uid) {
          await deleteDoc(requestRef);
        } else {
          throw new Error('A previous friend request needs to be resolved before sending another.');
        }
      }

      await runTransaction(db, async (transaction) => {
        const [reverseRequest, existingRequest] = await Promise.all([
          transaction.get(reverseRequestRef),
          transaction.get(requestRef)
        ]);
        if (reverseRequest.exists() && reverseRequest.data().status === 'pending') {
          throw new Error('This person has already sent you a friend request. Accept it in your Requests tab.');
        }
        if (existingRequest.exists()) {
          throw new Error('A friend request is already on record. Refresh the Friends page and try again.');
        }
        transaction.set(requestRef, {
          fromUid: user.uid,
          toUid: person.uid,
          fromName: profile.fullName || 'FACEBOOM User',
          fromUsername: profile.username || '',
          fromPhotoURL: profile.photoURL || '',
          fromCountry: profile.country || '',
          toName: person.fullName,
          toUsername: person.username,
          status: 'pending',
          createdAt: serverTimestamp()
        });
      });
      try {
        await setDoc(doc(collection(db, 'users', person.uid, 'notifications')), {
          type: 'friend_request',
          actorUid: user.uid,
          recipientUid: person.uid,
          requestId,
          actorName: profile.fullName || 'FACEBOOM User',
          actorUsername: profile.username || '',
          createdAt: serverTimestamp(),
          readAt: null
        });
      } catch (notificationError) {
        console.info('Friend request saved without an alert:', notificationError.code || notificationError.message);
      }
      setMessage(`Friend request sent to ${person.fullName}.`);
    } catch (err) {
      console.error('Send request error:', err);
      setError(err.code === 'permission-denied'
        ? 'This request could not be sent. The member may have turned off friend requests, or a block/privacy restriction is active.'
        : (err.message || 'Unable to send this friend request.'));
    } finally {
      setBusyId('');
    }
  }

  async function acceptRequest(request) {
    if (!blockListsLoaded || blockListsFailed) {
      setError('Accepting friend requests is paused until your block list has been verified. Please wait and try again.');
      return;
    }
    if (blockedUserIds.includes(request.fromUid) || blockedByUserIds.includes(request.fromUid)) {
      setError('This friend request cannot be accepted because a block restriction is active.');
      return;
    }
    setBusyId(request.id);
    setError('');
    setMessage('');
    try {
      const batch = writeBatch(db);
      const requestRef = doc(db, 'friendRequests', request.id);
      const reverseRequestRef = doc(db, 'friendRequests', `${user.uid}_${request.fromUid}`);
      const reverseRequestSnapshot = await getDoc(reverseRequestRef);
      const myFriendRef = doc(db, 'users', user.uid, 'friends', request.fromUid);
      const theirFriendRef = doc(db, 'users', request.fromUid, 'friends', user.uid);

      const [myProfileSnapshot, otherProfileSnapshot] = await Promise.all([
        getDoc(doc(db, 'publicProfiles', user.uid)),
        getDoc(doc(db, 'publicProfiles', request.fromUid))
      ]);
      const myProfile = myProfileSnapshot.exists() ? myProfileSnapshot.data() : profile;
      const otherProfileData = otherProfileSnapshot.exists()
        ? otherProfileSnapshot.data()
        : {
            fullName: request.fromName,
            username: request.fromUsername,
            photoURL: request.fromPhotoURL,
            country: request.fromCountry
          };
      const otherProfile = publicProfile(otherProfileData, request.fromUid);
      const myFriendData = publicProfile(myProfile, user.uid);
      const theirFriendData = publicProfile(myProfile, user.uid);

      batch.update(requestRef, { status: 'accepted', respondedAt: serverTimestamp() });
      if (reverseRequestSnapshot.exists() && reverseRequestSnapshot.data().status === 'pending') {
        batch.delete(reverseRequestRef);
      }
      batch.set(myFriendRef, { ...otherProfile, uid: request.fromUid, friendSince: serverTimestamp() });
      batch.set(theirFriendRef, { ...theirFriendData, uid: user.uid, friendSince: serverTimestamp() });
      batch.set(doc(db, 'publicProfiles', user.uid), {
        uid: user.uid,
        fullName: myFriendData.fullName,
        username: myFriendData.username,
        photoURL: myFriendData.photoURL,
        coverPhotoURL: myFriendData.coverPhotoURL,
        updatedAt: serverTimestamp()
      }, { merge: true });
      await batch.commit();
      try {
        await setDoc(doc(collection(db, 'users', request.fromUid, 'notifications')), {
          type: 'friend_accept',
          actorUid: user.uid,
          recipientUid: request.fromUid,
          actorName: profile.fullName || 'FACEBOOM Member',
          actorUsername: profile.username || '',
          requestId: request.id,
          createdAt: serverTimestamp(),
          readAt: null
        });
      } catch (notificationError) {
        console.info('Friendship saved without an alert:', notificationError.code || notificationError.message);
      }
      setMessage('Friend request accepted. You are now friends!');
    } catch (err) {
      console.error('Accept request error:', err);
      setError(err.message || 'Unable to accept this request. Check your Firestore rules.');
    } finally {
      setBusyId('');
    }
  }

  async function removeRequest(request) {
    setBusyId(request.id);
    setError('');
    setMessage('');
    try {
      await deleteDoc(doc(db, 'friendRequests', request.id));
      setMessage('Friend request removed.');
    } catch (err) {
      console.error('Remove request error:', err);
      setError(err.message || 'Unable to remove this request.');
    } finally {
      setBusyId('');
    }
  }

  async function removeFriend(friend) {
    const confirmed = window.confirm(`Remove ${friend.fullName || 'this person'} from your friends?`);
    if (!confirmed) return;
    setBusyId(friend.uid || friend.id);
    setError('');
    try {
      const otherUid = friend.uid || friend.id;

      // Remove the accepted request as well as both friendship records.
      // Query only documents where the signed-in user is a participant; this
      // avoids direct reads of possibly-missing request IDs under the current
      // participant-only Firestore read rule.
      const [outgoingRequestsSnapshot, incomingRequestsSnapshot] = await Promise.all([
        getDocs(query(
          collection(db, 'friendRequests'),
          where('fromUid', '==', user.uid)
        )),
        getDocs(query(
          collection(db, 'friendRequests'),
          where('toUid', '==', user.uid)
        ))
      ]);
      const acceptedRequests = [
        ...outgoingRequestsSnapshot.docs,
        ...incomingRequestsSnapshot.docs
      ].filter((requestDoc) => {
        const requestData = requestDoc.data();
        return requestData.status === 'accepted' && (
          (requestData.fromUid === user.uid && requestData.toUid === otherUid) ||
          (requestData.fromUid === otherUid && requestData.toUid === user.uid)
        );
      });

      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', user.uid, 'friends', otherUid));
      batch.delete(doc(db, 'users', otherUid, 'friends', user.uid));
      acceptedRequests.forEach((requestDoc) => batch.delete(requestDoc.ref));
      await batch.commit();
      setLiveFriends((current) => current.filter((item) => (item.uid || item.id) !== otherUid));
      setOlderFriends((current) => current.filter((item) => (item.uid || item.id) !== otherUid));
      setMessage('Friend removed. You can send or receive a new friend request later.');
    } catch (err) {
      console.error('Remove friend error:', err);
      setError(err.message || 'Unable to remove this friend.');
    } finally {
      setBusyId('');
    }
  }

  function personCard(person, mode = 'discover') {
    if (mode !== 'blocked' && (blockedUserIds.includes(person.uid) || blockedByUserIds.includes(person.uid))) return null;
    const friend = isFriend(person.uid);
    const incomingItem = incomingRequest(person.uid);
    const outgoingItem = outgoingRequest(person.uid);

    return (
      <div className="fb-person-card" key={person.uid}>
        <button type="button" className="fb-member-profile-link"
          aria-label={`Open ${person.fullName || 'member'} profile`}
          onClick={() => onOpenProfile?.(person.uid)}
          style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', flexShrink: 0 }}>
          {person.photoURL ? (
            <img className="fb-person-avatar" src={person.photoURL} alt="" />
          ) : (
            <div className="fb-person-avatar fb-person-avatar-placeholder">
              {(person.fullName || 'F').charAt(0).toUpperCase()}
            </div>
          )}
        </button>
        <div className="fb-person-info">
          <button type="button" className="fb-member-profile-link"
            onClick={() => onOpenProfile?.(person.uid)}
            style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>
            {person.fullName || 'FACEBOOM User'}
          </button>
          {person.username && <span>@{person.username}</span>}
          {friend && <PresenceIndicator uid={person.uid} />}
          {person.country && <small>{person.country}</small>}
          {person.bio && <p>{person.bio}</p>}
        </div>
        <div className="fb-person-share" style={{ width: '100%', paddingLeft: 67 }}>
          <ShareActions
            title={`${person.fullName || 'FACEBOOM Member'} on FACEBOOM`}
            text={`Connect with ${person.fullName || 'this member'} on FACEBOOM.`}
            url={`${window.location.origin}${window.location.pathname}?profile=${person.uid}`}
          />
        </div>
        <div className="fb-person-actions">
          <SafetyActions
            user={user}
            targetUid={person.uid}
            targetName={person.fullName}
            contentType="account"
            contentId={person.uid}
          />
          {friend ? (
            <button className="fb-button fb-button-muted" disabled>Friends</button>
          ) : incomingItem ? (
            <>
              <button className="fb-button" onClick={() => acceptRequest(incomingItem)} disabled={!blockListsLoaded || blockListsFailed || busyId === incomingItem.id}>
                {busyId === incomingItem.id ? 'Working...' : 'Accept'}
              </button>
              <button className="fb-button fb-button-muted" onClick={() => removeRequest(incomingItem)} disabled={busyId === incomingItem.id}>Decline</button>
            </>
          ) : outgoingItem ? (
            <button className="fb-button fb-button-muted" onClick={() => removeRequest(outgoingItem)} disabled={busyId === outgoingItem.id}>
              {busyId === outgoingItem.id ? 'Working...' : 'Cancel Request'}
            </button>
          ) : mode === 'discover' ? (
            <button className="fb-button" onClick={() => sendRequest(person)} disabled={!blockListsLoaded || blockListsFailed || busyId === person.uid}>
              {busyId === person.uid ? 'Sending...' : 'Add Friend'}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section className="fb-friends-panel">
      <div className="fb-friends-heading">
        <div>
          <h2>Friends</h2>
          <p>Find people and connect on FACEBOOM.</p>
        </div>
        <button className="fb-button fb-button-muted" onClick={onBack}>Back to Home</button>
      </div>

      <div className="fb-friends-tabs">
        <button className={activeTab === 'discover' ? 'active' : ''} onClick={() => setActiveTab('discover')}>
          Find Friends
        </button>
        <button className={activeTab === 'requests' ? 'active' : ''} onClick={() => setActiveTab('requests')}>
          Requests {incoming.length > 0 && <span className="fb-count">{incoming.length}</span>}
        </button>
        <button className={activeTab === 'friends' ? 'active' : ''} onClick={() => setActiveTab('friends')}>
          My Friends ({visibleFriends.length})
        </button>
        <button className={activeTab === 'blocked' ? 'active' : ''} onClick={() => setActiveTab('blocked')}>
          Blocked ({blockedUserIds.length})
        </button>
        <button className={activeTab === 'invite' ? 'active' : ''} onClick={() => setActiveTab('invite')}>
          Invite Friends
        </button>
      </div>

      {message && <p className="fb-status-message">{message}</p>}
      {error && <p className="fb-error-message">{error}</p>}

      {activeTab === 'invite' && (
        <div className="fb-people-list">
          <h3>Invite people to FACEBOOM</h3>
          <p className="fb-empty-state">
            Share your personal invitation link with friends on Facebook, WhatsApp, Telegram,
            or any other app. When someone opens the link, FACEBOOM will show them the
            invitation and take them to account registration.
          </p>
          <ShareActions
            title="Join me on FACEBOOM"
            text={`Join me on FACEBOOM and connect with friends. Sign up using my invitation link.`}
            url={`${window.location.origin}${window.location.pathname}?invite=${user.uid}`}
          />
        </div>
      )}

      {activeTab === 'discover' && (
        <>
          <input
            className="fb-search-input"
            type="search"
            placeholder="Search by name, username or country..."
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
          <button className="fb-refresh-button" onClick={loadPeople} disabled={loadingPeople || blockListsFailed}>
            {loadingPeople ? 'Loading people...' : 'Refresh people'}
          </button>
          {loadingPeople ? <p className="fb-empty-state">Loading people...</p> : (
            <div className="fb-people-list">
              {filteredPeople.map((person) => personCard(person))}
              {filteredPeople.length === 0 && (
                <p className="fb-empty-state">
                  {blockListsFailed
                    ? 'Member discovery is paused because your block list could not be verified. Refresh the page to try again.'
                    : people.length === 0
                    ? 'No discoverable profiles yet. Other members will appear after they sign in to the updated app.'
                    : 'No people match your search.'}
                </p>
              )}
            </div>
          )}
        </>
      )}

      {activeTab === 'requests' && (
        <div className="fb-people-list">
          <h3>Received Requests ({incoming.length})</h3>
          <input className="fb-search-input" type="search" aria-label="Search friend requests" placeholder="Search requests..." value={searchText} onChange={(event) => setSearchText(event.target.value)} />
          {filteredIncoming.map((request) => personCard({
            uid: request.fromUid,
            fullName: request.fromName,
            username: request.fromUsername,
            photoURL: request.fromPhotoURL,
            country: request.fromCountry
          }, 'request'))}
          {filteredIncoming.length === 0 && <p className="fb-empty-state">{incoming.length === 0 ? 'You have no new friend requests.' : 'No received requests match your search.'}</p>}
          <h3 className="fb-subheading">Sent Requests ({outgoing.length})</h3>
          {filteredOutgoing.map((request) => personCard({
            uid: request.toUid,
            fullName: request.toName,
            username: request.toUsername
          }, 'sent'))}
          {filteredOutgoing.length === 0 && <p className="fb-empty-state">{outgoing.length === 0 ? 'You have no pending sent requests.' : 'No sent requests match your search.'}</p>}
        </div>
      )}

      {activeTab === 'blocked' && (
        <div className="fb-people-list">
          <h3>Blocked Members</h3>
          {blockedPeople.map((person) => personCard(person, 'blocked'))}
          {blockedPeople.length === 0 && (
            <p className="fb-empty-state">You have not blocked anyone.</p>
          )}
        </div>
      )}

      {activeTab === 'friends' && (
        <div className="fb-people-list">
          <input className="fb-search-input" type="search" aria-label="Search friends" placeholder="Search loaded friends..." value={searchText} onChange={(event) => setSearchText(event.target.value)} />
          {filteredFriends.map((friend) => (
            <div className="fb-person-card" key={friend.uid || friend.id}>
              {friend.photoURL ? (
                <img className="fb-person-avatar" src={friend.photoURL} alt="" />
              ) : (
                <div className="fb-person-avatar fb-person-avatar-placeholder">
                  {(friend.fullName || 'F').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="fb-person-info">
                <button type="button" className="fb-member-profile-link"
                  onClick={() => onOpenProfile?.(friend.uid || friend.id)}
                  style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>
                  {friend.fullName || 'FACEBOOM User'}
                </button>
                <PresenceIndicator uid={friend.uid || friend.id} />
                {friend.username && <span>@{friend.username}</span>}
                {friend.country && <small>{friend.country}</small>}
              </div>
              <div className="fb-person-actions">
                <SafetyActions
                  user={user}
                  targetUid={friend.uid || friend.id}
                  targetName={friend.fullName}
                  contentType="account"
                  contentId={friend.uid || friend.id}
                />
                <button className="fb-button fb-button-muted" onClick={() => removeFriend(friend)} disabled={busyId === (friend.uid || friend.id)}>
                  Remove
                </button>
              </div>
            </div>
          ))}
          {filteredFriends.length === 0 && <p className="fb-empty-state">{visibleFriends.length === 0 ? 'Your accepted friends will appear here.' : 'No loaded friends match your search. Load older friends to search further.'}</p>}
          {friendsLoaded && friendsHasMore && (
            <button className="fb-refresh-button" onClick={loadOlderFriends} disabled={loadingMoreFriends}>
              {loadingMoreFriends ? 'Loading older friends...' : 'Load older friends'}
            </button>
          )}
          {!friendsHasMore && visibleFriends.length > 0 && <p className="fb-empty-state">You have reached the end of your friends list.</p>}
        </div>
      )}
    </section>
  );
}
