import type { ChildRel, EventInfo, GenDate, Person, TreeDoc, Union, UnionType } from '../model/types';
import { emptyDoc, newId, type Prov } from '../model/types';
import { normalizeProv } from '../model/normalize';
import { fromGedcomDate, toGedcomDate } from '../model/dates';
import { isLiving } from '../model/relations';

/* ======================= EXPORT ======================= */

export interface ExportMedia { id: string; path: string; mime: string; title: string }

export interface ExportOptions {
  hideLiving: boolean;
  /** nome del file per ciascun media (id → percorso) */
  mediaPath: (id: string) => ExportMedia | undefined;
  now?: Date;
}

const EXT_BASE = 'https://albero-di-famiglia.app/ged/';
const EXT_TAGS = ['_UTYPE', '_CEMETERY', '_PARISH', '_RITE', '_LIVING', '_TREEID', '_OWNER', '_PROV'];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

class Writer {
  lines: string[] = [];
  line(level: number, tag: string, value?: string, xref?: string) {
    const head = `${level}${xref ? ` ${xref}` : ''} ${tag}`;
    if (value === undefined || value === '') { this.lines.push(head); return; }
    const parts = value.replace(/\r\n?/g, '\n').split('\n');
    // GEDCOM 7: un "@" iniziale va raddoppiato
    const esc = (s: string) => (s.startsWith('@') ? '@' + s : s);
    this.lines.push(`${head} ${esc(parts[0])}`);
    for (const p of parts.slice(1)) this.lines.push(p ? `${level + 1} CONT ${esc(p)}` : `${level + 1} CONT`);
  }
  event(level: number, tag: string, ev: EventInfo | undefined, extra?: (lvl: number) => void, payloadY = false) {
    const date = toGedcomDate(ev?.date);
    const place = ev?.place?.trim();
    if (!date && !place && !extra) { if (payloadY) this.line(level, tag, 'Y'); return; }
    this.line(level, tag);
    if (date) this.line(level + 1, 'DATE', date);
    if (place) this.line(level + 1, 'PLAC', place);
    extra?.(level + 1);
  }
}

