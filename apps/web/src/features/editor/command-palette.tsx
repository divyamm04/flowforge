"use client";

import { catalog } from "@flowforge/shared";
import { Command } from "cmdk";
import type { LucideIcon } from "lucide-react";
import { CATEGORIES, categoryColor } from "@/features/nodes/appearance";
import { FALLBACK_ICON, ICONS } from "@/features/nodes/icons";

export interface PaletteAction {
  id: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  actions,
  onAddNode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: PaletteAction[];
  onAddNode: (type: string) => void;
}) {
  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };
  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Command palette">
      <Command.Input placeholder="Search actions and nodes" />
      <Command.List>
        <Command.Empty>Nothing matches. Try a node name such as “LLM”.</Command.Empty>
        <Command.Group heading="Actions">
          {actions.map(({ id, label, icon: Icon, shortcut, run: fn }) => (
            <Command.Item key={id} value={label} onSelect={() => run(fn)}>
              <Icon size={16} aria-hidden className="text-muted" />
              <span className="flex-1">{label}</span>
              {shortcut && <span className="text-xs text-muted">{shortcut}</span>}
            </Command.Item>
          ))}
        </Command.Group>
        {CATEGORIES.map(({ id, label }) => (
          <Command.Group key={id} heading={`Add ${label} node`}>
            {catalog.nodeTypes
              .filter((n) => n.category === id)
              .map((n) => {
                const Icon = ICONS[n.icon] ?? FALLBACK_ICON;
                return (
                  <Command.Item
                    key={n.type}
                    value={`Add ${n.label} ${n.description}`}
                    onSelect={() => run(() => onAddNode(n.type))}
                  >
                    <Icon size={16} aria-hidden style={{ color: categoryColor(id) }} />
                    <span className="flex-1">{n.label}</span>
                    <span className="truncate text-xs text-muted">{n.description}</span>
                  </Command.Item>
                );
              })}
          </Command.Group>
        ))}
      </Command.List>
    </Command.Dialog>
  );
}
