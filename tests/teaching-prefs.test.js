import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePrefs, murfRate, teachingPrefsBlock, DEFAULT_PREFS } from '../services/teaching-prefs.js';
import { buildTeacherInstructions } from '../services/teacher-prompt.js';

test('normalizePrefs: defaults and invalid values fall back', () => {
  assert.deepEqual(normalizePrefs(), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs({ style: 'quick', speed: 'slower', language: 'hinglish' }), { style: 'quick', speed: 'slower', language: 'hinglish' });
  assert.deepEqual(normalizePrefs({ style: 'x', speed: 5, language: 'hindi' }), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs('nope'), DEFAULT_PREFS);
});

test('murfRate: normal is 0, slower negative, faster positive', () => {
  assert.equal(murfRate('normal'), 0);
  assert.ok(murfRate('slower') < 0);
  assert.ok(murfRate('faster') > 0);
  assert.equal(murfRate('bogus'), 0);
});

test('teachingPrefsBlock: one style + one language section, Hinglish rules always present', () => {
  const b = teachingPrefsBlock({ style: 'stepwise', language: 'english' });
  assert.match(b, /Teaching pace: STEP BY STEP/);
  assert.doesNotMatch(b, /INTERACTIVE|QUICK/);
  assert.match(b, /Reply language: ENGLISH/);
  assert.match(b, /How to speak Hinglish/);
  assert.match(b, /Hindi words in the Devanagari script/);
  assert.match(b, /board always stays in English/);
});

test('teacher prompt: default is Interactive + Auto language, prefs change the sections', () => {
  const def = buildTeacherInstructions({ grade: 6 });
  assert.match(def, /Teaching pace: INTERACTIVE/);
  assert.match(def, /Reply language: AUTO/);
  assert.match(def, /Natural pace/);
  assert.match(def, /never ask a second question/);
  const quick = buildTeacherInstructions({ grade: 6, prefs: { style: 'quick', language: 'hinglish' } });
  assert.match(quick, /Teaching pace: QUICK/);
  assert.match(quick, /Reply language: HINGLISH/);
  assert.doesNotMatch(quick, /Teaching pace: INTERACTIVE/);
});
