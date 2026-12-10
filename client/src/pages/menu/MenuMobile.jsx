import MobilePageLayout from '../../components/layout/MobilePageLayout';
import MenuContent from './MenuContent';

export default function MenuMobile() {
  return (
    <MobilePageLayout title="Menu" subtitle="Account, rewards and settings" onBack={() => window.history.back()}>
      <MenuContent embedded />
    </MobilePageLayout>
  );
}
