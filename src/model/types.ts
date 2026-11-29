export type Sex = 'M' | 'F' | 'U';

export type DateQual = 'exact' | 'about' | 'before' | 'after' | 'between';
export interface PartialDate { y?: number; m?: number; d?: number }
/** Data genealogica, anche incerta. `b` è usata solo con 'between'. */
export interface GenDate { q: DateQual; a?: PartialDate; b?: PartialDate }

export interface EventInfo { date?: GenDate; place?: string }
export interface Residence { id: string; date?: GenDate; place?: string }
export interface CustomEvent { id: string; label: string; date?: GenDate; place?: string; note?: string }

export interface Person {
  id: string;
  sex: Sex;
  given: string;
  surname: string;
  birthSurname?: string;
  marriedSurname?: string;
  nickname?: string;
  title?: string;
  occupation?: string;
  birth?: EventInfo;
  death?: EventInfo & { cause?: string };
  baptism?: EventInfo & { parish?: string };
  burial?: EventInfo & { cemetery?: string; gps?: { lat: number; lon: number } };
  /** null/undefined = automatico; true = vivente; false = deceduto (anche senza data) */
  living?: boolean | null;
  residences?: Residence[];
  events?: CustomEvent[];
  notes?: string;
  photos?: string[];
  primaryPhoto?: string;
  attachments?: string[];
  created: number;
  updated: number;
}

export type UnionType = 'marriage' | 'cohabitation' | 'civil_union';
export type MarriageRite = 'civil' | 'religious' | 'both';
export type UnionEndType = 'separation' | 'divorce' | 'annulment';
export type ChildRel = 'bio' | 'adopted' | 'foster' | 'step';

export interface ChildLink { id: string; rel: ChildRel }

export interface Union {
  id: string;
  /** 0, 1 o 2 partner */
  partners: string[];
  type: UnionType;
  rite?: MarriageRite;
  start?: EventInfo;
  end?: { type: UnionEndType; date?: GenDate; place?: string };
  children: ChildLink[];
  notes?: string;
  created: number;
  updated: number;
}

export interface TreeDoc {
  version: 1;
  name: string;
  persons: Record<string, Person>;
  unions: Record<string, Union>;
  homePerson?: string;
  updated: number;
}

export interface MediaRecord {
  id: string;
  name: string;
  mime: string;
  blob: Blob;
  thumb?: Blob;
  created: number;
}

export const emptyDoc = (): TreeDoc => ({ version: 1, name: '', persons: {}, unions: {}, updated: Date.now() });

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + counter.toString(36);
}
