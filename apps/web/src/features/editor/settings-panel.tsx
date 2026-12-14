"use client";

import { getNodeType, type ProviderInfo } from "@flowforge/shared";
import { Plus, Trash2, X } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { categoryColor } from "@/features/nodes/appearance";
import { FALLBACK_ICON, ICONS } from "@/features/nodes/icons";
import { useEditor } from "@/stores/editor";
import { FileField } from "./file-field";
import { modelFor, useProviders } from "./providers";
import { describeFields, parseJson, parseNumber, type FieldSpec } from "./schema-form";

export const INPUT =
  "w-full rounded-md border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent";

type FieldProps<K extends FieldSpec["kind"]> = {
  spec: Extract<FieldSpec, { kind: K }>;
  value: unknown;
  onChange: (value: unknown) => void;
};

function Field({
  spec,
  error,
  children,
}: {
  spec: FieldSpec;
  error?: string | null;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const hint = spec.description ? `${id}-hint` : undefined;
  const err = error ? `${id}-error` : undefined;
  const describedBy = [hint, err].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {spec.label}
      </label>
      {children(id, describedBy)}
      {spec.description && (
        <p id={hint} className="text-xs text-muted">
          {spec.description}
        </p>
      )}
      {error && (
        <p id={err} className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const asString = (v: unknown) => (typeof v === "string" ? v : "");

function NumberField({ spec, value, onChange }: FieldProps<"number">) {
  const [draft, setDraft] = useState(String(value ?? ""));
  const [seen, setSeen] = useState(value);
  // Follow outside changes such as undo, but not our own commits ("0." stays "0." while typing).
  if (!Object.is(value, seen)) {
    setSeen(value);
    const parsed = parseNumber(draft, spec);
    if (!parsed.ok || parsed.value !== value) setDraft(String(value ?? ""));
  }
  const parsed = parseNumber(draft, spec);
  return (
    <Field spec={spec} error={parsed.ok ? null : parsed.error}>
      {(id, describedBy) => (
        <input
          id={id}
          inputMode={spec.integer ? "numeric" : "decimal"}
          value={draft}
          aria-invalid={!parsed.ok}
          aria-describedby={describedBy}
          onChange={(e) => {
            setDraft(e.target.value);
            const next = parseNumber(e.target.value, spec);
            if (next.ok) onChange(next.value);
          }}
          className={INPUT}
        />
      )}
    </Field>
  );
}

function JsonField({ spec, value, onChange }: FieldProps<"json">) {
  const pretty = (v: unknown) => JSON.stringify(v ?? null, null, 2);
  const [draft, setDraft] = useState(() => pretty(value));
  const [seen, setSeen] = useState(value);
  if (!Object.is(value, seen)) {
    setSeen(value);
    const parsed = parseJson(draft);
    if (!parsed.ok || JSON.stringify(parsed.value) !== JSON.stringify(value))
      setDraft(pretty(value));
  }
  const parsed = parseJson(draft);
  return (
    <Field spec={spec} error={parsed.ok ? null : parsed.error}>
      {(id, describedBy) => (
        <textarea
          id={id}
          rows={6}
          spellCheck={false}
          value={draft}
          aria-invalid={!parsed.ok}
          aria-describedby={describedBy}
          onChange={(e) => {
            setDraft(e.target.value);
            const next = parseJson(e.target.value);
            if (next.ok) onChange(next.value);
          }}
          className={`${INPUT} font-mono text-xs`}
        />
      )}
    </Field>
  );
}

function TagsField({ spec, value, onChange }: FieldProps<"tags">) {
  const items = Array.isArray(value) ? value.map(String) : [];
  const empty = items.some((t) => !t.trim());
  return (
    <Field spec={spec} error={empty ? "Fill in or remove empty entries" : null}>
      {(id, describedBy) => (
        <div className="space-y-2" id={id} role="group" aria-describedby={describedBy}>
          {items.map((item, i) => (
            <div key={i} className="flex gap-2">
              <input
                aria-label={`${spec.label} ${i + 1}`}
                value={item}
                onChange={(e) => onChange(items.map((t, j) => (j === i ? e.target.value : t)))}
                className={INPUT}
              />
              <button
                aria-label={`Remove ${item || `entry ${i + 1}`}`}
                disabled={items.length <= spec.minItems}
                onClick={() => onChange(items.filter((_, j) => j !== i))}
                className="rounded-md px-2 text-muted hover:text-danger disabled:opacity-40"
              >
                <X size={15} aria-hidden />
              </button>
            </div>
          ))}
          <button
            onClick={() => onChange([...items, ""])}
            className="flex items-center gap-1.5 text-sm text-muted hover:text-text"
          >
            <Plus size={14} aria-hidden /> Add
          </button>
        </div>
      )}
    </Field>
  );
}

type Row = [string, string];
const toRows = (v: unknown): Row[] =>
  v && typeof v === "object" ? Object.entries(v).map(([k, val]) => [k, String(val)]) : [];

function KeyValueField({ spec, value, onChange }: FieldProps<"keyvalue">) {
  const [rows, setRows] = useState<Row[]>(() => toRows(value));
  const [seen, setSeen] = useState(value);
  const toObject = (r: Row[]) => Object.fromEntries(r.filter(([k]) => k.trim()));
  if (!Object.is(value, seen)) {
    setSeen(value);
    if (JSON.stringify(toObject(rows)) !== JSON.stringify(value)) setRows(toRows(value));
  }
  const keys = rows.map(([k]) => k.trim()).filter(Boolean);
  const duplicate = keys.length !== new Set(keys).size;
  const update = (next: Row[]) => {
    setRows(next);
    onChange(toObject(next));
  };
  return (
    <Field
      spec={spec}
      error={duplicate ? "Each name can appear only once; the last one wins" : null}
    >
      {(id, describedBy) => (
        <div className="space-y-2" id={id} role="group" aria-describedby={describedBy}>
          {rows.map(([k, v], i) => (
            <div key={i} className="flex gap-2">
              <input
                aria-label={`Name ${i + 1}`}
                placeholder="Name"
                value={k}
                onChange={(e) => update(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))}
                className={INPUT}
              />
              <input
                aria-label={`Value ${i + 1}`}
                placeholder="Value"
                value={v}
                onChange={(e) => update(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))}
                className={INPUT}
              />
              <button
                aria-label={`Remove ${k || `row ${i + 1}`}`}
                onClick={() => update(rows.filter((_, j) => j !== i))}
                className="rounded-md px-2 text-muted hover:text-danger"
              >
                <X size={15} aria-hidden />
              </button>
            </div>
          ))}
          <button
            onClick={() => setRows([...rows, ["", ""]])}
            className="flex items-center gap-1.5 text-sm text-muted hover:text-text"
          >
            <Plus size={14} aria-hidden /> Add
          </button>
        </div>
      )}
    </Field>
  );
}

function ConfigField({
  spec,
  value,
  onChange,
}: {
  spec: FieldSpec;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  switch (spec.kind) {
    case "number":
      return <NumberField spec={spec} value={value} onChange={onChange} />;
    case "json":
      return <JsonField spec={spec} value={value} onChange={onChange} />;
    case "tags":
      return <TagsField spec={spec} value={value} onChange={onChange} />;
    case "keyvalue":
      return <KeyValueField spec={spec} value={value} onChange={onChange} />;
    case "boolean":
      return (
        <label className="flex items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
            className="size-4 accent-[var(--accent)]"
          />
          {spec.label}
        </label>
      );
    case "select":
      return (
        <Field spec={spec}>
          {(id, describedBy) => (
            <select
              id={id}
              aria-describedby={describedBy}
              value={asString(value)}
              onChange={(e) => onChange(e.target.value)}
              className={INPUT}
            >
              {spec.options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          )}
        </Field>
      );
    case "file":
      return (
        <FileField
          label={spec.label}
          value={typeof value === "string" && value ? value : null}
          onChange={onChange}
        />
      );
    case "textarea":
    case "text":
      return (
        <Field spec={spec}>
          {(id, describedBy) =>
            spec.kind === "textarea" ? (
              <textarea
                id={id}
                rows={5}
                aria-describedby={describedBy}
                value={asString(value)}
                onChange={(e) => onChange(e.target.value)}
                className={INPUT}
              />
            ) : (
              <input
                id={id}
                aria-describedby={describedBy}
                value={asString(value)}
                onChange={(e) => onChange(e.target.value)}
                className={INPUT}
              />
            )
          }
        </Field>
      );
  }
}

const OTHER_MODEL = "__other__";

/** The Provider field, saying which providers still need a key. */
function ProviderField({
  spec,
  providers,
  value,
  onChange,
}: {
  spec: FieldSpec;
  providers: ProviderInfo[];
  value: string;
  onChange: (provider: ProviderInfo) => void;
}) {
  const current = providers.find((p) => p.name === value);
  return (
    <Field spec={spec}>
      {(id) => (
        <>
          <select
            id={id}
            value={value}
            aria-describedby={current?.configured === false ? `${id}-setup` : undefined}
            onChange={(e) => {
              const next = providers.find((p) => p.name === e.target.value);
              if (next) onChange(next);
            }}
            className={INPUT}
          >
            {providers.map((p) => (
              <option key={p.name} value={p.name}>
                {p.configured ? p.label : `${p.label} (not set up)`}
              </option>
            ))}
          </select>
          {current && !current.configured && (
            <p id={`${id}-setup`} className="text-xs text-danger">
              Not set up yet. {current.setupHint}, then restart the API.
            </p>
          )}
        </>
      )}
    </Field>
  );
}

/** The Model field: the provider's chat models, or any name typed under "Other model". */
function ModelField({
  spec,
  provider,
  value,
  onChange,
}: {
  spec: FieldSpec;
  provider: ProviderInfo | undefined;
  value: string;
  onChange: (model: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  const models = provider?.configured ? provider.models : [];
  const listed = models.includes(value);
  const showInput = models.length === 0 || typing || !listed;
  return (
    <Field spec={spec}>
      {(id, describedBy) => (
        <>
          {models.length > 0 && (
            <select
              id={id}
              value={showInput ? OTHER_MODEL : value}
              onChange={(e) => {
                if (e.target.value === OTHER_MODEL) return setTyping(true);
                setTyping(false);
                onChange(e.target.value);
              }}
              className={INPUT}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m === provider?.defaultModel ? `${m} (recommended)` : m}
                </option>
              ))}
              <option value={OTHER_MODEL}>Other model…</option>
            </select>
          )}
          {showInput && (
            <input
              id={models.length > 0 ? undefined : id}
              aria-label={models.length > 0 ? "Model name" : undefined}
              aria-describedby={describedBy}
              value={value}
              placeholder={provider?.defaultModel}
              spellCheck={false}
              onChange={(e) => onChange(e.target.value)}
              className={INPUT}
            />
          )}
        </>
      )}
    </Field>
  );
}

/** How the engine runs this node: attempts, timeout and caching. */
function RunSettings({ id }: { id: string }) {
  const data = useEditor((s) => {
    const node = s.nodes.find((n) => n.id === id);
    return node?.type === "flow" ? node.data : undefined;
  });
  const updateSettings = useEditor((s) => s.updateSettings);
  const nodeType = data ? getNodeType(data.nodeType) : undefined;
  if (!data || !nodeType || nodeType.container) return null;
  const settings = { ...nodeType.defaultSettings, ...data.settings };
  const attemptsId = `${id}-attempts`;
  const timeoutId = `${id}-timeout`;
  return (
    <details className="border-t border-line px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">Run settings</summary>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label htmlFor={attemptsId} className="space-y-1 text-sm">
          <span className="block">Attempts</span>
          <select
            id={attemptsId}
            value={settings.maxAttempts}
            onChange={(e) => updateSettings(id, { maxAttempts: Number(e.target.value) })}
            className={INPUT}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={timeoutId} className="space-y-1 text-sm">
          <span className="block">Timeout (seconds)</span>
          <select
            id={timeoutId}
            value={settings.timeoutSeconds}
            onChange={(e) => updateSettings(id, { timeoutSeconds: Number(e.target.value) })}
            className={INPUT}
          >
            {[10, 30, 60, 120, 300, 600].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">
        Retries happen only for temporary errors such as rate limits and timeouts.
      </p>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.cache && nodeType.cacheable}
          disabled={!nodeType.cacheable}
          onChange={(e) => updateSettings(id, { cache: e.target.checked })}
          className="mt-0.5 size-4 accent-[var(--accent)]"
        />
        <span>
          Cache results
          <span className="block text-xs text-muted">
            {nodeType.cacheable
              ? "Reuse the output when the config and inputs match an earlier run."
              : "This node has side effects, so it always runs."}
          </span>
        </span>
      </label>
    </details>
  );
}

function NodeSettings({ id }: { id: string }) {
  const data = useEditor((s) => {
    const node = s.nodes.find((n) => n.id === id);
    return node?.type === "flow" ? node.data : undefined;
  });
  const updateConfig = useEditor((s) => s.updateConfig);
  const deleteSelection = useEditor((s) => s.deleteSelection);
  const nodeType = data ? getNodeType(data.nodeType) : undefined;
  const fields = useMemo(() => (nodeType ? describeFields(nodeType.configSchema) : []), [nodeType]);
  const usesProvider = fields.some((f) => f.key === "provider");
  const providers = useProviders();
  if (!data || !nodeType) return null;
  // Without the list (API down or still loading) the plain fields from the schema still work.
  const providerList = usesProvider ? providers.data : undefined;
  // Older flows may lack keys added later; the engine uses the defaults for them, so show those.
  const config = { ...nodeType.defaultConfig, ...data.config };
  const Icon = ICONS[nodeType.icon] ?? FALLBACK_ICON;
  return (
    <>
      <header className="flex items-start gap-3 border-b border-line p-4">
        <Icon
          size={20}
          style={{ color: categoryColor(nodeType.category) }}
          aria-hidden
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <h2 className="font-medium">{nodeType.label}</h2>
          <p className="text-sm text-muted">{nodeType.description}</p>
        </div>
      </header>
      <div className="space-y-5 p-4">
        {fields.length === 0 && <p className="text-sm text-muted">This node has no settings.</p>}
        {fields.map((spec) => {
          if (providerList && spec.key === "provider")
            return (
              <ProviderField
                key={spec.key}
                spec={spec}
                providers={providerList}
                value={asString(config.provider)}
                onChange={(p) =>
                  updateConfig(id, "provider", p.name, {
                    model: modelFor(p, asString(config.model)),
                  })
                }
              />
            );
          if (providerList && spec.key === "model")
            return (
              <ModelField
                // A new provider starts with its own list rather than a half-typed name.
                key={`model:${asString(config.provider)}`}
                spec={spec}
                provider={providerList.find((p) => p.name === config.provider)}
                value={asString(config.model)}
                onChange={(model) => updateConfig(id, "model", model)}
              />
            );
          return (
            <ConfigField
              key={spec.key}
              spec={spec}
              value={config[spec.key]}
              onChange={(value) => updateConfig(id, spec.key, value)}
            />
          );
        })}
      </div>
      <RunSettings id={id} />
      <div className="border-t border-line p-4">
        <button
          onClick={deleteSelection}
          className="flex items-center gap-2 text-sm text-muted hover:text-danger"
        >
          <Trash2 size={15} aria-hidden /> Delete node
        </button>
      </div>
    </>
  );
}

/** Settings for the one selected node. Hidden when zero or several are selected. */
export function SettingsPanel() {
  const selectedId = useEditor((s) => {
    let id: string | null = null;
    for (const n of s.nodes) {
      if (!n.selected) continue;
      if (id !== null || n.type !== "flow") return null;
      id = n.id;
    }
    return id;
  });
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence initial={false}>
        {selectedId && (
          <motion.aside
            key="settings"
            aria-label="Node settings"
            initial={{ x: 48, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 48, opacity: 0, transition: { duration: 0.12 } }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="w-80 shrink-0 overflow-y-auto border-l border-line bg-surface"
          >
            <NodeSettings key={selectedId} id={selectedId} />
          </motion.aside>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
