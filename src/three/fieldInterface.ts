import { bindFieldPad, mountPadSettings } from './fieldPad';
import { padInUse } from './gamepad';
import { PhotoMode, type PhotoHost } from './photoMode';
import { parseTraining, TRAINING_DRILLS } from '../game/training';
import { huntAssists, onHuntAssists } from './assistsRuntime';
import { createAssistsPanel } from './assistsPanel';
import { mountAudioMixer } from './audioMixer';
import { mountCameraComfort } from './cameraComfort';
import { fitPages, type FitPager } from './fitPager';
import './fitPager.css';
import './fieldJournalMenus.css';
import { HuntArrivalController } from './huntArrivalController';
import { arrivalDayLine, arrivalKitLine, arrivalRegionLabel } from './huntArrival';
import { isFalconryPractice } from '../game/falconryPractice';
import { loadHawk, seasonLine } from '../game/hawkSeason';
import { bindTouchActionControl, bindTouchHoldControl } from './touchActionControl';
import { bindTouchShotControl } from './touchShotControl';
import { choosePhoneQuality, graphicsAdvice, isPhone, matchedQuality, phoneWantsHigh } from './graphicsChip';
import { preferredInputMode, saveInputMode, usesTouchControls, touchSensitivity, saveTouchSensitivity, shotSightPicture, saveShotSightPicture, shotAssistancePreference, saveShotAssistancePreference, type InputMode } from './inputMode';
import { resolveShotAssistance, type ShotAssistancePreference } from './shotAssistance';
import { HUNT_CHALLENGES, HUNT_CHALLENGE_KEY, parseHuntChallenge } from '../game/huntChallenge';
import { build3DPreparationHref, parseHuntLaunch, resolveThreeHuntChallenge, resolveThreeHuntProfile } from '../game/gameplayMode';
import { parseSignatureHuntId, signatureHuntSummary, type SignatureHuntSummary } from '../game/signatureHunt';
import { applySignatureHuntField } from './signatureHuntCard';
import { GUNS, getGun, unlockedGuns } from '../game/guns';
import { loadCareer, readCareerState, saveCareerResult } from '../game/career';
import { stageTailgate, takeTailgatePhoto } from './tailgatePhoto';
import { loadQuickConfig, saveQuickConfig } from '../game/quick';
import { getAudioMix, setAudioEnabled, unlockAudio } from '../audio';
import { huntSting, menuMusicOnFirstGesture, type MenuMusic } from './menuMusic';
import type { LandscapeModel } from '../game/landscape';
import type { Engine, Quality } from './engine';
import type { TimeOfDay } from './palette';
import { huntingDoctrine } from '../game/huntDoctrine';
import { getSpecies } from '../game/species';
import type { GunSystem } from './subsystems/gun';
import type { Hunt3DSystem } from './subsystems/hunt3d';
import { requestOfflineUpdate, type OfflineUpdateState } from './offline';
import { openHuntJournal } from './huntJournalView';
import { showCareerSaveFailure } from './careerRecovery';
import { FieldGuide, FIELD_GUIDE_KEY, readFieldGuide, type GuideInput } from './fieldGuide';
import { SoundCaptionTracker } from './fieldSoundCaptions';
import { nearestPublicTrailM } from './fieldHudModel';
import { focusedFieldDog } from './fieldDogFocus';
import type { BirdsSystem } from './subsystems/birds';
import type { PlayerSystem } from './subsystems/player';
import { enhanceMenuSelects } from './menuSelect';
import { FrameReadout, frameReadoutOn } from './frameReadout';

