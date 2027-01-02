import { RemoteLogEntry } from '@app/types';

/** The text a command printed (`core/command`, bisync), or else the error rclone answered with. */
export function extractCommandOutput(context: RemoteLogEntry['context']): string | null {
  const status = context?.['status'] as Record<string, unknown> | undefined;
  const output = status?.['output'] as Record<string, unknown> | null | undefined;
  const texts = [output?.['result'], output?.['output'], status?.['error'], context?.['error']];
  return texts.find((text): text is string => typeof text === 'string' && !!text.trim()) ?? null;
}
