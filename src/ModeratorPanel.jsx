import { useEffect, useRef, useState } from 'react';
import {
  collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, startAfter,
  runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch
} from 'firebase/firestore';
import { db } from './firebase';

function displayDate(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : 'Not available';
}

export default function ModeratorPanel({ user, onBack }) {
  const [reports, setReports] = useState([]);
  const [reportCursor, setReportCursor] = useState(null);
  const [reportHasMore, setReportHasMore] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportFilter, setReportFilter] = useState('needs_attention');
  const [reportSearch, setReportSearch] = useState('');
  const [caseNotes, setCaseNotes] = useState([]);
  const [noteDrafts, setNoteDrafts] = useState({});
  const [appeals, setAppeals] = useState([]);
  const [appealNotes, setAppealNotes] = useState([]);
  const [appealNotesError, setAppealNotesError] = useState('');
  const [appealCursor, setAppealCursor] = useState(null);
  const [appealHasMore, setAppealHasMore] = useState(false);
  const [appealLoading, setAppealLoading] = useState(false);
  const [appealFilter, setAppealFilter] = useState('needs_attention');
  const [appealSearch, setAppealSearch] = useState('');
  const [actions, setActions] = useState([]);
  const [historyCursor, setHistoryCursor] = useState(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFilter, setHistoryFilter] = useState('all');
  const [historySearch, setHistorySearch] = useState('');
  const [states, setStates] = useState({});
  const [reasons, setReasons] = useState({});
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [appealError, setAppealError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let alive = true;
    let latestReportSnapshotVersion = 0;
    let reportsCursorInitialized = false;
    let actionsCursorInitialized = false;
    let appealsCursorInitialized = false;
    const stopReports = onSnapshot(query(
      collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(30)
    ), async (snap) => {
      const snapshotVersion = ++latestReportSnapshotVersion;
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!alive) return;
      if (!reportsCursorInitialized) {
        setReportCursor(snap.docs[snap.docs.length - 1] || null);
        setReportHasMore(snap.docs.length === 30);
        reportsCursorInitialized = true;
      }
      const ids = [...new Set(items.map((r) => r.targetUid).filter(Boolean))];
      const pairs = await Promise.all(ids.map(async (uid) => {
        try {
          const s = await getDoc(doc(db, 'moderationAccounts', uid));
          return [uid, s.exists() ? s.data() : { uid, accountStatus: 'active', warningCount: 0 }];
        } catch {
          return [uid, { uid, accountStatus: 'unknown', warningCount: 0 }];
        }
      }));
      if (alive && snapshotVersion === latestReportSnapshotVersion) {
        setStates((current) => ({ ...current, ...Object.fromEntries(pairs) }));
        const latestIds = new Set(items.map((item) => item.id));
        setReports((current) => [
          ...items,
          ...current.filter((item) => !latestIds.has(item.id))
        ]);
        setLoading(false);
        setError('');
      }
    }, (err) => {
      console.error(err);
      if (alive) { setError('Unable to load moderation reports.'); setLoading(false); }
    });
    const stopActions = onSnapshot(query(
      collection(db, 'moderationActions'), orderBy('createdAt', 'desc'), limit(30)
    ), (snap) => {
      if (!alive) return;
      const latest = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const latestIds = new Set(latest.map((item) => item.id));
      setActions((current) => [
        ...latest,
        ...current.filter((item) => !latestIds.has(item.id))
      ]);
      if (!actionsCursorInitialized) {
        setHistoryCursor(snap.docs[snap.docs.length - 1] || null);
        setHistoryHasMore(snap.docs.length === 30);
        actionsCursorInitialized = true;
      }
      setHistoryError('');
    }, (err) => {
      console.error('Moderation history:', err);
      if (alive) setHistoryError('Moderation history could not be refreshed. Previously loaded entries may be out of date. Refresh the page to retry.');
    });
    const stopAppeals = onSnapshot(query(
      collection(db, 'moderationAppeals'), orderBy('createdAt', 'desc'), limit(30)
    ), (snap) => {
      if (!alive) return;
      // Keep legacy moderator notes intact. Member rules deny these records
      // until a dedicated migration can preserve the note in the private collection.
      const latest = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const latestIds = new Set(latest.map((item) => item.id));
      setAppeals((current) => [
        ...latest,
        ...current.filter((item) => !latestIds.has(item.id))
      ]);
      if (!appealsCursorInitialized) {
        setAppealCursor(snap.docs[snap.docs.length - 1] || null);
        setAppealHasMore(snap.docs.length === 30);
        appealsCursorInitialized = true;
      }
      setAppealError('');
    }, (err) => {
      console.error('Appeals:', err);
      if (alive) setAppealError('Appeal cases could not be refreshed. Previously loaded cases may be out of date. Refresh the page to retry.');
    });
    return () => { alive = false; stopReports(); stopActions(); stopAppeals(); };
  }, []);

  // Load saved moderator-only notes for the appeal cases currently in view.
  // Chunk IDs to stay within Firestore's bounded "in" query limit.
  const appealIdsKey = [...new Set(appeals.map((appeal) => appeal.id))].sort().join('|');
  useEffect(() => {
    if (!appealIdsKey) {
      setAppealNotes([]);
      setAppealNotesError('');
      return undefined;
    }
    let active = true;
    const appealIds = appealIdsKey.split('|');
    const chunks = [];
    for (let index = 0; index < appealIds.length; index += 30) {
      chunks.push(appealIds.slice(index, index + 30));
    }
    const notesByChunk = new Map();
    const stops = chunks.map((ids, index) => onSnapshot(query(
      collection(db, 'moderationAppealNotes'),
      where('appealId', 'in', ids)
    ), (snap) => {
      if (!active) return;
      notesByChunk.set(index, snap.docs.map((item) => ({ id: item.id, ...item.data() })));
      setAppealNotes([...notesByChunk.values()].flat().sort((a, b) =>
        (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
      ));
      setAppealNotesError('');
    }, (err) => {
      console.error('Saved private appeal notes:', err);
      if (active) setAppealNotesError('Saved moderator notes could not be loaded. Previously loaded notes may be incomplete.');
    }));
    return () => {
      active = false;
      stops.forEach((stop) => stop());
    };
  }, [appealIdsKey]);

  // Load every private note for the reports currently in the queue. A single
  // global limit hid older notes once more than 100 notes existed across FACEBOOM.
  const reportIdsKey = [...new Set(reports.map((report) => report.id))].sort().join('|');
  useEffect(() => {
    if (!reportIdsKey) { setCaseNotes([]); return undefined; }
    const reportIds = reportIdsKey.split('|');
    const chunks = [];
    for (let index = 0; index < reportIds.length; index += 30) {
      chunks.push(reportIds.slice(index, index + 30));
    }
    const notesByChunk = new Map();
    const stops = chunks.map((ids, index) => onSnapshot(query(
      collection(db, 'moderationCaseNotes'), where('reportId', 'in', ids)
    ), (snap) => {
      notesByChunk.set(index, snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setCaseNotes([...notesByChunk.values()].flat());
    }, (err) => console.error('Private moderation case notes:', err)));
    return () => stops.forEach((stop) => stop());
  }, [reportIdsKey]);

  async function loadOlderReports() {
    if (!reportCursor || !reportHasMore || reportLoading) return;
    setReportLoading(true);
    try {
      const older = await getDocs(query(
        collection(db, 'reports'), orderBy('createdAt', 'desc'), startAfter(reportCursor), limit(30)
      ));
      const page = older.docs.map((d) => ({ id: d.id, ...d.data() }));
      const ids = [...new Set(page.map((item) => item.targetUid).filter(Boolean))];
      const pairs = await Promise.all(ids.map(async (uid) => {
        try {
          const snapshot = await getDoc(doc(db, 'moderationAccounts', uid));
          return [uid, snapshot.exists() ? snapshot.data() : { uid, accountStatus: 'active', warningCount: 0 }];
        } catch {
          return [uid, { uid, accountStatus: 'unknown', warningCount: 0 }];
        }
      }));
      setStates((current) => ({ ...current, ...Object.fromEntries(pairs) }));
      setReports((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...page.filter((item) => !known.has(item.id))];
      });
      setReportCursor(older.docs[older.docs.length - 1] || reportCursor);
      setReportHasMore(older.docs.length === 30);
    } catch (err) {
      console.error('Unable to load older reports:', err);
      setError('Unable to load older reports. Please try again.');
    } finally {
      setReportLoading(false);
    }
  }

  async function loadOlderAppeals() {
    if (!appealCursor || !appealHasMore || appealLoading) return;
    setAppealLoading(true);
    try {
      const older = await getDocs(query(
        collection(db, 'moderationAppeals'),
        orderBy('createdAt', 'desc'),
        startAfter(appealCursor),
        limit(30)
      ));
      // Do not erase legacy notes during pagination; keep those records
      // moderator-only until a note-preserving migration is available.
      const page = older.docs.map((d) => ({ id: d.id, ...d.data() }));
      setAppeals((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...page.filter((item) => !known.has(item.id))];
      });
      setAppealCursor(older.docs[older.docs.length - 1] || appealCursor);
      setAppealHasMore(older.docs.length === 30);
      setAppealError('');
    } catch (err) {
      console.error('Unable to load older appeals:', err);
      setAppealError('Unable to load older appeals. Refresh the page to retry.');
    } finally {
      setAppealLoading(false);
    }
  }

  async function loadOlderHistory() {
    if (!historyCursor || !historyHasMore || historyLoading) return;
    setHistoryLoading(true);
    try {
      const older = await getDocs(query(
        collection(db, 'moderationActions'),
        orderBy('createdAt', 'desc'),
        startAfter(historyCursor),
        limit(30)
      ));
      const page = older.docs.map((d) => ({ id: d.id, ...d.data() }));
      setActions((current) => {
        const known = new Set(current.map((item) => item.id));
        return [...current, ...page.filter((item) => !known.has(item.id))];
      });
      setHistoryCursor(older.docs[older.docs.length - 1] || historyCursor);
      setHistoryHasMore(older.docs.length === 30);
      setHistoryError('');
    } catch (err) {
      console.error('Unable to load older moderation history:', err);
      setHistoryError('Unable to load older moderation history. Refresh the page to retry.');
    } finally {
      setHistoryLoading(false);
    }
  }

  async function saveCaseNote(report) {
    const note = (noteDrafts[report.id] || '').trim();
    if (!note || !report.targetUid || busy) return;
    setBusy(`note_${report.id}`);
    setError('');
    try {
      await setDoc(doc(collection(db, 'moderationCaseNotes')), {
        reportId: report.id,
        targetUid: report.targetUid,
        moderatorUid: user.uid,
        note: note.slice(0, 1000),
        createdAt: serverTimestamp()
      });
      setNoteDrafts((all) => ({ ...all, [report.id]: '' }));
    } catch (err) {
      console.error('Unable to save private moderation note:', err);
      setError('Unable to save the private case note.');
    } finally {
      setBusy('');
    }
  }

  async function updateReport(report, status) {
    if (busy) return;
    setBusy(report.id);
    setError('');
    try {
      const changes = { status };
      if (status === 'resolved' || status === 'dismissed') changes.resolvedAt = serverTimestamp();
      if (status === 'open') changes.resolvedAt = null;
      const batch = writeBatch(db);
      if (status === 'reviewing' || status === 'resolved' || status === 'dismissed' || status === 'open') {
        const action = status === 'reviewing' ? 'report_review_started'
          : status === 'open' ? 'report_reopened'
          : status === 'resolved' ? 'report_resolved' : 'report_dismissed';
        const detail = String(report.reason || 'community report').replaceAll('_', ' ');
        const actionRef = doc(collection(db, 'moderationActions'));
        changes.auditId = actionRef.id;
        batch.set(actionRef, {
          targetUid: report.targetUid,
          reportId: report.id,
          moderatorUid: user.uid,
          action,
          reason: (status === 'reviewing' ? 'Report review started: '
            : status === 'open' ? 'Report reopened: '
            : status === 'resolved' ? 'Report resolved: ' : 'Report dismissed: ')
            + detail.slice(0, 460),
          durationHours: null,
          createdAt: serverTimestamp()
        });
      }
      batch.update(doc(db, 'reports', report.id), changes);
      await batch.commit();
    } catch (err) {
      console.error(err);
      setError('Unable to update the report.');
    } finally { setBusy(''); }
  }

  async function applyAction(report, action, durationHours = null) {
    const uid = report.targetUid;
    const reason = (reasons[report.id] || '').trim();
    if (!uid || uid === user.uid || !reason || busy) {
      setError(uid === user.uid ? 'You cannot moderate your own account.' : 'Enter a reason before applying an action.');
      return;
    }
    if (!['open', 'reviewing'].includes(report.status || 'open')) {
      setError('Reopen this report before applying an account action.');
      return;
    }
    setBusy(report.id);
    setError('');
    try {
      const userRef = doc(db, 'users', uid);
      const accountRef = doc(db, 'moderationAccounts', uid);
      // Keep one immutable audit ID across transaction retries.
      const actionRef = doc(collection(db, 'moderationActions'));
      const requestedSuspensionUntil = action === 'suspend'
        ? Timestamp.fromDate(new Date(Date.now() + durationHours * 3600000))
        : null;
      const nextState = await runTransaction(db, async (transaction) => {
        const [userSnapshot, accountSnapshot] = await Promise.all([
          transaction.get(userRef),
          transaction.get(accountRef)
        ]);
        if (!userSnapshot.exists()) throw new Error('Target account no longer exists.');
        const userData = userSnapshot.data();
        const accountData = accountSnapshot.exists() ? accountSnapshot.data() : {};
        const current = {
          ...accountData,
          accountStatus: accountData.accountStatus || userData.accountStatus || 'active',
          suspensionUntil: accountData.suspensionUntil ?? userData.suspensionUntil ?? null,
          warningCount: accountData.warningCount || 0,
          latestWarning: accountData.latestWarning || '',
          warningAt: accountData.warningAt || null
        };
        const status = action === 'suspend' ? 'suspended'
          : action === 'ban' ? 'banned'
          : action === 'reinstate' ? 'active'
          : current.accountStatus;
        const until = action === 'suspend'
          ? requestedSuspensionUntil
          : action === 'ban' || action === 'reinstate' ? null : current.suspensionUntil;
        const warningCount = action === 'warning' ? current.warningCount + 1 : current.warningCount;
        const latestWarning = action === 'warning' ? reason : current.latestWarning;
        const warningAt = action === 'warning' ? serverTimestamp() : current.warningAt;

        transaction.update(userRef, {
          accountStatus: status,
          suspensionUntil: until,
          moderationReason: reason,
          moderationUpdatedAt: serverTimestamp(),
        });
        transaction.set(accountRef, {
          uid,
          accountStatus: status,
          suspensionUntil: until,
          reason,
          moderationActionId: actionRef.id,
          warningCount,
          latestWarning,
          warningAt,
          updatedAt: serverTimestamp()
        });
        transaction.set(actionRef, {
          targetUid: uid,
          reportId: report.id,
          moderatorUid: user.uid,
          action,
          reason,
          durationHours,
          createdAt: serverTimestamp()
        });
        return { uid, accountStatus: status, suspensionUntil: until, reason, warningCount, latestWarning, warningAt };
      });
      setStates((all) => ({ ...all, [uid]: nextState }));
      setReasons((all) => ({ ...all, [report.id]: '' }));
    } catch (err) {
      console.error('Moderation action failed:', err);
      setError('The action was not saved. Check the account and try again.');
    } finally { setBusy(''); }
  }

  async function reviewAppeal(appeal, status) {
    if (busy) return;
    setBusy(appeal.id);
    setError('');
    try {
      const note = (notes[appeal.id] || '').trim();
      const batch = writeBatch(db);
      if (note) {
        batch.set(doc(db, 'moderationAppealNotes', `appeal_${appeal.id}_${status}`), {
          appealId: appeal.id,
          targetUid: appeal.uid,
          moderatorUid: user.uid,
          status,
          note: note.slice(0, 1000),
          createdAt: serverTimestamp()
        });
      }
      if (status === 'reviewing') {
        batch.set(doc(db, 'moderationActions', `appeal_${appeal.id}_reviewing`), {
          targetUid: appeal.uid,
          appealId: appeal.id,
          moderatorUid: user.uid,
          action: 'appeal_review_started',
          reason: 'Appeal moved into moderator review.',
          durationHours: null,
          createdAt: serverTimestamp()
        });
      }
      if (status === 'accepted') {
        const current = states[appeal.uid] || {};
        batch.update(doc(db, 'users', appeal.uid), {
          accountStatus: 'active', suspensionUntil: null,
          moderationReason: 'Appeal accepted', moderationUpdatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'moderationAccounts', appeal.uid), {
          uid: appeal.uid, accountStatus: 'active', suspensionUntil: null,
          reason: 'Appeal accepted', moderationActionId: `appeal_${appeal.id}_accepted`, warningCount: current.warningCount || 0,
          latestWarning: current.latestWarning || '', warningAt: current.warningAt || null,
          updatedAt: serverTimestamp()
        });
        batch.set(doc(db, 'moderationActions', `appeal_${appeal.id}_${status}`), {
          targetUid: appeal.uid, appealId: appeal.id, moderatorUid: user.uid, action: 'reinstate',
          reason: 'Appeal accepted',
          durationHours: null, createdAt: serverTimestamp()
        });
      } else if (status === 'rejected') {
        batch.set(doc(db, 'moderationActions', `appeal_${appeal.id}_${status}`), {
          targetUid: appeal.uid, appealId: appeal.id, moderatorUid: user.uid, action: 'appeal_rejected',
          reason: 'Appeal rejected; original moderation decision remains in effect.',
          durationHours: null, createdAt: serverTimestamp()
        });
      }
      batch.update(doc(db, 'moderationAppeals', appeal.id), {
        status, reviewedAt: serverTimestamp()
      });
      await batch.commit();
      if (status === 'accepted') setStates((all) => ({
        ...all, [appeal.uid]: { ...(all[appeal.uid] || {}), uid: appeal.uid, accountStatus: 'active', suspensionUntil: null }
      }));
    } catch (err) {
      console.error('Appeal review failed:', err);
      setError(status === 'accepted' && err.code === 'permission-denied'
        ? 'This appeal challenges an older moderation decision. A newer restriction is now in effect, so this appeal cannot reinstate the account.'
        : 'Unable to save the appeal decision.');
    } finally { setBusy(''); }
  }

  const normalizedReportSearch = reportSearch.trim().toLowerCase();
  const filteredReports = reports.filter((report) => {
    const status = report.status || 'open';
    const matchesStatus = reportFilter === 'all'
      || (reportFilter === 'needs_attention' && ['open', 'reviewing'].includes(status))
      || status === reportFilter;
    const searchable = [
      report.id, report.reason, report.targetUid, report.reporterId,
      report.contentType, report.contentId, report.details
    ].filter(Boolean).join(' ').toLowerCase();
    return matchesStatus && (!normalizedReportSearch || searchable.includes(normalizedReportSearch));
  });

  const normalizedAppealSearch = appealSearch.trim().toLowerCase();
  const filteredAppeals = appeals.filter((appeal) => {
    const status = appeal.status || 'open';
    const matchesStatus = appealFilter === 'all'
      || (appealFilter === 'needs_attention' && ['open', 'reviewing'].includes(status))
      || status === appealFilter;
    const searchable = [appeal.id, appeal.uid, appeal.reason]
      .filter(Boolean).join(' ').toLowerCase();
    return matchesStatus && (!normalizedAppealSearch || searchable.includes(normalizedAppealSearch));
  });

  const normalizedHistorySearch = historySearch.trim().toLowerCase();
  const filteredActions = actions.filter((item) => {
    const matchesType = historyFilter === 'all' || item.action === historyFilter;
    const searchable = [item.action, item.targetUid, item.moderatorUid, item.reportId, item.appealId, item.reason]
      .filter(Boolean).join(' ').toLowerCase();
    return matchesType && (!normalizedHistorySearch || searchable.includes(normalizedHistorySearch));
  });

  const panel = { background: '#fff', border: '1px solid #ddd', borderRadius: 10, padding: 16, marginBottom: 14 };
  const button = { border: '1px solid #d0d7de', background: '#f6f8fa', borderRadius: 8, padding: '8px 11px', cursor: 'pointer' };
  const danger = { ...button, color: '#b42318', borderColor: '#e3a3a3' };
  const field = { width: '100%', boxSizing: 'border-box', padding: 9, border: '1px solid #ccc', borderRadius: 7, margin: '8px 0' };

  return (
    <section>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ color: '#1877f2', margin: '4px 0 14px' }}>Safety & Moderation</h2>
        <button type="button" style={button} onClick={onBack}>Back to Home</button>
      </div>
      <p style={{ color: '#555' }}>Review reports, apply account actions, handle appeals and retain a moderation history.</p>
      {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}

      <h3>Member reports</h3>
      <div style={{ ...panel, padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 190px', fontSize: 13, color: '#555' }}>
            Report status
            <select value={reportFilter} onChange={(e) => setReportFilter(e.target.value)} style={field}>
              <option value="needs_attention">Needs attention</option>
              <option value="open">Open</option>
              <option value="reviewing">Reviewing</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
              <option value="all">All reports</option>
            </select>
          </label>
          <label style={{ flex: '2 1 240px', fontSize: 13, color: '#555' }}>
            Search reports
            <input value={reportSearch} onChange={(e) => setReportSearch(e.target.value)} maxLength={100} placeholder="Member ID, reporter, content ID or reason" style={field} />
          </label>
        </div>
        <small style={{ color: '#666' }}>Showing {filteredReports.length} matching reports out of {reports.length} loaded.</small>
      </div>
      {loading ? <p>Loading reports...</p> : reports.length === 0 ? <div style={panel}>There are no reports to review.</div>
        : filteredReports.length === 0 ? <div style={panel}>No reports match this filter or search.</div>
        : filteredReports.map((report) => {
        const account = states[report.targetUid] || { accountStatus: 'active', warningCount: 0 };
        const until = account.suspensionUntil;
        const restricted = account.accountStatus === 'banned' || (account.accountStatus === 'suspended' && (!until || (until.toDate ? until.toDate().getTime() : new Date(until).getTime()) > Date.now()));
        const canEnforceFromReport = ['open', 'reviewing'].includes(report.status || 'open');
        return (
          <article key={report.id} style={panel}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong>{String(report.reason || 'Other concern').replaceAll('_', ' ')}</strong>
              <span style={{ fontSize: 13, color: '#555' }}>Report status: {report.status || 'open'}</span>
            </div>
            <p><strong>Case ID:</strong> {report.id}</p>
            <p><strong>Content:</strong> {report.contentType || 'account'} {report.contentId ? `· ${report.contentId}` : ''}</p>
            {report.targetUid && <p><strong>Reported member:</strong> {report.targetUid}</p>}
            <p><strong>Reported by:</strong> {report.reporterId || 'Unknown'}</p>
            <small style={{ color: '#666' }}>Submitted: {displayDate(report.createdAt)}</small>
            {report.details && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{report.details}</p>}
            {report.contentType === 'message' && (
              <p role="note" style={{ background: '#fff8e6', border: '1px solid #f0d58a', borderRadius: 8, padding: 10, color: '#684d00' }}>
                <strong>Private message evidence is protected.</strong> Moderators can review this report and the reporter’s details, but cannot open the private conversation or message. Do not treat the report alone as proof of a violation; request or await a secure evidence-review process before making a decision that depends on the message content.
              </p>
            )}
            <div style={{ background: '#f7f9fc', border: '1px solid #e1e6ed', borderRadius: 8, padding: 12, margin: '12px 0' }}>
              <strong>Private moderator case notes</strong>
              <small style={{ display: 'block', color: '#666', margin: '4px 0 8px' }}>Only moderators can read these notes. They are kept separately from the report visible to its reporter.</small>
              {caseNotes.filter((item) => item.reportId === report.id)
                .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
                .map((item) => (
                <div key={item.id} style={{ borderTop: '1px solid #e1e6ed', paddingTop: 8, marginTop: 8 }}>
                  <p style={{ margin: '2px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.note}</p>
                  <small style={{ color: '#666' }}>Moderator {item.moderatorUid} · {displayDate(item.createdAt)}</small>
                </div>
              ))}
              <textarea
                style={{ ...field, minHeight: 58 }}
                maxLength={1000}
                value={noteDrafts[report.id] || ''}
                onChange={(e) => setNoteDrafts((all) => ({ ...all, [report.id]: e.target.value }))}
                placeholder="Add a private note for other moderators (not visible to the reporter or reported member)."
              />
              <button type="button" style={button} disabled={!!busy || !noteDrafts[report.id]?.trim()} onClick={() => saveCaseNote(report)}>
                {busy === `note_${report.id}` ? 'Saving note...' : 'Save private note'}
              </button>
            </div>
            {report.targetUid && <div style={{ background: '#f7f9fc', padding: 12, borderRadius: 8, margin: '12px 0' }}>
              <strong>Account status: {account.accountStatus || 'active'}</strong>
              <p style={{ margin: '5px 0', fontSize: 13 }}>Warnings recorded: {account.warningCount || 0}{restricted && until ? ` · Suspended until ${displayDate(until)}` : ''}</p>
              <label>Moderator reason (required)
                <textarea style={{ ...field, minHeight: 65 }} maxLength={500} value={reasons[report.id] || ''} onChange={(e) => setReasons((all) => ({ ...all, [report.id]: e.target.value }))} placeholder="Explain the rule violation and why this action is appropriate." />
              </label>
              {!canEnforceFromReport && <small role="note" style={{ color: '#8a5a00' }}>Reopen this report before applying an account action.</small>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={button} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || !canEnforceFromReport} onClick={() => applyAction(report, 'warning')}>Issue warning</button>
                <button type="button" style={button} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || !canEnforceFromReport} onClick={() => applyAction(report, 'suspend', 24)}>Suspend 24 hours</button>
                <button type="button" style={button} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || !canEnforceFromReport} onClick={() => applyAction(report, 'suspend', 168)}>Suspend 7 days</button>
                <button type="button" style={button} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || !canEnforceFromReport} onClick={() => applyAction(report, 'suspend', 720)}>Suspend 30 days</button>
                <button type="button" style={danger} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || !canEnforceFromReport} onClick={() => applyAction(report, 'ban')}>Permanent ban</button>
                <button type="button" style={button} disabled={!!busy || !reasons[report.id]?.trim() || report.targetUid === user.uid || account.accountStatus === 'active' || !canEnforceFromReport} onClick={() => applyAction(report, 'reinstate')}>Reinstate</button>
              </div>
            </div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={button} disabled={!!busy || report.status !== 'open'} onClick={() => updateReport(report, 'reviewing')}>Mark reviewing</button>
              <button type="button" style={button} disabled={!!busy || ['resolved', 'dismissed'].includes(report.status)} onClick={() => updateReport(report, 'resolved')}>Resolve report</button>
              <button type="button" style={button} disabled={!!busy || ['resolved', 'dismissed'].includes(report.status)} onClick={() => updateReport(report, 'dismissed')}>Dismiss report</button>
              <button type="button" style={button} disabled={!!busy || report.status === 'open'} onClick={() => updateReport(report, 'open')}>Reopen report</button>
            </div>
          </article>
        );
      })}

      {reportHasMore && (
        <button type="button" style={button} disabled={reportLoading} onClick={loadOlderReports}>
          {reportLoading ? 'Loading older reports...' : 'Load older reports'}
        </button>
      )}

      <h3>Member appeals</h3>
      <div style={{ ...panel, padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 190px', fontSize: 13, color: '#555' }}>
            Appeal status
            <select value={appealFilter} onChange={(e) => setAppealFilter(e.target.value)} style={field}>
              <option value="needs_attention">Needs attention</option>
              <option value="open">Open</option>
              <option value="reviewing">Reviewing</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
              <option value="all">All appeals</option>
            </select>
          </label>
          <label style={{ flex: '2 1 240px', fontSize: 13, color: '#555' }}>
            Search appeals
            <input value={appealSearch} onChange={(e) => setAppealSearch(e.target.value)} maxLength={100} placeholder="Case ID, member ID or appeal reason" style={field} />
          </label>
        </div>
        <small style={{ color: '#666' }}>Showing {filteredAppeals.length} matching appeal cases out of {appeals.length} loaded.</small>
      </div>
      {appealError && <div role="alert" style={{ ...panel, color: '#8a2d2d' }}>{appealError}</div>}
      {appealNotesError && <div role="alert" style={{ ...panel, color: '#8a2d2d' }}>{appealNotesError}</div>}
      {appeals.length === 0 ? <div style={panel}>{appealError ? 'Appeal cases are unavailable.' : 'There are no appeal cases.'}</div>
        : filteredAppeals.length === 0 ? <div style={panel}>No appeals match this filter or search.</div>
        : filteredAppeals.map((appeal) => (
        <article key={appeal.id} style={panel}>
          <p><strong>Appeal case ID:</strong> {appeal.id}</p>
          <p><strong>Member:</strong> {appeal.uid}</p>
          <p><strong>Status:</strong> {appeal.status}</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{appeal.reason}</p>
          {appealNotes.filter((item) => item.appealId === appeal.id).map((item) => (
            <div key={item.id} style={{ ...panel, padding: 10, background: '#f8f9fa' }}>
              <strong>Saved {String(item.status || 'review').replaceAll('_', ' ')} note</strong>
              <small style={{ display: 'block', color: '#666', marginTop: 3 }}>Moderator: {item.moderatorUid} · {displayDate(item.createdAt)}</small>
              <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{item.note}</p>
            </div>
          ))}
          <textarea style={{ ...field, minHeight: 60 }} maxLength={1000} placeholder="Moderator decision notes (optional)" value={notes[appeal.id] || ''} onChange={(e) => setNotes((all) => ({ ...all, [appeal.id]: e.target.value }))} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={button} disabled={!!busy || appeal.status !== 'open'} onClick={() => reviewAppeal(appeal, 'reviewing')}>Mark reviewing</button>
            <button type="button" style={button} disabled={!!busy || !['open', 'reviewing'].includes(appeal.status)} onClick={() => reviewAppeal(appeal, 'accepted')}>Accept & reinstate</button>
            <button type="button" style={danger} disabled={!!busy || !['open', 'reviewing'].includes(appeal.status)} onClick={() => reviewAppeal(appeal, 'rejected')}>Reject appeal</button>
          </div>
        </article>
      ))}

      {appealHasMore && (
        <button type="button" style={button} disabled={appealLoading} onClick={loadOlderAppeals}>
          {appealLoading ? 'Loading older appeals...' : 'Load older appeals'}
        </button>
      )}

      <h3>Moderation history</h3>
      <div style={{ ...panel, padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 190px', fontSize: 13, color: '#555' }}>
            Filter by action
            <select value={historyFilter} onChange={(e) => setHistoryFilter(e.target.value)} style={field}>
              <option value="all">All actions</option>
              <option value="warning">Warnings</option>
              <option value="suspend">Suspensions</option>
              <option value="ban">Permanent bans</option>
              <option value="reinstate">Reinstatements</option>
              <option value="appeal_review_started">Appeal reviews started</option>
              <option value="appeal_rejected">Appeals rejected</option>
              <option value="report_review_started">Report reviews started</option>
              <option value="report_resolved">Reports resolved</option>
              <option value="report_dismissed">Reports dismissed</option>
              <option value="report_reopened">Reports reopened</option>
            </select>
          </label>
          <label style={{ flex: '2 1 240px', fontSize: 13, color: '#555' }}>
            Search member, moderator or reason
            <input value={historySearch} onChange={(e) => setHistorySearch(e.target.value)} maxLength={100} placeholder="Enter a member ID, moderator ID or keyword" style={field} />
          </label>
        </div>
        <small style={{ color: '#666' }}>Showing {filteredActions.length} matching entries from {actions.length} loaded audit actions. Load older entries to search further back.</small>
      </div>
      {historyError && <div role="alert" style={{ ...panel, color: '#8a2d2d' }}>{historyError}</div>}
      {actions.length === 0 ? <div style={panel}>{historyError ? 'Moderation history is unavailable.' : 'No moderation actions have been recorded yet.'}</div>
        : filteredActions.length === 0 ? <div style={panel}>No history entries match these filters.</div>
        : filteredActions.map((item) => (
          <article key={item.id} style={{ ...panel, padding: 12 }}>
            <strong>{String(item.action || 'action').replaceAll('_', ' ').toUpperCase()}</strong>
            <p style={{ margin: '5px 0' }}>Member: {item.targetUid} · Moderator: {item.moderatorUid}</p>
            {(item.reportId || item.appealId) && <p style={{ margin: '5px 0', fontSize: 13, color: '#555' }}>{item.reportId ? `Report case: ${item.reportId}` : `Appeal case: ${item.appealId}`}</p>}
            <p style={{ margin: '5px 0' }}>{item.reason}</p>
            <small style={{ color: '#666' }}>{displayDate(item.createdAt)}{item.durationHours ? ` · ${item.durationHours} hours` : ''}</small>
          </article>
        ))}
      {historyHasMore && (
        <button type="button" style={button} disabled={historyLoading} onClick={loadOlderHistory}>
          {historyLoading ? 'Loading older history...' : 'Load older history'}
        </button>
      )}
    </section>
  );
}
