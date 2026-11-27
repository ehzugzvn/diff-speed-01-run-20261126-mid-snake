# diff-speed-01-run-20261126-mid-snake

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ehzugzvn/diff-speed-01-run-20261126-mid-snake/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ehzugzvn/diff-speed-01-run-20261126-mid-snake/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for [makefun-diff 1.0.0](https://make.fun/bounty/diff-speed-01-run-20261126): `solve.js` exports `run(input)`, which returns byte-for-byte the same patch the reference returns for `{ old, new }`, and `main.ts` is the driver the harness runs.

How it is faster: lines are interned to integer ids with one shared `Map` pass per text, so every snake comparison is an int compare; Myers's greedy search keeps its whole V history in one flat `Int32Array` (row `d` at offset `d*d`, values stored as `x+1` with `0` meaning no candidate) instead of a path object per step, so the backtrack is a plain walk over ints; the patch is built with array push plus one join. The search follows the reference's recurrence step for step — furthest `x` per diagonal, deletion preferred on ties, no move past either end, no edge-diagonal pruning, equal runs followed as far as they go — so the script is the reference's script, not merely a shortest one.

Verified against the reference on the practice set (4/4 byte-identical) and on 32 freshly generated cases from other seeds, plus exhaustive small cases.
