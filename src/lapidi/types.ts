import type { DateQual, Sex } from '../model/types';

/** Una persona letta su una lapide, prima di essere inserita nell'albero. */
export interface FoundPerson {
  given: string;
  surname: string;
  birthSurname: string;
  sex: Sex;
  birthDate: string;
  birthQual: Exclude<DateQual, 'between'>;
  birthPlace: string;
  deathDate: string;
  deathQual: Exclude<DateQual, 'between'>;
  deathPlace: string;
  /** frase della lapide che la riguarda, es. "ved. Rossi", "figlio" */
  note: string;
}

/** `person` è coniuge / genitore di `other` (indici in persons) */
export interface FoundRelation { person: number; other: number; type: 'spouse' | 'parent' }

export interface ReadResult {
  persons: FoundPerson[];
  relations: FoundRelation[];
  epitaph: string;
  cemetery: string;
}

export const emptyFound = (): FoundPerson => ({
  given: '', surname: '', birthSurname: '', sex: 'U', birthDate: '', birthQual: 'exact', birthPlace: '',
  deathDate: '', deathQual: 'exact', deathPlace: '', note: '',
});
