// SPDX-License-Identifier: GPL-3.0-or-later

// Where a name goes in an area: the middle of the largest circle that fits in
// it (D. Garcia-Castellanos and U. Lombardo, "Poles of inaccessibility", 2007),
// found by dividing squares that may still hold a better place than the best so
// far.

/** x and y of points one after the other; the last need not be the first again. */
export type Ring = readonly number[];

/** How far a place is inside the rings (negative outside), squared root and all. */
function depth(rings: readonly Ring[], x: number, y: number): number {
  let inside = false;
  let nearest = Infinity;
  for (const ring of rings) {
    let ax = ring[ring.length - 2]!;
    let ay = ring[ring.length - 1]!;
    for (let i = 0; i < ring.length; i += 2) {
      const bx = ring[i]!;
      const by = ring[i + 1]!;
      if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx)
        inside = !inside;
      const dx = ax - bx;
      const dy = ay - by;
      const length = dx * dx + dy * dy;
      const t =
        length === 0
          ? 0
          : Math.min(1, Math.max(0, ((x - bx) * dx + (y - by) * dy) / length));
      nearest = Math.min(nearest, (bx + t * dx - x) ** 2 + (by + t * dy - y) ** 2);
      ax = bx;
      ay = by;
    }
  }
  return (inside ? 1 : -1) * Math.sqrt(nearest);
}

/** The place farthest inside the rings, and how far that is; null where there is none. */
export function middleOf(
  rings: readonly Ring[],
): { readonly x: number; readonly y: number; readonly room: number } | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]!);
      x1 = Math.max(x1, ring[i]!);
      y0 = Math.min(y0, ring[i + 1]!);
      y1 = Math.max(y1, ring[i + 1]!);
    }
  const side = Math.min(x1 - x0, y1 - y0);
  if (!(side > 0)) return null;
  // A hundredth of the area's shorter side is nearer than a name can be seen to be off.
  const enough = side / 100;
  let best = { x: 0, y: 0, room: 0 };
  let squares: { x: number; y: number; half: number; most: number }[] = [];
  const look = (x: number, y: number, half: number): void => {
    const room = depth(rings, x, y);
    if (room > best.room) best = { x, y, room };
    squares.push({ x, y, half, most: room + half * Math.SQRT2 });
  };
  for (let x = x0 + side / 2; x < x1 + side / 2; x += side)
    for (let y = y0 + side / 2; y < y1 + side / 2; y += side) look(x, y, side / 2);
  while (squares.length > 0) {
    const divide = squares.filter((square) => square.most - best.room > enough);
    squares = [];
    for (const { x, y, half } of divide)
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const)
        look(x + (dx * half) / 2, y + (dy * half) / 2, half / 2);
  }
  return best.room > 0 ? best : null;
}
