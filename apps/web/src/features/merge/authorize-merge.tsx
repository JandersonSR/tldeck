// "Authorize merge" button of a PR. Only PRs the server lists as candidates show it. A click runs a live check;
// the merge itself needs a second, explicit click in the dialog after the owner confirms they reviewed the PR.
import { useState } from 'react';
import { GitMerge, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMerge, useMergeCandidates, useMergeCheck, type MergeCheck, type MergeReason } from '@/hooks/use-merge';
import type { TrackedPr } from '@/lib/board-types';
import { k, t } from '@/lib/i18n';

const REASON_TEXT: Record<MergeReason, string> = {
  disabled: k('Merge from the deck is turned off'),
  not_open: k('The PR is not open'),
  draft: k('The PR is a draft'),
  production_base: k('The base is a production branch: merge it by hand'),
  checks_not_green: k('Checks are not all green on the latest commit'),
  not_approved: k('The PR is not approved'),
  not_mergeable: k('GitHub says the PR cannot be merged right now (conflicts or out of date)'),
  method_not_allowed: k('The merge method is not allowed in this repository'),
  sha_mismatch: k('The branch changed after the check'),
  token_permission: k('The GitHub token has no permission to merge'),
};
const METHOD_TEXT = { squash: k('Squash and merge'), merge: k('Merge commit'), rebase: k('Rebase and merge') } as const;
const APPROVAL_TEXT = {
  approved: k('Approved'), changes_requested: k('Changes requested'), review_required: k('Review required'), none: k('No review decision'),
} as const;

export function AuthorizeMergeButton({ pr }: { pr: TrackedPr }) {
  const candidates = useMergeCandidates();
  const [open, setOpen] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [check, setCheck] = useState<MergeCheck | undefined>();
  const checkM = useMergeCheck();
  const mergeM = useMerge(() => { setOpen(false); toast.success(t('Merged')); });

  if (!candidates.data?.items.some(c => c.url === pr.url)) return null;

  const runCheck = () => checkM.mutate(pr.url, { onSuccess: setCheck, onError: (e: Error) => toast.error(e.message) });
  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCheck(undefined); setReviewed(false); setOpen(true);
    runCheck();
  };
  const submit = () => {
    if (!check?.token || !check.method) return;
    mergeM.mutate({ url: check.url, sha: check.sha, method: check.method, token: check.token }, {
      onError: (e: Error) => { toast.error(e.message); runCheck(); setReviewed(false); },
    });
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label={t('Authorize merge: {title}', { title: pr.title })} onClick={start}><GitMerge /></Button>
        </TooltipTrigger>
        <TooltipContent>{t('Authorize merge')}</TooltipContent>
      </Tooltip>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg" onClick={e => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><GitMerge className="size-4" /> {t('Authorize merge')}</DialogTitle>
            <DialogDescription>{t('Nothing merges on its own. This merges exactly the commit shown below.')}</DialogDescription>
          </DialogHeader>
          {checkM.isPending && !check ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t('Checking GitHub…')}</p>
          ) : check ? (
            <div className="space-y-3 text-sm">
              <p className="font-medium">{check.title}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">{t('Branches')}</dt>
                <dd className="font-mono">{check.base} ← {check.head}</dd>
                <dt className="text-muted-foreground">{t('Commit')}</dt>
                <dd><Tooltip><TooltipTrigger asChild><span className="font-mono">{check.sha.slice(0, 7)}</span></TooltipTrigger><TooltipContent className="font-mono">{check.sha}</TooltipContent></Tooltip></dd>
                <dt className="text-muted-foreground">{t('Method')}</dt>
                <dd>{check.method ? t(METHOD_TEXT[check.method]) : '-'}</dd>
                <dt className="text-muted-foreground">{t('Checks')}</dt>
                <dd>{check.checks === 'SUCCESS' ? t('All green') : t('Not green')}</dd>
                <dt className="text-muted-foreground">{t('Approval')}</dt>
                <dd>{t(APPROVAL_TEXT[check.approval])}</dd>
              </dl>
              {check.ready ? (
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox checked={reviewed} onCheckedChange={v => setReviewed(v === true)} aria-label={t('I reviewed this PR')} />
                  {t('I reviewed this PR')}
                </label>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-xs text-destructive">
                  {check.reasons.map(r => <li key={r}>{t(REASON_TEXT[r])}</li>)}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-sm text-destructive">{t('Could not check this PR.')}</p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('Cancel')}</Button>
            {check?.ready && (
              <Button disabled={!reviewed || mergeM.isPending} onClick={submit}>
                {mergeM.isPending ? <Loader2 className="animate-spin" /> : <GitMerge />} {t('Merge {sha}', { sha: check.sha.slice(0, 7) })}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
