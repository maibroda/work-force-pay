/** How an upload's result is shown: the words and the colour of its badge. */
export const STATUS_LABEL: Record<string, { label: string; tone: "gray" | "green" | "amber" | "red" }> = {
  CHECKING: { label: "Being checked", tone: "gray" },
  HAS_ERRORS: { label: "Has errors", tone: "red" },
  READY: { label: "No errors", tone: "green" },
  POSTING: { label: "Being posted", tone: "amber" },
  POST_FAILED: { label: "Posting stopped", tone: "red" },
  SETUP_POSTED: { label: "Setup posted", tone: "green" },
  UNREADABLE: { label: "Could not be used", tone: "red" },
  DISCARDED: { label: "Discarded", tone: "gray" },
};
