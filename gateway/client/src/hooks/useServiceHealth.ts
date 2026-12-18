import { useEffect, useState } from 'react';

/** How often the setup page asks if the app is up, while the page is open and the app is not. */
export const HEALTH_POLL_MS = 3000;

/** After this long with no answer, the setup page shows how to read the app's logs. */
export const SLOW_START_MS = 2 * 60 * 1000;

export type ServiceHealth = 'checking' | 'waiting' | 'running';

/**
 * Ask whether one service answers. A failed call counts as "not up".
 *
 * @complexity O(1)
 */
async function _isUp(name: string): Promise<boolean> {
  try {
    const res = await fetch(`/services/${encodeURIComponent(name)}/health`);
    return res.ok && (await res.json()).up === true;
  } catch {
    return false;
  }
}

/**
 * Ask the node every HEALTH_POLL_MS whether all the named services answer, while the
 * page is open. The next check starts only after the last one ends, so slow checks never
 * pile up. Checking stops when all answer, and when you leave the page. `slow` turns true
 * after SLOW_START_MS of waiting. With no names (null), nothing is checked.
 *
 * @complexity O(n) requests per check, where n is the number of names
 */
export function useServiceHealth(names: string[] | null): { status: ServiceHealth; slow: boolean } {
  const [status, setStatus] = useState<ServiceHealth>('checking');
  const [slow, setSlow] = useState(false);
  const key = names?.join(',') ?? '';

  useEffect(() => {
    if (!key) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slowTimer = setTimeout(() => setSlow(true), SLOW_START_MS);

    async function check() {
      const answers = await Promise.all(key.split(',').map(_isUp));

      if (stopped) return;

      if (answers.every(Boolean)) {
        setStatus('running');
        setSlow(false);
        clearTimeout(slowTimer);
        return;
      }

      setStatus('waiting');
      timer = setTimeout(check, HEALTH_POLL_MS);
    }

    check();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
  }, [key]);

  return { status, slow };
}
