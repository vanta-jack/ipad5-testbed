# Example: T3 Code, a case the simulator does NOT reproduce

This is the fixture the testbed was graded against, kept so the gap stays visible and can be re-checked when the
runtime or Xcode changes.

On the physical iPad 5th Gen (iPadOS 16.7.16, Safari 16.6.2), verified repeatedly:

| `pingdotgg/t3code` commit | `chat_thread_sidebar_open` | Physical iPad | This testbed |
| --- | --- | --- | --- |
| `4c770c40c9` | `false` | loads | pass |
| `4c770c40c9` | `true` | loads | pass |
| `8394121945` | `false` | page process killed 3 to 6 s into startup, before the app draws | **pass (missed)** |
| `8394121945` | `true` | loads | pass |

`8394121945` adds `oklch(from var(--popover) l c h / 1)` to the `dropdown-glass` utility in `apps/web/src/index.css`.
The simulator supports that syntax and takes the same CSS branch, and still survives, stock and with the CPU
throttled about 5x. Measurements are in [docs/COVERAGE.md](../../docs/COVERAGE.md).

## Run it

    REPO=~/repos/t3code examples/t3code/run.sh            # 2 loads per case
    REPO=~/repos/t3code examples/t3code/run.sh --cpu 6    # extra arguments go to bin/ipad5-test

Needs a `t3code` checkout with both commits, Node 24 and `vp`. The script builds `apps/web` at both commits in a
separate worktree, starts a T3 server on port 13800 with its own data directory under `runs/t3code`, pairs the
simulator with it, and loads each build with the sidebar collapsed and open. All four cases passing is the expected
result here; it means the simulator still misses the crash, not that the crash is fixed.
