import { inject, Injectable } from '@angular/core';
import { LocalDrive } from '@app/types';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { MountManagementService } from 'src/app/services/operations/mount-management.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';

/** A disk of the machine rclone runs on. */
export interface MachineDisk {
  readonly path: string;
  /** Translation key or the name of the disk. */
  readonly label: string;
  readonly free: number;
  readonly total: number;
}

/** The free space rclone gives a mounted cloud that does not tell its size (`vfs.go`). */
const UNKNOWN_FREE = 2 ** 50;
/** A network share that is gone can keep rclone waiting. */
const READ_WITHIN_MS = 10_000;

/** Reads how full the disks are of the machine the active rclone runs on, here or elsewhere. */
@Injectable()
export class TiaDisksService {
  private readonly backend = inject(BackendService);
  private readonly mounts = inject(MountManagementService);
  private readonly paths = inject(PathService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly wizard = inject(WizardService);

  async read(): Promise<MachineDisk[]> {
    const mounted = new Set(
      this.mounts.mountedRemotes().map(({ mount_point }) => this.comparable(mount_point))
    );
    const isAndroid = this.backend.isAndroid();
    const drives = (await this.remoteManagement.getLocalDrives()).filter(
      ({ name, file_system }) =>
        !mounted.has(this.comparable(name)) &&
        !file_system.includes('rclone') &&
        // There the root is the system's own partition, which is always full.
        !(isAndroid && name === '/')
    );
    const disks = await Promise.all(drives.map(drive => this.measure(drive)));
    const kept: MachineDisk[] = [];
    // The list also names folders such as Desktop: they come after the disk they are on.
    for (const disk of disks
      .filter(found => found !== null)
      .sort((a, b) => a.path.length - b.path.length)) {
      if (!kept.some(other => this.isOnDisk(disk, other))) kept.push(disk);
    }
    return kept;
  }

  private async measure({ name, label }: LocalDrive): Promise<MachineDisk | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), READ_WITHIN_MS);
    });
    const usage = await Promise.race([this.wizard.localUsage(name), late]);
    clearTimeout(timer);
    if (!usage?.total || usage.free >= UNKNOWN_FREE) return null;
    // A disk without a name is listed by its device, which says less than where it is.
    const isNamed = label && !label.startsWith('/dev/');
    return {
      path: name,
      label: isNamed ? label : name,
      free: usage.free,
      total: usage.total,
    };
  }

  /**
   * A remote rclone does not tell which disk a folder is on, but one in `other` with the same size
   * and the same free space is. Files may be written between the two readings.
   */
  private isOnDisk(disk: MachineDisk, other: MachineDisk): boolean {
    const root = this.comparable(other.path);
    return (
      this.comparable(disk.path).startsWith(`${root}/`) &&
      disk.total === other.total &&
      Math.abs(disk.free - other.free) < disk.total / 100
    );
  }

  /** Without the separator at the end, so "X:" is the drive "X:\". */
  private comparable(path: string): string {
    const posix = path.replace(/[\\/]+$/, '');
    return this.paths.enginePathStyle() === 'windows'
      ? posix.replace(/\\/g, '/').toLowerCase()
      : posix;
  }
}
