// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact DP line solving to a fixpoint, probing (try each unknown
// cell both ways; a value that contradicts is ruled out, cells both trials
// agree on are forced), and depth-first search with single-cell branching.
// Deterministic: all budgets are counted in work (DFS nodes / line solves),
// never in wall-clock time; no clock, no randomness, no environment reads.
// Node built-ins only.
//
// Input:  /input/<id>/puzzle.txt  ("W H", H row clues, W column clues;
//         an empty clue is the line "0").
// Output: /output/<id>/solution.txt (one line per row, '#' filled, '.' empty).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---- work budgets (deterministic; calibrated on the practice set) ----
// Total DFS nodes across the whole set of 10 puzzles.
const GLOBAL_NODE_BUDGET = 20000;
// Total line solves across the whole set (the dominant cost): safety net,
// sized so even a worst-case run stays well inside the 60 s wall.
const GLOBAL_WORK_BUDGET = 200000;
// Per-puzzle node cap, by size class (cells).
function nodeCapFor(cells) {
  if (cells <= 900) return 2000;
  if (cells <= 2500) return 4000;
  return 8000;
}
// Per-puzzle line-solve cap, by size class. Small/medium puzzles get enough
// to finish (the 44x43 practice puzzle needs ~73k); the big 60-70 puzzles
// are so loose that probing finds almost nothing there, so they get only a
// small attempt budget and fail fast instead of eating the whole wall.
function workCapFor(cells) {
  if (cells <= 900) return 20000;
  if (cells <= 2500) return 120000;
  return 10000;
}
// Max probe trials (single-cell trials) per DFS node. Probing runs to a
// fixpoint: capping it per node only explodes the search tree, so this is
// effectively unbounded; total work is bounded by GLOBAL_WORK_BUDGET.
const PROBE_TRIALS_PER_NODE = Infinity;

// ---- reusable scratch (single-threaded; none of this is re-entrant) ----
const MAXL = 70;
const MAXK = 70;
const eb = new Int32Array(MAXL + 1); // emptyBefore
const fb = new Int32Array(MAXL + 1); // filledBefore
const fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const canEmpty = new Uint8Array(MAXL);
const fillMark = new Int32Array(MAXL + 1);
const rowBuf = new Int8Array(MAXL);
const rowOut = new Int8Array(MAXL);
const colBuf = new Int8Array(MAXL);
const colOut = new Int8Array(MAXL);

/**
 * One line solved exactly: every placement of `clue` consistent with the
 * known cells of `line` is weighed; cells all placements agree on are
 * written into `out`. Returns false on contradiction.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const EB = eb;
  const FB = fb;
  const F = fwd;
  const B = bwd;
  EB[0] = 0;
  FB[0] = 0;
  for (let i = 0; i < L; i++) {
    EB[i + 1] = EB[i] + (line[i] === EMPTY ? 1 : 0);
    FB[i + 1] = FB[i] + (line[i] === FILLED ? 1 : 0);
  }
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) F[i] = FB[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    F[base] = 0; // no blocks fit in zero cells
    for (let i = 1; i <= L; i++) {
      let ok = F[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && EB[i] - EB[s] === 0) {
        if (j === 1) ok = F[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && F[prev + s - 1] === 1;
      }
      F[base + i] = ok ? 1 : 0;
    }
  }
  if (F[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  const fbL = FB[L];
  for (let i = 0; i <= L; i++) B[k * W2 + i] = fbL - FB[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    B[base + L] = 0; // blocks remain, none fit past the end
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && B[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && EB[e] - EB[i] === 0) {
        if (j === k - 1) ok = B[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && B[next + e + 1] === 1;
      }
      B[base + i] = ok ? 1 : 0;
    }
  }
  for (let c = 0; c < L; c++) canEmpty[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (F[j * W1 + c] === 1 && B[j * W2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (EB[s + len] - EB[s] !== 0) continue;
      const left = j === 0 ? F[s] === 1 : s >= 1 && line[s - 1] !== FILLED && F[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? B[k * W2 + e] === 1 : e < L && line[e] !== FILLED && B[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/** A puzzle: {width, height, rows, cols} (clue arrays). */
class Puzzle {
  constructor(width, height, rows, cols) {
    this.W = width;
    this.H = height;
    this.rows = rows;
    this.cols = cols;
  }
}

/**
 * Line solving to a fixpoint on `grid` (changed in place), starting from
 * the dirty lines given. Returns 'solved' | 'stuck' | 'contradiction'.
 * `st.work` counts line solves. Dirty arrays are consumed (zeroed as used).
 */
function lineSolve(pz, grid, rowDirty, colDirty, st) {
  const { W, H, rows, cols } = pz;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      st.work++;
      if (st.work > st.workLimit) return 'stuck';
      if (!solveLine(rowBuf.subarray(0, W), rows[y], rowOut.subarray(0, W))) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      st.work++;
      if (st.work > st.workLimit) return 'stuck';
      if (!solveLine(colBuf.subarray(0, H), cols[x], colOut.subarray(0, H))) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verifyGrid(pz, grid) ? 'solved' : 'contradiction';
}

