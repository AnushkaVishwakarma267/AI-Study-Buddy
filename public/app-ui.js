(() => {
  const toolGroups = [
    {
      title: 'Document intelligence',
      description: 'Understand, organize, and explore your study material.',
      tools: [
        ['text-summarizer', 'Text Summarizer', 'Create concise, detailed, key-point, or bullet summaries.', 'fa-align-left', 'Document'],
        ['pdf-understanding', 'PDF Understanding', 'Upload a text-based PDF to summarize it or ask document-grounded questions.', 'fa-file-pdf', 'Document'],
        ['ai-notes', 'AI Notes Generator', 'Turn source material into structured, revision-friendly notes.', 'fa-note-sticky', 'Document'],
        ['question-answering', 'Question Answering', 'Answer questions using supplied study material and available references.', 'fa-comments', 'Document']
      ]
    },
    {
      title: 'Concept mastery',
      description: 'Make difficult material easier to understand and revise.',
      tools: [
        ['text-explainer', 'Text Explainer', 'Explain a difficult paragraph in simple, step-by-step English.', 'fa-lightbulb', 'Learning'],
        ['important-points', 'Important Points Extractor', 'Organize key points, keywords, definitions, dates, and facts.', 'fa-list-check', 'Learning']
      ]
    },
    {
      title: 'Exam preparation',
      description: 'Prepare for tests with focused practice tools.',
      tools: [
        ['quiz', 'Quiz generator', 'Create practice questions for a topic or study document.', 'fa-circle-question', 'Assessment'],
        ['paper', 'Question paper', 'Plan a balanced practice paper by topic and difficulty.', 'fa-file-lines', 'Assessment'],
        ['pyq', 'PYQ analyzer', 'Review previous papers to understand recurring themes.', 'fa-magnifying-glass-chart', 'Assessment'],
        ['flashcards', 'Flashcards', 'Review definitions, concepts, and formulas.', 'fa-clone', 'Assessment']
      ]
    },
    {
      title: 'Study productivity',
      description: 'Move from an idea to a structured piece of work.',
      tools: [
        ['assignment', 'Assignment assistant', 'Break an assignment brief into manageable steps.', 'fa-list-check', 'Productivity'],
        ['presentation', 'Presentation planner', 'Outline a presentation and its key sections.', 'fa-person-chalkboard', 'Productivity'],
        ['mind-map', 'Mind map', 'Arrange a topic into a visual concept outline.', 'fa-diagram-project', 'Productivity'],
        ['code', 'Code explainer', 'Work through a code snippet and its key ideas.', 'fa-code', 'Productivity']
      ]
    }
  ];

  const toolDetails = Object.fromEntries(toolGroups.flatMap((group) => group.tools.map((tool) => [
    tool[0],
    { title: tool[1], description: tool[2], category: tool[4], icon: tool[3] }
  ])));
  const aiLabToolIds = new Set([
    'text-summarizer',
    'pdf-understanding',
    'ai-notes',
    'question-answering',
    'text-explainer',
    'important-points',
    'quiz'
  ]);
  let aiLabAccountId = null;
  let aiLabHistoryGeneration = 0;
  let lastAiLabResult = null;
  let activeQuiz = null;
  let activeQuizTimer = null;
  let activeRoadmapId = null;
  let modalReturnFocus = null;
  let activityTimer = null;
  let activitySecondsRemaining = 0;

  const pageMeta = {
    aiLab: ['AI Lab', 'A focused collection of study and productivity tools.'],
    academic: ['Academic tracker', 'Review your progress as real assessment data becomes available.'],
    roadmap: ['Build your future skills', 'Shape a learning goal at a pace that works for you.'],
    wellness: ['Health & wellness', 'Small, optional practices to support a balanced study routine.'],
    career: ['Build your career with confidence', 'Prepare your resume and career materials in one workspace.'],
    settings: ['Settings', 'Personalize your workspace and manage local preferences.']
  };

  const escape = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const icon = (name) => `<i class="fa-solid ${name}" aria-hidden="true"></i>`;
  const emptyState = (symbol, title, copy, action = '') => `
    <div class="empty-state">
      <span class="empty-state-icon">${icon(symbol)}</span>
      <h3>${title}</h3>
      <p>${copy}</p>
      ${action}
    </div>`;
  const pageHeader = (title, description, eyebrow = 'STUDENT WORKSPACE') => `
    <header class="page-heading">
      <div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${description}</p></div>
    </header>`;
  const actionLink = (label, view, symbol = 'fa-arrow-right') => `
    <button class="text-action" type="button" data-go-view="${view}">${label} ${icon(symbol)}</button>`;

  function renderDashboard() {
    const root = document.getElementById('view-dashboard');
    root.innerHTML = `
      <div class="page-scroll">
        <div class="page-container dashboard-page">
          <div class="dashboard-welcome">
            <div class="welcome-copy">
              <span class="eyebrow">YOUR LEARNING, IN ONE PLACE</span>
              <h1 id="dashboardTitle">Welcome back<span class="welcome-mark">.</span></h1>
              <p>A little progress each day adds up. Choose what you want to focus on today.</p>
            </div>
            <div class="welcome-actions">
              <span class="date-pill" id="todayDate"></span>
              <button class="primary-button" type="button" data-go-view="chat">${icon('fa-comment-dots')} Ask AI</button>
            </div>
          </div>

          <div class="preview-notice" role="note">
            ${icon('fa-circle-info')}
            <span><strong>Workspace preview</strong> — dashboard metrics will appear after your activity is connected. No sample scores are shown.</span>
          </div>

          <section aria-label="Learning overview" class="overview-grid">
            ${[
              ['Study hours', 'fa-clock', 'Connect study sessions to see your total.'],
              ['Completed tasks', 'fa-list-check', 'Completed tasks will show here.'],
              ['Average test score', 'fa-chart-simple', 'Your assessment results will appear here.'],
              ['Learning progress', 'fa-arrow-trend-up', 'Progress updates as you learn.']
            ].map(([label, symbol, hint]) => `
              <article class="overview-card">
                <div class="overview-card-top"><span>${label}</span><span class="overview-icon">${icon(symbol)}</span></div>
                <strong class="metric-placeholder">—</strong><small>${hint}</small>
              </article>`).join('')}
          </section>

          <section class="section-block">
            <div class="section-heading"><div><span class="eyebrow">GET STARTED</span><h2>Quick access</h2></div></div>
            <div class="quick-grid">
              ${[
                ['Ask AI', 'Start a study conversation.', 'fa-message', 'chat'],
                ['Explore AI Lab', 'Browse tools for focused study.', 'fa-wand-magic-sparkles', 'aiLab'],
                ['Generate a quiz', 'Create a scored, saved practice quiz.', 'fa-circle-question', 'tool:quiz'],
                ['Upload notes', 'Add a PDF or TXT in Study Chat.', 'fa-cloud-arrow-up', 'upload-notes'],
                ['Create a roadmap', 'Generate a personal learning plan.', 'fa-route', 'roadmap'],
                ['Plan a revision', 'Build a focused revision routine.', 'fa-calendar-check', 'revision'],
                ['Wellness check-in', 'Pause and check in with yourself.', 'fa-heart', 'wellness'],
                ['Resume analysis', 'Review your resume against a role.', 'fa-briefcase', 'career-analyzer']
              ].map(([title, copy, symbol, target]) => `
                <button class="quick-card" type="button" ${target.startsWith('tool:') ? `data-tool-id="${target.slice(5)}"` : target === 'upload-notes' ? 'data-action="upload-notes"' : target === 'career-analyzer' ? 'data-go-view="career" data-career-mode="analyzer"' : `data-go-view="${target}"`}>
                  <span class="quick-card-icon">${icon(symbol)}</span>
                  <span class="quick-card-copy"><strong>${title}</strong><small>${copy}</small></span>
                  ${icon('fa-arrow-up-right-from-square')}
                </button>`).join('')}
            </div>
          </section>

          <div class="dashboard-lower-grid">
            <section class="panel-card continue-panel">
              <div class="section-heading"><div><span class="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Continue learning</h2></div>${actionLink('View roadmap', 'roadmap')}</div>
              ${emptyState('fa-route', 'Your learning path starts here', 'Generate a skill roadmap to save your goals and track progress.', '<button class="secondary-button" type="button" data-go-view="roadmap">Create a roadmap</button>')}
            </section>
            <section class="panel-card activity-panel">
              <div class="section-heading"><div><span class="eyebrow">YOUR WORKSPACE</span><h2>Recent activity</h2></div></div>
              ${emptyState('fa-clock-rotate-left', 'Nothing here yet', 'Your recent learning activity will appear here.')}
            </section>
          </div>
        </div>
      </div>`;
    document.getElementById('todayDate').textContent = new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    }).format(new Date());
  }

  function renderAiLab() {
    const root = document.getElementById('view-aiLab');
    root.innerHTML = `
      <div class="page-scroll"><div class="page-container">
        ${pageHeader(...pageMeta.aiLab, 'LEARN · CREATE · PRACTICE')}
        <div class="preview-notice" role="note">${icon('fa-circle-info')}<span>Use the six study tools and persistent quiz generator with your material. Text-based PDFs only; scanned documents need OCR, which is not available here.</span></div>
        <div class="tool-group-list">
          ${toolGroups.map((group) => `
            <section class="section-block tool-group">
              <div class="section-heading"><div><h2>${group.title}</h2><p>${group.description}</p></div></div>
              <div class="tool-grid">
                ${group.tools.map(([id, title, description, symbol, category]) => `
                  <article class="tool-card" data-searchable="${escape(`${title} ${description} ${category}`).toLowerCase()}">
                    <span class="tool-card-icon">${icon(symbol)}</span>
                    <span class="category-chip">${aiLabToolIds.has(id) ? 'AI TOOL' : 'PREVIEW'}</span>
                    <h3>${title}</h3><p>${description}</p>
                    <button class="secondary-button tool-open-button" type="button" data-tool-id="${id}">${aiLabToolIds.has(id) ? 'Open Tool' : 'Open Preview'} ${icon('fa-arrow-right')}</button>
                  </article>`).join('')}
              </div>
            </section>`).join('')}
        </div>
        <p class="search-empty" id="toolSearchEmpty" hidden>No tools match your search.</p>
        <section class="panel-card ai-lab-history-panel" aria-labelledby="aiLabHistoryTitle">
          <div class="section-heading">
            <div><span class="eyebrow">YOUR WORKSPACE</span><h2 id="aiLabHistoryTitle">Recent AI Lab results</h2><p>Saved outputs are private to your account.</p></div>
            <button class="secondary-button" type="button" data-action="refresh-ai-lab-history">${icon('fa-rotate')} Refresh</button>
          </div>
          <div id="aiLabHistoryList" class="ai-lab-history-list" aria-live="polite"></div>
        </section>
      </div></div>`;
    renderAiLabHistory([]);
  }

  function renderAcademic() {
    const root = document.getElementById('view-academic');
    root.innerHTML = `
      <div class="page-scroll"><div class="page-container">
        ${pageHeader(...pageMeta.academic, 'LEARNING INSIGHTS')}
        <p class="form-feedback" id="academicFeedback" role="alert" hidden></p>
        <section class="overview-grid academic-stats">
          ${[
            ['Completed tests', 'fa-file-circle-check', 'academicTotalTests'],
            ['Average score', 'fa-chart-line', 'academicAverageScore'],
            ['Mastered concepts', 'fa-circle-check', 'academicMasteredCount'],
            ['Topics to review', 'fa-bullseye', 'academicWeakCount']
          ].map(([label, symbol, id]) => `<article class="overview-card"><div class="overview-card-top"><span>${label}</span><span class="overview-icon">${icon(symbol)}</span></div><strong class="metric-placeholder" id="${id}">—</strong><small>Loading your saved results</small></article>`).join('')}
        </section>
        <div class="preview-notice" id="academicEmpty" role="status" hidden>
          ${icon('fa-circle-info')}<span>No completed tests yet. Generate and submit a quiz to build your personal academic history.</span>
          <button class="secondary-button" type="button" data-tool-id="quiz">Generate a quiz</button>
        </div>
        <div class="analytics-grid" id="academicData" hidden>
          <section class="panel-card chart-panel">
            <div class="section-heading"><div><span class="eyebrow">PERFORMANCE</span><h2>Test performance trend</h2></div><span class="subtle-chip" id="academicTrendCount"></span></div>
            <div id="academicTrendChart" class="academic-chart"></div>
          </section>
          <section class="panel-card chart-panel">
            <div class="section-heading"><div><span class="eyebrow">SUBJECT INSIGHTS</span><h2>Subject-wise progress</h2></div></div>
            <div id="academicTopicPerformance" class="academic-bars"></div>
          </section>
          <section class="panel-card weak-panel">
            <div class="section-heading"><div><span class="eyebrow">FOCUSED PRACTICE</span><h2>Concepts to revisit</h2></div><button class="text-action" type="button" data-action="practice-weak-concepts">Practice weak concepts</button></div>
            <div id="academicWeakConcepts" class="academic-concept-list"></div>
          </section>
          <section class="panel-card chart-panel">
            <div class="section-heading"><div><span class="eyebrow">LEARNING PROGRESS</span><h2>Concept mastery</h2></div></div>
            <div id="academicMasteryConcepts" class="academic-concept-list"></div>
          </section>
        </div>
        <section class="panel-card table-panel" id="academicHistoryPanel" hidden><div class="section-heading"><div><span class="eyebrow">ASSESSMENT HISTORY</span><h2>Recent tests</h2></div><button class="secondary-button" type="button" data-action="refresh-academic">${icon('fa-rotate')} Refresh</button></div>
          <div class="responsive-table"><table><thead><tr><th>Test name</th><th>Subject</th><th>Date</th><th>Score</th><th>Percentage</th><th></th></tr></thead><tbody id="academicHistoryRows"></tbody></table></div>
        </section>
      </div></div>`;
  }

  function renderRoadmap() {
    document.getElementById('view-roadmap').innerHTML = `
      <div class="page-scroll"><div class="page-container">
        ${pageHeader(...pageMeta.roadmap, 'SKILL DEVELOPMENT')}
        <div class="roadmap-layout">
          <section class="panel-card roadmap-form-panel">
            <div class="section-heading"><div><span class="eyebrow">START WITH A GOAL</span><h2>Generate a learning roadmap</h2><p>Your plan is generated for your goal and saved to your account.</p></div></div>
            <form id="roadmapForm" class="stack-form">
              <label>Skill or topic<input name="skill" type="text" placeholder="e.g. Web development" required maxlength="80" /></label>
              <div class="form-two-col">
                <label>Current level<select name="currentLevel" required><option value="">Choose a level</option><option value="beginner">Beginner</option><option value="some_experience">Some experience</option><option value="comfortable">Comfortable</option></select></label>
                <label>Learning goal<select name="goal" required><option value="">Choose a goal</option><option value="foundation">Build a foundation</option><option value="project">Prepare for a project</option><option value="career">Explore a career path</option></select></label>
              </div>
              <div class="form-two-col">
                <label>Time available per day<select name="dailyTime" required><option value="">Choose time</option><option value="15-30">15–30 minutes</option><option value="30-60">30–60 minutes</option><option value="60-120">1–2 hours</option></select></label>
                <label>Target duration<select name="duration" required><option value="">Choose duration</option><option value="2-weeks">2 weeks</option><option value="1-month">1 month</option><option value="3-months">3 months</option><option value="flexible">Flexible</option></select></label>
              </div>
              <label>Preferred resource types<select name="preferredResources"><option value="reading-practice">Reading and practice</option><option value="video-projects">Video and projects</option><option value="exercises-docs">Exercises and documentation</option><option value="no-preference">No preference</option></select></label>
              <p class="form-feedback roadmap-feedback" id="roadmapFeedback" role="alert" hidden></p>
              <div class="roadmap-loading" id="roadmapLoading" role="status" hidden>${icon('fa-spinner')} Generating and validating your learning plan…</div>
              <button class="primary-button" type="submit" id="roadmapGenerateButton">${icon('fa-route')} Generate roadmap</button>
            </form>
            <div class="popular-skills"><span class="eyebrow">POPULAR SKILLS</span><div class="skill-chips">${['Web development', 'Android', 'Python', 'Java', 'Machine learning', 'Data structures', 'Cloud computing', 'UI/UX design'].map((skill) => `<button type="button" class="skill-chip" data-skill="${skill}">${skill}</button>`).join('')}</div></div>
          </section>
          <section class="panel-card roadmap-preview-panel" aria-live="polite">
            <div class="section-heading"><div><span class="eyebrow">SAVED ROADMAPS</span><h2>Your learning paths</h2></div><button class="text-action" type="button" data-action="refresh-roadmaps">Refresh</button></div>
            <div id="roadmapList" class="roadmap-list"></div>
          </section>
        </div>
        <section class="panel-card roadmap-detail-panel" id="roadmapDetail" aria-live="polite">${emptyState('fa-layer-group', 'Choose a saved roadmap', 'Generated modules, progress, and resources will appear here.')}</section>
        <section class="panel-card roadmap-detail-panel" id="roadmapSuggestions" hidden></section>
      </div></div>`;
  }

  function renderWellness() {
    document.getElementById('view-wellness').innerHTML = `
      <div class="page-scroll"><div class="page-container wellness-page">
        ${pageHeader(...pageMeta.wellness, 'A GENTLER STUDY ROUTINE')}
        <div class="wellness-note">${icon('fa-lock')}<span>Check-ins are optional and stay in this browser session. This space is for reflection, not medical advice.</span></div>
        <div class="wellness-layout">
          <section class="panel-card mood-panel">
            <div class="section-heading"><div><span class="eyebrow">HOW ARE YOU FEELING?</span><h2>A quick check-in</h2><p>Choose an option that feels right. Sharing is always optional.</p></div></div>
            <form id="moodForm">
              <fieldset class="mood-options"><legend class="sr-only">Choose a mood</legend>
                ${[['calm','😌','Calm'],['good','🙂','Good'],['okay','😐','Okay'],['low','😔','Low'],['stressed','😣','Stressed']].map(([value, face, label]) => `<label class="mood-option"><input type="radio" name="mood" value="${value}" /><span class="mood-face" aria-hidden="true">${face}</span><span>${label}</span></label>`).join('')}
              </fieldset>
              <label class="journal-label">Anything you want to note? <span>Optional · not stored</span><textarea name="journal" rows="3" maxlength="400" placeholder="A thought, a small win, or what would help right now..."></textarea></label>
              <div class="form-actions"><button class="primary-button" type="submit">${icon('fa-heart')} Save this check-in</button><button class="text-action" type="reset">Clear</button></div>
            </form>
            <div class="mood-confirmation" id="moodConfirmation" hidden></div>
          </section>
          <section class="panel-card wellness-summary-panel"><div class="section-heading"><div><span class="eyebrow">YOUR RHYTHM</span><h2>Weekly overview</h2></div><span class="subtle-chip">Not tracked</span></div>${emptyState('fa-seedling', 'Your week, at your pace', 'Mood history is not saved or tracked in this preview.')}</section>
        </div>
        <section class="section-block"><div class="section-heading"><div><span class="eyebrow">RESET & REFRESH</span><h2>Gentle study breaks</h2><p>Choose a brief screen break when it suits you.</p></div></div>
          <div class="activity-grid">
            ${[
              ['Eye rest', '2 minutes', 'Look away from your screen and rest your eyes.', 'fa-eye', 'Easy'],
              ['Gentle stretch', '5 minutes', 'Stand, move comfortably, and take a slow break.', 'fa-person-walking', 'Easy'],
              ['Breathing pause', '1 minute', 'Take a comfortable pause and breathe at your own pace.', 'fa-wind', 'Easy']
            ].map(([title,duration,copy,symbol,level]) => `<article class="activity-card"><span class="activity-icon">${icon(symbol)}</span><div><span class="activity-duration">${duration} · ${level}</span><h3>${title}</h3><p>${copy}</p></div><button class="secondary-button" type="button" data-activity="${title}">Start activity</button></article>`).join('')}
          </div>
        </section>
      </div></div>`;
  }

  function renderCareer() {
    document.getElementById('view-career').innerHTML = `
      <div class="page-scroll"><div class="page-container">
        ${pageHeader(...pageMeta.career, 'CAREER STUDIO')}
        <div class="career-tabs" role="tablist" aria-label="Career tools">
          <button type="button" role="tab" class="career-tab active" aria-selected="true" data-career-mode="builder">${icon('fa-file-pen')} Resume builder</button>
          <button type="button" role="tab" class="career-tab" aria-selected="false" data-career-mode="analyzer">${icon('fa-magnifying-glass-chart')} Resume analyzer</button>
        </div>
        <section class="career-mode active" id="career-builder">
          <div class="career-layout">
            <form class="panel-card stack-form resume-form" id="resumeForm">
              <div class="section-heading"><div><span class="eyebrow">YOUR EXPERIENCE</span><h2>Build a resume draft</h2><p>Preview your details locally. This form does not upload or save your information.</p></div></div>
              <div class="form-two-col"><label>Full name<input name="name" type="text" maxlength="100" placeholder="Your name" required /></label><label>Email<input name="email" type="email" maxlength="120" placeholder="you@example.com" /></label></div>
              <label>Professional summary<textarea name="summary" rows="3" maxlength="600" placeholder="A few lines about your interests and strengths"></textarea></label>
              <label>Education<input name="education" type="text" maxlength="180" placeholder="Degree, institution, year" /></label>
              <label>Skills<input name="skills" type="text" maxlength="250" placeholder="Separate skills with commas" /></label>
              <label>Projects or experience<textarea name="experience" rows="4" maxlength="800" placeholder="Project name and your contribution"></textarea></label>
              <label>Certifications<input name="certifications" type="text" maxlength="250" placeholder="Relevant certifications" /></label>
              <label>Achievements<input name="achievements" type="text" maxlength="250" placeholder="Awards, recognition, or milestones" /></label>
              <div class="form-actions"><button class="primary-button" type="submit">${icon('fa-eye')} Update local preview</button><button class="secondary-button" type="reset">Clear form</button></div>
            </form>
            <section class="resume-preview panel-card" id="resumePreview" aria-live="polite">
              <div class="resume-preview-top"><span class="eyebrow">LOCAL PREVIEW</span><span class="subtle-chip">Not saved</span></div>
              <div class="resume-placeholder">${emptyState('fa-file-lines', 'Your resume preview', 'Complete the form to preview a simple layout. No analysis or ATS score is generated.')}</div>
              <div class="resume-render" id="resumeRender" hidden></div>
            </section>
          </div>
        </section>
        <section class="career-mode" id="career-analyzer" hidden>
          <div class="career-layout">
            <form class="panel-card stack-form" id="resumeAnalysisForm">
              <div class="section-heading"><div><span class="eyebrow">RESUME ANALYZER</span><h2>Review a resume against a role</h2><p>File selection stays in your browser. Analysis is not connected yet.</p></div></div>
              <label class="file-drop">${icon('fa-cloud-arrow-up')}<strong>Select a PDF resume</strong><span id="resumeFileName">PDF only · maximum 10 MB</span><input id="resumeFileInput" type="file" accept=".pdf,application/pdf" /></label>
              <label>Job description<textarea name="jobDescription" rows="7" maxlength="5000" placeholder="Paste the role description you want to compare against"></textarea></label>
              <button class="primary-button" type="submit">${icon('fa-magnifying-glass-chart')} Check analysis availability</button>
            </form>
            <section class="panel-card analysis-preview"><div class="section-heading"><div><span class="eyebrow">ANALYSIS PREVIEW</span><h2>What you'll be able to review</h2></div></div>
              <ul class="feature-list">${['ATS compatibility estimate', 'Resume strengths', 'Missing role keywords', 'Improvement suggestions', 'Skills to develop', 'Cover letter outline', 'Mock interview practice'].map((item) => `<li>${icon('fa-circle-check')}<span>${item}</span></li>`).join('')}</ul>
              <div class="preview-notice" role="note">${icon('fa-circle-info')}<span>No compatibility estimate or analysis results are fabricated in this preview.</span></div>
            </section>
          </div>
        </section>
      </div></div>`;
  }

  function renderSettings() {
    document.getElementById('view-settings').innerHTML = `
      <div class="page-scroll"><div class="page-container">
        ${pageHeader(...pageMeta.settings, 'WORKSPACE PREFERENCES')}
        <div class="settings-layout">
          <nav class="settings-nav" aria-label="Settings sections">
            <a href="#settings-profile">${icon('fa-user')} Profile</a>
            <a href="#settings-preferences">${icon('fa-sliders')} Preferences</a>
            <a href="#settings-privacy">${icon('fa-shield-halved')} Privacy</a>
          </nav>
          <div class="settings-sections">
            <section class="panel-card settings-panel" id="settings-profile">
              <div class="section-heading"><div><span class="eyebrow">PROFILE</span><h2>Account details</h2><p>Update the name and email address associated with your account.</p></div></div>
              <div class="account-preview" id="accountPreview">
                <span class="profile-avatar large">S</span>
                <div><strong id="settingsAccountName">Student account</strong><p id="settingsAccountEmail">Sign in to manage your account</p><small id="settingsAccountCreatedAt" hidden></small></div>
                <button class="secondary-button" id="settingsAccountAction" type="button" data-action="sign-in">Sign in</button>
              </div>
              <form class="stack-form profile-edit-form" id="profileForm" hidden>
                <label>Full name<input name="name" type="text" autocomplete="name" maxlength="80" required /></label>
                <label>Email address<input name="email" type="email" autocomplete="email" maxlength="254" required /></label>
                <div class="form-actions"><button class="primary-button" type="submit">Save profile</button><button class="secondary-button" type="button" data-action="cancel-profile-edit">Cancel</button></div>
                <p class="form-feedback" id="profileFeedback" role="status" aria-live="polite"></p>
              </form>
            </section>
            <form class="panel-card settings-panel" id="preferencesForm"><div class="section-heading"><div><span class="eyebrow">PREFERENCES</span><h2>Workspace preferences</h2><p>These preferences are saved in this browser only.</p></div></div>
              <label class="setting-row"><span><strong>Study reminders</strong><small>Show gentle reminder prompts in this workspace.</small></span><input type="checkbox" name="reminders" /></label>
              <label class="setting-row"><span><strong>Product updates</strong><small>Show a dot when new workspace updates are available.</small></span><input type="checkbox" name="updates" /></label>
              <label class="setting-row"><span><strong>Reduce motion</strong><small>Limit decorative transitions and movement.</small></span><input type="checkbox" name="reduceMotion" /></label>
              <label class="setting-row"><span><strong>Preferred AI response style</strong><small>Saved for a future AI preference integration.</small></span><select name="aiStyle"><option value="balanced">Balanced</option><option value="concise">Concise</option><option value="detailed">Detailed</option></select></label>
              <button class="primary-button" type="submit">${icon('fa-floppy-disk')} Save preferences</button>
            </form>
            <section class="panel-card settings-panel" id="settings-privacy"><div class="section-heading"><div><span class="eyebrow">PRIVACY & DATA</span><h2>Your data</h2><p>AI Lab stores generated result history with your account. Uploaded PDFs are processed temporarily in server memory and expire after 30 minutes.</p></div></div><div class="privacy-callout">${icon('fa-lock')}<span>Never share passwords, API keys, or sensitive personal information in study prompts.</span></div><div class="form-actions"><button class="secondary-button" type="button" data-action="privacy-info">Review privacy information</button><button class="text-action destructive-action" type="button" data-action="clear-preferences">Clear saved preferences</button></div></section>
          </div>
        </div>
      </div></div>`;
  }

  function renderQuizToolModal(tool) {
    modalReturnFocus = document.activeElement;
    lastAiLabResult = null;
    activeQuiz = null;
    if (activeQuizTimer) window.clearInterval(activeQuizTimer);
    activeQuizTimer = null;
    document.getElementById('toolModalContent').innerHTML = `
      <span class="tool-modal-icon">${icon(tool.icon)}</span>
      <span class="eyebrow">${escape(tool.category)} · AI LAB TOOL</span>
      <h2 id="toolModalTitle">${escape(tool.title)}</h2>
      <p class="tool-modal-description">Generate a real quiz from a topic, your temporary PDF, saved AI Lab notes, or concepts marked weak by your results.</p>
      <form class="tool-preview-form ai-lab-tool-form" id="aiLabToolForm" data-ai-lab-tool-id="quiz">
        <label>Question source<select name="sourceType">
          <option value="topic">Topic</option><option value="document">Uploaded PDF</option>
          <option value="notes">Saved AI Lab notes</option><option value="weak-concepts">Weak concepts</option>
        </select></label>
        <div class="quiz-source-field" data-quiz-source="topic">
          <label>Topic<input name="topic" type="text" maxlength="120" placeholder="e.g. Fractions or JavaScript arrays" required /></label>
        </div>
        <div class="quiz-source-field" data-quiz-source="document" hidden>
          <label class="file-drop modal-file-drop"><i class="fa-solid fa-file-pdf" aria-hidden="true"></i><strong>Upload a text-based PDF</strong><span class="ai-lab-document-state">PDF only · maximum 5 MB</span><input type="file" class="ai-lab-pdf-file" accept=".pdf,application/pdf" /></label>
          <div class="form-actions"><button class="secondary-button" type="button" data-action="upload-ai-lab-pdf">Upload PDF</button></div>
          <label>Quiz topic (optional)<input name="documentTopic" type="text" maxlength="120" placeholder="Use the document title if blank" /></label>
          <p class="form-hint">Only selectable PDF text is processed. Scanned PDFs require OCR, which is not available.</p>
        </div>
        <div class="quiz-source-field" data-quiz-source="notes" hidden>
          <label>Saved notes<select name="noteHistoryId"><option value="">Loading saved notes…</option></select></label>
        </div>
        <div class="quiz-source-field" data-quiz-source="weak-concepts" hidden>
          <p class="form-hint">Questions will use weak concepts from your own completed quiz attempts.</p>
          <label>Topic filter (optional)<input name="weakTopic" type="text" maxlength="120" placeholder="Leave blank to practice all weak concepts" /></label>
        </div>
        <div class="form-two-col">
          <label>Questions<select name="questionCount"><option value="4">4 questions</option><option value="8">8 questions</option><option value="12">12 questions</option></select></label>
          <label>Optional timer<select name="durationMinutes"><option value="0">No timer</option><option value="10">10 minutes</option><option value="20">20 minutes</option><option value="30">30 minutes</option></select></label>
        </div>
        <p class="form-feedback ai-lab-feedback" role="alert" hidden></p>
        <div class="ai-lab-loading" role="status" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Generating questions with Gemini…</div>
        <div class="form-actions">
          <button class="primary-button" type="submit" data-ai-lab-submit>${icon('fa-wand-magic-sparkles')} Generate quiz</button>
          <button class="secondary-button" type="button" data-action="close-modal">Close</button>
        </div>
        <div class="ai-lab-result" id="aiLabResult" hidden></div>
      </form>`;

    const form = document.getElementById('aiLabToolForm');
    const sourceSelect = form.elements.sourceType;
    const updateSource = () => {
      form.querySelectorAll('[data-quiz-source]').forEach((section) => {
        const selected = section.dataset.quizSource === sourceSelect.value;
        section.hidden = !selected;
        section.querySelectorAll('input, select').forEach((field) => {
          field.required = selected && ['topic', 'noteHistoryId'].includes(field.name);
        });
      });
    };
    sourceSelect.addEventListener('change', updateSource);
    updateSource();
    const modal = document.getElementById('toolModal');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    modal.querySelector('[name="topic"]')?.focus();
    loadQuizNoteOptions(form);
  }

  async function loadQuizNoteOptions(form) {
    const select = form.elements.noteHistoryId;
    if (!select) return;
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    try {
      const response = await fetch('/api/quizzes/notes', { credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load saved notes.');
      if (!form.isConnected || window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      select.replaceChildren();
      if (!data.notes?.length) {
        const empty = document.createElement('option');
        empty.value = '';
        empty.textContent = 'No saved AI Lab notes yet';
        select.appendChild(empty);
        showAiLabFeedback(form, 'Generate AI notes or save a summary before using saved notes as a quiz source.');
        return;
      }
      data.notes.forEach((note) => {
        const option = document.createElement('option');
        option.value = note.id;
        option.textContent = note.title;
        select.appendChild(option);
      });
    } catch (error) {
      if (!form.isConnected || window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Saved notes could not be loaded';
      select.replaceChildren(option);
      showAiLabFeedback(form, error.message || 'Unable to load saved notes.');
    }
  }

  function renderAiLabToolModal(toolId, tool) {
    if (toolId === 'quiz') {
      renderQuizToolModal(tool);
      return;
    }
    modalReturnFocus = document.activeElement;
    lastAiLabResult = null;
    const formFields = {
      'text-summarizer': `
        <label>Text to summarize<textarea name="text" rows="8" maxlength="20000" required placeholder="Paste your study material here..."></textarea></label>
        <label>Summary style<select name="style"><option value="concise">Concise summary</option><option value="detailed">Detailed summary</option><option value="key-points">Key points</option><option value="bullets">Bullet points</option></select></label>`,
      'pdf-understanding': `
        <label class="file-drop modal-file-drop">${icon('fa-file-pdf')}<strong>Upload a PDF document</strong><span class="ai-lab-document-state">Text-based PDF only · maximum 5 MB</span><input type="file" class="ai-lab-pdf-file" accept=".pdf,application/pdf" /></label>
        <div class="form-actions"><button class="secondary-button" type="button" data-action="upload-ai-lab-pdf">${icon('fa-cloud-arrow-up')} Upload PDF</button></div>
        <label>What would you like to do?<select name="task"><option value="summary">Summarize document</option><option value="topics">Extract important topics</option><option value="question">Ask a question</option></select></label>
        <label class="ai-lab-pdf-question" hidden>Question about the document<textarea name="question" rows="3" maxlength="4000" placeholder="Ask a question answered by the PDF..."></textarea></label>
        <p class="form-hint">Only selectable PDF text is processed. Scanned/image-only documents are not supported because OCR is unavailable.</p>`,
      'ai-notes': `
        <label>Source material<textarea name="text" rows="8" maxlength="20000" required placeholder="Paste your textbook excerpt, lecture notes, or study material..."></textarea></label>`,
      'question-answering': `
        <label>Study material<textarea name="text" rows="5" maxlength="20000" required placeholder="Provide the material to use as the source for your answer..."></textarea></label>
        <label>Your question<textarea name="question" rows="3" maxlength="4000" required placeholder="What would you like answered?"></textarea></label>
        <label>Answer style<select name="style"><option value="detailed">Detailed</option><option value="short">Short</option><option value="explain">Explain step by step</option></select></label>`,
      'text-explainer': `
        <label>Text or concept to explain<textarea name="text" rows="7" maxlength="20000" required placeholder="Paste a difficult paragraph or describe a concept..."></textarea></label>`,
      'important-points': `
        <label>Source material<textarea name="text" rows="8" maxlength="20000" required placeholder="Paste the material to analyze for key facts and concepts..."></textarea></label>`
    };

    document.getElementById('toolModalContent').innerHTML = `
      <span class="tool-modal-icon">${icon(tool.icon)}</span>
      <span class="eyebrow">${escape(tool.category)} · AI LAB TOOL</span>
      <h2 id="toolModalTitle">${escape(tool.title)}</h2>
      <p class="tool-modal-description">${escape(tool.description)}</p>
      <form class="tool-preview-form ai-lab-tool-form" id="aiLabToolForm" data-ai-lab-tool-id="${escape(toolId)}">
        ${formFields[toolId]}
        <p class="form-feedback ai-lab-feedback" role="alert" hidden></p>
        <div class="ai-lab-loading" role="status" hidden><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Working with Gemini…</div>
        <div class="form-actions">
          <button class="primary-button" type="submit" data-ai-lab-submit>${icon('fa-wand-magic-sparkles')} ${toolId === 'pdf-understanding' ? 'Analyze document' : 'Generate with AI'}</button>
          <button class="secondary-button" type="button" data-action="close-modal">Close</button>
        </div>
        <div class="ai-lab-result" id="aiLabResult" hidden></div>
      </form>`;

    const modal = document.getElementById('toolModal');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    modal.querySelector('textarea, input[type="file"]')?.focus();
    if (toolId === 'pdf-understanding') {
      modal.querySelector('[name="task"]').addEventListener('change', (event) => {
        const question = modal.querySelector('.ai-lab-pdf-question');
        question.hidden = event.target.value !== 'question';
        modal.querySelector('[name="question"]').required = event.target.value === 'question';
      });
    }
  }

  function renderAiLabHistory(entries) {
    const list = document.getElementById('aiLabHistoryList');
    if (!list) return;
    list.replaceChildren();
    if (!window.getCurrentStudyBuddyUser?.()) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = 'Sign in to save and view your private AI Lab results.';
      list.appendChild(empty);
      return;
    }
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = 'No AI Lab results saved yet. Generated results will appear here.';
      list.appendChild(empty);
      return;
    }
    entries.forEach((entry) => {
      const item = document.createElement('div');
      item.className = 'ai-lab-history-item';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'ai-lab-history-open';
      open.dataset.aiLabHistoryId = entry.id;
      const title = document.createElement('strong');
      title.textContent = entry.title;
      const detail = document.createElement('span');
      const date = new Date(entry.created_at);
      detail.textContent = `${toolDetails[entry.tool_id]?.title || 'AI Lab tool'}${entry.document_name ? ` · ${entry.document_name}` : ''} · ${Number.isNaN(date.getTime()) ? '' : date.toLocaleString()}`;
      open.append(title, detail);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-action destructive-action ai-lab-history-delete';
      remove.dataset.action = 'delete-ai-lab-history';
      remove.dataset.historyId = entry.id;
      remove.setAttribute('aria-label', `Delete ${entry.title}`);
      remove.textContent = 'Delete';
      item.append(open, remove);
      list.appendChild(item);
    });
  }

  async function loadAiLabHistory() {
    const user = window.getCurrentStudyBuddyUser?.();
    const generation = ++aiLabHistoryGeneration;
    const accountId = user?.id ?? null;
    if (!user) {
      renderAiLabHistory([]);
      return;
    }
    const list = document.getElementById('aiLabHistoryList');
    if (list) {
      const loading = document.createElement('p');
      loading.className = 'history-empty';
      loading.textContent = 'Loading saved results…';
      list.replaceChildren(loading);
    }
    try {
      const response = await fetch('/api/study/ai-lab/history', { credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load AI Lab history.');
      if (generation !== aiLabHistoryGeneration || window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      renderAiLabHistory(data.history || []);
    } catch (error) {
      if (generation !== aiLabHistoryGeneration || window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      const historyList = document.getElementById('aiLabHistoryList');
      if (!historyList) return;
      const message = document.createElement('p');
      message.className = 'form-feedback';
      message.setAttribute('role', 'alert');
      message.textContent = error.message || 'Unable to load AI Lab history.';
      historyList.replaceChildren(message);
    }
  }

  function renderAiLabHistoryModal(entry) {
    modalReturnFocus = document.activeElement;
    lastAiLabResult = { title: entry.title, output: entry.output_text };
    const content = document.getElementById('toolModalContent');
    content.replaceChildren();
    const heading = document.createElement('span');
    heading.className = 'eyebrow';
    heading.textContent = 'SAVED AI LAB RESULT';
    const title = document.createElement('h2');
    title.id = 'toolModalTitle';
    title.textContent = entry.title;
    const description = document.createElement('p');
    description.className = 'tool-modal-description';
    description.textContent = `${toolDetails[entry.tool_id]?.title || 'AI Lab tool'}${entry.document_name ? ` · ${entry.document_name}` : ''}`;
    const output = document.createElement('pre');
    output.className = 'ai-lab-output';
    output.textContent = entry.output_text;
    const actions = document.createElement('div');
    actions.className = 'form-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary-button';
    copy.dataset.action = 'copy-ai-lab-result';
    copy.textContent = 'Copy result';
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'secondary-button';
    download.dataset.action = 'download-ai-lab-result';
    download.textContent = 'Download';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'primary-button';
    close.dataset.action = 'close-modal';
    close.textContent = 'Close';
    actions.append(copy, download, close);
    content.append(heading, title, description, output, actions);
    const modal = document.getElementById('toolModal');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    close.focus();
  }

  async function openAiLabHistoryEntry(historyId) {
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) return;
    try {
      const response = await fetch(`/api/study/ai-lab/history/${encodeURIComponent(historyId)}`, {
        credentials: 'same-origin'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load this result.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      renderAiLabHistoryModal(data.history);
    } catch (error) {
      showToast(error.message || 'Unable to load this result.', 'error');
    }
  }

  async function deleteAiLabHistoryEntry(historyId) {
    if (!window.getCurrentStudyBuddyUser?.() || !historyId) return;
    try {
      const response = await fetch(`/api/study/ai-lab/history/${encodeURIComponent(historyId)}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to delete this result.');
      await loadAiLabHistory();
      showToast('Saved AI Lab result deleted.', 'success');
    } catch (error) {
      showToast(error.message || 'Unable to delete this result.', 'error');
    }
  }

  function showAiLabFeedback(form, message) {
    const feedback = form.querySelector('.ai-lab-feedback');
    feedback.textContent = message;
    feedback.hidden = !message;
  }

  async function uploadAiLabPdf(form) {
    if (form.dataset.busy === 'true') return;
    if (!window.getCurrentStudyBuddyUser?.()) {
      showAiLabFeedback(form, 'Sign in to use AI Lab tools.');
      return;
    }
    const fileInput = form.querySelector('.ai-lab-pdf-file');
    const file = fileInput.files?.[0];
    if (!file) {
      showAiLabFeedback(form, 'Choose a PDF before uploading.');
      return;
    }
    if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf') || file.size > 5 * 1024 * 1024) {
      showAiLabFeedback(form, 'Choose a valid PDF file that is 5 MB or smaller.');
      fileInput.value = '';
      return;
    }

    const button = form.querySelector('[data-action="upload-ai-lab-pdf"]');
    const stateLabel = form.querySelector('.ai-lab-document-state');
    const body = new FormData();
    body.append('document', file);
    form.dataset.busy = 'true';
    button.disabled = true;
    button.textContent = 'Uploading PDF…';
    showAiLabFeedback(form, '');
    try {
      const response = await fetch('/api/study/ai-lab/documents', {
        method: 'POST',
        credentials: 'same-origin',
        body
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to process this PDF.');
      form.dataset.documentId = data.document.id;
      form.dataset.documentName = data.document.fileName;
      stateLabel.textContent = `${data.document.fileName} · ${data.document.characterCount.toLocaleString()} characters${data.document.truncated ? ' · text shortened to a safe processing limit' : ''}`;
      showToast('PDF text extracted. It will be available for 30 minutes in this server session.', 'success');
    } catch (error) {
      showAiLabFeedback(form, error.message || 'Unable to process this PDF.');
    } finally {
      form.dataset.busy = 'false';
      button.disabled = false;
      button.textContent = 'Upload PDF';
    }
  }

  async function generateAiLabQuiz(form) {
    if (form.dataset.busy === 'true') return;
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) {
      showAiLabFeedback(form, 'Sign in to generate and save quizzes.');
      return;
    }
    const fields = new FormData(form);
    const sourceType = String(fields.get('sourceType') || '');
    const body = {
      sourceType,
      questionCount: Number(fields.get('questionCount')),
      durationMinutes: Number(fields.get('durationMinutes')),
    };
    if (sourceType === 'topic') {
      body.topic = String(fields.get('topic') || '').trim();
      if (!body.topic) return showAiLabFeedback(form, 'Enter a topic for your quiz.');
    } else if (sourceType === 'document') {
      body.documentId = form.dataset.documentId || '';
      const topic = String(fields.get('documentTopic') || '').trim();
      if (topic) body.topic = topic;
      if (!body.documentId) return showAiLabFeedback(form, 'Upload a PDF before generating a document quiz.');
    } else if (sourceType === 'notes') {
      body.noteHistoryId = String(fields.get('noteHistoryId') || '');
      if (!body.noteHistoryId) return showAiLabFeedback(form, 'Choose saved AI Lab notes first.');
    } else if (sourceType === 'weak-concepts') {
      const topic = String(fields.get('weakTopic') || '').trim();
      if (topic) body.topic = topic;
    } else {
      return showAiLabFeedback(form, 'Choose a valid quiz source.');
    }

    const submit = form.querySelector('[data-ai-lab-submit]');
    const loading = form.querySelector('.ai-lab-loading');
    form.dataset.busy = 'true';
    submit.disabled = true;
    submit.textContent = 'Generating…';
    loading.hidden = false;
    showAiLabFeedback(form, '');
    try {
      const response = await fetch('/api/quizzes/generate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'The quiz could not be generated.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      renderQuizPlayer(form, data.quiz);
      showToast('Quiz generated and saved to your account.', 'success');
    } catch (error) {
      showAiLabFeedback(form, error.message || 'The quiz could not be generated. Try again.');
    } finally {
      form.dataset.busy = 'false';
      submit.disabled = false;
      submit.innerHTML = `${icon('fa-wand-magic-sparkles')} Generate quiz`;
      loading.hidden = true;
    }
  }

  function renderQuizPlayer(form, quiz) {
    if (activeQuizTimer) window.clearInterval(activeQuizTimer);
    activeQuizTimer = null;
    activeQuiz = quiz;
    form.dataset.quizId = quiz.id;
    form.dataset.quizSubmitted = 'false';
    const result = form.querySelector('#aiLabResult');
    result.replaceChildren();
    result.hidden = false;
    const title = document.createElement('h3');
    title.textContent = quiz.title;
    const detail = document.createElement('p');
    detail.className = 'form-hint';
    detail.textContent = `${quiz.topic} · ${quiz.questions.length} questions`;
    result.append(title, detail);

    if (quiz.durationMinutes > 0) {
      const timer = document.createElement('p');
      timer.className = 'quiz-timer';
      timer.setAttribute('role', 'status');
      result.appendChild(timer);
      let remaining = quiz.durationMinutes * 60;
      const updateTimer = () => {
        const minutes = Math.floor(remaining / 60);
        const seconds = remaining % 60;
        timer.textContent = `Time remaining: ${minutes}:${String(seconds).padStart(2, '0')}`;
        if (remaining <= 0) {
          window.clearInterval(activeQuizTimer);
          activeQuizTimer = null;
          submitGeneratedQuiz(form, true);
          return;
        }
        remaining -= 1;
      };
      updateTimer();
      activeQuizTimer = window.setInterval(updateTimer, 1000);
    }

    quiz.questions.forEach((question, questionIndex) => {
      const fieldset = document.createElement('fieldset');
      fieldset.className = 'generated-quiz-question';
      fieldset.dataset.questionId = question.id;
      const legend = document.createElement('legend');
      legend.textContent = `${questionIndex + 1}. ${question.question}`;
      fieldset.appendChild(legend);
      const options = document.createElement('div');
      options.className = 'generated-quiz-options';
      question.options.forEach((option, optionIndex) => {
        const label = document.createElement('label');
        label.className = 'generated-quiz-option';
        label.dataset.optionIndex = String(optionIndex);
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `quiz-${quiz.id}-${question.id}`;
        input.value = String(optionIndex);
        const text = document.createElement('span');
        text.textContent = option;
        label.append(input, text);
        options.appendChild(label);
      });
      fieldset.appendChild(options);
      result.appendChild(fieldset);
    });

    const actions = document.createElement('div');
    actions.className = 'form-actions';
    const submit = document.createElement('button');
    submit.type = 'button';
    submit.className = 'primary-button';
    submit.dataset.action = 'submit-generated-quiz';
    submit.textContent = 'Submit quiz';
    const history = document.createElement('button');
    history.type = 'button';
    history.className = 'secondary-button';
    history.dataset.action = 'load-quiz-attempts';
    history.textContent = 'View attempt history';
    actions.append(submit, history);
    result.appendChild(actions);
  }

  async function submitGeneratedQuiz(form, timerExpired = false) {
    const quizId = form?.dataset.quizId;
    if (!quizId || form.dataset.quizSubmitted === 'true' || form.dataset.busy === 'true') return;
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) return showAiLabFeedback(form, 'Sign in again before submitting this quiz.');
    const answers = [...form.querySelectorAll('.generated-quiz-question')].map((question) => {
      const selected = question.querySelector('input:checked');
      return {
        questionId: question.dataset.questionId,
        selectedIndex: selected ? Number(selected.value) : null,
      };
    });
    const submit = form.querySelector('[data-action="submit-generated-quiz"]');
    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Submitting…';
    }
    form.dataset.busy = 'true';
    try {
      const response = await fetch(`/api/quizzes/${encodeURIComponent(quizId)}/submit`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'The quiz could not be submitted.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      form.dataset.quizSubmitted = 'true';
      const attempt = data.attempt;
      const feedback = document.createElement('p');
      feedback.className = 'quiz-submit-feedback';
      feedback.setAttribute('role', 'status');
      feedback.textContent = `${timerExpired ? 'Time expired. ' : ''}Score: ${attempt.score} / ${attempt.total} (${attempt.percentage}%).`;
      form.querySelector('#aiLabResult').prepend(feedback);
      attempt.answers.forEach((answer) => {
        const question = [...form.querySelectorAll('.generated-quiz-question')]
          .find((item) => item.dataset.questionId === answer.questionId);
        if (!question) return;
        question.querySelectorAll('.generated-quiz-option').forEach((option) => {
          const index = Number(option.dataset.optionIndex);
          const input = option.querySelector('input');
          input.disabled = true;
          if (index === answer.correctIndex) option.classList.add('correct');
          if (index === answer.selectedIndex && !answer.isCorrect) option.classList.add('wrong');
        });
        const explanation = document.createElement('p');
        explanation.className = 'quiz-answer-explanation';
        explanation.textContent = `${answer.isCorrect ? 'Correct.' : 'Review this concept.'} ${answer.explanation}`;
        question.appendChild(explanation);
      });
      if (submit) {
        submit.textContent = 'Submitted';
        submit.disabled = true;
      }
      if (activeQuizTimer) window.clearInterval(activeQuizTimer);
      activeQuizTimer = null;
      await loadQuizAttempts(form, quizId);
      loadAcademicOverview();
    } catch (error) {
      showAiLabFeedback(form, error.message || 'The quiz could not be submitted.');
      if (submit) {
        submit.disabled = false;
        submit.textContent = 'Submit quiz';
      }
    } finally {
      form.dataset.busy = 'false';
    }
  }

  async function loadQuizAttempts(form, quizId) {
    try {
      const response = await fetch(`/api/quizzes/${encodeURIComponent(quizId)}/attempts`, {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load quiz attempts.');
      const previous = form.querySelector('.quiz-attempt-history');
      previous?.remove();
      const section = document.createElement('section');
      section.className = 'quiz-attempt-history';
      const heading = document.createElement('h4');
      heading.textContent = 'Attempt history';
      section.appendChild(heading);
      if (!data.attempts?.length) {
        const empty = document.createElement('p');
        empty.textContent = 'No submitted attempts yet.';
        section.appendChild(empty);
      } else {
        data.attempts.slice(0, 10).forEach((attempt, index) => {
          const item = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = `Attempt ${data.attempts.length - index}: ${attempt.score}/${attempt.total} (${attempt.percentage}%) · ${new Date(attempt.submittedAt).toLocaleString()}`;
          item.appendChild(summary);
          attempt.answers.forEach((answer) => {
            const explanation = document.createElement('p');
            explanation.textContent = `${answer.conceptTag}: ${answer.explanation}`;
            item.appendChild(explanation);
          });
          section.appendChild(item);
        });
      }
      const retake = document.createElement('button');
      retake.type = 'button';
      retake.className = 'secondary-button';
      retake.dataset.action = 'retake-quiz';
      retake.dataset.quizId = quizId;
      retake.textContent = 'Retake quiz';
      section.appendChild(retake);
      form.querySelector('#aiLabResult').appendChild(section);
    } catch (error) {
      showAiLabFeedback(form, error.message || 'Unable to load quiz attempts.');
    }
  }

  async function openExistingQuiz(quizId) {
    renderToolModal('quiz');
    const form = document.getElementById('aiLabToolForm');
    if (!form) return;
    form.dataset.busy = 'true';
    const loading = form.querySelector('.ai-lab-loading');
    loading.hidden = false;
    try {
      const response = await fetch(`/api/quizzes/${encodeURIComponent(quizId)}`, {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to open this quiz.');
      renderQuizPlayer(form, data.quiz);
      await loadQuizAttempts(form, quizId);
    } catch (error) {
      showAiLabFeedback(form, error.message || 'Unable to open this quiz.');
    } finally {
      form.dataset.busy = 'false';
      loading.hidden = true;
    }
  }

  async function generateAiLabTool(form) {
    if (form.dataset.busy === 'true') return;
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) {
      showAiLabFeedback(form, 'Sign in to use AI Lab tools and save your results.');
      return;
    }
    const toolId = form.dataset.aiLabToolId;
    if (toolId === 'quiz') {
      generateAiLabQuiz(form);
      return;
    }
    const fields = new FormData(form);
    const body = {};
    if (toolId === 'pdf-understanding') {
      body.documentId = form.dataset.documentId || '';
      body.task = fields.get('task');
      body.question = String(fields.get('question') || '').trim();
      if (!body.documentId) {
        showAiLabFeedback(form, 'Upload a PDF before analyzing it.');
        return;
      }
    } else if (toolId === 'question-answering') {
      body.text = String(fields.get('text') || '').trim();
      body.question = String(fields.get('question') || '').trim();
      body.style = fields.get('style');
    } else {
      body.text = String(fields.get('text') || '').trim();
      if (toolId === 'text-summarizer') body.style = fields.get('style');
    }
    if (toolId !== 'pdf-understanding' && !body.text) {
      showAiLabFeedback(form, toolId === 'question-answering' ? 'Provide study material and a question.' : 'Enter source material first.');
      return;
    }
    if (toolId === 'question-answering' && !body.question) {
      showAiLabFeedback(form, 'Enter the question you want answered.');
      return;
    }
    if (toolId === 'pdf-understanding' && body.task === 'question' && !body.question) {
      showAiLabFeedback(form, 'Enter a question about the uploaded PDF.');
      return;
    }

    const submit = form.querySelector('[data-ai-lab-submit]');
    const loading = form.querySelector('.ai-lab-loading');
    const result = form.querySelector('#aiLabResult');
    form.dataset.busy = 'true';
    submit.disabled = true;
    submit.textContent = 'Working…';
    loading.hidden = false;
    result.hidden = true;
    showAiLabFeedback(form, '');
    try {
      const response = await fetch(`/api/study/ai-lab/tools/${encodeURIComponent(toolId)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'The AI response could not be generated.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      lastAiLabResult = { title: data.title, output: data.output };
      result.replaceChildren();
      const title = document.createElement('h3');
      title.textContent = 'Generated result';
      const output = document.createElement('pre');
      output.className = 'ai-lab-output';
      output.textContent = data.output;
      const actions = document.createElement('div');
      actions.className = 'form-actions';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'secondary-button';
      copy.dataset.action = 'copy-ai-lab-result';
      copy.textContent = 'Copy result';
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'secondary-button';
      download.dataset.action = 'download-ai-lab-result';
      download.textContent = 'Download';
      actions.append(copy, download);
      result.append(title, output, actions);
      result.hidden = false;
      await loadAiLabHistory();
    } catch (error) {
      showAiLabFeedback(form, error.message || 'The AI response could not be generated. Try again.');
    } finally {
      form.dataset.busy = 'false';
      submit.disabled = false;
      submit.innerHTML = `${icon('fa-wand-magic-sparkles')} ${toolId === 'pdf-understanding' ? 'Analyze document' : 'Generate with AI'}`;
      loading.hidden = true;
    }
  }

  function renderToolModal(toolId) {
    const tool = toolDetails[toolId];
    if (!tool) return;
    if (aiLabToolIds.has(toolId)) {
      renderAiLabToolModal(toolId, tool);
      return;
    }
    modalReturnFocus = document.activeElement;
    const isDocumentTool = ['pdf-summary', 'pdf-chat', 'notes', 'pyq'].includes(toolId);
    const promptLabel = toolId === 'code' ? 'Code or question' : 'Topic or instructions';
    const fileField = isDocumentTool ? `
      <label class="file-drop modal-file-drop">${icon('fa-paperclip')}<strong>Select a file (optional)</strong><span class="tool-file-name">No file selected · preview only</span><input type="file" class="tool-file-input" accept="${toolId === 'pdf-chat' || toolId === 'pdf-summary' ? '.pdf,application/pdf,.txt,text/plain' : '.pdf,.txt,application/pdf,text/plain'}" /></label>` : '';
    document.getElementById('toolModalContent').innerHTML = `
      <span class="tool-modal-icon">${icon(tool.icon)}</span>
      <span class="eyebrow">${tool.category} TOOL · UI PREVIEW</span>
      <h2 id="toolModalTitle">${tool.title}</h2><p class="tool-modal-description">${tool.description}</p>
      <form class="tool-preview-form" id="toolPreviewForm" data-tool-title="${escape(tool.title)}">
        ${fileField}
        <label>${promptLabel}<textarea name="prompt" rows="4" maxlength="3000" placeholder="Add a topic or describe what you want to work on..."></textarea></label>
        ${toolId === 'quiz' || toolId === 'paper' ? `<div class="form-two-col"><label>Difficulty<select name="difficulty"><option>Any level</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></label><label>${toolId === 'paper' ? 'Total marks' : 'Question count'}<select name="count">${(toolId === 'paper' ? ['20 marks', '50 marks', '100 marks'] : ['5', '10', '15']).map((item) => `<option>${item}</option>`).join('')}</select></label></div>` : ''}
        ${toolId === 'paper' ? `<label>Question types<select name="questionTypes"><option>Mixed question types</option><option>Multiple choice</option><option>Short answer</option><option>Long answer</option></select></label>` : ''}
        <div class="preview-notice compact" role="note">${icon('fa-circle-info')}<span>This interface does not send files or generate results in Phase 2.</span></div>
        <div class="form-actions"><button class="primary-button" type="submit">${icon('fa-eye')} Preview tool state</button><button class="secondary-button" type="button" data-action="close-modal">Close</button></div>
      </form>`;
    const modal = document.getElementById('toolModal');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    modal.querySelector('textarea').focus();
  }

  function renderActivityModal(title) {
    const activities = {
      'Eye rest': { duration: 120, time: '2 minutes', icon: 'fa-eye', instruction: 'Look away from the screen and let your eyes rest. Choose a comfortable distant point to look at.' },
      'Gentle stretch': { duration: 300, time: '5 minutes', icon: 'fa-person-walking', instruction: 'If it feels comfortable, stand and gently move your shoulders and arms. Stop if anything feels uncomfortable.' },
      'Breathing pause': { duration: 60, time: '1 minute', icon: 'fa-wind', instruction: 'Take a quiet pause and breathe at a pace that feels comfortable to you.' }
    };
    const activity = activities[title];
    if (!activity) return;
    modalReturnFocus = document.activeElement;
    document.getElementById('toolModalContent').innerHTML = `
      <span class="tool-modal-icon wellness-modal-icon">${icon(activity.icon)}</span>
      <span class="eyebrow">OPTIONAL STUDY BREAK</span><h2 id="toolModalTitle">${escape(title)}</h2>
      <p class="tool-modal-description">${activity.time} · Take a break only if it feels right for you.</p>
      <div class="activity-demo-placeholder" role="img" aria-label="Demonstration preview not available">
        ${icon('fa-circle-play')}<strong>Activity preview</strong><span>Video demonstrations are not connected in this phase.</span>
      </div>
      <p class="activity-instruction">${escape(activity.instruction)}</p>
      <div class="activity-timer" id="activityTimer" aria-live="polite">${Math.floor(activity.duration / 60)}:${String(activity.duration % 60).padStart(2, '0')}</div>
      <div class="form-actions"><button class="primary-button" type="button" data-action="activity-start" data-duration="${activity.duration}">${icon('fa-play')} Start break</button><button class="secondary-button" type="button" data-action="close-modal">Close</button></div>`;
    const modal = document.getElementById('toolModal');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    modal.querySelector('[data-action="activity-start"]').focus();
  }

  function startActivity(button) {
    if (activityTimer) window.clearInterval(activityTimer);
    activitySecondsRemaining = Number(button.dataset.duration);
    button.disabled = true;
    button.textContent = 'Break in progress';
    const timer = document.getElementById('activityTimer');
    const updateTimer = () => {
      timer.textContent = `${Math.floor(activitySecondsRemaining / 60)}:${String(activitySecondsRemaining % 60).padStart(2, '0')}`;
      if (activitySecondsRemaining <= 0) {
        window.clearInterval(activityTimer);
        activityTimer = null;
        timer.textContent = 'Break complete';
        button.textContent = 'Completed';
        showToast('Break complete. Return to your study when you feel ready.', 'success');
        return;
      }
      activitySecondsRemaining -= 1;
    };
    updateTimer();
    activityTimer = window.setInterval(updateTimer, 1000);
  }

  function showToast(message, type = 'info') {
    const region = document.getElementById('toastRegion');
    const toast = document.createElement('div');
    const toastType = ['success', 'error', 'info'].includes(type) ? type : 'info';
    const toastIcon = toastType === 'success' ? 'fa-circle-check' : toastType === 'error' ? 'fa-circle-exclamation' : 'fa-circle-info';
    toast.className = `toast toast-${toastType}`;
    toast.innerHTML = `${icon(toastIcon)}<span>${escape(message)}</span><button type="button" aria-label="Dismiss notification">${icon('fa-xmark')}</button>`;
    region.appendChild(toast);
    const remove = () => toast.remove();
    toast.querySelector('button').addEventListener('click', remove);
    window.setTimeout(remove, 4200);
  }

  function closeModal() {
    const modal = document.getElementById('toolModal');
    if (activityTimer) window.clearInterval(activityTimer);
    activityTimer = null;
    if (activeQuizTimer) window.clearInterval(activeQuizTimer);
    activeQuizTimer = null;
    activeQuiz = null;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    modalReturnFocus?.focus?.();
    modalReturnFocus = null;
  }

  function closePopover(except = '') {
    const activePopover = except ? document.getElementById(except) : null;
    ['notificationPopover', 'profilePopover', 'searchResults'].forEach((id) => {
      if (id === except) return;
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    document.querySelectorAll('.topbar-popover-wrap > button').forEach((button) => {
      if (!activePopover || !button.closest('.topbar-popover-wrap')?.contains(activePopover)) {
        button.setAttribute('aria-expanded', 'false');
      }
    });
  }

  function updateAccountLabels(user = window.getCurrentStudyBuddyUser?.()) {
    const name = user?.name || 'Student account';
    const accountEmail = user?.email || 'Sign in to manage your account';
    const isSignedIn = Boolean(user);
    ['sidebarUserName', 'profileMenuName', 'settingsAccountName'].forEach((id) => {
      const element = document.getElementById(id);
      if (element) element.textContent = name;
    });
    ['sidebarUserEmail', 'profileMenuEmail', 'settingsAccountEmail'].forEach((id) => {
      const element = document.getElementById(id);
      if (element) element.textContent = isSignedIn ? accountEmail : 'Sign in to sync your work';
    });
    const greeting = document.getElementById('dashboardTitle');
    if (greeting) {
      greeting.innerHTML = `${isSignedIn ? `Welcome back, ${escape(name)}` : 'Welcome back'}<span class="welcome-mark">.</span>`;
    }
    document.querySelectorAll('.profile-avatar').forEach((avatar) => {
      avatar.textContent = isSignedIn ? name.trim().charAt(0).toUpperCase() : 'S';
    });
    const createdAt = document.getElementById('settingsAccountCreatedAt');
    if (createdAt) {
      createdAt.hidden = !user?.createdAt;
      createdAt.textContent = user?.createdAt ? `Account created ${user.createdAt}` : '';
    }
    const settingsAction = document.getElementById('settingsAccountAction');
    if (settingsAction) {
      settingsAction.dataset.action = isSignedIn ? 'edit-profile' : 'sign-in';
      settingsAction.textContent = isSignedIn ? 'Edit profile' : 'Sign in';
    }
    const profileForm = document.getElementById('profileForm');
    if (profileForm && !profileForm.dataset.editing) {
      profileForm.elements.name.value = user?.name || '';
      profileForm.elements.email.value = user?.email || '';
    }
    if (!isSignedIn && profileForm) {
      profileForm.hidden = true;
      delete profileForm.dataset.editing;
      document.getElementById('accountPreview').hidden = false;
    }
    const profileAction = document.querySelector('#profilePopover [data-action]');
    if (profileAction) {
      profileAction.dataset.action = isSignedIn ? 'sign-out' : 'sign-in';
      profileAction.innerHTML = `${icon(isSignedIn ? 'fa-arrow-right-from-bracket' : 'fa-arrow-right-to-bracket')} ${isSignedIn ? 'Sign out' : 'Sign in'}`;
    }
  }

  window.addEventListener('studybuddy:auth-change', (event) => {
    const user = event.detail?.user || null;
    updateAccountLabels(user);
    const accountId = user?.id ?? null;
    if (aiLabAccountId !== accountId) {
      aiLabAccountId = accountId;
      aiLabHistoryGeneration += 1;
      activeRoadmapId = null;
      const aiLabForm = document.getElementById('aiLabToolForm');
      if (aiLabForm) closeModal();
    }
    if (document.getElementById('view-aiLab')?.classList.contains('active')) {
      loadAiLabHistory();
    }
    if (document.getElementById('view-academic')?.classList.contains('active')) {
      loadAcademicOverview();
    }
    if (document.getElementById('view-roadmap')?.classList.contains('active')) {
      loadRoadmaps();
    }
  });
  window.addEventListener('studybuddy:toast', (event) => {
    const { message, type } = event.detail || {};
    if (message) showToast(message, type || 'info');
  });

  async function loadAcademicOverview() {
    const user = window.getCurrentStudyBuddyUser?.();
    const feedback = document.getElementById('academicFeedback');
    const dataPanel = document.getElementById('academicData');
    const empty = document.getElementById('academicEmpty');
    const historyPanel = document.getElementById('academicHistoryPanel');
    if (!feedback || !dataPanel || !empty || !historyPanel) return;
    if (!user) {
      feedback.textContent = 'Sign in to view your private academic results.';
      feedback.hidden = false;
      dataPanel.hidden = true;
      empty.hidden = true;
      historyPanel.hidden = true;
      return;
    }
    const accountId = user.id;
    feedback.textContent = 'Loading your saved academic results…';
    feedback.hidden = false;
    try {
      const response = await fetch('/api/academic/overview', { credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load your academic results.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      const overview = data.overview;
      document.getElementById('academicTotalTests').textContent = String(overview.totalTests);
      document.getElementById('academicAverageScore').textContent = overview.averageScore === null
        ? '—'
        : `${overview.averageScore}%`;
      document.getElementById('academicMasteredCount').textContent = String(overview.concepts.mastered.length);
      document.getElementById('academicWeakCount').textContent = String(overview.concepts.weak.length);
      feedback.hidden = true;
      empty.hidden = overview.hasData;
      dataPanel.hidden = !overview.hasData;
      historyPanel.hidden = !overview.hasData;
      if (!overview.hasData) return;
      renderAcademicTrend(overview.scoreTrend);
      renderAcademicTopics(overview.topicPerformance);
      renderAcademicConcepts(overview.concepts.weak, 'academicWeakConcepts', true);
      renderAcademicConcepts(
        [...overview.concepts.improving, ...overview.concepts.mastered],
        'academicMasteryConcepts',
        false
      );
      renderAcademicHistory(overview.recentTests);
    } catch (error) {
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      feedback.textContent = error.message || 'Unable to load your academic results.';
      feedback.hidden = false;
      dataPanel.hidden = true;
      historyPanel.hidden = true;
      empty.hidden = true;
    }
  }

  function renderAcademicTrend(trend) {
    const root = document.getElementById('academicTrendChart');
    const count = document.getElementById('academicTrendCount');
    root.replaceChildren();
    count.textContent = `${trend.length} recent attempt${trend.length === 1 ? '' : 's'}`;
    if (!trend.length) {
      root.textContent = 'No score trend is available yet.';
      return;
    }
    const width = 400;
    const height = 150;
    const padding = 18;
    const points = trend.map((item, index) => {
      const x = trend.length === 1
        ? width / 2
        : padding + index * ((width - padding * 2) / (trend.length - 1));
      const percentage = Math.max(0, Math.min(100, Number(item.percentage) || 0));
      const y = height - padding - percentage * ((height - padding * 2) / 100);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    root.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Recent quiz score percentages">
      <line x1="${padding}" y1="${padding}" x2="${width - padding}" y2="${padding}" class="academic-chart-grid"></line>
      <line x1="${padding}" y1="${height / 2}" x2="${width - padding}" y2="${height / 2}" class="academic-chart-grid"></line>
      <line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" class="academic-chart-grid"></line>
      <polyline points="${points}" class="academic-chart-line"></polyline>
      ${points.split(' ').map((point) => {
        const [x, y] = point.split(',');
        return `<circle cx="${x}" cy="${y}" r="4" class="academic-chart-point"></circle>`;
      }).join('')}
    </svg>
    <div class="academic-chart-labels"><span>Earlier</span><span>Latest</span></div>`;
  }

  function renderAcademicTopics(topics) {
    const root = document.getElementById('academicTopicPerformance');
    root.replaceChildren();
    if (!topics.length) {
      root.textContent = 'Subject performance will appear after a quiz attempt.';
      return;
    }
    topics.forEach((topic) => {
      const item = document.createElement('div');
      item.className = 'academic-bar-row';
      const header = document.createElement('div');
      header.className = 'academic-bar-heading';
      const title = document.createElement('strong');
      title.textContent = topic.topic;
      const score = document.createElement('span');
      score.textContent = `${topic.averageScore}% · ${topic.attempts} attempt${topic.attempts === 1 ? '' : 's'}`;
      const track = document.createElement('div');
      track.className = 'academic-bar-track';
      const fill = document.createElement('span');
      fill.style.width = `${Math.max(0, Math.min(100, topic.averageScore))}%`;
      track.appendChild(fill);
      header.append(title, score);
      item.append(header, track);
      root.appendChild(item);
    });
  }

  function renderAcademicConcepts(concepts, targetId, showPractice) {
    const root = document.getElementById(targetId);
    root.replaceChildren();
    if (!concepts.length) {
      root.textContent = showPractice
        ? 'No weak concepts yet. Your practice suggestions will use completed quiz results.'
        : 'Progressing and mastered concepts will appear here.';
      return;
    }
    concepts.forEach((concept) => {
      const item = document.createElement('div');
      item.className = 'academic-concept-item';
      const label = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = concept.concept;
      const detail = document.createElement('small');
      detail.textContent = `${concept.topic} · ${concept.accuracy}% accuracy · ${concept.status}`;
      label.append(title, detail);
      item.appendChild(label);
      if (showPractice) {
        const practice = document.createElement('button');
        practice.type = 'button';
        practice.className = 'text-action';
        practice.dataset.action = 'practice-suggested-concept';
        practice.dataset.concept = concept.concept;
        practice.textContent = 'Practice';
        item.appendChild(practice);
      }
      root.appendChild(item);
    });
  }

  function renderAcademicHistory(tests) {
    const body = document.getElementById('academicHistoryRows');
    body.replaceChildren();
    tests.forEach((test) => {
      const row = document.createElement('tr');
      const date = new Date(test.submittedAt);
      const values = [
        test.title,
        test.subject,
        Number.isNaN(date.getTime()) ? test.submittedAt : date.toLocaleString(),
        `${test.score} / ${test.total}`,
        `${test.percentage}%`,
      ];
      values.forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      const actionCell = document.createElement('td');
      const retake = document.createElement('button');
      retake.type = 'button';
      retake.className = 'text-action';
      retake.dataset.action = 'retake-quiz';
      retake.dataset.quizId = test.quizId;
      retake.textContent = 'Retake';
      actionCell.appendChild(retake);
      row.appendChild(actionCell);
      body.appendChild(row);
    });
  }

  async function generateRoadmap(form) {
    if (form.dataset.busy === 'true') return;
    const user = window.getCurrentStudyBuddyUser?.();
    const feedback = document.getElementById('roadmapFeedback');
    if (!user) {
      feedback.textContent = 'Sign in to generate and save a personal roadmap.';
      feedback.hidden = false;
      return;
    }
    const accountId = user.id;
    const body = Object.fromEntries(new FormData(form).entries());
    body.skill = String(body.skill || '').trim();
    const button = document.getElementById('roadmapGenerateButton');
    const loading = document.getElementById('roadmapLoading');
    form.dataset.busy = 'true';
    button.disabled = true;
    loading.hidden = false;
    feedback.hidden = true;
    try {
      const response = await fetch('/api/roadmaps/generate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to generate your roadmap.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      await loadRoadmaps();
      await loadRoadmap(data.roadmap.id);
      showToast('Your roadmap was generated and saved.', 'success');
    } catch (error) {
      if (window.getCurrentStudyBuddyUser?.()?.id === accountId) {
        feedback.textContent = error.message || 'Unable to generate your roadmap.';
        feedback.hidden = false;
      }
    } finally {
      form.dataset.busy = 'false';
      button.disabled = false;
      loading.hidden = true;
    }
  }

  async function loadRoadmaps() {
    const root = document.getElementById('roadmapList');
    if (!root) return;
    const user = window.getCurrentStudyBuddyUser?.();
    if (!user) {
      root.textContent = 'Sign in to view your saved learning paths.';
      document.getElementById('roadmapDetail').innerHTML = emptyState('fa-lock', 'Private to your account', 'Sign in to view saved modules and progress.');
      document.getElementById('roadmapSuggestions').hidden = true;
      return;
    }
    const accountId = user.id;
    root.textContent = 'Loading saved roadmaps…';
    try {
      const response = await fetch('/api/roadmaps', { credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load saved roadmaps.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      renderRoadmapList(data.roadmaps || []);
      if (data.roadmaps?.length) {
        const selected = data.roadmaps.find((item) => item.id === activeRoadmapId) || data.roadmaps[0];
        await loadRoadmap(selected.id);
      } else {
        activeRoadmapId = null;
        document.getElementById('roadmapDetail').innerHTML = emptyState('fa-route', 'No saved roadmaps yet', 'Generate a learning roadmap to create your first persistent plan.');
        document.getElementById('roadmapSuggestions').hidden = true;
      }
    } catch (error) {
      root.textContent = error.message || 'Unable to load saved roadmaps.';
    }
  }

  function renderRoadmapList(roadmaps) {
    const root = document.getElementById('roadmapList');
    root.replaceChildren();
    if (!roadmaps.length) {
      root.textContent = 'No saved roadmaps yet.';
      return;
    }
    roadmaps.forEach((roadmap) => {
      const card = document.createElement('div');
      card.className = 'roadmap-list-item';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'roadmap-list-open';
      open.dataset.action = 'open-roadmap';
      open.dataset.roadmapId = roadmap.id;
      const title = document.createElement('strong');
      title.textContent = roadmap.skill;
      const detail = document.createElement('small');
      detail.textContent = `${roadmap.duration} · ${roadmap.completedTopics}/${roadmap.topicCount} topics complete`;
      const progress = document.createElement('progress');
      progress.max = 100;
      progress.value = roadmap.progressPercent;
      progress.setAttribute('aria-label', `${roadmap.skill} progress`);
      open.append(title, detail, progress);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-action destructive-action';
      remove.dataset.action = 'delete-roadmap';
      remove.dataset.roadmapId = roadmap.id;
      remove.textContent = 'Delete';
      card.append(open, remove);
      root.appendChild(card);
    });
  }

  async function loadRoadmap(roadmapId) {
    const user = window.getCurrentStudyBuddyUser?.();
    if (!user) return;
    const accountId = user.id;
    const detail = document.getElementById('roadmapDetail');
    detail.textContent = 'Loading roadmap…';
    try {
      const response = await fetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}`, {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to open this roadmap.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      activeRoadmapId = roadmapId;
      renderRoadmapDetail(data.roadmap);
      await loadRoadmapSuggestions(roadmapId);
    } catch (error) {
      detail.textContent = error.message || 'Unable to open this roadmap.';
    }
  }

  function renderRoadmapDetail(roadmap) {
    const root = document.getElementById('roadmapDetail');
    const modules = roadmap.modules.map((module) => `
      <details class="roadmap-module" ${module.order === 1 ? 'open' : ''}>
        <summary><span>Week ${module.week}: ${escape(module.title)}</span><small>${module.progressPercent}% complete</small></summary>
        <p>${escape(module.objective)}</p>
        ${module.topics.map((topic) => `
          <div class="roadmap-topic">
            <div class="roadmap-topic-copy"><strong>${escape(topic.title)}</strong><p>${escape(topic.description)}</p><small>${topic.estimatedMinutes} minutes</small>
              ${topic.resources.map((resource) => `<a class="resource-badge" href="${escape(resource.url)}" target="_blank" rel="noopener noreferrer">${escape(resource.label)}</a>`).join('')}
            </div>
            <label class="roadmap-topic-status">Status<select data-roadmap-topic-status="true" data-roadmap-id="${escape(roadmap.id)}" data-topic-id="${escape(topic.id)}" data-previous-value="${escape(topic.status)}">
              <option value="not_started" ${topic.status === 'not_started' ? 'selected' : ''}>Not started</option>
              <option value="in_progress" ${topic.status === 'in_progress' ? 'selected' : ''}>In progress</option>
              <option value="completed" ${topic.status === 'completed' ? 'selected' : ''}>Completed</option>
            </select></label>
          </div>`).join('')}
      </details>`).join('');
    root.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">ROADMAP DETAIL</span><h2>${escape(roadmap.title)}</h2><p>${escape(roadmap.currentLevel)} · ${escape(roadmap.goal)} · ${escape(roadmap.duration)}</p></div>
        <button class="text-action destructive-action" type="button" data-action="delete-roadmap" data-roadmap-id="${escape(roadmap.id)}">Delete roadmap</button></div>
      <div class="roadmap-progress-summary"><span>${roadmap.progressPercent}% complete</span><progress max="100" value="${roadmap.progressPercent}" aria-label="Overall roadmap progress"></progress></div>
      ${modules || '<p>No modules are available for this roadmap.</p>'}`;
  }

  async function loadRoadmapSuggestions(roadmapId) {
    const root = document.getElementById('roadmapSuggestions');
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    root.innerHTML = '<div class="section-heading"><div><span class="eyebrow">ADAPTIVE PRACTICE</span><h2>Suggestions from your quiz results</h2></div></div><p>Loading suggestions…</p>';
    try {
      const response = await fetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}/adaptive-suggestions`, {
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to load practice suggestions.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      root.replaceChildren();
      const heading = document.createElement('div');
      heading.className = 'section-heading';
      heading.innerHTML = '<div><span class="eyebrow">ADAPTIVE PRACTICE</span><h2>Suggestions from your quiz results</h2></div>';
      root.appendChild(heading);
      if (!data.suggestions?.length) {
        const message = document.createElement('p');
        message.textContent = 'No weak concepts currently match topics in this roadmap.';
        root.appendChild(message);
        return;
      }
      data.suggestions.forEach((suggestion) => {
        const item = document.createElement('div');
        item.className = 'roadmap-suggestion';
        const copy = document.createElement('p');
        copy.textContent = `${suggestion.concept} → ${suggestion.roadmapTopic}. ${suggestion.reason}`;
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'secondary-button';
        action.dataset.action = 'practice-suggested-concept';
        action.dataset.concept = suggestion.concept;
        action.textContent = 'Practice this concept';
        item.append(copy, action);
        root.appendChild(item);
      });
    } catch (error) {
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      root.textContent = error.message || 'Unable to load practice suggestions.';
    }
  }

  async function updateRoadmapTopic(select) {
    const { roadmapId, topicId } = select.dataset;
    if (!roadmapId || !topicId) return;
    const accountId = window.getCurrentStudyBuddyUser?.()?.id;
    if (!accountId) return;
    const previousValue = select.dataset.previousValue || select.value;
    select.disabled = true;
    try {
      const response = await fetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}/topics/${encodeURIComponent(topicId)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: select.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to update topic progress.');
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      select.dataset.previousValue = select.value;
      renderRoadmapDetail(data.roadmap);
      const roadmaps = await fetchRoadmapList();
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      renderRoadmapList(roadmaps);
      await loadRoadmapSuggestions(roadmapId);
    } catch (error) {
      if (window.getCurrentStudyBuddyUser?.()?.id !== accountId) return;
      select.value = previousValue;
      showToast(error.message || 'Unable to update topic progress.', 'error');
    } finally {
      select.disabled = false;
    }
  }

  async function fetchRoadmapList() {
    const response = await fetch('/api/roadmaps', { credentials: 'same-origin' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || 'Unable to refresh roadmaps.');
    return data.roadmaps || [];
  }

  async function deleteRoadmap(roadmapId) {
    try {
      const response = await fetch(`/api/roadmaps/${encodeURIComponent(roadmapId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || 'Unable to delete this roadmap.');
      if (activeRoadmapId === roadmapId) activeRoadmapId = null;
      await loadRoadmaps();
      showToast('Roadmap deleted.', 'success');
    } catch (error) {
      showToast(error.message || 'Unable to delete this roadmap.', 'error');
    }
  }

  function renderResumePreview(form) {
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    if (!name) {
      showToast('Add your name to preview the resume.', 'info');
      return;
    }
    const value = (key) => escape(String(data.get(key) || '').trim());
    const skills = String(data.get('skills') || '').split(',').map((skill) => skill.trim()).filter(Boolean);
    const preview = document.getElementById('resumeRender');
    preview.innerHTML = `
      <h2>${value('name')}</h2>${value('email') ? `<p class="resume-email">${value('email')}</p>` : ''}
      ${value('summary') ? `<section><h3>Profile</h3><p>${value('summary')}</p></section>` : ''}
      ${value('education') ? `<section><h3>Education</h3><p>${value('education')}</p></section>` : ''}
      ${skills.length ? `<section><h3>Skills</h3><ul class="resume-skills">${skills.map((skill) => `<li>${escape(skill)}</li>`).join('')}</ul></section>` : ''}
      ${value('experience') ? `<section><h3>Projects &amp; experience</h3><p>${value('experience').replace(/\n/g, '<br>')}</p></section>` : ''}
      ${value('certifications') ? `<section><h3>Certifications</h3><p>${value('certifications')}</p></section>` : ''}
      ${value('achievements') ? `<section><h3>Achievements</h3><p>${value('achievements')}</p></section>` : ''}`;
    preview.hidden = false;
    document.querySelector('.resume-placeholder').hidden = true;
    showToast('Local resume preview updated. Your details have not been saved.', 'success');
  }

  function saveSettings(form) {
    const settings = {
      reminders: form.elements.reminders.checked,
      updates: form.elements.updates.checked,
      reduceMotion: form.elements.reduceMotion.checked,
      aiStyle: form.elements.aiStyle.value
    };
    localStorage.setItem('studybuddy_preferences', JSON.stringify(settings));
    document.documentElement.classList.toggle('reduce-motion', settings.reduceMotion);
    showToast('Workspace preferences saved in this browser.', 'success');
  }

  async function saveProfile(form) {
    const feedback = document.getElementById('profileFeedback');
    const submitButton = form.querySelector('button[type="submit"]');
    feedback.textContent = '';
    submitButton.disabled = true;

    try {
      const response = await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.elements.name.value.trim(),
          email: form.elements.email.value.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to update your profile.');
      if (!data.user) throw new Error('The server did not return the updated profile.');

      window.setCurrentStudyBuddyUser?.(data.user);
      form.hidden = true;
      delete form.dataset.editing;
      document.getElementById('accountPreview').hidden = false;
      showToast('Your profile has been updated.', 'success');
    } catch (error) {
      feedback.textContent = error.message || 'Unable to update your profile. Please try again.';
    } finally {
      submitButton.disabled = false;
    }
  }

  function loadSettings() {
    const raw = localStorage.getItem('studybuddy_preferences');
    if (!raw) return;
    let settings;
    try {
      settings = JSON.parse(raw);
    } catch (error) {
      console.error('Unable to read workspace preferences:', error);
      return;
    }
    const form = document.getElementById('preferencesForm');
    if (!form) return;
    ['reminders', 'updates', 'reduceMotion'].forEach((key) => {
      form.elements[key].checked = Boolean(settings[key]);
    });
    form.elements.aiStyle.value = settings.aiStyle || 'balanced';
    document.documentElement.classList.toggle('reduce-motion', Boolean(settings.reduceMotion));
  }

  function showSearchResults(query) {
    const results = document.getElementById('searchResults');
    const value = query.trim().toLowerCase();
    if (!value) {
      results.hidden = true;
      return;
    }
    const pages = Object.entries({
      dashboard: 'Dashboard', chat: 'Simple Chat', aiLab: 'AI Lab', academic: 'Academic Tracker',
      roadmap: 'Skill Roadmap', wellness: 'Health & Wellness', career: 'Career Studio',
      revision: 'Revision Planner', settings: 'Settings'
    }).filter(([, label]) => label.toLowerCase().includes(value))
      .map(([id, label]) => ({ id, label, type: 'Page' }));
    const tools = Object.values(toolDetails).filter((tool) => `${tool.title} ${tool.description}`.toLowerCase().includes(value))
      .map((tool) => ({ id: Object.keys(toolDetails).find((key) => toolDetails[key] === tool), label: tool.title, type: 'Tool' }));
    const matches = [...pages, ...tools].slice(0, 7);
    results.innerHTML = matches.length
      ? matches.map((item) => `<button type="button" class="search-result" ${item.type === 'Page' ? `data-go-view="${item.id}"` : `data-tool-id="${item.id}"`}><span>${escape(item.label)}</span><small>${item.type}</small></button>`).join('')
      : `<p class="search-no-results">No matching pages or tools.</p>`;
    results.hidden = false;
  }

  renderDashboard();
  renderAiLab();
  renderAcademic();
  renderRoadmap();
  renderWellness();
  renderCareer();
  renderSettings();
  loadSettings();
  updateAccountLabels();

  const accountButton = document.getElementById('openAuthBtn');
  if (accountButton) {
    new MutationObserver(() => updateAccountLabels()).observe(accountButton, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const viewButton = target.closest('[data-go-view], [data-view]');
    if (viewButton && viewButton.dataset.view) {
      switchView(viewButton.dataset.view);
      closePopover();
      document.getElementById('sidebar')?.classList.remove('mobile-open');
      document.getElementById('mobileMenuBtn')?.setAttribute('aria-expanded', 'false');
      document.getElementById('sidebarScrim').hidden = true;
    } else if (viewButton && viewButton.dataset.goView) {
      switchView(viewButton.dataset.goView);
      closePopover();
      document.getElementById('sidebar')?.classList.remove('mobile-open');
      document.getElementById('mobileMenuBtn')?.setAttribute('aria-expanded', 'false');
      document.getElementById('sidebarScrim').hidden = true;
    }
    if (
      viewButton &&
      (viewButton.dataset.view === 'aiLab' || viewButton.dataset.goView === 'aiLab')
    ) {
      loadAiLabHistory();
    }
    const destinationView = viewButton?.dataset.view || viewButton?.dataset.goView;
    if (destinationView === 'academic') loadAcademicOverview();
    if (destinationView === 'roadmap') loadRoadmaps();

    const promptButton = target.closest('[data-prompt]');
    if (promptButton) {
      switchView('chat');
      const input = document.getElementById('studyPromptInput');
      input.value = promptButton.dataset.prompt;
      input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    const toolButton = target.closest('[data-tool-id]');
    if (toolButton) {
      closePopover();
      renderToolModal(toolButton.dataset.toolId);
    }
    const historyButton = target.closest('[data-ai-lab-history-id]');
    if (historyButton) openAiLabHistoryEntry(historyButton.dataset.aiLabHistoryId);

    const messageAction = target.closest('[data-message-action]')?.dataset.messageAction;
    if (messageAction === 'copy') {
      const content = target.closest('.msg-bubble')?.querySelector('.message-content')?.cloneNode(true);
      content?.querySelectorAll('.code-block-toolbar').forEach((toolbar) => toolbar.remove());
      const message = content?.innerText || '';
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(message)
          .then(() => showToast('Response copied to clipboard.', 'success'))
          .catch(() => showToast('Clipboard access is unavailable in this browser.'));
      } else {
        showToast('Clipboard access is unavailable in this browser.');
      }
    } else if (messageAction === 'copy-code') {
      const code = target.closest('.code-block')?.querySelector('pre code')?.textContent || '';
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(code)
          .then(() => showToast('Code copied to clipboard.', 'success'))
          .catch(() => showToast('Clipboard access is unavailable in this browser.'));
      } else {
        showToast('Clipboard access is unavailable in this browser.');
      }
    } else if (messageAction === 'regenerate') {
      window.regenerateStudyResponse?.(target.closest('[data-message-action]')?.dataset.messageId);
    } else if (messageAction === 'retry') {
      const button = target.closest('[data-message-action]');
      window.retryStudyMessage?.(button.dataset.retryPrompt, button.dataset.requestId);
    } else if (messageAction === 'retry-regenerate') {
      const button = target.closest('[data-message-action]');
      window.regenerateStudyResponse?.(button.dataset.messageId);
    }

    const action = target.closest('[data-action]')?.dataset.action;
    if (action === 'upload-notes') {
      switchView('chat');
      document.getElementById('notesFileInput').click();
    } else if (action === 'sign-in') {
      closePopover();
      if (typeof handleAuthBtnClick === 'function') openAuthModal('login');
    } else if (action === 'sign-out') {
      closePopover();
      handleAuthBtnClick();
    } else if (action === 'edit-profile') {
      const form = document.getElementById('profileForm');
      const user = window.getCurrentStudyBuddyUser?.();
      if (form && user) {
        form.elements.name.value = user.name;
        form.elements.email.value = user.email;
        document.getElementById('profileFeedback').textContent = '';
        form.dataset.editing = 'true';
        form.hidden = false;
        document.getElementById('accountPreview').hidden = true;
        form.elements.name.focus();
      }
    } else if (action === 'cancel-profile-edit') {
      const form = document.getElementById('profileForm');
      if (form) {
        form.hidden = true;
        delete form.dataset.editing;
        document.getElementById('accountPreview').hidden = false;
        document.getElementById('profileFeedback').textContent = '';
      }
    } else if (action === 'close-modal') {
      closeModal();
    } else if (action === 'submit-generated-quiz') {
      submitGeneratedQuiz(target.closest('#aiLabToolForm'));
    } else if (action === 'load-quiz-attempts') {
      const form = target.closest('#aiLabToolForm');
      if (form?.dataset.quizId) loadQuizAttempts(form, form.dataset.quizId);
    } else if (action === 'retake-quiz') {
      const button = target.closest('[data-action="retake-quiz"]');
      if (button?.dataset.quizId) openExistingQuiz(button.dataset.quizId);
    } else if (action === 'refresh-academic') {
      loadAcademicOverview();
    } else if (action === 'practice-weak-concepts' || action === 'practice-suggested-concept') {
      const concept = target.closest('[data-action="practice-suggested-concept"]')?.dataset.concept || '';
      switchView('aiLab');
      renderToolModal('quiz');
      const form = document.getElementById('aiLabToolForm');
      if (form) {
        form.elements.sourceType.value = 'weak-concepts';
        form.elements.weakTopic.value = concept;
        form.elements.sourceType.dispatchEvent(new Event('change'));
      }
    } else if (action === 'refresh-roadmaps') {
      loadRoadmaps();
    } else if (action === 'open-roadmap') {
      const button = target.closest('[data-action="open-roadmap"]');
      if (button?.dataset.roadmapId) loadRoadmap(button.dataset.roadmapId);
    } else if (action === 'delete-roadmap') {
      const button = target.closest('[data-action="delete-roadmap"]');
      if (button?.dataset.roadmapId && confirm('Delete this saved roadmap and its progress?')) {
        deleteRoadmap(button.dataset.roadmapId);
      }
    } else if (action === 'upload-ai-lab-pdf') {
      const form = target.closest('#toolModal')?.querySelector('#aiLabToolForm');
      if (form) uploadAiLabPdf(form);
    } else if (action === 'refresh-ai-lab-history') {
      loadAiLabHistory();
    } else if (action === 'delete-ai-lab-history') {
      const button = target.closest('[data-action="delete-ai-lab-history"]');
      if (button && confirm('Delete this saved AI Lab result?')) {
        deleteAiLabHistoryEntry(button.dataset.historyId);
      }
    } else if (action === 'copy-ai-lab-result') {
      if (!lastAiLabResult) return;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(lastAiLabResult.output)
          .then(() => showToast('AI Lab result copied.', 'success'))
          .catch(() => showToast('Clipboard access is unavailable in this browser.'));
      } else {
        showToast('Clipboard access is unavailable in this browser.');
      }
    } else if (action === 'download-ai-lab-result') {
      if (!lastAiLabResult) return;
      const file = new Blob([lastAiLabResult.output], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${lastAiLabResult.title.replace(/[^a-z0-9-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80) || 'ai-lab-result'}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (action === 'privacy-info') {
      showToast('Account and privacy controls are provided by the existing sign-in service. More data controls will be added in a later phase.');
    } else if (action === 'clear-preferences') {
      if (confirm('Clear workspace preferences saved in this browser?')) {
        localStorage.removeItem('studybuddy_preferences');
        document.getElementById('preferencesForm').reset();
        document.documentElement.classList.remove('reduce-motion');
        showToast('Saved workspace preferences cleared.', 'success');
      }
    }

    const skillButton = target.closest('[data-skill]');
    if (skillButton) {
      document.querySelector('#roadmapForm [name="skill"]').value = skillButton.dataset.skill;
      document.querySelector('#roadmapForm [name="currentLevel"]').focus();
    }

    const activity = target.closest('[data-activity]');
    if (activity) {
      renderActivityModal(activity.dataset.activity);
    }

    if (target.closest('[data-action="activity-start"]')) {
      startActivity(target.closest('[data-action="activity-start"]'));
    }

    if (target.closest('#mobileMenuBtn')) {
      const sidebar = document.getElementById('sidebar');
      const isOpen = sidebar.classList.toggle('mobile-open');
      target.closest('#mobileMenuBtn').setAttribute('aria-expanded', String(isOpen));
      document.getElementById('sidebarScrim').hidden = !isOpen;
    } else if (target.closest('#sidebarScrim')) {
      document.getElementById('sidebar').classList.remove('mobile-open');
      document.getElementById('mobileMenuBtn').setAttribute('aria-expanded', 'false');
      document.getElementById('sidebarScrim').hidden = true;
    }

    const notificationButton = target.closest('#notificationBtn');
    if (notificationButton) {
      const popover = document.getElementById('notificationPopover');
      const open = popover.hidden;
      closePopover(open ? 'notificationPopover' : '');
      popover.hidden = !open;
      notificationButton.setAttribute('aria-expanded', String(open));
    }

    if (target.closest('#sidebarProfileBtn')) {
      if (window.getCurrentStudyBuddyUser?.()) {
        handleAuthBtnClick();
      } else {
        openAuthModal('login');
      }
    } else if (target.closest('#profileMenuBtn')) {
      const popover = document.getElementById('profilePopover');
      const open = popover.hidden;
      closePopover(open ? 'profilePopover' : '');
      popover.hidden = !open;
      document.getElementById('profileMenuBtn').setAttribute('aria-expanded', String(open));
    }

    const careerTab = target.closest('[data-career-mode]');
    if (careerTab) {
      const mode = careerTab.dataset.careerMode;
      document.querySelectorAll('.career-tab').forEach((tab) => {
        const selected = tab === careerTab;
        tab.classList.toggle('active', selected);
        tab.setAttribute('aria-selected', String(selected));
      });
      document.querySelectorAll('.career-mode').forEach((panel) => {
        const selected = panel.id === `career-${mode}`;
        panel.hidden = !selected;
        panel.classList.toggle('active', selected);
      });
    }
  });

  document.getElementById('notificationPopover')?.addEventListener('click', (event) => event.stopPropagation());

  document.getElementById('globalSearchInput').addEventListener('input', (event) => {
    showSearchResults(event.target.value);
    const query = event.target.value.trim().toLowerCase();
    if (document.getElementById('view-aiLab').classList.contains('active')) {
      let visible = 0;
      document.querySelectorAll('.tool-card').forEach((card) => {
        const match = !query || card.dataset.searchable.includes(query);
        card.hidden = !match;
        if (match) visible += 1;
      });
      document.getElementById('toolSearchEmpty').hidden = visible > 0;
    }
  });

  document.getElementById('globalSearchInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const firstResult = document.querySelector('#searchResults [data-go-view], #searchResults [data-tool-id]');
      if (firstResult) firstResult.click();
    }
    if (event.key === 'Escape') {
      event.target.value = '';
      showSearchResults('');
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      document.getElementById('globalSearchInput').focus();
    }
    if (event.key === 'Escape') {
      closeModal();
      closePopover();
      if (document.getElementById('authModal').style.display === 'flex') closeAuthModal();
      document.getElementById('sidebar').classList.remove('mobile-open');
      document.getElementById('mobileMenuBtn').setAttribute('aria-expanded', 'false');
      document.getElementById('sidebarScrim').hidden = true;
    }
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.topbar-popover-wrap, .global-search')) closePopover();
    if (event.target === document.getElementById('toolModal')) closeModal();
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;

    if (form.id === 'aiLabToolForm') {
      event.preventDefault();
      generateAiLabTool(form);
    } else if (form.id === 'toolPreviewForm') {
      event.preventDefault();
      const title = form.dataset.toolTitle;
      showToast(`${title} is a preview and does not send files or generate a result.`);
    } else if (form.id === 'roadmapForm') {
      event.preventDefault();
      if (!form.reportValidity()) return;
      generateRoadmap(form);
    } else if (form.id === 'moodForm') {
      event.preventDefault();
      const selectedMood = new FormData(form).get('mood');
      if (!selectedMood) {
        showToast('Choose a mood or skip the check-in.', 'info');
        return;
      }
      document.getElementById('moodConfirmation').hidden = false;
      document.getElementById('moodConfirmation').textContent = 'Thanks for checking in. This response is only held in this page session.';
      showToast('Check-in acknowledged for this session only.', 'success');
      form.reset();
    } else if (form.id === 'resumeForm') {
      event.preventDefault();
      if (!form.reportValidity()) return;
      renderResumePreview(form);
    } else if (form.id === 'resumeAnalysisForm') {
      event.preventDefault();
      showToast('Resume analysis is not connected yet. Your selected file stays in this browser.');
    } else if (form.id === 'preferencesForm') {
      event.preventDefault();
      saveSettings(form);
    } else if (form.id === 'profileForm') {
      event.preventDefault();
      saveProfile(form);
    }
  });

  document.addEventListener('change', (event) => {
    if (event.target.matches('[data-roadmap-topic-status]')) {
      updateRoadmapTopic(event.target);
    }

    if (event.target.id === 'resumeFileInput') {
      const file = event.target.files[0];
      const name = document.getElementById('resumeFileName');
      if (!file) {
        name.textContent = 'PDF only · maximum 10 MB';
        return;
      }
      if (file.type !== 'application/pdf' || file.size > 10 * 1024 * 1024) {
        event.target.value = '';
        name.textContent = 'PDF only · maximum 10 MB';
        showToast('Choose a PDF file smaller than 10 MB.', 'info');
        return;
      }
      name.textContent = `${file.name} · selected locally`;
    }

    if (event.target.matches('.tool-file-input')) {
      const file = event.target.files[0];
      const label = event.target.closest('.file-drop').querySelector('.tool-file-name');
      if (file) label.textContent = `${file.name} · selected locally, not uploaded`;
    }

    if (event.target.matches('.ai-lab-pdf-file')) {
      const form = event.target.closest('#aiLabToolForm');
      const file = event.target.files[0];
      const label = form.querySelector('.ai-lab-document-state');
      delete form.dataset.documentId;
      delete form.dataset.documentName;
      if (!file) {
        label.textContent = 'Text-based PDF only · maximum 5 MB';
        return;
      }
      if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf') || file.size > 5 * 1024 * 1024) {
        event.target.value = '';
        label.textContent = 'Text-based PDF only · maximum 5 MB';
        showAiLabFeedback(form, 'Choose a PDF file with a valid PDF content type that is 5 MB or smaller.');
        return;
      }
      label.textContent = `${file.name} · selected locally`;
      showAiLabFeedback(form, '');
    }
  });

  document.getElementById('resumeForm').addEventListener('reset', () => {
    window.setTimeout(() => {
      document.getElementById('resumeRender').hidden = true;
      document.querySelector('.resume-placeholder').hidden = false;
    });
  });

  document.getElementById('moodForm').addEventListener('reset', () => {
    document.getElementById('moodConfirmation').hidden = true;
  });

  const searchResults = document.createElement('div');
  searchResults.id = 'searchResults';
  searchResults.className = 'topbar-popover search-results';
  searchResults.hidden = true;
  document.querySelector('.global-search').appendChild(searchResults);
})();
