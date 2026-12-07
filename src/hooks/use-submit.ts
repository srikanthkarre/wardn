import { useRef, useState } from 'react';

/**
 * Runs a form action once at a time. `action` returns an error message, or nothing on success.
 * On success the form stays in its loading state (callers navigate away), so it can't be sent twice.
 */
export function useSubmit() {
  const busy = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<string | void>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setLoading(true);
    let message: string | void;
    try {
      message = await action();
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    if (message) {
      busy.current = false;
      setLoading(false);
      setError(message);
    }
  };

  /** Re-enable the form after a success that stays on the same screen. */
  const done = () => {
    busy.current = false;
    setLoading(false);
  };

  return { run, done, loading, error };
}
