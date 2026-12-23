import { api } from "./api";
import type { FamilyTree } from "./familyTrees";
import type { Person } from "./persons";

export type MatchCandidate = {
  personA: Person;
  personB: Person;
};

export async function getMatchCandidates(treeAId: string, treeBId: string) {
  const response = await api.get<MatchCandidate[]>(
    `/familytrees/${treeAId}/compare/${treeBId}`,
  );
  return response.data;
}
export type MergedTreeRequest = {
  name: string;
  people: {
    key: string;
    firstName: string;
    lastName: string;
    birthYear: number | null;
    deathYear: number | null;
    birthSurname: string | null;
    positionX: number | null;
    positionY: number | null;
  }[];
  relationships: { parentKey: string; childKey: string }[];
};

export type MergedTreeResult = {
  tree: FamilyTree;
  /** Key sent in the request → id of the person the server created. */
  personIds: Record<string, string>;
};

/** Saves a whole tree (people and links) in one request. */
export async function saveMergedTree(request: MergedTreeRequest) {
  const response = await api.post<MergedTreeResult>("/familytrees/merged", request);
  return response.data;
}
