import { useState, useCallback, useEffect, useRef } from 'react';
import { definePluginApp, useRealtime, useRpc } from '@get-bb/plugin-sdk/app';
import type { rpcContract } from './server';
import type { Access } from './accounts';

type Status = { accounts: { id: string; email: string; access: Access }[]; redirect: string; ready: boolean };
type SignIn = { receipt: string; expires: number };
const signInKey = 'google-drive.pending-sign-in';
function resumeSignIn(): SignIn | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(signInKey) ?? 'null');
    if (typeof saved?.receipt === 'string' && saved.expires > Date.now()) return saved;
  } catch { /* Storage can be unavailable in an embedded browser. */ }
  return null;
}

function GoogleAccounts() {
  const rpc = useRpc<typeof rpcContract>();
  const [status, setStatus] = useState<Status>();
  const [access, setAccess] = useState<Access>('limited');
  const [url, setUrl] = useState('');
  const [signIn, setSignIn] = useState<SignIn | null>(resumeSignIn);
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    try {
      if (signIn) sessionStorage.setItem(signInKey, JSON.stringify(signIn));
      else sessionStorage.removeItem(signInKey);
    } catch { /* The active tab can still finish using its in-memory receipt. */ }
  }, [signIn]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const report = (e: unknown) => setError(e instanceof Error ? e.message : 'Request failed.');
  const refresh = useCallback(async () => {
    try { setStatus(await rpc.call('status')); setError(''); }
    catch (e) { report(e); }
  }, [rpc]);
  useEffect(() => { void refresh(); }, [refresh]);
  useRealtime('accounts-changed', refresh);
  useRealtime('signin-completed', () => wake.current());
  useEffect(() => {
    if (!signIn) return;
    const { receipt, expires } = signIn;
    let active = true;
    let checking = false;
    async function check() {
      if (!active || checking) return;
      if (Date.now() >= expires) {
        setSignIn(null); setUrl(''); setError('Sign-in expired. Connect the account again.');
        return;
      }
      checking = true;
      try {
        const connected = await rpc.call('complete', { receipt });
        if (active && connected) {
          setSignIn(null); setUrl(''); await refresh();
        }
      } catch (e) { if (active) report(e); }
      finally { checking = false; }
    }
    wake.current = check;
    void check();
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 5000);
    return () => {
      active = false;
      wake.current = () => {};
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [rpc, signIn, refresh]);
  async function connect() {
    setBusy(true); setUrl(''); setSignIn(null); setError('');
    try {
      const flow = await rpc.call('connect', { access });
      setSignIn({ receipt: flow.receipt, expires: Date.now() + 600000 });
      setUrl(flow.url);
    } catch (e) { report(e); }
    finally { setBusy(false); }
  }
  async function disconnect(id: string) {
    setBusy(true);
    try { await rpc.call('disconnect', { id }); await refresh(); }
    catch (e) { report(e); }
    finally { setBusy(false); }
  }
  const button = 'rounded-md border px-3 py-1.5 text-sm disabled:opacity-50';
  return <section className="space-y-4 text-sm">
    <p>Save your Google OAuth client and register the redirect URI below. If the URI is missing, set the public BB origin.</p>
    {status?.redirect && <code className="block break-all select-all">{status.redirect}</code>}
    <button className={button} onClick={refresh}>Refresh settings</button>
    <ul className="space-y-2">{status?.accounts.map(a =>
      <li key={a.id} className="flex flex-wrap items-center gap-3">
        <strong>{a.email}</strong><span>{a.access === 'full' ? 'Entire Drive' : 'App files'}</span>
        <button className={button} disabled={busy} aria-label={'Disconnect ' + a.email} onClick={() => disconnect(a.id)}>Disconnect</button>
      </li>)}</ul>
    {status && !status.accounts.length && <p>No Google accounts connected.</p>}
    <label className="flex flex-wrap items-center gap-2">New account access
      <select className={button} disabled={busy} value={access} onChange={e => { setAccess(e.target.value as Access); setUrl(''); setSignIn(null); }}>
        <option value="limited">Files created or opened with this app</option>
        <option value="full">Entire Drive, including existing files</option>
      </select>
    </label>
    <div className="flex items-center gap-3"><button className={button} disabled={!status?.ready || busy} onClick={connect}>Connect account</button>
      {url && <a className="underline" href={url} target="_blank" rel="noopener noreferrer">Continue to Google ↗</a>}
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
export default definePluginApp(app => app.slots.settingsSection({ id: 'accounts', title: 'Google accounts', component: GoogleAccounts }));
