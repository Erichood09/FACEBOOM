import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  documentId,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  writeBatch,
  where
} from 'firebase/firestore';
import { db } from './firebase';
import SafetyActions from './SafetyActions';

const conversationIdFor = (a, b) => [a, b].sort().join('_');

function initialsFor(person) {
  return (person?.fullName || person?.username || 'M')
    .split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join('');
}

function renderMessageText(value) {
  return String(value || '').split(/(https?:\/\/[^\s]+)/g).map((part, index) =>
    /^https?:\/\//i.test(part)
      ? <a key={index} href={part} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'underline', overflowWrap: 'anywhere' }}>{part}</a>
      : part
  );
}

function MessageAvatar({ person, style }) {
  if (person?.photoURL) {
    return <img className="fb-message-avatar fb-message-avatar-image" src={person.photoURL} alt={`${person.fullName || 'Member'} profile`} loading="lazy" style={style} />;
  }
  return <span className="fb-message-avatar" style={style}>{initialsFor(person)}</span>;
}

function inboxSummary(userUid, otherUid, conversationId, conversation) {
  return {
    conversationId,
    participants: [userUid, otherUid].sort(),
    otherUid,
    lastMessage: conversation.lastMessage || '',
    lastSenderId: conversation.lastSenderId || '',
    ...(conversation.lastMessageId ? { lastMessageId: conversation.lastMessageId } : {}),
    // Keep the original activity timestamp so repairing a legacy inbox entry
    // does not incorrectly move an old conversation to the top of the inbox.
    updatedAt: conversation.updatedAt || serverTimestamp()
  };
}

