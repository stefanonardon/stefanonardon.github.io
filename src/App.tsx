import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import iconUrl from './assets/icon.svg';
import { t, useLang, type Key } from './i18n';
import { isLoaded, undo, useCanUndo, useDoc, setDocMeta } from './model/store';
import { getIndex, displayName, SEX_COLORS, partnerOf } from './model/relations';
import { layoutDescendants, layoutFamily, topAncestor } from './layout/tree';
import { missingParents, type RelKind } from './model/actions';
import { TreeCanvas } from './components/TreeCanvas';
import { ListView } from './components/ListView';
import { PersonEditor } from './components/PersonEditor';
import { QuickAdd } from './components/QuickAdd';
import { Settings } from './components/Settings';
import { Avatar, lifeSpan, Modal, PersonPicker, PhotoButtons, PlacesDatalist } from './components/ui';
import { addPhotos } from './model/media';
import { BackupNotice, DataPanel } from './components/DataPanel';
import { LinkWizard } from './components/LinkWizard';
import { LapideScanner } from './components/LapideScanner';
import {
  IconClose, IconData, IconEdit, IconStone, IconFamily, IconGear, IconHome, IconList, IconPlus, IconTarget, IconTree, IconUndo, IconUp,
} from './components/icons';

type View = 'family' | 'full' | 'list';

function readGens(): [number, number] {
  try {
    const v = JSON.parse(localStorage.getItem('gens') || '[3,2]');
    if (Array.isArray(v) && v.length === 2) return [v[0], v[1]];
  } catch { /* ignore */ }
  return [3, 2];
}

