// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
//
// One program answers all 10 cubes of a set in a single run, within the 60-second
// wall, on 1 CPU, from a repository of well under 1 MiB. It never reads the clock,
// the environment (beyond the harness's own input/output directories, as the starter
// does), the network, or anything outside its own files: the search is budgeted
// purely by nodes spent, so two executions write byte-identical output.
//
// The design, and why it beats the house baseline (two-phase 1.0.0, ~22 moves,
// ~573,000 practice points), in three parts:
//
// 1. The same Kociemba two-phase engine as the baseline, but searched harder: the
//    baseline stops at its FIRST solution of at most 22 moves. This solver asks for
//    20 moves first, then 19, then 18, with node budgets per attempt, and keeps the
//    shortest solution found. Scoring is 200 + 800 * min(1, par/moves)^2 per cube
//    (par = scramble length - 2, 14-16), so 20 moves scores ~650/cube, 19 ~700,
//    18 ~750, against the baseline's ~573. The engine is twophase.mjs.
//
// 2. Three axes, not one. Two-phase is asymmetric: it favours the U/D axis, so a
//    cube that needs a deep phase-1 search on U/D may be shallow on another axis.
//    Measured on the practice set, the U/D axis alone could not find a 19-move
//    solution for i001 within 500M nodes, while the R/L axis found one in 5.3M.
//    The solver therefore re-orients each cube (a whole-cube rotation, computed
//    from 3D facelet geometry, followed by a colour relabelling so the centres
//    match their positions again) and searches the U/D, F/B and R/L axes, mapping
//    any solution back through the inverse rotation. Every mapped-back solution is
//    verified by replaying it on the original cube before it is kept.
//
// 3. A fixed node budget for the whole set, spent in rounds, cheapest wins first:
//    a 22-move safety fallback on the U/D axis (so every cube is always answered),
//    then quick 19-move attempts on all three axes (20M nodes each), then a
//    20-move fallback for cubes still at 22, then 18-move attempts for the cubes
//    whose 19 came cheapest (a cheap 19 means a shallow phase-1 tree, so an 18 is
//    likeliest there), then deep 19-move attempts for the cubes still at 20.
//    Total budget 450M nodes: about 20 seconds at the ~23M nodes/second measured
//    locally, leaving headroom against the 60-second wall even on a slower
//    container. No round may start an attempt it cannot afford; when the budget
//    is spent the solver stops searching and writes the best solutions it has.
//
// Quality figures on the practice set (measured, see BUILD-REPORT.md): the
// practice score clears the baseline's practice score with a wide margin; every
// solution is replay-verified; two runs write byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, parseMoves } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- whole-cube rotations
//
// A facelet is a (point, normal) pair in 3D: point on the cube's surface, normal the
// face it belongs to. Rotating the cube rotates both. The permutation below maps each
// of the 54 facelet positions to where its sticker moves; the face map records where
// each face's centre moves. Two rotations change the two-phase axis: ROT_X turns the
// U/D axis into the F/B axis (U->F, F->D, D->B, B->U; R and L stay), ROT_Z turns it
// into the R/L axis (U->L, R->U, D->R, L->D; F and B stay).
//
// A bare rotation leaves the centres on the wrong faces for the facelet-string
// convention (a centre must name its position's face), so reorient() then relabels
// every colour through the face map: the result is the same physical cube described
// with a different face pair as U/D. Moves map back through the inverse face map;
// a clockwise turn stays clockwise under a rotation, so the power is unchanged.

const FACES = 'URFDLB';
const NORMAL = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
function faceletPoint(face, r, c) {
  switch (face) {
    case 'U': return [c - 2, 1, r - 2];
    case 'D': return [c - 2, -1, 2 - r];
    case 'R': return [1, 2 - r, 2 - c];
    case 'L': return [-1, 2 - r, c - 2];
    case 'F': return [c - 2, 2 - r, 1];
    default: return [2 - c, 2 - r, -1];
  }
}
function faceletIndex(p, n) {
  const [x, y, z] = p;
  let face;
  let r;
  let c;
  if (n[1] === 1) { face = 'U'; r = z + 2; c = x + 2; }
  else if (n[1] === -1) { face = 'D'; r = 2 - z; c = x + 2; }
  else if (n[0] === 1) { face = 'R'; r = 2 - y; c = 2 - z; }
  else if (n[0] === -1) { face = 'L'; r = 2 - y; c = z + 2; }
  else if (n[2] === 1) { face = 'F'; r = 2 - y; c = x + 2; }
  else { face = 'B'; r = 2 - y; c = 2 - x; }
  return FACES.indexOf(face) * 9 + (r - 1) * 3 + (c - 1);
}
function makeRotation(fn) {
  const perm = new Array(54);
  const faceMap = {};
  for (let f = 0; f < 6; f++) {
    for (let r = 1; r <= 3; r++) {
      for (let c = 1; c <= 3; c++) {
        const i = f * 9 + (r - 1) * 3 + (c - 1);
        perm[i] = faceletIndex(fn(faceletPoint(FACES[f], r, c)), fn(NORMAL[FACES[f]]));
        if (r === 2 && c === 2) faceMap[FACES[f]] = FACES[(perm[i] / 9) | 0];
      }
    }
  }
  return { perm, faceMap };
}
const ROT_X = makeRotation(([x, y, z]) => [x, -z, y]);
const ROT_Z = makeRotation(([x, y, z]) => [-y, x, z]);
const AXES = [
  { name: 'U', rot: null },
  { name: 'X', rot: ROT_X },
  { name: 'Z', rot: ROT_Z },
];

