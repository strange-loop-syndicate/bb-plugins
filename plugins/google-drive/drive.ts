import { z } from 'zod';
import type { BbPluginApi } from '@get-bb/plugin-sdk';

const selector = z.string().trim().min(1).optional().describe('Connected Google email or account ID. Required with multiple accounts.');
const id = z.string().regex(/^[A-Za-z0-9_-]+$/).describe('Google file ID');
const title = z.string().trim().min(1);
const kinds = ['document', 'spreadsheet', 'presentation'] as const;
const services = {
  document: 'https://docs.googleapis.com/v1/documents',
  spreadsheet: 'https://sheets.googleapis.com/v4/spreadsheets',
  presentation: 'https://slides.googleapis.com/v1/presentations',
};
const drive = 'https://www.googleapis.com/drive/v3/files';
const fields = 'id,name,mimeType,parents,webViewLink,modifiedTime,trashed';
const mime = (kind: string) => 'application/vnd.google-apps.' + kind;
type Request = { url: string; method?: string; body?: unknown; query?: Record<string, string | undefined> };
type Authorize = (selector?: string) => Promise<string>;

async function send(spec: Request, token: string, signal: AbortSignal) {
  const url = new URL(spec.url);
  for (const [key, value] of Object.entries(spec.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    method: spec.method ?? 'GET', redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error('Google API ' + response.status + ': ' + (result?.error?.message ?? response.statusText));
  if (result === null) throw new Error('Google returned an unreadable response. Check the file before retrying a write.');
  return JSON.stringify(result);
}

export function registerDrive(bb: BbPluginApi, authorize: Authorize) {
  const names: string[] = [];
  function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    build: (args: z.output<z.ZodObject<S & { account: typeof selector }>>) => Request) {
    const parameters = z.object({ ...shape, account: selector });
    names.push('gdrive_' + name);
    bb.agents.registerTool({ name: 'gdrive_' + name, description, parameters, async execute(args, ctx) {
      const spec = build(args);
      const token = await authorize((args as { account?: string }).account);
      return send(spec, token, ctx.signal);
    } });
  }
  tool('list', 'List or search Drive files, including shared drive items. Use nextPageToken to continue.', {
    query: z.string().optional().describe('Google Drive search expression, for example name contains \'Budget\''),
    pageToken: z.string().optional(), pageSize: z.number().int().min(1).max(100).default(50),
  }, a => ({ url: drive, query: { q: a.query ?? 'trashed = false', pageSize: String(a.pageSize),
    pageToken: a.pageToken, fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
    supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' } }));
  tool('metadata', 'Read Drive file metadata, including its parents and link.', { id },
    a => ({ url: drive + '/' + a.id, query: { fields, supportsAllDrives: 'true' } }));
  tool('create', 'Create a native Google Doc, Sheet, Slides presentation, or folder, optionally inside a folder.', {
    kind: z.enum([...kinds, 'folder']), title, parentId: id.optional(),
  }, a => ({ url: drive, method: 'POST', query: { fields, supportsAllDrives: 'true' },
    body: { name: a.title, mimeType: mime(a.kind), parents: a.parentId ? [a.parentId] : undefined } }));
  tool('rename', 'Rename a Drive file or folder.', { id, title },
    a => ({ url: drive + '/' + a.id, method: 'PATCH', query: { fields, supportsAllDrives: 'true' }, body: { name: a.title } }));
  tool('copy', 'Make a copy of a Drive file, optionally in another folder.', { id, title, parentId: id.optional() },
    a => ({ url: drive + '/' + a.id + '/copy', method: 'POST', query: { fields, supportsAllDrives: 'true' },
      body: { name: a.title, parents: a.parentId ? [a.parentId] : undefined } }));
  tool('read', 'Read native document content, spreadsheet structure, or presentation content. Use Sheets range tools for cells.', {
    kind: z.enum(kinds), id, fields: z.string().optional().describe('Optional Google fields mask for a smaller response'),
  }, a => ({ url: services[a.kind] + '/' + a.id, query: { fields: a.fields,
    includeTabsContent: a.kind === 'document' ? 'true' : undefined } }));
  tool('batch_update', 'Apply Google Docs, Sheets, or Slides batchUpdate requests to one file.', {
    kind: z.enum(kinds), id,
    requestsJson: z.string().describe('JSON array of native Google batchUpdate request objects, in order'),
    revisionId: z.string().optional().describe('Required revision ID precondition for Docs or Slides only'),
  }, a => {
    const requests = JSON.parse(a.requestsJson);
    if (!Array.isArray(requests) || !requests.length || requests.some(r => !r || Array.isArray(r) || typeof r !== 'object'))
      throw new Error('Provide a nonempty JSON array of Google request objects.');
    if (a.kind === 'spreadsheet' && a.revisionId) throw new Error('Sheets batch updates do not support revisionId.');
    return { url: services[a.kind] + '/' + a.id + ':batchUpdate', method: 'POST',
      body: { requests, writeControl: a.revisionId ? { requiredRevisionId: a.revisionId } : undefined } };
  });
  const range = z.string().min(1).refine(v => v !== '.' && v !== '..').describe('Sheet name or A1 range');
  tool('read_cells', 'Read spreadsheet cell values in an A1 range.', { id, range,
    render: z.enum(['FORMATTED_VALUE', 'UNFORMATTED_VALUE', 'FORMULA']).default('FORMATTED_VALUE') },
    a => ({ url: services.spreadsheet + '/' + a.id + '/values/' + encodeURIComponent(a.range),
      query: { valueRenderOption: a.render } }));
  tool('write_cells', 'Set spreadsheet cells in an A1 range. RAW preserves literal strings. USER_ENTERED parses formulas.', {
    id, range, values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))).min(1),
    input: z.enum(['RAW', 'USER_ENTERED']).default('RAW'),
  }, a => ({ url: services.spreadsheet + '/' + a.id + '/values/' + encodeURIComponent(a.range), method: 'PUT',
    query: { valueInputOption: a.input }, body: { majorDimension: 'ROWS', values: a.values } }));
  return names;
}
