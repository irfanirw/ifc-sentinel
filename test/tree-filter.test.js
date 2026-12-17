import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterTree, tokens, matches } from '../public/js/util/tree-filter.js';

const E = [
  { id: 1, parent: null, type: 'IfcProject', name: 'Marina South' },
  { id: 2, parent: 1, type: 'IfcSite', name: 'Site' },
  { id: 3, parent: 2, type: 'IfcBuilding', name: 'Tower A' },
  { id: 4, parent: 3, type: 'IfcBuildingStorey', name: 'Level 01' },
  { id: 5, parent: 3, type: 'IfcBuildingStorey', name: 'Level 02' },
  { id: 6, parent: 4, type: 'IfcColumn', name: 'C1', guid: '2O2Fr$t4X7Zf8NOew3FLOH' },
  { id: 7, parent: 5, type: 'IfcSpace', name: '201', longName: 'Living Room' },
  { id: 8, parent: 7, type: 'IfcDoor', name: 'D-201' },
];

test('empty / whitespace query means no filter', () => {
  assert.equal(filterTree(E, ''), null);
  assert.equal(filterTree(E, '   '), null);
  assert.deepEqual(tokens('  Living   ROOM '), ['living', 'room']);
});

test('a match keeps all of its ancestors and nothing else', () => {
  const r = filterTree(E, 'living');
  assert.deepEqual([...r.hits], [7]);
  assert.deepEqual([...r.keep].sort(), [1, 2, 3, 5, 7]);
});

test('matches type, long name and GUID case-insensitively; all tokens must match', () => {
  assert.deepEqual([...filterTree(E, 'ifccolumn').hits], [6]);
  assert.deepEqual([...filterTree(E, 'ew3flo').hits], [6]);
  assert.deepEqual([...filterTree(E, 'level 02').hits], [5]);
  assert.deepEqual([...filterTree(E, 'storey level').hits].sort(), [4, 5]);
  assert.equal(matches(E[7], tokens('door 999')), false);
});

test('nested hits and shared ancestors are kept once', () => {
  const r = filterTree(E, '201');
  assert.deepEqual([...r.hits].sort(), [7, 8]);
  assert.deepEqual([...r.keep].sort(), [1, 2, 3, 5, 7, 8]);
});

test('no match → empty sets, not null', () => {
  const r = filterTree(E, 'zzz');
  assert.equal(r.hits.size, 0);
  assert.equal(r.keep.size, 0);
});
