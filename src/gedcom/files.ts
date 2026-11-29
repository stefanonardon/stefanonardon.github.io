import { strToU8, unzipSync, zipSync } from 'fflate';
import type { TreeDoc } from '../model/types';
import { getMedia, clearMedia } from '../model/db';
import { storeFile } from '../model/media';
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

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function decodeText(bytes: Uint8Array): string {
  // GEDCOM 7 è UTF-8; i vecchi file possono essere ANSI/Latin-1
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const MIME_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', heic: 'image/heic' };

/** Importa un file .ged o .gdz/.zip e restituisce il nuovo albero (i media sono già salvati). */
export async function importFile(file: File): Promise<TreeDoc> {
  const bytes = new Uint8Array(await file.arrayBuffer());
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
  if (!/^﻿?\s*0\s+HEAD/.test(text)) throw new Error('non è un file GEDCOM');
  const { doc, media } = importGedcom(text);
  await clearMedia();
  const byLower = new Map(Object.keys(entries).map((k) => [decodeURIComponent(k).toLowerCase().replace(/\\/g, '/'), k]));
  const keep = new Set<string>();
  for (const m of media) {
    const p = decodeURIComponent(m.path).replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
    const key = byLower.get(p) ?? [...byLower.entries()].find(([k]) => k.endsWith('/' + p.split('/').pop()) || k === p.split('/').pop())?.[1];
    if (!key) continue;
    const ext = key.split('.').pop()!.toLowerCase();
    const mime = m.mime && m.mime.includes('/') ? m.mime : MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const blob = new Blob([entries[key]], { type: mime });
    await storeFile(blob, m.title || key.split('/').pop()!, mime.startsWith('image/'), m.id);
    keep.add(m.id);
  }
  // rimuove i riferimenti a file non presenti
  for (const p of Object.values(doc.persons)) {
    if (p.photos) { p.photos = p.photos.filter((x) => keep.has(x)); if (!p.photos.length) delete p.photos; }
    if (p.attachments) { p.attachments = p.attachments.filter((x) => keep.has(x)); if (!p.attachments.length) delete p.attachments; }
    if (p.primaryPhoto && !keep.has(p.primaryPhoto)) p.primaryPhoto = p.photos?.[0];
  }
  return doc;
}

