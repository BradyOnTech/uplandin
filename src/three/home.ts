import './home.css';
import './huntJournal.css';
import './fitPager.css';
import { fitPages, type FitPager } from './fitPager';
import { dogGrown, loadCareer } from '../game/career';
import { dateLabel } from '../game/season';
import { saveGameplayMode, type GameplayMode } from '../game/gameplayMode';
import { openHuntJournal } from './huntJournalView';
import { enableOfflineHunts, requestOfflineUpdate, type OfflineUpdateState } from './offline';
import { sendWaitingReports } from './playReports';
import { focusOpened, mountWhatsNew } from './whatsNew';
import { homeInstallUpdateControl } from './homeInstall';
import { propertyMenuArt, titleMenuArt } from './menuArt';
import { AREAS } from '../game/areas';
import { BREEDS, getBreed } from '../game/breeds';
import { loadQuickConfig } from '../game/quick';
import { loadedFieldShortcutHref } from '../game/preparationFlow';
import { coatLabel, isModeledBreed, modelForBreed, resolveCoatFor } from '../game/dogCoats';
import { coatSwatch } from './dogs/coatSwatch';
import { dogPortraits, showDogPortrait } from './dogs/dogPortrait';
import { DEFAULT_DOG_STYLE, DOG_STYLE_KEY, DOG_STYLE_LABELS, DOG_STYLE_SELECTABLE, DOG_STYLES, effectiveDogStyle, preferredDogStyle, saveDogStyle, type DogStyle } from './dogs/dogStyle';
import { menuMusicOnFirstGesture } from './menuMusic';
import { bindReducedMotionRoot } from './cameraComfort';
import { bindPadMenus } from './padMenus';

bindPadMenus();

bindReducedMotionRoot();

const root = document.getElementById('home')!;
let career = loadCareer();
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag); element.textContent = text; element.className = className; return element;
}
function link(text: string, href: string, className = ''): HTMLAnchorElement { const element = node('a', text, className); element.href = href; return element; }
function button(text: string, action: () => void, className = ''): HTMLButtonElement {
  const element = node('button', text, className); element.type = 'button'; element.addEventListener('click', action); return element;
}
// The classic 2D hunt is retired from the menus: every link opens the 3D field.
const renderer: GameplayMode = '3d';
const art = node('img', '', 'home-landscape'); art.alt = ''; art.decoding = 'async';
art.addEventListener('error', () => { art.classList.add('is-missing'); root.classList.add('home-art-missing'); }, { once: true });
art.src = titleMenuArt;
root.append(node('div', '', 'home-fallback'), art, node('div', '', 'home-shade'));
const frame = node('div', '', 'home-frame');
const header = node('header', '', 'home-masthead');
header.append(node('span', 'UPLANDIN', 'home-wordmark'), node('span', 'A FIELD. A GOOD DOG. A DAY WELL SPENT.', 'home-motto'));
const settings = button('Play settings', () => showSettings(settings), 'home-settings'); header.append(settings);
// The dog art style was the last play setting here; install help stays in the footer.
settings.hidden = !DOG_STYLE_SELECTABLE;
const main = node('main', '', 'home-main');
const introduction = node('div', '', 'home-introduction');
const headline = node('h1');
headline.append(node('span', 'Follow the dog. ', 'home-title-line'), node('span', 'Find your country.', 'home-title-line home-title-line-accent'));
introduction.append(node('p', 'THE COUNTRY IS CALLING', 'home-eyebrow'), headline, node('p', 'From the plum thickets to the high rimrock. Pick your ground, take a good dog, and see what the day brings.', 'home-description'));
const actions = node('nav', '', 'home-actions'); actions.setAttribute('aria-label', 'Choose your hunt');
const quick = link('', './prepare3d.html?mode=quick', 'home-action home-action-primary');
quick.append(node('span', '01', 'home-action-index'), node('span', 'Quick Hunt', 'home-action-title'), node('span', 'Any ground. Your own pace.', 'home-action-detail'), node('span', '↗', 'home-action-arrow'));
const quickDetail = quick.querySelector<HTMLElement>('.home-action-detail')!;
const hasCareer = career.kennel.length > 0;
function careerDetail(): string {
  if (!career.kennel.length) return 'Raise your dogs. Build a hunting life.';
  const lead = career.kennel.find(dog => dog.id === career.activeDogId) ?? career.kennel[0];
  return `${lead.name} · ${dateLabel(career.date)} · ${career.kennel.length} ${career.kennel.length === 1 ? 'dog' : 'dogs'} in the kennel`;
}
const careerLink = link('', './prepare3d.html?mode=career', `home-action home-action-career${hasCareer ? ' is-returning' : ''}`);
careerLink.append(node('span', '02', 'home-action-index'), node('span', hasCareer ? 'Continue your season' : 'Start a season', 'home-action-title'), node('span', careerDetail(), 'home-action-detail'), node('span', '↗', 'home-action-arrow'));
careerLink.querySelector('.home-action-index')!.textContent = '03';
// One-tap preserve day. The saved Quick setup, method and challenge stay as they were.
const loaded = button('', () => launchLoadedField(), 'home-action home-action-loaded');
loaded.append(node('span', '02', 'home-action-index'), node('span', 'Loaded field', 'home-action-title'), node('span', 'One-tap preserve day. Your Quick setup stays as it is.', 'home-action-detail'), node('span', '↗', 'home-action-arrow'));
const training = link('', './training3d.html?mode=quick', 'home-action');
training.append(node('span', '04', 'home-action-index'), node('span', 'Training Grounds', 'home-action-title'), node('span', 'Develop your dog. Try a short field challenge.', 'home-action-detail'), node('span', '↗', 'home-action-arrow'));
actions.append(quick, loaded, careerLink, training); introduction.append(actions); main.append(introduction);

