import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { CdkMenuModule } from '@angular/cdk/menu';
import { FormsModule } from '@angular/forms';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDrawerMode, MatSidenavModule } from '@angular/material/sidenav';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
  type Text,
} from '@codemirror/state';
import { Decoration, type DecorationSet } from '@codemirror/view';
import { EditorView, basicSetup } from 'codemirror';
import { StreamLanguage } from '@codemirror/language';
import { properties } from '@codemirror/legacy-modes/mode/properties';

import type { RcloneConfigFile } from '@app/types';
import type { WorkflowRef } from 'src/app/flow/workflow/types/workflow.types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { RemoteUsageService } from 'src/app/services/remote/remote-usage.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { syncResponsiveSidebar } from 'src/app/shared/utils/responsive.util';
import { splitLineBreaks, type TextFile } from 'src/app/shared/utils/binary-signature.util';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { CodeEditorToolbarComponent } from 'src/app/shared/components/code-editor-toolbar/code-editor-toolbar.component';
import { MascotComponent } from 'src/app/shared/components/mascot/mascot.component';
import { codeEditorExtensions } from 'src/app/shared/components/code-editor-toolbar/code-editor.extensions';
import {
  confSections,
  pasteError,
  sectionName,
  sectionText,
  type ConfSection,
} from 'src/app/services/remote/utils/rclone-conf-import.util';

/** Narrower than this, the remote list slides over the editor. */
const SIDEBAR_BREAKPOINT_PX = 768;
const INCORRECT_PASSWORD = 'backendErrors.security.incorrectPassword';
const CHANGED_ON_DISK = 'backendErrors.configEditor.changedOnDisk';

/** The `[section]` the line `number` belongs to: the nearest one at or above it. */
function sectionAt(doc: Text, number: number): string | null {
  for (let at = number; at >= 1; at--) {
    const name = sectionName(doc.line(at).text);
    if (name) return name;
  }
  return null;
}

/** A key that rclone reads as an obscured password, with a value. */
const OBSCURED_PASSWORD = /^[ \t]*(?:pass|password2?)[ \t]*=[ \t]*\S/m;

const TIA_CLOSED_KEY = 'configEditor.tiaClosed';

/** What Tia says about the file, by its key in `modals.configEditor.tia`. */
type ConfigTip = 'secrets' | 'save' | 'notEncrypted' | 'inUse' | 'crypt' | 'obscured' | 'copy';

/** How a remote in use is marked: running work, or only what is saved for it. */
type RemoteMark = 'active' | 'saved';

/** A remote in the side list: one of the file, or one in use that the text no longer has. */
export interface OutlineRow {
  name: string;
  type: string;
  icon: string;
  mounted: boolean;
  serving: boolean;
  running: boolean;
  /** Profiles, Quick Runs, automations and workflows saved for the remote. */
  savedCount: number;
  missing: boolean;
  mark: RemoteMark | null;
  /** What runs on the remote (mounts, serves, jobs), one line each, for the title of its mark. */
  usage: string;
  /** What is saved for the remote, one line per kind, for the title of its count. */
  saved: string;
}

const setRemoteMarks = StateEffect.define<ReadonlyMap<string, RemoteMark>>();

function markSections(doc: Text, marks: ReadonlyMap<string, RemoteMark>): DecorationSet {
  if (marks.size === 0) return Decoration.none;
  const builder = new RangeSetBuilder<Decoration>();
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    const mark = marks.get(sectionName(line.text) ?? '');
    if (mark) builder.add(line.from, line.from, Decoration.line({ class: `cm-remote-${mark}` }));
  }
  return builder.finish();
}

/** Marks the `[section]` line of every remote in `setRemoteMarks`, wherever it moves to. */
const remoteMarksField = StateField.define<{
  marks: ReadonlyMap<string, RemoteMark>;
  decorations: DecorationSet;
}>({
  create: () => ({ marks: new Map(), decorations: Decoration.none }),
  update(value, transaction) {
    let marks = value.marks;
    for (const effect of transaction.effects) {
      if (effect.is(setRemoteMarks)) marks = effect.value;
    }
    if (marks === value.marks && !transaction.docChanged) return value;
    return { marks, decorations: markSections(transaction.state.doc, marks) };
  },
  provide: field => EditorView.decorations.from(field, value => value.decorations),
});

