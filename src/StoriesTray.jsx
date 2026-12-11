import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getCountFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  runTransaction,
  setDoc,
  startAfter,
  Timestamp,
  where
} from 'firebase/firestore';
import { db } from './firebase';
import { uploadToCloudinary } from './cloudinary';
import SafetyActions from './SafetyActions';
import { summarizeStoryReactions } from './storyReactions';
import { summarizeStoryViews } from './storyViews';

const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const STORY_REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '👍'];
const STORY_VIEWER_PREVIEW_LIMIT = 50;

async function loadStoryReactionSummary(storyId, viewerUid, blockedIds = []) {
  const reactionsRef = collection(db, 'stories', storyId, 'reactions');
  const hiddenIds = [...new Set(blockedIds.filter((id) => id && id !== viewerUid))];
  const [viewerReaction, ...results] = await Promise.all([
    getDoc(doc(reactionsRef, viewerUid)),
    ...STORY_REACTION_EMOJIS.map((emoji) => getCountFromServer(
      query(reactionsRef, where('emoji', '==', emoji))
    )),
    ...hiddenIds.map((id) => getDoc(doc(reactionsRef, id)))
  ]);
  const aggregateCounts = results.slice(0, STORY_REACTION_EMOJIS.length);
  const hiddenReactions = results.slice(STORY_REACTION_EMOJIS.length);
  const counts = summarizeStoryReactions(
    aggregateCounts.map((item, index) => ({
      emoji: STORY_REACTION_EMOJIS[index],
      count: item.data().count
    })),
    hiddenReactions.filter((item) => item.exists()).map((item) => item.data()),
    STORY_REACTION_EMOJIS
  );
  return {
    viewerReaction: viewerReaction.exists()
      ? [{ id: viewerReaction.id, ...viewerReaction.data() }]
      : [],
    counts
  };
}

