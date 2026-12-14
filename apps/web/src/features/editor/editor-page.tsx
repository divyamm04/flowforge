"use client";

import type { Flow } from "@flowforge/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import {
  Activity,
  Clapperboard,
  Copy,
  Frame,
  Grid3x3,
  Keyboard,
  LayoutDashboard,
  Maximize,
  Play,
  Redo2,
  Save,
  SunMoon,
  Ungroup,
  Undo2,
  List,
} from "lucide-react";
import { toggleFpsMeter } from "@/features/run/fps-meter";
import { stressTestFlow } from "@/features/run/stress";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toggleTheme } from "@/components/theme";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { isDirty, useEditor } from "@/stores/editor";
import { useRouter } from "next/navigation";
import { Canvas } from "./canvas";
import { CommandPalette, type PaletteAction } from "./command-palette";
import { NodeLibrary } from "./node-library";
import { useProviders } from "./providers";
import { cancelRun, followRun, resetRun, simulateRun, startRun } from "./runner";
import { Inspector } from "@/features/run/inspector";
import { useRun } from "@/stores/run";
import { FlowSaver } from "./saver";
import { SettingsPanel } from "./settings-panel";
import { ShortcutsDialog } from "./shortcuts";
import { Toolbar } from "./toolbar";
import { useAutoLayout } from "./use-auto-layout";
import {
  duplicateSelection,
  groupSelection,
  ungroupSelection,
  useEditorKeys,
} from "./use-editor-keys";

