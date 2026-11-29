import { useMemo, useState } from 'react';
import { t, useLang } from '../i18n';
import { useDoc } from '../model/store';
import { searchPersons } from '../model/relations';
import { sortKey } from '../model/dates';
import { PersonRow } from './ui';

type Sort = 'surname' | 'given' | 'birth';

export function ListView({ onPick }: { onPick: (id: string) => void }) {
  useLang();
  const doc = useDoc();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('surname');
  const [limit, setLimit] = useState(400);
  const list = useMemo(() => {
    const r = searchPersons(doc, q);
    const cmp = (a: string, b: string) => (a || '￿').localeCompare(b || '￿', undefined, { sensitivity: 'base' });
    r.sort((a, b) => {
      if (sort === 'birth') return (sortKey(a.birth?.date) || 99999999) - (sortKey(b.birth?.date) || 99999999) || cmp(a.surname, b.surname);
      if (sort === 'given') return cmp(a.given, b.given) || cmp(a.surname, b.surname);
      return cmp(a.surname, b.surname) || cmp(a.given, b.given) || sortKey(a.birth?.date) - sortKey(b.birth?.date);
    });
    return r;
  }, [doc, q, sort]);

  const rows: JSX.Element[] = [];
  let letter = '';
  list.slice(0, limit).forEach((p) => {
    if (sort !== 'birth') {
      const l = ((sort === 'surname' ? p.surname : p.given) || '#')[0].toUpperCase();
      if (l !== letter) { letter = l; rows.push(<div className="letter" key={'L' + l}>{l}</div>); }
    }
    rows.push(<PersonRow key={p.id} p={p} onClick={() => onPick(p.id)} />);
  });

  return (
    <div className="listview">
      <div className="list-tools">
        <input className="input" placeholder={t('search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('sortBy')}>
          <option value="surname">{t('sortSurname')}</option>
          <option value="given">{t('sortGiven')}</option>
          <option value="birth">{t('sortBirth')}</option>
        </select>
        <span className="count">{t('personsCount', { n: list.length })}</span>
      </div>
      <div className="list" onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 600 && limit < list.length) setLimit((l) => l + 400);
      }}>
        {rows.length ? rows : <div style={{ padding: 20, color: 'var(--ink-2)' }}>{t('noResults')}</div>}
      </div>
    </div>
  );
}
