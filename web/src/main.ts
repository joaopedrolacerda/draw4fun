import { mount } from 'svelte';
import '@fontsource/kalam/400.css';
import App from './App.svelte';
import Viewer from './Viewer.svelte';
import { sharedLink } from './lib/drive/share';
import { migrateLegacyStorage } from './lib/storage';
import './app.css';

const target = document.getElementById('app');
if (!target) throw new Error('elemento #app não encontrado');

const link = sharedLink(location.hash);
// Colar um link numa aba já aberta no site só troca o que vem depois do `#`: recarrega para valer.
window.addEventListener('hashchange', () => {
  if (sharedLink(location.hash) !== link) location.reload();
});

// O app se chamava Rabisco: traz o que ficou salvo com os nomes antigos antes de ler qualquer coisa.
if (!link) migrateLegacyStorage();

export default link ? mount(Viewer, { target, props: { link } }) : mount(App, { target });
