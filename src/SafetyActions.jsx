import { useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch
} from 'firebase/firestore';
import { db } from './firebase';

export default function SafetyActions({ user, targetUid, targetName, contentType, contentId, parentContentId, conversationId }) {
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState('harassment');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function submitReport(event) {
    event.preventDefault();
    if (!user || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const reportRef = doc(collection(db, 'reports'));
      const batch = writeBatch(db);
      batch.set(reportRef, {
        reporterId: user.uid,
        targetUid: targetUid || '',
        contentType: contentType || 'account',
        contentId: contentId || '',
        ...(parentContentId ? { parentContentId } : {}),
        ...(conversationId ? { conversationId } : {}),
        reason,
        details: details.trim().slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp()
      });
      batch.set(doc(db, 'reportRateLimits', user.uid), {
        lastReportAt: serverTimestamp(),
        lastReportId: reportRef.id
      });
      await batch.commit();
      setDetails('');
      setReportOpen(false);
      setStatus('Report submitted. Thank you for helping keep FACEBOOM safe.');
    } catch (error) {
      console.error('Report submission failed:', error);
      setStatus('Unable to submit this report. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleBlock() {
    if (!user || !targetUid || targetUid === user.uid || busy) return;
    setBusy(true);
    setStatus('');
    const blockRef = doc(db, 'users', user.uid, 'blocked', targetUid);
    const blockedByRef = doc(db, 'users', targetUid, 'blockedBy', user.uid);
    let blockSaved = false;
    try {
      // Friend-request reads become forbidden as soon as the block exists.
      // Read both deterministic request documents inside the same transaction
      // that creates the block, then remove any existing requests atomically.
      const didBlock = await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(blockRef);
        if (existing.exists()) {
          transaction.delete(blockRef);
          transaction.delete(blockedByRef);
          return false;
        }

        const outgoingRequestRef = doc(db, 'friendRequests', `${user.uid}_${targetUid}`);
        const incomingRequestRef = doc(db, 'friendRequests', `${targetUid}_${user.uid}`);
        const [outgoingRequest, incomingRequest] = await Promise.all([
          transaction.get(outgoingRequestRef),
          transaction.get(incomingRequestRef)
        ]);

        transaction.set(blockRef, {
          uid: targetUid,
          fullName: targetName || 'FACEBOOM Member',
          createdAt: serverTimestamp()
        });
        transaction.set(blockedByRef, {
          uid: user.uid,
          createdAt: serverTimestamp()
        });
        // Blocking ends the friendship and removes either direction of request.
        transaction.delete(doc(db, 'users', user.uid, 'friends', targetUid));
        transaction.delete(doc(db, 'users', targetUid, 'friends', user.uid));
        if (outgoingRequest.exists()) transaction.delete(outgoingRequestRef);
        if (incomingRequest.exists()) transaction.delete(incomingRequestRef);
        return true;
      });

      if (!didBlock) {
        setStatus('This member has been unblocked. The old conversation will stay out of the inbox until a new message is sent.');
        return;
      }
      blockSaved = true;

      const inboxQuery = query(
        collection(db, 'users', user.uid, 'inbox'),
        where('otherUid', '==', targetUid)
      );
      const inboxSnap = await getDocs(inboxQuery);
      const conversations = inboxSnap.docs;

      // Firestore batches allow at most 500 writes. Delete two inbox
      // summaries per conversation in smaller sequential batches.
      for (let offset = 0; offset < conversations.length; offset += 200) {
        const batch = writeBatch(db);
        const chunk = conversations.slice(offset, offset + 200);
        chunk.forEach((item) => {
          const conversationId = item.id;
          batch.delete(doc(db, 'users', user.uid, 'inbox', conversationId));
          batch.delete(doc(db, 'users', targetUid, 'inbox', conversationId));
        });
        await batch.commit();
      }

      setStatus('This member has been blocked, removed from your friends and pending requests, and cleared from both inboxes.');
    } catch (error) {
      console.error('Block action failed:', error);
      setStatus(blockSaved
        ? 'The member is blocked, but some inbox cleanup could not be completed. Messaging and conversation access remain blocked.'
        : 'Unable to update your block list. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!user) return null;
  const canBlock = targetUid && targetUid !== user.uid;

  return (
    <div className="fb-safety-actions">
      {contentType && contentId && (
        <button type="button" className="fb-safety-link" onClick={() => setReportOpen((open) => !open)}>Report</button>
      )}
      {canBlock && (
        <button type="button" className="fb-safety-link" onClick={toggleBlock} disabled={busy}>
          Block / Unblock
        </button>
      )}
      {reportOpen && (
        <form className="fb-report-form" onSubmit={submitReport}>
          <label>
            Reason
            <select value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="harassment">Harassment or bullying</option>
              <option value="hate">Hate or discrimination</option>
              <option value="violence">Threats or violence</option>
              <option value="sexual">Sexual or exploitative content</option>
              <option value="spam">Spam or scam</option>
              <option value="privacy">Privacy violation</option>
              <option value="other">Other concern</option>
            </select>
          </label>
          <label>
            Additional details (optional)
            <textarea value={details} maxLength={1000} onChange={(event) => setDetails(event.target.value)} placeholder="Describe the concern..." />
          </label>
          <button type="submit" disabled={busy}>{busy ? 'Submitting...' : 'Submit report'}</button>
          <button type="button" onClick={() => setReportOpen(false)}>Cancel</button>
        </form>
      )}
      {status && <small role="status">{status}</small>}
    </div>
  );
}
