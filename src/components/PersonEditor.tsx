import { useEffect, useRef, useState } from 'react';
import { t, useLang } from '../i18n';
import type { ChildRel, CustomEvent, GenDate, Person, Residence, Union, UnionEndType, UnionType } from '../model/types';
import { newId } from '../model/types';
import {
  deletePerson, patchPerson, patchUnion, removeChild, removePartner, setChildRel, useDoc,
} from '../model/store';
import { getIndex, partnerOf, unionColor, displayName, isLiving } from '../model/relations';
import { addPhotos, storeFile, useMediaUrl } from '../model/media';
import { getMedia } from '../model/db';
import { missingParents, type RelKind } from '../model/actions';
import { Avatar, Confirm, DateInput, Modal, PhotoButtons, ProvInfo, SexPicker, TextField } from './ui';
import { IconFile, IconPlus, IconTrash } from './icons';

export function PersonEditor({ id, onClose, onOpenPerson, onAdd }: {
  id: string; onClose: () => void; onOpenPerson: (id: string) => void; onAdd: (kind: RelKind, anchor: string, unionId?: string) => void;
}) {
  useLang();
  const doc = useDoc();
  const p = doc.persons[id];
  const [confirmDel, setConfirmDel] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState<null | (() => void)>(null);
  if (!p) return null;
  const idx = getIndex(doc);
  const set = (field: string, patch: Partial<Person>) => patchPerson(id, patch, `${id}:${field}`);
  const parentUnions = idx.parentUnions.get(id) ?? [];
  const unions = idx.unionsOf.get(id) ?? [];
  const miss = missingParents(id);

  return (
    <Modal wide title={<span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Avatar person={p} size="mini" />{displayName(p, t('unnamed'))}</span>}
      onClose={onClose}
      footer={<>
        <button className="btn danger" onClick={() => setConfirmDel(true)}><IconTrash />{t('deletePerson')}</button>
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={onClose}>{t('done')}</button>
      </>}>
      <SexPicker value={p.sex} onChange={(sex) => set('sex', { sex })} />
      <div className="row wrap">
        <TextField label={t('given')} info={<ProvInfo p={p} k="given" />} value={p.given} onChange={(given) => set('given', { given })} />
        <TextField label={t('surname')} info={<ProvInfo p={p} k="surname" />} value={p.surname} onChange={(surname) => set('surname', { surname })} />
      </div>
      <div className="row wrap">
        <DateInput label={t('birthDate')} info={<ProvInfo p={p} k="birth" />} value={p.birth?.date} onChange={(date) => set('bd', { birth: { ...p.birth, date } })} />
        <TextField label={t('birthPlace')} list="places" value={p.birth?.place} onChange={(place) => set('bp', { birth: { ...p.birth, place } })} />
      </div>
      <div className="row wrap">
        <DateInput label={t('deathDate')} info={<ProvInfo p={p} k="death" />} value={p.death?.date} onChange={(date) => set('dd', { death: { ...p.death, date } })} />
        <TextField label={t('deathPlace')} list="places" value={p.death?.place} onChange={(place) => set('dp', { death: { ...p.death, place } })} />
      </div>
      <div className="field">
        <label>{t('living')}</label>
        <select className="input" value={p.living === true ? 'y' : p.living === false ? 'n' : 'a'}
          onChange={(e) => set('living', { living: e.target.value === 'y' ? true : e.target.value === 'n' ? false : null })}>
          <option value="a">{t('livingAuto')} ({isLiving({ ...p, living: null }) ? t('livingYes') : t('livingNo')})</option>
          <option value="y">{t('livingYes')}</option>
          <option value="n">{t('livingNo')}</option>
        </select>
      </div>

      <PhotosSection p={p} />

      <section className="section">
        <h3>{t('notes')}<ProvInfo p={p} k="notes" /></h3>
        <textarea className="input" value={p.notes ?? ''} onChange={(e) => set('notes', { notes: e.target.value })} />
      </section>

      <section className="section">
        <h3>{t('sourcesTitle')}<ProvInfo p={p} k="sources" /></h3>
        <textarea className="input" rows={2} style={{ minHeight: 60 }} placeholder={t('sourcesHint')} value={p.sources ?? ''}
          onChange={(e) => set('sources', { sources: e.target.value })} />
      </section>

      <details className="section">
        <summary>{t('moreDetails')}</summary>
        <div className="row wrap">
          <TextField label={t('birthSurname')} info={<ProvInfo p={p} k="birthSurname" />} value={p.birthSurname} onChange={(v) => set('bs', { birthSurname: v })} />
          <TextField label={t('marriedSurname')} info={<ProvInfo p={p} k="marriedSurname" />} value={p.marriedSurname} onChange={(v) => set('ms', { marriedSurname: v })} />
        </div>
        <div className="row wrap">
          <TextField label={t('nickname')} info={<ProvInfo p={p} k="nickname" />} value={p.nickname} onChange={(v) => set('nick', { nickname: v })} />
          <TextField label={t('occupation')} info={<ProvInfo p={p} k="occupation" />} value={p.occupation} onChange={(v) => set('occ', { occupation: v })} />
        </div>
        <TextField label={t('title')} info={<ProvInfo p={p} k="title" />} value={p.title} onChange={(v) => set('title', { title: v })} />
        <div className="subcard">
          <div className="subcard-head">{t('baptism')}<ProvInfo p={p} k="baptism" /></div>
          <div className="row wrap">
            <DateInput label={t('date')} value={p.baptism?.date} onChange={(date) => set('bad', { baptism: { ...p.baptism, date } })} />
            <TextField label={t('place')} list="places" value={p.baptism?.place} onChange={(place) => set('bap', { baptism: { ...p.baptism, place } })} />
          </div>
          <TextField label={t('parish')} value={p.baptism?.parish} onChange={(parish) => set('bapp', { baptism: { ...p.baptism, parish } })} />
        </div>
        <div className="subcard">
          <div className="subcard-head">{t('burial')}<ProvInfo p={p} k="burial" /></div>
          <div className="row wrap">
            <DateInput label={t('date')} value={p.burial?.date} onChange={(date) => set('bud', { burial: { ...p.burial, date } })} />
            <TextField label={t('place')} list="places" value={p.burial?.place} onChange={(place) => set('bup', { burial: { ...p.burial, place } })} />
          </div>
          <TextField label={t('cemetery')} value={p.burial?.cemetery} onChange={(cemetery) => set('buc', { burial: { ...p.burial, cemetery } })} />
          {p.burial?.gps && (
            <a className="btn small" href={`https://www.google.com/maps/search/?api=1&query=${p.burial.gps.lat},${p.burial.gps.lon}`} target="_blank" rel="noreferrer">
              📍 {t('openMap')} ({p.burial.gps.lat}, {p.burial.gps.lon})
            </a>
          )}
        </div>
        <TextField label={t('deathCause')} value={p.death?.cause} onChange={(cause) => set('dc', { death: { ...p.death, cause } })} />
        <ListEditor<Residence> title={t('residences')} addLabel={t('addResidence')} items={p.residences ?? []}
          make={() => ({ id: newId('R') })}
          onChange={(residences, key) => set(`res${key}`, { residences })}
          render={(r, upd) => (
            <div className="row wrap">
              <DateInput label={t('date')} value={r.date} onChange={(date) => upd({ date })} />
              <TextField label={t('place')} list="places" value={r.place} onChange={(place) => upd({ place })} />
            </div>
          )} />
        <ListEditor<CustomEvent> title={t('events')} addLabel={t('addEvent')} items={p.events ?? []}
          make={() => ({ id: newId('E'), label: '' })}
          onChange={(events, key) => set(`ev${key}`, { events })}
          render={(e, upd) => (<>
            <TextField label={t('eventLabel')} value={e.label} onChange={(label) => upd({ label })} />
            <div className="row wrap">
              <DateInput label={t('date')} value={e.date} onChange={(date) => upd({ date })} />
              <TextField label={t('place')} list="places" value={e.place} onChange={(place) => upd({ place })} />
            </div>
            <TextField label={t('note')} value={e.note} onChange={(note) => upd({ note })} />
          </>)} />
        <AttachmentsSection p={p} />
      </details>

      <section className="section">
        <h3>{t('parents')}</h3>
        {parentUnions.length === 0 && <p className="hint" style={{ marginTop: 0 }}>{t('noParents')}</p>}
        {parentUnions.map(({ union, rel }) => (
          <div className="subcard" key={union.id}>
            <div className="subcard-head">
              <span className="dot" style={{ background: unionColor(idx, union) }} />
              <span className="grow">{union.partners.length ? union.partners.map((x) => displayName(doc.persons[x], t('unnamed'))).join(' & ') : t('noParents')}</span>
              <RelSelect value={rel} onChange={(r) => setChildRel(union.id, id, r)} />
              <button className="btn small ghost" onClick={() => setConfirmUnlink(() => () => removeChild(union.id, id))}>{t('removeLink')}</button>
            </div>
            {union.partners.map((x) => <PersonLink key={x} pid={x} onOpen={onOpenPerson} />)}
          </div>
        ))}
        <div className="panel-actions" style={{ marginTop: 0, marginBottom: 10 }}>
          {miss.father && <button className="btn small" onClick={() => onAdd('father', id)}><IconPlus />{t('addFather')}</button>}
          {miss.mother && <button className="btn small" onClick={() => onAdd('mother', id)}><IconPlus />{t('addMother')}</button>}
          <button className="btn small" onClick={() => onAdd('sibling', id)}><IconPlus />{t('addSibling')}</button>
        </div>
      </section>

      <section className="section">
        <h3>{t('unions')}</h3>
        {unions.map((u, i) => (
          <UnionCard key={u.id} u={u} n={i + 1} personId={id} onOpen={onOpenPerson} onAddChild={() => onAdd('child', id, u.id)}
            onUnlink={(fn) => setConfirmUnlink(() => fn)} />
        ))}
        <div className="panel-actions" style={{ marginTop: 0, marginBottom: 10 }}>
          <button className="btn small" onClick={() => onAdd('spouse', id)}><IconPlus />{t('addSpouse')}</button>
          <button className="btn small" onClick={() => onAdd('child', id)}><IconPlus />{t('addChild')}</button>
        </div>
      </section>

      {confirmDel && <Confirm danger text={t('deletePersonConfirm', { name: displayName(p, t('unnamed')) })} okLabel={t('delete')}
        onCancel={() => setConfirmDel(false)} onOk={() => { setConfirmDel(false); onClose(); deletePerson(id); }} />}
      {confirmUnlink && <Confirm text={t('removeLinkConfirm')} okLabel={t('removeLink')}
        onCancel={() => setConfirmUnlink(null)} onOk={() => { confirmUnlink(); setConfirmUnlink(null); }} />}
    </Modal>
  );
}

