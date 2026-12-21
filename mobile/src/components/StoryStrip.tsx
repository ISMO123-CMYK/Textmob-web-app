import React, { useCallback, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import Svg, { Defs, LinearGradient, Stop, Rect } from 'react-native-svg';
import { ensureLoudaSession } from '../louda/session';
import * as api from '../louda/api';
import { StatusCreator } from '../louda/components/StatusCreator';
import { StatusViewer } from '../louda/components/StatusViewer';
import { Ripple } from './Ripple';
import { Text } from './Text';
import { useAuth } from '../context/AuthContext';

type Author = { id: string; name: string; avatar_url?: string; phone?: string; number?: string; username?: string };
type Story = { user_id: string; expires_at: string; username?: string; avatar?: string; name?: string;
  media_url?: string; type?: string; content?: string; settings?: { bg?: string } };

export function StoryStrip() {
  const { user } = useAuth();
  const navigation = useNavigation<any>();
  const [data, setData] = useState<{ id: string; statuses: Story[]; contacts: Author[] }>();
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState<{ author?: string } | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    ensureLoudaSession().then(async ({ loudaUserId: id }) => {
      const [statuses, contacts] = await Promise.all([api.getStatuses(id), api.getContacts(id)]);
      if (!active) return;
      setData({ id, contacts: Array.isArray(contacts) ? contacts : [],
        statuses: Array.isArray(statuses) ? statuses.filter(s => s?.user_id && Date.parse(s.expires_at) > Date.now()) : [] });
    }).catch(() => { if (active) setData(undefined); });
    return () => { active = false; };
  }, [refresh]));

  const authors = new Map((data?.contacts || []).map(c => [c.id, c]));
  const latest = new Map<string, Story>();
  for (const story of data?.statuses || []) {
    const id = story.user_id;
    if (!authors.has(id)) authors.set(id, { id, name: story.name || story.username || 'Story', avatar_url: story.avatar });
    if (!latest.has(id) || Date.parse(latest.get(id)!.expires_at) < Date.parse(story.expires_at)) latest.set(id, story);
  }
  const me = { id: data?.id, full_name: user?.fullname, username: user?.username, avatar_url: user?.profile_pic };
  const add = () => data ? setOpen({}) : navigation.navigate('Chats', { createStory: true });
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        <Ripple style={s.story} onPress={add} accessibilityLabel="My Story">
          <Svg style={StyleSheet.absoluteFill} width={68} height={94}>
            <Defs><LinearGradient id="story" x2="1" y2="1"><Stop stopColor="#5867ff" /><Stop offset="0.55" stopColor="#4338ca" /><Stop offset="1" stopColor="#0f172a" /></LinearGradient></Defs>
            <Rect width="100%" height="100%" fill="url(#story)" />
          </Svg>
          <View style={s.add}><Ionicons name="add" color="white" size={17} /></View>
          <Text style={s.name}>My Story</Text>
        </Ripple>
        {Array.from(latest, ([id, story]) => {
          const author = authors.get(id)!;
          const bg = story.settings?.bg;
          return (
            <Ripple key={id} onPress={() => setOpen({ author: id })}
              style={[s.story, { backgroundColor: bg && /^#[0-9a-f]{6}$/i.test(bg) ? bg : '#394776' }]}>
              {story.media_url && story.type !== 'video' ?
                <Image source={{ uri: story.media_url }} style={[StyleSheet.absoluteFill, { opacity: 0.76 }]} /> :
                <Text numberOfLines={3} style={[s.name, { marginBottom: 4 }]}>{story.content || 'Story'}</Text>}
              {author.avatar_url && <Image source={{ uri: author.avatar_url }} style={s.avatar} />}
              <Text numberOfLines={1} style={s.name}>{id === data?.id ? 'You' : author.name}</Text>
            </Ripple>
          );
        })}
      </ScrollView>
      {data && open && (open.author ?
        <StatusViewer user={me} statuses={data.statuses} targetUserId={open.author} contacts={Array.from(authors.values())}
          onClose={() => setOpen(null)} /> :
        <StatusCreator user={me} onClose={() => setOpen(null)} onStatusPosted={() => setRefresh(n => n + 1)}
          recipients={data.contacts.map(c => c.number || c.phone || c.username || '').filter(v => v && v !== 'support')} />
      )}
    </>
  );
}

const s = StyleSheet.create({
  strip: { gap: 10, paddingVertical: 6, paddingBottom: 14 },
  story: { width: 68, height: 94, justifyContent: 'flex-end', alignItems: 'center', borderRadius: 20, padding: 6, overflow: 'hidden' },
  add: { backgroundColor: '#2B3EE8', borderWidth: 2, borderColor: 'white', width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  name: { color: 'white', fontSize: 10, fontWeight: '700', textAlign: 'center', textShadowColor: '#0008', textShadowRadius: 4 },
  avatar: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#4555F2', position: 'absolute', top: 6, left: 6 },
});
