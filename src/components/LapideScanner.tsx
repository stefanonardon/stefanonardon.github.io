import { useEffect, useMemo, useRef, useState } from 'react';
import { t, useLang, type Key } from '../i18n';
import { useDoc } from '../model/store';
import { displayName } from '../model/relations';
import { storeFile } from '../model/media';
import { aiErrorKey, getApiKey, readWithAI } from '../lapidi/ai';
import { readOnDevice } from '../lapidi/ocr';
import { applyLapide, candidates, conflictsWith, currentValue, foundValue, suggestLapide, type Decision, type Field } from '../lapidi/apply';
import { emptyFound, type FoundPerson, type ReadResult } from '../lapidi/types';
import { Avatar, lifeSpan, Modal, PhotoButtons, SexPicker, TextField } from './ui';
import { IconPlus, IconTrash } from './icons';

type Step = 'photo' | 'reading' | 'review';
type Gps = { lat: number; lon: number };

/** Riduce la foto (lato lungo max `max` px): 1600 per la lettura, 2000 per la copia da conservare. */
async function prepare(blob: Blob, max = 1600): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? blob), 'image/jpeg', 0.9));
  } catch { return blob; }
}

const FIELD_LABEL: Record<Field, Key> = {
  given: 'given', surname: 'surname', birthSurname: 'birthSurname', sex: 'sex',
  birthDate: 'birthDate', birthPlace: 'birthPlace', deathDate: 'deathDate', deathPlace: 'deathPlace',
};