function PersonLink({ pid, onOpen, right }: { pid: string; onOpen: (id: string) => void; right?: React.ReactNode }) {
  const doc = useDoc();
  const p = doc.persons[pid];
  if (!p) return null;
  return (
    <div className="linkrow">
      <button className="who" onClick={() => onOpen(pid)}><Avatar person={p} size="mini" /><span>{displayName(p, t('unnamed'))}</span></button>
      {right}
    </div>
  );
}

function RelSelect({ value, onChange }: { value: ChildRel; onChange: (r: ChildRel) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value as ChildRel)} aria-label={t('childRel')}>
      <option value="bio">{t('relBio')}</option>
      <option value="adopted">{t('relAdopted')}</option>
      <option value="foster">{t('relFoster')}</option>
      <option value="step">{t('relStep')}</option>
    </select>
  );
}

function UnionCard({ u, n, personId, onOpen, onAddChild, onUnlink }: {
  u: Union; n: number; personId: string; onOpen: (id: string) => void; onAddChild: () => void; onUnlink: (fn: () => void) => void;
}) {
  const doc = useDoc();
  const idx = getIndex(doc);
  const other = partnerOf(u, personId);
  const set = (field: string, patch: Partial<Union>) => patchUnion(u.id, patch, `${u.id}:${field}`);
  return (
    <div className="subcard" style={{ borderLeft: `5px solid ${unionColor(idx, u)}` }}>
      <div className="subcard-head">
        <span className="grow">{t('unionN', { n })}: {other ? displayName(doc.persons[other], t('unnamed')) : t('noPartner')}</span>
        <button className="btn small ghost" onClick={() => onUnlink(() => removePartner(u.id, personId))}>{t('removeLink')}</button>
      </div>
      {other && <PersonLink pid={other} onOpen={onOpen} />}
      {other && <>
        <div className="row wrap" style={{ marginTop: 8 }}>
          <div className="field">
            <label>{t('unionType')}</label>
            <select className="input" value={u.type} onChange={(e) => set('type', { type: e.target.value as UnionType })}>
              <option value="marriage">{t('utMarriage')}</option>
              <option value="cohabitation">{t('utCohabitation')}</option>
              <option value="civil_union">{t('utCivilUnion')}</option>
            </select>
          </div>
          {u.type === 'marriage' && (
            <div className="field">
              <label>{t('rite')}</label>
              <select className="input" value={u.rite ?? ''} onChange={(e) => set('rite', { rite: (e.target.value || undefined) as Union['rite'] })}>
                <option value="">{t('riteNone')}</option>
                <option value="civil">{t('riteCivil')}</option>
                <option value="religious">{t('riteReligious')}</option>
                <option value="both">{t('riteBoth')}</option>
              </select>
            </div>
          )}
        </div>
        <div className="row wrap">
          <DateInput label={t('date')} value={u.start?.date} onChange={(date) => set('sd', { start: { ...u.start, date } })} />
          <TextField label={t('place')} list="places" value={u.start?.place} onChange={(place) => set('sp', { start: { ...u.start, place } })} />
        </div>
        <div className="row wrap">
          <div className="field">
            <label>{t('unionEnd')}</label>
            <select className="input" value={u.end?.type ?? ''} onChange={(e) => set('end', { end: e.target.value ? { ...u.end, type: e.target.value as UnionEndType } : undefined })}>
              <option value="">{t('endNone')}</option>
              <option value="separation">{t('endSeparation')}</option>
              <option value="divorce">{t('endDivorce')}</option>
              <option value="annulment">{t('endAnnulment')}</option>
            </select>
          </div>
          {u.end && <DateInput label={t('date')} value={u.end.date} onChange={(date: GenDate | undefined) => set('ed', { end: { ...u.end!, date } })} />}
        </div>
      </>}
      <div className="label" style={{ margin: '6px 0 2px' }}>{t('children')}</div>
      {u.children.map((c) => (
        <PersonLink key={c.id} pid={c.id} onOpen={onOpen} right={<>
          <RelSelect value={c.rel} onChange={(r) => setChildRel(u.id, c.id, r)} />
          <button className="btn small ghost" onClick={() => onUnlink(() => removeChild(u.id, c.id))} aria-label={t('removeLink')}>✕</button>
        </>} />
      ))}
      <button className="btn small" style={{ marginTop: 6 }} onClick={onAddChild}><IconPlus />{t('addChild')}</button>
      <TextField label={t('notes')} value={u.notes} onChange={(notes) => set('notes', { notes })} />
    </div>
  );
}

