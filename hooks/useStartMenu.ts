'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import type { StartMenuItem } from '@/types/window';
import { registry, type RegistryKeyNode, type RegistryNode, type RegistryValue, type RegistryValueNode } from '@/lib/registry';

const START_MENU_PATH = 'HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/StartMenu';

function findKeyInHive(nodes: RegistryNode[], path: string): RegistryKeyNode | null {
  const parts = path.replace(/\/+$/, '').trim().split('/');
  let currentNodes = nodes;
  let targetNode: RegistryKeyNode | null = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].toLowerCase();
    const found = currentNodes.find(
      (n): n is RegistryKeyNode => n.type === 'key' && n.name.toLowerCase() === part
    );
    if (!found) return null;
    if (i === parts.length - 1) {
      targetNode = found;
    } else {
      currentNodes = found.content;
    }
  }
  return targetNode;
}

function buildMenuFromKeyNode(keyNode: RegistryKeyNode | null): StartMenuItem[] {
  if (!keyNode) return [];

  const defaultNode = keyNode.content.find(
    (node): node is RegistryValueNode => node.type !== 'key' && node.name === 'default'
  );
  const order = Array.isArray(defaultNode?.content) ? (defaultNode.content as string[]) : [];
  const menu: StartMenuItem[] = [];

  for (const id of order) {
    if (id === 'separator') {
      menu.push({ type: 'separator' });
      continue;
    }

    const itemKeyNode =
      keyNode.content.find(
        (node): node is RegistryKeyNode => node.type === 'key' && node.name.toLowerCase() === id.toLowerCase()
      ) ?? null;

    const values: Record<string, RegistryValue> = {};
    if (itemKeyNode) {
      for (const child of itemKeyNode.content) {
        if (child.type !== 'key') {
          values[child.name] = child.content;
        }
      }
    }

    if (values.hidden === true || values.hidden === 'true') {
      continue;
    }

    const type = values.type as string;

    if (type === 'submenu') {
      menu.push({
        type: 'submenu',
        label: values.label as string,
        icon: values.icon as string,
        items: buildMenuFromKeyNode(itemKeyNode),
      });
    } else if (type === 'action') {
      menu.push({
        type: 'action',
        label: values.label as string,
        icon: values.icon as string,
        actionId: values.actionId as string,
      });
    } else {
      // Standard registry-defined application or component
      menu.push({
        label: values.label as string,
        component: (values.component as string) || 'WebApp',
        launchArgs: values.launchArgs as any,
        icon: values.icon as string,
      });
    }
  }

  return menu;
}

export function useStartMenu(additionalStartMenuItems: StartMenuItem[] = []) {
  const [startMenuItems, setStartMenuItems] = useState<StartMenuItem[]>([]);
  const [isStartMenuOpen, setIsStartMenuOpen] = useState(false);

  const fetchStartMenu = useCallback(async (): Promise<StartMenuItem[]> => {
    const rawHive = await registry.getAllRaw();
    const startMenuNode = findKeyInHive(rawHive, START_MENU_PATH);
    return buildMenuFromKeyNode(startMenuNode);
  }, []);

  useEffect(() => {
    let mounted = true;

    async function fetchData() {
      const menu = await fetchStartMenu();
      if (mounted) {
        setStartMenuItems(menu);
      }
    }

    fetchData();

    const handleUpdate = (e: CustomEvent<{ path?: string } | undefined>) => {
      // Trigger a full menu rebuild if any setting within the StartMenu subtree is modified
      if (!e.detail?.path || e.detail.path.startsWith(START_MENU_PATH)) {
        fetchData();
      }
    };
    window.addEventListener('reg-update', handleUpdate as EventListener);
    return () => {
      mounted = false;
      window.removeEventListener('reg-update', handleUpdate as EventListener);
    };
  }, [fetchStartMenu]);

  const combinedStartMenuItems = useMemo(() => {
    // Merge additional items into Programs submenu
    const mergeIntoPrograms = (items: StartMenuItem[]): StartMenuItem[] => {
      return items.map(item => {
        if (item.type === 'submenu' && item.label === 'Programs') {
          return {
            ...item,
            items: [...item.items, ...additionalStartMenuItems]
          };
        }
        if (item.type === 'submenu') {
          return {
            ...item,
            items: mergeIntoPrograms(item.items)
          };
        }
        return item;
      });
    };

    return mergeIntoPrograms(startMenuItems);
  }, [startMenuItems, additionalStartMenuItems]);

  const toggleStartMenu = useCallback(() => {
    setIsStartMenuOpen((prev) => !prev);
  }, []);

  const closeStartMenu = useCallback(() => {
    setIsStartMenuOpen(false);
  }, []);

  return {
    combinedStartMenuItems,
    isStartMenuOpen,
    toggleStartMenu,
    closeStartMenu,
  };
}