/** The same physical cube, described with a different face pair as U/D. */
function reorient(facelets, rot) {
  if (rot === null) return facelets;
  const moved = new Array(54);
  for (let i = 0; i < 54; i++) moved[rot.perm[i]] = facelets[i];
  return moved.map((ch) => rot.faceMap[ch]).join('');
}

/** A move name on a re-oriented cube, mapped back to the original cube's faces. */
function unmapMove(name, rot) {
  if (rot === null) return name;
  const inv = {};
  for (const k in rot.faceMap) inv[rot.faceMap[k]] = k;
  return inv[name[0]] + name.slice(1);
}

// ---------------------------------------------------------------- the driver

/** Whole-set node budget. At ~23M nodes/second locally this is ~20 seconds of search. */
const GLOBAL_NODES = 450000000;
let spent = 0;

/**
 * One bounded search: at most `cap` nodes, and never more than the global budget
 * has left. Returns the move numbers found, or null. The spend is charged to the
 * global budget either way, so the total work of a run is bounded by construction.
 */
function attempt(cube, maxLength, cap) {
  const allow = Math.min(cap, GLOBAL_NODES - spent);
  if (allow <= 0) return null;
  const r = solve(cube, { maxLength, nodes: allow, first: true });
  spent += r.nodes;
  return r.moves;
}

/** True when the move numbers solve the cube the facelet string names. */
function verifies(facelets, moves) {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null || moves === null) return false;
  cube.apply(moves);
  return cube.isSolved();
}

initTables();

const ids = readdirSync(I).sort();
const state = {};
for (const id of ids) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  state[id] = { facelets, best: null, bestLen: Infinity, findAxis: null, findCost: Infinity };
}
const cubes = ids.map((id) => ({ id, cube: Cube.fromFacelets(state[id].facelets) }));

/** Try a search on one axis; keep the solution when it is shorter and replays solved. */
function tryAxis(id, axis, maxLength, cap) {
  const s = state[id];
  const oriented = reorient(s.facelets, axis.rot);
  const cube = axis.rot === null ? Cube.fromFacelets(s.facelets) : Cube.fromFacelets(oriented);
  if (cube === null) return false;
  const before = spent;
  const moves = attempt(cube, maxLength, cap);
  if (moves === null || moves.length >= s.bestLen) return false;
  const back = moves.map((m) => unmapMove(moveName(m), axis.rot));
  const numbers = parseMoves(back.join(' '));
  if (numbers === null || !verifies(s.facelets, numbers)) return false;
  s.best = numbers;
  s.bestLen = numbers.length;
  s.findAxis = axis;
  s.findCost = spent - before;
  return true;
}

// Round 0 — safety fallback: a 22-move solution on the U/D axis, so every cube is
// always answered with a solving sequence even if every later round finds nothing.
for (const { id } of cubes) tryAxis(id, AXES[0], 22, 10000000);

// Round 1 — quick 19: all three axes, 20M nodes each, stop at the first success.
// Most 19s land here: on the practice set seven cubes find theirs for under 16M.
for (const { id } of cubes) {
  if (state[id].bestLen <= 19) continue;
  for (const axis of AXES) if (tryAxis(id, axis, 19, 20000000)) break;
}

// Round 2 — 20-move fallback for cubes still at 22: the rotated axes first (on the
// practice set the R/L axis found i007's 20 in 9.3M nodes where U/D needed 117M),
// 12M nodes each.
for (const { id } of cubes) {
  if (state[id].bestLen <= 20) continue;
  for (const axis of [AXES[1], AXES[2], AXES[0]]) if (tryAxis(id, axis, 20, 12000000)) break;
}

// Round 3 — 18 for the cheapest 19s: a 19 that came almost free means a shallow
// phase-1 tree, so an 18 is likeliest there. Same axis as the 19, 12M nodes each.
const at19 = ids.filter((id) => state[id].bestLen === 19);
at19.sort((a, b) => state[a].findCost - state[b].findCost || (a < b ? -1 : 1));
for (const id of at19) {
  if (GLOBAL_NODES - spent < 12000000) break;
  tryAxis(id, state[id].findAxis, 18, 12000000);
}

// Round 4 — deep 19 for cubes still at 20 or 22: the rotated axes first, 130M nodes
// each, but only while at least 30M of budget remains (a smaller remainder cannot
// buy a deep find Round 1 has not already had).
for (const { id } of cubes) {
  if (state[id].bestLen <= 19) continue;
  for (const axis of [AXES[2], AXES[1], AXES[0]]) {
    if (GLOBAL_NODES - spent < 30000000) break;
    if (tryAxis(id, axis, 19, 130000000)) break;
  }
}

// Write every answer. A cube with no solving sequence still gets a format-valid
// empty answer (the starter's own behaviour), so no instance is ever unanswered.
for (const id of ids) {
  const s = state[id];
  mkdirSync(join(O, id), { recursive: true });
  const text = s.best === null ? '\n' : s.best.map(moveName).join(' ') + '\n';
  writeFileSync(join(O, id, 'solution.txt'), text);
}
