import { extractRepoUrls, parseRepoUrl } from "./github";

/**
 * Resume claim extraction.
 *
 * Only coherent technical implementation assertions are verified against repositories. Job titles, section
 * headings, contact details, education lines and bare skill lists are excluded (ATS-003). Compound sentences
 * are split into atomic claims, each keeping its original sentence and page (ATS-004). A claim is linked to a
 * repository only when the resume itself establishes it (the link appears in the same project block).
 */

export type LineKind = "heading" | "contact" | "education" | "skills" | "experience" | "implementation" | "other";

export type RepoRelation = "personal" | "collaborative" | "fork_or_tutorial" | "third_party" | "unclear";

export interface ClaimDetail {
  /** Atomic claim text, as written (lightly trimmed). */
  text: string;
  /** The full sentence it came from. */
  context: string;
  page?: number;
  kind: "implementation" | "experience";
  /** Repository the resume associates with this claim. */
  repo?: string;
  /** Set when the page's reading order is unreliable: the claim is shown for review, not verified. */
  unreliable?: boolean;
}

export interface RepoLink {
  url: string;
  relation: RepoRelation;
  /** Why: the resume wording or profile ownership that led to the classification. */
  basis: string;
  page?: number;
}

const IMPL_VERBS = "built|build|develop(?:ed)?|implement(?:ed)?|design(?:ed)?|creat(?:ed|e)|integrat(?:ed|e)|deploy(?:ed)?|train(?:ed)?|fine[- ]tuned|automat(?:ed|e)|wrote|written|engineer(?:ed)|architect(?:ed)|containeri[sz]ed|dockeri[sz]ed|clean(?:ed)|preprocess(?:ed)|analy[sz](?:ed)|evaluat(?:ed)|generat(?:ed)|visuali[sz](?:ed)|optimi[sz](?:ed)|migrat(?:ed)|scrap(?:ed)|tested|configur(?:ed)|set up|refactor(?:ed)|add(?:ed)|used|using|launch(?:ed)|reduc(?:ed)|improv(?:ed)|made|coded|programmed|published|served|exposed|connected|stored|processed|extracted|classif(?:ied)|predict(?:ed)|benchmark(?:ed)|modell?ed|authored|export(?:ed)?|plotted|monitored|indexed|cached|parallel(?:ised|ized)";
const VERB_RE = new RegExp(`\\b(${IMPL_VERBS})\\b`, "i");
const LEADING_VERB_RE = new RegExp(`^(?:and\\s+|then\\s+|also\\s+)?(${IMPL_VERBS})\\b`, "i");
const TECH_RE = /\b(api|apis|rest|graphql|database|sql|postgres(?:ql)?|mysql|sqlite|mongo(?:db)?|redis|docker|kubernetes|k8s|ci\/?cd|pipeline|model|cnn|rnn|lstm|neural|network|classifier|regression|nlp|bert|transformers?|llm|gpt|gemini|openai|pandas|numpy|scikit|sklearn|pytorch|tensorflow|keras|react|next\.?js|node|express|django|flask|fastapi|spring|java|python|typescript|javascript|frontend|backend|dashboard|chart|visuali[sz]ation|report|precision|recall|accuracy|f1|dataset|data|etl|scraper|crawler|websocket|real[- ]?time|auth(?:entication)?|jwt|oauth|stripe|payments?|aws|gcp|azure|vercel|heroku|render|netlify|tests?|unit tests|pytest|jest|cache|queue|microservices?|app|application|website|bot|chatbot|server|inference|deployment|container|cloud|sentiment|recommend(?:er|ation)|search|embedding|vector|machine learning|ml|ai|auto-?grader|grader|notebook|algorithm|lab manual)s?\b/i;
const ROLE_WORDS = /\b(intern|engineer|developer|analyst|scientist|student|manager|lead|consultant|associate|fellow|trainee|volunteer|assistant|candidate|architect|designer|specialist|researcher|professor|lecturer)\b/i;
const EDU_RE = /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|bachelor|master|b\.?sc|m\.?sc|mca|bca|mba|ph\.?d|university|college|institute|school|cgpa|gpa|percentage|class (x|xii|10|12)|10th|12th|semester|graduat(ed|ion)|degree|diploma)\b/i;
const CONTACT_RE = /(@[a-z0-9-]+\.[a-z]{2,}|\+?\d[\d\s()-]{8,}\d|linkedin\.com|github\.com\/[A-Za-z0-9-]+\/?$|portfolio|www\.)/i;
const SECTION_RE = /^(summary|profile|objective|about( me)?|skills|technical skills|core competencies|experience|work experience|professional experience|internships?|projects?|personal projects|academic projects|education|certifications?|achievements|awards|publications|languages|interests|hobbies|contact|references|tools|technologies|activities|extra[- ]curricular|positions of responsibility)\s*:?$/i;
const EXPERIENCE_RE = /\b(\d+(\.\d+)?\+?\s*(years?|yrs|months?)\b.*\b(experience|working|work)|worked (as|at|on|with)|interned at|internship at)\b/i;
const MONTH_YEAR_RANGE = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:present|current|now|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(?:19|20)\d{2})\b/i;

