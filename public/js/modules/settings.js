(() => {
  const byId = (id) => document.getElementById(id);
  let initialized = false;

  function initialize() {
    if (initialized) return;
    initialized = true;
    byId('settingsDeleteWellness').addEventListener('click', deleteWellnessData);
  }

  async function start() {
    initialize();
    try {
      const response = await window.apiFetch('/api/auth/me');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load account details.');
      const root = byId('settingsAccount');
      root.replaceChildren();
      const name = document.createElement('p');
      name.textContent = `Name: ${data.user.name}`;
      const email = document.createElement('p');
      email.textContent = `Email: ${data.user.email}`;
      root.append(name, email);
    } catch (error) {
      showFeedback(error.message || 'Could not load account details.');
    }
  }

  async function deleteWellnessData() {
    if (!window.confirm('Delete only your wellness profile, reminders, and check-ins? This cannot be undone.')) return;
    try {
      const response = await window.apiFetch('/api/wellness/data', { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not delete wellness data.');
      showFeedback('Your wellness profile, reminders, and check-ins were deleted. Other module data was not changed.');
      await Promise.all([
        window.WellnessModule?.start(),
        window.DashboardModule?.start(),
      ]);
    } catch (error) {
      showFeedback(error.message || 'Could not delete wellness data.');
    }
  }

  function showFeedback(message) {
    const feedback = byId('settingsFeedback');
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${message ? ' is-success' : ''}`;
  }

  function reset() {
    byId('settingsAccount').textContent = 'Sign in to view account details.';
    showFeedback('');
  }

  window.SettingsModule = { initialize, reset, start };
})();
