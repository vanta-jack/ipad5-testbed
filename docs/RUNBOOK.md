# Runbook

## Setup

    bin/setup        # installs the iOS 16.4 runtime if missing, creates and boots the "ipad5-testbed" device
    bin/selftest     # trivial page must pass; memory-hog page under --mem 300 must be reported killed

The device is found by name, so nothing is stored in the checkout. Delete it with
`xcrun simctl delete ipad5-testbed` to start over.

The device is rotated to landscape by posting `com.apple.backboardd.rawOrientation` inside the simulator, so no
Simulator window is needed. `results.json` records the orientation the page saw (`testbed.orientation`, and
`viewport` per load); a portrait run (768 px wide) prints a warning.

## Grading

    bin/ipad5-test --dir build-a --dir build-b --ls some_key=value --reps 2
    bin/ipad5-test --dir build --proxy /api=http://127.0.0.1:8080 --proxy /ws=http://127.0.0.1:8080
    bin/ipad5-test --dir build --cpu 6            # slow CPU
    bin/ipad5-test --dir build --mem 300          # low memory ceiling

Each load: Safari is quit and its restored tabs removed, the page is opened, the simulator's WebKit processes are
sampled for the watch window, then a screenshot and the WebKit termination log lines are taken.
Cookies, IndexedDB and service workers persist between loads; localStorage does too unless `--clear-storage` is set.

## CPU calibration

    bin/calibrate 1 4 6 8

Prints, per factor, a fixed JS and DOM workload (`lib/bench.html`) and a one-iteration Speedometer 2.1 score
(fetched from browserbench.org through the testbed origin). Run Speedometer 2.1 on the physical iPad and choose the
factor whose score matches. Numbers measured so far are in [COVERAGE.md](COVERAGE.md).

## Manual use

    node lib/constrain.mjs --udid "$(bin/setup)" --cpu 6      # Ctrl-C to stop
    node lib/constrain.mjs --udid "$(bin/setup)" --release

Drive Safari in the Simulator window while the throttle runs.

## Traps

- A throttle that is not stopped keeps throttling and corrupts every later measurement. Find it with
  `ps -axo pid,command | grep constrain.mjs`, kill those exact pids, then run `--release`.
- `--cpu` overshoots: 8 achieves about 6.8. The achieved factor is logged in `constrain.jsonl`.
- `--mem` compares the host's `footprint` figure, which is not the iOS memory ledger.
- Safari sometimes comes up on its start page with the address bar focused and ignores the URL it was asked to open,
  mostly on a newly created device on a busy machine. The testbed waits for Safari to request its page and asks again
  up to three more times; `navigation.log` and `navigation` in `results.json` show each attempt. A load that fails
  with "Safari never requested the testbed page" is this, not the app.
- A `--url` pass means only that WebKit logged no page-process termination. The testbed cannot tell whether the page drew.
- With a backend that needs a session, a load can "pass" on a login page. Use `--ready` with a selector that only the
  real app has, and `--first` to open the login link.
- With Xcode 16.4 (GitHub `macos-15`) screenshots are stored unrotated, 1536x2048, although the page is laid out at
  1024x698. With Xcode 26.6 they are 2048x1536.
- `navigator.hardwareConcurrency` follows the host: 8 on the development machine, 4 on a GitHub `macos-15` runner,
  4 on the device.
- Other booted simulators are not touched, but they compete for CPU.