function ListEditor<T extends { id: string }>({ title, addLabel, items, make, onChange, render }: {
  title: string; addLabel: string; items: T[]; make: () => T; onChange: (items: T[], key: string) => void;
  render: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode;
}) {
  return (
    <div className="subcard">
      <div className="subcard-head">{title}</div>
      {items.map((it) => (
        <div key={it.id} style={{ borderTop: '1px dashed var(--line)', paddingTop: 10, position: 'relative' }}>
          {render(it, (patch) => onChange(items.map((x) => (x.id === it.id ? { ...x, ...patch } : x)), it.id))}
          <button className="btn small ghost danger" style={{ marginBottom: 8 }} onClick={() => onChange(items.filter((x) => x.id !== it.id), 'del')}><IconTrash />{t('delete')}</button>
        </div>
      ))}
      <button className="btn small" onClick={() => onChange([...items, make()], 'add')}><IconPlus />{addLabel}</button>
    </div>
  );
}

function PhotosSection({ p }: { p: Person }) {
  const [busy, setBusy] = useState(false);
  const add = async (files: File[]) => {
    setBusy(true);
    try { await addPhotos(p.id, files); } finally { setBusy(false); }
  };
  const remove = (mid: string) => {
    const photos = (p.photos ?? []).filter((x) => x !== mid);
    patchPerson(p.id, { photos, primaryPhoto: p.primaryPhoto === mid ? photos[0] : p.primaryPhoto });
  };
  const primary = p.primaryPhoto && p.photos?.includes(p.primaryPhoto) ? p.primaryPhoto : p.photos?.[0];
  return (
    <section className="section">
      <h3>{t('photos')}</h3>
      <div className="photos">
        {(p.photos ?? []).map((m) => (
          <PhotoTile key={m} id={m} primary={m === primary} onPrimary={() => patchPerson(p.id, { primaryPhoto: m })} onDelete={() => remove(m)} />
        ))}
        <PhotoButtons variant="tile" busy={busy} onFiles={add} />
      </div>
    </section>
  );
}

