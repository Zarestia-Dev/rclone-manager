import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CdkMenuModule } from '@angular/cdk/menu';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import {
  OPERATION_REGISTRY,
  PrimaryActionType,
  REMOTE_CONFIG_KEYS,
  SENSITIVE_KEYS,
  Remote,
  FlagType,
  TEMPLATE_CATEGORIES,
  TemplateCategory,
  UserPresetTemplate,
} from '@app/types';
import { RemotePresetsService } from 'src/app/services/remote/remote-presets';
import { UserTemplateService } from 'src/app/services/remote/user-template.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { matchesConfigSearchText } from 'src/app/services/remote/utils/remote-config.utils';
import { AlertBannerComponent } from '../../components/alert-banner/alert-banner.component';
import { SearchContainerComponent } from '../../components/search-container/search-container.component';
import { PillDirective } from '../../directives/pill.directive';
import { buildTemplateProfile, nonEmptySections } from '../template-diff.utils';
import {
  TemplateDraft,
  TemplateEditorComponent,
  templateLook,
  templateSection,
} from '../template-editor/template-editor.component';

export interface TemplateManagerModalData {
  /** `manage` opens the list; `new` opens an empty template. */
  mode: 'manage' | 'new';
  /**
   * The values of the editor that is open behind the manager. With them the list offers to
   * apply a template to that editor and to save its values as a template.
   */
  currentValues?: UserPresetTemplate['values'];
  /** The sections that editor has; a template is applied only to these. */
  applicableCategories?: readonly TemplateCategory[];
  /** What that editor edits, such as the remote's name. */
  contextName?: string;
  /** The list opens on the templates that answer it. */
  search?: string;
}

const BUILT_IN_PREFIX = 'builtin:';

interface TemplateCard {
  template: UserPresetTemplate;
  builtIn: boolean;
  sections: (ReturnType<typeof templateSection> & {
    count: number;
    applicable: boolean;
    /** The options of the section, one `name = value` line each, for the pill's title. */
    details: string;
  })[];
  look: ReturnType<typeof templateLook>;
  canApply: boolean;
}

interface Editing {
  /** The saved template being edited; none for a new one. */
  id?: string;
  draft: TemplateDraft;
  fromCurrent: boolean;
}

