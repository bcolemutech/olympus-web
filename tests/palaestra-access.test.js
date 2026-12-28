'use strict';

/**
 * Who a Palaestra call is made by (functions/palaestra/access.js), and the app
 * admin's strong session (S-406 / #1059): without one they are a player or a
 * league admin like any other, and a refusal says what would open it.
 *
 * Run: cd tests && npx jest palaestra-access
 */

const { HttpsError } = require('../functions/node_modules/firebase-functions/lib/v2/providers/https');
const { callerOf, serve, canManage } = require('../functions/palaestra/access');

const ROLE = { apps: ['palaestra'], roles: { palaestra: 'admin' } };
const as = (token, data) => ({ auth: { uid: 'ann', token }, data });
const caught = (promise) =>
  promise.then(
    () => null,
    (err) => err
  );

test('the role counts in a session with a passkey or a second step, and in no other', () => {
  const strong = { uid: 'ann', appAdmin: true };
  expect(callerOf(as({ ...ROLE, passkey: true }))).toEqual(strong);
  expect(callerOf(as({ ...ROLE, firebase: { sign_in_second_factor: 'totp' } }))).toEqual(strong);
  const weak = { uid: 'ann', appAdmin: false, weakAdmin: true };
  for (const extra of [{}, { passkey: 'true' }, { firebase: { sign_in_provider: 'google.com' } }]) {
    expect(callerOf(as({ ...ROLE, ...extra }))).toEqual(weak);
  }
  expect(canManage(callerOf(as(ROLE)), [{ admins: ['bea'] }])).toBe(false);
  expect(canManage(callerOf(as(ROLE)), [{ admins: ['ann'] }])).toBe(true);
});

test('anyone else is as before, strong session or not', () => {
  const player = { uid: 'ann', appAdmin: false };
  expect(callerOf(as({ apps: ['palaestra'] }))).toEqual(player);
  expect(callerOf(as({ apps: ['palaestra'], passkey: true, admin: true }))).toEqual(player);
});

test('serve passes the caller and the data, and gives back the answer', async () => {
  const work = jest.fn(async () => 'done');
  await expect(serve(as(ROLE, { a: 1 }), work)).resolves.toBe('done');
  expect(work).toHaveBeenCalledWith(expect.objectContaining({ uid: 'ann' }), { a: 1 });
  await serve(as(ROLE), work);
  expect(work).toHaveBeenLastCalledWith(expect.anything(), {});
});

test('what is refused only for want of a strong session says so; other refusals stay', async () => {
  const refuse = (code) => async () => {
    throw new HttpsError(code, 'No.');
  };
  expect(await caught(serve(as(ROLE), refuse('permission-denied')))).toMatchObject({
    code: 'failed-precondition',
    message: expect.stringMatching(/Account page/),
    details: { reason: 'strong-session' },
  });
  expect(await caught(serve(as(ROLE), refuse('not-found')))).toMatchObject({ code: 'not-found' });
  for (const token of [{ apps: ['palaestra'] }, { ...ROLE, passkey: true }]) {
    expect(await caught(serve(as(token), refuse('permission-denied')))).toMatchObject({
      code: 'permission-denied',
      message: 'No.',
    });
  }
  expect(await caught(serve(as({ apps: [] }), async () => {}))).toMatchObject({
    code: 'permission-denied',
  });
});
