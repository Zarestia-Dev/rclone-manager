import { VaultService } from '../../services/security/vault.service';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import type { MainView } from '@app/types';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { ShortcutHandlerDirective } from './shortcut-handler.directive';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { ServeManagementService } from 'src/app/services/operations/serve-management.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { WindowService } from 'src/app/services/ui/window.service';
import { BackupRestoreUiService } from 'src/app/services/settings/backup-restore-ui.service';
import { OnboardingStateService } from 'src/app/services/ui/state/onboarding-state.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { FlowOverlayService } from 'src/app/services/ui/flow-overlay.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';

@Component({
  imports: [ShortcutHandlerDirective],
  template: `<div appShortcutHandler></div>`,
})
class TestHostComponent {}

describe('ShortcutHandlerDirective', () => {
  let fixture: ComponentFixture<TestHostComponent>;
  let modalServiceSpy: {
    openKeyboardShortcuts: ReturnType<typeof vi.fn>;
    openVault: ReturnType<typeof vi.fn>;
    openTemplateManager: ReturnType<typeof vi.fn>;
    openTia: ReturnType<typeof vi.fn>;
  };
  let windowServiceSpy: { quitApplication: ReturnType<typeof vi.fn> };
  let nautilusServiceSpy: {
    toggleNautilusOverlay: ReturnType<typeof vi.fn>;
    isBrowserOverlayOpen: ReturnType<typeof vi.fn>;
  };
  let flowOverlayServiceSpy: {
    isOpen: ReturnType<typeof vi.fn>;
    closeOverlay: ReturnType<typeof vi.fn>;
  };
  let navigationSpy: { openWorkspace: ReturnType<typeof vi.fn> };
  const activeWorkspace = signal<MainView>('main_menu');
  let matDialogSpy: { openDialogs: unknown[] };
  let onboardingStateServiceSpy: { isCompleted: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    modalServiceSpy = {
      openKeyboardShortcuts: vi.fn(),
      openVault: vi.fn(),
      openTemplateManager: vi.fn(),
      openTia: vi.fn(),
    };
    windowServiceSpy = { quitApplication: vi.fn().mockResolvedValue(undefined) };
    nautilusServiceSpy = {
      toggleNautilusOverlay: vi.fn(),
      isBrowserOverlayOpen: vi.fn().mockReturnValue(false),
    };
    flowOverlayServiceSpy = {
      isOpen: vi.fn().mockReturnValue(false),
      closeOverlay: vi.fn(),
    };
    navigationSpy = { openWorkspace: vi.fn().mockResolvedValue(undefined) };
    activeWorkspace.set('main_menu');
    matDialogSpy = { openDialogs: [] };
    onboardingStateServiceSpy = { isCompleted: vi.fn().mockReturnValue(true) };

    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
      providers: [
        {
          provide: VaultService,
          useValue: { isAccessible: (): boolean => true },
        },
        provideTranslateService(),
        { provide: ModalService, useValue: modalServiceSpy },
        { provide: WindowService, useValue: windowServiceSpy },
        { provide: NautilusService, useValue: nautilusServiceSpy },
        { provide: FlowOverlayService, useValue: flowOverlayServiceSpy },
        { provide: AppNavigationService, useValue: navigationSpy },
        { provide: UiStateService, useValue: { activeWorkspace } },
        { provide: MatDialog, useValue: matDialogSpy },
        { provide: OnboardingStateService, useValue: onboardingStateServiceSpy },
        {
          provide: NotificationService,
          useValue: { showSuccess: vi.fn(), showError: vi.fn() },
        },
        {
          provide: MountManagementService,
          useValue: { forceCheckMountedRemotes: vi.fn() },
        },
        {
          provide: ServeManagementService,
          useValue: { forceCheckServes: vi.fn() },
        },
        {
          provide: BackupRestoreUiService,
          useValue: { launchRestoreFlow: vi.fn() },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
  });

  it('triggers quitApplication on Ctrl+Q even when in input field', () => {
    const input = document.createElement('input');
    const event = new KeyboardEvent('keydown', {
      key: 'q',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'target', { value: input });

    window.dispatchEvent(event);
    expect(windowServiceSpy.quitApplication).toHaveBeenCalled();
  });

  it('opens Tia on Ctrl+K', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    expect(modalServiceSpy.openTia).toHaveBeenCalledOnce();
  });

  it('triggers toggleFileBrowser on Ctrl+B', () => {
    const event = new KeyboardEvent('keydown', {
      key: 'b',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(nautilusServiceSpy.toggleNautilusOverlay).toHaveBeenCalled();
  });

  it('blocks ordinary shortcuts until onboarding completes while allowing quit', () => {
    onboardingStateServiceSpy.isCompleted.mockReturnValue(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
    expect(nautilusServiceSpy.toggleNautilusOverlay).not.toHaveBeenCalled();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true }));
    expect(windowServiceSpy.quitApplication).toHaveBeenCalledOnce();

    onboardingStateServiceSpy.isCompleted.mockReturnValue(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
    expect(nautilusServiceSpy.toggleNautilusOverlay).toHaveBeenCalledOnce();
  });

  it('triggers openVault on Ctrl+Alt+V', () => {
    const event = new KeyboardEvent('keydown', {
      key: 'v',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(modalServiceSpy.openVault).toHaveBeenCalled();
  });

  it('triggers openTemplateManager on Ctrl+Alt+M', () => {
    const event = new KeyboardEvent('keydown', {
      key: 'm',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(modalServiceSpy.openTemplateManager).toHaveBeenCalledWith({ mode: 'manage' });
  });

  describe('Flow shortcut (Ctrl+Alt+F)', () => {
    const press = (): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'f',
          ctrlKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    };

    it('opens Flow the way the menu does', () => {
      press();
      expect(navigationSpy.openWorkspace).toHaveBeenCalledWith('flow');
    });

    it('closes the Flow overlay when it is open', () => {
      flowOverlayServiceSpy.isOpen.mockReturnValue(true);
      activeWorkspace.set('flow');
      press();
      expect(flowOverlayServiceSpy.closeOverlay).toHaveBeenCalled();
      expect(navigationSpy.openWorkspace).not.toHaveBeenCalled();
    });

    it('does not open a second Flow over a window that is Flow itself', () => {
      activeWorkspace.set('flow');
      press();
      expect(navigationSpy.openWorkspace).not.toHaveBeenCalled();
      expect(flowOverlayServiceSpy.closeOverlay).not.toHaveBeenCalled();
    });
  });

  it('opens main shortcuts modal on Ctrl+? when neither flow nor nautilus is open', () => {
    const event = new KeyboardEvent('keydown', {
      key: '?',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(modalServiceSpy.openKeyboardShortcuts).toHaveBeenCalledWith({ context: 'main' });
  });

  it('opens flow shortcuts modal on Ctrl+? when flow overlay is open', () => {
    flowOverlayServiceSpy.isOpen.mockReturnValue(true);

    const event = new KeyboardEvent('keydown', {
      key: '?',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(modalServiceSpy.openKeyboardShortcuts).toHaveBeenCalledWith({ context: 'flow' });
  });

  it('opens nautilus shortcuts modal on Ctrl+? when nautilus overlay is open', () => {
    nautilusServiceSpy.isBrowserOverlayOpen.mockReturnValue(true);

    const event = new KeyboardEvent('keydown', {
      key: '?',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(modalServiceSpy.openKeyboardShortcuts).toHaveBeenCalledWith({ context: 'nautilus' });
  });

  it('blocks non-critical shortcuts when dialog is open', () => {
    matDialogSpy.openDialogs = [{ id: 'some-dialog' }];

    const event = new KeyboardEvent('keydown', {
      key: 'b',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
    expect(nautilusServiceSpy.toggleNautilusOverlay).not.toHaveBeenCalled();
  });
});
