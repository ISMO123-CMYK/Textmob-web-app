import HomeDesktop from '../home/HomeDesktop';
export default function SnapsDesktop({ id }) {
  return <HomeDesktop initialView="snaps" startSnapId={id} />;
}
