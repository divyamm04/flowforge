import { getNodeType } from "@flowforge/shared";
import { describe, expect, it } from "vitest";
import { describeFields, parseJson, parseNumber } from "./schema-form";

const fields = (type: string) =>
  Object.fromEntries(describeFields(getNodeType(type)!.configSchema).map((f) => [f.key, f]));

describe("schema form", () => {
  it("maps every Pydantic config type to a widget", () => {
    expect(fields("llm")).toMatchObject({
      provider: { kind: "select", options: expect.arrayContaining(["ollama", "groq"]) },
      model: { kind: "text" },
      temperature: { kind: "number", integer: false, min: 0, max: 2 },
      systemPrompt: { kind: "textarea", label: "System prompt" },
      prompt: { kind: "textarea", description: expect.stringContaining("{{variable}}") },
    });
    expect(fields("classifier").labels).toMatchObject({ kind: "tags", minItems: 2 });
    expect(fields("http_request").headers).toMatchObject({ kind: "keyvalue" });
    expect(fields("manual_trigger").payload).toMatchObject({ kind: "json" });
    expect(fields("file_upload").fileId).toMatchObject({ kind: "file" });
    expect(fields("text_output").renderMarkdown).toMatchObject({ kind: "boolean" });
    expect(fields("text_splitter").chunkSize).toMatchObject({
      kind: "number",
      integer: true,
      min: 50,
    });
  });

  it("validates numbers against the schema", () => {
    const spec = fields("text_splitter").chunkSize!;
    if (spec.kind !== "number") throw new Error("expected a number field");
    expect(parseNumber("800", spec)).toEqual({ ok: true, value: 800 });
    expect(parseNumber("8.5", spec)).toMatchObject({ ok: false, error: "Enter a whole number" });
    expect(parseNumber("10", spec)).toMatchObject({ ok: false, error: "Must be at least 50" });
    expect(parseNumber("", spec).ok).toBe(false);
  });

  it("reports JSON errors", () => {
    expect(parseJson('{"a": 1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJson("{a: 1}").ok).toBe(false);
  });
});
