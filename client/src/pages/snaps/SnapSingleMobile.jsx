import HomeMobile from '../home/HomeMobile';
export default function SnapSingleMobile({ id }) {
  // /snap/:id links land on the Snaps view with that snap queued at the front.
  return <HomeMobile initialView="snaps" startSnapId={id} />;
}
