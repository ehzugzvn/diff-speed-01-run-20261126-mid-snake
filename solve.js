// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the patch makefun-diff 1.0.0 returns for
// { old, new }: the same lines, the same greedy edit script, the same patch
// text, byte for byte. It is faster because it removes the reference
// program's per-step allocation: lines are interned to integer ids once, so
// every snake comparison is an int compare, and Myers's search keeps its
// whole V history in one flat typed array instead of a path object per
// step, so the backtrack is a plain walk over ints.
//
// The script rule, as the reference states it: lines are cut after every
// "\n" (a "\r" is part of its line; a last line without "\n" is a line
// too). The common prefix of lines is kept, then the common suffix of
// what is left. Between them Myers's greedy search runs from the first
// lines: for d = 0, 1, 2, ... edits and each diagonal k = x - y, the
// furthest point a path of d edits reaches on k is one old line past the
// furthest (d-1)-point on k - 1 (a deletion) or one new line past the
// furthest (d-1)-point on k + 1 (an insertion), whichever lies further
// into the old text, the deletion when both reach the same point; a move
// past the end of either text is no candidate, no edge diagonal is
// pruned, and from that point the path follows equal lines as far as it
// can. The first path to reach both ends is the script.
//
// The search below is that search, written directly: one flat Int32Array
// holds every row of V (row d starts at offset d*d and holds 2d+1
// entries, diagonal k at offset d*d + k + d). A stored value is the
// furthest x plus one, so 0 means "no candidate" and the array needs no
// fill; the buffer grows by doubling as d grows. The backtrack recomputes
// each step's two candidates from the row above with the same tie-break,
// so it retraces the first path to both ends.
//
// A note on method: this entry first tried the bidirectional middle-snake
// search (forward and backward frontiers meeting at a middle snake). That
// shape finds a shortest script, but not this spec's greedy one: when
// lines repeat, several diagonals overlap at the meeting depth and no
// rule over the two frontiers picks the diagonal the forward greedy path
// is on, so the split lands on a different shortest path and the patch
// differs. Exhaustive testing on small inputs confirmed it, so this entry
// uses the full-history search instead, which follows the spec's
// recurrence step for step.

/** Kept, deleted, inserted — the run kinds. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Cut a text after every "\n" and intern its lines to integer ids.
 * parts is text.split("\n"); line i is parts[i] with a "\n" unless it is
 * the last line and the text does not end with one. Two lines share an id
 * exactly when they are the same code units, newline included: the Map is
 * keyed by the line without its "\n" and holds a base id per distinct
 * text, the id with "\n" being the base and the id without it the base
 * plus one, so a line's id is base + (has newline ? 0 : 1).
 */
function internLines(text, map, next) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = parts[last] === '' ? last : last + 1;
  const endsNL = n > 0 && parts[last] === '';
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    let base = map.get(part);
    if (base === undefined) {
      base = next.value;
      next.value += 2;
      map.set(part, base);
    }
    ids[i] = base + (i < n - 1 || endsNL ? 0 : 1);
  }
  return { parts, ids, n, endsNL };
}

/**
 * The edit script's runs for id arrays a (length n) and b (length m),
 * both non-empty, as merged [kind, count] runs in order. The caller has
 * already trimmed the common prefix and suffix; this is the greedy search
 * on what is left, with its full V history and a backtrack.
 */
