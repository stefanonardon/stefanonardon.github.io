import type { ChildRel, Union } from '../model/types';
import {
  fatherMother, hasChildren, hasParents, partnerOf, primaryParentUnion, unionColor, type Index,
} from '../model/relations';

export const W = 196;
export const H = 88;
const HG = 24;
/** spazio tra due coniugi: lascia vedere la linea di unione da cui scendono i figli */
const SG = 64;
const VG = 76;
const ROW = H + VG;
const GROUP_GAP = 40;

export interface LNode {
  key: string;
  pid: string;
  x: number;
  y: number;
  dup?: boolean;
  moreUp?: boolean;
  moreDown?: boolean;
  focus?: boolean;
}
export interface LEdge {
  key: string;
  d: string;
  color: string;
  style?: 'dashed' | 'dotted';
  x0: number; y0: number; x1: number; y1: number;
}
export interface Layout {
  nodes: LNode[];
  edges: LEdge[];
  minX: number; minY: number; maxX: number; maxY: number;
  focusKey?: string;
}

class Out {
  nodes: LNode[] = [];
  edges: LEdge[] = [];
  private n = 0;
  node(pid: string, x: number, y: number, extra: Partial<LNode> = {}): LNode {
    const nd: LNode = { key: `${pid}#${this.n++}`, pid, x, y, ...extra };
    this.nodes.push(nd);
    return nd;
  }
  path(color: string, style?: LEdge['style']) {
    const pts: [number, number][] = [];
    let d = '';
    const self = this;
    const api = {
      M(x: number, y: number) { d += `M${x} ${y}`; pts.push([x, y]); return api; },
      L(x: number, y: number) { d += `L${x} ${y}`; pts.push([x, y]); return api; },
      done() {
        if (!pts.length) return;
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        self.edges.push({ key: `e${self.n++}`, d, color, style, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
      },
    };
    return api;
  }
  finish(focusKey?: string): Layout {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of this.nodes) {
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + W); maxY = Math.max(maxY, n.y + H);
    }
    if (!this.nodes.length) { minX = minY = 0; maxX = maxY = 1; }
    return { nodes: this.nodes, edges: this.edges, minX, minY, maxX, maxY, focusKey };
  }
}

const relStyle = (rel: ChildRel): LEdge['style'] => (rel === 'bio' ? undefined : 'dotted');

/* ---------------- discendenti ---------------- */

interface DNode {
  pid: string;
  dup: boolean;
  unions: Union[];
  spouses: (string | undefined)[];
  spouseDup: boolean[];
  groups: { u: Union; kids: { n: DNode; rel: ChildRel }[] }[];
  moreDown: boolean;
  rowW: number;
  kidsW: number;
  w: number;
}

function buildDesc(idx: Index, pid: string, depth: number, maxDepth: number, seen: Set<string>): DNode {
  const dup = seen.has(pid);
  seen.add(pid);
  const unions = dup ? [] : idx.unionsOf.get(pid) ?? [];
  const spouses = unions.map((u) => partnerOf(u, pid));
  const spouseDup = spouses.map((s) => {
    if (!s) return false;
    const d = seen.has(s); seen.add(s); return d;
  });
  const groups: DNode['groups'] = [];
  let moreDown = false;
  for (const u of unions) {
    if (!u.children.length) continue;
    if (depth >= maxDepth) { moreDown = true; continue; }
    groups.push({ u, kids: u.children.filter((c) => idx.doc.persons[c.id]).map((c) => ({ n: buildDesc(idx, c.id, depth + 1, maxDepth, seen), rel: c.rel })) });
  }
  if (dup && hasChildren(idx, pid)) moreDown = true;
  const ns = spouses.filter(Boolean).length;
  const rowW = (1 + ns) * W + Math.min(ns, 2) * SG + Math.max(0, ns - 2) * HG;
  let kidsW = 0;
  groups.forEach((g, gi) => {
    g.kids.forEach((k, ki) => { kidsW += k.n.w + (ki ? HG : 0); });
    if (gi) kidsW += GROUP_GAP;
  });
  return { pid, dup, unions, spouses, spouseDup, groups, moreDown, rowW, kidsW, w: Math.max(rowW, kidsW) };
}

