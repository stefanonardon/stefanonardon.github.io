import { GOOGLE_CLIENT_ID } from '../config';

/* Accesso a Google Drive dal browser, senza server:
 * - login con reindirizzamento (OAuth "implicit"), così funziona anche nell'app installata
 * - permesso "drive.file": l'app vede solo i file che ha creato lei */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const LS_TOKEN = 'gd_token';
const LS_CONNECTED = 'gd_connected';
const SS_STATE = 'gd_state';
const SS_SILENT = 'gd_silent_at';

interface Token { token: string; exp: number; email?: string }

const ls = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export const isConfigured = () => !!GOOGLE_CLIENT_ID;
export const isConnected = () => ls.get(LS_CONNECTED) === '1';

function readToken(): Token | null {
  try { return JSON.parse(ls.get(LS_TOKEN) || 'null'); } catch { return null; }
}
export function validToken(): string | null {
  const t = readToken();
  return t && t.exp > Date.now() + 60_000 ? t.token : null;
}
export const connectedEmail = () => readToken()?.email ?? ls.get('gd_email') ?? undefined;

function redirectUri() {
  return location.origin + location.pathname;
}

/** Va alla pagina di Google; al ritorno `handleRedirect` salva il permesso. */
export function startLogin(silent: boolean) {
  const state = Math.random().toString(36).slice(2);
  try { sessionStorage.setItem(SS_STATE, state); if (silent) sessionStorage.setItem(SS_SILENT, String(Date.now())); } catch { /* ignore */ }
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state,
    prompt: silent ? 'none' : 'select_account',
  });
  const hint = ls.get('gd_email');
  if (hint) q.set('login_hint', hint);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q.toString());
}

/** Un accesso silenzioso è stato tentato da poco? (evita di rimbalzare all'infinito) */
export function silentTriedRecently(): boolean {
  try { return Date.now() - Number(sessionStorage.getItem(SS_SILENT) || 0) < 10 * 60_000; } catch { return true; }
}

/** Da chiamare all'avvio: legge il permesso restituito da Google nell'indirizzo. */
export function handleRedirect(): { ok: boolean; error?: string } | null {
  if (!location.hash.includes('access_token=') && !location.hash.includes('error=')) return null;
  const h = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
  let expected: string | null = null;
  try { expected = sessionStorage.getItem(SS_STATE); sessionStorage.removeItem(SS_STATE); } catch { /* ignore */ }
  if (!expected || h.get('state') !== expected) return { ok: false, error: 'state' };
  const err = h.get('error');
  if (err) return { ok: false, error: err };
  const token = h.get('access_token')!;
  const exp = Date.now() + Number(h.get('expires_in') || 3600) * 1000;
  ls.set(LS_TOKEN, JSON.stringify({ token, exp, email: ls.get('gd_email') ?? undefined }));
  ls.set(LS_CONNECTED, '1');
  return { ok: true };
}

export function disconnect() {
  const t = readToken();
  if (t) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.token), { method: 'POST' }).catch(() => {});
  ls.del(LS_TOKEN); ls.del(LS_CONNECTED); ls.del('gd_email');
}

export class AuthError extends Error {}

async function api(path: string, init: RequestInit = {}, base = API): Promise<Response> {
  const tok = validToken();
  if (!tok) throw new AuthError('login');
  const res = await fetch(base + path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${tok}` } });
  if (res.status === 401) { ls.del(LS_TOKEN); throw new AuthError('login'); }
  if (!res.ok) throw new Error(`Drive ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}
const json = async <T>(r: Promise<Response>) => (await r).json() as Promise<T>;

export async function fetchEmail(): Promise<string | undefined> {
  const r = await json<{ user?: { emailAddress?: string } }>(api('/about?fields=user(emailAddress)'));
  const email = r.user?.emailAddress;
  if (email) {
    ls.set('gd_email', email);
    const t = readToken(); if (t) ls.set(LS_TOKEN, JSON.stringify({ ...t, email }));
  }
  return email;
}

interface DFile { id: string; name?: string; version?: string; mimeType?: string; appProperties?: Record<string, string> }

async function findOne(q: string): Promise<DFile | undefined> {
  const r = await json<{ files: DFile[] }>(api(`/files?q=${encodeURIComponent(q + ' and trashed=false')}&fields=files(id,name,version,appProperties)&spaces=drive&pageSize=10`));
  return r.files[0];
}

async function createFolder(name: string, role: string, parent?: string): Promise<string> {
  const r = await json<DFile>(api('/files?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: { albero: role }, ...(parent ? { parents: [parent] } : {}) }),
  }));
  return r.id;
}

export interface Folders { root: string; media: string }

export async function ensureFolders(): Promise<Folders> {
  const root = (await findOne("appProperties has { key='albero' and value='root' }"))?.id ?? await createFolder('Albero di famiglia', 'root');
  const media = (await findOne(`appProperties has { key='albero' and value='media' } and '${root}' in parents`))?.id ?? await createFolder('foto e documenti', 'media', root);
  return { root, media };
}

export async function getDocInfo(folders: Folders): Promise<DFile | undefined> {
  return findOne(`appProperties has { key='albero' and value='doc' } and '${folders.root}' in parents`);
}

export async function downloadText(id: string): Promise<string> {
  return (await api(`/files/${id}?alt=media`)).text();
}
export async function downloadBlob(id: string): Promise<Blob> {
  return (await api(`/files/${id}?alt=media`)).blob();
}

function multipart(meta: object, body: Blob): { body: Blob; type: string } {
  const b = 'albero' + Math.random().toString(36).slice(2);
  return {
    type: `multipart/related; boundary=${b}`,
    body: new Blob([
      `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${body.type || 'application/octet-stream'}\r\n\r\n`,
      body, `\r\n--${b}--`,
    ]),
  };
}

export async function uploadDoc(folders: Folders, text: string, existingId?: string): Promise<DFile> {
  const blob = new Blob([text], { type: 'application/json' });
  if (existingId) {
    const mp = multipart({}, blob);
    return json<DFile>(api(`/files/${existingId}?uploadType=multipart&fields=id,version`, { method: 'PATCH', headers: { 'Content-Type': mp.type }, body: mp.body }, UPLOAD));
  }
  const mp = multipart({ name: 'albero.json', parents: [folders.root], appProperties: { albero: 'doc' }, mimeType: 'application/json' }, blob);
  return json<DFile>(api('/files?uploadType=multipart&fields=id,version', { method: 'POST', headers: { 'Content-Type': mp.type }, body: mp.body }, UPLOAD));
}

/** mediaId → id del file su Drive */
export async function listMedia(folders: Folders): Promise<Map<string, DFile>> {
  const out = new Map<string, DFile>();
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folders.media}' in parents and trashed=false`);
    const r = await json<{ files: DFile[]; nextPageToken?: string }>(api(`/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,appProperties)&pageSize=1000${pageToken ? '&pageToken=' + pageToken : ''}`));
    for (const f of r.files) if (f.appProperties?.mediaId) out.set(f.appProperties.mediaId, f);
    pageToken = r.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

export async function uploadMedia(folders: Folders, mediaId: string, name: string, blob: Blob): Promise<void> {
  const mp = multipart({ name: `${mediaId}_${name}`.slice(0, 200), parents: [folders.media], appProperties: { mediaId, name: name.slice(0, 80) }, mimeType: blob.type || 'application/octet-stream' }, blob);
  await api('/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': mp.type }, body: mp.body }, UPLOAD);
}
