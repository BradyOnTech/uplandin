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
import { createMenuStage } from './menuStage';
import { AREAS } from '../game/areas';
import { BREEDS } from '../game/breeds';
import { loadQuickConfig } from '../game/quick';
import { loadedFieldShortcutHref } from '../game/preparationFlow';
import { modelForBreed, resolveCoatFor } from '../game/dogCoats';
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
// The name stands on the horizon, behind the near hill; the page's own heading says it too.
const stage = createMenuStage(root), lettering = node('div', 'UPLANDIN', 'home-name');
stage.horizon.append(lettering); stage.scene({ title: true });
const frame = node('div', '', 'home-frame');
frame.append(node('h1', 'Uplandin', 'menu-unseen'));
const menu = node('nav', '', 'home-menu'); menu.setAttribute('aria-label', 'Main menu');
function item(element: HTMLElement, label: string): HTMLElement {
  element.classList.add('home-item'); element.append(node('span', label, 'home-item-label'), node('span', '', 'home-item-detail')); return element;
}
const say = (element: HTMLElement, text: string, part: 'label' | 'detail' = 'detail') => { element.querySelector(`.home-item-${part}`)!.textContent = text; };
const quick = link('', ''), careerLink = link('', ''), training = link('', './training3d.html?mode=quick');
// One press to a preserve day. The saved Quick setup, method and challenge stay as they were.
const loaded = button('', () => {
  saveGameplayMode('3d');
  location.assign(loadedFieldShortcutHref(loadQuickConfig()));
});
item(quick, 'Quick hunt'); item(careerLink, ''); item(loaded, 'Preserve day'); item(training, 'Training');
say(loaded, 'Plenty of birds, no daily limit'); say(training, 'Dog drills and wing shooting');
const footer = node('footer', '', 'home-foot');
const utilities = node('nav'); utilities.setAttribute('aria-label', 'Equipment and records');
const journal = button('Journal', () => openHuntJournal(loadCareer(), journal));
const installButton = button('Install', () => showSettings(installButton));
utilities.append(link('Gun rack', './shotguns3d.html'), journal, installButton);
footer.append(utilities);
// The version this copy is, at a glance; it opens What's new.
const whatsNew = mountWhatsNew(footer, () => syncInstallUpdate());
frame.append(menu, footer); root.append(frame);

/** The Quick hunt describes the Quick setup itself, never career history or a borrowed default. */
function quickSetupDetail(config: { areaId: string; breedId: string }): string {
  const area = AREAS.find(area => area.id === config.areaId);
  const breed = BREEDS.find(breed => breed.id === config.breedId);
  return area && breed ? `${area.name} · ${breed.name}` : 'Pick a dog and ground';
}
/** What the menu says and which dog stands in it: the career's lead dog, or the Quick hunt's. */
function sync(): void {
  const lead = career.kennel.find(dog => dog.id === career.activeDogId) ?? career.kennel[0], setup = loadQuickConfig();
  for (const [element, mode] of [[quick, 'quick'], [careerLink, 'career']] as const) element.href = `./prepare3d.html?mode=${mode}&renderer=${renderer}`;
  say(quick, quickSetupDetail(setup));
  say(careerLink, lead ? 'Continue season' : 'Start a season', 'label');
  say(careerLink, lead ? `${lead.name} · ${dateLabel(career.date)}` : 'Raise a pup and hunt it for years');
  menu.replaceChildren(...lead ? [careerLink, quick] : [quick, careerLink], loaded, training);
  const breedId = lead?.breedId ?? setup.breedId, model = modelForBreed(breedId);
  stage.dogs([{ breed: model, coat: resolveCoatFor(model, lead ? lead.coatId : setup.coatId), style: effectiveDogStyle(model, preferredDogStyle()), grown: lead ? dogGrown(career, lead) : 1 }], 'point');
}
sync();
window.addEventListener('pageshow', event => { if (event.persisted) { career = loadCareer(); sync(); } });

const dialog = node('dialog', '', 'home-dialog'); dialog.setAttribute('aria-labelledby', 'home-settings-title');
const dialogHeader = node('header'); const titleWrap = node('div'); 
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
    syncStyle(); sync();
  }, 'home-renderer-choice');
  choice.dataset.style = id; choice.append(node('strong', label), node('span', detail)); styleChoices.append(choice);
}
styleField.append(styleChoices, node('p', 'Compare both styles side by side on the Dog step of hunt preparation.', 'home-settings-help'));
if (DOG_STYLE_SELECTABLE) dialogContent.append(styleField);
function syncStyle(): void { const current = preferredDogStyle() ?? 'breed'; styleChoices.querySelectorAll('button').forEach(choice => choice.setAttribute('aria-pressed', String(choice.dataset.style === current))); }
syncStyle();
const install = node('section', '', 'home-install'); install.append(node('h3', 'Play it anywhere'), node('p', 'On iPhone or iPad, use Safari’s Share menu and Add to Home Screen. On Android or desktop, choose Install in your browser. The installed game opens without browser bars.'));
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
