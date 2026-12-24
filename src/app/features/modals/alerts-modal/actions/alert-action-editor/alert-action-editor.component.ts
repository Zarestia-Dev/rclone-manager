import { Component, inject, ChangeDetectionStrategy, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { merge } from 'rxjs';
import {
  ReactiveFormsModule,
  FormBuilder,
  Validators,
  FormArray,
  FormGroup,
  FormControl,
  AbstractControl,
  ValidatorFn,
} from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { EscapeCloseDirective } from '../../../../../shared/directives/escape-close.directive';
import { PillDirective } from '../../../../../shared/directives/pill.directive';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { AlertAction, AlertActionKind, ScriptAction } from '@app/types';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { integerValidator } from 'src/app/shared/validators';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';

type HeaderFormGroup = FormGroup<{
  key: FormControl<string>;
  value: FormControl<string>;
}>;

type ActionFieldKey =
  | 'url'
  | 'command'
  | 'bot_token'
  | 'chat_id'
  | 'phone'
  | 'apikey'
  | 'gateway_url'
  | 'host'
  | 'topic'
  | 'smtp_server'
  | 'to';

/** A whole number the backend can read; an empty number field holds `null`. */
const wholeNumber = (min: number, max = Number.MAX_SAFE_INTEGER): ValidatorFn[] => [
  Validators.required,
  integerValidator(),
  Validators.min(min),
  Validators.max(max),
];

/** The arguments of a command line; one in quotes may hold spaces. */
function splitArgs(line: string): string[] {
  return (line.match(/(?:"[^"]*"|'[^']*'|\S)+/g) ?? []).map(arg =>
    arg.replace(/"([^"]*)"|'([^']*)'/g, '$1$2')
  );
}

/** The line `splitArgs` reads `args` from. */
function joinArgs(args: string[]): string {
  return args
    .map(arg => (arg && !/[\s"']/.test(arg) ? arg : `"${arg.replaceAll('"', `"'"'"`)}"`))
    .join(' ');
}

@Component({
  selector: 'app-alert-action-editor',
  templateUrl: './alert-action-editor.component.html',
  styleUrls: [
    './alert-action-editor.component.scss',
    '../../../../../styles/_alert-editor.scss',
    '../../../../../styles/_shared-modal.scss',
  ],
  hostDirectives: [EscapeCloseDirective],
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonToggleModule,
    MatSlideToggleModule,
    TranslatePipe,
    PillDirective,
    AlertBannerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertActionEditorComponent {
  private readonly fb = inject(FormBuilder);
  private readonly dialogRef = inject(MatDialogRef<AlertActionEditorComponent>);
  public readonly alertService = inject(AlertService);
  private readonly fileSystem = inject(FileSystemService);

  private readonly dialogData = inject(MAT_DIALOG_DATA) as { actionId?: string } | undefined;
  readonly data?: AlertAction;
  templateKeys = signal<string[]>([]);

  readonly kinds: AlertActionKind[] = [
    ...(isServerMode() ? [] : (['os_toast'] as const)),
    'webhook',
    'script',
    'telegram',
    'whatsapp',
    'mqtt',
    'email',
  ];

  get selectedKindIcon(): string {
    return this.alertService.getActionIcon(this.form.controls.kind.value);
  }

  /** The Bot API says 32-bit signed integers are safe for its Integer fields. */
  readonly maxTelegramTopicId = 2_147_483_647;

  readonly form = this.fb.nonNullable.group({
    id: [''],
    name: ['', Validators.required],
    kind: ['webhook' as AlertActionKind, Validators.required],
    enabled: [true],
    // Webhook
    url: [''],
    method: ['POST'],
    body_template: ['{{title}}: {{body}}'],
    timeout_secs: [10, wholeNumber(1)],
    tls_verify: [true],
    retry_count: [1, wholeNumber(0, 255)],
    headers: this.fb.array<HeaderFormGroup>([]),
    // Script
    command: [''],
    argsRaw: [''],
    // Telegram
    telegram_mode: ['bot' as 'bot' | 'botless'],
    bot_token: [''],
    chat_id: [''],
    message_thread_id: new FormControl<number | null>(null, [
      integerValidator(),
      Validators.min(1),
      Validators.max(this.maxTelegramTopicId),
    ]),
    // WhatsApp
    phone: [''],
    apikey: [''],
    whatsapp_provider: ['callmebot' as 'callmebot' | 'custom_gateway'],
    gateway_url: [''],
    // MQTT
    host: ['localhost'],
    port: [1883, wholeNumber(1, 65535)],
    use_tls: [false],
    topic: ['rclone/alerts'],
    qos: [0],
    retain: [false],
    // Email
    smtp_server: [''],
    smtp_port: [587, wholeNumber(0, 65535)],
    from: [''],
    to: [''],
    subject_template: ['Rclone Alert: {{title}}'],
    encryption: ['starttls'],
    username: [''],
    password: [''],
  });

  constructor() {
    const actionId = this.dialogData?.actionId;
    this.data = actionId ? this.alertService.actions().find(a => a.id === actionId) : undefined;

    if (this.data) {
      this.patchFormWithAction(this.data);
    }

    this.updateValidators();
    merge(
      this.form.controls.kind.valueChanges,
      this.form.controls.telegram_mode.valueChanges,
      this.form.controls.whatsapp_provider.valueChanges
    )
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.updateValidators());
    void this.alertService.getTemplateKeys().then(keys => this.templateKeys.set(keys));
  }

  private patchFormWithAction(action: AlertAction): void {
    this.form.patchValue({
      id: action.id,
      name: action.name,
      kind: action.kind,
      enabled: action.enabled,
    });

    switch (action.kind) {
      case 'webhook': {
        this.headers.clear();
        if (action.headers) {
          Object.entries(action.headers).forEach(([key, value]) => {
            this.headers.push(this.fb.nonNullable.group({ key: [key], value: [value] }));
          });
        }
        this.form.patchValue({
          url: action.url,
          method: action.method,
          body_template: action.body_template,
          timeout_secs: action.timeout_secs,
          tls_verify: action.tls_verify,
          retry_count: action.retry_count,
        });
        break;
      }

      case 'script':
        this.form.patchValue({
          command: action.command,
          argsRaw: joinArgs(action.args),
          timeout_secs: action.timeout_secs,
          retry_count: action.retry_count,
        });
        break;

      case 'telegram':
        this.form.patchValue({
          telegram_mode: action.mode || 'bot',
          bot_token: action.bot_token,
          chat_id: action.chat_id,
          message_thread_id: action.message_thread_id ?? null,
          body_template: action.body_template,
          timeout_secs: action.timeout_secs,
          retry_count: action.retry_count,
        });
        break;

      case 'whatsapp':
        this.form.patchValue({
          phone: action.phone,
          apikey: action.apikey,
          whatsapp_provider: action.provider || 'callmebot',
          gateway_url: action.gateway_url || '',
          body_template: action.body_template,
          timeout_secs: action.timeout_secs,
          retry_count: action.retry_count,
        });
        break;

      case 'mqtt':
        this.form.patchValue({
          host: action.host,
          port: action.port,
          use_tls: action.use_tls,
          topic: action.topic,
          username: action.username,
          password: action.password,
          qos: action.qos,
          retain: action.retain,
          body_template: action.body_template,
          timeout_secs: action.timeout_secs,
          retry_count: action.retry_count,
        });
        break;

      case 'email':
        this.form.patchValue({
          smtp_server: action.smtp_server,
          smtp_port: action.smtp_port,
          username: action.username,
          password: action.password,
          from: action.from,
          to: action.to,
          subject_template: action.subject_template,
          body_template: action.body_template,
          encryption: action.encryption,
          timeout_secs: action.timeout_secs,
          retry_count: action.retry_count,
        });
        break;

      case 'os_toast':
        break;
    }
  }

  // ── Validators ───────────────────────────────────────────────────

  private updateValidators(): void {
    const dynamicFields: ActionFieldKey[] = [
      'url',
      'command',
      'bot_token',
      'chat_id',
      'phone',
      'apikey',
      'gateway_url',
      'host',
      'topic',
      'smtp_server',
      'to',
    ];
    dynamicFields.forEach(f => this.form.controls[f].clearValidators());

    const kind = this.form.controls.kind.value;
    const setRequired = (fields: ActionFieldKey[]): void =>
      fields.forEach(f => this.form.controls[f].setValidators([Validators.required]));

    if (kind === 'webhook') {
      setRequired(['url']);
    } else if (kind === 'script') {
      setRequired(['command']);
    } else if (kind === 'telegram') {
      const mode = this.form.controls.telegram_mode.value;
      if (mode === 'bot') {
        setRequired(['bot_token', 'chat_id']);
      } else {
        setRequired(['chat_id']);
      }
    } else if (kind === 'whatsapp') {
      const provider = this.form.controls.whatsapp_provider.value;
      if (provider === 'callmebot') {
        setRequired(['phone', 'apikey']);
      } else {
        setRequired(['phone', 'gateway_url']);
      }
    } else if (kind === 'mqtt') {
      setRequired(['host', 'topic']);
    } else if (kind === 'email') {
      setRequired(['smtp_server', 'to']);
    }

    dynamicFields.forEach(f => this.form.controls[f].updateValueAndValidity());

    // A number of a kind that is not shown must not keep the form from being saved.
    const { port, smtp_port, timeout_secs, retry_count, message_thread_id } = this.form.controls;
    const shown: [AbstractControl, boolean][] = [
      [port, kind === 'mqtt'],
      [smtp_port, kind === 'email'],
      [timeout_secs, kind !== 'os_toast'],
      [retry_count, kind !== 'os_toast'],
      [message_thread_id, kind === 'telegram' && this.form.controls.telegram_mode.value === 'bot'],
    ];
    shown.forEach(([control, isShown]) => (isShown ? control.enable() : control.disable()));
  }

  /** What is wrong with a number, as a text key and its parameters. */
  numberError({ errors }: AbstractControl): { key: string; params?: { val: number } } | null {
    if (!errors) return null;
    if (errors['required']) return { key: 'common.required' };
    if (errors['min']) return { key: 'shared.validation.min', params: { val: errors['min'].min } };
    if (errors['max'])
      return { key: 'modals.preferences.validation.max', params: { val: errors['max'].max } };
    return { key: 'validators.integer' };
  }

  // ── Headers ──────────────────────────────────────────────────────

  get headers(): FormArray<HeaderFormGroup> {
    return this.form.controls.headers;
  }

  addHeader(): void {
    this.headers.push(this.fb.nonNullable.group({ key: [''], value: [''] }));
  }

  removeHeader(index: number): void {
    this.headers.removeAt(index);
  }

  // ── Script browse ────────────────────────────────────────────────

  async browseScript(): Promise<void> {
    try {
      const path = await this.fileSystem.selectFile();
      if (path) {
        this.form.patchValue({ command: path });
      }
    } catch {
      /* user cancelled */
    }
  }

  // ── Presets ──────────────────────────────────────────────────────

  applyPreset(preset: 'discord' | 'slack'): void {
    const hasContentType = this.headers.controls.some(
      h => h.controls.key.value.toLowerCase() === 'content-type'
    );

    if (preset === 'discord') {
      this.form.patchValue({
        method: 'POST',
        body_template: JSON.stringify(
          {
            embeds: [
              {
                title: '{{title}}',
                description: '{{body}}',
                color: 5814783,
                fields: [
                  { name: 'Severity', value: '{{severity}}', inline: true },
                  { name: 'Time', value: '{{timestamp}}', inline: true },
                ],
              },
            ],
          },
          null,
          2
        ),
      });
    } else {
      this.form.patchValue({
        method: 'POST',
        body_template: JSON.stringify(
          {
            text: '*{{title}}*\n{{body}}\n_Severity: {{severity}}_',
          },
          null,
          2
        ),
      });
    }

    if (!hasContentType) {
      this.headers.push(
        this.fb.nonNullable.group({ key: ['Content-Type'], value: ['application/json'] })
      );
    }
  }

  // ── Save / Cancel ────────────────────────────────────────────────

  save(): void {
    if (this.form.invalid) return;

    const val = this.form.getRawValue();
    const base = { id: val.id || '', name: val.name, enabled: val.enabled };
    let action: AlertAction;

    switch (val.kind) {
      case 'webhook': {
        const headerMap: Record<string, string> = {};
        this.headers.controls.forEach(h => {
          const key = h.controls.key.value.trim();
          const value = h.controls.value.value;
          if (key && value) headerMap[key] = value;
        });
        action = {
          ...base,
          kind: 'webhook',
          url: val.url,
          method: val.method,
          headers: headerMap,
          body_template: val.body_template,
          timeout_secs: val.timeout_secs,
          tls_verify: val.tls_verify,
          retry_count: val.retry_count,
        };
        break;
      }

      case 'script':
        action = {
          ...base,
          kind: 'script',
          command: val.command,
          args: splitArgs(val.argsRaw),
          timeout_secs: val.timeout_secs,
          retry_count: val.retry_count,
          env_vars: this.data?.kind === 'script' ? (this.data as ScriptAction).env_vars : {},
        };
        break;

      case 'telegram':
        action = {
          ...base,
          kind: 'telegram',
          mode: val.telegram_mode,
          bot_token: val.bot_token,
          chat_id: val.chat_id,
          ...(val.telegram_mode === 'bot' && val.message_thread_id
            ? { message_thread_id: val.message_thread_id }
            : {}),
          body_template: val.body_template,
          timeout_secs: val.timeout_secs,
          retry_count: val.retry_count,
        };
        break;

      case 'whatsapp':
        action = {
          ...base,
          kind: 'whatsapp',
          phone: val.phone,
          apikey: val.apikey,
          provider: val.whatsapp_provider,
          gateway_url: val.gateway_url || undefined,
          body_template: val.body_template,
          timeout_secs: val.timeout_secs,
          retry_count: val.retry_count,
        };
        break;

      case 'mqtt':
        action = {
          ...base,
          kind: 'mqtt',
          host: val.host,
          port: val.port,
          use_tls: val.use_tls,
          topic: val.topic,
          username: val.username,
          password: val.password,
          qos: val.qos,
          retain: val.retain,
          body_template: val.body_template,
          timeout_secs: val.timeout_secs,
          retry_count: val.retry_count,
        };
        break;

      case 'email':
        action = {
          ...base,
          kind: 'email',
          smtp_server: val.smtp_server,
          smtp_port: val.smtp_port,
          username: val.username,
          password: val.password,
          from: val.from,
          to: val.to,
          subject_template: val.subject_template,
          body_template: val.body_template,
          encryption: val.encryption as 'none' | 'tls' | 'starttls',
          timeout_secs: val.timeout_secs,
          retry_count: val.retry_count,
        };
        break;

      case 'os_toast':
        action = {
          ...base,
          kind: 'os_toast',
        };
        break;
    }

    this.dialogRef.close(action);
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
