import { Href } from 'expo-router';
import { ScreenHeader } from './ScreenHeader';

type Props = {
  title?: string;
  backLabel?: string;
  onBack?: () => void;
  fallback?: Href;
};

/** @deprecated Prefer ScreenHeader. Kept as a thin wrapper for older screens. */
export function PageHeader({ title = '', backLabel = 'Back', onBack, fallback = '/' }: Props) {
  return (
    <ScreenHeader
      title={title}
      showMark
      showBack
      backLabel={backLabel}
      onBack={onBack}
      fallback={fallback}
      compact
    />
  );
}