/** Lifecycle UI owns pause and preferences, never hunt outcomes. */
export class FieldInterface {
  private abort = new AbortController();
  private entered = false;
  private trayTimer: ReturnType<typeof setTimeout> | undefined;
  private arrival?: HuntArrivalController;
  private readyState = false;
  private complete = false;
  private lostContext = false;
  private overlay = document.getElementById('field-overlay')!;
  private enter = document.getElementById('enter-field') as HTMLButtonElement;
  private status = document.getElementById('loading-status')!;
  private progress = document.getElementById('loading-progress') as HTMLProgressElement;
  private touch = usesTouchControls();
  private capture = new URLSearchParams(location.search).has('capture');
  private launch = parseHuntLaunch(location.search);
  private signatureCard: SignatureHuntSummary | null = signatureHuntSummary(parseSignatureHuntId(location.search));
  private menuPager: FitPager | null = null;
  private activeChallenge = resolveThreeHuntChallenge(location.search);
  private updateState: OfflineUpdateState = 'none';
  private falconry = resolveThreeHuntProfile(location.search).quick?.huntingMethod === 'goshawk';
  /** Training, capture and falconry keep the full first-open menu. */
  private skipsArrival = this.capture || this.falconry || isFalconryPractice(location.search) || !!parseTraining(location.search);
  private arrivalPrepared = false;
  private areaName = '';
  private dropName = '';
  private regionLabel = '';
  /** The menu theme plays over the arrival menu, until the hunter walks out. */
  private music: MenuMusic | null = null;
  private guide = new FieldGuide(readFieldGuide((() => { try { return localStorage; } catch { return null; } })()));
  private guideSaved = JSON.stringify(this.guide.snapshot());
  private guideElapsed = 0;
  private guideContextKey = '';
  private soundCaptions?: SoundCaptionTracker;
  private arrivalReviewExpanded = false;
  private menuSelects?: ReturnType<typeof enhanceMenuSelects>;
  private frameReadout?: FrameReadout;
  private photo: PhotoMode;
  constructor(private engine: Engine, landscape: LandscapeModel, camera?: Pick<PhotoHost, 'lens' | 'look'>) {
    const signal = this.abort.signal;
    this.photo = new PhotoMode({ engine, areaId: landscape.area.id, lens: camera?.lens ?? (() => null), look: camera?.look ?? (() => undefined),
      closed: () => { if (!this.complete) this.pause(); } });
    if (!this.capture) {
      mountPadSettings(document.getElementById('field-settings'), document.getElementById('field-instructions'), engine.ctx.events, this.falconry);
      bindFieldPad({ engine, falconry: this.falconry, signal, pause: () => this.pause(), resume: () => { if (this.entered) this.resume(); },
        photo: () => this.openPhoto(), photoOpen: () => this.photo.open });
      const photoButton = document.createElement('button');
      photoButton.type = 'button'; photoButton.id = 'field-photo'; photoButton.textContent = 'Photo mode';
      photoButton.addEventListener('click', () => this.openPhoto(), { signal });
      document.getElementById('mobile-hunt-actions')?.before(photoButton);
      window.addEventListener('keydown', event => {
        if (event.code !== 'KeyP' || event.repeat || event.ctrlKey || event.metaKey || event.altKey
          || (event.target as HTMLElement | null)?.closest?.('input,textarea,select,dialog')) return;
        event.preventDefault(); this.openPhoto();
      }, { signal });
    }
    this.areaName = landscape.area.name;
    this.dropName = landscape.dropPoint.name;
    if (!this.capture) this.music = menuMusicOnFirstGesture();
    const tabs = Array.from(this.overlay.querySelectorAll<HTMLButtonElement>('[data-field-tab]'));
    // Each tab fits the card; what does not fit pages instead of scrolling.
    const pagerNav = document.getElementById('field-menu-pager');
    const pageContainers: Record<string, string> = { hunt: '#field-panel-hunt', settings: '#field-settings', guide: '#field-instructions' };
    const selectTab = (tab: HTMLButtonElement) => {
      for (const item of tabs) {
        const selected = item === tab;
        item.setAttribute('aria-selected', String(selected)); item.tabIndex = selected ? 0 : -1;
        document.getElementById(item.getAttribute('aria-controls')!)!.hidden = !selected;
      }
      this.overlay.querySelector('.field-menu-body')!.scrollTop = 0;
      this.menuPager?.dispose(); this.menuPager = null;
      const container = this.overlay.querySelector<HTMLElement>(pageContainers[tab.dataset.fieldTab ?? 'hunt'] ?? '');
      if (container && pagerNav) {
        this.menuPager = fitPages(container, { nav: pagerNav, key: `field:${tab.dataset.fieldTab}` });
        this.settlePager();
      }
    };
    queueMicrotask(() => { const active = tabs.find(t => t.getAttribute('aria-selected') === 'true') ?? tabs[0]; if (active) selectTab(active); });
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => selectTab(tab), { signal });
      tab.addEventListener('keydown', event => {
        const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
          : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); selectTab(tabs[next]); tabs[next].focus();
      }, { signal });
    });
    const arrivalReview = document.getElementById('field-arrival-review')!;
    arrivalReview.addEventListener('click', () => {
      if (!this.arrivalPrepared || this.entered) return;
      this.arrivalReviewExpanded = !this.arrivalReviewExpanded;
      this.syncArrivalMenu();
      if (this.arrivalReviewExpanded) { selectTab(tabs[0]); tabs[0].focus(); this.settlePager(); }
      else arrivalReview.focus();
    }, { signal });
    this.syncArrivalMenu();
    const preparationLink = document.getElementById('field-preparation') as HTMLAnchorElement | null;
    if (preparationLink) preparationLink.href = build3DPreparationHref(location.search, landscape.area.id, landscape.dropPoint.id);
    document.body.classList.toggle('capture', this.capture);
    document.body.classList.toggle('touch-controls-active', this.touch);
    const placeEndControl = () => {
      const end = document.getElementById('end-hunt')!;
      document.getElementById('mobile-hunt-actions')!.append(end);
    };
    placeEndControl();
    const tips = document.getElementById('field-guide-enabled') as HTMLInputElement;
    tips.checked = !this.guide.snapshot().disabled;
    document.getElementById('field-guide-preferences')!.hidden = this.falconry;
    tips.addEventListener('change', () => {
      this.guide.setEnabled(tips.checked); this.persistGuide();
      const line = document.getElementById('first-hunt-guide')!;
      line.hidden = true;
      delete line.dataset.cue;
    }, { signal });
    document.getElementById('field-guide-repeat')!.addEventListener('click', () => {
      this.guide.reset(); tips.checked = true; this.persistGuide();
      document.getElementById('field-guide-status')!.textContent = 'Tips will return when they fit your next action.';
    }, { signal });
    // Reuse the engine's presentation loop; no separate timer or simulation
    // writes. Dependencies are read only after all systems report ready.
    engine.register({ id: 'field-guide', init() {}, update: (_ctx, dt) => this.updateGuide(dt) });
    this.bindGuideLifecycle(signal);
    document.getElementById('field-title')!.textContent = landscape.area.name;
    const doctrine = huntingDoctrine(landscape.area.id);
    this.regionLabel = arrivalRegionLabel(doctrine.region);
    const arrivalKicker = document.getElementById('field-arrival-kicker');
    if (arrivalKicker) arrivalKicker.textContent = this.regionLabel;
    this.overlay.querySelector('.eyebrow')!.textContent=`UPLANDIN · ${doctrine.region}`;
    document.getElementById('field-description')!.textContent=doctrine.description;
    const species = [...new Set(landscape.area.speciesMix.map((share) => getSpecies(share.speciesId).name))];
    const speciesLine = document.getElementById('field-species');
    if (speciesLine) speciesLine.textContent = species.join(' · ');
    const method = document.getElementById('field-method');
    if (method) method.textContent = doctrine.method;
    this.overlay.querySelector('.field-tip')!.textContent=doctrine.tip;
    if (this.falconry) {
      document.body.classList.add('falconry-hunt');
      document.getElementById('field-description')!.textContent=isFalconryPractice(location.search)
        ? 'A goshawk on the fist. A finished pointing dog. Work the cover together.'
        : (hawk => `${hawk.name} on the fist. A finished pointing dog. ${seasonLine(hawk)}`)(loadHawk());
      document.getElementById('field-method')!.textContent='GOSHAWK · FROM THE FIST · QUICK HUNT';
      const instructions=document.getElementById('field-instructions')!;
      instructions.innerHTML=`
        <section tabindex="0" class="field-help-card desktop-instructions" aria-labelledby="help-goshawk-move-title">
          <p class="field-help-kicker">Goshawk · Move &amp; dog</p>
          <h4 id="help-goshawk-move-title">Work the field</h4>
          <dl class="field-help-keys">
            <div><dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>Walk</dd></div>
            <div><dt><kbd>B</kbd></dt><dd>Keep walking; again to stop</dd></div>
            <div><dt><kbd>Shift</kbd></dt><dd>Run</dd></div>
            <div><dt><span class="help-mouse">Mouse</span></dt><dd>Look</dd></div>
            <div><dt><kbd>Q</kbd></dt><dd>Whistle the dog</dd></div>
            <div><dt><kbd>M</kbd></dt><dd>Survey map</dd></div>
            <div><dt><kbd>Esc</kbd></dt><dd>Pause &amp; field guide</dd></div>
          </dl>
        </section>
        <section tabindex="0" class="field-help-card desktop-instructions" aria-labelledby="help-goshawk-hawk-title">
          <p class="field-help-kicker">The goshawk</p>
          <h4 id="help-goshawk-hawk-title">Slip, recall, pick up</h4>
          <dl class="field-help-keys">
            <div><dt><kbd>Space</kbd></dt><dd>Slip the hawk at the flush</dd></div>
            <div><dt><kbd>R</kbd></dt><dd>Recall the hawk</dd></div>
            <div><dt><kbd>F</kbd></dt><dd>Follow the hawk, or return to your own eyes</dd></div>
            <div><dt><kbd>E</kbd></dt><dd>Pick up the hawk</dd></div>
          </dl>
          <p class="field-help-small">Without mouse lock: drag to look, <kbd>Space</kbd> slips the hawk.</p>
        </section>
        <section tabindex="0" class="field-help-card touch-instructions" aria-labelledby="help-goshawk-touch-move-title">
          <p class="field-help-kicker">01 · Goshawk touch</p>
          <h4 id="help-goshawk-touch-move-title">Walk, look &amp; whistle</h4>
          <dl class="field-help-keys">
            <div><dt><span class="help-mouse">Drag left</span></dt><dd>Walk; drag farther to run</dd></div>
            <div><dt><span class="help-mouse">Drag right</span></dt><dd>Look</dd></div>
            <div><dt><span class="help-mouse">Whistle</span></dt><dd>Recall the dog; at heel, send it on</dd></div>
            <div><dt><span class="help-mouse">Phone sideways</span></dt><dd>Wider view of the field</dd></div>
          </dl>
        </section>
        <section tabindex="0" class="field-help-card touch-instructions" aria-labelledby="help-goshawk-touch-hawk-title">
          <p class="field-help-kicker">02 · Goshawk touch</p>
          <h4 id="help-goshawk-touch-hawk-title">Slip, recall, pick up</h4>
          <dl class="field-help-keys">
            <div><dt><span class="help-mouse">Slip</span></dt><dd>Tap at the flush to slip the hawk</dd></div>
            <div><dt><span class="help-mouse">Pick up</span></dt><dd>Walk to a catch and tap to bring the hawk to your fist</dd></div>
            <div><dt><span class="help-mouse">Recall hawk</span></dt><dd>Call the hawk back to the fist</dd></div>
            <div><dt><span class="help-mouse">Follow hawk</span></dt><dd>Go with the hawk; Hunter’s view brings you back</dd></div>
          </dl>
        </section>
        <p class="field-help-note">Walk in on the point. Face a rising bird and slip your goshawk. The view goes with the hawk until it lands. The dog comes to heel while the hawk flies. On a catch, the dog lies beside the hawk. Walk within arm’s reach and pick the hawk up onto your fist.</p>
        <p class="field-tip">After the hawk returns, whistle to send the dog hunting again.</p>`;
      document.getElementById('controls')!.innerHTML='WASD move · Shift run · Q whistle · M survey map<br>Space slip · R recall hawk · F follow hawk / hunter’s view · E pick up';
    }
    if (isFalconryPractice(location.search)) {
      document.getElementById('field-title')!.textContent='Cattail Coverts · Falconry practice';
      document.getElementById('field-description')!.textContent='One planted rooster, about 31 yards ahead. Your dog starts in scent and establishes the point. Walk in, face the flush, and slip.';
      this.overlay.querySelector('.field-tip')!.textContent='This drill uses a holding bird and a favorable wind. Catches and escapes play out normally. Use New drill for a fresh opportunity, or Repeat setup to try the same bird again.';
    }
    const mapToggle=document.getElementById('field-map-toggle') as HTMLButtonElement|null;
    if (mapToggle) mapToggle.hidden=this.capture || !this.entered;
    const property=document.getElementById('property-setting') as HTMLSelectElement;
    const propertyOption=document.getElementById('property-option')!;
    propertyOption.hidden=new URLSearchParams(location.search).has('play');
    property.value=landscape.area.id;
    property.addEventListener('change',()=>{
      if(this.entered || this.signatureCard)return;
      const url=new URL(location.href);url.searchParams.set('area',property.value);
      url.searchParams.delete('drop');url.searchParams.delete('seed');
      location.assign(url);
    },{signal});
    const light=document.getElementById('light-setting') as HTMLSelectElement;
    light.disabled=true;
    light.addEventListener('change',()=>{
      // The hour is part of the hunt (birds near the roost hold, a low sun
      // glares), so it is chosen before walking out and fixed after.
      if(!this.readyState||this.entered||this.signatureCard)return;
      this.engine.ctx.get<Hunt3DSystem>('hunt3d').retime(light.value as TimeOfDay);
      this.engine.setTimeOfDay(light.value as TimeOfDay);this.refreshArrivalInfo();this.engine.renderOnce();
      const url=new URL(location.href);url.searchParams.set('tod',light.value);history.replaceState(null,'',url);
    },{signal});
    this.engine.pause(!this.capture);
    this.enter.addEventListener('click', () => this.resume(), { signal });
    document.getElementById('shotgun-setting')!.addEventListener('change', (event) => {
      this.changeShotgun((event.target as HTMLSelectElement).value);
    }, { signal });
    document.getElementById('retry-field')!.addEventListener('click', () => location.reload(), { signal });
    document.getElementById('pause-hunt')!.addEventListener('click', () => this.pause(), { signal });
    for (const id of ['field-journal-open', 'summary-journal-open']) {
      const button = document.getElementById(id);
      button?.addEventListener('click', () => openHuntJournal(loadCareer(), button), { signal });
    }
    document.getElementById('app-update-button')!.addEventListener('click', () => {
      if (this.canApplyOfflineUpdate()) requestOfflineUpdate();
    }, { signal });
    document.addEventListener('keydown', (event) => {
      if (document.querySelector('dialog.menu-select-dialog[open]')) return;
      if ((document.getElementById('hunt-journal') as HTMLDialogElement | null)?.open) return;
      if (event.code === 'Escape' && document.body.classList.contains('field-map-open')) return;
      if (event.code === 'Escape' && this.readyState && !this.capture && !this.complete) {
        event.preventDefault();
        if (this.arrivalPrepared) {
          // The arrival card never starts the hunt on Esc; expanded details close back to it.
          if (this.arrivalReviewExpanded) this.collapseArrivalReview();
        } else if (this.arrival?.active) this.pause();
        else if (this.engine.ctx.paused) this.resume(); else this.pause();
      }
      const summary = document.getElementById('hunt-summary');
      const activeMenu = !this.overlay.hidden ? this.overlay : summary && !summary.hidden ? summary : null;
      if (event.code === 'Tab' && activeMenu) {
        const focusable = Array.from(activeMenu.querySelectorAll<HTMLElement>('button,select,input,a,summary'))
          .filter(element => element.tabIndex >= 0 && !element.closest('[hidden]') && !element.matches(':disabled') && element.getClientRects().length > 0);
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }, { signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.entered) this.pause(); }, { signal });
    window.addEventListener('blur', () => { if (this.entered && !this.capture) this.pause(); }, { signal });
    // Rotation cancels any held movement/trigger and waits for an intentional
    // resume after the phone has laid out its new viewport.
    window.addEventListener('orientationchange', () => { if (this.entered && !this.capture) this.pause(); }, { signal });
    const canvas = this.engine.ctx.renderer.domElement;
    canvas.tabIndex = 0;
    this.engine.ctx.events.addEventListener('field-map-state', ((event: CustomEvent<{ open: boolean }>) => {
      if (!this.readyState || this.complete) return;
      if (event.detail?.open) {
        this.engine.pause(true);
        if (document.pointerLockElement) document.exitPointerLock();
        document.body.classList.add('field-map-open');
      } else {
        document.body.classList.remove('field-map-open');
        this.engine.pause(false);
        canvas.focus();
        if (!this.touch && !padInUse()) canvas.requestPointerLock()?.catch(() => undefined);
      }
    }) as EventListener, { signal });
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault(); this.lostContext = true; this.pause();
      this.status.hidden = false; this.status.textContent = 'Graphics were interrupted. Waiting for the browser to restore the field…';
      this.enter.hidden = true;
      document.getElementById('retry-field')!.hidden = false;
    }, { signal });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lostContext = false; this.engine.renderOnce();
      this.refreshShotgunMenu();
      this.status.textContent = 'The field is ready again.'; this.enter.hidden = false;
      document.getElementById('retry-field')!.hidden = true;
    }, { signal });
    this.engine.ctx.events.addEventListener('hunt-complete', () => {
      this.complete = true; this.engine.pause(true);
      this.overlay.hidden = true;
      document.getElementById('touch-controls')!.hidden = true;
      document.getElementById('pause-hunt')!.hidden = true;
      if (mapToggle) mapToggle.hidden = true;
      document.getElementById('field-map')?.setAttribute('hidden', '');
      document.getElementById('end-hunt')!.hidden = true;
      document.getElementById('hunt-hud')?.setAttribute('hidden', '');
      document.getElementById('controls')?.setAttribute('hidden', '');
      const again = document.getElementById('hunt-again');
      (again && !again.hidden ? again : document.getElementById('hunt-menu'))?.focus();
      // Advanced report material joins the paged report copy, never the
      // clipped outer content box, so it stays reachable without pressing
      // into the day's photo, numbers and next actions.
      const summaryCopy = document.getElementById('hunt-summary-copy');
      const updates = document.getElementById('app-update-panel')!;
      summaryCopy?.append(updates);
      this.offlineUpdateState(this.updateState);
      const diagnostics = document.getElementById('performance-tools')!;
      if (!diagnostics.hidden) {
        summaryCopy?.append(diagnostics);
        const start = document.getElementById('performance-start') as HTMLButtonElement;
        start.disabled = true; start.hidden = true;
        (document.getElementById('performance-route') as HTMLInputElement).readOnly = true;
        document.getElementById('performance-status')!.textContent = 'Hunt finished. Save the report before starting another hunt.';
      }
      // Once this frame is done, stage the day at the truck and take the picture.
      if (!this.capture && !this.falconry && !isFalconryPractice(location.search)) setTimeout(() => this.tailgatePhoto(), 0);
      // A few bars on the guitar as the day's report comes up.
      if (!this.capture) {
        const bagged = this.engine.ctx.get<Hunt3DSystem>('hunt3d').huntState().birds.some(bird => bird.state === 'retrieved');
        setTimeout(() => huntSting(bagged ? 'full' : 'quiet'), 900);
      }
    }, { signal });
    const quality = document.getElementById('quality-setting') as HTMLSelectElement;
    quality.value = this.engine.ctx.quality;
    // A phone's page has no room for a line of advice, so the choice carries it.
    if (isPhone()) quality.querySelector('option[value=high]')!.textContent = 'High (slower)';
    const advice = graphicsAdvice(), help = document.getElementById('quality-help')!;
    help.hidden = !advice; help.textContent = advice ?? '';
    quality.addEventListener('change', () => {
      if (isPhone()) choosePhoneQuality(quality.value);
      else try { localStorage.setItem('uplandin.3d.quality', quality.value); } catch { /* private browsing */ }
      if (!this.entered) {
        const url = new URL(location.href); url.searchParams.set('quality', quality.value); location.replace(url);
      } else {
        const url = new URL(location.href); url.searchParams.set('quality', quality.value); history.replaceState(null, '', url);
        if (preparationLink) preparationLink.href = build3DPreparationHref(url.search, landscape.area.id, landscape.dropPoint.id);
        this.status.hidden = false; this.status.textContent = 'Display change saved for the next hunt.';
      }
    }, { signal });
    const readout = document.getElementById('frame-readout-setting') as HTMLSelectElement | null;
    if (readout) {
      readout.value = frameReadoutOn() ? 'on' : 'off';
      if (!this.capture) this.frameReadout = new FrameReadout(engine);
      readout.addEventListener('change', () => this.frameReadout?.set(readout.value === 'on'), { signal });
    }
    const input = document.getElementById('controls-setting') as HTMLSelectElement;
    input.value = preferredInputMode();
    input.addEventListener('change', () => {
      const mode = input.value as InputMode;
      saveInputMode(mode); this.touch = usesTouchControls(mode);
      document.body.classList.toggle('touch-controls-active', this.touch);
      sight.value = shotSightPicture(this.touch);
      this.menuSelects?.sync();
      placeEndControl();
      const url = new URL(location.href); url.searchParams.set('controls', mode); history.replaceState(null, '', url);
      this.engine.ctx.events.dispatchEvent(new Event('input-reset'));
    }, { signal });
    for (const kind of ['look','swing'] as const) {
      const slider = document.getElementById(`touch-${kind}-sensitivity`) as HTMLInputElement;
      const output = document.getElementById(`touch-${kind}-value`)!;
      slider.value = String(touchSensitivity(kind)); output.textContent = `${Number(slider.value).toFixed(1)}×`;
      slider.addEventListener('input', () => {
        saveTouchSensitivity(kind, Number(slider.value)); output.textContent = `${Number(slider.value).toFixed(1)}×`;
        this.engine.ctx.events.dispatchEvent(new Event('touch-sensitivity-change'));
      }, { signal });
    }
    const sight = document.getElementById('touch-sight-setting') as HTMLSelectElement;
    sight.value = shotSightPicture(this.touch);
    sight.addEventListener('change', () => {
      saveShotSightPicture(sight.value === 'closer' ? 'closer' : 'wide');
      this.engine.ctx.events.dispatchEvent(new Event('touch-sight-change'));
    }, { signal });
    const assistance = document.getElementById('shot-assistance-setting') as HTMLSelectElement;
    assistance.value = shotAssistancePreference();
    assistance.addEventListener('change', () => {
      saveShotAssistancePreference(assistance.value as ShotAssistancePreference);
      this.refreshShotAssistance();
    }, { signal });
    this.refreshShotAssistance();
    // Difficulty and assists sit first in Settings and apply the moment
    // they change, mid-hunt included.
    const settings = document.getElementById('field-settings');
    if (settings && !settings.querySelector('.assists-panel')) {
      const profile = resolveThreeHuntProfile(location.search);
      const panel = createAssistsPanel({ title: 'Your kit', signal,
        earnedTier: parseHuntLaunch(location.search)?.kind === 'career' ? profile.gearTier : null });
      panel.classList.add('field-settings-group');
      settings.prepend(panel);
    }
    const mixerSlot = document.getElementById('field-audio-mixer');
    if (mixerSlot && !mixerSlot.querySelector('.audio-mixer')) {
      mountAudioMixer(mixerSlot, { id: 'field-audio', muteId: 'sound-setting', manageMute: false, compact: true });
    }
    // Walking FOV trial, independent mouse look and reduced-motion controls:
    // one self-contained cluster on the real Pause settings. It shares the
    // existing audio slot (not .shotgun-sensitivity) so it remains reachable
    // in falconry, where the mounted-shot section is hidden. Mounted before
    // enhanceMenuSelects so its select uses the shared picker.
    if (mixerSlot && !document.getElementById('camera-comfort')) {
      mixerSlot.append(mountCameraComfort({ showWalkingFov: !this.falconry, signal }).root);
    }
    // Group World, Display and the Sight picture as one settings leaf so the
    // pager keeps them together; Volume and Camera comfort then share the
    // next leaf and Touch response stays last instead of scrolling.
    const optionsGroup = document.getElementById('field-options');
    const shotView = document.getElementById('shot-view-options');
    if (settings && optionsGroup?.parentElement === settings && !document.getElementById('field-world-sight')) {
      const worldSight = document.createElement('div');
      worldSight.id = 'field-world-sight';
      worldSight.className = 'field-world-sight';
      settings.insertBefore(worldSight, optionsGroup);
      worldSight.append(optionsGroup);
      if (shotView?.parentElement === settings) worldSight.append(shotView);
    }
    const sound = document.getElementById('sound-setting') as HTMLInputElement;
    const challenge = document.getElementById('challenge-setting') as HTMLSelectElement;
    const challengeHelp = document.getElementById('challenge-help')!;
    document.getElementById('challenge-options')!.hidden = isFalconryPractice(location.search);
    if (parseHuntLaunch(location.search)?.kind === 'career') challenge.querySelector('option[value="loaded"]')?.remove();
    challenge.value = resolveThreeHuntChallenge(location.search);
    challengeHelp.textContent = HUNT_CHALLENGES[parseHuntChallenge(challenge.value)].description;
    challenge.addEventListener('change', () => {
      if (this.signatureCard) return;
      const value = parseHuntChallenge(challenge.value);
      try { localStorage.setItem(HUNT_CHALLENGE_KEY, value); } catch { /* preference optional */ }
      const url = new URL(location.href); url.searchParams.set('challenge', value);
      if (!this.entered) location.replace(url);
      else {
        history.replaceState(null, '', url);
        challengeHelp.textContent = `${HUNT_CHALLENGES[value].description} Applies to your next hunt.`;
      }
    }, { signal });
    try { sound.checked = localStorage.getItem('uplandin.3d.sound') !== 'off'; } catch { /* preference optional */ }
    setAudioEnabled(sound.checked);
    sound.addEventListener('change', () => {
      setAudioEnabled(sound.checked);
      try { localStorage.setItem('uplandin.3d.sound', sound.checked ? 'on' : 'off'); } catch { /* preference optional */ }
    }, { signal });
    for (const button of document.querySelectorAll<HTMLButtonElement>('#touch-controls button')) {
      if (button.dataset.action === 'fire') {
        const action = (detail: string | { action: string; source: string }) => this.engine.ctx.events.dispatchEvent(new CustomEvent('hunt-action', { detail }));
        bindTouchShotControl(button, { signal, enabled: () => !this.engine.ctx.paused && !this.falconry && !this.engine.ctx.get<GunSystem>('gun').isReloading(),
          look: (dx,dy) => this.engine.ctx.events.dispatchEvent(new CustomEvent('hunt-touch-look', { detail: {dx,dy} })),
          begin: () => { unlockAudio(); action('touch-mount'); },
          cancel: () => action('lower'),
          cancelTarget: document.getElementById('touch-lower')!,
          viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
          fire: (source) => action({ action: 'touch-fire', source }),
          events: this.engine.ctx.events });
        continue;
      }
      if (button.dataset.action === 'look') {
        bindTouchHoldControl(button, { signal, enabled: () => !this.engine.ctx.paused, events: this.engine.ctx.events,
          change: held => this.engine.ctx.events.dispatchEvent(new CustomEvent('look-closer', { detail: held })) });
        continue;
      }
      bindTouchActionControl(button, { signal, enabled: () => !this.engine.ctx.paused,
        events: this.engine.ctx.events, activate: () => {
        let action = button.dataset.action;
        const tray = document.getElementById('dog-commands');
        const trayToggle = document.querySelector<HTMLButtonElement>('[data-action="dog-commands"]');
        if (action === 'dog-commands') {
          // The less urgent dog commands live one tap away, beside Whoa.
          const open = tray?.hidden ?? false;
          if (tray) tray.hidden = !open;
          button.setAttribute('aria-expanded', String(open));
          this.closeTrayLater(open ? tray : null, trayToggle);
          return;
        }
        // Choosing which dog leaves the tray open for the command itself.
        if (tray && button.closest('#dog-commands')) {
          if (action !== 'address') { tray.hidden = true; trayToggle?.setAttribute('aria-expanded', 'false'); }
          this.closeTrayLater(action === 'address' ? tray : null, trayToggle);
        }
        if (action === 'lower' || action === 'reload') this.engine.ctx.events.dispatchEvent(new Event('touch-shot-cancel'));
        if (action === 'aim') {
          const next = button.getAttribute('aria-pressed') !== 'true';
          button.setAttribute('aria-pressed', String(next)); action = next ? 'mount' : 'lower';
        }
        this.engine.ctx.events.dispatchEvent(new CustomEvent('hunt-action', { detail: action }));
      } });
    }
    window.addEventListener('resize', () => this.engine.ctx.events.dispatchEvent(new Event('touch-shot-cancel')), { signal });
    for (const option of challenge.options) option.dataset.description = HUNT_CHALLENGES[parseHuntChallenge(option.value)].description;
    if (this.signatureCard) applySignatureHuntField(this.overlay, this.signatureCard);
    this.menuSelects = enhanceMenuSelects(this.overlay);
  }
  canApplyOfflineUpdate(): boolean { return !this.capture && (!this.entered || this.complete); }

  private persistGuide(): void {
    const serialized = JSON.stringify(this.guide.snapshot());
    if (serialized === this.guideSaved) return;
    this.guideSaved = serialized;
    try { localStorage.setItem(FIELD_GUIDE_KEY, serialized); } catch { /* Tips also work for this visit without storage. */ }
  }

  /** Clear both live guide slots immediately on real lifecycle events: the
   * engine does not tick updateGuide while paused, so a stale line must never
   * wait for the next live frame (or survive a kit/hints/input change). */
  private suspendGuidePresentation(): void {
    this.guide.suspend();
    this.guideElapsed = 0;
    this.soundCaptions?.clear();
    const line = document.getElementById('first-hunt-guide');
    if (line) { line.hidden = true; line.textContent = ''; delete line.dataset.cue; }
    const caption = document.getElementById('field-caption');
    if (caption) { caption.hidden = true; caption.textContent = ''; }
  }

  private bindGuideLifecycle(signal: AbortSignal): void {
    const events = this.engine.ctx.events;
    const reset = () => this.suspendGuidePresentation();
    events.addEventListener('pause', reset, { signal });
    events.addEventListener('input-reset', reset, { signal });
    onHuntAssists(reset, signal);
  }

  private updateGuide(dt: number): void {
    const line = document.getElementById('first-hunt-guide');
    if (!line) return;
    const ctx = this.engine.ctx;
    const hunt = ctx.get<Hunt3DSystem>('hunt3d');
    const gun = ctx.get<GunSystem>('gun');
    const birds = ctx.get<BirdsSystem>('birds');
    const captionLine = document.getElementById('field-caption');
    const live = !hunt.training && this.readyState && this.entered && !this.complete && !this.capture && !this.falconry && !ctx.paused;
    if (!live) {
      line.hidden = true; line.textContent = ''; delete line.dataset.cue;
      if (captionLine) { captionLine.hidden = true; captionLine.textContent = ''; }
      this.soundCaptions?.clear();
      return;
    }
    // A paused-menu edit to input, tracking kit, hints or sound must not let
    // an old line or caption leak through the first resumed frames.
    const fallback = document.getElementById('mouse-look-fallback');
    const input: GuideInput = this.touch ? 'touch' : fallback && !fallback.hidden ? 'drag-look' : 'desktop';
    const soundSetting = document.getElementById('sound-setting') as HTMLInputElement | null;
    const mix = getAudioMix();
    const soundOff = (soundSetting ? !soundSetting.checked : false) || !(mix.master > 0) || !(mix.field > 0);
    const tier = hunt.trackingGearTier();
    const hints = huntAssists().hints;
    const contextKey = `${input}|${tier}|${hints ? 1 : 0}|${soundOff ? 1 : 0}`;
    if (this.guideContextKey && this.guideContextKey !== contextKey) {
      this.guideContextKey = contextKey;
      this.guide.suspend();
      this.guideElapsed = 0;
      this.soundCaptions?.clear();
      line.hidden = true; line.textContent = ''; delete line.dataset.cue;
      if (captionLine) { captionLine.hidden = true; captionLine.textContent = ''; }
      return;
    }
    this.guideContextKey = contextKey;
    this.guideElapsed += dt;
    if (this.guideElapsed < .15) return;
    const elapsed = this.guideElapsed; this.guideElapsed = 0;
    const dogs = Array.from({ length: hunt.dogCount() }, (_, i) => hunt.dog(i));
    const dog = focusedFieldDog(dogs, hunt.addressedDog?.() ?? null);
    if (!dog) {
      line.hidden = true; line.textContent = ''; delete line.dataset.cue;
      if (captionLine) { captionLine.hidden = true; captionLine.textContent = ''; }
      this.soundCaptions?.clear();
      return;
    }
    const world = hunt.simToWorld(dog.pos.x, dog.pos.y, { x: 0, z: 0 });
    const state = hunt.huntState();
    const rise = birds.isRiseActive();
    const mounted = gun.mountProgress() > .01;
    const player = ctx.get<PlayerSystem>('player') as PlayerSystem | undefined;
    const slot = dogs.indexOf(dog);
    // Only a career dog has a real call name; Quick dogs use breed shorthand,
    // so those cues say "your dog" instead of a breed code.
    const dogName = this.launch?.kind === 'career' && typeof hunt.dogName === 'function' ? hunt.dogName(slot) : undefined;
    const retrieved = state.birds.filter(bird => bird.state === 'retrieved').length;
    // Sound-off captions mirror the audible collar and handoff cues only.
    // Reading the cached mix does not touch storage; the checkbox is ordinary
    // mute, and master or field at zero counts as silent too.
    this.soundCaptions ??= new SoundCaptionTracker();
    const captionText = this.soundCaptions.update({
      soundOff, tier, dogState: dog.state, dogGait: dog.gait, dogName,
      rise, mounted, handoff: dog.state === 'retrieving' && dog.carryingBirdId !== null,
      retrieved, carryingBirdId: dog.carryingBirdId,
    }, elapsed);
    if (captionLine) {
      if (captionText) {
        if (captionLine.textContent !== captionText) captionLine.textContent = captionText;
        captionLine.hidden = false;
      } else {
        captionLine.hidden = true;
        if (captionLine.textContent !== '') captionLine.textContent = '';
      }
    }
    // Opting out of hints (or Purist's hints-off preset) only hides coaching;
    // the captions above remain because they replace sound, not difficulty.
    if (!hints) { line.hidden = true; line.textContent = ''; delete line.dataset.cue; return; }
    const area = typeof hunt.areaConfig === 'function' ? hunt.areaConfig() : null;
    let trailM: number | undefined;
    if (area?.trails?.length && typeof hunt.worldToSim === 'function') {
      const at = hunt.worldToSim(ctx.camera.position.x, ctx.camera.position.z, { x: 0, y: 0 });
      trailM = nearestPublicTrailM(area.trails, at);
    }
    const latest = birds.latestMark?.() ?? null;
    const shells = gun.shellsRemaining();
    const reloading = gun.isReloading();
    const carrying = dog.carryingBirdId !== null;
    const text = this.guide.update({
      active: true, input, areaId: state.areaId,
      x: ctx.camera.position.x, z: ctx.camera.position.z, yaw: ctx.camera.rotation.y, pitch: ctx.camera.rotation.x,
      // With the flusher going in there is nothing to read but the cover.
      rise, mounted: mounted || dogs.some(d => d.state === 'flushing'),
      looking: ((player?.lookCloser ?? 0) > .5),
      running: typeof player?.isRunning === 'function' ? player.isRunning() : false,
      dogName, trackingTier: tier, trailM, marked: !!latest,
      gunId: state.gunId, shells, reloading, retrieved,
      dog: { state: dog.state, gait: dog.gait, scentStage: dog.scentStage, heading: dog.heading, rangeM: Math.hypot(world.x - ctx.camera.position.x, world.z - ctx.camera.position.z),
        carrying, allAtHeel: dogs.every(d => d.state === 'heel'),
        searchAreaChecked: dog.searchAreaChecked, waitingForHandler: dog.waitingForHandler, flusher: dog.flusher },
      sendIn: hunt.sendInOffer?.(ctx.camera.position) ?? null,
    }, elapsed);
    if (text && line.textContent !== text) line.textContent = text;
    line.hidden = !text;
    // The HUD coordinates its reload fallback against this structural cue, never
    // against the rendered copy. These are the same visibility and priority
    // predicates FieldGuide uses before choosing its unshifted reload lesson.
    const progress = this.guide.snapshot();
    const reloadKey = `reload/${input}`;
    const reloadCue = !!text && !progress.disabled && shells === 0 && !rise && !mounted && !reloading
      && !(dog.state === 'retrieving' && carrying)
      && !progress.learned.includes(reloadKey) && !progress.shown.includes(reloadKey);
    if (reloadCue) line.dataset.cue = 'reload';
    else delete line.dataset.cue;
    this.persistGuide();
  }

  offlineUpdateState(state: OfflineUpdateState): void {
    this.updateState = state;
    const panel = document.getElementById('app-update-panel')!;
    panel.hidden = state === 'none' || this.capture;
    const button = document.getElementById('app-update-button') as HTMLButtonElement;
    const safe = this.canApplyOfflineUpdate();
    button.disabled = !safe || state === 'applying';
    button.textContent = state === 'applying' ? 'Updating…' : 'Update game';
    const copy: Record<OfflineUpdateState, string> = {
      none: '', ready: 'A new version is ready. Updating starts a fresh hunt.',
      applying: 'Installing the new version…',
      'other-tabs': 'Close other game tabs, then try updating again.',
      unsafe: 'Finish this hunt before installing the update.',
      failed: 'The update could not finish. You can keep playing and try again later.',
    };
    document.getElementById('app-update-status')!.textContent = !safe && state !== 'none'
      ? 'A new version is ready. Finish this hunt before installing it.' : copy[state];
  }

  private refreshShotAssistance(): void {
    const preference = shotAssistancePreference();
    const profile = resolveShotAssistance(this.activeChallenge, preference, 'touch');
    const lead = preference === 'difficulty' ? `${HUNT_CHALLENGES[this.activeChallenge].label} hunt: ` : '';
    const descriptions = {
      off: 'No shot forgiveness. Lead and timing decide the shot.',
      light: 'Light forgiveness for close misses. Keep swinging ahead of crossing birds.',
      generous: 'More forgiveness for close misses. Keep swinging ahead of crossing birds.',
    };
    document.getElementById('shot-assistance-help')!.textContent = lead + descriptions[profile.level];
  }
  /** The tailgate photo for the field report, and its print for the journal. */
  private tailgatePhoto(): void {
    const hunt = this.engine.ctx.get<Hunt3DSystem>('hunt3d');
    if (hunt.training || hunt.huntState().huntingMethod === 'goshawk' || !stageTailgate(this.engine)) return;
    const photo = takeTailgatePhoto(this.engine);
    if (!photo) return;
    // Settlement is already done; this returns the settled career hunt. The
    // print is attached only to that recorded hunt in the latest stored career,
    // never by writing an older loaded snapshot over later progress.
    const settled = hunt.settleCareer();
    if (settled) hunt.attachTailgatePhoto(photo.thumb);
    this.engine.ctx.events.dispatchEvent(new CustomEvent('tailgate-photo', { detail: photo }));
  }

  private refreshShotgunMenu(): void {
    if (!this.readyState || this.falconry) return;
    if (parseTraining(location.search)) { document.getElementById('shotgun-options')!.hidden = true; return; }
    const gun = getGun(this.engine.ctx.get<GunSystem>('gun').equippedGunId());
    const choices = this.launch?.kind === 'career' ? unlockedGuns(loadCareer().hunter.level) : GUNS;
    const select = document.getElementById('shotgun-setting') as HTMLSelectElement;
    select.replaceChildren(...choices.map(choice => {
      const option = document.createElement('option');
      option.value = choice.id; option.textContent = choice.name;
      option.setAttribute('data-description', `${choice.shells} shells · ${choice.blurb}`);
      return option;
    }));
    select.value = gun.id;
    select.disabled = this.lostContext || this.complete || !!this.signatureCard;
    document.getElementById('shotgun-options')!.hidden = false;
    document.getElementById('shotgun-equipped')!.textContent = `${gun.name} · ${gun.shells}-shell capacity`;
    const rack = document.getElementById('shotgun-rack') as HTMLAnchorElement;
    rack.href = `./shotguns3d.html?gun=${encodeURIComponent(gun.id)}`;
    this.menuSelects?.sync();
  }
  private changeShotgun(id: string): void {
    if (this.falconry || this.signatureCard || parseTraining(location.search) || !this.readyState || !this.engine.ctx.paused || this.complete || this.lostContext) return;
    // Read the current save at the moment of choice; opening the rack or
    // another tab must not make this menu write back an old career snapshot.
    const state = this.launch?.kind === 'career' ? readCareerState() : null;
    const readable = state?.status === 'ok' || state?.status === 'none';
    const career = readable ? state!.career : null;
    const choices = this.launch?.kind === 'career' ? unlockedGuns(career?.hunter.level ?? 1) : GUNS;
    if (!choices.some(gun => gun.id === id) || !this.engine.ctx.get<GunSystem>('gun').equipGun(this.engine.ctx, id)) {
      this.refreshShotgunMenu();
      return;
    }
    let activeHunt: Hunt3DSystem | undefined;
    try { activeHunt = this.engine.ctx.get<Hunt3DSystem>('hunt3d'); } catch { /* not in a field */ }
    const stampSelfEdit = (value: ReturnType<typeof loadCareer>): ReturnType<typeof loadCareer> =>
      activeHunt && typeof activeHunt.prepareCareerSelfEdit === 'function' ? activeHunt.prepareCareerSelfEdit(value) : value;
    const reportGunSaveFailure = (pending: ReturnType<typeof loadCareer> | undefined, exportable: boolean): void => {
      showCareerSaveFailure({
        message: 'Your shotgun choice didn’t save.',
        detail: 'It’s equipped for now, but it may go back next visit. Try again before closing the game.',
        successMessage: 'Saved. Your shotgun choice is set for future hunts.',
        retry: () => {
          const latest = readCareerState();
          if (latest.status !== 'ok' && latest.status !== 'none') {
            reportGunSaveFailure(pending, exportable);
            return false;
          }
          const next = stampSelfEdit({ ...latest.career, hunter: { ...latest.career.hunter, shotgunId: id } });
          if (saveCareerResult(next).ok) return true;
          reportGunSaveFailure(next, true);
          return false;
        },
        pendingCareer: exportable ? pending : undefined,
      });
    };
    if (this.launch?.kind === 'career') {
      if (career) {
        career.hunter.shotgunId = id;
        const edited = stampSelfEdit(career);
        if (!saveCareerResult(edited).ok) reportGunSaveFailure(edited, true);
      } else {
        // Unreadable or blocked storage: equip for this visit, never overwrite
        // the stored career with the empty fallback. Retry reloads it first.
        reportGunSaveFailure(undefined, false);
      }
    } else if (this.launch?.kind === 'quick') {
      saveQuickConfig({ ...loadQuickConfig(), gunId: id });
    } else {
      const url = new URL(location.href); url.searchParams.set('gun', id); history.replaceState(null, '', url);
    }
    this.refreshShotgunMenu();
    this.refreshArrivalInfo();
    document.getElementById('shotgun-status')!.textContent = `${getGun(id).name} equipped. ${this.entered ? 'Return to' : 'Enter'} the field when ready.`;
    this.engine.renderOnce();
  }
  loading = (id: string, current: number, total: number): void => {
    const names: Record<string,string> = {
      terrain: 'Shaping the land',
      'property-trails': 'Marking the routes',
      'property-habitat': 'Dressing the habitat',
      'quail-environment': 'Growing the cover',
      'woodcock-wet-bottoms': 'Laying the wet bottom',
      'desert-wash': 'Cutting the desert wash',
      'canyon-oak': 'Opening the oak draw',
      'alpine-parks': 'Settling the high park',
      'hun-benches': 'Setting the bench country',
      'valley-oaks': 'Planting the oak shade',
      dog: 'Getting your dog ready',
      birds: 'Settling the coveys',
      landmarks: 'Opening the gate',
      sky: 'Waiting for daylight',
    };
    this.status.textContent = names[id] ?? 'Preparing the field…';
    this.progress.value = current / total;
  };
  ready(): void {
    const training = parseTraining(location.search);
    if (training) {
      document.getElementById('field-title')!.textContent = TRAINING_DRILLS[training.drill].name;
      document.getElementById('field-description')!.textContent = TRAINING_DRILLS[training.drill].description;
      document.getElementById('field-species')!.textContent = 'TRAINING PIGEONS · PRACTICE BUMPERS';
      document.getElementById('field-method')!.textContent = 'FOCUSED DOG WORK · QUAIL FIELDS';
      this.enter.innerHTML = 'Begin training <span aria-hidden="true">↗</span>';
      document.getElementById('end-hunt')!.textContent = 'End training';
      document.getElementById('field-guide-preferences')!.hidden = true;
      document.getElementById('field-instructions')!.innerHTML = '<p class="desktop-instructions"><kbd>W A S D</kbd> Walk · <kbd>Q</kbd> Recall · <kbd>Z</kbd> Whoa · <kbd>X</kbd> Hunt on · <kbd>C</kbd> Cast · <kbd>V</kbd> Hunt dead · <kbd>E</kbd> Drill action · <kbd>G</kbd> Look closer</p><p class="touch-instructions">Drag left to walk and right to look. Hold Look to study the dog. Whoa steadies the dog. Whistle recalls it. Dog ▸ opens Hunt on, This way, and Dead bird. Tap the drill button to throw, send, or start the next repetition.</p><p>Follow the instruction at the top of the field. Approach a point quietly; stay still when the dog delivers a bumper.</p><p class="field-tip">Completed work develops the selected skills. Clean handling matters more than speed.</p>';
      const controls = document.getElementById('controls'); if (controls) controls.textContent = 'WASD move · G look closer · Q whistle · Z whoa · X hunt on · C cast · V hunt dead · E drill action';
    }
    if (!this.skipsArrival) this.arrival = new HuntArrivalController(this.engine);
    this.readyState = true;
    this.activeChallenge = this.engine.ctx.get<Hunt3DSystem>('hunt3d').getActiveChallenge();
    this.refreshShotAssistance();
    const light=document.getElementById('light-setting') as HTMLSelectElement;
    light.disabled = !!this.signatureCard; light.value=this.engine.ctx.timeOfDay;
    this.overlay.hidden = this.capture;
    this.status.hidden = true; this.progress.hidden = true;
    document.getElementById('field-guide')!.hidden = this.capture;
    document.getElementById('field-instructions')!.hidden = false;
    this.refreshShotgunMenu();
    this.syncArrivalMenu();
    this.refreshArrivalInfo();
    if (!this.skipsArrival) this.arrival?.present();
    this.enter.hidden = false;
    this.menuSelects?.sync();
    this.settlePager();
    const mapToggle=document.getElementById('field-map-toggle') as HTMLButtonElement|null;
    if (mapToggle) mapToggle.hidden=this.capture || !this.entered;
    if (!this.capture) this.enter.focus();
  }
  failed(error: unknown): void {
    this.overlay.hidden = false; this.progress.hidden = true;
    this.status.hidden = false;
    this.status.textContent = 'The field could not finish loading. Check your connection and reload to try again.';
    this.enter.hidden = true;
    document.getElementById('retry-field')!.hidden = false;
    console.error('Field loading failed', error);
  }
  /** The arrival card is only the first open of a normal hunt; inspecting
   * setup is optional and Pause/Report always get the full panel. */
  private syncArrivalMenu(forceFull = false): void {
    const prepared = !this.skipsArrival && !this.entered && !this.complete && !forceFull;
    this.arrivalPrepared = prepared;
    this.overlay.classList.toggle('prepared-arrival', prepared);
    this.overlay.classList.toggle('review-expanded', prepared && this.arrivalReviewExpanded);
    const review = document.getElementById('field-arrival-review')!;
    review.hidden = !prepared;
    review.setAttribute('aria-expanded', String(prepared && this.arrivalReviewExpanded));
    review.innerHTML = prepared && this.arrivalReviewExpanded
      ? 'Back to arrival <span aria-hidden="true">−</span>'
      : 'Hunt details <span aria-hidden="true">+</span>';
    for (const id of ['field-arrival-kicker', 'field-arrival-day', 'field-arrival-kit']) {
      const element = document.getElementById(id);
      if (element) element.hidden = !(prepared && !this.arrivalReviewExpanded);
    }
    this.overlay.setAttribute?.('aria-label', prepared && !this.arrivalReviewExpanded ? `Arrival at ${this.areaName || 'the field'}` : 'Field menu');
    const preparation = document.getElementById('field-preparation');
    if (preparation) preparation.textContent = prepared ? 'Back to preparation' : 'Hunt preparation';
  }
  private collapseArrivalReview(): void {
    this.arrivalReviewExpanded = false;
    this.syncArrivalMenu();
    document.getElementById('field-arrival-review')?.focus();
  }
  /** Entry, hour, weather, wind, dog and gun, read from the live day. */
  private refreshArrivalInfo(): void {
    if (this.skipsArrival || !this.arrivalPrepared) return;
    const hunt = this.engine.ctx.get<Hunt3DSystem>('hunt3d');
    const day = arrivalDayLine({
      entry: this.dropName, timeOfDay: this.engine.ctx.timeOfDay,
      condition: hunt.condition(), windStrength: hunt.huntState().windStrength,
    });
    const dog = document.getElementById('field-dog-name')?.textContent?.trim() || 'Bird dog';
    let gun = '';
    try { gun = getGun(this.engine.ctx.get<GunSystem>('gun').equippedGunId()).name; } catch { /* before gun init */ }
    const set = (id: string, text: string) => {
      const element = document.getElementById(id);
      if (element && element.textContent !== text) element.textContent = text;
    };
    set('field-arrival-kicker', this.regionLabel);
    set('field-arrival-day', day);
    set('field-arrival-kit', arrivalKitLine(dog, gun));
  }
  /** Re-measure after a pause, expansion or first load settles its layout.
   * A hidden or compact card measures zero, so one deferred refresh prevents
   * a stale or empty pager from outliving the state that created it. */
  private settlePager(): void {
    this.menuPager?.refresh();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this.menuPager?.refresh());
  }
  /** Stop the hunt where it is and take a camera round it. */
  private openPhoto(): void {
    if (!this.entered || this.complete || this.lostContext || this.photo.open || this.arrival?.active) return;
    if (document.body.classList.contains('field-map-open')) return;
    if (!this.engine.ctx.paused) this.engine.pause(true);
    if (document.pointerLockElement) document.exitPointerLock();
    this.overlay.hidden = true;
    this.photo.enter();
  }
  pause(): void {
    if (this.capture || this.complete || !this.readyState || this.photo.open) return;
    this.arrival?.finish(false);
    if (document.body.classList.contains('field-map-open')) {
      // A visibility change or window blur should land on the pause card,
      // never leave a survey dialog layered over it.
      document.getElementById('field-map-close')?.click();
    }
    this.engine.pause(true);
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.classList.add('field-paused');
    this.syncArrivalMenu(true);
    this.overlay.hidden = false;
    this.refreshShotgunMenu();
    this.settlePager();
    document.getElementById('shotgun-status')!.textContent = '';
    this.enter.innerHTML = 'Return to the field <span aria-hidden="true">↗</span>';
    this.enter.focus();
  }
  private resume(): void {
    if (!this.readyState || this.complete || this.lostContext) return;
    const firstEntry = !this.entered;
    this.entered = true; unlockAudio();
    const light = document.getElementById('light-setting') as HTMLSelectElement | null;
    if (light) { light.disabled = true; light.title = this.signatureCard ? `Fixed for ${this.signatureCard.title}` : 'The light is set for this hunt'; }
    // Walking out: the music gives way to the field.
    this.music?.stop(2.5); this.music = null;
    this.offlineUpdateState(this.updateState);
    this.overlay.classList.add('field-has-entered');
    this.syncArrivalMenu();
    const property=document.getElementById('property-setting') as HTMLSelectElement|null;
    if(property)property.disabled=true;
    this.overlay.hidden = true;
    document.body.classList.remove('field-paused');
    document.body.classList.remove('field-map-open');
    document.getElementById('touch-controls')!.hidden = !this.touch;
    const mapToggle=document.getElementById('field-map-toggle') as HTMLButtonElement|null;
    if (mapToggle) mapToggle.hidden=this.capture;
    if (firstEntry && this.arrival?.start(() => this.resume())) return;
    this.engine.pause(false);
    const canvas = this.engine.ctx.renderer.domElement;
    canvas.focus();
    // A controller needs no mouse, and the browser may refuse it one.
    if (!this.touch && !padInUse()) canvas.requestPointerLock()?.catch(() => undefined);
  }
  /** The dog's row of commands puts itself away if nothing is chosen. */
  private closeTrayLater(tray: HTMLElement | null, toggle: HTMLElement | null): void {
    clearTimeout(this.trayTimer);
    if (tray) this.trayTimer = setTimeout(() => { tray.hidden = true; toggle?.setAttribute('aria-expanded', 'false'); }, 6000);
  }

  dispose(): void { clearTimeout(this.trayTimer); this.photo.leave(); this.arrival?.dispose(); this.menuSelects?.destroy(); this.frameReadout?.dispose(); this.abort.abort(); }
}

export function preferredQuality(params: URLSearchParams): Quality {
  // A phone draws High only for a player who chose it there, whatever else was
  // saved or linked. Staged captures still draw what they ask for.
  if (isPhone() && !params.has('capture')) return phoneWantsHigh() ? 'high' : 'lite';
  const explicit = params.get('quality');
  if (explicit === 'high' || explicit === 'lite') return explicit;
  try { const saved = localStorage.getItem('uplandin.3d.quality'); if (saved === 'high' || saved === 'lite') return saved; } catch { /* optional */ }
  return matchedQuality();
}
