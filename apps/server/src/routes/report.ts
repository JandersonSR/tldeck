// Weekly report: JSON, Markdown and "adopt a kaizen proposal as a decision".
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseLang } from '../domain/lang.js';
import { weeklyMarkdown } from '../report/markdown.js';
import type { ReportService } from '../report/service.js';
import { isWeekId } from '../report/week.js';

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Week = z.string().refine(isWeekId, 'week must be a Monday (YYYY-MM-DD)');
const WeekQuery = z.object({ week: Week.optional(), lang: z.string().optional() });
const Adopt = z.object({ owner: z.string().trim().min(1).max(80), decideBy: Day, week: Week.optional() }).strict();

export async function reportRoutes(app: FastifyInstance, opts: { report: ReportService }): Promise<void> {
  const { report } = opts;
  const unavailable = { error: 'storage not configured' };

  app.get('/api/report/weekly', async (req, reply) => {
    const q = WeekQuery.parse(req.query);
    if (!report.store.configured) return reply.code(503).send(unavailable);
    return report.weekly(q.week ?? report.currentWeek());
  });

  app.get('/api/report/weekly.md', async (req, reply) => {
    const q = WeekQuery.parse(req.query);
    if (!report.store.configured) return reply.code(503).send(unavailable);
    const week = q.week ?? report.currentWeek();
    const md = weeklyMarkdown(await report.weekly(week), parseLang(q.lang, report.cfg.contentLang));
    return reply.type('text/markdown; charset=utf-8').header('Content-Disposition', `inline; filename="weekly-${week}.md"`).send(md);
  });

  app.post('/api/report/kaizen/:id/adopt', async (req, reply) => {
    const { id } = z.object({ id: z.string().regex(/^[0-9a-f]{40}$/) }).parse(req.params);
    const body = Adopt.parse(req.body);
    if (!report.store.configured) return reply.code(503).send(unavailable);
    const r = await report.adopt(id, { owner: body.owner, decideBy: body.decideBy, week: body.week });
    if ('error' in r) return reply.code(r.error === 'not_found' ? 404 : 409).send({ error: r.error === 'not_found' ? 'not found' : 'already adopted' });
    return r;
  });
}
