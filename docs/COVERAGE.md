# Coverage: what this testbed stands in for

Stand-in: iOS 16.4 Simulator (runtime 20E247), device type "iPad (5th generation)", real MobileSafari, on Apple Silicon
macOS, plus host-side CPU and memory limits on the simulator's WebKit processes.
Target: iPad 5th Gen, A9, 2 GB, iPadOS 16.7.16, Safari 16.6.2, 1024x693 CSS px at 2x in landscape, 4 threads.

Status words: **reproduced** (same behaviour observed on both), **approximated** (modelled, not calibrated against the
device), **not covered** (the testbed cannot show it), **not tested** (possible in the simulator, never checked).

Nothing is "reproduced" yet. The one device failure the testbed was graded against, it missed.

## By dimension

| Dimension | Status | Verified here | Inferred / not verified |
| --- | --- | --- | --- |
| WebKit engine bugs and crashes | Not covered for this bug; approximated for feature support | Real MobileSafari 16.4, not a port. The known T3 Code crash (see below) does not reproduce in 12 loads, stock or CPU-throttled. Relative color syntax and backdrop-filter are supported. iOS 16.5, 16.6 and 16.7 runtimes are not offered by `xcodebuild -downloadPlatform`. | 16.4 vs 16.6.2 may differ in the faulty code. Simulator WebKit is a macOS-hosted arm64 build with the host's GPU stack, so device-only code paths never run. Either could be why the crash is absent; I cannot tell which. |
| Memory limits and process kills | Approximated, uncalibrated | Simulator has no jetsam: WebContent reached 547 MB RSS (about 220 to 245 MB footprint) with no kill. `--mem` kills WebContent above a footprint ceiling and Safari then behaves as on the iPad (reload, then error page). | The iPad's real per-process limit is unknown, so no ceiling value is claimed to match it. Host footprint accounting is not the iOS ledger (no IOSurface/GPU memory charged the same way). Whether the iPad crash is a memory kill at all is unknown. |
| CPU speed | Approximated, needs one iPad number | Duty-cycle throttle scales cleanly (table below). App startup main-thread busy time goes from 0.7 to 1.4 s stock to 6.6 to 7.7 s at an achieved 4.8x. | Which factor equals an A9 is unknown until Speedometer is run on the iPad. Duty-cycling slows every thread equally in 50 ms slices; it does not model 2 cores vs 8, thermal throttling or the A9's cache. `hardwareConcurrency` reads 8 (iPad: 4) and cannot be changed. |
| GPU / compositing | Not covered | Simulator renders the app including backdrop blur. GPU process peak 107 MB. | Rendering uses the Mac's GPU and drivers. Nothing here predicts the A9 GPU's behaviour, texture memory limits, or the sidebar/settings stalls reported on the device. Throttling the GPU process's CPU time is not a GPU model. |
| PWA / standalone | Not tested | Probe reports `navigator.standalone` (false in Safari tab). | Add to Home Screen exists in the simulator, but I did not install the app or check storage, lifecycle or reload behaviour in standalone mode. Treat as uncovered. |
| On-screen keyboard and viewport | Approximated | Landscape viewport 1024x698 at DPR 2 (iPad: 1024x693, DPR 2). The software keyboard appears and covers the lower half of the page (screenshot [shots/keyboard.png](shots/keyboard.png)). | The 5 px height difference is unexplained. Keyboard-driven `visualViewport` changes, scroll-into-view and focus behaviour were not measured against the device. |

The measurements below were taken on 12 Dec 2026 with Xcode 26.6 on macOS 26.6.2, using the scripts as they were
before they were made app-agnostic for this repository. The grading logic is the same; file and field names differ.

## The graded case: T3 Code commit pair

Ground truth on the physical iPad: `pingdotgg/t3code` commit `8394121945` with localStorage
`chat_thread_sidebar_open="false"` has its page process killed 3 to 6 s into startup; the same commit with the sidebar
open, and the parent commit `4c770c40c9` in both states, load. Fixture: [examples/t3code](../examples/t3code).

Stock simulator, 2 loads per case, 20 s watch:

| Build | Sidebar | Rep | Verdict | Page loads | Startup busy ms | Longest stall ms | WebContent peak RSS MB | WebKit termination log lines |
|---|---|---|---|---|---|---|---|---|
| 4c770c40c9 | collapsed | 1 | SURVIVED | 1 | 1175 | 497 | 528 | 0 |
| 4c770c40c9 | open | 1 | SURVIVED | 1 | 1421 | 520 | 536 | 0 |
| 8394121945 | collapsed | 1 | SURVIVED | 1 | 674 | 293 | 532 | 0 |
| 8394121945 | open | 1 | SURVIVED | 1 | 704 | 294 | 543 | 0 |
| 4c770c40c9 | collapsed | 2 | SURVIVED | 1 | 1381 | 510 | 528 | 0 |
| 4c770c40c9 | open | 2 | SURVIVED | 1 | 1228 | 467 | 517 | 0 |
| 8394121945 | collapsed | 2 | SURVIVED | 1 | 1172 | 441 | 539 | 0 |
| 8394121945 | open | 2 | SURVIVED | 1 | 712 | 295 | 525 | 0 |

CPU throttled (requested 6, achieved 4.8), 1 load per case:

| Build | Sidebar | Rep | Verdict | Page loads | Startup busy ms | Longest stall ms | WebContent peak RSS MB | WebKit termination log lines |
|---|---|---|---|---|---|---|---|---|
| 4c770c40c9 | collapsed | 1 | SURVIVED | 1 | 7740 | 1938 | 547 | 0 |
| 4c770c40c9 | open | 1 | SURVIVED | 1 | 6607 | 1877 | 514 | 0 |
| 8394121945 | collapsed | 1 | SURVIVED | 1 | 6880 | 1850 | 519 | 0 |
| 8394121945 | open | 1 | SURVIVED | 1 | 7039 | 1830 | 507 | 0 |

12 of 12 loads survived, including all 6 of the case that dies on the iPad. Page memory does not differ between that
case and the others (507 to 547 MB RSS), so the simulator shows no sign of the trigger either. It does take the same
CSS path: `CSS.supports("color", "oklch(from white l c h / 1)")` is true in it.

After the import, `examples/t3code/run.sh` on a newly created device gave the same result: 8 of 8 loads pass.

## Positive control: a killed page is detected

With the page process killed above a 150 MB footprint, the same bad build was graded killed: two page loads, 8 WebKit
termination log lines, and Safari ended on "A problem repeatedly occurred", the end state seen on the iPad
([shots/killed-control.png](shots/killed-control.png)). `bin/selftest` repeats this with a neutral memory-hog page.
It proves the grader sees kills. It says nothing about why the iPad kills a page.

## CPU calibration

| Requested `--cpu` | Achieved | Bench JS ms | Bench DOM ms | Speedometer 2.1, one iteration |
| --- | --- | --- | --- | --- |
| 1 | 1 | 149 | 131 | 366 (three other stock runs: 308, 353, 359) |
| 4 | 3.8 | 568 | 510 | 88 |
| 6 | 5.3 | 839 | 751 | 66 |
| 8 | 6.8 | 1191 | 1363 | 50 |

T3 Code startup main-thread busy time went from 0.7 to 1.4 s stock to 6.6 to 7.7 s at an achieved 4.8x.
No number from the physical iPad exists yet, so no factor is claimed to equal an A9.

## Still needs the physical iPad

1. Page-process kills of any cause (memory, watchdog, GPU, engine bug). A pass here is not evidence of survival there.
2. Anything using relative color syntax, `backdrop-filter` or `color-mix` heavily: the class this testbed missed.
3. Animation and compositing smoothness (panels, sheets, tab switches).
4. Behaviour with other apps running, such as a video call.
5. Installed web app: launch, relaunch after a kill, storage persistence, standalone viewport.
6. On-screen keyboard: focus, viewport resize, scroll position.
7. Timing sign-off for anything performance-sensitive, until `--cpu` is calibrated.

## Calibration wanted from the iPad

1. Open `https://browserbench.org/Speedometer2.1/`, press Start, note the score. Roughly 366 divided by that score is
   the `--cpu` factor.
2. After a page kill, open Settings > Privacy & Security > Analytics & Improvements > Analytics Data and note the files
   stamped at that minute. `JetsamEvent-...` means a memory kill, which `--mem` can imitate once the limit is known.
   `com.apple.WebKit.WebContent-...` or `...GPU...` means a crash, which no setting here will imitate.
