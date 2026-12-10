import {
  addEdge,
  Background,
  Controls,
  Panel,
  ReactFlow,
  SelectionMode,
  useEdgesState,
  useNodesState,
  type Connection,
} from "@xyflow/react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { getFamilyTrees, type FamilyTree } from "../api/familyTrees";
import { getPeopleInTree, getPersonChildren, type Person } from "../api/persons";
import { getMatchCandidates, saveMergedTree, type MatchCandidate } from "../api/treeComparison";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthContext";
import AppTopBar from "../components/AppTopBar";
import i18n from "../i18n";
import { getErrorMessage as errorMessage } from "../utils/apiError";
import {
  ConnectionEdgeView,
  PersonNodeView,
  type ConnectionEdgeData,
  type FamilyTreeEdge,
  type PersonField,
  type PersonNodeData,
  type PersonTreeNode,
  type RelationshipPair,
  type RelationshipSide,
} from "./TreeView";
import {
  applyConnectionStyle,
  arrangePeople,
  CONNECTION_STYLE_STORAGE_KEY,
  type ConnectionStyle,
} from "../utils/treeLayout";
import "./TreeComparison.css";

type TreeSide = "a" | "b";
type ReviewMode = "bulk" | "manual";
/** Details that can differ between two matched people; when they do, the user picks a tree. */
type ChoiceField = "lastName" | "birthSurname" | "birthYear" | "deathYear";
const CHOICE_FIELDS: ChoiceField[] = ["lastName", "birthSurname", "birthYear", "deathYear"];
const CHOICE_LABELS: Record<ChoiceField, string> = {
  lastName: "common.lastName",
  birthSurname: "common.birthSurname",
  birthYear: "common.birthYear",
  deathYear: "common.deathYear",
};
type CandidateDecision = {
  accepted: boolean | null;
  /** Which tree each conflicting detail comes from. */
  sides: Partial<Record<ChoiceField, TreeSide>>;
};
type PreviewOrigin = TreeSide | "merged";
type PreviewGraph = { nodes: PersonTreeNode[]; edges: FamilyTreeEdge[] };
type TreeGraph = { persons: Person[]; edges: { source: string; target: string }[] };
type PreviewActions = Pick<PersonNodeData, "onRename" | "onDelete" | "onAddRelated"> & {
  onRemove: ConnectionEdgeData["onRemove"];
};

function candidateKey(candidate: MatchCandidate) {
  return `${candidate.personA.id}:${candidate.personB.id}`;
}

function yearText(year: number | null | undefined) {
  return year ?? i18n.t("compare.unknownYear");
}

function fieldValue(person: Person, field: ChoiceField): string | number | null {
  if (field === "birthSurname") return person.birthSurname || null;
  return person[field];
}

function fieldText(person: Person, field: ChoiceField) {
  const value = fieldValue(person, field);
  if (field === "birthYear" || field === "deathYear") return yearText(value as number | null);
  return value ?? i18n.t("compare.notSet");
}

/**
 * Whether the user has to pick a tree for this detail. A birth surname known in only one
 * tree isn't a conflict: the merge simply keeps it.
 */
function needsChoice(candidate: MatchCandidate, field: ChoiceField) {
  const a = fieldValue(candidate.personA, field);
  const b = fieldValue(candidate.personB, field);
  if (field === "birthSurname") return a !== null && b !== null && a !== b;
  return a !== b;
}

function canAcceptCandidate(candidate: MatchCandidate, decision: CandidateDecision) {
  return CHOICE_FIELDS.every((field) => !needsChoice(candidate, field) || decision.sides[field] !== undefined);
}

function undecided(): CandidateDecision {
  return { accepted: null, sides: {} };
}

/** "Accept all": every detail comes from the preferred tree where the trees differ. */
function acceptedFrom(side: TreeSide): CandidateDecision {
  return { accepted: true, sides: Object.fromEntries(CHOICE_FIELDS.map((field) => [field, side])) };
}

