// Shows a banner to admins when the paid plan has ended or ends within 7 days.
// Its button opens the plan window in the dashboard (see @open-plans on <body>).
async function showSubscriptionBanner() {
  const user = JSON.parse(localStorage.getItem('user') || '{}');
  const banner = document.getElementById('sub-banner');
  if (user.role !== 'admin' || !banner) return;

  try {
    const res = await fetch('http://localhost:3000/api/subscription/status', {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });
    const { data } = await res.json();
    if (!data) return;

    const endsSoon = data.daysLeft !== null && data.daysLeft <= 7;
    if (!data.expired && !endsSoon) return;

    const days = data.daysLeft === 0 ? 'today' : `in ${data.daysLeft} day${data.daysLeft === 1 ? '' : 's'}`;
    const text = document.createElement('span');
    text.textContent = data.expired
      ? 'Your plan has expired. Your data is safe, but the Free limits apply until you renew.'
      : `Your ${data.plan} plan ends ${days}.`;

    const button = document.createElement('button');
    button.className = 'btn-sm';
    button.textContent = 'Renew';
    button.addEventListener('click', () => window.dispatchEvent(new CustomEvent('open-plans')));

    banner.setAttribute('role', 'status');
    banner.style.cssText = `display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;
      padding:12px 24px; font-size:14px; color:var(--txt); background:var(--surf);
      border-bottom:2px solid var(${data.expired ? '--err' : '--warn'})`;
    banner.replaceChildren(text, button);
  } catch (err) {
    console.warn('Subscription check failed:', err);
  }
}

showSubscriptionBanner();
