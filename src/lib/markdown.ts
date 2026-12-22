import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown/HTML → безопасный HTML (без скриптов, iframe, форм и inline-стилей).
 *
 * Картинки грузятся только с доверенных сайтов (images). Иначе картинку из чужого текста
 * можно было бы использовать как «маячок»: сайт узнаёт IP читателя, а в адрес картинки
 * подсунутый помощнику текст мог бы зашить данные из разговора (пути, ник, логи).
 * Картинка с другого сайта превращается в ссылку «🖼 сайт» — открыть её можно в браузере.
 */
export type ImagePolicy = 'none' | readonly string[];

/** описания модов, сборок и шейдеров (Modrinth, CurseForge) и их обычные хостинги картинок */
export const MOD_IMAGE_HOSTS = [
  'cdn.modrinth.com', 'modrinth.com', 'media.forgecdn.net', 'forgecdn.net', 'curseforge.com',
  'github.com', 'raw.githubusercontent.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com', 'githubusercontent.com',
  'i.imgur.com', 'imgur.com', 'cdn.discordapp.com', 'media.discordapp.net', 'img.shields.io', 'shields.io', 'i.postimg.cc', 'gitlab.com',
] as const;
/** новости Minecraft */
export const NEWS_IMAGE_HOSTS = ['minecraft.net', 'launchercontent.mojang.com', 'mojang.com'] as const;
/** описания релизов Neo Launcher на GitHub */
export const GITHUB_IMAGE_HOSTS = ['github.com', 'raw.githubusercontent.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com', 'githubusercontent.com'] as const;

const FORBID_TAGS = ['style', 'iframe', 'form', 'input', 'button', 'textarea', 'select', 'object', 'embed', 'video', 'audio', 'script', 'picture', 'source', 'svg', 'math', 'link', 'meta', 'base', 'track'];
// srcset/background/poster — другие способы подгрузить картинку; ping — запрос при клике по ссылке
const FORBID_ATTR = ['style', 'class', 'id', 'width', 'height', 'srcset', 'background', 'poster', 'ping', 'action', 'formaction', 'xlink:href', 'lowsrc', 'dynsrc'];

function hostOk(src: string, hosts: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(src);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname.toLowerCase();
  return hosts.some((x) => h === x || h.endsWith('.' + x));
}

function hostOf(src: string): string {
  try {
    return new URL(src).hostname;
  } catch {
    return '';
  }
}

/** все картинки (кроме data: — они уже внутри текста) проверяем по списку сайтов */
function filterImages(html: string, images: ImagePolicy): string {
  if (!html.includes('<img')) return html;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  for (const img of Array.from(tpl.content.querySelectorAll('img'))) {
    const src = img.getAttribute('src') || '';
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) continue;
    if (images !== 'none' && hostOk(src, images)) {
      img.setAttribute('loading', 'lazy');
      img.setAttribute('referrerpolicy', 'no-referrer');
      continue;
    }
    const host = hostOf(src);
    const alt = (img.getAttribute('alt') || '').trim().slice(0, 80);
    const label = `🖼 ${alt || host || 'image'}${alt && host ? ` (${host})` : ''}`;
    // картинка внутри ссылки: оставляем текст, ссылка останется у родителя
    if (/^https:\/\//i.test(src) && !img.closest('a')) {
      const a = document.createElement('a');
      a.setAttribute('href', src);
      a.setAttribute('rel', 'noreferrer');
      a.textContent = label;
      img.replaceWith(a);
    } else img.replaceWith(document.createTextNode(label));
  }
  return tpl.innerHTML;
}

function clean(html: string, images: ImagePolicy): string {
  const safe = DOMPurify.sanitize(html || '', { FORBID_TAGS, FORBID_ATTR });
  return filterImages(safe, images);
}

/** Готовый HTML (описания CurseForge, новости) → безопасный HTML */
export function renderHtml(html: string, images: ImagePolicy = 'none'): string {
  return clean(html, images);
}

/** breaks: перенос строки = новая строка (так пишут описания релизов на GitHub) */
export function renderMd(md: string, breaks = false, images: ImagePolicy = 'none'): string {
  const html = marked.parse(md || '', { async: false, gfm: true, breaks }) as string;
  return clean(html, images);
}
