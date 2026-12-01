import './style.css';
import { isConfigured } from './firebase';
import { watchAuth, me } from './core/auth';
import { authScreen, menuScreen, gameScreen, soloScreen, roomScreen, leaderboardScreen, setupNeeded, go, type Cleanup } from './ui/screens';

const root = document.getElementById('app')!;
let cleanup: Cleanup;
let authReady = false;

// Routing con l'hash (#/...) così funziona su GitHub Pages senza configurare nulla.
function route() {
  if (typeof cleanup === 'function') cleanup();
  cleanup = undefined;
  if (!authReady) return;

  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);

  if (!me()) {
    // dopo il login torno dove stavo (es. link d'invito a una stanza)
    if (parts[0] !== 'login') sessionStorage.setItem('afterLogin', location.hash);
    if (parts[0] !== 'login') { go('/login'); return; }
    authScreen(root);
    return;
  }

  if (parts[0] === 'login') {
    const next = sessionStorage.getItem('afterLogin');
    sessionStorage.removeItem('afterLogin');
    go(next && !next.includes('login') ? next.slice(1) : '/');
    return;
  }
  if (parts[0] === 'g' && parts[1] && parts[2] === 'solo') cleanup = soloScreen(root, parts[1], query);
  else if (parts[0] === 'g' && parts[1]) gameScreen(root, parts[1]);
  else if (parts[0] === 'r' && parts[1]) cleanup = roomScreen(root, parts[1]);
  else if (parts[0] === 'classifiche') cleanup = leaderboardScreen(root, query);
  else menuScreen(root);
  window.scrollTo(0, 0);
}

if (!isConfigured) {
  setupNeeded(root);
} else {
  window.addEventListener('hashchange', route);
  watchAuth(() => {
    authReady = true;
    route();
  });
}
