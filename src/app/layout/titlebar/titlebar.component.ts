import {
  Component,
  OnInit,
  inject,
  ChangeDetectionStrategy,
  input,
  output,
  computed,
  TemplateRef,
} from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { CdkMenuModule } from '@angular/cdk/menu';
import { TranslatePipe } from '@ngx-translate/core';

// Services
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { ConnectionService } from 'src/app/services/infrastructure/system/connection.service';
import { MainUiOverlayService } from 'src/app/services/ui/main-ui-overlay.service';
import { FlowOverlayService } from 'src/app/services/ui/flow-overlay.service';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { WindowControlsComponent } from 'src/app/shared/components/window-controls/window-controls.component';
import { AppMenuComponent } from 'src/app/shared/components/app-menu/app-menu.component';
import { KeyboardHintDirective } from 'src/app/shared/directives/keyboard-hint.directive';

@Component({
  selector: 'app-titlebar',
  standalone: true,
  imports: [
    CdkMenuModule,
    MatIconModule,
    MatButtonModule,
    KeyboardHintDirective,
    TranslatePipe,
    WindowControlsComponent,
    AppMenuComponent,
  ],
  templateUrl: './titlebar.component.html',
  styleUrls: ['./titlebar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'banner' },
})
export class TitlebarComponent implements OnInit {
  private readonly modalService = inject(ModalService);
  readonly mainUiOverlayService = inject(MainUiOverlayService);
  readonly flowOverlayService = inject(FlowOverlayService);
  readonly uiStateService = inject(UiStateService);
  private readonly navigation = inject(AppNavigationService);
  readonly connectionService = inject(ConnectionService);
  readonly isMobile = isMobile;

  readonly overlayType = input<'main' | 'flow' | 'none'>('main');
  readonly customAddMenu = input<TemplateRef<unknown> | null>(null);
  readonly showHome = input<boolean | null>(null);
  readonly homeClick = output<void>();

  readonly isOverlayOpen = computed(() => {
    switch (this.overlayType()) {
      case 'main':
        return this.mainUiOverlayService.isOpen();
      case 'flow':
        return this.flowOverlayService.isOpen();
      default:
        return false;
    }
  });

  readonly isHomeVisible = computed(() => {
    const custom = this.showHome();
    if (custom !== null) return custom;
    return !!this.uiStateService.selectedRemote();
  });

  readonly addRemoteMenuItems: readonly { label: string; shortcut?: string; action: () => void }[] =
    [
      {
        label: 'titlebar.menu.quickRemote',
        shortcut: 'Ctrl + R',
        action: (): void => this.openQuickAddRemoteModal(),
      },
      {
        label: 'titlebar.menu.detailedRemote',
        shortcut: 'Ctrl + N',
        action: (): void => this.openRemoteConfigModal(),
      },
      {
        label: 'titlebar.menu.templateManager',
        action: (): void => this.openTemplateModal(),
      },
      {
        label: 'titlebar.menu.wizard',
        action: (): void => this.openWizardModal(),
      },
    ];

  async ngOnInit(): Promise<void> {
    if (this.isMobile()) return;
    try {
      await this.connectionService.runInternetCheck();
    } catch (error) {
      console.error('Initialization error:', error);
    }
  }

  detachOverlay(): void {
    if (this.overlayType() === 'flow') {
      void this.flowOverlayService.detachToStandaloneWindow();
    } else if (this.overlayType() === 'main') {
      void this.mainUiOverlayService.detachToStandaloneWindow();
    }
  }

  closeOverlay(): void {
    if (this.overlayType() === 'flow') {
      this.flowOverlayService.closeOverlay();
    } else if (this.overlayType() === 'main') {
      this.mainUiOverlayService.closeOverlay();
    }
  }

  onHomeClicked(): void {
    if (this.showHome() !== null) {
      this.homeClick.emit();
    } else {
      this.resetRemote();
    }
  }

  // Modal Methods
  openQuickAddRemoteModal(): void {
    this.modalService.openQuickAddRemote();
  }

  openRemoteConfigModal(): void {
    this.modalService.openRemoteConfig();
  }

  openTemplateModal(): void {
    this.modalService.openTemplateManager({ mode: 'manage' });
  }

  openWizardModal(): void {
    this.modalService.openWizard();
  }

  // Reset Remote Selection
  resetRemote(): void {
    this.uiStateService.resetSelectedRemote();
    void this.navigation.openWorkspace('main_menu');
  }
}
