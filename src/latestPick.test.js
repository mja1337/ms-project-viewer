import assert from 'node:assert/strict';
import test from 'node:test';
import { fmtModified, otherPlansSentence, pickNewest } from './latestPick.js';

test('ignores lock files and dotfiles', () => {
  const picked = pickNewest([
    { name: '~$Build.mpp', lastModified: 300 },
    { name: '.hidden.mpp', lastModified: 200 },
    { name: 'Build.mpp', lastModified: 100 },
  ]);
  assert.deepEqual(picked.map((f) => f.name), ['Build.mpp']);
});

test('matches extensions case-insensitively and ignores xml and mpx', () => {
  const picked = pickNewest([
    { name: 'Plan.XML', lastModified: 50 },
    { name: 'Plan.mpx', lastModified: 40 },
    { name: 'Plan.MPP', lastModified: 10 },
  ]);
  assert.deepEqual(picked.map((f) => f.name), ['Plan.MPP']);
});

test('newer modified time wins', () => {
  const picked = pickNewest([
    { name: 'older.mpp', lastModified: 10 },
    { name: 'newer.mpp', lastModified: 20 },
  ]);
  assert.deepEqual(picked.map((f) => f.name), ['newer.mpp', 'older.mpp']);
});

test('equal modified time breaks to the later name', () => {
  const picked = pickNewest([
    { name: 'a.mpp', lastModified: 10 },
    { name: 'b.mpp', lastModified: 10 },
  ]);
  assert.deepEqual(picked.map((f) => f.name), ['b.mpp', 'a.mpp']);
});

test('.mpt competes with .mpp on modified time', () => {
  const picked = pickNewest([
    { name: 'plan.mpp', lastModified: 10 },
    { name: 'template.mpt', lastModified: 30 },
  ]);
  assert.equal(picked[0].name, 'template.mpt');
});

test('empty list', () => {
  assert.deepEqual(pickNewest([]), []);
});

test('other files sentence uses a real plural', () => {
  assert.equal(otherPlansSentence(0), 'No other .mpp or .mpt files in this folder.');
  assert.equal(otherPlansSentence(1), '1 other .mpp or .mpt file in this folder.');
  assert.equal(otherPlansSentence(2), '2 other .mpp or .mpt files in this folder.');
});

test('fmtModified labels a local time and does not say created', () => {
  const text = fmtModified(Date.UTC(2026, 11, 9, 18, 4));
  assert.match(text, /2026/);
  assert.equal(text.toLowerCase().includes('created'), false);
});