export default function StoriesTray({ user, profile, blockedUserIds = [], openStoryId = '', onStoryOpened }) {
  const [stories, setStories] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const storyFileInput = useRef(null);
  const processedOpenStoryRequestRef = useRef('');
  const selectedStoryIdRef = useRef('');
  const pendingPublishedStoriesRef = useRef(new Map());
  const [previewUrl, setPreviewUrl] = useState('');
  const [storyReactions, setStoryReactions] = useState([]);
  const [storyViews, setStoryViews] = useState([]);
  const [storyViewCount, setStoryViewCount] = useState(0);
  const [storyViewCursor, setStoryViewCursor] = useState(null);
  const [hasMoreStoryViews, setHasMoreStoryViews] = useState(false);
  const [loadingMoreStoryViews, setLoadingMoreStoryViews] = useState(false);
  const [reactionCounts, setReactionCounts] = useState({});
  const [savingReaction, setSavingReaction] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return undefined;
    }
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  useEffect(() => {
    let active = true;
    // Never leave the previous account's Story tray visible while the next
    // account's friend list and permitted Story listeners are being loaded.
    setStories([]);
    setSelectedIndex(-1);
    setError('');
    const unsubscribers = [];
    const snapshots = new Map();
    let hydrationVersion = 0;

    async function publishVisibleStories() {
      if (!active) return;
      const version = ++hydrationVersion;
      const now = Date.now();
      const unique = new Map();
      snapshots.forEach((snapshot) => {
        snapshot.docs.forEach((item) => {
          const data = item.data();
          const story = {
            id: item.id,
            ...data,
            mediaUrl: data.mediaUrl || data.imageUrl || data.photoURL || data.url || '',
            mediaType: data.mediaType || data.type || 'image'
          };
          if (story.mediaUrl && story.expiresAt?.toMillis?.() > now) {
            unique.set(story.id, story);
            pendingPublishedStoriesRef.current.delete(story.id);
          }
        });
      });
      // Keep a just-published Story visible immediately while the live
      // Firestore query catches up with its committed document.
      pendingPublishedStoriesRef.current.forEach((story, storyId) => {
        if (story.expiresAt?.toMillis?.() > now) unique.set(storyId, story);
        else pendingPublishedStoriesRef.current.delete(storyId);
      });
      const orderedStories = [...unique.values()].sort((a, b) =>
        (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
      );
      const authorIds = [...new Set(orderedStories.map((story) => story.authorId).filter(Boolean))];
      const authorProfiles = await Promise.all(authorIds.map(async (authorId) => {
        try {
          const authorSnapshot = await getDoc(doc(db, 'publicProfiles', authorId));
          return [authorId, authorSnapshot.exists() ? authorSnapshot.data() : null];
        } catch (profileError) {
          console.info('Could not refresh a Story author profile:', profileError.code || profileError.message);
          return [authorId, null];
        }
      }));
      if (!active || version !== hydrationVersion) return;
      const profilesById = new Map(authorProfiles);
      setStories(orderedStories.map((story) => {
        const authorProfile = profilesById.get(story.authorId);
        return authorProfile ? {
          ...story,
          authorName: authorProfile.fullName || story.authorName || 'FACEBOOM User',
          authorUsername: authorProfile.username || story.authorUsername || '',
          authorPhotoURL: authorProfile.photoURL || ''
        } : story;
      }));
    }

    async function subscribeToAllowedStories() {
      try {
        const friendsSnapshot = await getDocs(collection(db, 'users', user.uid, 'friends'));
        if (!active) return;
        const friendIds = friendsSnapshot.docs
          .map((item) => item.id)
          .filter((friendUid) => !blockedUserIds.includes(friendUid));
        const stories = collection(db, 'stories');
        // Firestore security rules are not filters: an "in" query over many
        // authors cannot prove that every returned author is a confirmed friend.
        // Scope each listener to one friend so the authorId equality lets the
        // rules verify the mutual-friend relationship for every result.
        const friendStoryQueries = friendIds.map((friendUid) => query(
          stories,
          where('authorId', '==', friendUid),
          where('audience', 'in', ['Friends', 'Friends of friends']),
          where('expiresAt', '>', Timestamp.now()),
          orderBy('expiresAt', 'desc'),
          limit(40)
        ));
        const storyQueries = [
          query(stories, where('audience', '==', 'Public'), where('expiresAt', '>', Timestamp.now()), orderBy('expiresAt', 'desc'), limit(40)),
          query(stories, where('authorId', '==', user.uid), where('expiresAt', '>', Timestamp.now()), orderBy('expiresAt', 'desc'), limit(40)),
          ...friendStoryQueries
        ];

        storyQueries.forEach((storiesQuery, index) => {
          const unsubscribe = onSnapshot(storiesQuery, (snapshot) => {
            snapshots.set(index, snapshot);
            publishVisibleStories();
          }, (loadError) => {
            console.error('Load permitted stories:', loadError);
            if (active) setError(`Some stories could not be loaded (${loadError.code || 'connection error'}). Please refresh the page.`);
          });
          unsubscribers.push(unsubscribe);
        });
      } catch (loadError) {
        console.error('Load story audience:', loadError);
        if (active) setError(`Stories could not be loaded (${loadError.code || 'connection error'}). Please refresh the page.`);
      }
    }

    if (user?.uid) subscribeToAllowedStories();
    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [user?.uid, blockedUserIds]);

  const visibleStories = useMemo(
    () => stories.filter((story) => !blockedUserIds.includes(story.authorId)),
    [stories, blockedUserIds]
  );

  // Open a Story requested by a notification. Firestore rules enforce visibility.
  useEffect(() => {
    if (!openStoryId || !user?.uid) {
      processedOpenStoryRequestRef.current = '';
      return undefined;
    }
    const requestKey = `${user.uid}:${openStoryId}:${blockedUserIds.join('|')}`;
    if (processedOpenStoryRequestRef.current === requestKey) return undefined;
    processedOpenStoryRequestRef.current = requestKey;
    let active = true;
    async function openRequestedStory() {
      try {
        const storySnapshot = await getDoc(doc(db, 'stories', openStoryId));
        if (!storySnapshot.exists()) throw new Error('Story unavailable');
        const story = { id: storySnapshot.id, ...storySnapshot.data() };
        if (story.expiresAt?.toMillis?.() <= Date.now() || blockedUserIds.includes(story.authorId)) {
          throw new Error('Story unavailable');
        }
        if (!active) return;
        const next = [...stories.filter((item) => item.id !== story.id), story]
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setStories(next);
        setSelectedIndex(next.findIndex((item) => item.id === story.id));
      } catch (openError) {
        if (active) setNotice('This Story is unavailable, expired, or no longer visible to you.');
      } finally {
        if (active) onStoryOpened?.();
      }
    }
    openRequestedStory();
    return () => { active = false; };
  }, [openStoryId, user?.uid, blockedUserIds, onStoryOpened]);

  async function publishStory(event) {
    event.preventDefault();
    if (!file || publishing) return;
    setPublishing(true);
    setError('');
    setNotice('');
    try {
      const privacySnapshot = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
      const audience = privacySnapshot.exists()
        ? (privacySnapshot.data().storyAudience || 'Friends')
        : 'Friends';
      const uploaded = await uploadToCloudinary(file);
      const mediaUrl = uploaded?.url || '';
      const mediaType = uploaded?.type === 'video' ? 'video' : 'image';
      if (!mediaUrl.startsWith('https://')) {
        throw new Error('The upload did not return a secure photo or video link. Please try again.');
      }
      const createdAt = Timestamp.now();
      const expiresAt = Timestamp.fromDate(new Date(Date.now() + STORY_LIFETIME_MS));
      const storyData = {
        authorId: user.uid,
        authorName: (profile.fullName || user.displayName || 'FACEBOOM User').slice(0, 120),
        authorUsername: (profile.username || '').slice(0, 30),
        authorPhotoURL: (profile.photoURL || '').slice(0, 2048),
        mediaUrl,
        mediaType,
        caption: caption.trim().slice(0, 240),
        audience,
        createdAt,
        expiresAt
      };
      const storyRef = await addDoc(collection(db, 'stories'), {
        ...storyData,
        createdAt: serverTimestamp()
      });
      const publishedStory = { id: storyRef.id, ...storyData };
      pendingPublishedStoriesRef.current.set(storyRef.id, publishedStory);
      setStories((current) => [
        publishedStory,
        ...current.filter((story) => story.id !== storyRef.id)
      ].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
      setFile(null);
      if (storyFileInput.current) storyFileInput.current.value = '';
      setCaption('');
      setNotice('Your story is live for 24 hours.');
    } catch (publishError) {
      console.error('Publish story:', publishError);
      setError(publishError.message || 'Your story could not be published.');
    } finally {
      setPublishing(false);
    }
  }

  async function deleteOwnStory(story) {
    if (!story || story.authorId !== user.uid) return;
    try {
      await deleteDoc(doc(db, 'stories', story.id));
      setSelectedIndex(-1);
      setNotice('Your story was deleted.');
    } catch (deleteError) {
      console.error('Delete story:', deleteError);
      setError('Unable to delete this story.');
    }
  }

  function moveViewer(direction) {
    setSelectedIndex((current) => {
      const next = current + direction;
      if (next < 0 || next >= visibleStories.length) return current;
      return next;
    });
  }

  useEffect(() => {
    if (selectedIndex < 0) return undefined;
    function handleViewerKeys(event) {
      if (event.key === 'Escape') {
        setSelectedIndex(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        moveViewer(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        moveViewer(-1);
      }
    }
    window.addEventListener('keydown', handleViewerKeys);
    return () => window.removeEventListener('keydown', handleViewerKeys);
  }, [selectedIndex, visibleStories.length]);

  const selectedStory = visibleStories[selectedIndex];

  useEffect(() => {
    selectedStoryIdRef.current = selectedStory?.id || '';
  }, [selectedStory?.id]);

  // A live Firestore listener does not emit an event merely because a Story's
  // expiresAt timestamp has passed. Schedule the next local expiry so an
  // already-open tray/viewer cannot keep showing a Story indefinitely.
  useEffect(() => {
    const now = Date.now();
    const nextExpiry = stories
      .map((story) => story.expiresAt?.toMillis?.())
      .filter((expiry) => Number.isFinite(expiry) && expiry > now)
      .sort((left, right) => left - right)[0];

    if (!nextExpiry) {
      setStories((current) => {
        const active = current.filter((story) => story.expiresAt?.toMillis?.() > Date.now());
        return active.length === current.length ? current : active;
      });
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      const currentTime = Date.now();
      const expiredBeforeSelection = visibleStories
        .slice(0, selectedIndex)
        .filter((story) => story.expiresAt?.toMillis?.() <= currentTime).length;
      const selectedStoryExpired = selectedStory?.expiresAt?.toMillis?.() <= currentTime;
      setStories((current) => {
        const active = current.filter((story) => story.expiresAt?.toMillis?.() > currentTime);
        return active.length === current.length ? current : active;
      });
      if (selectedStoryExpired) {
        setSelectedIndex(-1);
      } else if (expiredBeforeSelection > 0) {
        setSelectedIndex((current) => Math.max(-1, current - expiredBeforeSelection));
      }
    }, Math.max(0, nextExpiry - now + 25));

    return () => window.clearTimeout(timeout);
  }, [stories, visibleStories, selectedIndex, selectedStory?.id, selectedStory?.expiresAt]);

  useEffect(() => {
    let active = true;
    setStoryReactions([]);
    setReactionCounts({});
    if (!selectedStory?.id || !user?.uid || selectedStory.authorId === user.uid) {
      return () => { active = false; };
    }
    loadStoryReactionSummary(selectedStory.id, user.uid, blockedUserIds)
      .then((summary) => {
        if (!active) return;
        setStoryReactions(summary.viewerReaction);
        setReactionCounts(summary.counts);
      })
      .catch((loadError) => {
        console.error('Load story reactions:', loadError);
        if (active) setError('Story reactions could not be loaded.');
      });
    return () => { active = false; };
  }, [selectedStory?.id, user?.uid, blockedUserIds]);

  useEffect(() => {
    let active = true;
    let hasInitializedViewPage = false;
    setStoryViews([]);
    setStoryViewCount(0);
    setStoryViewCursor(null);
    setHasMoreStoryViews(false);
    if (!selectedStory?.id || !user?.uid) return () => { active = false; };

    if (selectedStory.authorId === user.uid) {
      const viewsRef = collection(db, 'stories', selectedStory.id, 'views');
      const recentViewsQuery = query(
        viewsRef,
        orderBy('viewedAt', 'desc'),
        limit(STORY_VIEWER_PREVIEW_LIMIT)
      );
      const refreshViewCount = async () => {
        try {
          const hiddenIds = [...new Set(blockedUserIds.filter((id) => id && id !== user.uid))];
          const [countSnapshot, hiddenSnapshots] = await Promise.all([
            getCountFromServer(viewsRef),
            Promise.all(hiddenIds.map((id) => getDoc(doc(viewsRef, id))))
          ]);
          const visibleCount = summarizeStoryViews(
            countSnapshot.data().count,
            hiddenSnapshots.filter((item) => item.exists()).map((item) => item.id),
            hiddenIds
          ).count;
          if (active) setStoryViewCount(visibleCount);
        } catch (loadError) {
          console.error('Count story views:', loadError);
          if (active) setError('Story viewer count could not be loaded.');
        }
      };
      const unsubscribe = onSnapshot(
        recentViewsQuery,
        (snapshot) => {
          if (!active) return;
          setStoryViews(summarizeStoryViews(0, [], blockedUserIds, snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))).visibleViews);
          // Use the first server-backed snapshot as the stable pagination
          // boundary. Later live updates must not move the cursor, or a new
          // view could shift the page and cause an older viewer to be skipped.
          if (!hasInitializedViewPage && !snapshot.metadata.fromCache) {
            hasInitializedViewPage = true;
            setStoryViewCursor(snapshot.docs.at(-1) || null);
            setHasMoreStoryViews(snapshot.size === STORY_VIEWER_PREVIEW_LIMIT);
          }
          refreshViewCount();
        },
        (loadError) => {
          console.error('Load story views:', loadError);
          if (active) setError('Story viewers could not be loaded.');
        }
      );
      return () => {
        active = false;
        unsubscribe();
      };
    }

    const viewRef = doc(db, 'stories', selectedStory.id, 'views', user.uid);
    const notificationRef = selectedStory.authorId !== user.uid
      ? doc(collection(db, 'users', selectedStory.authorId, 'notifications'))
      : null;
    const viewData = {
      userId: user.uid,
      userName: profile?.fullName || user.displayName || 'FACEBOOM member',
      username: profile?.username || '',
      photoURL: profile?.photoURL || user.photoURL || '',
      viewedAt: serverTimestamp()
    };
    let viewRecorded = false;
    runTransaction(db, async (transaction) => {
      const existingView = await transaction.get(viewRef);
      if (existingView.exists()) {
        viewRecorded = false;
        return;
      }
      transaction.set(viewRef, viewData);
      viewRecorded = true;
    }).then(async () => {
      if (!active || !viewRecorded || !notificationRef) return;
      // Do not couple the view receipt to the owner's optional alert setting.
      try {
        await setDoc(notificationRef, {
          type: 'story_view', actorUid: user.uid, recipientUid: selectedStory.authorId,
          actorName: profile?.fullName || 'FACEBOOM Member', actorUsername: profile?.username || '',
          storyId: selectedStory.id, createdAt: serverTimestamp(), readAt: null
        });
      } catch (notificationError) {
        console.info('Story view saved; its notification was not delivered.', notificationError);
      }
    }).catch((viewError) => {
      console.error('Record Story view:', viewError);
    });
    return undefined;
  }, [selectedStory?.id, selectedStory?.authorId, user?.uid, user?.displayName, user?.photoURL, profile?.fullName, profile?.username, profile?.photoURL, blockedUserIds]);

  async function loadMoreStoryViews() {
    if (!selectedStory?.id || !storyViewCursor || loadingMoreStoryViews) return;
    const storyId = selectedStory.id;
    setLoadingMoreStoryViews(true);
    try {
      const nextPage = await getDocs(query(
        collection(db, 'stories', storyId, 'views'),
        orderBy('viewedAt', 'desc'),
        startAfter(storyViewCursor),
        limit(STORY_VIEWER_PREVIEW_LIMIT)
      ));
      if (selectedStoryIdRef.current !== storyId) return;
      const nextViewers = summarizeStoryViews(0, [], blockedUserIds, nextPage.docs.map((item) => ({ id: item.id, ...item.data() }))).visibleViews;
      setStoryViews((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        return [...current, ...nextViewers.filter((item) => !existingIds.has(item.id))];
      });
      setStoryViewCursor(nextPage.docs.at(-1) || storyViewCursor);
      setHasMoreStoryViews(nextPage.size === STORY_VIEWER_PREVIEW_LIMIT);
    } catch (loadError) {
      console.error('Load more story viewers:', loadError);
      if (selectedStoryIdRef.current === storyId) setError('More story viewers could not be loaded.');
    } finally {
      setLoadingMoreStoryViews(false);
    }
  }

  async function toggleStoryReaction(emoji) {
    if (!selectedStory || savingReaction || selectedStory.authorId === user.uid) return;
    setSavingReaction(true);
    setError('');
    try {
      const reactionRef = doc(db, 'stories', selectedStory.id, 'reactions', user.uid);
      const existing = storyReactions.find((reaction) => reaction.id === user.uid);
      if (existing?.emoji === emoji) {
        await deleteDoc(reactionRef);
      } else {
        const reactionData = {
          userId: user.uid,
          emoji,
          createdAt: serverTimestamp()
        };
        await setDoc(reactionRef, reactionData);
      if (!existing) {
        // Save the first reaction independently; alert delivery is secondary.
        const notificationRef = doc(collection(db, 'users', selectedStory.authorId, 'notifications'));
        try {
          await setDoc(notificationRef, {
            type: 'story_reaction',
            actorUid: user.uid,
            recipientUid: selectedStory.authorId,
            storyId: selectedStory.id,
            actorName: profile?.fullName || user.displayName || 'FACEBOOM member',
            actorUsername: profile?.username || '',
            createdAt: serverTimestamp(),
            readAt: null
          });
        } catch (notificationError) {
          console.info('Story reaction saved; its notification was not delivered.', notificationError);
        }
      }
      }
      const summary = await loadStoryReactionSummary(selectedStory.id, user.uid, blockedUserIds);
      if (selectedStoryIdRef.current === selectedStory.id) {
        setStoryReactions(summary.viewerReaction);
        setReactionCounts(summary.counts);
      }
    } catch (reactionError) {
      console.error('Save story reaction:', reactionError);
      setError('Your reaction could not be saved. Please try again.');
    } finally {
      setSavingReaction(false);
    }
  }

  const myStoryReaction = storyReactions[0];

  return (
    <section className="fb-stories" aria-label="Stories">
      <div className="fb-stories-heading">
        <div>
          <h2>Stories</h2>
          <p>Photos and videos disappear after 24 hours</p>
        </div>
      </div>

      <div className="fb-stories-row">
        <form className="fb-story-create" onSubmit={publishStory}>
          <label className="fb-story-create-card" htmlFor="fb-story-file">
            <span className="fb-story-create-icon">+</span>
            <strong>Create story</strong>
            <small>Share a moment</small>
          </label>
          <input
            id="fb-story-file"
            ref={storyFileInput}
            type="file"
            accept="image/*,video/mp4,video/quicktime"
            onChange={(event) => {
              // Capture the File before resetting the native input. Mobile
              // gallery providers sometimes omit the MIME type; the uploader
              // also checks the file extension for supported media.
              const selectedFile = event.currentTarget.files?.[0] || null;
              setFile(selectedFile);
              event.currentTarget.value = '';
              setError('');
              setNotice('');
            }}
            hidden
          />
          {file && (
            <div className="fb-story-upload-form">
              <div className="fb-story-preview" aria-label="Story preview">
                {file.type.startsWith('video/') || /\\.(mp4|mov|webm|m4v|avi|3gp)$/i.test(file.name || '') ? (
                  <video src={previewUrl} controls muted playsInline />
                ) : (
                  <img src={previewUrl} alt="Preview of your story" />
                )}
              </div>
              <span aria-live="polite">{file.name}</span>
              <input
                aria-label="Story caption"
                value={caption}
                maxLength={240}
                onChange={(event) => setCaption(event.target.value)}
                placeholder="Add a caption..."
              />
              <small className="fb-story-caption-count">{caption.length}/240</small>
              <button type="submit" disabled={publishing}>
                {publishing ? 'Uploading...' : 'Share story'}
              </button>
              <button type="button" className="fb-story-cancel" onClick={() => {
                setFile(null);
                if (storyFileInput.current) storyFileInput.current.value = '';
              }}>
                Cancel
              </button>
            </div>
          )}
        </form>

        {visibleStories.map((story, index) => (
          <button
            type="button"
            className="fb-story-card"
            key={story.id}
            onClick={() => setSelectedIndex(index)}
            aria-label={`View story by ${story.authorName || 'FACEBOOM member'}`}
          >
            {story.mediaType === 'video' ? (
              <video src={story.mediaUrl} muted preload="metadata" />
            ) : (
              <img src={story.mediaUrl} alt="Story photo" loading="lazy" onLoad={(event) => event.currentTarget.parentElement?.classList.remove('fb-story-media-unavailable')} onError={(event) => { event.currentTarget.style.display = 'none'; event.currentTarget.parentElement?.classList.add('fb-story-media-unavailable'); }} />
            )}
            <span className="fb-story-avatar">
              {story.authorPhotoURL ? (
                <img src={story.authorPhotoURL} alt="" />
              ) : (
                (story.authorName || 'F').charAt(0).toUpperCase()
              )}
            </span>
            <strong>{story.authorName || 'FACEBOOM User'}</strong>
          </button>
        ))}
      </div>

      {error && <p className="fb-story-error" role="alert">{error}</p>}
      {notice && <p className="fb-story-notice" role="status">{notice}</p>}

      {selectedStory && (
        <div className="fb-story-viewer" role="dialog" aria-modal="true" aria-label="Story viewer" onClick={() => setSelectedIndex(-1)}>
          <button type="button" className="fb-story-close" onClick={() => setSelectedIndex(-1)} aria-label="Close story">×</button>
          {selectedIndex > 0 && (
            <button type="button" className="fb-story-arrow fb-story-previous" onClick={(event) => { event.stopPropagation(); moveViewer(-1); }} aria-label="Previous story">‹</button>
          )}
          <div className="fb-story-viewer-content" onClick={(event) => event.stopPropagation()}>
            <div className="fb-story-viewer-author">
              <strong>{selectedStory.authorName || 'FACEBOOM User'}</strong>
              <small>Story · expires in 24 hours</small>
            </div>
            {selectedStory.mediaType === 'video' ? (
              <video src={selectedStory.mediaUrl} controls autoPlay playsInline />
            ) : (
              <img src={selectedStory.mediaUrl} alt="FACEBOOM story" onLoad={(event) => event.currentTarget.parentElement?.classList.remove('fb-story-media-unavailable')} onError={(event) => { event.currentTarget.style.display = 'none'; event.currentTarget.parentElement?.classList.add('fb-story-media-unavailable'); }} />
            )}
            {selectedStory.caption && <p>{selectedStory.caption}</p>}
            {selectedStory.authorId !== user.uid && (
              <SafetyActions
                user={user}
                targetUid={selectedStory.authorId}
                targetName={selectedStory.authorName}
                contentType="story"
                contentId={selectedStory.id}
              />
            )}
            {selectedStory.authorId !== user.uid && (
              <div className="fb-story-reactions" aria-label="React to this story">
                {STORY_REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={myStoryReaction?.emoji === emoji ? 'active' : ''}
                    onClick={() => toggleStoryReaction(emoji)}
                    disabled={savingReaction}
                    aria-pressed={myStoryReaction?.emoji === emoji}
                    aria-label={`React with ${emoji}`}
                  >
                    {emoji}{reactionCounts[emoji] ? ` ${reactionCounts[emoji]}` : ''}
                  </button>
                ))}
              </div>
            )}
            {selectedStory.authorId === user.uid && (
              <button type="button" className="fb-story-delete" onClick={() => deleteOwnStory(selectedStory)}>
                Delete story
              </button>
            )}
            {selectedStory.authorId === user.uid && (
              <div className="fb-story-view-receipts" aria-label="Story viewers">
                <strong>Seen by {storyViewCount}</strong>
                {storyViews.length > 0 && (
                  <>
                    <ul>
                      {storyViews.map((viewer) => (
                        <li key={viewer.id}>
                          {viewer.userName || 'FACEBOOM member'}
                          {viewer.username ? <small> @{viewer.username}</small> : null}
                        </li>
                      ))}
                    </ul>
                    {hasMoreStoryViews && (
                      <button
                        type="button"
                        onClick={loadMoreStoryViews}
                        disabled={loadingMoreStoryViews}
                      >
                        {loadingMoreStoryViews ? 'Loading...' : 'See more viewers'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {selectedIndex < visibleStories.length - 1 && (
            <button type="button" className="fb-story-arrow fb-story-next" onClick={(event) => { event.stopPropagation(); moveViewer(1); }} aria-label="Next story">›</button>
          )}
        </div>
      )}
    </section>
  );
}
