import { useState } from 'react';
import { t, type Key } from '../i18n';
import type { ChildRel } from '../model/types';
import type { RelKind } from '../model/actions';
import { displayName, getIndex, partnerOf, unionColor } from '../model/relations';
import { useDoc } from '../model/store';
import { Avatar, Modal, PersonPicker } from './ui';
import { IconPlus } from './icons';

export interface PendingLink {
  id: string;
  /** parentela della NUOVA persona rispetto a `anchor` */
  kind: Exclude<RelKind, 'free'>;
  anchor?: string;
  union?: string;
  rel: ChildRel;
}

const KINDS: [PendingLink['kind'], Key][] = [
  ['child', 'linkChildOf'], ['father', 'linkFatherOf'], ['mother', 'linkMotherOf'], ['spouse', 'linkSpouseOf'], ['sibling', 'linkSiblingOf'],
];

let n = 0;
export const newLink = (): PendingLink => ({ id: `l${n++}`, kind: 'child', rel: 'bio' });

/** Elenco dei collegamenti della nuova persona con persone già presenti. */
export function LinksEditor({ links, onChange, onAnchorPicked }: {
  links: PendingLink[]; onChange: (l: PendingLink[]) => void; onAnchorPicked: (l: PendingLink) => void;
}) {
  const doc = useDoc();
  const idx = getIndex(doc);
  const [picking, setPicking] = useState<string | null>(null);
  const upd = (id: string, patch: Partial<PendingLink>) => {
    const next = links.map((l) => (l.id === id ? { ...l, ...patch } : l));
    onChange(next);
    return next.find((l) => l.id === id)!;
  };
  const defaultUnion = (anchor: string) =>
    (idx.unionsOf.get(anchor) ?? []).filter((u) => u.partners.length === 2).at(-1)?.id ?? '';

  return (
    <div className="subcard">
      <div className="subcard-head">{t('linksTitle')}</div>
      {links.map((l) => {
        const a = l.anchor ? doc.persons[l.anchor] : undefined;
        const unions = l.anchor ? idx.unionsOf.get(l.anchor) ?? [] : [];
        return (
          <div key={l.id} className="linkedit">
            <div className="linkedit-row">
              <select className="input" value={l.kind} aria-label={t('linksTitle')}
                onChange={(e) => {
                  const kind = e.target.value as PendingLink['kind'];
                  const nl = upd(l.id, { kind, union: kind === 'child' && l.anchor ? defaultUnion(l.anchor) : undefined });
                  if (nl.anchor) onAnchorPicked(nl);
                }}>
                {KINDS.map(([k, key]) => <option key={k} value={k}>{t(key)}</option>)}
              </select>
              <button type="button" className="btn pickbtn" onClick={() => setPicking(l.id)}>
                {a ? <><Avatar person={a} size="mini" /><span>{displayName(a, t('unnamed'))}</span></> : <span className="hint">{t('pickPerson')}…</span>}
              </button>
              {links.length > 1 && <button type="button" className="btn small ghost" aria-label={t('delete')} onClick={() => onChange(links.filter((x) => x.id !== l.id))}>✕</button>}
            </div>
            {l.kind === 'child' && unions.length > 0 && (
              <select className="input" value={l.union ?? ''} onChange={(e) => upd(l.id, { union: e.target.value })} aria-label={t('chooseUnion')}>
                {unions.map((u, i) => {
                  const o = partnerOf(u, l.anchor!);
                  return <option key={u.id} value={u.id}>{t('unionN', { n: i + 1 })}: {o ? displayName(doc.persons[o], t('unnamed')) : t('noPartner')}</option>;
                })}
                {!unions.some((u) => u.partners.length === 1) && <option value="">{t('noPartner')}</option>}
              </select>
            )}
            {l.kind !== 'spouse' && l.anchor && (
              <select className="input" value={l.rel} onChange={(e) => upd(l.id, { rel: e.target.value as ChildRel })} aria-label={t('childRel')}>
                <option value="bio">{t('relBio')}</option>
                <option value="adopted">{t('relAdopted')}</option>
                <option value="foster">{t('relFoster')}</option>
                <option value="step">{t('relStep')}</option>
              </select>
            )}
            {l.kind === 'child' && l.union && (
              <span className="hint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="dot" style={{ background: unionColor(idx, doc.unions[l.union]) }} />{t('unionColorHint')}
              </span>
            )}
          </div>
        );
      })}
      <button type="button" className="btn small" onClick={() => onChange([...links, newLink()])}><IconPlus />{t('addLink')}</button>
      {picking && (
        <Modal title={t('pickPerson')} onClose={() => setPicking(null)}>
          <PersonPicker onPick={(id) => {
            const cur = links.find((x) => x.id === picking)!;
            const nl = upd(picking, { anchor: id, union: cur.kind === 'child' ? defaultUnion(id) : undefined });
            setPicking(null);
            onAnchorPicked(nl);
          }} />
        </Modal>
      )}
    </div>
  );
}
