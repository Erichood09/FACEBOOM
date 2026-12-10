import test from 'node:test';
import assert from 'node:assert/strict';
import { getImageCropRect } from '../src/imageCrop.js';

test('creates a centered square crop for a profile photo', () => {
  assert.deepEqual(getImageCropRect(1200, 800, 1), { x: 200, y: 0, width: 800, height: 800 });
});
test('creates a wide cover crop using the requested aspect ratio', () => {
  const crop = getImageCropRect(1600, 900, 2.63);
  assert.equal(crop.width, 1600);
  assert.ok(Math.abs(crop.height - (1600 / 2.63)) < 1e-9);
  assert.equal(crop.x, 0);
  assert.ok(Math.abs(crop.y - ((900 - crop.height) / 2)) < 1e-9);
});
test('positions the crop at the selected horizontal and vertical focal points', () => {
  const crop = getImageCropRect(1200, 800, 1, 100, 0);
  assert.equal(crop.x, 400);
  assert.equal(crop.y, 0);
});
test('zooms in around the selected focal point without leaving image bounds', () => {
  const crop = getImageCropRect(1200, 800, 1, 100, 100, 2);
  assert.deepEqual(crop, { x: 800, y: 400, width: 400, height: 400 });
  assert.ok(crop.x + crop.width <= 1200);
  assert.ok(crop.y + crop.height <= 800);
});
test('clamps zoom and focal positions to supported ranges', () => {
  const crop = getImageCropRect(1200, 800, 1, 500, -20, 10);
  assert.ok(Math.abs(crop.width - 800 / 3) < 1e-9);
  assert.ok(Math.abs(crop.height - 800 / 3) < 1e-9);
  assert.ok(Math.abs(crop.x - (1200 - 800 / 3)) < 1e-9);
  assert.equal(crop.y, 0);
  assert.ok(crop.x >= 0 && crop.x + crop.width <= 1200);
  assert.ok(crop.y >= 0 && crop.y + crop.height <= 800);
});
test('rejects invalid image dimensions and aspect ratios', () => {
  assert.throws(() => getImageCropRect(0, 800, 1), RangeError);
  assert.throws(() => getImageCropRect(1200, 800, Number.NaN), RangeError);
});


test('dragging moves the crop focal point opposite the pointer movement', async () => {
  const { getDraggedCropPosition } = await import('../src/imageCrop.js');
  assert.deepEqual(getDraggedCropPosition(50, 50, 10, -5), { x: 40, y: 55 });
});

test('dragging clamps the crop focal point to image bounds', async () => {
  const { getDraggedCropPosition } = await import('../src/imageCrop.js');
  assert.deepEqual(getDraggedCropPosition(2, 98, 20, -20), { x: 0, y: 100 });
});

test('dragging rejects non-finite pointer deltas', async () => {
  const { getDraggedCropPosition } = await import('../src/imageCrop.js');
  assert.throws(() => getDraggedCropPosition(50, 50, Number.NaN, 0), RangeError);
});
