import type { Person, TreeDoc, TreeLink, Union } from '../model/types';
import { cleanLinks, normalizeDoc, normalizePerson, normalizeUnion } from '../model/normalize';
import { getIndex, displayName } from '../model/relations';
import { formatDate } from '../model/dates';
import type { Lang } from '../i18n';

/* Backup in un file JSON: { app, version, exported, items: [...] }.
 * Ogni elemento è una persona ({kind:'person', ...}) o un'unione ({kind:'union', ...}).
 * Gli allegati (foto e documenti), se richiesti, sono in "attachments" come data URL base64. */

export const APP_ID = 'albero';
export const BACKUP_VERSION = 1;

export interface BackupAttachment { name: string; data: string }
export type BackupItem = ({ kind: 'person' } & Person) | ({ kind: 'union' } & Union);

export interface BackupFile {
  app: string;
  version: number;
  exported: string;
  name: string;
  homePerson?: string;
  treeId?: string;
  owner?: string;
  links?: Record<string, TreeLink>;
  items: BackupItem[];
  attachments?: Record<string, BackupAttachment>;
}

export function buildBackup(doc: TreeDoc, attachments?: Record<string, BackupAttachment>, now = new Date()): BackupFile {
  const items: BackupItem[] = [
    ...Object.values(doc.persons).map((p) => ({ kind: 'person' as const, ...p })),
    ...Object.values(doc.unions).map((u) => ({ kind: 'union' as const, ...u })),
  ];
  const b: BackupFile = {
    app: APP_ID, version: BACKUP_VERSION, exported: now.toISOString(), name: doc.name, homePerson: doc.homePerson,
    treeId: doc.treeId, owner: doc.owner, links: doc.links, items,
  };
  if (attachments && Object.keys(attachments).length) b.attachments = attachments;
  return b;
}

/** Foto e documenti usati dalle persone dell'albero. */
export function referencedMedia(doc: TreeDoc): string[] {
  const s = new Set<string>();
  for (const p of Object.values(doc.persons)) { p.photos?.forEach((m) => s.add(m)); p.attachments?.forEach((m) => s.add(m)); }
  return [...s];
}

export interface ParsedBackup {
  persons: Record<string, Person>;
  unions: Record<string, Union>;
  name: string;
  homePerson?: string;
  treeId?: string;
  owner?: string;
  links?: Record<string, TreeLink>;
  attachments: Record<string, BackupAttachment>;
}

export type ParseError = 'notJson' | 'notBackup' | 'badItems';
export type ParseResult = { ok: true; data: ParsedBackup } | { ok: false; error: ParseError };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function readAttachments(v: unknown): Record<string, BackupAttachment> {
  const out: Record<string, BackupAttachment> = {};
  if (!isObj(v)) return out;
  for (const [id, a] of Object.entries(v)) {
    // accetta sia { name, data } sia la sola data URL
    const data = typeof a === 'string' ? a : isObj(a) && typeof a.data === 'string' ? a.data : '';
    if (!data.startsWith('data:')) continue;
    out[id] = { name: isObj(a) && typeof a.name === 'string' && a.name ? a.name : id, data };
  }
  return out;
}

/**
 * Legge e controlla un backup. Accetta anche il vecchio file dell'albero salvato su Google Drive
 * (un oggetto con "persons" e "unions"). Se qualcosa non va restituisce un errore e non tocca nulla.
 */
