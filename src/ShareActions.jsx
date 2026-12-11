import { useState } from 'react';

export default function ShareActions({ title, text, url, compact = false, onShareToFaceboom, onShareToTimeline, onShareToGroup }) {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  function openShareWindow(target) {
    window.open(target, '_blank', 'noopener,noreferrer');
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (error) {
      console.error('Copy link failed:', error);
      window.prompt('Copy this FACEBOOM link:', url);
    }
  }

  async function shareMore() {
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
        console.error('Device sharing failed:', error);
      }
    }
    await copyLink();
  }

  const message = encodeURIComponent(`${text} ${url}`);
  const encodedUrl = encodeURIComponent(url);

  const buttonStyle = {
    border: '1px solid #d0d7de',
    background: '#f6f8fa',
    color: '#1c1e21',
    borderRadius: 8,
    padding: '8px 11px',
    margin: '3px 6px 3px 0',
    cursor: 'pointer',
    fontSize: 13
  };

  return (
    <div aria-label="Share FACEBOOM content" className={compact ? 'fb-share-actions-compact' : undefined} style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {compact ? (
        <div className="fb-post-share-menu-wrap">
          <button type="button" style={buttonStyle} onClick={() => setMenuOpen((open) => !open)} aria-expanded={menuOpen} aria-haspopup="menu" aria-label="Share this post">↗ Share</button>
          {menuOpen && <div className="fb-post-share-menu" role="menu">
            {onShareToFaceboom && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onShareToFaceboom(); }}>Send to a friend</button>}
            {onShareToTimeline && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onShareToTimeline(); }}>Share to your timeline</button>}
            {onShareToGroup && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onShareToGroup(); }}>Share to a group</button>}
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); shareMore(); }}>Share outside FACEBOOM</button>
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); copyLink(); }}>{copied ? 'Link copied' : 'Copy post link'}</button>
          </div>}
        </div>
      ) : <button type="button" style={buttonStyle} onClick={shareMore} aria-label="Share">Share</button>}
      {!compact && <>
        <button type="button" style={buttonStyle} onClick={() => openShareWindow(`https://wa.me/?text=${message}`)}>WhatsApp</button>
        <button type="button" style={buttonStyle} onClick={() => openShareWindow(`https://t.me/share/url?url=${encodedUrl}&text=${encodeURIComponent(text)}`)}>Telegram</button>
        <button type="button" style={buttonStyle} onClick={() => openShareWindow(`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`)}>Facebook</button>
        <button type="button" style={buttonStyle} onClick={() => openShareWindow(`https://twitter.com/intent/tweet?text=${message}`)}>X</button>
        <button type="button" style={buttonStyle} onClick={copyLink}>{copied ? 'Link copied' : 'Copy link'}</button>
      </>}
    </div>
  );
}
