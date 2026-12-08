/**
 * Punto de entrada de la aplicación.
 *
 * El HTML usa <script type="module">, por lo que la app debe servirse por HTTP
 * (localhost o HTTPS); abrir index.html con file:// bloquearía los módulos.
 */

import { startApp } from './js/app.js';

try {
  startApp();
} catch (error) {
  console.error('[AFV] No se pudo iniciar la aplicación:', error);

  const alert = document.getElementById('app-alert');
  const title = document.getElementById('app-alert-title');
  const message = document.getElementById('app-alert-message');
  if (alert && title && message) {
    title.textContent = 'No se pudo iniciar la aplicación';
    message.textContent = 'Recarga la página. Si el problema continúa, abre la app desde HTTPS o desde un servidor local como http://localhost:8000.';
    alert.hidden = false;
    alert.dataset.tone = 'error';
    title.focus({ preventScroll: true });
  }
}
