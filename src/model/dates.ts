import type { GenDate, PartialDate } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

/** Accetta "12.03.1890", "12/3/1890", "12-03-1890", "03.1890", "1890", "1890-03-12". */
export function parsePartial(text: string): PartialDate | null {
  const s = text.trim();
  if (!s) return null;
  let m = s.match(/^(\d{3,4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (m) return valid({ y: +m[1], m: +m[2], d: m[3] ? +m[3] : undefined });
  m = s.match(/^(\d{1,2})[./\-\s](\d{1,2})[./\-\s](\d{3,4})$/);
  if (m) return valid({ d: +m[1], m: +m[2], y: +m[3] });
  m = s.match(/^(\d{1,2})[./\-\s](\d{3,4})$/);
  if (m) return valid({ m: +m[1], y: +m[2] });
  m = s.match(/^(\d{3,4})$/);
  if (m) return valid({ y: +m[1] });
  return null;
}

function valid(p: PartialDate): PartialDate | null {
  if (p.y === undefined || p.y < 1 || p.y > 3000) return null;
  if (p.m !== undefined && (p.m < 1 || p.m > 12)) return null;
  if (p.d !== undefined) {
    if (p.m === undefined) return null;
    const days = new Date(p.y, p.m, 0).getDate();
    if (p.d < 1 || p.d > days) return null;
  }
  return p;
}

export function formatPartial(p?: PartialDate): string {
  if (!p || p.y === undefined) return '';
  if (p.d !== undefined && p.m !== undefined) return `${pad(p.d)}.${pad(p.m)}.${p.y}`;
  if (p.m !== undefined) return `${pad(p.m)}.${p.y}`;
  return String(p.y);
}

export function isEmptyDate(g?: GenDate): boolean {
  return !g || !g.a || g.a.y === undefined;
}

type Lang = 'it' | 'de';
const words: Record<Lang, { about: string; before: string; after: string; between: string; and: string }> = {
  it: { about: 'c.', before: 'prima del', after: 'dopo il', between: 'tra il', and: 'e il' },
  de: { about: 'ca.', before: 'vor', after: 'nach', between: 'zwischen', and: 'und' },
};

export function formatDate(g: GenDate | undefined, lang: Lang, yearOnly = false): string {
  if (isEmptyDate(g)) return '';
  const w = words[lang];
  const f = (p?: PartialDate) => (yearOnly ? (p?.y !== undefined ? String(p.y) : '') : formatPartial(p));
  const a = f(g!.a);
  switch (g!.q) {
    case 'about': return `${w.about} ${a}`;
    case 'before': return yearOnly ? `< ${a}` : `${w.before} ${a}`;
    case 'after': return yearOnly ? `> ${a}` : `${w.after} ${a}`;
    case 'between': {
      const b = f(g!.b);
      if (!b) return a;
      return yearOnly ? `${a}/${b}` : `${w.between} ${a} ${w.and} ${b}`;
    }
    default: return a;
  }
}

/** Data completa ma compatta, per i riquadri dell'albero. */
export function formatDateShort(g: GenDate | undefined, lang: Lang): string {
  if (isEmptyDate(g)) return '';
  const a = formatPartial(g!.a);
  switch (g!.q) {
    case 'about': return `${words[lang].about} ${a}`;
    case 'before': return `< ${a}`;
    case 'after': return `> ${a}`;
    case 'between': return g!.b?.y !== undefined ? `${a}–${formatPartial(g!.b)}` : a;
    default: return a;
  }
}

/** Valore numerico per ordinare (0 se assente). */
export function sortKey(g?: GenDate): number {
  if (isEmptyDate(g)) return 0;
  const p = g!.a!;
  return (p.y ?? 0) * 10000 + (p.m ?? 0) * 100 + (p.d ?? 0);
}

export function yearOf(g?: GenDate): number | undefined {
  return g?.a?.y;
}

/* ---------- GEDCOM ---------- */
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function gedPartial(p: PartialDate): string {
  const parts: string[] = [];
  if (p.d !== undefined) parts.push(String(p.d));
  if (p.m !== undefined) parts.push(MONTHS[p.m - 1]);
  parts.push(String(p.y));
  return parts.join(' ');
}

export function toGedcomDate(g?: GenDate): string | undefined {
  if (isEmptyDate(g)) return undefined;
  const a = gedPartial(g!.a!);
  switch (g!.q) {
    case 'about': return `ABT ${a}`;
    case 'before': return `BEF ${a}`;
    case 'after': return `AFT ${a}`;
    case 'between': return g!.b && g!.b.y !== undefined ? `BET ${a} AND ${gedPartial(g!.b)}` : a;
    default: return a;
  }
}

function parseGedPartial(s: string): PartialDate | null {
  const t = s.trim().toUpperCase().replace(/^@#D[A-Z ]+@\s*/, '').replace(/^GREGORIAN\s+/, '');
  const parts = t.split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  const yStr = parts[parts.length - 1].replace(/\/\d+$/, '').replace(/\D/g, '');
  const y = parseInt(yStr, 10);
  if (!y) return null;
  const res: PartialDate = { y };
  if (parts.length >= 2) {
    const mi = MONTHS.indexOf(parts[parts.length - 2].slice(0, 3));
    if (mi >= 0) res.m = mi + 1;
  }
  if (parts.length >= 3 && res.m) {
    const d = parseInt(parts[parts.length - 3], 10);
    if (d >= 1 && d <= 31) res.d = d;
  }
  return res;
}

export function fromGedcomDate(raw?: string): GenDate | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^BET\s+(.+?)\s+AND\s+(.+)$/)) || (m = s.match(/^FROM\s+(.+?)\s+TO\s+(.+)$/))) {
    const a = parseGedPartial(m[1]); const b = parseGedPartial(m[2]);
    return a ? { q: 'between', a, b: b ?? undefined } : undefined;
  }
  if ((m = s.match(/^(ABT|CAL|EST|ABOUT|CA\.?)\s+(.+)$/))) {
    const a = parseGedPartial(m[2]); return a ? { q: 'about', a } : undefined;
  }
  if ((m = s.match(/^(BEF|TO)\s+(.+)$/))) {
    const a = parseGedPartial(m[2]); return a ? { q: 'before', a } : undefined;
  }
  if ((m = s.match(/^(AFT|FROM)\s+(.+)$/))) {
    const a = parseGedPartial(m[2]); return a ? { q: 'after', a } : undefined;
  }
  const a = parseGedPartial(s.replace(/^INT\s+/, '').replace(/\(.*\)$/, ''));
  return a ? { q: 'exact', a } : undefined;
}
