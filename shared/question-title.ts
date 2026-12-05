/**
 * How a question's title reads (invariant 254, `a-question-number-stays-quiet`). The title is the heading; the
 * number (Q232) is only a reference, so people see it after the title in small muted text (client/question-title.tsx
 * `QuestionTitle`), or at the start of a row's meta line. A surface never builds "Q232 · title" for people to read.
 */
type Titled = { id: string; title: string };

/** What a screen reader hears: the title, then the number ("Retry declined cards?, Q12"). */
export const questionSpoken = (q: Titled): string => `${q.title}, ${q.id}`;

/**
 * "Q12 · Retry declined cards?": only for text an agent reads (a More context ask, the activity log), where the number
 * is how it finds the question. Never drawn as a title.
 */
export const questionRefForAgent = (q: Titled): string => `${q.id} · ${q.title}`;

/**
 * "Q12 · Retry declined cards?" where it opens a row's meta line, never its title: Home's line under the workspace name
 * (shared/headline.ts), muted, where the number is the start of the line rather than the heading.
 */
export const questionMetaLine = (q: { questionId: string; title: string }): string => `${q.questionId} · ${q.title}`;

/**
 * True when a title people read leads with a question number ("Q12 · …", "Q12: …", "Q12 Retry…"). What the invariant
 * and tests/question-number-quiet.test.ts check every drawn title against.
 */
export const leadsWithQuestionNumber = (title: string): boolean => /^\s*Q\d+\b/.test(title);
