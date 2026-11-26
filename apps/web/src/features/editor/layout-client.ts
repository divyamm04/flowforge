import type { ElkNode } from "elkjs/lib/elk-api";

type Reply = { id: number; graph?: ElkNode; error?: string };

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, { resolve: (g: ElkNode) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const { id, graph, error } = event.data;
    const request = pending.get(id);
    pending.delete(id);
    if (graph) request?.resolve(graph);
    else request?.reject(new Error(error ?? "Layout failed"));
  };
  worker.onerror = (event) => {
    for (const request of pending.values()) request.reject(new Error(event.message));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Runs ELK in a web worker, so a large layout never blocks the UI thread. */
export function layoutInWorker(graph: ElkNode): Promise<ElkNode> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, graph });
  });
}
