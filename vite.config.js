import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const page = p => resolve(import.meta.dirname, p);

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: page('index.html'),
        kirish: page('kirish/index.html'),
        kabinet: page('kabinet/index.html'),
        jamoalar: page('jamoalar/index.html'),
        taklif: page('taklif/index.html'),
        admin: page('admin/index.html'),
        maxfiylik: page('maxfiylik/index.html'),
      },
    },
  },
});
