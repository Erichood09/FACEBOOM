import { useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';
import { db } from './firebase';
import { uploadToCloudinary } from './cloudinary';

const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;

export default function StoriesTray({ user, profile, blockedUserIds = [] }) {
  const [stories, setStories] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const storiesQuery = query(
      collection(db, 'stories'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    return onSnapshot(storiesQuery, (snapshot) => {
      const now = Date.now();
      setStories(snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => item.expiresAt?.toMillis?.() > now));
    }, (loadError) => {
      console.error('Load stories:', loadError);
      setError('Stories could not be loaded. Please refresh the page.');
    });
  }, []);

  const visibleStories = useMemo(
    () => stories.filter((story) => !blockedUserIds.includes(story.authorId)),
    [stories, blockedUserIds]
  );

  async function publishStory(event) {
    event.preventDefault();
    if (!file || publishing) return;
    setPublishing(true);
    setError('');
    setNotice('');
    try {
      const uploaded = await uploadToCloudinary(file);
      await addDoc(collection(db, 'stories'), {
        authorId: user.uid,
        authorName: profile.fullName || user.displayName || 'FACEBOOM User',
        authorUsername: profile.username || '',
        authorPhotoURL: profile.photoURL || '',
        mediaUrl: uploaded.url,
        mediaType: uploaded.type,
        caption: caption.trim().slice(0, 240),
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromDate(new Date(Date.now() + STORY_LIFETIME_MS))
      });
      setFile(null);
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

  const selectedStory = visibleStories[selectedIndex];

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
            type="file"
            accept="image/*,video/mp4,video/quicktime"
            onChange={(event) => setFile(event.target.files?.[0] || null)}
            hidden
          />
          {file && (
            <div className="fb-story-upload-form">
              <span>{file.name}</span>
              <input
                aria-label="Story caption"
                value={caption}
                maxLength={240}
                onChange={(event) => setCaption(event.target.value)}
                placeholder="Add a caption..."
              />
              <button type="submit" disabled={publishing}>
                {publishing ? 'Uploading...' : 'Share story'}
              </button>
              <button type="button" className="fb-story-cancel" onClick={() => setFile(null)}>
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
              <img src={story.mediaUrl} alt="" loading="lazy" />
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
              <img src={selectedStory.mediaUrl} alt="FACEBOOM story" />
            )}
            {selectedStory.caption && <p>{selectedStory.caption}</p>}
            {selectedStory.authorId === user.uid && (
              <button type="button" className="fb-story-delete" onClick={() => deleteOwnStory(selectedStory)}>
                Delete story
              </button>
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
