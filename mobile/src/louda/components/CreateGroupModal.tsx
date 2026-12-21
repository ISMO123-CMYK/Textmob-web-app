import React, { useState } from 'react';
import { View, Image, StyleSheet, TextInput, ScrollView } from 'react-native';
import { Text } from '../../components/Text';
import { Ripple } from '../../components/Ripple';
import { useLoudaTheme, LoudaModal, Button, Input } from './primitives';
import { Icons } from '../icons';
import { DEFAULT_AVATAR } from '../constants';

// Port of CreateGroupModal (LoudaApp.jsx:4801-4879)
export function CreateGroupModal({
  onClose,
  onCreate,
  contacts,
}: {
  onClose: () => void;
  onCreate: (name: string, description: string, memberIds: string[]) => Promise<void>;
  contacts: any[];
}) {
  const { p } = useLoudaTheme();
  const [groupName, setGroupName] = useState('');
  const [groupDescription, setGroupDescription] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [creating, setCreating] = useState(false);
  const [limit, setLimit] = useState(20);
  const create = async () => {
    if (creating || !groupName.trim()) return;
    setCreating(true);
    try { await onCreate(groupName.trim(), groupDescription.trim(), selectedMembers); }
    finally { setCreating(false); }
  };
  const toggleMember = (contactId: string) => {
    setSelectedMembers((prev) =>
      prev.includes(contactId) ? prev.filter((id) => id !== contactId) : [...prev, contactId],
    );
  };

  const filteredContacts = contacts.filter((c) => {
    if (c.is_system || c.id === '22222222-2222-2222-2222-222222222222' || c.number === 'support') return false;
    if (!searchQuery) return true;
    const q = searchQuery.trim().replace(/^@/, '').toLowerCase();
    return (
      (c.name || '').toLowerCase().includes(q) || String(c.number || '').toLowerCase().includes(q) || (c.username || '').toLowerCase().includes(q)
    );
  });

  return (
    <LoudaModal
      isOpen
      onClose={onClose}
      title="Create Group"
      footer={
        <Button
          style={{ width: '100%' }}
          disabled={creating || !groupName.trim()}
          onPress={create}
        >
          {creating ? 'Creating…' : selectedMembers.length === 0
            ? 'Create Solo Group'
            : `Create Group (${selectedMembers.length + 1} members)`}
        </Button>
      }
    >
      <View style={{ gap: 24 }}>
        <Input
          label="Group Name"
          value={groupName}
          onChangeText={setGroupName}
          placeholder="e.g. Family Chat"
        />
        <Input
          label="Description (optional)"
          value={groupDescription}
          onChangeText={setGroupDescription}
          placeholder="What's this group about?"
        />

        <View>
          <Text style={[s.head, { color: p.accent }]}>Select Members</Text>
          <View style={[s.searchBox, { backgroundColor: p.cardMuted }]}>
            <Icons.search size={15} color={p.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={v => { setSearchQuery(v); setLimit(20); }}
              placeholder="Search contacts..."
              placeholderTextColor={p.textMuted}
              style={[s.searchInput, { color: p.text }]}
            />
          </View>
          {!!selectedMembers.length && (
            <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6, paddingBottom: 12 }}>
              {contacts.filter(c => selectedMembers.includes(c.id)).map(c => (
                <Ripple key={c.id} accessibilityLabel={'Remove ' + c.name} onPress={() => toggleMember(c.id)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 20, padding: 9, backgroundColor: p.accentSoft }}>
                  <Text style={{ color: p.accent, fontWeight: '700' }}>{c.name}</Text>
                  <Icons.x size={14} color={p.accent} />
                </Ripple>
              ))}
            </ScrollView>
          )}
          <View style={{ gap: 8 }}>
            {filteredContacts.slice(0, limit).map((c) => {
              const checked = selectedMembers.includes(c.id);
              return (
                <Ripple
                  key={c.id}
                  activeOpacity={0.8}
                  style={[
                    s.checkRow,
                    { backgroundColor: p.cardMuted, borderColor: checked ? 'rgba(22,163,74,0.35)' : 'transparent' },
                  ]}
                  onPress={() => toggleMember(c.id)}
                >
                  <View
                    style={[
                      s.checkbox,
                      {
                        backgroundColor: checked ? '#16a34a' : '#fff',
                        borderColor: checked ? '#16a34a' : '#d1d5db',
                      },
                    ]}
                  >
                    {checked && <Icons.check size={13} color="#fff" />}
                  </View>
                  <Image source={{ uri: c.avatar_url || DEFAULT_AVATAR }} style={s.avatar} />
                  <Text style={[s.rowName, { color: p.text }]} numberOfLines={1}>
                    {c.name}
                  </Text>
                </Ripple>
              );
            })}
            {filteredContacts.length > limit && (
              <Ripple onPress={() => setLimit(n => n + 20)} style={{ padding: 12 }}>
                <Text style={{ color: p.accent }}>Show more contacts</Text>
              </Ripple>
            )}
            {filteredContacts.length === 0 && (
              <Text style={[s.noContacts, { color: p.textMuted }]}>No contacts found</Text>
            )}
          </View>
        </View>
      </View>
    </LoudaModal>
  );
}

const s = StyleSheet.create({
  head: {
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
    letterSpacing: 3,
    opacity: 0.75,
    marginBottom: 14,
    paddingHorizontal: 4,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    height: '100%',
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  rowName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  noContacts: {
    textAlign: 'center',
    paddingVertical: 32,
    fontSize: 14,
  },
});
