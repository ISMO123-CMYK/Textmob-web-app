import { useEffect } from 'react';
import { clearLoudaSession } from '../bridge/connector.js';
export default function LogoutPage() {
  useEffect(() => { clearLoudaSession(); window.signOutTextmob(); }, []);
  return null;
}