function lineClueOf(cells, out) {
  out.length = 0;
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function verifyGrid(pz, grid) {
  const { W, H, rows, cols } = pz;
  const tmp = [];
  const line = new Int8Array(Math.max(W, H));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) line[x] = grid[y * W + x];
    if (!sameArr(lineClueOf(line.subarray(0, W), tmp), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) line[y] = grid[y * W + x];
    if (!sameArr(lineClueOf(line.subarray(0, H), tmp), cols[x])) return false;
  }
  return true;
}

function sameArr(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Line solving with one cell set, on a copy: the copy and its status. */
function trial(pz, grid, cell, value, st) {
  const { W, H } = pz;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const status = lineSolve(pz, g, dr, dc, st);
  return { grid: g, status };
}

/**
 * Probing on `grid` (changed in place): line solving, then each unknown
 * cell tried filled and empty; a value that contradicts is ruled out, the
 * cells both trials agree on are set, until a full pass moves nothing.
 * Returns 'solved' | 'stuck' | 'contradiction'. Deterministic: cells are
 * probed in row-major order, at most PROBE_TRIALS_PER_NODE trials per call.
 */
function probe(pz, grid, st) {
  const { W, H } = pz;
  const dr = new Uint8Array(H).fill(1);
  const dc = new Uint8Array(W).fill(1);
  let r = lineSolve(pz, grid, dr, dc, st);
  if (r !== 'stuck' || st.work > st.workLimit) return r;
  let trials = 0;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (trials >= PROBE_TRIALS_PER_NODE || st.work > st.workLimit) return 'stuck';
      const a = trial(pz, grid, cell, FILLED, st);
      trials++;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(pz, grid, cell, EMPTY, st);
      trials++;
      if (st.work > st.workLimit) return 'stuck';
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        if (b.status === 'solved') return 'solved';
        moved = true;
        continue;
      }
      if (b.status === 'contradiction') {
        grid.set(a.grid);
        moved = true;
        continue;
      }
      if (b.status === 'solved') {
        grid.set(b.grid);
        return 'solved';
      }
      // Both stuck: set the cells both trials agree on.
      let changed = false;
      const cr = new Uint8Array(H);
      const cc = new Uint8Array(W);
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
          grid[i] = a.grid[i];
          cr[(i / W) | 0] = 1;
          cc[i % W] = 1;
          changed = true;
        }
      }
      if (changed) {
        r = lineSolve(pz, grid, cr, cc, st);
        if (r !== 'stuck') return r;
        moved = true;
      }
    }
  }
  return 'stuck';
}

/** The unknown cell to branch on: first unknown cell of the line with the fewest unknown cells. */
function branchCell(pz, grid) {
  const { W, H } = pz;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * DFS: probe to a fixpoint, then branch on one cell. Returns the solved
 * grid, or null when the node/work budget is exhausted or the tree is
 * exhausted without a solution.
 */
function search(pz, startGrid, nodeBudget, st) {
  const visit = (grid) => {
    if (st.nodes >= nodeBudget || st.work > st.workLimit) return null;
    st.nodes++;
    const status = probe(pz, grid, st);
    if (st.work > st.workLimit) return null;
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const cell = branchCell(pz, grid);
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const r = visit(g);
      if (r) return r;
      if (st.nodes >= nodeBudget || st.work > st.workLimit) return null;
    }
    return null;
  };
  return visit(startGrid);
}

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + H).map(clue);
  const cols = lines.slice(1 + H, 1 + H + W).map(clue);
  return new Puzzle(W, H, rows, cols);
}

function gridToText(pz, grid) {
  const { W, H } = pz;
  const out = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    out.push(s);
  }
  return out.join('\n') + '\n';
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const jobs = [];
  for (const id of ids) {
    let text;
    try {
      text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
    } catch {
      continue;
    }
    jobs.push({ id, pz: parsePuzzle(text) });
  }
  // Smallest first: bank the easy puzzles, spend the remaining budget on the big ones.
  jobs.sort((a, b) => a.pz.W * a.pz.H - b.pz.W * b.pz.H || (a.id < b.id ? -1 : 1));
  const st = { nodes: 0, work: 0, workLimit: GLOBAL_WORK_BUDGET };
  for (const { id, pz } of jobs) {
    const grid = new Int8Array(pz.W * pz.H); // all UNKNOWN
    const cap = Math.min(nodeCapFor(pz.W * pz.H), GLOBAL_NODE_BUDGET - st.nodes);
    let solved = null;
    if (cap > 0 && st.work <= st.workLimit) {
      st.workLimit = Math.min(st.work + workCapFor(pz.W * pz.H), GLOBAL_WORK_BUDGET);
      solved = search(pz, grid, st.nodes + cap, st);
    }
    const out = solved ?? grid;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridToText(pz, out));
  }
}

main();
