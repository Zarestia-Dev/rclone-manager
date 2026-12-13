import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  TemplateRef,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { CdkMenuModule } from '@angular/cdk/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { isMobile as isMobileOS } from 'src/app/services/infrastructure/platform/api-client.service';

@Component({
  selector: 'app-nautilus-bottom-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatButtonModule, CdkMenuModule, TranslatePipe, PillDirective],
  templateUrl: './nautilus-bottom-bar.component.html',
  styleUrl: './nautilus-bottom-bar.component.scss',
})
export class NautilusBottomBarComponent {
  // --- Inputs ---
  public readonly layout = input.required<'grid' | 'list'>();
  public readonly viewMenu = input.required<TemplateRef<unknown>>();
  public readonly isPickerMode = input(false);
  public readonly isConfirmDisabled = input(false);
  public readonly isSidebarOpen = input(false);
  public readonly tabCount = input(0);
  /** The selection's actions take the place of the bar's usual controls. */
  public readonly isSelecting = input(false);
  public readonly fileMenu = input<TemplateRef<unknown> | null | undefined>(undefined);

  // --- Outputs ---
  public readonly setLayout = output<'grid' | 'list'>();
  public readonly confirmSelection = output<void>();
  public readonly toggleSidebar = output<void>();
  public readonly popOutToWindow = output<void>();
  public readonly showTabs = output<void>();
  public readonly copySelected = output<void>();
  public readonly cutSelected = output<void>();
  public readonly deleteSelected = output<void>();
  public readonly moreOpened = output<void>();

  protected readonly isMobileOS = isMobileOS;

  protected readonly oppositeLayout = computed((): 'grid' | 'list' =>
    this.layout() === 'grid' ? 'list' : 'grid'
  );
}
