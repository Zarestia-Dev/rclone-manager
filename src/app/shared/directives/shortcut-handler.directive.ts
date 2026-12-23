import { VaultService } from '../../services/security/vault.service';
import { Directive, HostListener, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';

// Services
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { OnboardingStateService } from 'src/app/services/ui/state/onboarding-state.service';
import {
  findKeyboardShortcutTarget,
  isInputFocused,
  matchesShortcut,
} from '../utils/keyboard-utils';
import { MAIN_SHORTCUTS, getShortcutsForContext } from '../models/shortcut-definitions';

@Directive({
  selector: '[appShortcutHandler]',
})
export class ShortcutHandlerDirective {
  private readonly vaultService = inject(VaultService);
  private readonly dialog = inject(MatDialog);
  private readonly commands = inject(AppCommandsService);
  private readonly onboardingStateService = inject(OnboardingStateService);

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing) return;
    // Skip if typing in input fields (except for critical shortcuts)
    if (isInputFocused(event) && !this.isCriticalShortcut(event)) {
      return;
    }

    // Block shortcuts if any modal is open or onboarding is active
    if (this.shouldBlockShortcuts(event)) {
      return;
    }

    // Let the active file browser own its shortcuts, including Ctrl+R.
    if (
      getShortcutsForContext('nautilus').some(shortcut => matchesShortcut(shortcut.keys, event)) &&
      findKeyboardShortcutTarget(event, 'app-nautilus')
    ) {
      return;
    }

    // Handle shortcuts
    if (this.handleShortcut(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  private handleShortcut(event: KeyboardEvent): boolean {
    const matched = MAIN_SHORTCUTS.find(s => matchesShortcut(s.keys, event));
    return !!matched && this.commands.run(matched.actionId);
  }

  private isCriticalShortcut(event: KeyboardEvent): boolean {
    return matchesShortcut('Ctrl + Q', event);
  }

  /**
   * Check if shortcuts should be blocked
   * Returns true if any modal is open, file viewer is open, or onboarding is active
   * Critical shortcuts (like Ctrl+Q) bypass this check
   */
  private shouldBlockShortcuts(event: KeyboardEvent): boolean {
    // Block all shortcuts when keyboard shortcuts modal is open (so user can test them safely)
    if (this.isShortcutsModalOpen()) {
      return true;
    }

    // Always allow critical shortcuts
    if (this.isCriticalShortcut(event)) {
      return false;
    }

    return (
      !this.vaultService.isAccessible() ||
      this.isFileViewerOpen() ||
      this.dialog.openDialogs.length > 0 ||
      !this.onboardingStateService.isCompleted()
    );
  }

  /**
   * Check if keyboard shortcuts cheat sheet modal is open
   */
  private isShortcutsModalOpen(): boolean {
    return document.querySelector('app-keyboard-shortcuts-modal') !== null;
  }

  /**
   * Check if file viewer modal is open
   */
  private isFileViewerOpen(): boolean {
    return document.querySelector('app-file-viewer-modal') !== null;
  }
}
