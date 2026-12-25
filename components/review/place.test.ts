/// <reference types="bun" />
import { beforeEach, describe, expect, it } from 'bun:test';
import { keepPlace, type Place } from './place';

let at: Place;
let went: number[];
const goTo = (y: number) => void went.push(y);
beforeEach(() => {
  at = { current: 0 };
  went = [];
});

describe('keepPlace', () => {
  it('goes on at once in the scroll view between the bars, whose content keeps its size', () => {
    const between = keepPlace(at, goTo, true);
    between.sized(390, 2000, true);
    went = [];
    // The window gets lower, the whole page scrolls, and the window gets higher again. No size is told on the way.
    at.current = 0.25;
    between.takeOver();
    expect(went).toEqual([500]);

    // Scrolling counts from there on, and a comment box that opens does not throw the player back.
    between.scrolled(1000, 2000, true);
    expect(at.current).toBe(0.5);
    between.sized(390, 2150, true);
    expect(went).toEqual([500]);
  });

  it('waits in the scroll view around the bars, whose content was only as high as the screen', () => {
    const around = keepPlace(at, goTo, false);
    around.sized(390, 844, false);
    at.current = 0.5;
    around.takeOver();
    expect(went).toEqual([]);
    // What it does until then is not the player.
    around.scrolled(0, 844, true);
    expect(at.current).toBe(0.5);
    around.sized(390, 2200, true);
    expect(went).toEqual([1100]);
    around.sized(390, 2350, true);
    expect(went).toEqual([1100]);
  });

  it('waits for the first size if none was told yet', () => {
    const between = keepPlace(at, goTo, true);
    at.current = 0.5;
    between.takeOver();
    expect(went).toEqual([]);
    between.sized(390, 2000, true);
    expect(went).toEqual([1000]);
  });

  it('goes on again when the text wraps in another way', () => {
    const between = keepPlace(at, goTo, true);
    between.sized(390, 2000, true);
    at.current = 0.5;
    between.takeOver();
    between.sized(700, 1400, true);
    expect(went.slice(1)).toEqual([1000, 700]);
  });

  it('leaves the place alone while the other one scrolls', () => {
    const between = keepPlace(at, goTo, true);
    at.current = 0.5;
    between.sized(390, 2000, false);
    between.scrolled(0, 2000, false);
    expect(went).toEqual([]);
    expect(at.current).toBe(0.5);
  });
});
