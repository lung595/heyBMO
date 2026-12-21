// The weather scene holds the reply on the chat's screen until it ends (tst_replyhold.qml, skipped without Qt).
import { test } from 'node:test';
import { RUNNER, runQmlTest } from './qmltest.ts';

test('the reply waits for the weather scene, then shows all it got and streams on', { skip: !RUNNER }, () => {
  runQmlTest('tst_replyhold.qml');
});
