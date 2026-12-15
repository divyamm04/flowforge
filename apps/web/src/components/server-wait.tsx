"use client";

import { useEffect, useState } from "react";

function Waiting({ className }: { className: string }) {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className={`text-muted ${className}`}>
      <p>Loading…</p>
      {long && (
        <p className="mt-2 text-sm">
          The server is waking up. It sleeps when nobody is using it, so the first visit can take up
          to a minute.
        </p>
      )}
    </div>
  );
}

/**
 * Shown while a first request is slow. Free hosts put the API to sleep when idle, and the
 * first request after that can take about a minute.
 */
export function ServerWaking({
  waiting,
  className = "",
}: {
  waiting: boolean;
  className?: string;
}) {
  return waiting ? <Waiting className={className} /> : null;
}
