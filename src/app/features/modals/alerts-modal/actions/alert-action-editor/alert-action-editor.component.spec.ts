import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';
import { AlertAction, ScriptAction, TelegramAction } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { AlertActionEditorComponent } from './alert-action-editor.component';

describe('AlertActionEditorComponent', () => {
  const close = vi.fn();
  const topicInput = (
    fixture: ComponentFixture<AlertActionEditorComponent>
  ): HTMLInputElement | null =>
    fixture.nativeElement.querySelector('input[formControlName="message_thread_id"]');

  async function open(action?: AlertAction): Promise<ComponentFixture<AlertActionEditorComponent>> {
    close.mockClear();
    await TestBed.configureTestingModule({
      imports: [AlertActionEditorComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: action ? { actionId: action.id } : {} },
        { provide: FileSystemService, useValue: {} },
        {
          provide: AlertService,
          useValue: {
            actions: signal(action ? [action] : []),
            getTemplateKeys: vi.fn().mockResolvedValue([]),
            getActionIcon: (): string => 'telegram',
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AlertActionEditorComponent);
    const editor = fixture.componentInstance;
    if (!action) {
      editor.form.controls.kind.setValue('telegram');
      editor.form.patchValue({
        name: 'Updates',
        chat_id: '-1001234567890',
        bot_token: 'test-token',
      });
    }
    fixture.detectChanges();
    return fixture;
  }

  it('saves the optional Topic ID as a number', async () => {
    const fixture = await open();
    const input = topicInput(fixture);
    if (!input) throw new Error('Topic ID input is missing');
    input.value = '37';
    input.dispatchEvent(new Event('input'));
    fixture.componentInstance.save();

    expect(close).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'telegram',
        chat_id: '-1001234567890',
        message_thread_id: 37,
      })
    );
  });

  it('omits an empty Topic ID', async () => {
    const fixture = await open();
    fixture.componentInstance.save();

    expect(close).toHaveBeenCalledOnce();
    expect(close.mock.calls[0][0]).not.toHaveProperty('message_thread_id');
  });

  it('loads the saved topic and omits it after switching to CallMeBot', async () => {
    const action: TelegramAction = {
      kind: 'telegram',
      id: 'test',
      name: 'Updates',
      enabled: true,
      bot_token: 'test-token',
      chat_id: '@updates',
      message_thread_id: 37,
      body_template: '{{body}}',
      timeout_secs: 10,
      retry_count: 0,
    };
    const fixture = await open(action);
    expect(topicInput(fixture)?.value).toBe('37');
    fixture.componentInstance.form.controls.telegram_mode.setValue('botless');
    fixture.detectChanges();
    fixture.componentInstance.save();

    expect(topicInput(fixture)).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(close.mock.calls[0][0]).not.toHaveProperty('message_thread_id');
  });

  it.each(['0', '-1', '1.5', '2147483648'])('rejects Topic ID %s', async value => {
    const fixture = await open();
    const input = topicInput(fixture);
    if (!input) throw new Error('Topic ID input is missing');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.componentInstance.save();

    expect(close).not.toHaveBeenCalled();
  });

  it('saves a script action with its retry count', async () => {
    const editor = (await open()).componentInstance;
    editor.form.controls.kind.setValue('script');
    editor.form.patchValue({
      name: 'Notify',
      command: '/bin/notify.sh',
      argsRaw: '-a  b',
      retry_count: 2,
    });
    editor.save();

    expect(close).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'script',
        command: '/bin/notify.sh',
        args: ['-a', 'b'],
        retry_count: 2,
      })
    );
  });

  it.each([
    [`--title "My  Backup" -x`, ['--title', 'My  Backup', '-x']],
    [`--title='Şirket "R&D"' ""`, ['--title=Şirket "R&D"', '']],
    ['   ', []],
  ])(
    'reads the script arguments %s and shows them so that they stay the same',
    async (line, args) => {
      const editor = (await open()).componentInstance;
      editor.form.controls.kind.setValue('script');
      editor.form.patchValue({ name: 'Notify', command: '/bin/notify.sh', argsRaw: line });
      editor.save();
      const saved = close.mock.calls[0][0] as ScriptAction;
      expect(saved.args).toEqual(args);

      TestBed.resetTestingModule();
      const reopened = (await open({ ...saved, id: 'saved' })).componentInstance;
      reopened.save();
      expect((close.mock.calls[0][0] as ScriptAction).args).toEqual(args);
    }
  );

  it.each([
    ['timeout_secs', null, 'common.required'],
    ['timeout_secs', 0, 'shared.validation.min'],
    ['retry_count', 1.5, 'validators.integer'],
    ['retry_count', 256, 'modals.preferences.validation.max'],
  ] as const)('keeps the editor open when %s is %s and says why', async (field, value, key) => {
    const editor = (await open()).componentInstance;
    const control = editor.form.controls[field];
    control.setValue(value as number);
    editor.save();

    expect(close).not.toHaveBeenCalled();
    expect(editor.numberError(control)?.key).toBe(key);
  });

  it('ignores a wrong number of a kind that is not chosen', async () => {
    const editor = (await open()).componentInstance;
    editor.form.controls.kind.setValue('mqtt');
    editor.form.controls.port.setValue(null as unknown as number);
    expect(editor.form.invalid).toBe(true);
    editor.form.controls.kind.setValue('telegram');
    editor.save();

    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ['mqtt', {}],
    ['email', { smtp_server: 'smtp.example.com', to: 'you@example.com' }],
  ] as const)('sends empty %s credentials as empty strings', async (kind, fields) => {
    const editor = (await open()).componentInstance;
    editor.form.controls.kind.setValue(kind);
    editor.form.patchValue({ name: 'Broker', ...fields });
    editor.save();

    expect(close).toHaveBeenCalledWith(expect.objectContaining({ username: '', password: '' }));
  });

  it('does not mention everyone in the Discord preset', async () => {
    const editor = (await open()).componentInstance;
    editor.applyPreset('discord');

    expect(editor.form.controls.body_template.value).not.toContain('@everyone');
  });

  it('tells assistive tech which kind is chosen', async () => {
    const fixture = await open();
    const chips = (): HTMLButtonElement[] => [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
        'button[aria-pressed]'
      ),
    ];
    const pressed = (): number[] =>
      chips().flatMap((chip, i) => (chip.getAttribute('aria-pressed') === 'true' ? [i] : []));

    const telegram = chips().findIndex(chip =>
      chip.textContent?.includes('alerts.action.telegram')
    );
    expect(pressed()).toEqual([telegram]);
    expect(chips().every(chip => chip.hasAttribute('aria-pressed'))).toBe(true);

    const other = telegram === 0 ? 1 : 0;
    chips()[other].click();
    fixture.detectChanges();
    expect(pressed()).toEqual([other]);
  });
});
