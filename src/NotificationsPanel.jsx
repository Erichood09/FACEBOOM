import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { db } from './firebase';
import { filterBlockedActors } from './blockPrivacy';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'friends', label: 'Friends' },
  { id: 'posts', label: 'Posts' },
  { id: 'messages', label: 'Messages' },
  { id: 'stories', label: 'Stories' }
];

function notificationGroup(type) {
  if (type === 'friend_request' || type === 'friend_accept') return 'friends';
  if (type === 'post_like' || type === 'post_comment' || type === 'post_view') return 'posts';
  if (type === 'message') return 'messages';
  if (type === 'story_reply' || type === 'story_reaction' || type === 'story_view') return 'stories';
  return 'other';
}

function formatNotificationTime(timestamp) {
  if (!timestamp) return 'Time unavailable';
  const date = typeof timestamp.toDate === 'function'
    ? timestamp.toDate()
    : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

export default function NotificationsPanel({ user, onBack, onOpenNotification }) {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [activeFilter, setActiveFilter] = useState('all');
  const [markingAll, setMarkingAll] = useState(false);
  const [blockedUserIds, setBlockedUserIds] = useState(null);
  const [blockCheckFailed, setBlockCheckFailed] = useState(false);

  useEffect(() => {
    if (!user?.uid) {
      setBlockedUserIds(null);
      setBlockCheckFailed(false);
      return undefined;
    }
    setBlockedUserIds(null);
    setBlockCheckFailed(false);
    let active = true;
    let failed = false;
    let blockedLoaded = false;
    let blockedByLoaded = false;
    let blocked = new Set();
    let blockedBy = new Set();
    const publish = () => {
      // Once either privacy listener fails, never let a later snapshot from
      // the other listener reopen notifications during this account session.
      if (active && !failed && blockedLoaded && blockedByLoaded) {
        setBlockedUserIds(new Set([...blocked, ...blockedBy]));
      }
    };
    const stopBlocked = onSnapshot(
      collection(db, 'users', user.uid, 'blocked'),
      (snapshot) => {
        if (!active || failed) return;
        blocked = new Set(snapshot.docs.map((item) => item.id));
        blockedLoaded = true;
        publish();
      },
      (err) => {
        if (!active) return;
        failed = true;
        console.error('Load blocked members for notifications:', err);
        setBlockedUserIds(null);
        setBlockCheckFailed(true);
        setError('Unable to verify blocked members. Notifications are hidden until this can be checked.');
      }
    );
    const stopBlockedBy = onSnapshot(
      collection(db, 'users', user.uid, 'blockedBy'),
      (snapshot) => {
        if (!active || failed) return;
        blockedBy = new Set(snapshot.docs.map((item) => item.id));
        blockedByLoaded = true;
        publish();
      },
      (err) => {
        if (!active) return;
        failed = true;
        console.error('Load members who blocked this account:', err);
        setBlockedUserIds(null);
        setBlockCheckFailed(true);
        setError('Unable to verify blocked members. Notifications are hidden until this can be checked.');
      }
    );
    return () => {
      active = false;
      stopBlocked();
      stopBlockedBy();
    };
  }, [user?.uid]);

  useEffect(() => {
    // Clear the previous account's notification state before subscribing to a
    // new account. Block-list listeners may finish before this listener, so
    // retaining old notifications could briefly expose them under the new user.
    setNotifications([]);
    setLoading(Boolean(user?.uid));
    setError('');
    setBusyId('');
    setMarkingAll(false);
    setActiveFilter('all');
    if (!user?.uid) return undefined;

    const notificationsQuery = query(
      collection(db, 'users', user.uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    return onSnapshot(notificationsQuery, (snapshot) => {
      setNotifications(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setLoading(false);
      setError('');
    }, (err) => {
      console.error('Load notifications:', err);
      setNotifications([]);
      setError('Unable to load notifications. Please refresh the page.');
      setLoading(false);
    });
  }, [user?.uid]);

  async function markRead(notification) {
    if (!notification || notification.readAt) return true;
    if (busyId) return false;
    setBusyId(notification.id);
    try {
      await updateDoc(doc(db, 'users', user.uid, 'notifications', notification.id), {
        readAt: serverTimestamp()
      });
      return true;
    } catch (err) {
      console.error('Mark notification read:', err);
      setError('Unable to update this notification. Please try again before opening it.');
      return false;
    } finally {
      setBusyId('');
    }
  }

  const safeNotifications = blockedUserIds === null
    ? []
    : filterBlockedActors(notifications, blockedUserIds);
  const unreadCount = safeNotifications.filter((item) => !item.readAt).length;
  const visibleNotifications = safeNotifications.filter((item) => {
    if (activeFilter === 'unread') return !item.readAt;
    if (activeFilter === 'all') return true;
    return notificationGroup(item.type) === activeFilter;
  });

  async function markAllRead() {
    const unread = safeNotifications.filter((item) => !item.readAt);
    if (unread.length === 0 || markingAll) return;
    setMarkingAll(true);
    setError('');
    try {
      const batch = writeBatch(db);
      unread.forEach((item) => {
        batch.update(doc(db, 'users', user.uid, 'notifications', item.id), {
          readAt: serverTimestamp()
        });
      });
      await batch.commit();
    } catch (err) {
      console.error('Mark all notifications read:', err);
      setError('Unable to mark the latest 50 notifications as read. Please try again.');
    } finally {
      setMarkingAll(false);
    }
  }

  const notificationText = (item) => ({
    friend_request: 'sent you a friend request.',
    friend_accept: 'accepted your friend request.',
    post_like: 'liked your post.',
    post_comment: 'commented on your post.',
    post_view: 'viewed your post or picture.',
    message: 'sent you a message.',
    story_reply: 'replied to your Story.',
    story_view: 'viewed your Story.',
    story_reaction: 'reacted to your Story.'
  }[item.type] || 'sent you a notification.');

  const emptyMessage = activeFilter === 'unread'
    ? 'You are all caught up.'
    : activeFilter === 'all'
      ? 'You have no notifications yet. Friend requests will appear here.'
      : `No ${activeFilter} notifications yet.`;

  return (
    <section className="fb-notifications-panel" style={{ background: '#fff', border: '1px solid #ddd', borderRadius: 10, padding: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ color: '#1877f2', margin: '4px 0' }}>Notifications</h2>
          <p style={{ color: '#666', margin: '4px 0 12px' }}>{unreadCount} unread · Latest 50</p>
        </div>
        <div className="fb-notification-heading-actions">
          <button type="button" onClick={markAllRead} disabled={unreadCount === 0 || markingAll}>
            {markingAll ? 'Updating...' : 'Mark latest 50 as read'}
          </button>
          <button type="button" onClick={onBack} style={{ padding: '9px 13px', border: '1px solid #d0d7de', borderRadius: 8, cursor: 'pointer' }}>Back</button>
        </div>
      </div>
      <div className="fb-notification-filters" role="group" aria-label="Notification filter">
        {FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            className={activeFilter === filter.id ? 'active' : ''}
            aria-pressed={activeFilter === filter.id}
            onClick={() => setActiveFilter(filter.id)}
          >
            {filter.label}{filter.id === 'unread' && unreadCount > 0 ? ` (${unreadCount})` : ''}
          </button>
        ))}
      </div>
      {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}
      {blockCheckFailed ? <p role="status">Privacy checks are unavailable. Notifications are hidden.</p> : blockedUserIds === null ? <p role="status">Checking privacy settings...</p> : loading ? <p>Loading notifications...</p> : visibleNotifications.length === 0 ? (
        <p className="fb-notification-empty">{emptyMessage}</p>
      ) : (
        <div className="fb-notification-list">
          {visibleNotifications.map((item) => (
            <article className="fb-notification-item" key={item.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, background: item.readAt ? '#fff' : '#eef5ff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <strong>{item.actorName || 'A FACEBOOM member'}</strong>
                {!item.readAt && <span aria-label="Unread notification" title="Unread" style={{ width: 9, height: 9, flex: '0 0 9px', marginTop: 5, borderRadius: '50%', background: '#1877f2' }} />}
              </div>
              <p style={{ margin: '6px 0' }}>{notificationText(item)}</p>
              <time dateTime={item.createdAt?.toDate ? item.createdAt.toDate().toISOString() : undefined} style={{ display: 'block', color: '#65676b', fontSize: 12, marginBottom: 8 }}>
                {formatNotificationTime(item.createdAt)}
              </time>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={async () => {
                    const markedRead = item.readAt || await markRead(item);
                    if (markedRead) onOpenNotification?.(item);
                  }}
                  disabled={busyId === item.id}
                  style={{ border: 0, background: 'transparent', color: '#1877f2', padding: 0, cursor: 'pointer', fontWeight: 600 }}
                >
                  {busyId === item.id ? 'Updating...' : 'View'}
                </button>
                {!item.readAt && (
                  <button type="button" onClick={() => markRead(item)} disabled={busyId === item.id} style={{ border: 0, background: 'transparent', color: '#1877f2', padding: 0, cursor: 'pointer' }}>
                    Mark as read
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
