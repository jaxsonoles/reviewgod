import { Platform } from 'react-native';

/**
 * Web only: the text of an `accessibilityHint`, which react-native-web drops, for controls to name in
 * `aria-describedby`. It is `hidden` and not just out of sight. A screen reader still says it with the control, but
 * does not meet it again as a loose text of the page.
 */
export function WebHint({ id, children }: { id: string; children: string }) {
  if (Platform.OS !== 'web') return null;
  return (
    <span id={id} hidden>
      {children}
    </span>
  );
}
