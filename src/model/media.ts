import { useEffect, useState } from 'react';
import { getMedia, putMedia } from './db';
import { newId, type MediaRecord } from './types';
import { getDoc, patchPerson } from './store';

const urlCache = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();

export async function makeThumb(blob: Blob, size = 256): Promise<Blob | undefined> {
  try {
    const bmp = await createImageBitmap(blob);
    // ritaglio quadrato centrato, comodo per i riquadri dell'albero
    const side = Math.min(bmp.width, bmp.height);
    const out = Math.max(1, Math.min(size, side));
    const canvas = document.createElement('canvas');
    canvas.width = out; canvas.height = out;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
    bmp.close?.();
    return await new Promise<Blob | undefined>((res) => canvas.toBlob((b) => res(b ?? undefined), 'image/jpeg', 0.85));
  } catch {
    return undefined;
  }
}

export async function storeFile(file: Blob, name: string, withThumb: boolean, id = newId('M')): Promise<MediaRecord> {
  const rec: MediaRecord = {
    id, name, mime: file.type || 'application/octet-stream', blob: file, created: Date.now(),
    thumb: withThumb ? await makeThumb(file) : undefined,
  };
  await putMedia(rec);
  return rec;
}

export function mediaUrl(id: string, thumb: boolean): Promise<string | undefined> {
  const key = `${id}:${thumb ? 't' : 'f'}`;
  const c = urlCache.get(key);
  if (c) return Promise.resolve(c);
  let p = pending.get(key);
  if (!p) {
    p = getMedia(id).then((m) => {
      if (!m) return undefined;
      const b = thumb ? m.thumb ?? m.blob : m.blob;
      const u = URL.createObjectURL(b);
      urlCache.set(key, u);
      return u;
    }).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

export function useMediaUrl(id: string | undefined, thumb = true): string | undefined {
  const key = id ? `${id}:${thumb ? 't' : 'f'}` : '';
  const [url, setUrl] = useState<string | undefined>(() => (key ? urlCache.get(key) : undefined));
  useEffect(() => {
    if (!id) { setUrl(undefined); return; }
    let alive = true;
    const c = urlCache.get(key);
    if (c) { setUrl(c); return; }
    mediaUrl(id, thumb).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [id, thumb, key]);
  return url;
}

export function primaryPhotoOf(p: { primaryPhoto?: string; photos?: string[] }): string | undefined {
  if (p.primaryPhoto && p.photos?.includes(p.primaryPhoto)) return p.primaryPhoto;
  return p.photos?.[0];
}

/** Salva le foto e le aggiunge alla persona (la prima diventa principale se manca). */
export async function addPhotos(personId: string, files: File[]): Promise<void> {
  const ids: string[] = [];
  for (const f of files) ids.push((await storeFile(f, f.name || 'foto.jpg', true)).id);
  const p = getDoc().persons[personId];
  if (!p) return;
  const photos = [...(p.photos ?? []), ...ids];
  patchPerson(personId, { photos, primaryPhoto: p.primaryPhoto && photos.includes(p.primaryPhoto) ? p.primaryPhoto : photos[0] });
}