export function exportGedcom(doc: TreeDoc, opts: ExportOptions): string {
  const w = new Writer();
  const now = opts.now ?? new Date();
  const pid = new Map<string, string>();
  const fid = new Map<string, string>();
  const mid = new Map<string, string>();
  Object.keys(doc.persons).forEach((id, i) => pid.set(id, `@I${i + 1}@`));
  Object.keys(doc.unions).forEach((id, i) => fid.set(id, `@F${i + 1}@`));
  const hidden = (p: Person) => opts.hideLiving && isLiving(p, now);

  w.line(0, 'HEAD');
  w.line(1, 'GEDC'); w.line(2, 'VERS', '7.0');
  w.line(1, 'SCHMA');
  for (const tag of EXT_TAGS) w.line(2, 'TAG', `${tag} ${EXT_BASE}${tag.slice(1)}`);
  w.line(1, 'SOUR', 'ALBERO_DI_FAMIGLIA'); w.line(2, 'NAME', 'Albero di famiglia');
  w.line(1, 'DATE', `${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`);
  if (doc.name) w.line(1, 'NOTE', doc.name);
  // identità dell'albero: serve a chi lo collega al proprio per riconoscerlo alle importazioni successive
  if (doc.treeId) w.line(1, '_TREEID', doc.treeId);
  if (doc.owner) w.line(1, '_OWNER', doc.owner);
  /** provenienza in JSON su una riga; "by" vuoto = chi cura questo albero */
  const provJson = (prov?: Prov) => {
    if (!prov || !Object.keys(prov).length) return undefined;
    const out: Prov = {};
    for (const [k, e] of Object.entries(prov)) out[k] = { by: e.by || doc.owner || '', at: e.at };
    return JSON.stringify(out);
  };

  const usedMedia: ExportMedia[] = [];
  const mediaRef = (id: string) => {
    let x = mid.get(id);
    if (x) return x;
    const m = opts.mediaPath(id);
    if (!m) return undefined;
    x = `@M${mid.size + 1}@`;
    mid.set(id, x);
    usedMedia.push(m);
    return x;
  };

  const ordered = Object.values(doc.persons);
  if (doc.homePerson) ordered.sort((a, b) => (a.id === doc.homePerson ? -1 : b.id === doc.homePerson ? 1 : 0));

  for (const p of ordered) {
    const hide = hidden(p);
    w.line(0, 'INDI', undefined, pid.get(p.id));
    w.line(1, 'UID', p.id);
    const name = `${p.given ?? ''} /${p.surname ?? ''}/`.trim();
    w.line(1, 'NAME', name);
    if (p.given) w.line(2, 'GIVN', p.given);
    if (p.surname) w.line(2, 'SURN', p.surname);
    if (!hide && p.nickname) w.line(2, 'NICK', p.nickname);
    if (!hide && p.birthSurname && p.birthSurname !== p.surname) {
      w.line(1, 'NAME', `${p.given ?? ''} /${p.birthSurname}/`.trim()); w.line(2, 'TYPE', 'BIRTH');
      w.line(2, 'SURN', p.birthSurname);
    }
    if (!hide && p.marriedSurname && p.marriedSurname !== p.surname) {
      w.line(1, 'NAME', `${p.given ?? ''} /${p.marriedSurname}/`.trim()); w.line(2, 'TYPE', 'MARRIED');
      w.line(2, 'SURN', p.marriedSurname);
    }
    w.line(1, 'SEX', p.sex);
    if (!hide) {
      w.event(1, 'BIRT', p.birth);
      w.event(1, 'BAPM', p.baptism, p.baptism?.parish ? (l) => w.line(l, '_PARISH', p.baptism!.parish) : undefined);
      const dead = p.living === false || !!(p.death && (p.death.date || p.death.place));
      w.event(1, 'DEAT', p.death, p.death?.cause ? (l) => w.line(l, 'CAUS', p.death!.cause) : undefined, dead);
      w.event(1, 'BURI', p.burial, p.burial?.cemetery || p.burial?.gps ? (l) => {
        // MAP deve stare subito sotto PLAC (che l'evento scrive per ultimo), poi il cimitero
        if (p.burial!.gps) {
          if (!p.burial!.place?.trim()) w.line(l, 'PLAC', p.burial!.cemetery || '?');
          w.line(l + 1, 'MAP');
          w.line(l + 2, 'LATI', (p.burial!.gps.lat >= 0 ? 'N' : 'S') + Math.abs(p.burial!.gps.lat));
          w.line(l + 2, 'LONG', (p.burial!.gps.lon >= 0 ? 'E' : 'W') + Math.abs(p.burial!.gps.lon));
        }
        if (p.burial!.cemetery) w.line(l, '_CEMETERY', p.burial!.cemetery);
      } : undefined);
      if (p.living === true) w.line(1, '_LIVING', 'Y');
      if (p.occupation) w.line(1, 'OCCU', p.occupation);
      if (p.title) w.line(1, 'TITL', p.title);
      for (const r of p.residences ?? []) w.event(1, 'RESI', r, () => {});
      for (const e of p.events ?? []) {
        w.line(1, 'EVEN');
        w.line(2, 'TYPE', e.label || 'Evento');
        const d = toGedcomDate(e.date); if (d) w.line(2, 'DATE', d);
        if (e.place) w.line(2, 'PLAC', e.place);
        if (e.note) w.line(2, 'NOTE', e.note);
      }
      if (p.notes?.trim()) w.line(1, 'NOTE', p.notes.trim());
      if (p.sources?.trim()) { w.line(1, 'SOUR', '@VOID@'); w.line(2, 'PAGE', p.sources.trim()); }
      const pj = provJson(p.prov); if (pj) w.line(1, '_PROV', pj);
      const photos = [...(p.photos ?? [])];
      if (p.primaryPhoto && photos.includes(p.primaryPhoto)) {
        photos.splice(photos.indexOf(p.primaryPhoto), 1); photos.unshift(p.primaryPhoto);
      }
      for (const m of [...photos, ...(p.attachments ?? [])]) {
        const r = mediaRef(m); if (r) w.line(1, 'OBJE', r);
      }
    }
    for (const u of Object.values(doc.unions)) {
      const c = u.children.find((c) => c.id === p.id);
      if (c) {
        w.line(1, 'FAMC', fid.get(u.id));
        w.line(2, 'PEDI', ({ bio: 'BIRTH', adopted: 'ADOPTED', foster: 'FOSTER', step: 'OTHER' } as const)[c.rel]);
        if (c.rel === 'step') w.line(3, 'PHRASE', 'Stepchild');
      }
    }
    for (const u of Object.values(doc.unions)) if (u.partners.includes(p.id)) w.line(1, 'FAMS', fid.get(u.id));
  }

  for (const u of Object.values(doc.unions)) {
    w.line(0, 'FAM', undefined, fid.get(u.id));
    w.line(1, 'UID', u.id);
    const partners = u.partners.map((x) => doc.persons[x]).filter(Boolean);
    let [h, wf] = partners;
    if (h && wf && h.sex === 'F' && wf.sex !== 'F') [h, wf] = [wf, h];
    if (h) w.line(1, 'HUSB', pid.get(h.id));
    if (wf) w.line(1, 'WIFE', pid.get(wf.id));
    for (const c of u.children) if (pid.has(c.id)) w.line(1, 'CHIL', pid.get(c.id));
    const hideFam = partners.some((p) => hidden(p));
    w.line(1, '_UTYPE', u.type.toUpperCase());
    if (!hideFam) {
      if (u.type === 'marriage') {
        w.event(1, 'MARR', u.start, u.rite ? (l) => {
          w.line(l, 'TYPE', { civil: 'Civil', religious: 'Religious', both: 'Civil and religious' }[u.rite!]);
          w.line(l, '_RITE', u.rite!.toUpperCase());
        } : undefined, true);
      } else if (u.type === 'civil_union') {
        w.event(1, 'MARR', u.start, (l) => w.line(l, 'TYPE', 'Civil union'));
      } else if (u.start?.date || u.start?.place) {
        w.event(1, 'EVEN', u.start, (l) => w.line(l, 'TYPE', 'Cohabitation'));
      }
      if (u.end) {
        const tag = { divorce: 'DIV', annulment: 'ANUL', separation: 'EVEN' }[u.end.type];
        w.line(1, tag, !u.end.date && !u.end.place && tag !== 'EVEN' ? 'Y' : undefined);
        if (tag === 'EVEN') w.line(2, 'TYPE', 'Separation');
        const d = toGedcomDate(u.end.date); if (d) w.line(2, 'DATE', d);
        if (u.end.place) w.line(2, 'PLAC', u.end.place);
      }
      if (u.notes?.trim()) w.line(1, 'NOTE', u.notes.trim());
      const uj = provJson(u.prov); if (uj) w.line(1, '_PROV', uj);
    }
  }

  usedMedia.forEach((m) => {
    w.line(0, 'OBJE', undefined, mid.get(m.id));
    w.line(1, 'UID', m.id);
    w.line(1, 'FILE', m.path);
    w.line(2, 'FORM', m.mime || 'application/octet-stream');
    if (m.mime.startsWith('image/')) w.line(3, 'MEDI', 'PHOTO');
    if (m.title) w.line(2, 'TITL', m.title);
  });

  w.line(0, 'TRLR');
  return w.lines.join('\n') + '\n';
}

