'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** One stream per business, shared by everything on the page: browsers allow only six connections per site. */
const shared = new Map();

function subscribe(basePath, listener) {
  let s = shared.get(basePath);
  if (!s) {
    s = { listeners: new Set() };
    s.connect = () => { // also runs when the tab is hidden or shown again
      s.source?.close();
      s.source = undefined;
      if (document.hidden) return;
      s.source = new EventSource(`/api/v1${basePath}/events`);
      s.source.addEventListener('changed', () => { for (const l of s.listeners) l(); });
    };
    shared.set(basePath, s);
    document.addEventListener('visibilitychange', s.connect);
    s.connect();
  }
  s.listeners.add(listener);
  return () => {
    s.listeners.delete(listener);
    if (s.listeners.size) return;
    document.removeEventListener('visibilitychange', s.connect);
    s.source?.close();
    shared.delete(basePath);
  };
}

/**
 * Call `onChange` now and whenever something changes in this business. The server only says that something changed;
 * the data is re-read through the normal API.
 */
export function useBusinessEvents(basePath, onChange) {
  const callback = useRef(onChange);
  useEffect(() => { callback.current = onChange; });
  useEffect(() => {
    let timer;
    const unsubscribe = subscribe(basePath, () => { clearTimeout(timer); timer = setTimeout(() => callback.current(), 100); });
    callback.current();
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [basePath]);
}

export function WorkerNotice({ basePath }) {
  const [offline, setOffline] = useState(false);
  useBusinessEvents(basePath, () => { api(`${basePath}/agents`).then((r) => setOffline(!r.data.workerOnline), () => {}); });
  if (!offline) return null;
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs">
      The background worker is not running, so work will wait in the queue. Start it with <code>npm run dev:worker</code>.
    </div>
  );
}
