import MobilePageLayout from '../../components/layout/MobilePageLayout';
import HashtagContent from './HashtagContent';

export default function HashtagMobile({ hashtag }) {
  return (
    <MobilePageLayout
      title={`#${hashtag || ''}`}
      subtitle="Hashtag feed"
      onBack={() => window.history.back()}
    >
      <HashtagContent tag={hashtag} embedded />
    </MobilePageLayout>
  );
}
