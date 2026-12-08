
# ATS 2.0 — Evidence-Based Recruitment & Placement Intelligence

**Hackathon:** Campus & Industries | Build Smarter Ecosystems

**Chosen Vertical:** Campus and Industry

ATS 2.0 is an evidence-based recruitment and talent assessment platform that helps companies and educational institutions evaluate candidates using demonstrated skills, verifiable project evidence and transparent assessment criteria rather than conventional keyword matching.

## Live Application

| Access | Link |
|---|---|
| Live Website | [ATS 2.0](https://ats-2-0.vercel.app) |
| Guest Workspace — No Registration Required | [Launch Workspace](https://ats-2-0.vercel.app/guest) |
| Interactive Public Demo | [Explore Demo](https://ats-2-0.vercel.app/demo) |
| Source Code | [GitHub Repository](https://github.com/atifmain1234-afk/ATS-2.0) |

### Access for Hackathon Judges

No manual registration or login is required to enter the guest workspace.

- **Guest Workspace:** Create an isolated organization and explore the application without providing an email address or password.
- **Interactive Demo:** Explore candidate assessments, evidence reports, rankings and comparison charts using clearly identified fictional data.
- **Permanent Accounts:** Available for organizations requiring persistent account access and team management.

Guest access uses anonymous Supabase authentication behind the scenes to preserve workspace isolation and database security.

Use synthetic candidate documents when evaluating the application.

---

## 1. Chosen Vertical

ATS 2.0 addresses both Campus and Industry environments through a shared recruitment and assessment engine.

### Industry

Designed for corporate recruiters, HR teams and hiring managers.

The platform supports:

- Resume screening.
- Role-specific candidate assessment.
- Technical skill identification.
- Project evidence verification.
- Candidate ranking and comparison.
- Structured recruitment decisions.

### Campus

Designed for universities, placement officers and institutional recruitment committees.

The platform supports:

- Student placement readiness assessment.
- Student skill-gap analysis.
- Placement-oriented candidate ranking.
- Faculty recruitment.
- Academic qualification assessment.
- Institutional talent analytics.

Both environments use the same underlying assessment engine with configurable rubrics and context-specific terminology.

---

## 2. Problem Statement

Traditional recruitment and placement systems rely heavily on keyword matching, resume formatting and opaque candidate scores.

These approaches create several problems:

- Listed skills are often treated as demonstrated abilities.
- Project claims are rarely independently verified.
- AI-assisted resumes can contain exaggerated or unsupported statements.
- Missing evidence may be incorrectly interpreted as a lack of competence.
- Candidates with unconventional educational or professional backgrounds may be overlooked.
- Manual resume screening consumes significant administrative time.
- Recruiters receive numerical scores without understanding their underlying evidence.
- Universities lack structured tools for evaluating placement readiness and identifying skill gaps.

The fundamental problem is that conventional screening systems evaluate what candidates claim rather than what available evidence supports.

---

## 3. Proposed Solution

ATS 2.0 follows one core principle:

> Evaluate demonstrated evidence, not merely written claims.

The platform combines automated resume processing, static repository inspection, deterministic assessment, AI-assisted reading notes and human review within a unified workflow.

Instead of producing an unexplained match percentage, ATS 2.0 provides:

- Structured candidate profiles.
- Evidence-backed assessment findings.
- Repository verification reports.
- Explainable criterion-level scores.
- Assessment coverage.
- Automatic candidate rankings.
- Visual performance comparisons.
- Suggested interview questions.
- Human-controlled recruitment decisions.

Missing or inaccessible evidence is explicitly distinguished from negative findings.

The system does not infer dishonesty from unavailable information.

---

## 4. Approach and Logic

### 4.1 Organization-Owned Architecture

Organizations own their recruitment workspaces.

Candidates are not required to create accounts or complete separate registration forms.

Recruiters and university administrators upload candidate resumes and manage assessments directly.

Guest users can enter isolated workspaces without manual registration, while permanent accounts support persistent access and organization management.

### 4.2 Resume Processing

The application extracts structured information from uploaded resumes, including:

- Candidate information.
- Education.
- Technical skills.
- Relevant experience.
- Projects.
- Repository links.
- Technical claims.

Resume extraction quality is assessed before using the extracted information.

Scanned pages, unreliable layouts and damaged documents are identified rather than silently interpreted as missing qualifications.

### 4.3 Evidence-Based Repository Verification

Public GitHub repositories are inspected using bounded static analysis.

The system examines relevant source files and compares observable implementation evidence against resume claims.

Each finding includes:

- Original claim.
- Verification status.
- Explanation.
- Relevant file paths.
- Source excerpts.
- Verification limitations.

Verification is pinned to a specific repository commit for reproducibility.

Repository relationships are classified as personal, collaborative, fork or tutorial, third-party, or unclear.

Third-party repositories are not automatically treated as evidence of a candidate's personal contribution.

A recruiter can correct the repository relationship when additional information is available.

### 4.4 Verification Statuses

| Status | Meaning |
|---|---|
| Supported | Relevant inspected evidence supports the claim. |
| Partially Supported | Available evidence supports only part of the claim. |
| Not Found | Relevant evidence was not found within the inspected material. |
| Contradicted | Available evidence conflicts with the specific claim. |
| Unable to Verify | Available information is insufficient to establish a finding. |

Dependencies, imports, file names and documentation alone are not treated as proof of implemented functionality.

A repository containing no readable source files is classified as Unable to Verify rather than Not Found.

Repository inspection cannot conclusively establish authorship, competence or runtime correctness.

### 4.5 Deterministic Assessment

Candidate assessment uses configurable, weighted rubrics.

Each rubric totals exactly 100 points.

Assessment criteria can include:

- Technical skills.
- Verified project evidence.
- Relevant experience.
- Education.
- Practical assessment.
- Technical understanding.
- Additional role-specific criteria.

Scores are calculated using deterministic application logic rather than generated directly by an AI model.

Pending and unavailable criteria are excluded from the assessable total.

Assessment coverage is displayed alongside the normalized score.

For example:

- Awarded points: 45
- Assessable points: 60
- Normalized score: 75/100
- Assessment coverage: 60%

A normalized score is not equivalent to a complete assessment when coverage is incomplete.

### 4.6 Gemini-Assisted Analysis

Gemini provides supplementary semantic analysis and candidate reading notes.

Its responsibilities include:

- Summarizing relevant candidate information.
- Identifying potential strengths.
- Highlighting information requiring verification.
- Suggesting relevant interview questions.
- Supporting technical claim extraction.

AI-generated observations are validated against available source material.

Gemini does not independently determine candidate scores, verification facts or hiring decisions.

If Gemini is unavailable, deterministic assessment remains available.

### 4.7 Automatic Comparison and Ranking

Candidate assessments are automatically aggregated into a vacancy leaderboard.

The platform provides:

- Automatically updated candidate rankings.
- Vertical performance column charts.
- Overall assessment scores.
- Assessment coverage.
- Like-for-like comparison.
- Criterion-level comparison.

Candidates with insufficient assessment coverage are not assigned misleading rankings.

Like-for-like comparison evaluates candidates using shared assessed criteria.

Manual candidate selection is not required to generate the default comparison.

### 4.8 Human Decision-Making

ATS 2.0 is a decision-support system, not an autonomous hiring system.

Recruiters retain control over:

- Practical assessments.
- Interview evaluations.
- Credential verification.
- Shortlisting.
- Recruitment status.
- Final selection.

Recruitment decisions are recorded with reasoning, reviewer information and timestamps.

---

## 5. How the Solution Works

### Step 1 — Enter the Application

Users can enter through:

- Guest workspace.
- Permanent organization account.
- Public demonstration.

### Step 2 — Create an Organization

Select the relevant environment:

- Corporate.
- Campus.

### Step 3 — Create a Vacancy

Define the role, required skills, preferred skills and assessment criteria.

Choose a predefined rubric or configure a role-specific rubric.

### Step 4 — Upload Resumes

Upload candidate resumes individually or in batches.

Documents are validated and stored using organization-specific access controls.

### Step 5 — Automatic Processing

The system automatically performs:

1. Resume extraction.
2. Candidate information identification.
3. Technical claim extraction.
4. Eligible GitHub repository verification.
5. Evidence validation.
6. Deterministic assessment.
7. Gemini-assisted reading notes.
8. Ranking and visualization updates.

Processing progress is persisted.

Transient failures can be retried, and a damaged document does not prevent other candidates from being processed.

### Step 6 — Review Results

Recruiters can inspect:

- Candidate profiles.
- Assessment scores.
- Evidence coverage.
- Repository findings.
- AI reading notes.
- Interview questions.
- Performance charts.
- Candidate rankings.
- Criterion-level comparisons.

### Step 7 — Record Human Assessments

Recruiters can record practical assessment results, interview scores and other human-reviewed criteria.

Relevant evaluations and rankings update accordingly.

### Step 8 — Make a Recruitment Decision

The recruiter records the final decision with appropriate reasoning.

Assessment records and decision history remain available for review.

---

## 6. System Workflow

```mermaid
flowchart TD
    A[Enter ATS 2.0] --> B[Guest or Permanent Workspace]
    B --> C[Corporate or Campus]
    C --> D[Create Vacancy]
    D --> E[Configure Assessment Rubric]
    E --> F[Upload Candidate Resumes]
    F --> G[Resume Extraction]
    G --> H[Candidate and Claim Identification]
    H --> I[GitHub Evidence Verification]
    I --> J[Deterministic Assessment]
    J --> K[Gemini Reading Notes]
    K --> L[Automatic Ranking]
    L --> M[Performance Charts and Comparison]
    M --> N[Human Review]
    N --> O[Recruitment Decision]
```

---

## 7. System Architecture

ATS 2.0 uses a shared assessment engine across Corporate and Campus environments.

```mermaid
flowchart TD
    A[Next.js and React Interface] --> B[Application Server]
    B --> C[Resume Processing]
    B --> D[Assessment Engine]
    B --> E[GitHub Verification]
    B --> F[Gemini Assistance]
    B --> G[Supabase Authentication]
    B --> H[Supabase PostgreSQL]
    B --> I[Private Document Storage]
    C --> D
    E --> D
    D --> J[Scores and Coverage]
    F --> K[Reading Notes]
    J --> L[Ranking and Visual Analytics]
    K --> L
    L --> M[Human Review]
```

### Frontend

Provides the user interface, workspace navigation, vacancy management, candidate profiles, assessment reports and interactive visualizations.

### Application Server

Handles authorization, document processing, evidence verification, assessment calculations and external API communication.

### Database

Stores organizations, memberships, vacancies, rubric versions, candidates, documents, evaluations, processing jobs and recruitment decisions.

### External Integrations

- GitHub REST API for public repository inspection.
- Gemini API for supplementary semantic analysis.

### Automated Processing

Persisted processing jobs track candidate assessment stages, retry transient failures and support recovery of interrupted work.

Processing concurrency is bounded to control resource usage.

Relevant changes can trigger reevaluation without unnecessarily repeating completed repository checks.

---

## 8. Assessment Templates

### Corporate Templates

| Template | Purpose |
|---|---|
| Software Engineering | Technical skills, software projects and engineering readiness. |
| Data and AI | Data analysis, machine learning and relevant implementation evidence. |
| Business and Operations | Business qualifications, experience and operational capabilities. |

### Campus Templates

| Template | Purpose |
|---|---|
| Student Placement Readiness | Student skills, project evidence and placement preparation. |
| Faculty Recruitment | Academic qualifications, publications, teaching experience and specialization. |

Assessment rubrics are configurable according to institutional or organizational requirements.

---

## 9. Key Features

| Feature | Description |
|---|---|
| Guest Access | Enter an isolated workspace without manual registration. |
| Dual Environment | Corporate and Campus modes using one shared engine. |
| Bulk Resume Upload | Process multiple candidate documents. |
| Automatic Processing | Automatically initiate verification, assessment and reading notes. |
| GitHub Verification | Inspect relevant public repository evidence. |
| Evidence Citations | Display validated file paths and source excerpts. |
| Explainable Scoring | Show criterion-level scores and their basis. |
| Assessment Coverage | Distinguish incomplete assessments from completed evaluations. |
| Gemini Assistance | Generate supplementary candidate insights and interview questions. |
| Automatic Ranking | Update candidate leaderboards as assessments change. |
| Visual Comparison | Display performance column charts and criterion comparisons. |
| Human Review | Preserve recruiter control over assessment and decisions. |
| Audit History | Record relevant organizational actions and decisions. |
| Data Export | Export candidate assessment information. |
| Campus Analytics | Identify placement readiness and skill gaps. |
| Public Demo | Explore the product using fictional demonstration data. |

---

## 10. Innovation and Differentiation

### Evidence Instead of Keywords

The system distinguishes between skills stated in a resume and implementation evidence observable in a repository.

### Explainable Assessment

Scores are accompanied by criterion-level information, evidence coverage and explicit limitations.

### Repository Relationship Awareness

Third-party projects and tutorial repositories are not automatically credited as personal candidate achievements.

### Uncertainty-Aware Verification

Unavailable information is not automatically interpreted as a negative finding.

### Automated Recruitment Workflow

Resume processing, repository verification, assessment, AI reading notes and candidate comparison are integrated into one workflow.

### Shared Campus and Industry Engine

A single configurable architecture supports corporate recruitment, student placement and faculty recruitment.

### Human-Controlled Decisions

Automated assessment supports recruitment decisions without replacing human judgment.

---

## 11. Technology Stack

| Technology | Purpose |
|---|---|
| Next.js 16 | Full-stack application framework |
| React 19 | Interactive user interface |
| TypeScript | Type-safe application development |
| Tailwind CSS | Responsive interface styling |
| Lucide React | Interface icons |
| Supabase Auth | Permanent and anonymous authentication |
| PostgreSQL | Relational database |
| Supabase Storage | Private candidate document storage |
| GitHub REST API | Public repository verification |
| Gemini API | Supplementary semantic analysis |
| PDF.js | PDF text extraction |
| Zod | Input and structured output validation |
| Vitest | Automated testing |
| PGlite | Database and migration testing |
| ESLint | Code quality checks |
| Vercel | Public application deployment |

---

## 12. Security and Privacy

### Workspace Isolation

Organization data is protected using PostgreSQL Row Level Security.

Access is restricted according to authenticated identity, organization membership and role.

Guest users receive individual anonymous identities rather than sharing a common account.

### Private Document Storage

Candidate documents are stored in a private storage bucket.

Document access requires appropriate organization permissions.

Temporary signed URLs are used for authorized document retrieval.

### Repository Security

Repository verification is restricted to validated public GitHub URLs.

The system applies file, request, size and execution-time limits.

Candidate code is never executed.

### Assessment Integrity

Computed assessment results, forensic reports and AI notes are recorded through validated database functions.

Signed result verification helps prevent unauthorized modification of computed assessments.

### AI Safety

Resume text and repository content are treated as untrusted input.

Structured model responses are validated.

Unsupported citations and observations are removed or downgraded.

Personal identifiers and links are removed from candidate text before relevant Gemini requests, although this does not guarantee complete anonymization.

### Credential Protection

External API credentials remain server-side.

Secret keys are not included in the public repository.

### Human Oversight

The application does not automatically reject or select candidates.

Recruitment decisions remain under human control.

---

## 13. Demonstration Instructions

### Option A — Guest Workspace

1. Open https://ats-2-0.vercel.app/guest.
2. Select Enter workspace.
3. Create a Corporate or Campus organization.
4. Create a vacancy.
5. Configure the assessment criteria.
6. Upload synthetic candidate resumes.
7. Observe automatic candidate processing.
8. Review assessment results and evidence.
9. Explore candidate rankings and performance charts.
10. Record a human assessment or recruitment decision.

External verification and AI features depend on service availability.

### Option B — Interactive Public Demo

1. Open https://ats-2-0.vercel.app/demo.
2. Select Load Sample Hiring Batch.
3. Explore candidate scorecards.
4. Inspect forensic reports.
5. Review automatic rankings and performance charts.
6. Compare assessment criteria.
7. Record a demonstration recruitment decision.
8. Switch to Campus mode.
9. Explore placement readiness and faculty recruitment.
10. Use Reset Demo to clear demonstration data.

The sample batch contains fictional candidates and synthetic repository snapshots.

The sample demonstration does not require live GitHub or Gemini services.

Demonstration results are not represented as real candidate assessments.

---

## 14. Live and Demonstration Functionality

| Functionality | Data Source |
|---|---|
| Guest and permanent authentication | Live Supabase |
| Organization management | Live Supabase |
| Vacancy and rubric management | Live application |
| Workspace resume ingestion | Live application |
| Candidate assessment | Deterministic assessment engine |
| Workspace repository verification | Live GitHub REST API |
| Workspace AI reading notes | Gemini API, when available |
| Candidate rankings | Computed assessment results |
| Performance charts | Computed assessment results |
| Recruitment decisions | Live Supabase |
| Audit history | Live Supabase |
| Public sample batch | Clearly identified synthetic data |
| Public sample forensic reports | Bundled synthetic repository snapshots |

---

## 15. Local Installation

### Prerequisites

- Node.js compatible with the project.
- npm.
- Git.
- Supabase project for organization workspaces.
- GitHub API token for higher request limits.
- Gemini API key for optional AI assistance.

### Clone the Repository

```bash
git clone https://github.com/atifmain1234-afk/ATS-2.0.git
cd ATS-2.0
```

### Install Dependencies

```bash
npm install
```

### Configure Environment Variables

```bash
cp .env.example .env.local
```

Configure the required values in `.env.local`.

### Start Development Server

```bash
npm run dev
```

Open:

http://localhost:3000

### Run Tests

```bash
npm test
```

### Validate and Build

```bash
npm run lint
npm run typecheck
npm run build
```

---

## 16. Environment Variables

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `NEXT_PUBLIC_SITE_URL` | Optional canonical application URL |
| `EVALUATION_SIGNING_KEY` | Server-side assessment integrity signing key |
| `GITHUB_TOKEN` | GitHub API authentication |
| `GEMINI_API_KEY` | Gemini API authentication |
| `GEMINI_MODEL` | Optional Gemini model configuration |
| `AI_ENABLED` | Optional AI feature configuration |
| `AI_DAILY_CAP` | Optional AI usage limit |

Secret values must not be committed to GitHub.

The application does not require the Supabase service-role key for its normal operation.

### Supabase Setup

1. Create a Supabase project.
2. Apply the versioned migrations in `supabase/migrations/`.
3. Configure the production Site URL and authorized authentication redirects.
4. Enable anonymous sign-ins for guest access.
5. Configure email confirmation and custom SMTP for permanent accounts.
6. Configure the confirmation and password recovery templates to use the application's token-hash confirmation route.
7. Configure appropriate authentication rate limits and abuse protection.
8. Set the required application environment variables.
9. Deploy or redeploy the application.

---

## 17. Testing and Quality Assurance

The application includes automated tests covering:

- Authentication and protected routes.
- Organization isolation.
- Database access policies.
- Role-based permissions.
- Resume extraction.
- Multi-column and unreliable document layouts.
- GitHub URL validation.
- Repository verification.
- Evidence citation validation.
- Assessment calculations.
- Missing evidence handling.
- Rubric validation.
- Processing retries.
- External service failure handling.
- Candidate ranking.
- AI output validation.
- Public demonstration functionality.

### Recorded Release Results

| Check | Recorded Result |
|---|---|
| Automated tests | 333 passed |
| TypeScript validation | Passed |
| ESLint | Passed |
| Production build | Passed |
| Dependency security audit | 0 reported vulnerabilities |
| Production deployment | Successful |

These results were recorded before the guest access update.

Guest entry and workspace isolation have subsequently undergone manual verification. The earlier automated test results should not be interpreted as complete automated coverage of the new guest workflow.

---

## 18. Assumptions Made

The solution is developed under the following assumptions:

1. Organizations have appropriate authorization to process uploaded candidate documents.

2. Candidates do not require individual platform accounts.

3. Recruiters and institutional administrators are responsible for configuring suitable assessment criteria.

4. Public GitHub repositories can provide supplementary evidence of technical implementation.

5. Repository availability and implementation evidence do not conclusively establish personal authorship.

6. Missing evidence does not establish dishonesty or lack of competence.

7. Resume extraction quality depends on document formatting and text availability.

8. AI-generated observations are supplementary and require appropriate human interpretation.

9. Deterministic assessment criteria provide a more transparent evaluation basis than unexplained AI-generated match percentages.

10. Practical assessments, interviews and credential verification may require human participation.

11. Final recruitment decisions remain under human control.

12. Guest sessions are associated with the browser and may become inaccessible after signing out or clearing browser data.

13. Guest and demonstration workspaces should use synthetic candidate documents during hackathon evaluation.

14. External API availability and infrastructure usage limits may affect processing.

15. Corporate and Campus assessment requirements can be supported through a shared configurable engine.

---

## 19. Known Limitations

- Repository verification supports accessible public GitHub repositories.
- Static analysis examines a bounded sample of repository files.
- Repository inspection cannot conclusively establish authorship, code quality or runtime correctness.
- Scanned resumes require manual correction because OCR is not implemented.
- Workspace PDF extraction is limited to the first 10 pages; the public demo reads up to 8 pages.
- Workspace uploads are limited to supported PDF documents and configured file-size limits.
- Faculty publications and academic credentials may require external human verification.
- Deduplication uses available identifiers such as email, phone and document hashes.
- Gemini and GitHub features depend on external service availability.
- Automatic processing runs within supported server execution limits. Unfinished jobs resume when the workspace is reopened; an independent scheduled background worker is not implemented.
- Guest sessions do not provide permanent account recovery.
- Public guest access requires additional abuse prevention, resource quotas and abandoned-workspace management before unrestricted production use.
- Email confirmation and custom SMTP are configured for permanent accounts, but additional authentication hardening is recommended before processing real candidate data.
- Assessment rubrics and thresholds require organization-specific review.
- Automated testing includes mocked external services and does not establish that every possible production workflow has been independently verified.

---

## 20. Project Status

ATS 2.0 is a publicly deployed hackathon MVP implementing:

- Corporate and Campus workspaces.
- Guest and permanent account access.
- Configurable assessment rubrics.
- Resume ingestion.
- Repository evidence verification.
- Deterministic candidate assessment.
- Gemini-assisted reading notes.
- Automated processing.
- Candidate ranking and visual comparison.
- Human assessment and recruitment decisions.
- Organization-specific data access.
- Audit history and exports.
- Interactive public demonstration.

The application is designed to demonstrate practical recruitment and placement intelligence while preserving transparency, evidence limitations and human oversight.

---

## Conclusion

ATS 2.0 addresses the limitations of conventional resume screening by connecting candidate claims with observable evidence, transparent assessment criteria and structured human review.

Its shared Corporate and Campus architecture supports both industrial recruitment and educational placement workflows.

The objective is not to replace recruiters or institutional decision-makers, but to provide them with better-organized information, clearer evidence and more efficient assessment workflows.

**Evaluate evidence, not just resumes.**