/** What kind of line this is. Only "implementation" (and "experience") lines can become claims. */
export function classifyLine(raw: string): LineKind {
  const line = raw.replace(/^[-–—*•●▪◦·\s]+/, "").trim();
  if (!line) return "other";
  if (SECTION_RE.test(line)) return "heading";
  const words = line.split(/\s+/).length;
  const hasVerb = VERB_RE.test(line);
  if (CONTACT_RE.test(line) && !hasVerb) return "contact";
  // "AI Engineer Intern | Synthetic candidate", "Software Developer — Acme (2023–2024)": titles, not claims.
  if (!hasVerb && (/[|•·]/.test(line) || ROLE_WORDS.test(line) || MONTH_YEAR_RANGE.test(line)) && words <= 14) return "heading";
  if (EDU_RE.test(line) && !hasVerb) return "education";
  if (/^(skills|technical skills|tools|technologies|languages|frameworks)\s*[:\-]/i.test(line)) return "skills";
  if (!hasVerb && (line.match(/,/g)?.length ?? 0) >= 2) return "skills";
  if (EXPERIENCE_RE.test(line)) return "experience";
  if (hasVerb && TECH_RE.test(line) && words >= 4) return "implementation";
  if (!hasVerb && words <= 6) return "heading";
  return "other";
}

const clean = (s: string) => s.replace(/^[-–—*•●▪◦·\s]+/, "").replace(/\s+/g, " ").replace(/[\s,;:.]+$/, "").trim();

/**
 * Splits a sentence into atomic claims at clause boundaries that start with an implementation verb:
 * "Trained a CNN in PyTorch, integrated a SQL database and deployed it with Docker" → three claims.
 * "Built APIs with Flask and PostgreSQL" stays one claim (no new verb after "and").
 */
export function atomize(sentence: string): string[] {
  const s = clean(sentence);
  // Keep the separators so unsplit parts are rejoined exactly as written.
  const tokens = s.split(/(\s*(?:;|,\s+and\s+|,|\s+and\s+|\s+then\s+|\s+while\s+)\s*)/i);
  const out: string[] = [];
  let buf = tokens[0] ?? "";
  for (let i = 1; i < tokens.length; i += 2) {
    const sep = tokens[i], part = tokens[i + 1] ?? "";
    if (!part) continue;
    if (LEADING_VERB_RE.test(part) && part.split(/\s+/).length >= 2) { out.push(buf); buf = part; }
    else buf += sep + part;
  }
  if (buf) out.push(buf);
  return out.map(clean).filter((c) => c.length >= 12 && c.split(/\s+/).length >= 3);
}

/** Sentences of a line block. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z])|\s*[•●▪◦]\s*/).map((x) => x.trim()).filter(Boolean);

/** The candidate's GitHub username, from a profile link (github.com/<user>) in the resume. */
export function githubProfileUser(text: string): string | null {
  const m = /(?:^|[\s(])(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/?(?=$|[\s),;|])/im.exec(text);
  return m ? m[1].toLowerCase() : null;
}

const REL = {
  third_party: /\b(learn(?:ed|t|ing)\s+(?:from|with|resources?)|learning resources?|reference[sd]?|referred|studied|study(?:ing)?\s+the|followed|follow(?:ing)? along|tutorial|course(?:work)?\s+(?:material|repo)|inspired by|reading the source|resources?\s*:|bookmarked|recommended (?:reading|repos?))\b/i,
  fork: /\b(fork(?:ed)?|clone[d]? of|based on (?:the )?(?:tutorial|template|starter)|starter (?:kit|template)|boilerplate)\b/i,
  collaborative: /\b(team|teammates?|collaborat\w*|contribut(?:ed|or|ions?)|group project|co[- ]?(?:authored|developed|built)|open[- ]source contribution|pull requests?|hackathon team|with \d+ (?:others|members))\b/i,
  personal: new RegExp(`\\b(my|personal|own|solo|independently|${IMPL_VERBS})\\b`, "i"),
};

/** Lines around a repository link (same page, the link line plus neighbours inside its block). */
function contextFor(lines: string[], i: number): string {
  const out = [lines[i]];
  for (let j = i - 1; j >= Math.max(0, i - 2); j--) { if (classifyLine(lines[j]) === "heading" && !/github/i.test(lines[j])) { out.unshift(lines[j]); break; } out.unshift(lines[j]); }
  for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) { if (classifyLine(lines[j]) === "heading") break; out.push(lines[j]); }
  return out.join(" ");
}

