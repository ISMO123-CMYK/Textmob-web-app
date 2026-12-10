import LoudaStoriesBar from './LoudaStoriesBar';
import SuggestedUsers from './SuggestedUsers';

export default function RightSidebar() {
  return (
    <div className="flex flex-col">
      <LoudaStoriesBar />
      <SuggestedUsers />
    </div>
  );
}
