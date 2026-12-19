import { describe, it, expect, beforeEach, vi } from 'vitest';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { BackendModalComponent } from './backend-modal.component';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { BackendInfo, BackendModalData } from '@app/types';
import { axeViolations } from 'src/testing/axe';

const backend = (overrides: Partial<BackendInfo>): BackendInfo => ({
  name: 'NAS',
  isLocal: false,
  isInProcess: false,
  isAuthGenerated: false,
  host: '10.0.0.5',
  port: 51900,
  isActive: false,
  hasAuth: false,
  hasConfigPassword: false,
  ...overrides,
});

describe('BackendModalComponent', () => {
  let fixture: ComponentFixture<BackendModalComponent>;
  let component: BackendModalComponent;
  let backends: ReturnType<typeof signal<BackendInfo[]>>;
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let notifications: { showSuccess: ReturnType<typeof vi.fn>; showError: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    backends = signal([
      backend({ name: 'Local', isLocal: true, isActive: true, host: '127.0.0.1' }),
      backend({ status: { type: 'connected' }, os: 'Linux', version: 'v1.76.0' }),
    ]);
    service = {
      loadBackends: vi.fn().mockResolvedValue(undefined),
      refreshStatuses: vi.fn().mockResolvedValue(undefined),
      switchBackend: vi.fn().mockResolvedValue(undefined),
      testConnection: vi.fn(),
      testConnectionDetails: vi.fn().mockResolvedValue({ success: true, version: 'v1' }),
      updateBackend: vi.fn().mockResolvedValue(undefined),
      addBackend: vi.fn().mockResolvedValue(undefined),
      mapFormToConfig: vi.fn().mockReturnValue({ mapped: true }),
      configEncryption: vi.fn().mockResolvedValue({ encrypted: false, passwordWorks: null }),
    };
    notifications = { showSuccess: vi.fn(), showError: vi.fn() };
    await setup();
  });

  async function setup(data: BackendModalData | null = null): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [BackendModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: NotificationService, useValue: notifications },
        { provide: FileSystemService, useValue: {} },
        {
          provide: BackendService,
          useValue: {
            ...service,
            backends,
            activeBackend: signal('Local'),
            isLoading: signal(false),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(BackendModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  }

  it('loads the list and then probes the remotes', () => {
    expect(service['loadBackends']).toHaveBeenCalledOnce();
    expect(service['refreshStatuses']).toHaveBeenCalledOnce();
  });

  it('derives icon, status class and tooltip key from the backend state', () => {
    const [local, nas] = component.backendsWithMetadata();
    expect(local).toMatchObject({
      icon: 'home',
      statusClass: 'unknown',
      statusKey: 'modals.backend.status.notTested',
    });
    expect(nas).toMatchObject({
      icon: 'linux',
      statusClass: 'connected',
      statusKey: 'modals.backend.status.connected',
    });

    backends.set([backend({ status: { type: 'error', message: 'refused' }, os: 'windows' })]);
    expect(component.backendsWithMetadata()[0]).toMatchObject({
      icon: 'windows',
      statusClass: 'error',
      statusKey: 'modals.backend.status.error',
      statusMessage: 'refused',
    });
  });

  describe('editing', () => {
    it('never prefills the stored password and lets an empty field keep it', () => {
      component.startEdit(backend({ hasAuth: true, username: 'admin' }));

      const form = component.backendForm;
      expect(form.get('username')?.value).toBe('admin');
      expect(form.get('password')?.value).toBe('');
      expect(form.get('has_auth')?.value).toBe(true);
      expect(component.keepsStoredPassword()).toBe(true);
      expect(form.get('password')?.hasError('required')).toBe(false);
      expect(form.valid).toBe(true);
    });

    it('requires a password when custom authentication is newly enabled', () => {
      component.startEdit(backend({ hasAuth: true, isAuthGenerated: true, username: 'gen' }));

      expect(component.keepsStoredPassword()).toBe(false);
      component.setAuthStatus(true);

      expect(component.backendForm.get('password')?.hasError('required')).toBe(true);
    });

    it('saves an edit through the shared form mapping and closes the form', async () => {
      component.startEdit(backend({ hasAuth: false }));

      await component.saveBackend();

      expect(service['mapFormToConfig']).toHaveBeenCalledWith(
        expect.objectContaining({ host: '10.0.0.5', name: 'NAS' }),
        'NAS'
      );
      expect(service['updateBackend']).toHaveBeenCalledWith({ mapped: true });
      expect(notifications.showSuccess).not.toHaveBeenCalled();
      expect(component.formMode()).toBeNull();
    });

    it('translates the backend error of a failed save', async () => {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', {
        modals: { backend: { notifications: { saveFailed: 'Save failed: {{message}}' } } },
        backendErrors: { backend: { notFound: 'No backend named {{name}}' } },
      });
      translate.use('en');
      service['updateBackend'].mockRejectedValue(
        JSON.stringify({ key: 'backendErrors.backend.notFound', params: { name: 'NAS' } })
      );
      component.startEdit(backend({}));

      await component.saveBackend();

      expect(notifications.showError).toHaveBeenCalledExactlyOnceWith(
        'Save failed: No backend named NAS'
      );
    });

    it('clears the form state when closed', () => {
      component.startEdit(backend({ hasAuth: true, username: 'admin' }));
      component.cancelEdit();

      expect(component.formMode()).toBeNull();
      expect(component.keepsStoredPassword()).toBe(false);
      expect(component.backendForm.get('name')?.enabled).toBe(true);
      expect(component.backendForm.get('host')?.value).toBe('localhost');
    });
  });

  describe('the in-process Local backend', () => {
    const inProcess = backend({
      name: 'Local',
      isLocal: true,
      isInProcess: true,
      isActive: true,
      host: '127.0.0.1',
    });
    const text = (): string => fixture.nativeElement.textContent;

    beforeEach(async () => {
      backends.update(list => [inProcess, ...list.slice(1)]);
      fixture.detectChanges();
      await fixture.whenStable();
    });

    it('names where it runs instead of an address', () => {
      expect(text()).toContain('modals.backend.inProcess');
      expect(text()).not.toContain('127.0.0.1:51900');
      expect(text()).toContain('10.0.0.5:51900');
    });

    it('leaves its unused address free for a real rcd', () => {
      component.toggleAddForm();
      component.backendForm.patchValue({ name: 'Termux', host: '127.0.0.1', port: 51900 });
      expect(component.backendForm.get('host')?.hasError('duplicateHost')).toBe(false);

      component.backendForm.patchValue({ host: '10.0.0.5' });
      expect(component.backendForm.get('host')?.hasError('duplicateHost')).toBe(true);
    });

    it('edits only its config file and the security settings', async () => {
      component.startEdit({ ...inProcess, configPath: '/sdcard/rclone.conf' });
      fixture.detectChanges();
      await fixture.whenStable();

      expect(component.editingInProcess()).toBe(true);
      expect(text()).toContain('modals.backend.securityTab');
      expect(text()).toContain('modals.backend.fields.configPath.label');
      expect(text()).not.toContain('modals.backend.fields.host.label');
      expect(text()).not.toContain('modals.backend.enableAuth');
      expect(component.backendForm.get('config_path')?.value).toBe('/sdcard/rclone.conf');

      component.backendForm.patchValue({ config_path: '/sdcard/Sync/rclone.conf' });
      await component.saveBackend();
      expect(service['mapFormToConfig']).toHaveBeenCalledWith(
        expect.objectContaining({ config_path: '/sdcard/Sync/rclone.conf' }),
        'Local'
      );
      expect(service['updateBackend']).toHaveBeenCalledWith({ mapped: true });
    });
  });

  describe("a remote backend's config file", () => {
    const nas = (overrides: Partial<BackendInfo> = {}): void =>
      backends.update(list => list.map(b => (b.name === 'NAS' ? { ...b, ...overrides } : b)));

    async function showSecurity(): Promise<void> {
      component.startEdit(backends()[1]);
      component.selectedTabIndex.set(1);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    function banner(): string {
      return fixture.nativeElement.querySelector('.tab-content app-alert-banner').textContent;
    }

    it('is read only when the Security tab is shown', async () => {
      component.startEdit(backends()[1]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(service['configEncryption']).not.toHaveBeenCalled();

      await showSecurity();
      expect(service['configEncryption']).toHaveBeenCalledExactlyOnceWith('NAS');
    });

    it.each([
      [{ encrypted: true, passwordWorks: true }, true, 'passwordWorks', 'passwordOpens'],
      [{ encrypted: true, passwordWorks: false }, true, 'passwordWrong', 'passwordFails'],
      [{ encrypted: true, passwordWorks: null }, false, 'encrypted', 'enterPassword'],
      [{ encrypted: false, passwordWorks: null }, true, 'notEncrypted', 'passwordUnused'],
      [{ encrypted: false, passwordWorks: null }, false, 'notEncrypted', undefined],
    ])('shows what %o means with a stored password: %s', async (result, stored, key, hint) => {
      nas({ hasConfigPassword: stored });
      service['configEncryption'].mockResolvedValue(result);
      await showSecurity();

      expect(component.securityStatus()).toMatchObject({ key, hint });
      expect(banner()).toContain(`modals.backend.remoteSecurity.${key}`);
    });

    it('asks to connect first, and reads the file once the backend answers', async () => {
      nas({ status: { type: 'error', message: 'refused' } });
      await showSecurity();
      expect(service['configEncryption']).not.toHaveBeenCalled();
      expect(component.securityStatus().hint).toBe('connectToCheck');

      nas({ status: { type: 'connected' } });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(service['configEncryption']).toHaveBeenCalledOnce();
    });

    it('reads it again when the stored password is removed', async () => {
      nas({ hasConfigPassword: true });
      await showSecurity();
      nas({ hasConfigPassword: false });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(service['configEncryption']).toHaveBeenCalledTimes(2);
    });

    it('shows why the file could not be read', async () => {
      service['configEncryption'].mockRejectedValue('Could not read the config file: denied');
      await showSecurity();
      fixture.detectChanges();
      expect(banner()).toContain('Could not read the config file: denied');
    });

    it('opens on the Security tab of the backend it was asked for', async () => {
      TestBed.resetTestingModule();
      await setup({ securityOf: 'NAS' });
      expect(component.formMode()).toBe('edit');
      expect(component.editingName()).toBe('NAS');
      expect(component.selectedTabIndex()).toBe(1);
    });
  });

  describe('testing the form', () => {
    it('sends no credentials while custom authentication is off', async () => {
      component.backendForm.patchValue({
        host: 'nas',
        port: 51900,
        has_auth: false,
        username: 'stale',
        password: 'stale',
      });

      await component.testFormConnection();

      expect(service['testConnectionDetails']).toHaveBeenCalledWith({
        host: 'nas',
        port: 51900,
        username: undefined,
        password: undefined,
        name: undefined,
      });
    });

    it('names the edited backend so its stored password can stand in', async () => {
      component.startEdit(backend({ hasAuth: true, username: 'admin' }));

      await component.testFormConnection();

      expect(service['testConnectionDetails']).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'admin', password: undefined, name: 'NAS' })
      );
      expect(component.formTestResult()).toEqual({ success: true, version: 'v1' });
    });

    it('drops a result that finishes after a field changed', async () => {
      let finish!: (value: { success: boolean }) => void;
      service['testConnectionDetails'].mockReturnValue(new Promise(resolve => (finish = resolve)));

      const test = component.testFormConnection();
      expect(component.testingForm()).toBe(true);
      component.onConnectionFieldChange();
      finish({ success: true });
      await test;

      expect(component.formTestResult()).toBeNull();
      expect(component.testingForm()).toBe(false);
    });
  });

  describe('switching and testing', () => {
    it('ignores a second switch while one is running and the active backend', async () => {
      let finish!: () => void;
      service['switchBackend'].mockReturnValue(new Promise<void>(resolve => (finish = resolve)));

      const first = component.switchToBackend('NAS');
      await component.switchToBackend('Other');
      await component.switchToBackend('Local');
      finish();
      await first;

      expect(service['switchBackend']).toHaveBeenCalledExactlyOnceWith('NAS');
      expect(component.switchingTo()).toBeNull();
    });

    it('leaves reporting a failed switch to the service and reloads the list', async () => {
      service['switchBackend'].mockRejectedValue(new Error('unreachable'));

      await component.switchToBackend('NAS');

      expect(notifications.showError).not.toHaveBeenCalled();
      expect(service['loadBackends']).toHaveBeenCalledTimes(2);
      expect(component.switchingTo()).toBeNull();
    });

    it('shows the result of a connection test', async () => {
      service['testConnection'].mockResolvedValueOnce({ success: true, version: 'v1.76.0' });
      await component.testBackend('NAS');
      expect(notifications.showSuccess).toHaveBeenCalledWith(expect.stringContaining('(v1.76.0)'));

      service['testConnection'].mockResolvedValueOnce({ success: false, message: 'refused' });
      await component.testBackend('NAS');
      expect(notifications.showError).toHaveBeenCalledExactlyOnceWith('refused');
      expect(component.testingBackend()).toBeNull();
    });
  });

  describe('the backend list', () => {
    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const mainActions = (): HTMLButtonElement[] => [
      ...el().querySelectorAll<HTMLButtonElement>('.backend-card > button.card-primary-action'),
    ];

    it('gives each card a keyboard-reachable main action instead of a focusable card', () => {
      const cards = [...el().querySelectorAll<HTMLElement>('.backend-card')];
      expect(cards.some(card => card.hasAttribute('tabindex'))).toBe(false);
      expect(mainActions().map(b => b.getAttribute('aria-label'))).toEqual([
        'Local',
        'modals.backend.switchTitle',
      ]);
    });

    it('marks the active backend, and only it, as current', () => {
      expect(mainActions().map(b => b.getAttribute('aria-current'))).toEqual(['true', null]);
    });

    it('switches to an inactive backend when its main action is activated', () => {
      mainActions()[1].click();
      expect(service['switchBackend']).toHaveBeenCalledWith('NAS');
    });

    it('does nothing when the active backend is activated', () => {
      mainActions()[0].click();
      expect(service['switchBackend']).not.toHaveBeenCalled();
    });

    it('has no axe violations', async () => {
      expect(await axeViolations(el())).toEqual([]);
    });
  });
});
