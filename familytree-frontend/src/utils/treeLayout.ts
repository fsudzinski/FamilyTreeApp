import type { Edge } from "@xyflow/react";
import type { Person } from "../api/persons";
import type {
  FamilyTreeEdge,
  PersonNodeData,
  PersonTreeNode,
  RelationshipPair,
  SiblingJunctionRoute,
} from "../pages/TreeView";

export type SavedPosition = { x: number; y: number };
export type ConnectionStyle = "curved" | "straight";
export const CONNECTION_STYLE_STORAGE_KEY = "family-tree-connection-style";

export const PERSON_NODE_WIDTH = 166;
export const PERSON_NODE_HEIGHT = 98;
const PARTNER_GAP = 30;
const SIBLING_GAP = 30;
const ROW_GAP = 70;
const COMPONENT_GAP = 80;

export function arrangePeople(
  people: Person[],
  edges: Edge[],
  positions: Record<string, SavedPosition>,
  onRename: PersonNodeData["onRename"],
  onDelete: PersonNodeData["onDelete"],
  onAddRelated: PersonNodeData["onAddRelated"],
): PersonTreeNode[] {
  const orderedPeople = [...people].sort((left, right) =>
    `${left.lastName} ${left.firstName}`.localeCompare(`${right.lastName} ${right.firstName}`) ||
    left.id.localeCompare(right.id),
  );
  const ids = new Set(orderedPeople.map((person) => person.id));
  const order = new Map(orderedPeople.map((person, index) => [person.id, index]));
  const byOrder = (left: string, right: string) =>
    (order.get(left) ?? 0) - (order.get(right) ?? 0);

  const parentsOf = new Map<string, string[]>();
  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target) || edge.source === edge.target) continue;
    const parents = parentsOf.get(edge.target) ?? [];
    if (!parents.includes(edge.source)) parents.push(edge.source);
    parentsOf.set(edge.target, parents);
  }

  const partners = new Map(orderedPeople.map((person) => [person.id, new Set<string>()]));
  for (const parents of parentsOf.values()) {
    if (parents.length !== 2) continue;
    partners.get(parents[0])?.add(parents[1]);
    partners.get(parents[1])?.add(parents[0]);
  }

  const unitOf = new Map<string, string>();
  const members = new Map<string, string[]>();
  for (const person of orderedPeople) {
    if (unitOf.has(person.id)) continue;

    const group: string[] = [];
    const stack = [person.id];
    unitOf.set(person.id, person.id);
    while (stack.length > 0) {
      const current = stack.pop()!;
      group.push(current);
      const currentPartners = [...(partners.get(current) ?? [])].sort(byOrder).reverse();
      for (const partner of currentPartners) {
        if (unitOf.has(partner)) continue;
        unitOf.set(partner, person.id);
        stack.push(partner);
      }
    }

    const remaining = new Set(group);
    const start = [...group].sort((left, right) =>
      (partners.get(left)?.size ?? 0) - (partners.get(right)?.size ?? 0) || byOrder(left, right),
    )[0];
    const orderedMembers: string[] = [];
    let current: string | undefined = start;
    while (current) {
      orderedMembers.push(current);
      remaining.delete(current);
      current = [...(partners.get(current) ?? [])].filter((id) => remaining.has(id)).sort(byOrder)[0];
    }
    orderedMembers.push(...[...remaining].sort(byOrder));
    members.set(person.id, orderedMembers);
  }

  const unitMin = (unitId: string) => Math.min(...(members.get(unitId) ?? []).map((id) => order.get(id) ?? 0));
  const unitIds = [...members.keys()].sort((left, right) => unitMin(left) - unitMin(right));
  const parentUnits = new Map<string, string[]>();
  const childUnits = new Map(unitIds.map((unitId) => [unitId, [] as string[]]));

  for (const unitId of unitIds) {
    const parentSet = new Set<string>();
    for (const member of members.get(unitId) ?? []) {
      for (const parent of parentsOf.get(member) ?? []) {
        const parentUnit = unitOf.get(parent);
        if (parentUnit && parentUnit !== unitId) parentSet.add(parentUnit);
      }
    }
    const sortedParents = [...parentSet].sort((left, right) => unitMin(left) - unitMin(right));
    parentUnits.set(unitId, sortedParents);
    for (const parentUnit of sortedParents) {
      childUnits.get(parentUnit)?.push(unitId);
    }
  }

  const generations = new Map<string, number>();
  const visiting = new Set<string>();
  function generationOf(unitId: string): number {
    const known = generations.get(unitId);
    if (known !== undefined) return known;
    if (visiting.has(unitId)) return 0;

    visiting.add(unitId);
    let generation = 0;
    for (const parentUnit of parentUnits.get(unitId) ?? []) {
      generation = Math.max(generation, generationOf(parentUnit) + 1);
    }
    visiting.delete(unitId);
    generations.set(unitId, generation);
    return generation;
  }
  unitIds.forEach(generationOf);

  const compactedGenerations = new Map(generations);
  const deepestFirst = [...unitIds].sort((left, right) =>
    (generations.get(right) ?? 0) - (generations.get(left) ?? 0),
  );
  for (const unitId of deepestFirst) {
    const children = childUnits.get(unitId) ?? [];
    if (children.length === 0) continue;
    const lowestChildGeneration = Math.min(...children.map((child) => compactedGenerations.get(child) ?? 0));
    compactedGenerations.set(unitId, Math.max(
      generations.get(unitId) ?? 0,
      lowestChildGeneration - 1,
    ));
  }

  const layoutChildren = new Map(unitIds.map((unitId) => [unitId, [] as string[]]));
  for (const unitId of unitIds) {
    const parents = parentUnits.get(unitId) ?? [];
    if (parents.length === 0) continue;
    const primaryParent = [...parents].sort((left, right) =>
      (compactedGenerations.get(right) ?? 0) - (compactedGenerations.get(left) ?? 0) ||
      unitMin(left) - unitMin(right),
    )[0];
    layoutChildren.get(primaryParent)?.push(unitId);
  }

  const unitWidth = (unitId: string) => {
    const count = members.get(unitId)?.length ?? 1;
    return count * PERSON_NODE_WIDTH + (count - 1) * PARTNER_GAP;
  };
  const subtreeWidths = new Map<string, number>();
  const measuring = new Set<string>();
  function measure(unitId: string): number {
    const cached = subtreeWidths.get(unitId);
    if (cached !== undefined) return cached;
    if (measuring.has(unitId)) return unitWidth(unitId);

    measuring.add(unitId);
    const children = layoutChildren.get(unitId) ?? [];
    const childrenWidth = children.reduce((total, child) => total + measure(child), 0) +
      Math.max(0, children.length - 1) * SIBLING_GAP;
    measuring.delete(unitId);
    const width = Math.max(unitWidth(unitId), childrenWidth);
    subtreeWidths.set(unitId, width);
    return width;
  }

  const computed = new Map<string, SavedPosition>();
  const placed = new Set<string>();

  // A partner chain can be drawn in either direction. Pick the one that keeps each partner
  // on the side of their own parents: already-placed parents pull towards their x, parents
  // not placed yet will be laid out further right.
  function orientMembers(unitId: string, unitLeft: number) {
    const unitMembers = members.get(unitId) ?? [];
    if (unitMembers.length < 2) return;
    const unplacedPull = unitLeft + unitWidth(unitId) + PERSON_NODE_WIDTH;
    const pull = (memberId: string) => {
      const parents = (parentsOf.get(memberId) ?? []).filter((parentId) => unitOf.get(parentId) !== unitId);
      if (parents.length === 0) return undefined;
      const placedParents = parents.map((parentId) => computed.get(parentId)).filter((position) => position !== undefined);
      if (placedParents.length === 0) return unplacedPull;
      return placedParents.reduce((total, position) => total + position.x, 0) / placedParents.length;
    };
    const cost = (order: string[]) => order.reduce((total, memberId, index) => {
      const target = pull(memberId);
      return target === undefined
        ? total
        : total + Math.abs(unitLeft + index * (PERSON_NODE_WIDTH + PARTNER_GAP) - target);
    }, 0);
    const reversed = [...unitMembers].reverse();
    if (cost(reversed) < cost(unitMembers)) members.set(unitId, reversed);
  }

  // Barycenter rule: order children by the average slot of their parents inside this unit,
  // so each child sits under the couple it belongs to and lines don't cross.
  function parentSlot(unitId: string, childUnitId: string) {
    const unitMembers = members.get(unitId) ?? [];
    const slots = (members.get(childUnitId) ?? [])
      .flatMap((memberId) => parentsOf.get(memberId) ?? [])
      .map((parentId) => unitMembers.indexOf(parentId))
      .filter((slot) => slot >= 0);
    return slots.length === 0 ? unitMembers.length / 2 : slots.reduce((total, slot) => total + slot, 0) / slots.length;
  }

  function place(unitId: string, left: number) {
    if (placed.has(unitId)) return;
    placed.add(unitId);

    const width = measure(unitId);
    const generation = compactedGenerations.get(unitId) ?? 0;
    const y = generation * (PERSON_NODE_HEIGHT + ROW_GAP);
    const unitLeft = left + (width - unitWidth(unitId)) / 2;
    orientMembers(unitId, unitLeft);
    let x = unitLeft;
    for (const member of members.get(unitId) ?? []) {
      computed.set(member, { x, y });
      x += PERSON_NODE_WIDTH + PARTNER_GAP;
    }

    const children = (layoutChildren.get(unitId) ?? [])
      .filter((child) => !placed.has(child))
      .map((child) => ({ child, slot: parentSlot(unitId, child) }))
      .sort((a, b) => a.slot - b.slot)
      .map(({ child }) => child);
    const childrenWidth = children.reduce((total, child) => total + measure(child), 0) +
      Math.max(0, children.length - 1) * SIBLING_GAP;
    let childX = left + (width - childrenWidth) / 2;
    for (const child of children) {
      place(child, childX);
      childX += measure(child) + SIBLING_GAP;
    }
  }

  let cursor = 0;
  const roots = unitIds.filter((unitId) => (parentUnits.get(unitId)?.length ?? 0) === 0);
  for (const root of roots) {
    place(root, cursor);
    cursor += measure(root) + COMPONENT_GAP;
  }
  for (const unitId of unitIds) {
    if (placed.has(unitId)) continue;
    place(unitId, cursor);
    cursor += measure(unitId) + COMPONENT_GAP;
  }

  if (computed.size > 0) {
    const minX = Math.min(...[...computed.values()].map((position) => position.x));
    const maxX = Math.max(...[...computed.values()].map((position) => position.x + PERSON_NODE_WIDTH));
    const centerX = (minX + maxX) / 2;
    for (const [personId, position] of computed) {
      computed.set(personId, { ...position, x: position.x - centerX });
    }
  }

  const finalPositions = resolveUnsavedPositions(people, parentsOf, partners, positions, computed);

  return people.map((person) => ({
    id: person.id,
    type: "person",
    position: finalPositions.get(person.id) ?? { x: 0, y: 0 },
    data: {
      person,
      canAddParent: (parentsOf.get(person.id)?.length ?? 0) < 2,
      onRename,
      onDelete,
      onAddRelated,
    },
  }));
}

