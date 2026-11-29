import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Layout, LNode } from '../layout/tree';
import { H, W } from '../layout/tree';
import type { Person } from '../model/types';
import { SEX_COLORS } from '../model/relations';
import { primaryPhotoOf, useMediaUrl } from '../model/media';
import { useDoc } from '../model/store';
import { t, useLang } from '../i18n';
import { formatDate } from '../model/dates';
import { initials } from './ui';
import { IconFit, IconMinus, IconPlus, IconTarget } from './icons';

interface TF { x: number; y: number; k: number }
const MIN_K = 0.08, MAX_K = 2.5;

export function TreeCanvas({ layout, selected, onSelect, centerKey, centerToken }: {
  layout: Layout; selected?: string; onSelect: (pid: string | undefined) => void;
  /** nodo da portare al centro quando cambia `centerToken` */
  centerKey?: string; centerToken: number;
}) {
  const doc = useDoc();
  const lang = useLang();
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tf, setTf] = useState<TF>({ x: 0, y: 0, k: 1 });
  const tfRef = useRef(tf);
  tfRef.current = tf;
  const anim = useRef<number>();
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const el = svgRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const animateTo = useCallback((target: TF, ms = 320) => {
    cancelAnimationFrame(anim.current!);
    const from = tfRef.current;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      setTf({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e });
      if (p < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  const centerOn = useCallback((key: string | undefined, animate: boolean) => {
    const n = layout.nodes.find((x) => x.key === key) ?? layout.nodes[0];
    if (!n || !size.w) return;
    const k = Math.max(tfRef.current.k, 0.75);
    const target = { k, x: size.w / 2 - (n.x + W / 2) * k, y: size.h / 2 - (n.y + H / 2) * k };
    if (animate) animateTo(target); else setTf(target);
  }, [layout, size, animateTo]);

  const fit = useCallback(() => {
    const bw = layout.maxX - layout.minX + 80, bh = layout.maxY - layout.minY + 80;
    const k = Math.min(MAX_K, Math.max(MIN_K, Math.min(size.w / bw, size.h / bh)));
    animateTo({ k, x: (size.w - (layout.maxX + layout.minX) * k) / 2, y: (size.h - (layout.maxY + layout.minY) * k) / 2 });
  }, [layout, size, animateTo]);

  const first = useRef(true);
  useEffect(() => {
    if (!size.w) return;
    centerOn(centerKey, !first.current);
    first.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerToken, size.w > 0]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    cancelAnimationFrame(anim.current!);
    setTf((cur) => {
      const k = Math.min(MAX_K, Math.max(MIN_K, cur.k * factor));
      const f = k / cur.k;
      return { k, x: cx - (cx - cur.x) * f, y: cy - (cy - cur.y) * f };
    });
  }, []);

  // ---- gesti: trascina, pizzica, rotella ----
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: 0 });

  useEffect(() => {
    const el = svgRef.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
      if (e.ctrlKey) {
        // pizzico sul trackpad
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else if (mouseWheel) {
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        zoomAt(Math.exp(-dy * 0.0022), e.clientX - r.left, e.clientY - r.top);
      } else {
        // trackpad: due dita per spostarsi
        cancelAnimationFrame(anim.current!);
        setTf((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const onPointerDown = (e: React.PointerEvent) => {
    cancelAnimationFrame(anim.current!);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) gesture.current = { moved: 0 };
    if (pointers.current.size === 2) gesture.current.moved = 99;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    const r = svgRef.current!.getBoundingClientRect();
    if (pointers.current.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      gesture.current.moved += Math.abs(dx) + Math.abs(dy);
      if (gesture.current.moved > 6) setDragging(true);
      setTf((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
    } else if (pointers.current.size === 2) {
      const o = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)![1];
      const dist = Math.hypot(cur.x - o.x, cur.y - o.y);
      const pdist = Math.hypot(prev.x - o.x, prev.y - o.y);
      const mid = { x: (cur.x + o.x) / 2 - r.left, y: (cur.y + o.y) / 2 - r.top };
      const pmid = { x: (prev.x + o.x) / 2 - r.left, y: (prev.y + o.y) / 2 - r.top };
      const f = pdist > 0 ? dist / pdist : 1;
      setTf((c) => {
        const k = Math.min(MAX_K, Math.max(MIN_K, c.k * f));
        const ff = k / c.k;
        return { k, x: mid.x - (pmid.x - c.x) * ff, y: mid.y - (pmid.y - c.y) * ff };
      });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) return;
    setDragging(false);
    if (!had || gesture.current.moved > 6 || e.type === 'pointercancel') return;
    // tocco: quale persona?
    const r = svgRef.current!.getBoundingClientRect();
    const c = tfRef.current;
    const wx = (e.clientX - r.left - c.x) / c.k, wy = (e.clientY - r.top - c.y) / c.k;
    const hit = layout.nodes.find((n) => wx >= n.x && wx <= n.x + W && wy >= n.y - 12 && wy <= n.y + H + 12);
    onSelect(hit?.pid);
  };

  // ---- solo ciò che è visibile ----
  const view = useMemo(() => {
    const m = 200 / tf.k;
    return { x0: -tf.x / tf.k - m, y0: -tf.y / tf.k - m, x1: (size.w - tf.x) / tf.k + m, y1: (size.h - tf.y) / tf.k + m };
  }, [tf, size]);
  const visNodes = layout.nodes.filter((n) => n.x + W >= view.x0 && n.x <= view.x1 && n.y + H >= view.y0 && n.y <= view.y1);
  const visEdges = layout.edges.filter((e) => e.x1 >= view.x0 && e.x0 <= view.x1 && e.y1 >= view.y0 && e.y0 <= view.y1);
  const lod = tf.k < 0.3 ? 0 : tf.k < 0.5 ? 1 : 2;

  return (
    <>
      <svg ref={svgRef} className={`canvas${dragging ? ' dragging' : ''}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <g transform={`translate(${tf.x} ${tf.y}) scale(${tf.k})`}>
          {visEdges.map((e) => (
            <path key={e.key} d={e.d} fill="none" stroke={e.color} strokeWidth={e.style === 'dotted' ? 2.5 : 3}
              strokeDasharray={e.style === 'dashed' ? '10 7' : e.style === 'dotted' ? '1 6' : undefined} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {visNodes.map((n) => (
            <PersonNode key={n.key} n={n} p={doc.persons[n.pid]} selected={n.pid === selected} lod={lod} lang={lang} />
          ))}
        </g>
      </svg>
      <div className="zoombar">
        <button className="icon-btn" aria-label={t('zoomIn')} title={t('zoomIn')} onClick={() => zoomAt(1.3, size.w / 2, size.h / 2)}><IconPlus /></button>
        <button className="icon-btn" aria-label={t('zoomOut')} title={t('zoomOut')} onClick={() => zoomAt(1 / 1.3, size.w / 2, size.h / 2)}><IconMinus /></button>
        <button className="icon-btn" aria-label={t('fit')} title={t('fit')} onClick={fit}><IconFit /></button>
        <button className="icon-btn" aria-label={t('center')} title={t('center')} onClick={() => centerOn(layout.nodes.find((x) => x.pid === selected)?.key ?? centerKey, true)}><IconTarget /></button>
      </div>
    </>
  );
}

function cut(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

const PersonNode = memo(function PersonNode({ n, p, selected, lod, lang }: { n: LNode; p?: Person; selected: boolean; lod: number; lang: 'it' | 'de' }) {
  const url = useMediaUrl(p && lod > 0 ? primaryPhotoOf(p) : undefined, true);
  if (!p) return null;
  const c = SEX_COLORS[p.sex];
  const clip = `c-${n.key.replace(/[^a-zA-Z0-9]/g, '')}`;
  const b = formatDate(p.birth?.date, lang, true);
  const d = formatDate(p.death?.date, lang, true);
  const dead = !!d || p.living === false;
  const dates = b || d ? `${b ? `* ${b}` : ''}${b && d ? '  ' : ''}${d ? `† ${d}` : dead && !d ? '  †' : ''}` : dead ? '†' : '';
  const name = p.given || (p.surname ? '' : t('unnamed'));
  return (
    <g transform={`translate(${n.x} ${n.y})`} opacity={n.dup ? 0.72 : 1}>
      {selected && <rect x={-5} y={-5} width={W + 10} height={H + 10} rx={15} fill="none" stroke={c.strong} strokeWidth={3} opacity={0.45} />}
      <rect width={W} height={H} rx={11} fill={c.fill} stroke={selected || n.focus ? c.strong : c.stroke}
        strokeWidth={selected || n.focus ? 3 : 1.6} strokeDasharray={n.dup ? '6 4' : undefined} />
      {lod === 0 ? (
        <text x={W / 2} y={H / 2 + 9} textAnchor="middle" fontSize={26} fontWeight={700} fill={c.strong}>{cut(p.surname || p.given, 10)}</text>
      ) : (<>
        <clipPath id={clip}><circle cx={34} cy={H / 2} r={24} /></clipPath>
        <circle cx={34} cy={H / 2} r={25.5} fill="#fff" stroke={c.stroke} strokeWidth={1.5} />
        {url ? <image href={url} x={10} y={H / 2 - 24} width={48} height={48} clipPath={`url(#${clip})`} preserveAspectRatio="xMidYMid slice" />
          : <text x={34} y={H / 2 + 6} textAnchor="middle" fontSize={17} fontWeight={650} fill={c.strong}>{initials(p)}</text>}
        <text x={68} y={22} fontSize={14} fontWeight={650} fill="#2b2722">{cut(name, 15)}</text>
        <text x={68} y={39} fontSize={13} fontWeight={500} fill="#2b2722">{cut(p.surname, 15)}</text>
        {lod === 2 && <text x={68} y={56} fontSize={11.5} fill="#5c554b">{cut(dates, 22)}</text>}
      </>)}
      {n.moreUp && <g transform={`translate(${W / 2} -1)`}><circle r={9} fill="#fff" stroke={c.stroke} strokeWidth={1.5} /><path d="M-4 2 0 -3 4 2" stroke={c.strong} strokeWidth={2} fill="none" /></g>}
      {n.moreDown && <g transform={`translate(${W / 2} ${H + 1})`}><circle r={9} fill="#fff" stroke={c.stroke} strokeWidth={1.5} /><path d="M-4 -2 0 3 4 -2" stroke={c.strong} strokeWidth={2} fill="none" /></g>}
    </g>
  );
});
