import React, { memo, useCallback, useRef, useState } from 'react';
import { FlatList, View, type ViewToken, type StyleProp, type ViewStyle } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import type { Post } from '../api/posts';
import PostCard from './PostCard';
import { Ripple } from './Ripple';

// General search uses "post" for the result category and post_type for the format.
export function normalizeResult(post: Post & { post_type?: string }): Post {
  return post.post_type && (!post.type || post.type === 'post') ? { ...post, type: post.post_type } : post;
}

type Remove = (id: string) => void;
const Row = memo(function Row({ item, active, remove }: { item: Post; active: boolean; remove?: Remove }) {
  return (
    <View>
      {remove && <Ripple accessibilityLabel="Remove from saved" onPress={() => remove(String(item.id))}
        style={{ alignSelf: 'flex-end', padding: 10 }}>
        <Ionicons name="bookmark" size={20} color="#4666ff" />
      </Ripple>}
      <PostCard post={item} isActive={active} />
    </View>
  );
});
const key = (item: Post) => String(item.id);
const viewabilityConfig = { itemVisiblePercentThreshold: 50, minimumViewTime: 100 };

export default function PostResults({ posts, style, empty, remove }: {
  posts: Post[]; style: StyleProp<ViewStyle>; empty?: React.ReactElement; remove?: Remove;
}) {
  const focused = useIsFocused();
  const [active, setActive] = useState<string>();
  const visible = useRef(({ viewableItems }: { viewableItems: ViewToken<Post>[] }) => {
    const snap = viewableItems.find(row => row.item.type === 'snap');
    setActive(snap && key(snap.item));
  }).current;
  const render = useCallback(({ item }: { item: Post }) => (
    <Row item={item} active={focused && active === key(item)} remove={remove} />
  ), [focused, active, remove]);
  return <FlatList data={posts} renderItem={render} keyExtractor={key} contentContainerStyle={style}
    keyboardShouldPersistTaps="handled" initialNumToRender={4} maxToRenderPerBatch={3} windowSize={5}
    onViewableItemsChanged={visible} viewabilityConfig={viewabilityConfig} ListEmptyComponent={empty} />;
}
