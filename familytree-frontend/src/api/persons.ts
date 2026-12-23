import { api } from "./api";

export type Person = {
  id: string;
  firstName: string;
  lastName: string;
  birthYear: number | null;
  deathYear: number | null;
  /** Surname at birth, when it differs from the current one. */
  birthSurname?: string | null;
  familyTreeId?: string;
  /** Saved spot on the canvas; null until the layout is first saved. */
  positionX?: number | null;
  positionY?: number | null;
};

export type PersonPosition = { personId: string; x: number; y: number };

type FamilyTreePersonsResponse = {
  persons: Person[];
};

export async function getPeopleInTree(treeId: string) {
  const response = await api.get<FamilyTreePersonsResponse>(
    `/familytrees/${treeId}/persons`,
  );
  return response.data.persons;
}

export async function getPersonChildren(personId: string) {
  const response = await api.get<Person[]>(`/persons/${personId}/children`);
  return response.data;
}

export async function createPerson(person: {
  firstName: string;
  lastName: string;
  familyTreeId: string;
  birthYear?: number | null;
  deathYear?: number | null;
  birthSurname?: string | null;
  positionX?: number | null;
  positionY?: number | null;
}) {
  const response = await api.post<Person>("/persons", person);
  return response.data;
}

export async function updatePerson(
  personId: string,
  person: {
    firstName: string;
    lastName: string;
    birthYear: number | null;
    deathYear: number | null;
    birthSurname: string | null;
  },
) {
  await api.put(`/persons/${personId}`, person);
}

export async function deletePerson(personId: string) {
  await api.delete(`/persons/${personId}`);
}
/** Saves canvas positions for people in a tree. */
export async function saveLayout(treeId: string, positions: PersonPosition[]) {
  await api.put(`/familytrees/${treeId}/layout`, { positions });
}
