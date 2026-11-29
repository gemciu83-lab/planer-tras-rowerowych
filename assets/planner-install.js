'use strict';
function initAppInstallation() {
  const button = $('installApp'), dialog = $('installDialog'), status = $('installStatus');
  const mode = window.matchMedia('(display-mode: standalone)');
  let prompt = null, installedHere = false, prompting = false;
  function update() {
    button.hidden = mode.matches || navigator.standalone === true || installedHere;
    button.disabled = prompting;
  }
  function explain() {
    status.textContent = location.protocol === 'file:' ?
      'Otwórz opublikowaną stronę planera przez HTTPS, aby zainstalować ją na telefonie.' :
      'Jeśli przeglądarka nie otworzyła okna instalacji, użyj jej menu.';
    if (!dialog.open) dialog.showModal();
  }
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); prompt = event; update(); });
  window.addEventListener('appinstalled', () => { installedHere = true; prompt = null; if (dialog.open) dialog.close(); update(); });
  mode.addEventListener('change', update);
  $('installClose').onclick = () => dialog.close();
  button.onclick = async () => {
    if (prompting) return;
    if (!prompt) { explain(); return; }
    const event = prompt; prompt = null; prompting = true; update();
    try {
      await event.prompt();
      await event.userChoice;
    } catch { explain(); }
    finally { prompting = false; update(); }
  };
  update();
}