/* ======================= IMPORT ======================= */

interface GNode { level: number; xref?: string; tag: string; value: string; children: GNode[] }

export function parseLines(text: string): GNode[] {
  const roots: GNode[] = [];
  const stack: GNode[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  for (const raw of lines) {
    const line = raw.replace(/^\s+/, '');
    if (!line) continue;
    const m = line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?: (.*))?$/);
    if (!m) continue;
    const level = +m[1];
    let value = m[4] ?? '';
    if (value.startsWith('@@')) value = value.slice(1);
    const node: GNode = { level, xref: m[2], tag: m[3].toUpperCase(), value, children: [] };
    if (node.tag === 'CONT' || node.tag === 'CONC') {
      const parent = stack[level - 1];
      if (parent) parent.value += (node.tag === 'CONT' ? '\n' : '') + value;
      continue;
    }
    stack.length = level;
    if (level === 0) roots.push(node);
    else stack[level - 1]?.children.push(node);
    stack[level] = node;
  }
  return roots;
}

const child = (n: GNode, tag: string) => n.children.find((c) => c.tag === tag);
const childrenOf = (n: GNode, tag: string) => n.children.filter((c) => c.tag === tag);
const val = (n: GNode | undefined, tag: string) => (n ? child(n, tag)?.value.trim() || undefined : undefined);

