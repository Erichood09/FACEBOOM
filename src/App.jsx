import { useState, useEffect, useMemo, useRef } from 'react';
import './App.css';
import FriendsPanel from './FriendsPanel';
import MessagesPanel from './MessagesPanel';
import SafetyActions from './SafetyActions';
import CommunityGuidelines from './CommunityGuidelines';
import ShareActions from './ShareActions';
import ModeratorPanel from './ModeratorPanel';
import LivePanel from './LivePanel';
import NotificationsPanel from './NotificationsPanel';
import StoriesTray from './StoriesTray';
import SettingsPanel from './SettingsPanel';
import SharedProfileFriends from './SharedProfileFriends';
import SharedProfileTimeline from './SharedProfileTimeline';
import WalletPanel from './WalletPanel';

import { auth, db } from './firebase';
import { uploadToCloudinary } from './cloudinary';
import { mergeProfileMedia } from './profileMedia';
import { getImageCropRect, getDraggedCropPosition } from './imageCrop';
import { filterBlockedActors } from './blockPrivacy';

import {
  createUserWithEmailAndPassword,
  deleteUser,
  signInWithEmailAndPassword,
  FacebookAuthProvider,
  signInWithPopup,
  linkWithPopup,
  sendPasswordResetEmail,
  sendEmailVerification,
  reload,
  onAuthStateChanged,
  onIdTokenChanged,
  getIdTokenResult,
  signOut
} from 'firebase/auth';

import {
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  addDoc,
  writeBatch,
  query,
  orderBy,
  onSnapshot,
  startAfter,
  deleteDoc,
  updateDoc,
  serverTimestamp,
  runTransaction,
  where,
  limit
} from 'firebase/firestore';

const COUNTRY_CODES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region' });

function CountrySearchSelect({ value, onChange, style = inputStyle, id = 'country-search' }) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const countries = useMemo(() => COUNTRY_CODES
    .map((code) => COUNTRY_NAMES.of(code))
    .filter((name) => name && name !== name.toUpperCase())
    .sort((a, b) => a.localeCompare(b)), []);
  const filteredCountries = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return term ? countries.filter((name) => name.toLocaleLowerCase().includes(term)) : countries;
  }, [countries, search]);

  return (
    <div className="fb-country-picker">
      <input
        id={id}
        type="text"
        role="combobox"
        aria-label="Search and select your country"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={id + '-options'}
        autoComplete="off"
        style={style}
        value={open ? search : (value || '')}
        placeholder="Search all countries..."
        onFocus={() => { setSearch(''); setOpen(true); }}
        onChange={(event) => { setSearch(event.target.value); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { setOpen(false); setSearch(''); }
          if (event.key === 'Enter' && filteredCountries.length === 1) {
            event.preventDefault(); onChange(filteredCountries[0]); setOpen(false); setSearch('');
          }
        }}
      />
      {open && (
        <div className="fb-country-options" id={id + '-options'} role="listbox" aria-label="Countries">
          {filteredCountries.length ? filteredCountries.map((name) => (
            <button key={name} type="button" role="option" aria-selected={value === name}
              className={value === name ? 'is-selected' : ''}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onChange(name); setOpen(false); setSearch(''); }}>
              {name}{value === name ? ' ✓' : ''}
            </button>
          )) : <p className="fb-country-empty">No matching country found.</p>}
        </div>
      )}
    </div>
  );
}

function ProfileImageViewer({ image, label, onClose }) {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);
  return (
    <div className="fb-profile-image-lightbox" role="dialog" aria-modal="true" aria-label={label}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <button type="button" className="fb-profile-image-close" onClick={onClose} aria-label="Close image viewer">×</button>
      <div className="fb-profile-image-viewer-content">
        <div className="fb-profile-image-canvas">
          <img src={image} alt={label} style={{ transform: 'scale(' + zoom + ')' }} />
        </div>
        <div className="fb-profile-image-zoom-controls">
          <button type="button" onClick={() => setZoom((current) => Math.max(1, Number((current - 0.25).toFixed(2))))} disabled={zoom <= 1} aria-label="Zoom out">−</button>
          <input type="range" min="1" max="4" step="0.1" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} aria-label="Image zoom" />
          <button type="button" onClick={() => setZoom((current) => Math.min(4, Number((current + 0.25).toFixed(2))))} disabled={zoom >= 4} aria-label="Zoom in">+</button>
          <button type="button" onClick={() => setZoom(1)}>Reset</button>
          <span>{Math.round(zoom * 100)}%</span>
        </div>
      </div>
    </div>
  );
}

function SharedPostPreview({ postId, onOpenProfile }) {
  const [source, setSource] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    setSource(null);
    setUnavailable(false);
    if (!postId) { setUnavailable(true); return () => { active = false; }; }
    getDoc(doc(db, 'posts', postId)).then((snapshot) => {
      if (!active) return;
      if (snapshot.exists() && snapshot.data().audience === 'Public') setSource({ id: snapshot.id, ...snapshot.data() });
      else setUnavailable(true);
    }).catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; };
  }, [postId]);
  if (!source) return <div className="fb-repost-card"><p>{unavailable ? 'Original post unavailable.' : 'Loading original post…'}</p></div>;
  return <div className="fb-repost-card">
    <div className="fb-repost-source">
      <button type="button" className="fb-member-profile-link" onClick={() => onOpenProfile?.(source.authorId)} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>{source.authorName || 'FACEBOOM User'}</button>
      {source.authorUsername && <span>@{source.authorUsername}</span>}
      <small>Original public post · {source.createdAt ? (source.createdAt.toDate ? source.createdAt.toDate().toLocaleString() : new Date(source.createdAt).toLocaleString()) : ''}</small>
    </div>
    {source.text && <p>{source.text}</p>}
    {source.mediaUrl && <div className="fb-repost-media">
      {source.mediaType === 'video'
        ? <div className="fb-video-share-container">
            <video src={source.mediaUrl} controls preload="metadata">Your browser does not support video playback.</video>
          </div>
        : <img src={source.mediaUrl} alt="Original shared post attachment" loading="lazy" />}
    </div>}
  </div>;
}

// Crop an uploaded image to the display shape before it reaches Cloudinary.
// x/y are focal positions from 0 (left/top) to 100 (right/bottom).
async function cropProfileImage(file, aspectRatio, x = 50, y = 50, zoom = 1) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The selected image could not be opened.'));
      element.src = objectUrl;
    });

    const { x: cropX, y: cropY, width: cropWidth, height: cropHeight } = getImageCropRect(
      image.naturalWidth,
      image.naturalHeight,
      aspectRatio,
      x,
      y,
      zoom
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(cropWidth));
    canvas.height = Math.max(1, Math.round(cropHeight));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this image. Please try another image.');

    context.drawImage(image, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('The image crop could not be created.')), file.type || 'image/jpeg', 0.92);
    });
    return new File([blob], file.name, { type: blob.type || file.type || 'image/jpeg', lastModified: Date.now() });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const PAGE_STORAGE_KEY = 'faceboom:last-page';

