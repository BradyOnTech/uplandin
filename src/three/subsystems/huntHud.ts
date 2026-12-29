import { renderTrainingResults } from '../trainingView';
import { renderTailgatePhoto, tailgateFileName } from '../tailgatePhotoView';
import { fitPages, type FitPager } from '../fitPager';
import { isFalconryPractice } from '../../game/falconryPractice';
import { build3DPreparationHref } from '../../game/gameplayMode';
import { huntComplete } from '../../game/state';
import { nextHuntUrl } from '../../game/huntSeed';
import { huntingDoctrine } from '../../game/huntDoctrine';
import { huntAreaAt } from '../../game/huntAreas';
import { renderFieldNotes } from '../fieldNotes';
import { addTailgatePrint, organizeFieldReport, type FieldReportLayout } from '../fieldReportView';
import { renderFalconryResultNotes } from '../falconryResultNotes';
import { renderSignatureHuntResult } from '../signatureHuntCard';
import { parseSignatureHuntId, signatureHuntSummary, type SignatureHuntSummary } from '../../game/signatureHunt';
import { focusedFieldDog } from '../fieldDogFocus';
import { huntAssists, onHuntAssists } from '../assistsRuntime';
import { dogLiveCallout, type DogFeedbackEvent } from '../dogFeedback';
import { guideContextKey } from '../fieldGuide';
import { HANDOFF } from '../handoff';
import { braceDogStatus, dogRelativeBearing, fieldSearchGuidance, flusherGuidance, pheasantPointGuidance, trackingApproachGuidance } from '../dogLocator';
import { headingView, hudAlert, hudHandoff, hudPhase, hudPhaseCarriesShells, hudTally, locatorView, nearestRotation, windArrowDeg } from '../fieldHudModel';
import { windFrontHudView } from '../../game/windFront';
import type { Ctx, Subsystem } from '../engine';
import type { BirdsSystem } from './birds';
import type { HunterMark } from '../../game/marks';
import type { FalconrySystem } from './falconry';
import type { GunSystem } from './gun';
import type { Hunt3DSystem } from './hunt3d';
import type { PlayerSystem } from './player';

/** What a partner calls the bird he marked: one, and several. */
function markNames(mark: HunterMark): [string, string] {
  switch (mark.speciesId) {
    case 'bobwhite': return ['Quail', 'quail'];
    case 'ringneck': return mark.sex === 'hen' ? ['Hen', 'hens'] : mark.sex === 'rooster' ? ['Rooster', 'roosters'] : ['Pheasant', 'pheasants'];
    case 'sharptail': return ['Sharptail', 'sharptails'];
    case 'chukar': return ['Chukar', 'chukar'];
    case 'hun': return ['Hun', 'Huns'];
    case 'prairie-chicken': return ['Prairie chicken', 'prairie chickens'];
    default: return ['Bird', 'birds'];
  }
}

/** Touch hints name buttons; keyboard hints name keys. Safe without a DOM. */
/** How long a partner tip stays up before it rests. */
const CUE_REST_SECONDS = 9;
const touchControlsActive = () => typeof document !== 'undefined' && !!document.body?.classList.contains('touch-controls-active');
/** The quiet delivery moment lasts through the lift, admire and stow beats.
 * The bird leaves the hand at the end of stow; the return beat can speak again. */
const DELIVERY_MOMENT_S = HANDOFF.liftS + HANDOFF.admireS + HANDOFF.stowS;
/** Ignore pre-entry simulation frames when judging whether the dog has worked. */
const fieldIsLive = (): boolean => {
  if (typeof document === 'undefined') return true;
  const overlay = document.getElementById('field-overlay');
  return !overlay || (overlay.hidden && !document.body?.classList.contains('hunt-arriving'));
};

/** DOM presentation adapter for the shared hunt snapshot. */
export class HuntHudSystem implements Subsystem {
  readonly id = 'hunt-hud';

