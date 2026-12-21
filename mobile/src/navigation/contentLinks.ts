// The same destinations are reachable from a message, notification or shared URL.
export function contentLink(link: string): [string, Record<string, string>] | null {
  const path = link.trim().replace(/^https?:\/\/textmob\.web\.app(?=\/)/i, '').replace(/^textmob:\/\//, '/');
  if (!path.startsWith('/')) return null;
  const [base, query] = path.split('#')[0].split('?');
  const [, name, rawId] = base.split('/');
  try {
    const id = decodeURIComponent(rawId || '');
    const params = new URLSearchParams(query || '');
    if (name === 'snaps' || name === 'snap' || ((!name || name === 'feed') && params.get('view') === 'snaps')) {
      return ['Snaps', id ? { startSnapId: id } : {}];
    }
    if (name.startsWith('@')) return ['Profile', { username: decodeURIComponent(name.slice(1)) }];
    if (name === 'post' && id) return ['PostDetail', { postId: id }];
    if (name === 'view' && params.get('id')) return ['PostDetail', { postId: params.get('id')! }];
    if (name === 'discussions') return ['Discussions', id ? { roomId: id } : {}];
    if (name === 'tag' && id) return ['Hashtag', { tag: id.replace(/^#/, '') }];
    if (name === 'accountscenter') return ['AccountsCenter', { tab: params.get('tab') || 'home' }];
    if (name === 'make-post') return ['CreatePost', { quotePostId: id || params.get('quote') || params.get('quoteId') || '' }];
    const routes: Record<string, string> = { chats: 'Chats', wallet: 'Wallet', halloffame: 'HallOfFame', topsearch: 'Search',
      search: 'Search', saved: 'SavedPosts', activity: 'Activity', connections: 'Connections' };
    if (Object.prototype.hasOwnProperty.call(routes, name)) return [routes[name], {}];
  } catch { /* malformed percent encoding */ }
  return null;
}
