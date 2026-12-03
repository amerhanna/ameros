'use client';

import { useCallback, useMemo } from 'react';
import {
  vfs,
  type VFSNode,
  type LSOptions,
  type FolderNode,
  type DriveNode,
  type FolderTreeNode,
  type VFSProperties,
} from '@/lib/vfs';

export type {
  VFSNode,
  LSOptions,
  FolderNode,
  DriveNode,
  FolderTreeNode,
  VFSProperties,
};

/**
 * React hook to interact with the AmerOS Virtual File System (VFS).
 * Provides OS-level file and directory operations for applications without
 * violating architecture boundaries or requiring direct kernel imports.
 */
export function useFileSystem() {
  const readFile = useCallback((path: string): Promise<Blob> => {
    return vfs.readFile(path);
  }, []);

  const readTextFile = useCallback(async (path: string): Promise<string> => {
    const blob = await vfs.readFile(path);
    return blob.text();
  }, []);

  const writeFile = useCallback(
    (path: string, content: string | ArrayBuffer | Blob): Promise<void> => {
      return vfs.writeFile(path, content);
    },
    []
  );

  const exists = useCallback((path: string): Promise<boolean> => {
    return vfs.exists(path);
  }, []);

  const ls = useCallback(
    (path: string, options?: LSOptions): Promise<VFSNode[]> => {
      return vfs.ls(path, options);
    },
    []
  );

  const mkdir = useCallback((path: string): Promise<void> => {
    return vfs.mkdir(path);
  }, []);

  const touch = useCallback((path: string): Promise<void> => {
    return vfs.touch(path);
  }, []);

  const deletePath = useCallback((path: string): Promise<void> => {
    return vfs.delete(path);
  }, []);

  const rename = useCallback(
    (path: string, newName: string): Promise<void> => {
      return vfs.rename(path, newName);
    },
    []
  );

  const copy = useCallback((src: string, dest: string): Promise<void> => {
    return vfs.copy(src, dest);
  }, []);

  const move = useCallback((src: string, dest: string): Promise<void> => {
    return vfs.move(src, dest);
  }, []);

  const getSize = useCallback(
    (path: string, maxDepth?: number): Promise<number> => {
      return vfs.getSize(path, maxDepth);
    },
    []
  );

  const getProperties = useCallback(
    (path: string): Promise<VFSProperties> => {
      return vfs.getProperties(path);
    },
    []
  );

  const isMountPoint = useCallback((path: string): boolean => {
    return vfs.isMountPoint(path);
  }, []);

  const mountFolder = useCallback(
    (handle: FileSystemDirectoryHandle): Promise<string> => {
      return vfs.mountFolder(handle);
    },
    []
  );

  const unmountFolder = useCallback((name: string): Promise<void> => {
    return vfs.unmountFolder(name);
  }, []);

  const getMounts = useCallback(() => {
    return vfs.getMounts();
  }, []);

  const checkPermission = useCallback(
    (name: string): Promise<'granted' | 'denied' | 'prompt'> => {
      return vfs.checkPermission(name);
    },
    []
  );

  const requestPermission = useCallback((name: string): Promise<boolean> => {
    return vfs.requestPermission(name);
  }, []);

  const exportStorage = useCallback(
    (excludePaths?: string[]): Promise<Blob> => {
      return vfs.exportStorage(excludePaths);
    },
    []
  );

  const importStorage = useCallback((zipBlob: Blob): Promise<void> => {
    return vfs.importStorage(zipBlob);
  }, []);

  const clearStorage = useCallback(
    (excludePaths?: string[]): Promise<void> => {
      return vfs.clearStorage(excludePaths);
    },
    []
  );

  const factoryReset = useCallback((): Promise<void> => {
    return vfs.factoryReset();
  }, []);

  return useMemo(
    () => ({
      readFile,
      readTextFile,
      writeFile,
      exists,
      ls,
      mkdir,
      touch,
      delete: deletePath,
      deleteFile: deletePath,
      rename,
      copy,
      move,
      getSize,
      getProperties,
      isMountPoint,
      mountFolder,
      unmountFolder,
      getMounts,
      checkPermission,
      requestPermission,
      exportStorage,
      importStorage,
      clearStorage,
      factoryReset,
    }),
    [
      readFile,
      readTextFile,
      writeFile,
      exists,
      ls,
      mkdir,
      touch,
      deletePath,
      rename,
      copy,
      move,
      getSize,
      getProperties,
      isMountPoint,
      mountFolder,
      unmountFolder,
      getMounts,
      checkPermission,
      requestPermission,
      exportStorage,
      importStorage,
      clearStorage,
      factoryReset,
    ],
  );
}
