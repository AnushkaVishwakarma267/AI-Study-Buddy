require('dotenv').config();
const express = require('express');
const path = require('path');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required. Set it in your environment or .env file.');
}

const aiRoutes = require('./routes/aiRoutes');
const chatRoutes = require('./routes/chatRoutes');
const authRoutes = require('./routes/authRoutes');
const createDocumentRouter = require('./routes/documentRoutes');
const createAiLabRouter = require('./routes/aiLabRoutes');
const createQuizRouter = require('./routes/quizRoutes');
const createAcademicRouter = require('./routes/academicRoutes');
const createRoadmapRouter = require('./routes/roadmapRoutes');
const createWellnessRouter = require('./routes/wellnessRoutes');
const createCareerRouter = require('./routes/careerRoutes');
const createRevisionRouter = require('./routes/revisionRoutes');
const createDashboardRouter = require('./routes/dashboardRoutes');
const authenticate = require('./middleware/authenticate');
const { errorHandler } = require('./middleware/validate');
const database = require('./db/database');
const { createDocumentService } = require('./services/documentService');

const app = express();
const PORT = process.env.PORT || 3000;
const documentService = createDocumentService({ database });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api/auth', authRoutes);
app.use('/api', authenticate);
app.use('/api/chats', chatRoutes({ database }));
app.use('/api/documents', createDocumentRouter({ documentService }));
app.use('/api/ai-lab', createAiLabRouter({ database, documentService }));
app.use('/api/quizzes', createQuizRouter({ database, documentService }));
app.use('/api/academic', createAcademicRouter({ database }));
app.use('/api/roadmaps', createRoadmapRouter({ database }));
app.use('/api/wellness', createWellnessRouter({ database }));
app.use('/api/career', createCareerRouter({ database, documentService }));
app.use('/api/revision', createRevisionRouter({ database }));
app.use('/api/dashboard', createDashboardRouter({ database }));
app.use('/api/study', aiRoutes({ database, documentService }));
app.use(errorHandler);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.listen(PORT, () => {
  console.log(`🚀 AI Study Buddy running at http://localhost:${PORT}`);
});

module.exports = app;