function Editor({ flow }: { flow: Flow }) {
  const client = useQueryClient();
  const router = useRouter();
  const { getViewport, screenToFlowPosition, fitView } = useReactFlow();
  const autoLayout = useAutoLayout();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const shortcutsRef = useRef<HTMLDialogElement>(null);

  const [saver] = useState(
    () =>
      new FlowSaver(
        flow.id,
        (update) => api.saveFlow(flow.id, update),
        getViewport,
        (checkpoint) => {
          if (checkpoint) notify("Checkpoint saved");
          void client.invalidateQueries({ queryKey: ["flows"] });
        },
      ),
  );
  const status = useSyncExternalStore(saver.subscribe, saver.getStatus, saver.getStatus);

  useEffect(() => {
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.revision !== prev.revision && isDirty(s)) saver.schedule();
    });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirty(useEditor.getState()) || saver.busy) event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", beforeUnload);
      saver.dispose();
    };
  }, [saver]);

  const addAtCenter = (type: string) => {
    const rect = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (!rect) return;
    // Cascade, so nodes added one after another do not hide each other.
    const offset = (useEditor.getState().nodes.length % 8) * 32;
    useEditor.getState().addNode(
      type,
      screenToFlowPosition({
        x: rect.x + rect.width / 2 - 120 + offset,
        y: rect.y + rect.height / 3 + offset,
      }),
    );
  };

  // A run reads the flow the server has, so unsaved edits are saved first.
  const run = useCallback(async () => {
    if (await saver.flush()) return startRun(flow.id);
    if (saver.status === "conflict")
      notify("Changed in another tab. Reload before running.", "error");
    else if (!useEditor.getState().name.trim()) notify("Name the flow before running it", "error");
    else notify("Could not save the latest changes, so the run did not start", "error");
  }, [saver, flow.id]);
  useEffect(() => resetRun, []);

  // A re-run reads the saved flow too, so an edited prompt is saved before it runs.
  const rerun = useCallback(
    async (nodeId: string, downstream: boolean) => {
      const { runId } = useRun.getState();
      if (!runId) return;
      if (!(await saver.flush())) {
        notify("Could not save the latest changes, so nothing ran", "error");
        return;
      }
      try {
        followRun((await api.rerun(runId, nodeId, downstream)).runId);
      } catch (error) {
        notify(error instanceof ApiError ? error.message : "Could not re-run the node", "error");
      }
    },
    [saver],
  );

  // New AI nodes start on the first provider that is set up, rather than one that is not.
  const providers = useProviders();
  useEffect(() => {
    const ready = providers.data?.find((p) => p.configured);
    useEditor
      .getState()
      .setNewNodeConfig(ready ? { provider: ready.name, model: ready.defaultModel } : {});
  }, [providers.data]);

  const save = () => void saver.save(true);
  const layout = () => void autoLayout();
  const openShortcuts = () => shortcutsRef.current?.showModal();
  useEditorKeys({
    save,
    layout,
    run: () => void run(),
    openPalette: () => setPaletteOpen(true),
    openShortcuts,
  });

  const actions = useMemo<PaletteAction[]>(
    () => [
      {
        id: "run",
        label: "Run the flow",
        icon: Play,
        shortcut: "Ctrl+Enter",
        run: () => void run(),
      },
      {
        id: "save",
        label: "Save a checkpoint",
        icon: Save,
        shortcut: "Ctrl+S",
        run: () => void saver.save(true),
      },
      {
        id: "undo",
        label: "Undo",
        icon: Undo2,
        shortcut: "Ctrl+Z",
        run: () => useEditor.getState().undo(),
      },
      {
        id: "redo",
        label: "Redo",
        icon: Redo2,
        shortcut: "Ctrl+Shift+Z",
        run: () => useEditor.getState().redo(),
      },
      {
        id: "layout",
        label: "Auto-layout",
        icon: LayoutDashboard,
        shortcut: "Shift+L",
        run: () => void autoLayout(),
      },
      {
        id: "fit",
        label: "Fit the flow to the screen",
        icon: Maximize,
        run: () => void fitView({ padding: 0.15, duration: 300 }),
      },
      {
        id: "duplicate",
        label: "Duplicate selection",
        icon: Copy,
        shortcut: "Ctrl+D",
        run: duplicateSelection,
      },
      {
        id: "group",
        label: "Group selection in a frame",
        icon: Frame,
        shortcut: "Ctrl+G",
        run: groupSelection,
      },
      {
        id: "ungroup",
        label: "Remove selected frame",
        icon: Ungroup,
        shortcut: "Ctrl+Shift+G",
        run: ungroupSelection,
      },
      { id: "theme", label: "Toggle light and dark theme", icon: SunMoon, run: toggleTheme },
      {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        icon: Keyboard,
        shortcut: "?",
        run: () => shortcutsRef.current?.showModal(),
      },
      { id: "flows", label: "Go to all flows", icon: List, run: () => router.push("/flows") },
      {
        id: "preview",
        label: "Preview a run (simulated, no model calls)",
        icon: Clapperboard,
        run: simulateRun,
      },
      { id: "fps", label: "Show or hide the FPS meter", icon: Activity, run: toggleFpsMeter },
      {
        id: "stress",
        label: "Create a 100-node stress test flow",
        icon: Grid3x3,
        run: () => {
          const ready = providers.data?.find((p) => p.configured);
          const doc = stressTestFlow(
            ready ? { provider: ready.name, model: ready.defaultModel } : null,
          );
          api
            .createFlow(doc)
            .then((created) => router.push(`/flows/${created.id}`))
            .catch(() => notify("Could not create the stress test flow", "error"));
        },
      },
    ],
    [saver, autoLayout, fitView, router, run, providers.data],
  );

  return (
    <div className="flex h-dvh flex-col">
      <Toolbar
        flowId={flow.id}
        limits={flow.limits}
        status={status}
        onSave={save}
        onLayout={layout}
        onPalette={() => setPaletteOpen(true)}
        onShortcuts={openShortcuts}
        onRun={() => void run()}
        onStop={cancelRun}
      />
      <div className="flex min-h-0 flex-1">
        <NodeLibrary onAdd={addAtCenter} />
        <Canvas initialViewport={flow.viewport}>
          <Inspector onRerun={(nodeId, downstream) => void rerun(nodeId, downstream)} />
        </Canvas>
        <SettingsPanel />
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        actions={actions}
        onAddNode={addAtCenter}
      />
      <ShortcutsDialog ref={shortcutsRef} />
    </div>
  );
}

function Loaded({ flow }: { flow: Flow }) {
  // The store is filled before the canvas first renders, so it never shows another flow.
  const [initial] = useState(() => {
    useEditor.getState().load(flow);
    return flow;
  });
  return (
    <ReactFlowProvider>
      <Editor flow={initial} />
    </ReactFlowProvider>
  );
}

export function EditorPage({ flowId }: { flowId: string }) {
  // Always refetch on mount: a cached copy would carry a stale version and fail to save.
  const flow = useQuery({
    queryKey: ["flow", flowId],
    queryFn: () => api.getFlow(flowId),
    gcTime: 0,
    staleTime: Infinity,
  });
  if (flow.data) return <Loaded flow={flow.data} />;
  return (
    <main className="grid h-dvh place-items-center px-4 text-muted">
      {flow.isError ? (
        <div role="alert" className="text-center">
          <p>
            {flow.error instanceof ApiError && flow.error.status === 404
              ? "This flow does not exist. It may have been deleted."
              : "Could not load this flow. Check that the API is running."}
          </p>
          <Link href="/flows" className="mt-3 inline-block text-text underline">
            Back to all flows
          </Link>
        </div>
      ) : (
        <p>Loading flow…</p>
      )}
    </main>
  );
}
