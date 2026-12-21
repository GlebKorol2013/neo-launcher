'use strict';
/*
 * Переводы строк главного процесса Electron (трей, системные диалоги, окно входа Microsoft).
 * Интерфейс переводится в src/lib/i18n.ts; здесь — только то, что рисует сам Electron.
 */

const SUPPORTED = ['ru', 'en', 'fr', 'de', 'es', 'pt-BR', 'pt-PT', 'it', 'pl', 'uk', 'zh-CN', 'zh-TW', 'ja', 'ko', 'tr', 'ar', 'hi', 'nl'];

const S = {
  ru: { pickIcon: 'Своя иконка установки', pickGameDir: 'Папка игры для установки', pickBanner: 'Свой баннер: картинка или видео', bannerFiles: 'Картинки и видео', bannerImages: 'Картинки', bannerVideos: 'Видео', trayShow: 'Показать Neo Launcher', trayKill: 'Закрыть игру', trayQuit: 'Выход', pickJava: 'Выберите java / javaw', msTitle: 'Вход в аккаунт Microsoft', notBuiltTitle: 'Интерфейс не собран', notBuiltText: 'Выполните <code>npm run build</code> и запустите лаунчер снова (или используйте <code>npm run app</code>).' },
  en: { pickIcon: 'Custom installation icon', pickGameDir: 'Game folder for this installation', pickBanner: 'Custom banner: image or video', bannerFiles: 'Images and videos', bannerImages: 'Images', bannerVideos: 'Videos', trayShow: 'Show Neo Launcher', trayKill: 'Close game', trayQuit: 'Quit', pickJava: 'Select java / javaw', msTitle: 'Sign in with Microsoft', notBuiltTitle: 'Interface is not built', notBuiltText: 'Run <code>npm run build</code> and start the launcher again (or use <code>npm run app</code>).' },
  fr: { pickGameDir: 'Dossier de jeu de cette installation', pickBanner: 'Bannière : image ou vidéo', bannerFiles: 'Images et vidéos', bannerImages: 'Images', bannerVideos: 'Vidéos', trayShow: 'Afficher Neo Launcher', trayKill: 'Fermer le jeu', trayQuit: 'Quitter', pickJava: 'Sélectionnez java / javaw', msTitle: 'Connexion avec Microsoft', notBuiltTitle: "L'interface n'est pas compilée", notBuiltText: 'Exécutez <code>npm run build</code> puis relancez le lanceur (ou utilisez <code>npm run app</code>).' },
  de: { pickGameDir: 'Spielordner dieser Installation', pickBanner: 'Eigenes Banner: Bild oder Video', bannerFiles: 'Bilder und Videos', bannerImages: 'Bilder', bannerVideos: 'Videos', trayShow: 'Neo Launcher anzeigen', trayKill: 'Spiel schließen', trayQuit: 'Beenden', pickJava: 'java / javaw auswählen', msTitle: 'Mit Microsoft anmelden', notBuiltTitle: 'Oberfläche ist nicht gebaut', notBuiltText: 'Führe <code>npm run build</code> aus und starte den Launcher erneut (oder nutze <code>npm run app</code>).' },
  es: { pickGameDir: 'Carpeta de juego de esta instalación', pickBanner: 'Banner propio: imagen o vídeo', bannerFiles: 'Imágenes y vídeos', bannerImages: 'Imágenes', bannerVideos: 'Vídeos', trayShow: 'Mostrar Neo Launcher', trayKill: 'Cerrar el juego', trayQuit: 'Salir', pickJava: 'Selecciona java / javaw', msTitle: 'Iniciar sesión con Microsoft', notBuiltTitle: 'La interfaz no está compilada', notBuiltText: 'Ejecuta <code>npm run build</code> y vuelve a iniciar el launcher (o usa <code>npm run app</code>).' },
  'pt-BR': { pickGameDir: 'Pasta do jogo desta instalação', pickBanner: 'Banner próprio: imagem ou vídeo', bannerFiles: 'Imagens e vídeos', bannerImages: 'Imagens', bannerVideos: 'Vídeos', trayShow: 'Mostrar Neo Launcher', trayKill: 'Fechar o jogo', trayQuit: 'Sair', pickJava: 'Selecione java / javaw', msTitle: 'Entrar com a Microsoft', notBuiltTitle: 'A interface não foi compilada', notBuiltText: 'Execute <code>npm run build</code> e abra o launcher novamente (ou use <code>npm run app</code>).' },
  'pt-PT': { pickGameDir: 'Pasta do jogo desta instalação', pickBanner: 'Banner próprio: imagem ou vídeo', bannerFiles: 'Imagens e vídeos', bannerImages: 'Imagens', bannerVideos: 'Vídeos', trayShow: 'Mostrar Neo Launcher', trayKill: 'Fechar o jogo', trayQuit: 'Sair', pickJava: 'Selecione java / javaw', msTitle: 'Iniciar sessão com a Microsoft', notBuiltTitle: 'A interface não está compilada', notBuiltText: 'Execute <code>npm run build</code> e volte a abrir o launcher (ou utilize <code>npm run app</code>).' },
  it: { pickGameDir: 'Cartella di gioco di questa installazione', pickBanner: 'Banner personalizzato: immagine o video', bannerFiles: 'Immagini e video', bannerImages: 'Immagini', bannerVideos: 'Video', trayShow: 'Mostra Neo Launcher', trayKill: 'Chiudi il gioco', trayQuit: 'Esci', pickJava: 'Seleziona java / javaw', msTitle: 'Accedi con Microsoft', notBuiltTitle: "L'interfaccia non è compilata", notBuiltText: 'Esegui <code>npm run build</code> e riavvia il launcher (oppure usa <code>npm run app</code>).' },
  pl: { pickGameDir: 'Folder gry tej instalacji', pickBanner: 'Własny baner: obraz lub wideo', bannerFiles: 'Obrazy i wideo', bannerImages: 'Obrazy', bannerVideos: 'Wideo', trayShow: 'Pokaż Neo Launcher', trayKill: 'Zamknij grę', trayQuit: 'Zakończ', pickJava: 'Wybierz java / javaw', msTitle: 'Logowanie przez Microsoft', notBuiltTitle: 'Interfejs nie jest zbudowany', notBuiltText: 'Uruchom <code>npm run build</code> i włącz launcher ponownie (lub użyj <code>npm run app</code>).' },
  uk: { pickGameDir: 'Тека гри для встановлення', pickBanner: 'Свій банер: зображення або відео', bannerFiles: 'Зображення та відео', bannerImages: 'Зображення', bannerVideos: 'Відео', trayShow: 'Показати Neo Launcher', trayKill: 'Закрити гру', trayQuit: 'Вихід', pickJava: 'Виберіть java / javaw', msTitle: 'Вхід в обліковий запис Microsoft', notBuiltTitle: 'Інтерфейс не зібрано', notBuiltText: 'Виконайте <code>npm run build</code> і запустіть лаунчер знову (або скористайтеся <code>npm run app</code>).' },
  'zh-CN': { pickGameDir: '此安装的游戏文件夹', pickBanner: '自定义横幅：图片或视频', bannerFiles: '图片和视频', bannerImages: '图片', bannerVideos: '视频', trayShow: '显示 Neo Launcher', trayKill: '关闭游戏', trayQuit: '退出', pickJava: '选择 java / javaw', msTitle: '使用 Microsoft 登录', notBuiltTitle: '界面尚未构建', notBuiltText: '请运行 <code>npm run build</code> 后重新启动启动器（或使用 <code>npm run app</code>）。' },
  'zh-TW': { pickGameDir: '此安裝的遊戲資料夾', pickBanner: '自訂橫幅：圖片或影片', bannerFiles: '圖片和影片', bannerImages: '圖片', bannerVideos: '影片', trayShow: '顯示 Neo Launcher', trayKill: '關閉遊戲', trayQuit: '結束', pickJava: '選擇 java / javaw', msTitle: '使用 Microsoft 登入', notBuiltTitle: '介面尚未建置', notBuiltText: '請執行 <code>npm run build</code> 後重新啟動啟動器（或使用 <code>npm run app</code>）。' },
  ja: { pickGameDir: 'このインストールのゲームフォルダー', pickBanner: 'カスタムバナー：画像または動画', bannerFiles: '画像と動画', bannerImages: '画像', bannerVideos: '動画', trayShow: 'Neo Launcher を表示', trayKill: 'ゲームを終了', trayQuit: '終了', pickJava: 'java / javaw を選択', msTitle: 'Microsoft でサインイン', notBuiltTitle: 'インターフェースがビルドされていません', notBuiltText: '<code>npm run build</code> を実行してからランチャーを再起動してください（または <code>npm run app</code> を使用）。' },
  ko: { pickGameDir: '이 설치의 게임 폴더', pickBanner: '사용자 배너: 이미지 또는 동영상', bannerFiles: '이미지 및 동영상', bannerImages: '이미지', bannerVideos: '동영상', trayShow: 'Neo Launcher 표시', trayKill: '게임 종료', trayQuit: '끝내기', pickJava: 'java / javaw 선택', msTitle: 'Microsoft로 로그인', notBuiltTitle: '인터페이스가 빌드되지 않았습니다', notBuiltText: '<code>npm run build</code>를 실행한 뒤 런처를 다시 시작하세요(또는 <code>npm run app</code> 사용).' },
  tr: { pickGameDir: 'Bu kurulumun oyun klasörü', pickBanner: 'Özel afiş: resim veya video', bannerFiles: 'Resimler ve videolar', bannerImages: 'Resimler', bannerVideos: 'Videolar', trayShow: "Neo Launcher'ı göster", trayKill: 'Oyunu kapat', trayQuit: 'Çıkış', pickJava: 'java / javaw seçin', msTitle: 'Microsoft ile oturum aç', notBuiltTitle: 'Arayüz derlenmemiş', notBuiltText: '<code>npm run build</code> komutunu çalıştırıp başlatıcıyı yeniden açın (veya <code>npm run app</code> kullanın).' },
  ar: { pickGameDir: 'مجلد اللعبة لهذا التثبيت', pickBanner: 'لافتة مخصصة: صورة أو فيديو', bannerFiles: 'الصور ومقاطع الفيديو', bannerImages: 'الصور', bannerVideos: 'الفيديو', trayShow: 'إظهار Neo Launcher', trayKill: 'إغلاق اللعبة', trayQuit: 'خروج', pickJava: 'اختر java / javaw', msTitle: 'تسجيل الدخول باستخدام Microsoft', notBuiltTitle: 'لم يتم بناء الواجهة', notBuiltText: 'نفّذ <code>npm run build</code> ثم شغّل المشغّل مرة أخرى (أو استخدم <code>npm run app</code>).' },
  hi: { pickGameDir: 'इस इंस्टॉलेशन का गेम फ़ोल्डर', pickBanner: 'अपना बैनर: चित्र या वीडियो', bannerFiles: 'चित्र और वीडियो', bannerImages: 'चित्र', bannerVideos: 'वीडियो', trayShow: 'Neo Launcher दिखाएँ', trayKill: 'गेम बंद करें', trayQuit: 'बाहर निकलें', pickJava: 'java / javaw चुनें', msTitle: 'Microsoft से साइन इन करें', notBuiltTitle: 'इंटरफ़ेस बिल्ड नहीं हुआ है', notBuiltText: '<code>npm run build</code> चलाएँ और लॉन्चर फिर से शुरू करें (या <code>npm run app</code> का उपयोग करें)।' },
  nl: { pickGameDir: 'Spelmap van deze installatie', pickBanner: 'Eigen banner: afbeelding of video', bannerFiles: 'Afbeeldingen en video\'s', bannerImages: 'Afbeeldingen', bannerVideos: 'Video\'s', trayShow: 'Neo Launcher tonen', trayKill: 'Spel sluiten', trayQuit: 'Afsluiten', pickJava: 'Selecteer java / javaw', msTitle: 'Aanmelden met Microsoft', notBuiltTitle: 'Interface is niet gebouwd', notBuiltText: 'Voer <code>npm run build</code> uit en start de launcher opnieuw (of gebruik <code>npm run app</code>).' },
};

/** Подбор одного из 18 поддерживаемых языков по системной локали */
function fromSystem(tag) {
  const t = String(tag || '').replace('_', '-').toLowerCase();
  if (!t) return null;
  if (t.startsWith('zh')) return /hant|tw|hk|mo/.test(t) ? 'zh-TW' : 'zh-CN';
  if (t.startsWith('pt')) return /-br/.test(t) ? 'pt-BR' : 'pt-PT';
  const base = t.split('-')[0];
  if (base === 'be') return 'ru';
  return SUPPORTED.find((x) => x.toLowerCase() === base) || null;
}

function resolve(setting, systemLocale) {
  if (setting && setting !== 'auto' && S[setting]) return setting;
  return fromSystem(systemLocale) || 'en';
}

function t(lang, key) {
  return (S[lang] && S[lang][key]) || S.en[key] || key;
}

const isRtl = (lang) => lang === 'ar';

module.exports = { t, resolve, fromSystem, isRtl, SUPPORTED };