function PhotoTile({ id, primary, onPrimary, onDelete }: { id: string; primary: boolean; onPrimary: () => void; onDelete: () => void }) {
  const url = useMediaUrl(id, true);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let alive = true;
    getMedia(id).then((m) => { if (alive) setMissing(!m); }, () => { if (alive) setMissing(true); });
    return () => { alive = false; };
  }, [id]);
  const open = async () => {
    const m = await getMedia(id);
    if (m) window.open(URL.createObjectURL(m.blob), '_blank');
  };
  return (
    <div className={`photo${primary ? ' primary' : ''}`}>
      {url && <img src={url} alt="" onClick={open} />}
      {!url && missing && <span className="hint" style={{ padding: 8, display: 'block', textAlign: 'center' }}>{t('fileMissing')}</span>}
      {primary && <span className="badge">{t('primary')}</span>}
      <div className="ph-actions">
        {!primary ? <button onClick={onPrimary}>{t('setPrimary')}</button> : <span />}
        <button onClick={onDelete} aria-label={t('delete')}>✕</button>
      </div>
    </div>
  );
}

function AttachmentsSection({ p }: { p: Person }) {
  const input = useRef<HTMLInputElement>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const list = p.attachments ?? [];
  const listKey = list.join(',');
  useEffect(() => {
    let alive = true;
    Promise.all(list.map(async (m) => [m, (await getMedia(m).catch(() => undefined))?.name ?? t('fileMissing')] as const)).then((e) => { if (alive) setNames(Object.fromEntries(e)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    const ids: string[] = [];
    for (const f of Array.from(files)) ids.push((await storeFile(f, f.name, false)).id);
    patchPerson(p.id, { attachments: [...list, ...ids] });
  };
  const open = async (id: string) => {
    const m = await getMedia(id);
    if (m) window.open(URL.createObjectURL(m.blob), '_blank');
  };
  return (
    <div className="subcard filelist">
      <div className="subcard-head">{t('attachments')}</div>
      {list.map((m) => (
        <div className="linkrow" key={m}>
          <button className="who" onClick={() => open(m)}><span style={{ width: 20, height: 20, flex: 'none' }}><IconFile /></span><span>{names[m] ?? '…'}</span></button>
          <button className="btn small ghost" onClick={() => patchPerson(p.id, { attachments: list.filter((x) => x !== m) })} aria-label={t('delete')}>✕</button>
        </div>
      ))}
      <button className="btn small" onClick={() => input.current?.click()}><IconPlus />{t('addAttachment')}</button>
      <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