  private hunt!: Hunt3DSystem;
  private birds!: BirdsSystem;
  private gun!: GunSystem;
  private player!: PlayerSystem;
  private panel: HTMLElement | null = null;
  private tally: HTMLElement | null = null;
  private phase: HTMLElement | null = null;
  private beacon: HTMLElement | null = null;
  private heading: HTMLElement | null = null;
  private headingCardinal: HTMLElement | null = null;
  private headingDegrees: HTMLElement | null = null;
  private dialNeedle: SVGElement | null = null;
  private truckElement: HTMLElement | null = null;
  private truckDirection: HTMLElement | null = null;
  private truckDistance: HTMLElement | null = null;
  private cueSaid = '';
  private cueSince = 0;
  private windDirection: SVGElement | null = null;
  private windStrength: HTMLElement | null = null;
  private windElement: HTMLElement | null = null;
  private lastDialAngle = NaN;
  private dogHasWorked = false;
  /** The hunter's latest mark: where he watched a miss go down. */
  private mark: HTMLElement | null = null;
  private markDirection: HTMLElement | null = null;
  private markDistance: HTMLElement | null = null;
  private lastMarkAngle = NaN;
  private lastMarkText = '';
  /** When the latest mark was made (field time), for the cast cue. */
  private markedAt = -Infinity;
  private guidance: HTMLElement | null = null;
  private guideLine: HTMLElement | null = null;
  private locator: HTMLElement | null = null;
  private dogDirection: HTMLElement | null = null;
  private dogStatus: HTMLElement | null = null;
  private dogDistance: HTMLElement | null = null;
  private summary: HTMLElement | null = null;
  private summaryCopy: HTMLElement | null = null;
  private summaryReport: FieldReportLayout | null = null;
  private summaryPager: FitPager | null = null;
  private signatureCard: SignatureHuntSummary | null = null;
  private endButton: HTMLButtonElement | null = null;
  private frozen = false;
  private summaryShown = false;
  private seasonEnded = false;
  private lastTally = '';
  private lastRetrieved = 0;
  private deliveryNoticeUntil = 0;
  private lastPhase = '';
  private lastGuideContext = '';
  private lastGuideText = '';
  private lastEncounter = '';
  private lastBeacon = '';
  private lastDogAngle = NaN;
  private lastTruckAngle = NaN;
  private lastWindAngle = NaN;
  private fieldTime = 0;
  private nextNavigationUpdate = 0;
  private mainLandmark: { name: string; x: number; z: number } | null = null;
  private truck = { x: 0, z: 0 };
  private dogWorld = { x: 0, z: 0 };
  private abort = new AbortController();
  private dogCallout: HTMLElement | null = null;
  private dogCalloutUntil = 0;
  private milestoneHeld = 0;
  private calloutTier: number | null = null;