function placeDesc(idx: Index, n: DNode, left: number, row: number, out: Out, rootExtra: Partial<LNode> = {}): LNode {
  const y = row * ROW;
  const rowLeft = left + (n.w - n.rowW) / 2;
  // ordine nella riga: [2º coniuge] persona [1º coniuge] [3º, 4º … coniuge]
  const withSpouse = n.unions.map((u, i) => ({ u, sp: n.spouses[i], dup: n.spouseDup[i] })).filter((x) => x.sp);
  const hasLeft = withSpouse.length >= 2;
  const px = rowLeft + (hasLeft ? W + SG : 0);
  const me = out.node(n.pid, px, y, { dup: n.dup, moreDown: n.moreDown, ...rootExtra });
  const anchors = new Map<string, [number, number]>();
  let rightX = px + W + SG;
  withSpouse.forEach(({ u, sp, dup }, k) => {
    const color = unionColor(idx, u);
    const style = u.end ? 'dashed' : undefined;
    let sx: number;
    if (k === 1) sx = rowLeft;
    else { sx = rightX; rightX += W + HG; }
    out.node(sp!, sx, y, { dup, moreUp: hasParents(idx, sp!) });
    if (k <= 1) {
      // coniuge accanto: linea orizzontale, i figli scendono dal suo centro
      const a = k === 0 ? px + W : sx + W, b = k === 0 ? sx : px;
      out.path(color, style).M(a, y + H / 2).L(b, y + H / 2).done();
      anchors.set(u.id, [(a + b) / 2, y + H / 2]);
    } else {
      const startX = px + W - 18 - 10 * (k - 2);
      const uy = y + H + 8 + 7 * (k - 2);
      out.path(color, style).M(startX, y + H).L(startX, uy).L(sx + W / 2, uy).L(sx + W / 2, y + H).done();
      anchors.set(u.id, [(startX + sx + W / 2) / 2, uy]);
    }
  });
  for (const u of n.unions) if (!anchors.has(u.id)) anchors.set(u.id, [px + W / 2, y + H]);

  // gruppi di figli da sinistra a destra come le rispettive linee di unione
  const groups = [...n.groups].sort((a, b) => anchors.get(a.u.id)![0] - anchors.get(b.u.id)![0]);
  let cursor = left + (n.w - n.kidsW) / 2;
  const G = groups.length;
  groups.forEach((g, gi) => {
    const color = unionColor(idx, g.u);
    const [ax, ay] = anchors.get(g.u.id)!;
    const barY = y + H + VG / 2 + (gi - (G - 1) / 2) * 8 + (G > 1 ? 6 : 0);
    const centers: number[] = [];
    g.kids.forEach((kid, ki) => {
      if (ki) cursor += HG;
      const kn = placeDesc(idx, kid.n, cursor, row + 1, out);
      const cx = kn.x + W / 2;
      centers.push(cx);
      out.path(color, relStyle(kid.rel)).M(cx, barY).L(cx, (row + 1) * ROW).done();
      cursor += kid.n.w;
    });
    cursor += GROUP_GAP;
    const lo = Math.min(ax, ...centers), hi = Math.max(ax, ...centers);
    out.path(color).M(ax, ay).L(ax, barY).done();
    if (hi > lo) out.path(color).M(lo, barY).L(hi, barY).done();
  });
  return me;
}

/* ---------------- antenati ---------------- */

interface UNode {
  pid: string;
  dup: boolean;
  union?: Union;
  rel?: ChildRel;
  father?: UNode;
  mother?: UNode;
  moreUp: boolean;
  w: number;
}

function buildUp(idx: Index, pid: string, gen: number, maxGen: number, seen: Set<string>): UNode {
  const dup = gen > 0 && seen.has(pid);
  seen.add(pid);
  const pu = dup ? undefined : primaryParentUnion(idx, pid);
  let father: UNode | undefined, mother: UNode | undefined;
  let moreUp = false;
  if (pu && pu.union.partners.length) {
    if (gen >= maxGen) moreUp = true;
    else {
      const fm = fatherMother(idx, pu.union);
      if (fm.father && idx.doc.persons[fm.father]) father = buildUp(idx, fm.father, gen + 1, maxGen, seen);
      if (fm.mother && idx.doc.persons[fm.mother]) mother = buildUp(idx, fm.mother, gen + 1, maxGen, seen);
    }
  }
  if (dup && hasParents(idx, pid)) moreUp = true;
  const w = father && mother ? father.w + HG + mother.w : Math.max(W, father?.w ?? 0, mother?.w ?? 0);
  return { pid, dup, union: pu?.union, rel: pu?.rel, father, mother, moreUp, w };
}

