"use client";

import { registry } from './registry';

export interface ShellCommand {
  verb: string;
  label: string;
  command: string;
  icon?: string;
  isDefault?: boolean;
}

/**
 * FileService - Handles file-to-application associations, shell context menu commands,
 * and icon resolution via the system Registry (HKEY_CLASSES_ROOT and HKEY_LOCAL_MACHINE/SOFTWARE/Classes).
 */
class FileService {
  private readonly HKCR = 'HKEY_CLASSES_ROOT';
  private readonly HKLM_CLASSES = 'HKEY_LOCAL_MACHINE/SOFTWARE/Classes';
  private readonly HKCU_CLASSES = 'HKEY_CURRENT_USER/Software/Classes';

  /**
   * Resolves the "Class" (ProgID) for a given filename based on its extension.
   * Checks HKCR, then falls back to HKLM\SOFTWARE\Classes and HKCU\Software\Classes.
   * Example: "document.txt" -> "txtfile"
   */
  async getFileClass(filename: string): Promise<string | null> {
    const ext = this.getExtension(filename);
    if (!ext) return null;

    const candidateRoots = [this.HKCU_CLASSES, this.HKLM_CLASSES, this.HKCR];
    for (const root of candidateRoots) {
      const cls = await registry.get<string | null>(`${root}/${ext}`, null);
      if (cls) return cls;
    }
    return null;
  }

  /**
   * Retrieves the Lucide icon name associated with a file's class.
   */
  async getFileIcon(filename: string): Promise<string | null> {
    const className = await this.getFileClass(filename);
    if (!className) return null;

    const candidateRoots = [this.HKCU_CLASSES, this.HKLM_CLASSES, this.HKCR];
    for (const root of candidateRoots) {
      const icon = await registry.get<string | null>(`${root}/${className}/DefaultIcon`, null);
      if (icon) return icon;
    }
    return null;
  }

  /**
   * Retrieves all context menu shell commands registered for this file class in the registry,
   * querying HKEY_CLASSES_ROOT and HKEY_LOCAL_MACHINE/SOFTWARE/Classes like in Windows.
   */
  async getShellCommands(filename: string): Promise<ShellCommand[]> {
    const className = await this.getFileClass(filename);
    const candidateRoots = [this.HKCU_CLASSES, this.HKLM_CLASSES, this.HKCR];
    const commandsMap = new Map<string, ShellCommand>();

    const scanShellPath = async (shellPath: string) => {
      const defaultVerb = (await registry.get<string>(`${shellPath}/default`, 'open')).toLowerCase();
      const verbs = await registry.getKeys(shellPath);

      for (const verb of verbs) {
        const lowerVerb = verb.toLowerCase();
        if (lowerVerb === 'default' || commandsMap.has(lowerVerb)) continue;

        // Command is located at <shellPath>/<verb>/command
        let command = await registry.get<string | null>(`${shellPath}/${verb}/command`, null);
        if (!command) {
          command = await registry.get<string | null>(`${shellPath}/${verb}`, null);
        }
        if (!command || typeof command !== 'string') continue;

        // Label: custom label, or (Default) string value of the verb key
        let label = await registry.get<string | null>(`${shellPath}/${verb}/label`, null);
        if (!label) {
          label = await registry.get<string | null>(`${shellPath}/${verb}`, null);
        }
        if (!label || label === command) {
          if (lowerVerb === 'open') label = 'Open';
          else if (lowerVerb === 'edit') label = 'Open in Code Editor';
          else if (lowerVerb === 'preview') label = 'Preview in App Previewer';
          else label = verb.charAt(0).toUpperCase() + verb.slice(1);
        }

        // Icon: custom icon on the verb, or fetch icon from app registry in HKLM
        let icon = await registry.get<string | null>(`${shellPath}/${verb}/icon`, null);
        if (!icon) {
          icon = await registry.get<string | null>(
            `HKEY_LOCAL_MACHINE/SOFTWARE/AmerOS/Applications/${command}/icon`,
            null
          );
        }
        if (!icon) {
          icon = await registry.get<string | null>(
            `HKEY_CURRENT_USER/Software/Microsoft/Windows/CurrentVersion/Explorer/StartMenu/${command}/icon`,
            null
          );
        }

        commandsMap.set(lowerVerb, {
          verb: lowerVerb,
          label,
          command,
          icon: icon || undefined,
          isDefault: lowerVerb === defaultVerb,
        });
      }
    };

    // 1. Scan class-specific shell verbs
    if (className) {
      for (const root of candidateRoots) {
        await scanShellPath(`${root}/${className}/shell`);
      }
    }

    // 2. Scan wildcard "*" shell verbs (registered for all files in Windows)
    for (const root of candidateRoots) {
      await scanShellPath(`${root}/*/shell`);
    }

    const result = Array.from(commandsMap.values());
    result.sort((a, b) => {
      if (a.isDefault) return -1;
      if (b.isDefault) return 1;
      return 0;
    });

    return result;
  }

  /**
   * Retrieves the application ID associated with a file class for opening.
   */
  async getOpenFileCommand(filename: string): Promise<string | null> {
    const commands = await this.getShellCommands(filename);
    const defaultCmd =
      commands.find((c) => c.isDefault) || commands.find((c) => c.verb === 'open') || commands[0];
    return defaultCmd?.command || null;
  }

  /**
   * Retrieves a human-readable label for the file type.
   */
  async getFileTypeLabel(filename: string): Promise<string> {
    const className = await this.getFileClass(filename);
    if (!className) {
      const ext = this.getExtension(filename);
      return ext ? `${ext.toUpperCase().replace('.', '')} File` : 'File';
    }

    const candidateRoots = [this.HKCU_CLASSES, this.HKLM_CLASSES, this.HKCR];
    for (const root of candidateRoots) {
      const label = await registry.get<string | null>(`${root}/${className}`, null);
      if (label) return label;
    }
    return 'File';
  }

  private getExtension(filename: string): string | null {
    const parts = filename.split('.');
    if (parts.length <= 1) return null;
    return `.${parts.pop()?.toLowerCase()}`;
  }
}

export const fileService = new FileService();
