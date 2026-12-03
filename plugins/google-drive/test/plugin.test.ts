import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFakePluginHost } from '@get-bb/plugin-sdk/testing';
import plugin from '../server.ts';
import { redirectUri } from '../oauth.ts';

test('callback URI accepts HTTPS or loopback and rejects credentials and paths', () => {
  assert.match(redirectUri('http://localhost:4242'), /google-drive\/http\/oauth\/callback$/);
  for (const uri of ['http://example.test', 'https://secret@example.test', 'https://example.test/path'])
    assert.throws(() => redirectUri(uri));
});

test('settings OAuth, agent tools and disconnect work through BB entry points', async t => {
  const { bb, harness } = createFakePluginHost({ pluginId: 'google-drive', appUrl: 'https://bb.example.test',
    settings: { clientId: 'test-client', clientSecret: 'test-secret' } });
  t.after(() => harness.dispose());
  plugin(bb);
  const scope = 'https://www.googleapis.com/auth/drive';
  let identity = 'first';
  let challenge = '';
  let receipt = '';
  let declinedScope = false;
  let access: 'limited' | 'full' = 'full';
  const calls: { url: URL; method: string; body: Record<string, unknown> | null; auth: string }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      const body = init.body as URLSearchParams;
      assert.equal(body.get('client_secret'), 'test-secret');
      if (body.get('grant_type') === 'refresh_token') {
        return Response.json({ access_token: 'access-' + body.get('refresh_token') });
      }
      assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), challenge);
      return Response.json({ access_token: 'identity-token', refresh_token: identity, scope: declinedScope ? 'email' : (access === 'limited' ? scope + '.file' : scope) });
    }
    const auth = new Headers(init.headers).get('authorization')!;
    if (url.hostname === 'openidconnect.googleapis.com') {
      assert.equal(auth, 'Bearer identity-token');
      return Response.json({ sub: identity, email: identity + '@example.test', email_verified: true });
    }
    calls.push({ url, method: init.method!, body: init.body ? JSON.parse(String(init.body)) : null, auth });
    return Response.json({ id: 'file123' });
  });
  async function begin() {
    const result = await harness.callRpc('connect', { access }) as { url: string; receipt: string };
    receipt = result.receipt;
    assert.ok(!result.url.includes(receipt));
    const url = new URL(result.url);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('redirect_uri'), redirectUri('https://bb.example.test'));
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(!result.url.includes('test-secret'));
    challenge = url.searchParams.get('code_challenge')!;
    return '/oauth/callback?state=' + url.searchParams.get('state');
  }
  async function connect() {
    const callback = await begin() + '&code=test';
    assert.equal(await harness.callRpc('complete', { receipt }), false);
    assert.equal((await harness.fetchHttp('GET', callback)).status, 200);
    assert.equal((await harness.fetchHttp('GET', callback)).status, 400);
    assert.equal(await harness.callRpc('complete', { receipt: 'wrong' }), false);
    assert.equal(await harness.callRpc('complete', { receipt }), true);
    assert.equal(await harness.callRpc('complete', { receipt }), true);
    const status = await harness.callRpc('status') as { accounts: { id: string; access: string }[] };
    assert.deepEqual(status.accounts.filter(a => a.id === identity).map(a => a.access), [access]);
  }
  assert.equal((await harness.fetchHttp('GET', await begin())).status, 400);
  assert.equal((await harness.fetchHttp('GET', '/oauth/callback?state=bad&code=x')).status, 400);
  declinedScope = true;
  assert.equal((await harness.fetchHttp('GET', await begin() + '&code=test')).status, 400);
  declinedScope = false;
  await connect();
  access = 'limited';
  await connect();
  identity = 'second';
  access = 'limited';
  await connect();
  const accounts = JSON.parse(String(await harness.callAgentTool('gdrive_accounts', {})));
  assert.deepEqual(accounts.map((a: { id: string }) => a.id), ['first', 'second']);
  assert.ok(!JSON.stringify(await harness.callRpc('status')).includes('refreshToken'));
  await assert.rejects(harness.callAgentTool('gdrive_list', {}), /choose an account/i);
  const invoke = (name: string, args: Record<string,unknown>) =>
    harness.callAgentTool('gdrive_' + name, { account: 'second@example.test', ...args });
  for (const [kind, endpoint] of Object.entries({
    document: 'https://docs.googleapis.com/v1/documents', spreadsheet: 'https://sheets.googleapis.com/v4/spreadsheets',
    presentation: 'https://slides.googleapis.com/v1/presentations',
  })) {
    await invoke('create', { kind, title: 'sample', parentId: 'folder' });
    assert.equal(calls.at(-1)?.body?.mimeType, 'application/vnd.google-apps.' + kind);
    assert.equal(calls.at(-1)?.method, 'POST');
    await invoke('read', { kind, id: 'file123' });
    assert.equal(calls.at(-1)?.url.href.split('?')[0], endpoint + '/file123');
    await invoke('batch_update', { kind, id: 'file123', requestsJson: '[{"update":{}}]' });
    assert.equal(calls.at(-1)?.url.href, endpoint + '/file123:batchUpdate');
    assert.deepEqual(calls.at(-1)?.body?.requests, [{ update: {} }]);
  }
  await invoke('list', { pageToken: 'next' });
  assert.equal(calls.at(-1)?.url.searchParams.get('pageToken'), 'next');
  await invoke('write_cells', { id: 'file123', range: 'Data Set!A1', values: [['=1+1', 42]] });
  assert.equal(calls.at(-1)?.method, 'PUT');
  assert.equal(calls.at(-1)?.url.searchParams.get('valueInputOption'), 'RAW');
  await invoke('read_cells', { id: 'file123', range: 'Data Set!A1' });
  assert.ok(calls.at(-1)?.url.pathname.endsWith('/values/Data%20Set!A1'));
  for (const name of ['copy', 'rename', 'metadata']) await invoke(name, { id: 'file123', title: 'copy' });
  assert.ok(calls.every(call => call.auth === 'Bearer access-second'));
  await harness.callRpc('disconnect', { id: 'second' });
  await assert.rejects(invoke('list', {}), /unknown account/i);
  await harness.callAgentTool('gdrive_list', {});
  assert.equal(calls.at(-1)?.auth, 'Bearer access-first');
});
