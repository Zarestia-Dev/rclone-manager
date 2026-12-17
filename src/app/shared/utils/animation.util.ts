/**
 * Resolves once the element's own finite animations and transitions are over, such as the leave
 * animation a class just started, and at once when it has none (reduced motion shortens them to
 * almost nothing). How long that takes is written in the stylesheet only. An endless animation (a
 * spinner) is not waited for, so the promise always settles.
 */
export function animationsFinished(element: Element | null | undefined): Promise<unknown> {
  const finite = (element?.getAnimations() ?? []).filter(animation =>
    Number.isFinite(animation.effect?.getComputedTiming().endTime)
  );
  return Promise.allSettled(finite.map(animation => animation.finished));
}
