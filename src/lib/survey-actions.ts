/**
 * HR analytics, PIECE A2: the action tracker for survey results. Pure rules. An action records what management is doing about what a survey showed: a title, an owner, a due day and a status. It never links to an answer, a person who answered or a comment.
 * Anyone who may manage surveys sees it; employees do not (the existing "what the company is doing about it" note stays as it is).
 */
export const ACTION_STATUSES = ["PLANNED", "IN_PROGRESS", "DONE", "DROPPED"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = { PLANNED: "Planned", IN_PROGRESS: "In progress", DONE: "Done", DROPPED: "Dropped" };

/** A written outcome is needed once an action is closed (done or dropped), so the record says what happened or why it stopped. */
export const outcomeRequired = (status: ActionStatus): boolean => status === "DONE" || status === "DROPPED";

export const ACTION_TITLE_MAX = 200;
export const ACTION_NOTE_MAX = 1000;

/** Overdue: its day has passed (days are plain "YYYY-MM-DD") and it is neither done nor dropped. An action due today is not overdue yet. */
export const actionOverdue = (status: ActionStatus, dueOn: string, today: string): boolean => !outcomeRequired(status) && dueOn < today;
