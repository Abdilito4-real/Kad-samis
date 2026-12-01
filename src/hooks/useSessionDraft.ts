"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

interface StoredFileDraft {
  key: string;
  files: File[];
}

const DRAFT_DATABASE = "kadsamis-session-drafts";
const DRAFT_STORE = "files";
const unsavedChangeGuards = new Set<symbol>();

export function confirmUnsavedChanges(): boolean {
  return unsavedChangeGuards.size === 0 ||
    window.confirm("You have unsaved changes. Leave this page? Your draft is saved for this browser tab.");
}

function openDraftDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DRAFT_DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DRAFT_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open local draft storage"));
  });
}

function getFileDraftKey(key: string): string {
  const tabKey = "kadsamis:session-draft-tab-id";
  let tabId = window.sessionStorage.getItem(tabKey);
  if (!tabId) {
    tabId = window.crypto.randomUUID();
    window.sessionStorage.setItem(tabKey, tabId);
  }
  return `${tabId}:${key}`;
}

async function readFileDraft(key: string): Promise<File[]> {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(DRAFT_STORE, "readonly").objectStore(DRAFT_STORE).get(key);
    request.onsuccess = () => {
      database.close();
      resolve((request.result as StoredFileDraft | undefined)?.files ?? []);
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Unable to restore draft attachments"));
    };
  });
}

async function writeFileDraft(key: string, files: File[]): Promise<void> {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DRAFT_STORE, "readwrite");
    transaction.objectStore(DRAFT_STORE).put({ key, files } satisfies StoredFileDraft);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Unable to save draft attachments"));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Unable to save draft attachments"));
    };
  });
}

async function deleteFileDraft(key: string): Promise<void> {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DRAFT_STORE, "readwrite");
    transaction.objectStore(DRAFT_STORE).delete(key);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Unable to clear draft attachments"));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Unable to clear draft attachments"));
    };
  });
}

export function useSessionDraft<T>(
  key: string,
  initialValue: T,
): [T, Dispatch<SetStateAction<T>>, () => void, boolean] {
  const initialValueRef = useRef(initialValue);
  const [value, setValueState] = useState(initialValue);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const clearedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    clearedKeyRef.current = null;
    let restoredValue = initialValueRef.current;
    try {
      const saved = window.sessionStorage.getItem(key);
      if (saved !== null) restoredValue = JSON.parse(saved) as T;
    } catch (error) {
      console.warn("Unable to restore saved form state", error);
      try {
        window.sessionStorage.removeItem(key);
      } catch (storageError) {
        console.warn("Unable to remove invalid saved form state", storageError);
      }
    }
    setValueState(restoredValue);
    setLoadedKey(key);
  }, [key]);

  useEffect(() => {
    if (loadedKey !== key || clearedKeyRef.current === key) return;
    try {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn("Unable to save form state for this browser session", error);
    }
  }, [key, loadedKey, value]);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>((nextValue) => {
    clearedKeyRef.current = null;
    setValueState(nextValue);
  }, []);

  const clear = useCallback(() => {
    clearedKeyRef.current = key;
    setValueState(initialValueRef.current);
    try {
      window.sessionStorage.removeItem(key);
    } catch (error) {
      console.warn("Unable to clear saved form state", error);
    }
  }, [key]);

  return [value, setValue, clear, loadedKey === key];
}

export function useSessionFiles(key: string): [File[], Dispatch<SetStateAction<File[]>>, () => void, boolean] {
  const [files, setFilesState] = useState<File[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const clearedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    clearedKeyRef.current = null;
    setLoadedKey(null);
    let fileKey: string;
    try {
      fileKey = getFileDraftKey(key);
    } catch (error) {
      console.warn("Unable to identify this tab's draft attachment storage", error);
      setFilesState([]);
      setLoadedKey(key);
      return () => {
        cancelled = true;
      };
    }
    void readFileDraft(fileKey).then((savedFiles) => {
      if (cancelled) return;
      setFilesState(savedFiles);
      setLoadedKey(key);
    }).catch((error: unknown) => {
      console.warn("Unable to restore draft attachments", error);
      if (!cancelled) {
        setFilesState([]);
        setLoadedKey(key);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  useEffect(() => {
    if (loadedKey !== key || clearedKeyRef.current === key) return;
    let fileKey: string;
    try {
      fileKey = getFileDraftKey(key);
    } catch (error) {
      console.warn("Unable to identify this tab's draft attachment storage", error);
      return;
    }
    void writeFileDraft(fileKey, files).catch((error: unknown) => {
      console.warn("Unable to save draft attachments", error);
    });
  }, [files, key, loadedKey]);

  const setFiles = useCallback<Dispatch<SetStateAction<File[]>>>((nextFiles) => {
    clearedKeyRef.current = null;
    setFilesState(nextFiles);
  }, []);

  const clear = useCallback(() => {
    clearedKeyRef.current = key;
    setFilesState([]);
    try {
      void deleteFileDraft(getFileDraftKey(key)).catch((error: unknown) => {
        console.warn("Unable to clear draft attachments", error);
      });
    } catch (error) {
      console.warn("Unable to identify this tab's draft attachment storage", error);
    }
  }, [key]);

  return [files, setFiles, clear, loadedKey === key];
}

export function useUnsavedChanges(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty) return;

    const guard = Symbol("unsaved-change");
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    const handleInternalNavigation = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = event.composedPath().find(
        (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.matches("a[href]")
      );
      if (!anchor || (anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;

      const destination = new URL(anchor.href, window.location.href);
      if (destination.href === window.location.href) return;
      if (!confirmUnsavedChanges()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    unsavedChangeGuards.add(guard);
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("click", handleInternalNavigation, true);
    return () => {
      unsavedChangeGuards.delete(guard);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("click", handleInternalNavigation, true);
    };
  }, [isDirty]);
}
