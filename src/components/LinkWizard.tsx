import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t, useLang, type Key } from '../i18n';
import { commit, getDoc, useDoc } from '../model/store';
import type { Person, TreeDoc } from '../model/types';
import { displayName } from '../model/relations';
import { formatDate } from '../model/dates';
import { storeFile } from '../model/media';
import { clearLinkDraft, loadLinkDraft, saveLinkDraft, type LinkDraft } from '../model/db';
import { readTreeFile, type TreeFile } from '../gedcom/files';
import {
  anchorSuggestions, applyPlan, buildPlan, isEmptyPlan, knownFrom, linkKey, mediaToStore, newSession, proposals,
  relatives, summarize, type FieldKey, type Kind, type Plan, type PlanItem, type Proposal, type Session,
} from '../link/link';
import { Avatar, lifeSpan, Modal, PersonPicker } from './ui';
import { IconUpload } from './icons';

type Step = 'resume' | 'file' | 'summary' | 'anchor' | 'review' | 'conflicts' | 'preview' | 'done';

const FIELD_LABEL: Record<FieldKey, Key | [Key, Key]> = {
  sex: 'sex', given: 'given', surname: 'surname', birthSurname: 'birthSurname', marriedSurname: 'marriedSurname', nickname: 'nickname',
  title: 'title', occupation: 'occupation', 'birth.date': 'birthDate', 'birth.place': 'birthPlace', 'death.date': 'deathDate',
  'death.place': 'deathPlace', 'death.cause': 'deathCause', 'baptism.date': ['baptism', 'date'], 'baptism.place': ['baptism', 'place'],
  'baptism.parish': ['baptism', 'parish'], 'burial.date': ['burial', 'date'], 'burial.place': ['burial', 'place'],
  'burial.cemetery': ['burial', 'cemetery'], 'burial.gps': ['burial', 'openMap'],
};
const fieldLabel = (f: FieldKey) => { const k = FIELD_LABEL[f]; return Array.isArray(k) ? `${t(k[0])} · ${t(k[1])}` : t(k); };

function fmtValue(f: string, v: unknown, lang: 'it' | 'de'): string {
  if (v === undefined || v === null || v === '') return '—';
  if (f.endsWith('.date') || f === 'start' || f === 'end') {
    const g = (v as { date?: unknown }).date ?? v;
    const place = (v as { place?: string }).place;
    return [formatDate(g as never, lang), place].filter(Boolean).join(' · ') || '—';
  }
  if (f === 'sex') return v === 'M' ? t('male') : v === 'F' ? t('female') : t('unknown');
  if (f === 'burial.gps') { const g = v as { lat: number; lon: number }; return `${g.lat}, ${g.lon}`; }
  return String(v);
}

function relLabel(kind: Kind, sex: Person['sex']): string {
  const k: Record<Kind, [Key, Key, Key]> = {
    parent: ['relFather', 'relMother', 'relParent'], spouse: ['relHusband', 'relWife', 'relSpouse'],
    child: ['relSon', 'relDaughter', 'relChild'], sibling: ['relBrother', 'relSister', 'relSibling'],
  };
  return t(k[kind][sex === 'M' ? 0 : sex === 'F' ? 1 : 2]);
}

const fmtDay = (ms: number) => { const d = new Date(ms); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };

