import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { MatSelect } from '@angular/material/select';
import { By } from '@angular/platform-browser';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RcConfigOption } from '@app/types';
import { InteractiveConfigStepComponent } from './interactive-config-step.component';

describe('InteractiveConfigStepComponent', () => {
  let fixture: ComponentFixture<InteractiveConfigStepComponent>;
  let element: HTMLElement;
  const changed = vi.fn();
  const examples = [
    { Value: 'a', Help: 'First' },
    { Value: 'b', Help: 'Second' },
  ];
  beforeEach(() => {
    changed.mockClear();
    TestBed.configureTestingModule({
      imports: [InteractiveConfigStepComponent, MatIconTestingModule],
      providers: [provideTranslateService({ lang: 'en' })],
    });
    TestBed.inject(TranslateService).setTranslation('en', {
      modals: {
        oauth: {
          signInFor: 'Sign in to {{service}}',
          useBrowser: 'Use a web browser',
          browserOn: 'Browser on',
          browserOff: 'Browser off',
        },
      },
    });
    fixture = TestBed.createComponent(InteractiveConfigStepComponent);
    fixture.componentRef.setInput('remoteIcon', 'drive');
    fixture.componentRef.setInput('remoteName', 'Photos');
    fixture.componentRef.setInput('remoteType', 'Google Drive');
    fixture.componentInstance.answerChange.subscribe(changed);
    element = fixture.nativeElement;
  });

  function ask(option: Partial<RcConfigOption>, answer: string | boolean | null): void {
    fixture.componentRef.setInput('question', {
      State: 'next',
      Error: '',
      Option: { Name: 'config', Type: 'string', ...option },
    });
    fixture.componentRef.setInput('answer', answer);
    fixture.detectChanges();
  }

  it('uses the current boolean answer and prevents changes while waiting', () => {
    ask({ Type: 'bool', Default: true }, false);
    const toggle = element.querySelector<HTMLButtonElement>('[role="switch"]');
    if (!toggle) throw new Error('Missing boolean switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    toggle.click();
    expect(changed).toHaveBeenCalledWith(true);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(toggle.disabled).toBe(true);
  });

  it('explains both browser choices and keeps other boolean questions intact', () => {
    const opt = { Name: 'config_is_local', Type: 'bool', Help: 'Command line help' };
    ask(opt, true);
    const heading = (): string | undefined => element.querySelector('.remote-heading')?.textContent;
    expect(heading()).toContain('Sign in to Google Drive');
    expect(heading()).toContain('Photos');
    expect(element.textContent).toContain('Browser on');
    expect(element.textContent).not.toContain(opt.Help);
    ask(opt, false);
    expect(element.textContent).toContain('Browser off');
    ask({ ...opt, Name: 'config_team_drive', Help: 'Use a shared drive?\nMore information' }, true);
    expect(element.textContent).toContain('Use a shared drive?');
    expect(element.querySelector('h2')?.textContent?.trim()).toBe('Photos');
    expect(heading()).toContain('Google Drive');
    expect(element.textContent).toContain('More information');
    expect(element.textContent).not.toContain('Browser off');
  });

  it('uses example values directly for exclusive choices', () => {
    ask({ Examples: examples, Exclusive: true }, 'b');
    const select: MatSelect = fixture.debugElement.query(By.directive(MatSelect)).componentInstance;
    expect(select.value).toBe('b');
    expect(element.querySelector('input')).toBeNull();
    select.open();
    fixture.detectChanges();
    document.querySelector<HTMLElement>('[role=option]')?.click();
    expect(changed).toHaveBeenCalledWith('a');
  });

  it('allows a custom answer in the same field as suggestions', async () => {
    ask({ Examples: examples }, null);
    await fixture.whenStable();
    const input = element.querySelector('input');
    if (!input) throw new Error('Missing answer field');
    expect(element.querySelector('mat-select')).toBeNull();
    input.value = 'custom & value';
    input.dispatchEvent(new Event('input'));
    expect(changed).toHaveBeenCalledWith('custom & value');
  });

  it("titles the question with rclone's help, not its internal option name", () => {
    ask({ Name: 'config_site_url', Help: 'Site URL\n\nExample: "mysite"', Required: true }, '');
    expect(element.querySelector('.title')?.textContent).toContain('Site URL');
    expect(element.textContent).toContain('Example: "mysite"');
    expect(element.textContent).not.toContain('config_site_url');
  });

  it("shows only an example's first help line in the closed list", () => {
    const choices = [{ Value: 'url', Help: 'Site name or URL\nE.g. mysite' }, ...examples];
    ask({ Examples: choices, Exclusive: true }, 'url');
    expect(fixture.componentInstance.selectedLabel()).toBe('Site name or URL');
    expect(fixture.componentInstance.choices()[0].detail).toBe('E.g. mysite');
  });

  it("puts rclone's error under the field it is about", () => {
    fixture.componentRef.setInput('question', {
      State: 'retry',
      Error: 'itemNotFound',
      Option: { Name: 'config_site_url', Type: 'string', Help: 'Site URL' },
    });
    fixture.componentRef.setInput('answer', 'x');
    fixture.detectChanges();
    expect(element.querySelector('app-setting-row [role="alert"]')?.textContent).toContain(
      'itemNotFound'
    );
    expect(element.querySelector('app-alert-banner')).toBeNull();
  });

  it("offers rclone's default back once the answer differs, never on the sign-in switch", () => {
    ask({ Examples: examples, Exclusive: true, DefaultStr: 'a' }, 'a');
    expect(fixture.componentInstance.modified()).toBe(false);
    ask({ Examples: examples, Exclusive: true, DefaultStr: 'a' }, 'b');
    expect(fixture.componentInstance.modified()).toBe(true);
    element.querySelector<HTMLButtonElement>('button.reset')?.click();
    expect(changed).toHaveBeenCalledWith('a');
    ask({ Name: 'config_is_local', Type: 'bool', DefaultStr: 'true' }, false);
    expect(fixture.componentInstance.modified()).toBe(false);
    ask({ Name: 'config_team_drive', Type: 'bool', DefaultStr: 'false' }, true);
    expect(fixture.componentInstance.modified()).toBe(true);
  });

  it('masks each new password question and never displays a password as a hint', () => {
    ask({ IsPassword: true, DefaultStr: 'private' }, 'private');
    expect(element.textContent).not.toContain('private');
    element.querySelector('button')?.click();
    fixture.detectChanges();
    expect(element.querySelector('input')?.type).toBe('text');
    ask({ Type: 'password' }, '');
    expect(element.querySelector('input')?.type).toBe('password');
  });
});