/** How each repository relates to the candidate, from the resume's own words. A link alone proves nothing. */
export function repoRelations(pages: string[], repos: string[]): RepoLink[] {
  const user = githubProfileUser(pages.join("\n"));
  return repos.map((url) => {
    const p = parseRepoUrl(url);
    const path = p ? `github.com/${p.owner}/${p.repo}`.toLowerCase() : url.toLowerCase();
    for (let pi = 0; pi < pages.length; pi++) {
      const lines = pages[pi].split("\n");
      const i = lines.findIndex((l) => l.toLowerCase().includes(path));
      if (i === -1) continue;
      const ctx = contextFor(lines, i).replace(/https?:\/\/\S+|github\.com\/\S+/gi, " ");
      const quote = clean(ctx).slice(0, 160);
      if (REL.third_party.test(ctx)) return { url, relation: "third_party" as const, basis: `Resume describes it as a reference or learning resource: "${quote}"`, page: pi + 1 };
      if (REL.fork.test(ctx)) return { url, relation: "fork_or_tutorial" as const, basis: `Resume describes it as a fork, tutorial or template: "${quote}"`, page: pi + 1 };
      if (REL.collaborative.test(ctx)) return { url, relation: "collaborative" as const, basis: `Resume describes team or contributed work: "${quote}"`, page: pi + 1 };
      if (user && p && p.owner.toLowerCase() === user) return { url, relation: "personal" as const, basis: `Owned by the GitHub profile linked in the resume (${user}). Ownership does not prove who wrote each feature.`, page: pi + 1 };
      if (REL.personal.test(ctx)) return { url, relation: "personal" as const, basis: `Listed by the candidate as their own project: "${quote}"`, page: pi + 1 };
      return { url, relation: "unclear" as const, basis: "The resume links this repository without saying how the candidate was involved.", page: pi + 1 };
    }
    if (user && p && p.owner.toLowerCase() === user) return { url, relation: "personal" as const, basis: `Owned by the GitHub profile linked in the resume (${user}).` };
    return { url, relation: "unclear" as const, basis: "Added without resume context." };
  });
}

/** Relations whose findings can count as the candidate's own project evidence. */
export const CREDITED: RepoRelation[] = ["personal", "collaborative"];
export const RELATION_LABEL: Record<RepoRelation, string> = {
  personal: "Candidate's own project (declared)",
  collaborative: "Team or contributed project (declared)",
  fork_or_tutorial: "Fork, tutorial or template",
  third_party: "Third-party reference or learning resource",
  unclear: "Relationship to the candidate unclear",
};

/**
 * Atomic technical claims with their source sentence and page. Repository association: a claim belongs to a
 * repository when the link appears in the same project block (between two headings) on the same page.
 */
export function extractClaimDetails(pages: string[], opts: { unreliablePages?: number[]; max?: number } = {}): ClaimDetail[] {
  const max = opts.max ?? 16;
  const out: ClaimDetail[] = [];
  const seen = new Set<string>();
  pages.forEach((pageText, pi) => {
    const lines = pageText.split("\n").map((l) => l.trim()).filter(Boolean);
    let blockRepo: string | undefined;
    // Pre-scan each block for its repository link.
    const blockRepos: (string | undefined)[] = [];
    let start = 0;
    const flush = (end: number) => {
      const repo = extractRepoUrls(lines.slice(start, end).join("\n"), 1)[0];
      for (let k = start; k < end; k++) blockRepos[k] = repo;
    };
    lines.forEach((l, i) => { if (i > start && classifyLine(l) === "heading" && !/github\.com/i.test(l)) { flush(i); start = i; } });
    flush(lines.length);
    lines.forEach((line, i) => {
      blockRepo = blockRepos[i];
      const kind = classifyLine(line);
      if (kind !== "implementation" && kind !== "experience") return;
      for (const sentence of sentences(line)) {
        const ctx = clean(sentence);
        if (!ctx) continue;
        const atoms = kind === "implementation" ? atomize(ctx) : [ctx];
        for (const a of atoms) {
          if (kind === "implementation" && !(VERB_RE.test(a) && TECH_RE.test(a))) continue;
          const key = a.toLowerCase().slice(0, 80);
          if (seen.has(key) || out.length >= max) continue;
          seen.add(key);
          out.push({ text: a, context: ctx, page: pi + 1, kind, repo: blockRepo, unreliable: opts.unreliablePages?.includes(pi + 1) || undefined });
        }
      }
    });
  });
  return out;
}

/** Back-compatible list of claim texts (implementation claims only). */
export const claimTexts = (d: ClaimDetail[]) => d.filter((c) => c.kind === "implementation").map((c) => c.text);
