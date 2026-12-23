import { afterEach, describe, expect, it, vi } from 'vitest';
import { organizeFieldReport } from '../src/three/fieldReportView';

class FakeClassList {
  constructor(private owner: FakeNode) {}
  private names(): string[] { return this.owner.className.split(/\s+/).filter(Boolean); }
  contains(name: string): boolean { return this.names().includes(name); }
  add(name: string): void { if (!this.contains(name)) this.owner.className = [...this.names(), name].join(' '); }
}

class FakeNode {
  className = '';
  children: FakeNode[] = [];
  attributes = new Map<string, string>();
  classList = new FakeClassList(this);
  constructor(readonly tagName: string) {}
  append(...nodes: FakeNode[]): void { this.children.push(...nodes); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
}

afterEach(() => vi.unstubAllGlobals());

function makeNodes(names: string[]): { nodes: FakeNode[]; buffer: HTMLElement } {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag) });
  const nodes = names.map(name => { const el = new FakeNode('div'); el.className = name; return el; });
  return { nodes, buffer: { children: nodes } as unknown as HTMLElement };
}

const classes = (node: FakeNode | HTMLElement | null) => ((node as unknown as FakeNode)?.children ?? []).map(child => child.className.split(/\s+/)[0]);
const asFake = (node: HTMLElement) => node as unknown as FakeNode;

describe('field report spread', () => {
  it('keeps the print ledger, numbers, story and dog work together and pages career notes as one leaf', () => {
    const { nodes, buffer } = makeNodes([
      'field-notes-location', 'field-notes-bag', 'field-notes-stats', 'field-dog-report',
      'field-notes-story', 'field-notes-note', 'field-notes-career',
    ]);
    const slot = organizeFieldReport(buffer);
    expect(asFake(slot.core).className).toBe('field-notes-core');
    expect(classes(slot.core)).toEqual(['field-notes-ledger', 'field-notes-reading']);
    expect(classes(slot.ledger)).toEqual(['field-notes-location', 'field-notes-bag', 'field-notes-note']);
    expect(classes(slot.reading)).toEqual(['field-notes-stats', 'field-notes-story', 'field-dog-report']);
    expect(slot.career).not.toBeNull();
    expect(asFake(slot.career!).className).toBe('field-notes-career-page');
    expect(nodes[6].attributes.get('tabindex')).toBe('0');
    expect(asFake(slot.career!).children).toEqual([nodes[6]]);
    expect([slot.core, slot.career]).toHaveLength(2);
    // Every node rendered by fieldNotes is placed exactly once.
    const placed = [...asFake(slot.ledger).children, ...asFake(slot.reading).children, ...asFake(slot.career!).children];
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed).toHaveLength(nodes.length);
  });

  it('omits the career page without a career result and keeps future field-note nodes verbatim', () => {
    const { nodes, buffer } = makeNodes([
      'field-notes-bag', 'field-notes-location', 'field-notes-stats', 'field-notes-story', 'field-notes-verdict', 'field-notes-note',
    ]);
    const slot = organizeFieldReport(buffer);
    expect(slot.career).toBeNull();
    expect(classes(slot.ledger)).toEqual(['field-notes-location', 'field-notes-bag', 'field-notes-note']);
    expect(classes(slot.reading)).toEqual(['field-notes-stats', 'field-notes-story', 'field-notes-verdict']);
    expect(asFake(slot.reading).children[2]).toBe(nodes[4]);
  });

  it('is empty-safe when a future call supplies only a note or no sections at all', () => {
    const { buffer } = makeNodes([]);
    const slot = organizeFieldReport(buffer);
    expect(classes(slot.ledger)).toEqual([]);
    expect(classes(slot.reading)).toEqual([]);
    expect(slot.career).toBeNull();
  });
});
