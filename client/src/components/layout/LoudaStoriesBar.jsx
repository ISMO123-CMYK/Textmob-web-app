import { useState, useEffect, useCallback } from 'react';
import { Plus } from 'lucide-react';
import { DEFAULT_AVATAR } from '../../utils/defaultAvatar';
import { StatusCreator, StatusViewer } from '../../louda/StatusComponents';
import { ensureLoudaSession, LOUDA_API_URL } from '../../bridge/connector';

const STORY_GRADIENTS = [
  'from-blue-600 via-indigo-600 to-violet-700',
  'from-sky-500 via-blue-600 to-indigo-700',
  'from-purple-600 via-fuchsia-600 to-pink-600',
  'from-emerald-500 via-teal-600 to-cyan-700',
];

export default function LoudaStoriesBar({ variant = 'desktop' }) {
  const [statuses, setStatuses] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreator, setShowCreator] = useState(false);
  const [viewerTargetId, setViewerTargetId] = useState(null);
  const [activeUserId, setActiveUserId] = useState(() => localStorage.getItem('userId') || '');

  const currentUsername = localStorage.getItem('currentUser') || '';
  const userObj = {
    id: activeUserId,
    username: currentUsername,
    name: localStorage.getItem('fullname') || currentUsername || 'Me',
    avatar_url: localStorage.getItem('cached_profile_pic') || DEFAULT_AVATAR,
  };

  const loadStatuses = useCallback(async () => {
    if (!currentUsername) {
      setLoading(false);
      return;
    }
    try {
      let uid = localStorage.getItem('userId') || '';
      if (!uid) {
        const session = await ensureLoudaSession().catch(() => null);
        uid = session?.loudaUserId || localStorage.getItem('userId') || '';
      }
      if (!uid) {
        setLoading(false);
        return;
      }
      setActiveUserId(uid);

      const token = localStorage.getItem('token') || '';
      const headers = { 'x-user-id': uid };
      if (token) headers.Authorization = `Bearer ${token}`;

      const [statusRes, contactsRes] = await Promise.all([
        fetch(`${LOUDA_API_URL}/api/status`, { headers }),
        fetch(`${LOUDA_API_URL}/api/contacts?userId=${encodeURIComponent(uid)}`, { headers }).catch(() => null),
      ]);

      if (statusRes.ok) {
        const data = await statusRes.json();
        setStatuses(Array.isArray(data) ? data : []);
      }
      if (contactsRes && contactsRes.ok) {
        const cData = await contactsRes.json();
        if (Array.isArray(cData)) setContacts(cData);
      }
    } catch {
    } finally {
      setLoading(false);
    }
  }, [currentUsername]);

  useEffect(() => {
    loadStatuses();
    const onSession = () => loadStatuses();
    window.addEventListener('louda:session', onSession);
    return () => window.removeEventListener('louda:session', onSession);
  }, [loadStatuses]);

  // Build contact lookup and group statuses by user_id
  const contactMap = new Map((Array.isArray(contacts) ? contacts : []).map(c => [String(c.id), c]));

  const groupedByUser = statuses.reduce((acc, s) => {
    const uid = String(s.user_id || s.username || 'unknown');
    const cInfo = contactMap.get(uid);
    if (!acc[uid]) {
      acc[uid] = {
        id: uid,
        username: s.username || cInfo?.username || cInfo?.name || 'User',
        name: cInfo?.name || cInfo?.full_name || s.name || s.username || 'User',
        avatar_url: cInfo?.avatar_url || s.avatar || s.profile_pic || DEFAULT_AVATAR,
        statuses: [],
      };
    }
    acc[uid].statuses.push(s);
    return acc;
  }, {});

  // Ensure StatusViewer's `contacts` list includes all story authors so every story opens cleanly
  const viewerContacts = Array.from(new Map([
    ...(Array.isArray(contacts) ? contacts : []).map(c => [String(c.id), c]),
    ...Object.values(groupedByUser).map(g => [String(g.id), { id: g.id, name: g.name, avatar_url: g.avatar_url }]),
  ]).values());

  const storyGroups = Object.values(groupedByUser);
  const myGroup = storyGroups.find(g => String(g.id) === String(activeUserId));
  const otherGroups = storyGroups.filter(g => String(g.id) !== String(activeUserId));

  const isMobile = variant === 'mobile';

  return (
    <div className={isMobile ? 'px-3 py-2.5 border-b border-gray-200/70 dark:border-white/10' : 'p-4 border-b border-gray-200/60 dark:border-white/10'}>
      {!isMobile && (
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-bold text-gray-900 dark:text-slate-100">Stories</h3>
          <a href="/chats" data-lexum className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline">
            Louda &rsaquo;
          </a>
        </div>
      )}

      <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none">
        {/* My Story / Create Story Card */}
        <button
          onClick={() => {
            if (!currentUsername) { window.showAuthPrompt?.('Log in to share a story'); return; }
            setShowCreator(true);
          }}
          className={isMobile
            ? 'relative flex-shrink-0 w-[64px] h-[92px] rounded-2xl overflow-hidden bg-slate-900 text-white group transition-transform active:scale-95'
            : 'relative flex-shrink-0 w-[74px] h-[112px] rounded-2xl overflow-hidden bg-slate-900 text-white group transition-transform active:scale-95'
          }
        >
          {myGroup?.statuses?.[0]?.media_url ? (
            <img src={myGroup.statuses[0].media_url} alt="" className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform" />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-brand-500/85 via-indigo-600/85 to-slate-900" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20 flex flex-col items-center justify-end p-2">
            <div className="w-6 h-6 rounded-full bg-brand-600 border-2 border-white flex items-center justify-center mb-1">
              <Plus className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="text-[10px] font-bold leading-tight truncate w-full text-center">My Story</span>
          </div>
        </button>

        {/* Own active story card */}
        {myGroup?.statuses?.length > 0 && (
          <button
            onClick={() => setViewerTargetId(activeUserId)}
            className={isMobile
              ? 'relative flex-shrink-0 w-[64px] h-[92px] rounded-2xl overflow-hidden text-white group transition-transform active:scale-95 text-left'
              : 'relative flex-shrink-0 w-[74px] h-[112px] rounded-2xl overflow-hidden text-white group transition-transform active:scale-95 text-left'
            }
          >
            {myGroup.statuses[0].media_url ? (
              <img src={myGroup.statuses[0].media_url} alt="Your story" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-1.5 text-[10px] font-bold text-center" style={{ background: myGroup.statuses[0].settings?.bg || '#2B3EE8' }}>
                <span className="line-clamp-3">{myGroup.statuses[0].content || 'Story'}</span>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent flex items-end p-1.5">
              <span className="text-[10px] font-bold truncate">Yours ({myGroup.statuses.length})</span>
            </div>
          </button>
        )}

        {/* Contact Stories from Louda */}
        {loading ? (
          [0, 1, 2].map(i => (
            <div key={i} className={isMobile ? 'flex-shrink-0 w-[64px] h-[92px] rounded-2xl bg-gray-200/70 dark:bg-white/10 animate-pulse' : 'flex-shrink-0 w-[74px] h-[112px] rounded-2xl bg-gray-200/70 dark:bg-white/10 animate-pulse'} />
          ))
        ) : (
          otherGroups.slice(0, 10).map((group, idx) => {
            const latest = group.statuses[0];
            const grad = STORY_GRADIENTS[idx % STORY_GRADIENTS.length];
            return (
              <button
                key={group.id}
                onClick={() => setViewerTargetId(group.id)}
                className={isMobile
                  ? 'relative flex-shrink-0 w-[64px] h-[92px] rounded-2xl overflow-hidden text-white group transition-transform active:scale-95 text-left'
                  : 'relative flex-shrink-0 w-[74px] h-[112px] rounded-2xl overflow-hidden text-white group transition-transform active:scale-95 text-left'
                }
              >
                {latest?.media_url ? (
                  <img src={latest.media_url} alt={group.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                ) : (
                  <div className={`w-full h-full bg-gradient-to-br ${grad} flex items-center justify-center p-1.5`} style={latest?.settings?.bg ? { background: latest.settings.bg } : undefined}>
                    <span className="text-[10px] font-semibold text-white/95 line-clamp-3 text-center">
                      {latest?.content || ''}
                    </span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20 flex flex-col justify-between p-1.5">
                  <img
                    src={group.avatar_url || DEFAULT_AVATAR}
                    alt={group.name}
                    className="w-6 h-6 rounded-full object-cover ring-2 ring-brand-500"
                  />
                  <span className="text-[10px] font-bold truncate">{group.name}</span>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Louda Status Creator Modal */}
      {showCreator && (
        <StatusCreator
          user={userObj}
          API_BASE_URL={LOUDA_API_URL}
          contacts={viewerContacts}
          onClose={() => setShowCreator(false)}
          onStatusPosted={() => {
            setShowCreator(false);
            loadStatuses();
          }}
        />
      )}

      {/* Louda Status Viewer Modal */}
      {viewerTargetId && (
        <StatusViewer
          user={userObj}
          statuses={statuses}
          targetUserId={viewerTargetId}
          contacts={viewerContacts}
          API_BASE_URL={LOUDA_API_URL}
          onClose={() => setViewerTargetId(null)}
        />
      )}
    </div>
  );
}
