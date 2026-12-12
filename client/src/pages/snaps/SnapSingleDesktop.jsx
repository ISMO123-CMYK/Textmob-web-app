import HomeDesktop from '../home/HomeDesktop';
export default function SnapSingleDesktop({ id }) {
  // /snap/:id links land on the Snaps view with that snap queued at the front.
  return <HomeDesktop initialView="snaps" startSnapId={id} />;
}