function getInitialAppPage() {
  const params = new URLSearchParams(window.location.search);
  // Explicit shared links and payment/auth return URLs take precedence.
  if (['profile', 'post', 'live', 'wallet', 'invite'].some((key) => params.has(key))) return '';
  try {
    const savedPage = window.sessionStorage.getItem(PAGE_STORAGE_KEY);
    return ['home', 'profile', 'guidelines', 'friends', 'messages', 'settings', 'moderator', 'live-page', 'notifications', 'saved-posts', 'wallet-page'].includes(savedPage) ? savedPage : '';
  } catch {
    return '';
  }
}

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [registering, setRegistering] = useState(() => Boolean(new URLSearchParams(window.location.search).get('invite')));

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [country, setCountry] = useState('Nigeria');

  const [error, setError] = useState('');
  const [passwordResetMessage, setPasswordResetMessage] = useState('');
  const [emailVerificationMessage, setEmailVerificationMessage] = useState('');
  const [emailVerificationBusy, setEmailVerificationBusy] = useState(false);
  const [facebookLoading, setFacebookLoading] = useState(false);
  const [facebookLinking, setFacebookLinking] = useState(false);
  const [facebookLinkMessage, setFacebookLinkMessage] = useState('');
  const [facebookLinkError, setFacebookLinkError] = useState('');

  const [profile, setProfile] = useState({
    fullName: '',
    username: '',
    country: 'Nigeria',
    gender: '',
    bio: '',
    photoURL: '',
    photoPublicId: '',
    coverPhotoURL: '',
    coverPhotoPublicId: ''
  });
  const [savedProfile, setSavedProfile] = useState(null);
  const [profilePhotoFile, setProfilePhotoFile] = useState(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState('');
  const [coverPhotoFile, setCoverPhotoFile] = useState(null);
  const [coverPhotoPreview, setCoverPhotoPreview] = useState('');
  const [profileCropX, setProfileCropX] = useState(50);
  const [profileCropY, setProfileCropY] = useState(50);
  const [profileCropZoom, setProfileCropZoom] = useState(1);
  const [coverCropX, setCoverCropX] = useState(50);
  const [coverCropY, setCoverCropY] = useState(50);
  const [coverCropZoom, setCoverCropZoom] = useState(1);
  const [savingProfile, setSavingProfile] = useState(false);

  const [profileLoading, setProfileLoading] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileImageViewer, setProfileImageViewer] = useState(null);
  const [profileTab, setProfileTab] = useState('Posts');
  const profilePhotoPickerRef = useRef(null);
  const coverPhotoPickerRef = useRef(null);
  const [showProfile, setShowProfile] = useState(() => getInitialAppPage() === 'profile');
  const [showGuidelines, setShowGuidelines] = useState(() => getInitialAppPage() === 'guidelines');
  const [showFriends, setShowFriends] = useState(() => getInitialAppPage() === 'friends');
  const [showMessages, setShowMessages] = useState(() => getInitialAppPage() === 'messages');
  const [pendingConversationId, setPendingConversationId] = useState('');
  const [pendingShareDraft, setPendingShareDraft] = useState('');
  const [showSettings, setShowSettings] = useState(() => getInitialAppPage() === 'settings');
  const [showModerator, setShowModerator] = useState(() => getInitialAppPage() === 'moderator');
  const [showLive, setShowLive] = useState(() => Boolean(new URLSearchParams(window.location.search).get('live')) || getInitialAppPage() === 'live-page');
  const [showNotifications, setShowNotifications] = useState(() => getInitialAppPage() === 'notifications');
  const [pendingStoryId, setPendingStoryId] = useState('');
  const [showSavedPosts, setShowSavedPosts] = useState(() => getInitialAppPage() === 'saved-posts');
  const [savedPostIds, setSavedPostIds] = useState([]);
  const [savedPostItems, setSavedPostItems] = useState([]);
  const [savedPostsLoading, setSavedPostsLoading] = useState(false);
  const [repostComposerId, setRepostComposerId] = useState('');
  const [repostMessage, setRepostMessage] = useState('');
  const [repostingPostId, setRepostingPostId] = useState('');
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [showWallet, setShowWallet] = useState(() => new URLSearchParams(window.location.search).get('wallet') === 'return' || getInitialAppPage() === 'wallet-page');
  const [isModerator, setIsModerator] = useState(false);
  const [accountRestriction, setAccountRestriction] = useState(null);
  const [accountCheckComplete, setAccountCheckComplete] = useState(false);
  const [warningNotice, setWarningNotice] = useState('');
  const [appealText, setAppealText] = useState('');
  const [appealMessage, setAppealMessage] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [memberAppeals, setMemberAppeals] = useState([]);
  const [memberAppealsLoading, setMemberAppealsLoading] = useState(false);
  const [sharedProfile, setSharedProfile] = useState(null);
  const [sharedProfileLoading, setSharedProfileLoading] = useState(false);
  const [sharedProfileError, setSharedProfileError] = useState('');
  const [sharedProfileTab, setSharedProfileTab] = useState('Posts');
  const [sharedPostId, setSharedPostId] = useState(() => new URLSearchParams(window.location.search).get('post') || '');
  const [sharedPostLookupDone, setSharedPostLookupDone] = useState(false);
  // Publish a lightweight online signal for confirmed friends. The Firestore
  // rules restrict presence reads to the owner and accepted, unblocked friends.
  useEffect(() => {
    if (!user?.uid) return undefined;
    let active = true;
    let enabled = true;
    let heartbeat = null;
    const presenceRef = doc(db, 'users', user.uid, 'presence', 'current');
    const publish = async (isOnline) => {
      if (!active) return;
      try {
        await setDoc(presenceRef, {
          isOnline: Boolean(isOnline && enabled && document.visibilityState === 'visible'),
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (presenceError) {
        console.warn('Update online presence:', presenceError);
      }
    };
    const stopHeartbeat = () => {
      if (heartbeat) window.clearInterval(heartbeat);
      heartbeat = null;
    };
    const startHeartbeat = () => {
      stopHeartbeat();
      if (enabled && document.visibilityState === 'visible') {
        publish(true);
        heartbeat = window.setInterval(() => publish(true), 60000);
      } else {
        publish(false);
      }
    };
    const unsubscribeSettings = onSnapshot(
      doc(db, 'users', user.uid, 'settings', 'privacy'),
      (snapshot) => {
        enabled = !snapshot.exists() || snapshot.data().activeStatus !== false;
        startHeartbeat();
      },
      (presenceError) => {
        console.warn('Load active-status preference:', presenceError);
        enabled = false;
        stopHeartbeat();
        publish(false);
      }
    );
    const onVisibilityChange = () => startHeartbeat();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', () => publish(false), { once: true });
    return () => {
      active = false;
      stopHeartbeat();
      unsubscribeSettings();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      // Best effort only; the last heartbeat also expires in the UI.
      setDoc(presenceRef, {
        isOnline: false,
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => {});
    };
  }, [user?.uid]);

  useEffect(() => {
    const activePage = showGuidelines ? 'guidelines'
      : showSettings ? 'settings'
        : showProfile ? 'profile'
          : showNotifications ? 'notifications'
            : showWallet ? 'wallet-page'
              : showFriends ? 'friends'
                : showMessages ? 'messages'
                  : showModerator ? 'moderator'
                    : showLive ? 'live-page'
                      : showSavedPosts ? 'saved-posts'
                        : 'home';
    try {
      window.sessionStorage.setItem(PAGE_STORAGE_KEY, activePage);
    } catch {
      // The app remains usable when browser storage is unavailable.
    }
  }, [showGuidelines, showSettings, showProfile, showNotifications, showWallet, showFriends, showMessages, showModerator, showLive, showSavedPosts]);

  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');

  // POST STATES
  const [post, setPost] = useState('');
  const [postDraftOwnerUid, setPostDraftOwnerUid] = useState('');
  const [editingPostId, setEditingPostId] = useState('');
  const [editingPostText, setEditingPostText] = useState('');
  const [savingPostEdit, setSavingPostEdit] = useState(false);
  const [posts, setPosts] = useState([]);
  const postViewObserversRef = useRef(new Map());
  const viewedPostIdsRef = useRef(new Set());
  const [blockedUserIds, setBlockedUserIds] = useState([]);
  const [blockListsLoadedUid, setBlockListsLoadedUid] = useState('');
  const [postLikes, setPostLikes] = useState({});
  const [reactionMenuPostId, setReactionMenuPostId] = useState('');
  const [reactingPostIds, setReactingPostIds] = useState({});
  const [likeErrors, setLikeErrors] = useState({});
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [postError, setPostError] = useState('');
  const [feedFilter, setFeedFilter] = useState('all');
  const [friendUserIds, setFriendUserIds] = useState([]);
  const [feedSearch, setFeedSearch] = useState('');

  // Keep a separate text draft for each signed-in member on this device.
  // Media files are intentionally not persisted; the member must reselect them.
  useEffect(() => {
    if (!user?.uid) {
      setPost('');
      setPostDraftOwnerUid('');
      return;
    }
    const draftKey = `faceboom-post-draft:${user.uid}`;
    try {
      setPost(window.localStorage.getItem(draftKey) || '');
    } catch (draftError) {
      console.info('Local post drafts are unavailable in this browser.', draftError);
      setPost('');
    }
    setPostDraftOwnerUid(user.uid);
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || postDraftOwnerUid !== user.uid) return;
    const draftKey = `faceboom-post-draft:${user.uid}`;
    try {
      if (post.trim()) window.localStorage.setItem(draftKey, post);
      else window.localStorage.removeItem(draftKey);
    } catch (draftError) {
      console.info('Could not save the local post draft.', draftError);
    }
  }, [user?.uid, post, postDraftOwnerUid]);

  // PHOTO AND VIDEO STATES
  const [mediaFile, setMediaFile] = useState(null);
  const [mediaPreview, setMediaPreview] = useState('');
  const [uploading, setUploading] = useState(false);

  // COMMENT STATES
  const [commentsByPost, setCommentsByPost] = useState({});
  const [commentCursors, setCommentCursors] = useState({});
  const [commentHasMore, setCommentHasMore] = useState({});
  const [commentLoadingOlder, setCommentLoadingOlder] = useState({});
  const commentHasLoadedOlderRef = useRef({});
  const [commentInputs, setCommentInputs] = useState({});
  const [commentSubmitting, setCommentSubmitting] = useState({});
  const [replyInputs, setReplyInputs] = useState({});
  const [replyingToCommentId, setReplyingToCommentId] = useState('');
  const [commentErrors, setCommentErrors] = useState({});
  const [expandedComments, setExpandedComments] = useState({});
  const [editingCommentId, setEditingCommentId] = useState('');
  const [editingCommentText, setEditingCommentText] = useState('');
  const [savingCommentEdit, setSavingCommentEdit] = useState(false);

  // AUTHENTICATION
  useEffect(() => {
    setSharedProfileTab('Posts');
  }, [sharedProfile?.uid]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setAccountRestriction(null);
        setAccountCheckComplete(false);
        setWarningNotice('');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Re-check moderator UI whenever Firebase issues or refreshes an ID token.
  // Firestore rules remain authoritative; this only keeps the visible controls
  // aligned with the latest token claim.
  useEffect(() => {
    let active = true;
    const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
      if (!currentUser) {
        if (active) {
          setIsModerator(false);
          setShowModerator(false);
        }
        return;
      }
      try {
        const token = await getIdTokenResult(currentUser);
        if (!active) return;
        const moderator = token.claims.moderator === true;
        setIsModerator(moderator);
        if (!moderator) setShowModerator(false);
      } catch (tokenError) {
        console.error('Refresh moderator claim state:', tokenError);
        if (active) {
          setIsModerator(false);
          setShowModerator(false);
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Load only this member's own appeal records for the restricted-account screen.
  useEffect(() => {
    if (!user?.uid || !accountRestriction) {
      setMemberAppeals([]);
      setMemberAppealsLoading(false);
      return undefined;
    }

    let active = true;
    setMemberAppealsLoading(true);
    getDocs(query(
      collection(db, 'moderationAppeals'),
      where('uid', '==', user.uid),
      where('moderatorNote', '==', null),
      orderBy('createdAt', 'desc'),
      limit(20)
    )).then((snapshot) => {
      if (!active) return;
      const records = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      records.sort((left, right) => {
        const leftDate = left.createdAt?.toMillis?.() || 0;
        const rightDate = right.createdAt?.toMillis?.() || 0;
        return rightDate - leftDate;
      });
      setMemberAppeals(records);
    }).catch((error) => {
      console.error('Unable to load appeal history:', error);
      if (active) setMemberAppeals([]);
    }).finally(() => {
      if (active) setMemberAppealsLoading(false);
    });

    return () => { active = false; };
  }, [user?.uid, accountRestriction?.status]);

  // Read the trusted moderator claim from the signed-in Firebase token.
  useEffect(() => {
    let active = true;
  if (!user) {
      setIsModerator(false);
      setShowModerator(false);
      return undefined;
    }
    getIdTokenResult(user, true).then((token) => {
      if (active) setIsModerator(token.claims.moderator === true);
    }).catch((err) => {
      console.error('Moderator permission check:', err);
      if (active) setIsModerator(false);
    });
    return () => { active = false; };
  }, [user]);

  // LOAD PROFILE
  useEffect(() => {
    async function loadProfile() {
      if (!user) return;

      setProfileLoading(true);
      setAccountCheckComplete(false);
      setProfileError('');

      try {
        const profileRef = doc(db, 'users', user.uid);
        const snapshot = await getDoc(profileRef);
        const accountData = snapshot.exists() ? snapshot.data() : {};
        const accountStatus = accountData.accountStatus || 'active';
        const suspensionUntil = accountData.suspensionUntil?.toDate
          ? accountData.suspensionUntil.toDate()
          : null;
        const isRestricted = accountStatus === 'banned'
          || (accountStatus === 'suspended'
            && (!suspensionUntil || suspensionUntil.getTime() > Date.now()));

        if (isRestricted) {
          setAccountRestriction({
            status: accountStatus,
            reason: accountData.moderationReason || '',
            until: suspensionUntil
          });
          setProfileLoading(false);
          setAccountCheckComplete(true);
          return;
        }
        setAccountRestriction(null);

        try {
          const moderationSnapshot = await getDoc(doc(db, 'moderationAccounts', user.uid));
          setWarningNotice(moderationSnapshot.exists()
            ? moderationSnapshot.data().latestWarning || ''
            : '');
        } catch (moderationError) {
          console.warn('Could not load moderation notice:', moderationError);
          setWarningNotice('');
        }

        let loadedProfile;
        if (snapshot.exists()) {
          const data = snapshot.data();
          loadedProfile = {
            fullName: data.fullName || '',
            username: data.username || '',
            country: data.country || 'Nigeria',
            gender: data.gender || '',
            bio: data.bio || '',
            photoURL: data.photoURL || '',
            photoPublicId: data.photoPublicId || '',
            coverPhotoURL: data.coverPhotoURL || '',
            coverPhotoPublicId: data.coverPhotoPublicId || ''
          };
        } else {
          loadedProfile = {
            fullName: user.displayName || '',
            username: 'user_' + user.uid.slice(0, 8),
            country: 'Nigeria',
            gender: '',
            bio: '',
            photoURL: '',
            photoPublicId: '',
            coverPhotoURL: '',
            coverPhotoPublicId: ''
          };

          // Repair older authenticated accounts that do not yet have a private
          // profile document. A transaction avoids racing the registration flow.
          await runTransaction(db, async (transaction) => {
            const currentProfile = await transaction.get(profileRef);
            if (!currentProfile.exists()) {
              transaction.set(profileRef, {
                ...loadedProfile,
                email: user.email,
                accountStatus: 'active',
                createdAt: new Date().toISOString()
              });
            }
          });
        }

        setProfile(loadedProfile);
        setSavedProfile(loadedProfile);

        // Publish only non-private profile fields to the searchable directory.
        // A failure here must not prevent the member from using their account.
        try {
          const privacySnapshot = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
          const profileAudience = privacySnapshot.exists()
            ? (privacySnapshot.data().profileDetails || 'Public')
            : 'Public';
          await setDoc(doc(db, 'publicProfiles', user.uid), {
            uid: user.uid,
            fullName: loadedProfile.fullName,
            username: loadedProfile.username,
            photoURL: loadedProfile.photoURL,
            coverPhotoURL: loadedProfile.coverPhotoURL,
            updatedAt: serverTimestamp()
          });
          await setDoc(doc(db, 'profileDetails', user.uid), {
            country: loadedProfile.country || '',
            bio: loadedProfile.bio || '',
            audience: profileAudience,
            updatedAt: serverTimestamp()
          }, { merge: true });
        } catch (directoryError) {
          console.warn('Could not update public profile directory or private details:', directoryError);
        }
      } catch (err) {
        console.error(err);
        setProfileError('Unable to load your profile.');
      } finally {
        setProfileLoading(false);
        setAccountCheckComplete(true);
      }
    }

    loadProfile();
  }, [user]);

  // Keep account restrictions synchronized while the member is signed in.
  // This lets a moderator suspension or reinstatement take effect in the open app.
  useEffect(() => {
    if (!user) return undefined;
    return onSnapshot(doc(db, 'users', user.uid), (snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      const status = data.accountStatus || 'active';
      const until = data.suspensionUntil?.toDate ? data.suspensionUntil.toDate() : null;
      const restricted = status === 'banned'
        || (status === 'suspended' && (!until || until.getTime() > Date.now()));
      setAccountRestriction(restricted ? {
        status,
        reason: data.moderationReason || '',
        until
      } : null);
    }, (err) => console.warn('Live account status listener:', err));
  }, [user]);

  // Recheck temporary restrictions at their expiry boundary, even when the
  // account document does not change. Also recheck when a background tab resumes.
  useEffect(() => {
    if (!user?.uid || accountRestriction?.status !== 'suspended' || !accountRestriction.until) {
      return undefined;
    }

    let active = true;
    let expiryTimer;
    const expiryAt = accountRestriction.until.getTime();

    async function refreshAccountStatus() {
      try {
        const snapshot = await getDoc(doc(db, 'users', user.uid));
        if (!active || !snapshot.exists()) return;
        const data = snapshot.data();
        const status = data.accountStatus || 'active';
        const until = data.suspensionUntil?.toDate ? data.suspensionUntil.toDate() : null;
        const restricted = status === 'banned'
          || (status === 'suspended' && (!until || until.getTime() > Date.now()));
        setAccountRestriction(restricted ? {
          status,
          reason: data.moderationReason || '',
          until
        } : null);
      } catch (err) {
        console.warn('Refresh account status at suspension expiry:', err);
      }
    }

    function checkExpiry() {
      const remaining = expiryAt - Date.now();
      if (remaining > 0) {
        expiryTimer = setTimeout(checkExpiry, Math.min(remaining + 50, 2147483647));
        return;
      }
      refreshAccountStatus();
    }

    checkExpiry();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && Date.now() >= expiryAt) {
        refreshAccountStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      clearTimeout(expiryTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.uid, accountRestriction?.status, accountRestriction?.until]);

  // Display new warnings as soon as a moderator records them.
  useEffect(() => {
    if (!user) return undefined;
    return onSnapshot(doc(db, 'moderationAccounts', user.uid), (snapshot) => {
      setWarningNotice(snapshot.exists() ? snapshot.data().latestWarning || '' : '');
    }, (err) => console.warn('⚑  Moderation notice listener:', err));
  }, [user]);

  // Keep the unread notification badge live while the member is signed in.
  useEffect(() => {
    if (!user) {
      setUnreadNotificationCount(0);
      return undefined;
    }
    const unreadQuery = query(
      collection(db, 'users', user.uid, 'notifications'),
      where('readAt', '==', null)
    );
    return onSnapshot(unreadQuery, (snapshot) => {
      setUnreadNotificationCount(snapshot.size);
    }, (err) => console.warn('Unread notification count:', err));
  }, [user]);

  // Keep the current member's private saved-post list synchronized across devices.
  useEffect(() => {
    if (!user) { setSavedPostIds([]); return undefined; }
    return onSnapshot(collection(db, 'users', user.uid, 'savedPosts'), (snapshot) => {
      setSavedPostIds(snapshot.docs.map((item) => item.id));
    }, (err) => console.error('Saved posts listener:', err));
  }, [user]);

  // Load the complete saved-post library separately from the 60-post feed window.
  // Each post is fetched through normal Firestore visibility rules; deleted or
  // newly private posts are omitted instead of bypassing their audience settings.
  useEffect(() => {
    if (!user || !showSavedPosts) {
      setSavedPostItems([]);
      setSavedPostsLoading(false);
      return undefined;
    }
    if (blockListsLoadedUid !== user.uid) {
      setSavedPostItems([]);
      setSavedPostsLoading(true);
      return undefined;
    }
    let active = true;
    setSavedPostsLoading(true);
    Promise.all(savedPostIds.map(async (postId) => {
      try {
        const snapshot = await getDoc(doc(db, 'posts', postId));
        return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
      } catch (err) {
        if (err.code !== 'permission-denied') {
          console.warn('Load saved post:', postId, err);
        }
        return null;
      }
    })).then((items) => {
      if (!active) return;
      setSavedPostItems(items.filter((item) => item && !blockedUserIds.includes(item.authorId))
        .sort((a, b) => {
          const time = (value) => value?.toMillis ? value.toMillis() : new Date(value || 0).getTime();
          return time(b.createdAt) - time(a.createdAt);
        }));
      setSavedPostsLoading(false);
    });
    return () => { active = false; };
  }, [user, showSavedPosts, savedPostIds, blockedUserIds, blockListsLoadedUid]);

  // LOAD THE CURRENT MEMBER'S BLOCK LIST
  useEffect(() => {
    if (!user) {
      setBlockedUserIds([]);
      setBlockListsLoadedUid('');
      return undefined;
    }
    let ownBlocks = [];
    let incomingBlocks = [];
    let ownBlocksLoaded = false;
    let incomingBlocksLoaded = false;
    let blockListenerFailed = false;
    // A reconnect or account switch must never reuse an earlier ready state.
    setBlockListsLoadedUid('');
    setBlockedUserIds([]);
    const updateHiddenMembers = () => {
      setBlockedUserIds([...new Set([...ownBlocks, ...incomingBlocks])]);
      if (!blockListenerFailed && ownBlocksLoaded && incomingBlocksLoaded) {
        setBlockListsLoadedUid(user.uid);
      } else {
        setBlockListsLoadedUid('');
      }
    };
    const unsubscribeOwn = onSnapshot(
      collection(db, 'users', user.uid, 'blocked'),
      (snapshot) => {
        ownBlocks = snapshot.docs.map((item) => item.id);
        ownBlocksLoaded = true;
        updateHiddenMembers();
      },
      (err) => {
        console.error('Block list error:', err);
        blockListenerFailed = true;
        setBlockListsLoadedUid('');
        setBlockedUserIds([]);
        setFeedError('Unable to verify your block settings. Posts are hidden until this is resolved.');
        setFeedLoading(false);
        setSavedPostsLoading(false);
        setSharedProfileLoading(false);
        setSharedProfileError('Unable to verify your block settings. This profile cannot be opened right now.');
        setSavedPostsLoading(false);
        setSharedProfileLoading(false);
        setSharedProfileError('Unable to verify your block settings. This profile cannot be opened right now.');
      }
    );
    const unsubscribeIncoming = onSnapshot(
      collection(db, 'users', user.uid, 'blockedBy'),
      (snapshot) => {
        incomingBlocks = snapshot.docs.map((item) => item.id);
        incomingBlocksLoaded = true;
        updateHiddenMembers();
      },
      (err) => {
        console.error('Incoming block list error:', err);
        blockListenerFailed = true;
        setBlockListsLoadedUid('');
        setBlockedUserIds([]);
        setFeedError('Unable to verify your block settings. Posts are hidden until this is resolved.');
        setFeedLoading(false);
        setSavedPostsLoading(false);
        setSharedProfileLoading(false);
        setSharedProfileError('Unable to verify your block settings. This profile cannot be opened right now.');
      }
    );
    return () => {
      unsubscribeOwn();
      unsubscribeIncoming();
    };
  }, [user]);

  // OPEN A SHARED PUBLIC PROFILE LINK
  useEffect(() => {
    if (!user) return undefined;
    const profileUid = new URLSearchParams(window.location.search).get('profile');
    if (profileUid && profileUid !== user.uid && blockListsLoadedUid !== user.uid) {
      setSharedProfile(null);
      setSharedProfileLoading(true);
      return undefined;
    }
    if (profileUid && blockedUserIds.includes(profileUid)) {
      setSharedProfile(null);
      setSharedProfileLoading(false);
      setSharedProfileError('This profile is not available.');
      return undefined;
    }
    if (!profileUid) {
      setSharedProfile(null);
      setSharedProfileError('');
      return undefined;
    }
    if (profileUid === user.uid) {
      setSharedProfile(null);
      setSharedProfileError('');
      setShowProfile(true);
      setShowNotifications(false);
      setShowWallet(false);
      setShowFriends(false);
      setShowMessages(false);
      return undefined;
    }

    setShowProfile(false);
    setShowNotifications(false);
    setShowWallet(false);
    setShowFriends(false);
    setShowMessages(false);
    let active = true;
    setSharedProfileLoading(true);
    setSharedProfileError('');
    getDoc(doc(db, 'publicProfiles', profileUid))
      .then(async (snapshot) => {
        if (!active) return;
        if (snapshot.exists()) {
          let visibleDetails = {};
          try {
            const detailsSnapshot = await getDoc(doc(db, 'profileDetails', profileUid));
            if (detailsSnapshot.exists()) {
              const details = detailsSnapshot.data();
              visibleDetails = { country: details.country || '', gender: details.gender || '', bio: details.bio || '' };
            }
          } catch (detailsError) {
            // The public directory remains available when profile details are restricted.
            console.info('Profile details are not visible to this member.');
          }
          setSharedProfile({ uid: profileUid, ...snapshot.data(), ...visibleDetails });
        } else {
          setSharedProfile(null);
          setSharedProfileError('This profile is not available.');
        }
      })
      .catch((err) => {
        console.error('Load shared profile:', err);
        if (active) setSharedProfileError('Unable to open this profile right now.');
      })
      .finally(() => {
        if (active) setSharedProfileLoading(false);
      });

    return () => { active = false; };
  }, [user, blockListsLoadedUid, blockedUserIds]);

  // LOAD ONLY POSTS THAT THE CURRENT MEMBER IS AUTHORIZED TO READ.
  // Firestore rules independently enforce the same audience constraints.
  useEffect(() => {
    if (!user) { setPosts([]); setFriendUserIds([]); return undefined; }
    if (blockListsLoadedUid !== user.uid) {
      setPosts([]);
      setFriendUserIds([]);
      setFeedLoading(true);
      return undefined;
    }

    let active = true;
    const unsubscribers = [];
    const snapshots = new Map();
    let hydrationVersion = 0;
    setFeedLoading(true);
    setFeedError('');

    const publishFeed = async () => {
      if (!active) return;
      const version = ++hydrationVersion;
      const unique = new Map();
      snapshots.forEach((snapshot) => snapshot.docs.forEach((item) => {
        const postItem = { id: item.id, ...item.data() };
        if (!blockedUserIds.includes(postItem.authorId)) unique.set(item.id, postItem);
      }));
      const loadedPosts = [...unique.values()].sort((a, b) => {
        const time = (value) => value?.toMillis ? value.toMillis() : new Date(value || 0).getTime();
        return time(b.createdAt) - time(a.createdAt);
      });
      const authorIds = [...new Set(loadedPosts.map((postItem) => postItem.authorId).filter(Boolean))];
      const authorProfiles = await Promise.all(authorIds.map(async (authorId) => {
        try {
          const authorSnapshot = await getDoc(doc(db, 'publicProfiles', authorId));
          return [authorId, authorSnapshot.exists() ? authorSnapshot.data() : null];
        } catch (profileError) {
          console.info('Could not refresh a post author profile:', profileError.code || profileError.message);
          return [authorId, null];
        }
      }));
      if (!active || version !== hydrationVersion) return;
      const profilesById = new Map(authorProfiles);
      setPosts(loadedPosts.map((postItem) => {
        const authorProfile = profilesById.get(postItem.authorId);
        return authorProfile ? {
          ...postItem,
          authorName: authorProfile.fullName || postItem.authorName || 'FACEBOOM User',
          authorUsername: authorProfile.username || postItem.authorUsername || '',
          authorPhotoURL: authorProfile.photoURL || ''
        } : postItem;
      }));
      setFeedLoading(false);
    };

    async function subscribeToAllowedPosts() {
      try {
        const friendsSnapshot = await getDocs(collection(db, 'users', user.uid, 'friends'));
        if (!active) return;
        const friendIds = friendsSnapshot.docs.map((item) => item.id)
          .filter((friendUid) => !blockedUserIds.includes(friendUid));
        setFriendUserIds(friendIds);
        const postsCollection = collection(db, 'posts');
        // Firestore rules are not filters. Query each confirmed friend by
        // exact authorId so the rules can verify that friendship for every post.
        const friendFeedQueries = friendIds.map((friendUid) => query(
          postsCollection,
          where('authorId', '==', friendUid),
          where('audience', 'in', ['Friends', 'Friends of friends']),
          orderBy('createdAt', 'desc'),
          limit(60)
        ));
        const feedQueries = [
          query(postsCollection, where('audience', '==', 'Public'), orderBy('createdAt', 'desc'), limit(60)),
          query(postsCollection, where('authorId', '==', user.uid), limit(100)),
          ...friendFeedQueries
        ];

        feedQueries.forEach((postsQuery, index) => {
          const unsubscribe = onSnapshot(postsQuery, (snapshot) => {
            snapshots.set(index, snapshot);
            publishFeed();
          }, (err) => {
            console.error('Authorized feed query failed:', err);
            if (active) {
              setFeedError('Some posts could not be loaded. Please refresh the page.');
              setFeedLoading(false);
            }
          });
          unsubscribers.push(unsubscribe);
        });
      } catch (err) {
        console.error('Load post audience:', err);
        if (active) {
          setFeedError('Unable to load posts. Please check your connection.');
          setFeedLoading(false);
        }
      }
    }

    subscribeToAllowedPosts();
    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [user, blockedUserIds, blockListsLoadedUid]);

  // A shared-post URL may point to an older post outside the live feed's
  // latest 60-item windows. Fetch that exact document after the feed loads;
  // Firestore rules still enforce the post's audience for this member.
  useEffect(() => {
    if (!sharedPostId || !user?.uid || feedLoading) {
      setSharedPostLookupDone(!sharedPostId);
      return undefined;
    }
    if (posts.some((item) => item.id === sharedPostId)) {
      setSharedPostLookupDone(true);
      return undefined;
    }
    if (blockedUserIds.length && posts.some((item) => item.id === sharedPostId && blockedUserIds.includes(item.authorId))) {
      setSharedPostLookupDone(true);
      return undefined;
    }

    let active = true;
    setSharedPostLookupDone(false);
    getDoc(doc(db, 'posts', sharedPostId))
      .then((snapshot) => {
        if (!active) return;
        if (snapshot.exists()) {
          const sharedPost = { id: snapshot.id, ...snapshot.data() };
          if (!blockedUserIds.includes(sharedPost.authorId)) {
            setPosts((current) => current.some((item) => item.id === sharedPost.id)
              ? current
              : [...current, sharedPost]);
          }
        }
      })
      .catch((lookupError) => {
        console.info('Shared post is unavailable or not visible:', lookupError.code || lookupError.message);
      })
      .finally(() => {
        if (active) setSharedPostLookupDone(true);
      });
    return () => { active = false; };
  }, [sharedPostId, user?.uid, feedLoading, posts, blockedUserIds]);

  const observedPosts = useMemo(() => {
    const unique = new Map();
    [...posts, ...savedPostItems].forEach((item) => unique.set(item.id, item));
    return [...unique.values()];
  }, [posts, savedPostItems]);

  // LOAD LIKES
  // Keep blocked members out of visible reaction identities and aggregates.
  // Firestore still delivers the underlying documents; this is a UI privacy filter.
  useEffect(() => {
    if (!user || blockListsLoadedUid !== user.uid) {
      setPostLikes({});
      setLikeErrors({});
      return undefined;
    }

    const blockedIds = new Set(blockedUserIds);
    const unsubscribers = observedPosts.map((item) => {
      const likesRef = collection(db, 'posts', item.id, 'likes');

      return onSnapshot(
        likesRef,
        (snapshot) => {
          const visibleLikes = filterBlockedActors(
            snapshot.docs.map((like) => ({ ...like.data(), id: like.id })),
            blockedIds
          );
          const myLike = visibleLikes.find((like) => like.id === user.uid);
          setPostLikes((previous) => ({
            ...previous,
            [item.id]: {
              count: visibleLikes.length,
              likedByMe: Boolean(myLike),
              myReaction: myLike?.reaction || '👍',
              reactionCounts: visibleLikes.reduce((counts, like) => {
                const reaction = like.reaction || '👍';
                counts[reaction] = (counts[reaction] || 0) + 1;
                return counts;
              }, {})
            }
          }));
          setLikeErrors((previous) => ({ ...previous, [item.id]: '' }));
        },
        (err) => {
          console.error('Likes error:', err);
          const reason = err?.code ? ` (${err.code})` : '';
          setLikeErrors((previous) => ({
            ...previous,
            [item.id]: `Reactions could not be loaded${reason}. Check this post's visibility and your account access.`
          }));
        }
      );
    });

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [observedPosts, user, blockedUserIds, blockListsLoadedUid]);

  useEffect(() => {
    commentHasLoadedOlderRef.current = {};
    setCommentsByPost({});
    setCommentCursors({});
    setCommentHasMore({});
    setCommentSubmitting({});
    setReactingPostIds({});
  }, [user?.uid]);

  // Keep a bounded live window for each expanded post. Older comments are
  // fetched separately with a stable cursor when the member asks for them.
  useEffect(() => {
    if (!user) return undefined;

    let active = true;
    const expandedPosts = posts.filter((item) => expandedComments[item.id]);
    const unsubscribers = expandedPosts.map((item) => {
      const commentsQuery = query(
        collection(db, 'posts', item.id, 'comments'),
        orderBy('createdAt', 'desc'),
        limit(50)
      );

      return onSnapshot(
        commentsQuery,
        (snapshot) => {
          if (!active) return;
          const loadedComments = snapshot.docs.map((comment) => ({
            id: comment.id,
            ...comment.data()
          }));

          if (!commentHasLoadedOlderRef.current[item.id]) {
            setCommentCursors((previous) => ({
              ...previous,
              [item.id]: snapshot.docs[snapshot.docs.length - 1] || null
            }));
            setCommentHasMore((previous) => ({
              ...previous,
              [item.id]: snapshot.docs.length === 50
            }));
          }

          setCommentsByPost((previous) => {
            const liveComments = loadedComments.sort((a, b) =>
              (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
            );
            if (!commentHasLoadedOlderRef.current[item.id]) {
              return { ...previous, [item.id]: liveComments };
            }
            const liveIds = new Set(liveComments.map((comment) => comment.id));
            const olderComments = (previous[item.id] || []).filter((comment) => !liveIds.has(comment.id));
            return {
              ...previous,
              [item.id]: [...olderComments, ...liveComments].sort((a, b) =>
                (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
              )
            };
          });
          setCommentErrors((previous) => ({ ...previous, [item.id]: '' }));
        },
        (err) => {
          if (!active) return;
          console.error('Comments error:', err);
          setCommentErrors((previous) => ({
            ...previous,
            [item.id]: 'Unable to load comments.'
          }));
        }
      );
    });

    return () => {
      active = false;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [posts, user, expandedComments]);

  async function loadOlderComments(postId) {
    const cursor = commentCursors[postId];
    if (!cursor || !commentHasMore[postId] || commentLoadingOlder[postId]) return;
    setCommentLoadingOlder((previous) => ({ ...previous, [postId]: true }));
    try {
      const olderSnapshot = await getDocs(query(
        collection(db, 'posts', postId, 'comments'),
        orderBy('createdAt', 'desc'),
        startAfter(cursor),
        limit(50)
      ));
      commentHasLoadedOlderRef.current[postId] = true;
      const olderComments = olderSnapshot.docs.map((comment) => ({
        id: comment.id,
        ...comment.data()
      }));
      setCommentsByPost((previous) => {
        const merged = new Map((previous[postId] || []).map((comment) => [comment.id, comment]));
        olderComments.forEach((comment) => merged.set(comment.id, comment));
        return {
          ...previous,
          [postId]: [...merged.values()].sort((a, b) =>
            (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
          )
        };
      });
      setCommentCursors((previous) => ({
        ...previous,
        [postId]: olderSnapshot.docs[olderSnapshot.docs.length - 1] || cursor
      }));
      setCommentHasMore((previous) => ({ ...previous, [postId]: olderSnapshot.docs.length === 50 }));
      setCommentErrors((previous) => ({ ...previous, [postId]: '' }));
    } catch (err) {
      console.error('Load older comments:', err);
      setCommentErrors((previous) => ({ ...previous, [postId]: 'Unable to load older comments. Please try again.' }));
    } finally {
      setCommentLoadingOlder((previous) => ({ ...previous, [postId]: false }));
    }
  }

  // SELECT PHOTO OR VIDEO
  function handleMediaChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');

    if (!isImage && !isVideo) {
      setPostError('Please select an image or video.');
      event.target.value = '';
      return;
    }

    const maxSize = isImage
      ? 5 * 1024 * 1024
      : 50 * 1024 * 1024;

    if (file.size > maxSize) {
      setPostError(
        isImage
          ? 'Image must be 5MB or smaller.'
          : 'Video must be 50MB or smaller.'
      );

      event.target.value = '';
      return;
    }

    setPostError('');
    setMediaFile(file);

    const previewURL = URL.createObjectURL(file);
    setMediaPreview(previewURL);
  }

  // REMOVE SELECTED MEDIA
  function removeMedia() {
    if (mediaPreview) {
      URL.revokeObjectURL(mediaPreview);
    }

    setMediaFile(null);
    setMediaPreview('');

    const input = document.getElementById('post-media-input');

    if (input) input.value = '';
  }

  // SEND A PASSWORD RESET LINK WITHOUT REVEALING WHETHER AN EMAIL IS REGISTERED
  async function handlePasswordReset() {
    setError('');
    setPasswordResetMessage('');

    if (!email.trim()) {
      setError('Enter your account email address first.');
      return;
    }

    try {
      await sendPasswordResetEmail(auth, email.trim());
      setPasswordResetMessage('If a FACEBOOM account exists for that email, a password reset link will be sent. Check your inbox and spam folder.');
    } catch (err) {
      console.error(err);
      if (err.code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (err.code === 'auth/user-not-found') {
        setPasswordResetMessage('If a FACEBOOM account exists for that email, a password reset link will be sent. Check your inbox and spam folder.');
      } else {
        setError('Could not process the reset request. Please check your connection and try again.');
      }
    }
  }

  // SIGN IN OR REGISTER WITH FACEBOOK THROUGH FIREBASE AUTHENTICATION
  async function handleFacebookLogin() {
    if (facebookLoading) return;
    setError('');
    setPasswordResetMessage('');
    setFacebookLoading(true);

    try {
      const provider = new FacebookAuthProvider();
      provider.addScope('email');
      await signInWithPopup(auth, provider);
      // The existing auth listener and profile loader complete account setup.
    } catch (err) {
      console.error('Facebook sign-in failed:', err);
      if (err.code === 'auth/popup-closed-by-user') {
        setError('Facebook sign-in was cancelled before it finished.');
      } else if (err.code === 'auth/popup-blocked') {
        setError('Your browser blocked the Facebook sign-in window. Allow pop-ups for FACEBOOM and try again.');
      } else if (err.code === 'auth/account-exists-with-different-credential') {
        setError('An account already exists with this email. Sign in using your existing method first.');
      } else if (err.code === 'auth/unauthorized-domain') {
        setError('This website domain is not authorized for Firebase sign-in. Add the website domain in Firebase Authentication settings.');
      } else if (err.code === 'auth/operation-not-allowed') {
        setError('Facebook sign-in is not enabled in Firebase Authentication.');
      } else {
        setError('Facebook sign-in could not be completed. Please try again.');
      }
    } finally {
      setFacebookLoading(false);
    }
  }

  // LINK FACEBOOK TO THE CURRENT FACEBOOM ACCOUNT WITHOUT CREATING A SECOND ACCOUNT
  async function handleLinkFacebook() {
    if (!user || facebookLinking) return;
    setFacebookLinkError('');
    setFacebookLinkMessage('');
    setFacebookLinking(true);
    try {
      const provider = new FacebookAuthProvider();
      provider.addScope('email');
      const result = await linkWithPopup(user, provider);
      setUser(result.user);
      setFacebookLinkMessage('Your Facebook account is now connected to this FACEBOOM account. You can use either login method.');
    } catch (err) {
      console.error('Facebook account linking failed:', err);
      if (err.code === 'auth/popup-closed-by-user') {
        setFacebookLinkError('Facebook connection was cancelled before it finished.');
      } else if (err.code === 'auth/credential-already-in-use' || err.code === 'auth/email-already-in-use') {
        setFacebookLinkError('This Facebook account is already connected to another FACEBOOM account. Contact support before trying to combine accounts.');
      } else if (err.code === 'auth/provider-already-linked') {
        setFacebookLinkMessage('A Facebook account is already connected to this FACEBOOM account.');
      } else if (err.code === 'auth/popup-blocked') {
        setFacebookLinkError('Your browser blocked the Facebook window. Allow pop-ups for FACEBOOM and try again.');
      } else {
        setFacebookLinkError('Could not connect Facebook. Please try again.');
      }
    } finally {
      setFacebookLinking(false);
    }
  }

  // REGISTER OR LOG IN
  async function handleAuth(event) {
    event.preventDefault();
    setError('');
    let newlyCreatedUser = null;

    try {
      if (!email.trim() || !password) {
        setError('Please enter your email and password.');
        return;
      }

      if (registering) {
        if (!fullName.trim() || !country.trim()) {
          setError('Please enter your full name and country.');
          return;
        }

        if (password.length < 6) {
          setError('Password must contain at least 6 characters.');
          return;
        }

        const username = fullName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '') || ('user_' + Date.now().toString(36));

        const usernameMatches = await getDocs(
          query(collection(db, 'publicProfiles'), where('username', '==', username))
        );
        if (!usernameMatches.empty) {
          setError('That username is already taken. Please choose a different full name or username.');
          return;
        }

        const result = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        newlyCreatedUser = result.user;

        const newProfile = {
          fullName: fullName.trim(),
          username,
          country: country.trim(),
          bio: '',
          photoURL: '',
          coverPhotoURL: ''
        };

        await runTransaction(db, async (transaction) => {
          const claimRef = doc(db, 'usernameClaims', username);
          const claimSnapshot = await transaction.get(claimRef);
          if (claimSnapshot.exists() && claimSnapshot.data().uid !== result.user.uid) {
            throw new Error('That username is already taken. Please choose another one.');
          }
          transaction.set(claimRef, {
            uid: result.user.uid,
            createdAt: serverTimestamp()
          });
          transaction.set(doc(db, 'users', result.user.uid), {
            ...newProfile,
            invitedBy: new URLSearchParams(window.location.search).get('invite') || '',
            email: result.user.email,
            accountStatus: 'active',
            createdAt: new Date().toISOString()
          });
          transaction.set(doc(db, 'publicProfiles', result.user.uid), {
            uid: result.user.uid,
            fullName: newProfile.fullName,
            username: newProfile.username,
            photoURL: newProfile.photoURL,
            coverPhotoURL: newProfile.coverPhotoURL,
            updatedAt: serverTimestamp()
          });
        });

        // Encourage verification for new email/password accounts without
        // blocking registration or existing members during this staged rollout.
        try {
          await sendEmailVerification(result.user);
          setEmailVerificationMessage('A verification link has been sent to your email address. You can use FACEBOOM while you verify it.');
        } catch (verificationError) {
          console.warn('Could not send signup verification email:', verificationError);
          setEmailVerificationMessage('Your account was created, but we could not send the verification email. Use the resend option in your account.');
        }
      } else {
        await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
      }

    } catch (err) {
      console.error(err);

      let registrationCleanupFailed = false;
      if (newlyCreatedUser) {
        try {
          // Firestore transactions are atomic. Check whether the profile commit
          // succeeded before deleting the newly-created Firebase Auth account.
          const profileSnapshot = await getDoc(doc(db, 'users', newlyCreatedUser.uid));
          if (!profileSnapshot.exists()) {
            await deleteUser(newlyCreatedUser);
          }
        } catch (cleanupError) {
          registrationCleanupFailed = true;
          console.error('Registration recovery failed:', cleanupError);
        }
      }

      if (registrationCleanupFailed) {
        setError('Your account setup could not be confirmed. Please contact faceboom.support@gmail.com before trying to register again.');
      } else if (err.code === 'auth/email-already-in-use') {
        setError('This email is already registered. Please log in.');
      } else if (err.code === 'auth/invalid-credential') {
        setError('Incorrect email or password.');
      } else if (err.code === 'auth/weak-password') {
        setError('Password must contain at least 6 characters.');
      } else if (err.code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else {
        setError(err.message);
      }
    }
  }

  async function submitAppeal(event) {
    event.preventDefault();
    const reason = appealText.trim();
    if (!user || reason.length < 10 || appealBusy) return;
    setAppealBusy(true);
    setAppealMessage('');
    try {
      const accountSnapshot = await getDoc(doc(db, 'moderationAccounts', user.uid));
      const challengedActionId = accountSnapshot.exists()
        ? accountSnapshot.data().moderationActionId
        : '';
      if (typeof challengedActionId !== 'string' || !challengedActionId) {
        throw new Error('Your current moderation decision could not be verified. Please contact FACEBOOM support.');
      }
      const appealRef = doc(db, 'moderationAppeals', `appeal_${challengedActionId}`);
      const existingAppeal = await getDoc(appealRef);
      if (existingAppeal.exists()) {
        setAppealMessage('You have already submitted an appeal for this moderation decision.');
        return;
      }
      await setDoc(appealRef, {
        uid: user.uid,
        challengedActionId,
        reason: reason.slice(0, 2000),
        status: 'open',
        moderatorNote: null,
        createdAt: serverTimestamp()
      });
      setAppealText('');
      setAppealMessage('Your appeal has been submitted for moderator review.');
    } catch (err) {
      console.error('Appeal submission failed:', err);
      setAppealMessage(err.message === 'Your current moderation decision could not be verified. Please contact FACEBOOM support.'
        ? err.message
        : 'Unable to submit your appeal. Please try again.');
    } finally {
      setAppealBusy(false);
    }
  }

  async function resendVerificationEmail() {
    if (!user || emailVerificationBusy) return;
    setEmailVerificationBusy(true);
    setEmailVerificationMessage('');
    try {
      await reload(user);
      if (auth.currentUser?.emailVerified) {
        setUser(auth.currentUser);
        setEmailVerificationMessage('Your email address is verified. Thank you.');
        return;
      }
      await sendEmailVerification(auth.currentUser || user);
      setEmailVerificationMessage('A new verification link has been sent. Check your inbox and spam folder.');
    } catch (verificationError) {
      console.error('Email verification resend failed:', verificationError);
      setEmailVerificationMessage('We could not send the verification email right now. Please try again later.');
    } finally {
      setEmailVerificationBusy(false);
    }
  }

  // LOG OUT
  async function handleLogout() {
    try {
      await signOut(auth);
      setShowProfile(false);
      setShowNotifications(false);
      setShowWallet(false);
      setShowFriends(false);
      setShowMessages(false);
      setShowSettings(false);
      setShowModerator(false);
      setEditingProfile(false);
    } catch (err) {
      console.error(err);
    }
  }

  // CREATE POST WITH OPTIONAL PHOTO OR VIDEO
  async function createPost() {
    if (!post.trim() && !mediaFile) {
      setPostError('Write something or select a photo/video.');
      return;
    }

    setPostError('');
    setUploading(true);

    try {
      const privacySnapshot = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
      const audience = privacySnapshot.exists()
        ? (privacySnapshot.data().futurePosts || 'Public')
        : 'Public';
      let uploadedMedia = null;

      if (mediaFile) {
        uploadedMedia = await uploadToCloudinary(mediaFile);
      }

      const newPost = {
        authorId: user.uid,
        authorName: profile.fullName || user.email,
        authorUsername: profile.username || '',
        authorPhotoURL: profile.photoURL || '',
        text: post.trim(),
        audience,
        createdAt: serverTimestamp()
      };

      if (uploadedMedia) {
        newPost.mediaUrl = uploadedMedia.url;
        newPost.mediaType = uploadedMedia.type;
        newPost.mediaPublicId = uploadedMedia.publicId;
      }

      await addDoc(collection(db, 'posts'), newPost);

      setPost('');
      removeMedia();

    } catch (err) {
      console.error('Post upload error:', err);
      setPostError(err.message || 'Unable to publish your post.');
    } finally {
      setUploading(false);
    }
  }

  // Record a post impression only after its card is actually visible on screen.
  // One receipt per member/post prevents refreshes and repeat scrolling from
  // generating duplicate view alerts.
  async function recordPostView(postItem) {
    if (!user?.uid || !postItem?.id || !postItem.authorId || postItem.authorId === user.uid) return;
    const viewRef = doc(db, 'posts', postItem.id, 'views', user.uid);
    const notificationRef = doc(collection(db, 'users', postItem.authorId, 'notifications'));
    const viewData = {
      userId: user.uid,
      userName: profile.fullName || user.displayName || 'FACEBOOM member',
      username: profile.username || '',
      photoURL: profile.photoURL || user.photoURL || '',
      viewedAt: serverTimestamp()
    };
    try {
      let createdView = false;
      await runTransaction(db, async (transaction) => {
        const existingView = await transaction.get(viewRef);
        if (existingView.exists()) {
          createdView = false;
          return;
        }
        transaction.set(viewRef, viewData);
        createdView = true;
      });
      // The view receipt is the primary record. Notification delivery is
      // independent and best-effort, so transient alert failures cannot erase it.
      if (createdView) {
        try {
          await setDoc(notificationRef, {
            type: 'post_view', actorUid: user.uid, recipientUid: postItem.authorId,
            actorName: profile.fullName || 'FACEBOOM Member', actorUsername: profile.username || '',
            postId: postItem.id, createdAt: serverTimestamp(), readAt: null
          });
        } catch (notificationError) {
          console.info('Post view saved; its notification was not delivered.', notificationError);
        }
      }
    } catch (viewError) {
      console.error('Record post view:', viewError);
    }
  }

  function observePostCard(node, postItem) {
    const postId = postItem?.id;
    if (!postId) return;
    const existingObserver = postViewObserversRef.current.get(postId);
    if (!node) {
      existingObserver?.disconnect();
      postViewObserversRef.current.delete(postId);
      return;
    }
    if (viewedPostIdsRef.current.has(postId) || existingObserver) return;
    if (typeof IntersectionObserver === 'undefined') {
      viewedPostIdsRef.current.add(postId);
      recordPostView(postItem);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) return;
      viewedPostIdsRef.current.add(postId);
      observer.disconnect();
      postViewObserversRef.current.delete(postId);
      recordPostView(postItem);
    }, { threshold: [0.5] });
    postViewObserversRef.current.set(postId, observer);
    observer.observe(node);
  }

  // Add, change, or remove a Facebook-style reaction.
  // and its notification are committed together; changing an existing
  // reaction updates only the member's own reaction field.
  async function reactToPost(postId, reaction) {
    const allowedReactions = ['👍', '❤️', '🥰', '😂', '😮', '😢', '😡'];
    if (!user?.uid || !allowedReactions.includes(reaction) || reactingPostIds[postId]) return;
    setLikeErrors((previous) => ({ ...previous, [postId]: '' }));
    setReactingPostIds((previous) => ({ ...previous, [postId]: true }));
    try {
      const likeRef = doc(db, 'posts', postId, 'likes', user.uid);
      const existingLike = await getDoc(likeRef);
      if (existingLike.exists()) {
        const currentReaction = existingLike.data().reaction || '👍';
        if (currentReaction === reaction) await deleteDoc(likeRef);
        else await updateDoc(likeRef, { reaction, userId: user.uid });
        setReactionMenuPostId('');
        return;
      }

      const postSnapshot = await getDoc(doc(db, 'posts', postId));
      if (!postSnapshot.exists()) throw new Error('This post is no longer available.');
      const postData = postSnapshot.data();
      const likeData = { userId: user.uid, reaction, createdAt: serverTimestamp() };
      // Commit the reaction first. Alerts are best-effort and cannot block a like.
      await setDoc(likeRef, likeData);
      setReactionMenuPostId('');
      if (postData.authorId && postData.authorId !== user.uid) {
        const notificationRef = doc(collection(db, 'users', postData.authorId, 'notifications'));
        try {
          await setDoc(notificationRef, {
            type: 'post_like',
            actorUid: user.uid,
            recipientUid: postData.authorId,
            actorName: profile.fullName || 'FACEBOOM Member',
            actorUsername: profile.username || '',
            postId,
            createdAt: serverTimestamp(),
            readAt: null
          });
        } catch (notificationError) {
          console.info('Reaction saved; its notification was not delivered.', notificationError);
        }
      }
    } catch (err) {
      console.error('Like error:', err);
      const message = err?.code === 'permission-denied'
        ? 'FACEBOOM could not save this reaction because access was denied. Check the post audience and your account status.'
        : 'Unable to update your reaction. ' + (err?.message || 'Please check your connection and try again.');
      setLikeErrors((previous) => ({ ...previous, [postId]: message }));
      setFeedError(message);
    } finally {
      setReactingPostIds((previous) => ({ ...previous, [postId]: false }));
    }
  }

  // Save or remove a post from this member's private bookmarks.
  async function toggleSavedPost(postItem) {
    if (!user || !postItem?.id) return;
    const savedRef = doc(db, 'users', user.uid, 'savedPosts', postItem.id);
    try {
      if (savedPostIds.includes(postItem.id)) {
        await deleteDoc(savedRef);
      } else {
        await setDoc(savedRef, {
          postId: postItem.id,
          authorId: postItem.authorId || '',
          savedAt: serverTimestamp()
        });
      }
    } catch (err) {
      console.error('Save post error:', err);
      setFeedError('Unable to update your saved posts. Please try again.');
    }
  }

  // Repost only a public source post. The repost stores a reference to the
  // original so deleted or newly private content cannot persist as a copy.
  async function repostPost(postItem) {
    if (!user || !postItem?.id || repostingPostId) return;
    setRepostingPostId(postItem.id);
    setFeedError('');
    try {
      const sourceSnapshot = await getDoc(doc(db, 'posts', postItem.id));
      if (!sourceSnapshot.exists()) throw new Error('This original post is no longer available.');
      const source = sourceSnapshot.data();
      if (source.audience !== 'Public') {
        throw new Error('Only public posts can be reposted at this time.');
      }

      const privacySnapshot = await getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'));
      const audience = privacySnapshot.exists()
        ? (privacySnapshot.data().futurePosts || 'Public')
        : 'Public';
      const sharedPost = { postId: postItem.id };

      await addDoc(collection(db, 'posts'), {
        authorId: user.uid,
        authorName: profile.fullName || user.email,
        authorUsername: profile.username || '',
        authorPhotoURL: profile.photoURL || '',
        text: repostMessage.trim(),
        audience,
        createdAt: serverTimestamp(),
        sharedPost
      });
      setRepostComposerId('');
      setRepostMessage('');
    } catch (err) {
      console.error('Repost error:', err);
      setFeedError(err.message || 'Unable to repost this post. Please try again.');
    } finally {
      setRepostingPostId('');
    }
  }

  // ADD COMMENT. When appropriate, the comment and its notification are
  // committed atomically so Firestore can verify the notification's source.
  async function addComment(postId, parentCommentId = '') {
    const commentText = (parentCommentId
      ? (replyInputs[postId]?.[parentCommentId] || '')
      : (commentInputs[postId] || '')).trim();

    if (commentSubmitting[postId]) return;
    if (!commentText) {
      setCommentErrors((previous) => ({ ...previous, [postId]: 'Please write a comment first.' }));
      return;
    }
    if (commentText.length > 2000) {
      setCommentErrors((previous) => ({ ...previous, [postId]: 'Your comment cannot exceed 2,000 characters.' }));
      return;
    }

    if (!user?.uid) {
      setCommentErrors((previous) => ({ ...previous, [postId]: 'Please sign in to comment.' }));
      return;
    }
    setCommentErrors((previous) => ({ ...previous, [postId]: '' }));
    setCommentSubmitting((previous) => ({ ...previous, [postId]: true }));
    try {
      const postSnapshot = await getDoc(doc(db, 'posts', postId));
      if (!postSnapshot.exists()) throw new Error('This post is no longer available.');
      const commentedPost = { id: postSnapshot.id, ...postSnapshot.data() };
      if (parentCommentId) {
        const parent = (commentsByPost[postId] || []).find((comment) => comment.id === parentCommentId);
        if (!parent || parent.parentCommentId) throw new Error('Replies can only be added to a top-level comment.');
      }
      const commentData = {
        authorId: user.uid,
        authorName: (profile.fullName || user.displayName || user.email || 'FACEBOOM Member').slice(0, 120),
        authorUsername: (profile.username || '').slice(0, 40),
        text: commentText,
        createdAt: serverTimestamp(),
        ...(parentCommentId ? { parentCommentId } : {})
      };
      // addDoc writes the comment directly to the post's comments collection.
      // Keep notification delivery separate so an alert failure never blocks it.
      const commentRef = await addDoc(collection(db, 'posts', postId, 'comments'), commentData);
      // Render the confirmed write immediately instead of waiting for the
      // realtime listener to deliver its next snapshot. Merge by ID so a
      // snapshot that arrives first cannot create a duplicate comment.
      const savedComment = { id: commentRef.id, ...commentData, createdAt: new Date() };
      setCommentsByPost((previous) => {
        const current = previous[postId] || [];
        if (current.some((comment) => comment.id === commentRef.id)) return previous;
        return { ...previous, [postId]: [savedComment, ...current] };
      });
      if (commentedPost.authorId && commentedPost.authorId !== user.uid) {
        const notificationRef = doc(collection(db, 'users', commentedPost.authorId, 'notifications'));
        try {
          await setDoc(notificationRef, {
            type: 'post_comment',
            actorUid: user.uid,
            recipientUid: commentedPost.authorId,
            actorName: profile.fullName || 'FACEBOOM Member',
            actorUsername: profile.username || '',
            postId,
            commentId: commentRef.id,
            createdAt: serverTimestamp(),
            readAt: null
          });
        } catch (notificationError) {
          // A notification is secondary; keep the successfully saved comment.
          console.info('Comment saved; its notification was not delivered.', notificationError);
        }
      }

      if (parentCommentId) {
        setReplyInputs((previous) => ({
          ...previous,
          [postId]: { ...(previous[postId] || {}), [parentCommentId]: '' }
        }));
        setReplyingToCommentId('');
      } else {
        setCommentInputs((previous) => ({ ...previous, [postId]: '' }));
      }
    } catch (err) {
      console.error('Comment error:', err);
      setCommentErrors((previous) => ({
        ...previous,
        [postId]: err?.code === 'permission-denied'
          ? 'FACEBOOM could not save this comment because access was denied. Check the post audience and your account status.'
          : 'Unable to publish your comment. ' + (err?.message || 'Please check your connection and try again.')
      }));
    } finally {
      setCommentSubmitting((previous) => ({ ...previous, [postId]: false }));
    }
  }

  // Edit only the text of a comment owned by the signed-in member.
  async function saveCommentEdit(postId, commentId) {
    const text = editingCommentText.trim();
    if (!text) {
      setCommentErrors((previous) => ({ ...previous, [postId]: 'A comment cannot be empty.' }));
      return;
    }
    if (text.length > 2000 || savingCommentEdit) return;
    setSavingCommentEdit(true);
    setCommentErrors((previous) => ({ ...previous, [postId]: '' }));
    try {
      await updateDoc(doc(db, 'posts', postId, 'comments', commentId), {
        text,
        editedAt: serverTimestamp()
      });
      setCommentsByPost((previous) => ({
        ...previous,
        [postId]: (previous[postId] || []).map((comment) =>
          comment.id === commentId ? { ...comment, text, editedAt: new Date() } : comment
        )
      }));
      setEditingCommentId('');
      setEditingCommentText('');
    } catch (err) {
      console.error('Edit comment error:', err);
      setCommentErrors((previous) => ({ ...previous, [postId]: 'Unable to save your comment edit. Please try again.' }));
    } finally {
      setSavingCommentEdit(false);
    }
  }

  // DELETE YOUR OWN COMMENT
  async function deleteComment(postId, commentId) {
    const confirmed = window.confirm(
      'Are you sure you want to delete this comment?'
    );

    if (!confirmed) return;

    try {
      await deleteDoc(
        doc(db, 'posts', postId, 'comments', commentId)
      );
      setCommentsByPost((previous) => ({
        ...previous,
        [postId]: (previous[postId] || []).filter((comment) =>
          comment.id !== commentId && comment.parentCommentId !== commentId
        )
      }));
    } catch (err) {
      console.error('Delete comment error:', err);

      setCommentErrors((previous) => ({
        ...previous,
        [postId]: 'Unable to delete this comment.'
      }));
    }
  }

  // Edit only the text of a post owned by the signed-in member.
  async function savePostEdit(item) {
    const text = editingPostText.trim();
    if (!text && !item.mediaUrl) {
      setFeedError('A post must contain text or media.');
      return;
    }
    if (text.length > 5000 || savingPostEdit) return;
    setSavingPostEdit(true);
    setFeedError('');
    try {
      await updateDoc(doc(db, 'posts', item.id), {
        text,
        editedAt: serverTimestamp()
      });
      setEditingPostId('');
      setEditingPostText('');
    } catch (err) {
      console.error('Edit post error:', err);
      setFeedError('Unable to save your post edit. Please try again.');
    } finally {
      setSavingPostEdit(false);
    }
  }

  // DELETE YOUR OWN POST
  async function deletePost(postId) {
    const confirmed = window.confirm(
      'Are you sure you want to delete this post?'
    );

    if (!confirmed) return;

    try {
      await deleteDoc(doc(db, 'posts', postId));
    } catch (err) {
      console.error(err);
      setFeedError('Unable to delete this post.');
    }
  }

  // Let members grab and move the image itself; sliders remain available for precise adjustments.
  function updateImageCropFromPointer(event, imageType) {
    if (event.type === 'pointerdown') {
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (event.buttons !== 1) return;

    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const deltaX = (event.movementX / bounds.width) * 100;
    const deltaY = (event.movementY / bounds.height) * 100;
    if (imageType === 'profile') {
      setProfileCropX((currentX) => getDraggedCropPosition(currentX, 50, deltaX, 0).x);
      setProfileCropY((currentY) => getDraggedCropPosition(50, currentY, 0, deltaY).y);
    } else {
      setCoverCropX((currentX) => getDraggedCropPosition(currentX, 50, deltaX, 0).x);
      setCoverCropY((currentY) => getDraggedCropPosition(50, currentY, 0, deltaY).y);
    }
  }

  // SELECT PROFILE OR COVER IMAGE
  function handleProfileImageChange(event, imageType) {
    const file = event.target.files?.[0];
    if (!file) return;

    // Clear the native input after capturing the File so selecting the same
    // image again (after canceling or a failed upload) still fires onChange.
    event.target.value = '';

    if (!file.type.startsWith('image/')) {
      setProfileError('Please choose an image file.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setProfileError('Profile and cover images must be 5MB or smaller.');
      return;
    }

    setProfileError('');
    const preview = URL.createObjectURL(file);

    if (imageType === 'profile') {
      if (profilePhotoPreview) URL.revokeObjectURL(profilePhotoPreview);
      setProfilePhotoFile(file);
      setProfilePhotoPreview(preview);
      setProfileCropX(50);
      setProfileCropY(50);
      setProfileCropZoom(1);
    } else {
      if (coverPhotoPreview) URL.revokeObjectURL(coverPhotoPreview);
      setCoverPhotoFile(file);
      setCoverPhotoPreview(preview);
      setCoverCropX(50);
      setCoverCropY(50);
      setCoverCropZoom(1);
    }
  }

  function clearProfileImageSelections() {
    if (profilePhotoPreview) URL.revokeObjectURL(profilePhotoPreview);
    if (coverPhotoPreview) URL.revokeObjectURL(coverPhotoPreview);
    setProfilePhotoFile(null);
    setProfilePhotoPreview('');
    setCoverPhotoFile(null);
    setCoverPhotoPreview('');
  }

  function cancelProfileEdit() {
    if (savedProfile) setProfile(savedProfile);
    clearProfileImageSelections();
    setProfileError('');
    setEditingProfile(false);
  }

  // SAVE PROFILE
  async function saveProfile(event) {
    event.preventDefault();

    setProfileMessage('');
    setProfileError('');

    if (
      !profile.fullName.trim() ||
      !profile.username.trim() ||
      !profile.country.trim()
    ) {
      setProfileError('Please complete your name, username and country.');
      return;
    }

    const cleanedUsername = profile.username
      .trim()
      .toLowerCase()
      .replace(/^@/, '')
      .replace(/[^a-z0-9_]/g, '');

    if (!cleanedUsername) {
      setProfileError('Please enter a valid username.');
      return;
    }

    setSavingProfile(true);
    let profileSaveStage = 'preparing profile data';

    try {
      // Check username availability before uploading media so a known
      // username conflict does not create unused Cloudinary assets.
      profileSaveStage = 'checking username availability';
      const matchingProfiles = await getDocs(
        query(collection(db, 'publicProfiles'), where('username', '==', cleanedUsername))
      );
      const otherProfile = matchingProfiles.docs.find((item) => item.id !== user.uid);
      if (otherProfile) {
        throw new Error('That username is already taken. Please choose another one.');
      }

      let uploadedPhoto = null;
      let uploadedCover = null;

      if (profilePhotoFile) {
        profileSaveStage = 'uploading profile picture';
        const croppedPhoto = await cropProfileImage(profilePhotoFile, 1, profileCropX, profileCropY, profileCropZoom);
        uploadedPhoto = await uploadToCloudinary(croppedPhoto);
      }

      if (coverPhotoFile) {
        profileSaveStage = 'uploading cover photo';
        const croppedCover = await cropProfileImage(coverPhotoFile, 2.63, coverCropX, coverCropY, coverCropZoom);
        uploadedCover = await uploadToCloudinary(croppedCover);
      }

      const profileMedia = mergeProfileMedia({
        photoURL: profile.photoURL,
        photoPublicId: profile.photoPublicId,
        coverPhotoURL: profile.coverPhotoURL,
        coverPhotoPublicId: profile.coverPhotoPublicId,
        uploadedPhoto,
        uploadedCover
      });

      const updatedProfile = {
        fullName: profile.fullName.trim(),
        username: cleanedUsername,
        country: profile.country.trim(),
        gender: ['Male', 'Female', 'Prefer not to say'].includes(profile.gender) ? profile.gender : '',
        bio: profile.bio.trim(),
        ...profileMedia,
        updatedAt: new Date().toISOString()
      };

      // The transaction below rechecks the authoritative username claim
      // atomically, protecting against another member claiming it meanwhile.
      profileSaveStage = 'saving username and profile records';
      await runTransaction(db, async (transaction) => {
        profileSaveStage = 'checking username claim';
        const newClaimRef = doc(db, 'usernameClaims', updatedProfile.username);
        const newClaim = await transaction.get(newClaimRef);
        if (newClaim.exists() && newClaim.data().uid !== user.uid) {
          throw new Error('That username is already taken. Please choose another one.');
        }

        const previousUsername = (savedProfile?.username || '').trim().toLowerCase();
        profileSaveStage = 'reading profile privacy settings';
        const privacyRef = doc(db, 'users', user.uid, 'settings', 'privacy');
        const privacySnapshot = await transaction.get(privacyRef);
        const profileAudience = privacySnapshot.exists()
          ? (privacySnapshot.data().profileDetails || 'Public')
          : 'Public';
        let oldClaim = null;
        let oldClaimRef = null;
        if (previousUsername && previousUsername !== updatedProfile.username) {
          profileSaveStage = 'checking previous username claim';
          oldClaimRef = doc(db, 'usernameClaims', previousUsername);
          oldClaim = await transaction.get(oldClaimRef);
        }

        profileSaveStage = 'writing profile documents';
        transaction.set(newClaimRef, {
          uid: user.uid,
          createdAt: newClaim.exists() ? (newClaim.data().createdAt || serverTimestamp()) : serverTimestamp()
        });
        if (oldClaim?.exists() && oldClaim.data().uid === user.uid) {
          transaction.delete(oldClaimRef);
        }

        transaction.set(doc(db, 'users', user.uid), updatedProfile, { merge: true });
        transaction.set(doc(db, 'publicProfiles', user.uid), {
          uid: user.uid,
          fullName: updatedProfile.fullName,
          username: updatedProfile.username,
          photoURL: updatedProfile.photoURL,
          coverPhotoURL: updatedProfile.coverPhotoURL,
          updatedAt: serverTimestamp()
        });
        transaction.set(doc(db, 'profileDetails', user.uid), {
          country: updatedProfile.country,
          gender: updatedProfile.gender,
          bio: updatedProfile.bio,
          audience: profileAudience,
          updatedAt: serverTimestamp()
        });
      });

      profileSaveStage = 'updating the profile screen';
      setProfile(updatedProfile);
      setSavedProfile(updatedProfile);
      clearProfileImageSelections();
      setEditingProfile(false);
      setProfileMessage('Your profile has been saved successfully.');

    } catch (err) {
      console.error(`Profile save error during stage: ${profileSaveStage}`, err);
      setProfileError(err.message || 'Unable to save your profile. Please try again.');
    } finally {
      setSavingProfile(false);
    }
  }

  // Open a member profile from any clickable author/member identity.
  async function openMemberProfile(profileUid) {
    if (!profileUid || !user?.uid) return;
    if (profileUid === user.uid) {
      setSharedProfile(null);
      setSharedProfileError('');
      setShowProfile(true);
      setShowSettings(false);
      setShowNotifications(false);
      setShowWallet(false);
      setShowFriends(false);
      setShowMessages(false);
      setShowModerator(false);
      setShowLive(false);
      setShowSavedPosts(false);
      window.history.replaceState({}, '', window.location.pathname);
      return;
    }
    if (blockListsLoadedUid !== user.uid) {
      setSharedProfileError('Please wait while your privacy settings are checked.');
      return;
    }
    if (blockedUserIds.includes(profileUid)) {
      setSharedProfileError('This profile is not available.');
      return;
    }

    setShowProfile(false);
    setShowSettings(false);
    setShowNotifications(false);
    setShowWallet(false);
    setShowFriends(false);
    setShowMessages(false);
    setShowModerator(false);
    setShowLive(false);
    setShowSavedPosts(false);
    setSharedProfile(null);
    setSharedProfileLoading(true);
    setSharedProfileError('');
    window.history.replaceState({}, '', `${window.location.pathname}?profile=${encodeURIComponent(profileUid)}`);
    try {
      const profileSnapshot = await getDoc(doc(db, 'publicProfiles', profileUid));
      if (!profileSnapshot.exists()) throw new Error('This member profile is not available.');
      let visibleDetails = {};
      try {
        const detailsSnapshot = await getDoc(doc(db, 'profileDetails', profileUid));
        if (detailsSnapshot.exists()) {
          const details = detailsSnapshot.data();
          visibleDetails = { country: details.country || '', bio: details.bio || '' };
        }
      } catch {
        // Public profile identity remains available when optional details are private.
      }
      setSharedProfile({ uid: profileUid, ...profileSnapshot.data(), ...visibleDetails });
    } catch (error) {
      console.error('Open member profile:', error);
      setSharedProfileError(error.message || 'Unable to open this profile right now.');
      window.history.replaceState({}, '', window.location.pathname);
    } finally {
      setSharedProfileLoading(false);
    }
  }

  // Open the content associated with a notification after marking it read.
  async function openNotification(item) {
    if (!item) return;
    setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
    setShowNotifications(false); setShowWallet(false); setShowFriends(false);
    setShowMessages(false); setShowModerator(false); setShowLive(false);
    setShowSavedPosts(false); setSharedProfile(null); setSharedProfileError('');
    setSharedPostId(''); setPendingStoryId('');

    if ((item.type === 'post_like' || item.type === 'post_comment' || item.type === 'post_view') && item.postId) {
      setSharedPostId(item.postId); setFeedFilter('all'); setFeedSearch('');
      window.history.replaceState({}, '', `${window.location.pathname}?post=${encodeURIComponent(item.postId)}`);
      return;
    }
    if ((item.type === 'story_reaction' || item.type === 'story_reply' || item.type === 'story_view' || item.type === 'story') && item.storyId) {
      setPendingStoryId(item.storyId);
      window.history.replaceState({}, '', window.location.pathname);
      return;
    }
    if (item.type === 'message') {
      setPendingConversationId(item.conversationId || '');
      setShowMessages(true);
      return;
    }
    if (item.type === 'friend_request' || item.type === 'friend_accept') { setShowFriends(true); return; }
    if (item.actorUid) {
      if (item.actorUid === user.uid) { setShowProfile(true); return; }
      setSharedProfileLoading(true); setSharedProfileError('');
      try {
        const profileSnapshot = await getDoc(doc(db, 'publicProfiles', item.actorUid));
        if (!profileSnapshot.exists()) { setSharedProfileError('This member profile is not available.'); return; }
        let visibleDetails = {};
        try {
          const detailsSnapshot = await getDoc(doc(db, 'profileDetails', item.actorUid));
          if (detailsSnapshot.exists()) {
            const details = detailsSnapshot.data();
            visibleDetails = { country: details.country || '', bio: details.bio || '' };
          }
        } catch { /* Private details remain hidden when profile settings restrict them. */ }
        setSharedProfile({ uid: item.actorUid, ...profileSnapshot.data(), ...visibleDetails });
        window.history.replaceState({}, '', `${window.location.pathname}?profile=${encodeURIComponent(item.actorUid)}`);
      } catch (openError) {
        console.error('Open notification profile:', openError);
        setSharedProfileError('This member profile could not be opened.');
      } finally { setSharedProfileLoading(false); }
    } else { setShowFriends(true); }
  }
  // FORMAT DATE
  function formatDate(timestamp) {
    if (!timestamp) return 'Just now';

    const date = timestamp.toDate
      ? timestamp.toDate()
      : new Date(timestamp);

    return date.toLocaleString();
  }

  // LOADING SCREEN
  if (loading) {
    return (
      <div style={centerStyle}>
        <h2>FACEBOOM</h2>
        <p>Loading...</p>
      </div>
    );
  }

  // Public ⓘ  Guidelines page is available before and after sign-in.
  if (!user && showGuidelines) {
    return <CommunityGuidelines onBack={() => setShowGuidelines(false)} />;
  }

  // LOGIN AND REGISTRATION
  if (!user) {
    return (
      <div className="fb-auth-page" style={authPageStyle}>
        <div className="fb-auth-card" style={authCardStyle}>
          <h1 style={{ color: '#1877f2' }}>FACEBOOM</h1>

          <p>Connect with friends and the world around you.</p>

          <button type="button" style={switchButtonStyle} onClick={() => setShowGuidelines(true)}>
            Read FACEBOOM Community Guidelines
          </button>

          {new URLSearchParams(window.location.search).get('invite') && (
            <p style={{ background: '#eef5ff', borderRadius: 8, padding: 12, color: '#174ea6' }}>
              You have been invited to join FACEBOOM. Create your free account to connect with friends.
            </p>
          )}

          <h2>{registering ? 'Create Your Account' : 'Welcome Back'}</h2>

          <form onSubmit={handleAuth}>
            {registering && (
              <>
                <input
                  style={inputStyle}
                  type="text"
                  placeholder="Full Name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />

                <CountrySearchSelect id="registration-country" value={country} onChange={setCountry} />
              </>
            )}

            <input
              style={inputStyle}
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />

            <input
              style={inputStyle}
              type={showPassword ? 'text' : 'password'}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              style={{ ...switchButtonStyle, display: 'block', margin: '-4px 0 12px auto' }}>
              {showPassword ? 'Hide password' : 'Show password'}
            </button>

            {!registering && (
              <button
                type="button"
                style={{ ...switchButtonStyle, display: 'block', margin: '0 0 12px auto' }}
                onClick={handlePasswordReset}
              >
                Forgot Password?
              </button>
            )}

            {passwordResetMessage && (
              <p style={{ color: 'green', marginBottom: 10 }}>{passwordResetMessage}</p>
            )}

            {error && <p style={errorStyle}>{error}</p>}

            <button type="submit" style={primaryButtonStyle}>
              {registering ? 'Sign Up' : 'Log In'}
            </button>
          </form>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '18px 0', color: '#6b7280', fontSize: 13 }}>
            <span style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
            <span>OR</span>
            <span style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
          </div>

          <button
            type="button"
            onClick={handleFacebookLogin}
            disabled={facebookLoading}
            style={{
              ...primaryButtonStyle,
              width: '100%',
              background: '#1877f2',
              opacity: facebookLoading ? 0.7 : 1,
              cursor: facebookLoading ? 'wait' : 'pointer'
            }}
          >
            {facebookLoading ? 'Connecting to Facebook...' : 'Continue with Facebook'}
          </button>

          <p style={{ marginTop: 20 }}>
            {registering
              ? 'Already have an account?'
              : "Don't have an account?"}

            <button
              style={switchButtonStyle}
              onClick={() => {
                setRegistering(!registering);
                setError('');
              }}
            >
              {registering ? 'Log In' : 'Sign Up'}
            </button>
          </p>
        </div>
      </div>
    );
  }

  if (!accountCheckComplete) {
    return (
      <div style={authPageStyle}>
        <div style={authCardStyle}>
          <h1 style={{ color: '#1877f2' }}>FACEBOOM</h1>
          <p>Checking your account status...</p>
        </div>
      </div>
    );
  }

  if (accountRestriction) {
    return (
      <div style={authPageStyle}>
        <div style={authCardStyle}>
          <h1 style={{ color: '#1877f2' }}>FACEBOOM</h1>
          <h2>{accountRestriction.status === 'banned' ? 'Account permanently banned' : 'Account temporarily suspended'}</h2>
          <p>Your account access is restricted following a moderation decision.</p>
          {accountRestriction.reason && <p><strong>Reason:</strong> {accountRestriction.reason}</p>}
          {accountRestriction.until && <p><strong>Access expected after:</strong> {accountRestriction.until.toLocaleString()}</p>}
          <p>You can submit an appeal for review by the moderation team.</p>
          <form onSubmit={submitAppeal}>
            <textarea
              value={appealText}
              onChange={(event) => setAppealText(event.target.value)}
              maxLength={2000}
              minLength={10}
              required
              placeholder="Explain why you believe this moderation decision should be reviewed."
              style={{ ...inputStyle, minHeight: 110, resize: 'vertical' }}
            />
            <button type="submit" style={primaryButtonStyle} disabled={appealBusy || appealText.trim().length < 10}>
              {appealBusy ? 'Submitting...' : 'Submit appeal'}
            </button>
          </form>
          {appealMessage && <p role="status">{appealMessage}</p>}
          <section aria-labelledby="appeal-history-heading" style={{ marginTop: 20, textAlign: 'left' }}>
            <h3 id="appeal-history-heading">Your appeal history</h3>
            {memberAppealsLoading ? (
              <p>Loading your appeals...</p>
            ) : memberAppeals.length === 0 ? (
              <p>No appeals have been submitted from this account yet.</p>
            ) : (
              <ul style={{ paddingLeft: 20 }}>
                {memberAppeals.map((appeal) => {
                  const status = appeal.status || 'open';
                  const labels = {
                    open: 'Submitted — waiting for review',
                    reviewing: 'Under moderator review',
                    accepted: 'Accepted — account restriction lifted',
                    rejected: 'Not accepted — original decision remains'
                  };
                  const date = appeal.createdAt?.toDate?.();
                  return (
                    <li key={appeal.id} style={{ marginBottom: 12 }}>
                      <strong>{labels[status] || 'Status updated'}</strong>
                      {date && <div><small>Submitted: {date.toLocaleString()}</small></div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <button type="button" style={cancelButtonStyle} onClick={handleLogout}>Log Out</button>
        </div>
      </div>
    );
  }

  const feedSourcePosts = showSavedPosts ? savedPostItems : posts;
  const visibleFeedPosts = feedSourcePosts.filter((item) => {
    if (blockedUserIds.includes(item.authorId)) return false;
    if (sharedPostId && item.id !== sharedPostId) return false;
    if (!showSavedPosts) {
      if (feedFilter === 'mine' && item.authorId !== user.uid) return false;
      if (feedFilter === 'friends' && !friendUserIds.includes(item.authorId)) return false;
      if (feedFilter === 'photos' && (!item.mediaUrl || item.mediaType === 'video')) return false;
      if (feedFilter === 'videos' && item.mediaType !== 'video') return false;
    }
    const term = feedSearch.trim().toLowerCase();
    if (term && !`${item.text || ''} ${item.authorName || ''} ${item.authorUsername || ''}`.toLowerCase().includes(term)) return false;
    return true;
  });

  // MAIN HOMEPAGE
  return (
    <div className="fb-app-shell" style={homePageStyle}>

      <header className="fb-topbar" style={headerStyle}>
        <h1 className="fb-brand" style={{ color: '#1877f2', margin: 0 }} aria-label="FACEBOOM home">
          FACEBOOM
        </h1>

        <nav className="fb-top-nav" aria-label="Main navigation" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            className={`fb-nav-item ${!(showGuidelines || showSettings || showProfile || showNotifications || showWallet || showFriends || showMessages || showModerator || showLive || showSavedPosts) ? "active" : ""}`}
            aria-current={!(showGuidelines || showSettings || showProfile || showNotifications || showWallet || showFriends || showMessages || showModerator || showLive || showSavedPosts) ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setEditingProfile(false);
            }}
          >
            ⌂  Home
          </button>

          <button
            className={`fb-nav-item ${showProfile ? "active" : ""}`}
            aria-current={showProfile ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(true);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setEditingProfile(false);
              setProfileMessage('');
              setProfileError('');
            }}
          >
            ♙  Profile
          </button>

          <button
            className={`fb-nav-item ${showFriends ? "active" : ""}`}
            aria-current={showFriends ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setEditingProfile(false);
              setShowFriends(true);
            }}
          >
            ♧  Friends
          </button>

          <button
            className={`fb-nav-item ${showNotifications ? "active" : ""}`}
            aria-current={showNotifications ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setShowNotifications(true);
              setEditingProfile(false);
            }}
          >
            ♢  Alerts {unreadNotificationCount > 0 ? `(${unreadNotificationCount})` : ''}
          </button>

          <button className={`fb-nav-item ${showSavedPosts ? "active" : ""}`}
            aria-current={showSavedPosts ? "page" : undefined} style={headerButtonStyle} onClick={() => {
            setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
            setShowNotifications(false); setShowWallet(false); setShowFriends(false);
            setShowMessages(false); setShowModerator(false); setShowLive(false);
              setShowSavedPosts(false);
            setShowSavedPosts(true); setEditingProfile(false);
          }}>
            ▣  Saved {savedPostIds.length > 0 ? `(${savedPostIds.length})` : ''}
          </button>

          <button
            className={`fb-nav-item ${showWallet ? "active" : ""}`}
            aria-current={showWallet ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setShowWallet(true);
              setEditingProfile(false);
            }}
          >
            ◉  Wallet
          </button>

          <button
            className={`fb-nav-item ${showMessages ? "active" : ""}`}
            aria-current={showMessages ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowSettings(false);
              setShowMessages(true);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setEditingProfile(false);
            }}
          >
            ✉  Messages
          </button>

          <button
            className={`fb-nav-item ${showLive ? "active" : ""}`}
            aria-current={showLive ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(true);
              setEditingProfile(false);
            }}
          >
            ●  Live
          </button>

          <button
            className={`fb-nav-item ${showSettings ? "active" : ""}`}
            aria-current={showSettings ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setShowSettings(true);
              setEditingProfile(false);
            }}
          >
            ⚙  Settings          </button>

          <button
            className={`fb-nav-item ${showGuidelines ? "active" : ""}`}
            aria-current={showGuidelines ? "page" : undefined}
            style={headerButtonStyle}
            onClick={() => {
              setShowGuidelines(true);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
              setShowFriends(false);
              setShowMessages(false);
              setShowModerator(false);
              setShowLive(false);
              setShowSavedPosts(false);
              setEditingProfile(false);
            }}
          >
            ⓘ  Guidelines
          </button>

          {isModerator && (
            <button
              className={`fb-nav-item ${showModerator ? "active" : ""}`}
            aria-current={showModerator ? "page" : undefined}
              style={headerButtonStyle}
              onClick={() => {
                setShowGuidelines(false);
              setShowSettings(false);
              setShowProfile(false);
              setShowNotifications(false);
              setShowWallet(false);
                setShowFriends(false);
                setShowMessages(false);
                setShowModerator(true);
                setShowLive(false);
              setShowSavedPosts(false);
                setEditingProfile(false);
              }}
            >
              ⚑  Moderation
            </button>
          )}

          <button
            className="fb-nav-logout"
            style={logoutButtonStyle}
            onClick={handleLogout}
          >
            Log Out
          </button>
        </nav>
      </header>

      {user.email && !user.emailVerified && user.providerData?.some((provider) => provider.providerId === 'password') && (
        <section role="status" aria-label="Email verification" style={{ ...cardStyle, margin: '12px 16px', borderLeft: '4px solid #1877f2' }}>
          <strong>Verify your email address</strong>
          <p style={{ margin: '6px 0' }}>Please verify {user.email} to help protect your account. You can continue using FACEBOOM while verification remains optional during this rollout.</p>
          <button type="button" style={primaryButtonStyle} onClick={resendVerificationEmail} disabled={emailVerificationBusy}>
            {emailVerificationBusy ? 'Sending...' : 'Resend verification email'}
          </button>
          {emailVerificationMessage && <p>{emailVerificationMessage}</p>}
        </section>
      )}

      <main className="fb-main-content" style={mainStyle}>
        {showGuidelines ? (
          <CommunityGuidelines onBack={() => setShowGuidelines(false)} />
        ) : (
          <>
        {warningNotice && (
          <div role="status" style={{ ...cardStyle, borderLeft: '4px solid #d97706', marginBottom: 14 }}>
            <strong>Community guidelines warning</strong>
            <p style={{ marginBottom: 0 }}>{warningNotice}</p>
          </div>
        )}

        {sharedProfileLoading ? (
          <div style={cardStyle}><p>Opening shared profile...</p></div>
        ) : sharedProfileError ? (
          <div style={cardStyle}>
            <p style={errorStyle}>{sharedProfileError}</p>
            <button style={primaryButtonStyle} onClick={() => {
              setSharedProfileError('');
              window.history.replaceState({}, '', window.location.pathname);
            }}>Back to FACEBOOM</button>
          </div>
        ) : sharedProfile ? (
          <div className="fb-profile-card fb-profile-page" style={cardStyle}>
            <button style={cancelButtonStyle} onClick={() => {
              setSharedProfile(null);
              window.history.replaceState({}, '', window.location.pathname);
            }}>Back to FACEBOOM</button>

            <section className="fb-profile-hero" aria-label="Member profile header">
              <div
                className={'fb-profile-cover' + (sharedProfile.coverPhotoURL ? ' is-zoomable' : '')}
                style={{ ...coverPhotoStyle, backgroundImage: `url(${sharedProfile.coverPhotoURL || ''})` }}
                role={sharedProfile.coverPhotoURL ? 'button' : undefined}
                tabIndex={sharedProfile.coverPhotoURL ? 0 : undefined}
                aria-label={sharedProfile.coverPhotoURL ? 'Open cover photo to zoom' : undefined}
                onClick={() => { if (sharedProfile.coverPhotoURL) setProfileImageViewer({ image: sharedProfile.coverPhotoURL, label: 'Cover photo' }); }}
                onKeyDown={(event) => {
                  if ((event.key === 'Enter' || event.key === ' ') && sharedProfile.coverPhotoURL) {
                    event.preventDefault();
                    setProfileImageViewer({ image: sharedProfile.coverPhotoURL, label: 'Cover photo' });
                  }
                }}
              >
                {!sharedProfile.coverPhotoURL && <span style={coverPlaceholderStyle}>FACEBOOM cover photo</span>}
              </div>
              <div className="fb-profile-identity">
                <div
                  className="fb-profile-avatar-wrap"
                  onClick={() => { if (sharedProfile.photoURL) setProfileImageViewer({ image: sharedProfile.photoURL, label: 'Profile picture' }); }}
                  role={sharedProfile.photoURL ? 'button' : undefined}
                  tabIndex={sharedProfile.photoURL ? 0 : undefined}
                  aria-label={sharedProfile.photoURL ? 'Open profile picture to zoom' : undefined}
                  onKeyDown={(event) => {
                    if ((event.key === 'Enter' || event.key === ' ') && sharedProfile.photoURL) {
                      event.preventDefault();
                      setProfileImageViewer({ image: sharedProfile.photoURL, label: 'Profile picture' });
                    }
                  }}
                >
                  {sharedProfile.photoURL ? (
                    <img className="fb-profile-avatar-image" src={sharedProfile.photoURL} alt="Profile" style={profileImageStyle} />
                  ) : (
                    <div className="fb-profile-avatar-fallback" style={avatarStyle}>
                      {(sharedProfile.fullName || 'F').charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>
                <div className="fb-profile-identity-copy">
                  <h2>{sharedProfile.fullName || 'FACEBOOM Member'}</h2>
                  <p>@{sharedProfile.username || 'member'}</p>
                  {sharedProfile.country && <span>{sharedProfile.country}</span>}
                </div>
              </div>
            </section>

            <SafetyActions
              user={user}
              targetUid={sharedProfile.uid}
              targetName={sharedProfile.fullName}
              contentType="account"
              contentId={sharedProfile.uid}
            />

            <nav className="fb-profile-tabs" role="tablist" aria-label="Profile sections">
              {['Posts', 'About', 'Friends'].map((tab, index) => (
                <button
                  key={tab}
                  id={`shared-profile-tab-${tab.toLowerCase()}`}
                  type="button"
                  role="tab"
                  aria-selected={sharedProfileTab === tab}
                  aria-controls="shared-profile-tab-panel"
                  tabIndex={sharedProfileTab === tab ? 0 : -1}
                  className={sharedProfileTab === tab ? 'is-active' : ''}
                  onClick={() => setSharedProfileTab(tab)}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const tabs = Array.from(event.currentTarget.parentElement.querySelectorAll('[role="tab"]'));
                    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                    setSharedProfileTab(['Posts', 'About', 'Friends'][nextIndex]);
                    tabs[nextIndex]?.focus();
                  }}
                >
                  {tab}
                </button>
              ))}
            </nav>

            <div id="shared-profile-tab-panel" className="fb-profile-tab-content" role="tabpanel"
              aria-labelledby={`shared-profile-tab-${sharedProfileTab.toLowerCase()}`}>
              {sharedProfileTab === 'Posts' ? (
                <SharedProfileTimeline user={user} profile={profile} timelineProfile={sharedProfile} profileUid={sharedProfile.uid} blockedUserIds={blockedUserIds} blockListsReady={blockListsLoadedUid === user.uid} onPostViewed={recordPostView} onOpenProfile={openMemberProfile}
                  onShareToFaceboom={(postItem) => {
                    const postUrl = `${window.location.origin}${window.location.pathname}?post=${postItem.id}`;
                    setPendingShareDraft(`I shared a post with you on FACEBOOM: ${postUrl}`);
                    setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
                    setShowNotifications(false); setShowWallet(false); setShowFriends(false);
                    setShowModerator(false); setShowLive(false); setShowSavedPosts(false); setShowMessages(true);
                  }} />
              ) : sharedProfileTab === 'Friends' ? (
                <SharedProfileFriends user={user} profileUid={sharedProfile.uid} onOpenProfile={openMemberProfile} />
              ) : (
                <>
                  <div className="fb-profile-info-grid">
                    <div><span>Country</span><strong>{sharedProfile.country || 'Not added'}</strong></div>
                    <div><span>Gender</span><strong>{sharedProfile.gender || 'Not added'}</strong></div>
                  </div>
                  <div className="fb-profile-bio" style={bioStyle}>
                    <strong>About Me</strong>
                    <p>{sharedProfile.bio || 'This member has not added a biography.'}</p>
                  </div>
                  <div className="fb-profile-share-section">
                    <h3>Share this profile</h3>
                    <ShareActions
                      title={`${sharedProfile.fullName || 'FACEBOOM Member'} on FACEBOOM`}
                      text={`Connect with ${sharedProfile.fullName || 'this member'} on FACEBOOM.`}
                      url={`${window.location.origin}${window.location.pathname}?profile=${sharedProfile.uid}`}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        ) : showWallet ? (
          <WalletPanel user={user} onBack={() => setShowWallet(false)} />
        ) : showNotifications ? (
          <NotificationsPanel user={user} onBack={() => setShowNotifications(false)} onOpenNotification={openNotification} />
        ) : showModerator && isModerator ? (
          <ModeratorPanel user={user} onBack={() => setShowModerator(false)} />
        ) : showLive ? (
          <LivePanel user={user} profile={profile} initialStreamId={new URLSearchParams(window.location.search).get('live') || ''} onBack={() => { setShowLive(false); const url = new URL(window.location.href); url.searchParams.delete('live'); window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`); }} />
        ) : showSettings ? (
          <SettingsPanel
            user={user}
            onBack={() => setShowSettings(false)}
            onConnectFacebook={handleLinkFacebook}
            facebookLinking={facebookLinking}
            facebookLinkMessage={facebookLinkMessage}
            facebookLinkError={facebookLinkError}
          />
        ) : showMessages ? (
          <MessagesPanel
            user={user}
            profile={profile}
            initialDraft={pendingShareDraft}
            onShareDraftHandled={() => setPendingShareDraft('')}
            initialConversationId={pendingConversationId}
            onInitialConversationHandled={() => setPendingConversationId('')}
            onBack={() => {
              setShowMessages(false);
              setPendingConversationId('');
            }}
          />
        ) : showFriends ? (
          <FriendsPanel
            user={user}
            profile={profile}
            onOpenProfile={openMemberProfile}
            onBack={() => setShowFriends(false)}
          />
        ) : showProfile ? (
          <div className="fb-profile-card fb-profile-page" style={cardStyle}>
            <div className="fb-profile-page-heading">
              <div>
                <h2>My Profile</h2>
                <p>Manage your profile and how people connect with you</p>
              </div>
            </div>

            {profileLoading ? (
              <p>Loading your profile...</p>
            ) : (
              <>
                <section className="fb-profile-hero" aria-label="Profile header">
                  <div
                    className={'fb-profile-cover' + (profile.coverPhotoURL || coverPhotoPreview ? ' is-zoomable' : '')}
                    style={{
                      ...coverPhotoStyle,
                      backgroundImage: `url(${coverPhotoPreview || profile.coverPhotoURL || ''})`
                    }}
                    role={profile.coverPhotoURL || coverPhotoPreview ? 'button' : undefined}
                    tabIndex={profile.coverPhotoURL || coverPhotoPreview ? 0 : undefined}
                    aria-label={profile.coverPhotoURL || coverPhotoPreview ? 'Open cover photo to zoom' : undefined}
                    onClick={() => { const image = coverPhotoPreview || profile.coverPhotoURL; if (image) setProfileImageViewer({ image, label: 'Cover photo' }); }}
                    onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && (profile.coverPhotoURL || coverPhotoPreview)) { event.preventDefault(); setProfileImageViewer({ image: coverPhotoPreview || profile.coverPhotoURL, label: 'Cover photo' }); } }}
                  >
                    {!coverPhotoPreview && !profile.coverPhotoURL && (
                      <span style={coverPlaceholderStyle}>Add a cover photo to personalize your profile</span>
                    )}
                    <button
                      type="button"
                      className="fb-profile-cover-edit"
                      onClick={(event) => {
                        event.stopPropagation();
                        setProfileMessage('');
                        setProfileError('');
                        setEditingProfile(true);
                        coverPhotoPickerRef.current?.click();
                      }}
                      aria-label="Choose a new cover photo"
                    >
                      <span aria-hidden="true">📷</span> Edit cover photo
                    </button>
                  </div>
                  <div className="fb-profile-identity">
                    <div className="fb-profile-avatar-wrap" onClick={() => { const image = profilePhotoPreview || profile.photoURL; if (image) setProfileImageViewer({ image, label: 'Profile picture' }); }} role={profile.photoURL || profilePhotoPreview ? 'button' : undefined} tabIndex={profile.photoURL || profilePhotoPreview ? 0 : undefined} aria-label={profile.photoURL || profilePhotoPreview ? 'Open profile picture to zoom' : undefined} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && (profile.photoURL || profilePhotoPreview)) { event.preventDefault(); setProfileImageViewer({ image: profilePhotoPreview || profile.photoURL, label: 'Profile picture' }); } }}>
                      {profilePhotoPreview || profile.photoURL ? (
                        <img
                          className="fb-profile-avatar-image"
                          src={profilePhotoPreview || profile.photoURL}
                          alt="Profile"
                          style={profileImageStyle}
                        />
                      ) : (
                        <div className="fb-profile-avatar-fallback" style={avatarStyle}>
                          {(profile.fullName || user.email || 'U').charAt(0).toUpperCase()}
                        </div>
                      )}
                      <button
                        type="button"
                        className="fb-profile-avatar-edit"
                        onClick={(event) => {
                          event.stopPropagation();
                          setProfileMessage('');
                          setProfileError('');
                          setEditingProfile(true);
                          profilePhotoPickerRef.current?.click();
                        }}
                        aria-label="Choose a new profile picture"
                        title="Change profile picture"
                      >
                        📷
                      </button>
                    </div>
                    <div className="fb-profile-identity-copy">
                      <h2>{profile.fullName || 'Your Name'}</h2>
                      <p>@{profile.username || 'username'}</p>
                      <span>{profile.country || 'Add your country'}</span>
                    </div>
                  </div>
                </section>

                <input
                  ref={profilePhotoPickerRef}
                  type="file"
                  accept="image/*"
                  aria-label="Choose profile picture"
                  style={{ display: 'none' }}
                  onChange={(event) => handleProfileImageChange(event, 'profile')}
                />
                <input
                  ref={coverPhotoPickerRef}
                  type="file"
                  accept="image/*"
                  aria-label="Choose cover photo"
                  style={{ display: 'none' }}
                  onChange={(event) => handleProfileImageChange(event, 'cover')}
                />

                {editingProfile ? (
                  <form className="fb-profile-edit-form" onSubmit={saveProfile}>
                    <label style={labelStyle}>Full Name</label>

                    <input
                      style={inputStyle}
                      value={profile.fullName}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          fullName: e.target.value
                        })
                      }
                    />

                    <label style={labelStyle}>Username</label>

                    <input
                      style={inputStyle}
                      value={profile.username}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          username: e.target.value
                        })
                      }
                    />

                    <label style={labelStyle}>Country</label>

                    <CountrySearchSelect id="profile-country" value={profile.country} onChange={(nextCountry) => setProfile((current) => ({ ...current, country: nextCountry }))} />

                    <label style={labelStyle}>Gender</label>
                    <select style={inputStyle} value={profile.gender || ''} onChange={(event) => setProfile((current) => ({ ...current, gender: event.target.value }))}>
                      <option value="">Select gender</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Prefer not to say">Prefer not to say</option>
                    </select>

                    <label style={labelStyle}>About Me</label>

                    <textarea
                      style={textareaStyle}
                      value={profile.bio}
                      onChange={(e) =>
                        setProfile({
                          ...profile,
                          bio: e.target.value
                        })
                      }
                      placeholder="Tell people about yourself..."
                    />

                    <label style={labelStyle}>Profile Picture</label>
                    <input
                      style={inputStyle}
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleProfileImageChange(e, 'profile')}
                    />
                    <small style={helperTextStyle}>Choose an image up to 5MB. Drag the preview or use the sliders to position your photo inside the circular profile picture.</small>
                    {profilePhotoPreview && (
                      <div className="fb-image-crop-editor">
                        <div
                          className="fb-profile-crop-preview fb-image-crop-draggable"
                          onPointerDown={(event) => updateImageCropFromPointer(event, 'profile')}
                          onPointerMove={(event) => updateImageCropFromPointer(event, 'profile')}
                          aria-label="Drag to reposition your profile photo"
                        >
                          <img src={profilePhotoPreview} alt="Profile picture crop preview" style={{ objectPosition: `${profileCropX}% ${profileCropY}%`, transform: `scale(${profileCropZoom})`, transformOrigin: `${profileCropX}% ${profileCropY}%` }} />
                        </div>
                        <div className="fb-image-crop-controls">
                          <label>Move image left or right <input type="range" min="0" max="100" value={profileCropX} onChange={(e) => setProfileCropX(Number(e.target.value))} /></label>
                          <label>Move image up or down <input type="range" min="0" max="100" value={profileCropY} onChange={(e) => setProfileCropY(Number(e.target.value))} /></label>
                          <label>Zoom image <input type="range" min="1" max="3" step="0.05" value={profileCropZoom} onChange={(e) => setProfileCropZoom(Number(e.target.value))} /></label>
                        </div>
                      </div>
                    )}

                    <label style={labelStyle}>Cover Photo</label>
                    <input
                      style={inputStyle}
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleProfileImageChange(e, 'cover')}
                    />
                    <small style={helperTextStyle}>Choose an image up to 5MB. Drag the wide preview or use the sliders to position your profile cover.</small>
                    {coverPhotoPreview && (
                      <div className="fb-image-crop-editor">
                        <div
                          className="fb-cover-crop-preview fb-image-crop-draggable"
                          onPointerDown={(event) => updateImageCropFromPointer(event, 'cover')}
                          onPointerMove={(event) => updateImageCropFromPointer(event, 'cover')}
                          aria-label="Drag to reposition your cover photo"
                        >
                          <img src={coverPhotoPreview} alt="Cover photo crop preview" style={{ objectPosition: `${coverCropX}% ${coverCropY}%`, transform: `scale(${coverCropZoom})`, transformOrigin: `${coverCropX}% ${coverCropY}%` }} />
                        </div>
                        <div className="fb-image-crop-controls">
                          <label>Move image left or right <input type="range" min="0" max="100" value={coverCropX} onChange={(e) => setCoverCropX(Number(e.target.value))} /></label>
                          <label>Move image up or down <input type="range" min="0" max="100" value={coverCropY} onChange={(e) => setCoverCropY(Number(e.target.value))} /></label>
                          <label>Zoom image <input type="range" min="1" max="3" step="0.05" value={coverCropZoom} onChange={(e) => setCoverCropZoom(Number(e.target.value))} /></label>
                        </div>
                      </div>
                    )}

                    {profileError && (
                      <p style={errorStyle}>{profileError}</p>
                    )}

                    <button
                      type="submit"
                      style={{ ...primaryButtonStyle, opacity: savingProfile ? 0.65 : 1 }}
                      disabled={savingProfile}
                    >
                      {savingProfile ? 'Uploading and Saving...' : 'Save Profile'}
                    </button>

                    <button
                      type="button"
                      style={cancelButtonStyle}
                      onClick={cancelProfileEdit}
                      disabled={savingProfile}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <nav className="fb-profile-tabs" role="tablist" aria-label="Profile sections">
                      {['Posts', 'About', 'Friends'].map((tab, index) => (
                        <button
                          key={tab}
                          id={`my-profile-tab-${tab.toLowerCase()}`}
                          type="button"
                          role="tab"
                          aria-selected={profileTab === tab}
                          aria-controls="my-profile-tab-panel"
                          tabIndex={profileTab === tab ? 0 : -1}
                          className={profileTab === tab ? 'is-active' : ''}
                          onClick={() => setProfileTab(tab)}
                          onKeyDown={(event) => {
                            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                            event.preventDefault();
                            const tabs = Array.from(event.currentTarget.parentElement.querySelectorAll('[role="tab"]'));
                            const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                              : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                            setProfileTab(['Posts', 'About', 'Friends'][nextIndex]);
                            tabs[nextIndex]?.focus();
                          }}
                        >
                          {tab}
                        </button>
                      ))}
                    </nav>

                    <div id="my-profile-tab-panel" className="fb-profile-tab-content" role="tabpanel"
                      aria-labelledby={`my-profile-tab-${profileTab.toLowerCase()}`}>
                      {profileTab === 'Posts' ? (
                        <SharedProfileTimeline user={user} profile={profile} timelineProfile={profile} profileUid={user.uid} blockedUserIds={blockedUserIds} blockListsReady={blockListsLoadedUid === user.uid} onOpenProfile={openMemberProfile}
                          onShareToFaceboom={(postItem) => {
                            const postUrl = `${window.location.origin}${window.location.pathname}?post=${postItem.id}`;
                            setPendingShareDraft(`I shared a post with you on FACEBOOM: ${postUrl}`);
                            setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
                            setShowNotifications(false); setShowWallet(false); setShowFriends(false);
                            setShowModerator(false); setShowLive(false); setShowSavedPosts(false); setShowMessages(true);
                          }} />
                      ) : profileTab === 'Friends' ? (
                        <SharedProfileFriends user={user} profileUid={user.uid} />
                      ) : (
                        <>
                          <div className="fb-profile-info-grid">
                            <div><span>Country</span><strong>{profile.country || 'Not added'}</strong></div>
                            <div><span>Gender</span><strong>{profile.gender || 'Not added'}</strong></div>
                            <div><span>Email</span><strong>{user.email || 'Not available'}</strong></div>
                          </div>

                          <div style={bioStyle}>
                            <strong>About Me</strong>
                            <p>{profile.bio || 'You have not added a biography yet.'}</p>
                          </div>

                          <button
                            className="fb-profile-edit-button"
                            style={primaryButtonStyle}
                            onClick={() => {
                              setProfileMessage('');
                              setProfileError('');
                              setEditingProfile(true);
                            }}
                          >
                            Edit Profile
                          </button>
                          <div className="fb-profile-share-section" style={{ marginTop: 14 }}>
                            <h3 style={{ marginBottom: 8 }}>Share your profile</h3>
                            <ShareActions
                              title={`${profile.fullName || 'A FACEBOOM member'} on FACEBOOM`}
                              text={`Connect with ${profile.fullName || 'me'} on FACEBOOM.`}
                              url={`${window.location.origin}${window.location.pathname}?profile=${user.uid}`}
                            />
                          </div>
                          <div className="fb-profile-share-section" style={{ marginTop: 18 }}>
                            <h3 style={{ marginBottom: 8 }}>Invite friends to FACEBOOM</h3>
                            <p style={{ marginBottom: 8, color: '#606770' }}>Share your personal invitation link with friends.</p>
                            <ShareActions
                              title="Join me on FACEBOOM"
                              text="Join me on FACEBOOM and connect with friends. Sign up using my invitation link."
                              url={`${window.location.origin}${window.location.pathname}?invite=${user.uid}`}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}

                {profileMessage && (
                  <p style={successStyle}>{profileMessage}</p>
                )}
              </>
            )}
          </div>
        ) : (
          <>
            <div className="fb-home-layout">
              <aside className="fb-home-left-rail" aria-label="Your shortcuts">
                <div className="fb-rail-profile">
                  {profile.photoURL ? <img src={profile.photoURL} alt="" /> : <span>{(profile.fullName || user.email || 'F').charAt(0).toUpperCase()}</span>}
                  <strong>{profile.fullName || 'FACEBOOM Member'}</strong>
                </div>
                <button type="button" onClick={() => setShowProfile(true)}>👤 <span>My profile</span></button>
                <button type="button" onClick={() => setShowFriends(true)}>👥 <span>Friends</span></button>
                <button type="button" onClick={() => setShowMessages(true)}>💬 <span>Messages</span></button>
                <button type="button" onClick={() => setShowNotifications(true)}>🔔 <span>Notifications</span></button>
                <button type="button" onClick={() => setShowSavedPosts(true)}>🔖 <span>Saved posts</span></button>
                <button type="button" onClick={() => setShowSettings(true)}>⚙️ <span>Settings</span></button>
              </aside>
              <div className="fb-home-center">
                {blockListsLoadedUid === user.uid ? (
                  <StoriesTray user={user} profile={profile} blockedUserIds={blockedUserIds} openStoryId={pendingStoryId} onStoryOpened={() => setPendingStoryId('')} />
                ) : (
                  <p role="status" style={{ color: '#65676b', padding: '12px 16px' }}>Checking privacy settings before showing Stories…</p>
                )}

            <section className="fb-feed-welcome" style={cardStyle}>
              <h2>Welcome to FACEBOOM!</h2>

              <p>Hello, {profile.fullName || user.email}</p>

              <p>See what your friends are sharing today.</p>
            </section>

            {/* CREATE POST */}
            <section className="fb-composer-card" style={cardStyle}>
              <h2>Create a Post</h2>

              <div className="fb-composer-identity">
                {profile.photoURL ? (
                  <img src={profile.photoURL} alt="" loading="lazy" />
                ) : (
                  <span aria-hidden="true">{(profile.fullName || user.email || 'F').charAt(0).toUpperCase()}</span>
                )}
                <div>
                  <strong>{profile.fullName || 'FACEBOOM Member'}</strong>
                  <small>Share an update with your friends</small>
                </div>
              </div>

              <textarea
                className="fb-composer-input"
                style={textareaStyle}
                placeholder="What's on your mind?"
                value={post}
                onChange={(e) => setPost(e.target.value)}
                aria-label="Write a post"
              />
              <div className="fb-composer-meta">
                <span>{post.trim() ? 'Draft saved automatically on this device' : 'Share an update with your friends'}</span>
                <span>{post.length} characters</span>
              </div>
              {post.trim() && (
                <button type="button" className="fb-composer-clear-draft" onClick={() => setPost('')}>
                  Clear draft
                </button>
              )}

              {/* PHOTO AND VIDEO SELECTOR */}
              <div style={mediaSelectorStyle}>
                <label htmlFor="post-media-input" style={mediaLabelStyle}>
                  📷 Add Photo or Video
                </label>

                <input
                  id="post-media-input"
                  type="file"
                  accept="image/*,video/mp4,video/quicktime"
                  onChange={handleMediaChange}
                  style={{ display: 'none' }}
                />
              </div>

              {/* MEDIA PREVIEW */}
              {mediaPreview && (
                <div style={previewContainerStyle}>
                  {mediaFile?.type.startsWith('video/') ? (
                    <video
                      src={mediaPreview}
                      controls
                      style={previewMediaStyle}
                    />
                  ) : (
                    <img
                      src={mediaPreview}
                      alt="Selected preview"
                      style={previewMediaStyle}
                    />
                  )}

                  <button
                    type="button"
                    style={removeMediaButtonStyle}
                    onClick={removeMedia}
                  >
                    Remove Media
                  </button>
                </div>
              )}

              {postError && (
                <p style={errorStyle}>{postError}</p>
              )}

              <button
                style={{
                  ...primaryButtonStyle,
                  opacity: uploading ? 0.6 : 1
                }}
                onClick={createPost}
                disabled={uploading || (!post.trim() && !mediaFile)}
              >
                {uploading ? 'Uploading and Publishing...' : 'Publish Post'}
              </button>
            </section>

            {/* NEWS FEED */}
            <h2 className="fb-feed-heading" style={{ color: '#1877f2' }}>{showSavedPosts ? 'Saved Posts' : 'News Feed'}</h2>

            {!showSavedPosts && !sharedPostId && (
              <section className="fb-feed-tools" aria-label="Feed filters">
                <div className="fb-feed-filter-row" role="group" aria-label="Filter posts">
                  {[
                    ['all', 'All posts'],
                    ['friends', 'Friends'],
                    ['mine', 'My posts'],
                    ['photos', 'Photos'],
                    ['videos', 'Videos']
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={feedFilter === value ? 'active' : ''}
                      aria-pressed={feedFilter === value}
                      onClick={() => setFeedFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  className="fb-feed-search"
                  type="search"
                  value={feedSearch}
                  onChange={(event) => setFeedSearch(event.target.value)}
                  placeholder="Search posts or people..."
                  aria-label="Search posts or people"
                />
              </section>
            )}

            {feedError && (
              <p style={errorStyle}>{feedError}</p>
            )}

            {sharedPostId && (
              <div style={{ ...cardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong>You are viewing a shared post.</strong>
                <button style={cancelButtonStyle} onClick={() => {
                  setSharedPostId('');
                  window.history.replaceState({}, '', window.location.pathname);
                }}>View all posts</button>
              </div>
            )}

            {sharedPostId && !feedLoading && sharedPostLookupDone && !posts.some((item) => item.id === sharedPostId) && (
              <div style={cardStyle}>
                <p>This shared post is not available. It may have been deleted or is no longer visible.</p>
              </div>
            )}

            {(feedLoading || (showSavedPosts && savedPostsLoading)) && <p>Loading posts...</p>}

            {!feedLoading && !(showSavedPosts && savedPostsLoading) && visibleFeedPosts.length === 0 && (
              <div style={cardStyle}>
                <p>{showSavedPosts ? (savedPostIds.length > 0 ? 'Your saved posts are no longer available or visible to your account.' : 'You have not saved any posts yet. Select Save on a post to keep it here.') : 'No posts yet. Be the first to publish!'}</p>
              </div>
            )}

            {visibleFeedPosts.map((item) => {
              const likes = postLikes[item.id] || {
                count: 0,
                likedByMe: false
              };

              const hasLoadedComments = Object.prototype.hasOwnProperty.call(commentsByPost, item.id);
              const comments = (commentsByPost[item.id] || []).filter((comment) => !blockedUserIds.includes(comment.authorId));

              return (
                <article key={item.id} ref={(node) => observePostCard(node, item)} className="fb-post-card" style={cardStyle}>
                  <div className="fb-post-header">
                    <button type="button" className="fb-member-profile-link"
                      aria-label={`Open ${item.authorName || 'member'} profile`}
                      onClick={() => openMemberProfile(item.authorId)}
                      style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', flexShrink: 0 }}>
                      {item.authorPhotoURL ? (
                        <img
                          className="fb-post-avatar"
                          src={item.authorPhotoURL}
                          alt=""
                          loading="lazy"
                          onError={(event) => { event.currentTarget.style.display = 'none'; }}
                        />
                      ) : (
                        <div className="fb-post-avatar fb-post-avatar-placeholder" aria-hidden="true">
                          {(item.authorName || 'F').charAt(0).toUpperCase()}
                        </div>
                      )}
                    </button>
                    <div className="fb-post-author">
                      <button type="button" className="fb-member-profile-link"
                        onClick={() => openMemberProfile(item.authorId)}
                        style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>
                        {item.authorName || 'FACEBOOM User'}
                      </button>
                      {item.authorUsername && <span>@{item.authorUsername}</span>}
                      <small>{formatDate(item.createdAt)}</small>
                    </div>
                  </div>
                  <SafetyActions
                    user={user}
                    targetUid={item.authorId}
                    targetName={item.authorName}
                    contentType="post"
                    contentId={item.id}
                  />

                  {editingPostId === item.id ? (
                    <div className="fb-post-edit">
                      <label htmlFor={`edit-post-${item.id}`}>Edit your post</label>
                      <textarea
                        id={`edit-post-${item.id}`}
                        value={editingPostText}
                        maxLength={5000}
                        onChange={(event) => setEditingPostText(event.target.value)}
                        aria-label="Edit post text"
                      />
                      <div className="fb-post-edit-meta">{editingPostText.length}/5000 characters</div>
                      <div className="fb-post-edit-actions">
                        <button type="button" disabled={savingPostEdit} onClick={() => savePostEdit(item)}>
                          {savingPostEdit ? 'Saving...' : 'Save changes'}
                        </button>
                        <button type="button" className="fb-post-edit-cancel" disabled={savingPostEdit} onClick={() => {
                          setEditingPostId('');
                          setEditingPostText('');
                        }}>Cancel</button>
                      </div>
                    </div>
                  ) : item.text ? (
                    <p style={postTextStyle}>
                      {item.text}
                      {item.editedAt && <small className="fb-post-edited-label"> · Edited</small>}
                    </p>
                  ) : null}

                  {item.sharedPost?.postId && <SharedPostPreview postId={item.sharedPost.postId} onOpenProfile={openMemberProfile} />}

                  {/* DISPLAY POST PHOTO OR VIDEO */}
                  {item.mediaUrl && (
                    <div className={item.mediaType === 'video' ? 'fb-video-share-container' : undefined} style={postMediaContainerStyle}>
                      {item.mediaType === 'video' ? (
                        <>
                        <video
                          src={item.mediaUrl}
                          controls
                          preload="metadata"
                          style={postMediaStyle}
                        >
                          Your browser does not support video playback.
                        </video>
                        </>
                      ) : (
                        <img
                          src={item.mediaUrl}
                          alt="Post attachment"                          loading="lazy"
                          style={postMediaStyle}
                        />
                      )}
                    </div>
                  )}

                  <div className="fb-post-interaction">
                                          <div className="fb-post-like-summary" aria-label={`${likes.count} reactions`}>
                <div className="fb-post-reaction-breakdown">
                  {Object.entries(likes.reactionCounts || {})
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3)
                    .map(([emoji, count]) => (
                      <span key={emoji} className="fb-post-reaction-count" title={`${count} ${emoji} reactions`}>
                        <span aria-hidden="true">{emoji}</span><small>{count}</small>
                      </span>
                    ))}
                </div>
                <span className="fb-post-like-count" aria-live="polite">{likes.count} {likes.count === 1 ? "reaction" : "reactions"}</span>
              </div>
                    {likeErrors[item.id] && (
                      <p className="fb-post-action-error" role="status" aria-live="polite">{likeErrors[item.id]}</p>
                    )}
                    <div className="fb-post-action-row" aria-label="Post actions">
                      <div className="fb-reaction-control">
                        <button type="button" className="fb-post-action" style={likeButtonStyle} onClick={() => reactToPost(item.id, '👍')} disabled={Boolean(reactingPostIds[item.id])} aria-busy={Boolean(reactingPostIds[item.id])} aria-pressed={likes.likedByMe}>
                          {likes.likedByMe ? (likes.myReaction === '👍' ? '👍 Liked' : `${likes.myReaction} Reacted`) : '👍 Like'}
                        </button>

                      </div>
                      <button
                        type="button"
                        className="fb-post-action fb-post-comment-action"
                        aria-expanded={Boolean(expandedComments[item.id])}
                        onClick={() => setExpandedComments((previous) => ({
                          ...previous,
                          [item.id]: !previous[item.id]
                        }))}
                      >
                        {expandedComments[item.id] ? '💬 Hide comments' : `💬 Comment${hasLoadedComments ? ` (${comments.length})` : ''}`}
                      </button>
                      <div className="fb-post-share-action">
                        <ShareActions compact
                          title={`FACEBOOM post by ${item.authorName || 'a member'}`}
                          text={item.text || 'See this photo or video on FACEBOOM.'}
                          url={`${window.location.origin}${window.location.pathname}?post=${item.id}`}
                          onShareToFaceboom={() => {
                            const postUrl = `${window.location.origin}${window.location.pathname}?post=${item.id}`;
                            setPendingShareDraft(`I shared a post with you on FACEBOOM: ${postUrl}`);
                            setShowGuidelines(false);
                            setShowSettings(false);
                            setShowProfile(false);
                            setShowNotifications(false);
                            setShowWallet(false);
                            setShowFriends(false);
                            setShowModerator(false);
                            setShowLive(false);
                            setShowSavedPosts(false);
                            setShowMessages(true);
                          }}
                          onShareToTimeline={() => {
                            setRepostComposerId(item.id);
                            setRepostMessage('');
                          }} />
                      </div>
                    </div>
                    <div className="fb-post-secondary-actions" aria-label="More post actions">
                      <div className="fb-post-extra-reactions">
                        <button type="button" className="fb-post-action fb-post-more-reactions" onClick={() => setReactionMenuPostId((current) => current === item.id ? '' : item.id)} disabled={Boolean(reactingPostIds[item.id])} aria-expanded={reactionMenuPostId === item.id}>More reactions</button>
                        {reactionMenuPostId === item.id && (
                          <div className="fb-reaction-picker" role="group" aria-label="Choose your reaction">
                            {[
                              ['👍', 'Like'], ['❤️', 'Love'], ['🥰', 'Care'],
                              ['😂', 'Haha'], ['😮', 'Wow'], ['😢', 'Sad'], ['😡', 'Angry']
                            ].map(([emoji, label]) => (
                              <button key={emoji} type="button" title={label} aria-label={label} disabled={Boolean(reactingPostIds[item.id])} aria-pressed={likes.myReaction === emoji && likes.likedByMe} onClick={() => reactToPost(item.id, emoji)}>{emoji}</button>
                            ))}
                          </div>
                        )}
                      </div>
                      <button type="button" className="fb-post-action" style={likeButtonStyle} onClick={() => toggleSavedPost(item)} aria-pressed={savedPostIds.includes(item.id)}>
                        {savedPostIds.includes(item.id) ? '★ Saved' : '☆ Save'}
                      </button>
                      {!item.sharedPost && item.authorId !== user.uid && item.audience === 'Public' && (
                        <button
                          type="button"
                          className="fb-post-action"
                          onClick={() => {
                            setRepostComposerId((current) => current === item.id ? '' : item.id);
                            setRepostMessage('');
                          }}
                          aria-expanded={repostComposerId === item.id}
                        >↻ Repost</button>
                      )}
                      {item.authorId === user.uid && (
                        <>
                          <button type="button" className="fb-post-action" onClick={() => {
                            setEditingPostId(item.id);
                            setEditingPostText(item.text || '');
                            setFeedError('');
                          }}>Edit Post</button>
                          <button type="button" className="fb-post-action fb-post-delete" style={deleteButtonStyle} onClick={() => deletePost(item.id)}>
                            Delete Post
                          </button>
                        </>
                      )}
                    </div>
                    {repostComposerId === item.id && (
                      <div className="fb-repost-composer">
                        <label htmlFor={`repost-message-${item.id}`}>Add a message (optional)</label>
                        <textarea
                          id={`repost-message-${item.id}`}
                          value={repostMessage}
                          maxLength={5000}
                          onChange={(event) => setRepostMessage(event.target.value)}
                          placeholder="Say something about this post..."
                        />
                        <div className="fb-repost-composer-actions">
                          <small>{repostMessage.length}/5000</small>
                          <div>
                            <button type="button" className="fb-repost-cancel" disabled={repostingPostId === item.id} onClick={() => {
                              setRepostComposerId('');
                              setRepostMessage('');
                            }}>Cancel</button>
                            <button type="button" disabled={repostingPostId === item.id} onClick={() => repostPost(item)}>
                              {repostingPostId === item.id ? 'Reposting...' : 'Share now'}
                            </button>
                          </div>
                        </div>
                        <small className="fb-repost-privacy-note">Only public original posts can be reposted. Your repost uses your own post audience setting.</small>
                      </div>
                    )}

                  </div>
                  {expandedComments[item.id] && (
                  <div style={commentsSectionStyle}>
                    <h3 style={{ marginTop: 0 }}>
                      Comments{hasLoadedComments ? ` (${comments.length})` : ''}
                    </h3>

                    {commentHasMore[item.id] && (
                      <button
                        type="button"
                        onClick={() => loadOlderComments(item.id)}
                        disabled={Boolean(commentLoadingOlder[item.id])}
                        style={{ border: '1px solid #d0d7de', borderRadius: 18, padding: '7px 13px', background: '#f6f8fa', color: '#1877f2', cursor: commentLoadingOlder[item.id] ? 'default' : 'pointer' }}
                      >
                        {commentLoadingOlder[item.id] ? 'Loading older comments...' : 'Load older comments'}
                      </button>
                    )}
                    {!hasLoadedComments && !commentErrors[item.id] && (
                      <p style={{ color: '#777' }}>Loading comments...</p>
                    )}
                    {hasLoadedComments && comments.length === 0 && (
                      <p style={{ color: '#777' }}>
                        No comments yet. Be the first to comment!
                      </p>
                    )}

                    {comments.filter((comment) => !comment.parentCommentId).map((comment) => (
                      <div key={comment.id} style={commentStyle}>
                        <button type="button" className="fb-member-profile-link" onClick={() => openMemberProfile(comment.authorId)} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>
                          {comment.authorName || 'FACEBOOM User'}
                        </button>

                        {comment.authorUsername && (
                          <span style={commentUsernameStyle}>
                            @{comment.authorUsername}
                          </span>
                        )}

                        {editingCommentId === comment.id ? (
                          <div className="fb-comment-edit">
                            <label htmlFor={`edit-comment-${comment.id}`}>Edit your comment</label>
                            <textarea
                              id={`edit-comment-${comment.id}`}
                              value={editingCommentText}
                              maxLength={2000}
                              onChange={(event) => setEditingCommentText(event.target.value)}
                              aria-label="Edit comment text"
                            />
                            <small>{editingCommentText.length}/2000 characters</small>
                            <div className="fb-comment-edit-actions">
                              <button type="button" disabled={savingCommentEdit} onClick={() => saveCommentEdit(item.id, comment.id)}>
                                {savingCommentEdit ? 'Saving...' : 'Save changes'}
                              </button>
                              <button type="button" className="fb-comment-edit-cancel" disabled={savingCommentEdit} onClick={() => {
                                setEditingCommentId('');
                                setEditingCommentText('');
                              }}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <p style={commentTextStyle}>
                            {comment.text}
                            {comment.editedAt && <small className="fb-comment-edited-label"> · Edited</small>}
                          </p>
                        )}

                        {comment.authorId !== user.uid && (
                          <SafetyActions
                            user={user}
                            targetUid={comment.authorId}
                            targetName={comment.authorName}
                            contentType="comment"
                            contentId={comment.id}
                            parentContentId={item.id}
                          />
                        )}

                        <small style={{ color: '#888' }}>
                          {formatDate(comment.createdAt)}
                        </small>

                        {comment.authorId === user.uid && (
                          <div className="fb-comment-own-actions">
                            <button type="button" onClick={() => {
                              setEditingCommentId(comment.id);
                              setEditingCommentText(comment.text || '');
                              setCommentErrors((previous) => ({ ...previous, [item.id]: '' }));
                            }}>Edit Comment</button>
                            <button
                              type="button"
                              style={deleteCommentButtonStyle}
                              onClick={() => deleteComment(item.id, comment.id)}
                            >
                              Delete Comment
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          className="fb-comment-reply-button"
                          onClick={() => setReplyingToCommentId((current) => current === comment.id ? '' : comment.id)}
                        >
                          {replyingToCommentId === comment.id ? 'Cancel reply' : 'Reply'}
                        </button>
                        {replyingToCommentId === comment.id && (
                          <div className="fb-comment-reply-form">
                            <textarea
                              value={replyInputs[item.id]?.[comment.id] || ''}
                              maxLength={2000}
                              placeholder={`Reply to ${comment.authorName || 'this member'}...`}
                              aria-label={`Reply to comment by ${comment.authorName || 'member'}`}
                              onChange={(event) => setReplyInputs((previous) => ({
                                ...previous,
                                [item.id]: { ...(previous[item.id] || {}), [comment.id]: event.target.value }
                              }))}
                            />
                            <div className="fb-comment-reply-actions">
                              <small>{(replyInputs[item.id]?.[comment.id] || '').length}/2000</small>
                              <button type="button" disabled={Boolean(commentSubmitting[item.id]) || !(replyInputs[item.id]?.[comment.id] || '').trim()} onClick={() => addComment(item.id, comment.id)}>{commentSubmitting[item.id] ? 'Posting...' : 'Post reply'}</button>
                            </div>
                          </div>
                        )}
                        {comments.filter((reply) => reply.parentCommentId === comment.id).map((reply) => (
                          <div className="fb-comment-reply" key={reply.id}>
                            <button type="button" className="fb-member-profile-link" onClick={() => openMemberProfile(reply.authorId)} style={{ border: 0, padding: 0, background: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', fontWeight: 700, textAlign: 'left' }}>{reply.authorName || 'FACEBOOM User'}</button>
                            {reply.authorUsername && <span style={commentUsernameStyle}> @{reply.authorUsername}</span>}
                            {editingCommentId === reply.id ? (
                              <div className="fb-comment-edit">
                                <label htmlFor={`edit-reply-${reply.id}`}>Edit your reply</label>
                                <textarea
                                  id={`edit-reply-${reply.id}`}
                                  value={editingCommentText}
                                  maxLength={2000}
                                  onChange={(event) => setEditingCommentText(event.target.value)}
                                  aria-label="Edit reply text"
                                />
                                <small>{editingCommentText.length}/2000 characters</small>
                                <div className="fb-comment-edit-actions">
                                  <button type="button" disabled={savingCommentEdit} onClick={() => saveCommentEdit(item.id, reply.id)}>
                                    {savingCommentEdit ? 'Saving...' : 'Save changes'}
                                  </button>
                                  <button type="button" className="fb-comment-edit-cancel" disabled={savingCommentEdit} onClick={() => {
                                    setEditingCommentId('');
                                    setEditingCommentText('');
                                  }}>Cancel</button>
                                </div>
                              </div>
                            ) : (
                              <p style={commentTextStyle}>
                                {reply.text}
                                {reply.editedAt && <small className="fb-comment-edited-label"> · Edited</small>}
                              </p>
                            )}
                            <small style={{ color: '#888' }}>{formatDate(reply.createdAt)}</small>
                            {reply.authorId === user.uid && (
                              <div className="fb-comment-own-actions">
                                <button type="button" onClick={() => {
                                  setEditingCommentId(reply.id);
                                  setEditingCommentText(reply.text || '');
                                  setCommentErrors((previous) => ({ ...previous, [item.id]: '' }));
                                }}>Edit Reply</button>
                                <button type="button" style={deleteCommentButtonStyle} onClick={() => deleteComment(item.id, reply.id)}>Delete Reply</button>
                              </div>
                            )}
                            {reply.authorId !== user.uid && (
                              <SafetyActions user={user} targetUid={reply.authorId} targetName={reply.authorName} contentType="comment" contentId={reply.id} parentContentId={item.id} />
                            )}
                          </div>
                        ))}
                      </div>
                    ))}

                    {/* FACEBOOK LITE INLINE COMMENT COMPOSER */}
                    <div className="fb-comment-composer">
                      <input
                        type="text"
                        className="fb-comment-composer-input"
                        placeholder="Write a comment..."
                        value={commentInputs[item.id] || ''}
                        maxLength={2000}
                        aria-label="Write a comment"
                        inputMode="text"
                        enterKeyHint="send"
                        autoComplete="off"
                        autoCapitalize="sentences"
                        spellCheck
                        onTouchStart={(event) => event.currentTarget.focus({ preventScroll: true })}
                        onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })}
                        onClick={(event) => event.currentTarget.focus({ preventScroll: true })}
                        onChange={(e) =>
                          setCommentInputs((previous) => ({
                            ...previous,
                            [item.id]: e.target.value
                          }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            addComment(item.id);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="fb-comment-composer-send"
                        aria-label="Post comment"
                        disabled={Boolean(commentSubmitting[item.id]) || !(commentInputs[item.id] || '').trim()}
                        onClick={() => addComment(item.id)}
                      >
                        {commentSubmitting[item.id] ? '…' : 'Post'}
                      </button>
                    </div>
                    <small className="fb-comment-composer-count">
                      {(commentInputs[item.id] || '').length}/2000
                    </small>

                    {commentErrors[item.id] && (
                      <p style={errorStyle} role="alert" aria-live="polite">
                        {commentErrors[item.id]}
                      </p>
                    )}
                  </div>
                  )}
                </article>
              );
            })}
              </div>
              <aside className="fb-home-right-rail" aria-label="FACEBOOM information">
                <section className="fb-rail-info-card">
                  <h3>Welcome to FACEBOOM</h3>
                  <p>Connect with friends, share updates and join conversations.</p>
                  <button type="button" onClick={() => setShowGuidelines(true)}>Community guidelines</button>
                </section>
                <section className="fb-rail-info-card">
                  <h3>Your account</h3>
                  <p>Keep your profile up to date so friends can recognise you.</p>
                  <button type="button" onClick={() => setShowProfile(true)}>View your profile</button>
                </section>
                <section className="fb-rail-footer">
                  <a href="mailto:faceboom.support@gmail.com">Help &amp; support</a>
                  <span>FACEBOOM · Connect with people</span>
                </section>
              </aside>
            </div>
          </>
        )}
          </>
        )}
      </main>

      {profileImageViewer && <ProfileImageViewer image={profileImageViewer.image} label={profileImageViewer.label} onClose={() => setProfileImageViewer(null)} />}

      <nav className="fb-mobile-bottom-nav" aria-label="Quick navigation">
        <button type="button" className={!(showGuidelines || showSettings || showProfile || showNotifications || showWallet || showFriends || showMessages || showModerator || showLive || showSavedPosts) ? "active" : ""} aria-current={!(showGuidelines || showSettings || showProfile || showNotifications || showWallet || showFriends || showMessages || showModerator || showLive || showSavedPosts) ? "page" : undefined} onClick={() => {
          setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
          setShowNotifications(false); setShowWallet(false); setShowFriends(false);
          setShowMessages(false); setShowModerator(false); setShowLive(false);
          setShowSavedPosts(false); setEditingProfile(false);
        }}><span className="fb-mobile-nav-icon" aria-hidden="true">⌂</span><span>Home</span></button>
        <button type="button" className={showFriends ? "active" : ""} aria-current={showFriends ? "page" : undefined} onClick={() => {
          setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
          setShowNotifications(false); setShowWallet(false); setShowMessages(false);
          setShowModerator(false); setShowLive(false); setShowSavedPosts(false);
          setEditingProfile(false); setShowFriends(true);
        }}><span className="fb-mobile-nav-icon" aria-hidden="true">♧</span><span>Friends</span></button>
        <button type="button" className={showMessages ? "active" : ""} aria-current={showMessages ? "page" : undefined} onClick={() => {
          setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
          setShowNotifications(false); setShowWallet(false); setShowFriends(false);
          setShowMessages(true); setShowModerator(false); setShowLive(false);
          setShowSavedPosts(false); setEditingProfile(false);
        }}><span className="fb-mobile-nav-icon" aria-hidden="true">✉</span><span>Messages</span></button>
        <button type="button" className={showNotifications ? "active" : ""} aria-current={showNotifications ? "page" : undefined} onClick={() => {
          setShowGuidelines(false); setShowSettings(false); setShowProfile(false);
          setShowNotifications(true); setShowWallet(false); setShowFriends(false);
          setShowMessages(false); setShowModerator(false); setShowLive(false);
          setShowSavedPosts(false); setEditingProfile(false);
        }}><span className="fb-mobile-nav-icon" aria-hidden="true">♢{unreadNotificationCount > 0 && <i>{unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}</i>}</span><span>Alerts</span></button>
        <button type="button" className={showProfile ? "active" : ""} aria-current={showProfile ? "page" : undefined} onClick={() => {
          setShowGuidelines(false); setShowSettings(false); setShowProfile(true);
          setShowNotifications(false); setShowWallet(false); setShowFriends(false);
          setShowMessages(false); setShowModerator(false); setShowLive(false);
          setShowSavedPosts(false); setEditingProfile(false);
          setProfileMessage(''); setProfileError('');
        }}><span className="fb-mobile-nav-icon" aria-hidden="true">♙</span><span>Profile</span></button>
      </nav>
    </div>
  );
}

// STYLES

const centerStyle = {
  textAlign: 'center',
  padding: 50
};

const authPageStyle = {
  minHeight: '100vh',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  background: '#f0f2f5',
  padding: 20,
  boxSizing: 'border-box'
};

const authCardStyle = {
  background: '#fff',
  padding: 30,
  borderRadius: 12,
  width: '100%',
  maxWidth: 400,
  boxShadow: '0 2px 12px rgba(0,0,0,0.1)',
  textAlign: 'center',
  boxSizing: 'border-box'
};

const homePageStyle = {
  minHeight: '100vh',
  background: '#f0f2f5',
  fontFamily: 'Arial, sans-serif'
};

const headerStyle = {
  background: '#fff',
  padding: '15px 5%',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 15,
  boxShadow: '0 2px 5px rgba(0,0,0,0.1)'
};

const mainStyle = {
  maxWidth: 650,
  margin: '25px auto',
  padding: '0 15px'
};

const cardStyle = {
  background: '#fff',
  padding: 20,
  borderRadius: 10,
  marginBottom: 20,
  boxShadow: '0 1px 5px rgba(0,0,0,0.08)',
  overflowWrap: 'break-word'
};

const inputStyle = {
  width: '100%',
  padding: 12,
  margin: '10px 0',
  border: '1px solid #ddd',
  borderRadius: 6,
  fontSize: 15,
  boxSizing: 'border-box'
};

const textareaStyle = {
  width: '100%',
  minHeight: 100,
  padding: 12,
  margin: '10px 0',
  border: '1px solid #ddd',
  borderRadius: 6,
  fontSize: 15,
  resize: 'vertical',
  boxSizing: 'border-box'
};

const primaryButtonStyle = {
  width: '100%',
  padding: 13,
  background: '#1877f2',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  fontSize: 16,
  cursor: 'pointer',
  marginTop: 10
};

const switchButtonStyle = {
  background: 'none',
  border: 'none',
  color: '#1877f2',
  cursor: 'pointer',
  fontWeight: 'bold',
  marginLeft: 5
};

const headerButtonStyle = {
  padding: '9px 14px',
  background: '#e7f3ff',
  color: '#1877f2',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer'
};

const logoutButtonStyle = {
  padding: '9px 14px',
  background: '#e53935',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer'
};

const likeButtonStyle = {
  padding: '8px 14px',
  background: '#e7f3ff',
  color: '#1877f2',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer'
};

const deleteButtonStyle = {
  padding: '8px 14px',
  background: '#ffebee',
  color: '#c62828',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer',
  marginLeft: 10
};

const cancelButtonStyle = {
  width: '100%',
  padding: 12,
  background: '#777',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer',
  marginTop: 10
};

const profileImageStyle = {
  width: 120,
  height: 120,
  borderRadius: '50%',
  objectFit: 'cover',
  display: 'block',
  margin: '15px auto'
};

const coverPhotoStyle = {
  width: '100%',
  height: 'auto',
  aspectRatio: '2.63 / 1',
  minHeight: 0,
  maxHeight: 'none',
  borderRadius: 10,
  backgroundColor: '#dce6f1',
  backgroundSize: 'cover',
  backgroundPosition: 'center',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  margin: '12px 0 0'
};

const coverPlaceholderStyle = {
  color: '#52606d',
  fontWeight: 'bold'
};

const helperTextStyle = {
  display: 'block',
  color: '#687684',
  fontSize: 12,
  marginTop: -4,
  marginBottom: 8
};

const avatarStyle = {
  width: 120,
  height: 120,
  borderRadius: '50%',
  background: '#1877f2',
  color: '#fff',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  fontSize: 45,
  margin: '15px auto'
};

const labelStyle = {
  display: 'block',
  textAlign: 'left',
  fontWeight: 'bold',
  marginTop: 12
};

const bioStyle = {
  background: '#f7f8fa',
  padding: 15,
  borderRadius: 8,
  margin: '15px 0',
  textAlign: 'left'
};

const mediaSelectorStyle = {
  marginTop: 10,
  marginBottom: 10
};

const mediaLabelStyle = {
  display: 'inline-block',
  background: '#e7f3ff',
  color: '#1877f2',
  padding: '12px 16px',
  borderRadius: 7,
  cursor: 'pointer',
  fontWeight: 'bold'
};

const previewContainerStyle = {
  marginTop: 15,
  padding: 10,
  background: '#f7f8fa',
  borderRadius: 8
};

const previewMediaStyle = {
  width: '100%',
  maxHeight: 350,
  objectFit: 'contain',
  borderRadius: 8
};

const removeMediaButtonStyle = {
  display: 'block',
  marginTop: 10,
  padding: '8px 12px',



  
  background: '#ffebee',
  color: '#c62828',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer'
};

const postMediaContainerStyle = {
  marginTop: 15,
  marginBottom: 15,
  width: '100%'
};

const postMediaStyle = {
  width: '100%',
  maxHeight: 500,
  objectFit: 'contain',
  borderRadius: 8,
  background: '#f0f2f5'
};

const postTextStyle = {
  lineHeight: 1.6,
  whiteSpace: 'pre-wrap',
  margin: '15px 0'
};

const commentsSectionStyle = {
  marginTop: 20,
  paddingTop: 15,
  borderTop: '1px solid #eee'
};

const commentStyle = {
  background: '#f7f8fa',
  padding: 12,
  borderRadius: 8,
  marginBottom: 10,
  overflowWrap: 'break-word'
};

const commentUsernameStyle = {
  color: '#1877f2',
  marginLeft: 8,
  fontSize: 13
};

const commentTextStyle = {
  margin: '8px 0',
  whiteSpace: 'pre-wrap',
  lineHeight: 1.5
};

const commentInputStyle = {
  width: '100%',
  minHeight: 70,
  padding: 12,
  marginTop: 15,
  border: '1px solid #ddd',
  borderRadius: 6,
  fontSize: 14,
  resize: 'vertical',
  boxSizing: 'border-box'
};

const commentButtonStyle = {
  padding: '10px 16px',
  background: '#1877f2',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  cursor: 'pointer',
  marginTop: 10
};

const deleteCommentButtonStyle = {
  display: 'block',
  padding: '5px 10px',
  background: '#ffebee',
  color: '#c62828',
  border: 'none',
  borderRadius: 5,
  cursor: 'pointer',
  marginTop: 8,
  fontSize: 12
};

const dividerStyle = {
  border: 'none',
  borderTop: '1px solid #eee'
};

const errorStyle = {
  color: '#d93025',
  fontSize: 14
};

const successStyle = {
  color: '#188038',
  fontWeight: 'bold',
  marginTop: 15
};

export default App;