/**
 * Saved positions win. A person without one (e.g. just added) would otherwise get its
 * position from a fresh auto-layout, whose frame no longer matches the saved positions of
 * everyone else — a new parent lands exactly where its child used to be. Instead, place it
 * relative to an already-positioned relative: keep the offset the auto-layout gives between
 * them, then nudge sideways until it no longer overlaps anyone.
 */
function resolveUnsavedPositions(
  people: Person[],
  parentsOf: Map<string, string[]>,
  partners: Map<string, Set<string>>,
  saved: Record<string, SavedPosition>,
  computed: Map<string, SavedPosition>,
): Map<string, SavedPosition> {
  const resolved = new Map<string, SavedPosition>();
  for (const person of people) {
    const position = saved[person.id];
    if (position) resolved.set(person.id, position);
  }
  if (resolved.size === 0) return new Map(computed);

  // Partners first, so a second parent sits beside the first rather than being placed from the child.
  const relatives = new Map<string, string[]>(
    people.map((person) => [person.id, [...(partners.get(person.id) ?? [])]]),
  );
  for (const [childId, parents] of parentsOf) {
    for (const parentId of parents) {
      relatives.get(childId)?.push(parentId);
      relatives.get(parentId)?.push(childId);
    }
  }

  const overlaps = (candidate: SavedPosition) => [...resolved.values()].some((other) =>
    Math.abs(other.x - candidate.x) < PERSON_NODE_WIDTH + SIBLING_GAP / 2 &&
    Math.abs(other.y - candidate.y) < PERSON_NODE_HEIGHT + ROW_GAP / 2,
  );
  const freeSpotNear = (candidate: SavedPosition) => {
    const step = PERSON_NODE_WIDTH + SIBLING_GAP;
    for (let offset = 0; offset < 100; offset += 1) {
      for (const direction of offset === 0 ? [0] : [1, -1]) {
        const shifted = { x: candidate.x + direction * offset * step, y: candidate.y };
        if (!overlaps(shifted)) return shifted;
      }
    }
    return candidate;
  };

  let pending = people.filter((person) => !resolved.has(person.id));
  while (pending.length > 0) {
    const stillPending: Person[] = [];
    for (const person of pending) {
      const own = computed.get(person.id);
      const anchorId = relatives.get(person.id)?.find((id) => resolved.has(id) && computed.has(id));
      if (!own || !anchorId) {
        stillPending.push(person);
        continue;
      }
      const anchorFinal = resolved.get(anchorId)!;
      const anchorComputed = computed.get(anchorId)!;
      resolved.set(person.id, freeSpotNear({
        x: own.x + anchorFinal.x - anchorComputed.x,
        y: own.y + anchorFinal.y - anchorComputed.y,
      }));
    }
    if (stillPending.length === pending.length) break;
    pending = stillPending;
  }

  // Unconnected new people: use the auto-layout spot, kept clear of existing nodes.
  for (const person of pending) {
    resolved.set(person.id, freeSpotNear(computed.get(person.id) ?? { x: 0, y: 0 }));
  }
  return resolved;
}

