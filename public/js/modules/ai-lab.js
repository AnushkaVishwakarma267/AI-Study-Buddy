(function () {
  const toolLabels = {
    'summarize-text': 'Text Summary',
    'summarize-pdf': 'PDF Summary',
    'pdf-chat': 'PDF Chat',
    'generate-notes': 'Study Notes',
    'generate-flashcards': 'Flashcards',
    'generate-question-paper': 'Question Paper',
    'analyze-pyq': 'PYQ Analyzer',
    'generate-quiz': 'Quiz Generator',
  };
  const state = {
    initialized: false,
    busy: false,
    activeTool: 'summarize-text',
    documents: [],
    selectedDocumentId: '',
    history: [],
    decks: [],
    quizzes: [],
    activeDeck: null,
    activeQuiz: null,
    quizAttempts: [],
    quizAnswers: {},
    quizQuestionIndex: 0,
    quizSubmitted: false,
    quizTimer: null,
    quizSecondsLeft: 0,
    currentCardIndex: 0,
    cardFlipped: false,
    currentResult: null,
  };
  const elements = {};

  function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    Object.assign(elements, {
      fileInput: document.getElementById('aiLabFileInput'),
      documentSelect: document.getElementById('aiLabDocumentSelect'),
      documentList: document.getElementById('aiLabDocumentList'),
      historyList: document.getElementById('aiLabHistoryList'),
      feedback: document.getElementById('aiLabFeedback'),
      resultPanel: document.getElementById('aiLabResultPanel'),
      resultTitle: document.getElementById('aiLabResultTitle'),
      sourceBadges: document.getElementById('aiLabSourceBadges'),
      resultContent: document.getElementById('aiLabResultContent'),
      copyButton: document.getElementById('aiLabCopyBtn'),
      markdownButton: document.getElementById('aiLabMarkdownBtn'),
      textButton: document.getElementById('aiLabTextBtn'),
      printButton: document.getElementById('aiLabPrintBtn'),
      flashcardStudyPanel: document.getElementById('flashcardStudyPanel'),
      savedDeckSelect: document.getElementById('aiLabSavedDeckSelect'),
      flashcard: document.getElementById('aiLabFlashcard'),
      flashcardFaceLabel: document.getElementById('aiLabFlashcardFaceLabel'),
      flashcardText: document.getElementById('aiLabFlashcardFaceText'),
      cardPosition: document.getElementById('aiLabCardPosition'),
      deckProgressLabel: document.getElementById('aiLabDeckProgressLabel'),
      deckCounts: document.getElementById('aiLabDeckCounts'),
      deckProgressBar: document.getElementById('aiLabDeckProgressBar'),
      pyqDocuments: document.getElementById('aiLabPyqDocuments'),
      quizSourceType: document.getElementById('aiLabQuizSourceType'),
      quizTopicField: document.getElementById('aiLabQuizTopicField'),
      quizNotesField: document.getElementById('aiLabQuizNotesField'),
      quizWeakField: document.getElementById('aiLabQuizWeakField'),
      quizDocumentHint: document.getElementById('aiLabQuizDocumentHint'),
      quizNotes: document.getElementById('aiLabQuizNotes'),
      quizMode: document.getElementById('aiLabQuizMode'),
      quizDurationField: document.getElementById('aiLabQuizDurationField'),
      savedQuizSelect: document.getElementById('aiLabSavedQuizSelect'),
      quizPlayer: document.getElementById('aiLabQuizPlayer'),
      quizTitle: document.getElementById('aiLabQuizTitle'),
      quizProgress: document.getElementById('aiLabQuizProgress'),
      quizTimer: document.getElementById('aiLabQuizTimer'),
      quizContent: document.getElementById('aiLabQuizContent'),
      quizAttempts: document.getElementById('aiLabQuizAttempts'),
      quizPrevious: document.getElementById('aiLabQuizPrevious'),
      quizNext: document.getElementById('aiLabQuizNext'),
      quizSubmit: document.getElementById('aiLabQuizSubmit'),
      quizRetake: document.getElementById('aiLabQuizRetake'),
    });

    elements.fileInput.addEventListener('change', uploadDocument);
    elements.documentSelect.addEventListener('change', () => {
      state.selectedDocumentId = elements.documentSelect.value;
      renderDocuments();
      updateQuizSourceFields();
    });
    document.querySelectorAll('.ai-lab-tool-tab').forEach((button) => {
      button.addEventListener('click', () => setActiveTool(button.dataset.aiTool));
    });
    document.querySelectorAll('[data-ai-form]').forEach((form) => {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        runTool(form.dataset.aiForm);
      });
    });
    elements.documentList.addEventListener('click', handleDocumentAction);
    elements.historyList.addEventListener('click', handleHistoryAction);
    elements.copyButton.addEventListener('click', copyResult);
    elements.markdownButton.addEventListener('click', () => downloadResult('md'));
    elements.textButton.addEventListener('click', () => downloadResult('txt'));
    elements.printButton.addEventListener('click', printQuestionPaper);
    elements.savedDeckSelect.addEventListener('change', () => loadDeck(elements.savedDeckSelect.value));
    elements.quizSourceType.addEventListener('change', updateQuizSourceFields);
    elements.quizMode.addEventListener('change', updateQuizSourceFields);
    elements.savedQuizSelect.addEventListener('change', () => loadQuiz(elements.savedQuizSelect.value));
    elements.quizPrevious.addEventListener('click', () => showQuizQuestion(state.quizQuestionIndex - 1));
    elements.quizNext.addEventListener('click', () => showQuizQuestion(state.quizQuestionIndex + 1));
    elements.quizSubmit.addEventListener('click', () => submitQuiz());
    elements.quizRetake.addEventListener('click', () => loadQuiz(state.activeQuiz?.id));
    elements.flashcard.addEventListener('click', flipCard);
    elements.flashcard.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        flipCard();
      } else if (event.key === 'ArrowLeft') {
        showCard(state.currentCardIndex - 1);
      } else if (event.key === 'ArrowRight') {
        showCard(state.currentCardIndex + 1);
      }
    });
    document.getElementById('aiLabPreviousCard').addEventListener('click', () => {
      showCard(state.currentCardIndex - 1);
    });
    document.getElementById('aiLabNextCard').addEventListener('click', () => {
      showCard(state.currentCardIndex + 1);
    });
    document.querySelectorAll('[data-card-status]').forEach((button) => {
      button.addEventListener('click', () => updateCardStatus(button.dataset.cardStatus));
    });
    renderDocuments();
    renderHistory();
    renderQuizNotes();
    renderQuizList();
    updateQuizSourceFields();
  }

  async function start() {
    initialize();
    if (!window.getAuthToken || !window.getAuthToken()) {
      reset();
      return;
    }

    clearFeedback();
    try {
      const [documentsResponse, historyResponse, decksResponse, quizzesResponse] = await Promise.all([
        window.apiFetch('/api/documents'),
        window.apiFetch('/api/ai-lab/history'),
        window.apiFetch('/api/ai-lab/flashcards'),
        window.apiFetch('/api/quizzes'),
      ]);
      const [documentsData, historyData, decksData, quizzesData] = await Promise.all([
        documentsResponse.json(),
        historyResponse.json(),
        decksResponse.json(),
        quizzesResponse.json(),
      ]);
      if (!documentsResponse.ok) {
        throw new Error(documentsData.error || 'Could not load your document library.');
      }
      if (!historyResponse.ok) {
        throw new Error(historyData.error || 'Could not load AI Lab history.');
      }
      if (!decksResponse.ok) {
        throw new Error(decksData.error || 'Could not load saved flashcard decks.');
      }
      if (!quizzesResponse.ok) {
        throw new Error(quizzesData.error || 'Could not load saved quizzes.');
      }
      state.documents = documentsData.documents || [];
      state.history = historyData.history || [];
      state.decks = decksData.decks || [];
      state.quizzes = quizzesData.quizzes || [];
      if (!state.documents.some((documentItem) => String(documentItem.id) === state.selectedDocumentId)) {
        state.selectedDocumentId = '';
      }
      renderDocuments();
      renderHistory();
      renderDecks();
      renderQuizNotes();
      renderQuizList();
      updateQuizSourceFields();
      if (state.decks.length) await loadDeck(state.decks[0].id);
      if (state.quizzes.length && !state.activeQuiz) {
        elements.quizPlayer.hidden = true;
      }
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  }

  function reset() {
    state.documents = [];
    state.selectedDocumentId = '';
    state.history = [];
    state.decks = [];
    state.quizzes = [];
    state.activeDeck = null;
    state.activeQuiz = null;
    state.quizAttempts = [];
    state.quizAnswers = {};
    state.quizQuestionIndex = 0;
    state.quizSubmitted = false;
    clearQuizTimer();
    state.currentCardIndex = 0;
    state.cardFlipped = false;
    state.currentResult = null;
    state.busy = false;
    document.getElementById('aiLabTextInput').value = '';
    document.getElementById('aiLabQuestionInput').value = '';
    document.getElementById('aiLabFlashcardText').value = '';
    document.getElementById('aiLabFlashcardTopic').value = '';
    document.getElementById('aiLabPaperText').value = '';
    document.getElementById('aiLabPyqText').value = '';
    document.getElementById('aiLabQuizTopic').value = '';
    document.getElementById('aiLabQuizWeakTopic').value = '';
    document.querySelectorAll('.ai-lab-tool-tab, [data-ai-form] button, .ai-lab-document-action, .ai-lab-document-delete, .ai-lab-history-item').forEach((element) => {
      if ('disabled' in element) element.disabled = false;
      element.classList.remove('is-busy');
    });
    if (elements.documentList) renderDocuments();
    if (elements.historyList) renderHistory();
    if (elements.savedDeckSelect) renderDecks();
    if (elements.savedQuizSelect) renderQuizList();
    if (elements.feedback) clearFeedback();
    if (elements.resultPanel) elements.resultPanel.hidden = true;
    if (elements.flashcardStudyPanel) elements.flashcardStudyPanel.hidden = true;
    if (elements.quizPlayer) elements.quizPlayer.hidden = true;
  }

  function setActiveTool(toolType) {
    if (!toolLabels[toolType]) return;
    state.activeTool = toolType;
    document.querySelectorAll('.ai-lab-tool-tab').forEach((button) => {
      const active = button.dataset.aiTool === toolType;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('[data-ai-form]').forEach((form) => {
      const active = form.dataset.aiForm === toolType;
      form.classList.toggle('active', active);
      form.hidden = !active;
    });
    clearFeedback();
  }

  async function uploadDocument() {
    const file = elements.fileInput.files?.[0];
    if (!file) return;
    elements.fileInput.value = '';
    if (!window.getAuthToken()) {
      window.openAuthModal?.('login');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showFeedback('Files must be 10 MB or smaller.', 'error');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    setBusy(true, 'Uploading and extracting document text…');
    try {
      const response = await window.apiFetch('/api/documents/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not upload this document.');
      await refreshDocuments(data.document.id);
      showFeedback('Document added to My Document Library.', 'success');
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function refreshDocuments(selectId = state.selectedDocumentId) {
    const response = await window.apiFetch('/api/documents');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh your document library.');
    state.documents = data.documents || [];
    state.selectedDocumentId = state.documents.some(
      (documentItem) => String(documentItem.id) === String(selectId)
    ) ? String(selectId) : '';
    renderDocuments();
  }

  async function handleDocumentAction(event) {
    const button = event.target.closest('[data-document-action]');
    if (!button) return;
    const documentId = button.dataset.documentId;
    if (button.dataset.documentAction === 'select') {
      state.selectedDocumentId = documentId;
      renderDocuments();
      return;
    }
    if (!window.confirm('Delete this document from your library? This also removes its linked AI Lab history and chat references.')) {
      return;
    }

    setBusy(true, 'Deleting document…');
    try {
      const response = await window.apiFetch(`/api/documents/${encodeURIComponent(documentId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Could not delete this document.');
      }
      if (state.selectedDocumentId === documentId) state.selectedDocumentId = '';
      await Promise.all([refreshDocuments(), refreshHistory()]);
      state.currentResult = null;
      elements.resultPanel.hidden = true;
      showFeedback('Document deleted.', 'success');
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runTool(toolType) {
    if (state.busy) return;
    if (!window.getAuthToken()) {
      window.openAuthModal?.('login');
      return;
    }
    if (toolType === 'generate-quiz') {
      await generateQuiz();
      return;
    }

    const body = {};
    const selected = getSelectedDocument();
    if (toolType === 'summarize-text') {
      body.text = document.getElementById('aiLabTextInput').value.trim();
      if (!body.text) {
        showFeedback('Enter text to summarize.', 'error');
        return;
      }

    } else if (toolType === 'generate-flashcards') {
      body.sourceText = document.getElementById('aiLabFlashcardText').value.trim();
      body.topic = document.getElementById('aiLabFlashcardTopic').value.trim();
      body.cardType = document.getElementById('aiLabCardType').value;
      body.count = Number(document.getElementById('aiLabCardCount').value);
      if (selected) body.documentId = selected.id;
      if (!selected && !body.sourceText && !body.topic) {
        showFeedback('Choose a document, paste study text, or enter a topic.', 'error');
        return;
      }
      if (!Number.isInteger(body.count) || body.count < 1 || body.count > 50) {
        showFeedback('Choose between 1 and 50 flashcards.', 'error');
        return;
      }
    } else if (toolType === 'generate-question-paper') {
      body.subject = document.getElementById('aiLabPaperSubject').value.trim();
      body.topic = document.getElementById('aiLabPaperTopic').value.trim();
      body.sourceText = document.getElementById('aiLabPaperText').value.trim();
      body.totalMarks = Number(document.getElementById('aiLabPaperMarks').value);
      body.durationMinutes = Number(document.getElementById('aiLabPaperDuration').value);
      body.questionCount = Number(document.getElementById('aiLabPaperQuestions').value);
      body.sectionCount = Number(document.getElementById('aiLabPaperSections').value);
      body.includeAnswerKey = document.getElementById('aiLabAnswerKey').checked;
      if (selected) body.documentId = selected.id;
      if (!selected && !body.sourceText && !body.topic) {
        showFeedback('Choose a document, paste source material, or enter topics.', 'error');
        return;
      }
      if (!body.subject || body.totalMarks < 10 || body.totalMarks > 300 ||
          body.durationMinutes < 10 || body.durationMinutes > 240 ||
          body.questionCount < 1 || body.questionCount > 60 ||
          body.sectionCount < 1 || body.sectionCount > 6 ||
          body.sectionCount > body.questionCount) {
        showFeedback('Review the subject, marks, duration, question count, and section count.', 'error');
        return;
      }
    } else if (toolType === 'analyze-pyq') {
      const documentIds = Array.from(elements.pyqDocuments.selectedOptions)
        .map((option) => Number(option.value));
      if (documentIds.length) body.documentIds = documentIds;
      body.sourceText = document.getElementById('aiLabPyqText').value.trim();
      if (!body.documentIds.length && !body.sourceText) {
        showFeedback('Select past-paper documents or paste past-paper text.', 'error');
        return;
      }
    } else {
      if (!selected) {
        showFeedback('Choose a document from My Document Library first.', 'error');
        return;
      }
      body.documentId = selected.id;
      if (['summarize-pdf', 'pdf-chat'].includes(toolType) && selected.mime_type !== 'application/pdf') {
        showFeedback('Select a PDF document for this tool.', 'error');
        return;
      }
      if (toolType === 'pdf-chat') {
        body.question = document.getElementById('aiLabQuestionInput').value.trim();
        if (!body.question) {
          showFeedback('Enter a question about the selected document.', 'error');
          return;
        }
      }
    }

    setBusy(true, `${toolLabels[toolType]} is being prepared…`);
    elements.resultPanel.hidden = true;
    try {
      const response = await window.apiFetch(`/api/ai-lab/${toolType}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The AI Lab request could not be completed.');
      state.currentResult = {
        id: data.historyId,
        toolType: data.toolType,
        output: data.output,
        source: data.source,
        deckId: data.deckId,
      };
      renderResult(state.currentResult);
      if (toolType === 'generate-flashcards' && data.deckId) {
        await refreshDecks();
        await loadDeck(data.deckId);
      }
      await refreshHistory();
      showFeedback(toolType === 'generate-flashcards'
        ? 'Flashcard deck saved and ready to study.'
        : 'Result saved to Recent AI Lab History.', 'success');
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function generateQuiz() {
    const sourceType = elements.quizSourceType.value;
    const body = {
      sourceType,
      questionCount: Number(document.getElementById('aiLabQuizCount').value),
      mode: elements.quizMode.value,
    };
    if (sourceType === 'topic') {
      body.topic = document.getElementById('aiLabQuizTopic').value.trim();
    } else if (sourceType === 'document') {
      const selected = getSelectedDocument();
      if (!selected) {
        showFeedback('Choose a document from My Document Library first.', 'error');
        return;
      }
      body.documentId = selected.id;
    } else if (sourceType === 'notes') {
      body.historyId = Number(elements.quizNotes.value);
      if (!Number.isSafeInteger(body.historyId) || body.historyId < 1) {
        showFeedback('Choose a saved AI Lab notes result.', 'error');
        return;
      }
    } else {
      body.topic = document.getElementById('aiLabQuizWeakTopic').value.trim();
    }
    if (body.mode === 'exam') {
      body.durationMinutes = Number(document.getElementById('aiLabQuizDuration').value);
    }
    if (!Number.isInteger(body.questionCount) || body.questionCount < 1 || body.questionCount > 30 ||
        (body.mode === 'exam' &&
          (!Number.isInteger(body.durationMinutes) || body.durationMinutes < 1 || body.durationMinutes > 240)) ||
        (sourceType === 'topic' && !body.topic)) {
      showFeedback('Review the topic, question count, and exam duration.', 'error');
      return;
    }

    setBusy(true, 'Generating your quiz…');
    try {
      const response = await window.apiFetch('/api/quizzes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not generate this quiz.');
      await refreshQuizzes();
      await loadQuiz(data.quiz.id);
      showFeedback('Quiz saved. Your answers are graded securely on submission.', 'success');
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function refreshHistory() {
    const response = await window.apiFetch('/api/ai-lab/history');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh AI Lab history.');
    state.history = data.history || [];
    renderHistory();
    renderQuizNotes();
  }

  async function refreshDecks() {
    const response = await window.apiFetch('/api/ai-lab/flashcards');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load saved flashcard decks.');
    state.decks = data.decks || [];
    renderDecks();
  }

  async function refreshQuizzes() {
    const response = await window.apiFetch('/api/quizzes');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load saved quizzes.');
    state.quizzes = data.quizzes || [];
    renderQuizList();
  }

  function renderQuizNotes() {
    if (!elements.quizNotes) return;
    const selected = elements.quizNotes.value;
    elements.quizNotes.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = state.history.some((item) => item.toolType === 'generate-notes')
      ? 'Choose saved notes'
      : 'No saved notes available';
    elements.quizNotes.appendChild(placeholder);
    state.history
      .filter((item) => item.toolType === 'generate-notes')
      .forEach((item) => {
        const option = document.createElement('option');
        option.value = String(item.id);
        option.textContent = item.inputSummary || item.documentName || `Notes ${item.id}`;
        option.selected = option.value === selected;
        elements.quizNotes.appendChild(option);
      });
  }

  function renderQuizList() {
    if (!elements.savedQuizSelect) return;
    const selected = state.activeQuiz ? String(state.activeQuiz.id) : elements.savedQuizSelect.value;
    elements.savedQuizSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = state.quizzes.length ? 'Choose a saved quiz' : 'No saved quizzes';
    elements.savedQuizSelect.appendChild(placeholder);
    state.quizzes.forEach((quiz) => {
      const option = document.createElement('option');
      option.value = String(quiz.id);
      option.textContent = `${quiz.title} · ${quiz.attempt_count} attempts`;
      option.selected = option.value === selected;
      elements.savedQuizSelect.appendChild(option);
    });
  }

  async function loadQuiz(quizId) {
    if (!quizId) {
      state.activeQuiz = null;
      elements.quizPlayer.hidden = true;
      clearQuizTimer();
      return;
    }
    try {
      const response = await window.apiFetch(`/api/quizzes/${encodeURIComponent(quizId)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this quiz.');
      state.activeQuiz = data.quiz;
      state.quizQuestionIndex = 0;
      state.quizAnswers = {};
      state.quizSubmitted = false;
      state.quizResult = null;
      elements.quizPlayer.hidden = false;
      elements.savedQuizSelect.value = String(data.quiz.id);
      startQuizTimer();
      renderQuizPlayer();
      await loadQuizAttempts(data.quiz.id);
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  }

  function startQuizTimer() {
    clearQuizTimer();
    state.quizStartedAt = Date.now();
    const quiz = state.activeQuiz;
    if (!quiz || quiz.mode !== 'exam' || !quiz.durationMinutes) {
      state.quizSecondsLeft = 0;
      return;
    }
    state.quizSecondsLeft = quiz.durationMinutes * 60;
    state.quizTimer = window.setInterval(() => {
      state.quizSecondsLeft = Math.max(0, state.quizSecondsLeft - 1);
      renderQuizTimer();
      if (state.quizSecondsLeft === 0) submitQuiz(true);
    }, 1000);
    renderQuizTimer();
  }

  function clearQuizTimer() {
    if (state.quizTimer) window.clearInterval(state.quizTimer);
    state.quizTimer = null;
  }

  function renderQuizTimer() {
    if (!elements.quizTimer) return;
    if (!state.activeQuiz || state.activeQuiz.mode !== 'exam') {
      elements.quizTimer.textContent = '';
      return;
    }
    const minutes = Math.floor(state.quizSecondsLeft / 60);
    const seconds = state.quizSecondsLeft % 60;
    elements.quizTimer.textContent = `Time ${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  function renderQuizPlayer() {
    const quiz = state.activeQuiz;
    if (!quiz) return;
    elements.quizTitle.textContent = quiz.title;
    elements.quizPlayer.classList.toggle('is-submitted', state.quizSubmitted);
    elements.quizRetake.hidden = !state.quizSubmitted;
    elements.quizSubmit.hidden = state.quizSubmitted;
    elements.quizPrevious.hidden = state.quizSubmitted;
    elements.quizNext.hidden = state.quizSubmitted;
    if (state.quizSubmitted) {
      renderQuizResult();
      return;
    }
    const question = quiz.questions[state.quizQuestionIndex];
    if (!question) return;
    elements.quizProgress.textContent = `Question ${state.quizQuestionIndex + 1} of ${quiz.questions.length}`;
    elements.quizPrevious.disabled = state.quizQuestionIndex === 0;
    elements.quizNext.disabled = state.quizQuestionIndex >= quiz.questions.length - 1;
    renderQuizTimer();
    elements.quizContent.replaceChildren();
    const card = document.createElement('article');
    card.className = 'ai-lab-quiz-question';
    const prompt = document.createElement('h3');
    prompt.textContent = question.question;
    card.appendChild(prompt);
    const options = document.createElement('div');
    options.className = 'ai-lab-quiz-options';
    question.options.forEach((optionText, index) => {
      const label = document.createElement('label');
      label.className = 'ai-lab-quiz-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `quiz-${quiz.id}-${question.id}`;
      input.value = String(index);
      input.checked = state.quizAnswers[question.id] === index;
      input.addEventListener('change', () => {
        state.quizAnswers[question.id] = index;
      });
      const text = document.createElement('span');
      text.textContent = optionText;
      label.append(input, text);
      options.appendChild(label);
    });
    card.appendChild(options);
    elements.quizContent.appendChild(card);
  }

  async function submitQuiz(timeExpired = false) {
    if (!state.activeQuiz || state.quizSubmitted || state.submittingQuiz) return;
    state.submittingQuiz = true;
    clearQuizTimer();
    elements.quizSubmit.disabled = true;
    try {
      const elapsedSeconds = state.activeQuiz.mode === 'exam'
        ? Math.max(0, state.activeQuiz.durationMinutes * 60 - state.quizSecondsLeft)
        : Math.max(0, Math.floor((Date.now() - (state.quizStartedAt || Date.now())) / 1000));
      const answers = state.activeQuiz.questions.map((question) => ({
        question_id: question.id,
        selected_index: Number.isInteger(state.quizAnswers[question.id])
          ? state.quizAnswers[question.id]
          : null,
      }));
      const response = await window.apiFetch(
        `/api/quizzes/${encodeURIComponent(state.activeQuiz.id)}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answers, durationSeconds: elapsedSeconds }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not submit your quiz.');
      state.quizResult = data.attempt;
      state.quizSubmitted = true;
      renderQuizPlayer();
      await Promise.all([loadQuizAttempts(state.activeQuiz.id), refreshQuizzes()]);
      showFeedback(
        timeExpired ? 'Time is up. Your quiz was submitted.' : 'Quiz submitted and graded.',
        'success'
      );
    } catch (error) {
      showFeedback(error.message, 'error');
      if (state.activeQuiz?.mode === 'exam' && state.quizSecondsLeft > 0) startQuizTimer();
    } finally {
      state.submittingQuiz = false;
      elements.quizSubmit.disabled = false;
    }
  }

  function renderQuizResult() {
    const result = state.quizResult;
    if (!result) return;
    elements.quizProgress.textContent =
      `${result.correctCount} of ${result.totalQuestions} correct · ${result.score}%`;
    elements.quizTimer.textContent = '';
    elements.quizContent.replaceChildren();
    result.answers.forEach((answer, index) => {
      const item = document.createElement('article');
      item.className = `ai-lab-quiz-answer ${answer.isCorrect ? 'is-correct' : 'is-incorrect'}`;
      const heading = document.createElement('h3');
      heading.textContent = `${index + 1}. ${answer.question}`;
      const verdict = document.createElement('strong');
      verdict.textContent = answer.isCorrect ? 'Correct' : 'Review this answer';
      const selected = document.createElement('p');
      selected.textContent = answer.selectedIndex === null
        ? `Not answered. Correct answer: ${answer.correctIndex + 1}. ${state.activeQuiz.questions[index].options[answer.correctIndex]}`
        : `Correct answer: ${answer.correctIndex + 1}. ${state.activeQuiz.questions[index].options[answer.correctIndex]}`;
      const explanation = document.createElement('p');
      explanation.textContent = answer.explanation;
      const concept = document.createElement('small');
      concept.textContent = `Concept: ${answer.conceptTag}`;
      item.append(heading, verdict, selected, explanation, concept);
      elements.quizContent.appendChild(item);
    });
  }

  async function loadQuizAttempts(quizId) {
    const response = await window.apiFetch(`/api/quizzes/${encodeURIComponent(quizId)}/attempts`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load quiz attempts.');
    state.quizAttempts = data.attempts || [];
    renderQuizAttempts();
  }

  function renderQuizAttempts() {
    elements.quizAttempts.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Attempt history';
    elements.quizAttempts.appendChild(heading);
    if (!state.quizAttempts.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-muted';
      empty.textContent = 'No attempts yet.';
      elements.quizAttempts.appendChild(empty);
      return;
    }
    state.quizAttempts.forEach((attempt, index) => {
      const details = document.createElement('details');
      details.className = 'ai-lab-quiz-attempt';
      const summary = document.createElement('summary');
      const date = new Date(attempt.createdAt);
      summary.textContent = `Attempt ${state.quizAttempts.length - index} · ${attempt.score}% · ${attempt.correctCount}/${attempt.totalQuestions} correct${Number.isNaN(date.getTime()) ? '' : ` · ${date.toLocaleString()}`}`;
      details.appendChild(summary);
      attempt.answers.forEach((answer) => {
        const item = document.createElement('p');
        item.textContent = `${answer.isCorrect ? 'Correct' : 'Review'} — ${answer.question} Correct option: ${answer.correctIndex + 1}. ${answer.explanation}`;
        details.appendChild(item);
      });
      elements.quizAttempts.appendChild(details);
    });
  }

  function showQuizQuestion(index) {
    const questions = state.activeQuiz?.questions || [];
    if (index < 0 || index >= questions.length) return;
    state.quizQuestionIndex = index;
    renderQuizPlayer();
  }

  function updateQuizSourceFields() {
    if (!elements.quizSourceType) return;
    const sourceType = elements.quizSourceType.value;
    elements.quizTopicField.hidden = sourceType !== 'topic';
    elements.quizNotesField.hidden = sourceType !== 'notes';
    elements.quizWeakField.hidden = sourceType !== 'weak_concepts';
    elements.quizDocumentHint.hidden = sourceType !== 'document';
    elements.quizDurationField.hidden = elements.quizMode.value !== 'exam';
  }

  function openWeakConceptQuiz(topic = '') {
    setActiveTool('generate-quiz');
    elements.quizSourceType.value = 'weak_concepts';
    document.getElementById('aiLabQuizWeakTopic').value = topic;
    updateQuizSourceFields();
    window.switchView?.('ai-lab');
  }

  function renderDecks() {
    const selectedId = state.activeDeck ? String(state.activeDeck.deck.id) : '';
    elements.savedDeckSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = state.decks.length ? 'Choose a saved deck' : 'No saved decks';
    elements.savedDeckSelect.appendChild(placeholder);
    state.decks.forEach((deck) => {
      const option = document.createElement('option');
      option.value = String(deck.id);
      option.textContent = `${deck.title} · ${deck.card_count} cards`;
      elements.savedDeckSelect.appendChild(option);
    });
    elements.savedDeckSelect.value = state.decks.some((deck) => String(deck.id) === selectedId)
      ? selectedId
      : '';
    if (!selectedId) elements.flashcardStudyPanel.hidden = !state.decks.length;
  }

  async function loadDeck(deckId) {
    if (!deckId) {
      state.activeDeck = null;
      state.currentCardIndex = 0;
      state.cardFlipped = false;
      elements.flashcardStudyPanel.hidden = !state.decks.length;
      renderCurrentCard();
      return;
    }
    try {
      const response = await window.apiFetch(`/api/ai-lab/flashcards/${encodeURIComponent(deckId)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this flashcard deck.');
      state.activeDeck = data;
      state.currentCardIndex = 0;
      state.cardFlipped = false;
      elements.flashcardStudyPanel.hidden = false;
      elements.savedDeckSelect.value = String(data.deck.id);
      renderCurrentCard();
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  }

  function renderCurrentCard() {
    const cards = state.activeDeck?.cards || [];
    const card = cards[state.currentCardIndex];
    if (!card) {
      elements.flashcardText.textContent = cards.length
        ? 'No card is available at this position.'
        : 'Choose or generate a saved deck to begin.';
      elements.flashcardFaceLabel.textContent = 'FLASHCARD';
      elements.cardPosition.textContent = `0 / ${cards.length}`;
      elements.flashcard.setAttribute('aria-label', 'No flashcard selected.');
      elements.deckProgressLabel.textContent = '0 of 0 reviewed';
      elements.deckCounts.textContent = '0 known · 0 to review';
      elements.deckProgressBar.style.width = '0%';
      return;
    }
    const face = state.cardFlipped ? card.back : card.front;
    elements.flashcardText.textContent = face;
    elements.flashcardFaceLabel.textContent = state.cardFlipped ? 'ANSWER' : 'QUESTION';
    elements.flashcard.setAttribute(
      'aria-label',
      `${state.cardFlipped ? 'Answer' : 'Question'}: ${face}. Activate to flip.`
    );
    elements.cardPosition.textContent = `${state.currentCardIndex + 1} / ${cards.length}`;
    const known = cards.filter((entry) => entry.status === 'known').length;
    const reviewed = cards.filter((entry) => entry.last_reviewed_at).length;
    elements.deckProgressLabel.textContent = `${reviewed} of ${cards.length} reviewed`;
    elements.deckCounts.textContent = `${known} known · ${cards.length - known} to review`;
    elements.deckProgressBar.style.width = `${cards.length ? (reviewed / cards.length) * 100 : 0}%`;
  }

  function flipCard() {
    if (!state.activeDeck?.cards?.length) return;
    state.cardFlipped = !state.cardFlipped;
    renderCurrentCard();
  }

  function showCard(index) {
    const cards = state.activeDeck?.cards || [];
    if (index < 0 || index >= cards.length) return;
    state.currentCardIndex = index;
    state.cardFlipped = false;
    renderCurrentCard();
  }

  async function updateCardStatus(status) {
    const card = state.activeDeck?.cards?.[state.currentCardIndex];
    if (!card || !['known', 'needs_revision'].includes(status)) return;
    try {
      const response = await window.apiFetch(
        `/api/ai-lab/flashcards/cards/${encodeURIComponent(card.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save this card status.');
      Object.assign(card, data.card);
      renderCurrentCard();
      await refreshDecks();
      showFeedback('Card progress saved.', 'success');
    } catch (error) {
      showFeedback(error.message, 'error');
    }
  }

  function printQuestionPaper() {
    if (state.currentResult?.toolType !== 'generate-question-paper') return;
    document.body.classList.add('ai-lab-printing');
    window.addEventListener('afterprint', () => {
      document.body.classList.remove('ai-lab-printing');
    }, { once: true });
    window.print();
  }

  function renderDocuments() {
    const selected = getSelectedDocument();
    elements.documentSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = state.documents.length ? 'Choose a document' : 'No documents available';
    elements.documentSelect.appendChild(placeholder);
    state.documents.forEach((documentItem) => {
      const option = document.createElement('option');
      option.value = String(documentItem.id);
      option.textContent = documentItem.original_name;
      elements.documentSelect.appendChild(option);
    });
    elements.documentSelect.value = selected ? String(selected.id) : '';
    elements.documentList.replaceChildren();

    if (!state.documents.length) {
      elements.pyqDocuments.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'ai-lab-muted';
      empty.textContent = window.getAuthToken()
        ? 'No documents yet. Upload a PDF, TXT, or Markdown file to begin.'
        : 'Sign in to load your document library.';
      elements.documentList.appendChild(empty);
      return;
    }

    state.documents.forEach((documentItem) => {
      const row = document.createElement('article');
      row.className = 'ai-lab-document-row';
      row.classList.toggle('selected', String(documentItem.id) === state.selectedDocumentId);
      const icon = document.createElement('i');
      icon.className = documentItem.mime_type === 'application/pdf'
        ? 'fa-regular fa-file-pdf'
        : 'fa-regular fa-file-lines';
      const details = document.createElement('div');
      details.className = 'ai-lab-document-details';
      const name = document.createElement('strong');
      name.textContent = documentItem.original_name;
      const meta = document.createElement('small');
      meta.textContent = documentMetadata(documentItem);
      details.append(name, meta);
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'ai-lab-document-action';
      select.dataset.documentAction = 'select';
      select.dataset.documentId = String(documentItem.id);
      select.textContent = String(documentItem.id) === state.selectedDocumentId ? 'Selected' : 'Use';
      select.setAttribute('aria-label', `Select ${documentItem.original_name}`);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ai-lab-document-delete';
      remove.dataset.documentAction = 'delete';
      remove.dataset.documentId = String(documentItem.id);
      remove.title = `Delete ${documentItem.original_name}`;
      remove.setAttribute('aria-label', `Delete ${documentItem.original_name}`);
      remove.innerHTML = '<i class="fa-solid fa-trash"></i>';
      row.append(icon, details, select, remove);
      elements.documentList.appendChild(row);
    });
    const selectedPyqIds = new Set(
      Array.from(elements.pyqDocuments.selectedOptions, (option) => option.value)
    );
    elements.pyqDocuments.replaceChildren();
    state.documents.forEach((documentItem) => {
      const option = document.createElement('option');
      option.value = String(documentItem.id);
      option.textContent = documentItem.original_name;
      option.selected = selectedPyqIds.has(option.value);
      elements.pyqDocuments.appendChild(option);
    });
  }

  function renderHistory() {
    elements.historyList.replaceChildren();
    if (!state.history.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-muted';
      empty.textContent = window.getAuthToken()
        ? 'Your successful AI Lab results will appear here.'
        : 'Sign in to view your AI Lab history.';
      elements.historyList.appendChild(empty);
      return;
    }
    state.history.forEach((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-lab-history-item';
      button.dataset.historyId = String(item.id);
      const title = document.createElement('strong');
      title.textContent = toolLabels[item.toolType] || 'AI Lab Result';
      const summary = document.createElement('span');
      summary.textContent = item.inputSummary || item.documentName || 'Saved result';
      const meta = document.createElement('small');
      const date = new Date(item.createdAt);
      const dateLabel = Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
      meta.textContent = [item.documentName, dateLabel].filter(Boolean).join(' · ');
      button.append(title, summary, meta);
      elements.historyList.appendChild(button);
    });
  }

  async function handleHistoryAction(event) {
    const button = event.target.closest('[data-history-id]');
    if (!button) return;
    setBusy(true, 'Loading saved result…');
    try {
      const response = await window.apiFetch(
        `/api/ai-lab/history/${encodeURIComponent(button.dataset.historyId)}`
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this saved result.');
      state.currentResult = data.history;
      renderResult(state.currentResult);
      clearFeedback();
    } catch (error) {
      showFeedback(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function renderResult(result) {
    state.currentResult = result;
    elements.resultPanel.hidden = false;
    elements.resultTitle.textContent = toolLabels[result.toolType] || 'AI Lab Result';
    elements.printButton.hidden = result.toolType !== 'generate-question-paper';
    elements.sourceBadges.replaceChildren();
    if (result.source) {
      const sources = Array.isArray(result.source) ? result.source : [result.source];
      sources.forEach((source) => {
        const badge = document.createElement('span');
        badge.className = 'ai-lab-source-badge';
        badge.textContent = `Source: ${source.fileName || source.documentName || 'Saved document'}`;
        elements.sourceBadges.appendChild(badge);
        if (source.pageCount) {
          const pages = document.createElement('span');
          pages.className = 'ai-lab-source-badge';
          pages.textContent = `${source.pageCount} pages`;
          elements.sourceBadges.appendChild(pages);
        }
      });
    } else {
      const badge = document.createElement('span');
      badge.className = 'ai-lab-source-badge';
      badge.textContent = 'Source: supplied text';
      elements.sourceBadges.appendChild(badge);
    }
    elements.resultContent.replaceChildren();
    renderStructuredOutput(result.toolType, result.output, elements.resultContent);
  }

  function renderStructuredOutput(toolType, output, container) {
    if (toolType === 'summarize-text') {
      appendTextSection(container, 'Short summary', output.short_summary);
      appendTextSection(container, 'Detailed summary', output.detailed_summary);
      appendStringList(container, 'Key points', output.key_points);
      appendDefinitions(container, 'Important definitions', output.important_definitions);
      appendStringList(container, 'Main conclusions', output.main_conclusions);
    } else if (toolType === 'summarize-pdf') {
      appendObjectList(container, 'Chapter-wise summary', output.chapter_wise_summary, 'chapter');
      appendObjectList(container, 'Topic-wise summary', output.topic_wise_summary, 'topic');
      appendStringList(container, 'Important concepts', output.important_concepts);
      appendDefinitions(container, 'Key definitions', output.key_definitions);
      appendStringList(container, 'Important points', output.important_points);
      appendTextSection(container, 'Conclusion', output.conclusion);
    } else if (toolType === 'pdf-chat') {
      appendTextSection(container, 'Document-grounded answer', output.document_grounded_answer, 'grounded');
      appendTextSection(container, 'General knowledge note', output.general_knowledge_note, 'general');
    } else if (toolType === 'generate-notes') {
      appendTextSection(container, output.title, '');
      output.sections.forEach((section) => {
        const sectionNode = document.createElement('section');
        sectionNode.className = 'ai-lab-output-section';
        appendHeading(sectionNode, section.heading, 'h3');
        appendStringList(sectionNode, 'Subheadings', section.subheadings);
        appendDefinitions(sectionNode, 'Definitions', section.definitions);
        appendTextSection(sectionNode, 'Explanation', section.explanation);
        appendStringList(sectionNode, 'Examples', section.examples);
        container.appendChild(sectionNode);
      });
      appendStringList(container, 'Important points', output.important_points);
      appendStringList(container, 'Exam-oriented notes', output.exam_oriented_notes);
    } else if (toolType === 'generate-flashcards') {
      appendTextSection(container, output.title, `${output.cards.length} cards saved to your library.`);
      output.cards.forEach((card, index) => {
        const section = document.createElement('article');
        section.className = 'ai-lab-output-subsection';
        appendHeading(section, `Card ${index + 1} · ${card.card_type}`, 'h4');
        appendTextSection(section, 'Front', card.front);
        appendTextSection(section, 'Back', card.back);
        container.appendChild(section);
      });
    } else if (toolType === 'generate-question-paper') {
      renderQuestionPaper(output, container);
    } else if (toolType === 'analyze-pyq') {
      renderPyqAnalysis(output, container);
    }
  }

  function renderQuestionPaper(output, container) {
    appendTextSection(
      container,
      output.paper_title,
      `${output.subject} · ${output.duration_minutes} minutes · ${output.total_marks} marks`
    );
    appendStringList(container, 'General instructions', output.general_instructions);
    output.sections.forEach((section) => {
      const sectionNode = document.createElement('section');
      sectionNode.className = 'ai-lab-output-section';
      appendHeading(sectionNode, `${section.name} · ${section.marks} marks`, 'h3');
      const list = document.createElement('ol');
      section.questions.forEach((question) => {
        const item = document.createElement('li');
        const prompt = document.createElement('span');
        prompt.textContent = `${question.prompt} `;
        const meta = document.createElement('small');
        meta.textContent = `${question.marks} marks · ${question.difficulty}`;
        item.append(prompt, meta);
        list.appendChild(item);
      });
      sectionNode.appendChild(list);
      container.appendChild(sectionNode);
    });
    if (output.answer_key.length) {
      const section = document.createElement('section');
      section.className = 'ai-lab-output-section answer-key-section';
      appendHeading(section, 'Answer key', 'h3');
      const list = document.createElement('ol');
      output.answer_key.forEach((entry) => {
        const item = document.createElement('li');
        item.value = entry.question_number;
        item.textContent = entry.answer;
        list.appendChild(item);
      });
      section.appendChild(list);
      container.appendChild(section);
    }
    appendTextSection(container, 'Practice question disclaimer', output.disclaimer);
  }

  function renderPyqAnalysis(output, container) {
    const observed = document.createElement('section');
    observed.className = 'ai-lab-output-section';
    appendHeading(observed, 'Observed historical patterns', 'h3');
    appendHeading(observed, 'Repeated topic frequency and evidence', 'h4');
    output.observed_patterns.repeated_topic_frequency.forEach((entry) => {
      appendStringList(observed, `${entry.topic} · ${entry.frequency} occurrences · evidence`, entry.evidence);
    });
    appendPyqDistribution(observed, 'Topic distribution', output.observed_patterns.topic_distribution, 'topic');
    appendPyqDistribution(
      observed,
      'Difficulty distribution',
      output.observed_patterns.difficulty_distribution,
      'difficulty'
    );
    appendStringList(
      observed,
      'Concept frequency',
      output.observed_patterns.concept_frequency.map(
        (entry) => `${entry.concept} · ${entry.frequency} observed occurrences`
      )
    );
    container.appendChild(observed);

    const priorities = document.createElement('section');
    priorities.className = 'ai-lab-output-section projected-priorities';
    appendHeading(priorities, 'Projected focus areas · study priorities, not predictions', 'h3');
    output.projected_focus_areas.forEach((entry) => {
      const item = document.createElement('article');
      item.className = 'ai-lab-output-subsection';
      appendHeading(item, `${entry.topic} · ${entry.priority} priority`, 'h4');
      appendTextSection(item, 'Rationale', entry.rationale);
      appendStringList(item, 'Supporting observations', entry.supporting_observations);
      priorities.appendChild(item);
    });
    if (!output.projected_focus_areas.length) {
      appendTextSection(priorities, '', 'No study priorities could be supported by the supplied material.');
    }
    appendTextSection(priorities, 'Important note', output.disclaimer);
    container.appendChild(priorities);
  }

  function appendPyqDistribution(parent, heading, entries, labelKey) {
    const section = document.createElement('section');
    section.className = 'ai-lab-output-section ai-lab-distribution';
    appendHeading(section, heading, 'h4');
    if (!entries.length) {
      appendTextSection(section, '', 'No distribution data was identified.');
    } else {
      entries.forEach((entry) => {
        const row = document.createElement('div');
        row.className = 'ai-lab-distribution-row';
        const label = document.createElement('span');
        label.textContent = entry[labelKey];
        const track = document.createElement('span');
        track.className = 'ai-lab-distribution-track';
        const bar = document.createElement('span');
        bar.style.width = `${Math.max(0, Math.min(100, entry.percentage))}%`;
        track.appendChild(bar);
        const value = document.createElement('strong');
        value.textContent = `${entry.percentage}% · ${entry.question_count} questions`;
        row.append(label, track, value);
        section.appendChild(row);
      });
    }
    parent.appendChild(section);
  }

  function appendTextSection(parent, heading, text, variant = '') {
    const section = document.createElement('section');
    section.className = `ai-lab-output-section ${variant ? `is-${variant}` : ''}`.trim();
    if (heading) appendHeading(section, heading, 'h3');
    if (text) {
      const paragraph = document.createElement('p');
      paragraph.className = 'ai-lab-output-text';
      paragraph.textContent = text;
      section.appendChild(paragraph);
    }
    parent.appendChild(section);
  }

  function appendStringList(parent, heading, items) {
    const section = document.createElement('section');
    section.className = 'ai-lab-output-section';
    appendHeading(section, heading, 'h3');
    const list = document.createElement('ul');
    (items || []).forEach((item) => {
      const listItem = document.createElement('li');
      listItem.textContent = item;
      list.appendChild(listItem);
    });
    if (!items?.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-output-text';
      empty.textContent = 'No items were identified.';
      section.appendChild(empty);
    } else {
      section.appendChild(list);
    }
    parent.appendChild(section);
  }

  function appendDefinitions(parent, heading, definitions) {
    const section = document.createElement('section');
    section.className = 'ai-lab-output-section';
    appendHeading(section, heading, 'h3');
    if (!definitions?.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-output-text';
      empty.textContent = 'No definitions were identified.';
      section.appendChild(empty);
    } else {
      const list = document.createElement('dl');
      definitions.forEach(({ term, definition }) => {
        const termNode = document.createElement('dt');
        termNode.textContent = term;
        const definitionNode = document.createElement('dd');
        definitionNode.textContent = definition;
        list.append(termNode, definitionNode);
      });
      section.appendChild(list);
    }
    parent.appendChild(section);
  }

  function appendObjectList(parent, heading, values, labelKey) {
    const section = document.createElement('section');
    section.className = 'ai-lab-output-section';
    appendHeading(section, heading, 'h3');
    if (!values?.length) {
      const empty = document.createElement('p');
      empty.className = 'ai-lab-output-text';
      empty.textContent = 'No entries were identified.';
      section.appendChild(empty);
    } else {
      values.forEach((value) => {
        const block = document.createElement('article');
        block.className = 'ai-lab-output-subsection';
        appendHeading(block, value[labelKey], 'h4');
        const summary = document.createElement('p');
        summary.className = 'ai-lab-output-text';
        summary.textContent = value.summary;
        block.appendChild(summary);
        section.appendChild(block);
      });
    }
    parent.appendChild(section);
  }

  function appendHeading(parent, text, tagName) {
    const heading = document.createElement(tagName);
    heading.textContent = text;
    parent.appendChild(heading);
  }

  async function copyResult() {
    if (!state.currentResult) return;
    try {
      await navigator.clipboard.writeText(formatResult(state.currentResult, false));
      showFeedback('Result copied to clipboard.', 'success');
    } catch {
      showFeedback('Clipboard access is unavailable in this browser.', 'error');
    }
  }

  function downloadResult(extension) {
    if (!state.currentResult) return;
    const content = formatResult(state.currentResult, extension === 'md');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slugify(toolLabels[state.currentResult.toolType] || 'ai-lab-result')}.${extension}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function formatResult(result, markdown) {
    const output = result.output;
    const heading = (text, level = 2) => markdown ? `${'#'.repeat(level)} ${text}\n\n` : `${text}\n${'='.repeat(text.length)}\n`;
    const list = (items) => items.map((item) => `- ${item}`).join('\n') + '\n\n';
    const definitions = (items) => items.map(({ term, definition }) =>
      `${markdown ? `**${term}**` : term}: ${definition}`
    ).join('\n') + '\n\n';
    let text = `${heading(toolLabels[result.toolType] || 'AI Lab Result', 1)}`;

    if (result.source) {
      const sources = Array.isArray(result.source) ? result.source : [result.source];
      text += `${markdown ? '**Source:**' : 'Source:'} ${sources
        .map((source) => source.fileName || source.documentName || 'Saved document')
        .join(', ')}\n\n`;
    }
    if (result.toolType === 'summarize-text') {
      text += heading('Short summary') + `${output.short_summary}\n\n`;
      text += heading('Detailed summary') + `${output.detailed_summary}\n\n`;
      text += heading('Key points') + list(output.key_points);
      text += heading('Important definitions') + definitions(output.important_definitions);
      text += heading('Main conclusions') + list(output.main_conclusions);
    } else if (result.toolType === 'summarize-pdf') {
      text += heading('Chapter-wise summary') + output.chapter_wise_summary.map((item) => `${markdown ? '###' : ''} ${item.chapter}\n${item.summary}`).join('\n\n') + '\n\n';
      text += heading('Topic-wise summary') + output.topic_wise_summary.map((item) => `${markdown ? '###' : ''} ${item.topic}\n${item.summary}`).join('\n\n') + '\n\n';
      text += heading('Important concepts') + list(output.important_concepts);
      text += heading('Key definitions') + definitions(output.key_definitions);
      text += heading('Important points') + list(output.important_points);
      text += heading('Conclusion') + `${output.conclusion}\n\n`;
    } else if (result.toolType === 'pdf-chat') {
      text += heading('Document-grounded answer') + `${output.document_grounded_answer}\n\n`;
      text += heading('General knowledge note') + `${output.general_knowledge_note}\n\n`;
    } else if (result.toolType === 'generate-notes') {
      text += heading(output.title);
      output.sections.forEach((section) => {
        text += heading(section.heading, 3);
        if (section.subheadings.length) text += heading('Subheadings', 4) + list(section.subheadings);
        if (section.definitions.length) text += heading('Definitions', 4) + definitions(section.definitions);
        text += heading('Explanation', 4) + `${section.explanation}\n\n`;
        if (section.examples.length) text += heading('Examples', 4) + list(section.examples);
      });
      text += heading('Important points') + list(output.important_points);
      text += heading('Exam-oriented notes') + list(output.exam_oriented_notes);
    } else if (result.toolType === 'generate-flashcards') {
      text += heading(output.title);
      output.cards.forEach((card, index) => {
        text += heading(`Card ${index + 1} · ${card.card_type}`, 3);
        text += `${heading('Front', 4)}${card.front}\n\n`;
        text += `${heading('Back', 4)}${card.back}\n\n`;
      });
    } else if (result.toolType === 'generate-question-paper') {
      text += heading(output.paper_title);
      text += `${output.subject} · ${output.duration_minutes} minutes · ${output.total_marks} marks\n\n`;
      text += heading('General instructions') + list(output.general_instructions);
      output.sections.forEach((section) => {
        text += heading(`${section.name} · ${section.marks} marks`, 3);
        text += section.questions.map((question) =>
          `${question.question_number}. ${question.prompt} (${question.marks} marks · ${question.difficulty})`
        ).join('\n') + '\n\n';
      });
      if (output.answer_key.length) {
        text += heading('Answer key') + output.answer_key.map((entry) =>
          `${entry.question_number}. ${entry.answer}`
        ).join('\n') + '\n\n';
      }
      text += heading('Practice question disclaimer') + `${output.disclaimer}\n\n`;
    } else if (result.toolType === 'analyze-pyq') {
      text += heading('Observed historical patterns');
      text += heading('Repeated topics', 3) + list(output.observed_patterns.repeated_topic_frequency.map(
        (entry) => `${entry.topic}: ${entry.frequency} occurrences; evidence: ${entry.evidence.join('; ')}`
      ));
      text += heading('Concept frequency', 3) + list(output.observed_patterns.concept_frequency.map(
        (entry) => `${entry.concept}: ${entry.frequency}`
      ));
      text += heading('Topic distribution', 3) + list(output.observed_patterns.topic_distribution.map(
        (entry) => `${entry.topic}: ${entry.percentage}% (${entry.question_count} questions)`
      ));
      text += heading('Difficulty distribution', 3) + list(output.observed_patterns.difficulty_distribution.map(
        (entry) => `${entry.difficulty}: ${entry.percentage}% (${entry.question_count} questions)`
      ));
      text += heading('Projected focus areas · study priorities, not predictions');
      text += list(output.projected_focus_areas.map(
        (entry) => `${entry.topic} (${entry.priority}): ${entry.rationale}; observations: ${entry.supporting_observations.join('; ')}`
      ));
      text += heading('Important note') + `${output.disclaimer}\n\n`;
    }
    return text.trim();
  }

  function documentMetadata(documentItem) {
    const fileSize = documentItem.file_size < 1024 * 1024
      ? `${Math.max(1, Math.round(documentItem.file_size / 1024))} KB`
      : `${(documentItem.file_size / (1024 * 1024)).toFixed(1)} MB`;
    const pageLabel = documentItem.page_count ? `${documentItem.page_count} pages` : 'Text document';
    return `${documentItem.mime_type === 'application/pdf' ? 'PDF' : 'Text'} · ${pageLabel} · ${fileSize}`;
  }

  function getSelectedDocument() {
    return state.documents.find(
      (documentItem) => String(documentItem.id) === state.selectedDocumentId
    ) || null;
  }

  function setBusy(busy, message = '') {
    state.busy = busy;
    document.querySelectorAll('.ai-lab-tool-tab, [data-ai-form] button, .ai-lab-upload-btn, .ai-lab-document-action, .ai-lab-document-delete, .ai-lab-history-item, #aiLabSavedDeckSelect, #aiLabSavedQuizSelect, .flashcard-controls button, .ai-lab-quiz-controls button').forEach((element) => {
      if ('disabled' in element) element.disabled = busy;
      element.classList.toggle('is-busy', busy);
    });
    if (message) showFeedback(message, 'loading');
    else if (state.busy === false && elements.feedback.dataset.kind === 'loading') clearFeedback();
  }

  function showFeedback(message, kind) {
    elements.feedback.textContent = message;
    elements.feedback.className = `ai-lab-feedback is-${kind}`;
    elements.feedback.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }

  function clearFeedback() {
    elements.feedback.textContent = '';
    elements.feedback.className = 'ai-lab-feedback';
    elements.feedback.setAttribute('role', 'status');
  }

  function slugify(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ai-lab-result';
  }

  window.AILabModule = { initialize, openWeakConceptQuiz, reset, start };
})();