/** The list of saved templates, with the editor lying over it while one is open. */
@Component({
  selector: 'app-template-manager-modal',
  imports: [
    AlertBannerComponent,
    CdkMenuModule,
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    PillDirective,
    SearchContainerComponent,
    TemplateEditorComponent,
  ],
  templateUrl: './template-manager-modal.component.html',
  styleUrls: ['./template-manager-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TemplateManagerModalComponent {
  private readonly userTemplateService = inject(UserTemplateService);
  private readonly notificationService = inject(NotificationService);
  private readonly modalService = inject(ModalService);
  private readonly presets = inject(RemotePresetsService);
  private readonly iconService = inject(IconService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogRef = inject(MatDialogRef<TemplateManagerModalComponent>);
  readonly data = inject<TemplateManagerModalData>(MAT_DIALOG_DATA, { optional: true });

  private readonly editor = viewChild(TemplateEditorComponent);

  readonly isSearchVisible = signal(!!this.data?.search);
  /** The remotes a profile can be added to. */
  readonly remotes = this.remoteFacade.orderedVisibleRemotes;
  readonly query = signal(this.data?.search ?? '');
  readonly filter = signal<TemplateCategory | null>(null);
  readonly editing = signal<Editing | null>(this.initialEditing());
  /** Opened from an editor: templates can be applied to it. */
  readonly inContext = !!this.data?.currentValues;

  /** What a new remote is given on its own: shown first, and edited only as a copy. */
  private readonly builtInTemplates: UserPresetTemplate[] = this.presets
    .getBuiltInTemplates()
    .map(({ key, remoteType, values }) => ({
      id: `${BUILT_IN_PREFIX}${key}`,
      name: this.translate.instant(`templates.builtIn.${key}`),
      description: this.translate.instant(`templates.builtInDescription.${key}`),
      remoteType,
      values: nonEmptySections(values),
    }));

  /** A built-in template is shown by the logo of the storage it is for, a star for all. */
  private builtInIcon(template: UserPresetTemplate): string {
    return template.remoteType ? this.iconService.getIconName(template.remoteType) : 'star';
  }

  /** A password or key is not shown, not even obscured: that is reversible. */
  private displayValue(key: string, value: unknown): string {
    if (SENSITIVE_KEYS.some(sensitive => key.toLowerCase().includes(sensitive))) return '•••';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  private toCard(template: UserPresetTemplate): TemplateCard {
    const sections = TEMPLATE_CATEGORIES.flatMap(category => {
      const options = Object.entries(template.values[category] ?? {});
      if (!options.length) return [];
      return {
        ...templateSection(category),
        count: options.length,
        details: options
          .map(([key, value]) => `${key} = ${this.displayValue(key, value)}`)
          .join('\n'),
        applicable: this.isApplicable(category),
      };
    });
    return {
      template,
      builtIn: this.isBuiltIn(template),
      sections,
      look: this.isBuiltIn(template)
        ? { icon: this.builtInIcon(template), tone: 'accent' as const }
        : templateLook(category => sections.some(section => section.key === category)),
      canApply: sections.some(section => section.applicable),
    };
  }

  private readonly cards = computed(() =>
    [...this.userTemplateService.userTemplates(), ...this.builtInTemplates].map(template =>
      this.toCard(template)
    )
  );
  /** The sections a template can fill in the editor behind the manager, by their names. */
  readonly sectionNames = computed(() =>
    (this.data?.applicableCategories ?? [])
      .map(category => this.translate.instant(templateSection(category).label))
      .join(', ')
  );
  /** The categories some template has options in, as filters. */
  readonly categories = computed(() =>
    TEMPLATE_CATEGORIES.filter(category =>
      this.cards().some(card => card.sections.some(section => section.key === category))
    ).map(category => templateSection(category))
  );
  readonly visibleCards = computed(() => {
    const query = this.query().trim();
    const filter = this.filter();
    return this.cards().filter(
      card =>
        (!filter || card.sections.some(section => section.key === filter)) &&
        (!query ||
          matchesConfigSearchText(query, [card.template.name, card.template.description ?? '']))
    );
  });
  /** The user's own templates, then the built-in ones, each under its own heading. */
  readonly groups = computed(() => {
    const cards = this.visibleCards();
    return [
      { key: 'mine', cards: cards.filter(card => !card.builtIn) },
      { key: 'builtIn', cards: cards.filter(card => card.builtIn) },
    ].filter(
      group => group.cards.length || (group.key === 'mine' && !this.query() && !this.filter())
    );
  });

  private initialEditing(): Editing | null {
    return this.data?.mode === 'new'
      ? { draft: { name: '', values: {} }, fromCurrent: false }
      : null;
  }

  private isApplicable(category: TemplateCategory): boolean {
    const allowed = this.data?.applicableCategories;
    return !allowed || allowed.includes(category);
  }

  toggleSearch(): void {
    this.isSearchVisible.update(visible => !visible);
    if (!this.isSearchVisible()) this.query.set('');
  }

  toggleFilter(category: TemplateCategory): void {
    this.filter.update(current => (current === category ? null : category));
  }

  createTemplate(): void {
    this.editing.set({ draft: { name: '', values: {} }, fromCurrent: false });
  }

  /** A template made of what the editor behind the manager has set. */
  saveCurrent(): void {
    const values = nonEmptySections(this.data?.currentValues ?? {});
    this.editing.set({ draft: { name: '', values }, fromCurrent: true });
  }

  /** Hands the template to the editor behind the manager, which applies it. */
  apply(template: UserPresetTemplate): void {
    this.dialogRef.close({ template });
  }

  /** The first operation the template has options for, such as `mount` or `sync`. */
  private firstOperation(template: UserPresetTemplate): PrimaryActionType | undefined {
    return OPERATION_REGISTRY.find(
      op => op.isPrimary && Object.keys(template.values[op.key as TemplateCategory] ?? {}).length
    )?.key as PrimaryActionType | undefined;
  }

  /** Whether the template can become a profile: it has an operation that profiles exist for. */
  canAddProfile(template: UserPresetTemplate): boolean {
    const operation = this.firstOperation(template);
    return !!operation && operation in REMOTE_CONFIG_KEYS;
  }

  /** A Quick Run of the template's first operation, with the template's options filled in. */
  createQuickRun(template: UserPresetTemplate): void {
    this.dialogRef.close();
    this.modalService.openQuickRunEditor({
      initialOpType: this.firstOperation(template) ?? 'sync',
      template,
    });
  }

  /** Opens the remote's profile editor on a new profile made of the template, not yet saved. */
  addProfile(template: UserPresetTemplate, remote: Remote): void {
    const operation = this.firstOperation(template);
    if (!operation) return;
    const profile = buildTemplateProfile(
      template,
      operation as FlagType,
      this.remoteFacade.remoteSettings()[remote.name] ?? {},
      remote.name
    );
    if (!profile) return;
    this.dialogRef.close();
    this.modalService.openRemoteConfig({
      remoteName: remote.name,
      remoteType: remote.type,
      editTarget: operation,
      targetProfile: profile.name,
      initialProfile: profile,
    });
  }

  isBuiltIn(template: UserPresetTemplate): boolean {
    return template.id.startsWith(BUILT_IN_PREFIX);
  }

  /** A built-in template is not changed: editing it starts a new template from a copy. */
  edit(template: UserPresetTemplate): void {
    const { id, ...draft } = structuredClone(template);
    this.editing.set(
      this.isBuiltIn(template) ? { draft, fromCurrent: false } : { id, draft, fromCurrent: false }
    );
  }

  duplicate(template: UserPresetTemplate): void {
    this.userTemplateService.saveTemplate({
      name: this.translate.instant('templates.copyName', { name: template.name }),
      description: template.description,
      values: structuredClone(template.values),
    });
  }

  async remove(template: UserPresetTemplate): Promise<void> {
    const confirmed = await this.notificationService.confirmModal(
      this.translate.instant('templates.deleteTemplate'),
      this.translate.instant('templates.deleteConfirm', { name: template.name }),
      this.translate.instant('common.delete'),
      this.translate.instant('common.cancel'),
      { icon: 'warning', color: 'warn' }
    );
    if (confirmed) this.userTemplateService.deleteTemplate(template.id);
  }

  onSaved(draft: TemplateDraft): void {
    const id = this.editing()?.id;
    if (id) this.userTemplateService.updateTemplate({ id, ...draft });
    else this.userTemplateService.saveTemplate(draft);
    this.editing.set(null);
  }

  /** Back to the list; edits that were not saved are given up only when the user agrees. */
  async back(): Promise<void> {
    if (await this.canLeaveEditor()) this.editing.set(null);
  }

  async onClose(): Promise<void> {
    if (await this.canLeaveEditor()) this.dialogRef.close();
  }

  /** Escape steps out of the editor first, then closes the dialog, unless a question is open. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.dialog.openDialogs.at(-1) !== this.dialogRef) return;
    void (this.editing() ? this.back() : this.onClose());
  }

  private async canLeaveEditor(): Promise<boolean> {
    if (!this.editor()?.isDirty()) return true;
    return this.notificationService.confirmModal(
      this.translate.instant('flow.workflow.unsavedChanges'),
      this.translate.instant('templates.discardConfirm'),
      this.translate.instant('flow.workflow.discard'),
      this.translate.instant('common.cancel'),
      { icon: 'warning', color: 'warn' }
    );
  }
}
