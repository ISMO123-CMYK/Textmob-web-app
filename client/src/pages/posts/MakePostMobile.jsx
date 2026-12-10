'use client';

import MobilePageLayout from '../../components/layout/MobilePageLayout';
import MakePostContent from './steps/MakePostContent';

export default function MakePostMobile(props) {
  return <MobilePageLayout title="Create Post" onBack={() => window.history.back()}>
    <MakePostContent {...props} />
  </MobilePageLayout>;
}
