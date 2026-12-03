import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { ExportOptions, ExportProgress } from "../types";

export interface ActiveExportMeta {
  inputPath: string;
  outputPath: string;
  modeLabel: string;
  presetLabel: string;
  width: number;
  height: number;
  estimatedBytes: number;
  outputDuration: number;
}

export interface ExportManagerState {
  isModalOpen: boolean;
  isExporting: boolean;
  isCancelling: boolean;
  progress: ExportProgress | null;
  errorMessage: string | null;
  wasCancelled: boolean;
  isComplete: boolean;
  activeJobMeta: ActiveExportMeta | null;
  openModal: (options?: { preserveFinishedState?: boolean }) => void;
  hideModal: () => void;
  closeModal: () => void;
  dismissFinishedStatus: () => void;
  handleSourceChanged: () => void;
  startExport: (options: ExportOptions, meta: ActiveExportMeta) => Promise<void>;
  cancelExport: () => Promise<void>;
}

/**
 * Manages the export lifecycle across the app so users can minimize the export dialog
 * and switch videos without losing live progress or completion notifications.
 */
export function useExportManager(): ExportManagerState {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [wasCancelled, setWasCancelled] = useState(false);
  const [activeJobMeta, setActiveJobMeta] = useState<ActiveExportMeta | null>(null);

  const activeJobIdRef = useRef(0);
  const isExportingRef = useRef(false);
  const isCancellingRef = useRef(false);
  const isModalOpenRef = useRef(false);

  useEffect(() => {
    isExportingRef.current = isExporting;
  }, [isExporting]);

  useEffect(() => {
    isCancellingRef.current = isCancelling;
  }, [isCancelling]);

  useEffect(() => {
    isModalOpenRef.current = isModalOpen;
  }, [isModalOpen]);

  // Keep Tauri progress listener active for the app lifetime so minimized exports stay synced.
  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let disposed = false;

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      listen<ExportProgress>("export-progress", (event) => {
        if (disposed) return;
        const payload = event.payload;
        setProgress(payload);
        if (payload.finished) {
          isExportingRef.current = false;
          isCancellingRef.current = false;
          setIsExporting(false);
          setIsCancelling(false);
          if (payload.cancelled) {
            setWasCancelled(true);
            setErrorMessage(null);
          } else if (payload.error) {
            setErrorMessage(payload.error);
          }
        }
      })
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlisten = fn;
          }
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  const isComplete = Boolean(progress?.finished && !progress?.error && !progress?.cancelled);

  const clearTransientResult = useCallback(() => {
    setErrorMessage(null);
    setWasCancelled(false);
    setProgress(null);
    setActiveJobMeta(null);
  }, []);

  const openModal = useCallback(
    (options?: { preserveFinishedState?: boolean }) => {
      if (!isExportingRef.current && !options?.preserveFinishedState) {
        clearTransientResult();
      }
      isModalOpenRef.current = true;
      setIsModalOpen(true);
    },
    [clearTransientResult]
  );

  const hideModal = useCallback(() => {
    isModalOpenRef.current = false;
    setIsModalOpen(false);
  }, []);

  const closeModal = useCallback(() => {
    isModalOpenRef.current = false;
    setIsModalOpen(false);
    if (!isExportingRef.current) {
      clearTransientResult();
    }
  }, [clearTransientResult]);

  const dismissFinishedStatus = useCallback(() => {
    if (!isExportingRef.current) {
      clearTransientResult();
    }
  }, [clearTransientResult]);

  const handleSourceChanged = useCallback(() => {
    if (!isExportingRef.current) {
      isModalOpenRef.current = false;
      setIsModalOpen(false);
      clearTransientResult();
    } else if (isModalOpenRef.current) {
      isModalOpenRef.current = false;
      setIsModalOpen(false);
    }
  }, [clearTransientResult]);

  const startExport = useCallback(
    async (options: ExportOptions, meta: ActiveExportMeta) => {
      const jobId = ++activeJobIdRef.current;
      isExportingRef.current = true;
      isCancellingRef.current = false;
      setActiveJobMeta(meta);
      setIsExporting(true);
      setIsCancelling(false);
      setWasCancelled(false);
      setErrorMessage(null);
      setProgress({
        percent: 0,
        current_time: 0,
        total_time: meta.outputDuration,
        fps: 0,
        speed: "0x",
        finished: false,
        cancelled: false,
      });

      try {
        await invoke("export_video", { options });
        if (activeJobIdRef.current !== jobId) return;
        isExportingRef.current = false;
        isCancellingRef.current = false;
        setIsExporting(false);
        setIsCancelling(false);
      } catch (err) {
        if (activeJobIdRef.current !== jobId) return;
        const msg = String(err);
        isExportingRef.current = false;
        isCancellingRef.current = false;
        setIsExporting(false);
        setIsCancelling(false);
        if (msg.toLowerCase().includes("cancelled")) {
          setWasCancelled(true);
          setErrorMessage(null);
        } else {
          setErrorMessage(msg);
        }
      }
    },
    []
  );

  const cancelExport = useCallback(async () => {
    if (!isExportingRef.current || isCancellingRef.current) return;
    isCancellingRef.current = true;
    setIsCancelling(true);
    try {
      await invoke("cancel_export");
    } catch (err) {
      console.error("Failed to cancel export:", err);
      isCancellingRef.current = false;
      setIsCancelling(false);
    }
  }, []);

  return useMemo(
    () => ({
      isModalOpen,
      isExporting,
      isCancelling,
      progress,
      errorMessage,
      wasCancelled,
      isComplete,
      activeJobMeta,
      openModal,
      hideModal,
      closeModal,
      dismissFinishedStatus,
      handleSourceChanged,
      startExport,
      cancelExport,
    }),
    [
      isModalOpen,
      isExporting,
      isCancelling,
      progress,
      errorMessage,
      wasCancelled,
      isComplete,
      activeJobMeta,
      openModal,
      hideModal,
      closeModal,
      dismissFinishedStatus,
      handleSourceChanged,
      startExport,
      cancelExport,
    ]
  );
}
