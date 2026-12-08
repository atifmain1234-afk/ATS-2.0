/** Canonical skills with aliases (resume text) and evidence signals (deps / paths / code). */
export interface SkillDef {
  name: string;
  aliases: string[];
  deps: string[];
  code: RegExp[];
}

export const SKILLS: SkillDef[] = [
  { name: "React", aliases: ["react", "reactjs", "react.js"], deps: ["react", "react-dom"], code: [/useState\(|useEffect\(|useReducer\(/] },
  { name: "Next.js", aliases: ["next.js", "nextjs", "next js"], deps: ["next"], code: [/export default (async )?function \w+(Page|Layout)\b|generateMetadata\(|NextResponse\./] },
  { name: "TypeScript", aliases: ["typescript"], deps: ["typescript"], code: [/:\s*(string|number|boolean)\b.*[;,)=]/] },
  { name: "JavaScript", aliases: ["javascript", "es6"], deps: [], code: [/\bfunction\b|=>/] },
  { name: "Node.js", aliases: ["node.js", "nodejs", "node js"], deps: ["express", "fastify", "koa", "@nestjs/core"], code: [/require\(["']|process\.env/] },
  { name: "Express", aliases: ["express", "express.js"], deps: ["express"], code: [/express\(\)/] },
  { name: "Python", aliases: ["python"], deps: [], code: [/^\s*def \w+\(|^import \w+|^from \w+ import/m] },
  { name: "Django", aliases: ["django"], deps: ["django"], code: [/models\.Model\)|urlpatterns\s*=|def \w+\(request\b/] },
  { name: "Flask", aliases: ["flask"], deps: ["flask"], code: [/Flask\(__name__\)/] },
  { name: "FastAPI", aliases: ["fastapi"], deps: ["fastapi"], code: [/FastAPI\(/] },
  { name: "Machine Learning", aliases: ["machine learning", "ml", "scikit-learn", "sklearn"], deps: ["scikit-learn", "sklearn", "xgboost", "numpy", "pandas"], code: [/\.fit\(|train_test_split/] },
  { name: "Deep Learning", aliases: ["deep learning", "neural network", "pytorch", "tensorflow", "keras"], deps: ["torch", "tensorflow", "keras"], code: [/nn\.Module|Sequential\(/] },
  { name: "NLP", aliases: ["nlp", "natural language", "transformers", "llm"], deps: ["transformers", "nltk", "spacy", "openai", "langchain"], code: [/from_pretrained\(|pipeline\(\s*["']|spacy\.load\(|nltk\.\w+\(/] },
  { name: "SQL", aliases: ["sql", "postgresql", "postgres", "mysql", "sqlite"], deps: ["pg", "mysql", "mysql2", "sqlite3", "psycopg2", "sqlalchemy", "prisma", "knex"], code: [/\bSELECT\b.*\bFROM\b|CREATE TABLE/i] },
  { name: "MongoDB", aliases: ["mongodb", "mongo", "mongoose"], deps: ["mongoose", "mongodb", "pymongo"], code: [/mongoose\.|MongoClient/] },
  { name: "Docker", aliases: ["docker", "containers"], deps: [], code: [/^FROM \w+/m] },
  { name: "Testing", aliases: ["unit test", "testing", "jest", "pytest", "vitest", "tdd"], deps: ["jest", "vitest", "mocha", "pytest", "cypress", "playwright"], code: [/\b(describe|it|test)\(|def test_/] },
  { name: "REST APIs", aliases: ["rest", "rest api", "restful", "api"], deps: ["express", "fastapi", "flask", "axios"], code: [/app\.(get|post|put|delete)\(|@app\.(get|post)|export (async )?function (GET|POST)/] },
  { name: "Authentication", aliases: ["authentication", "jwt", "oauth", "auth"], deps: ["jsonwebtoken", "passport", "bcrypt", "bcryptjs", "next-auth", "pyjwt", "authlib"], code: [/jwt\.|bcrypt|passport\./i] },
  { name: "Git", aliases: ["git", "github"], deps: [], code: [] },
  { name: "AWS", aliases: ["aws", "ec2", "s3", "lambda"], deps: ["aws-sdk", "boto3", "@aws-sdk/client-s3"], code: [/boto3|aws-sdk/] },
  { name: "Java", aliases: ["java", "spring boot", "spring"], deps: ["spring-boot"], code: [/public class \w+/] },
  { name: "C++", aliases: ["c++", "cpp"], deps: [], code: [/#include\s*</] },
  { name: "Tailwind CSS", aliases: ["tailwind", "tailwindcss"], deps: ["tailwindcss"], code: [] },
  { name: "Data Analysis", aliases: ["data analysis", "pandas", "numpy", "data science"], deps: ["pandas", "numpy", "matplotlib"], code: [/pd\.read_csv|DataFrame/] },
  { name: "Communication", aliases: ["communication", "presentation", "teamwork", "leadership"], deps: [], code: [] },
];

export function findSkills(text: string): string[] {
  const t = ` ${text.toLowerCase()} `;
  return SKILLS.filter((s) =>
    s.aliases.some((a) => {
      const esc = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?<![a-z0-9+#])${esc}(?![a-z0-9+#])`, "i").test(t);
    }),
  ).map((s) => s.name);
}

/** Skills shown by implementation code (not by a dependency declaration, an import or a file name alone). */
export function evidencedSkills(deps: string[], files: Record<string, string>, tree: string[]): string[] {
  void deps;
  const hasPath = (re: RegExp) => tree.some((p) => re.test(p));
  const NON_CODE = /^\s*(import\s|from\s+[\w.]+\s+import\s|#include|\/\/|#|\*|\/\*|const\s+\w+\s*=\s*require\()/;
  const codeLines = Object.values(files).map((c) => c.split("\n").filter((l) => l.trim() && !NON_CODE.test(l)).join("\n"));
  const out: string[] = [];
  for (const s of SKILLS) {
    let ok = s.code.length > 0 && codeLines.some((c) => s.code.some((r) => r.test(c)));
    // Language and build skills: having files written in that language or a build file is itself usage.
    if (s.name === "Docker") ok = hasPath(/(^|\/)Dockerfile$/);
    if (s.name === "TypeScript") ok = hasPath(/\.tsx?$/);
    if (s.name === "Python") ok = hasPath(/\.py$/);
    if (s.name === "Java") ok = hasPath(/\.java$/);
    if (s.name === "C++") ok = hasPath(/\.(cpp|hpp|cc)$/);
    if (s.name === "Testing") ok = hasPath(/(\.test\.|\.spec\.|(^|\/)tests?\/|test_.*\.py)/);
    if (s.name === "Git" || s.name === "Communication") ok = false;
    if (ok) out.push(s.name);
  }
  return out;
}
