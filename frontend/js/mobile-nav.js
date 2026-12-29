// On small screens the sidebar slides in from the left (see css/mobile-nav.css).
// This file adds the menu button that opens it, so the pages need no extra markup.
(() => {
  const sidebar = document.querySelector('.sidebar');
  const topbar = document.querySelector('.topbar');
  if (!sidebar || !topbar) return;

  sidebar.id = 'sidebar';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn nav-toggle';
  button.setAttribute('aria-controls', 'sidebar');
  button.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`;
  topbar.prepend(button);

  const backdrop = document.createElement('div');
  backdrop.className = 'nav-backdrop';
  document.body.append(backdrop);

  function setOpen(open) {
    document.body.classList.toggle('nav-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }
  const isOpen = () => document.body.classList.contains('nav-open');
  setOpen(false);

  button.addEventListener('click', () => {
    setOpen(!isOpen());
    if (isOpen()) sidebar.querySelector('.sb-item')?.focus();
  });
  backdrop.addEventListener('click', () => setOpen(false));
  sidebar.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false); // a section was chosen
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });
})();
