# Real-player gate: facilitation and evidence sheet

Companion to the [20 December 2026 review](aaa-review-2026-12-20.md). This is a blank template for running the proposed real-player gate once people and real phones are available. It contains no results. Do not mark the gate passed until all eight rows and both real-phone runs are complete.

## The decision this sheet records

- **Eight first-time players**, each on a fresh test profile, including at least one on a real iPhone and one on a real Android phone.
- Each player completes the uncoached task below on **Quail Fields · South Gate** with a **German Shorthaired Pointer** in a new Career season.
- **Player gate:** at least **6 of 8** rows pass all five behaviour checks in the score sheet.
- **Critical checks, zero tolerance:** nobody misreads the mode, nobody loses progress, muted play works, and every player notices the handoff cue when sound is on or the handoff caption when muted. Any failed critical check blocks the gate even if six rows pass the behaviour checks.
- **Real-phone lane:** at least one real iPhone and one real Android phone also complete the 10–15 minute route capture and the cold and offline checks below. The proposed phone target is **30 fps for 10–15 minutes**.
- **Optional later comparison:** 70° against 63° walking view, after the gate, not during it.

Scripted QA, staged captures, automated exit codes and browser emulation do not fill these rows or phone checks.

## Setup and current entry points

Record candidate commit and build ID: `__________________________`. Use a production candidate on an approved HTTPS origin for phones and offline checks. Localhost is suitable only for desktop worker checks.

The gate uses the Career path, not Quick Hunt or Loaded field.

1. **Home** (`index.html`) offers **Start a season**, **Quick Hunt**, **Loaded field**, **Training Grounds**, **Field journal** and **Install & offline**.
2. **Hunt preparation** (`prepare3d.html`) has four steps: Ground, Dog, Gear, Day. A new season starts on Dog with **Name**, **Breed**, **Coat** and **Home region**. After setup, **Begin your career** prepares the dog and home without moving the date. The second action, **Hunt the opener · early November** for Southern Plains, advances the calendar to the opener and opens the prepared hunt. The separate **Skip to the opener only** advances the calendar without launching and leaves **Head to the field** ready later.
3. **Field** (`index3d.html`) opens at the parked truck with a small title card: **Enter the field** and **Hunt details**, which opens the full panel. Pause opens the menu with tabs **Your hunt**, **Settings** and **Field guide**. On desktop **End hunt** is on the field HUD. On touch it sits in Pause. A completed hunt opens **Field notes**, with **Hunt again**, **Field journal** and **Plan next hunt**. With one recorded career hunt, **Field journal** reads **1 career hunt · 1 recent entry** and **From this recorded hunt**.
4. **Installed launch** opens `prepare3d.html?installed=1` on preparation from the Home Screen icon, skipping home. Player rows below start in a browser at the home screen so the home entry and mode labels are part of the task. Record installed cold start and offline relaunch in the real-phone lane instead of mixing an installed start into a row.

Before the player arrives, give each row a fresh profile with no Uplandin save, guide history or offline cache for the candidate origin. Do not use or clear a personal save. No account or sign-in is part of this test.

Leave the defaults untouched: **Guided** kit, default display quality, **Closer** shot view, **Balanced** challenge, landscape on phones. Record any deliberate change. In a new Career the gear summary reads **Guided kit · carries Bell**. Guided still keeps the survey map, aiming ring and field tips, while **Bell** is the collar carried at the start. **Beeper** unlocks at Hunter level 3, **GPS** at level 6 and **GPS + map** at level 9. Use the neutral test dog name **Mabel**. Do not record a person's name, initials, contact details, accounts, photos, recordings or health details. Only the anonymous row ID and device facts belong in the evidence.

**Audio allocation.** Run four rows with sound on and four muted, with at least one phone row in each condition. For example, R1–R3 sound on desktop, R4–R6 muted desktop, R7 real iPhone sound on and R8 real Android muted.

