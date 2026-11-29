import { useRef, useState } from 'react';
import { getLang, setLang, t, useLang, type Lang } from '../i18n';
import { getDoc, replaceDoc, setDocMeta, useDoc } from '../model/store';
import { emptyDoc } from '../model/types';
import { clearMedia } from '../model/db';
import { buildGedcom, buildGedzip, download, fileBaseName, importFile } from '../gedcom/files';
import { displayName } from '../model/relations';
import { Confirm, Modal, PersonPicker } from './ui';
import { DriveSettings } from './SyncUI';
import { getApiKey, setApiKey } from '../lapidi/ai';
import { IconDownload, IconUpload, IconTrash } from './icons';

export function Settings({ onClose, toast, upGen, downGen, setGens }: {
  onClose: () => void; toast: (s: string) => void; upGen: number; downGen: number; setGens: (u: number, d: number) => void;
}) {
  useLang();
  const doc = useDoc();
  const fileRef = useRef<HTMLInputElement>(null);
  const [askPrivacy, setAskPrivacy] = useState<null | 'gedzip' | 'gedcom'>(null);
  const [confirmImport, setConfirmImport] = useState<File | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [pickHome, setPickHome] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = Object.keys(doc.persons).length;

  const doExport = async (kind: 'gedzip' | 'gedcom', hideLiving: boolean) => {
    setAskPrivacy(null);
    if (import.meta.env.MODE === 'artifact') { toast(t('exportPreview')); return; }
    setBusy(true);
    try {
      const d = getDoc();
      const blob = kind === 'gedzip' ? await buildGedzip(d, hideLiving) : await buildGedcom(d, hideLiving);
      download(blob, `${fileBaseName(d)}.${kind === 'gedzip' ? 'gdz' : 'ged'}`);
    } finally { setBusy(false); }
  };

  const doImport = async (f: File) => {
    setConfirmImport(null); setBusy(true);
    try {
      const d = await importFile(f);
      replaceDoc(d);
      toast(t('importDone', { p: Object.keys(d.persons).length, u: Object.keys(d.unions).length }));
      onClose();
    } catch (e) {
      toast(t('importError', { e: (e as Error).message }));
    } finally { setBusy(false); }
  };

  const pickFile = (f?: File) => {
    if (!f) return;
    if (n > 0) setConfirmImport(f); else doImport(f);
  };

  return (
    <Modal title={t('settings')} onClose={onClose}>
      <div className="settings-group">
        <h3>{t('language')}</h3>
        <div className="seg">
          {(['it', 'de'] as Lang[]).map((l) => (
            <button key={l} className={getLang() === l ? 'on' : ''} onClick={() => setLang(l)}>{l === 'it' ? 'Italiano' : 'Deutsch'}</button>
          ))}
        </div>
      </div>
      <div className="settings-group">
        <h3>{t('appName')}</h3>
        <div className="field">
          <label>{t('treeName')}</label>
          <input className="input" value={doc.name} onChange={(e) => setDocMeta({ name: e.target.value })} />
        </div>
        <div className="field">
          <label>{t('homePerson')}</label>
          <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => setPickHome(true)}>
            {doc.homePerson ? displayName(doc.persons[doc.homePerson], t('unnamed')) : '—'}
          </button>
        </div>
        <div className="row">
          <Stepper label={t('ancestorsGen')} value={upGen} min={0} max={8} onChange={(v) => setGens(v, downGen)} />
          <Stepper label={t('descendantsGen')} value={downGen} min={0} max={8} onChange={(v) => setGens(upGen, v)} />
        </div>
      </div>
      <div className="settings-group">
        <h3>{t('driveTitle')}</h3>
        <DriveSettings />
      </div>
      <div className="settings-group">
        <h3>{t('aiKeyTitle')}</h3>
        <ApiKeyField toast={toast} />
      </div>
      <div className="settings-group">
        <h3>{t('exportImport')}</h3>
        <div className="stack">
          <button className="btn" disabled={busy || !n} onClick={() => setAskPrivacy('gedzip')}><IconDownload />{t('exportGedzip')}</button>
          <button className="btn" disabled={busy || !n} onClick={() => setAskPrivacy('gedcom')}><IconDownload />{t('exportGedcom')}</button>
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}><IconUpload />{busy ? t('working') : t('importFile')}</button>
          <button className="btn danger" disabled={busy || !n} onClick={() => setConfirmNew(true)}><IconTrash />{t('newTree')}</button>
        </div>
        <input ref={fileRef} type="file" accept=".ged,.gdz,.zip,.gedzip,text/plain,application/zip" hidden
          onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <p className="hint" style={{ textAlign: 'center' }}>{t('aboutApp', { v: '0.1' })} · {t('personsCount', { n })}</p>

      {askPrivacy && (
        <Modal dialog title={t('exportPrivacyTitle')} onClose={() => setAskPrivacy(null)} footer={<>
          <button className="btn grow" onClick={() => doExport(askPrivacy, false)}>{t('showAll')}</button>
          <button className="btn primary grow" onClick={() => doExport(askPrivacy, true)}>{t('hideLiving')}</button>
        </>}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>{t('exportPrivacyText')}</p>
        </Modal>
      )}
      {confirmImport && <Confirm text={t('importReplaceConfirm', { n })} onCancel={() => setConfirmImport(null)} onOk={() => doImport(confirmImport)} />}
      {confirmNew && <Confirm danger text={t('newTreeConfirm', { n })} okLabel={t('delete')} onCancel={() => setConfirmNew(false)}
        onOk={async () => { setConfirmNew(false); await clearMedia(); replaceDoc(emptyDoc()); onClose(); }} />}
      {pickHome && (
        <Modal title={t('homePerson')} onClose={() => setPickHome(false)}>
          <PersonPicker onPick={(id) => { setDocMeta({ homePerson: id }); setPickHome(false); }} />
        </Modal>
      )}
    </Modal>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="chip" style={{ justifyContent: 'space-between', boxShadow: 'none', padding: 4 }}>
        <button className="mini" disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <span className="num">{value}</span>
        <button className="mini" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
      </div>
    </div>
  );
}

export { Stepper };

function ApiKeyField({ toast }: { toast: (s: string) => void }) {
  const [v, setV] = useState(getApiKey());
  return (
    <div className="field">
      <label htmlFor="ak">{t('aiKeyLabel')}</label>
      <div className="row">
        <input id="ak" className="input" type="password" autoComplete="off" placeholder="sk-ant-…" value={v} onChange={(e) => setV(e.target.value)} />
        <button className="btn" style={{ flex: 'none' }} onClick={() => { setApiKey(v); toast(t('aiKeySaved')); }}>{t('save')}</button>
      </div>
      <span className="hint">{t('aiKeyInfo')}</span>
    </div>
  );
}
