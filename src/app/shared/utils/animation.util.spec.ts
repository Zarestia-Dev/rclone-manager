import { describe, expect, it } from 'vitest';
import { animationsFinished } from './animation.util';

const animation = (endTime: number, finished: Promise<unknown>): Animation =>
  ({ effect: { getComputedTiming: () => ({ endTime }) }, finished }) as unknown as Animation;

const elementWith = (animations: Animation[]): Element =>
  ({ getAnimations: () => animations }) as unknown as Element;

const settled = async (promise: Promise<unknown>): Promise<boolean> => {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise(resolve => setTimeout(resolve));
  return done;
};

describe('animationsFinished', () => {
  it('waits until the running animations end', async () => {
    let end!: () => void;
    const leave = animation(200, new Promise<void>(resolve => (end = resolve)));
    const waiting = animationsFinished(elementWith([leave]));
    expect(await settled(waiting)).toBe(false);

    end();
    expect(await settled(waiting)).toBe(true);
  });

  it('does not wait for an endless animation', async () => {
    const spinner = animation(Infinity, new Promise(() => undefined));
    expect(await settled(animationsFinished(elementWith([spinner])))).toBe(true);
  });

  it('settles when an animation is cancelled, and at once without an element', async () => {
    const cancelled = animation(200, Promise.reject(new Error('AbortError')));
    expect(await settled(animationsFinished(elementWith([cancelled])))).toBe(true);
    expect(await settled(animationsFinished(null))).toBe(true);
  });
});
