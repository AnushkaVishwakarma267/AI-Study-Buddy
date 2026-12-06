(function () {
  const state = { initialized: false, roadmaps: [], activeId: null, busy: false };

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    document.getElementById('roadmapForm').addEventListener('submit', generateRoadmap);
    document.getElementById('roadmapList').addEventListener('click', handleRoadmapListClick);
    document.getElementById('roadmapDetail').addEventListener('change', updateTopicStatus);
    document.getElementById('roadmapSuggestions').addEventListener('click', handleSuggestionAction);
  }

  async function start() {
    initialize();
    if (!window.getAuthToken?.()) {
      reset();
      return;
    }
    try {
      setFeedback('Loading saved roadmaps…', 'loading');
      const response = await window.apiFetch('/api/roadmaps');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load saved roadmaps.');
      state.roadmaps = data.roadmaps || [];
      renderList();
      if (state.activeId && state.roadmaps.some((item) => item.id === state.activeId)) {
        await loadRoadmap(state.activeId);
      } else if (state.roadmaps.length) {
        await loadRoadmap(state.roadmaps[0].id);
      } else {
        state.activeId = null;
        document.getElementById('roadmapDetail').hidden = true;
        document.getElementById('roadmapSuggestions').hidden = true;
      }
      setFeedback('', '');
    } catch (error) {
      setFeedback(error.message, 'error');
    }
  }

  function reset() {
    state.roadmaps = [];
    state.activeId = null;
    state.busy = false;
    document.getElementById('roadmapForm').reset();
    renderList();
    document.getElementById('roadmapDetail').replaceChildren();
    document.getElementById('roadmapDetail').hidden = true;
    document.getElementById('roadmapSuggestions').replaceChildren();
    document.getElementById('roadmapSuggestions').hidden = true;
    setFeedback('Sign in to create and view your roadmaps.', '');
  }

  async function generateRoadmap(event) {
    event.preventDefault();
    if (state.busy) return;
    if (!window.getAuthToken?.()) {
      window.openAuthModal?.('login');
      return;
    }
    const body = {
      goal: document.getElementById('roadmapGoal').value.trim(),
      subject: document.getElementById('roadmapSubject').value.trim(),
      experienceLevel: document.getElementById('roadmapExperienceLevel').value,
      durationWeeks: Number(document.getElementById('roadmapDuration').value),
      hoursPerWeek: Number(document.getElementById('roadmapHours').value),
      experience: document.getElementById('roadmapExperience').value.trim(),
    };
    if (!body.goal || !body.subject || !Number.isInteger(body.durationWeeks) ||
        body.durationWeeks < 1 || body.durationWeeks > 52 ||
        !Number.isInteger(body.hoursPerWeek) || body.hoursPerWeek < 1 || body.hoursPerWeek > 60) {
      setFeedback('Review the goal, subject, duration, and weekly study hours.', 'error');
      return;
    }
    setBusy(true, 'Creating a realistic study plan…');
    try {
      const response = await window.apiFetch('/api/roadmaps/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not generate this roadmap.');
      await refreshList();
      state.activeId = data.roadmap.id;
      await loadRoadmap(state.activeId);
      setFeedback('Roadmap saved. Update topic status as you make progress.', 'success');
    } catch (error) {
      setFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function refreshList() {
    const response = await window.apiFetch('/api/roadmaps');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh roadmaps.');
    state.roadmaps = data.roadmaps || [];
    renderList();
  }

  function renderList() {
    const container = document.getElementById('roadmapList');
    container.replaceChildren();
    if (!state.roadmaps.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-muted';
      empty.textContent = window.getAuthToken?.()
        ? 'Your saved roadmaps will appear here.'
        : 'Sign in to view your roadmaps.';
      container.appendChild(empty);
      return;
    }
    state.roadmaps.forEach((roadmap) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `roadmap-list-item${roadmap.id === state.activeId ? ' active' : ''}`;
      item.dataset.roadmapId = String(roadmap.id);
      const title = document.createElement('strong');
      title.textContent = roadmap.title;
      const detail = document.createElement('small');
      detail.textContent = `${roadmap.subject} · ${roadmap.overall_progress}% complete`;
      item.append(title, detail);
      container.appendChild(item);
    });
  }

  async function handleRoadmapListClick(event) {
    const button = event.target.closest('[data-roadmap-id]');
    if (!button) return;
    const roadmapId = Number(button.dataset.roadmapId);
    if (!Number.isSafeInteger(roadmapId)) return;
    state.activeId = roadmapId;
    renderList();
    await loadRoadmap(roadmapId);
  }

  async function loadRoadmap(roadmapId) {
    try {
      setFeedback('Loading roadmap details…', 'loading');
      const [roadmapResponse, suggestionsResponse] = await Promise.all([
        window.apiFetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}`),
        window.apiFetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}/adaptive-suggestions`),
      ]);
      const [roadmapData, suggestionsData] = await Promise.all([
        roadmapResponse.json(),
        suggestionsResponse.json(),
      ]);
      if (!roadmapResponse.ok) throw new Error(roadmapData.error || 'Could not load this roadmap.');
      if (!suggestionsResponse.ok) {
        throw new Error(suggestionsData.error || 'Could not load roadmap recommendations.');
      }
      renderRoadmap(roadmapData.roadmap);
      renderSuggestions(suggestionsData.suggestions || []);
      setFeedback('', '');
    } catch (error) {
      setFeedback(error.message, 'error');
    }
  }

  function renderRoadmap(roadmap) {
    const container = document.getElementById('roadmapDetail');
    container.replaceChildren();
    container.hidden = false;
    const header = document.createElement('header');
    header.className = 'roadmap-detail-header';
    const titleWrap = document.createElement('div');
    const eyebrow = document.createElement('span');
    eyebrow.className = 'dashboard-eyebrow';
    eyebrow.textContent = `${roadmap.subject} · ${roadmap.duration_weeks} weeks · ${roadmap.hours_per_week} hours/week`;
    const title = document.createElement('h2');
    title.textContent = roadmap.title;
    const goal = document.createElement('p');
    goal.textContent = roadmap.goal;
    titleWrap.append(eyebrow, title, goal);
    const actions = document.createElement('div');
    actions.className = 'roadmap-detail-actions';
    const progress = document.createElement('strong');
    progress.textContent = `${roadmap.overall_progress}%`;
    progress.setAttribute('aria-label', 'Overall progress');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chat-management-btn';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => deleteRoadmap(roadmap.id));
    actions.append(progress, remove);
    header.append(titleWrap, actions);
    container.appendChild(header);
    appendProgressBar(container, roadmap.overall_progress, 'Overall progress');

    (roadmap.weeks || []).forEach((week) => {
      const weekDetails = document.createElement('details');
      weekDetails.className = 'roadmap-week';
      const summary = document.createElement('summary');
      const weekTitle = document.createElement('strong');
      weekTitle.textContent = `Week ${week.weekNumber}: ${week.theme}`;
      const goalText = document.createElement('span');
      goalText.textContent = week.weeklyGoal;
      summary.append(weekTitle, goalText);
      weekDetails.appendChild(summary);
      week.modules.forEach((module) => {
        const moduleCard = document.createElement('article');
        moduleCard.className = 'roadmap-module-card';
        const heading = document.createElement('div');
        heading.className = 'roadmap-module-heading';
        const moduleTitle = document.createElement('h3');
        moduleTitle.textContent = module.title;
        const hours = document.createElement('small');
        hours.textContent = `${module.estimated_hours} hours · ${module.progress_percent}% complete`;
        heading.append(moduleTitle, hours);
        moduleCard.append(heading);
        const description = document.createElement('p');
        description.textContent = module.description;
        moduleCard.appendChild(description);
        appendProgressBar(moduleCard, module.progress_percent, `${module.title} progress`);
        module.topics.forEach((topic) => moduleCard.appendChild(renderTopic(topic)));
        weekDetails.appendChild(moduleCard);
      });
      container.appendChild(weekDetails);
    });
  }

  function renderTopic(topic) {
    const row = document.createElement('article');
    row.className = 'roadmap-topic-row';
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = topic.title;
    const description = document.createElement('p');
    description.textContent = `${topic.description} · ${topic.estimated_hours} hours`;
    text.append(title, description);
    if (topic.resource_url) {
      const resource = document.createElement('a');
      resource.href = topic.resource_url;
      resource.target = '_blank';
      resource.rel = 'noopener noreferrer';
      resource.textContent = topic.resource_label;
      resource.className = 'roadmap-resource-badge';
      text.appendChild(resource);
    }
    const select = document.createElement('select');
    select.className = 'ai-lab-document-select roadmap-topic-status';
    select.dataset.topicId = String(topic.id);
    select.setAttribute('aria-label', `Status for ${topic.title}`);
    [
      ['not_started', 'Not started'],
      ['in_progress', 'In progress'],
      ['completed', 'Completed'],
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      option.selected = topic.status === value;
      select.appendChild(option);
    });
    row.append(text, select);
    return row;
  }

  function appendProgressBar(parent, percent, label) {
    const track = document.createElement('div');
    track.className = 'roadmap-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', label);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(percent));
    const bar = document.createElement('span');
    bar.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
    track.appendChild(bar);
    parent.appendChild(track);
  }

  function renderSuggestions(suggestions) {
    const container = document.getElementById('roadmapSuggestions');
    container.replaceChildren();
    container.hidden = false;
    const heading = document.createElement('div');
    heading.className = 'ai-lab-section-heading';
    const title = document.createElement('h2');
    title.textContent = 'Adaptive study suggestions';
    const description = document.createElement('p');
    description.textContent = 'Recommendations match your recorded weak concepts to topics in this roadmap.';
    heading.append(title, description);
    container.appendChild(heading);
    if (!suggestions.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-muted';
      empty.textContent = 'No matching weak concepts are recorded yet.';
      container.appendChild(empty);
      return;
    }
    suggestions.forEach((suggestion) => {
      const item = document.createElement('article');
      item.className = 'roadmap-suggestion';
      const copy = document.createElement('p');
      copy.textContent = `${suggestion.concept} matches "${suggestion.topic}". ${suggestion.recommendation}`;
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'deep-link-btn';
      action.dataset.quizTopic = suggestion.action.topic;
      action.textContent = 'Practice this concept';
      item.append(copy, action);
      container.appendChild(item);
    });
  }

  async function updateTopicStatus(event) {
    const select = event.target.closest('[data-topic-id]');
    if (!select) return;
    try {
      setFeedback('Saving topic progress…', 'loading');
      const response = await window.apiFetch(
        `/api/roadmaps/topics/${encodeURIComponent(select.dataset.topicId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: select.value }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save topic progress.');
      await refreshList();
      renderRoadmap(data.roadmap);
      const suggestionsResponse = await window.apiFetch(
        `/api/roadmaps/${encodeURIComponent(data.roadmap.id)}/adaptive-suggestions`
      );
      const suggestionsData = await suggestionsResponse.json();
      if (!suggestionsResponse.ok) {
        throw new Error(suggestionsData.error || 'Could not refresh study suggestions.');
      }
      renderSuggestions(suggestionsData.suggestions || []);
      setFeedback('Topic progress saved.', 'success');
    } catch (error) {
      setFeedback(error.message, 'error');
      if (state.activeId) await loadRoadmap(state.activeId);
    }
  }

  async function handleSuggestionAction(event) {
    const button = event.target.closest('[data-quiz-topic]');
    if (!button) return;
    window.AILabModule.openWeakConceptQuiz(button.dataset.quizTopic);
  }

  async function deleteRoadmap(roadmapId) {
    if (!window.confirm('Delete this roadmap and its saved progress?')) return;
    try {
      const response = await window.apiFetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Could not delete this roadmap.');
      }
      state.activeId = null;
      await start();
      setFeedback('Roadmap deleted.', 'success');
    } catch (error) {
      setFeedback(error.message, 'error');
    }
  }

  function setBusy(busy, message = '') {
    state.busy = busy;
    document.querySelectorAll('#roadmapForm button, #roadmapForm input, #roadmapForm select, #roadmapForm textarea')
      .forEach((element) => { element.disabled = busy; });
    if (message) setFeedback(message, 'loading');
  }

  function setFeedback(message, kind) {
    const feedback = document.getElementById('roadmapFeedback');
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${kind ? ` is-${kind}` : ''}`;
    feedback.hidden = !message;
  }

  window.RoadmapModule = { initialize, reset, start };
})();
