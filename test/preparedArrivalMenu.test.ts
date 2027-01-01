import { afterEach, describe, expect, it, vi } from 'vitest';
import { isFalconryPractice } from '../src/game/falconryPractice';
import { resolveThreeHuntProfile } from '../src/game/gameplayMode';
import { parseTraining } from '../src/game/training';
import { FieldInterface } from '../src/three/fieldInterface';

vi.mock('../src/audio', () => ({ setAudioEnabled: vi.fn(), unlockAudio: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

function menu(search: string) {
  const classes = new Set<string>();
  const review = { hidden: true, innerHTML: '', attributes: new Map<string, string>(),
    focus: vi.fn(),
    setAttribute(key: string, value: string) { this.attributes.set(key, value); } };
  const preparation = { textContent: 'Hunt preparation', hidden: false };
  const arrivalCopy = new Map(['field-arrival-kicker', 'field-arrival-day', 'field-arrival-kit'].map(id => [id, { hidden: false, textContent: '' }]));
  const overlayAttributes = new Map<string, string>();
  vi.stubGlobal('document', {
    getElementById: (id: string) => id === 'field-arrival-review' ? review
      : id === 'field-preparation' ? preparation
      : arrivalCopy.get(id) ?? null,
  });
  const p = new URLSearchParams(search);
  const skipsArrival = p.has('capture') || resolveThreeHuntProfile(search).quick?.huntingMethod === 'goshawk'
    || isFalconryPractice(search) || !!parseTraining(search);
  const pause = vi.fn();
  const ui = Object.assign(Object.create(FieldInterface.prototype), {
    skipsArrival, entered: false, arrivalReviewExpanded: false, arrivalPrepared: false, complete: false,
    areaName: 'Quail Fields', readyState: false, lostContext: false, engine: { pause },
    overlay: {
      classList: {
        toggle(name: string, value: boolean) { if (value) classes.add(name); else classes.delete(name); },
        contains(name: string) { return classes.has(name); },
      },
      setAttribute(name: string, value: string) { overlayAttributes.set(name, value); },
    },
  }) as {
    syncArrivalMenu(forceFull?: boolean): void; collapseArrivalReview(): void;
    arrivalReviewExpanded: boolean; arrivalPrepared: boolean; entered: boolean; complete: boolean;
    readyState: boolean; lostContext: boolean;
  };
  return { ui, classes, review, preparation, arrivalCopy, overlayAttributes, pause };
}

describe('cinematic arrival menu', () => {
  it.each(['?play=quick', '?play=career&area=chukar-ridge', '?area=quail-fields'])(
    'gives %s the compact arrival card without changing loading or simulation', search => {
      const m = menu(search); m.ui.syncArrivalMenu();
      expect([...m.classes]).toEqual(['prepared-arrival']);
      expect(m.review.hidden).toBe(false);
      expect(m.review.attributes.get('aria-expanded')).toBe('false');
      expect(m.review.innerHTML).toContain('Hunt details');
      for (const item of m.arrivalCopy.values()) expect(item.hidden).toBe(false);
      expect(m.overlayAttributes.get('aria-label')).toBe('Arrival at Quail Fields');
      expect(m.preparation.textContent).toBe('Change the hunt');
      expect(m.ui.readyState).toBe(false); expect(m.ui.complete).toBe(false);
      expect(m.pause).not.toHaveBeenCalled();
    });

  it.each(['?capture=1', '?play=quick&method=goshawk', '?play=quick&method=goshawk&practice=slip', '?training=planted-birds'])(
    'skips the arrival card for %s and keeps the full field menu', search => {
      const m = menu(search); m.ui.syncArrivalMenu();
      expect(m.classes.size).toBe(0);
      expect(m.review.hidden).toBe(true);
      for (const item of m.arrivalCopy.values()) expect(item.hidden).toBe(true);
      expect(m.overlayAttributes.get('aria-label')).toBe('Field menu');
      expect(m.preparation.textContent).toBe('Leave for hunt setup');
    });

  it('expands to the full existing panel and returns to the arrival card with focus', () => {
    const m = menu('?play=quick');
    m.ui.lostContext = true; m.ui.arrivalReviewExpanded = true; m.ui.syncArrivalMenu();
    expect([...m.classes]).toEqual(['prepared-arrival', 'review-expanded']);
    expect(m.review.attributes.get('aria-expanded')).toBe('true');
    expect(m.review.innerHTML).toContain('Close details');
    for (const item of m.arrivalCopy.values()) expect(item.hidden).toBe(true);
    expect(m.overlayAttributes.get('aria-label')).toBe('Field menu');
    m.ui.collapseArrivalReview();
    expect([...m.classes]).toEqual(['prepared-arrival']);
    expect(m.review.attributes.get('aria-expanded')).toBe('false');
    expect(m.review.focus).toHaveBeenCalledOnce();
    expect(m.ui.lostContext).toBe(true); expect(m.ui.readyState).toBe(false);
  });

  it('always restores the full menu on pause, entry and the end-of-hunt report', () => {
    const m = menu('?play=career&area=quail-fields');
    m.ui.arrivalReviewExpanded = true; m.ui.syncArrivalMenu();
    m.ui.syncArrivalMenu(true);
    expect(m.classes.size).toBe(0); expect(m.review.hidden).toBe(true);
    expect(m.preparation.textContent).toBe('Leave for hunt setup');
    m.ui.syncArrivalMenu(); m.ui.arrivalReviewExpanded = false;
    m.ui.entered = true; m.ui.syncArrivalMenu();
    expect(m.classes.size).toBe(0); expect(m.review.hidden).toBe(true);
    expect(m.review.attributes.get('aria-expanded')).toBe('false');
    expect(m.preparation.textContent).toBe('Leave for hunt setup');
    m.ui.entered = false; m.ui.complete = true; m.ui.syncArrivalMenu();
    expect(m.classes.size).toBe(0); expect(m.review.hidden).toBe(true);
    expect(m.pause).not.toHaveBeenCalled();
  });
});
