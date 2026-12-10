import MobilePageLayout from '../../components/layout/MobilePageLayout';
import LiveContent from './LiveContent';
import { LIVE_STREAMING_ENABLED } from '../../config/live';
import LiveComingSoon from './LiveComingSoon';

export default function LiveViewMobile() {
  if (LIVE_STREAMING_ENABLED) return <LiveContent />;
  return (
    <MobilePageLayout title="Live" onBack={() => window.history.back()}>
      <LiveComingSoon />
    </MobilePageLayout>
  );
}