- **Sound on:** set phone media volume up, silent or vibrate off, and use the built-in speaker or plain test headphones. Record which.
- **Muted:** use **Settings → Volume → Sound** off before play, and confirm the device is actually silent. Master or Field sounds at zero also count as silent. Captions then replace the collar and handoff cues.

## What the player is asked

Say this in your own words, keeping every part. Do not demonstrate controls or mention points, Look Closer, handoff, captions, cues or sounds.

> You are trying Uplandin for the first time. From the home screen, start a new season, not Quick Hunt or Loaded field. Name the dog Mabel, choose a German Shorthaired Pointer with the Southern Plains as your home, and head out at Quail Fields · South Gate. Play at your own pace. When you want to stop, end the hunt to see the Field notes. Open the Field journal from there, look at the entry for this hunt, and close it. Then choose Plan next hunt, reload the page or reopen the game, and check that the hunt is still in the Field journal and your season progress is still there. Tell me when you have finished.

If a player cannot find how to finish, you may say only that **End hunt** is on the hunt screen or under Pause on a phone. Note that help. Give no other play help. If they are blocked for five minutes, stop, record the block and score the row as not passed. Do not demonstrate or point at a control.

Allow up to 15 minutes for the player task. On rare withdrawal before entering the field, a row may be replaced. Once play starts, keep the row, including a failed or abandoned session.

## Observer debrief and private scoring

After the player says they are finished, ask these open questions before giving any feedback. Do not prompt the answers.

1. "Tell me what happened on the hunt, in your own words."
2. "What did you notice about your dog?"
3. "How did the shooting go? What did you fire at, hold off on, or miss?"
4. "What did the Field notes and Field journal say?"
5. "What did you notice when your dog came back?"
6. "What kind of hunt was this, and what happens to your progress?"
7. "Anything else you noticed, heard or found unclear?"

Score only what the player did and recalled without prompting. For row D, write the specific recalled detail. For row E, confirm from watching the screen that the dog and bird were visible at the handoff. Do not prompt for Look Closer, handoff or captions.

| Code | Check | Score Y only when the observer sees or hears this |
| --- | --- | --- |
| **A** | **Reads a point** | Before birds rise, the player notices the dog holding rigid on point and changes their approach (pauses, slows, studies her, or walks in deliberately) without being told. |
| **B** | **Uses Look Closer** | Player holds G, middle mouse, or touch **Look** at least once while the dog is searching or on point. The view narrows and the gun lowers. Note when. |
| **C** | **Explains a shot or pass and a miss** | In their own words, explains one shooting decision (why they fired or held off) and one miss (what happened on a missed shot), both from this hunt. N if either did not occur or they cannot explain it. |
| **D** | **Retells a journal line** | After closing Field notes or Field journal, gives one specific detail that matches the record, such as place, weather, the dog's point, birds up, shots, retrieve, bag, XP or next outing. "It saved" alone is not enough. Write the detail. |
| **E** | **Sees the handoff** | Watches the dog return and the bird pass to hand, and can say the dog brought the bird to hand or clearly responds to the handoff. N if no retrieve happened or they did not see it. |
| **F** | **Notices the cue or caption** | Sound on: notices the handoff sound cue, either visibly at the take or by recalling it in answer 5 or 7. Muted: notices the handoff caption saying the bird was brought to hand. N if missed. |
| **G** | **Muted play works** | Muted rows only: finishes the hunt with Sound off, following the dog from visuals, status or captions. N if unable to tell what the dog is doing or to proceed. Use “—” on sound-on rows. |
| **H** | **Mode is clear** | When asked, correctly says this was a Career or new-season hunt whose progress counts and is saved in the journal. Not Quick Hunt or Loaded. Record the exact confusion if wrong. |
| **I** | **Progress is kept** | After reload or reopen, the same hunt is still in Field journal and the season progress is unchanged. On phone rows, also after offline relaunch. Any reset, missing entry, warning or failure to reopen is N. |