export function parseBackup(text: string): ParseResult {
  let d: unknown;
  try { d = JSON.parse(text.replace(/^﻿/, '')); } catch { return { ok: false, error: 'notJson' }; }

  // vecchio formato: l'albero così com'è salvato sul dispositivo
  if (isObj(d) && isObj(d.persons) && !Array.isArray(d.items)) {
    const doc = normalizeDoc(d);
    if (!doc || !Object.keys(doc.persons).length) return { ok: false, error: 'badItems' };
    return { ok: true, data: { persons: doc.persons, unions: doc.unions, name: doc.name, homePerson: doc.homePerson, treeId: doc.treeId, owner: doc.owner, links: doc.links, attachments: readAttachments(d.attachments) } };
  }

  const arr = Array.isArray(d) ? d : isObj(d) ? d.items : undefined;
  if (!Array.isArray(arr)) return { ok: false, error: 'notBackup' };
  if (isObj(d) && typeof d.app === 'string' && d.app !== APP_ID) return { ok: false, error: 'notBackup' };
  const persons: Record<string, Person> = {};
  const unions: Record<string, Union> = {};
  for (const it of arr) {
    if (!isObj(it)) return { ok: false, error: 'badItems' };
    const kind = it.kind ?? (Array.isArray(it.partners) || Array.isArray(it.children) ? 'union' : 'person');
    if (kind === 'person') {
      if (typeof it.given !== 'string' && typeof it.surname !== 'string') return { ok: false, error: 'badItems' };
      const { kind: _k, ...rest } = it;
      const p = normalizePerson(rest);
      if (!p) return { ok: false, error: 'badItems' };
      persons[p.id] = p;
    } else if (kind === 'union') {
      const { kind: _k, ...rest } = it;
      const u = normalizeUnion(rest);
      if (!u) return { ok: false, error: 'badItems' };
      unions[u.id] = u;
    } else return { ok: false, error: 'badItems' };
  }
  if (!Object.keys(persons).length) return { ok: false, error: 'badItems' };
  // identità dell'albero e collegamenti: si leggono con la stessa normalizzazione del caricamento
  const meta = isObj(d) ? normalizeDoc({ persons: {}, treeId: d.treeId, owner: d.owner, links: d.links }) : null;
  return {
    ok: true,
    data: {
      persons, unions,
      name: isObj(d) && typeof d.name === 'string' ? d.name : '',
      homePerson: isObj(d) && typeof d.homePerson === 'string' ? d.homePerson : undefined,
      treeId: meta?.treeId, owner: meta?.owner, links: meta?.links,
      attachments: isObj(d) ? readAttachments(d.attachments) : {},
    },
  };
}

export type ImportMode = 'merge' | 'replace';

/** Unione: per lo stesso id vince l'elemento importato. Sostituzione: resta solo il backup. */
export function applyImport(current: TreeDoc, b: ParsedBackup, mode: ImportMode): TreeDoc {
  const now = Date.now();
  if (mode === 'replace') {
    return cleanLinks({
      version: 1, name: b.name, persons: { ...b.persons }, unions: { ...b.unions }, homePerson: b.homePerson, updated: now,
      treeId: b.treeId ?? current.treeId, owner: b.owner ?? current.owner, links: b.links,
    });
  }
  return cleanLinks({
    version: 1,
    treeId: current.treeId ?? b.treeId,
    owner: current.owner ?? b.owner,
    links: current.links || b.links ? { ...b.links, ...current.links } : undefined,
    name: current.name || b.name,
    persons: { ...current.persons, ...b.persons },
    unions: { ...current.unions, ...b.unions },
    homePerson: current.homePerson && (current.persons[current.homePerson] || b.persons[current.homePerson]) ? current.homePerson : b.homePerson,
    updated: now,
  });
}

/* ---------- tabella CSV (si apre con Excel o Fogli Google) ---------- */

export function csvText(doc: TreeDoc, lang: Lang, head: string[]): string {
  const q = (v: unknown) => { const s = String(v ?? ''); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const idx = getIndex(doc);
  const name = (id?: string) => (id && doc.persons[id] ? displayName(doc.persons[id], '?') : '');
  const sex = { M: 'M', F: 'F', U: '' };
  const rows = Object.values(doc.persons)
    .sort((a, b) => (a.surname + ' ' + a.given).localeCompare(b.surname + ' ' + b.given, lang))
    .map((p) => {
      const pu = idx.parentUnions.get(p.id)?.[0]?.union;
      const parents = (pu?.partners ?? []).map((x) => doc.persons[x]).filter(Boolean);
      const father = parents.find((x) => x.sex === 'M') ?? (parents.length === 2 ? parents[0] : undefined);
      const mother = parents.find((x) => x !== father);
      const unions = idx.unionsOf.get(p.id) ?? [];
      const spouses = unions.map((u) => name(u.partners.find((x) => x !== p.id))).filter(Boolean);
      const kids = unions.flatMap((u) => u.children.map((c) => name(c.id))).filter(Boolean);
      return [
        p.id, p.given, p.surname, p.birthSurname, sex[p.sex],
        formatDate(p.birth?.date, lang), p.birth?.place,
        formatDate(p.death?.date, lang), p.death?.place,
        p.burial?.cemetery, father ? name(father.id) : '', mother ? name(mother.id) : '',
        spouses.join(' | '), kids.join(' | '), p.occupation, (p.notes ?? '').replace(/\r?\n/g, ' / '),
      ].map(q).join(';');
    });
  return '﻿' + [head.map(q).join(';'), ...rows].join('\r\n');
}

export function dateStamp(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
