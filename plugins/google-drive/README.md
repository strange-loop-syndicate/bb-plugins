# Google Drive for BB

**Connect accounts** in the Google Drive plugin settings. Choose app files or entire Drive access for each account. BB agents use the connected identities to manage Docs, Sheets, Slides and folders.

**Choose an identity** by email or Google account ID. With exactly one account, tools use that account automatically.

## Setup

Install the plugin first: the [repository README](../../README.md#install) has the five commands. Needs BB 0.47 or newer.

1. Enable the Google Drive, Docs, Sheets and Slides APIs in one Google Cloud project.
2. Configure its OAuth consent screen. Add the intended Google users if the app is in testing.
3. Create a **Web application** OAuth client. Save its client ID and secret in BB's Google Drive settings.
4. Register the exact redirect URI shown in the plugin as an authorized redirect URI for the Google client. If BB has no public URL configured, enter your BB origin and refresh the settings. The browser must reach that address.
5. Choose the access level, select **Connect account**, then **Continue to Google**. Keep the BB settings tab open during Google sign-in. The verified email and access level appear there automatically. Repeat for each account.

**Try it in a new BB session.** Ask “List my connected Drive accounts,” then “Create a spreadsheet named Weekly budget using my work account.” Use the account email when several are connected.

## Access and removal

- **App files** covers files created by or previously opened with this OAuth application. The plugin has no Google Picker. For browsing existing files across a Drive, choose **Entire Drive**.
- **Entire Drive** requests permission to manage files accessible to that Google user. Google may require verification for public apps using this restricted scope. [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- **BB tools** expose the connected accounts to agent sessions where this plugin's tools are available. Account selection routes operations. It does not isolate users on a shared BB server.
- **Disconnect** removes the saved credential from BB. To withdraw Google's grant as well, remove the app in the Google account's third-party connections.
- **Reconnect** after revocation, OAuth client replacement, or expiration. External Google OAuth apps in testing can receive refresh tokens that expire after seven days. [Google OAuth token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

---

🤖 **For agents — installation, tools and verification**

## Local installation

Use Node 24 and BB with plugin SDK 0.6.216. In this directory, run `npm ci --include=dev`, `npm run build`, then `bb plugin install .`. Keep the source directory in place for a local-path installation.

## Native tools

| Tool | Operation |
|---|---|
| gdrive_accounts | List account IDs, verified email addresses and access levels. |
| gdrive_list | Search with Drive query syntax. Follow nextPageToken to continue. Lists untrashed items by default. |
| gdrive_metadata | Read file type, name, parents and webViewLink. |
| gdrive_create | Create a native document, spreadsheet, presentation or folder, optionally under a parent. |
| gdrive_copy / gdrive_rename | Copy a file or rename a file or folder. |
| gdrive_read | Read a document including tabs, spreadsheet structure, or presentation. Use a fields mask for large files. |
| gdrive_batch_update | Submit an ordered JSON array of native requests. Docs and Slides support a revision precondition. |
| gdrive_read_cells / gdrive_write_cells | Read or set an A1 range. Writes default to RAW. Select USER_ENTERED to interpret formulas. |

Example request arrays for `gdrive_batch_update`:

- Docs · `[{"insertText":{"location":{"index":1},"text":"Meeting notes"}}]`
- Sheets · `[{"addSheet":{"properties":{"title":"Archive"}}}]`
- Slides · `[{"createSlide":{"objectId":"agenda_slide","slideLayoutReference":{"predefinedLayout":"BLANK"}}}]`

Google documents the native requests for [Docs](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate), [Sheets](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate), and [Slides](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/batchUpdate).

## Storage and verification

BB stores the OAuth client secret in a secret setting. The backend keeps refresh tokens in an atomically replaced, owner-only file in the plugin's private directory. Access tokens stay in memory. Google account IDs identify persisted connections across email changes. Short-lived, one-use state, PKCE and an automatic receipt check in the initiating settings tab bind the sign-in flow.

Run `npm test` and `npm run typecheck`. The tests use BB's plugin SDK test host and simulated Google endpoints. For a live smoke test, connect two accounts you control, create a file of each type, update it, and read it back with the same account.