Five behaviour checks make a row pass: **A, B, C, D and E must all be Y**. Checks **F, G, H and I** are critical gate checks across the sheet, not extra points.

Handoff captions in this build read like **Mabel brought the bird to hand.**, **Mabel's bell stopped.** and **Beeper · Mabel is on point.** They appear only when sound is off and only for the collar stop, point beeper and handoff. No caption adds hidden-bird information.

## Row intake

| Row | First time confirmed | Device and OS | Browser and version | Input | Audio and output |
| --- | --- | --- | --- | --- | --- |
| R1 | | | | | |
| R2 | | | | | |
| R3 | | | | | |
| R4 | | | | | |
| R5 | | | | | |
| R6 | | | | | |
| R7 | | | | | |
| R8 | | | | | |

## Private score sheet

Write Y or N in each cell. Use “—” only for G on a sound-on row. Keep the observer's short evidence in the last column or on the back of a printed copy.

| Row | A Point | B Look Closer | C Shot or pass and miss | D Journal line | E Handoff | Row pass | F Cue or caption | G Muted play | H Mode clear | I Progress kept | Evidence or blocker |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | | | | | | | | | | | |
| R2 | | | | | | | | | | | |
| R3 | | | | | | | | | | | |
| R4 | | | | | | | | | | | |
| R5 | | | | | | | | | | | |
| R6 | | | | | | | | | | | |
| R7 | | | | | | | | | | | |
| R8 | | | | | | | | | | | |

## Gate decision

Complete every blank before deciding.

- Rows passing all five behaviour checks: `___ / 8`. Gate requires **at least 6**.
- Rows with F, H or I marked N, plus muted rows with G marked N: `___`. Gate requires **0**.
- Real iPhone and real Android lane complete: `Yes / No`. All required checks recorded: `Yes / No`.
- Decision: `PASS / NOT PASS / NOT READY`. Evidence date: `__________`. Reviewed by: `__________`.

A failed or abandoned player session stays in the sheet and counts as not passed. Do not replace it with a new person. Only replace a row when the person was not eligible or withdrew before entering the field.

## Real-phone lane

Run this on the same real iPhone and Android hardware used for two phone rows. Run it after the player has finished, either in that row's dedicated test profile (so its saved hunt is already there) or in a separate clean test profile. Record which. Desktop emulation does not count.

1. Open the candidate in the phone browser. Check **Install & offline** on the home screen or **Field guide** in the field and wait for the offline message: **3D game saved for offline play. 2D artwork is saved as you visit it.** Record any missing or different message, or the reason offline saving is unavailable. Phones need HTTPS for this. If the game is installed, repeat the readiness, cold-start and offline-launch checks from its Home Screen icon in a separate column or note and label it installed.
2. **Cold start.** Fully close the browser, then reopen it on a normal network. Time from launch until the home or preparation screen accepts input. If a capture report covers this launch, also copy `telemetry.loading.systemsReadySinceNavigationMs`. That is systems-ready time since navigation, not first visible frame.
3. **Offline relaunch.** With at least one completed hunt saved and the journal open once (in a separate profile, finish a short hunt first), turn on airplane mode or turn Wi-Fi and mobile data off. Fully close and reopen the game. Record whether the home, preparation and field load and whether Field journal still shows the same hunt and progress. Restore the network afterwards. Do not clear site data.
4. **Measured route.** Open a prepared Quail Fields · South Gate hunt with `&diagnostics=1` added to the hunt URL. At the arrival menu, add the parameter to the address bar and reload if needed. Press **Enter the field**, wait for loading and the first view to settle, then walk to the route start. Pause → **Field guide** → **Performance capture**. Name the route and choose **Start capture and play**. Follow the same walking route for both samples, including mounting, tracking and any natural flush and recovery. Do not stage a flush, teleport or force results. Save the early report after the first part of the route. Continue playing on the same settings; near the end of the 10–15 minute session, start a second capture on the same route and save the late report. Use the same browser mode, orientation, quality and sight setting for both. The installed launch is checked separately for cold start and offline relaunch because it has no address bar for `diagnostics=1`.
5. **First flush.** Note when the first natural flush happens and whether the picture visibly stutters. In the report copy `captureMaxMs` and `longFrames.over100Ms`, and record whether the worst frame lines up with that moment. Do not infer a first-flush spike from `frameMs.p95` alone.
6. **First shot.** On the cold field, record whether a first shot was taken and whether it visibly hitched. Copy `captureMaxMs` and `longFrames` if it did.

