import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { db } from './firebase';
import { filterBlockedActors } from './blockPrivacy';

export default function SharedProfileFriends({ user, profileUid, onOpenProfile }) {
  const [friends, setFriends] = useState([]);
  const [status, setStatus] = useState('loading');
  const [blockedUserIds, setBlockedUserIds] = useState(null);
  const [blockCheckFailed, setBlockCheckFailed] = useState(false);

  useEffect(() => {
    if (!user?.uid || !profileUid) {
      setFriends([]);
      setBlockedUserIds(null);
      setBlockCheckFailed(false);
      setStatus('private');
      return undefined;
    }

    setStatus('loading');
    setBlockedUserIds(null);
    setBlockCheckFailed(false);
    let blockedLoaded = false;
    let blockedByLoaded = false;
    let blocked = new Set();
    let blockedBy = new Set();
    const publishBlocks = () => {
      if (blockedLoaded && blockedByLoaded) {
        setBlockedUserIds(new Set([...blocked, ...blockedBy]));
      }
    };
    const stopBlocked = onSnapshot(collection(db, 'users', user.uid, 'blocked'), (snapshot) => {
      blocked = new Set(snapshot.docs.map((item) => item.id));
      blockedLoaded = true;
      publishBlocks();
    }, (error) => {
      console.info('Unable to verify blocked members:', error.code || error.message);
      setBlockCheckFailed(true);
    });
    const stopBlockedBy = onSnapshot(collection(db, 'users', user.uid, 'blockedBy'), (snapshot) => {
      blockedBy = new Set(snapshot.docs.map((item) => item.id));
      blockedByLoaded = true;
      publishBlocks();
    }, (error) => {
      console.info('Unable to verify members who blocked this account:', error.code || error.message);
      setBlockCheckFailed(true);
    });
    const friendsQuery = query(
      collection(db, 'users', profileUid, 'friends'),
      limit(50)
    );
    const stopFriends = onSnapshot(friendsQuery, (snapshot) => {
      setFriends(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setStatus('visible');
    }, (error) => {
      console.info('Friends list is not visible:', error.code || error.message);
      setFriends([]);
      setStatus(error.code === 'permission-denied' ? 'private' : 'unavailable');
    });
    return () => {
      stopBlocked();
      stopBlockedBy();
      stopFriends();
    };
  }, [user?.uid, profileUid]);

  const visibleFriends = blockedUserIds === null ? [] : filterBlockedActors(friends, blockedUserIds);

  return (
    <section className="fb-shared-friends" aria-label="Friends list">
      <h3>Friends</h3>
      {blockCheckFailed ? (
        <p>Friends could not be shown because block privacy could not be verified.</p>
      ) : status === 'private' ? (
        <p>This member's friends list is private.</p>
      ) : status === 'loading' || blockedUserIds === null ? (
        <p>Loading friends...</p>
      ) : status === 'unavailable' ? (
        <p>Friends could not be loaded right now.</p>
      ) : visibleFriends.length === 0 ? (
        <p>No friends to show yet.</p>
      ) : (
        <div className="fb-shared-friends-grid">
          {visibleFriends.map((friend) => (
            <div className="fb-shared-friend" key={friend.id}>
              <button type="button" aria-label={`Open ${friend.fullName || 'member'} profile`}
                onClick={() => onOpenProfile?.(friend.uid || friend.id)}
                style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer' }}>
                {friend.photoURL ? (
                  <img src={friend.photoURL} alt="" />
                ) : (
                  <span className="fb-shared-friend-avatar">
                    {(friend.fullName || 'F').charAt(0).toUpperCase()}
                  </span>
                )}
              </button>
              <span>
                <button type="button" onClick={() => onOpenProfile?.(friend.uid || friend.id)}
                  style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>
                  {friend.fullName || 'FACEBOOM Member'}
                </button>
                {friend.username && <small>@{friend.username}</small>}
              </span>
            </div>
          ))}
        </div>
      )}
      {status === 'visible' && visibleFriends.length >= 50 && (
        <small>Showing the first 50 friends.</small>
      )}
    </section>
  );
}