/** Procedura guidata "Collega l'albero di un parente". */
export function LinkWizard({ onClose, toast }: { onClose: () => void; toast: (s: string) => void }) {
  const lang = useLang();
  const mine = useDoc();
  const [step, setStep] = useState<Step>('file');
  const [draft, setDraft] = useState<LinkDraft>();
  const [file, setFile] = useState<{ blob: Blob; name: string }>();
  const [tf, setTf] = useState<TreeFile>();
  const [relName, setRelName] = useState('');
  const [s, setS] = useState<Session>();
  const [history, setHistory] = useState<Session[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ p: number; l: number; d: number; m: number; r: number; later: number }>();
  const appliedRef = useRef(false);

  // procedura in sospeso?
  useEffect(() => {
    loadLinkDraft().then((d) => { if (d) { setDraft(d); setStep('resume'); } }).catch(() => {});
  }, []);

  // salva lo stato in corso, per poterlo riprendere
  useEffect(() => {
    if (!file || !s || !tf || step === 'done' || step === 'resume' || appliedRef.current) return;
    saveLinkDraft({ file: file.blob, fileName: file.name, relName, step, session: s, at: Date.now() }).catch(() => {});
  }, [file, s, tf, step, relName]);

  const theirs = tf?.doc;
  const link = s ? mine.links?.[s.key] : undefined;
  const known = useMemo(() => (theirs && s ? knownFrom(mine, theirs, mine.links?.[s.key]) : undefined), [mine, theirs, s?.key]);
  const props = useMemo(() => (theirs && s && known ? proposals(mine, theirs, s, known) : []), [mine, theirs, s, known]);
  const plan = useMemo(() => (theirs && s && known && (step === 'conflicts' || step === 'preview')
    ? buildPlan(mine, theirs, s, known, link, new Set(tf!.media.keys())) : undefined), [mine, theirs, s, known, link, step, tf]);

  const read = async (blob: Blob, name: string) => {
    setBusy(true); setError(undefined);
    try {
      const r = await readTreeFile(blob, { foreignIds: true });
      if (r.doc.treeId && r.doc.treeId === getDoc().treeId) { setError(t('linkSameTree')); return null; }
      setFile({ blob, name }); setTf(r);
      return r;
    } catch (e) {
      setError(t('linkFileError', { e: (e as Error).message }));
      return null;
    } finally { setBusy(false); }
  };

  const onFile = async (f?: File) => {
    if (!f) return;
    const r = await read(f, f.name);
    if (!r) return;
    const prevLink = r.doc.treeId ? getDoc().links?.[r.doc.treeId] : undefined;
    setRelName(prevLink?.name || r.doc.owner || '');
  };

  const resume = async () => {
    if (!draft) return;
    const r = await read(draft.file, draft.fileName);
    if (!r) { setStep('file'); return; }
    setRelName(draft.relName);
    setS(draft.session as Session);
    setStep(draft.step as Step);
  };
  const restart = () => { clearLinkDraft().catch(() => {}); setDraft(undefined); setStep('file'); };

  const update = (f: (x: Session) => Session) => { if (!s) return; setHistory((h) => [...h, s]); setS(f(s)); };
  const undoChoice = () => { const h = [...history]; const prev = h.pop(); if (prev) { setHistory(h); setS(prev); } };

  const start = () => {
    if (!theirs) return;
    const key = linkKey(theirs, relName);
    const prev = getDoc().links?.[key];
    setS(newSession(key, relName.trim() || prev?.name || ''));
    setStep('summary');
  };

  const afterSummary = () => {
    if (!theirs || !s || !known) return;
    if (!Object.keys(mine.persons).length) { setStep('preview'); return; }
    const matched = known.known.size + Object.keys(s.pairs).length;
    setStep(matched ? 'review' : 'anchor');
  };

  const nextAfterReview = () => setStep('conflicts');

  const apply = async () => {
    if (!theirs || !s || !known || !plan || !tf) return;
    setBusy(true);
    try {
      for (const id of mediaToStore(theirs, plan)) {
        const m = tf.media.get(id);
        if (m) await storeFile(m.blob, m.name, m.blob.type.startsWith('image/'), id);
      }
      const cur = getDoc();
      const k = knownFrom(cur, theirs, cur.links?.[s.key]);
      const p = buildPlan(cur, theirs, s, k, cur.links?.[s.key], new Set(tf.media.keys()));
      const next = applyPlan(cur, theirs, s, k, p);
      appliedRef.current = true;
      commit(next);
      await clearLinkDraft().catch(() => {});
      const inc = p.items.filter((i) => !i.excluded);
      setResult({
        p: p.added.size, l: Object.keys(s.pairs).length,
        d: inc.filter((i) => ['fill', 'list', 'ufill', 'note', 'sources'].includes(i.kind)).length + p.conflicts.filter((c) => s.choices[c.key] === 'theirs').length,
        m: inc.filter((i) => i.kind === 'media').length, r: inc.filter((i) => i.kind === 'union' || i.kind === 'child').length, later: p.later.length,
      });
      setStep('done');
    } finally { setBusy(false); }
  };

  const close = () => {
    if (file && s && step !== 'done' && step !== 'resume' && !appliedRef.current) toast(t('linkSaved'));
    onClose();
  };

  /** "Indietro" dopo la revisione: torna all'ultima decisione presa (annullandola), o al riepilogo. */
  const goBack = () => { if (history.length) { undoChoice(); setStep('review'); } else setStep('summary'); };

  const name = s?.relName || relName;
  const nameMine = (id: string) => displayName(mine.persons[id], t('unnamed'));

  /* ---------- pulsanti in basso ---------- */
  let footer: ReactNode;
  if (step === 'file') footer = <><span style={{ flex: 1 }} /><button className="btn primary" disabled={!tf || !relName.trim() || busy} onClick={start}>{t('linkNext')}</button></>;
  else if (step === 'summary') footer = <><button className="btn" onClick={() => setStep('file')}>{t('back')}</button><span style={{ flex: 1 }} /><button className="btn primary" onClick={afterSummary}>{t('linkNext')}</button></>;
  else if (step === 'anchor') footer = <><button className="btn" onClick={() => setStep('summary')}>{t('back')}</button><span style={{ flex: 1 }} /><button className="btn" onClick={() => setStep(props.length ? 'review' : 'conflicts')}>{t('linkAnchorNone')}</button></>;
  else if (step === 'review') footer = <><button className="btn" disabled={!history.length} onClick={undoChoice}>{t('linkUndo')}</button><span style={{ flex: 1 }} />
    {props.length > 1 && <button className="btn ghost" onClick={() => { update((x) => ({ ...x, later: [...x.later, ...props.map((p) => p.their)] })); nextAfterReview(); }}>{t('linkLaterAll', { n: props.length })}</button>}</>;
  else if (step === 'conflicts') footer = <><button className="btn" onClick={goBack}>{t('back')}</button><span style={{ flex: 1 }} /><button className="btn primary" onClick={() => setStep('preview')}>{t('linkNext')}</button></>;
  else if (step === 'preview') footer = plan && s && isEmptyPlan(plan, s)
    ? <><span style={{ flex: 1 }} /><button className="btn primary" onClick={() => { clearLinkDraft().catch(() => {}); appliedRef.current = true; onClose(); }}>{t('close')}</button></>
    : <><button className="btn" onClick={() => (plan?.conflicts.length ? setStep('conflicts') : goBack())}>{t('back')}</button><span style={{ flex: 1 }} /><button className="btn primary" disabled={busy} onClick={apply}>{busy ? t('working') : t('linkApply')}</button></>;
  else if (step === 'done') footer = <><span style={{ flex: 1 }} /><button className="btn primary" onClick={onClose}>{t('close')}</button></>;

  // nella revisione, finite le proposte si passa ai dati in contrasto
  useEffect(() => { if (step === 'review' && s && !props.length) setStep('conflicts'); }, [step, props.length, s]);
  useEffect(() => { if (step === 'conflicts' && plan && !plan.conflicts.length) setStep('preview'); }, [step, plan]);

  return (
    <Modal wide title={t('linkTitle')} onClose={close} footer={footer}>
      {error && <div className="notice warn" role="alert" style={{ marginBottom: 12 }}><span>{error}</span></div>}

      {step === 'resume' && draft && (<>
        <p style={{ marginTop: 0 }}>{t('linkResume', { name: draft.relName })}</p>
        <div className="stack">
          <button className="btn primary" disabled={busy} onClick={resume}>{t('linkResumeBtn')}</button>
          <button className="btn" onClick={restart}>{t('linkRestart')}</button>
        </div>
      </>)}

      {step === 'file' && (<>
        <p className="hint" style={{ marginTop: 0, fontSize: 14 }}>{t('linkFileIntro')}</p>
        <label className={`btn${busy ? ' disabled' : ''}`} style={{ position: 'relative', width: '100%', marginBottom: 12 }}>
          <IconUpload />{busy ? t('linkReading') : file ? file.name : t('linkChooseFile')}
          <input type="file" accept=".ged,.gdz,.zip,.gedzip,.json,.txt,application/zip,application/json,text/plain" disabled={busy}
            style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
            onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {tf && (
          <div className="field">
            <label htmlFor="relname">{t('linkRelName')}</label>
            <input id="relname" className="input" value={relName} onChange={(e) => setRelName(e.target.value)} autoFocus={!relName} />
          </div>
        )}
      </>)}

      {step === 'summary' && theirs && s && known && <SummaryStep mine={mine} theirs={theirs} s={s} known={known} name={name} />}

      {step === 'anchor' && theirs && s && known && (
        <AnchorStep mine={mine} theirs={theirs} s={s} known={known} name={name}
          onPair={(t0, m0) => { update((x) => ({ ...x, pairs: { ...x.pairs, [t0]: m0 } })); setStep('review'); }} />
      )}

      {step === 'review' && theirs && s && props[0] && (
        <ReviewStep key={props[0].their + props[0].mine} p={props[0]} remaining={props.length} mine={mine} theirs={theirs} name={name}
          onSame={() => update((x) => ({ ...x, pairs: { ...x.pairs, [props[0].their]: props[0].mine } }))}
          onDifferent={() => update((x) => ({ ...x, rejected: [...x.rejected, `${props[0].their}|${props[0].mine}`] }))}
          onLater={() => update((x) => ({ ...x, later: [...x.later, props[0].their] }))} />
      )}

      {step === 'conflicts' && plan && s && theirs && (<>
        <p className="hint" style={{ marginTop: 0, fontSize: 14 }}>{t('linkConflictsIntro')}</p>
        {[...new Set(plan.conflicts.map((c) => c.mine))].map((m) => (
          <div className="subcard" key={m}>
            <div className="subcard-head">{nameMine(m)}</div>
            {plan.conflicts.filter((c) => c.mine === m).map((c) => {
              const theirsChosen = s.choices[c.key] === 'theirs';
              const choose = (v: 'mine' | 'theirs') => setS({ ...s, choices: { ...s.choices, [c.key]: v } });
              return (
                <div key={c.key} className="conflictrow" style={{ marginBottom: 8 }}>
                  <span className="cf-label">{fieldLabel(c.field)}</span>
                  <div className="seg">
                    <button className={!theirsChosen ? 'on' : ''} onClick={() => choose('mine')}>{t('linkMine')}: {fmtValue(c.field, c.mineVal, lang)}</button>
                    <button className={theirsChosen ? 'on' : ''} onClick={() => choose('theirs')}>{t('linkTheirs', { name })}: {fmtValue(c.field, c.theirVal, lang)}</button>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </>)}

      {step === 'preview' && plan && s && theirs && (
        <PreviewStep plan={plan} s={s} mine={mine} theirs={theirs} name={name} lang={lang} mediaName={(id) => tf?.media.get(id)?.name ?? ''}
          onToggle={(key) => setS({ ...s, excluded: s.excluded.includes(key) ? s.excluded.filter((x) => x !== key) : [...s.excluded, key] })} />
      )}

      {step === 'done' && result && (<>
        <h3 style={{ marginTop: 0 }}>{t('linkDone')}</h3>
        <p>{t('linkDoneText', { p: result.p, l: result.l, d: result.d, m: result.m, r: result.r })}</p>
        {result.later > 0 && <p className="hint">{t('linkLaterInfo', { n: result.later })}</p>}
        <p className="hint">{t('linkDoneUndo')}</p>
      </>)}
    </Modal>
  );
}

/* ---------- passi ---------- */

function SummaryStep({ mine, theirs, s, known, name }: { mine: TreeDoc; theirs: TreeDoc; s: Session; known: ReturnType<typeof knownFrom>; name: string }) {
  const sum = summarize(mine, theirs, s, known);
  return (<>
    <p style={{ marginTop: 0 }}>{t('linkSummary', { name, n: sum.total })}</p>
    <ul className="linksum">
      <li><b>{t('linkSumLinked', { n: sum.linked })}</b></li>
      <li><b>{t('linkSumCheck', { n: sum.toCheck })}</b></li>
      <li><b>{t('linkSumNew', { n: sum.fresh })}</b></li>
      {sum.skipped > 0 && <li>{t('linkSumSkipped', { n: sum.skipped })}</li>}
    </ul>
    {!Object.keys(mine.persons).length && <p className="hint">{t('linkEmptyMine')}</p>}
  </>);
}

function PersonLine({ p }: { p?: Person; doc?: TreeDoc }) {
  const lang = useLang();
  if (!p) return <span>—</span>;
  return (
    <span className="pline">
      <Avatar person={p} size="mini" />
      <span><b>{displayName(p, t('unnamed'))}</b> <span className="hint">{lifeSpan(p, lang)}</span></span>
    </span>
  );
}

function AnchorStep({ mine, theirs, s, known, name, onPair }: {
  mine: TreeDoc; theirs: TreeDoc; s: Session; known: ReturnType<typeof knownFrom>; name: string; onPair: (t0: string, m0: string) => void;
}) {
  const sugg = useMemo(() => anchorSuggestions(mine, theirs, s, known), [mine, theirs, s, known]);
  const [their, setTheir] = useState<string>();
  const [manual, setManual] = useState(!sugg.length);
  const [myPick, setMyPick] = useState<string>();
  return (<>
    {sugg.length > 0 && <p style={{ marginTop: 0 }}>{t('linkAnchorIntro')}</p>}
    {sugg.map((p) => (
      <div className="subcard anchor" key={p.their + p.mine}>
        <div className="anchor-pair">
          <div><span className="label">{t('linkLeft', { name })}</span><PersonLine p={theirs.persons[p.their]} doc={theirs} /></div>
          <div><span className="label">{t('linkRight')}</span><PersonLine p={mine.persons[p.mine]} doc={mine} /></div>
        </div>
        <button className="btn primary small" onClick={() => onPair(p.their, p.mine)}>{t('linkAnchorYes')}</button>
      </div>
    ))}
    {!manual ? <button className="btn small" style={{ marginTop: 4 }} onClick={() => setManual(true)}>{t('linkAnchorManual')}</button> : (
      <div className="subcard">
        <div className="field">
          <label>{t('linkTheirPerson', { name })}</label>
          {their ? (
            <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => setTheir(undefined)}><PersonLine p={theirs.persons[their]} doc={theirs} /></button>
          ) : <PersonPicker autoFocus={false} doc={theirs} onPick={setTheir} />}
        </div>
        <div className="field">
          <label>{t('linkMyPerson')}</label>
          {myPick ? (
            <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => setMyPick(undefined)}><PersonLine p={mine.persons[myPick]} doc={mine} /></button>
          ) : <PersonPicker autoFocus={false} onPick={setMyPick} />}
        </div>
        <button className="btn primary" disabled={!their || !myPick} onClick={() => onPair(their!, myPick!)}>{t('linkAnchorLink')}</button>
      </div>
    )}
  </>);
}

function names(doc: TreeDoc, id: string, kind: Kind): string {
  return relatives(doc, id).filter((r) => r.kind === kind).map((r) => displayName(doc.persons[r.id], '?')).join(', ');
}

function ReviewStep({ p, remaining, mine, theirs, name, onSame, onDifferent, onLater }: {
  p: Proposal; remaining: number; mine: TreeDoc; theirs: TreeDoc; name: string; onSame: () => void; onDifferent: () => void; onLater: () => void;
}) {
  const lang = useLang();
  const a = theirs.persons[p.their], b = mine.persons[p.mine];
  const ev = (x: Person, k: 'birth' | 'death') => [formatDate(x[k]?.date, lang), x[k]?.place].filter(Boolean).join(' · ');
  // evidenziato solo quando entrambi gli alberi hanno il dato e dicono cose diverse
  const differs = (x?: string, y?: string) => !!x && !!y && x.toLowerCase().trim() !== y.toLowerCase().trim();
  const evDiff = (k: 'birth' | 'death') => differs(formatDate(a[k]?.date, lang), formatDate(b[k]?.date, lang)) || differs(a[k]?.place, b[k]?.place);
  const rows: [string, string, string, boolean][] = [
    [t('given'), a.given, b.given, differs(a.given, b.given)],
    [t('surname'), a.surname, b.surname, differs(a.surname, b.surname)],
    [t('birthSurname'), a.birthSurname ?? '', b.birthSurname ?? '', differs(a.birthSurname, b.birthSurname)],
    [t('sex'), a.sex === 'U' ? '' : fmtValue('sex', a.sex, lang), b.sex === 'U' ? '' : fmtValue('sex', b.sex, lang), a.sex !== 'U' && b.sex !== 'U' && a.sex !== b.sex],
    [t('birth'), ev(a, 'birth'), ev(b, 'birth'), evDiff('birth')],
    [t('death'), ev(a, 'death'), ev(b, 'death'), evDiff('death')],
    [t('rowParents'), names(theirs, a.id, 'parent'), names(mine, b.id, 'parent'), false],
    [t('rowSpouses'), names(theirs, a.id, 'spouse'), names(mine, b.id, 'spouse'), false],
    [t('rowChildren'), names(theirs, a.id, 'child'), names(mine, b.id, 'child'), false],
  ];
  const via = p.via ? t('linkVia', { rel: relLabel(p.via.kind, a.sex), name: displayName(mine.persons[p.via.mine], '?') }) : t('linkViaName');
  return (<>
    <div className="review-head">
      <h3 style={{ margin: 0 }}>{t('linkReviewTitle')}</h3>
      <span className="hint">{t('linkRemaining', { n: remaining })}</span>
    </div>
    <p className="hint" style={{ marginTop: 4 }}>{via}</p>
    <table className="compare">
      <thead><tr><th /><th>{t('linkLeft', { name })}</th><th>{t('linkRight')}</th></tr></thead>
      <tbody>
        {rows.filter(([, x, y]) => x || y).map(([label, x, y, diff]) => (
          <tr key={label} className={diff ? 'diff' : ''}>
            <th scope="row">{label}</th><td>{x || '—'}</td><td>{y || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <div className="review-actions">
      <button className="btn primary" onClick={onSame}>{t('linkSame')}</button>
      <button className="btn" onClick={onDifferent}>{t('linkDifferent')}</button>
      <button className="btn" onClick={onLater}>{t('linkLater')}</button>
    </div>
  </>);
}

function PreviewStep({ plan, s, mine, theirs, name, lang, onToggle, mediaName }: {
  plan: Plan; s: Session; mine: TreeDoc; theirs: TreeDoc; name: string; lang: 'it' | 'de'; onToggle: (key: string) => void; mediaName: (id: string) => string;
}) {
  const short = (x: string) => (x.length > 60 ? x.slice(0, 57).trimEnd() + '…' : x).replace(/\s*\n\s*/g, ' · ');
  const back = new Map([...plan.added].map(([th, m]) => [m, th]));
  const personName = (id: string) => mine.persons[id] ? displayName(mine.persons[id], '?') : displayName(theirs.persons[back.get(id) ?? ''], '?');
  const label = (it: PlanItem): ReactNode => {
    const who = it.mine ? displayName(mine.persons[it.mine], '?') : '';
    switch (it.kind) {
      case 'person': { const p = theirs.persons[it.their]; return <><b>{displayName(p, t('unnamed'))}</b> <span className="hint">{lifeSpan(p, lang)}</span></>; }
      case 'fill': return <>{who}: {fieldLabel(it.field as FieldKey)} <b>{fmtValue(it.field!, it.value, lang)}</b></>;
      case 'note': return <>{who}: {t('itemNote')} <span className="hint">«{short(String(it.value))}»</span></>;
      case 'sources': return <>{who}: {t('itemSources')} <span className="hint">«{short(String(it.value))}»</span></>;
      case 'media': return <>{who}: {t(it.field === 'photos' ? 'itemPhoto' : 'itemDoc')} <span className="hint">{mediaName(it.mediaId!)}</span></>;
      case 'list': { const e = it.value as { label?: string; date?: never; place?: string }; return <>{who}: {t(it.field === 'residences' ? 'itemResidence' : 'itemEvent')} {[e.label, formatDate(e.date, lang), e.place].filter(Boolean).join(' · ')}</>; }
      case 'union': {
        const [a, b] = it.partners!;
        const kids = theirs.unions[it.their].children.map((c) => displayName(theirs.persons[c.id], '?')).join(', ');
        return <>{b ? t('itemUnion', { a: personName(a), b: personName(b) }) : t('itemSingle', { a: personName(a) })}{kids && <span className="hint"> · {t('rowChildren')}: {kids}</span>}</>;
      }
      case 'child': return t('itemChild', { c: personName(it.child!.id), p: it.partners!.map(personName).join(' e ') });
      case 'ufill': return t('itemUfill', { p: it.partners!.map(personName).join(' e '), f: fmtValue(it.field!, it.value, lang) });
    }
  };
  const groups: [Key, PlanItem['kind'][]][] = [
    ['grpPersons', ['person']], ['grpData', ['fill', 'list', 'ufill']], ['grpMedia', ['media']], ['grpNotes', ['note', 'sources']], ['grpLinks', ['union', 'child']],
  ];
  const chosen = plan.conflicts.filter((c) => s.choices[c.key] === 'theirs');
  if (isEmptyPlan(plan, s)) return (<>
    <p style={{ marginTop: 0 }}>{t('linkNothing', { name })}</p>
    {plan.later.length > 0 && <p className="hint">{t('linkLaterInfo', { n: plan.later.length })}</p>}
  </>);
  return (<>
    <p className="hint" style={{ marginTop: 0, fontSize: 14 }}>{t('linkPreviewIntro')}</p>
    {groups.map(([g, kinds]) => {
      const list = plan.items.filter((i) => kinds.includes(i.kind));
      if (!list.length) return null;
      return (
        <div className="subcard" key={g}>
          <div className="subcard-head">{t(g)} <span className="hint">({list.filter((i) => !i.excluded).length})</span></div>
          {list.map((it) => (
            <label key={it.key} className="checkrow" style={{ margin: '6px 0' }}>
              <input type="checkbox" checked={!it.excluded} onChange={() => onToggle(it.key)} />
              <span>{label(it)}</span>
            </label>
          ))}
        </div>
      );
    })}
    {chosen.length > 0 && (
      <div className="subcard">
        <div className="subcard-head">{t('grpConflicts', { name })}</div>
        {chosen.map((c) => <div key={c.key} style={{ margin: '6px 0' }}>{displayName(mine.persons[c.mine], '?')}: {fieldLabel(c.field)} <b>{fmtValue(c.field, c.theirVal, lang)}</b></div>)}
      </div>
    )}
    {plan.later.length > 0 && <p className="hint">{t('linkLaterInfo', { n: plan.later.length })}</p>}
  </>);
}

/** Elenco dei parenti collegati, per il pannello Dati. */
export function LinkedTrees() {
  useLang();
  const doc = useDoc();
  const list = Object.values(doc.links ?? {}).sort((a, b) => b.lastImport - a.lastImport);
  if (!list.length) return null;
  return (
    <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
      {list.map((l) => (
        <li key={l.treeId}>{t('linkedTree', { name: l.name, n: Object.values(l.persons).filter((e) => e.status !== 'skipped').length, d: fmtDay(l.lastImport) })}</li>
      ))}
    </ul>
  );
}