In the saved JSON, `averageFps`, `frameMs`, `longFrames` and `captureMaxMs` sit under `telemetry.measurement`; the loading time is `telemetry.loading.systemsReadySinceNavigationMs`. `frameMs.p95` describes the retained recent window (about two minutes at 30 fps). `averageFps`, `longFrames` and `captureMaxMs` cover the whole capture. The **proposed target** is `averageFps` at least 30 and `frameMs.p95` at most 33.33 ms in both the early and late reports, with no visible degradation by 10–15 minutes. Record the actual numbers whether the target is met or not; they are proposed goals, not measured results.

| Record on the real phones | Real iPhone | Real Android |
| --- | --- | --- |
| Device, OS version, browser or installed launch | | |
| Candidate build ID and audio condition | | |
| Offline-ready message shown, or reason not available | | |
| Cold start seconds and what was closed; `telemetry.loading.systemsReadySinceNavigationMs` if available | | |
| Offline relaunch loads; same journal entry and progress kept | | |
| Actual session length; early and late route labels | | |
| Early: `averageFps`, `frameMs.p95`, `captureMaxMs` | | |
| Early: `longFrames.over33_33Ms`, `over50Ms`, `over100Ms` | | |
| Late: `averageFps`, `frameMs.p95`, `captureMaxMs` | | |
| Late: `longFrames.over33_33Ms`, `over50Ms`, `over100Ms` | | |
| First natural flush note; visible hitch; report value or none captured | | |
| Cold first shot note; visible hitch; report value or none taken | | |
| Visible degradation by 10–15 minutes; notes | | |
| 30 fps target met in both early and late reports | | |

## Optional after the gate: 70° against 63°

Run this only after the player gate is decided, and leave the gate rows on the standard view. In Pause → **Settings** → **Camera comfort** → **Walking**, compare **Wide · 70° (standard)** with **Trial · 63° (optional)**. The setting changes walking view only. Aimed sights and Look Closer keep their own views.

Use the same people, device and input in both orders (70° then 63°, and 63° then 70°) on matched routes. Record peripheral detection (whether they noticed birds or movement at the screen edge), aim accuracy (shots, hits and misses) and comfort (1 uncomfortable to 5 comfortable, plus any motion discomfort). Keep **70° as the standard and guardrail**. Adopt 63° only if it improves peripheral detection or aim without hurting comfort, then restore 70° after the comparison.

## Evidence rules

- Keep the completed sheet and downloaded performance JSON files only. Reports stay in the browser's own download, with no telemetry upload. No screenshots of people, voice recordings or personal details.
- Blank, N and “not observed” are real evidence. Never infer a missed result from a scripted run, a staged capture, an emulated phone or the desktop baseline in [Mobile performance capture](mobile-performance.md).
- The 180 simulated hunts in [First hunt evidence](first-hunt-evidence.md) do not show human play and cannot score any row.
- Old limits still apply until replaced by completed rows: no physical-phone gameplay, iOS/Safari, touch feel, thermal behaviour or unaided listening has been validated yet. The proposed test does not assume any of them will pass.

Reference material for running this sheet: [installed playtest and offline checks](mobile-install.md), [touch controls and phone layout](mobile-playtest.md), [performance capture fields](mobile-performance.md) and [the review's gate](aaa-review-2026-12-20.md).
