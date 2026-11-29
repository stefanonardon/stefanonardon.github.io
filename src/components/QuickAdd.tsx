import { useMemo, useState } from 'react';
import { t, useLang, type Key } from '../i18n';
import type { ChildRel, GenDate, Person } from '../model/types';
import { linkRelative, suggestNew, type RelKind } from '../model/actions';
import { getIndex, partnerOf, unionColor, displayName } from '../model/relations';
import { newPerson, useDoc } from '../model/store';
import { Avatar, DateInput, Modal, PersonPicker, PhotoButtons, SexPicker, TextField } from './ui';
import { storeFile } from '../model/media';
import { LinksEditor, newLink, type PendingLink } from './LinksEditor';

const TITLES: Record<RelKind, Key> = {
  father: 'newFather', mother: 'newMother', spouse: 'newSpouse', child: 'newChild', sibling: 'newSibling', free: 'newPerson',
};

export function QuickAdd({ kind, anchorId, presetUnion, onClose, onCreated }: {
  kind: RelKind; anchorId?: string; presetUnion?: string; onClose: () => void; onCreated: (id: string) => void;
}) {
  useLang();
  const doc = useDoc();
  const idx = getIndex(doc);
  const anchor = anchorId ? doc.persons[anchorId] : undefined;
  const unions = anchorId ? idx.unionsOf.get(anchorId) ?? [] : [];
  const [unionId, setUnionId] = useState<string>(presetUnion ?? (kind === 'child' ? unions.filter((u) => u.partners.length === 2).at(-1)?.id ?? '' : ''));
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const init = () => ({ ...newPerson(), ...suggestNew(kind, anchorId, unionId) });
  const [p, setP] = useState<Person>(init);
  const [rel, setRel] = useState<ChildRel>('bio');
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<PendingLink[]>(() => [newLink()]);
  const hasPersons = Object.keys(doc.persons).length > 0;
  const set = (patch: Partial<Person>) => setP((x) => ({ ...x, ...patch }));

  const exclude = useMemo(() => new Set(anchorId ? [anchorId] : []), [anchorId]);

  const save = (again: boolean) => {
    const person = { ...p, given: p.given.trim(), surname: p.surname.trim() };
    const valid = kind === 'free' ? links.filter((l) => l.anchor && doc.persons[l.anchor]) : [];
    if (valid.length) {
      valid.forEach((l, i) => linkRelative(l.kind, l.anchor, person.id, i === 0 ? [person] : [], { unionId: l.union, rel: l.rel }));
    } else {
      linkRelative(kind, anchorId, person.id, [person], { unionId, rel });
    }
    setCount((c) => c + 1);
    if (again) {
      setP({ ...newPerson(), ...suggestNew(kind, anchorId, unionId) });
    } else onCreated(person.id);
  };
  const pickExisting = (id: string) => {
    linkRelative(kind, anchorId, id, [], { unionId, rel });
    onCreated(id);
  };
  const multi = kind === 'child' || kind === 'sibling';
  const canSave = !busy && !!(p.given.trim() || p.surname.trim() || p.photos?.length);

  return (
    <Modal title={<>{t(TITLES[kind])}{anchor ? <span style={{ fontWeight: 400, color: 'var(--ink-2)' }}> · {displayName(anchor, t('unnamed'))}</span> : null}</>}
      onClose={onClose}
      footer={mode === 'new' ? <>
        <button className="btn" onClick={onClose}>{count ? t('done') : t('cancel')}</button>
        {multi && <button className="btn grow" disabled={!canSave} onClick={() => save(true)}>{t('saveAndAnother')}</button>}
        <button className="btn primary grow" disabled={!canSave} onClick={() => save(false)}>{t('save')}</button>
      </> : undefined}>
      {kind === 'child' && unions.length > 0 && (
        <div className="union-pick">
          <span className="label">{t('chooseUnion')}</span>
          {unions.map((u, i) => {
            const other = partnerOf(u, anchorId!);
            return (
              <label key={u.id} className={unionId === u.id ? 'on' : ''}>
                <input type="radio" checked={unionId === u.id} onChange={() => { setUnionId(u.id); setP((x) => ({ ...x, surname: suggestNew('child', anchorId, u.id).surname ?? x.surname })); }} />
                <span className="dot" style={{ background: unionColor(idx, u) }} />
                <span>{t('unionN', { n: i + 1 })}: {other ? displayName(doc.persons[other], t('unnamed')) : t('noPartner')}</span>
              </label>
            );
          })}
          {!unions.some((u) => u.partners.length === 1) && (
            <label className={unionId === '' ? 'on' : ''}>
              <input type="radio" checked={unionId === ''} onChange={() => setUnionId('')} />
              <span className="dot" style={{ background: '#bbb' }} />
              <span>{t('noPartner')}</span>
            </label>
          )}
        </div>
      )}
      {kind !== 'free' && (
        <div className="seg" style={{ marginBottom: 14 }}>
          <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>{t('newPerson')}</button>
          <button className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>{t('existingPerson')}</button>
        </div>
      )}
      {mode === 'existing' ? (
        <PersonPicker exclude={exclude} onPick={pickExisting} />
      ) : (
        <div key={p.id}>
          {kind === 'free' && hasPersons && (
            <LinksEditor links={links} onChange={setLinks} onAnchorPicked={(l) => {
              const sug = suggestNew(l.kind, l.anchor, l.union);
              setP((x) => ({
                ...x,
                sex: l.kind === 'father' ? 'M' : l.kind === 'mother' ? 'F' : x.sex === 'U' && sug.sex ? sug.sex : x.sex,
                surname: x.surname.trim() ? x.surname : sug.surname ?? x.surname,
              }));
            }} />
          )}
          <div className="field">
            <label>{t('photos')}</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Avatar person={p} />
              <PhotoButtons busy={busy} onFiles={async (files) => {
                setBusy(true);
                try {
                  const ids: string[] = [];
                  for (const f of files) ids.push((await storeFile(f, f.name || 'foto.jpg', true)).id);
                  setP((x) => ({ ...x, photos: [...(x.photos ?? []), ...ids], primaryPhoto: x.primaryPhoto ?? ids[0] }));
                } finally { setBusy(false); }
              }} />
            </div>
          </div>
          <SexPicker value={p.sex} onChange={(sex) => set({ sex })} />
          <div className="row wrap">
            <TextField label={t('given')} value={p.given} onChange={(given) => set({ given })} autoFocus />
            <TextField label={t('surname')} value={p.surname} onChange={(surname) => set({ surname })} />
          </div>
          <DateInput label={t('birthDate')} value={p.birth?.date} onChange={(date?: GenDate) => set({ birth: { ...p.birth, date } })} />
          <TextField label={t('birthPlace')} list="places" value={p.birth?.place} onChange={(place) => set({ birth: { ...p.birth, place } })} />
          <DateInput label={t('deathDate')} value={p.death?.date} onChange={(date?: GenDate) => set({ death: { ...p.death, date } })} />
          <TextField label={t('deathPlace')} list="places" value={p.death?.place} onChange={(place) => set({ death: { ...p.death, place } })} />
        </div>
      )}
      {(kind === 'child' || kind === 'sibling' || kind === 'father' || kind === 'mother') && (
        <div className="field">
          <label>{t('childRel')}</label>
          <select className="input" value={rel} onChange={(e) => setRel(e.target.value as ChildRel)}>
            <option value="bio">{t('relBio')}</option>
            <option value="adopted">{t('relAdopted')}</option>
            <option value="foster">{t('relFoster')}</option>
            <option value="step">{t('relStep')}</option>
          </select>
        </div>
      )}
    </Modal>
  );
}
