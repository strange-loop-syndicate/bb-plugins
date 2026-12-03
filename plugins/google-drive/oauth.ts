import { createHash, randomBytes } from 'node:crypto';
import type { Access, Account, Accounts } from './accounts.ts';

const scopes = {
  limited: 'https://www.googleapis.com/auth/drive.file',
  full: 'https://www.googleapis.com/auth/drive',
};
export const callbackPath = '/api/v1/plugins/google-drive/http/oauth/callback';
type Config = { clientId?: string; clientSecret?: string; origin?: string };
type Pending = { receipt: string; verifier: string; redirect: string; clientId: string; expires: number; access: Access };
export function redirectUri(origin?: string) {
  if (!origin) throw new Error('Save the public BB origin in plugin settings.');
  const url = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('Use an HTTPS origin for BB, or HTTP on localhost.');
  return url.origin + callbackPath;
}

async function tokens(params: Record<string, string>) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams(params), redirect: 'error', signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok || typeof result.access_token !== 'string') {
    if (result.error === 'invalid_grant') throw new Error('Google authorization expired or was revoked. Reconnect in Settings.');
    throw new Error('Google token exchange failed. Check OAuth client settings and try again.');
  }
  return result as { access_token: string; refresh_token?: string; scope?: string };
}

export class GoogleAuth {
  private pending = new Map<string, Pending>();
  private staged = new Map<string, { account: Account; expires: number }>();
  private settings: () => Promise<Config>;
  private accounts: Accounts;
  constructor(settings: () => Promise<Config>, accounts: Accounts) {
    this.settings = settings;
    this.accounts = accounts;
  }

  private async client() {
    const settings = await this.settings();
    if (!settings.clientId || !settings.clientSecret) throw new Error('Save the Google OAuth client ID and secret in Settings.');
    return { client_id: settings.clientId, client_secret: settings.clientSecret };
  }

  async begin(access: Access) {
    const client = await this.client();
    const redirect = redirectUri((await this.settings()).origin);
    for (const [key, pending] of this.pending) {
      if (pending.expires <= Date.now()) this.pending.delete(key);
    }
    for (const [key, item] of this.staged) {
      if (item.expires <= Date.now()) this.staged.delete(key);
    }
    if (this.pending.size + this.staged.size >= 32) throw new Error('Too many pending sign-ins. Try again in ten minutes.');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const receipt = randomBytes(32).toString('base64url');
    this.pending.set(state, { receipt, verifier, redirect, access, clientId: client.client_id, expires: Date.now() + 600000 });
    const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, state,
      response_type: 'code', access_type: 'offline', prompt: 'select_account consent',
      scope: 'openid email ' + scopes[access], code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') });
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + query, receipt };
  }

  async finish(state: string, code?: string) {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.expires <= Date.now()) throw new Error('Sign-in expired. Start again from BB Settings.');
    if (!code) throw new Error('Google sign-in was cancelled.');
    const client = await this.client();
    if (client.client_id !== pending.clientId) throw new Error('OAuth client changed. Start sign-in again.');
    const token = await tokens({ ...client, code, grant_type: 'authorization_code', redirect_uri: pending.redirect,
      code_verifier: pending.verifier });
    const granted = token.scope?.split(' ') ?? [];
    if (!granted.includes(scopes[pending.access]) || (pending.access === 'limited' && granted.includes(scopes.full)))
      throw new Error('Google granted a different access level. Review the app grant in your Google account and reconnect.');
    if (!token.refresh_token) throw new Error('Google did not grant offline access. Review the app grant and reconnect.');
    const user = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + token.access_token }, redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    if (!user.ok) throw new Error('Could not verify the Google account.');
    const identity = await user.json();
    if (typeof identity.sub !== 'string' || typeof identity.email !== 'string' || identity.email_verified !== true)
      throw new Error('Google did not provide a verified account email.');
    this.staged.set(pending.receipt, { expires: pending.expires, account: {
      id: identity.sub, email: identity.email, refreshToken: token.refresh_token,
      access: pending.access, clientId: client.client_id,
    } });
  }

  private awaiting(receipt: string) {
    const item = this.staged.get(receipt);
    if (item && item.expires > Date.now()) return item.account;
    this.staged.delete(receipt);
    return undefined;
  }

  preview(receipt: string) {
    return this.awaiting(receipt)?.email ?? null;
  }

  confirm(receipt: string) {
    const account = this.awaiting(receipt);
    if (!account) throw new Error('No matching completed sign-in. Start again from Settings.');
    this.accounts.save(account);
    this.staged.delete(receipt);
  }

  async authorize(selector?: string) {
    const account = this.accounts.select(selector);
    const client = await this.client();
    if (client.client_id !== account.clientId) throw new Error('OAuth client changed. Reconnect this account.');
    const token = await tokens({ ...client, grant_type: 'refresh_token', refresh_token: account.refreshToken });
    if (this.accounts.select(account.id) !== account) throw new Error('Account changed. Retry with the selected account.');
    if (token.refresh_token && token.refresh_token !== account.refreshToken)
      this.accounts.save({ ...account, refreshToken: token.refresh_token });
    return token.access_token;
  }
}
