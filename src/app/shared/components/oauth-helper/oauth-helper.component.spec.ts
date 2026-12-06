import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { OauthHelperComponent } from './oauth-helper.component';
import { RemoteManagementService } from '../../../services/remote/remote-management.service';
import { NotificationService } from '../../../services/ui/notification.service';
import { AuthStateService } from '../../../services/security/auth-state.service';
import { BackendService } from '../../../services/infrastructure/system/backend.service';

describe('OauthHelperComponent', () => {
  let component: OauthHelperComponent;
  let submitOAuthCallback: ReturnType<typeof vi.fn>;
  let showError: ReturnType<typeof vi.fn>;
  let isLocalBackend: ReturnType<typeof signal<boolean>>;
  let fixture: ReturnType<typeof TestBed.createComponent<OauthHelperComponent>>;

  beforeEach(() => {
    submitOAuthCallback = vi.fn().mockResolvedValue(undefined);
    showError = vi.fn();
    isLocalBackend = signal(true);
    TestBed.configureTestingModule({
      imports: [OauthHelperComponent],
      providers: [
        provideTranslateService(),
        { provide: RemoteManagementService, useValue: { submitOAuthCallback } },
        { provide: NotificationService, useValue: { showError } },
        { provide: BackendService, useValue: { isLocalBackend } },
        { provide: AuthStateService, useValue: { currentRemoteName: signal('dropbox') } },
      ],
    });
    fixture = TestBed.createComponent(OauthHelperComponent);
    fixture.componentRef.setInput('url', 'https://provider.example/authorize?state=abc');
    component = fixture.componentInstance;
  });

  it('sends the trimmed address to the backend', async () => {
    component.address.set('  http://localhost:53682/?code=1&state=abc \n');
    await component.finish();
    expect(submitOAuthCallback).toHaveBeenCalledWith('http://localhost:53682/?code=1&state=abc');
    expect(showError).not.toHaveBeenCalled();
    expect(component.submitting()).toBe(false);
    expect(component.sent()).toBe(true);
  });

  it('sends a result only once', async () => {
    component.address.set('code=1&state=abc');
    await component.finish();
    await component.finish();
    expect(submitOAuthCallback).toHaveBeenCalledTimes(1);
  });

  it('does nothing while the field is empty or a request is running', async () => {
    component.address.set('   ');
    await component.finish();
    component.address.set('code=1');
    component.submitting.set(true);
    await component.finish();
    expect(submitOAuthCallback).not.toHaveBeenCalled();
  });

  it('shows the backend error and allows another try', async () => {
    const error = new Error('rejected');
    submitOAuthCallback.mockRejectedValueOnce(error);
    component.address.set('code=1');
    await component.finish();
    expect(showError).toHaveBeenCalledWith(error);
    expect(component.submitting()).toBe(false);
    expect(component.sent()).toBe(false);
  });

  it('offers the provider page and the paste panel for a remote rclone too', () => {
    isLocalBackend.set(false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.oauth-toggle')).not.toBeNull();
  });

  it("hides the link to a remote rclone's own sign-in server, which opens only there", () => {
    isLocalBackend.set(false);
    fixture.componentRef.setInput('url', 'http://127.0.0.1:53682/auth?state=abc');
    fixture.detectChanges();
    expect(component.reachable()).toBe(false);
    expect(fixture.nativeElement.querySelector('a[href]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.oauth-toggle')).toBeNull();
  });

  it("keeps the link to a local rclone's own sign-in server", () => {
    fixture.componentRef.setInput('url', 'http://127.0.0.1:53682/auth?state=abc');
    fixture.detectChanges();
    expect(component.reachable()).toBe(true);
  });

  it('opens and closes the paste panel', () => {
    fixture.detectChanges();
    const panel = (): HTMLElement | null => fixture.nativeElement.querySelector('.oauth-paste');
    component.expanded.set(false);
    fixture.detectChanges();
    expect(panel()).toBeNull();
    fixture.nativeElement.querySelector('.oauth-toggle').click();
    fixture.detectChanges();
    expect(panel()).not.toBeNull();
  });

  it('starts with the paste panel open in the server app and closed in the desktop app', () => {
    const tauri = window as Window & { __TAURI_INTERNALS__?: unknown };
    expect(component.expanded()).toBe(true);
    isLocalBackend.set(false);
    tauri.__TAURI_INTERNALS__ = {};
    try {
      expect(TestBed.createComponent(OauthHelperComponent).componentInstance.expanded()).toBe(
        false
      );
    } finally {
      delete tauri.__TAURI_INTERNALS__;
    }
  });

  it('cancels the sign-in from the card', () => {
    const cancelled = vi.fn();
    component.cancelAuth.subscribe(cancelled);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.oauth-cancel').click();
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
