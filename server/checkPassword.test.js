const test = require('node:test');
const assert = require('node:assert/strict');
const checkPassword = require('./checkPassword');

test('only checks the authenticated account, returns no credentials, limits attempts', async () => {
  const repo = {
    from() { return this; }, select() { return this; },
    eq(column, value) { assert.equal(column, 'username'); assert.equal(value, 'owner'); return this; },
    single: async () => ({data: {password: 'fixture', disabled: 'false'}}),
  };
  const handler = checkPassword(repo, header => header === 'valid' ? 'owner' : null);
  async function check(password, header = 'valid') {
    const res = { code: 200, set() {}, status(n) { this.code = n; return this; }, json(value) { return [this.code, value]; } };
    return handler({ get: () => header, body: { username: 'someone-else', password } }, res);
  }
  assert.equal((await check('fixture', 'expired'))[0], 401);
  assert.deepEqual(await check('fixture'), [200, {matches: true}]);
  for (let i = 0; i < 4; i++) assert.deepEqual(await check('incorrect'), [200, {matches: false}]);
  assert.equal((await check('fixture'))[0], 429);
});