export function App() {
  useLang();
  const doc = useDoc();
  const canUndo = useCanUndo();
  const [view, setView] = useState<View>('family');
  const [focusId, setFocusId] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<string>();
  const [quick, setQuick] = useState<{ kind: RelKind; anchor?: string; union?: string } | null>(null);
  const [settings, setSettings] = useState(false);
  const [rootId, setRootId] = useState<string>();
  const [pickRoot, setPickRoot] = useState(false);
  const [[upGen, downGen], setGensState] = useState(readGens);
  const [centerToken, setCenterToken] = useState(0);
  const [toastMsg, setToastMsg] = useState<string>();
  const [data, setData] = useState(false);
  const [linking, setLinking] = useState(false);
  const [lapide, setLapide] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();

  const toast = useCallback((s: string) => {
    setToastMsg(s);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(undefined), 3500);
  }, []);
  const setGens = (u: number, d: number) => {
    setGensState([u, d]);
    try { localStorage.setItem('gens', JSON.stringify([u, d])); } catch { /* ignore */ }
  };

  const persons = doc.persons;
  const count = Object.keys(persons).length;
  const focus = focusId && persons[focusId] ? focusId : doc.homePerson && persons[doc.homePerson] ? doc.homePerson : Object.keys(persons)[0];
  const idx = getIndex(doc);
  const root = rootId && persons[rootId] ? rootId : focus ? topAncestor(idx, focus) : undefined;

  useEffect(() => { if (selected && !persons[selected]) setSelected(undefined); }, [persons, selected]);

  const layout = useMemo(() => {
    if (!focus) return null;
    if (view === 'family') return layoutFamily(idx, focus, upGen, downGen);
    if (view === 'full' && root) return layoutDescendants(idx, root, focus);
    return null;
  }, [idx, view, focus, root, upGen, downGen]);

  const centerKey = useMemo(() => {
    if (!layout) return undefined;
    if (view === 'family') return layout.focusKey;
    const target = selected ?? focus;
    return layout.nodes.find((n) => n.pid === target)?.key ?? layout.focusKey;
  }, [layout, view, selected, focus]);

  const goFocus = (id: string) => {
    setFocusId(id); setSelected(id); setRootId(undefined);
    if (view === 'list') setView('family');
    setCenterToken((x) => x + 1);
  };
  const switchView = (v: View) => { setView(v); setCenterToken((x) => x + 1); };

  const onSelect = (pid: string | undefined) => {
    if (pid && pid === selected && view === 'family' && pid !== focus) { goFocus(pid); return; }
    setSelected(pid);
  };

  const openAdd = (kind: RelKind, anchor?: string, union?: string) => setQuick({ kind, anchor, union });

  if (!isLoaded()) return null;

  const sel = selected ? persons[selected] : undefined;

  return (
    <div className={`app${sel ? ' has-panel' : ''}`}>
      <PlacesDatalist />
      <header className="topbar">
        <div className="brand"><img src={iconUrl} alt="" /><span>{doc.name || t('appName')}</span></div>
        <nav className="tabs"><Tabs view={view} onChange={switchView} /></nav>
        <div className="top-actions">
          <button className="icon-btn" onClick={() => setData(true)} title={t('data')} aria-label={t('data')}><IconData /></button>
          <button className="icon-btn" disabled={!canUndo} onClick={undo} title={t('undo')} aria-label={t('undo')}><IconUndo /></button>
          <button className="icon-btn" onClick={() => setLapide(true)} title={t('lapideTitle')} aria-label={t('lapideTitle')}><IconStone /></button>
          <button className="icon-btn primary" onClick={() => openAdd('free')} title={t('addPerson')} aria-label={t('addPerson')}><IconPlus /></button>
          <button className="icon-btn" onClick={() => setSettings(true)} title={t('settings')} aria-label={t('settings')}><IconGear /></button>
        </div>
      </header>

      <BackupNotice onExport={() => setData(true)} />
      <main className="main">
        {count === 0 ? (
          <div className="empty">
            <div className="empty-card">
              <img src={iconUrl} alt="" />
              <h1>{t('emptyTitle')}</h1>
              <p>{t('emptyText')}</p>
              <button className="btn primary" onClick={() => openAdd('free')}><IconPlus />{t('startHere')}</button>
              <button className="btn" onClick={() => setData(true)}>{t('emptyRestore')}</button>
            </div>
          </div>
        ) : view === 'list' ? (
          <ListView onPick={goFocus} />
        ) : layout ? (
          <>
            <TreeCanvas layout={layout} selected={selected} onSelect={onSelect} centerKey={centerKey} centerToken={centerToken} />
            <div className="overlay-top">
              {view === 'family' ? (<>
                <GenChip label={t('ancestorsGen')} icon="▲" value={upGen} onChange={(v) => setGens(v, downGen)} />
                <GenChip label={t('descendantsGen')} icon="▼" value={downGen} onChange={(v) => setGens(upGen, v)} />
                {doc.homePerson && focus !== doc.homePerson && (
                  <button className="chip" style={{ padding: '4px 12px' }} onClick={() => goFocus(doc.homePerson!)}><span style={{ width: 16, height: 16, display: 'inline-flex' }}><IconHome /></span>{t('goHome')}</button>
                )}
              </>) : root && (
                <div className="chip">
                  <span>{t('progenitor')}:</span>
                  <button className="btn small ghost" style={{ padding: '2px 4px' }} onClick={() => setPickRoot(true)}><b>{displayName(persons[root], t('unnamed'))}</b></button>
                  {idx.parentUnions.get(root)?.some((x) => x.union.partners.length) && (
                    <button className="mini" title={t('goUp')} aria-label={t('goUp')} onClick={() => {
                      const pu = idx.parentUnions.get(root)![0].union;
                      const ps = pu.partners.map((x) => persons[x]).filter(Boolean);
                      const up = ps.find((p) => p.sex === 'M') ?? ps[0];
                      if (up) { setRootId(up.id); setCenterToken((x) => x + 1); }
                    }}><IconUp /></button>
                  )}
                </div>
              )}
            </div>
          </>
        ) : null}

        {sel && view !== 'list' && (
          <SelectedPanel id={sel.id} isFocus={view === 'family' && sel.id === focus}
            onClose={() => setSelected(undefined)}
            onEdit={() => setEditor(sel.id)}
            onCenter={() => goFocus(sel.id)}
            onAdd={(k) => openAdd(k, sel.id)}
            onRoot={view === 'full' ? () => { setRootId(sel.id); setCenterToken((x) => x + 1); } : undefined} />
        )}
      </main>

      <nav className="bottomnav"><Tabs view={view} onChange={switchView} /></nav>

      {editor && <PersonEditor id={editor} onClose={() => setEditor(undefined)} onOpenPerson={(id) => setEditor(id)}
        onAdd={(k, a, u) => openAdd(k, a, u)} />}
      {quick && <QuickAdd kind={quick.kind} anchorId={quick.anchor} presetUnion={quick.union} onClose={() => setQuick(null)}
        onCreated={(id) => {
          setQuick(null);
          if (!quick.anchor) {
            if (!doc.homePerson || count === 0) setDocMeta({ homePerson: id });
            goFocus(id);
          }
        }} />}
      {settings && <Settings onClose={() => setSettings(false)} toast={toast} upGen={upGen} downGen={downGen} setGens={setGens}
        onOpenData={() => { setSettings(false); setData(true); }} />}
      {data && <DataPanel onClose={() => setData(false)} toast={toast} onLink={() => { setData(false); setLinking(true); }} />}
      {linking && <LinkWizard onClose={() => setLinking(false)} toast={toast} />}
      {pickRoot && (
        <Modal title={t('progenitor')} onClose={() => setPickRoot(false)}>
          <PersonPicker onPick={(id) => { setRootId(id); setPickRoot(false); setCenterToken((x) => x + 1); }} />
        </Modal>
      )}
      {lapide && <LapideScanner onClose={() => setLapide(false)} openSettings={() => { setLapide(false); setSettings(true); }}
        onDone={(ids) => { setLapide(false); toast(t('lapideDone')); if (ids[0]) goFocus(ids[0]); }} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </div>
  );
}

