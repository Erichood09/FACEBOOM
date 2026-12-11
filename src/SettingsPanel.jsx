import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, serverTimestamp, where } from 'firebase/firestore';
import { db } from './firebase';

const defaults = {
  futurePosts: 'Friends', storyAudience: 'Friends', friendsList: 'Only me',
  profileDetails: 'Public', taggedPosts: 'Friends', whoCanPostOnTimeline: 'Friends',
  whoCanSendRequests: 'Everyone', whoCanMessage: 'Friends', emailLookup: 'Friends',
  phoneLookup: 'Only me', searchEngineLink: false, timelineReview: true, tagReview: true,
  activeStatus: true, readReceipts: true, notifyFriendRequests: true,
  notifyMessages: true, notifyComments: true, notifyLikes: true, notifyStories: true, notifyPostViews: true
};
const audiences = ['Public', 'Friends', 'Only me'];
const contactOptions = ['Everyone', 'Friends'];

function SelectSetting({ label, help, value, options, onChange, disabled = false }) {
  return <div className="fb-setting-row"><div className="fb-setting-copy"><strong>{label}</strong>{help && <p>{help}</p>}</div><select aria-label={label} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>{options.map(option => <option key={option}>{option}</option>)}</select></div>;
}
function ToggleSetting({ label, help, checked, onChange, disabled = false }) {
  return <label className="fb-setting-row fb-setting-toggle"><span className="fb-setting-copy"><strong>{label}</strong>{help && <p>{help}</p>}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /></label>;
}
function Section({ title, children }) {
  return <section className="fb-settings-section"><h3>{title}</h3>{children}</section>;
}

