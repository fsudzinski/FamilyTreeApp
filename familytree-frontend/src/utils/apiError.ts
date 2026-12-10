import axios from "axios";

const DEFAULT_FALLBACK = "Something went wrong.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function joinMessages(messages: unknown[]): string | null {
  const text = messages
    .filter((message): message is string => typeof message === "string" && message.trim() !== "")
    .join(" ");
  return text || null;
}

function messageFromBody(body: unknown): string | null {
  if (typeof body === "string") return body.trim() || null;

  // ASP.NET Identity errors: ["Passwords must have at least one digit.", ...]
  // or [{ code, description }, ...]
  if (Array.isArray(body)) {
    return joinMessages(
      body.map((item) => (isRecord(item) ? item.description ?? item.message : item)),
    );
  }

  if (!isRecord(body)) return null;

  // ASP.NET validation ProblemDetails: { title, errors: { Field: ["..."] } }
  if (isRecord(body.errors)) {
    const fieldMessages = joinMessages(
      Object.values(body.errors).flatMap((value) => (Array.isArray(value) ? value : [value])),
    );
    if (fieldMessages) return fieldMessages;
  }

  // { message: "..." } from our controllers (serialized as camelCase or PascalCase)
  for (const key of ["message", "Message", "detail", "title"]) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return value;
  }

  return null;
}

export function getErrorMessage(error: unknown, fallback = DEFAULT_FALLBACK): string {
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return "Could not reach the server. Check your connection and try again.";
    }
    return messageFromBody(error.response.data) ?? fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}
