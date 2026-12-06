(function () {
  const state = { initialized: false, overview: null, busy: false };

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    document.getElementById('academicRefreshBtn').addEventListener('click', start);
    document.getElementById('academicPracticeWeakBtn').addEventListener('click', () => {
      window.AILabModule.openWeakConceptQuiz();
    });
  }

  async function start() {
    initialize();
    if (!window.getAuthToken?.()) {
      reset();
      return;
    }
    if (state.busy) return;
    state.busy = true;
    setFeedback('Loading your academic overview…', 'loading');
    try {
      const response = await window.apiFetch('/api/academic/overview');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load your academic overview.');
      state.overview = data.overview;
      render();
      setFeedback('', '');
    } catch (error) {
      setFeedback(error.message, 'error');
    } finally {
      state.busy = false;
    }
  }

  function reset() {
    state.overview = null;
    state.busy = false;
    render();
    setFeedback('Sign in to see your quiz progress.', 'loading');
  }

  function render() {
    const overview = state.overview;
    const summary = overview?.summary || { attemptCount: 0, averageScore: null };
    document.getElementById('academicAttemptCount').textContent = String(summary.attemptCount);
    document.getElementById('academicAverageScore').textContent =
      summary.averageScore === null ? '—' : `${summary.averageScore}%`;
    document.getElementById('academicAverageNote').textContent = summary.averageScore === null
      ? 'No submitted quizzes yet'
      : 'Average across all submitted attempts';
    const mastered = overview?.concepts?.mastered || [];
    document.getElementById('academicMasteredCount').textContent = String(mastered.length);
    renderTrend(overview?.scoreTrend || []);
    renderConcepts(overview?.concepts || { weak: [], improving: [], mastered: [] });
    renderTopics(overview?.topicPerformance || []);
  }

  function renderTrend(attempts) {
    const container = document.getElementById('academicScoreTrend');
    container.replaceChildren();
    if (!attempts.length) {
      appendEmpty(container, 'Complete a quiz to see your score trend.');
      return;
    }
    const width = 640;
    const height = 220;
    const padding = { top: 20, right: 24, bottom: 32, left: 42 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;
    const points = attempts.map((attempt, index) => ({
      x: padding.left + (attempts.length === 1 ? chartWidth / 2 : index * chartWidth / (attempts.length - 1)),
      y: padding.top + chartHeight * (1 - attempt.score / 100),
      attempt,
    }));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Score trend across ${attempts.length} quiz attempts`);
    [0, 50, 100].forEach((score) => {
      const y = padding.top + chartHeight * (1 - score / 100);
      const line = svgElement('line', {
        x1: padding.left,
        x2: width - padding.right,
        y1: y,
        y2: y,
        class: 'academic-chart-gridline',
      });
      const label = svgElement('text', {
        x: padding.left - 10,
        y: y + 4,
        'text-anchor': 'end',
        class: 'academic-chart-label',
      });
      label.textContent = `${score}%`;
      svg.append(line, label);
    });
    const line = svgElement('polyline', {
      points: points.map((point) => `${point.x},${point.y}`).join(' '),
      class: 'academic-chart-line',
    });
    svg.appendChild(line);
    points.forEach((point, index) => {
      const circle = svgElement('circle', {
        cx: point.x,
        cy: point.y,
        r: 5,
        class: 'academic-chart-point',
      });
      circle.appendChild(svgElement('title', {})).textContent =
        `Attempt ${index + 1}: ${point.attempt.score}%`;
      svg.appendChild(circle);
    });
    container.appendChild(svg);
    const caption = document.createElement('p');
    caption.className = 'ai-lab-muted';
    caption.textContent = `${attempts.length} most recent ${attempts.length === 1 ? 'attempt' : 'attempts'}`;
    container.appendChild(caption);
  }

  function svgElement(name, attributes) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
    return element;
  }

  function renderConcepts(concepts) {
    const container = document.getElementById('academicConcepts');
    container.replaceChildren();
    [
      ['weak', 'Needs practice'],
      ['improving', 'Improving'],
      ['mastered', 'Mastered'],
    ].forEach(([key, label]) => {
      const group = document.createElement('section');
      group.className = 'academic-concept-group';
      const heading = document.createElement('h3');
      heading.textContent = `${label} (${concepts[key]?.length || 0})`;
      group.appendChild(heading);
      const entries = concepts[key] || [];
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.className = 'ai-lab-muted';
        empty.textContent = 'No recorded concepts.';
        group.appendChild(empty);
      } else {
        entries.slice(0, 8).forEach((concept) => {
          const item = document.createElement('article');
          item.className = 'academic-concept-item';
          const title = document.createElement('strong');
          title.textContent = concept.concept_tag;
          const meta = document.createElement('small');
          const answers = concept.correct_count + concept.wrong_count;
          const accuracy = answers
            ? Math.round((concept.correct_count / answers) * 100)
            : 0;
          meta.textContent = `${concept.topic} · ${accuracy}% accuracy · mastery ${concept.mastery_score}%`;
          item.append(title, meta);
          group.appendChild(item);
        });
      }
      container.appendChild(group);
    });
  }

  function renderTopics(topics) {
    const container = document.getElementById('academicTopicPerformance');
    container.replaceChildren();
    if (!topics.length) {
      appendEmpty(container, 'Topic performance will appear after you submit a quiz.');
      return;
    }
    topics.forEach((topic) => {
      const row = document.createElement('div');
      row.className = 'academic-topic-row';
      const label = document.createElement('div');
      label.className = 'academic-topic-label';
      const title = document.createElement('strong');
      title.textContent = topic.topic;
      const count = document.createElement('small');
      count.textContent = `${topic.correct_count} correct of ${topic.answered_count} answers`;
      label.append(title, count);
      const track = document.createElement('div');
      track.className = 'academic-topic-track';
      const bar = document.createElement('span');
      bar.style.width = `${Math.max(0, Math.min(100, topic.accuracy || 0))}%`;
      track.appendChild(bar);
      const percent = document.createElement('strong');
      percent.textContent = `${topic.accuracy || 0}%`;
      row.append(label, track, percent);
      container.appendChild(row);
    });
  }

  function appendEmpty(container, message) {
    const paragraph = document.createElement('p');
    paragraph.className = 'ai-lab-muted';
    paragraph.textContent = message;
    container.appendChild(paragraph);
  }

  function setFeedback(message, kind) {
    const feedback = document.getElementById('academicFeedback');
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${kind ? ` is-${kind}` : ''}`;
    feedback.hidden = !message;
  }

  window.AcademicModule = { initialize, reset, start };
})();
