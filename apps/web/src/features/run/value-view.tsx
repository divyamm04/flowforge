"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export type ValueKind = "text" | "table" | "json" | "truncated" | "empty";

/** How the inspector shows a value: text (as markdown), a table of records, or JSON. */
export function valueKind(value: unknown): ValueKind {
  if (value === undefined || value === null || value === "") return "empty";
  if (isPlain(value) && value.__truncated__ === true) return "truncated";
  if (typeof value === "string") return "text";
  if (Array.isArray(value) && value.length > 0 && value.length <= 200 && value.every(isPlain))
    return "table";
  return "json";
}

const short = (v: unknown) => {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
};

function Table({ rows }: { rows: Plain[] }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))].slice(0, 8);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr>
            <th className="border-b border-line px-2 py-1 text-muted">#</th>
            {columns.map((c) => (
              <th key={c} className="border-b border-line px-2 py-1 font-medium text-muted">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="align-top">
              <td className="border-b border-line px-2 py-1 text-muted tabular-nums">{i}</td>
              {columns.map((c) => (
                <td key={c} className="border-b border-line px-2 py-1">
                  {row[c] === undefined ? "" : short(row[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Text({ text }: { text: string }) {
  const [raw, setRaw] = useState(false);
  return (
    <div>
      <button
        onClick={() => setRaw((r) => !r)}
        className="mb-1 text-xs text-muted underline-offset-2 hover:underline"
      >
        {raw ? "Show formatted" : "Show raw text"}
      </button>
      {raw ? (
        <pre className="whitespace-pre-wrap break-words font-mono text-xs">{text}</pre>
      ) : (
        <div className="md-body text-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        </div>
      )}
    </div>
  );
}

export function ValueView({ value }: { value: unknown }) {
  switch (valueKind(value)) {
    case "empty":
      return <p className="text-sm text-muted">Nothing</p>;
    case "truncated": {
      const v = value as Plain;
      return (
        <div className="text-sm">
          <p className="text-muted">
            Too large to keep ({Math.round(Number(v.bytes) / 1000)} kB). Its start:
          </p>
          <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-xs">
            {String(v.preview)}
          </pre>
        </div>
      );
    }
    case "text":
      return <Text text={value as string} />;
    case "table":
      return <Table rows={value as Plain[]} />;
    case "json":
      return (
        <pre className="whitespace-pre-wrap break-words font-mono text-xs">
          {JSON.stringify(value, null, 2)}
        </pre>
      );
  }
}
