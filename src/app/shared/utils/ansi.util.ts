/** A terminal escape sequence; the group holds the codes of a colour or style one. */
// eslint-disable-next-line no-control-regex
export const ANSI_SEQUENCE = /\u001b\[(?:([\d;]*)m|[\d;?]*[A-Za-ln-z])/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, '');
}
