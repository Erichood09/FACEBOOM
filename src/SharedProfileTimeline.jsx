import { useEffect, useRef, useState } from 'react';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where
} from 'firebase/firestore';
import { db } from './firebase';
import { filterBlockedActors } from './blockPrivacy';
import ShareActions from './ShareActions';

function postTime(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '';
}

export default function SharedProfileTimeline({ user, profile, timelineProfile, profileUid, blockedUserIds = [], blockListsReady = false, onPostViewed, onShareToFaceboom, onOpenProfile }) {
  const [posts, setPosts] = useState([]);
  const [status, setStatus] = useState('loading');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [likesByPost, setLikesByPost] = useState({});
  const [commentsByPost, setCommentsByPost] = useState({});
  const [expandedComments, setExpandedComments] = useState({});
  const [commentInputs, setCommentInputs] = useState({});
  const [commentErrors, setCommentErrors] = useState({});
  const [busyPostIds, setBusyPostIds] = useState({});
  const [shareStatus, setShareStatus] = useState('');
  const [reactionMenuPostId, setReactionMenuPostId] = useState('');
  const postViewObserversRef = useRef(new Map());
  const viewedPostIdsRef = useRef(new Set());
  const onPostViewedRef = useRef(onPostViewed);

  useEffect(() => {
    onPostViewedRef.current = onPostViewed;
  }, [onPostViewed]);

  function observePost(node, post) {
    if (!post?.id) return;
    const existingObserver = postViewObserversRef.current.get(post.id);
    if (!node) {
      existingObserver?.disconnect();
      postViewObserversRef.current.delete(post.id);
      return;
    }
    if (viewedPostIdsRef.current.has(post.id) || existingObserver) return;
    if (typeof IntersectionObserver === 'undefined') {
      viewedPostIdsRef.current.add(post.id);
      onPostViewedRef.current?.(post);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) return;
      viewedPostIdsRef.current.add(post.id);
      observer.disconnect();
      postViewObserversRef.current.delete(post.id);
      onPostViewedRef.current?.(post);
    }, { threshold: [0.5] });
    postViewObserversRef.current.set(post.id, observer);
    observer.observe(node);
  }

  useEffect(() => () => {
    postViewObserversRef.current.forEach((observer) => observer.disconnect());
    postViewObserversRef.current.clear();
  }, []);

  useEffect(() => {
    let active = true;
    async function loadTimeline() {
      if (!user?.uid || !profileUid) {
        setPosts([]);
        setStatus('unavailable');
        return;
      }

      setStatus('loading');
      setPosts([]);
      setLikesByPost({});
      setCommentsByPost({});
      setExpandedComments({});
      setCommentInputs({});
      setCommentErrors({});
      try {
        if (user.uid !== profileUid) {
          const [viewerBlocked, profileBlocked] = await Promise.all([
            getDoc(doc(db, 'users', user.uid, 'blocked', profileUid)),
            getDoc(doc(db, 'users', user.uid, 'blockedBy', profileUid))
          ]);
          if (viewerBlocked.exists() || profileBlocked.exists()) {
            if (active) setStatus('unavailable');
            return;
          }
        }

        const postsRef = collection(db, 'posts');
        const requests = user.uid === profileUid
          ? [getDocs(query(
            postsRef,
            where('authorId', '==', profileUid),
            limit(100)
          ))]
          : [getDocs(query(
            postsRef,
            where('authorId', '==', profileUid),
            where('audience', '==', 'Public'),
            orderBy('createdAt', 'desc'),
            limit(20)
          ))];

        if (user.uid !== profileUid) {
          const [viewerFriend, profileFriend] = await Promise.all([
            getDoc(doc(db, 'users', user.uid, 'friends', profileUid)),
            getDoc(doc(db, 'users', profileUid, 'friends', user.uid))
          ]);
          if (viewerFriend.exists() && profileFriend.exists()) {
            requests.push(getDocs(query(
              postsRef,
              where('authorId', '==', profileUid),
              where('audience', 'in', ['Friends', 'Friends of friends']),
              orderBy('createdAt', 'desc'),
              limit(20)
            )));
          }
        }

        // Do not let one restricted-audience query hide Public posts that
        // were fetched successfully. Each query is independently authorized
        // by Firestore rules, so retain every successful result.
        const settledSnapshots = await Promise.allSettled(requests);
        const snapshots = settledSnapshots
          .filter(result => result.status === 'fulfilled')
          .map(result => result.value);
        if (snapshots.length === 0) {
          const failed = settledSnapshots.find(result => result.status === 'rejected');
          throw failed?.reason || new Error('No profile posts could be loaded.');
        }
        settledSnapshots.forEach((result) => {
          if (result.status === 'rejected') {
            console.warn('A profile audience query could not be loaded:', result.reason);
          }
        });
        const unique = new Map();
        snapshots.forEach(snapshot => snapshot.docs.forEach(item => {
          unique.set(item.id, { id: item.id, ...item.data() });
        }));
        const results = [...unique.values()].sort((a, b) => {
          const time = value => value?.toMillis ? value.toMillis() : new Date(value || 0).getTime();
          return time(b.createdAt) - time(a.createdAt);
        }).slice(0, 30);
        if (active) {
          setPosts(results);
          setStatus('ready');
        }
      } catch (error) {
        console.warn('Shared profile timeline could not be loaded:', error);
        if (active) {
          setPosts([]);
          setStatus(error.code === 'permission-denied' ? 'private' : 'error');
        }
      }
    }

    loadTimeline();
    return () => { active = false; };
  }, [user?.uid, profileUid, refreshVersion]);


  useEffect(() => {
    if (!user?.uid || !blockListsReady || posts.length === 0) {
      setLikesByPost({});
      return undefined;
    }
    let active = true;
    const stops = posts.map((post) => onSnapshot(collection(db, 'posts', post.id, 'likes'), (snapshot) => {
      if (!active) return;
      const likes = filterBlockedActors(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })), new Set(blockedUserIds));
      const mine = likes.find((item) => item.id === user.uid);
      setLikesByPost((previous) => ({
        ...previous,
        [post.id]: {
          count: likes.length,
          likedByMe: Boolean(mine),
          myReaction: mine?.reaction || '👍',
          reactionCounts: likes.reduce((counts, item) => {
            const reaction = item.reaction || '👍';
            counts[reaction] = (counts[reaction] || 0) + 1;
            return counts;
          }, {})
        }
      }));
    }, (error) => {
      if (active) console.warn('Profile post likes unavailable:', error);
    }));
    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }, [posts, user?.uid, blockedUserIds, blockListsReady]);

  useEffect(() => {
    if (!blockListsReady) { setCommentsByPost({}); return undefined; }
    const expanded = posts.filter((post) => expandedComments[post.id]);
    let active = true;
    const stops = expanded.map((post) => onSnapshot(
      query(collection(db, 'posts', post.id, 'comments'), orderBy('createdAt', 'desc'), limit(30)),
      (snapshot) => {
        if (!active) return;
        setCommentsByPost((previous) => ({
          ...previous,
          [post.id]: filterBlockedActors(snapshot.docs.map((item) => ({ id: item.id, ...item.data(), actorUid: item.data().authorId })), new Set(blockedUserIds)).reverse()
        }));
        setCommentErrors((previous) => ({ ...previous, [post.id]: '' }));
      },
      () => {
        if (active) setCommentErrors((previous) => ({ ...previous, [post.id]: 'Comments could not be loaded. Please try again.' }));
      }
    ));
    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }, [posts, expandedComments, blockedUserIds, blockListsReady]);

  async function reactToPost(post, reaction = '👍') {
    const allowedReactions = ['👍', '❤️', '🥰', '😂', '😮', '😢', '😡'];
    if (!user?.uid || !blockListsReady || busyPostIds[post.id] || !allowedReactions.includes(reaction)) return;
    setBusyPostIds((previous) => ({ ...previous, [post.id]: true }));
    try {
      const likeRef = doc(db, 'posts', post.id, 'likes', user.uid);
      const current = await getDoc(likeRef);
      if (current.exists()) {
        const currentReaction = current.data().reaction || '👍';
        if (currentReaction === reaction) await deleteDoc(likeRef);
        else await updateDoc(likeRef, { reaction, userId: user.uid });
        setReactionMenuPostId('');
        return;
      }
      const parent = await getDoc(doc(db, 'posts', post.id));
      if (!parent.exists()) throw new Error('This post is no longer available.');
      const source = parent.data();
      const likeData = { userId: user.uid, reaction, createdAt: serverTimestamp() };
      // Save the reaction first; a notification failure must not undo it.
      await setDoc(likeRef, likeData);
      setReactionMenuPostId('');
      if (source.authorId && source.authorId !== user.uid) {
        try {
          await setDoc(doc(collection(db, 'users', source.authorId, 'notifications')), {
            type: 'post_like', actorUid: user.uid, recipientUid: source.authorId,
            actorName: profile?.fullName || user.displayName || 'FACEBOOM Member', actorUsername: profile?.username || '',
            postId: post.id, createdAt: serverTimestamp(), readAt: null
          });
        } catch (notificationError) {
          console.info('Profile reaction saved; its notification was not delivered.', notificationError);
        }
      }
    } catch (error) {
      console.warn('Profile post reaction failed:', error);
      setCommentErrors((previous) => ({ ...previous, [post.id]: 'Your reaction could not be saved. Please try again.' }));
    } finally {
      setBusyPostIds((previous) => ({ ...previous, [post.id]: false }));
    }
  }

  async function shareToTimeline(post) {
    if (!user?.uid || !post?.id) return;
    setShareStatus('');
    try {
      const sourceSnapshot = await getDoc(doc(db, 'posts', post.id));
      if (!sourceSnapshot.exists()) throw new Error('This post is no longer available.');
      const source = sourceSnapshot.data();
      if (source.audience !== 'Public') throw new Error('Only public posts can be shared to your timeline.');
      const privacySnapshot = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
      const audience = privacySnapshot.exists() ? (privacySnapshot.data().futurePosts || 'Public') : 'Public';
      await addDoc(collection(db, 'posts'), {
        authorId: user.uid,
        authorName: profile?.fullName || user.displayName || 'FACEBOOM Member',
        authorUsername: profile?.username || '',
        authorPhotoURL: profile?.photoURL || '',
        text: '',
        audience,
        createdAt: serverTimestamp(),
        sharedPost: { postId: post.id }
      });
      setShareStatus('Shared to your timeline.');
    } catch (error) {
      console.warn('Profile timeline share failed:', error);
      setShareStatus(error.message || 'This post could not be shared. Please try again.');
    }
  }

  async function addProfileComment(post) {
    const value = (commentInputs[post.id] || '').trim();
    if (!value) {
      setCommentErrors((previous) => ({ ...previous, [post.id]: 'Write a comment first.' }));
      return;
    }
    if (value.length > 2000 || !blockListsReady || busyPostIds[post.id]) return;
    setBusyPostIds((previous) => ({ ...previous, [post.id]: true }));
    setCommentErrors((previous) => ({ ...previous, [post.id]: '' }));
    try {
      const parent = await getDoc(doc(db, 'posts', post.id));
      if (!parent.exists()) throw new Error('This post is no longer available.');
      const source = parent.data();
      const commentRef = doc(collection(db, 'posts', post.id, 'comments'));
      const comment = {
        authorId: user.uid, authorName: profile?.fullName || user.displayName || user.email || 'FACEBOOM Member',
        authorUsername: profile?.username || '', text: value, createdAt: serverTimestamp()
      };
      // Persist the comment independently of optional notification delivery.
      await setDoc(commentRef, comment);
      const savedComment = { id: commentRef.id, ...comment, createdAt: new Date() };
      setCommentsByPost((previous) => {
        const current = previous[post.id] || [];
        if (current.some((item) => item.id === commentRef.id)) return previous;
        return { ...previous, [post.id]: [...current, savedComment] };
      });
      if (source.authorId && source.authorId !== user.uid) {
        try {
          await setDoc(doc(collection(db, 'users', source.authorId, 'notifications')), {
            type: 'post_comment', actorUid: user.uid, recipientUid: source.authorId,
            actorName: comment.authorName, actorUsername: profile?.username || '', postId: post.id,
            commentId: commentRef.id, createdAt: serverTimestamp(), readAt: null
          });
        } catch (notificationError) {
          console.info('Profile comment saved; its notification was not delivered.', notificationError);
        }
      }
      setCommentInputs((previous) => ({ ...previous, [post.id]: '' }));
    } catch (error) {
      console.warn('Profile post comment failed:', error);
      setCommentErrors((previous) => ({ ...previous, [post.id]: 'Your comment could not be published. Please try again.' }));
    } finally {
      setBusyPostIds((previous) => ({ ...previous, [post.id]: false }));
    }
  }

  return (
    <section className="fb-shared-profile-timeline" aria-label="Profile posts">
      <div className="fb-profile-posts-heading">
        <h3>Posts</h3>
        <button type="button" onClick={() => setRefreshVersion((value) => value + 1)}
          disabled={status === 'loading'} aria-label="Refresh profile posts">
          {status === 'loading' ? 'Refreshing…' : '↻ Refresh'}
        </button>
      </div>
      {status === 'loading' ? <p role="status">Loading posts...</p> :
        status === 'private' ? <p>Posts on this profile are not available to you.</p> :
        status === 'unavailable' ? <p>This profile's posts are unavailable.</p> :
        status === 'error' ? <div role="alert"><p>Posts could not be loaded right now.</p><button type="button" onClick={() => setRefreshVersion((value) => value + 1)}>Try again</button></div> :
        posts.length === 0 ? <p>No posts to show yet.</p> :
        posts.map(post => (
          <article className="fb-shared-timeline-post" key={post.id} ref={(node) => observePost(node, post)}>
            <header className="fb-shared-timeline-post-header">
              <button type="button" className="fb-member-profile-link fb-shared-timeline-profile-button" onClick={() => onOpenProfile?.(profileUid)} aria-label={`Open ${timelineProfile?.fullName || 'member'} profile`} style={{ display: 'flex', alignItems: 'center', gap: 10, border: 0, padding: 0, background: 'none', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
                {timelineProfile?.photoURL ? <img className="fb-shared-timeline-avatar" src={timelineProfile.photoURL} alt="" onError={(event) => { event.currentTarget.style.display = 'none'; }} /> : <span className="fb-shared-timeline-avatar fb-shared-timeline-avatar-fallback">{(timelineProfile?.fullName || post.authorName || 'F').charAt(0).toUpperCase()}</span>}
                <span><strong>{timelineProfile?.fullName || post.authorName || 'FACEBOOM Member'}</strong>
                  {timelineProfile?.username && <small style={{ display: 'block' }}>@{timelineProfile.username}</small>}
                  <small style={{ display: 'block' }}>{postTime(post.createdAt)}</small>
                </span>
              </button>
            </header>
            {post.text && <p>{post.text}</p>}
            {post.mediaUrl && (
              <div className="fb-shared-timeline-media">
                {post.mediaType === 'video' ?
                  <div className="fb-video-share-container">
                    <video src={post.mediaUrl} controls preload="metadata">Your browser does not support video playback.</video>
                    <div className="fb-video-share-overlay">
                      <ShareActions compact title={`FACEBOOM video by ${post.authorName || 'a member'}`}
                        text={post.text || 'Watch this video on FACEBOOM.'}
                        url={`${window.location.origin}${window.location.pathname}?post=${post.id}`} />
                    </div>
                  </div> :
                  <img src={post.mediaUrl} alt="Post attachment" loading="lazy" />}
              </div>
            )}
            <div className="fb-shared-post-actions fb-post-action-row" aria-label="Post actions">
              <div className="fb-reaction-control">
                <button type="button" className="fb-post-action" onClick={() => reactToPost(post, '👍')} disabled={!blockListsReady || busyPostIds[post.id]}
                  aria-pressed={Boolean(likesByPost[post.id]?.likedByMe)}>
                  {likesByPost[post.id]?.likedByMe ? (likesByPost[post.id]?.myReaction === '👍' ? '👍 Liked' : `${likesByPost[post.id]?.myReaction} Reacted`) : '👍 Like'} · {likesByPost[post.id]?.count || 0}
                </button>
                <button type="button" className="fb-post-action fb-post-more-reactions" onClick={() => setReactionMenuPostId((current) => current === post.id ? '' : post.id)}
                  disabled={!blockListsReady || busyPostIds[post.id]} aria-expanded={reactionMenuPostId === post.id} aria-label="More reactions">More</button>
                {reactionMenuPostId === post.id && (
                  <div className="fb-reaction-picker" role="group" aria-label="Choose your reaction">
                    {[
                      ['👍', 'Like'], ['❤️', 'Love'], ['🥰', 'Care'],
                      ['😂', 'Haha'], ['😮', 'Wow'], ['😢', 'Sad'], ['😡', 'Angry']
                    ].map(([emoji, label]) => (
                      <button key={emoji} type="button" title={label} aria-label={label}
                        aria-pressed={likesByPost[post.id]?.myReaction === emoji && likesByPost[post.id]?.likedByMe}
                        disabled={!blockListsReady || busyPostIds[post.id]} onClick={() => reactToPost(post, emoji)}>{emoji}</button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="fb-post-action fb-post-comment-action" onClick={() => setExpandedComments((previous) => ({ ...previous, [post.id]: !previous[post.id] }))}
                aria-expanded={Boolean(expandedComments[post.id])}>💬 Comments</button>
              <div className="fb-post-share-action">
                <ShareActions compact
                  title={`FACEBOOM post by ${post.authorName || 'a member'}`}
                  text={post.text || 'See this photo or video on FACEBOOM.'}
                  url={`${window.location.origin}${window.location.pathname}?post=${post.id}`}
                  onShareToFaceboom={() => onShareToFaceboom?.(post)}
                  onShareToTimeline={post.audience === 'Public' ? () => shareToTimeline(post) : undefined} />
              </div>
            </div>
            {shareStatus && <p className="fb-post-share-status" role="status" aria-live="polite">{shareStatus}</p>}
            {commentErrors[post.id] && <p role="alert">{commentErrors[post.id]}</p>}
            {expandedComments[post.id] && (
              <div className="fb-shared-post-comments">
                {(commentsByPost[post.id] || []).length === 0 ? <p>No comments yet. Be the first to comment.</p> :
                  (commentsByPost[post.id] || []).map((comment) => (
                    <div key={comment.id} style={{ padding: '8px 10px', margin: '8px 0', background: '#f0f2f5', borderRadius: 12 }}>
                      <button type="button" className="fb-member-profile-link" onClick={() => onOpenProfile?.(comment.authorId)} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>{comment.authorName || 'FACEBOOM Member'}</button>
                      <p>{comment.text}</p>
                    </div>
                  ))}
                <form onSubmit={(event) => { event.preventDefault(); addProfileComment(post); }}>
                  <label htmlFor={`profile-comment-${post.id}`} style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }}>Write a comment</label>
                  <input id={`profile-comment-${post.id}`} type="text" inputMode="text" enterKeyHint="send"
                    autoComplete="off" autoCapitalize="sentences" spellCheck
                    className="fb-comment-composer-input"
                    value={commentInputs[post.id] || ''} maxLength={2000}
                    placeholder="Write a comment..." disabled={!blockListsReady || busyPostIds[post.id]}
                    onTouchStart={(event) => event.currentTarget.focus({ preventScroll: true })}
                    onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })}
                    onClick={(event) => event.currentTarget.focus({ preventScroll: true })}
                    onChange={(event) => setCommentInputs((previous) => ({ ...previous, [post.id]: event.target.value }))} />
                  <button type="submit" disabled={!blockListsReady || busyPostIds[post.id] || !(commentInputs[post.id] || '').trim()}>
                    {busyPostIds[post.id] ? 'Posting…' : 'Comment'}
                  </button>
                </form>
                {(commentsByPost[post.id] || []).length >= 30 && <small>Showing the latest 30 comments.</small>}
              </div>
            )}
          </article>
        ))
      }
    </section>
  );
}
