(() => {
  const byId = (id) => document.getElementById(id);
  let started = false;

  function initialize() {
    if (started) return;
    started = true;
  }

  async function start() {
    initialize();
    try {
      const response = await window.apiFetch('/api/dashboard/summary');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load the dashboard.');
      render(data.summary);
    } catch (error) {
      byId('dashboardQuizAverage').textContent = error.message || 'Dashboard unavailable';
    }
  }

  function render(summary) {
    byId('dashboardChatCount').textContent = String(summary.chats);
    byId('dashboardDocuments').textContent = String(summary.documents);
    byId('dashboardQuizAttempts').textContent = String(summary.quizAttempts);
    byId('dashboardQuizAverage').textContent = summary.averageQuizScore === null
      ? 'No submitted quizzes yet'
      : `Average score: ${summary.averageQuizScore}%`;
    byId('dashboardWeakConcepts').textContent = String(summary.weakConcepts);
    byId('dashboardDueRevisions').textContent = String(summary.dueRevisions);
    byId('dashboardRoadmapProgress').textContent = summary.activeRoadmap
      ? `${summary.activeRoadmap.progress}% · ${summary.activeRoadmap.title}`
      : 'No active roadmap';

    const checkIn = byId('dashboardWellnessCheckIn');
    checkIn.textContent = summary.latestWellnessCheckIn
      ? `${summary.latestWellnessCheckIn.mood} · ${formatDate(summary.latestWellnessCheckIn.created_at)}`
      : 'No check-ins yet.';
  }

  function reset() {
    byId('dashboardDocuments').textContent = '0';
    byId('dashboardQuizAttempts').textContent = '0';
    byId('dashboardQuizAverage').textContent = 'No submitted quizzes yet';
    byId('dashboardWeakConcepts').textContent = '0';
    byId('dashboardDueRevisions').textContent = '0';
    byId('dashboardRoadmapProgress').textContent = 'No active roadmap';
    byId('dashboardWellnessCheckIn').textContent = 'Sign in to view your check-ins.';
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Recently'
      : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }

  window.DashboardModule = { initialize, reset, start };
})();
