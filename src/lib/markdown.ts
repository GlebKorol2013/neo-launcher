import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown/HTML → безопасный HTML (без скриптов, iframe, форм и inline-стилей).
 * breaks: перенос строки = новая строка (так пишут описания релизов на GitHub).
 */
/** Готовый HTML (описания CurseForge) → безопасный HTML */
export function renderHtml(html: string): string {
  return DOMPurify.sanitize(html || '', {
    FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'button', 'textarea', 'select', 'object', 'embed', 'video', 'audio', 'script'],
    FORBID_ATTR: ['style', 'class', 'id', 'width', 'height'],
  });
}

export function renderMd(md: string, breaks = false): string {
  const html = marked.parse(md || '', { async: false, gfm: true, breaks }) as string;
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'button', 'textarea', 'select', 'object', 'embed', 'video', 'audio', 'script'],
    FORBID_ATTR: ['style', 'class', 'id', 'width', 'height'],
  });
}
