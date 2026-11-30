export type RecordingJobsRefreshCoordinator<T> = {
  refresh: () => Promise<T>;
};

export function createRecordingJobsRefreshCoordinator<T>(
  load: () => Promise<T>,
  apply: (snapshot: T) => void,
): RecordingJobsRefreshCoordinator<T> {
  let dirty = false;
  let running: Promise<T> | undefined;

  async function drain() {
    let latest!: T;
    do {
      dirty = false;
      latest = await load();
      apply(latest);
    } while (dirty);
    return latest;
  }

  return {
    refresh() {
      dirty = true;
      if (!running) {
        const pending = drain();
        const tracked = pending.finally(() => {
          if (running === tracked) running = undefined;
        });
        running = tracked;
      }
      return running;
    },
  };
}

type RecordingJobsLifecycleOptions = {
  refresh: () => Promise<unknown>;
  subscribeFailed: () => void;
  subscribe: (handler: () => void) => Promise<() => void>;
};

export function startRecordingJobsLifecycle({
  refresh,
  subscribeFailed,
  subscribe,
}: RecordingJobsLifecycleOptions) {
  let active = true;
  let unlisten: (() => void) | undefined;
  // The queue owner displays read failures for both event and manual refreshes.
  const refreshIfActive = () => active ? refresh().catch(() => {}) : undefined;

  const settled = (async () => {
    try {
      unlisten = await subscribe(refreshIfActive);
    } catch {
      if (active) subscribeFailed();
      return;
    }
    if (active) await refreshIfActive();
    else unlisten();
  })();

  return {
    dispose() {
      active = false;
      unlisten?.();
      unlisten = undefined;
    },
    settled,
  };
}
