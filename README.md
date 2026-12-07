[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/cashbags/makefun-rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/cashbags/makefun-rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — three-axis Kociemba two-phase, node-budgeted

Built for the [make.fun Rubik's Cube solver bounty](https://make.fun/c/rubiks-cube-solver-01-run-20261206) — try make.fun yourself: https://make.fun/r/qrg7fvky

One program (`main.ts`, Node 22, no dependencies, no network, no clock) answers
all 10 cubes of a set in a single run. It searches Herbert Kociemba's two-phase
algorithm harder than the house baseline (which stops at its first 22-move
solution) and on three axes instead of one: each cube is also solved with the
F/B and R/L face pairs as the phase axis, by a whole-cube rotation computed from
3D facelet geometry, and the shortest verified solution wins. The search is
budgeted purely by nodes spent (450M for the whole set, in rounds, cheapest wins
first), so two executions write byte-identical output and every cube is always
answered — a 22-move safety fallback is found before any deeper search starts.

Practice set: **707,100 points** (see BUILD-REPORT.md), against the house
baseline two-phase 1.0.0's **572,900**. Every solution is replay-verified
against its cube before it is written.

Layout: `main.ts` (driver: rotations, round budgets, verification),
`twophase.mjs` (the two-phase engine, after Kociemba / cubejs 1.3.2, MIT),
`cube.mjs` (the cubie model, after cubejs 1.3.2, MIT).
