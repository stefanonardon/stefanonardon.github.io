import { useState } from 'react';
import { getLang, setLang, t, useLang, type Lang } from '../i18n';
import { setDocMeta, useDoc } from '../model/store';
import { displayName } from '../model/relations';
import { Modal, PersonPicker } from './ui';
import { getApiKey, setApiKey } from '../lapidi/ai';
import { IconData } from './icons';

export function Settings({ onClose, toast, upGen, downGen, setGens, onOpenData }: {
  onClose: () => void; toast: (s: string) => void; upGen: number; downGen: number; setGens: (u: number, d: number) => void; onOpenData: () => void;
}) {
  useLang();
  const doc = useDoc();
  const [pickHome, setPickHome] = useState(false);
  const n = Object.keys(doc.persons).length;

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
          <label htmlFor="owner">{t('ownerLabel')}</label>
          <input id="owner" className="input" value={doc.owner ?? ''} onChange={(e) => setDocMeta({ owner: e.target.value })} />
          <span className="hint">{t('ownerHint')}</span>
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
        <h3>{t('data')}</h3>
        <button className="btn" style={{ width: '100%' }} onClick={onOpenData}><IconData />{t('data')}…</button>
      </div>
      <div className="settings-group">
        <h3>{t('aiKeyTitle')}</h3>
        <ApiKeyField toast={toast} />
      </div>
      <p className="hint" style={{ textAlign: 'center' }}>{t('aboutApp', { v: '0.1' })} · {t('personsCount', { n })}</p>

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
