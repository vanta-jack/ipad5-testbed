# ipad5-testbed

A stand-in for an iPad 5th Gen (A9, 2 GB RAM, iPadOS 16.7.16, Safari 16.6.2, 1024x693 CSS px at 2x in landscape,
4 threads) for routine testing of web apps. It loads a page in real Safari 16.4 on an iOS 16.4 "iPad (5th generation)"
simulator, optionally with the CPU throttled and a memory ceiling, and reports **pass**, **killed** or **error** per
load. The physical iPad is the last check, not the first.

It is not the device. Read [docs/COVERAGE.md](docs/COVERAGE.md) before trusting a pass: the one real-device page kill
it was graded against ([examples/t3code](examples/t3code)), it did not reproduce.

## Use

Needs macOS on Apple Silicon with Xcode and Node 20 or newer.

    bin/setup                                   # once: iOS 16.4 runtime (about 7 GB) and the simulator device
    bin/selftest                                # proves a trivial page passes and a killed page is reported killed
    bin/ipad5-test --dir path/to/build          # serve a static build and load it
    bin/ipad5-test --url https://example.com    # load a URL as it is

| Argument | Meaning |
| --- | --- |
| `--dir <path>` | Static build to serve on the testbed origin (`http://127.0.0.1:13901`) and load. Repeatable. Unknown routes fall back to `index.html`. |
| `--url <url>` | URL to load as it is. Repeatable. The page is not instrumented: only page-process kills are detected, and the options marked "dir only" are rejected. |
| `--path <path>` | Start path for `--dir` targets. Default `/`. Dir only. |
| `--ls <key=value>` | localStorage entry set before the page's first byte loads. Repeatable. Dir only. |
| `--clear-storage` | Empty localStorage and sessionStorage before every load. Dir only. |
| `--first <path>` | Path opened once before the first load, for a login or pairing link. With `--ready`, the run waits up to 60 s for that selector after opening it. Dir only. |
| `--proxy </prefix=http://host:port>` | Forward a path prefix, WebSocket upgrades included, to a backend. Repeatable. Dir only. |
| `--ready <css selector>` | The load counts as drawn once this matches. Default: document loaded with a non-empty body. Dir only. |
| `--reps <n>` | Loads per target. Default 1. |
| `--watch <seconds>` | How long each load must stay alive. Default 20. |
| `--cpu <factor>` | Give the simulator's WebKit processes 1/factor of wall time. Uncalibrated; see coverage. |
| `--mem <MB>` | Kill a page process whose memory footprint exceeds this. Uncalibrated; see coverage. |
| `--fail-on-js-error` | An uncaught error or unhandled rejection makes the load `error`. Dir only. |
| `--out <dir>` | Output directory. Default `runs/<timestamp>`. |
| `--port <n>` | Testbed origin port. Default 13901. |

Exit status: `0` every load passed, `1` at least one load was killed or errored, `2` the testbed itself failed
(bad arguments, no runtime, simulator error).

Verdicts:

- **pass**: the page drew and kept responding for the whole watch window.
- **killed**: WebKit logged a page-process termination, or the page stopped responding without a `pagehide`, or Safari
  loaded it again by itself.
- **error**: the page never loaded, never drew, or (with `--fail-on-js-error`) threw.

## Result file

`<out>/results.json`, next to one screenshot per load (`<id>.png`), the WebKit termination log lines when there are any
(`<id>.webkit-log.txt`), `navigation.log` (every attempt to open a page in Safari), and `constrain.jsonl` when `--cpu`
or `--mem` is set.

```json
{
  "schema": 1,
  "testbed": {
    "version": "0.1.1", "device": "iPad (5th generation)", "runtime": "iOS 16.4", "xcode": "Xcode 26.6",
    "orientation": "landscape", "limits": { "cpuFactor": null, "memMb": 300 }, "watchSeconds": 20
  },
  "ok": false,
  "loads": [
    {
      "id": "01-hog-rep1", "target": "/path/to/selftest/hog", "kind": "dir", "rep": 1,
      "verdict": "killed", "reason": "WebKit reported a page process termination",
      "screenshot": "01-hog-rep1.png",
      "pageLoads": 2, "drawn": true, "diedAfterMs": 3021,
      "startupBusyMs": 0, "longestStallMs": 0, "jsErrors": [],
      "viewport": { "width": 1024, "height": 698, "dpr": 2, "hardwareConcurrency": 8, "standalone": false },
      "userAgent": "Mozilla/5.0 ... Version/16.4 Safari/605.1.15",
      "webkitTerminations": 8, "crashReports": [],
      "processes": [{ "kind": "WebContent", "pid": 123, "peakRssMb": 431, "cpuSec": 1.2, "goneBeforeEnd": true }],
      "navigation": {
        "attempts": [{ "attempt": 1, "freshSafari": true, "openurlStatus": 0, "openurlError": null, "goRequestedAfterMs": 1416 }],
        "goRequested": true, "tookMs": 2630
      },
      "durationMs": 21600
    }
  ]
}
```

`verdict` is `pass`, `killed` or `error`. `navigation` says whether Safari ever requested the testbed's page and what
`simctl openurl` returned on each attempt; with `--first` a top-level `setup` object holds the same for the setup page,
plus `pageLoaded` and, with `--ready`, `ready`. For `--url` loads `pageLoads`, `drawn`, the stall fields and `viewport` are
`null`. `startupBusyMs` and `longestStallMs` are main-thread stalls measured by timer drift. `processes` are the
simulator's WebKit processes as seen from the host. The page's text is never recorded.

## GitHub Actions

```yaml
jobs:
  ipad5:
    runs-on: macos-15
    steps:
      - uses: actions/checkout@v4
      # build your app into ./dist here
      - uses: vanta-jack/ipad5-testbed@v0.1.1
        with:
          dir: dist
          local-storage: |
            some_key=some value
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: ipad5-testbed
          path: ${{ runner.temp }}/ipad5-testbed
```

All inputs and a fuller example are in [docs/github-actions.md](docs/github-actions.md).

## More

- [docs/COVERAGE.md](docs/COVERAGE.md): reproduced / approximated / not covered / not tested, with measurements, and
  what still needs the physical iPad.
- [docs/RUNBOOK.md](docs/RUNBOOK.md): calibration, manual use, traps.
- [examples/t3code](examples/t3code): the known case the simulator does not reproduce.

## Verification status

`bin/setup` and `bin/selftest` run from scratch on every push in the `selftest` workflow, on a GitHub-hosted
`macos-15` runner (arm64, Xcode 16.4) that starts without the iOS 16.4 runtime. Check that workflow's latest run for
the current state. Development was on Xcode 26.6, macOS 26.6.2.
