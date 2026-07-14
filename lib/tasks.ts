/**
 * Community-task model — the single source of truth for the GTD WL tasks.
 *
 * Honesty note: there is NO real X API verification. Every social task is a
 * self-reported completion claim that an admin verifies manually before GTD WL
 * approval. Opening a task's external link does NOT complete it.
 *
 * Active/required tasks are derived from `enabled`, which follows the pinned
 * launch tweet. While LINKS.pinnedTweet is empty the three pinned-post tasks are
 * disabled ("Coming soon") and excluded from progress → 3 active tasks. Once the
 * tweet is configured they become enabled + required → 6 active tasks.
 */
import {
  hasPinnedTweet,
  xShareUrl,
  LIKE_URL,
  REPOST_URL,
  COMMENT_URL,
  FOLLOW_URL,
} from "./links";

export const TASK_VERSION = "v1";

/** localStorage key for persisted self-reported completion claims. */
export const TASK_STORAGE_KEY = "hoodcitizens_task_progress_v1";

export type TaskId =
  | "follow_x"
  | "like_pinned"
  | "repost_pinned"
  | "comment_pinned"
  | "post_about"
  | "submit_wallet";

/**
 * How a task reaches "completed":
 *  - "manual"         open external link → self-report "Mark completed"
 *  - "manual_tweet"   self-report + a valid Tweet Link is required as proof
 *  - "manual_comment" self-report + a valid Comment Link is required as proof
 *  - "wallet"         auto-completes from a valid EVM wallet (no self-report)
 */
export type CompletionType =
  | "manual"
  | "manual_tweet"
  | "manual_comment"
  | "wallet";

export type TaskKind = "profile" | "pinned" | "share" | "wallet";

export type TaskDef = {
  id: TaskId;
  title: string;
  enabled: boolean;
  required: boolean;
  externalUrl: string | null;
  completionType: CompletionType;
  kind: TaskKind;
};

/** Build the task list for the current pinned-tweet configuration. */
export function getTasks(): TaskDef[] {
  const pinned = hasPinnedTweet;
  return [
    {
      id: "follow_x",
      title: "Follow on X",
      enabled: true,
      required: true,
      externalUrl: FOLLOW_URL,
      completionType: "manual",
      kind: "profile",
    },
    {
      id: "like_pinned",
      title: "Like the announcement post",
      enabled: pinned,
      required: pinned,
      externalUrl: pinned ? LIKE_URL : null,
      completionType: "manual",
      kind: "pinned",
    },
    {
      id: "repost_pinned",
      title: "Repost the announcement post",
      enabled: pinned,
      required: pinned,
      externalUrl: pinned ? REPOST_URL : null,
      completionType: "manual",
      kind: "pinned",
    },
    {
      id: "comment_pinned",
      title: "Comment on the announcement post",
      enabled: pinned,
      required: pinned,
      externalUrl: pinned ? COMMENT_URL : null,
      completionType: "manual_comment",
      kind: "pinned",
    },
    {
      id: "post_about",
      title: "Post about Hood Citizens",
      enabled: true,
      required: true,
      externalUrl: xShareUrl(),
      completionType: "manual_tweet",
      kind: "share",
    },
    {
      id: "submit_wallet",
      title: "Submit EVM wallet",
      enabled: true,
      required: true,
      externalUrl: null,
      completionType: "wallet",
      kind: "wallet",
    },
  ];
}

/** Comment Link is only required while the pinned-post tasks are active. */
export const isCommentRequired = () => hasPinnedTweet;

export type TaskInputs = {
  /** self-reported "Mark completed" flags */
  marks: Partial<Record<TaskId, boolean>>;
  walletValid: boolean;
  tweetValid: boolean;
  commentValid: boolean;
};

/**
 * Derive whether a task is actually complete. Manual tasks need a self-report;
 * proof-backed tasks additionally need their link valid, so a task auto-reverts
 * to incomplete the moment its Tweet/Comment link becomes invalid.
 */
export function isTaskComplete(task: TaskDef, inputs: TaskInputs): boolean {
  if (!task.enabled) return false;
  const marked = inputs.marks[task.id] === true;
  switch (task.completionType) {
    case "wallet":
      return inputs.walletValid;
    case "manual_tweet":
      return marked && inputs.tweetValid;
    case "manual_comment":
      return marked && inputs.commentValid;
    case "manual":
    default:
      return marked;
  }
}
