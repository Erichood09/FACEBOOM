import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const overlay = await readFile(new URL('../public/obs-overlay.html', import.meta.url), 'utf8');
const livePanel = await readFile(new URL('../src/LivePanel.jsx', import.meta.url), 'utf8');

test('OBS overlay accepts only the supported local alert sound styles', () => {
  assert.match(overlay, /\['classic', 'chime', 'arcade'\]\.includes\(params\.get\('soundStyle'\)\)/);
  assert.match(overlay, /classic: \{ wave: 'sine', notes: \[1\]/);
  assert.match(overlay, /chime: \{ wave: 'sine', notes: \[1, 1\.25, 1\.5\]/);
  assert.match(overlay, /arcade: \{ wave: 'square', notes: \[1\.25, 0\.85\]/);
});

test('Live creator studio exposes the selected sound style in its OBS URL', () => {
  assert.match(livePanel, /const \[overlaySoundStyle, setOverlaySoundStyle\] = useState\('chime'\)/);
  assert.match(livePanel, /url\.searchParams\.set\('soundStyle', overlaySoundStyle\)/);
  assert.match(livePanel, /value="classic"/);
  assert.match(livePanel, /value="chime"/);
  assert.match(livePanel, /value="arcade"/);
});
