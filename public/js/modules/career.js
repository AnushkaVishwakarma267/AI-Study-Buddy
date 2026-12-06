(() => {
  const byId = (id) => document.getElementById(id);
  const state = { initialized: false, documents: [], draftId: null };
  const draftFields = [
    'fullName', 'email', 'phone', 'location', 'headline', 'summary',
    'experience', 'education', 'skills', 'projects',
  ];

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    byId('careerAnalyzeForm').addEventListener('submit', analyzeResume);
    byId('resumeSaveDraft').addEventListener('click', saveDraft);
    byId('resumePreviewBtn').addEventListener('click', renderPreview);
    byId('resumeExportBtn').addEventListener('click', copyResume);
    byId('resumeMarkdownExportBtn').addEventListener('click', exportMarkdown);
    byId('resumePrintBtn').addEventListener('click', printResume);
    byId('resumeDraftSelect').addEventListener('change', loadSelectedDraft);
    byId('resumeDraftSelect').addEventListener('change', () => {
      state.draftId = byId('resumeDraftSelect').value || null;
    });
    document.querySelectorAll('#view-career input, #view-career textarea').forEach((input) =>
      input.addEventListener('input', renderPreview)
    );
    renderPreview();
  }

  async function start() {
    initialize();
    try {
      const [documentsResponse, analysesResponse, draftsResponse] = await Promise.all([
        window.apiFetch('/api/documents'),
        window.apiFetch('/api/career/analyses'),
        window.apiFetch('/api/career/drafts'),
      ]);
      const [documentsData, analysesData, draftsData] = await Promise.all([
        documentsResponse.json(), analysesResponse.json(), draftsResponse.json(),
      ]);
      if (!documentsResponse.ok || !analysesResponse.ok || !draftsResponse.ok) {
        throw new Error('Could not load career workspace data.');
      }
      state.documents = documentsData.documents.filter((item) => item.mime_type === 'application/pdf');
      renderDocumentSelect();
      renderAnalysisHistory(analysesData.analyses);
      renderDraftSelect(draftsData.drafts);
    } catch (error) {
      showFeedback(error.message || 'Could not load career workspace data.', 'careerFeedback', 'error');
    }
  }

  async function analyzeResume(event) {
    event.preventDefault();
    const file = byId('careerResumeUpload').files[0];
    const documentId = byId('careerResumeSelect').value;
    if ((!file && !documentId) || (file && documentId)) {
      showFeedback('Choose one saved PDF resume or upload one PDF resume.', 'careerFeedback', 'error');
      return;
    }
    const form = new FormData();
    form.append('jobDescription', byId('careerJobDescription').value);
    if (file) form.append('resume', file);
    else form.append('documentId', documentId);

    showFeedback('Analyzing your resume and job description...', 'careerFeedback', 'loading');
    try {
      const response = await window.apiFetch('/api/career/analyze', { method: 'POST', body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Resume analysis failed.');
      renderAnalysis(data.analysis);
      showFeedback('Analysis saved to your account.', 'careerFeedback', 'success');
      byId('careerResumeUpload').value = '';
      await start();
    } catch (error) {
      showFeedback(error.message || 'Resume analysis failed.', 'careerFeedback', 'error');
    }
  }

  async function saveDraft() {
    let fields;
    try {
      fields = readDraftFields();
    } catch (error) {
      showFeedback(error.message, 'resumeDraftFeedback', 'error');
      return;
    }
    const body = {
      title: byId('resumeDraftTitle').value.trim() || 'Resume draft',
      fields,
    };
    const url = state.draftId
      ? `/api/career/drafts/${encodeURIComponent(state.draftId)}`
      : '/api/career/drafts';
    const method = state.draftId ? 'PUT' : 'POST';
    try {
      const response = await window.apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save this draft.');
      state.draftId = String(data.draft.id);
      await loadDrafts();
      select.value = state.draftId;
      showFeedback('Resume draft saved.', 'resumeDraftFeedback', 'success');
    } catch (error) {
      showFeedback(error.message || 'Could not save this draft.', 'resumeDraftFeedback', 'error');
    }
  }

  async function loadDrafts() {
    const response = await window.apiFetch('/api/career/drafts');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load saved drafts.');
    renderDraftSelect(data.drafts);
  }

  async function loadSelectedDraft() {
    const id = byId('resumeDraftSelect').value;
    state.draftId = id || null;
    if (!id) {
      clearDraftFields();
      renderPreview();
      return;
    }
    try {
      const response = await window.apiFetch(`/api/career/drafts/${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this draft.');
      applyDraftFields(data.draft.fields);
      byId('resumeDraftTitle').value = data.draft.title;
      renderPreview();
    } catch (error) {
      showFeedback(error.message || 'Could not load this draft.', 'resumeDraftFeedback', 'error');
    }
  }

  function readDraftFields() {
    const parseList = (id, label) => {
      const value = byId(id).value.trim();
      if (!value) return [];
      try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed)) throw new Error();
        return parsed;
      } catch {
        throw new Error(`${label} must be a valid JSON array.`);
      }
    };
    return {
      fullName: byId('resumeFullName').value,
      email: byId('resumeEmail').value,
      phone: byId('resumePhone').value,
      location: byId('resumeLocation').value,
      headline: byId('resumeHeadline').value,
      summary: byId('resumeSummary').value,
      skills: byId('resumeSkills').value.split('\n').map((item) => item.trim()).filter(Boolean),
      experience: parseList('resumeExperienceJson', 'Experience'),
      education: parseList('resumeEducationJson', 'Education'),
      projects: parseList('resumeProjectsJson', 'Projects'),
    };
  }

  function applyDraftFields(fields) {
    byId('resumeFullName').value = fields.fullName || '';
    byId('resumeEmail').value = fields.email || '';
    byId('resumePhone').value = fields.phone || '';
    byId('resumeLocation').value = fields.location || '';
    byId('resumeHeadline').value = fields.headline || '';
    byId('resumeSummary').value = fields.summary || '';
    byId('resumeSkills').value = (fields.skills || []).join('\n');
    byId('resumeExperienceJson').value = JSON.stringify(fields.experience || [], null, 2);
    byId('resumeEducationJson').value = JSON.stringify(fields.education || [], null, 2);
    byId('resumeProjectsJson').value = JSON.stringify(fields.projects || [], null, 2);
  }

  function clearDraftFields() {
    byId('resumeDraftTitle').value = 'Resume draft';
    applyDraftFields({
      fullName: '', email: '', phone: '', location: '', headline: '', summary: '',
      experience: [], education: [], skills: [], projects: [],
    });
  }

  function renderPreview() {
    const root = byId('resumePreview');
    root.replaceChildren();
    let fields;
    try {
      fields = readDraftFields();
    } catch {
      root.textContent = 'Fix the structured JSON fields to preview your resume.';
      return;
    }
    const name = document.createElement('h2');
    name.textContent = fields.fullName || 'Your name';
    root.appendChild(name);
    appendText(root, fields.headline);
    appendText(root, [fields.email, fields.phone, fields.location].filter(Boolean).join(' · '));
    appendSection(root, 'Summary', fields.summary);
    appendList(root, 'Skills', fields.skills);
    appendEntries(root, 'Experience', fields.experience, (item) =>
      [item.role, item.company, item.location, item.startDate, item.endDate, ...(item.bullets || [])]
    );
    appendEntries(root, 'Education', fields.education, (item) =>
      [item.degree, item.institution, item.year, item.details]
    );
    appendEntries(root, 'Projects', fields.projects, (item) =>
      [item.name, item.description, ...(item.technologies || []), item.url]
    );
  }

  function appendEntries(root, title, entries, toLines) {
    if (!entries.length) return;
    const heading = document.createElement('h3');
    heading.textContent = title;
    root.appendChild(heading);
    entries.forEach((entry) => {
      const container = document.createElement('div');
      container.className = 'resume-preview-entry';
      toLines(entry).filter(Boolean).forEach((line) => appendText(container, String(line)));
      root.appendChild(container);
    });
  }

  function appendSection(root, title, value) {
    if (!value) return;
    const heading = document.createElement('h3');
    heading.textContent = title;
    root.appendChild(heading);
    appendText(root, value);
  }

  function appendText(root, value) {
    if (!value) return;
    const paragraph = document.createElement('p');
    paragraph.textContent = value;
    root.appendChild(paragraph);
  }

  async function copyResume() {
    let fields;
    try {
      fields = readDraftFields();
    } catch (error) {
      showFeedback(error.message, 'resumeDraftFeedback', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(toPlainText(fields));
      showFeedback('Resume text copied.', 'resumeDraftFeedback', 'success');
    } catch {
      showFeedback('Clipboard access is unavailable in this browser.', 'resumeDraftFeedback', 'error');
    }
  }

  function exportMarkdown() {
    let fields;
    try {
      fields = readDraftFields();
    } catch (error) {
      showFeedback(error.message, 'resumeDraftFeedback', 'error');
      return;
    }
    const blob = new Blob([toMarkdown(fields)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'resume.md';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showFeedback('Markdown resume exported.', 'resumeDraftFeedback', 'success');
  }

  function printResume() {
    renderPreview();
    window.switchView?.('career');
    document.body.classList.add('printing-resume');
    window.print();
    window.setTimeout(() => document.body.classList.remove('printing-resume'), 1000);
  }

  function toPlainText(fields) {
    const lines = [
      fields.fullName, fields.headline,
      [fields.email, fields.phone, fields.location].filter(Boolean).join(' | '),
      fields.summary ? `SUMMARY\n${fields.summary}` : '',
      fields.skills.length ? `SKILLS\n${fields.skills.join(', ')}` : '',
      ...fields.experience.map((item) =>
        `EXPERIENCE\n${[item.role, item.company, item.location, item.startDate, item.endDate, ...(item.bullets || [])].filter(Boolean).join('\n')}`),
      ...fields.education.map((item) =>
        `EDUCATION\n${[item.degree, item.institution, item.year, item.details].filter(Boolean).join('\n')}`),
      ...fields.projects.map((item) =>
        `PROJECTS\n${[item.name, item.description, ...(item.technologies || []), item.url].filter(Boolean).join('\n')}`),
    ];
    return lines.filter(Boolean).join('\n\n');
  }

  function toMarkdown(fields) {
    const lines = [
      `# ${fields.fullName || 'Resume'}`,
      fields.headline,
      [fields.email, fields.phone, fields.location].filter(Boolean).join(' · '),
      fields.summary ? `## Summary\n${fields.summary}` : '',
      fields.skills.length ? `## Skills\n${fields.skills.map((skill) => `- ${skill}`).join('\n')}` : '',
      ...fields.experience.map((item) =>
        `## ${[item.role, item.company].filter(Boolean).join(' — ')}\n${[item.location, item.startDate, item.endDate].filter(Boolean).join(' · ')}\n${(item.bullets || []).map((bullet) => `- ${bullet}`).join('\n')}`),
      ...fields.education.map((item) =>
        `## ${[item.degree, item.institution].filter(Boolean).join(' — ')}\n${[item.year, item.details].filter(Boolean).join(' · ')}`),
      ...fields.projects.map((item) =>
        `## ${item.name}\n${item.description}\n${(item.technologies || []).map((technology) => `- ${technology}`).join('\n')}\n${item.url}`),
    ];
    return lines.filter(Boolean).join('\n\n');
  }

  function renderDocumentSelect() {
    const select = byId('careerResumeSelect');
    select.replaceChildren(option('', state.documents.length ? 'Choose a saved PDF' : 'No saved PDFs'));
    state.documents.forEach((item) => {
      const pageCount = item.page_count ? `${item.page_count} pages` : 'Page count unavailable';
      select.appendChild(option(String(item.id), `${item.original_name} · ${pageCount}`));
    });
  }

  function renderDraftSelect(drafts) {
    const select = byId('resumeDraftSelect');
    const selected = state.draftId;
    select.replaceChildren(option('', 'New draft'));
    drafts.forEach((draft) => {
      const item = option(String(draft.id), draft.title);
      item.dataset.title = draft.title;
      select.appendChild(item);
    });
    select.value = drafts.some((draft) => String(draft.id) === selected) ? selected : '';
  }

  function renderAnalysisHistory(items) {
    const root = byId('careerAnalysisHistory');
    root.replaceChildren();
    if (!items.length) {
      root.textContent = 'No resume analyses saved yet.';
      return;
    }
    items.forEach((item) => {
      const row = document.createElement('p');
      row.className = 'phaseb-list-item';
      row.textContent = `${item.fileName} · ${formatDate(item.createdAt)} · AI Compatibility Estimate: ${item.output.ats_compatibility_estimate}%`;
      root.appendChild(row);
    });
  }

  function renderAnalysis(analysis) {
    const root = byId('careerAnalysisResult');
    root.replaceChildren();
    const heading = document.createElement('h2');
    heading.textContent = `AI Compatibility Estimate: ${analysis.output.ats_compatibility_estimate}%`;
    root.appendChild(heading);
    appendList(root, 'Formatting issues', analysis.output.formatting_issues);
    appendList(root, 'Missing keywords', analysis.output.missing_keywords);
    appendList(root, 'Skill gaps', analysis.output.skill_gaps);
    appendList(root, 'Improvement suggestions', analysis.output.improvement_suggestions);
    appendEntries(root, 'Resume-grounded bullet rewrites', analysis.output.rewritten_bullets, (entry) =>
      [entry.original_bullet, entry.rewritten_bullet, `Evidence: ${entry.source_evidence}`]
    );
    appendSection(root, 'Tailored cover letter', analysis.output.tailored_cover_letter);
    appendList(root, 'Resume evidence used in the cover letter', analysis.output.cover_letter_evidence);
    appendEntries(root, 'Mock viva practice', analysis.output.mock_viva, (entry) =>
      [entry.question, `Intent: ${entry.intent}`, ...(entry.sample_talking_points || [])]
    );
    appendSection(root, 'Important note', analysis.output.disclaimer);
  }

  function appendList(root, title, values) {
    if (!values.length) return;
    const heading = document.createElement('h3');
    heading.textContent = title;
    const list = document.createElement('ul');
    values.forEach((value) => {
      const item = document.createElement('li');
      item.textContent = value;
      list.appendChild(item);
    });
    root.append(heading, list);
  }

  function showFeedback(message, id, kind) {
    const feedback = byId(id);
    feedback.textContent = message;
    feedback.className = `ai-lab-feedback${message ? ` is-${kind}` : ''}`;
  }

  function option(value, text) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = text;
    return item;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
  }

  function reset() {
    state.documents = [];
    state.draftId = null;
    byId('careerAnalyzeForm').reset();
    byId('careerAnalysisResult').replaceChildren();
    byId('careerAnalysisHistory').textContent = 'Sign in to view saved analyses.';
    byId('resumeDraftSelect').replaceChildren(option('', 'New draft'));
    byId('resumeDraftTitle').value = 'Resume draft';
    clearDraftFields();
    renderPreview();
    showFeedback('', 'careerFeedback', 'status');
    showFeedback('', 'resumeDraftFeedback', 'status');
  }

  window.CareerModule = { initialize, reset, start };
})();
