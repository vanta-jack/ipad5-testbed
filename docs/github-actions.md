# Using the testbed from GitHub Actions

The action installs the iOS 16.4 simulator runtime on the runner, creates the device, loads your targets and fails
the step when a load is killed or errors. It needs a macOS runner on Apple Silicon (`macos-15`). The runtime download
is about 7 GB on every job unless the runner already has it.

```yaml
name: ipad5
on: [pull_request]
jobs:
  ipad5:
    runs-on: macos-15
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build          # whatever produces ./dist

      - uses: vanta-jack/ipad5-testbed@v0.1.1
        id: ipad5
        with:
          dir: dist
          ready: "#app > *"
          local-storage: |
            sidebar_open=false
          proxy: |
            /api=http://127.0.0.1:8080
          reps: "2"

      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: ipad5-testbed
          path: ${{ runner.temp }}/ipad5-testbed
```

| Input | Default | Meaning |
| --- | --- | --- |
| `dir` | | Static build directories, one per line. |
| `url` | | URLs to load as they are, one per line. Not instrumented; `local-storage`, `proxy`, `first`, `ready`, `path`, `clear-storage` and `fail-on-js-error` cannot be combined with it. |
| `path` | `/` | Start path for `dir` targets. |
| `local-storage` | | `key=value` lines set in localStorage before the first load. |
| `proxy` | | `/prefix=http://host:port` lines forwarded to a backend started earlier in the job. |
| `first` | | Path opened once before the first load, such as a login link. |
| `ready` | | CSS selector that must match for a load to count as drawn. |
| `reps` | `1` | Loads per target. |
| `watch` | `20` | Seconds each load must stay alive. |
| `cpu` | | CPU throttle factor. |
| `mem` | | Page-process memory ceiling in MB. |
| `clear-storage` | `false` | Empty localStorage and sessionStorage before every load. |
| `fail-on-js-error` | `false` | Fail a load on an uncaught JavaScript error. |
| `out` | `$RUNNER_TEMP/ipad5-testbed` | Where `results.json`, screenshots and logs go. |

Output `results` is the path of `results.json`.

To test the same build under several storage states, use the action once per state with a different `out`.
To prove the grader on your own runner, check this repository out and run `bin/selftest`; this
repository's `selftest` workflow does that on every push.