function searchRuns(a, b, n, m) {
  // V rows: row d at offset d*d, diagonal k at d*d + k + d; a stored
  // value is the furthest x plus one, 0 meaning no candidate. The buffer
  // starts at 2^24 entries (room for D up to 4095, the distribution's
  // range) so the search below never copies while it grows; larger D
  // doubles it as needed.
  let cap = 16777216;
  let V = new Int32Array(cap);
  const grow = (need) => {
    if (need <= cap) return;
    let nc = cap;
    while (nc < need) nc *= 2;
    const nv = new Int32Array(nc);
    nv.set(V);
    V = nv;
    cap = nc;
  };

  // d = 0: the snake from the start.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) { x++; y++; }
  V[0] = x + 1;
  let D = -1;
  if (x === n && y === m) D = 0;

  for (let d = 1; D < 0; d++) {
    const row = d * d;
    const prev = (d - 1) * (d - 1);
    grow(row + 2 * d + 1);
    const pB = prev + d - 1; // V[d-1][j] is at pB + j
    const rB = row + d; // V[d][k] is at rB + k
    // k = -d: insertion only, from diagonal -(d-1) on the row above.
    {
      const s = V[pB - d + 1];
      let xv = -1;
      if (s !== 0) {
        const c = s - 1;
        if (c + d <= m) xv = c;
      }
      let xx = xv;
      let yy = xv + d;
      if (xv >= 0) {
        while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
        V[rB - d] = xx + 1;
        if (xx === n && yy === m) D = d;
      } else {
        V[rB - d] = 0;
      }
    }
    // Interior diagonals: both candidates, deletion on ties.
    for (let k = -d + 2; k <= d - 2; k += 2) {
      const sDel = V[pB + k - 1];
      const sIns = V[pB + k + 1];
      let xd = -1;
      let xi = -1;
      if (sDel !== 0) {
        const c = sDel;
        if (c <= n) xd = c;
      }
      if (sIns !== 0) {
        const c = sIns - 1;
        if (c - k <= m) xi = c;
      }
      const xv = xd >= xi ? xd : xi;
      if (xv < 0) {
        V[rB + k] = 0;
        continue;
      }
      let xx = xv;
      let yy = xv - k;
      while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
      V[rB + k] = xx + 1;
      if (xx === n && yy === m) { D = d; break; }
    }
    if (D >= 0) break;
    // k = d: deletion only, from diagonal d-1 on the row above.
    {
      const s = V[pB + d - 1];
      let xv = -1;
      if (s !== 0) {
        const c = s;
        if (c <= n) xv = c;
      }
      let xx = xv;
      let yy = xv - d;
      if (xv >= 0) {
        while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
        V[rB + d] = xx + 1;
        if (xx === n && yy === m) D = d;
      } else {
        V[rB + d] = 0;
      }
    }
  }

  // Backtrack from (n, m): at each depth the step is the one the search
  // took, deletion on ties, and the keeps are the snake before it.
  const rev = [];
  let cx = n;
  let cy = m;
  let d = D;
  while (d > 0) {
    const k = cx - cy;
    const pB = (d - 1) * (d - 1) + d - 1;
    let xd = -1;
    let xi = -1;
    let vDel = 0;
    let vIns = 0;
    if (k !== -d) {
      const s = V[pB + k - 1];
      if (s !== 0 && s <= n) { xd = s; vDel = s; }
    }
    if (k !== d) {
      const s = V[pB + k + 1];
      if (s !== 0) {
        const c = s - 1;
        if (c - k <= m) { xi = c; vIns = s; }
      }
    }
    let xe;
    let kind;
    let px;
    let py;
    if (xd >= 0 && (xi < 0 || xd >= xi)) {
      xe = xd;
      kind = DELETE;
      px = vDel - 1;
      py = vDel - 1 - (k - 1);
    } else if (xi >= 0) {
      xe = xi;
      kind = INSERT;
      px = vIns - 1;
      py = vIns - 1 - (k + 1);
    } else {
      throw new Error('makefun-diff: the search ended without reaching both ends');
    }
    const keeps = cx - xe;
    if (keeps > 0) rev.push([KEEP, keeps]);
    rev.push([kind, 1]);
    cx = px;
    cy = py;
    d--;
  }
  if (cx > 0) rev.push([KEEP, cx]);
  rev.reverse();
  const runs = [];
  for (const [kind, count] of rev) {
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun[0] === kind) lastRun[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** Push one patch line: its op, the line's text, a newline, and "%" on a line of its own when the line had none. */
function pushWritten(out, op, part, hasNL) {
  if (hasNL) {
    out.push(op, part, '\n');
  } else {
    out.push(op, part, '\n%\n');
  }
}

/**
 * The patch text for the two texts' lines (as split parts) and the run
 * list, following the reference: header, then each hunk with up to 3 kept
 * lines before and after each change run, runs at most 6 kept lines apart
 * sharing a hunk, deletions before insertions in each run.
 */
function formatPatch(oldParts, newParts, oldN, newN, oldNL, newNL, runs) {
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${oldN} new=${newN} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, oldN - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushWritten(out, '=', oldParts[at], at < oldN - 1 || oldNL);
      for (let i = 0; i < c.dels; i++) pushWritten(out, '-', oldParts[c.o + i], c.o + i < oldN - 1 || oldNL);
      for (let i = 0; i < c.ins; i++) pushWritten(out, '+', newParts[c.p + i], c.p + i < newN - 1 || newNL);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushWritten(out, '=', oldParts[at], at < oldN - 1 || oldNL);
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const next = { value: 0 };
  const oldT = internLines(input.old, map, next);
  const newT = internLines(input.new, map, next);
  const a = oldT.ids;
  const b = newT.ids;
  const N = oldT.n;
  const M = newT.n;
  let prefix = 0;
  while (prefix < N && prefix < M && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < N - prefix && suffix < M - prefix && a[N - 1 - suffix] === b[M - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  const n = N - prefix - suffix;
  const m = M - prefix - suffix;
  if (n === 0) {
    if (m > 0) runs.push([INSERT, m]);
  } else if (m === 0) {
    runs.push([DELETE, n]);
  } else {
    runs.push(...searchRuns(a.subarray(prefix, N - suffix), b.subarray(prefix, M - suffix), n, m));
  }
  if (suffix > 0) runs.push([KEEP, suffix]);
  return formatPatch(oldT.parts, newT.parts, N, M, oldT.endsNL, newT.endsNL, runs);
}
