const test = require('node:test');
const assert = require('node:assert/strict');
const passwords = require('./passwords');
test('legacy verification, protected password storage and authenticated display',()=>{
  process.env.TEXTMOB_PASSWORD_KEY=require('node:crypto').randomBytes(32).toString('hex');
  const value='fixture 🔑';
  assert(passwords.matches(value,value));
  const first=passwords.seal(value);
  assert.notEqual(first,passwords.seal(value));
  assert(!first.includes(value));
  assert(passwords.matches(value,first));
  assert(!passwords.matches(first,first));
  assert(!passwords.matches('incorrect',first));
  assert.equal(passwords.reveal(first),value);
  assert.throws(()=>passwords.reveal(first+'AAA'));
  delete process.env.TEXTMOB_PASSWORD_KEY;
  assert.throws(()=>passwords.seal(value));
  assert.throws(()=>passwords.reveal(first));
});
