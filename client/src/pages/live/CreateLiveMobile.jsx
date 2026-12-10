import MobilePageLayout from '../../components/layout/MobilePageLayout';
import CreateLiveContent from './CreateLiveContent';
import { LIVE_STREAMING_ENABLED } from '../../config/live';
import LiveComingSoon from './LiveComingSoon';

export default function CreateLiveMobile() {
  if (LIVE_STREAMING_ENABLED) return <CreateLiveContent />;
  return (
    <MobilePageLayout title="Go Live" onBack={() => window.history.back()}>
      <LiveComingSoon />
    </MobilePageLayout>
  );
}
