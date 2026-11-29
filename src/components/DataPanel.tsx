import { useEffect, useRef, useState } from 'react';
import { getLang, t, useLang } from '../i18n';
import { getDoc, replaceDoc, useDoc, useStorageOk } from '../model/store';
import { emptyDoc } from '../model/types';
import { applyImport, csvText, dateStamp, parseBackup, type ImportMode } from '../backup/backup';
import {
  backupText, copyText, deliverFile, markExport, mediaStats, readSnapshot, restoreAttachments, takeSnapshot, useBackupState,
} from '../backup/io';
import { buildGedcom, buildGedzip, fileBaseName, importFile } from '../gedcom/files';
import { Confirm, Modal } from './ui';
import { IconDownload, IconFamily, IconFile, IconTrash, IconUndo, IconUpload } from './icons';
import { LinkedTrees } from './LinkWizard';

const fsize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (ms: number) => new Intl.DateTimeFormat(getLang() === 'de' ? 'de-DE' : 'it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

/** Pannello "Dati e backup": esporta, importa, ripristina. Nessun collegamento a servizi esterni. */
export function DataPanel({ onClose, toast, onLink }: { onClose: () => void; toast: (s: string) => void; onLink: () => void }) {
  useLang();
  const doc = useDoc();
  const bk = useBackupState();
  const storageOk = useStorageOk();
  const nP = Object.keys(doc.persons).length;
  const nU = Object.keys(doc.unions).length;

  const [stats, setStats] = useState<{ count: number; bytes: number } | null>(null);
  const [incFiles, setIncFiles] = useState(true);
  const [mode, setMode] = useState<ImportMode>('merge');
  const [paste, setPaste] = useState('');
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null);
  const [copyBox, setCopyBox] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [askPrivacy, setAskPrivacy] = useState<null | 'gedzip' | 'gedcom'>(null);
  const [gedFile, setGedFile] = useState<File | null>(null);
  const copyRef = useRef<HTMLTextAreaElement>(null);
  const gedRef = useRef<HTMLInputElement>(null);

  // conferma in due passaggi: il primo tocco "arma" il pulsante per 5 secondi
  const [armed, setArmed] = useState<string | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout>>();
  const arm = (k: string): boolean => {
    clearTimeout(armTimer.current);
    if (armed === k) { setArmed(null); return true; }
    setArmed(k);
    armTimer.current = setTimeout(() => setArmed(null), 5000);
    return false;
  };
  useEffect(() => () => clearTimeout(armTimer.current), []);

  useEffect(() => {
    let alive = true;
    mediaStats(doc).then((s) => { if (alive) setStats(s); });
    return () => { alive = false; };
  }, [doc]);

  useEffect(() => {
    if (copyBox !== null) { copyRef.current?.focus(); copyRef.current?.select(); }
  }, [copyBox]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError(undefined);
    try { await f(); } catch (e) { setError((e as Error).message || String(e)); } finally { setBusy(false); }
  };

  /* ---------- esporta ---------- */

  const exportJson = () => run(async () => {
    const name = `albero-${dateStamp()}.json`;
    const text = await backupText(getDoc(), incFiles && !!stats?.count);
    const r = await deliverFile(new File([text], name, { type: 'application/json' }));
    if (r === 'cancelled') return;
    await markExport();
    toast(r === 'shared' ? t('shared', { n: name }) : t('downloaded', { n: name }));
  });

  const exportCsv = () => run(async () => {
    const name = `albero-${dateStamp()}.csv`;
    const r = await deliverFile(new File([csvText(getDoc(), getLang(), t('csvHead').split(';'))], name, { type: 'text/csv' }));
    if (r !== 'cancelled') toast(r === 'shared' ? t('shared', { n: name }) : t('downloaded', { n: name }));
  });

  const copyData = () => run(async () => {
    const text = await backupText(getDoc(), false);
    if (await copyText(text)) { setCopyBox(null); await markExport(); toast(t('copied')); }
    else { setCopyBox(text); toast(t('copyManual')); }
  });

  /* ---------- importa ---------- */

  const doImport = (text: string, m: ImportMode) => run(async () => {
    const r = parseBackup(text);
    if (!r.ok) {
      const msg = t(r.error === 'notJson' ? 'badJson' : r.error === 'notBackup' ? 'badBackup' : 'badItems');
      setError(msg); toast(msg);
      return;
    }
    const cur = getDoc();
    await takeSnapshot(cur);
    const failed = await restoreAttachments(r.data.attachments);
    replaceDoc(applyImport(cur, r.data, m));
    setPaste(''); setPending(null); setArmed(null);
    const p = Object.keys(r.data.persons).length, u = Object.keys(r.data.unions).length;
    toast(t('importedN', { p, u }) + (failed ? ' ' + t('filesFailed', { n: failed }) : ''));
    onClose();
  });

  const onFile = (f?: File) => {
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const text = String(rd.result);
      if (mode === 'replace' && nP > 0) { setPending({ name: f.name, text }); toast(t('fileLoaded')); }
      else doImport(text, mode);
    };
    rd.onerror = () => setError(t('badJson'));
    rd.readAsText(f);
  };

  const importPasted = () => {
    if (!paste.trim()) { toast(t('pasteFirst')); return; }
    if (mode === 'replace' && nP > 0 && !arm('impText')) return;
    doImport(paste, mode);
  };

  const importPending = () => {
    if (!pending || !arm('impFile')) return;
    doImport(pending.text, 'replace');
  };

  /* ---------- ripristino ---------- */

  const undoImport = () => run(async () => {
    const prev = await readSnapshot();
    if (!prev) return;
    replaceDoc(prev);
    toast(t('restored'));
    onClose();
  });

  const resetAll = () => {
    if (!arm('reset')) return;
    run(async () => {
      await takeSnapshot(getDoc());
      replaceDoc(emptyDoc());
      toast(t('resetDone'));
      onClose();
    });
  };

  /* ---------- GEDCOM ---------- */

  const exportGed = (kind: 'gedzip' | 'gedcom', hideLiving: boolean) => {
    setAskPrivacy(null);
    run(async () => {
      const d = getDoc();
      const blob = kind === 'gedzip' ? await buildGedzip(d, hideLiving) : await buildGedcom(d, hideLiving);
      const name = `${fileBaseName(d)}.${kind === 'gedzip' ? 'zip' : 'ged'}`;
      const r = await deliverFile(new File([blob], name, { type: kind === 'gedzip' ? 'application/zip' : 'text/plain' }));
      if (r !== 'cancelled') toast(r === 'shared' ? t('shared', { n: name }) : t('downloaded', { n: name }));
    });
  };

  const importGed = (f: File) => {
    setGedFile(null);
    run(async () => {
      await takeSnapshot(getDoc());
      const d = await importFile(f);
      replaceDoc(d);
      toast(t('importDone', { p: Object.keys(d.persons).length, u: Object.keys(d.unions).length }));
      onClose();
    }).catch(() => {});
  };

  const replaceLabel = (k: string, normal: string) => (armed === k ? t('confirmReplace') : normal);

  return (
    <Modal title={t('data')} onClose={onClose}>
      <p className="hint" style={{ marginTop: 0, fontSize: 14 }}>
        {t('dataInfo', { p: nP, u: nU, w: bk.lastExport ? when(bk.lastExport) : t('never') })}
      </p>
      {!storageOk && <div className="notice warn" style={{ marginBottom: 12 }}><span>{t('storageOff')}</span></div>}
      {error && <div className="notice warn" role="alert" style={{ marginBottom: 12 }}><span>{error}</span></div>}

      <div className="settings-group">
        <h3>{t('exportTitle')}</h3>
        {!!stats?.count && (
          <label className="checkrow" style={{ marginTop: 0 }}>
            <input type="checkbox" checked={incFiles} onChange={(e) => setIncFiles(e.target.checked)} />
            <span>{t('includeFiles', { n: stats.count, s: fsize(stats.bytes) })}</span>
          </label>
        )}
        <div className="stack">
          <button className="btn primary" disabled={busy || !nP} onClick={exportJson}><IconDownload />{busy ? t('working') : t('exportJson')}</button>
          <div className="row">
            <button className="btn" disabled={busy || !nP} onClick={exportCsv}><IconFile />{t('exportCsv')}</button>
            <button className="btn" disabled={busy || !nP} onClick={copyData}>{t('copyData')}</button>
          </div>
        </div>
        {copyBox !== null && (
          <div className="field" style={{ marginTop: 10 }}>
            <label>{t('copyManual')}</label>
            <textarea ref={copyRef} className="input" rows={4} readOnly value={copyBox} onFocus={(e) => e.target.select()} />
          </div>
        )}
        <p className="hint">{t('exportHelp')}</p>
      </div>

      <div className="settings-group">
        <h3>{t('importTitle')}</h3>
        <div className="seg" role="radiogroup" style={{ marginBottom: 10 }}>
          {(['merge', 'replace'] as ImportMode[]).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''}
              onClick={() => { setMode(m); setArmed(null); if (m === 'merge') setPending(null); }}>
              {t(m === 'merge' ? 'importMerge' : 'importReplace')}
            </button>
          ))}
        </div>
        <div className="stack">
          <label className={`btn${busy ? ' disabled' : ''}`} style={{ position: 'relative' }}>
            <IconUpload />{t('chooseFile')}
            <input type="file" accept=".json,.txt,application/json,text/plain" disabled={busy}
              style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }}
              onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {pending && (
            <button className={`btn ${armed === 'impFile' ? 'danger armed' : 'primary'}`} disabled={busy} onClick={importPending}>
              {replaceLabel('impFile', t('importChosen', { n: pending.name }))}
            </button>
          )}
        </div>
        <div className="field" style={{ marginTop: 10, marginBottom: 8 }}>
          <label htmlFor="imptxt">{t('pasteLabel')}</label>
          <textarea id="imptxt" className="input" rows={3} placeholder='{ "app": "albero", … }' value={paste} onChange={(e) => setPaste(e.target.value)} />
        </div>
        <button className={`btn${armed === 'impText' ? ' danger armed' : ''}`} style={{ width: '100%' }} disabled={busy} onClick={importPasted}>
          {replaceLabel('impText', t('importText'))}
        </button>
      </div>

      <div className="settings-group">
        <h3>{t('restoreTitle')}</h3>
        <div className="stack">
          {bk.prevAt && <button className="btn" disabled={busy} onClick={undoImport}><IconUndo />{t('undoImport', { t: when(bk.prevAt) })}</button>}
          <button className={`btn danger${armed === 'reset' ? ' armed' : ''}`} disabled={busy || !nP} onClick={resetAll}>
            <IconTrash />{armed === 'reset' ? t('confirmReset') : t('resetAll')}
          </button>
        </div>
      </div>

      <div className="settings-group">
        <h3>{t('linkSection')}</h3>
        <p className="hint" style={{ marginTop: 0 }}>{t('linkSectionInfo')}</p>
        <button className="btn" style={{ width: '100%' }} disabled={busy} onClick={onLink}><IconFamily />{t('linkTitle')}</button>
        <LinkedTrees />
      </div>

      <div className="settings-group">
        <h3>{t('gedcomTitle')}</h3>
        <div className="stack">
          <button className="btn" disabled={busy || !nP} onClick={() => setAskPrivacy('gedzip')}><IconDownload />{t('exportGedzip')}</button>
          <button className="btn" disabled={busy || !nP} onClick={() => setAskPrivacy('gedcom')}><IconDownload />{t('exportGedcom')}</button>
          <button className="btn" disabled={busy} onClick={() => gedRef.current?.click()}><IconUpload />{t('gedcomImport')}</button>
        </div>
        <input ref={gedRef} type="file" accept=".ged,.gdz,.zip,.gedzip,text/plain,application/zip" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { if (nP > 0) setGedFile(f); else importGed(f); } }} />
      </div>

      {askPrivacy && (
        <Modal dialog title={t('exportPrivacyTitle')} onClose={() => setAskPrivacy(null)} footer={<>
          <button className="btn grow" onClick={() => exportGed(askPrivacy, false)}>{t('showAll')}</button>
          <button className="btn primary grow" onClick={() => exportGed(askPrivacy, true)}>{t('hideLiving')}</button>
        </>}>
          <p style={{ margin: 0, lineHeight: 1.5 }}>{t('exportPrivacyText')}</p>
        </Modal>
      )}
      {gedFile && <Confirm text={t('gedcomReplaceConfirm', { n: nP })} onCancel={() => setGedFile(null)} onOk={() => importGed(gedFile)} />}
    </Modal>
  );
}

/** Avviso nella schermata principale: backup mai fatto o troppo vecchio, oppure salvataggio non disponibile. */
export function BackupNotice({ onExport }: { onExport: () => void }) {
  useLang();
  const doc = useDoc();
  const bk = useBackupState();
  const storageOk = useStorageOk();
  if (!storageOk) return <div className="notice warn top-notice" role="alert"><span>{t('storageOff')}</span><button className="btn small" onClick={onExport}>{t('backupExport')}</button></div>;
  if (!Object.keys(doc.persons).length || !bk.firstUse) return null;
  const day = 864e5;
  const age = bk.lastExport ? (Date.now() - bk.lastExport) / day : null;
  let msg = '';
  if (age === null && Date.now() - bk.firstUse > 2 * day) msg = t('backupNever');
  else if (age !== null && age > 14) msg = t('backupOld', { n: Math.floor(age) });
  if (!msg) return null;
  return <div className="notice top-notice" role="status"><span>{msg}</span><button className="btn small primary" onClick={onExport}>{t('backupExport')}</button></div>;
}