export default function MessagesPanel({ user, profile, onBack, initialConversationId = '', onInitialConversationHandled, initialDraft = '', onShareDraftHandled }) {
  const [people, setPeople] = useState([]);
  const [blockedUserIds, setBlockedUserIds] = useState([]);
  const [blockListsLoaded, setBlockListsLoaded] = useState(false);
  const [blockListsError, setBlockListsError] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [olderConversations, setOlderConversations] = useState([]);
  const [inboxHasMore, setInboxHasMore] = useState(false);
  const [loadingOlderInbox, setLoadingOlderInbox] = useState(false);
  const inboxCursorRef = useRef(null);
  const inboxHasLoadedOlderRef = useRef(false);
  const [inboxLoaded, setInboxLoaded] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageCursor, setMessageCursor] = useState(null);
  const [messageHasMore, setMessageHasMore] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const activeConversationIdRef = useRef('');
  const hasLoadedOlderMessagesRef = useRef(false);
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState({});
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [readReceiptsEnabled, setReadReceiptsEnabled] = useState(null);


  useEffect(() => {
    let active = true;
    getDoc(doc(db, 'users', user.uid, 'settings', 'privacy'))
      .then((snapshot) => {
        if (active) setReadReceiptsEnabled(snapshot.exists()
          ? snapshot.data().readReceipts !== false
          : true);
      })
      .catch((err) => {
        console.warn('Load read receipt preference:', err);
        if (active) setReadReceiptsEnabled(false);
      });
    return () => { active = false; };
  }, [user.uid]);

  useEffect(() => {
    // Never carry a previous account's block state into a new session.
    setBlockListsLoaded(false);
    setBlockListsError(false);
    setBlockedUserIds([]);
    setPeople([]);
    setSelectedPerson(null);
    setMessages([]);
    setLoadingPeople(true);
    setError('');

    let active = true;
    let failed = false;
    let ownBlocks = [];
    let incomingBlocks = [];
    let ownBlocksLoaded = false;
    let incomingBlocksLoaded = false;
    const failClosed = (err, source) => {
      if (!active) return;
      failed = true;
      setBlockListsError(true);
      setBlockListsLoaded(false);
      setBlockedUserIds([]);
      setPeople([]);
      setSelectedPerson(null);
      setMessages([]);
      setLoadingPeople(false);
      setError('Your block list could not be checked. Member search and inbox previews are paused to protect your privacy. Refresh the page to try again.');
      console.error(source, err);
    };
    const updateHiddenMembers = () => {
      if (!active || failed) return;
      setBlockedUserIds([...new Set([...ownBlocks, ...incomingBlocks])]);
      if (ownBlocksLoaded && incomingBlocksLoaded) setBlockListsLoaded(true);
    };
    const unsubscribeOwn = onSnapshot(collection(db, 'users', user.uid, 'blocked'), (snap) => {
      if (!active || failed) return;
      ownBlocks = snap.docs.map((item) => item.id);
      ownBlocksLoaded = true;
      updateHiddenMembers();
    }, (err) => failClosed(err, 'Load block list:'));
    const unsubscribeIncoming = onSnapshot(collection(db, 'users', user.uid, 'blockedBy'), (snap) => {
      if (!active || failed) return;
      incomingBlocks = snap.docs.map((item) => item.id);
      incomingBlocksLoaded = true;
      updateHiddenMembers();
    }, (err) => failClosed(err, 'Load incoming block list:'));
    return () => {
      active = false;
      unsubscribeOwn();
      unsubscribeIncoming();
    };
  }, [user.uid]);

  useEffect(() => {
    let active = true;
    async function loadPeople() {
      if (blockListsError) {
        setLoadingPeople(false);
        return;
      }
      if (!blockListsLoaded) {
        setLoadingPeople(true);
        return;
      }
      const hiddenIds = [...new Set(blockedUserIds)];
      try {
        const directory = collection(db, 'publicProfiles');
        // Firestore's not-in operator accepts at most 10 values. Exclude the
        // first 10 server-side, then filter every blocked ID in filteredPeople.
        const directoryQuery = hiddenIds.length > 0
          ? query(directory, where(documentId(), 'not-in', hiddenIds.slice(0, 10)))
          : directory;
        const snap = await getDocs(directoryQuery);
        if (!active) return;
        setPeople(snap.docs
          .filter((item) => item.id !== user.uid)
          .map((item) => ({ uid: item.id, ...item.data() })));
      } catch (err) {
        console.error('Load message directory:', err);
        if (active) setError('Unable to load members. Check your Firestore rules.');
      } finally {
        if (active) setLoadingPeople(false);
      }
    }
    loadPeople();
    return () => { active = false; };
  }, [user.uid, blockedUserIds, blockListsLoaded, blockListsError]);

  useEffect(() => {
    if (selectedPerson && blockedUserIds.includes(selectedPerson.uid)) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[selectedPerson.uid];
        return next;
      });
      setSelectedPerson(null);
      setMessages([]);
      setError(blockListsError
        ? 'Your block list could not be checked. Messaging is paused to protect your privacy.'
        : 'This member is blocked. You can manage blocked members in Find Friends.');
    }
  }, [blockedUserIds, selectedPerson, blockListsError]);

  // The inbox query is scoped to the signed-in member's own path. Firestore
  // can authorize this query without trying to filter cross-user block records.
  useEffect(() => {
    inboxCursorRef.current = null;
    inboxHasLoadedOlderRef.current = false;
    setConversations([]);
    setOlderConversations([]);
    setInboxLoaded(false);
    setInboxHasMore(false);
    let active = true;
    const inboxQuery = query(
      collection(db, 'users', user.uid, 'inbox'),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const unsubscribe = onSnapshot(inboxQuery, (snap) => {
      if (!active) return;
      setConversations(snap.docs.map((item) => ({ id: item.id, ...item.data() })));
      if (!inboxHasLoadedOlderRef.current) {
        inboxCursorRef.current = snap.docs[snap.docs.length - 1] || null;
        setInboxHasMore(snap.docs.length === 50);
      }
      setInboxLoaded(true);
    }, (err) => {
      if (!active) return;
      console.error('Load inbox:', err);
      setError(`Inbox error (${err.code || 'unknown'}): ${err.message || 'Unable to load your inbox.'}`);
      setInboxLoaded(true);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [user.uid]);

  const allConversations = useMemo(() => {
    const merged = new Map();
    [...olderConversations, ...conversations].forEach((item) => merged.set(item.id, item));
    return [...merged.values()].sort((a, b) => {
      const activityDifference = (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0);
      return activityDifference || b.id.localeCompare(a.id);
    });
  }, [conversations, olderConversations]);

  const filteredPeople = useMemo(() => {
    const term = search.trim().toLowerCase();
    const availablePeople = people.filter((person) => !blockedUserIds.includes(person.uid));
    if (!term) return availablePeople;
    return availablePeople.filter((person) =>
      `${person.fullName || ''} ${person.username || ''} ${person.country || ''}`
        .toLowerCase().includes(term)
    );
  }, [people, search, blockedUserIds]);

  // Do not render inbox previews until both block directions are known.
  // Otherwise a stale summary can flash before the block listeners resolve.
  const visibleConversations = blockListsLoaded && !blockListsError
    ? allConversations.filter((conversation) =>
      conversation.otherUid && !blockedUserIds.includes(conversation.otherUid)
    )
    : [];

  const selectedConversation = selectedPerson
    ? allConversations.find((item) => item.id === conversationIdFor(user.uid, selectedPerson.uid))
    : null;
  const draft = selectedPerson ? (drafts[selectedPerson.uid] || '') : '';

  async function openPerson(person) {
    if (!person || blockListsError || !blockListsLoaded || blockedUserIds.includes(person.uid)) return;
    setSelectedPerson(person);
    setMessages([]);
    if (initialDraft.trim()) {
      setDrafts((current) => ({ ...current, [person.uid]: initialDraft }));
      onShareDraftHandled?.();
    }
    setError('');

    // Lazy migration: when a member opens an older conversation, create the
    // two owner-scoped inbox summaries so it appears in both inboxes.
    try {
      const conversationId = conversationIdFor(user.uid, person.uid);
      const conversationRef = doc(db, 'conversations', conversationId);
      const ownInboxRef = doc(db, 'users', user.uid, 'inbox', conversationId);
      const [existing, ownInbox] = await Promise.all([
        getDoc(conversationRef),
        getDoc(ownInboxRef)
      ]);
      // Repair only this member's missing legacy summary. Opening a chat must
      // not rewrite either participant's activity timestamp or inbox ordering.
      if (existing.exists() && !ownInbox.exists()) {
        await setDoc(
          ownInboxRef,
          inboxSummary(user.uid, person.uid, conversationId, existing.data())
        );
      }
    } catch (err) {
      // Opening a new chat has no conversation to migrate. A blocked or
      // inaccessible old conversation will show a clear message on send.
      console.info('Inbox migration skipped:', err.code || err.message);
    }
  }

  useEffect(() => {
    if (!selectedPerson || !selectedConversation) {
      activeConversationIdRef.current = '';
      hasLoadedOlderMessagesRef.current = false;
      setMessages([]);
      setMessageCursor(null);
      setMessageHasMore(false);
      return undefined;
    }
    activeConversationIdRef.current = selectedConversation.id;
    hasLoadedOlderMessagesRef.current = false;
    setMessages([]);
    setLoadingOlderMessages(false);
    setMessageCursor(null);
    setMessageHasMore(false);
    const messagesQuery = query(
      collection(db, 'conversations', selectedConversation.id, 'messages'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    let active = true;
    const unsubscribe = onSnapshot(messagesQuery, (snap) => {
      if (!active) return;
      const latest = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
      if (!hasLoadedOlderMessagesRef.current) {
        setMessageCursor(snap.docs[snap.docs.length - 1] || null);
        setMessageHasMore(snap.docs.length === 50);
      }
      // Merge the bounded live window with any older pages already loaded.
      // Keep the full local history in chronological display order.
      setMessages((current) => {
        const merged = new Map(current.map((item) => [item.id, item]));
        latest.forEach((item) => merged.set(item.id, item));
        return [...merged.values()].sort((a, b) =>
          (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
        );
      });
    }, (err) => {
      console.error('Load messages:', err);
      if (active) setError('Unable to load this conversation. It may be blocked or unavailable.');
    });
    return () => {
      active = false;
      unsubscribe();
      if (activeConversationIdRef.current === selectedConversation.id) activeConversationIdRef.current = '';
    };
  }, [selectedPerson?.uid, selectedConversation?.id]);

  async function loadOlderInbox() {
    if (!inboxCursorRef.current || !inboxHasMore || loadingOlderInbox) return;
    setLoadingOlderInbox(true);
    setError('');
    try {
      const olderSnapshot = await getDocs(query(
        collection(db, 'users', user.uid, 'inbox'),
        orderBy('updatedAt', 'desc'),
        startAfter(inboxCursorRef.current),
        limit(50)
      ));
      const page = olderSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      setOlderConversations((current) => {
        const merged = new Map(current.map((item) => [item.id, item]));
        page.forEach((item) => merged.set(item.id, item));
        return [...merged.values()];
      });
      if (olderSnapshot.docs.length > 0) {
        inboxCursorRef.current = olderSnapshot.docs[olderSnapshot.docs.length - 1];
        inboxHasLoadedOlderRef.current = true;
      }
      setInboxHasMore(olderSnapshot.docs.length === 50);
    } catch (err) {
      console.error('Load older conversations:', err);
      setError('Unable to load older conversations. Please try again.');
    } finally {
      setLoadingOlderInbox(false);
    }
  }

  async function loadOlderMessages() {
    if (!selectedConversation || !messageCursor || !messageHasMore || loadingOlderMessages) return;
    const conversationId = selectedConversation.id;
    setLoadingOlderMessages(true);
    setError('');
    try {
      const olderSnapshot = await getDocs(query(
        collection(db, 'conversations', conversationId, 'messages'),
        orderBy('createdAt', 'desc'),
        startAfter(messageCursor),
        limit(50)
      ));
      if (activeConversationIdRef.current !== conversationId) return;
      hasLoadedOlderMessagesRef.current = true;
      const older = olderSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      setMessages((current) => {
        const merged = new Map(current.map((item) => [item.id, item]));
        older.forEach((item) => merged.set(item.id, item));
        return [...merged.values()].sort((a, b) =>
          (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
        );
      });
      setMessageCursor(olderSnapshot.docs[olderSnapshot.docs.length - 1] || messageCursor);
      setMessageHasMore(olderSnapshot.docs.length === 50);
    } catch (err) {
      if (activeConversationIdRef.current === conversationId) {
        console.error('Load older messages:', err);
        setError('Unable to load older messages. Please try again.');
      }
    } finally {
      if (activeConversationIdRef.current === conversationId) setLoadingOlderMessages(false);
    }
  }


  // Record a read receipt only when the current member has enabled them.
  // The Firestore rules independently verify that only the recipient can do this.
  useEffect(() => {
    if (!selectedConversation || readReceiptsEnabled !== true || messages.length === 0) return;
    const unreadIncoming = messages
      .filter((item) => item.senderId !== user.uid && !item.readAt)
      .slice(0, 450);
    if (unreadIncoming.length === 0) return;
    const batch = writeBatch(db);
    unreadIncoming.forEach((item) => {
      batch.update(doc(db, 'conversations', selectedConversation.id, 'messages', item.id), {
        readAt: serverTimestamp()
      });
    });
    batch.commit().catch((err) => console.warn('Update message read receipts:', err));
  }, [messages, readReceiptsEnabled, selectedConversation?.id, user.uid]);

  async function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !selectedPerson || sending) return;
    if (text.length > 4000) {
      setError('Messages must be 4,000 characters or fewer.');
      return;
    }
    if (blockListsError || blockedUserIds.includes(selectedPerson.uid)) {
      setError(blockListsError
        ? 'Your block list could not be checked. Messaging is paused to protect your privacy.'
        : 'You cannot message a member you have blocked.');
      return;
    }

    setSending(true);
    setError('');
    try {
      const otherUid = selectedPerson.uid;
      const conversationId = conversationIdFor(user.uid, otherUid);
      const conversationRef = doc(db, 'conversations', conversationId);
      const existing = await getDoc(conversationRef);
      const participants = [user.uid, otherUid].sort();
      const batch = writeBatch(db);
      const messageRef = doc(collection(db, 'conversations', conversationId, 'messages'));

      if (!existing.exists()) {
        batch.set(conversationRef, {
          participants,
          createdBy: user.uid,
          lastMessage: text,
          lastSenderId: user.uid,
          lastMessageId: messageRef.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        batch.update(conversationRef, {
          lastMessage: text,
          lastSenderId: user.uid,
          lastMessageId: messageRef.id,
          updatedAt: serverTimestamp()
        });
      }
      batch.set(messageRef, {
        text,
        senderId: user.uid,
        senderName: profile.fullName || user.email || 'FACEBOOM Member',
        createdAt: serverTimestamp(),
        readAt: null
      });
      const summary = {
        conversationId,
        participants,
        lastMessage: text,
        lastSenderId: user.uid,
        lastMessageId: messageRef.id,
        updatedAt: serverTimestamp()
      };
      batch.set(doc(db, 'users', user.uid, 'inbox', conversationId), {
        ...summary,
        otherUid
      });
      batch.set(doc(db, 'users', otherUid, 'inbox', conversationId), {
        ...summary,
        otherUid: user.uid
      });

      await batch.commit();

      // Notification preferences must never prevent the actual message from
      // being delivered. Create the alert separately so Firestore can reject
      // it when the recipient has disabled message notifications.
      try {
        await setDoc(doc(collection(db, 'users', otherUid, 'notifications')), {
          type: 'message',
          actorUid: user.uid,
          recipientUid: otherUid,
          actorName: profile.fullName || 'FACEBOOM Member',
          actorUsername: profile.username || '',
          conversationId,
          messageId: messageRef.id,
          createdAt: serverTimestamp(),
          readAt: null
        });
      } catch (notificationError) {
        if (notificationError.code !== 'permission-denied') {
          console.warn('Message sent, but its notification could not be created:', notificationError);
        }
      }
      setDrafts((current) => {
        const next = { ...current };
        delete next[otherUid];
        return next;
      });
    } catch (err) {
      console.error('Send message:', err);
      setError(err.code === 'permission-denied'
        ? 'This member’s privacy settings do not allow you to start a new conversation.'
        : (err.message || 'Unable to send your message. Please try again.'));
    } finally {
      setSending(false);
    }
  }

  function openConversation(conversation) {
    const person = people.find((item) => item.uid === conversation.otherUid);
    openPerson(person || {
      uid: conversation.otherUid,
      fullName: 'FACEBOOM Member',
      username: ''
    });
  }

  useEffect(() => {
    if (!initialConversationId) return undefined;
    if (blockListsError) {
      setError('Your block list could not be checked. This conversation cannot be opened until privacy checks are available.');
      onInitialConversationHandled?.();
      return undefined;
    }
    if (!blockListsLoaded || !inboxLoaded) return undefined;

    let active = true;
    async function openRequestedConversation() {
      let conversation = allConversations.find((item) => item.id === initialConversationId);
      if (!conversation) {
        try {
          const summary = await getDoc(doc(db, 'users', user.uid, 'inbox', initialConversationId));
          if (summary.exists()) conversation = { id: summary.id, ...summary.data() };
        } catch (err) {
          console.warn('Load requested inbox conversation:', err);
        }
      }
      if (!active) return;
      if (!conversation || !conversation.otherUid || blockedUserIds.includes(conversation.otherUid)) {
        setError('This conversation is no longer available in your inbox.');
        onInitialConversationHandled?.();
        return;
      }
      const person = people.find((item) => item.uid === conversation.otherUid) || {
        uid: conversation.otherUid,
        fullName: 'FACEBOOM Member',
        username: ''
      };
      setSelectedPerson(person);
      setMessages([]);
      setError('');
      onInitialConversationHandled?.();
    }
    openRequestedConversation();
    return () => { active = false; };
  }, [
    initialConversationId,
    blockListsLoaded,
    blockListsError,
    inboxLoaded,
    allConversations,
    people,
    blockedUserIds,
    user.uid,
    onInitialConversationHandled
  ]);

  function returnToInbox() {
    setSelectedPerson(null);
    setMessages([]);
    setError('');
  }

  const panelStyle = { background: '#fff', border: '1px solid #e4e6eb', borderRadius: 12, padding: 16, marginBottom: 16 };
  const buttonStyle = { border: '1px solid #d0d7de', background: '#f6f8fa', borderRadius: 8, padding: '9px 12px', cursor: 'pointer' };

  return (
    <section className="fb-messages-panel" style={{ width: '100%', maxWidth: 900, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <h2 style={{ color: '#1877f2', margin: 0, fontSize: 22 }}>Messages</h2>
        <button type="button" style={buttonStyle} onClick={onBack}>Back to Home</button>
      </div>
      {error && <p role="alert" style={{ color: '#b42318', background: '#fff1f0', padding: 10, borderRadius: 8, marginBottom: 12 }}>{error}</p>}

      {!selectedPerson ? (
        <div className="fb-messenger-inbox" style={{ ...panelStyle, padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '18px 18px 12px', borderBottom: '1px solid #e4e6eb' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 19 }}>Your conversations</h3>
            <label htmlFor="fb-new-message-search" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#65676b', marginBottom: 6 }}>Start a new message</label>
            <input
              id="fb-new-message-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or username"
              style={{ width: '100%', padding: 12, border: '1px solid #ccd0d5', borderRadius: 22, background: '#f0f2f5' }}
            />
          </div>

          {search.trim() && (
            <div style={{ borderBottom: '1px solid #e4e6eb', padding: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#65676b', margin: '0 6px 8px' }}>MEMBERS</div>
              {loadingPeople ? <p style={{ padding: 8, color: '#65676b' }}>Finding members...</p>
                : filteredPeople.length === 0 ? <p style={{ padding: 8, color: '#65676b' }}>No matching members found.</p>
                : filteredPeople.slice(0, 30).map((person) => (
                  <button key={person.uid} type="button" onClick={() => openPerson(person)} className="fb-message-person-row">
                    <MessageAvatar person={person} />
                    <span style={{ minWidth: 0, textAlign: 'left' }}>
                      <strong style={{ display: 'block', color: '#1c1e21' }}>{person.fullName || 'FACEBOOM Member'}</strong>
                      <small style={{ color: '#65676b' }}>@{person.username || 'member'}{person.country ? ` · ${person.country}` : ''}</small>
                    </span>
                  </button>
                ))}
            </div>
          )}

          <div style={{ padding: '14px 18px 8px' }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Recent messages</h3>
          </div>
          {visibleConversations.length === 0 ? (
            <p style={{ color: '#65676b', textAlign: 'center', padding: '28px 18px' }}>
              {blockListsLoaded
                ? 'No conversations yet. Search for a member above, then select their name to open a chat.'
                : 'Checking your privacy settings before showing conversations…'}
            </p>
          ) : visibleConversations.map((conversation) => {
            const person = people.find((item) => item.uid === conversation.otherUid) || {
              uid: conversation.otherUid, fullName: 'FACEBOOM Member', username: ''
            };
            return (
              <button key={conversation.id} type="button" onClick={() => openConversation(conversation)} className="fb-message-person-row">
                <MessageAvatar person={person} />
                <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                  <strong style={{ display: 'block', color: '#1c1e21' }}>{person.fullName}</strong>
                  <small style={{ display: 'block', color: '#65676b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {conversation.lastSenderId === user.uid ? 'You: ' : ''}{conversation.lastMessage || 'Open conversation'}
                  </small>
                </span>
                <span aria-hidden="true" style={{ color: '#8a8d91', fontSize: 22 }}>›</span>
              </button>
            );
          })}
          {inboxHasMore && (
            <div style={{ padding: '12px 18px', textAlign: 'center', borderTop: '1px solid #e4e6eb' }}>
              <button type="button" onClick={loadOlderInbox} disabled={loadingOlderInbox} style={buttonStyle}>
                {loadingOlderInbox ? 'Loading older conversations…' : 'Load older conversations'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="fb-messenger-chat" style={{ ...panelStyle, padding: 0, minHeight: 560, height: 'min(72vh, 760px)', display: 'flex', flexDirection: 'column', overflow: 'hidden', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: '1px solid #e4e6eb', boxShadow: '0 1px 2px rgba(0,0,0,.04)' }}>
            <button type="button" onClick={returnToInbox} aria-label="Back to conversations" style={{ ...buttonStyle, border: 0, background: 'transparent', color: '#1877f2', fontSize: 15, fontWeight: 700, padding: '8px 4px' }}>‹ Chats</button>
            <MessageAvatar person={selectedPerson} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <strong style={{ display: 'block', color: '#1c1e21' }}>{selectedPerson.fullName || 'FACEBOOM Member'}</strong>
              <small style={{ color: '#65676b' }}>@{selectedPerson.username || 'member'}</small>
            </div>
            <SafetyActions user={user} targetUid={selectedPerson.uid} targetName={selectedPerson.fullName} contentType="account" contentId={selectedPerson.uid} />
          </div>

          <div className="fb-message-history" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: 16, background: '#fff' }}>
            {messageHasMore && (
              <button type="button" onClick={loadOlderMessages} disabled={loadingOlderMessages} style={{ alignSelf: 'center', border: '1px solid #d0d7de', borderRadius: 18, padding: '7px 13px', background: '#f6f8fa', color: '#1877f2', cursor: loadingOlderMessages ? 'default' : 'pointer' }}>
                {loadingOlderMessages ? 'Loading older messages...' : 'Load older messages'}
              </button>
            )}
            {!selectedConversation && messages.length === 0 && (
              <div style={{ margin: 'auto', textAlign: 'center', color: '#65676b', maxWidth: 280 }}>
                <MessageAvatar person={selectedPerson} style={{ margin: '0 auto 10px', width: 58, height: 58, fontSize: 20 }} />
                <strong style={{ display: 'block', color: '#1c1e21' }}>{selectedPerson.fullName || 'FACEBOOM Member'}</strong>
                <p style={{ marginTop: 5, fontSize: 13 }}>This is the beginning of your conversation. Send a message to get started.</p>
              </div>
            )}
            {messages.map((message) => {
              const mine = message.senderId === user.uid;
              return (
                <div key={message.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: 'min(78%, 520px)' }}>
                  <div style={{ background: mine ? '#1877f2' : '#f0f2f5', color: mine ? '#fff' : '#1c1e21', padding: '10px 14px', borderRadius: mine ? '18px 18px 4px 18px' : '18px 18px 18px 4px', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>
                    {renderMessageText(message.text)}
                  </div>
                  {!mine && <SafetyActions user={user} targetUid={message.senderId} targetName={message.senderName || selectedPerson.fullName} contentType="message" contentId={message.id} conversationId={selectedConversation?.id} />}
                  {mine && message.readAt && <small style={{ display: 'block', marginTop: 3, color: '#1877f2', textAlign: 'right' }}>Seen</small>}
                </div>
              );
            })}
          </div>

          <form onSubmit={sendMessage} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: 12, borderTop: '1px solid #e4e6eb', background: '#fff' }}>
            <input
              value={draft}
              onChange={(event) => setDrafts((current) => ({ ...current, [selectedPerson.uid]: event.target.value }))}
              maxLength={4000}
              aria-label={`Message ${selectedPerson.fullName || 'member'}`}
              placeholder="Aa"
              style={{ flex: 1, minWidth: 0, padding: '12px 16px', border: 0, borderRadius: 22, background: '#f0f2f5' }}
            />
            <button type="submit" disabled={sending || !draft.trim()} aria-label="Send message" style={{ border: 0, borderRadius: 20, padding: '11px 17px', background: '#1877f2', color: '#fff', fontWeight: 700, opacity: sending || !draft.trim() ? 0.55 : 1 }}>
              {sending ? 'Sending…' : 'Send'}
            </button>
          </form>
        </div>
      )}
      <style>{`
        .fb-message-person-row { display:flex; align-items:center; gap:12px; width:100%; padding:12px 18px; border:0; border-bottom:1px solid #f0f2f5; background:#fff; cursor:pointer; text-align:left; }
        .fb-message-person-row:hover { background:#f7f8fa; }
        .fb-message-avatar { display:flex; align-items:center; justify-content:center; flex:0 0 46px; width:46px; height:46px; border-radius:50%; background:#e7f3ff; color:#1877f2; font-weight:700; font-size:15px; }
        .fb-message-avatar-image { object-fit:cover; }
        @media(max-width:600px) { .fb-messenger-chat { height:calc(100dvh - 150px) !important; min-height:440px !important; } .fb-message-person-row { padding:12px; } }
      `}</style>
    </section>
  );
}
