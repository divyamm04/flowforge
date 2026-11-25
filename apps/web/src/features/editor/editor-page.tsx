"use client";

import type { Flow } from "@flowforge/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { notify } from "@/components/toasts";
import { ApiError, api } from "@/lib/api";
import { toUpdate } from "@/stores/document";
import { useEditor } from "@/stores/editor";
import { Canvas } from "./canvas";
import { NodeLibrary } from "./node-library";
import { Toolbar } from "./toolbar";

function Editor({ flow }: { flow: Flow }) {
  const client = useQueryClient();
  const { getViewport, screenToFlowPosition } = useReactFlow();
  const addNode = useEditor((s) => s.addNode);

  const save = useMutation({
    mutationFn: async () => {
      const state = useEditor.getState();
      const saved = await api.saveFlow(flow.id, toUpdate(state, getViewport()));
      return { saved, revision: state.revision };
    },
    onSuccess: ({ saved, revision }) => {
      // Ignore a save that finishes after the user moved on to another flow.
      if (useEditor.getState().flowId === flow.id)
        useEditor.getState().markSaved(saved.version, revision);
      void client.invalidateQueries({ queryKey: ["flows"] });
    },
    onError: (e) =>
      notify(
        e instanceof ApiError && e.status === 409
          ? "Not saved. This flow was changed in another tab, so reload to get the latest."
          : `Not saved. ${e.message}`,
        "error",
      ),
  });

  const saveNow = () => {
    const { revision, savedRevision, name } = useEditor.getState();
    if (!save.isPending && revision !== savedRevision && name.trim()) save.mutate();
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveNow();
    }
  });

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => onKeyDown(event);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      const { revision, savedRevision } = useEditor.getState();
      if (revision !== savedRevision) event.preventDefault();
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, []);

  const addAtCenter = (type: string) => {
    const rect = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (!rect) return;
    // Cascade, so nodes added one after another do not hide each other.
    const offset = (useEditor.getState().nodes.length % 8) * 32;
    addNode(
      type,
      screenToFlowPosition({
        x: rect.x + rect.width / 2 - 120 + offset,
        y: rect.y + rect.height / 3 + offset,
      }),
    );
  };

  return (
    <div className="flex h-dvh flex-col">
      <Toolbar saving={save.isPending} onSave={saveNow} />
      <div className="flex min-h-0 flex-1">
        <NodeLibrary onAdd={addAtCenter} />
        <Canvas initialViewport={flow.viewport} />
      </div>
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
    <main className="grid h-dvh place-items-center text-muted">
      {flow.isError ? (
        <div role="alert" className="text-center">
          <p>
            {flow.error instanceof ApiError && flow.error.status === 404
              ? "This flow does not exist. It may have been deleted."
              : "Could not load this flow. Check that the API is running."}
          </p>
          <Link href="/" className="mt-3 inline-block text-text underline">
            Back to all flows
          </Link>
        </div>
      ) : (
        <p>Loading flow…</p>
      )}
    </main>
  );
}
