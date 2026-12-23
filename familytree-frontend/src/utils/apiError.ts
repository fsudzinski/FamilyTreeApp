import axios from "axios";
import i18n from "../i18n";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textsOf(messages: unknown[]): string[] {
  return messages.filter((message): message is string => typeof message === "string" && message.trim() !== "");
}

/** The API answers in English. Messages it is known to send are mapped to the current language. */
const EXACT_MESSAGES: Record<string, string> = {
  "Email is already registered.": "apiErrors.emailTaken",
  "Invalid email or password.": "apiErrors.invalidLogin",
  "This invite link is invalid, expired or already used.": "apiErrors.inviteInvalid",
  "Too many failed sign-in attempts. Try again in a few minutes.": "apiErrors.lockedOut",
  "Family tree not found.": "apiErrors.treeNotFound",
  "Can't be related to self.": "apiErrors.selfRelation",
  "Parent not found.": "apiErrors.parentNotFound",
  "Child not found.": "apiErrors.childNotFound",
  "Parent and child must belong to the same family tree.": "apiErrors.differentTrees",
  "Persons already related.": "apiErrors.alreadyRelated",
  "Child already has 2 parents.": "apiErrors.twoParents",
  "Relationship not found": "apiErrors.relationshipNotFound",
  "A person cannot become it's own ancestor": "apiErrors.ownAncestor",
  "One or more validation errors occurred.": "apiErrors.validation",
  "Each person must have a unique key.": "apiErrors.duplicatePeople",
  "A connection refers to a person who is not in the tree.": "apiErrors.danglingConnection",
  "A person can't have more than 2 parents.": "apiErrors.tooManyParents",
  // ASP.NET Identity defaults
  "An unknown failure has occurred.": "apiErrors.unknownFailure",
  "Passwords must have at least one non alphanumeric character.": "apiErrors.passwordNonAlphanumeric",
  "Passwords must have at least one digit ('0'-'9').": "apiErrors.passwordDigit",
  "Passwords must have at least one lowercase ('a'-'z').": "apiErrors.passwordLower",
  "Passwords must have at least one uppercase ('A'-'Z').": "apiErrors.passwordUpper",
};

function fieldLabel(field: string) {
  const key = `apiErrors.fields.${field}`;
  return i18n.exists(key) ? i18n.t(key) : field;
}

/** Messages with values in them: Identity rules and ASP.NET model validation. */
const PATTERN_MESSAGES: [RegExp, (match: RegExpMatchArray) => string][] = [
  [/^Passwords must be at least (\d+) characters\.$/, (m) => i18n.t("apiErrors.passwordTooShort", { count: Number(m[1]) })],
  [/^Passwords must use at least (\d+) different characters\.$/, (m) => i18n.t("apiErrors.passwordUniqueChars", { count: Number(m[1]) })],
  [/^Email '(.*)' is already taken\.$/, (m) => i18n.t("apiErrors.emailTakenNamed", { value: m[1] })],
  [/^Username '(.*)' is already taken\.$/, (m) => i18n.t("apiErrors.userNameTaken", { value: m[1] })],
  [/^Email '(.*)' is invalid\.$/, (m) => i18n.t("apiErrors.emailInvalidNamed", { value: m[1] })],
  [/^Username '(.*)' is invalid, can only contain letters or digits\.$/, (m) => i18n.t("apiErrors.userNameInvalid", { value: m[1] })],
  [/^The (\w+) field is required\.$/, (m) => i18n.t("apiErrors.fieldRequired", { field: fieldLabel(m[1]) })],
  [/^The (\w+) field is not a valid e-mail address\.$/, (m) => i18n.t("apiErrors.fieldEmail", { field: fieldLabel(m[1]) })],
  [
    /^The field (\w+) must be a string with a minimum length of (\d+) and a maximum length of (\d+)\.$/,
    (m) => i18n.t("apiErrors.fieldLengthRange", { field: fieldLabel(m[1]), min: m[2], max: m[3] }),
  ],
  [
    /^The field (\w+) must be a string(?: or array type)? with a maximum length of '?(\d+)'?\.$/,
    (m) => i18n.t("apiErrors.fieldMaxLength", { field: fieldLabel(m[1]), max: m[2] }),
  ],
  [/^The field (\w+) must be between (\d+) and (\d+)\.$/, (m) => i18n.t("apiErrors.fieldRange", { field: fieldLabel(m[1]), min: m[2], max: m[3] })],
];

/** Translates one API message, or returns it unchanged when it is not a known one. */
export function translateApiMessage(message: string): string {
  const text = message.trim();
  const key = EXACT_MESSAGES[text];
  if (key) return i18n.t(key);
  for (const [pattern, translate] of PATTERN_MESSAGES) {
    const match = text.match(pattern);
    if (match) return translate(match);
  }
  return text;
}

function messagesFromBody(body: unknown): string[] {
  if (typeof body === "string") return textsOf([body]);

  // ASP.NET Identity errors: ["Passwords must have at least one digit.", ...]
  // or [{ code, description }, ...]
  if (Array.isArray(body)) {
    return textsOf(body.map((item) => (isRecord(item) ? item.description ?? item.message : item)));
  }

  if (!isRecord(body)) return [];

  // ASP.NET validation ProblemDetails: { title, errors: { Field: ["..."] } }
  if (isRecord(body.errors)) {
    const fieldMessages = textsOf(
      Object.values(body.errors).flatMap((value) => (Array.isArray(value) ? value : [value])),
    );
    if (fieldMessages.length > 0) return fieldMessages;
  }

  // { message: "..." } from our controllers (serialized as camelCase or PascalCase)
  for (const key of ["message", "Message", "detail"]) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return [value];
  }

  return [];
}

const STATUS_MESSAGES: Record<number, string> = {
  401: "apiErrors.unauthorized",
  403: "apiErrors.forbidden",
  404: "apiErrors.notFound",
  429: "apiErrors.tooManyRequests",
};

export function getErrorMessage(error: unknown, fallback = i18n.t("common.somethingWentWrong")): string {
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return i18n.t("common.serverUnreachable");
    }
    const { data, status } = error.response;
    const messages = messagesFromBody(data);
    if (messages.length > 0) return messages.map(translateApiMessage).join(" ");
    // Bodies without a message (e.g. a bare NotFound()) only carry a generic ProblemDetails title.
    if (STATUS_MESSAGES[status]) return i18n.t(STATUS_MESSAGES[status]);
    if (isRecord(data) && typeof data.title === "string" && data.title.trim()) {
      return translateApiMessage(data.title);
    }
    return fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
