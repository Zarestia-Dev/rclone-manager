import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertRule, OPERATION_REGISTRY, Remote } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { AlertRuleEditorComponent } from './alert-rule-editor.component';

describe('AlertRuleEditorComponent', () => {
  const close = vi.fn();
  const rule: AlertRule = {
    id: 'rule-1',
    name: 'Failures',
    enabled: true,
    event_filter: [],
    stage_filter: ['failed'],
    severity_min: 'high',
    remote_filter: [],
    backend_filter: [],
    profile_filter: [],
    workflow_filter: [],
    origin_filter: [],
    action_ids: ['action-1'],
    cooldown_secs: 0,
    created_at: '2026-11-30T00:00:00Z',
    fire_count: 7,
    last_fired: '2026-12-01T00:00:00Z',
    max_fire_count: 10,
    body_filter: 'quota',
  };

  function open(ruleId?: string, remotes: Partial<Remote>[] = []): AlertRuleEditorComponent {
    TestBed.configureTestingModule({
      imports: [AlertRuleEditorComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: { ruleId } },
        { provide: AlertService, useValue: { rules: signal([rule]), actions: signal([]) } },
        { provide: RemoteFacadeService, useValue: { activeRemotes: signal(remotes) } },
        { provide: BackendService, useValue: { backends: signal([]) } },
      ],
    });
    return TestBed.createComponent(AlertRuleEditorComponent).componentInstance;
  }

  beforeEach(() => close.mockClear());

  it('keeps the fields the editor does not show when a rule is saved', () => {
    const editor = open(rule.id);
    editor.form.patchValue({ name: 'Renamed' });
    editor.save();

    expect(close).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Renamed',
        fire_count: 7,
        last_fired: rule.last_fired,
        max_fire_count: 10,
        body_filter: 'quota',
        created_at: rule.created_at,
      })
    );
  });

  it('stamps a new rule with its creation time', () => {
    const editor = open();
    editor.form.patchValue({ name: 'New', action_ids: ['action-1'] });
    editor.save();

    expect(close.mock.calls[0][0].created_at).toEqual(expect.any(String));
  });

  it('does not save a rule without an action', () => {
    const editor = open();
    editor.form.patchValue({ name: 'New' });
    editor.save();

    expect(close).not.toHaveBeenCalled();
  });

  it('offers the profiles of every operation once', () => {
    const status = Object.fromEntries(
      OPERATION_REGISTRY.map(({ key }) => [key, { configuredProfiles: ['Shared', `My ${key}`] }])
    ) as unknown as Remote['status'];
    const editor = open(undefined, [
      { name: 'a', status },
      { name: 'b', status },
    ]);

    expect(editor.allProfiles()).toHaveLength(OPERATION_REGISTRY.length + 1);
    expect(editor.allProfiles()).toContain('My check');
  });

  it('does not save a rule whose cooldown was cleared', () => {
    const editor = open(rule.id);
    editor.form.patchValue({ cooldown_secs: null as unknown as number });
    editor.save();

    expect(close).not.toHaveBeenCalled();
  });
});
