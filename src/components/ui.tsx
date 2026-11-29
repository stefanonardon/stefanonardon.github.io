import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t, useLang } from '../i18n';
import type { DateQual, GenDate, Person, TreeDoc } from '../model/types';
import { formatDate, formatDateShort, formatPartial, parsePartial } from '../model/dates';
import { primaryPhotoOf, useMediaUrl } from '../model/media';
import { SEX_COLORS, displayName, searchPersons } from '../model/relations';
import { useDoc } from '../model/store';
import { IconCamera, IconClose, IconImage, IconSearch } from './icons';

export function Modal(props: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; dialog?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [props.onClose]);
  return (
    <div className="modal-back" onPointerDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className={`modal${props.wide ? ' wide' : ''}${props.dialog ? ' dialog' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{props.title}</h2>
          <button className="icon-btn" onClick={props.onClose} aria-label={t('close')}><IconClose /></button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

export function Confirm(props: { text: string; title?: string; okLabel?: string; danger?: boolean; onOk: () => void; onCancel: () => void; extra?: ReactNode }) {
  return (
    <Modal dialog title={props.title ?? t('confirm')} onClose={props.onCancel}
      footer={<>
        <button className="btn grow" onClick={props.onCancel}>{t('cancel')}</button>
        {props.extra}
        <button className={`btn grow ${props.danger ? 'danger' : 'primary'}`} onClick={props.onOk}>{props.okLabel ?? t('confirm')}</button>
      </>}>
      <p style={{ margin: 0, lineHeight: 1.5 }}>{props.text}</p>
    </Modal>
  );
}

export function initials(p?: Person) {
  if (!p) return '?';
  return ((p.given?.[0] ?? '') + (p.surname?.[0] ?? '')).toUpperCase() || '?';
}

export function Avatar({ person, size = 'big' }: { person?: Person; size?: 'big' | 'mini' }) {
  const url = useMediaUrl(person ? primaryPhotoOf(person) : undefined, true);
  const c = SEX_COLORS[person?.sex ?? 'U'];
  return (
    <div className={size === 'big' ? 'avatar' : 'mini-av'} style={{ borderColor: c.stroke, background: c.fill, color: c.strong }}>
      {url ? <img src={url} alt="" /> : initials(person)}
    </div>
  );
}

export function lifeSpan(p: Person, lang: 'it' | 'de', full = false): string {
  const b = full ? formatDate(p.birth?.date, lang) : formatDateShort(p.birth?.date, lang);
  const d = full ? formatDate(p.death?.date, lang) : formatDateShort(p.death?.date, lang);
  if (!b && !d) return '';
  if (full) return [b && `* ${b}${p.birth?.place ? ` · ${p.birth.place}` : ''}`, d && `† ${d}${p.death?.place ? ` · ${p.death.place}` : ''}`].filter(Boolean).join('\n');
  return `${b || '?'} – ${d || (p.living === false ? '?' : '')}`.replace(/ – $/, '');
}

const QUALS: { q: DateQual; k: 'qExact' | 'qAbout' | 'qBefore' | 'qAfter' | 'qBetween' }[] = [
  { q: 'exact', k: 'qExact' }, { q: 'about', k: 'qAbout' }, { q: 'before', k: 'qBefore' }, { q: 'after', k: 'qAfter' }, { q: 'between', k: 'qBetween' },
];

export function DateInput({ value, onChange, label, info }: { value?: GenDate; onChange: (g: GenDate | undefined) => void; label?: string; info?: ReactNode }) {
  useLang();
  const [q, setQ] = useState<DateQual>(value?.q ?? 'exact');
  const [a, setA] = useState(formatPartial(value?.a));
  const [b, setB] = useState(formatPartial(value?.b));
  const [badA, setBadA] = useState(false);
  const [badB, setBadB] = useState(false);
  const last = useRef(value);
  // aggiorna se il valore cambia dall'esterno (es. Annulla)
  useEffect(() => {
    if (value === last.current) return;
    last.current = value;
    setQ(value?.q ?? 'exact'); setA(formatPartial(value?.a)); setB(formatPartial(value?.b));
  }, [value]);

  const emit = (nq: DateQual, na: string, nb: string) => {
    const pa = parsePartial(na);
    const pb = parsePartial(nb);
    setBadA(!!na.trim() && !pa);
    setBadB(nq === 'between' && !!nb.trim() && !pb);
    if (na.trim() && !pa) return;
    const g: GenDate | undefined = pa ? { q: nq, a: pa, ...(nq === 'between' && pb ? { b: pb } : {}) } : undefined;
    last.current = g;
    onChange(g);
  };
  return (
    <div className="field">
      {label && <label>{label}{info}</label>}
      <div className="dateinput">
        <select className="input" value={q} onChange={(e) => { const nq = e.target.value as DateQual; setQ(nq); emit(nq, a, b); }}>
          {QUALS.map((x) => <option key={x.q} value={x.q}>{t(x.k)}</option>)}
        </select>
        <input className={`input${badA ? ' bad' : ''}`} inputMode="numeric" placeholder={t('dateHint')} value={a}
          onChange={(e) => { setA(e.target.value); emit(q, e.target.value, b); }} />
        {q === 'between' && <>
          <span className="and">{t('and')}</span>
          <input className={`input${badB ? ' bad' : ''}`} inputMode="numeric" value={b} onChange={(e) => { setB(e.target.value); emit(q, a, e.target.value); }} />
        </>}
      </div>
      {(badA || badB) && <span className="err">{t('dateInvalid')}</span>}
    </div>
  );
}

export function TextField({ label, value, onChange, placeholder, autoFocus, list, info }: {
  label: string; value?: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; list?: string; info?: ReactNode;
}) {
  return (
    <div className="field">
      <label>{label}{info}</label>
      <input className="input" value={value ?? ''} placeholder={placeholder} autoFocus={autoFocus} list={list}
        onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Provenienza di un dato: una piccola "i" che, toccata, dice chi l'ha inserito e quando. */
export function ProvInfo({ p, k }: { p: { prov?: Record<string, { by: string; at: number }> }; k: string }) {
  useLang();
  const owner = useDoc().owner;
  const [open, setOpen] = useState(false);
  const e = p.prov?.[k];
  if (!e) return null;
  const d = new Date(e.at);
  const date = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  const text = t('provBy', { by: e.by || owner || t('provMe'), d: date });
  return (
    <span className="prov">
      <button type="button" className="prov-i" aria-label={text} title={text} aria-expanded={open} onClick={() => setOpen(!open)}>i</button>
      {open && <span className="prov-text">{text}</span>}
    </span>
  );
}

/** Elenco di luoghi già usati, per l'autocompletamento. */
export function PlacesDatalist() {
  const doc = useDoc();
  const places = useMemo(() => {
    const s = new Set<string>();
    const add = (x?: string) => { if (x?.trim()) s.add(x.trim()); };
    for (const p of Object.values(doc.persons)) {
      add(p.birth?.place); add(p.death?.place); add(p.baptism?.place); add(p.burial?.place);
      p.residences?.forEach((r) => add(r.place)); p.events?.forEach((e) => add(e.place));
    }
    for (const u of Object.values(doc.unions)) { add(u.start?.place); add(u.end?.place); }
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [doc]);
  return <datalist id="places">{places.map((p) => <option key={p} value={p} />)}</datalist>;
}

export function SexPicker({ value, onChange }: { value: Person['sex']; onChange: (s: Person['sex']) => void }) {
  return (
    <div className="field">
      <label>{t('sex')}</label>
      <div className="seg">
        {(['M', 'F', 'U'] as const).map((s) => (
          <button key={s} type="button" className={value === s ? `on-${s}` : ''} onClick={() => onChange(s)}>
            <span className="dot" style={{ background: SEX_COLORS[s].stroke }} />
            {t(s === 'M' ? 'male' : s === 'F' ? 'female' : 'unknown')}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PersonRow({ p, onClick, right }: { p: Person; onClick?: () => void; right?: ReactNode }) {
  const lang = useLang();
  return (
    <button className="list-item" onClick={onClick}>
      <Avatar person={p} size="mini" />
      <div className="t">
        <div className="n">{displayName(p, t('unnamed'))}{p.nickname ? <span style={{ fontWeight: 400, color: 'var(--ink-2)' }}> «{p.nickname}»</span> : null}</div>
        <div className="s">{[lifeSpan(p, lang), p.birth?.place].filter(Boolean).join(' · ')}</div>
      </div>
      {right}
    </button>
  );
}

export function PersonPicker({ exclude, onPick, autoFocus = true, doc: other }: { exclude?: Set<string>; onPick: (id: string) => void; autoFocus?: boolean; doc?: TreeDoc }) {
  const mine = useDoc();
  const doc = other ?? mine;
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const r = searchPersons(doc, q).filter((p) => !exclude?.has(p.id));
    r.sort((a, b) => (a.surname || '').localeCompare(b.surname || '') || (a.given || '').localeCompare(b.given || ''));
    return r.slice(0, 80);
  }, [doc, q, exclude]);
  return (
    <div>
      <div style={{ position: 'relative' }}>
        <input className="input" style={{ paddingLeft: 36 }} placeholder={t('search')} value={q} autoFocus={autoFocus} onChange={(e) => setQ(e.target.value)} />
        <span style={{ position: 'absolute', left: 10, top: 10, width: 18, height: 18, color: 'var(--ink-2)' }}><IconSearch /></span>
      </div>
      <div className="picker-list">
        {results.length ? results.map((p) => <PersonRow key={p.id} p={p} onClick={() => onPick(p.id)} />) : <div style={{ padding: 14, color: 'var(--ink-2)' }}>{t('noResults')}</div>}
      </div>
    </div>
  );
}

/** Due pulsanti: scatta con la fotocamera o scegli dalla galleria. */
export function PhotoButtons({ onFiles, variant = 'btn', busy }: { onFiles: (files: File[]) => void; variant?: 'btn' | 'icon' | 'tile'; busy?: boolean }) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (f.length) onFiles(f);
  };
  const items = [
    { ref: cam, icon: <IconCamera />, label: t('takePhoto') },
    { ref: gal, icon: <IconImage />, label: t('choosePhoto') },
  ];
  return (<>
    {items.map((it, i) => variant === 'tile' ? (
      <button key={i} type="button" className="addtile" disabled={busy} onClick={() => it.ref.current?.click()}>{it.icon}{busy ? t('working') : it.label}</button>
    ) : variant === 'icon' ? (
      <button key={i} type="button" className="icon-btn" disabled={busy} title={it.label} aria-label={it.label} onClick={() => it.ref.current?.click()}>{it.icon}</button>
    ) : (
      <button key={i} type="button" className="btn small" disabled={busy} onClick={() => it.ref.current?.click()}>{it.icon}{it.label}</button>
    ))}
    <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
    <input ref={gal} type="file" accept="image/*" multiple hidden onChange={pick} />
  </>);
}
