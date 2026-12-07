import type { Profile } from "./types";

const uniq = (a: string[], n = 6) => [...new Set(a.map((x) => x.trim()).filter(Boolean))].slice(0, n);

/** A phone number: 9–13 digits with common separators, not a run of years or a date range. */
export function findPhone(text: string): string | undefined {
  for (const m of text.matchAll(/\+?\(?\d[\d\s().-]{7,20}\d/g)) {
    const raw = m[0].trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 9 || digits.length > 13) continue;
    const groups = raw.split(/[^\d]+/).filter(Boolean);
    if (groups.length > 1 && groups.every((g) => /^(19|20)\d\d$/.test(g))) continue; // 2019 - 2023
    if (/^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(raw) || /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$/.test(raw)) continue; // dates
    return raw;
  }
  return undefined;
}

/** Deterministic profile extraction. Fields that are not present stay empty; nothing is invented. */
export function extractProfile(text: string): Profile {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const phone = findPhone(text);
  const education = lines.filter((l) => /\b(ph\.?d|m\.?\s?tech|b\.?\s?tech|m\.?\s?sc|b\.?\s?sc|mba|bca|mca|bachelor|master|diploma|university|college|cgpa)\b/i.test(l) && l.length < 200);
  const experience = lines.filter((l) => /\b(intern(ship)?|engineer|developer|analyst|lecturer|professor|manager|\d+\s*(years?|yrs|months?))\b/i.test(l) && l.length < 200 && !/^skills?:/i.test(l));
  const certifications = lines.filter((l) => /\b(certif(ied|ication|icate)|nptel|coursera|udemy|aws certified|azure)\b/i.test(l) && l.length < 200);
  const publications = lines.filter((l) => /\b(publications?|journal|conference|ieee|springer|scopus|published|patent)\b/i.test(l) && l.length < 220);
  const links = uniq([...(text.match(/https?:\/\/[^\s)]+/gi) ?? [])].map((u) => u.replace(/[.,;]+$/, "")), 8);
  return { email, phone, education: uniq(education, 4), experience: uniq(experience, 5), certifications: uniq(certifications, 4), publications: uniq(publications, 4), links };
}
