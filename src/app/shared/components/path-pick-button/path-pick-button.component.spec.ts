import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { PathPickButtonComponent } from './path-pick-button.component';

describe('PathPickButtonComponent', () => {
  let fixture: ComponentFixture<PathPickButtonComponent>;
  let component: PathPickButtonComponent;
  let fileSystem: { selectFile: ReturnType<typeof vi.fn>; selectFolder: ReturnType<typeof vi.fn> };
  let picked: string[];

  beforeEach(() => {
    fileSystem = {
      selectFile: vi.fn().mockResolvedValue('/keys/id_ed25519'),
      selectFolder: vi.fn().mockResolvedValue('/keys'),
    };
    TestBed.configureTestingModule({
      imports: [PathPickButtonComponent],
      providers: [provideTranslateService(), { provide: FileSystemService, useValue: fileSystem }],
    });
    fixture = TestBed.createComponent(PathPickButtonComponent);
    component = fixture.componentInstance;
    picked = [];
    component.picked.subscribe(path => picked.push(path));
  });

  it('opens the picker where the field points, and reports the chosen file', async () => {
    fixture.componentRef.setInput('current', '/keys/old');
    await component.pick('files');
    expect(fileSystem.selectFile).toHaveBeenCalledWith('/keys/old');
    expect(picked).toEqual(['/keys/id_ed25519']);
  });

  it('opens the picker with no start when the field is empty, and reports a folder', async () => {
    await component.pick('folders');
    expect(fileSystem.selectFolder).toHaveBeenCalledWith(false, undefined);
    expect(picked).toEqual(['/keys']);
  });

  it('reports nothing when the picker is closed without a choice', async () => {
    fileSystem.selectFile.mockRejectedValueOnce(new Error('File selection cancelled'));
    await component.pick('files');
    fileSystem.selectFolder.mockResolvedValueOnce('');
    await component.pick('folders');
    expect(picked).toEqual([]);
  });

  it('cannot be opened while disabled', () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button').disabled).toBe(true);
  });
});