function launchLoadedField(): void {
  // Read the saved setup for this outing only; never write back a temp method,
  // property or Loaded preference.
  saveGameplayMode('3d');
  location.assign(loadedFieldShortcutHref(loadQuickConfig()));
}
const side = node('div', '', 'home-side');
// Your dog, as it will walk out of the truck, one tap from the dog chooser.
const dogCard = link('', './prepare3d.html?mode=quick&step=dog', 'home-dog');
dogCard.setAttribute('aria-label', 'Your dog. Choose your dog');
const grounds = node('aside', '', 'home-grounds'); grounds.setAttribute('aria-labelledby', 'home-grounds-title');
const groundsHeading = node('div', '', 'home-grounds-heading'); const groundsTitle = node('h2', 'Find your ground'); groundsTitle.id = 'home-grounds-title';
groundsHeading.append(groundsTitle, node('span', 'FOUR DISTINCT HUNTS')); grounds.append(groundsHeading);
const previews: HTMLAnchorElement[] = [];
for (const [id, title, description, number] of [
  ['quail-fields', 'Quail Fields', 'Plum thickets & covey rises', '01'], ['pheasant-coverts', 'Cattail Coverts', 'Heavy cover & close flushes', '02'],
  ['chukar-ridge', 'Chukar Ridge', 'High benches & rimrock', '03'], ['sharptail-prairie', 'Sharptail Prairie', 'Big skies & open country', '04'],
]) {
  const preview = link('', '', 'home-ground'); preview.dataset.area = id;
  const image = node('img'); image.alt = ''; image.decoding = 'async';
  image.addEventListener('error', () => preview.classList.add('is-art-missing'), { once: true });
  image.src = propertyMenuArt(id)!;
  const copy = node('div'); copy.append(node('span', number, 'home-ground-index'), node('h3', title), node('p', description));
  const groundArt = node('span', '', 'home-ground-art'); groundArt.dataset.initial = title[0];
  groundArt.append(image); preview.append(groundArt, copy, node('span', '↗', 'home-ground-arrow')); grounds.append(preview); previews.push(preview);
}
side.append(dogCard, grounds); main.append(side);
const footer = node('footer', '', 'home-footer');
const utilities = node('nav'); utilities.setAttribute('aria-label', 'Equipment and records');
const journal = button('Field journal', () => openHuntJournal(loadCareer(), journal));
utilities.append(link('Gun rack', './shotguns3d.html'), journal, button('Install & offline', () => showSettings(installButton)));
const installButton = utilities.lastElementChild as HTMLButtonElement;
footer.append(utilities);
// The version this copy is, at a glance; it opens What's new.
const whatsNew = mountWhatsNew(footer, () => syncInstallUpdate());
frame.append(header, main, footer); root.append(frame);
function syncLinks(): void {
  for (const [element, mode] of [[quick, 'quick'], [careerLink, 'career']] as const) element.href = `./prepare3d.html?mode=${mode}&renderer=${renderer}`;
  for (const preview of previews) preview.href = `./prepare3d.html?mode=quick&renderer=${renderer}&area=${preview.dataset.area}`;
  syncDog();
}
/** The Quick action describes the Quick setup itself, never career history or a borrowed default. */
function quickSetupDetail(config: { areaId: string; breedId: string }): string {
  const area = AREAS.find(area => area.id === config.areaId);
  const breed = BREEDS.find(breed => breed.id === config.breedId);
  return area && breed ? `Setup: ${area.name} · ${breed.name}` : 'Pick a dog and ground.';
}
function syncDog(): void {
  const lead = career.kennel.find(d => d.id === career.activeDogId);
  const quickSetup = loadQuickConfig();
  const breedId = lead?.breedId ?? quickSetup.breedId, coatId = lead ? lead.coatId : quickSetup.coatId;
  const threeD = renderer === '3d', breed = getBreed(breedId), model = modelForBreed(breedId);
  const style: DogStyle = effectiveDogStyle(model, preferredDogStyle());
  dogCard.href = `./prepare3d.html?mode=${lead ? 'career' : 'quick'}&renderer=${renderer}&step=dog`;
  dogCard.dataset.mode = lead ? 'career' : 'quick';
  dogCard.dataset.own = String(!!lead);
  dogCard.setAttribute('aria-label', lead ? `${lead.name}, your working dog. Choose your dog` : `Your quick hunt dog, ${breed.name}. Choose your dog`);
  dogCard.replaceChildren();
  const portrait = node('span', '', 'home-dog-portrait');
  portrait.append(node('span', breed.name.split(' ').map(w => w[0]).join('').slice(0, 3), 'home-dog-monogram'));
  if (threeD || isModeledBreed(breedId)) {
    const image = node('img'); image.alt = ''; image.decoding = 'async';
    image.addEventListener('load', () => { portrait.dataset.art = 'ready'; }, { once: true });
    showDogPortrait(image, dogPortraits(model, style, resolveCoatFor(breedId, coatId), lead ? dogGrown(career, lead) : 1), () => image.remove()); portrait.prepend(image);
  }
  const copy = node('span', '', 'home-dog-copy');
  copy.append(node('span', lead ? 'YOUR WORKING DOG' : 'YOUR QUICK HUNT DOG', 'home-dog-eyebrow'), node('strong', lead?.name ?? breed.name));
  const detail = node('span', '', 'home-dog-detail');
  if (threeD) { const chip = node('span', '', 'home-dog-swatch'); chip.style.background = coatSwatch(resolveCoatFor(breedId, coatId)); detail.append(chip); }
  detail.append(document.createTextNode([lead ? breed.name : null, threeD ? coatLabel(breedId, coatId) : null, threeD && DOG_STYLE_SELECTABLE ? DOG_STYLE_LABELS[style].label : null].filter(Boolean).join(' · ')));
  copy.append(detail, node('span', 'Choose your dog →', 'home-dog-action'));
  dogCard.append(portrait, copy);
  quickDetail.textContent = quickSetupDetail(quickSetup);
}
syncLinks();
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  career = loadCareer();
  careerLink.classList.toggle('is-returning', career.kennel.length > 0);
  careerLink.querySelector('.home-action-title')!.textContent = career.kennel.length ? 'Continue your season' : 'Start a season';
  careerLink.querySelector('.home-action-detail')!.textContent = careerDetail();
  syncLinks();
});