  init(ctx: Ctx): void {
    this.frozen = new URLSearchParams(location.search).has('capture');
    this.signatureCard = signatureHuntSummary(parseSignatureHuntId(location.search));
    this.hunt = ctx.get<Hunt3DSystem>('hunt3d');
    this.birds = ctx.get<BirdsSystem>('birds');
    this.gun = ctx.get<GunSystem>('gun');
    this.player = ctx.get<PlayerSystem>('player');
    this.panel = document.getElementById('hunt-hud');
    this.tally = document.getElementById('hunt-tally');
    this.phase = document.getElementById('hunt-phase');
    this.beacon = document.getElementById('hunt-beacon');
    this.locator = document.getElementById('dog-locator');
    this.dogDirection = document.getElementById('dog-direction');
    this.dogStatus = document.getElementById('dog-status');
    this.dogDistance = document.getElementById('dog-distance');
    this.summary = document.getElementById('hunt-summary');
    this.summaryCopy = document.getElementById('hunt-summary-copy');
    this.endButton = document.getElementById('end-hunt') as HTMLButtonElement | null;
    this.heading = document.getElementById('field-heading');
    this.headingCardinal = this.heading?.querySelector<HTMLElement>('.field-cardinal') ?? null;
    this.headingDegrees = this.heading?.querySelector<HTMLElement>('.field-degrees') ?? null;
    this.dialNeedle = document.getElementById('field-dial-needle') as unknown as SVGElement | null;
    this.windDirection = document.getElementById('field-wind-arrow') as unknown as SVGElement | null;
    this.windStrength = document.getElementById('field-wind-strength');
    this.windElement = this.windDirection?.parentElement ?? null;
    this.guidance = document.getElementById('field-guidance');
    this.guideLine = document.getElementById('first-hunt-guide');
    this.truckElement = this.beacon?.querySelector<HTMLElement>('.field-truck') ?? null;
    this.truckDirection = this.beacon?.querySelector<HTMLElement>('.field-truck .field-compass-arrow') ?? null;
    this.truckDistance = this.beacon?.querySelector<HTMLElement>('.field-truck .field-compass-distance') ?? null;
    this.mark = this.beacon?.querySelector<HTMLElement>('.field-mark') ?? null;
    this.markDirection = this.beacon?.querySelector<HTMLElement>('.field-mark .field-compass-arrow') ?? null;
    this.markDistance = this.beacon?.querySelector<HTMLElement>('.field-mark .field-compass-distance') ?? null;
    if (this.panel) {
      this.panel.hidden = this.frozen;
      // Only encounter changes announce themselves. The compass and distance
      // update continuously and must not interrupt a screen reader every step.
      this.panel.setAttribute('aria-live', 'off');
      this.panel.setAttribute('aria-label', 'Field information');
      this.phase?.setAttribute('aria-live', 'polite');
      const area = this.hunt.areaConfig(), drop = this.hunt.dropPoint();
      const doctrine = huntingDoctrine(area.id);
      this.panel.dataset.area = area.id;
      this.panel.dataset.huntStyle = doctrine.style;
      if (this.truckElement) this.truckElement.title = `Parked at ${drop.name}`;
      if (this.windElement) this.windElement.title = 'Direction the wind is blowing';
      if (this.guidance) this.guidance.textContent = fieldSearchGuidance(area.id);
      const landmark = area.landmarks.find(item => item.kind !== 'gate');
      if (landmark) {
        const world = this.hunt.simToWorld(landmark.position.x, landmark.position.y, { x: 0, z: 0 });
        this.mainLandmark = { name: landmark.name, x: world.x, z: world.z };
      }
    }
    if (this.summary) this.summary.hidden = true;
    const options = { signal: this.abort.signal };
    // What the dog did with a command, or a moment of its work, for a few seconds.
    this.dogCallout = document.getElementById('dog-callout');
    this.bindCalloutEvents(ctx.events, options);
    // A kit change must never leave the previous gear's callout on screen.
    onHuntAssists(() => { if (this.calloutTier !== null) this.dismissGearCallout(); }, this.abort.signal);
    // The tailgate photo arrives once the report is up.
    ctx.events.addEventListener('tailgate-photo', ((event: CustomEvent<{ full: string }>) => {
      if (!this.summaryCopy) return;
      const fileName = tailgateFileName(this.hunt.areaConfig().id);
      if (this.summaryReport) addTailgatePrint(this.summaryReport, event.detail.full, fileName);
      else renderTailgatePhoto(this.summaryCopy, event.detail.full, fileName);
      this.summaryPager?.refresh();
    }) as EventListener, options);
    // He watched a miss go down: say so, the way a partner would.
    ctx.events.addEventListener('hunt-mark', ((event: CustomEvent<HunterMark>) => {
      this.markedAt = this.fieldTime;
      if (!this.dogCallout || this.frozen || this.fieldTime < this.milestoneHeld) return;
      this.dogCallout.textContent = this.markCopy(ctx, event.detail);
      this.dogCallout.classList.remove('milestone');
      this.dogCallout.hidden = false;
      this.dogCalloutUntil = this.fieldTime + 3.2;
      this.calloutTier = null;
    }) as EventListener, options);
    // Graphics may have changed in Pause after this HUD was initialized.
    const preparationHref = () => build3DPreparationHref(location.search, this.hunt.areaConfig().id, this.hunt.dropPoint().id);
    if (isFalconryPractice(location.search) || this.hunt.training) document.getElementById('hunt-again')!.textContent = this.hunt.training ? 'Try this course again' : 'New drill';
    if (this.hunt.training) {
      document.getElementById('hunt-menu')!.textContent = 'Choose another drill';
      document.getElementById('summary-journal-open')!.hidden = true;
    } else if (this.signatureCard) {
      document.getElementById('hunt-again')!.textContent = 'Replay the card';
      document.getElementById('summary-journal-open')!.hidden = true;
    }
    document.getElementById('hunt-again')?.addEventListener('click', () => {
      location.assign(this.hunt.training ? location.href : this.seasonEnded ? preparationHref() : nextHuntUrl(location.href));
    }, options);
    document.getElementById('hunt-menu')?.addEventListener('click', () => location.assign(preparationHref()), options);
    document.getElementById('field-menu')?.addEventListener('click', () => location.assign(preparationHref()), options);
    this.endButton?.addEventListener('click', () => {
      if ((this.hunt.training || !this.birds.isRiseActive()) && !this.endButton?.disabled) {
        this.hunt.endHunt();
        // The mobile action lives in Pause; settle/show results without
        // waiting for a running frame or advancing the simulation.
        this.update(ctx, 0);
      }
    }, options);
  }

  /** A visible first-hunt guide line owns the empty-gun reload instruction.
   * Read the marker without layout reads so the HUD stays allocation-light. */
  private guideOwnsReload(): boolean {
    const line = this.guideLine;
    return !!line && !line.hidden && line.dataset.cue === 'reload';
  }

  private dismissGearCallout(): void {
    if (!this.dogCallout) return;
    this.dogCallout.hidden = true;
    this.dogCallout.textContent = '';
    this.dogCallout.classList.remove('milestone');
    this.dogCalloutUntil = 0;
    this.milestoneHeld = 0;
    this.calloutTier = null;
  }

  private refreshCalloutGear(): void {
    if (!this.dogCallout || this.dogCallout.hidden || this.calloutTier === null) return;
    if (this.calloutTier !== this.hunt.trackingGearTier()) this.dismissGearCallout();
  }

