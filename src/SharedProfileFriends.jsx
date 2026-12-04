import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { db } from './firebase';

export default function SharedProfileFriends({ user, profileUid }) {
  const [friends, setFriends] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    if (!user?.uid || !profileUid) {
      setFriends([]);
      setStatus('private');
      return undefined;
    }

    setStatus('loading');
    const friendsQuery = query(
      collection(db, 'users', profileUid, 'friends'),
      limit(50)
    );
    return onSnapshot(friendsQuery, (snapshot) => {
      setFriends(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setStatus('visible');
    }, (error) => {
      console.info('Friends list is not visible:', error.code || error.message);
      setFriends([]);
      setStatus(error.code === 'permission-denied' ? 'private' : 'unavailable');
    });
  }, [user?.uid, profileUid]);

  return (
    <section className="fb-shared-friends" aria-label="Friends list">
      <h3>Friends</h3>
      {status === 'loading' ? (
        <p>Loading friends...</p>
      ) : status === 'private' ? (
        <p>This member's friends list is private.</p>
      ) : status === 'unavailable' ? (
        <p>Friends could not be loaded right now.</p>
      ) : friends.length === 0 ? (
        <p>No friends to show yet.</p>
      ) : (
        <div className="fb-shared-friends-grid">
          {friends.map((friend) => (
            <div className="fb-shared-friend" key={friend.id}>
              {friend.photoURL ? (
                <img src={friend.photoURL} alt="" />
              ) : (
                <span className="fb-shared-friend-avatar">
                  {(friend.fullName || 'F').charAt(0).toUpperCase()}
                </span>
              )}
              <span>
                <strong>{friend.fullName || 'FACEBOOM Member'}</strong>
                {friend.username && <small>@{friend.username}</small>}
              </span>
            </div>
          ))}
        </div>
      )}
      {status === 'visible' && friends.length >= 50 && (
        <small>Showing the first 50 friends.</small>
      )}
    </section>
  );
}
