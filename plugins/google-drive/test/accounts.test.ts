import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../accounts.ts';

test('credentials survive reload and account selection never guesses between identities', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bb-drive-test-'));
  const accounts = new Accounts(dir);
  const a = { id: 'one', email: 'one@example.test', access: 'limited' as const, refreshToken: 'test-one', clientId: 'client' };
  accounts.save(a);
  assert.equal(accounts.select().id, 'one');
  accounts.save({ ...a, id: 'two', email: 'two@example.test', refreshToken: 'test-two' });
  assert.throws(() => accounts.select(), /choose an account/i);
  assert.throws(() => accounts.select('unknown'), /unknown account/i);
  assert.equal(new Accounts(dir).select('TWO@example.test').refreshToken, 'test-two');
  assert.equal(JSON.stringify(accounts.list()).includes('test-two'), false);
  assert.equal(statSync(join(dir, 'accounts.json')).mode & 0o777, 0o600);
  accounts.remove('one');
  assert.equal(new Accounts(dir).select().id, 'two');
});
