import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isLocalDevMode,
  LOCAL_DEV_ACTOR,
  localContentSha,
  resolveSessionActor,
} from '../src/lib/localDevMode.ts';

test('isLocalDevMode is active only when both isDev and HATWIKI_LOCAL_DEV=1 hold', () => {
  assert.equal(isLocalDevMode({ HATWIKI_LOCAL_DEV: '1' }, true), true);
  assert.equal(isLocalDevMode({ HATWIKI_LOCAL_DEV: '1' }, false), false);
  assert.equal(isLocalDevMode({ HATWIKI_LOCAL_DEV: '0' }, true), false);
  assert.equal(isLocalDevMode({}, true), false);
});

test('resolveSessionActor returns local-dev actor only in local dev mode when cookie is absent', async () => {
  const req = new Request('http://localhost:4321/api/session');

  assert.equal(await resolveSessionActor(req, {}, true), null);
  assert.equal(await resolveSessionActor(req, { HATWIKI_LOCAL_DEV: '1' }, false), null);
  assert.deepEqual(
    await resolveSessionActor(req, { HATWIKI_LOCAL_DEV: '1' }, true),
    LOCAL_DEV_ACTOR,
  );
});

test('localContentSha produces deterministic 64-char hex SHA-256', async () => {
  const sha = await localContentSha('# Hello');
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal(sha, await localContentSha('# Hello'));
  assert.notEqual(sha, await localContentSha('# World'));
});
