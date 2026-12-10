import { useEffect, useRef, useState } from 'react';
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch
} from 'firebase/firestore';
import { db } from './firebase';

function postTime(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : '';
}

export default function SharedProfileTimeline({ user, profileUid, onPostViewed }) {
  const [posts, setPosts] = useState([]);
  const [status, setStatus] = useState('loading');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [likesByPost, setLikesByPost] = useState({});
  const [commentsByPost, setCommentsByPost] = useState({});
  const [expandedComments, setExpandedComments] = useState({});
  const [commentInputs, setCommentInputs] = useState({});
  const [commentErrors, setCommentErrors] = useState({});
  const [busyPostId, setBusyPostId] = useState('');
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
        const requests = [
          getDocs(query(
            postsRef,
            where('authorId', '==', profileUid),
            where('audience', '==', 'Public'),
            orderBy('createdAt', 'desc'),
            limit(20)
          ))
        ];

        if (user.uid === profileUid) {
          requests.push(getDocs(query(
            postsRef,
            where('authorId', '==', profileUid),
            where('audience', 'in', ['Friends', 'Friends of friends', 'Only me']),
            orderBy('createdAt', 'desc'),
            limit(20)
          )));
        } else {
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

        const snapshots = await Promise.all(requests);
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
            <header>
              <strong>{post.authorName || 'FACEBOOM Member'}</strong>
              <small>{postTime(post.createdAt)}</small>
            </header>
            {post.text && <p>{post.text}</p>}
            {post.mediaUrl && (
              <div className="fb-shared-timeline-media">
                {post.mediaType === 'video' ?
                  <video src={post.mediaUrl} controls preload="metadata">Your browser does not support video playback.</video> :
                  <img src={post.mediaUrl} alt="Post attachment" loading="lazy" />}
              </div>
            )}
          </article>
        ))
      }
    </section>
  );
}