export default function SettingsPanel({ user, onBack, onConnectFacebook, facebookLinking, facebookLinkMessage, facebookLinkError }) {
  const [settings, setSettings] = useState(defaults);
  const [loading, setLoading] = useState(true);
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [appeals, setAppeals] = useState([]);
  const [appealsLoading, setAppealsLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');

  async function downloadMyInformation() {
    if (exporting) return;
    setExporting(true);
    setExportMessage('');
    try {
      const [publicProfile, profileDetails, privacySettings, authoredPosts, authoredStories, friends, savedPosts] = await Promise.all([
        getDoc(doc(db, 'publicProfiles', user.uid)),
        getDoc(doc(db, 'profileDetails', user.uid)),
        getDoc(doc(db, 'users', user.uid, 'settings', 'privacy')),
        getDocs(query(collection(db, 'posts'), where('authorId', '==', user.uid))),
        getDocs(query(collection(db, 'stories'), where('authorId', '==', user.uid))),
        getDocs(collection(db, 'users', user.uid, 'friends')),
        getDocs(collection(db, 'users', user.uid, 'savedPosts'))
      ]);
      const exportData = {
        exportedAt: new Date().toISOString(),
        account: {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || ''
        },
        profile: publicProfile.exists() ? publicProfile.data() : null,
        profileDetails: profileDetails.exists() ? profileDetails.data() : null,
        privacySettings: privacySettings.exists() ? privacySettings.data() : null,
        posts: authoredPosts.docs.map(item => ({ id: item.id, ...item.data() })),
        stories: authoredStories.docs.map(item => ({ id: item.id, ...item.data() })),
        savedPosts: savedPosts.docs.map(item => ({ id: item.id, ...item.data() })),
        friends: friends.docs.map(item => ({ uid: item.id, ...item.data() })),
        exportNotes: [
          'This file contains profile information, privacy settings, posts and Stories authored by this account, saved-post references, and the account friend list.',
          'Private messages, notification history, and the original media files are not included. Media links stored on posts may be present.'
        ]
      };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = `faceboom-information-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(downloadUrl);
      setExportMessage('Your information file has been prepared on this device.');
    } catch (exportError) {
      console.error('Download account information:', exportError);
      setExportMessage('We could not prepare your information file. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    let active = true;
    getDocs(query(
      collection(db, 'moderationAppeals'),
      where('uid', '==', user.uid),
      where('moderatorNote', '==', null),
      orderBy('createdAt', 'desc'),
      limit(20)
    )).then(snapshot => {
      if (!active) return;
      const records = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      records.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setAppeals(records);
    }).catch(err => {
      console.error('Load appeal history:', err);
      if (active) setError('Unable to load appeal history.');
    }).finally(() => { if (active) setAppealsLoading(false); });
    return () => { active = false; };
  }, [user.uid]);

  useEffect(() => {
    let active = true;
    getDoc(doc(db, 'users', user.uid, 'settings', 'privacy')).then(snapshot => {
      if (active) {
        const loadedSettings = { ...defaults, ...(snapshot.exists() ? snapshot.data() : {}) };
        // Friends-of-friends matching needs a trusted mutual-friend lookup.
        // Until that exists, migrate legacy audience choices to their actual
        // current reach so the controls never promise a wider audience.
        for (const key of ['futurePosts', 'storyAudience', 'friendsList', 'profileDetails', 'taggedPosts', 'emailLookup', 'phoneLookup']) {
          if (loadedSettings[key] === 'Friends of friends') loadedSettings[key] = 'Friends';
        }
        // The request setting currently supports Everyone or No one only.
        if (loadedSettings.whoCanSendRequests !== 'Everyone') loadedSettings.whoCanSendRequests = 'No one';
        // Messaging currently supports only Everyone and confirmed Friends.
        if (!['Everyone', 'Friends'].includes(loadedSettings.whoCanMessage)) loadedSettings.whoCanMessage = 'Friends';
        setSettings(loadedSettings);
      }
    }).catch(err => {
      console.error('Load privacy settings:', err);
      if (active) {
        setSettingsLoadFailed(true);
        setError('Unable to load your saved privacy settings. Check your connection and reload Settings before saving changes.');
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user.uid]);

  function update(key, value) {
    setSettings(current => ({ ...current, [key]: value }));
    setMessage('');
  }
  async function saveSettings(event) {
    event.preventDefault();
    if (settingsLoadFailed) {
      setError('Your saved privacy settings were not loaded. Reload Settings before saving so existing choices are not overwritten.');
      return;
    }
    setSaving(true); setMessage(''); setError('');
    try {
      await setDoc(doc(db, 'users', user.uid, 'settings', 'privacy'), { ...settings, updatedAt: serverTimestamp() }, { merge: true });
      setMessage('Your privacy and account settings have been saved.');
    } catch (err) {
      console.error('Save privacy settings:', err);
      setError('Your settings could not be saved. Please try again.');
    } finally { setSaving(false); }
  }
  if (loading) return <section className="fb-settings-panel"><p>Loading your settings...</p></section>;

  return <section className="fb-settings-panel">
    <div className="fb-settings-heading"><div><h2>Settings &amp; Privacy</h2><p>Choose who can see your information and contact you on FACEBOOM.</p></div><button type="button" className="fb-settings-back" onClick={onBack}>Back to Home</button></div>
    <form onSubmit={saveSettings}>
      <Section title="Connected accounts">
        <div className="fb-setting-row">
          <div className="fb-setting-copy">
            <strong>Facebook login</strong>
            {user.providerData.some((item) => item.providerId === 'facebook.com') ? (
              <p style={{ color: '#188038' }}>Your Facebook account is connected. You can use Facebook or your FACEBOOM login to access this same account.</p>
            ) : (
              <p>Connect Facebook to this existing FACEBOOM account so you can sign in using either method. This will not create a second FACEBOOM account.</p>
            )}
            {facebookLinkMessage && <p className="fb-settings-success" role="status">{facebookLinkMessage}</p>}
            {facebookLinkError && <p className="fb-settings-error" role="alert">{facebookLinkError}</p>}
          </div>
          {!user.providerData.some((item) => item.providerId === 'facebook.com') && (
            <button type="button" onClick={onConnectFacebook} disabled={facebookLinking}>
              {facebookLinking ? 'Connecting Facebook...' : 'Connect Facebook to this account'}
            </button>
          )}
        </div>
      </Section>
      <Section title="Posts and Stories">
        <SelectSetting label="Who can see your future posts?" help="Friends can see the post; Public posts can be seen by anyone. Changing this does not change posts already published." value={settings.futurePosts} options={audiences} onChange={v => update('futurePosts', v)} />
        <SelectSetting label="Who can see your Stories?" help="Friends can see the Story; Public Stories can be seen by anyone." value={settings.storyAudience} options={audiences} onChange={v => update('storyAudience', v)} />
      </Section>
      <Section title="Profile and Timeline">
        <SelectSetting label="Who can see your friends list?" help="Controls who can view your friends list on your profile. Friends means confirmed friends only." value={settings.friendsList} options={audiences} onChange={v => update('friendsList', v)} />
        <SelectSetting label="Who can see your profile details?" help="Controls visibility of your country and bio. Friends means confirmed friends only." value={settings.profileDetails} options={audiences} onChange={v => update('profileDetails', v)} />
        <SelectSetting label="Who can see posts you're tagged in on your profile?" help="Tagged-post visibility is not available until tagged posts are supported." value={settings.taggedPosts} options={audiences} disabled onChange={v => update('taggedPosts', v)} />
        <SelectSetting label="Who can post on your timeline?" help="Visitor posts on profiles are not currently supported, so this setting has no effect yet." value={settings.whoCanPostOnTimeline} options={['Friends', 'Only me']} disabled onChange={v => update('whoCanPostOnTimeline', v)} />
        <ToggleSetting label="Review posts you're tagged in before they appear on your profile" help="Tagged-post review is not implemented yet." checked={settings.timelineReview} disabled onChange={v => update('timelineReview', v)} />
        <ToggleSetting label="Review tags people add to your posts" help="Tag approval is not implemented yet." checked={settings.tagReview} disabled onChange={v => update('tagReview', v)} />
      </Section>
      <Section title="How People Find and Contact You">
        <SelectSetting label="Who can send you friend requests?" help="Choose Everyone or No one. Friends-of-friends matching will be added when secure mutual-friend lookup is available." value={settings.whoCanSendRequests} options={['Everyone', 'No one']} onChange={v => update('whoCanSendRequests', v)} />
        <SelectSetting label="Who can send you a message?" help="Choose who may start a new private conversation with you." value={settings.whoCanMessage} options={contactOptions} onChange={v => update('whoCanMessage', v)} />
        <SelectSetting label="Who can find you using your email address?" help="Email-based member discovery is not supported; the directory does not expose email addresses." value={settings.emailLookup} options={audiences} disabled onChange={v => update('emailLookup', v)} />
        <SelectSetting label="Who can find you using your phone number?" help="Phone-based member discovery is not supported; the directory does not expose phone numbers." value={settings.phoneLookup} options={audiences} disabled onChange={v => update('phoneLookup', v)} />
        <ToggleSetting label="Allow external search engines to link to your profile" help="External search-engine indexing is not configured for member profiles yet." checked={settings.searchEngineLink} disabled onChange={v => update('searchEngineLink', v)} />
      </Section>
      <Section title="Privacy and Activity">
        <ToggleSetting label="Show when you're active" help="Online presence is not implemented yet, so this setting cannot currently change what others see." checked={settings.activeStatus} disabled onChange={v => update('activeStatus', v)} />
        <ToggleSetting label="Show read receipts" help="When off, message senders won't be told that you have read their messages." checked={settings.readReceipts} onChange={v => update('readReceipts', v)} />
      </Section>
      <Section title="Download your information">
        <p>Get a copy of your profile details, privacy settings, posts you created, and your friend list as a JSON file.</p>
        <p>Private messages, notification history, and original media files are not included. Media links saved with your posts may appear in the file.</p>
        <button type="button" onClick={downloadMyInformation} disabled={exporting}>
          {exporting ? 'Preparing your information...' : 'Download your information'}
        </button>
        {exportMessage && <p role="status">{exportMessage}</p>}
      </Section>
      <Section title="Your account appeals">
        <p>Review the latest status of appeals submitted from this account, including decisions after an account restriction has been lifted.</p>
        {appealsLoading ? <p>Loading your appeal history...</p> : appeals.length === 0 ? (
          <p>No appeals have been submitted from this account.</p>
        ) : (
          <ul>
            {appeals.map(appeal => {
              const labels = {
                open: 'Submitted — waiting for review',
                reviewing: 'Under moderator review',
                accepted: 'Accepted — account restriction lifted',
                rejected: 'Not accepted — original decision remains'
              };
              const date = appeal.createdAt?.toDate?.();
              return <li key={appeal.id}>
                <strong>{labels[appeal.status] || 'Status updated'}</strong>
                {date && <div><small>Submitted: {date.toLocaleString()}</small></div>}
              </li>;
            })}
          </ul>
        )}
      </Section>
      <Section title="Notifications">
        <ToggleSetting label="Friend requests" checked={settings.notifyFriendRequests} onChange={v => update('notifyFriendRequests', v)} />
        <ToggleSetting label="Private messages" help="Choose whether to receive in-app alerts when someone sends you a private message." checked={settings.notifyMessages} onChange={v => update('notifyMessages', v)} />
        <ToggleSetting label="Comments on your posts" checked={settings.notifyComments} onChange={v => update('notifyComments', v)} />
        <ToggleSetting label="Likes on your posts" checked={settings.notifyLikes} onChange={v => update('notifyLikes', v)} />
        <ToggleSetting label="Story activity" help="Choose whether to receive in-app alerts when someone views or reacts to your Story." checked={settings.notifyStories} onChange={v => update('notifyStories', v)} />
        <ToggleSetting label="Post and picture views" help="Choose whether to receive in-app alerts when someone views your posts or pictures." checked={settings.notifyPostViews} onChange={v => update('notifyPostViews', v)} />
      </Section>
      {message && <p className="fb-settings-success" role="status">{message}</p>}
      {error && <p className="fb-settings-error" role="alert">{error}</p>}
      <div className="fb-settings-actions"><button type="submit" disabled={saving || settingsLoadFailed}>{saving ? 'Saving settings...' : settingsLoadFailed ? 'Reload settings before saving' : 'Save Changes'}</button><button type="button" className="fb-settings-cancel" onClick={onBack}>Cancel</button></div>
    </form>
  </section>;
}
