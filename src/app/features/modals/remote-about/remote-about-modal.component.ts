import { TitleCasePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { IconService } from 'src/app/services/ui/icon.service';
import { RcloneValueMapperService } from 'src/app/services/remote/rclone-value-mapper.service';
import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { FormatFileSizePipe, FormatNumberPipe } from '@app/pipes';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FsInfo, RemoteAboutData, RemoteProvider } from '@app/types';
import { EscapeCloseDirective } from '../../../shared/directives/escape-close.directive';
import {
  getProviderTier,
  getRemoteFeatureLabelKey,
} from 'src/app/services/remote/utils/provider-metadata.utils';

import { PillDirective } from '../../../shared/directives/pill.directive';
export interface MetadataItem {
  Help?: string;
  Type?: string;
  ReadOnly?: boolean;
  Example?: string;
}

export interface MetadataGroup {
  id: string;
  nameKey: string;
  items: { key: string; data: MetadataItem }[];
}

@Component({
  selector: 'app-remote-about-modal',
  imports: [
    TitleCasePipe,
    FormatNumberPipe,
    MatIconModule,
    MatButtonModule,
    MatTabsModule,
    MatExpansionModule,
    MatCardModule,
    MatProgressBarModule,
    FormatFileSizePipe,
    TranslatePipe,
    PillDirective,
  ],
  hostDirectives: [EscapeCloseDirective],
  templateUrl: './remote-about-modal.component.html',
  styleUrls: ['./remote-about-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemoteAboutModalComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<RemoteAboutModalComponent>);
  private readonly destroyRef = inject(DestroyRef);
  private readonly remoteOps = inject(RemoteFileOperationsService);
  private readonly paths = inject(PathService);
  private readonly capacity = inject(RemoteDiskUsageService);
  private readonly remoteService = inject(RemoteManagementService);
  private readonly translate = inject(TranslateService);
  private readonly mapper = inject(RcloneValueMapperService);
  private readonly jobManagementService = inject(JobManagementService);
  public readonly iconService = inject(IconService);
  public readonly data: RemoteAboutData = inject(MAT_DIALOG_DATA);
  private readonly readJobGroup = `dashboard/remote-about/${this.data.remote.displayName}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  private isDestroyed = false;

  // Plain properties — no need for a signal when value never changes
  readonly displayName = this.data.remote.displayName;
  readonly normalizedName = this.data.remote.normalizedName;

  // Signals
  readonly aboutInfo = signal<FsInfo | null>(null);
  readonly provider = signal<RemoteProvider | null>(null);
  readonly sizeInfo = signal<{ count: number; bytes: number } | null>(null);
  readonly loadingAbout = signal(true);
  readonly loadingSize = signal(false);
  readonly errorAbout = signal<string | null>(null);

  // Facade signals — direct reference, no unnecessary computed wrapper
  readonly diskUsage = this.capacity.usage(this.normalizedName);

  readonly usedPercentage = computed(() => {
    const usage = this.diskUsage();
    if (!usage || !usage.total || usage.used === undefined) return 0;
    return Math.min(100, Math.max(0, Math.round((usage.used / usage.total) * 100)));
  });

  // Derived computed signals — strongly typed
  readonly root = computed(() => this.aboutInfo()?.Root || '/');

  readonly providerName = computed(
    () => this.provider()?.description || this.provider()?.overview?.Name || this.data.remote.type
  );

  readonly providerTier = computed(() => getProviderTier(this.provider()?.overview?.Tier));

  readonly providerDocumentationUrl = computed(() => {
    const provider = this.provider();
    const backend = (provider?.overview?.Backend || provider?.name || '').replace(/\s/g, '');
    return /^[a-z0-9][a-z0-9-]*$/.test(backend)
      ? `https://rclone.org/${backend}/`
      : 'https://rclone.org/overview/';
  });

  readonly precision = computed(() => {
    const ns = this.aboutInfo()?.Precision;
    return ns != null ? this.mapper.nanosecondsToDuration(ns) : '-';
  });

  readonly hashes = computed<string[]>(() => {
    const h = this.aboutInfo()?.Hashes;
    return Array.isArray(h) ? h : [];
  });

  readonly features = computed<{ key: string; value: boolean; labelKey?: string }[]>(() => {
    const features = this.aboutInfo()?.Features;
    if (!features) return [];
    return Object.entries(features)
      .filter(([key]) => key !== 'IsLocal')
      .map(([key, value]) => ({
        key,
        value: !!value,
        labelKey: getRemoteFeatureLabelKey(key),
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  });

  readonly supportedFeaturesCount = computed(() => this.features().filter(f => f.value).length);

  readonly metadataGroups = computed<MetadataGroup[]>(() => {
    const info = this.aboutInfo()?.MetadataInfo as Record<string, unknown> | undefined;
    if (!info) return [];

    const groups: MetadataGroup[] = [];

    if (info['System']) {
      const sysItems = Object.entries(info['System'] as Record<string, MetadataItem>)
        .map(([key, data]) => ({ key, data }))
        .sort((a, b) => a.key.localeCompare(b.key));

      if (sysItems.length) {
        groups.push({
          id: 'system',
          nameKey: 'fileBrowser.remoteAbout.metadata.system',
          items: sysItems,
        });
      }
    }

    const otherItems = Object.entries(info)
      .filter(([key, val]) => key !== 'System' && typeof val === 'object' && val !== null)
      .map(([key, data]) => ({ key, data: data as MetadataItem }))
      .sort((a, b) => a.key.localeCompare(b.key));

    if (otherItems.length) {
      groups.push({
        id: 'standard',
        nameKey: 'fileBrowser.remoteAbout.metadata.standard',
        items: otherItems,
      });
    }

    return groups;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.isDestroyed = true;
      void this.stopReadJobs();
    });
  }

  ngOnInit(): void {
    this.remoteService.clearCache(this.displayName);
    void this.loadProvider();
    this.loadData();
  }

  private async loadProvider(): Promise<void> {
    const type = this.data.remote.type;
    if (!type) return;
    try {
      const providers = await this.remoteService.getRemoteTypes();
      if (!this.isDestroyed) {
        this.provider.set(providers.find(provider => provider.name === type) ?? null);
      }
    } catch {
      // Provider metadata is optional; live remote information remains available.
    }
  }

  async loadData(): Promise<void> {
    this.loadingAbout.set(true);

    // 1. Fetch FsInfo (fast) - allows the modal content to appear
    try {
      const fsInfo = await this.remoteService.getFsInfo(
        this.normalizedName,
        'dashboard',
        this.readJobGroup
      );
      if (!this.isDestroyed) {
        this.aboutInfo.set(fsInfo);
      }
    } catch (error) {
      console.error('Error loading fs info:', error);
      if (!this.isDestroyed) {
        this.errorAbout.set(
          `${this.translate.instant('fileBrowser.remoteAbout.error')} ${this.extractErrorMessage(error)}`
        );
      }
    } finally {
      if (!this.isDestroyed) {
        this.loadingAbout.set(false);
      }
    }

    // 2. The usage comes from the remote's own report. The object count walks the whole remote,
    // which takes requests and quota on a large one: it is asked for.
    this.fetchDiskUsage();
  }

  async calculateSize(): Promise<void> {
    if (this.loadingSize()) return;
    this.loadingSize.set(true);
    try {
      const sizeData = await this.remoteOps.getSize(
        this.paths.normalizeRemoteForRclone(this.normalizedName),
        undefined,
        'dashboard',
        this.readJobGroup
      );
      if (!this.isDestroyed) {
        this.sizeInfo.set(sizeData);
      }
    } catch (error) {
      console.warn('Size check failed:', error);
    } finally {
      if (!this.isDestroyed) {
        this.loadingSize.set(false);
      }
    }
  }

  async fetchDiskUsage(forceRefresh = false): Promise<void> {
    await this.capacity.load(this.normalizedName, {
      group: this.readJobGroup,
      force: forceRefresh,
    });
  }

  private async stopReadJobs(): Promise<void> {
    try {
      await this.jobManagementService.stopJobsByGroup(this.readJobGroup);
    } catch (err) {
      console.debug('Failed to stop remote about read jobs:', err);
    }
  }

  private extractErrorMessage(error: unknown): string {
    if (!error) return '';
    if (typeof error === 'string') return error;
    if (error instanceof Error) return error.message;
    return String(error);
  }

  close(): void {
    this.dialogRef.close();
  }
}
