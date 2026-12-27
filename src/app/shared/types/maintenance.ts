import { InstallationOptionsData } from './components';
import { RepairSheetType } from './system';

export interface RepairData {
  type: `${RepairSheetType}`;
  /** The backend's reason, in the shape `BackendTranslationService` reads. */
  error?: string;
  port?: number;
  isRemote?: boolean;
}

export type RepairMode = 'standard' | 'install' | 'config';

export type ProvisionComponent = 'rclone' | 'mountPlugin';

export type ProvisionStage =
  'downloading' | 'verifying' | 'extracting' | 'installing' | 'completed' | 'cancelled' | 'error';

export interface ProvisionProgressPayload {
  component: ProvisionComponent;
  stage: ProvisionStage;
  downloadedBytes: number;
  totalBytes?: number | null;
  error?: string | null;
}

export interface ProvisionStatus {
  rclone?: ProvisionProgressPayload | null;
  mountPlugin?: ProvisionProgressPayload | null;
}

export const DEFAULT_INSTALLATION_DATA: Readonly<InstallationOptionsData> = Object.freeze({
  installLocation: 'default',
  customPath: '',
  existingBinaryPath: '',
  binaryTestResult: 'untested',
});
