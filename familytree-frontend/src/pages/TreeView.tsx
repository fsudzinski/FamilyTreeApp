import {
  BaseEdge,
  Background,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Panel,
  Position,
  ReactFlow,
  SelectionMode,
  useStore,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import {
  createFamilyTree,
  deleteFamilyTree,
  getFamilyTrees,
  type FamilyTree,
  updateFamilyTree,
} from "../api/familyTrees";
import {
  createPerson,
  deletePerson,
  getPeopleInTree,
  getPersonChildren,
  type Person,
  updatePerson,
  saveLayout,
  type PersonPosition,
} from "../api/persons";
import { createRelationship, deleteRelationship } from "../api/relationships";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthContext";
import AppTopBar from "../components/AppTopBar";
import i18n from "../i18n";
import { getErrorMessage as errorMessage } from "../utils/apiError";

type NameField = "firstName" | "lastName";
type OptionalNameField = "birthSurname";
type YearField = "birthYear" | "deathYear";
export type PersonField = NameField | OptionalNameField | YearField;
export type RelationshipSide = "parent" | "child";
export type PersonNodeData = {
  person: Person;
  canAddParent: boolean;
  origin?: "a" | "b" | "merged";
  onRename: (person: Person, field: PersonField, value: string) => Promise<void>;
  onDelete: (person: Person) => Promise<void>;
  onAddRelated: (
    person: Person,
    side: RelationshipSide,
    firstName: string,
    lastName: string,
  ) => Promise<void>;
};
export type PersonTreeNode = Node<PersonNodeData, "person">;
export type RelationshipPair = { parentId: string; childId: string };
export type SiblingJunctionRoute = {
  parentIds: string[];
  childIds: string[];
  showParentSegment: boolean;
  showChildSegment: boolean;
};
export type ConnectionEdgeData = {
  onRemove: (
    edgeId: string,
    parentId: string,
    childId: string,
    relationships?: RelationshipPair[],
  ) => void;
  relationships?: RelationshipPair[];
  junctionRoute?: SiblingJunctionRoute;
  connectionStyle?: ConnectionStyle;
  origin?: "a" | "b" | "merged";
};
export type FamilyTreeEdge = Edge<ConnectionEdgeData, "connection">;
import {
  applyConnectionStyle,
  arrangePeople,
  CONNECTION_STYLE_STORAGE_KEY,
  type ConnectionStyle,
  type SavedPosition,
} from "../utils/treeLayout";
import { barKey, barLanes, coupleLine, nodeBox } from "../utils/connectionRouting";
import { useUndoHistory } from "../utils/useUndoHistory";

/** Person whose connections are emphasised: the hovered one, else the single selected one. */
const HoveredPersonContext = createContext<string | null>(null);

function useFocusedPersonId() {
  const hoveredPersonId = useContext(HoveredPersonContext);
  const selectedPersonId = useStore((state) => {
    if (state.edges.some((edge) => edge.selected)) return null;
    const selectedNodes = state.nodes.filter((node) => node.selected);
    return selectedNodes.length === 1 ? selectedNodes[0].id : null;
  });
  return hoveredPersonId ?? selectedPersonId;
}

export function ConnectionEdgeView({
  id,
  source,
  target,
  selected,
  data,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  markerStart,
  style,
}: EdgeProps<FamilyTreeEdge>) {
  const hasMultipleSelectedElements = useHasMultipleSelectedElements();
  const { t } = useTranslation();
  const [curvedPath, curvedLabelX, curvedLabelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition: Position.Bottom,
    targetX,
    targetY,
    targetPosition: Position.Top,
  });
  const flowNodes = useStore((state) => state.nodes);
  const flowEdges = useStore((state) => state.edges) as FamilyTreeEdge[];
  const focusedPersonId = useFocusedPersonId();
  const siblingRoute = data?.junctionRoute;
  const isStraight = data?.connectionStyle !== "curved";
  const laneY = isStraight ? barLanes(flowNodes, flowEdges).get(barKey(id, siblingRoute)) : undefined;

  const directMidY = laneY ?? (sourceY + targetY) / 2;
  let labelX = isStraight ? (sourceX + targetX) / 2 : curvedLabelX;
  let labelY = isStraight ? directMidY : curvedLabelY;
  let renderedPath = isStraight
    ? `M ${sourceX},${sourceY} V ${directMidY} H ${targetX} V ${targetY}`
    : curvedPath;
  if (isStraight && siblingRoute) {
    const boxes = new Map(flowNodes.map((node) => [node.id, nodeBox(node)]));
    const parents = siblingRoute.parentIds
      .map((personId) => boxes.get(personId))
      .filter((box) => box !== undefined);
    const children = siblingRoute.childIds
      .map((personId) => boxes.get(personId))
      .filter((box) => box !== undefined);

    if (parents.length > 0 && children.length > 0) {
      const lowestParentBottom = Math.max(...parents.map((box) => box.y + box.height));
      const highestChildTop = Math.min(...children.map((box) => box.y));
      const barY = laneY ?? (lowestParentBottom + highestChildTop) / 2;
      const couple = coupleLine(siblingRoute.parentIds, boxes);
      const routedPaths: string[] = [];

      if (couple) {
        // Partners side by side: a line between their sides, with this couple's children
        // hanging from its midpoint.
        if (siblingRoute.showParentSegment) {
          const startX = source === couple.leftId ? couple.leftX : couple.rightX;
          routedPaths.push(`M ${startX},${couple.y} H ${couple.midX}`);
        }
        if (siblingRoute.showChildSegment) {
          routedPaths.push(`M ${couple.midX},${couple.y} V ${barY} H ${targetX} V ${targetY}`);
        }
        if (siblingRoute.showChildSegment) {
          labelX = targetX;
          labelY = (barY + targetY) / 2;
        } else {
          labelX = ((source === couple.leftId ? couple.leftX : couple.rightX) + couple.midX) / 2;
          labelY = couple.y;
        }
      } else {
        const center = (box: { x: number; width: number }) => box.x + box.width / 2;
        const parentCenterX = parents.reduce((total, box) => total + center(box), 0) / parents.length;
        const childCenterX = children.reduce((total, box) => total + center(box), 0) / children.length;
        const junction = { x: (parentCenterX + childCenterX) / 2, y: barY };
        if (siblingRoute.showParentSegment) {
          routedPaths.push(`M ${sourceX},${sourceY} V ${junction.y} H ${junction.x}`);
        }
        if (siblingRoute.showChildSegment) {
          routedPaths.push(`M ${junction.x},${junction.y} H ${targetX} V ${targetY}`);
        }
        if (siblingRoute.showParentSegment && siblingRoute.showChildSegment) {
          labelX = junction.x;
          labelY = junction.y;
        } else if (siblingRoute.showParentSegment) {
          labelX = (sourceX + junction.x) / 2;
          labelY = (sourceY + junction.y) / 2;
        } else {
          labelX = (junction.x + targetX) / 2;
          labelY = (junction.y + targetY) / 2;
        }
      }
      renderedPath = routedPaths.join(" ");
    }
  }

  const relationships = data?.relationships ?? [{ parentId: source, childId: target }];
  const isRelatedToFocus = focusedPersonId !== null &&
    relationships.some((pair) => pair.parentId === focusedPersonId || pair.childId === focusedPersonId);

  return (
    <>
      <BaseEdge
        id={id}
        path={renderedPath}
        markerEnd={markerEnd}
        markerStart={markerStart}
        className={`connection-path${isRelatedToFocus ? " connection-path-related" : ""}`}
        style={{
          ...style,
          ...(selected ? {
            stroke: "#c8322b",
            strokeWidth: 4,
            filter: "drop-shadow(0 0 2px #fff)",
          } : {}),
        }}
      />
      <EdgeLabelRenderer>
        {selected && !hasMultipleSelectedElements && (
          <button
            className="connection-delete-button nodrag nopan"
            type="button"
            aria-label={t("person.removeConnection")}
            title={t("person.removeConnection")}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onClick={(event) => {
              event.stopPropagation();
              data?.onRemove(id, source, target, data.relationships);
            }}
          >
            <span className="connection-delete-icon" aria-hidden="true" />
          </button>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

const edgeTypes = { connection: ConnectionEdgeView };

function useHasMultipleSelectedElements() {
  return useStore((state) =>
    state.nodes.filter((node) => node.selected).length +
    state.edges.filter((edge) => edge.selected).length > 1,
  );
}

export function PersonNodeView({ data, selected }: NodeProps<PersonTreeNode>) {
  const hasMultipleSelectedElements = useHasMultipleSelectedElements();
  const { t } = useTranslation();
  const [editingField, setEditingField] = useState<PersonField | null>(null);
  const [draft, setDraft] = useState("");
  const [addingSide, setAddingSide] = useState<RelationshipSide | null>(null);
  const [relatedFirstName, setRelatedFirstName] = useState("");
  const [relatedLastName, setRelatedLastName] = useState("");
  const [adding, setAdding] = useState(false);
  const savingRef = useRef(false);

  // Empty details (years, birth surname) are only offered on the selected card, so other cards stay compact.
  const showEmptyDetails = selected && !hasMultipleSelectedElements;

  function startEditing(field: PersonField) {
    setDraft(String(data.person[field] ?? ""));
    setEditingField(field);
  }

  async function commitEdit() {
    if (!editingField || savingRef.current) return;
    const field = editingField;
    const value = draft.trim();
    const isYearField = field === "birthYear" || field === "deathYear";
    // Years and the birth surname may be cleared; first and last name may not.
    if (!value && !isYearField && field !== "birthSurname") {
      setEditingField(null);
      return;
    }
    if (isYearField && value && (!/^\d{1,4}$/.test(value) || Number(value) < 1)) return;

    savingRef.current = true;
    try {
      await data.onRename(data.person, field, value);
      setEditingField(null);
    } catch {
      // The page displays the API error and keeps the field open for correction.
    } finally {
      savingRef.current = false;
    }
  }

  function renderBirthSurname() {
    const birthSurname = data.person.birthSurname;
    if (editingField === "birthSurname") {
      return (
        <input
          className="person-inline-input person-birth-surname-input nodrag"
          aria-label={t("person.editBirthSurname")}
          placeholder={t("common.birthSurname")}
          autoFocus
          maxLength={100}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commitEdit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commitEdit();
            }
            if (event.key === "Escape") setEditingField(null);
          }}
        />
      );
    }
    if (!birthSurname && !showEmptyDetails) return null;

    return (
      <button
        className={`person-birth-surname nodrag${birthSurname ? "" : " is-empty"}`}
        type="button"
        title={t("person.birthSurnameHint")}
        aria-label={birthSurname
          ? t("person.birthSurnameValue", { name: birthSurname })
          : t("person.addBirthSurname")}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startEditing("birthSurname");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.stopPropagation();
            startEditing("birthSurname");
          }
        }}
        onClick={(event) => {
          // The empty placeholder is a plain "add" button: one click opens it.
          if (birthSurname) return;
          event.stopPropagation();
          startEditing("birthSurname");
        }}
      >
        {birthSurname ? t("person.bornAs", { name: birthSurname }) : t("person.addBirthSurname")}
      </button>
    );
  }

  function renderName(field: NameField) {
    if (editingField === field) {
      return (
        <input
          className="person-inline-input nodrag"
          aria-label={t(field === "firstName" ? "person.editFirstName" : "person.editLastName")}
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commitEdit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commitEdit();
            }
            if (event.key === "Escape") setEditingField(null);
          }}
        />
      );
    }

    return (
      <button
        className={`person-name-part nodrag${field === "lastName" ? " person-last-name" : ""}`}
        type="button"
        title={t("person.editHint")}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startEditing(field);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.stopPropagation();
            startEditing(field);
          }
        }}
      >
        {data.person[field]}
      </button>
    );
  }

  /** A year is shown when known, while being edited, or (as a "Born"/"Died" placeholder) on the selected card. */
  function isYearShown(field: YearField) {
    return (data.person[field] ?? null) !== null || editingField === field || showEmptyDetails;
  }

  function renderYear(field: YearField) {
    if (editingField === field) {
      return (
        <input
          className="person-inline-input person-year-input nodrag"
          type="number"
          min={1}
          max={9999}
          step={1}
          aria-label={t(field === "birthYear" ? "person.editBirthYear" : "person.editDeathYear")}
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commitEdit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commitEdit();
            }
            if (event.key === "Escape") setEditingField(null);
          }}
        />
      );
    }

    const year = data.person[field];
    return (
      <button
        className="person-year-button nodrag"
        type="button"
        aria-label={t(field === "birthYear" ? "person.birthYearValue" : "person.deathYearValue", { year: year ?? t("person.yearNotSet") })}
        title={t(field === "birthYear" ? "person.editBirthYearHint" : "person.editDeathYearHint")}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startEditing(field);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.stopPropagation();
            startEditing(field);
          }
        }}
      >
        {year ?? t(field === "birthYear" ? "common.born" : "common.died")}
      </button>
    );
  }

  async function submitRelatedPerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!addingSide || adding) return;

    setAdding(true);
    try {
      await data.onAddRelated(
        data.person,
        addingSide,
        relatedFirstName.trim(),
        relatedLastName.trim(),
      );
      setAddingSide(null);
      setRelatedFirstName("");
      setRelatedLastName("");
    } catch {
      // The page displays the API error; keep the form open for retry.
    } finally {
      setAdding(false);
    }
  }

  function openRelatedForm(side: RelationshipSide, event: React.MouseEvent) {
    event.stopPropagation();
    setAddingSide(side);
    setRelatedFirstName("");
    setRelatedLastName("");
  }

  return (
    <div className={`person-node${data.origin ? ` person-node-${data.origin}` : ""}`}>
      <Handle type="target" position={Position.Top} />
      {data.canAddParent && !hasMultipleSelectedElements && (
        <button
          className="person-add-button person-add-parent nodrag nopan"
          type="button"
          aria-label={t("person.addParentOf", { name: fullName(data.person) })}
          title={t("person.addParent")}
          onClick={(event) => openRelatedForm("parent", event)}
        >
          +
        </button>
      )}
      {selected && !hasMultipleSelectedElements && (
        <button
          className="person-delete-button nodrag"
          type="button"
          aria-label={t("person.deleteNamed", { name: fullName(data.person) })}
          title={t("person.deleteThis")}
          onClick={(event) => {
            event.stopPropagation();
            if (window.confirm(t("person.confirmDelete", { name: fullName(data.person) }))) {
              void data.onDelete(data.person);
            }
          }}
        >
          ×
        </button>
      )}
      {renderName("firstName")}
      {renderName("lastName")}
      {renderBirthSurname()}
      {(isYearShown("birthYear") || isYearShown("deathYear")) && (
        <div className="person-year-fields">
          {isYearShown("birthYear") && renderYear("birthYear")}
          <span aria-hidden="true">–</span>
          {isYearShown("deathYear") && renderYear("deathYear")}
        </div>
      )}
      {!hasMultipleSelectedElements && (
        <button
          className="person-add-button person-add-child nodrag nopan"
          type="button"
          aria-label={t("person.addChildOf", { name: fullName(data.person) })}
          title={t("person.addChild")}
          onClick={(event) => openRelatedForm("child", event)}
        >
          +
        </button>
      )}
      {addingSide && (
        <form
          className={`related-person-form nodrag nopan related-person-form-${addingSide}`}
          onSubmit={(event) => void submitRelatedPerson(event)}
          onClick={(event) => event.stopPropagation()}
        >
          <strong>{t(addingSide === "parent" ? "person.addParentTitle" : "person.addChildTitle")}</strong>
          <input
            aria-label={t("common.firstName")}
            placeholder={`${t("common.firstName")} *`}
            autoFocus
            value={relatedFirstName}
            onChange={(event) => setRelatedFirstName(event.target.value)}
            maxLength={100}
            required
          />
          <input
            aria-label={t("common.lastName")}
            placeholder={`${t("common.lastName")} *`}
            value={relatedLastName}
            onChange={(event) => setRelatedLastName(event.target.value)}
            maxLength={100}
            required
          />
          <span className="form-required-note">{t("common.requiredNote")}</span>
          <div className="related-person-actions">
            <button type="button" onClick={() => setAddingSide(null)}>{t("common.cancel")}</button>
            <button type="submit" disabled={adding}>
              {adding ? t("person.adding") : t("person.addPerson")}
            </button>
          </div>
        </form>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

const nodeTypes = { person: PersonNodeView };

/** Everything needed to bring a deleted person back: their details, spot on the canvas and links. */
type PersonSnapshot = { person: Person; position: SavedPosition; relationships: RelationshipPair[] };

function fullName(person: Person) {
  return `${person.firstName} ${person.lastName}`.trim();
}

const legacyLayoutKey = (treeId: string) => `family-tree-layout:${treeId}`;

/**
 * Layout saved in this browser by earlier versions of the app, before positions were stored on
 * the server. Used once for trees that have no saved positions yet, then uploaded and removed.
 */
function legacyPositions(treeId: string): Record<string, SavedPosition> {
  try {
    const stored = localStorage.getItem(legacyLayoutKey(treeId));
    return stored ? (JSON.parse(stored) as Record<string, SavedPosition>) : {};
  } catch {
    return {};
  }
}

export default function TreeView() {
  const { status, refreshUser } = useAuth();
  const { t } = useTranslation();
  const [trees, setTrees] = useState<FamilyTree[]>([]);
  const location = useLocation();
  // Another page can open a specific tree, e.g. right after saving a merged tree.
  const [selectedTreeId, setSelectedTreeId] = useState<string | null>(() =>
    (location.state as { treeId?: string } | null)?.treeId ?? null,
  );
  const [treeName, setTreeName] = useState("");
  const [editingTreeId, setEditingTreeId] = useState<string | null>(null);
  const [editedTreeName, setEditedTreeName] = useState("");
  const [treeActionId, setTreeActionId] = useState<string | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [deathYear, setDeathYear] = useState("");
  const [birthSurname, setBirthSurname] = useState("");
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const addPersonFirstNameRef = useRef<HTMLInputElement>(null);
  const [treesLoading, setTreesLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [readyTreeId, setReadyTreeId] = useState<string | null>(null);
  const [loadedTreeId, setLoadedTreeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletingSelection, setDeletingSelection] = useState(false);
  const [connectionStyle, setConnectionStyle] = useState<ConnectionStyle>(() =>
    localStorage.getItem(CONNECTION_STYLE_STORAGE_KEY) === "curved" ? "curved" : "straight",
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<PersonTreeNode>([]);
  const [hoveredPersonId, setHoveredPersonId] = useState<string | null>(null);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FamilyTreeEdge>([]);

  const reloadSelectedTree = useCallback(() => {
    setReadyTreeId(null);
    setLoadedTreeId(null);
    setReloadCount((count) => count + 1);
  }, []);

  // ---- Undo / redo -------------------------------------------------------------------
  const history = useUndoHistory(selectedTreeId);
  const { record: recordHistory, undo: undoHistory, redo: redoHistory } = history;
  const treeLoading = Boolean(selectedTreeId && loadedTreeId !== selectedTreeId);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  // Canvas positions as last saved on the server, by person id (ids are unique across trees).
  const savedLayoutRef = useRef(new Map<string, SavedPosition>());
  // Moves that haven't been sent yet; sent shortly after the last change.
  const pendingLayoutRef = useRef<{ treeId: string; positions: PersonPosition[] } | null>(null);
  useEffect(() => {
    nodesRef.current = nodes;
    edgesRef.current = edges;
  }, [nodes, edges]);

  // A person brought back by undo gets a new id from the API. History entries keep the id
  // they were recorded with, and look up the person's current id through these aliases.
  const idAliasesRef = useRef(new Map<string, string>());
  const resolveId = useCallback((personId: string) => {
    let current = personId;
    const seen = new Set<string>();
    while (idAliasesRef.current.has(current) && !seen.has(current)) {
      seen.add(current);
      current = idAliasesRef.current.get(current)!;
    }
    return current;
  }, []);
  const resolvePairs = useCallback((pairs: RelationshipPair[]) => [...new Map(pairs.map((pair) => {
    const resolved = { parentId: resolveId(pair.parentId), childId: resolveId(pair.childId) };
    return [`${resolved.parentId}:${resolved.childId}`, resolved] as const;
  })).values()], [resolveId]);

  /** Deletes the connections, then the people, returning what is needed to bring them back. */
  const removePeople = useCallback(async (
    personIds: string[],
    connections: RelationshipPair[] = [],
  ): Promise<PersonSnapshot[]> => {
    const snapshots = personIds.map(resolveId).map((personId) => {
      const node = nodesRef.current.find((candidate) => candidate.id === personId);
      if (!node) throw new Error(i18n.t("person.noLongerInTree"));
      return {
        person: node.data.person,
        position: node.position,
        relationships: edgesRef.current
          .filter((edge) => edge.source === personId || edge.target === personId)
          .map((edge) => ({ parentId: edge.source, childId: edge.target })),
      };
    });
    try {
      for (const pair of resolvePairs(connections)) {
        await deleteRelationship(pair.parentId, pair.childId);
      }
      for (const snapshot of snapshots) {
        await deletePerson(snapshot.person.id);
      }
    } finally {
      reloadSelectedTree();
    }
    return snapshots;
  }, [resolveId, resolvePairs, reloadSelectedTree]);

  /** Re-creates people (at their old spot on the canvas) and their connections, plus extra connections. */
  const restorePeople = useCallback(async (
    treeId: string,
    snapshots: PersonSnapshot[],
    connections: RelationshipPair[] = [],
  ) => {
    try {
      for (const { person, position } of snapshots) {
        const restored = await createPerson({
          firstName: person.firstName,
          lastName: person.lastName,
          birthYear: person.birthYear,
          deathYear: person.deathYear,
          birthSurname: person.birthSurname ?? null,
          familyTreeId: treeId,
          positionX: position.x,
          positionY: position.y,
        });
        idAliasesRef.current.set(person.id, restored.id);
        savedLayoutRef.current.set(restored.id, position);
      }
      const pairs = resolvePairs([...snapshots.flatMap((snapshot) => snapshot.relationships), ...connections]);
      for (const pair of pairs) {
        await createRelationship(pair);
      }
    } finally {
      reloadSelectedTree();
    }
  }, [resolvePairs, reloadSelectedTree]);

  /** History step for people that were just added: undo removes them, redo brings them back. */
  const recordAddedPeople = useCallback((label: string, treeId: string, personIds: string[]) => {
    let removed: PersonSnapshot[] = [];
    recordHistory({
      label,
      undo: async () => { removed = await removePeople(personIds); },
      redo: () => restorePeople(treeId, removed),
    });
  }, [recordHistory, removePeople, restorePeople]);

  /** History step for people and/or connections that were just deleted. */
  const recordRemoved = useCallback((
    label: string,
    treeId: string,
    snapshots: PersonSnapshot[],
    connections: RelationshipPair[] = [],
  ) => {
    let removed = snapshots;
    recordHistory({
      label,
      undo: () => restorePeople(treeId, removed, connections),
      redo: async () => {
        removed = await removePeople(removed.map((snapshot) => snapshot.person.id), connections);
      },
    });
  }, [recordHistory, removePeople, restorePeople]);

  const writePerson = useCallback(async (person: Person) => {
    const personId = resolveId(person.id);
    await updatePerson(personId, {
      firstName: person.firstName,
      lastName: person.lastName,
      birthYear: person.birthYear,
      deathYear: person.deathYear,
      birthSurname: person.birthSurname ?? null,
    });
    setNodes((currentNodes) => currentNodes.map((node) =>
      node.id === personId
        ? { ...node, data: { ...node.data, person: { ...person, id: personId } } }
        : node,
    ));
  }, [resolveId, setNodes]);

  const applyPositions = useCallback((positions: Map<string, SavedPosition>) => {
    const byCurrentId = new Map([...positions].map(([personId, position]) => [resolveId(personId), position]));
    setNodes((currentNodes) => currentNodes.map((node) => {
      const position = byCurrentId.get(node.id);
      return position ? { ...node, position } : node;
    }));
  }, [resolveId, setNodes]);

  const dragStartRef = useRef(new Map<string, SavedPosition>());
  function handleNodeDragStart(draggedNodes: PersonTreeNode[]) {
    setHoveredPersonId(null);
    dragStartRef.current = new Map(draggedNodes.map((node) => [node.id, node.position]));
  }
  function handleNodeDragStop(draggedNodes: PersonTreeNode[]) {
    const before = dragStartRef.current;
    const after = new Map(draggedNodes.map((node) => [node.id, node.position]));
    const moved = [...after].some(([personId, position]) => {
      const start = before.get(personId);
      return start && (Math.abs(start.x - position.x) > 0.5 || Math.abs(start.y - position.y) > 0.5);
    });
    if (!moved) return;
    const label = draggedNodes.length === 1
      ? i18n.t("history.move", { name: fullName(draggedNodes[0].data.person) })
      : i18n.t("history.movePeople", { count: draggedNodes.length });
    recordHistory({ label, undo: () => applyPositions(before), redo: () => applyPositions(after) });
  }

  const runHistory = useCallback(async (direction: "undo" | "redo") => {
    if (treeLoading) return;
    try {
      await (direction === "undo" ? undoHistory() : redoHistory());
      setError(null);
    } catch (requestError) {
      setError(i18n.t(direction === "undo" ? "tree.undoFailed" : "tree.redoFailed", { message: errorMessage(requestError) }));
    }
  }, [undoHistory, redoHistory, treeLoading]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        void runHistory("undo");
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        void runHistory("redo");
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [runHistory]);
  // -------------------------------------------------------------------------------------

  const handleRename = useCallback(async (person: Person, field: PersonField, value: string) => {
    const updatedPerson: Person = field === "birthYear"
      ? { ...person, birthYear: value ? Number(value) : null }
      : field === "deathYear"
        ? { ...person, deathYear: value ? Number(value) : null }
        : field === "birthSurname"
          ? { ...person, birthSurname: value || null }
          : { ...person, [field]: value };
    const unchanged = updatedPerson.firstName === person.firstName &&
      (updatedPerson.birthSurname ?? null) === (person.birthSurname ?? null) &&
      updatedPerson.lastName === person.lastName &&
      updatedPerson.birthYear === person.birthYear &&
      updatedPerson.deathYear === person.deathYear;
    if (unchanged) return;
    try {
      await writePerson(updatedPerson);
      recordHistory({
        label: i18n.t("history.edit", { name: fullName(person) }),
        undo: () => writePerson(person),
        redo: () => writePerson(updatedPerson),
      });
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
      throw requestError;
    }
  }, [writePerson, recordHistory]);

  const handleDelete = useCallback(async (person: Person) => {
    const treeId = person.familyTreeId ?? selectedTreeId;
    try {
      const removed = await removePeople([person.id]);
      if (treeId) recordRemoved(i18n.t("history.delete", { name: fullName(person) }), treeId, removed);
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  }, [removePeople, recordRemoved, selectedTreeId]);

  const handleRemoveConnection = useCallback(async (
    _edgeId: string,
    parentId: string,
    childId: string,
    relationships?: RelationshipPair[],
  ) => {
    setError(null);
    try {
      const pairs = relationships?.length ? relationships : [{ parentId, childId }];
      await removePeople([], pairs);
      if (selectedTreeId) {
        recordRemoved(i18n.t(pairs.length === 1 ? "history.removeConnection" : "history.removeConnections", { count: pairs.length }), selectedTreeId, [], pairs);
      }
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  }, [removePeople, recordRemoved, selectedTreeId]);

  async function handleDeleteSelection() {
    const selectedNodes = nodes.filter((node) => node.selected);
    const selectedEdges = edges.filter((edge) => edge.selected);
    if (selectedNodes.length === 0 && selectedEdges.length === 0) return;

    const selectedNodeIds = new Set(selectedNodes.map((node) => node.id));
    const selectedRelations = selectedEdges.flatMap((edge) =>
      edge.data?.relationships ?? [{ parentId: edge.source, childId: edge.target }],
    );
    const relationsToDelete = [...new Map(selectedRelations
      .filter((pair) => !selectedNodeIds.has(pair.parentId) && !selectedNodeIds.has(pair.childId))
      .map((pair) => [`${pair.parentId}:${pair.childId}`, pair]),
    ).values()];
    const confirmation = [
      selectedNodes.length > 0 ? t("tree.selectionPeople", { count: selectedNodes.length }) : "",
      relationsToDelete.length > 0 ? t("tree.selectionConnections", { count: relationsToDelete.length }) : "",
    ].filter(Boolean).join(t("common.and"));
    if (!window.confirm(t("tree.confirmDeleteSelection", { items: confirmation }))) return;

    const treeId = selectedTreeId;
    setDeletingSelection(true);
    setError(null);
    try {
      const removed = await removePeople(selectedNodes.map((node) => node.id), relationsToDelete);
      if (treeId) {
        const label = selectedNodes.length === 1 && relationsToDelete.length === 0
          ? t("history.delete", { name: fullName(selectedNodes[0].data.person) })
          : t("history.deleteItems", { items: confirmation });
        recordRemoved(label, treeId, removed, relationsToDelete);
      }
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setDeletingSelection(false);
    }
  }

  const handleAddRelated = useCallback(async (
    person: Person,
    side: RelationshipSide,
    relatedFirstName: string,
    relatedLastName: string,
  ) => {
    const treeId = person.familyTreeId ?? selectedTreeId;
    if (!treeId) throw new Error(i18n.t("tree.selectTreeFirst"));

    try {
      const relatedPerson = await createPerson({
        firstName: relatedFirstName,
        lastName: relatedLastName,
        familyTreeId: treeId,
      });

      try {
        await createRelationship(side === "parent"
          ? { parentId: relatedPerson.id, childId: person.id }
          : { parentId: person.id, childId: relatedPerson.id });
      } catch (relationshipError) {
        await deletePerson(relatedPerson.id);
        throw relationshipError;
      }

      recordAddedPeople(i18n.t("history.add", { name: fullName(relatedPerson) }), treeId, [relatedPerson.id]);
      setReadyTreeId(null);
      setLoadedTreeId(null);
      setError(null);
      setReloadCount((count) => count + 1);
    } catch (requestError) {
      setError(errorMessage(requestError));
      throw requestError;
    }
  }, [selectedTreeId, recordAddedPeople]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let active = true;
    getFamilyTrees()
      .then((result) => {
        if (!active) return;
        setTrees(result);
        setSelectedTreeId((current) =>
          current && result.some((tree) => tree.id === current)
            ? current
            : result[0]?.id ?? null,
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (active) setTreesLoading(false);
      });
    return () => { active = false; };
  }, [status]);

  useEffect(() => {
    if (status !== "authenticated" || !selectedTreeId) return;

    let active = true;
    const treeId = selectedTreeId;

    async function loadTree() {
      try {
        const people = await getPeopleInTree(treeId);
        const children = await Promise.all(people.map((person) => getPersonChildren(person.id)));
        if (!active) return;

        const pairs = new Set<string>();
        people.forEach((parent, index) => {
          children[index].forEach((child) => pairs.add(`${parent.id}:${child.id}`));
        });
        const treeEdges: FamilyTreeEdge[] = Array.from(pairs, (pair) => {
          const [source, target] = pair.split(":");
          return {
            id: `${source}-${target}`,
            source,
            target,
            type: "connection",
            deletable: false,
            data: { onRemove: handleRemoveConnection, connectionStyle },
          };
        });

        const serverPositions: Record<string, SavedPosition> = {};
        for (const person of people) {
          if (person.positionX == null || person.positionY == null) continue;
          const position = { x: person.positionX, y: person.positionY };
          serverPositions[person.id] = position;
          savedLayoutRef.current.set(person.id, position);
        }
        const treeNodes = arrangePeople(
          people,
          treeEdges,
          Object.keys(serverPositions).length > 0 ? serverPositions : legacyPositions(treeId),
          handleRename,
          handleDelete,
          handleAddRelated,
        );
        setEdges(applyConnectionStyle(people, treeEdges, connectionStyle));
        setNodes(treeNodes);
        setReadyTreeId(treeId);
      } catch (requestError) {
        if (active) setError(errorMessage(requestError));
      } finally {
        if (active) setLoadedTreeId(treeId);
      }
    }

    void loadTree();
    return () => { active = false; };
  }, [status, selectedTreeId, reloadCount, setEdges, setNodes, handleRename, handleDelete, handleAddRelated, handleRemoveConnection, connectionStyle]);

  const flushLayout = useCallback(async () => {
    const pending = pendingLayoutRef.current;
    pendingLayoutRef.current = null;
    if (!pending || pending.positions.length === 0) return;
    try {
      await saveLayout(pending.treeId, pending.positions);
      for (const { personId, x, y } of pending.positions) {
        savedLayoutRef.current.set(personId, { x, y });
      }
      localStorage.removeItem(legacyLayoutKey(pending.treeId));
    } catch {
      // Nothing is marked as saved, so the next change sends these positions again.
      setError(i18n.t("tree.layoutSaveFailed"));
    }
  }, []);

  // Save people's positions on the server once the canvas has been still for a moment,
  // so dragging doesn't send a request for every frame.
  useEffect(() => {
    if (!selectedTreeId || readyTreeId !== selectedTreeId) return;
    const changed = nodes
      .filter((node) => {
        const saved = savedLayoutRef.current.get(node.id);
        return !saved || Math.abs(saved.x - node.position.x) > 0.5 || Math.abs(saved.y - node.position.y) > 0.5;
      })
      .map((node) => ({ personId: node.id, x: node.position.x, y: node.position.y }));
    if (changed.length === 0) return;
    pendingLayoutRef.current = { treeId: selectedTreeId, positions: changed };
    const timer = window.setTimeout(() => void flushLayout(), 800);
    return () => window.clearTimeout(timer);
  }, [nodes, selectedTreeId, readyTreeId, flushLayout]);

  // Don't lose the last moves when switching trees or leaving the page.
  useEffect(() => () => { void flushLayout(); }, [selectedTreeId, flushLayout]);

  async function handleCreateTree(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = treeName.trim();
    if (!name) return;
    setSaving(true);
    setError(null);
    try {
      const tree = await createFamilyTree(name);
      setTrees((current) => [...current, tree]);
      setNodes([]);
      setEdges([]);
      setReadyTreeId(null);
      setLoadedTreeId(null);
      setError(null);
      setSelectedTreeId(tree.id);
      setTreeName("");
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function handleRenameTree(event: FormEvent<HTMLFormElement>, tree: FamilyTree) {
    event.preventDefault();
    const name = editedTreeName.trim();
    if (!name) return;

    setTreeActionId(tree.id);
    setError(null);
    try {
      await updateFamilyTree(tree.id, name, tree.visibility);
      setTrees((current) => current.map((item) =>
        item.id === tree.id ? { ...item, name } : item,
      ));
      setEditingTreeId(null);
      setEditedTreeName("");
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setTreeActionId(null);
    }
  }

  async function handleToggleVisibility(tree: FamilyTree) {
    const visibility = tree.visibility === 1 ? 0 : 1;
    setTreeActionId(tree.id);
    setError(null);
    try {
      await updateFamilyTree(tree.id, tree.name, visibility);
      setTrees((current) => current.map((item) =>
        item.id === tree.id ? { ...item, visibility } : item,
      ));
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setTreeActionId(null);
    }
  }

  async function handleDeleteTree(tree: FamilyTree) {
    if (!window.confirm(t("tree.confirmDeleteTree", { name: tree.name }))) {
      return;
    }

    setTreeActionId(tree.id);
    setError(null);
    try {
      await deleteFamilyTree(tree.id);
      localStorage.removeItem(legacyLayoutKey(tree.id));
      const remainingTrees = trees.filter((item) => item.id !== tree.id);
      setTrees(remainingTrees);
      setEditingTreeId(null);
      if (selectedTreeId === tree.id) {
        setNodes([]);
        setEdges([]);
        setReadyTreeId(null);
        setLoadedTreeId(null);
        setSelectedTreeId(remainingTrees[0]?.id ?? null);
      }
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setTreeActionId(null);
    }
  }

  async function handleCreatePerson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTreeId) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createPerson({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        familyTreeId: selectedTreeId,
        birthYear: birthYear ? Number(birthYear) : null,
        deathYear: deathYear ? Number(deathYear) : null,
        birthSurname: birthSurname.trim() || null,
      });
      recordAddedPeople(t("history.add", { name: fullName(created) }), selectedTreeId, [created.id]);
      // The popup stays open: clear it and get it ready for the next person.
      setFirstName("");
      setLastName("");
      setBirthSurname("");
      setBirthYear("");
      setDeathYear("");
      addPersonFirstNameRef.current?.focus();
      setReadyTreeId(null);
      setLoadedTreeId(null);
      setReloadCount((count) => count + 1);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function handleConnect(connection: Connection) {
    if (!connection.source || !connection.target) return;
    setError(null);
    const pair = { parentId: connection.source, childId: connection.target };
    const treeId = selectedTreeId;
    try {
      await createRelationship(pair);
      reloadSelectedTree();
      if (treeId) {
        recordHistory({
          label: t("history.addConnection"),
          undo: async () => { await removePeople([], [pair]); },
          redo: () => restorePeople(treeId, [], [pair]),
        });
      }
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  }

  function handleResetLayout() {
    if (!selectedTreeId || nodes.length === 0) return;
    const before = new Map(nodes.map((node) => [node.id, node.position]));
    const resetNodes = arrangePeople(
      nodes.map((node) => node.data.person),
      edges,
      {},
      handleRename,
      handleDelete,
      handleAddRelated,
    );
    setNodes(resetNodes);
    setEdges(applyConnectionStyle(
      resetNodes.map((node) => node.data.person),
      edges,
      connectionStyle,
    ));
    const after = new Map(resetNodes.map((node) => [node.id, node.position]));
    recordHistory({ label: t("history.resetLayout"), undo: () => applyPositions(before), redo: () => applyPositions(after) });
  }

  function handleToggleConnectionStyle() {
    const nextStyle = connectionStyle === "straight" ? "curved" : "straight";
    setConnectionStyle(nextStyle);
    localStorage.setItem(CONNECTION_STYLE_STORAGE_KEY, nextStyle);
    setEdges((current) => applyConnectionStyle(
      nodes.map((node) => node.data.person),
      current,
      nextStyle,
    ));
  }

  if (status === "loading") return <main className="status-page"><p>{t("common.checkingSession")}</p></main>;
  if (status === "unauthenticated") return <Navigate to="/login" replace />;
  if (status === "error") {
    return (
      <main className="status-page">
        <p className="form-error" role="alert">{t("common.sessionError")}</p>
        <button className="primary-button" type="button" onClick={() => void refreshUser()}>{t("common.tryAgain")}</button>
      </main>
    );
  }

  const selectedTree = trees.find((tree) => tree.id === selectedTreeId);
  const canvasLoading = Boolean(selectedTreeId && loadedTreeId !== selectedTreeId);
  const selectedElementsCount = nodes.filter((node) => node.selected).length +
    edges.filter((edge) => edge.selected).length;

  return (
    <div className="app-shell">
      <AppTopBar />
      <main className="tree-workspace">
        <aside className="tree-sidebar">
          <section className="sidebar-section tree-list-section" aria-labelledby="sidebar-trees-heading">
            <div className="sidebar-section-heading">
              <h2 id="sidebar-trees-heading">{t("tree.yourTrees")}</h2>
              <span className="tree-count">{trees.length}</span>
            </div>
            {treesLoading ? <p className="sidebar-hint">{t("tree.loadingTrees")}</p> : trees.length === 0 ? (
              <p className="sidebar-hint">{t("tree.noTrees")}</p>
            ) : (
              <ul
                className="sidebar-tree-list"
                style={{ "--tree-list-min-rows": Math.min(trees.length, 3) } as CSSProperties}
              >
                {trees.map((tree) => (
                  <li className="sidebar-tree-item" key={tree.id}>
                    {editingTreeId === tree.id ? (
                      <form className="sidebar-tree-edit-form" onSubmit={(event) => void handleRenameTree(event, tree)}>
                        <input
                          aria-label={t("tree.treeNameLabel")}
                          value={editedTreeName}
                          onChange={(event) => setEditedTreeName(event.target.value)}
                          maxLength={100}
                          autoFocus
                          required
                        />
                        <div className="sidebar-tree-edit-actions">
                          <button type="submit" disabled={treeActionId === tree.id || !editedTreeName.trim()}>
                            {treeActionId === tree.id ? t("common.saving") : t("common.save")}
                          </button>
                          <button
                            type="button"
                            disabled={treeActionId === tree.id}
                            onClick={() => {
                              setEditingTreeId(null);
                              setEditedTreeName("");
                            }}
                          >
                            {t("common.cancel")}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <button
                          className="sidebar-tree-button"
                          type="button"
                          aria-current={selectedTreeId === tree.id ? "true" : undefined}
                          onClick={() => {
                            setNodes([]);
                            setEdges([]);
                            setReadyTreeId(null);
                            setLoadedTreeId(null);
                            setError(null);
                            setSelectedTreeId(tree.id);
                          }}
                        >
                          <span className="tree-bullet" aria-hidden="true" />
                          <span>{tree.name}</span>
                        </button>
                        <div className="sidebar-tree-actions">
                          <button
                            className="sidebar-tree-action"
                            type="button"
                            aria-label={t("tree.renameNamed", { name: tree.name })}
                            title={t("tree.renameTree")}
                            disabled={treeActionId !== null}
                            onClick={() => {
                              setEditingTreeId(tree.id);
                              setEditedTreeName(tree.name);
                            }}
                          >
                            {t("common.edit")}
                          </button>
                          <button
                            className="sidebar-tree-action sidebar-tree-delete"
                            type="button"
                            aria-label={t("tree.deleteNamed", { name: tree.name })}
                            title={t("tree.deleteTree")}
                            disabled={treeActionId !== null}
                            onClick={() => void handleDeleteTree(tree)}
                          >
                            {t("common.delete")}
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <form className="sidebar-form" onSubmit={handleCreateTree}>
              <label htmlFor="new-tree-name">{t("tree.createTree")}</label>
              <input
                id="new-tree-name"
                value={treeName}
                onChange={(event) => setTreeName(event.target.value)}
                maxLength={100}
                placeholder={t("tree.createTreePlaceholder")}
                required
              />
              <button className="sidebar-add-button" type="submit" disabled={saving || !treeName.trim()}>
                {saving ? t("tree.creating") : t("tree.newTree")}
              </button>
            </form>
          </section>

          <p className="sidebar-footnote">{t("tree.footnote")}</p>
        </aside>

        <section className="tree-canvas-panel" aria-label={t("tree.canvasLabel")}>
          <header className="canvas-header">
            <div>
              <p className="eyebrow">{t("tree.viewEyebrow")}</p>
              <div className="canvas-title-row">
                <h2>{selectedTree?.name ?? t("tree.chooseTree")}</h2>
                {selectedTree && (
                  <>
                    <span className="canvas-title-separator" aria-hidden="true">|</span>
                    <span className="canvas-person-count">{t("common.people", { count: nodes.length })}</span>
                  </>
                )}
              </div>
            </div>
            {selectedTree && (
              <div className="canvas-header-actions">
                <button
                  className={`layout-reset-button visibility-toggle visibility-${selectedTree.visibility === 1 ? "public" : "private"}`}
                  type="button"
                  onClick={() => void handleToggleVisibility(selectedTree)}
                  disabled={treeActionId === selectedTree.id}
                  aria-pressed={selectedTree.visibility === 1}
                  title={t(selectedTree.visibility === 1 ? "tree.publicHint" : "tree.privateHint")}
                >
                  {t(selectedTree.visibility === 1 ? "tree.public" : "tree.private")}
                </button>
                <button
                  className="layout-reset-button"
                  type="button"
                  onClick={handleToggleConnectionStyle}
                >
                  {t(connectionStyle === "straight" ? "common.curvedLines" : "common.straightLines")}
                </button>
                <button
                  className="layout-reset-button"
                  type="button"
                  onClick={handleResetLayout}
                  disabled={canvasLoading || nodes.length === 0}
                >
                  {t("common.resetLayout")}
                </button>
                <span className="canvas-header-divider" role="separator" aria-orientation="vertical" />
                <div className="history-buttons" role="group" aria-label={t("tree.historyGroup")}>
                  <button
                    className="layout-reset-button"
                    type="button"
                    onClick={() => void runHistory("undo")}
                    disabled={!history.undoLabel || history.busy || treeLoading}
                    title={history.undoLabel ? t("tree.undoTitle", { action: history.undoLabel }) : t("tree.nothingToUndo")}
                  >
                    <span aria-hidden="true">↶</span> {t("tree.undo")}
                  </button>
                  <button
                    className="layout-reset-button"
                    type="button"
                    onClick={() => void runHistory("redo")}
                    disabled={!history.redoLabel || history.busy || treeLoading}
                    title={history.redoLabel ? t("tree.redoTitle", { action: history.redoLabel }) : t("tree.nothingToRedo")}
                  >
                    {t("tree.redo")} <span aria-hidden="true">↷</span>
                  </button>
                </div>
              </div>
            )}
          </header>
          {error && <p className="form-error canvas-error" role="alert">{error}</p>}
          <div className="tree-canvas">
            {selectedTree && (
              <div className="canvas-add-person">
                <button
                  className={`canvas-add-person-toggle${addPersonOpen ? " is-open" : ""}`}
                  type="button"
                  aria-expanded={addPersonOpen}
                  aria-controls="canvas-add-person-form"
                  aria-label={t(addPersonOpen ? "tree.hideAddPerson" : "tree.addPerson")}
                  title={t(addPersonOpen ? "tree.hide" : "tree.addPerson")}
                  onClick={() => setAddPersonOpen((open) => !open)}
                >
                  <span aria-hidden="true">+</span>
                </button>
                {addPersonOpen && (
                  <form
                    id="canvas-add-person-form"
                    className="related-person-form canvas-add-person-form"
                    onSubmit={(event) => void handleCreatePerson(event)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setAddPersonOpen(false);
                    }}
                  >
                    <strong>{t("person.addPerson")}</strong>
                    <input
                      ref={addPersonFirstNameRef}
                      aria-label={t("common.firstName")}
                      placeholder={`${t("common.firstName")} *`}
                      autoFocus
                      value={firstName}
                      onChange={(event) => setFirstName(event.target.value)}
                      maxLength={100}
                      required
                    />
                    <input
                      aria-label={t("common.lastName")}
                      placeholder={`${t("common.lastName")} *`}
                      value={lastName}
                      onChange={(event) => setLastName(event.target.value)}
                      maxLength={100}
                      required
                    />
                    <input
                      aria-label={t("common.birthSurname")}
                      placeholder={t("common.birthSurname")}
                      title={t("person.birthSurnameHint")}
                      value={birthSurname}
                      onChange={(event) => setBirthSurname(event.target.value)}
                      maxLength={100}
                    />
                    <div className="canvas-add-person-years">
                      <input
                        aria-label={t("common.birthYear")}
                        placeholder={t("common.born")}
                        type="number"
                        min={1}
                        max={9999}
                        step={1}
                        value={birthYear}
                        onChange={(event) => setBirthYear(event.target.value)}
                      />
                      <input
                        aria-label={t("common.deathYear")}
                        placeholder={t("common.died")}
                        type="number"
                        min={1}
                        max={9999}
                        step={1}
                        value={deathYear}
                        onChange={(event) => setDeathYear(event.target.value)}
                      />
                    </div>
                    <span className="form-required-note">{t("common.requiredNote")}</span>
                    <div className="related-person-actions">
                      <button type="button" onClick={() => setAddPersonOpen(false)}>{t("common.close")}</button>
                      <button type="submit" disabled={saving}>{saving ? t("person.adding") : t("person.addPerson")}</button>
                    </div>
                  </form>
                )}
              </div>
            )}
            {!selectedTree ? (
              <div className="canvas-empty">
                <span className="empty-tree-icon" aria-hidden="true">✳</span>
                <h3>{t("tree.emptyTitle")}</h3>
                <p>{t("tree.emptyText")}</p>
              </div>
            ) : canvasLoading ? (
              <div className="canvas-empty"><p>{t("tree.loadingTree")}</p></div>
            ) : nodes.length === 0 ? (
              <div className="canvas-empty">
                <span className="empty-tree-icon" aria-hidden="true">✳</span>
                <h3>{t("tree.newBranchTitle")}</h3>
                <p>{t("tree.newBranchText")}</p>
              </div>
            ) : (
              <HoveredPersonContext.Provider value={hoveredPersonId}>
              <ReactFlow<PersonTreeNode, FamilyTreeEdge>
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeMouseEnter={(_, node) => setHoveredPersonId(node.id)}
                onNodeMouseLeave={() => setHoveredPersonId(null)}
                onNodeDragStart={(_, __, draggedNodes) => handleNodeDragStart(draggedNodes)}
                onNodeDragStop={(_, __, draggedNodes) => handleNodeDragStop(draggedNodes)}
                onConnect={(connection) => void handleConnect(connection)}
                selectionOnDrag
                selectionMode={SelectionMode.Partial}
                panOnDrag={[1, 2]}
                fitView
                fitViewOptions={{ padding: 0.2 }}
                minZoom={0.2}
                maxZoom={1.5}
                proOptions={{ hideAttribution: true }}
              >
                {selectedElementsCount > 0 && (
                  <Panel position="top-right" className="selection-action-panel">
                    <button
                      className="selection-delete-button"
                      type="button"
                      disabled={deletingSelection}
                      onClick={() => void handleDeleteSelection()}
                    >
                      <span className="connection-delete-icon" aria-hidden="true" />
                      {deletingSelection ? t("common.deleting") : t("common.deleteSelected", { count: selectedElementsCount })}
                    </button>
                  </Panel>
                )}
                <Background color="#bdc9b8" gap={28} size={1} />
                <Controls position="bottom-right" />
              </ReactFlow>
              </HoveredPersonContext.Provider>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}