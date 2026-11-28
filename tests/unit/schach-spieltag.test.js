import test from 'node:test';
import assert from 'node:assert/strict';
import { einteilungAnpassen, einteilungBesetzt } from '../../client/schach-spieltag.js';

test('Händische Einteilung bietet Paare für alle und ab drei Anwesenden eine Dreiergruppe', () => {
  assert.deepEqual(einteilungAnpassen([], [1, 2]), [[null, null]]);
  assert.deepEqual(einteilungAnpassen([], [1, 2, 3, 4]), [[null, null], [null, null], [null, null, null]]);
  assert.deepEqual(einteilungAnpassen([], [1, 2, 3, 4, 5]), [[null, null], [null, null], [null, null, null]]);
});

test('Händische Einteilung behält Paare und Dreiergruppe getrennt und entfernt Abwesende', () => {
  // Gespeicherte Einteilung eines Spieltags: Paare zuerst, Dreiergruppe am Ende.
  const gruppen = [[1, 2], [3, 4], [5, 6, 7]];
  assert.deepEqual(einteilungAnpassen(gruppen, [1, 2, 3, 4, 5, 6, 7, 8, 9]), [[1, 2], [3, 4], [null, null], [null, null], [5, 6, 7]]);
  assert.deepEqual(einteilungAnpassen(gruppen, [1, 2, 3, 5, 6, 7]), [[1, 2], [3, null], [null, null], [5, 6, 7]]);
});

test('Nur besetzte Bretter werden übernommen', () => {
  assert.deepEqual(einteilungBesetzt([[1, 2], [null, null], [3, null], [null, null, null]]), [[1, 2], [3, null]]);
});
