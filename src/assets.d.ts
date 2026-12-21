declare module '*.jpg' {
  const src: string;
  export default src;
}
declare module '*.woff2' {
  const src: string;
  export default src;
}

/* import.meta.glob (своя иконка помощника) — без подключения всех типов vite/client */
interface ImportMeta {
  glob(pattern: string, options: { eager: true; query: '?url'; import: 'default' }): Record<string, unknown>;
}
declare module '*.png' {
  const src: string;
  export default src;
}
