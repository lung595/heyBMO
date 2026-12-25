// What VoxCPM2 is given to say in French: numbers, times, units, codes and his name in words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { frenchWords } from '../src/french.ts';
import { speakable } from '../src/say-block.ts';

test('numbers in French words', () => {
  for (const [n, said] of [
    [0, 'zéro'],
    [21, 'vingt et un'],
    [70, 'soixante-dix'],
    [71, 'soixante et onze'],
    [80, 'quatre-vingts'],
    [81, 'quatre-vingt-un'],
    [99, 'quatre-vingt-dix-neuf'],
    [200, 'deux cents'],
    [201, 'deux cent un'],
    [1000, 'mille'],
    [2026, 'deux mille vingt-six'],
    [80_000, 'quatre-vingt mille'],
    [3_000_000, 'trois millions'],
  ] as const)
    assert.equal(frenchWords(n), said);
});

test('times, units, dates and codes, as one says them', () => {
  for (const [text, said] of [
    ['Il est 14 h 05.', 'Il est quatorze heures cinq.'],
    ['Étape 2 : 30 secondes.', 'Étape deux : trente secondes.'],
    ['Il est 1 h, puis 9:30 et 21h.', 'Il est une heure, puis neuf heures trente et vingt et une heures.'],
    ['Son à 30 % !', 'Son à trente pour cent !'],
    ['Encore 1 min 30 s.', 'Encore une minute trente secondes.'],
    ['4,2 Go sur 12 345 Mo', 'quatre virgule deux gigaoctets sur douze mille trois cent quarante-cinq mégaoctets'],
    ['Il fait -5 °C, puis 10-15 °C.', 'Il fait moins cinq degrés, puis dix à quinze degrés.'],
    ['1,5 km à 100 km/h', 'un virgule cinq kilomètre à cent kilomètres par heure'],
    ['le 1er mai et le 21e', 'le premier mai et le vingt et unième'],
    ['Nous sommes le vendredi 25 décembre.', 'Nous sommes le vendredi vingt-cinq décembre.'],
    [
      'Livebox-1234 est 192.168.1.1',
      'Livebox un deux trois quatre est cent quatre-vingt-douze point cent soixante-huit point un point un',
    ],
  ])
    assert.equal(speakable(text, 'fr'), said);
});

test('his name as it sounds in French, no markdown nor quotes, a link named', () => {
  assert.equal(speakable('**BMO** lance « Alpha » : https://x.io/a', 'fr'), 'Bimo lance Alpha : le lien');
  assert.equal(speakable('Hey BMO !', 'fr'), 'Hey Bimo !');
});
