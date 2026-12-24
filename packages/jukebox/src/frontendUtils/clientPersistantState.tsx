import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useState } from "react";
import { useNamedState } from "../hooks/useNamedState";

export function useClientPersistentState<T>(
  defaultValue: T,
  name: string,
  namespace: string,
): [T, Dispatch<SetStateAction<T>>, boolean] {
  const key = `${namespace}.${name}`;
  const [value, setValue] = useNamedState(defaultValue, name);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved !== null) setValue(JSON.parse(saved));
    } catch {
      // Blocked storage or invalid JSON: keep the in-memory default.
    }
    setReady(true);
  }, [key, setValue]);

  const setValueWrap = useCallback(
    (v: SetStateAction<T>) => {
      const val = v instanceof Function ? v(value) : v;
      setValue(val);
      try {
        window.localStorage.setItem(key, JSON.stringify(val));
      } catch {
        // The selection still works for this visit.
      }
    },
    [key, setValue, value],
  );

  return [value, setValueWrap, ready];
}
