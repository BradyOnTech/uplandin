import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const preparation = readFileSync(resolve(root, 'src/three/preparation.ts'), 'utf8');
const css = readFileSync(resolve(root, 'src/three/preparation.css'), 'utf8');
const fitPager = readFileSync(resolve(root, 'src/three/fitPager.ts'), 'utf8');

describe('first-season onboarding contract', () => {
  it('keeps stable locators and makes required vs optional choices explicit', () => {
    for (const id of ['prep-start', 'prep-dog-save', 'prep-home-save', 'puppy-name', 'puppy-breed', 'puppy-coat', 'home-region']) {
      expect(preparation, id).toContain(id);
    }
    expect(preparation).toContain("'Name your dog'");
    expect(preparation).toContain("'Choose home region'");
    expect(preparation).toContain("'Begin your career'");
    expect(preparation).toContain("'Set home region'");
    expect(preparation).toContain('Optional breed & coat');
    expect(preparation).toContain('Breed (optional)');
    expect(preparation).toContain('Coat (optional)');
    expect(preparation).toContain('puppy-look-summary');
    expect(preparation).toContain('defaultCoatFor');
    expect(preparation).toContain('customized');
    expect(css).toContain('.step-dog .puppy-look-summary');
  });

  it('reveals required fields before validation in footer, Enter and submit paths', () => {
    expect(preparation).toContain('form.noValidate = first');
    expect(preparation).toContain("if (event.key !== 'Enter' || event.isComposing) return;");
    expect(preparation).toContain('form.requestSubmit()');
    expect(preparation).toContain('stepPager?.reveal(input)');
    expect(preparation).toContain('stepPager?.reveal(target)');
    expect(preparation).toContain('input.reportValidity()');
    expect(preparation).toContain('!puppyDraft.name.trim()');
    expect(preparation).toContain('input.value.trim()');
    expect(preparation).toContain("if (state.missingName) { focusOnboardingIssue('name', true); return; }");
    expect(preparation).toContain("if (state.missingHome) { focusOnboardingIssue('home', true); return; }");
    expect(preparation).toContain("if (state.missingName) { focusOnboardingIssue('name', true); return; }");
    expect(preparation).toContain("else document.getElementById('prep-home-save')?.click();");
  });

  it('updates the CTA live from the draft without replacing the typing field', () => {
    const inputBlock = preparation.match(/name\.addEventListener\('input',[\s\S]*?\n  \}\);/)?.[0] ?? '';
    expect(inputBlock).not.toBe('');
    expect(inputBlock).toContain('puppyDraft.name = name.value;');
    expect(inputBlock).toContain('syncOnboardingCta();');
    expect(inputBlock).not.toContain('render(');
    expect(preparation).toContain('function syncOnboardingCta()');
    expect(preparation).toContain("start.dataset.onboardingMissing");
  });

  it('never silently chooses a home region and preserves legacy home-only setup', () => {
    expect(preparation).toContain("homeRegionId: career.homeRegionId ?? ''");
    expect(preparation).toContain('function offeredHomeSelected()');
    expect(preparation).toContain('careerPreparation(career).needsHome ? homeRegionField() : null');
    expect(preparation).toContain('state?.needsHome ? puppyDraft.homeRegionId :');
    expect(preparation).toContain("save.id = 'prep-home-save'");
    expect(preparation).not.toContain("outing.append(node('small', 'A HUNTING LIFE'), node('strong', 'Your first season')");
  });

  it('labels the creation pager and accessible dots without changing fitPager defaults', () => {
    expect(preparation).toContain("intro.dataset.pagerLabel = 'Start'");
    expect(preparation).toContain("identity.dataset.pagerLabel = 'Name'");
    expect(preparation).toContain("breed.dataset.pagerLabel = 'Breed'");
    expect(preparation).toContain("coat.dataset.pagerLabel = 'Coat'");
    expect(preparation).toContain("home.dataset.pagerLabel = 'Home region'");
    expect(preparation).toContain("actions.dataset.pagerLabel = 'Finish'");
    expect(preparation).toContain('pageLabel: onboardingPageLabel, nextLabel: onboardingNextLabel');
    expect(preparation).toContain('function onboardingPageLabel');
    expect(preparation).toContain('function onboardingNextLabel');
    expect(fitPager).toContain('pageLabel?:');
    expect(fitPager).toContain('nextLabel?:');
    expect(fitPager).toContain('`Page ${index + 1}`');
    expect(fitPager).toContain("?? 'More'");
    expect(fitPager).toContain('reveal(target: HTMLElement)');
  });

  it('reveals the whole selected/focused home card after layout without refocusing or fighting scrolling', () => {
    expect(preparation).toContain('function scheduleHomeCardReveal(target: HTMLElement)');
    expect(preparation).toContain('function homeCardIsFullyVisible(target: HTMLElement)');
    expect(preparation).toContain('function scrollHomeCardIntoView(target: HTMLElement)');
    expect(preparation).toContain('function cancelPendingHomeCardReveal()');
    expect(preparation).toContain('scheduleHomeCardReveal(target);');
    expect(preparation).toContain("window.addEventListener('wheel', finish, { capture: true, passive: true });");
    expect(preparation).toContain("window.addEventListener('touchstart', finish, { capture: true, passive: true });");
    expect(preparation).toContain("window.addEventListener('pointerdown', finish, { capture: true, passive: true });");
    expect(preparation).toContain('cancelPendingHomeCardReveal();');
    expect(fitPager).toContain('previousScrollTop');
    expect(fitPager).toContain('container.scrollTop = current === previousPage ? previousScrollTop : 0');
  });

  it('keeps the onboarding Ground rail summary truthful without changing setup state', () => {
    expect(preparation).toContain('function onboardingGroundSummary()');
    expect(preparation).toContain("if (mode !== 'career' || !needsSetup()) return null;");
    expect(preparation).toContain("return home ? { value: home.name, detail: 'Home ground' } : { value: 'Home region', detail: 'Choose a home region' };");
    expect(preparation).toContain('ground: onboardingGround ?? { value: area.name');
  });

  it('keeps the preview name label in sync while typing without rerendering', () => {
    expect(preparation).toContain('function previewDogLabel(breedId: string, name?: string): string');
    expect(preparation).toContain("return name?.trim() || getBreed(breedId).name;");
    expect(preparation).toContain('function syncPreviewLabel(): void');
    expect(preparation).toContain("const label = dogStage.querySelector<HTMLElement>('.dog-stage-labels .dog-stage-tag strong');");
    expect(preparation).toContain('if (label.textContent !== text) label.textContent = text;');
    expect(preparation).toContain('label: previewDogLabel(lead.breedId, lead.name)');
    expect(preparation).toContain('label: previewDogLabel(second.breedId, second.name)');
    expect(preparation).toContain("node('strong', previewDogLabel(lead.breedId, lead.name))");
    const inputBlock = preparation.match(/name\.addEventListener\('input',[\s\S]*?\n  \}\);/)?.[0] ?? '';
    expect(inputBlock).toContain('syncPreviewLabel();');
    expect(inputBlock).not.toContain('render(');
  });
});