/** Disegna gli antenati di `n`; restituisce il punto da cui scendere verso il figlio. */
function placeUp(idx: Index, n: UNode, left: number, row: number, out: Out, drawSelf: boolean): [number, number] | undefined {
  const y = row * ROW;
  const cx = left + n.w / 2;
  if (drawSelf) out.node(n.pid, cx - W / 2, y, { dup: n.dup, moreUp: n.moreUp });
  if (!n.union || (!n.father && !n.mother)) return undefined;
  const py = (row - 1) * ROW;
  const color = unionColor(idx, n.union);
  let anchor: [number, number];
  if (n.father && n.mother) {
    placeUp(idx, n.father, left, row - 1, out, true);
    placeUp(idx, n.mother, left + n.father.w + HG, row - 1, out, true);
    const fx = left + n.father.w / 2 + W / 2;
    const mx = left + n.father.w + HG + n.mother.w / 2 - W / 2;
    out.path(color, n.union.end ? 'dashed' : undefined).M(fx, py + H / 2).L(mx, py + H / 2).done();
    anchor = [(fx + mx) / 2, py + H / 2];
  } else {
    const p = (n.father ?? n.mother)!;
    const pl = left + (n.w - p.w) / 2;
    placeUp(idx, p, pl, row - 1, out, true);
    anchor = [pl + p.w / 2, py + H];
  }
  if (drawSelf) {
    out.path(color, relStyle(n.rel ?? 'bio')).M(anchor[0], anchor[1]).L(anchor[0], y - VG / 2).L(cx, y - VG / 2).L(cx, y).done();
  }
  return anchor;
}

/* ---------------- viste ---------------- */

/** Vista "Famiglia": antenati sopra, fratelli accanto, discendenti sotto. */
export function layoutFamily(idx: Index, focus: string, upGen: number, downGen: number): Layout {
  const out = new Out();
  if (!idx.doc.persons[focus]) return out.finish();
  const pu = primaryParentUnion(idx, focus);
  const sibs = pu ? pu.union.children.filter((c) => c.id !== focus && idx.doc.persons[c.id]) : [];
  const sibW = sibs.length * (W + HG) + (sibs.length ? HG : 0);

  const d = buildDesc(idx, focus, 0, downGen, new Set());
  const me = placeDesc(idx, d, sibW, 0, out, { focus: true, moreUp: upGen === 0 && hasParents(idx, focus) });
  const focusKey = me.key;
  const fcx = me.x + W / 2;

  const sibCenters: { cx: number; rel: ChildRel }[] = [];
  const rowStart = layoutRowStart(out, 0);
  const sibStart = rowStart - sibW;
  sibs.forEach((s, i) => {
    const x = sibStart + i * (W + HG);
    out.node(s.id, x, 0, { moreDown: hasChildren(idx, s.id) });
    sibCenters.push({ cx: x + W / 2, rel: s.rel });
  });

  const up = buildUp(idx, focus, 0, upGen, new Set([focus]));
  const anchor = placeUp(idx, up, fcx - up.w / 2, 0, out, false);
  if (pu) {
    const color = unionColor(idx, pu.union);
    const barY = -VG / 2;
    const all = [...sibCenters, { cx: fcx, rel: pu.rel }];
    for (const c of all) out.path(color, relStyle(c.rel)).M(c.cx, barY).L(c.cx, 0).done();
    const xs = all.map((c) => c.cx);
    if (anchor) { xs.push(anchor[0]); out.path(color).M(anchor[0], anchor[1]).L(anchor[0], barY).done(); }
    const lo = Math.min(...xs), hi = Math.max(...xs);
    if (hi > lo) out.path(color).M(lo, barY).L(hi, barY).done();
  }
  return out.finish(focusKey);
}

function layoutRowStart(out: Out, y: number): number {
  return Math.min(...out.nodes.filter((n) => n.y === y).map((n) => n.x));
}

/** Vista "Albero completo": tutti i discendenti del capostipite. */
export function layoutDescendants(idx: Index, root: string, focus?: string): Layout {
  const out = new Out();
  if (!idx.doc.persons[root]) return out.finish();
  const d = buildDesc(idx, root, 0, 80, new Set());
  placeDesc(idx, d, 0, 0, out, { moreUp: hasParents(idx, root) });
  const f = focus ? out.nodes.find((n) => n.pid === focus) : undefined;
  if (f) f.focus = true;
  return out.finish(f?.key ?? out.nodes[0]?.key);
}

/** Antenato più lontano risalendo per linea paterna (poi materna). */
export function topAncestor(idx: Index, id: string): string {
  let cur = id;
  const seen = new Set<string>();
  for (;;) {
    seen.add(cur);
    const pu = primaryParentUnion(idx, cur);
    if (!pu) return cur;
    const fm = fatherMother(idx, pu.union);
    const next = fm.father ?? fm.mother;
    if (!next || seen.has(next) || !idx.doc.persons[next]) return cur;
    cur = next;
  }
}
