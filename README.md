# AI Study & Career Buddy

AI Study & Career Buddy is a private learning workspace for study conversations, document-based tools, academic progress, roadmaps, wellbeing check-ins, career preparation, and revision planning. The interface uses the Cosmic Aurora theme and keeps account data scoped to the signed-in user.

## Modules

1. **Dashboard** — real account-level counts, recent activity, roadmap progress, due reviews, and the latest optional wellbeing check-in.
2. **Simple Chat** — persistent study conversations with optional selected-document context.
3. **AI Lab** — document library, summaries, PDF chat, notes, flashcards, practice papers, past-paper analysis, and quiz generation.
4. **Academic Tracker** — quiz score history, topic performance, and weak, improving, and mastered concepts.
5. **Skill & Course Roadmap** — generated learning plans, topic progress, curated resource links, and adaptive suggestions.
6. **Health & Wellness** — optional mood logs, beginner-friendly activities, in-tab reminders, and a supportive non-clinical companion.
7. **Resume & Career Studio** — PDF resume analysis, evidence-grounded suggestions, structured resume drafts, and export/print tools.
8. **Revision Planner** — owner-scoped reviews derived from saved learning activity with 1-, 3-, 7-, and 14-day intervals.
9. **Settings** — account overview, notification preferences, and a confirmable wellness-only data deletion action.

Wellness content is supportive and non-clinical; it does not provide diagnosis, therapy, prescriptions, or medical advice. AI-generated practice questions are not represented as verified official past-exam questions.

## Architecture

- **Runtime:** Node.js, Express, and SQLite (`better-sqlite3`).
- **Authentication:** JWT bearer tokens/cookies, with authentication middleware applied to protected API routes.
- **Persistence:** additive, versioned SQL migrations in `db/migrations/`; user-owned records use foreign keys and owner-scoped queries.
- **Document handling:** strict PDF/TXT/Markdown upload rules, file-size limits, text extraction, and owner-safe file storage in `services/documentService.js`.
- **AI services:** structured JSON validation and bounded retry logic in `services/aiService.js`. Gemini-backed routes return a controlled service error when `GEMINI_API_KEY` is not configured.
- **Frontend:** static HTML/CSS/JavaScript served by Express, with per-module code under `public/js/modules/`.

The application is designed for a single server instance using local SQLite and filesystem storage. In production, persist both the SQLite database and uploaded files on durable storage. Do not run multiple app replicas against separate local disks and expect their data to be shared.

## Local setup

Use a current Node.js LTS release compatible with the dependencies and npm.

```sh
npm ci
cp .env.example .env
```

Set a unique `JWT_SECRET` in `.env`. Add `GEMINI_API_KEY` to enable AI tools. Google Sign-In and email OTP delivery are optional and require their corresponding `GOOGLE_CLIENT_ID`, `SMTP_EMAIL`, and `SMTP_APP_PASSWORD` settings.

Start the application:

```sh
npm start
```

By default, the server listens on port `3000`, stores SQLite data at `./db/study_buddy.sqlite`, and stores uploaded files in `./uploads`. Set `PORT`, `DB_PATH`, or `UPLOADS_DIR` to override these paths. The database parent directory and upload directory are created when needed.

Check `http://localhost:3000/health` for the server health response. Run the automated suite with:

```sh
npm test
```

## Deploy to Render

1. Push the reviewed branch to GitHub and create a **Web Service** from the repository. Select the branch you intend to deploy.
2. Use the Node runtime, build command `npm ci`, and start command `npm start`.
3. Attach a persistent disk to the service, mounted at `/var/data`. Configure:
   - `DB_PATH=/var/data/study_buddy.sqlite`
   - `UPLOADS_DIR=/var/data/uploads`
4. Add `JWT_SECRET` and, when needed, `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `SMTP_EMAIL`, and `SMTP_APP_PASSWORD` as provider environment variables. Generate a unique signing secret; never commit production secrets.
5. Let Render supply `PORT`. Configure `/health` as the health-check path if available, then deploy and confirm the health endpoint.

Persistent disks are a paid Render feature and attach to one service instance. Do not scale this SQLite-backed service to multiple instances without moving persistence to a shared database and storage service.

## Deploy to Railway

1. Create a Railway project and deploy this GitHub repository, selecting the intended branch.
2. Use build command `npm ci` and start command `npm start`.
3. Add a Railway Volume mounted at `/data`, then set:
   - `DB_PATH=/data/study_buddy.sqlite`
   - `UPLOADS_DIR=/data/uploads`
4. Set a unique `JWT_SECRET` and add optional AI, Google, and SMTP variables through Railway's Variables settings. Railway supplies `PORT`.
5. Configure `/health` as the health-check path if enabled, deploy, and verify the service health response.

Keep the SQLite file and uploaded files on persistent storage. The container's ordinary filesystem may be replaced during redeploys, and a volume is not a shared multi-instance database.

## Environment variables

See [`.env.example`](.env.example) for the complete variable list and local defaults. `.env`, SQLite database files and journals, uploaded files, and `node_modules/` are excluded from Git. The `uploads/.gitkeep` placeholder keeps the default upload directory in the repository.
