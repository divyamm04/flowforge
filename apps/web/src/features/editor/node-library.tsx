"use client";

import { catalog } from "@flowforge/shared";
import { Search } from "lucide-react";
import { useState } from "react";
import { CATEGORIES, categoryColor } from "@/features/nodes/appearance";
import { FALLBACK_ICON, ICONS } from "@/features/nodes/icons";

export const DRAG_MIME = "application/x-flowforge-node";

export function NodeLibrary({ onAdd }: { onAdd: (type: string) => void }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = catalog.nodeTypes.filter((n) =>
    `${n.label} ${n.description}`.toLowerCase().includes(needle),
  );
  return (
    <aside
      aria-label="Node library"
      className="flex w-64 shrink-0 flex-col border-r border-line bg-surface"
    >
      <label className="m-3 flex items-center gap-2 rounded-md border border-line bg-bg px-3 focus-within:border-accent">
        <Search size={15} className="text-muted" aria-hidden />
        <span className="sr-only">Search nodes</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search nodes"
          className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-muted"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {matches.length === 0 && (
          <p className="px-1 text-sm text-muted">
            No nodes match that search. Try a shorter word.
          </p>
        )}
        {CATEGORIES.map(({ id, label }) => {
          const nodes = matches.filter((n) => n.category === id);
          if (nodes.length === 0) return null;
          return (
            <section key={id} className="mb-4">
              <h2 className="px-1 pb-1 text-xs font-medium text-muted">{label}</h2>
              {nodes.map((n) => {
                const Icon = ICONS[n.icon] ?? FALLBACK_ICON;
                return (
                  <button
                    key={n.type}
                    draggable
                    title={n.description}
                    onClick={() => onAdd(n.type)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_MIME, n.type);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-raised"
                  >
                    <Icon size={16} style={{ color: categoryColor(id) }} aria-hidden />
                    {n.label}
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