export function routeSiblingConnections(
  people: Person[],
  edges: FamilyTreeEdge[],
): FamilyTreeEdge[] {
  const peopleOrder = new Map(people.map((person, index) => [person.id, index]));
  const parentsOf = new Map<string, string[]>();
  for (const edge of edges) {
    const parents = parentsOf.get(edge.target) ?? [];
    if (!parents.includes(edge.source)) parents.push(edge.source);
    parentsOf.set(edge.target, parents);
  }

  const childrenByParents = new Map<string, string[]>();
  for (const [childId, parents] of parentsOf) {
    const orderedParents = [...parents].sort((left, right) =>
      (peopleOrder.get(left) ?? 0) - (peopleOrder.get(right) ?? 0),
    );
    const groupKey = orderedParents.join(":");
    const children = childrenByParents.get(groupKey) ?? [];
    children.push(childId);
    childrenByParents.set(groupKey, children);
  }

  const routeByRelationship = new Map<string, {
    route: SiblingJunctionRoute;
    relationships: RelationshipPair[];
  }>();
  for (const [groupKey, children] of childrenByParents) {
    const parentIds = groupKey.split(":");
    // A couple always gets its own junction (even for one child) so that each couple's
    // children hang from that couple, not from a bar shared with other couples.
    if (children.length < 2 && parentIds.length < 2) continue;

    const childIds = [...children].sort((left, right) =>
      (peopleOrder.get(left) ?? 0) - (peopleOrder.get(right) ?? 0),
    );
    const firstParentId = parentIds[0];
    const firstChildId = childIds[0];

    for (const parentId of parentIds) {
      for (const childId of childIds) {
        const showParentSegment = childId === firstChildId;
        const showChildSegment = parentId === firstParentId;
        const relationships: RelationshipPair[] = [];
        if (showParentSegment) {
          relationships.push(...childIds.map((groupChildId) => ({ parentId, childId: groupChildId })));
        }
        if (showChildSegment) {
          relationships.push(...parentIds.map((groupParentId) => ({ parentId: groupParentId, childId })));
        }

        const uniqueRelationships = [...new Map(relationships.map((relationship) =>
          [`${relationship.parentId}:${relationship.childId}`, relationship],
        )).values()];
        routeByRelationship.set(`${parentId}:${childId}`, {
          route: {
            parentIds,
            childIds,
            showParentSegment,
            showChildSegment,
          },
          relationships: uniqueRelationships,
        });
      }
    }
  }

  return edges.map((edge) => {
    const edgeData = edge.data ?? { onRemove: () => {} };
    const routed = routeByRelationship.get(`${edge.source}:${edge.target}`);
    if (!routed) {
      return {
        ...edge,
        hidden: false,
        data: { ...edgeData, junctionRoute: undefined, relationships: undefined },
      };
    }

    return {
      ...edge,
      hidden: !routed.route.showParentSegment && !routed.route.showChildSegment,
      data: {
        ...edgeData,
        junctionRoute: routed.route,
        relationships: routed.relationships,
      },
    };
  });
}

export function applyConnectionStyle(
  people: Person[],
  edges: FamilyTreeEdge[],
  style: ConnectionStyle,
): FamilyTreeEdge[] {
  const ungroupedEdges = edges.map((edge) => ({
    ...edge,
    hidden: false,
    data: {
      ...(edge.data ?? { onRemove: () => {} }),
      connectionStyle: style,
      junctionRoute: undefined,
      relationships: undefined,
    },
  }));
  return style === "straight" ? routeSiblingConnections(people, ungroupedEdges) : ungroupedEdges;
}