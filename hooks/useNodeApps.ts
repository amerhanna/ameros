"use client";

import { useState, useEffect, useCallback, useMemo, useSyncExternalStore } from "react";
import { nodeAppService, type InstallNodeAppOptions, type InstalledNodeApp } from "@/lib/node-app-service";
import type { IngestedProjectDraft } from "@/lib/project-ingest";
import {
  webContainerKernel,
  type NodeAppRuntimeState,
} from "@/lib/webcontainer-kernel";

export type { InstalledNodeApp, InstallNodeAppOptions, IngestedProjectDraft, NodeAppRuntimeState };

export function useInstalledNodeApps() {
  const [apps, setApps] = useState<InstalledNodeApp[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setLoading(true);
    }
    try {
      const list = await nodeAppService.listInstalledNodeApps();
      setApps(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();

    const handleRegUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ path?: string }>).detail;
      if (
        !detail?.path ||
        detail.path.startsWith("HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/InstalledApps") ||
        detail.path.startsWith("HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/StartMenu/InstalledNodeApps")
      ) {
        refresh({ silent: true });
      }
    };

    const handleKernelChange = () => {
      refresh({ silent: true });
    };

    window.addEventListener("reg-update", handleRegUpdate);
    const unsubscribeKernel = webContainerKernel.subscribeGlobal(handleKernelChange);

    return () => {
      window.removeEventListener("reg-update", handleRegUpdate);
      unsubscribeKernel();
    };
  }, [refresh]);

  const inspectZip = useCallback((zipBlob: Blob, fallbackName?: string) => {
    return nodeAppService.inspectZip(zipBlob, fallbackName);
  }, []);

  const inspectDirectory = useCallback((files: FileList | File[], fallbackName?: string) => {
    return nodeAppService.inspectDirectory(files, fallbackName);
  }, []);

  const installFromDraft = useCallback(
    async (draft: IngestedProjectDraft, options?: InstallNodeAppOptions) => {
      const installed = await nodeAppService.installFromDraft(draft, options);
      await refresh();
      return installed;
    },
    [refresh],
  );

  const renameApp = useCallback(
    async (projectId: string, newLabel: string) => {
      await nodeAppService.renameNodeApp(projectId, newLabel);
      await refresh();
    },
    [refresh],
  );

  const updateStartCommand = useCallback(
    async (projectId: string, startCommand: string) => {
      await nodeAppService.updateStartCommand(projectId, startCommand);
      await refresh();
    },
    [refresh],
  );

  const clearSnapshot = useCallback(
    async (projectId: string) => {
      await nodeAppService.clearAppSnapshot(projectId);
      await refresh();
    },
    [refresh],
  );

  const uninstallApp = useCallback(
    async (projectId: string) => {
      await webContainerKernel.stopProjectInstances(projectId);
      await nodeAppService.uninstallNodeApp(projectId);
      await refresh();
    },
    [refresh],
  );

  const getRunningInstancesForProject = useCallback((projectId: string) => {
    return webContainerKernel.getInstancesByProject(projectId);
  }, []);

  return useMemo(
    () => ({
      apps,
      loading,
      refresh,
      inspectZip,
      inspectDirectory,
      installFromDraft,
      renameApp,
      updateStartCommand,
      clearSnapshot,
      uninstallApp,
      getRunningInstancesForProject,
    }),
    [
      apps,
      loading,
      refresh,
      inspectZip,
      inspectDirectory,
      installFromDraft,
      renameApp,
      updateStartCommand,
      clearSnapshot,
      uninstallApp,
      getRunningInstancesForProject,
    ],
  );
}

export function useNodeAppRuntime(instanceId: string) {
  const subscribe = useCallback(
    (onStoreChange: () => void) => webContainerKernel.subscribeInstance(instanceId, onStoreChange),
    [instanceId],
  );
  const getSnapshot = useCallback(
    () => webContainerKernel.getInstanceState(instanceId),
    [instanceId],
  );
  const runtime = useSyncExternalStore(subscribe, getSnapshot, () => null);

  const start = useCallback(
    async (projectId: string, options?: { forceColdBoot?: boolean }) => {
      return webContainerKernel.startApp(instanceId, projectId, options);
    },
    [instanceId],
  );

  const stop = useCallback(async () => {
    return webContainerKernel.stopInstance(instanceId);
  }, [instanceId]);

  const restart = useCallback(
    async (projectId: string, options?: { forceColdBoot?: boolean }) => {
      return webContainerKernel.restartApp(instanceId, projectId, options);
    },
    [instanceId],
  );

  const scheduleCleanup = useCallback(() => {
    webContainerKernel.scheduleStopInstance(instanceId);
  }, [instanceId]);

  const cancelScheduledCleanup = useCallback(() => {
    webContainerKernel.cancelScheduledStop(instanceId);
  }, [instanceId]);

  const isCrossOriginIsolated =
    typeof window !== "undefined" ? window.crossOriginIsolated === true : false;

  return useMemo(
    () => ({
      runtime,
      start,
      stop,
      restart,
      scheduleCleanup,
      cancelScheduledCleanup,
      isCrossOriginIsolated,
    }),
    [runtime, start, stop, restart, scheduleCleanup, cancelScheduledCleanup, isCrossOriginIsolated],
  );
}
