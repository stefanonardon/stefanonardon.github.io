import { strToU8, unzipSync, zipSync } from 'fflate';
import type { TreeDoc } from '../model/types';
import { getMedia } from '../model/db';
import { storeFile } from '../model/media';
import { parseBackup } from '../backup/backup';
import { dataURLtoBlob } from '../backup/io';
import { exportGedcom, importGedcom, type ExportMedia } from './gedcom';
import { isLiving } from '../model/relations';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
  'application/pdf': 'pdf',
};

function safeName(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60);
}

function mediaIdsOf(doc: TreeDoc, hideLiving: boolean): string[] {
  const ids: string[] = [];
  for (const p of Object.values(doc.persons)) {
    if (hideLiving && isLiving(p)) continue;
    ids.push(...(p.photos ?? []), ...(p.attachments ?? []));
  }
  return [...new Set(ids)];
}

function stamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fileBaseName(doc: TreeDoc) {
  return `${safeName(doc.name || 'albero')}-${stamp()}`;
}

export async function buildGedzip(doc: TreeDoc, hideLiving: boolean): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  const meta = new Map<string, ExportMedia>();
  for (const id of mediaIdsOf(doc, hideLiving)) {
    const m = await getMedia(id);
    if (!m) continue;
    const ext = EXT[m.mime] ?? (m.name.split('.').pop() || 'bin');
    const base = safeName(m.name.replace(/\.[^.]+$/, '')) || 'file';
    const path = `media/${id}_${base}.${ext}`;
    files[path] = new Uint8Array(await m.blob.arrayBuffer());
    meta.set(id, { id, path, mime: m.mime, title: m.name });
  }
  const ged = exportGedcom(doc, { hideLiving, mediaPath: (id) => meta.get(id) });
  files['gedcom.ged'] = strToU8(ged);
  // le foto sono già compresse: le salviamo senza ricomprimerle
  const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: k.endsWith('.ged') ? 6 : 0 }]])) as any);
  return new Blob([zipped], { type: 'application/zip' });
}

export async function buildGedcom(doc: TreeDoc, hideLiving: boolean): Promise<Blob> {
  const meta = new Map<string, ExportMedia>();
  for (const id of mediaIdsOf(doc, hideLiving)) {
    const m = await getMedia(id);
    if (!m) continue;
    const ext = EXT[m.mime] ?? (m.name.split('.').pop() || 'bin');
    meta.set(id, { id, path: `media/${id}_${safeName(m.name.replace(/\.[^.]+$/, ''))}.${ext}`, mime: m.mime, title: m.name });
  }
  return new Blob([exportGedcom(doc, { hideLiving, mediaPath: (id) => meta.get(id) })], { type: 'text/plain;charset=utf-8' });
}

function decodeText(bytes: Uint8Array): string {
  // GEDCOM 7 è UTF-8; i vecchi file possono essere ANSI/Latin-1
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', heic: 'image/heic' };

export interface FileMedia { blob: Blob; name: string }
export interface TreeFile { doc: TreeDoc; media: Map<string, FileMedia>; kind: 'gedcom' | 'gedzip' | 'backup' }

/**
 * Legge un file .ged, .gdz/.zip oppure un backup .json dell'app, senza salvare nulla sul dispositivo.
 * Le foto restano in memoria (`media`): chi lo usa decide quali salvare.
 * `foreignIds`: per il file di un parente, chi non ha un identificativo stabile ne riceve uno legato al file.
 */
export async function readTreeFile(file: Blob, opts: { foreignIds?: boolean } = {}): Promise<TreeFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const media = new Map<string, FileMedia>();
  const firstChar = String.fromCharCode(...bytes.slice(0, 64)).replace(/^\uFEFF|^\xEF\xBB\xBF/, '').trimStart()[0];
  if (firstChar === '{' || firstChar === '[') {
    const r = parseBackup(decodeText(bytes));
    if (!r.ok) throw new Error(r.error === 'notJson' ? 'il file non è leggibile' : 'non è un backup dell\'albero di famiglia');
    const b = r.data;
    const doc: TreeDoc = { version: 1, name: b.name, persons: b.persons, unions: b.unions, homePerson: b.homePerson, updated: Date.now() };
    if (b.treeId) doc.treeId = b.treeId;
    if (b.owner) doc.owner = b.owner;
    for (const [id, a] of Object.entries(b.attachments)) {
      const blob = dataURLtoBlob(a.data);
      if (blob) media.set(id, { blob, name: a.name });
    }
    dropMissingMedia(doc, media);
    return { doc, media, kind: 'backup' };
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let text: string;
  let entries: Record<string, Uint8Array> = {};
  if (isZip) {
    entries = unzipSync(bytes);
    const gedName = Object.keys(entries).find((k) => k === 'gedcom.ged') ?? Object.keys(entries).find((k) => k.toLowerCase().endsWith('.ged'));
    if (!gedName) throw new Error('GEDZIP senza file .ged');
    text = decodeText(entries[gedName]);
  } else {
    text = decodeText(bytes);
  }
  if (!/^\uFEFF?\s*0\s+HEAD/.test(text)) throw new Error('non è un file GEDCOM');
  const { doc, media: list } = importGedcom(text, { foreignIds: opts.foreignIds });
  const byLower = new Map(Object.keys(entries).map((k) => [decodeURIComponent(k).toLowerCase().replace(/\\/g, '/'), k]));
  for (const m of list) {
    const p = decodeURIComponent(m.path).replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
    const key = byLower.get(p) ?? [...byLower.entries()].find(([k]) => k.endsWith('/' + p.split('/').pop()) || k === p.split('/').pop())?.[1];
    if (!key) continue;
    const ext = key.split('.').pop()!.toLowerCase();
    const mime = m.mime && m.mime.includes('/') ? m.mime : MIME_BY_EXT[ext] ?? 'application/octet-stream';
    media.set(m.id, { blob: new Blob([entries[key]], { type: mime }), name: m.title || key.split('/').pop()! });
  }
  dropMissingMedia(doc, media);
  return { doc, media, kind: isZip ? 'gedzip' : 'gedcom' };
}

/** Toglie i riferimenti a foto e documenti che il file non contiene. */
function dropMissingMedia(doc: TreeDoc, media: Map<string, FileMedia>) {
  for (const p of Object.values(doc.persons)) {
    if (p.photos) { p.photos = p.photos.filter((x) => media.has(x)); if (!p.photos.length) delete p.photos; }
    if (p.attachments) { p.attachments = p.attachments.filter((x) => media.has(x)); if (!p.attachments.length) delete p.attachments; }
    if (p.primaryPhoto && !p.photos?.includes(p.primaryPhoto)) { p.primaryPhoto = p.photos?.[0]; if (!p.primaryPhoto) delete p.primaryPhoto; }
  }
}

/** Importa un file .ged o .gdz/.zip e restituisce il nuovo albero (le foto sono già salvate). */
export async function importFile(file: File): Promise<TreeDoc> {
  const r = await readTreeFile(file);
  if (r.kind === 'backup') throw new Error('è un backup: importalo dalla sezione «Importa»');
  // i file già presenti non si cancellano: servono se l'utente torna allo stato prima dell'import
  for (const [id, m] of r.media) await storeFile(m.blob, m.name, m.blob.type.startsWith('image/'), id);
  return r.doc;
}