export interface ImportedMedia { id: string; path: string; mime?: string; title?: string }
export interface ImportResult { doc: TreeDoc; media: ImportedMedia[] }
export interface ImportOptions {
  /** true per il file di un parente: chi non ha un UID riceve un id legato al file ("~@I12@"), non uno nuovo */
  foreignIds?: boolean;
}

export function importGedcom(text: string, opts: ImportOptions = {}): ImportResult {
  const roots = parseLines(text);
  const doc = emptyDoc();
  const notes = new Map<string, string>();
  const objs = new Map<string, ImportedMedia>();
  const usedMedia = new Map<string, ImportedMedia>();
  const now = Date.now();
  const sources = new Map<string, string>();
  const taken = new Set<string>();
  /** identificativo stabile: UID (GEDCOM 7) o _UID (altri programmi), altrimenti legato al file o nuovo */
  const stableId = (n: GNode, prefix: string, local: string) => {
    const uid = (val(n, 'UID') ?? val(n, '_UID'))?.replace(/\s+/g, '');
    let id = uid && !taken.has(uid) ? uid : opts.foreignIds ? `~${local}` : newId(prefix);
    if (taken.has(id)) id = newId(prefix);
    taken.add(id);
    return id;
  };
  const provOf = (n: GNode) => { try { return normalizeProv(JSON.parse(val(n, '_PROV') ?? 'null')); } catch { return undefined; } };

  for (const r of roots) {
    if ((r.tag === 'NOTE' || r.tag === 'SNOTE') && r.xref) notes.set(r.xref, r.value);
    if (r.tag === 'OBJE' && r.xref) {
      const f = child(r, 'FILE');
      if (f) objs.set(r.xref, { id: stableId(r, 'M', `m:${f.value.trim()}`), path: f.value.trim(), mime: val(f, 'FORM') ?? val(r, 'FORM'), title: val(f, 'TITL') ?? val(r, 'TITL') });
    }
    if (r.tag === 'SOUR' && r.xref) sources.set(r.xref, val(r, 'TITL') ?? val(r, 'ABBR') ?? r.value ?? '');
  }
  const noteText = (n: GNode) => (n.value.match(/^@[^@]+@$/) ? notes.get(n.value) ?? '' : n.value);
  const allNotes = (n: GNode) => [...childrenOf(n, 'NOTE'), ...childrenOf(n, 'SNOTE')].map(noteText).filter(Boolean).join('\n\n') || undefined;
  const ev = (n?: GNode): EventInfo | undefined => {
    if (!n) return undefined;
    const date: GenDate | undefined = fromGedcomDate(val(n, 'DATE'));
    const place = val(n, 'PLAC');
    return date || place ? { date, place } : {};
  };
  const mediaOf = (n: GNode): ImportedMedia | undefined => {
    if (n.value.match(/^@[^@]+@$/)) return objs.get(n.value);
    const f = child(n, 'FILE');
    if (!f) return undefined;
    return { id: stableId(n, 'M', `m:${f.value.trim()}`), path: f.value.trim(), mime: val(f, 'FORM') ?? val(n, 'FORM'), title: val(n, 'TITL') ?? val(f, 'TITL') };
  };

  const pmap = new Map<string, Person>();
  const head = roots.find((r) => r.tag === 'HEAD');
  if (head) {
    const n = val(head, 'NOTE'); if (n && n.length < 80) doc.name = n;
    const tid = val(head, '_TREEID'); if (tid) doc.treeId = tid;
    const own = val(head, '_OWNER'); if (own) doc.owner = own;
  }

  for (const r of roots.filter((r) => r.tag === 'INDI' && r.xref)) {
    const p: Person = { id: stableId(r, 'I', r.xref!), sex: 'U', given: '', surname: '', created: now, updated: now };
    const names = childrenOf(r, 'NAME');
    names.forEach((nm, i) => {
      const type = val(nm, 'TYPE')?.toUpperCase();
      const m = nm.value.match(/^([^/]*)\/([^/]*)\/?(.*)$/);
      const given = val(nm, 'GIVN') ?? (m ? `${m[1]}${m[3]}`.trim() : nm.value.trim());
      const surname = val(nm, 'SURN') ?? (m ? m[2].trim() : '');
      if (i === 0 || (!p.given && !p.surname)) {
        p.given = given; p.surname = surname;
        const nick = val(nm, 'NICK'); if (nick) p.nickname = nick;
        if (type === 'BIRTH' || type === 'MAIDEN') p.birthSurname = surname;
      } else if (type === 'BIRTH' || type === 'MAIDEN') p.birthSurname = surname;
      else if (type === 'MARRIED') p.marriedSurname = surname;
      else if (type === 'AKA' || type === 'NICK') p.nickname = p.nickname ?? given;
    });
    const sex = val(r, 'SEX')?.toUpperCase();
    p.sex = sex === 'M' ? 'M' : sex === 'F' ? 'F' : 'U';
    const birt = child(r, 'BIRT'); if (birt) p.birth = ev(birt);
    const bapm = child(r, 'BAPM') ?? child(r, 'CHR');
    if (bapm) p.baptism = { ...ev(bapm), parish: val(bapm, '_PARISH') };
    const deat = child(r, 'DEAT');
    if (deat) {
      p.death = { ...ev(deat), cause: val(deat, 'CAUS') };
      if (!p.death.date && !p.death.place) p.living = false;
    }
    const buri = child(r, 'BURI') ?? child(r, 'CREM');
    if (buri) {
      p.burial = { ...ev(buri), cemetery: val(buri, '_CEMETERY') };
      const map = child(buri, 'PLAC') && child(child(buri, 'PLAC')!, 'MAP');
      const la = map && val(map, 'LATI'), lo = map && val(map, 'LONG');
      if (la && lo) {
        const num = (x: string) => (/^[SW]/i.test(x) ? -1 : 1) * parseFloat(x.replace(/^[NSEW]/i, ''));
        p.burial.gps = { lat: num(la), lon: num(lo) };
        if (p.burial.place === '?' || p.burial.place === p.burial.cemetery) delete p.burial.place;
      }
    }
    if (val(r, '_LIVING') === 'Y') p.living = true;
    const occ = childrenOf(r, 'OCCU').map((o) => o.value.trim()).filter(Boolean);
    if (occ.length) p.occupation = occ.join(', ');
    const tit = val(r, 'TITL'); if (tit) p.title = tit;
    const resi = childrenOf(r, 'RESI').map((x) => ({ id: newId('R'), ...ev(x) })).filter((x) => x.date || x.place);
    if (resi.length) p.residences = resi;
    const events = childrenOf(r, 'EVEN').map((x) => ({
      id: newId('E'), label: val(x, 'TYPE') ?? x.value ?? '', ...ev(x), note: x.children.filter((c) => c.tag === 'NOTE').map(noteText).join('\n') || undefined,
    }));
    for (const tag of ['EMIG', 'IMMI', 'NATU', 'GRAD', 'RETI', 'CENS', 'CONF', 'FCOM', 'EDUC', 'RELI', 'PROP']) {
      for (const x of childrenOf(r, tag)) events.push({ id: newId('E'), label: tagLabel(tag) + (x.value ? `: ${x.value}` : ''), ...ev(x), note: undefined });
    }
    if (events.length) p.events = events;
    p.notes = allNotes(r);
    // fonti: "SOUR @VOID@ / PAGE" scritto da quest'app, oppure i titoli delle fonti di altri programmi
    const src = childrenOf(r, 'SOUR').map((s) => {
      const page = val(s, 'PAGE');
      const title = s.value.match(/^@[^@]+@$/) ? sources.get(s.value) : s.value;
      return [title, page].filter((x) => x && x !== '@VOID@').join(', ');
    }).filter(Boolean);
    if (src.length) p.sources = [...new Set(src)].join('\n');
    const prov = provOf(r); if (prov) p.prov = prov;
    for (const o of childrenOf(r, 'OBJE')) {
      const m = mediaOf(o);
      if (!m) continue;
      usedMedia.set(m.id, m);
      const isImage = (m.mime ?? '').startsWith('image') || /\.(jpe?g|png|gif|webp|heic|bmp|tiff?)$/i.test(m.path) || /^(jpe?g|png|gif|webp|bmp|tiff?)$/i.test(m.mime ?? '');
      if (isImage) (p.photos ??= []).push(m.id); else (p.attachments ??= []).push(m.id);
    }
    if (p.photos?.length) p.primaryPhoto = p.photos[0];
    pmap.set(r.xref!, p);
    doc.persons[p.id] = p;
  }

  const famcRel = new Map<string, ChildRel>(); // `${indiXref}|${famXref}` -> rel
  for (const r of roots.filter((r) => r.tag === 'INDI' && r.xref)) {
    for (const fc of childrenOf(r, 'FAMC')) {
      const pedi = val(fc, 'PEDI')?.toUpperCase();
      const phrase = (child(fc, 'PEDI') && val(child(fc, 'PEDI')!, 'PHRASE'))?.toLowerCase() ?? '';
      let rel: ChildRel = 'bio';
      if (pedi === 'ADOPTED') rel = 'adopted';
      else if (pedi === 'FOSTER') rel = 'foster';
      else if (pedi === 'OTHER' || pedi === 'STEP') rel = /step|stief|figliastr/.test(phrase) || pedi === 'STEP' ? 'step' : 'foster';
      famcRel.set(`${r.xref}|${fc.value}`, rel);
    }
  }

  let fams = 0;
  for (const r of roots.filter((r) => r.tag === 'FAM' && r.xref)) {
    const partners = [val(r, 'HUSB'), val(r, 'WIFE')].map((x) => (x ? pmap.get(x)?.id : undefined)).filter(Boolean) as string[];
    const children = childrenOf(r, 'CHIL').map((c) => {
      const p = pmap.get(c.value.trim());
      if (!p) return undefined;
      let rel = famcRel.get(`${c.value.trim()}|${r.xref}`) ?? 'bio';
      const crel = (val(c, '_FREL') ?? val(c, '_MREL') ?? '').toLowerCase();
      if (/adopt/.test(crel)) rel = 'adopted'; else if (/foster/.test(crel)) rel = 'foster'; else if (/step/.test(crel)) rel = 'step';
      return { id: p.id, rel };
    }).filter(Boolean) as Union['children'];
    if (!partners.length && !children.length) continue;
    const u: Union = { id: stableId(r, 'F', r.xref!), partners, type: 'marriage', children, created: now + fams, updated: now };
    const uprov = provOf(r); if (uprov) u.prov = uprov;
    fams++;
    const utype = val(r, '_UTYPE')?.toLowerCase() as UnionType | undefined;
    const marr = child(r, 'MARR');
    const evens = childrenOf(r, 'EVEN');
    if (marr) {
      u.start = ev(marr);
      const type = (val(marr, 'TYPE') ?? '').toLowerCase();
      const rite = val(marr, '_RITE')?.toLowerCase();
      if (rite === 'civil' || rite === 'religious' || rite === 'both') u.rite = rite;
      else if (/civil and relig|civile e relig/.test(type)) u.rite = 'both';
      else if (/^civil$|civile|standes/.test(type)) u.rite = 'civil';
      else if (/relig|church|chiesa|kirch/.test(type)) u.rite = 'religious';
      if (/civil union|unione civile|partnerschaft/.test(type)) { u.type = 'civil_union'; u.rite = undefined; }
    } else {
      const coh = evens.find((e) => /cohab|convive|lebensgem/i.test(val(e, 'TYPE') ?? ''));
      if (coh) { u.type = 'cohabitation'; u.start = ev(coh); }
    }
    if (utype === 'marriage' || utype === 'cohabitation' || utype === 'civil_union') u.type = utype;
    const div = child(r, 'DIV'), anul = child(r, 'ANUL');
    const sep = evens.find((e) => /separa|trennung/i.test(val(e, 'TYPE') ?? ''));
    const endNode = div ?? anul ?? sep;
    if (endNode) {
      const e = ev(endNode);
      u.end = { type: div ? 'divorce' : anul ? 'annulment' : 'separation', date: e?.date, place: e?.place };
    }
    u.notes = allNotes(r);
    doc.unions[u.id] = u;
  }

  const first = roots.find((r) => r.tag === 'INDI' && r.xref);
  if (first) doc.homePerson = pmap.get(first.xref!)?.id;
  return { doc, media: [...usedMedia.values()] };
}

function tagLabel(tag: string): string {
  return ({
    EMIG: 'Emigrazione', IMMI: 'Immigrazione', NATU: 'Naturalizzazione', GRAD: 'Diploma', RETI: 'Pensione',
    CENS: 'Censimento', CONF: 'Cresima', FCOM: 'Prima comunione', EDUC: 'Istruzione', RELI: 'Religione', PROP: 'Proprietà',
  } as Record<string, string>)[tag] ?? tag;
}
