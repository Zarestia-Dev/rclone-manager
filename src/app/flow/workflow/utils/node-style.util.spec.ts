import { describe, it, expect } from 'vitest';
import { getNodeStyleMeta, getNotificationIcon, hasDetailedConfig } from './node-style.util';

describe('getNodeStyleMeta', () => {
  it('returns correct metadata for sync operation', () => {
    const meta = getNodeStyleMeta('sync');
    expect(meta.icon).toBe('refresh');
    expect(meta.tone).toBe('primary');
    expect(meta.tone).toBe('primary');
    expect(meta.titleKey).toBe('notification.jobTypes.sync');
  });

  it('returns correct metadata for copy operation', () => {
    const meta = getNodeStyleMeta('copy');
    expect(meta.icon).toBe('copy');
    expect(meta.tone).toBe('yellow');
    expect(meta.tone).toBe('yellow');
  });

  it('returns correct metadata for move operation', () => {
    const meta = getNodeStyleMeta('move');
    expect(meta.icon).toBe('move');
    expect(meta.tone).toBe('orange');
    expect(meta.tone).toBe('orange');
  });

  it('returns correct metadata for bisync operation', () => {
    const meta = getNodeStyleMeta('bisync');
    expect(meta.icon).toBe('right-left');
    expect(meta.tone).toBe('purple');
    expect(meta.tone).toBe('purple');
  });

  it('returns correct metadata for delete operation', () => {
    const meta = getNodeStyleMeta('delete');
    expect(meta.icon).toBe('trash');
    expect(meta.tone).toBe('warn');
    expect(meta.tone).toBe('warn');
  });

  it('returns correct metadata for mount operation', () => {
    const meta = getNodeStyleMeta('mount');
    expect(meta.icon).toBe('mount');
    expect(meta.tone).toBe('accent');
    expect(meta.tone).toBe('accent');
  });

  it('returns correct metadata for cron trigger', () => {
    const meta = getNodeStyleMeta('cron');
    expect(meta.icon).toBe('clock');
    expect(meta.tone).toBe('purple');
    expect(meta.tone).toBe('purple');
  });

  it('returns correct metadata for app_start trigger', () => {
    const meta = getNodeStyleMeta('app_start');
    expect(meta.icon).toBe('bolt');
    expect(meta.tone).toBe('yellow');
    expect(meta.tone).toBe('yellow');
  });

  it('returns correct metadata for cleanup task', () => {
    const meta = getNodeStyleMeta('cleanup');
    expect(meta.icon).toBe('broom');
    expect(meta.tone).toBe('warn');
  });

  it('returns correct metadata for cryptcheck task', () => {
    const meta = getNodeStyleMeta('cryptcheck');
    expect(meta.icon).toBe('shield');
    expect(meta.tone).toBe('accent');
  });

  it('returns correct metadata for exec_script task', () => {
    const meta = getNodeStyleMeta('exec_script');
    expect(meta.icon).toBe('terminal');
    expect(meta.tone).toBe('purple');
  });

  it('returns correct metadata for quick_run task', () => {
    const meta = getNodeStyleMeta('quick_run');
    expect(meta.icon).toBe('quick-run');
    expect(meta.tone).toBe('orange');
  });

  it('returns correct metadata for stop logic node', () => {
    const meta = getNodeStyleMeta('stop');
    expect(meta.icon).toBe('stop');
    expect(meta.tone).toBe('warn');
  });

  it('returns correct metadata for schedule_wait logic node', () => {
    const meta = getNodeStyleMeta('schedule_wait');
    expect(meta.icon).toBe('clock');
    expect(meta.tone).toBe('purple');
    expect(meta.titleKey).toBe('flow.workflow.nodes.scheduleWait');
  });

  it('returns correct metadata for unmount action', () => {
    const meta = getNodeStyleMeta('unmount');
    expect(meta.icon).toBe('eject');
    expect(meta.tone).toBe('warn');
  });

  it('returns correct metadata for stop_serve action', () => {
    const meta = getNodeStyleMeta('stop_serve');
    expect(meta.icon).toBe('stop');
    expect(meta.tone).toBe('warn');
  });

  it('returns correct metadata for system_power action', () => {
    const meta = getNodeStyleMeta('system_power');
    expect(meta.icon).toBe('power-off');
    expect(meta.tone).toBe('yellow');
  });

  it('returns correct metadata for log_audit action', () => {
    const meta = getNodeStyleMeta('log_audit');
    expect(meta.icon).toBe('file-lines');
    expect(meta.tone).toBe('dim');
  });

  it('returns fallback for unknown node type', () => {
    const meta = getNodeStyleMeta('unknown_custom_node');
    expect(meta.icon).toBe('workflow');
    expect(meta.tone).toBe('dim');
    expect(meta.tone).toBe('dim');
  });
});

describe('getNotificationIcon', () => {
  it('maps notification channels to proper icons', () => {
    expect(getNotificationIcon('whatsapp')).toBe('whatsapp');
    expect(getNotificationIcon('telegram')).toBe('telegram');
    expect(getNotificationIcon('webhook')).toBe('link');
    expect(getNotificationIcon('email')).toBe('envelope');
    expect(getNotificationIcon('mqtt')).toBe('message');
    expect(getNotificationIcon('script')).toBe('terminal');
    expect(getNotificationIcon('os_toast')).toBe('desktop');
    expect(getNotificationIcon(undefined)).toBe('bell');
  });
});

describe('hasDetailedConfig', () => {
  it('identifies nodes with detailed configuration modals including cryptcheck and archivecreate', () => {
    expect(hasDetailedConfig('sync')).toBe(true);
    expect(hasDetailedConfig('copy')).toBe(true);
    expect(hasDetailedConfig('archivecreate')).toBe(true);
    expect(hasDetailedConfig('cryptcheck')).toBe(true);
    expect(hasDetailedConfig('index')).toBe(true);
    expect(hasDetailedConfig('mount')).toBe(true);
    expect(hasDetailedConfig('serve')).toBe(true);
    expect(hasDetailedConfig('rc_command')).toBe(true);
    expect(hasDetailedConfig('cron')).toBe(true);
    expect(hasDetailedConfig('schedule_wait')).toBe(true);
    expect(hasDetailedConfig('cleanup')).toBe(false);
    expect(hasDetailedConfig(undefined)).toBe(false);
  });
});
