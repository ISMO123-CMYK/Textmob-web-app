import MobilePageLayout from '../../components/layout/MobilePageLayout';
import SavedPostsFeed from './SavedPostsFeed';

export default function SavedPostsMobile() {
  return (
    <MobilePageLayout
      title="Saved"
      subtitle="Posts and snaps you kept"
      onBack={() => window.history.back()}
    >
      <SavedPostsFeed />
    </MobilePageLayout>
  );
}
