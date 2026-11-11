import { Alert, Platform } from 'react-native';

/**
 * Cross-platform confirmation dialog.
 * Alert.alert is a no-op on React Native Web — web gets window.confirm instead,
 * so destructive flows (delete/clear/reset/restore) actually work on web.
 */
export function confirmAction(
  title: string,
  message: string,
  onConfirm: () => void,
  confirmLabel: string = 'OK',
  cancelLabel: string = 'Cancel'
): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: cancelLabel, style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
