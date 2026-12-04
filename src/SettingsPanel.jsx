import { useEffect, useState } from 'react';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';

const defaults = {
  futurePosts: 'Friends', storyAudience: 'Friends', friendsList: 'Only me',
  profileDetails: 'Public', taggedPosts: 'Friends', whoCanPostOnTimeline: 'Friends',
  whoCanSendRequests: 'Everyone', whoCanMessage: 'Friends', emailLookup: 'Friends',
  phoneLookup: 'Only me', searchEngineLink: false, timelineReview: true, tagReview: true,
  activeStatus: true, readReceipts: true, notifyFriendRequests: true,
  notifyMessages: true, notifyComments: true, notifyLikes: true, notifyStories: true
};
const audiences = ['Public', 'Friends', 'Friends of friends', 'Only me'];
const contactOptions = ['Everyone', 'Friends', 'Friends of friends', 'No one'];

function SelectSetting({ label, help, value, options, onChange }) {
  return <div className="fb-setting-row"><div className="fb-setting-copy"><strong>{label}</strong>{help && <p>{help}</p>}</div><select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>{options.map(option => <option key={option}>{option}</option>)}</select></div>;
}
function ToggleSetting({ label, help, checked, onChange }) {
  return <label className="fb-setting-row fb-setting-toggle"><span className="fb-setting-copy"><strong>{label}</strong>{help && <p>{help}</p>}</span><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /></label>;
}
function Section({ title, children }) {
  return <section className="fb-settings-section"><h3>{title}</h3>{children}</section>;
}

export default function SettingsPanel({ user, onBack }) {
  const [settings, setSettings] = useState(defaults);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getDoc(doc(db, 'users', user.uid, 'settings', 'privacy')).then(snapshot => {
      if (active) {
        const loadedSettings = { ...defaults, ...(snapshot.exists() ? snapshot.data() : {}) };
        // Friends-of-friends matching needs a trusted mutual-friend lookup.
        // Until that exists, migrate the old choice to the safer No one setting.
        if (loadedSettings.whoCanSendRequests !== 'Everyone') loadedSettings.whoCanSendRequests = 'No one';
        setSettings(loadedSettings);
      }
    }).catch(err => {
      console.error('Load privacy settings:', err);
      if (active) setError('Unable to load settings. Please check your connection.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user.uid]);

  function update(key, value) {
    setSettings(current => ({ ...current, [key]: value }));
    setMessage('');
  }
  async function saveSettings(event) {
    event.preventDefault();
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
      <Section title="Posts and Stories">
        <SelectSetting label="Who can see your future posts?" help="This audience is saved with every new post. Changing it does not change posts you have already published." value={settings.futurePosts} options={audiences} onChange={v => update('futurePosts', v)} />
        <SelectSetting label="Who can see your Stories?" help="Audience for new 24-hour Stories." value={settings.storyAudience} options={audiences} onChange={v => update('storyAudience', v)} />
      </Section>
      <Section title="Profile and Timeline">
        <SelectSetting label="Who can see your friends list?" value={settings.friendsList} options={audiences} onChange={v => update('friendsList', v)} />
        <SelectSetting label="Who can see your profile details?" help="Your name and username remain visible so people can identify your account." value={settings.profileDetails} options={audiences} onChange={v => update('profileDetails', v)} />
        <SelectSetting label="Who can see posts you're tagged in on your profile?" value={settings.taggedPosts} options={audiences} onChange={v => update('taggedPosts', v)} />
        <SelectSetting label="Who can post on your timeline?" value={settings.whoCanPostOnTimeline} options={['Friends', 'Only me']} onChange={v => update('whoCanPostOnTimeline', v)} />
        <ToggleSetting label="Review posts you're tagged in before they appear on your profile" help="Approve tagged posts before they appear on your profile." checked={settings.timelineReview} onChange={v => update('timelineReview', v)} />
        <ToggleSetting label="Review tags people add to your posts" checked={settings.tagReview} onChange={v => update('tagReview', v)} />
      </Section>
      <Section title="How People Find and Contact You">
        <SelectSetting label="Who can send you friend requests?" help="Choose Everyone or No one. Friends-of-friends matching will be added when secure mutual-friend lookup is available." value={settings.whoCanSendRequests} options={['Everyone', 'No one']} onChange={v => update('whoCanSendRequests', v)} />
        <SelectSetting label="Who can send you a message?" help="Choose who may start a new private conversation with you." value={settings.whoCanMessage} options={contactOptions} onChange={v => update('whoCanMessage', v)} />
        <SelectSetting label="Who can find you using your email address?" value={settings.emailLookup} options={audiences} onChange={v => update('emailLookup', v)} />
        <SelectSetting label="Who can find you using your phone number?" value={settings.phoneLookup} options={audiences} onChange={v => update('phoneLookup', v)} />
        <ToggleSetting label="Allow external search engines to link to your profile" checked={settings.searchEngineLink} onChange={v => update('searchEngineLink', v)} />
      </Section>
      <Section title="Privacy and Activity">
        <ToggleSetting label="Show when you're active" help="When off, other members won't see your active status." checked={settings.activeStatus} onChange={v => update('activeStatus', v)} />
        <ToggleSetting label="Show read receipts" help="When off, message senders won't be told that you have read their messages." checked={settings.readReceipts} onChange={v => update('readReceipts', v)} />
      </Section>
      <Section title="Notifications">
        <ToggleSetting label="Friend requests" checked={settings.notifyFriendRequests} onChange={v => update('notifyFriendRequests', v)} />
        <ToggleSetting label="Private messages" checked={settings.notifyMessages} onChange={v => update('notifyMessages', v)} />
        <ToggleSetting label="Comments on your posts" checked={settings.notifyComments} onChange={v => update('notifyComments', v)} />
        <ToggleSetting label="Likes on your posts" checked={settings.notifyLikes} onChange={v => update('notifyLikes', v)} />
        <ToggleSetting label="Story activity" checked={settings.notifyStories} onChange={v => update('notifyStories', v)} />
      </Section>
      {message && <p className="fb-settings-success" role="status">{message}</p>}
      {error && <p className="fb-settings-error" role="alert">{error}</p>}
      <div className="fb-settings-actions"><button type="submit" disabled={saving}>{saving ? 'Saving settings...' : 'Save Changes'}</button><button type="button" className="fb-settings-cancel" onClick={onBack}>Cancel</button></div>
    </form>
  </section>;
}
