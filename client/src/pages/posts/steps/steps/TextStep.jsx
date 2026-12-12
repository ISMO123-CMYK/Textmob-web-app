import { useRef, useEffect, useState } from 'react';
import { renderMarkdown, sanitizeHTML } from '../../../../utils/md';
import LinkPreviewCard from '../../../../components/ui/LinkPreviewCard';

export default function TextStep({
  value,
  onChange,
  aiDraft,
  onAiDraft,
  aiTone,
  aiLength,
  aiStyle,
  onAiTone,
  onAiLength,
  onAiStyle,
  isBusy,
  onGenerate,
  placeholder,
  canNext,
  maxLength,
  onRequestNext,
  isVerified = false,
  onVerificationNeeded,
  linkPreview = null,
  linkPreviewLoading = false,
  onRemoveLinkPreview,
}) {
  const inputRef = useRef(null);
  const [cursor, setCursor] = useState(0);
  const [editorMode, setEditorMode] = useState(() => {
    try { return localStorage.getItem('textmob_editor_mode') || 'preview'; } catch { return 'preview'; }
  });
  const [mobileTab, setMobileTab] = useState('write'); // 'write' | 'preview' — only used on small screens
  const [aiOpen, setAiOpen] = useState(false);

  function insertAtCursor(valueToInsert) {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = value.slice(0, start) + valueToInsert + value.slice(end);
    onChange(next);
    setCursor(start + valueToInsert.length);
    setTimeout(() => el.focus(), 0);
  }

  function insertMarkdown(before, after) {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || 'text';
    const wrapped = before + selected + after;
    const next = value.slice(0, start) + wrapped + value.slice(end);
    onChange(next);
    setCursor(start + wrapped.length);
    setTimeout(() => el.focus(), 0);
  }

  function handleKeyDown(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
      e.preventDefault();
      insertMarkdown('**', '**');
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'i') {
      e.preventDefault();
      insertMarkdown('*', '*');
    } else if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      insertMarkdown('~~', '~~');
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      e.preventDefault();
      insertMarkdown('`', '`');
    } else if (e.key === 'Enter') {
      const el = inputRef.current;
      const before = value.slice(0, el.selectionStart);
      const after = value.slice(el.selectionEnd);
      const indent = before.length ? '  ' : '';
      const list = before.match(/[*-] /) ? '- ' : '';
      onChange(value.slice(0, el.selectionStart) + '\n' + list + indent + after);
      setCursor(el.selectionStart + 1 + (list ? 2 : 0));
    }
  }

  function toggleEditorMode() {
    const next = editorMode === 'preview' ? 'raw' : 'preview';
    setEditorMode(next);
    try { localStorage.setItem('textmob_editor_mode', next); } catch {}
  }

  // Live-rendered markdown for preview pane
  const renderedHtml = editorMode === 'preview' && value
    ? sanitizeHTML(renderMarkdown(value))
    : '';

  return (
    <div className="space-y-2">
      <div className="relative">
        {editorMode === 'preview' ? (
          /* ── Preview mode: side-by-side on md+, tabbed on mobile ── */
          <div>
            {/* Mobile tab switcher — hidden on md+ */}
            <div className="flex md:hidden mb-2 rounded-lg bg-gray-100 p-0.5">
              <button
                type="button"
                onClick={() => setMobileTab('write')}
                className={
                  'flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ' +
                  (mobileTab === 'write'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500')
                }
              >
                Write
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('preview')}
                className={
                  'flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ' +
                  (mobileTab === 'preview'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500')
                }
              >
                Preview
              </button>
            </div>

            {/* Desktop: side-by-side | Mobile: show active tab */}
            <div className="flex gap-2 min-h-[180px]">
              <textarea
                ref={inputRef}
                value={value}
                onChange={(e) => {
                  onChange(e.target.value);
                  setCursor(e.target.selectionStart);
                }}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                maxLength={maxLength}
                rows={7}
                className={
                  'resize-y rounded-xl border border-gray-200 bg-white p-3 text-sm leading-6 text-gray-800 placeholder:text-gray-300 focus:border-brand-400 focus:outline-none ' +
                  'md:w-1/2 md:block ' +
                  (mobileTab === 'write' ? 'w-full' : 'hidden')
                }
              />
              <div
                className={
                  'overflow-y-auto rounded-xl border border-gray-100 bg-gray-50/50 p-3 ' +
                  'md:w-1/2 md:block ' +
                  (mobileTab === 'preview' ? 'w-full' : 'hidden')
                }
              >
                {value.trim() ? (
                  <div
                    className="prose markdown max-w-none text-sm leading-6 text-gray-800"
                    dangerouslySetInnerHTML={{ __html: renderedHtml }}
                  />
                ) : (
                  <p className="text-sm text-gray-300 select-none">Preview</p>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* ── Raw markdown editor ── */
          <textarea
            ref={inputRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setCursor(e.target.selectionStart);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            maxLength={maxLength}
            rows={7}
            className="w-full resize-y rounded-xl border border-gray-200 bg-white p-3 text-sm leading-6 text-gray-800 font-mono placeholder:text-gray-300 focus:border-brand-400 focus:outline-none"
          />
        )}
      </div>

      <LinkPreviewCard
        preview={linkPreview}
        loading={linkPreviewLoading && !linkPreview}
        onRemove={onRemoveLinkPreview}
      />

      {/* Basic formatting toolbar */}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => insertMarkdown('**', '**')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => insertMarkdown('*', '*')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          I
        </button>
        <button
          type="button"
          onClick={() => insertMarkdown('~~', '~~')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          S
        </button>
        <button
          type="button"
          onClick={() => insertMarkdown('`', '`')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          `{'`'}
        </button>
        <button
          type="button"
          onClick={() => insertMarkdown('- ', '')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          List
        </button>
        <button
          type="button"
          onClick={() => insertMarkdown('> ', '')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          Quote
        </button>
        <button
          type="button"
          onClick={() => onRequestNext && onRequestNext('media')}
          className="h-8 rounded-lg border border-gray-200 px-2.5 text-xs font-bold text-gray-600 hover:bg-gray-100"
        >
          Media
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={toggleEditorMode}
          title={editorMode === 'preview' ? 'Source mode' : 'Preview mode'}
          className={
            'h-8 rounded-lg border px-2 text-xs transition-colors ' +
            (editorMode === 'raw'
              ? 'border-brand-200 bg-brand-50 text-brand-600'
              : 'border-gray-200 text-gray-400 hover:text-gray-600 hover:bg-gray-50')
          }
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" />
          </svg>
        </button>
      </div>

      {/* ── Write with AI button ── */}
      <button
        type="button"
        onClick={() => setAiOpen(true)}
        className="group relative w-full h-11 rounded-xl border border-sky-200/80 bg-gradient-to-r from-sky-50 via-white to-blue-50 text-sm font-semibold text-sky-700 transition-all hover:shadow-[0_0_20px_rgba(14,165,233,.22)] hover:border-sky-400 active:scale-[.995]"
      >
        {/* Inner glow */}
        <span className="pointer-events-none absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,.18)_0%,transparent_70%)]" />
        <span className="relative flex items-center justify-center gap-2">
          {/* AI sparkle logo */}
          <svg viewBox="0 0 24 24" className="w-4 h-4 text-sky-600" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
            <path d="M5 19l1.1 3.1L9 21l-2.9-.9L5 19z" opacity=".6" />
            <path d="M19 3l.8 2.3L22 6l-2.2-.7L19 3z" opacity=".6" />
          </svg>
          {value.trim() ? 'Edit or refine with AI' : 'Write with AI'}
        </span>
      </button>

      {/* ── AI Modal ── */}
      {aiOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center px-4" onClick={() => !isBusy && setAiOpen(false)}>
          <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" />
          <div
            className="relative w-full max-w-lg rounded-2xl border border-sky-100 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Large Loading Overlay when processing */}
            {isBusy && (
              <div className="absolute inset-0 z-30 bg-white/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center animate-fadeIn">
                <div className="relative mb-5 flex items-center justify-center">
                  <div className="absolute h-24 w-24 rounded-full bg-sky-400/20 animate-ping" />
                  <div className="absolute h-20 w-20 rounded-full bg-blue-500/25 animate-pulse" />
                  <div className="h-16 w-16 rounded-full border-4 border-sky-100 border-t-sky-500 border-r-blue-600 animate-spin" />
                  <div className="absolute flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-tr from-sky-500 to-blue-600 text-white shadow-md">
                    <svg viewBox="0 0 24 24" className="w-5 h-5 animate-pulse" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
                    </svg>
                  </div>
                </div>

                <h4 className="text-sm font-semibold text-gray-800">
                  {value.trim() ? 'Refining...' : 'Generating...'}
                </h4>
              </div>
            )}

            {/* Check if user is verified */}
            {!isVerified ? (
              <div className="p-7 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 border border-sky-100">
                  <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
                  </svg>
                </div>
                <h3 className="text-base font-bold text-gray-900">Verified Feature Only</h3>
                <p className="mt-2 text-xs text-gray-600 max-w-sm mx-auto leading-relaxed">
                  The AI writing & refining composer is exclusively available to verified Textmob accounts. Get verified to unlock instant post creation, smart rewrites, and AI editing.
                </p>
                <div className="mt-6 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setAiOpen(false)}
                    className="h-9 rounded-xl border border-gray-200 px-4 text-xs font-semibold text-gray-600 hover:bg-gray-100 transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAiOpen(false);
                      if (onVerificationNeeded) onVerificationNeeded();
                    }}
                    className="h-9 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 px-5 text-xs font-semibold text-white shadow-sm transition-all flex items-center gap-1.5"
                  >
                    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Get Verified
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Header */}
                <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4 bg-gradient-to-r from-sky-50/70 to-blue-50/30">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-sm">
                      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                        {value.trim() ? 'AI Post Editor' : 'Write with AI'}
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-1.5 py-0.2 text-[10px] font-semibold text-sky-700">
                          <svg viewBox="0 0 24 24" className="w-2.5 h-2.5" fill="currentColor"><path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          Verified
                        </span>
                      </p>
                      <p className="text-[11px] text-sky-600 font-medium">
                        {value.trim() ? 'Tell AI how to adjust or rewrite your post' : 'Give AI a topic or thought to write'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiOpen(false)}
                    disabled={isBusy}
                    className="h-7 w-7 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-100 transition-colors disabled:opacity-40"
                  >
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.5" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                  </button>
                </div>

                {/* Body */}
                <div className="px-5 py-4 space-y-3">
                  {value.trim() && (
                    <div className="rounded-xl border border-blue-100/70 bg-blue-50/40 p-3 max-h-36 overflow-y-auto">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block mb-1">Current Post Context</span>
                      <p className="text-xs text-gray-700 whitespace-pre-wrap line-clamp-4">{value}</p>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                      {value.trim() ? 'What would you like the AI to change or do?' : 'What do you want to write about?'}
                    </label>
                    <textarea
                      value={aiDraft}
                      onChange={(e) => onAiDraft(e.target.value)}
                      placeholder={
                        value.trim()
                          ? "e.g., 'Make it punchier and fix typos', 'Rewrite paragraph 2 to sound friendlier', 'Add a hook at the start'..."
                          : "e.g., 'Announcing our new feature launch next week', 'A quick thought about remote work and productivity'..."
                      }
                      rows={3}
                      className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50/50 p-3 text-sm text-gray-800 placeholder:text-gray-400 outline-none focus:border-sky-500 focus:bg-white transition-colors"
                      autoFocus
                    />
                  </div>

                  {/* Quick Prompt Suggestions */}
                  {value.trim() && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {[
                        'Make it punchier',
                        'Fix grammar & typos',
                        'Make it friendlier',
                        'Shorten & summarize',
                        'Add a call to action',
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onAiDraft(preset)}
                          className="rounded-lg border border-sky-200/70 bg-sky-50/60 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-100 hover:border-sky-300 transition-colors"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 bg-gray-50/40">
                  <button
                    type="button"
                    onClick={() => setAiOpen(false)}
                    disabled={isBusy}
                    className="h-9 rounded-xl border border-gray-200 px-4 text-xs font-semibold text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await onGenerate(aiDraft);
                        setAiOpen(false);
                      } catch (_) {
                        // Keep modal open so user sees error or can retry
                      }
                    }}
                    disabled={isBusy || (!aiDraft.trim() && !value.trim())}
                    className="h-9 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 px-5 text-xs font-semibold text-white shadow-sm hover:shadow-md disabled:opacity-40 transition-all flex items-center gap-2"
                  >
                    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2l2.2 6.3L20.5 10l-6.3 1.7L12 18l-2.2-6.3L3.5 10l6.3-1.7L12 2z" />
                    </svg>
                    {value.trim() ? 'Apply AI Changes' : 'Generate Post'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-gray-100 pt-2">
        <div className="flex items-center gap-1.5 text-xs text-gray-400">
          <span>{value.length}/{maxLength}</span>
          {!isVerified && value.length >= 800 && (
            <span className="text-[11px] text-amber-500 font-medium">
              (Get verified for 10k)
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onRequestNext && onRequestNext('media')}
          disabled={!canNext}
          className="rounded-full bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}
