import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Render raw markdown to sanitized HTML.
 * Legacy HTML tags embedded in posts are preserved (DOMPurify sanitises them)
 * so that old HTML-format posts render correctly alongside markdown.
 */
export function renderMarkdown(source) {
  const text = String(source || '');
  if (!text) return '';

  const html = marked.parse(text, {
    async: false,
    gfm: true,
    breaks: true,
    pedantic: false,
    headerIds: false,
    mangle: false,
  });

  return sanitizeMbSafe(html);
}

function sanitizeMbSafe(html) {
  return DOMPurify.sanitize(String(html || ''), {
    ALLOWED_TAGS: [
      'p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
      'code', 'pre', 'blockquote', 'strong', 'b', 'em', 'i', 'a', 'img',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'del', 'hr', 'small',
    ],
    ALLOWED_ATTR: ['href', 'target', 'rel', 'alt', 'src', 'class'],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select'],
    FORBID_ATTR: ['style', 'onerror', 'onclick', 'onload', 'onmouseover', 'onfocus', 'oninput'],
  });
}

/**
 * Sanitize arbitrary HTML to a safe, plain subset (no MobUI blocks).
 * Used by RichText as the final cleanup pass before rendering.
 */
export function sanitizeHTML(html) {
  return sanitizeMbSafe(String(html || ''));
}

export function isLegacyHtmlContent(text) {
  // Detect legacy HTML posts: contains block-level or rich formatting HTML tags
  // anywhere in the text (not just at the start).
  return /<(?:p|div|br|span|strong|b|em|i|u|ul|ol|li|blockquote|h[1-6]|img|a|video)[\s/>]/i.test(String(text || ''));
}