export function LapideScanner({ onClose, onDone, openSettings }: { onClose: () => void; onDone: (ids: string[]) => void; openSettings: () => void }) {
  const lang = useLang();
  const doc = useDoc();
  const [step, setStep] = useState<Step>('photo');
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [cemetery, setCemetery] = useState('');
  const [useGps, setUseGps] = useState(true);
  const [gps, setGps] = useState<Gps>();
  const [gpsState, setGpsState] = useState<'idle' | 'wait' | 'ok' | 'no'>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<ReadResult>();
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [linkRel, setLinkRel] = useState(true);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController>();
  const hasKey = !!getApiKey();

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const askGps = () => {
    if (!navigator.geolocation) { setGpsState('no'); return; }
    setGpsState('wait');
    navigator.geolocation.getCurrentPosition(
      (p) => { setGps({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) }); setGpsState('ok'); },
      () => setGpsState('no'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const pick = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setError(undefined);
    if (useGps && gpsState !== 'ok') askGps();
  };

  const startDecisions = (r: ReadResult) => r.persons.map((p): Decision => {
    const c = candidates(doc, p);
    return { mode: c.length ? 'existing' : 'new', targetId: c[0]?.id, useLapide: {} };
  });

  const read = async (mode: 'device' | 'ai') => {
    if (!file) return;
    setStep('reading'); setProgress(0); setError(undefined);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const img = await prepare(file);
      const r = mode === 'ai' ? await readWithAI(img, ctl.signal) : await readOnDevice(img, setProgress, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!r.persons.length) r.persons.push(emptyFound());
      if (r.cemetery && !cemetery) setCemetery(r.cemetery);
      setResult(r);
      setDecisions(startDecisions(r));
      setStep('review');
    } catch (e) {
      if (ctl.signal.aborted) return;
      setError(mode === 'ai' ? t(aiErrorKey(e)) : t('ocrError'));
      setStep('photo');
    }
  };

  const manual = () => {
    const r: ReadResult = { persons: [emptyFound()], relations: [], epitaph: '', cemetery: '' };
    setResult(r); setDecisions(startDecisions(r)); setStep('review');
  };

  const updPerson = (i: number, patch: Partial<FoundPerson>) => setResult((r) => r && { ...r, persons: r.persons.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const updDecision = (i: number, patch: Partial<Decision>) => setDecisions((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = async () => {
    if (!result) return;
    setBusy(true);
    try {
      // si conserva una copia ridotta (lato lungo 2000 px): leggibile e non appesantisce il backup
      const photo = file ? await storeFile(await prepare(file, 2000), `Lapide${cemetery ? ' ' + cemetery : ''}.jpg`, true) : undefined;
      const now = new Date();
      const ids = applyLapide(result.persons, decisions, result.relations, {
        photoId: photo?.id, cemetery, gps: useGps ? gps : undefined, epitaph: result.epitaph, linkRelations: linkRel,
        stamp: `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`,
      });
      onDone(ids);
    } finally { setBusy(false); }
  };

  const relText = useMemo(() => {
    if (!result) return [];
    const name = (i: number) => [result.persons[i]?.given, result.persons[i]?.surname].filter(Boolean).join(' ') || `#${i + 1}`;
    return result.relations.map((r) => t(r.type === 'spouse' ? 'relSpouseText' : 'relParentText', { a: name(r.person), b: name(r.other) }));
  }, [result, lang]);

  return (
    <Modal wide title={t('lapideTitle')} onClose={() => { abort.current?.abort(); onClose(); }}
      footer={step === 'review' ? <>
        <button className="btn" onClick={() => setStep('photo')}>{t('back')}</button>
        <span style={{ flex: 1 }} />
        <button className="btn primary" disabled={busy || decisions.every((d) => d.mode === 'skip')} onClick={save}>{busy ? t('working') : t('lapideSave')}</button>
      </> : undefined}>

      {step === 'photo' && (<>
        <p className="hint" style={{ marginTop: 0 }}>{t('lapideIntro')}</p>
        {preview && <img src={preview} alt="" className="lapide-preview" />}
        <div className="panel-actions" style={{ marginTop: preview ? 10 : 0 }}>
          <PhotoButtons onFiles={pick} />
        </div>
        <label className="checkrow">
          <input type="checkbox" checked={useGps} onChange={(e) => { setUseGps(e.target.checked); if (e.target.checked && file && gpsState !== 'ok') askGps(); }} />
          <span>{t('lapideGps')} {useGps && gpsState === 'wait' && <span className="hint">· {t('gpsWait')}</span>}
            {useGps && gpsState === 'ok' && gps && <span className="hint">· {gps.lat}, {gps.lon}</span>}
            {useGps && gpsState === 'no' && <span className="hint">· {t('gpsNo')}</span>}</span>
        </label>
        <TextField label={t('cemetery')} value={cemetery} onChange={setCemetery} list="cemeteries" />
        {error && <p className="err" style={{ fontSize: 14 }}>{error}</p>}
        <div className="stack" style={{ marginTop: 8 }}>
          <button className="btn" disabled={!file} onClick={() => read('device')}>{t('readDevice')}</button>
          <button className="btn primary" disabled={!file || !hasKey} onClick={() => read('ai')}>{t('readAI')}</button>
          {!hasKey && <p className="hint" style={{ margin: 0 }}>{t('aiNeedsKey')} <button className="btn small ghost" style={{ padding: 0, textDecoration: 'underline' }} onClick={openSettings}>{t('settings')}</button></p>}
          <button className="btn ghost small" onClick={manual}>{t('lapideManual')}</button>
        </div>
      </>)}

      {step === 'reading' && (
        <div style={{ textAlign: 'center', padding: '30px 0' }}>
          {preview && <img src={preview} alt="" className="lapide-preview" style={{ opacity: 0.6 }} />}
          <p>{t('reading')}{progress > 0 ? ` ${Math.round(progress * 100)}%` : ''}</p>
          <p className="hint">{t('readingHint')}</p>
          <button className="btn" onClick={() => { abort.current?.abort(); setStep('photo'); setProgress(0); }}>{t('cancel')}</button>
        </div>
      )}

      {step === 'review' && result && (<>
        <p className="hint" style={{ marginTop: 0 }}>{t('reviewIntro')}</p>
        {result.persons.map((p, i) => (
          <FoundCard key={i} p={p} d={decisions[i]} onChange={(patch) => updPerson(i, patch)} onDecision={(patch) => updDecision(i, patch)}
            onRemove={result.persons.length > 1 ? () => {
              setResult({ ...result, persons: result.persons.filter((_, j) => j !== i), relations: result.relations.filter((r) => r.person !== i && r.other !== i).map((r) => ({ ...r, person: r.person > i ? r.person - 1 : r.person, other: r.other > i ? r.other - 1 : r.other })) });
              setDecisions(decisions.filter((_, j) => j !== i));
            } : undefined} />
        ))}
        <button className="btn small" style={{ marginBottom: 12 }} onClick={() => {
          setResult({ ...result, persons: [...result.persons, emptyFound()] });
          setDecisions([...decisions, { mode: 'new', useLapide: {} }]);
        }}><IconPlus />{t('addFoundPerson')}</button>
        {relText.length > 0 && (
          <label className="checkrow">
            <input type="checkbox" checked={linkRel} onChange={(e) => setLinkRel(e.target.checked)} />
            <span>{t('linkFound')}<br /><span className="hint">{relText.join(' · ')}</span></span>
          </label>
        )}
        <div className="field">
          <label>{t('epitaph')}</label>
          <textarea className="input" value={result.epitaph} onChange={(e) => setResult({ ...result, epitaph: e.target.value })} />
        </div>
        <TextField label={t('cemetery')} value={cemetery} onChange={setCemetery} list="cemeteries" />
      </>)}
      <CemeteriesDatalist />
    </Modal>
  );
}

function FoundCard({ p, d, onChange, onDecision, onRemove }: {
  p: FoundPerson; d: Decision; onChange: (x: Partial<FoundPerson>) => void; onDecision: (x: Partial<Decision>) => void; onRemove?: () => void;
}) {
  const lang = useLang();
  const doc = useDoc();
  const cands = useMemo(() => candidates(doc, p), [doc, p.given, p.surname, p.birthSurname, p.birthDate, p.deathDate]);
  const target = d.mode === 'existing' && d.targetId ? doc.persons[d.targetId] : undefined;
  const conflicts = target ? conflictsWith(target, p) : [];
  return (
    <div className="subcard">
      <div className="subcard-head">
        <span className="grow">{[p.given, p.surname].filter(Boolean).join(' ') || t('unnamed')}</span>
        {onRemove && <button className="btn small ghost" onClick={onRemove} aria-label={t('delete')}><IconTrash /></button>}
      </div>
      <SexPicker value={p.sex} onChange={(sex) => onChange({ sex })} />
      <div className="row wrap">
        <TextField label={t('given')} value={p.given} onChange={(given) => onChange({ given })} />
        <TextField label={t('surname')} value={p.surname} onChange={(surname) => onChange({ surname })} />
      </div>
      <TextField label={t('birthSurname')} value={p.birthSurname} onChange={(birthSurname) => onChange({ birthSurname })} />
      <div className="row wrap">
        <div className="field"><label>{t('birthDate')}</label>
          <div className="dateinput"><QualSel v={p.birthQual} on={(birthQual) => onChange({ birthQual })} />
            <input className="input" value={p.birthDate} placeholder={t('dateHint')} onChange={(e) => onChange({ birthDate: e.target.value })} /></div></div>
        <TextField label={t('birthPlace')} list="places" value={p.birthPlace} onChange={(birthPlace) => onChange({ birthPlace })} />
      </div>
      <div className="row wrap">
        <div className="field"><label>{t('deathDate')}</label>
          <div className="dateinput"><QualSel v={p.deathQual} on={(deathQual) => onChange({ deathQual })} />
            <input className="input" value={p.deathDate} placeholder={t('dateHint')} onChange={(e) => onChange({ deathDate: e.target.value })} /></div></div>
        <TextField label={t('deathPlace')} list="places" value={p.deathPlace} onChange={(deathPlace) => onChange({ deathPlace })} />
      </div>
      {p.note && <p className="hint" style={{ marginTop: 0 }}>{p.note}</p>}

      <div className="union-pick" style={{ marginBottom: 6 }}>
        <span className="label">{t('isAlreadyInTree')}</span>
        {cands.map((c) => (
          <label key={c.id} className={d.mode === 'existing' && d.targetId === c.id ? 'on' : ''}>
            <input type="radio" checked={d.mode === 'existing' && d.targetId === c.id} onChange={() => onDecision({ mode: 'existing', targetId: c.id, useLapide: {} })} />
            <Avatar person={c} size="mini" />
            <span>{displayName(c, t('unnamed'))} <span className="hint">{lifeSpan(c, lang)}</span></span>
          </label>
        ))}
        <label className={d.mode === 'new' ? 'on' : ''}>
          <input type="radio" checked={d.mode === 'new'} onChange={() => onDecision({ mode: 'new', targetId: undefined })} />
          <span>{t('createNew')}</span>
        </label>
        <label className={d.mode === 'skip' ? 'on' : ''}>
          <input type="radio" checked={d.mode === 'skip'} onChange={() => onDecision({ mode: 'skip' })} />
          <span>{t('ignore')}</span>
        </label>
      </div>
      {target && conflicts.length > 0 && (
        <div className="conflictbox">
          <div className="label">{t('lapideConflicts')}</div>
          {conflicts.map((k) => { const lap = d.useLapide[k] ?? suggestLapide(target, p, k); return (
            <div key={k} className="conflictrow">
              <span className="cf-label">{t(FIELD_LABEL[k])}</span>
              <div className="seg">
                <button className={!lap ? 'on' : ''} onClick={() => onDecision({ useLapide: { ...d.useLapide, [k]: false } })}>{t('inTree')}: {currentValue(target, k)}</button>
                <button className={lap ? 'on' : ''} onClick={() => onDecision({ useLapide: { ...d.useLapide, [k]: true } })}>{t('onLapide')}: {foundValue(p, k)}</button>
              </div>
            </div>
          ); })}
        </div>
      )}
      {target && conflicts.length === 0 && <p className="hint" style={{ margin: 0 }}>{t('lapideFillsMissing')}</p>}
    </div>
  );
}

function QualSel({ v, on }: { v: FoundPerson['birthQual']; on: (q: FoundPerson['birthQual']) => void }) {
  return (
    <select className="input" style={{ width: 'auto' }} value={v} onChange={(e) => on(e.target.value as FoundPerson['birthQual'])}>
      <option value="exact">{t('qExact')}</option><option value="about">{t('qAbout')}</option>
      <option value="before">{t('qBefore')}</option><option value="after">{t('qAfter')}</option>
    </select>
  );
}

function CemeteriesDatalist() {
  const doc = useDoc();
  const list = useMemo(() => [...new Set(Object.values(doc.persons).map((p) => p.burial?.cemetery).filter(Boolean) as string[])].sort(), [doc]);
  return <datalist id="cemeteries">{list.map((c) => <option key={c} value={c} />)}</datalist>;
}
