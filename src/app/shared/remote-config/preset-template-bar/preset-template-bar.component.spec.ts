import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { PresetTemplateBarComponent, ApplyTemplateEvent } from './preset-template-bar.component';
import { ModalService } from 'src/app/services/ui/modal.service';
import { UserPresetTemplate } from '@app/types';

describe('PresetTemplateBarComponent', () => {
  let component: PresetTemplateBarComponent;
  let fixture: ComponentFixture<PresetTemplateBarComponent>;
  const openTemplateManager = vi.fn();
  const openApplyTemplate = vi.fn();

  const template: UserPresetTemplate = {
    id: 'tpl-1',
    name: 'Custom Template',
    values: { vfs: { vfs_cache_mode: 'full' } },
  };

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      imports: [PresetTemplateBarComponent],
      providers: [
        provideTranslateService(),
        { provide: ModalService, useValue: { openTemplateManager, openApplyTemplate } },
      ],
    });
    fixture = TestBed.createComponent(PresetTemplateBarComponent);
    component = fixture.componentInstance;
  });

  it('opens the manager with the values and sections of the editor', () => {
    openTemplateManager.mockReturnValue({ afterClosed: () => of(undefined) });
    fixture.componentRef.setInput('currentValues', () => ({ vfs: { dir_cache_time: '1h' } }));
    fixture.componentRef.setInput('applicableCategories', ['vfs']);
    component.openTemplates();
    expect(openTemplateManager).toHaveBeenCalledWith({
      mode: 'manage',
      currentValues: { vfs: { dir_cache_time: '1h' } },
      applicableCategories: ['vfs'],
    });
    expect(openApplyTemplate).not.toHaveBeenCalled();
  });

  it('applies the template picked in the manager and emits what the dialog confirms', () => {
    openTemplateManager.mockReturnValue({ afterClosed: () => of({ template }) });
    openApplyTemplate.mockReturnValue({
      afterClosed: () => of({ applied: true, values: template.values }),
    });
    const events: ApplyTemplateEvent[] = [];
    component.applyTemplate.subscribe(event => events.push(event));
    component.openTemplates();
    expect(openApplyTemplate).toHaveBeenCalledWith({
      template,
      currentValues: {},
      applicableCategories: undefined,
    });
    expect(events).toEqual([{ sourceName: 'Custom Template', values: template.values }]);
  });

  it('emits nothing when the apply dialog is cancelled', () => {
    openTemplateManager.mockReturnValue({ afterClosed: () => of({ template }) });
    openApplyTemplate.mockReturnValue({ afterClosed: () => of({ applied: false, values: {} }) });
    const events: ApplyTemplateEvent[] = [];
    component.applyTemplate.subscribe(event => events.push(event));
    component.openTemplates();
    expect(events).toEqual([]);
  });
});
