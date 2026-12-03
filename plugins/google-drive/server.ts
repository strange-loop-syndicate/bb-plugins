import { defineRpcContract, type BbPluginApi } from '@get-bb/plugin-sdk';
import { z } from 'zod';
import { Accounts } from './accounts.ts';
import { GoogleAuth, redirectUri } from './oauth.ts';
import { registerDrive } from './drive.ts';

const access = z.enum(['limited', 'full']);
const account = z.object({ id: z.string(), email: z.string(), access });
export const rpcContract = defineRpcContract({
  status: { input: z.null(), output: z.object({ accounts: z.array(account), redirect: z.string(), ready: z.boolean() }) },
  connect: { input: z.object({ access }), output: z.object({ url: z.string(), receipt: z.string() }) },
  preview: { input: z.object({ receipt: z.string() }), output: z.string().nullable() },
  confirm: { input: z.object({ receipt: z.string() }), output: z.null() },
  disconnect: { input: z.object({ id: z.string() }), output: z.null() },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    origin: { type: 'string', label: 'Public BB origin', description: 'Override when BB has no public URL set. Use the HTTPS URL you open in your browser.' },
    clientId: { type: 'string', label: 'Google OAuth web client ID' },
    clientSecret: { type: 'string', label: 'Google OAuth client secret', secret: true },
  });
  const accounts = new Accounts(bb.storage.experimental_directory());
  async function config() {
    const values = await settings.get();
    return { ...values, origin: values.origin || bb.server.experimental_appUrl || undefined };
  }
  const auth = new GoogleAuth(config, accounts);
  const channel = 'accounts-changed';
  bb.rpc.register(rpcContract, {
    status: async () => {
      const { origin, clientId, clientSecret } = await config();
      const redirect = origin ? redirectUri(origin) : '';
      return { accounts: accounts.list(), redirect, ready: Boolean(redirect && clientId && clientSecret) };
    },
    connect: ({ access }) => auth.begin(access),
    preview: async ({ receipt }) => auth.preview(receipt),
    confirm: async ({ receipt }) => {
      auth.confirm(receipt);
      bb.realtime.publish(channel, {});
      return null;
    },
    disconnect: async ({ id }) => {
      accounts.remove(id);
      bb.realtime.publish(channel, {});
      return null;
    },
  });
  bb.http.route('GET', '/oauth/callback', async c => {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    try {
      await auth.finish(c.req.query('state') ?? '', c.req.query('code'));
      bb.realtime.publish('signin-completed', {});
      return c.text('Return to the Google Drive settings tab in BB to confirm this account.');
    } catch (error) {
      // Only fixed authorization errors leave the callback. Network errors may carry request details.
      const message = error instanceof Error && /^(Google (sign-in was cancelled|authorization expired)|Sign-in expired)/.test(error.message)
        ? error.message : 'Account connection failed. Check OAuth settings, granted access, and try again.';
      return c.text(message, 400);
    }
  }, { auth: 'none' });
  bb.agents.registerTool({ name: 'gdrive_accounts', description: 'List connected Google accounts, IDs and access levels.',
    parameters: z.object({}), execute: () => JSON.stringify(accounts.list()) });
  const names = registerDrive(bb, selector => auth.authorize(selector));
  bb.agents.configure(() => ({ tools: ['gdrive_accounts', ...names], skills: [] }));
}