function Tabs({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const items: [View, Key, JSX.Element][] = [['family', 'viewFamily', <IconFamily />], ['full', 'viewFull', <IconTree />], ['list', 'viewList', <IconList />]];
  return (<>
    {items.map(([v, k, icon]) => (
      <button key={v} className={`tab${view === v ? ' on' : ''}`} onClick={() => onChange(v)}>{icon}<span>{t(k)}</span></button>
    ))}
  </>);
}

function GenChip({ label, icon, value, onChange }: { label: string; icon: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="chip" title={label}>
      <span aria-label={label} style={{ fontSize: 12, color: 'var(--ink-2)' }}>{icon}</span>
      <button className="mini" disabled={value <= 0} onClick={() => onChange(value - 1)} aria-label="−">−</button>
      <span className="num">{value}</span>
      <button className="mini" disabled={value >= 8} onClick={() => onChange(value + 1)} aria-label="+">+</button>
    </div>
  );
}

function SelectedPanel({ id, isFocus, onClose, onEdit, onCenter, onAdd, onRoot }: {
  id: string; isFocus: boolean; onClose: () => void; onEdit: () => void; onCenter: () => void; onAdd: (k: RelKind) => void; onRoot?: () => void;
}) {
  const lang = useLang();
  const doc = useDoc();
  const [busy, setBusy] = useState(false);
  const p = doc.persons[id];
  if (!p) return null;
  const idx = getIndex(doc);
  const miss = missingParents(id);
  const spouses = (idx.unionsOf.get(id) ?? []).map((u) => partnerOf(u, id)).filter(Boolean).map((x) => displayName(doc.persons[x!], t('unnamed')));
  const life = lifeSpan(p, lang, true);
  return (
    <div className="panel" style={{ borderTop: `4px solid ${SEX_COLORS[p.sex].stroke}` }}>
      <div className="panel-head">
        <Avatar person={p} />
        <div style={{ minWidth: 0 }}>
          <div className="panel-name">{displayName(p, t('unnamed'))}{p.nickname && <span style={{ fontWeight: 400, color: 'var(--ink-2)' }}> «{p.nickname}»</span>}</div>
          {life && <div className="panel-sub" style={{ whiteSpace: 'pre-line' }}>{life}</div>}
          {spouses.length > 0 && <div className="panel-sub">⚭ {spouses.join(', ')}</div>}
        </div>
        <button className="icon-btn panel-close" onClick={onClose} aria-label={t('close')}><IconClose /></button>
      </div>
      <div className="panel-actions">
        <button className="btn primary grow" onClick={onEdit}><IconEdit />{t('edit')}</button>
        {!isFocus && <button className="btn grow" onClick={onCenter}><IconTarget />{t('showInFamily')}</button>}
        <PhotoButtons variant="icon" busy={busy} onFiles={async (f) => { setBusy(true); try { await addPhotos(id, f); } finally { setBusy(false); } }} />
        {onRoot && <button className="icon-btn" onClick={onRoot} title={t('progenitor')} aria-label={t('progenitor')}><IconTree /></button>}
      </div>
      <div className="add-row">
        <button className="add-btn" disabled={!miss.father} style={{ opacity: miss.father ? 1 : 0.4 }} onClick={() => onAdd('father')}><b>+</b>{t('addFather')}</button>
        <button className="add-btn" disabled={!miss.mother} style={{ opacity: miss.mother ? 1 : 0.4 }} onClick={() => onAdd('mother')}><b>+</b>{t('addMother')}</button>
        <button className="add-btn" onClick={() => onAdd('spouse')}><b>+</b>{t('addSpouse')}</button>
        <button className="add-btn" onClick={() => onAdd('child')}><b>+</b>{t('addChild')}</button>
        <button className="add-btn" onClick={() => onAdd('sibling')}><b>+</b>{t('addSibling')}</button>
      </div>
    </div>
  );
}
