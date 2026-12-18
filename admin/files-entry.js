import {startFilesApp} from './files-app.js';

if (typeof window !== 'undefined' && !globalThis.__QINGHE_FILES_TEST__) startFilesApp();
