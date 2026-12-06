"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { notify } from "@/components/toasts";
import { useEditor } from "@/stores/editor";
import { CLIP_MARKER, copySelection, instantiate, parseClip } from "./graph";

export interface EditorActions {
  save: () => void;
  layout: () => void;
  run: () => void;
  openPalette: () => void;
  openShortcuts: () => void;
}

const PASTE_OFFSET = 40;

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/** A modal is open, so canvas shortcuts must not act on what is behind it. */
const modalOpen = () => document.querySelector("dialog[open], [cmdk-dialog]") !== null;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function duplicateSelection() {
  const { nodes, edges, paste } = useEditor.getState();
  const clip = copySelection(nodes, edges);
  if (clip) paste(instantiate(clip, PASTE_OFFSET, nodes));
}

export function groupSelection() {
  if (!useEditor.getState().group()) notify("Select top-level nodes to group them");
}

export function ungroupSelection() {
  if (!useEditor.getState().ungroup()) notify("Select a frame to remove it");
}

export function useEditorKeys(actions: EditorActions) {
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "k") {
      e.preventDefault();
      actions.openPalette();
      return;
    }
    if (mod && key === "s") {
      e.preventDefault();
      actions.save();
      return;
    }
    // Works while typing too, so a prompt can be tried without leaving the field.
    if (mod && key === "enter" && !modalOpen()) {
      e.preventDefault();
      actions.run();
      return;
    }
    if (isEditable(e.target) || modalOpen()) return;
    const store = useEditor.getState();
    const handled = (() => {
      if (mod && key === "z") return (e.shiftKey ? store.redo() : store.undo(), true);
      if (mod && key === "y") return (store.redo(), true);
      if (mod && key === "d") return (duplicateSelection(), true);
      if (mod && key === "a")
        return (
          store.onNodesChange(
            store.nodes.map((n) => ({ type: "select", id: n.id, selected: true })),
          ),
          true
        );
      if (mod && key === "g") return (e.shiftKey ? ungroupSelection() : groupSelection(), true);
      if (!mod && (key === "delete" || key === "backspace")) return (store.deleteSelection(), true);
      if (!mod && e.shiftKey && key === "l") return (actions.layout(), true);
      if (e.key === "?") return (actions.openShortcuts(), true);
      return false;
    })();
    if (handled) e.preventDefault();
  });

  const pasteCount = useRef({ count: 0, text: "" });

  const onCopy = useEffectEvent((e: ClipboardEvent, cut: boolean) => {
    if (isEditable(e.target) || modalOpen() || window.getSelection()?.toString()) return;
    const { nodes, edges, deleteSelection } = useEditor.getState();
    const clip = copySelection(nodes, edges);
    if (!clip || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", JSON.stringify({ marker: CLIP_MARKER, ...clip }));
    if (cut) deleteSelection();
    const count = clip.nodes.filter((n) => n.type === "flow").length;
    notify(`${cut ? "Cut" : "Copied"} ${plural(count, "node")}`);
  });

  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    if (isEditable(e.target) || modalOpen()) return;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const clip = parseClip(text);
    if (!clip) return;
    e.preventDefault();
    // Pasting the same clip again cascades instead of stacking on the last copy.
    const last = pasteCount.current;
    last.count = last.text === text ? last.count + 1 : 1;
    last.text = text;
    const { nodes, paste } = useEditor.getState();
    paste(instantiate(clip, PASTE_OFFSET * last.count, nodes));
  });

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => onKeyDown(e);
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    const paste = (e: ClipboardEvent) => onPaste(e);
    window.addEventListener("keydown", keydown);
    document.addEventListener("copy", copy);
    document.addEventListener("cut", cut);
    document.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", keydown);
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", cut);
      document.removeEventListener("paste", paste);
    };
  }, []);
}
