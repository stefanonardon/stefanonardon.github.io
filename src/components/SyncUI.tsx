import { useState } from 'react';
import { t, useLang, type Key } from '../i18n';
import { commit, getDoc, useDoc } from '../model/store';
import { displayName } from '../model/relations';
import { formatDate } from '../model/dates';
import type { EventInfo } from '../model/types';
import { isConfigured } from '../sync/drive';
import { connect, disconnectDrive, login, resolveConflict, syncNow, useSync } from '../sync/sync';
import { takeRemote, type Conflict } from '../sync/merge';
import { Confirm, Modal } from './ui';
import { IconCloud, IconCloudOff, IconSync } from './icons';

/** Pulsante in alto con lo stato della sincronizzazione. */
export function SyncButton({ onConflicts }: { onConflicts: () => void }) {
  useLang();
  const s = useSync();
  if (!isConfigured() || s.status === 'off') return null;
  const label = s.status === 'ok' ? t('syncOk') : s.status === 'syncing' ? t('syncing') : s.status === 'login' ? t('syncLogin')
    : s.status === 'offline' ? t('syncOffline') : t('syncError', { e: s.error ?? '' });
  const color = s.status === 'ok' ? 'var(--accent)' : s.status === 'error' || s.status === 'login' ? '#c0392b' : 'var(--ink-2)';
  const onClick = () => {
    if (s.conflicts.length) onConflicts();
    else if (s.status === 'login') login();
    else syncNow();
  };
  return (
    <button className="icon-btn" onClick={onClick} title={label} aria-label={label} style={{ color, position: 'relative' }}>
      <span className={s.status === 'syncing' ? 'spin' : ''} style={{ display: 'inline-flex' }}>
        {s.status === 'offline' ? <IconCloudOff /> : s.status === 'syncing' ? <IconSync /> : <IconCloud />}
      </span>
      {s.conflicts.length > 0 && <span className="badge-dot">{s.conflicts.length}</span>}
    </button>
  );
}

export function DriveSettings() {
  useLang();
  const s = useSync();
  const [confirm, setConfirm] = useState(false);
  if (!isConfigured()) return <p className="hint">{t('driveNotConfigured')}</p>;
  if (s.status === 'off') {
    return (<>
      <p className="hint" style={{ marginTop: 0 }}>{t('driveInfo')}</p>
      <button className="btn primary" style={{ width: '100%' }} onClick={() => connect()}><IconCloud />{t('driveConnect')}</button>
    </>);
  }
  return (
    <div className="stack">
      {s.email && <div>{t('driveConnectedAs', { e: s.email })}</div>}
      <div className="hint">
        {s.status === 'syncing' ? t('syncing') : s.status === 'login' ? t('syncLogin') : s.status === 'offline' ? t('syncOffline')
          : s.status === 'error' ? t('syncError', { e: s.error ?? '' }) : s.last ? t('driveLast', { t: new Date(s.last).toLocaleString() }) : ''}
      </div>
      {s.status === 'login'
        ? <button className="btn primary" onClick={() => login()}><IconCloud />{t('driveConnect')}</button>
        : <button className="btn" disabled={s.status === 'syncing'} onClick={() => syncNow()}><IconSync />{t('driveSyncNow')}</button>}
      <button className="btn ghost" onClick={() => setConfirm(true)}>{t('driveDisconnect')}</button>
      <p className="hint" style={{ margin: 0 }}>{t('driveInfo')}</p>
      {confirm && <Confirm text={t('disconnectConfirm')} onCancel={() => setConfirm(false)} onOk={() => { setConfirm(false); disconnectDrive(); }} />}
    </div>
  );
}

const FIELD_KEYS: Record<string, Key> = {
  given: 'given', surname: 'surname', sex: 'sex', birth: 'birth', death: 'death', baptism: 'baptism', burial: 'burial',
  notes: 'notes', occupation: 'occupation', title: 'title', nickname: 'nickname', birthSurname: 'birthSurname',
  marriedSurname: 'marriedSurname', living: 'living', type: 'unionType', rite: 'rite', start: 'unionStart', end: 'unionEnd',
  name: 'treeName', homePerson: 'homePerson', primaryPhoto: 'setPrimary', rel: 'childRel', place: 'place', date: 'date', label: 'eventLabel', note: 'note',
};

function fieldLabel(c: Conflict): string {
  const parts = c.field.split('.');
  const last = parts[parts.length - 1];
  const head = parts.length > 1 ? (FIELD_KEYS[parts[0]] ? t(FIELD_KEYS[parts[0]]) : parts[0]) + ' · ' : '';
  return head + (FIELD_KEYS[last] ? t(FIELD_KEYS[last]) : last);
}

function show(v: unknown, lang: 'it' | 'de'): string {
  if (v === undefined || v === null || v === '') return t('emptyValue');
  if (typeof v === 'string') return v === 'M' ? t('male') : v === 'F' ? t('female') : v === 'U' ? t('unknown') : v;
  if (typeof v === 'boolean') return v ? t('livingYes') : t('livingNo');
  if (typeof v === 'object' && v && ('date' in v || 'place' in v)) {
    const e = v as EventInfo & Record<string, unknown>;
    return [formatDate(e.date, lang), e.place, e.cemetery, e.parish, e.cause].filter(Boolean).join(' · ') || t('emptyValue');
  }
  if (typeof v === 'object' && v && 'q' in v) return formatDate(v as never, lang);
  return JSON.stringify(v);
}

export function ConflictsModal({ onClose }: { onClose: () => void }) {
  const lang = useLang();
  const doc = useDoc();
  const s = useSync();
  const choose = (c: Conflict, remote: boolean) => {
    if (remote) commit(takeRemote(getDoc(), c));
    resolveConflict(c);
    if (s.conflicts.length <= 1) onClose();
  };
  return (
    <Modal title={t('conflictsTitle')} onClose={onClose}>
      <p className="hint" style={{ marginTop: 0 }}>{t('conflictsText')}</p>
      {s.conflicts.map((c, i) => {
        const who = c.kind === 'person' ? displayName(doc.persons[c.id], t('unnamed'))
          : c.kind === 'union' ? doc.unions[c.id]?.partners.map((p) => displayName(doc.persons[p], t('unnamed'))).join(' & ') : t('appName');
        return (
          <div className="subcard" key={i}>
            <div className="subcard-head">{who} — {fieldLabel(c)}</div>
            <div className="row wrap">
              <button className="btn" style={{ flexDirection: 'column', alignItems: 'flex-start' }} onClick={() => choose(c, false)}>
                <span className="label">{t('keepThis')}</span><span>{show(c.local, lang)}</span>
              </button>
              <button className="btn" style={{ flexDirection: 'column', alignItems: 'flex-start' }} onClick={() => choose(c, true)}>
                <span className="label">{t('keepOther')}</span><span>{show(c.remote, lang)}</span>
              </button>
            </div>
          </div>
        );
      })}
    </Modal>
  );
}
