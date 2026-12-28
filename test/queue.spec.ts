// La coda dei brani nel lettore: ordine mischiato («Casuale») e cosa segue a
// fine coda («Ripeti»). Logica pura di src/audio/playerQueue.ts.
import {nextRepeat, queueOrder, queueStep, REPEAT_LABELS, REPEAT_MODES} from '../src/audio/playerQueue';

// Un mischio fissato: con rand sempre 0 ogni scambio prende il primo, e la
// coda di 4 brani con l'indice 0 in corso diventa [0, 2, 3, 1].
const always0 = () => 0;

describe('Casuale: l\'ordine dei brani', () => {
  test('senza «Casuale» la coda resta in ordine', () => {
    expect(queueOrder(4, 1, false)).toEqual([0, 1, 2, 3]);
    expect(queueOrder(0, 0, true)).toEqual([]);
  });

  test('quello in corso resta al suo posto, i brani rimanenti si mischiano', () => {
    const order = queueOrder(5, 2, true, always0);
    expect(order.slice(0, 3)).toEqual([0, 1, 2]);
    expect(order).toEqual([0, 1, 2, 4, 3]);
    // Gli stessi brani di sempre, solo in altro ordine.
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  test('un mischio non puo\' rimettere i brani in ordine per caso', () => {
    expect(queueOrder(4, 0, true, always0)).toEqual([0, 2, 3, 1]);
    expect(queueOrder(4, 0, true, always0)).not.toEqual([0, 1, 2, 3]);
  });

  test('ripremuto («Casuale» no) torna all\'ordine originale', () => {
    expect(queueOrder(4, 0, true, always0)).not.toEqual(queueOrder(4, 0, false));
    expect(queueOrder(4, 0, false)).toEqual([0, 1, 2, 3]);
  });

  test('un brano solo, o uno fuori dalla coda, non si mischiano', () => {
    expect(queueOrder(1, 0, true, always0)).toEqual([0]);
    expect(queueOrder(3, 7, true, always0)).toEqual([0, 1, 2]);
    // L'ultimo brano non ha brani rimanenti da mischiare.
    expect(queueOrder(3, 2, true, always0)).toEqual([0, 1, 2]);
  });
});

describe('Ripeti: cosa segue', () => {
  const order = [0, 1, 2, 3];

  test('in ordine, avanti e indietro dentro la coda', () => {
    expect(queueStep(order, 1, 1, 'off')).toBe(2);
    expect(queueStep(order, 1, -1, 'off')).toBe(0);
  });

  test('a fine coda senza ripeti non c\'e\' un brano dopo', () => {
    expect(queueStep(order, 3, 1, 'off')).toBeNull();
    expect(queueStep(order, 0, -1, 'off')).toBeNull();
  });

  test('«Ripeti: coda» ricomincia dalla prima, e torna indietro dall\'ultima', () => {
    expect(queueStep(order, 3, 1, 'queue')).toBe(0);
    expect(queueStep(order, 0, -1, 'queue')).toBe(3);
  });

  test('«Ripeti: brano» non cambia il passo avanti/indietro', () => {
    expect(queueStep(order, 3, 1, 'track')).toBeNull();
    expect(queueStep(order, 2, 1, 'track')).toBe(3);
  });

  test('con la coda mischiata si seguono l\'ordine mischiato', () => {
    const mixed = queueOrder(4, 0, true, always0);
    expect(mixed).toEqual([0, 2, 3, 1]);
    expect(queueStep(mixed, 0, 1, 'off')).toBe(2);
    expect(queueStep(mixed, 2, 1, 'off')).toBe(3);
    expect(queueStep(mixed, 1, -1, 'off')).toBe(3);
    expect(queueStep(mixed, 1, 1, 'queue')).toBe(0);
  });

  test('una coda di un brano non ha dove girare', () => {
    expect(queueStep([0], 0, 1, 'queue')).toBeNull();
  });

  test('un brano fuori dall\'ordine non si trova', () => {
    expect(queueStep(order, 9, 1, 'queue')).toBeNull();
  });
});

describe('il pulsante «Ripeti»', () => {
  test('gira no, coda, brano, no', () => {
    expect(REPEAT_MODES).toEqual(['off', 'queue', 'track']);
    expect(REPEAT_MODES.map(nextRepeat)).toEqual(['queue', 'track', 'off']);
  });

  test('le etichette dicono il modo', () => {
    expect([REPEAT_LABELS.off, REPEAT_LABELS.queue, REPEAT_LABELS.track]).toEqual([
      'Ripeti: no',
      'Ripeti: coda',
      'Ripeti: brano',
    ]);
  });
});