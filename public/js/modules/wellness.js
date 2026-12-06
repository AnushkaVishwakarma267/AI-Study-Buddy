(() => {
  const byId = (id) => document.getElementById(id);
  const state = { initialized: false, heartbeat: null, reminder: null, reminderStartedAt: 0 };

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    byId('wellnessProfileForm').addEventListener('submit', saveProfile);
    byId('wellnessReminderForm').addEventListener('submit', saveReminders);
    byId('wellnessLogForm').addEventListener('submit', saveLog);
    byId('wellnessCompanionForm').addEventListener('submit', sendCompanion);
    byId('wellnessNotificationPermission').addEventListener('click', requestPermission);
    renderActivities([]);
  }

  async function start() {
    initialize();
    try {
      const [profileResponse, remindersResponse, moodResponse, activityResponse] = await Promise.all([
        window.apiFetch('/api/wellness/profile'),
        window.apiFetch('/api/wellness/reminders'),
        window.apiFetch('/api/wellness/weekly-mood'),
        window.apiFetch('/api/wellness/activities'),
      ]);
      const [profileData, remindersData, moodData, activityData] = await Promise.all([
        profileResponse.json(), remindersResponse.json(), moodResponse.json(), activityResponse.json(),
      ]);
      for (const response of [profileResponse, remindersResponse, moodResponse, activityResponse]) {
        if (!response.ok) throw new Error('Could not load wellbeing preferences.');
      }
      if (profileData.profile) {
        byId('wellnessGoal').value = profileData.profile.wellness_goal;
        byId('wellnessCategory').value = profileData.profile.preferred_category;
      } else {
        byId('wellnessGoal').value = '';
        byId('wellnessCategory').value = 'both';
      }
      renderReminders(remindersData.reminders);
      renderWeeklyMood(moodData.days);
      renderActivities(activityData.activities);
      startReminderHeartbeat();
      showFeedback('', 'status');
    } catch (error) {
      showFeedback(error.message || 'Could not load wellbeing tools.', 'error');
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    await postJson('/api/wellness/profile', {
      wellnessGoal: byId('wellnessGoal').value,
      preferredCategory: byId('wellnessCategory').value,
    }, 'Preferences saved.');
  }

  async function saveReminders(event) {
    event.preventDefault();
    const body = {
      enabled: byId('wellnessReminderEnabled').checked,
      category: byId('wellnessReminderCategory').value,
      intervalMinutes: Number(byId('wellnessReminderInterval').value),
      quietStart: byId('wellnessQuietStart').value,
      quietEnd: byId('wellnessQuietEnd').value,
    };
    const saved = await postJson('/api/wellness/reminders', body, 'Reminder preferences saved.');
    if (saved) {
      state.reminder = saved;
      state.reminderStartedAt = Date.now();
      updateReminderStatus();
    }
  }

  async function saveLog(event) {
    event.preventDefault();
    const result = await postJson('/api/wellness/logs', {
      mood: byId('wellnessMood').value,
      journalText: byId('wellnessJournal').value,
    }, 'Check-in saved privately.', 'POST');
    if (result) {
      byId('wellnessLogForm').reset();
      await refreshWeeklyMood();
      window.DashboardModule?.start();
    }
  }

  async function sendCompanion(event) {
    event.preventDefault();
    const result = byId('wellnessCompanionResult');
    result.textContent = 'Preparing a supportive response...';
    try {
      const response = await window.apiFetch('/api/wellness/companion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: byId('wellnessCompanionMessage').value }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The companion is temporarily unavailable.');
      result.replaceChildren();
      const responseText = document.createElement('p');
      responseText.textContent = data.response.supportive_response;
      const next = document.createElement('p');
      next.textContent = data.response.suggested_next_step;
      result.append(responseText, next);
    } catch (error) {
      result.textContent = error.message || 'The companion is temporarily unavailable.';
    }
  }

  async function postJson(url, body, successMessage, method = 'PUT') {
    try {
      const response = await window.apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
      showFeedback(successMessage, 'success');
      return data.profile || data.reminders || data.log || data;
    } catch (error) {
      showFeedback(error.message || 'The request could not be completed.', 'error');
      return null;
    }
  }

  async function refreshWeeklyMood() {
    const response = await window.apiFetch('/api/wellness/weekly-mood');
    const data = await response.json();
    if (response.ok) renderWeeklyMood(data.days);
  }

  function renderReminders(reminders) {
    byId('wellnessReminderEnabled').checked = Boolean(reminders.enabled);
    byId('wellnessReminderCategory').value = reminders.category;
    byId('wellnessReminderInterval').value = String(reminders.interval_minutes);
    byId('wellnessQuietStart').value = reminders.quiet_start;
    byId('wellnessQuietEnd').value = reminders.quiet_end;
    state.reminder = reminders;
    state.reminderStartedAt = Date.now();
    updateReminderStatus();
  }

  function renderWeeklyMood(entries) {
    const root = byId('wellnessWeeklyMood');
    root.replaceChildren();
    if (!entries.length) {
      root.textContent = 'No mood check-ins in the past seven days.';
      return;
    }
    const grouped = new Map();
    entries.forEach((entry) => {
      if (!grouped.has(entry.date)) grouped.set(entry.date, []);
      grouped.get(entry.date).push(`${entry.mood}: ${entry.count}`);
    });
    grouped.forEach((moods, date) => {
      const row = document.createElement('p');
      row.className = 'phaseb-list-item';
      const day = document.createElement('strong');
      day.textContent = formatDate(date);
      const values = document.createElement('span');
      values.textContent = moods.join(' · ');
      row.append(day, values);
      root.appendChild(row);
    });
  }

  function renderActivities(activities) {
    const root = byId('wellnessActivities');
    root.replaceChildren();
    if (!activities.length) return;
    activities.forEach((activity) => {
      const card = document.createElement('article');
      card.className = 'phaseb-activity-card';
      const heading = document.createElement('h3');
      heading.textContent = activity.title;
      const meta = document.createElement('small');
      const durationUnit = activity.durationMinutes === 1 ? 'minute' : 'minutes';
      meta.textContent = `${capitalize(activity.category)} · ${activity.durationMinutes} ${durationUnit}`;
      const instructions = document.createElement('ol');
      activity.instructions.forEach((instruction) => {
        const item = document.createElement('li');
        item.textContent = instruction;
        instructions.appendChild(item);
      });
      const safety = document.createElement('p');
      safety.textContent = `Safety: ${activity.safety}`;
      const accessibility = document.createElement('p');
      accessibility.textContent = `Accessibility: ${activity.accessibility}`;
      const timer = document.createElement('p');
      timer.className = 'phaseb-timer';
      timer.setAttribute('aria-live', 'polite');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chat-management-btn';
      button.textContent = 'Start guided timer';
      button.addEventListener('click', () => {
        if (button.dataset.running === 'true') {
          clearActivityTimer();
          timer.textContent = 'Timer stopped.';
          button.dataset.running = 'false';
          button.textContent = 'Start guided timer';
          return;
        }
        startActivityTimer(activity.durationMinutes, timer, button);
      });
      card.append(heading, meta, instructions, safety, accessibility, button, timer);
      root.appendChild(card);
    });
  }

  function startActivityTimer(minutes, output, button) {
    clearActivityTimer();
    state.activityEnd = Date.now() + minutes * 60 * 1000;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((state.activityEnd - Date.now()) / 1000));
      output.textContent = remaining
        ? `Time remaining: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
        : 'Activity timer complete. Continue only if it feels comfortable.';
      if (!remaining) {
        clearActivityTimer();
        button.dataset.running = 'false';
        button.textContent = 'Start again';
      }
    };
    button.textContent = 'Stop timer';
    button.dataset.running = 'true';
    state.activityButton = button;
    state.activityOutput = output;
    update();
    state.activityTimer = window.setInterval(update, 1000);
  }

  function clearActivityTimer() {
    if (state.activityTimer) window.clearInterval(state.activityTimer);
    state.activityTimer = null;
    if (state.activityButton) state.activityButton.dataset.running = 'false';
    state.activityButton = null;
    state.activityOutput = null;
  }

  function startReminderHeartbeat() {
    if (state.heartbeat) window.clearInterval(state.heartbeat);
    state.heartbeat = window.setInterval(checkReminder, 30000);
    checkReminder();
  }

  function checkReminder() {
    const settings = state.reminder;
    if (!settings?.enabled || typeof Notification === 'undefined' ||
        Notification.permission !== 'granted' ||
        Date.now() - state.reminderStartedAt < settings.interval_minutes * 60 * 1000 ||
        isQuietHours(settings.quiet_start, settings.quiet_end) ||
        isQuizInProgress()) return;

    const activity = currentReminderActivity(settings.category);
    if (!activity) return;
    new Notification(`Wellbeing break: ${activity.title}`, {
      body: `${activity.durationMinutes} ${activity.durationMinutes === 1 ? 'minute' : 'minutes'} · Optional. Take a break only if it feels comfortable.`,
      tag: `studybuddy-wellbeing-${activity.id}`,
    });
    state.reminderStartedAt = Date.now();
  }

  function currentReminderActivity(category) {
    const activityCards = [...document.querySelectorAll('.phaseb-activity-card')];
    const matching = activityCards.filter((card) =>
      category === 'both' || card.textContent.toLowerCase().includes(category)
    );
    if (!matching.length) return null;
    const card = matching[0];
    return {
      title: card.querySelector('h3').textContent,
      durationMinutes: Number(card.querySelector('small').textContent.match(/\d+/)?.[0] || 1),
      id: card.querySelector('h3').textContent.toLowerCase().replace(/\W+/g, '-'),
    };
  }

  async function requestPermission() {
    const status = byId('wellnessReminderStatus');
    if (typeof Notification === 'undefined') {
      status.textContent = 'Browser notifications are not supported here. Reminders only run while this app tab is open.';
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      status.textContent = permission === 'granted'
        ? 'Notifications allowed. Reminders are active only while this app tab is open.'
        : 'Notifications are not enabled. You can change this in your browser settings.';
    } catch {
      status.textContent = 'Could not request notification permission.';
    }
  }

  function updateReminderStatus() {
    const status = byId('wellnessReminderStatus');
    const permission = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
    if (!state.reminder?.enabled) {
      status.textContent = 'Reminders are off. When enabled, they run only while this app tab is open.';
    } else if (permission !== 'granted') {
      status.textContent = 'Reminders are saved but need browser notification permission. They run only while this app tab is open.';
    } else {
      status.textContent = 'Reminders are active only while this app tab is open; they pause during quizzes and quiet hours.';
    }
  }

  function isQuizInProgress() {
    const player = byId('aiLabQuizPlayer');
    return Boolean(player && !player.hidden && !player.classList.contains('is-submitted'));
  }

  function isQuietHours(start, end) {
    const now = new Date();
    const current = now.getHours() * 60 + now.getMinutes();
    const startMinutes = timeToMinutes(start);
    const endMinutes = timeToMinutes(end);
    return startMinutes <= endMinutes
      ? current >= startMinutes && current < endMinutes
      : current >= startMinutes || current < endMinutes;
  }

  function timeToMinutes(value) {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  }

  function showFeedback(message, kind) {
    const feedback = byId('wellnessFeedback');
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${message ? ` is-${kind}` : ''}`;
  }

  function reset() {
    if (state.heartbeat) window.clearInterval(state.heartbeat);
    state.heartbeat = null;
    clearActivityTimer();
    state.reminder = null;
    byId('wellnessProfileForm').reset();
    byId('wellnessReminderForm').reset();
    byId('wellnessLogForm').reset();
    byId('wellnessCompanionResult').textContent = '';
    byId('wellnessWeeklyMood').textContent = 'Sign in to view your check-ins.';
    showFeedback('', 'status');
    updateReminderStatus();
  }

  function formatDate(value) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
  }

  function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  window.WellnessModule = { initialize, reset, start };
})();
