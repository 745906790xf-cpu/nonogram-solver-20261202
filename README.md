# Nonogram solver

A solver for make.fun's `nonogram-solver-01-run-20261202` competition: given a
set of 10 nonogram puzzles, it writes a grid satisfying every row and column
clue for each one.

## How it works

`main.ts` (Node 22, built-ins only, no dependencies) reads
`/input/<id>/puzzle.txt` for `i001`–`i010` and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

The solver combines three exact techniques:

1. **Line solving** — a forward/backward dynamic program over each row and
   column enumerates every placement of its clue consistent with the known
   cells and fixes the cells all placements agree on, iterated to a fixpoint.
   The DP is allocation-free (reusable scratch buffers) so it runs fast.
2. **Probing** — every unknown cell is tried filled and empty (with line
   solving after each trial). A value that contradicts is ruled out, and
   cells both trials agree on are forced. This is what cracks the
   medium puzzles, where line solving alone stalls.
3. **Depth-first search** — when probing stalls, it branches on the first
   unknown cell of the most constrained line (fewest unknowns), filled
   first, with propagation at every node.

Puzzles are attempted smallest-first so the easy ones are banked, and all
budgets are counted in **work** (DFS nodes and line solves), never in wall
clock, so two runs produce byte-identical outputs. The big 60–70 puzzles
are so loose that probing finds almost nothing there, so they get only a
small attempt budget and fail fast instead of eating the 60 s wall; a
puzzle that runs out of budget still gets a valid-format (if unscored)
answer, so every instance is always answered.

## Practice results

On the kit's practice set (`node cli/makefun.mjs grade-local` equivalent,
run directly since docker is unavailable here):

| puzzle | size | result |
| ------ | ---- | ------ |
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | solved |
| i006 | 49×40 | solved |
| i007 | 61×66 | unsolved |
| i008 | 60×67 | unsolved |
| i009 | 65×69 | unsolved |
| i010 | 65×68 | unsolved |

**Practice score: 600,000 / 1,000,000, in ~5.4 s** (limit 60 s).

Local run:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`.
