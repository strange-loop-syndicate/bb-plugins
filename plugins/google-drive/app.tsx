import { useState, useCallback, useEffect } from 'react';
import { definePluginApp, useRealtime, useRpc } from '@get-bb/plugin-sdk/app';
import type { rpcContract } from './server';
import type { Access } from './accounts';

type Status = { accounts: { id: string; email: string; access: Access }[]; redirect: string; ready: boolean };
function GoogleAccounts() {
  const rpc = useRpc<typeof rpcContract>();
  const [status, setStatus] = useState<Status>();
  const [access, setAccess] = useState<Access>('limited');
  const [url, setUrl] = useState('');
  const [receipt, setReceipt] = useState('');
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const report = (e: unknown) => setError(e instanceof Error ? e.message : 'Request failed.');
  const refresh = useCallback(async () => {
    try { setStatus(await rpc.call('status')); setError(''); }
    catch (e) { report(e); }
  }, [rpc]);
  useEffect(() => { void refresh(); }, [refresh]);
  const preview = useCallback(async () => {
    if (!receipt) return;
    try { setEmail(await rpc.call('preview', { receipt })); }
    catch (e) { report(e); }
  }, [receipt, rpc]);
  useRealtime('signin-completed', preview);
  useEffect(() => {
    window.addEventListener('focus', preview);
    return () => window.removeEventListener('focus', preview);
  }, [preview]);
  useRealtime('accounts-changed', refresh);
  async function connect() {
    setBusy(true); setUrl(''); setEmail(null); setReceipt(''); setError('');
    try { const flow = await rpc.call('connect', { access }); setReceipt(flow.receipt); setUrl(flow.url); }
    catch (e) { report(e); }
    finally { setBusy(false); }
  }
  async function confirm() {
    setBusy(true);
    try {
      await rpc.call('confirm', { receipt }); setUrl(''); setReceipt(''); setEmail(null); await refresh();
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
      <select className={button} value={access} onChange={e => { setAccess(e.target.value as Access); setUrl(''); setReceipt(''); setEmail(null); }}>
        <option value="limited">Files created or opened with this app</option>
        <option value="full">Entire Drive, including existing files</option>
      </select>
    </label>
    <div className="flex items-center gap-3"><button className={button} disabled={!status?.ready || busy} onClick={connect}>Connect account</button>
      {url && !email && <a className="underline" href={url} target="_blank" rel="noopener noreferrer">Continue to Google ↗</a>}
    </div>
    {url && !email && <button className={button} onClick={preview}>Check sign-in status</button>}
    {email && <button className={button} disabled={busy} onClick={confirm}>Confirm {email}</button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
export default definePluginApp(app => app.slots.settingsSection({ id: 'accounts', title: 'Google accounts', component: GoogleAccounts }));
