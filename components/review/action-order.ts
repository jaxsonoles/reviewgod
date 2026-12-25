export type ActionLayout = 'bar' | 'panel';
export type ActionButtonId = 'approve' | 'request-changes';

/** Render order matching the drawn order (left-to-right in bar, top-to-bottom in panel) without CSS reversal. */
export function actionButtonOrder(layout: ActionLayout): readonly [ActionButtonId, ActionButtonId] {
  return layout === 'panel' ? ['request-changes', 'approve'] : ['approve', 'request-changes'];
}
