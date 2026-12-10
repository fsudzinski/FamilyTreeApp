import type { Node } from "@xyflow/react";
import type { FamilyTreeEdge, SiblingJunctionRoute } from "../pages/TreeView";
import { PERSON_NODE_HEIGHT, PERSON_NODE_WIDTH } from "./treeLayout";

export type NodeBox = { id: string; x: number; y: number; width: number; height: number };

export function nodeBox(node: Node): NodeBox {
  return {
    id: node.id,
    x: node.position.x,
    y: node.position.y,
    width: node.measured?.width ?? node.width ?? PERSON_NODE_WIDTH,
    height: node.measured?.height ?? node.height ?? PERSON_NODE_HEIGHT,
  };
}

const centerX = (box: NodeBox) => box.x + box.width / 2;

/**
 * When both parents sit side by side on the same row with nothing between them, returns the
 * horizontal partner line joining their facing sides. Otherwise null, and the route falls
 * back to lines from the parents' bottoms.
 */
export function coupleLine(parentIds: string[], boxes: Map<string, NodeBox>) {
  if (parentIds.length !== 2) return null;
  const pair = parentIds.map((personId) => boxes.get(personId));
  if (!pair[0] || !pair[1]) return null;
  const [left, right] = pair[0].x <= pair[1].x ? [pair[0], pair[1]] : [pair[1], pair[0]];
  const leftCenterY = left.y + left.height / 2;
  const rightCenterY = right.y + right.height / 2;
  if (Math.abs(leftCenterY - rightCenterY) > Math.min(left.height, right.height) / 2) return null;

  const leftX = left.x + left.width;
  const rightX = right.x;
  if (rightX - leftX < 8) return null;

  const y = (leftCenterY + rightCenterY) / 2;
  const blocked = [...boxes.values()].some((box) =>
    box.id !== left.id && box.id !== right.id &&
    box.x < rightX && box.x + box.width > leftX &&
    box.y < y && box.y + box.height > y,
  );
  if (blocked) return null;

  return { leftId: left.id, leftX, rightX, midX: (leftX + rightX) / 2, y };
}

/** Identifies the horizontal bar an edge belongs to: one per sibling group, or one per lone edge. */
export function barKey(edgeId: string, route: SiblingJunctionRoute | undefined) {
  return route ? `group:${route.parentIds.join(":")}|${route.childIds.join(":")}` : `edge:${edgeId}`;
}

type Bar = {
  key: string;
  /** x of the vertical lines coming down from the parents to the bar. */
  drops: number[];
  /** x of the vertical lines going down from the bar to the children. */
  childXs: number[];
  minX: number;
  maxX: number;
  /** The empty band between the parents' bottoms and the children's tops. */
  gapTop: number;
  gapBottom: number;
};

function barFor(edge: FamilyTreeEdge, boxes: Map<string, NodeBox>): Bar | null {
  const route = edge.data?.junctionRoute;
  const parents = (route?.parentIds ?? [edge.source]).map((id) => boxes.get(id)).filter((box) => box !== undefined);
  const children = (route?.childIds ?? [edge.target]).map((id) => boxes.get(id)).filter((box) => box !== undefined);
  if (parents.length === 0 || children.length === 0) return null;

  const couple = route ? coupleLine(route.parentIds, boxes) : null;
  const drops = couple ? [couple.midX] : parents.map(centerX);
  const childXs = children.map(centerX);
  const xs = [...drops, ...childXs];
  return {
    key: barKey(edge.id, route),
    drops,
    childXs,
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    gapTop: Math.max(...parents.map((box) => box.y + box.height)),
    gapBottom: Math.min(...children.map((box) => box.y)),
  };
}

const BAR_PADDING = 6;

function barsConflict(a: Bar, b: Bar) {
  return a.minX < b.maxX + BAR_PADDING && b.minX < a.maxX + BAR_PADDING &&
    a.gapTop < b.gapBottom && b.gapTop < a.gapBottom;
}

/** Crossings when bars are stacked in this order, first = closest to the parents. */
function crossings(order: Bar[]) {
  let total = 0;
  for (let upper = 0; upper < order.length; upper += 1) {
    for (let lower = upper + 1; lower < order.length; lower += 1) {
      const above = order[upper];
      const below = order[lower];
      // The lower bar's drops pass through the upper bar's height...
      total += below.drops.filter((x) => x > above.minX && x < above.maxX).length;
      // ...and the upper bar's child lines pass through the lower bar's height.
      total += above.childXs.filter((x) => x > below.minX && x < below.maxX).length;
    }
  }
  return total;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
  );
}

function bestStacking(bars: Bar[]) {
  const initial = [...bars].sort((a, b) => a.minX - b.minX);
  if (initial.length > 6) return initial;
  let best = initial;
  let bestCrossings = crossings(initial);
  for (const order of permutations(initial)) {
    const count = crossings(order);
    if (count < bestCrossings) {
      best = order;
      bestCrossings = count;
    }
  }
  return best;
}

const laneCache = new WeakMap<Node[], { edges: FamilyTreeEdge[]; lanes: Map<string, number> }>();

/**
 * Height (y) of every straight-mode bar. A bar that doesn't overlap any other sits halfway
 * between the rows. Bars that would overlap get their own heights, spread evenly across the
 * gap, stacked in the order that crosses the fewest lines. Cached per nodes/edges snapshot,
 * since every edge asks for the same result.
 */
export function barLanes(nodes: Node[], edges: FamilyTreeEdge[]): Map<string, number> {
  const cached = laneCache.get(nodes);
  if (cached && cached.edges === edges) return cached.lanes;

  const boxes = new Map(nodes.map((node) => [node.id, nodeBox(node)]));
  const bars = new Map<string, Bar>();
  for (const edge of edges) {
    if (edge.data?.connectionStyle === "curved") continue;
    const key = barKey(edge.id, edge.data?.junctionRoute);
    if (bars.has(key)) continue;
    const bar = barFor(edge, boxes);
    if (bar) bars.set(key, bar);
  }

  const list = [...bars.values()];
  const lanes = new Map<string, number>();
  const visited = new Set<Bar>();
  for (const start of list) {
    if (visited.has(start)) continue;
    const component: Bar[] = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const bar = stack.pop()!;
      component.push(bar);
      for (const other of list) {
        if (!visited.has(other) && barsConflict(bar, other)) {
          visited.add(other);
          stack.push(other);
        }
      }
    }

    const stacked = bestStacking(component);
    stacked.forEach((bar, index) => {
      const step = (bar.gapBottom - bar.gapTop) / (stacked.length + 1);
      lanes.set(bar.key, bar.gapTop + step * (index + 1));
    });
  }

  laneCache.set(nodes, { edges, lanes });
  return lanes;
}