  private handleDogFeedback(event: CustomEvent<string>): void {
    // A milestone holds the line for its first two seconds.
    if (!this.dogCallout || this.frozen || this.fieldTime < this.milestoneHeld) return;
    this.refreshCalloutGear();
    const meta = (event as DogFeedbackEvent).dogFeedback;
    const tier = this.hunt.trackingGearTier();
    const text = dogLiveCallout(meta, event.detail, tier);
    if (!text) return;
    this.dogCallout.textContent = text;
    this.dogCallout.classList.remove('milestone');
    this.dogCallout.hidden = false;
    this.dogCalloutUntil = this.fieldTime + 2.8;
    this.calloutTier = meta ? tier : null;
  }

  private handleHuntMilestone(event: CustomEvent<string>): void {
    if (!this.dogCallout || this.frozen) return;
    this.refreshCalloutGear();
    const meta = (event as DogFeedbackEvent).dogFeedback;
    const tier = this.hunt.trackingGearTier();
    const text = dogLiveCallout(meta, event.detail, tier);
    if (!text) return;
    this.dogCallout.textContent = text;
    this.dogCallout.classList.add('milestone');
    this.dogCallout.hidden = false;
    this.dogCalloutUntil = this.fieldTime + 4.5;
    this.milestoneHeld = this.fieldTime + 2;
    this.calloutTier = meta ? tier : null;
  }

  private bindCalloutEvents(events: EventTarget, options?: AddEventListenerOptions): void {
    events.addEventListener('dog-feedback', ((event: CustomEvent<string>) => this.handleDogFeedback(event)) as EventListener, options);
    events.addEventListener('hunt-milestone', ((event: CustomEvent<string>) => this.handleHuntMilestone(event)) as EventListener, options);
  }

