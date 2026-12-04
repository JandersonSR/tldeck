// "Authorize merge" button of a PR (placeholder of the shared base; the merge package fills it in).
import type { TrackedPr } from '@/lib/board-types';

export function AuthorizeMergeButton({ pr }: { pr: TrackedPr }) {
  void pr;
  return null;
}
