import { describe, expect, it } from 'vitest';
import { parseInscription } from '../src/lapidi/ocr';

describe('lettura lapide sul dispositivo', () => {
  it('nome con date su righe separate', () => {
    const r = parseInscription('QUI RIPOSA\nGIOVANNI ROSSI\nn. 12.3.1890\nm. 4.11.1960\nI FIGLI POSERO');
    expect(r.persons).toHaveLength(1);
    expect(r.persons[0]).toMatchObject({ given: 'Giovanni', surname: 'Rossi', sex: 'M', birthDate: '12.03.1890', deathDate: '04.11.1960' });
  });
  it('coniugi con anni sulla stessa riga e "in"', () => {
    const r = parseInscription('ANTONIO DE MARCHI\n1915 - 1989\nELSA GRIS IN DE MARCHI\n1922 - 2010');
    expect(r.persons).toHaveLength(2);
    expect(r.persons[0]).toMatchObject({ birthDate: '1915', deathDate: '1989' });
    expect(r.persons[1]).toMatchObject({ given: 'Elsa', birthSurname: 'Gris', surname: 'De Marchi', sex: 'F', birthDate: '1922', deathDate: '2010' });
  });
  it('lapide tedesca con luogo', () => {
    const r = parseInscription('Hier ruht\nJOHANN HUBER\ngeb. 3.2.1901 Bozen\ngest. 7.8.1977');
    expect(r.persons[0]).toMatchObject({ given: 'Johann', surname: 'Huber', birthDate: '03.02.1901', birthPlace: 'Bozen', deathDate: '07.08.1977' });
  });
});