function mergePerson(candidate: MatchCandidate, decision: CandidateDecision): Person {
  const { personA, personB } = candidate;
  const pick = (field: ChoiceField) => {
    if (needsChoice(candidate, field)) {
      return fieldValue(decision.sides[field] === "b" ? personB : personA, field);
    }
    return fieldValue(personA, field) ?? fieldValue(personB, field);
  };
  const lastName = pick("lastName") as string;
  const birthSurname = pick("birthSurname") as string | null;
  return {
    ...personA,
    lastName,
    // "Nowak, born Nowak" says nothing; drop a birth surname equal to the current one.
    birthSurname: birthSurname === lastName ? null : birthSurname,
    birthYear: pick("birthYear") as number | null,
    deathYear: pick("deathYear") as number | null,
  };
}

const previewNodeTypes = { person: PersonNodeView };
const previewEdgeTypes = { connection: ConnectionEdgeView };

async function loadTreeGraph(treeId: string): Promise<TreeGraph> {
  const persons = await getPeopleInTree(treeId);
  const children = await Promise.all(persons.map((person) => getPersonChildren(person.id)));
  const edges = persons.flatMap((person, index) =>
    children[index].map((child) => ({ source: person.id, target: child.id })),
  );
  return { persons, edges };
}

function buildPreview(
  graphA: TreeGraph,
  graphB: TreeGraph,
  candidates: MatchCandidate[],
  decisions: Record<string, CandidateDecision>,
  actions: PreviewActions,
  connectionStyle: ConnectionStyle,
): PreviewGraph {
  const accepted = candidates.filter((candidate) =>
    decisions[candidateKey(candidate)]?.accepted === true,
  );
  const acceptedByA = new Map(accepted.map((candidate) => [candidate.personA.id, candidate]));
  const mergedBToA = new Map(accepted.map((candidate) => [candidate.personB.id, candidate.personA.id]));

  const originById = new Map<string, PreviewOrigin>();
  const people: Person[] = graphA.persons.map((person) => {
    const match = acceptedByA.get(person.id);
    const decision = match ? decisions[candidateKey(match)] : null;
    const mergedPerson = match && decision ? mergePerson(match, decision) : person;
    originById.set(person.id, match ? "merged" : "a");
    return mergedPerson;
  });

  graphB.persons.forEach((person) => {
    if (mergedBToA.has(person.id)) return;
    originById.set(person.id, "b");
    people.push(person);
  });

  const edgeMap = new Map<string, PreviewOrigin>();
  const addEdges = (edges: TreeGraph["edges"], side: TreeSide) => {
    edges.forEach(({ source, target }) => {
      const mappedSource = side === "b" ? mergedBToA.get(source) ?? source : source;
      const mappedTarget = side === "b" ? mergedBToA.get(target) ?? target : target;
      if (mappedSource === mappedTarget) return;
      const key = `${mappedSource}:${mappedTarget}`;
      const origin = edgeMap.get(key);
      edgeMap.set(key, origin && origin !== side ? "merged" : side);
    });
  };
  addEdges(graphA.edges, "a");
  addEdges(graphB.edges, "b");

  const edgeColor: Record<PreviewOrigin, string> = {
    a: "#367b83",
    b: "#b36b28",
    merged: "#39714c",
  };
  const edges: FamilyTreeEdge[] = [...edgeMap].map(([key, origin]) => {
    const [source, target] = key.split(":");
    return {
      id: `${source}-${target}`,
      source,
      target,
      type: "connection",
      deletable: false,
      data: { origin, onRemove: actions.onRemove },
      style: { stroke: edgeColor[origin], strokeWidth: 1.8 },
    };
  });
  const nodes = arrangePeople(people, edges, {}, actions.onRename, actions.onDelete, actions.onAddRelated)
    .map((node) => ({
      ...node,
      data: { ...node.data, origin: originById.get(node.id) },
    }));

  return { nodes, edges: applyConnectionStyle(people, edges, connectionStyle) };
}

