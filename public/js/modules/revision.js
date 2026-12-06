(() => {
  const byId = (id) => document.getElementById(id);
  let initialized = false;

  function initialize() {
    if (initialized) return;
    initialized = true;
    byId('revisionGenerateBtn').addEventListener('click', generatePlan);
  }

  async function start() {
    initialize();
    await loadTasks();
  }

  async function generatePlan() {
    showFeedback('Building a plan from your saved learning activity...', 'loading');
    try {
      const response = await window.apiFetch('/api/revision/generate', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not build a revision plan.');
      showFeedback(
        data.plan
          ? `${data.added} review${data.added === 1 ? '' : 's'} added to your plan.`
          : 'No eligible saved learning activity was found to schedule.',
        'success'
      );
      await loadTasks();
    } catch (error) {
      showFeedback(error.message || 'Could not build a revision plan.', 'error');
    }
  }

  async function loadTasks() {
    try {
      const response = await window.apiFetch('/api/revision');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load revision tasks.');
      renderList('revisionDue', data.due, 'No reviews due today.');
      renderList('revisionUpcoming', data.upcoming, 'No upcoming reviews.');
      renderList('revisionCompleted', data.completed, 'No completed reviews yet.');
    } catch (error) {
      showFeedback(error.message || 'Could not load revision tasks.', 'error');
    }
  }

  function renderList(id, tasks, emptyText) {
    const root = byId(id);
    root.replaceChildren();
    if (!tasks.length) {
      root.textContent = emptyText;
      return;
    }
    tasks.forEach((task) => root.appendChild(renderTask(task)));
  }

  function renderTask(task) {
    const card = document.createElement('article');
    card.className = 'phaseb-task-card';
    const title = document.createElement('h3');
    title.textContent = task.title;
    const detail = document.createElement('p');
    detail.textContent = task.detail;
    const metadata = document.createElement('small');
    metadata.textContent = `${task.source_type.replaceAll('_', ' ')} · ${task.interval_days}-day interval · ${task.scheduled_date}`;
    card.append(title, detail, metadata);
    if (task.status === 'pending') {
      const actions = document.createElement('div');
      actions.className = 'phaseb-actions';
      const review = document.createElement('button');
      review.type = 'button';
      review.className = 'chat-management-btn';
      review.textContent = 'Review concept';
      review.addEventListener('click', () => {
        window.switchView?.('academic-tracker');
      });
      const practice = document.createElement('button');
      practice.type = 'button';
      practice.className = 'chat-management-btn';
      practice.textContent = 'Start practice quiz';
      practice.addEventListener('click', () => {
        const query = task.title.replace(/^(Review|Study) /i, '');
        window.AILabModule?.openWeakConceptQuiz(query);
      });
      const complete = document.createElement('button');
      complete.type = 'button';
      complete.className = 'glow-action-btn';
      complete.textContent = 'Complete review';
      complete.addEventListener('click', () => updateTask(task.id, { status: 'completed' }));
      const dateLabel = document.createElement('label');
      dateLabel.textContent = 'Reschedule';
      const date = document.createElement('input');
      date.type = 'date';
      date.min = new Date().toISOString().slice(0, 10);
      date.max = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
      date.value = task.scheduled_date;
      dateLabel.appendChild(date);
      const reschedule = document.createElement('button');
      reschedule.type = 'button';
      reschedule.className = 'chat-management-btn';
      reschedule.textContent = 'Save date';
      reschedule.addEventListener('click', () => {
        if (!date.value) {
          showFeedback('Choose a valid reschedule date.', 'error');
          return;
        }
        updateTask(task.id, { scheduledDate: date.value });
      });
      actions.append(review, practice, complete, dateLabel, reschedule);
      card.appendChild(actions);
    } else {
      const completed = document.createElement('small');
      completed.textContent = `Completed ${task.completed_at || ''}`;
      card.appendChild(completed);
    }
    return card;
  }

  async function updateTask(id, body) {
    try {
      const response = await window.apiFetch(`/api/revision/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update this review.');
      showFeedback(body.status ? 'Review completed. Your next interval was scheduled.' : 'Review rescheduled.', 'success');
      await loadTasks();
      window.DashboardModule?.start();
    } catch (error) {
      showFeedback(error.message || 'Could not update this review.', 'error');
    }
  }

  function showFeedback(message, kind) {
    const feedback = byId('revisionFeedback');
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${message ? ` is-${kind}` : ''}`;
  }

  function reset() {
    byId('revisionDue').textContent = 'Sign in to view revision tasks.';
    byId('revisionUpcoming').replaceChildren();
    byId('revisionCompleted').replaceChildren();
    showFeedback('', 'status');
  }

  window.RevisionModule = { initialize, reset, start };
})();