const dialog = node('dialog', '', 'home-dialog'); dialog.setAttribute('aria-labelledby', 'home-settings-title');
const dialogHeader = node('header'); const titleWrap = node('div'); titleWrap.append(node('p', 'MAKE YOURSELF AT HOME', 'home-eyebrow'));
const title = node('h2', DOG_STYLE_SELECTABLE ? 'Play your way' : 'Install & offline'); title.id = 'home-settings-title'; titleWrap.append(title);
const close = button('Close', () => dialog.close(), 'home-dialog-close'); dialogHeader.append(titleWrap, close);
const dialogContent = node('div', '', 'home-dialog-content');
// One art style for every dog, while the house style is still being chosen.
const styleField = node('fieldset'); styleField.append(node('legend', 'Dog art style'));
const styleChoices = node('div', '', 'home-renderer-choices home-style-choices');
const styleOptions: [DogStyle | 'breed', string, string][] = [['breed', 'Breed default', `${DEFAULT_DOG_STYLE.gsp} GSP · ${DEFAULT_DOG_STYLE['english-setter']} setter`], ...DOG_STYLES.map(s => [s, DOG_STYLE_LABELS[s].label, DOG_STYLE_LABELS[s].detail] as [DogStyle, string, string])];
for (const [id, label, detail] of styleOptions) {
  const choice = button('', () => {
    if (id === 'breed') { try { localStorage.removeItem(DOG_STYLE_KEY); } catch { /* optional */ } } else saveDogStyle(id);
    syncStyle(); syncDog();
  }, 'home-renderer-choice');
  choice.dataset.style = id; choice.append(node('strong', label), node('span', detail)); styleChoices.append(choice);
}
styleField.append(styleChoices, node('p', 'Compare both styles side by side on the Dog step of hunt preparation.', 'home-settings-help'));
if (DOG_STYLE_SELECTABLE) dialogContent.append(styleField);
function syncStyle(): void { const current = preferredDogStyle() ?? 'breed'; styleChoices.querySelectorAll('button').forEach(choice => choice.setAttribute('aria-pressed', String(choice.dataset.style === current))); }
syncStyle();
const install = node('section', '', 'home-install'); install.append(node('h3', 'Take the whole game with you'), node('p', 'On iPhone or iPad, use Safari’s Share menu and Add to Home Screen. On Android or desktop, choose Install in your browser. The installed game opens without browser bars.'));
const offline = node('p', '', 'home-offline-status'); offline.id = 'offline-status'; offline.setAttribute('role', 'status');
const updateStatus = node('p', '', 'home-offline-status'); updateStatus.setAttribute('role', 'status');
const update = button('Update game', requestOfflineUpdate, 'home-update'); update.hidden = true;
// A waiting update is the first thing in the popup, not the last.
const updateSection = node('section', '', 'home-dialog-update'); updateSection.hidden = true; updateSection.append(updateStatus, update);
install.append(offline); dialogContent.append(updateSection, install);
const dialogPager = node('div', '', 'home-dialog-pager');
dialog.append(dialogHeader, dialogContent, dialogPager); document.body.append(dialog);
let opener: HTMLElement | undefined;
let settingsFit: FitPager | null = null;
function showSettings(from: HTMLElement): void {
  opener = from; dialog.showModal(); focusOpened(title, close);
  settingsFit ??= fitPages(dialogContent, { nav: dialogPager, key: 'home-settings' });
  settingsFit.reveal(updateSection.hidden ? install : updateSection); settingsFit.refresh();
}
dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));
let updateState: OfflineUpdateState = 'none';
function syncInstallUpdate(): void {
  const control = homeInstallUpdateControl(updateState, whatsNew.readyText());
  update.hidden = !control.showAction;
  update.disabled = control.actionDisabled;
  update.textContent = control.actionLabel;
  // A waiting ready update names its build once the server has said which it is;
  // failed or unsafe states keep the live message but never a dead update action.
  updateStatus.textContent = control.status;
  updateSection.hidden = !control.status && !control.showAction;
}
enableOfflineHunts({ canReload: () => true, onUpdateState: state => {
  updateState = state; syncInstallUpdate(); whatsNew.updateState(state);
} });
whatsNew.showIfUpdated();
// A performance recording made with no signal, or cut short, goes now.
void sendWaitingReports();
menuMusicOnFirstGesture();