export default function TreeComparison() {
  const { status, refreshUser } = useAuth();
  const { t } = useTranslation();
  const [trees, setTrees] = useState<FamilyTree[]>([]);
  const [treeAId, setTreeAId] = useState("");
  const [treeBId, setTreeBId] = useState("");
  const [treesLoading, setTreesLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [candidates, setCandidates] = useState<MatchCandidate[] | null>(null);
  const [decisions, setDecisions] = useState<Record<string, CandidateDecision>>({});
  const [reviewMode, setReviewMode] = useState<ReviewMode | null>(null);
  const [preferredSide, setPreferredSide] = useState<TreeSide>("a");
  const [previewNodes, setPreviewNodes, onPreviewNodesChange] = useNodesState<PersonTreeNode>([]);
  const [previewEdges, setPreviewEdges, onPreviewEdgesChange] = useEdgesState<FamilyTreeEdge>([]);
  const [previewReady, setPreviewReady] = useState(false);
  const [connectionStyle, setConnectionStyle] = useState<ConnectionStyle>(() =>
    localStorage.getItem(CONNECTION_STYLE_STORAGE_KEY) === "curved" ? "curved" : "straight",
  );
  const previewNodesRef = useRef(previewNodes);
  const handlePreviewAddRelatedRef = useRef<PersonNodeData["onAddRelated"]>(async () => {});
  const [error, setError] = useState<string | null>(null);
  const [saveName, setSaveName] = useState("");
  const [savingTree, setSavingTree] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    previewNodesRef.current = previewNodes;
  }, [previewNodes]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let active = true;
    getFamilyTrees()
      .then((result) => {
        if (!active) return;
        setTrees(result);
        setTreeAId((current) => current && result.some((tree) => tree.id === current)
          ? current
          : result[0]?.id ?? "");
        setTreeBId((current) => current && result.some((tree) => tree.id === current)
          ? current
          : result[1]?.id ?? "");
      })
      .catch((requestError: unknown) => {
        if (active) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (active) setTreesLoading(false);
      });
    return () => { active = false; };
  }, [status]);

  const treeA = trees.find((tree) => tree.id === treeAId);
  const treeB = trees.find((tree) => tree.id === treeBId);

  const handlePreviewRemove = useCallback((
    _edgeId: string,
    parentId: string,
    childId: string,
    relationships?: RelationshipPair[],
  ) => {
    const pairs = relationships?.length ? relationships : [{ parentId, childId }];
    const relationshipKeys = new Set(pairs.map((pair) => `${pair.parentId}:${pair.childId}`));
    setPreviewEdges((current) => {
      const remaining = current.filter((edge) => !relationshipKeys.has(`${edge.source}:${edge.target}`));
      return applyConnectionStyle(
        previewNodesRef.current.map((node) => node.data.person),
        remaining,
        connectionStyle,
      );
    });
  }, [connectionStyle, setPreviewEdges]);

  const handlePreviewRename = useCallback(async (person: Person, field: PersonField, value: string) => {
    const updatedPerson: Person = field === "birthYear"
      ? { ...person, birthYear: value ? Number(value) : null }
      : field === "deathYear"
        ? { ...person, deathYear: value ? Number(value) : null }
        : field === "birthSurname"
          ? { ...person, birthSurname: value || null }
          : { ...person, [field]: value };
    setPreviewNodes((current) => current.map((node) =>
      node.id === person.id
        ? { ...node, data: { ...node.data, person: updatedPerson } }
        : node,
    ));
  }, [setPreviewNodes]);

  const handlePreviewDelete = useCallback(async (person: Person) => {
    const remainingNodes = previewNodesRef.current.filter((node) => node.id !== person.id);
    previewNodesRef.current = remainingNodes;
    setPreviewNodes(remainingNodes);
    setPreviewEdges((current) => applyConnectionStyle(
      remainingNodes.map((node) => node.data.person),
      current.filter((edge) => edge.source !== person.id && edge.target !== person.id),
      connectionStyle,
    ));
  }, [connectionStyle, setPreviewEdges, setPreviewNodes]);

  const handlePreviewAddRelated = useCallback(async (
    person: Person,
    side: RelationshipSide,
    firstName: string,
    lastName: string,
  ) => {
    const familyTreeId = person.familyTreeId ?? treeAId;
    if (!familyTreeId) throw new Error(i18n.t("compare.chooseTreeFirst"));

    const id = crypto.randomUUID();
    const relatedPerson: Person = {
      id,
      firstName,
      lastName,
      birthYear: null,
      deathYear: null,
      familyTreeId,
    };
    const existingNode = previewNodesRef.current.find((node) => node.id === person.id);
    const offset = side === "parent" ? -170 : 170;
    const position = {
      x: existingNode?.position.x ?? 0,
      y: (existingNode?.position.y ?? 40) + offset,
    };
    const source = side === "parent" ? id : person.id;
    const target = side === "parent" ? person.id : id;
    const connectionId = `${source}-${target}`;
    const newNode: PersonTreeNode = {
      id,
      type: "person",
      position,
      data: {
        person: relatedPerson,
        canAddParent: true,
        origin: "merged",
        onRename: handlePreviewRename,
        onDelete: handlePreviewDelete,
        onAddRelated: (...args) => handlePreviewAddRelatedRef.current(...args),
      },
    };
    const nextNodes = [...previewNodesRef.current, newNode];
    previewNodesRef.current = nextNodes;

    setPreviewNodes(nextNodes);
    setPreviewEdges((current) => applyConnectionStyle(
      nextNodes.map((node) => node.data.person),
      [...current, {
      id: connectionId,
      source,
      target,
      type: "connection",
      deletable: false,
      data: { onRemove: handlePreviewRemove, origin: "merged" },
      style: { stroke: "#39714c", strokeWidth: 1.8 },
      }],
      connectionStyle,
    ));
  }, [
    handlePreviewDelete,
    handlePreviewRemove,
    handlePreviewRename,
    setPreviewEdges,
    setPreviewNodes,
    treeAId,
    connectionStyle,
  ]);
  useEffect(() => {
    handlePreviewAddRelatedRef.current = handlePreviewAddRelated;
  }, [handlePreviewAddRelated]);

  function handlePreviewConnect(connection: Connection) {
    if (!connection.source || !connection.target) return;
    setPreviewEdges((current) => applyConnectionStyle(
      previewNodes.map((node) => node.data.person),
      addEdge({
        ...connection,
        id: `${connection.source}-${connection.target}`,
        type: "connection",
        deletable: false,
        data: { onRemove: handlePreviewRemove, origin: "merged" },
        style: { stroke: "#39714c", strokeWidth: 1.8 },
      }, current),
      connectionStyle,
    ));
  }

  function handleResetPreviewLayout() {
    const origins = new Map(previewNodes.map((node) => [node.id, node.data.origin]));
    const resetNodes = arrangePeople(
      previewNodes.map((node) => node.data.person),
      previewEdges,
      {},
      handlePreviewRename,
      handlePreviewDelete,
      handlePreviewAddRelated,
    ).map((node) => ({
      ...node,
      data: { ...node.data, origin: origins.get(node.id) },
    }));
    setPreviewNodes(resetNodes);
    setPreviewEdges(applyConnectionStyle(
      resetNodes.map((node) => node.data.person),
      previewEdges,
      connectionStyle,
    ));
  }

  function handleToggleConnectionStyle() {
    const nextStyle = connectionStyle === "straight" ? "curved" : "straight";
    setConnectionStyle(nextStyle);
    localStorage.setItem(CONNECTION_STYLE_STORAGE_KEY, nextStyle);
    setPreviewEdges((current) => applyConnectionStyle(
      previewNodesRef.current.map((node) => node.data.person),
      current,
      nextStyle,
    ));
  }

  function handleDeletePreviewSelection() {
    const selectedNodes = previewNodes.filter((node) => node.selected);
    const selectedEdges = previewEdges.filter((edge) => edge.selected);
    const selectedNodeIds = new Set(selectedNodes.map((node) => node.id));
    const selectedRelationshipKeys = new Set(selectedEdges.flatMap((edge) =>
      (edge.data?.relationships ?? [{ parentId: edge.source, childId: edge.target }])
        .map((pair) => `${pair.parentId}:${pair.childId}`),
    ));
    if (selectedNodeIds.size === 0 && selectedEdges.length === 0) return;

    const remainingNodes = previewNodes.filter((node) => !selectedNodeIds.has(node.id));
    const remainingEdges = previewEdges.filter((edge) =>
      !selectedRelationshipKeys.has(`${edge.source}:${edge.target}`) &&
      !selectedNodeIds.has(edge.source) &&
      !selectedNodeIds.has(edge.target),
    );
    previewNodesRef.current = remainingNodes;
    setPreviewNodes(remainingNodes);
    setPreviewEdges(applyConnectionStyle(
      remainingNodes.map((node) => node.data.person),
      remainingEdges,
      connectionStyle,
    ));
  }

  function resetReview() {
    setCandidates(null);
    setDecisions({});
    setReviewMode(null);
    setPreviewReady(false);
    setPreviewNodes([]);
    setPreviewEdges([]);
    setError(null);
  }

  async function compareTrees() {
    if (!treeAId || !treeBId || treeAId === treeBId) return;
    setComparing(true);
    resetReview();
    try {
      const result = await getMatchCandidates(treeAId, treeBId);
      setCandidates(result);
      setDecisions(Object.fromEntries(result.map((candidate) => [candidateKey(candidate), undecided()])));
      if (result.length === 0) setReviewMode("manual");
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setComparing(false);
    }
  }

  function selectBulkReview() {
    if (!candidates) return;
    setReviewMode("bulk");
    setDecisions(Object.fromEntries(candidates.map((candidate) => [candidateKey(candidate), acceptedFrom(preferredSide)])));
    setPreviewReady(false);
  }

  function selectManualReview() {
    if (!candidates) return;
    setReviewMode("manual");
    setDecisions(Object.fromEntries(candidates.map((candidate) => [candidateKey(candidate), undecided()])));
    setPreviewReady(false);
  }

  function changePreferredSide(side: TreeSide) {
    setPreferredSide(side);
    if (reviewMode === "bulk" && candidates) {
      setDecisions(Object.fromEntries(candidates.map((candidate) => [candidateKey(candidate), acceptedFrom(side)])));
    }
    setPreviewReady(false);
  }

  function updateDecision(key: string, accepted: boolean) {
    setDecisions((current) => ({ ...current, [key]: { ...(current[key] ?? undecided()), accepted } }));
    setPreviewReady(false);
  }

  /** Picking another source for a detail withdraws an earlier "accept", so it gets confirmed again. */
  function chooseSide(key: string, field: ChoiceField, side: TreeSide) {
    setDecisions((current) => {
      const previous = current[key] ?? undecided();
      if (previous.sides[field] === side) return current;
      return {
        ...current,
        [key]: {
          accepted: previous.accepted === true ? null : previous.accepted,
          sides: { ...previous.sides, [field]: side },
        },
      };
    });
    setPreviewReady(false);
  }

  async function showPreview() {
    if (!candidates || !treeA || !treeB) return;
    const undecided = candidates.some((candidate) =>
      decisions[candidateKey(candidate)]?.accepted === null,
    );
    if (undecided) {
      setError(t("compare.decideAll"));
      return;
    }

    const accepted = candidates.filter((candidate) =>
      decisions[candidateKey(candidate)]?.accepted === true,
    );
    const usedA = new Set<string>();
    const usedB = new Set<string>();
    const hasOverlappingMatches = accepted.some((candidate) => {
      if (usedA.has(candidate.personA.id) || usedB.has(candidate.personB.id)) return true;
      usedA.add(candidate.personA.id);
      usedB.add(candidate.personB.id);
      return false;
    });
    if (hasOverlappingMatches) {
      setError(t("compare.overlappingMatches"));
      return;
    }

    setPreviewing(true);
    setPreviewReady(false);
    setError(null);
    try {
      const [graphA, graphB] = await Promise.all([
        loadTreeGraph(treeA.id),
        loadTreeGraph(treeB.id),
      ]);
      const previewGraph = buildPreview(graphA, graphB, candidates, decisions, {
        onRename: handlePreviewRename,
        onDelete: handlePreviewDelete,
        onAddRelated: handlePreviewAddRelated,
        onRemove: handlePreviewRemove,
      }, connectionStyle);
      setPreviewNodes(previewGraph.nodes);
      setPreviewEdges(previewGraph.edges);
      setSaveName(`${treeA.name} + ${treeB.name}`.slice(0, 100));
      setPreviewReady(true);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSaveMergedTree(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = saveName.trim();
    if (!name || previewNodes.length === 0) return;

    const keys = new Set(previewNodes.map((node) => node.id));
    // Hidden edges are still real links: straight lines draw a family through one shared edge.
    const relationships = [...new Map(previewEdges
      .filter((edge) => keys.has(edge.source) && keys.has(edge.target))
      .map((edge) => [`${edge.source}:${edge.target}`, { parentKey: edge.source, childKey: edge.target }]),
    ).values()];

    setSavingTree(true);
    setError(null);
    try {
      const result = await saveMergedTree({
        name,
        people: previewNodes.map(({ id, data: { person } }) => ({
          key: id,
          firstName: person.firstName,
          lastName: person.lastName,
          birthYear: person.birthYear,
          deathYear: person.deathYear,
          birthSurname: person.birthSurname || null,
        })),
        relationships,
      });
      // Keep the arrangement from the preview for the new tree.
      const layout = Object.fromEntries(previewNodes.flatMap((node) => {
        const id = result.personIds[node.id];
        return id ? [[id, node.position]] : [];
      }));
      try {
        localStorage.setItem(`family-tree-layout:${result.tree.id}`, JSON.stringify(layout));
      } catch {
        // Without storage the new tree is arranged automatically.
      }
      navigate("/trees", { state: { treeId: result.tree.id } });
    } catch (requestError) {
      setError(errorMessage(requestError));
      setSavingTree(false);
    }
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

  const allDecisionsMade = Boolean(candidates) && candidates!.every((candidate) =>
    decisions[candidateKey(candidate)]?.accepted !== null,
  );
  const undecidedCount = candidates?.filter((candidate) =>
    decisions[candidateKey(candidate)]?.accepted === null,
  ).length ?? 0;
  // Why "Preview tree" is disabled, shown next to it.
  const previewHint = !candidates || candidates.length === 0 || previewing
    ? null
    : reviewMode === null
      ? t("compare.chooseReviewMode")
      : !allDecisionsMade
        ? t("compare.resolveChoices", { count: undecidedCount })
        : null;
  const acceptedCount = candidates?.filter((candidate) =>
    decisions[candidateKey(candidate)]?.accepted === true,
  ).length ?? 0;
  const selectedPreviewCount = previewNodes.filter((node) => node.selected).length +
    previewEdges.filter((edge) => edge.selected).length;
  const treeName = (side: TreeSide) => side === "a" ? treeA?.name ?? t("compare.treeA") : treeB?.name ?? t("compare.treeB");

  return (
    <div className="app-shell">
      <AppTopBar />
      <main className="tree-comparison-page">
        <section className="comparison-setup" aria-labelledby="comparison-title">
          <div>
            <p className="eyebrow">{t("common.familyArchive")}</p>
            <h1 id="comparison-title">{t("compare.title")}</h1>
          </div>
          <div className="comparison-tree-selectors">
            <label>
              <span>{t("compare.treeA")}</span>
              <select value={treeAId} onChange={(event) => { setTreeAId(event.target.value); resetReview(); }} disabled={treesLoading}>
                <option value="">{t("compare.chooseTree")}</option>
                {trees.map((tree) => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
              </select>
            </label>
            <span className="comparison-versus" aria-hidden="true">&amp;</span>
            <label>
              <span>{t("compare.treeB")}</span>
              <select value={treeBId} onChange={(event) => { setTreeBId(event.target.value); resetReview(); }} disabled={treesLoading}>
                <option value="">{t("compare.chooseTree")}</option>
                {trees.map((tree) => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
              </select>
            </label>
            <button
              className="comparison-primary-button"
              type="button"
              onClick={() => void compareTrees()}
              disabled={treesLoading || comparing || !treeAId || !treeBId || treeAId === treeBId}
            >
              {comparing ? t("compare.comparing") : t("compare.compare")}
            </button>
          </div>
          {treeAId && treeAId === treeBId && <p className="comparison-inline-error" role="alert">{t("compare.differentTrees")}</p>}
          {trees.length < 2 && !treesLoading && <p className="comparison-muted">{t("compare.needAnotherTree")}</p>}
        </section>

        {error && <p className="comparison-error" role="alert">{error}</p>}

        {candidates !== null && (
          <section className="comparison-review" aria-labelledby="review-title">
            <div className="comparison-section-heading">
              <div>
                <p className="eyebrow">{t("compare.reviewEyebrow")}</p>
                <h2 id="review-title">{t("compare.candidates", { count: candidates.length })}</h2>
              </div>
            </div>

            {candidates.length === 0 ? (
              <p className="comparison-muted">{t("compare.noMatches")}</p>
            ) : (
              <>
                <div className="comparison-review-modes">
                  <label className="comparison-preferred-source">
                    <span>{t("compare.preferredDetails")}</span>
                    <select value={preferredSide} onChange={(event) => changePreferredSide(event.target.value as TreeSide)}>
                      <option value="a">{treeName("a")}</option>
                      <option value="b">{treeName("b")}</option>
                    </select>
                  </label>
                  <button className="comparison-secondary-button" type="button" onClick={selectBulkReview}>
                    {t("compare.acceptAll", { count: candidates.length })}
                  </button>
                  <button className="comparison-secondary-button" type="button" onClick={selectManualReview}>
                    {t("compare.reviewIndividually")}
                  </button>
                </div>

                {reviewMode === "bulk" && (
                  <p className="comparison-mode-note">
                    {t("compare.bulkNote", { tree: treeName(preferredSide) })}
                  </p>
                )}

                {reviewMode === "manual" && (
                  <div className="comparison-candidate-list">
                    {candidates.map((candidate) => {
                      const key = candidateKey(candidate);
                      const decision = decisions[key] ?? undecided();
                      const canAccept = canAcceptCandidate(candidate, decision);
                      const merged = mergePerson(candidate, decision);
                      return (
                        <article className="comparison-candidate" key={key}>
                          <div className="comparison-candidate-heading">
                            <div>
                              <h3>
                                {candidate.personA.firstName} {candidate.personA.lastName}
                                {candidate.personA.birthSurname && (
                                  <span className="comparison-born-as"> {t("person.bornAs", { name: candidate.personA.birthSurname })}</span>
                                )}
                              </h3>
                              <p>{treeName("a")} <span aria-hidden="true">↔</span> {treeName("b")}</p>
                            </div>
                          </div>

                          <div className="comparison-field-choices">
                            {CHOICE_FIELDS.map((field) => {
                              if (needsChoice(candidate, field)) {
                                return (
                                  <fieldset key={field}>
                                    <legend>{t(CHOICE_LABELS[field])}</legend>
                                    {(["a", "b"] as const).map((side) => (
                                      <label key={side}>
                                        <input
                                          type="radio"
                                          name={`${key}-${field}`}
                                          checked={decision.sides[field] === side}
                                          onChange={() => chooseSide(key, field, side)}
                                        />
                                        {treeName(side)}: {fieldText(side === "a" ? candidate.personA : candidate.personB, field)}
                                      </label>
                                    ))}
                                  </fieldset>
                                );
                              }
                              // Names that agree are already in the heading; an unknown birth surname needs no row.
                              if (field === "lastName" || (field === "birthSurname" && !merged.birthSurname)) return null;
                              return (
                                <p key={field}>
                                  <strong>{t(CHOICE_LABELS[field])}</strong>
                                  <span>{fieldText(merged, field)}</span>
                                </p>
                              );
                            })}
                          </div>
                          <div className="comparison-choice-buttons" aria-label={t("compare.decision")}>
                            <button
                              className={decision.accepted === true ? "is-accepted" : ""}
                              type="button"
                              aria-pressed={decision.accepted === true}
                              disabled={!canAccept}
                              onClick={() => updateDecision(key, true)}
                            >{t("compare.accept")}</button>
                            <button
                              className={decision.accepted === false ? "is-rejected" : ""}
                              type="button"
                              aria-pressed={decision.accepted === false}
                              onClick={() => updateDecision(key, false)}
                            >{t("compare.reject")}</button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            <div className="comparison-preview-action">
              <button
                className="comparison-primary-button"
                type="button"
                onClick={() => void showPreview()}
                disabled={previewing || (candidates.length > 0 && (reviewMode === null || !allDecisionsMade))}
              >
                {previewing ? t("compare.buildingPreview") : t("compare.previewTree")}
              </button>
              {previewHint
                ? <span className="comparison-preview-hint" role="status">{previewHint}</span>
                : <span>{t("compare.previewOnlyNote")}</span>}
            </div>
          </section>
        )}

        {previewReady && (
          <section className="comparison-preview" aria-labelledby="preview-title">
            <div className="comparison-section-heading">
              <div>
                <p className="eyebrow">{t("compare.previewEyebrow")}</p>
                <h2 id="preview-title">{treeA?.name} + {treeB?.name}</h2>
              </div>
              <div className="comparison-legend" aria-label={t("compare.origins")}>
                <span><i className="legend-swatch legend-tree-a" />{treeA?.name}</span>
                <span><i className="legend-swatch legend-tree-b" />{treeB?.name}</span>
                <span><i className="legend-swatch legend-merged" />{t("compare.matched")}</span>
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
                  onClick={handleResetPreviewLayout}
                  disabled={previewNodes.length === 0}
                >
                  {t("common.resetLayout")}
                </button>
              </div>
            </div>
            {previewNodes.length === 0 ? (
              <p className="comparison-muted">{t("compare.bothEmpty")}</p>
            ) : (
              <div className="comparison-preview-canvas">
                <ReactFlow<PersonTreeNode, FamilyTreeEdge>
                  nodes={previewNodes}
                  edges={previewEdges}
                  nodeTypes={previewNodeTypes}
                  edgeTypes={previewEdgeTypes}
                  onNodesChange={onPreviewNodesChange}
                  onEdgesChange={onPreviewEdgesChange}
                  onConnect={handlePreviewConnect}
                  selectionOnDrag
                  selectionMode={SelectionMode.Partial}
                  panOnDrag={[1, 2]}
                  fitView
                  fitViewOptions={{ padding: 0.18 }}
                  minZoom={0.2}
                  maxZoom={1.2}
                >
                  {selectedPreviewCount > 0 && (
                    <Panel position="top-left" className="selection-action-panel">
                      <button
                        className="selection-delete-button"
                        type="button"
                        onClick={handleDeletePreviewSelection}
                      >
                        <span className="connection-delete-icon" aria-hidden="true" />
                        {t("common.deleteSelected", { count: selectedPreviewCount })}
                      </button>
                    </Panel>
                  )}
                  <Background color="#c6d0c2" gap={28} size={1} />
                  <Controls position="bottom-right" />
                </ReactFlow>
              </div>
            )}
            <p className="comparison-preview-count">{t("compare.statMatched", { count: acceptedCount })} · {t("compare.statPeople", { count: previewNodes.length })} · {t("compare.statConnections", { count: previewEdges.length })}</p>
          {previewNodes.length > 0 && (
            <div className="comparison-save-section">
              <form className="comparison-save-form" onSubmit={(event) => void handleSaveMergedTree(event)}>
                <label htmlFor="merged-tree-name">{t("compare.saveNameLabel")}</label>
                <input
                  id="merged-tree-name"
                  value={saveName}
                  onChange={(event) => setSaveName(event.target.value)}
                  maxLength={100}
                  required
                  disabled={savingTree}
                />
                <button
                  className="comparison-primary-button"
                  type="submit"
                  disabled={savingTree || !saveName.trim()}
                >
                  {savingTree ? t("compare.savingTree") : t("compare.saveTree")}
                </button>
              </form>
              <p className="comparison-muted">{t("compare.saveNote")}</p>
            </div>
          )}
          </section>
        )}
      </main>
    </div>
  );
}