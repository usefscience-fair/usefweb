import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const page = p => resolve(import.meta.dirname, p);

// FAQPage data for search engines and AI, taken from the questions on the page so the two never differ.
const faqData = {
  name: 'faq-data',
  transformIndexHtml(html, { path }) {
    if (path !== '/index.html') return;
    const text = s => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
    const mainEntity = [...html.matchAll(/<details><summary>(.*?)<b>\+<\/b><\/summary><p>(.*?)<\/p><\/details>/g)]
      .map(([, q, a]) => ({ '@type': 'Question', name: text(q), acceptedAnswer: { '@type': 'Answer', text: text(a) } }));
    if (!mainEntity.length) throw new Error('faq-data: no questions found in index.html');
    return [{ tag: 'script', attrs: { type: 'application/ld+json' }, injectTo: 'head',
      children: JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity }).replace(/</g, '\\u003c') }];
  },
};

export default defineConfig({
  plugins: [faqData],
  build: {
    rollupOptions: {
      input: {
        main: page('index.html'),
        kirish: page('kirish/index.html'),
        kabinet: page('kabinet/index.html'),
        jamoalar: page('jamoalar/index.html'),
        taklif: page('taklif/index.html'),
        admin: page('admin/index.html'),
        marafon: page('marafon/index.html'),
        maxfiylik: page('maxfiylik/index.html'),
      },
    },
  },
});
