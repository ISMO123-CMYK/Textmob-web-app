import React, { createContext, useContext, useEffect, useState } from 'react';
import { View } from 'react-native';
import { subscribeToIncomingCallActions, type IncomingCallAction } from '../push';
import type { CallContact } from '../callClient';
import { CallsScreen, type CallRequest } from './CallsScreen';

type Open = (request: CallRequest, userId: string, contacts: CallContact[]) => void;
const CallOverlayContext = createContext<Open>(() => {});

export const useCallOverlay = () => useContext(CallOverlayContext);

export function CallOverlay({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<CallRequest | null>(null);
  const [userId, setUserId] = useState('');
  const [contacts, setContacts] = useState<CallContact[]>([]);
  const [invite, setInvite] = useState<IncomingCallAction | null>(null);

  useEffect(() => subscribeToIncomingCallActions(action => {
    setInvite(action);
    setRequest(action.action === 'decline' ? null : { media: 'voice' });
  }), []);

  return <CallOverlayContext.Provider value={(next, id, people) => {
    setInvite(null);
    setUserId(id);
    setContacts(people);
    setRequest(next);
  }}>
    <View style={{ flex: 1 }}>
      {children}
      <CallsScreen userId={userId} contacts={contacts} invite={invite} request={request}
        close={() => { setRequest(null); setInvite(null); }} />
    </View>
  </CallOverlayContext.Provider>;
}