  update(ctx: Ctx, dt: number): void {
    if (this.frozen) return;
    this.fieldTime += dt;
    const tier = this.hunt.trackingGearTier();
    this.refreshCalloutGear();
    if (this.dogCallout && !this.dogCallout.hidden && this.fieldTime >= this.dogCalloutUntil) {
      this.dogCallout.hidden = true;
      this.dogCallout.textContent = '';
      this.calloutTier = null;
    }
    const hunt = this.hunt.huntState();
    let downOnGround = 0;
    let retrieved = 0;
    for (const bird of hunt.birds) {
      if (bird.state === 'downed' || bird.state === 'carried') downOnGround++;
      else if (bird.state === 'retrieved') retrieved++;
    }

    const hawk = this.hunt.falconry;
    const shells = this.gun.shellsRemaining();
    const capacity = this.gun.shellCapacity();
    const reloading = this.gun.isReloading();
    const trainingSnap = this.hunt.training?.snapshot?.() ?? null;
    const freshDelivery = retrieved > this.lastRetrieved;
    if (freshDelivery) this.deliveryNoticeUntil = this.fieldTime + DELIVERY_MOMENT_S;
    this.lastRetrieved = retrieved;

    const dogs = Array.from({ length: this.hunt.dogCount() }, (_, slot) => this.hunt.dog(slot));
    const trackedDog = this.hunt.training ? dogs[0] : focusedFieldDog(dogs, this.hunt.addressedDog?.() ?? null);
    if (trackedDog) this.hunt.simToWorld(trackedDog.pos.x, trackedDog.pos.y, this.dogWorld);
    if (trackedDog && trackedDog.state !== 'heel' && trackedDog.state !== 'recalled' && fieldIsLive()) this.dogHasWorked = true;
    const dogDx = this.dogWorld.x - ctx.camera.position.x;
    const dogDz = this.dogWorld.z - ctx.camera.position.z;
    const dogRange = Math.hypot(dogDx, dogDz);
    const rise = this.birds.isRiseActive();
    const mounted = typeof this.gun.mountProgress === 'function' ? this.gun.mountProgress() > .01 : false;
    // The quiet handoff begins only as the returning dog reaches the hunter,
    // not during the whole carry back across the field.
    const handoff = hudHandoff(trackedDog) && dogRange <= HANDOFF.reachM + 1.2;
    const alert = hudAlert(rise, mounted);
    // Encounter is another DOM surface of the same gear contract: Bell stays
    // in search, Beeper only marks point, GPS may mark point and recovery.
    const encounter = rise ? 'rise' : trackedDog?.state === 'pointing' && tier >= 1 ? 'point'
      : trackedDog?.state === 'retrieving' && tier >= 2 ? 'retrieve' : 'search';
    const trackingGuidance = trackedDog?.state === 'tracking' && tier >= 2
      ? trackedDog.flusher ? flusherGuidance(trackedDog.waitingForHandler) : trackingApproachGuidance(dogRange, hunt.areaId, trackedDog.scentStage, trackedDog.waitingForHandler) : null;
    const trackingCue = trackingGuidance?.headline ?? null;
    // Any observable interruption permanently supersedes the delivery beat.
    // Bell-only (tier 0) does not react to a hidden point; beeper (1) may react
    // to its point, and GPS (2+) also to every scent-work state regardless of
    // whether the habitat authored extra guidance copy. Tracking on the very
    // release frame still lets the delivery moment appear once; persistent
    // tracking ends it from the next update. A rise or raised gun, a new
    // handoff, or a new point always wins and never returns afterwards.
    const trackingInterrupt = tier >= 2 && trackedDog?.state === 'tracking' && !freshDelivery;
    const deliveryInterrupted = alert !== '' || handoff
      || (tier >= 1 && trackedDog?.state === 'pointing')
      || (tier >= 2 && !!trackedDog && (trackedDog.state === 'whoa' || trackedDog.state === 'seeking'
        || trackedDog.state === 'retrieving' || trackingInterrupt));
    if (deliveryInterrupted) this.deliveryNoticeUntil = 0;
    const deliveryNotice = this.fieldTime < this.deliveryNoticeUntil;
    if (this.panel) {
      if (encounter !== this.lastEncounter) { this.panel.dataset.encounter = encounter; this.lastEncounter = encounter; }
      if (this.panel.dataset.alert !== alert) this.panel.dataset.alert = alert;
      const handoffValue = handoff ? 'true' : 'false';
      if (this.panel.dataset.handoff !== handoffValue) this.panel.dataset.handoff = handoffValue;
      const deliveredValue = alert === '' && deliveryNotice ? 'true' : 'false';
      if (this.panel.dataset.delivered !== deliveredValue) this.panel.dataset.delivered = deliveredValue;
    }
    const yaw = ctx.camera.rotation.y;
    // A bird on its way to hand holds the hunt open; ending with others down loses them.
    const fetching = dogs.some(dog => dog.carryingBirdId !== null || dog.state === 'retrieving')
      || hunt.birds.some(bird => bird.state === 'downed' && bird.fallPending);
    if (this.endButton) {
      this.endButton.disabled = !this.hunt.training && (rise || fetching || !!(hawk && !hawk.canEnd));
      const lost = hunt.birds.filter(bird => bird.state === 'downed' && !bird.fallPending).length;
      const label = this.hunt.training ? 'End training' : lost > 0 ? `End hunt (leaves ${lost} bird${lost === 1 ? '' : 's'})` : 'End hunt';
      if (this.endButton.textContent !== label) this.endButton.textContent = label;
    }
    const dogRunning = this.player.isRunning();
    const touch = touchControlsActive();
    const reloadCoach = this.guideOwnsReload();
    const latest = this.birds.latestMark?.() ?? null;
    // A coaching line describes one observable state. Clear it on the frame
    // that state changes, before the guide's throttled tick can refresh it.
    if (this.guideLine) {
      const guideContext = guideContextKey({
        areaId: hunt.areaId, rise, mounted, reloading, shells, marked: !!latest, retrieved, tier, touch,
        dog: trackedDog ? {
          state: trackedDog.state, carrying: trackedDog.carryingBirdId !== null,
          scentStage: trackedDog.scentStage, waitingForHandler: !!trackedDog.waitingForHandler,
          searchAreaChecked: !!trackedDog.searchAreaChecked, allAtHeel: dogs.every(dog => dog.state === 'heel'),
        } : null,
      });
      const guideText = this.guideLine.textContent ?? '';
      if (this.lastGuideContext && guideContext !== this.lastGuideContext
        && guideText && guideText === this.lastGuideText) {
        this.guideLine.hidden = true;
        this.guideLine.textContent = '';
        delete this.guideLine.dataset.cue;
      }
      this.lastGuideContext = guideContext;
      this.lastGuideText = this.guideLine.textContent ?? '';
    }
    const phaseInput = {
      training: this.hunt.training ? { drill: this.hunt.training.stage.drill, rise } : null,
      falconry: hawk ? { phase: hawk.phase, canEnd: hawk.canEnd } : null,
      rise, riseLabel: this.hunt.riseLabel?.() ?? null, reloading,
      shells, capacity, dog: trackedDog ?? null, rangeM: dogRange, running: dogRunning, tier,
      areaId: hunt.areaId, touch, trackingCue,
      deliveryNotice, doubles: hunt.doubles ?? 0, handoff, reloadCoach,
    };
    const phase = hudPhase(phaseInput);
    if (phase !== this.lastPhase) {
      if (this.phase) this.phase.textContent = phase;
      if (this.panel) this.panel.dataset.idle = String(phase === 'Hunting');
      this.lastPhase = phase;
    }
    // When the status line is visible and carries the shell count (the
    // empty-gun fallback or a reload), keep only Bag and Down in the tally.
    // Aim hides the phase line by CSS, and rise hides the tally, so those
    // states keep the full tally count.
    const showTallyShells = !(hudPhaseCarriesShells(phaseInput) && alert === '');
    const tally = hudTally({
      training: this.hunt.training && trainingSnap ? { round: trainingSnap.round, roundCount: this.hunt.training.roundCount } : null,
      falconry: hawk ? { recovered: hawk.recovered, flights: hawk.flights, catches: hawk.catches } : null,
      retrieved, downOnGround, shells, capacity,
    }, showTallyShells);
    // A full gun needs no Reload button, and the truck at your elbow no arrow.
    if (this.panel) {
      const loaded = String(shells >= capacity);
      if (this.panel.dataset.loaded !== loaded) this.panel.dataset.loaded = loaded;
    }
    if (tally !== this.lastTally) {
      if (this.tally) this.tally.textContent = tally;
      this.lastTally = tally;
    }

    const locator = locatorView({
      tier, dog: trackedDog, areaId: hunt.areaId, rangeM: dogRange,
      bearingRad: dogRelativeBearing(dogDx, dogDz, yaw),
    });
    if (this.locator) {
      if (this.locator.hidden === locator.visible) this.locator.hidden = !locator.visible;
      if (typeof this.locator.classList?.toggle === 'function') {
        this.locator.classList.toggle('beeper-only', locator.beeperOnly);
        this.locator.classList.toggle('on-point', locator.visible && locator.onPoint);
      }
    }
    // Two dogs out: say which one this line is about.
    const status = dogs.length > 1 && trackedDog && !this.hunt.training && locator.visible
      ? braceDogStatus(locator.status, this.hunt.dogName(dogs.indexOf(trackedDog))) : locator.status;
    if (this.dogStatus && this.dogStatus.textContent !== status) this.dogStatus.textContent = status;
    if (this.dogDistance && this.dogDistance.textContent !== locator.distance) this.dogDistance.textContent = locator.distance;
    if (locator.angleDeg !== null && this.dogDirection && locator.angleDeg !== this.lastDogAngle) {
      this.dogDirection.textContent = '↑';
      this.dogDirection.style.transform = `rotate(${locator.angleDeg}deg)`;
      this.lastDogAngle = locator.angleDeg;
    }

    this.hunt.truckWorld(this.truck);
    const dx = this.truck.x - ctx.camera.position.x;
    const dz = this.truck.z - ctx.camera.position.z;
    const truckAngle = Math.round(dogRelativeBearing(dx, dz, yaw) * 180 / Math.PI);
    if (this.truckDirection && truckAngle !== this.lastTruckAngle) {
      this.truckDirection.style.transform = `rotate(${truckAngle}deg)`; this.lastTruckAngle = truckAngle;
    }
    const truckMeters = Math.hypot(dx, dz);
    if (this.mark) {
      if (this.mark.hidden === !!latest) this.mark.hidden = !latest;
      if (latest) {
        const mx = latest.mark.x - ctx.camera.position.x, mz = latest.mark.z - ctx.camera.position.z;
        const markAngle = Math.round(dogRelativeBearing(mx, mz, yaw) * 180 / Math.PI);
        if (this.markDirection && markAngle !== this.lastMarkAngle) {
          this.markDirection.style.transform = `rotate(${markAngle}deg)`; this.lastMarkAngle = markAngle;
        }
        // A mark he has carried a while dims as it fades from memory.
        const opacity = (.4 + .6 * latest.freshness).toFixed(2);
        if (this.mark.style.opacity !== opacity) this.mark.style.opacity = opacity;
        const markMeters = Math.hypot(mx, mz);
        const markText = markMeters < 8 ? 'HERE' : `${Math.round(markMeters / .9144)} YD`;
        if (this.markDistance && markText !== this.lastMarkText) { this.markDistance.textContent = markText; this.lastMarkText = markText; }
      }
    }
    if (this.fieldTime >= this.nextNavigationUpdate) {
      this.nextNavigationUpdate = this.fieldTime + .2;
      const heading = headingView(yaw);
      if (this.heading) {
        if (this.headingCardinal && this.headingDegrees) {
          if (this.headingCardinal.textContent !== heading.cardinal) this.headingCardinal.textContent = heading.cardinal;
          const degrees = `${String(heading.degrees).padStart(3, '0')}°`;
          if (this.headingDegrees.textContent !== degrees) this.headingDegrees.textContent = degrees;
        } else if (this.heading.textContent !== heading.label) this.heading.textContent = heading.label;
        this.heading.setAttribute('aria-label', heading.ariaLabel);
      }
      if (this.dialNeedle) {
        const turn = nearestRotation(this.lastDialAngle, heading.needleDeg);
        if (!Number.isFinite(this.lastDialAngle) || Math.abs(turn - this.lastDialAngle) > .05) {
          this.dialNeedle.style.transform = `rotate(${turn.toFixed(1)}deg)`;
          this.lastDialAngle = turn;
        }
      }
      const windAngle = Math.round(windArrowDeg(hunt.wind, yaw));
      if (this.windDirection && windAngle !== this.lastWindAngle) {
        this.windDirection.style.transform = `rotate(${windAngle}deg)`; this.lastWindAngle = windAngle;
      }
      const yards = Math.round(truckMeters / .9144);
      const truckText = truckMeters < 8 ? 'HERE' : `${yards} YD`;
      const front = hunt.windFront;
      const frontView = windFrontHudView(front, front?.elapsedMs ?? 0, hunt.windStrength);
      const windText = frontView?.text ?? String(hunt.windStrength).toUpperCase();
      const windTitle = frontView?.title ?? 'Direction the wind is blowing';
      if (this.truckDistance && this.truckDistance.textContent !== truckText) this.truckDistance.textContent = truckText;
      const atTruck = String(truckMeters < 8);
      if (this.panel && this.panel.dataset.atTruck !== atTruck) this.panel.dataset.atTruck = atTruck;
      if (this.windStrength && this.windStrength.textContent !== windText) this.windStrength.textContent = windText;
      if (this.windElement && this.windElement.title !== windTitle) this.windElement.title = windTitle;
    }
    // The partner line belongs to the current dog/work moment, so it updates
    // every frame: a stale scent line must drop the frame a point begins.
    if (this.guidance) {
      let cue = '';
      const sendIn = this.hunt.sendInOffer?.(ctx.camera.position) ?? null;
      const markedRecently = !!latest && this.fieldTime - this.markedAt < 30;
      // Bell-only (tier 0) cannot see point or scent work, so its partner
      // line treats both as ordinary search and never drops merely because
      // the dog changed state. One partner line. The guided first-hunt line
      // paints beside this and CSS keeps only one visible; hints-off
      // (Purist) rests the whole line.
      const unseenWork = tier === 0 && (trackedDog?.state === 'pointing' || trackedDog?.state === 'tracking');
      const cueState = unseenWork ? 'quartering' : trackedDog?.state;
      if (!huntAssists().hints || rise || mounted || handoff) cue = '';
      else if (hawk && !hawk.canEnd) cue = hawk.phase === 'on-quarry' || hawk.phase === 'settling'
        ? 'The dog waits beside the hawk. Walk in and pick up onto the fist.'
        : hawk.phase === 'picking-up' ? 'Let your hawk step onto the glove.'
        : hawk.phase === 'returning' ? 'Let the hawk return before sending the dog hunting.'
        : 'The dog is coming to heel. Watch the flight, or recall your hawk.';
      else if (hawk && trackedDog?.state === 'pointing') cue = 'Walk toward the point. Follow the dog’s nose, then face the rise and offer a slip.';
      else if (sendIn) cue = `Stand where you can shoot, then send ${sendIn} in.`;
      else if (trackedDog?.state === 'pointing' && tier >= 2) {
        // GPS has earned distance and heading; Bell and Beeper never see them.
        if (hunt.areaId === 'pheasant-coverts') cue = pheasantPointGuidance(dogRange, trackedDog.heading);
      } else if (trackedDog?.state === 'pointing' && tier === 1) {
        // Beeper names only the point: copy stays identical at every range
        // and heading, with no property approach or direction.
        cue = 'Walk toward your dog. Ease in and let it hold the point.';
      } else if (cueState === 'tracking' && tier >= 2) cue = trackingGuidance?.detail ?? fieldSearchGuidance(hunt.areaId);
      else if (trackedDog?.searchAreaChecked && tier >= 2 && (cueState === 'recalled' || cueState === 'heel'))
        cue = 'Nearby ground checked. Walk toward fresh cover to continue the search.';
      else if (markedRecently && ['heel', 'quartering', 'recalled', 'whoa', 'marking'].includes(cueState ?? ''))
        cue = touch ? 'Face your mark and send the dog: Dog ▸ This way.' : 'Face your mark and press C: the dog casts to it.';
      else if (cueState === 'heel' && this.dogHasWorked)
        cue = touch ? 'Dog ▸ Hunt on sends the dog hunting again.' : 'Whistle again (or X) to send the dog hunting · C casts it the way you face.';
      else if (cueState === 'quartering' && !markedRecently) {
        if (this.fieldTime < 35) cue = fieldSearchGuidance(hunt.areaId);
        else if (truckMeters < 14) cue = `${this.hunt.dropPoint().name} · back at the truck`;
        else if (this.mainLandmark) {
          const lx = this.mainLandmark.x - ctx.camera.position.x, lz = this.mainLandmark.z - ctx.camera.position.z;
          const distance = Math.hypot(lx, lz);
          const relative = dogRelativeBearing(lx, lz, yaw);
          if (distance < 45) cue = `Near ${this.mainLandmark.name}`;
          else if (distance < 300 && Math.abs(relative) < .5) cue = `${this.mainLandmark.name} · ${Math.round(distance / .9144)} yd ahead`;
        }
      }
      if (this.guidance.textContent !== cue) this.guidance.textContent = cue;
      // Said once and read, a tip leaves the screen. A distance ticking down
      // is still the same tip.
      const said = cue.replace(/\d+/g, '');
      if (said !== this.cueSaid) { this.cueSaid = said; this.cueSince = this.fieldTime; }
      const resting = String(this.fieldTime - this.cueSince > CUE_REST_SECONDS);
      if (this.guidance.dataset.resting !== resting) this.guidance.dataset.resting = resting;
    }

    const complete = this.hunt.training ? this.hunt.training.complete : huntComplete(hunt) && !rise && (!hawk || hawk.canEnd);
    if (complete && !this.summaryShown) {
      this.summaryShown = true;
      const careerResult = this.hunt.settleCareer();
      this.seasonEnded = careerResult?.seasonEnded ?? false;
      const again = document.getElementById('hunt-again');
      if (again) again.hidden = this.seasonEnded;
      const menu = document.getElementById('hunt-menu');
      if (menu && this.seasonEnded) menu.textContent = 'Return home';
      if (document.pointerLockElement) void document.exitPointerLock();
      this.summaryReport = null;
      if (this.summaryCopy) {
        const dogWork = hunt.dogWork.slice(0, this.hunt.dogCount());
        const pointFlushes = dogWork.reduce((sum, work) => sum + work.pointFlushes, 0);
        if (this.hunt.training) {
          const title = this.summary?.querySelector('h2'); if (title) title.textContent = 'Training notes';
          renderTrainingResults(this.summaryCopy, this.hunt);
        } else if (hawk) {
          const title=this.summary?.querySelector('h2'); if(title)title.textContent='Falconry field notes';
          renderFalconryResultNotes(this.summaryCopy, hunt, hawk, this.hunt.dogName(), this.fieldTime, pointFlushes,
            ctx.get<FalconrySystem>('falconry').resultNotes());
        } else {
          const title = this.summary?.querySelector('h2');
          if (title) title.textContent = this.signatureCard?.title ?? 'Field notes';
          // The day's print, count, numbers, story and dog work stay one
          // unsplittable page; only career progress and diagnostics page on.
          const buffer = document.createElement('div');
          renderFieldNotes(buffer, hunt, this.hunt.dogCount(), this.fieldTime,
            this.hunt.areaConfig().name, this.hunt.dropPoint().name, careerResult,
            Array.from({ length: this.hunt.dogCount() }, (_, slot) => this.hunt.dogName(slot)));
          if (this.signatureCard) renderSignatureHuntResult(buffer, {
            cardId: this.signatureCard.id, hunt, seconds: this.fieldTime,
          });
          const report = organizeFieldReport(buffer);
          if (this.signatureCard) {
            const cardResult = report.reading.querySelector<HTMLElement>('.sh-result');
            if (cardResult) report.reading.prepend(cardResult);
          }
          this.summaryReport = report;
          this.summaryCopy.replaceChildren(report.core);
          if (report.career) this.summaryCopy.append(report.career);
        }
      }
      if (this.summary) this.summary.hidden = false;
      // The field notes fit the card; a long day's notes page, never scroll.
      if (this.summaryCopy && !this.summaryPager && typeof document.createElement === 'function') {
        // The report has its own page-turn row between the copy and the fixed
        // next actions; fall back to the footer only for a page without it.
        const dedicated = document.getElementById('hunt-summary-pager');
        const nav = dedicated ?? document.createElement('div');
        if (!dedicated) {
          nav.className = 'hunt-summary-pager';
          this.summary?.querySelector('.hunt-summary-actions')?.prepend(nav);
        }
        this.summaryPager = fitPages(this.summaryCopy, { nav, key: 'hunt-summary' });
      }
      ctx.events.dispatchEvent(new Event('hunt-complete'));
    }
  }
  /** A mark in words, as a partner would say it: the bird, how he marked
   * it, where and how far ("Rooster marked into cover · 120 yd"). */
  private markCopy(ctx: Ctx, mark: HunterMark): string {
    const yards = Math.round(Math.hypot(mark.x - ctx.camera.position.x, mark.z - ctx.camera.position.z) / .9144);
    const at = this.hunt.worldToSim(mark.x, mark.z, { x: 0, y: 0 });
    const place = huntAreaAt(this.hunt.areaConfig(), at.x, at.y)?.name;
    const n = mark.birdIds.length, [one, many] = markNames(mark);
    const who = mark.covey ? `${one} covey` : n === 1 ? one : `${n} ${many}`;
    const how = mark.toGround ? 'marked down' : mark.edge ? 'marked into cover' : 'marked going in';
    return `${who} ${how}${place ? ` in ${place}` : ''} · ${yards} yd`;
  }

  dispose(): void {
    this.abort.abort();
  }
}
