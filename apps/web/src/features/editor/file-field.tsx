"use client";

import type { FileInfo } from "@flowforge/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, LoaderCircle, Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { ApiError, api } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown";
const MAX_BYTES = 20_000_000;

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** The uploaded file's details, shared by the settings panel and the node on the canvas. */
export function useFileInfo(id: string | null) {
  return useQuery({
    queryKey: ["file", id],
    queryFn: () => api.getFile(id!),
    enabled: !!id,
    staleTime: Infinity,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** Choose or drop a file. It is uploaded at once, and the node keeps only its id. */
export function FileField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (fileId: string | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const info = useFileInfo(value);
  const missing = info.error instanceof ApiError && info.error.status === 404;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) return setError(`Files can be at most ${MAX_BYTES / 1_000_000} MB`);
    setUploading(file.name);
    try {
      const uploaded = await api.uploadFile(file);
      client.setQueryData<FileInfo>(["file", uploaded.id], uploaded);
      onChange(uploaded.id);
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "Could not upload. Check that the API is running.",
      );
    } finally {
      setUploading(null);
      if (input.current) input.current.value = "";
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void upload(e.dataTransfer.files[0]);
  };

  const choose = () => input.current?.click();
  const file = value && !missing ? info.data : undefined;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input
        ref={input}
        id={id}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      {file ? (
        <div className="rounded-md border border-line bg-bg p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <FileText size={16} aria-hidden className="shrink-0 text-muted" />
            <span className="truncate" title={file.name}>
              {file.name}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {formatSize(file.size)} · {file.chars.toLocaleString()} characters of text
          </p>
          <p className="mt-2 line-clamp-4 text-xs whitespace-pre-line text-muted">{file.preview}</p>
          <div className="mt-3 flex gap-3 text-sm">
            <button onClick={choose} disabled={!!uploading} className="underline">
              Replace
            </button>
            <button
              onClick={() => onChange(null)}
              className="text-muted underline hover:text-danger"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-md border border-dashed p-4 text-center text-sm ${
            dragging ? "border-accent bg-raised" : "border-line"
          }`}
        >
          {uploading ? (
            <p className="flex items-center justify-center gap-2 text-muted" role="status">
              <LoaderCircle
                size={15}
                aria-hidden
                className="animate-spin motion-reduce:animate-none"
              />
              Reading {uploading}…
            </p>
          ) : value && info.isLoading ? (
            <p className="text-muted">Loading…</p>
          ) : (
            <>
              <button
                onClick={choose}
                className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 font-medium hover:bg-raised"
              >
                <Upload size={15} aria-hidden /> Choose a file
              </button>
              <p className="mt-2 text-xs text-muted">or drop it here</p>
            </>
          )}
        </div>
      )}
      <p id={`${id}-hint`} className="text-xs text-muted">
        PDF, Word (.docx), text or Markdown, up to 20 MB. Scanned PDFs have no text to read.
      </p>
      {missing && (
        <p className="text-xs text-danger">This file is no longer stored. Choose it again.</p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
