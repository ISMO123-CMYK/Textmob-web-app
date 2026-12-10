'use client';

import DesktopPageLayout from '../../components/layout/DesktopPageLayout';
import MakePostContent from './steps/MakePostContent';

export default function MakePostDesktop(props) {
  return <DesktopPageLayout>
    <MakePostContent {...props} />
  </DesktopPageLayout>;
}
