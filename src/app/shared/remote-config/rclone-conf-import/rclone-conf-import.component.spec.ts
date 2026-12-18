import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RcloneConfImportComponent } from './rclone-conf-import.component';

describe('RcloneConfImportComponent', () => {
  let fixture: ComponentFixture<RcloneConfImportComponent>;
  let element: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RcloneConfImportComponent],
      providers: [
        provideTranslateService({ lang: 'en' }),
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('en', {
      wizards: {
        confImport: {
          nameTaken: 'Taken: {{name}}',
          errors: { invalidLine: 'Bad line {{line}}', unknownType: 'Unknown {{type}}' },
        },
      },
    });
    fixture = TestBed.createComponent(RcloneConfImportComponent);
    fixture.componentRef.setInput('remoteTypes', [
      { value: 's3', label: 'Amazon S3' },
      { value: 'drive', label: 'Google Drive' },
    ]);
    fixture.componentRef.setInput('existingRemotes', ['work']);
    element = fixture.nativeElement;
    fixture.detectChanges();
  });

  afterEach(() => TestBed.resetTestingModule());

  function paste(text: string): void {
    const textarea = element.querySelector('textarea');
    if (!textarea) throw new Error('Missing textarea');
    textarea.value = text;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function applyButton(): HTMLButtonElement {
    const button = element.querySelector<HTMLButtonElement>('button[data-tone="primary"]');
    if (!button) throw new Error('Missing apply button');
    return button;
  }

  it('previews the option names but never their values', () => {
    paste('[my-s3]\ntype = s3\naccess_key_id = AKID\nsecret_access_key = SECRET\n');
    const preview = element.querySelector('.preview')?.textContent ?? '';
    expect(preview).toContain('my-s3');
    expect(preview).toContain('access_key_id');
    expect(preview).toContain('secret_access_key');
    expect(element.textContent).not.toContain('SECRET');
    expect(applyButton().disabled).toBe(false);
  });

  it('explains a section it cannot import and keeps the apply button off', () => {
    paste('[my-s3]\ntype = s3\nbroken\n');
    expect(element.textContent).toContain('Bad line 3');
    expect(applyButton().disabled).toBe(true);

    paste('[x]\ntype = nosuchtype\n');
    expect(element.textContent).toContain('Unknown nosuchtype');
    expect(applyButton().disabled).toBe(true);
  });

  it('warns about a taken name but still lets the form take the remote', () => {
    const imported = vi.fn();
    fixture.componentInstance.imported.subscribe(imported);
    paste('[work]\ntype = drive\n');
    expect(element.textContent).toContain('Taken: work');
    applyButton().click();
    expect(imported).toHaveBeenCalledWith({ name: 'work', type: 'drive', options: {} });
  });

  it('starts empty and clears what was pasted', () => {
    expect(applyButton().disabled).toBe(true);
    paste('[a]\ntype = s3\n');
    element.querySelector<HTMLButtonElement>('button[matButton="outlined"]')?.click();
    fixture.detectChanges();
    expect(element.querySelector('textarea')?.value).toBe('');
    expect(applyButton().disabled).toBe(true);
  });
});