/** The `[section]` line of a remote in use gets a bar in the colour of its marks. */
const remoteMarks: Extension = [
  remoteMarksField,
  EditorView.baseTheme({
    '.cm-remote-active': { boxShadow: 'inset 3px 0 0 var(--warn-color)' },
    '.cm-remote-saved': { boxShadow: 'inset 3px 0 0 var(--accent-color)' },
  }),
];

function sameRows(a: OutlineRow[], b: OutlineRow[]): boolean {
  return (
    a.length === b.length &&
    a.every((row, i) => (Object.keys(row) as (keyof OutlineRow)[]).every(k => row[k] === b[i][k]))
  );
}

/** Edits the active backend's rclone config file as text. */
@Component({
  selector: 'app-config-editor-modal',
  imports: [
    CdkMenuModule,
    FormsModule,
    MatButtonModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSidenavModule,
    TranslatePipe,
    AlertBannerComponent,
    CodeEditorToolbarComponent,
    MascotComponent,
    PillDirective,
  ],
  templateUrl: './config-editor-modal.component.html',
  styleUrls: ['./config-editor-modal.component.scss', '../../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfigEditorModalComponent implements OnInit, OnDestroy {
  private readonly dialogRef = inject(MatDialogRef<ConfigEditorModalComponent>);
  private readonly clipboard = inject(Clipboard);
  private readonly dialog = inject(MatDialog);
  private readonly backendService = inject(BackendService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly remoteUsage = inject(RemoteUsageService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  private readonly iconService = inject(IconService);
  private readonly modalService = inject(ModalService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly language = toSignal(this.translate.onLangChange);

  readonly file = signal<RcloneConfigFile | null>(null);
  readonly isSidebarOpen = signal(window.innerWidth * 0.9 >= SIDEBAR_BREAKPOINT_PX);
  readonly sidebarMode = signal<MatDrawerMode>('side');
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly passwordError = signal('');
  readonly showPassword = signal(false);
  readonly unlocking = signal(false);
  readonly saving = signal(false);
  readonly saveError = signal('');
  /** The file changed on disk after it was read, so the edits cannot be saved over it. */
  readonly changedOnDisk = signal(false);
  readonly codeEditor = signal<EditorView | null>(null);
  readonly fileName = computed(() => this.file()?.path.split(/[\\/]/).pop() ?? '');

  password = '';
  /** The password the file was opened with; the save encrypts with it again. */
  private openedWith: string | undefined;
  private readonly savedText = signal('');
  /** The line break of the file: the editor holds `\n`, a file of `\r\n` is saved as it was. */
  private lineBreak: TextFile['lineBreak'] = '\n';
  /** The text to put in the editor; an object, so that the same text again still shows. */
  private readonly editorText = signal<{ text: string } | null>(null);
  private readonly editorContainer = viewChild<ElementRef<HTMLDivElement>>('editorContainer');
  /** The remotes the file had when it was opened: the ones whose removal can break something. */
  private readonly openedSections = signal<ConfSection[]>([]);
  /** The workflows that use a remote; the backend knows them, so they are asked once per open. */
  private readonly workflows = signal<Record<string, WorkflowRef[]>>({});
  private readonly text = signal('');
  readonly dirty = computed(() => this.text() !== this.savedText());
  /** The remote whose section holds the cursor. */
  readonly cursorSection = signal<string | null>(null);

  /** The `[sections]` of the text; typing inside one does not change them, nor what is built from them. */
  private readonly sections = computed(() => confSections(this.text()), {
    equal: (a, b) =>
      a.length === b.length &&
      a.every((section, i) => section.name === b[i].name && section.type === b[i].type),
  });

  /** Names the text gives to more than one section: rclone merges them into one remote. */
  readonly duplicateRemotes = computed(() => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const { name } of this.sections()) (seen.has(name) ? repeated : seen).add(name);
    return [...repeated];
  });

  /**
   * Every remote of the edited text with what runs on it and what is saved for it, as the delete
   * remote modal lists it, followed by the remotes in use that the text no longer has.
   */
  readonly outline = computed<OutlineRow[]>(
    () => {
      this.language();
      const present = this.sections();
      const names = new Set(present.map(section => section.name));
      const missing = this.openedSections()
        .filter(section => !names.has(section.name))
        .map(section => this.describeRemote(section, true))
        .filter(row => row.mark);
      return [...present.map(section => this.describeRemote(section, false)), ...missing];
    },
    // Every job's progress changes the jobs the rows are built from; most of them change no row.
    { equal: sameRows }
  );

  /** Remotes in use that the edited text no longer has: removing or renaming one breaks its users. */
  readonly missingRemotes = computed(() =>
    this.outline()
      .filter(row => row.missing)
      .map(row => row.name)
  );

  private readonly storage = inject(LocalStorageService);
  /** The user closed what Tia says here; it stays closed until they ask for it. */
  readonly tia = signal<'here' | 'leaving' | 'gone'>(
    this.storage.get(TIA_CLOSED_KEY, false) ? 'gone' : 'here'
  );
  private readonly mascot = viewChild(MascotComponent);
  readonly mascotShown = inject(AppSettingsService).isMascotShown;
  readonly cryptRemotes = computed(() =>
    this.sections()
      .filter(section => section.type === 'crypt')
      .map(section => section.name)
      .join(', ')
  );

  /** Apart from the tips, so that typing does not build them again. */
  private readonly hasObscuredPassword = computed(() => OBSCURED_PASSWORD.test(this.text()));

  /** What Tia can tell about this file, the warnings first. */
  private readonly tips = computed<ConfigTip[]>(() => {
    const tips: [ConfigTip, boolean][] = [
      ['secrets', true],
      ['notEncrypted', this.file()?.encrypted === false],
      ['crypt', this.cryptRemotes() !== ''],
      ['inUse', this.outline().some(row => row.mark && !row.missing)],
      ['obscured', this.hasObscuredPassword()],
      ['copy', this.sections().length > 0],
      ['save', true],
    ];
    return tips.filter(([, applies]) => applies).map(([tip]) => tip);
  });
  private readonly chosenTip = signal<ConfigTip>('secrets');
  /** The chosen one, until an edit makes it untrue. */
  readonly tip = computed(() =>
    this.tips().includes(this.chosenTip()) ? this.chosenTip() : 'secrets'
  );

  constructor() {
    syncResponsiveSidebar(
      SIDEBAR_BREAKPOINT_PX,
      this.sidebarMode,
      this.isSidebarOpen,
      undefined,
      this.host.nativeElement
    );

    // The `[section]` lines of the remotes in the text that something uses are marked.
    effect(() => {
      const marks = new Map(
        this.outline().flatMap(row =>
          row.mark && !row.missing ? [[row.name, row.mark] as const] : []
        )
      );
      this.codeEditor()?.dispatch({ effects: setRemoteMarks.of(marks) });
    });

    // The container is drawn only once the file is there, so the editor waits for both.
    effect(() => {
      const container = this.editorContainer()?.nativeElement;
      const pending = this.editorText();
      if (container && pending) {
        untracked(() => this.createEditor(container, pending.text));
      }
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  ngOnDestroy(): void {
    this.codeEditor()?.destroy();
  }

  /**
   * Reads the file; an encrypted one waits for its password. `quiet` keeps what is on screen
   * while it reads, as the unlock card does.
   */
  async load(password = this.openedWith, quiet = false): Promise<void> {
    if (!quiet) this.loading.set(true);
    this.loadError.set('');
    this.passwordError.set('');
    this.saveError.set('');
    this.changedOnDisk.set(false);
    try {
      const file = await this.backendService.readConfigFile(password);
      this.file.set(file);
      if (file.content !== null) {
        this.openedWith = password;
        this.password = '';
        this.showEditor(file.content);
      }
    } catch (error) {
      if (password !== undefined && String(error).includes(INCORRECT_PASSWORD)) {
        // The file was encrypted with another password since it was opened: ask for it again.
        this.openedWith = undefined;
        this.file.update(file => file && { ...file, encrypted: true, content: null });
        this.passwordError.set(this.backendTranslation.translateBackendMessage(error));
      } else {
        this.loadError.set(this.backendTranslation.translateBackendMessage(error));
      }
    } finally {
      this.loading.set(false);
    }
  }

  async unlock(): Promise<void> {
    if (!this.password || this.unlocking()) return;
    this.unlocking.set(true);
    try {
      await this.load(this.password, true);
    } finally {
      this.unlocking.set(false);
    }
  }

  async save(): Promise<void> {
    const file = this.file();
    const view = this.codeEditor();
    if (!file || !view || this.saving()) return;
    if (
      !(await this.confirmRisk(
        'modals.configEditor.missingTitle',
        'modals.configEditor.missing',
        this.missingRemotes()
      )) ||
      !(await this.confirmRisk(
        'modals.configEditor.duplicateTitle',
        'modals.configEditor.duplicate',
        this.duplicateRemotes()
      ))
    ) {
      return;
    }
    this.saving.set(true);
    this.saveError.set('');
    try {
      const content = view.state.doc.toString().replaceAll('\n', this.lineBreak);
      await this.backendService.writeConfigFile(content, file.revision, this.openedWith);
      this.dialogRef.close(true);
    } catch (error) {
      this.changedOnDisk.set(String(error).includes(CHANGED_ON_DISK));
      this.saveError.set(this.backendTranslation.translateBackendMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  /** Asks before a save that breaks what uses the remotes `names`; true when there is nothing to ask. */
  private async confirmRisk(titleKey: string, textKey: string, names: string[]): Promise<boolean> {
    if (names.length === 0) return true;
    return this.notificationService.confirmModal(
      titleKey,
      this.translate.instant(textKey, { names: names.join(', ') }),
      'common.save',
      'common.cancel',
      { icon: 'warning', color: 'warn' }
    );
  }

  /** Asks before edits that were not saved are thrown away. */
  async close(): Promise<void> {
    if (
      this.dirty() &&
      !(await this.notificationService.confirmModal(
        'flow.workflow.unsavedChanges',
        this.translate.instant('modals.configEditor.discardConfirm'),
        'flow.workflow.discard',
        'common.cancel',
        { icon: 'warning', color: 'warn' }
      ))
    ) {
      return;
    }
    this.dialogRef.close();
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    const top = this.dialog.openDialogs.at(-1);
    if (event.defaultPrevented || (top && top !== this.dialogRef)) return;
    void this.close();
  }

  private showEditor(raw: string): void {
    const { text: content, lineBreak } = splitLineBreaks(raw);
    this.lineBreak = lineBreak;
    this.savedText.set(content);
    this.text.set(content);
    this.cursorSection.set(null);
    this.tiaLeft();
    const sections = confSections(content);
    this.openedSections.set(sections);
    this.workflows.set({});
    void this.loadWorkflows(sections);
    this.editorText.set({ text: content });
  }

  private describeRemote(section: ConfSection, missing: boolean): OutlineRow {
    const { name } = section;
    const usage = this.remoteUsage.usage(name);
    const workflows = this.workflows()[name] ?? [];
    const savedCount =
      usage.profiles.length + usage.quickRuns.length + usage.automations.length + workflows.length;
    const mounted = usage.mounts.length > 0;
    const serving = usage.serves.length > 0;
    const running = usage.jobs.length > 0;
    const type = section.type || this.remoteFacade.getRemote(name)?.type || '';
    const t = (key: string, params?: object): string => this.translate.instant(key, params);
    const count = (key: string, n: number): string[] => (n ? [t(key, { count: n })] : []);
    return {
      name,
      type,
      icon: this.iconService.getIconName(type || 'generic'),
      mounted,
      serving,
      running,
      savedCount,
      missing,
      mark: mounted || serving || running ? 'active' : savedCount > 0 ? 'saved' : null,
      usage: [
        ...usage.mounts.map(m => `${t('home.deleteRemote.types.mount')}: ${m.mount_point}`),
        ...usage.serves.map(
          s => `${t('home.deleteRemote.types.serve')}: ${s.params.type.toUpperCase()} ${s.addr}`
        ),
        ...usage.jobs.map(j => `#${j.jobid} ${j.job_type}`),
      ].join('\n'),
      saved: [
        ...count('home.deleteRemote.savedProfilesTitle', usage.profiles.length),
        ...count('home.deleteRemote.quickRunsTitle', usage.quickRuns.length),
        ...count('home.deleteRemote.automationsTitle', usage.automations.length),
        ...count('home.deleteRemote.workflowsTitle', workflows.length),
      ].join('\n'),
    };
  }

  private async loadWorkflows(sections: ConfSection[]): Promise<void> {
    const names = [...new Set(sections.map(section => section.name))];
    try {
      const found = await this.workflowStorage.listWorkflowsUsingRemotes(names);
      // A newer open of the file has its own list.
      if (this.openedSections() === sections) this.workflows.set(found);
    } catch (error) {
      console.error('Could not list the workflows using the remotes:', error);
    }
  }

  /**
   * Opens the backend's Security tab, where the file is encrypted, decrypted or given a new
   * password. Each of those rewrites the file, which is then read again unless there are edits.
   */
  async openSecurity(): Promise<void> {
    await firstValueFrom(
      this.modalService
        .openBackend({ securityOf: this.backendService.activeBackend() })
        .afterClosed()
    );
    const opened = this.file();
    if (!opened || this.dirty()) return;
    try {
      const current = await this.backendService.readConfigFile();
      if (current.revision === opened.revision) return;
    } catch {
      // `load` shows why the file cannot be read.
    }
    this.openedWith = undefined;
    await this.load();
  }

  /** Copies a remote's section as it is in the editor now, so unsaved edits are included. */
  copySection(name: string): void {
    this.copy(sectionText(this.text(), name));
  }

  copy(text: string | null): void {
    if (text === null) return;
    if (this.clipboard.copy(text)) {
      this.notificationService.showSuccess(this.translate.instant('common.copied'));
    } else {
      this.notificationService.showError(this.translate.instant('common.copyFailed'));
    }
  }

  /** Adds the remote sections on the clipboard to the end of the text and shows them. */
  async pasteRemote(): Promise<void> {
    const view = this.codeEditor();
    if (!view) return;
    let pasted: string;
    try {
      pasted = isServerMode()
        ? await navigator.clipboard.readText()
        : await (await import('@tauri-apps/plugin-clipboard-manager')).readText();
    } catch {
      this.notificationService.showError(
        this.translate.instant('modals.configEditor.clipboardUnreadable')
      );
      return;
    }
    const error = pasteError(pasted);
    if (error) {
      const reason = this.translate.instant(`wizards.confImport.errors.${error.key}`, {
        line: error.key === 'invalidLine' ? error.line : undefined,
      });
      this.notificationService.showError(
        this.translate.instant('modals.configEditor.pasteInvalid', { reason })
      );
      return;
    }
    if (this.sidebarMode() === 'over') this.isSidebarOpen.set(false);
    const { doc } = view.state;
    // One blank line between the old text and the new section.
    const newlines = doc.sliceString(Math.max(0, doc.length - 2)).match(/\n*$/)?.[0].length ?? 0;
    const lead = doc.length === 0 ? '' : '\n'.repeat(Math.max(0, 2 - newlines));
    const start = doc.length + lead.length;
    view.dispatch({
      changes: { from: doc.length, insert: `${lead}${pasted.replace(/^\uFEFF/, '').trim()}\n` },
      selection: { anchor: start },
      effects: EditorView.scrollIntoView(start, { y: 'start' }),
    });
    view.focus();
  }

  showTia(): void {
    this.isSidebarOpen.set(true);
    this.tia.set('here');
    this.storage.set(TIA_CLOSED_KEY, false);
  }

  /** The words go at once, Tia after them on its own feet, or nearly. */
  closeTia(): void {
    this.storage.set(TIA_CLOSED_KEY, true);
    const mascot = this.mascot();
    this.tia.set(mascot ? 'leaving' : 'gone');
    mascot?.trip();
  }

  /** The fall is over, or what Tia falls in has gone before that. */
  tiaLeft(): void {
    this.tia.update(tia => (tia === 'leaving' ? 'gone' : tia));
  }

  nextTip(): void {
    const tips = this.tips();
    this.chosenTip.set(tips[(tips.indexOf(this.tip()) + 1) % tips.length]);
  }

  /** Puts the cursor on the `[section]` line of a remote. */
  goToRemote(name: string): void {
    const view = this.codeEditor();
    if (!view) return;
    if (this.sidebarMode() === 'over') this.isSidebarOpen.set(false);
    for (let number = 1; number <= view.state.doc.lines; number++) {
      const line = view.state.doc.line(number);
      if (sectionName(line.text) === name) {
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'start' }),
        });
        view.focus();
        return;
      }
    }
  }

  private createEditor(container: HTMLElement, content: string): void {
    this.codeEditor()?.destroy();
    const view = new EditorView({
      parent: container,
      state: EditorState.create({
        doc: content,
        extensions: [
          basicSetup,
          codeEditorExtensions(this.translate),
          StreamLanguage.define(properties),
          remoteMarks,
          EditorView.updateListener.of(update => {
            if (update.docChanged) this.text.set(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) {
              const { doc, selection } = update.state;
              this.cursorSection.set(sectionAt(doc, doc.lineAt(selection.main.head).number));
            }
          }),
        ],
      }),
    });
    this.codeEditor.set(view);
  }
}
