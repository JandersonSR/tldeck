import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import { REPO_ROOT, type Config } from './config.js';
import { makeGuard } from './http/security.js';
import { createMasker } from './privacy/mask.js';
import { agentsRoutes } from './routes/agents.js';
import { boardRoutes } from './routes/board.js';
import { panelRoutes } from './routes/panel.js';
import { SyncService } from './sync/service.js';
import { healthRoutes } from './routes/health.js';
import { featMapRoutes } from './routes/featmaps.js';
import { FeatMapRegistry } from './featmap/registry.js';
import { PrFeatureMapper } from './featmap/pr-features.js';
import { AgentService } from './agents/service.js';
import { runsRoutes } from './routes/runs.js';
import { staffRoutes } from './routes/staff.js';
import { claudeAgentsRoutes } from './routes/claude-agents.js';
import { infraRoutes } from './routes/infra.js';
import { InfraService } from './infra/service.js';
import { officeRoutes } from './routes/office.js';
import { officeAgentsPort } from './office/agents-port.js';
import { OfficeService } from './office/service.js';
import { ClaudeAgents, DemoClaudeAgents } from './sources/claude-agents.js';
import { peopleRoutes } from './routes/people.js';
import { GitHubClient } from './sources/github.js';
import { DeckStore } from './store/store.js';
import { ActivityNotifier } from './activities/notifier.js';
import { activitiesRoutes } from './routes/activities.js';
import { alertsRoutes } from './routes/alerts.js';
import { agentRequestsRoutes } from './routes/agent-requests.js';
import { RequestsRepo } from './agents/requests-repo.js';
import { RequestViews } from './agents/request-view.js';
import { RunsRepo } from './agents/runs-repo.js';
import { AlertHub } from './notify/alert-hub.js';
import { createNtfy } from './notify/ntfy.js';
import { createOsToast } from './notify/os-toast.js';
import { RiskService } from './risk/service.js';
import { MergeService } from './merge/service.js';
import { TraceService } from './trace/service.js';
import { ReportService } from './report/service.js';
import { FlowService } from './flow/service.js';
import { CiService } from './ci/service.js';
import { SloService } from './slo/service.js';
import { startWebhooks } from './webhooks/server.js';
import { riskRoutes } from './routes/risk.js';
import { mergeRoutes } from './routes/merge.js';
import { traceRoutes } from './routes/trace.js';
import { reportRoutes } from './routes/report.js';
import { flowRoutes } from './routes/flow.js';
import { ciRoutes } from './routes/ci.js';
import { sloRoutes } from './routes/slo.js';
import { attentionRoutes } from './routes/attention.js';
import { CatalogService } from './catalog/service.js';
import { DepsService } from './deps/service.js';
import { FinOpsService } from './finops/service.js';
import { LearningService } from './learning/service.js';
import { ApprovalsService } from './approvals/service.js';
import { catalogRoutes } from './routes/catalog.js';
import { depsRoutes } from './routes/deps.js';
import { finopsRoutes } from './routes/finops.js';
import { learningRoutes } from './routes/learning.js';
import { approvalsRoutes } from './routes/approvals.js';

export interface AppDeps { config: Config; store?: DeckStore; serveWeb?: boolean; startSync?: boolean }

export async function buildApp({ config, store = new DeckStore(config.mongo), serveWeb = true, startSync = false }: AppDeps): Promise<FastifyInstance> {
  const mask = createMasker(config.maskExtraPatterns);
  const app = Fastify({
    bodyLimit: 256 * 1024,
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      // No request body, headers or query in the logs (they may hold personal data).
      serializers: {
        req: (req: { method: string; routeOptions?: { url?: string } }) => ({ method: req.method, route: req.routeOptions?.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    },
  });

  const allowed = makeGuard([config.port, config.webDevPort]);
  app.addHook('onRequest', async (req, reply) => {
    const ok = allowed({
      method: req.method,
      host: req.headers.host,
      origin: req.headers.origin,
      marker: req.headers['x-agent-board'] as string | undefined,
    });
    if (!ok) return reply.code(403).send({ error: 'origin not allowed' });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'invalid input', issues: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })) });
    }
    const e = err as Error & { statusCode?: number; stderr?: string };
    const status = e.statusCode && e.statusCode >= 400 ? e.statusCode : 500;
    // git/gh error messages may contain text: masked before they leave.
    const message = mask((e.stderr || e.message || 'erro').split('\n')[0]).text;
    if (status >= 500) app.log.error({ err: { name: e.name, message } }, 'route error');
    return reply.code(status).send({ error: message });
  });

  const featMaps = new FeatMapRegistry(config);
  await app.register(healthRoutes, { config, store, featMaps });
  await app.register(featMapRoutes, { registry: featMaps });
  await app.register(agentsRoutes, { port: config.port, approvalWait: config.approvalWait });

  const sync = new SyncService(config, store, mask, app.log);
  const gh = config.github.org ? new GitHubClient({ token: config.github.token, login: config.github.login }) : undefined;
  await app.register(boardRoutes, { sync, store });
  await app.register(panelRoutes, { store, token: config.panel.readToken });
  const infra = new InfraService(config, store, mask, app.log);
  await app.register(infraRoutes, { infra });
  await app.register(staffRoutes, { config, store, mask, infra, features: new PrFeatureMapper(featMaps, gh) });
  // Demo mode never pops native toasts or pushes to a phone.
  const hub = new AlertHub({
    rules: config.activities.rules, tzOffsetMin: config.team.tzOffsetMin,
    channels: config.demo.on ? {} : { os: createOsToast(config, app.log), ntfy: createNtfy(config.activities.ntfy, app.log, config.port) },
  });
  await app.register(alertsRoutes, { config, hub });
  const office = new OfficeService(config, store, mask, app.log, hub, { gh });
  await app.register(officeRoutes, { office });
  const notifier = new ActivityNotifier(config, store, app.log, hub);
  const views = new RequestViews(new RequestsRepo(store), new RunsRepo(store));
  await app.register(activitiesRoutes, { config, store, mask, notifier, views });
  await app.register(claudeAgentsRoutes, { port: config.demo.on ? new DemoClaudeAgents() : new ClaudeAgents(), mask });

  const risk = new RiskService(config, store, sync, featMaps, mask, app.log, gh);
  const merge = new MergeService(config, store, gh, mask, app.log, hub, () => void sync.run());
  const catalog = new CatalogService(config, mask, app.log);
  const trace = new TraceService(config, store, catalog);
  const flow = new FlowService(config, store, hub);
  const ci = new CiService(config, store, gh, hub, mask, app.log);
  const slo = new SloService(config, store, hub, mask, app.log);
  const deps = new DepsService(config, store, gh, hub, mask, app.log, { catalog, ci });
  const finops = new FinOpsService(config, store, hub, mask, app.log);
  const learning = new LearningService(config, store, mask);
  const approvals = new ApprovalsService(config, store, office, merge, mask, app.log);
  const report = new ReportService(config, store, hub, { risk, flow, ci, slo, infra, learning });
  await app.register(riskRoutes, { risk, store });
  await app.register(mergeRoutes, { merge });
  await app.register(traceRoutes, { trace });
  await app.register(reportRoutes, { report });
  await app.register(flowRoutes, { flow });
  await app.register(ciRoutes, { ci });
  await app.register(sloRoutes, { slo });
  await app.register(catalogRoutes, { catalog });
  await app.register(depsRoutes, { deps });
  await app.register(finopsRoutes, { finops });
  await app.register(learningRoutes, { learning });
  await app.register(approvalsRoutes, { approvals });
  await app.register(attentionRoutes, { sources: [risk, merge, flow, ci, slo, catalog, deps, finops] });

  const agents = new AgentService(config, store, gh, featMaps, mask, app.log);
  await app.register(runsRoutes, { agents });
  const dispatcher = agents.createDispatcher(hub);
  office.attachAgents(officeAgentsPort(agents, dispatcher));
  await app.register(agentRequestsRoutes, { store, mask, requests: agents.requests, runs: agents.runsRepo, views, tasks: agents.tasks, dispatcher });
  await app.register(peopleRoutes, { gh, org: config.github.org });
  if (startSync) app.addHook('onReady', async () => { await agents.init().catch(() => undefined); });
  if (startSync) {
    let webhooks: { close(): Promise<void> } | undefined;
    // onListen, not onReady: a second deck that fails to bind the port must not run jobs (or dispatch) in the background.
    app.addHook('onListen', async () => {
      sync.start(); infra.start(); notifier.start();
      if (!config.demo.on) {
        dispatcher.start(); void office.start();
        risk.start(); flow.start(); ci.start(); slo.start(); report.start();
        deps.start(); finops.start(); approvals.start();
        webhooks = await startWebhooks(config, { sync, infra, office, ci, log: app.log });
      }
    });
    app.addHook('onClose', async () => {
      sync.stop(); infra.stop(); notifier.stop(); dispatcher.stop(); office.stop();
      risk.stop(); flow.stop(); ci.stop(); slo.stop(); report.stop();
      deps.stop(); finops.stop(); approvals.stop();
      await webhooks?.close();
    });
  }

  const webDist = path.join(REPO_ROOT, 'apps', 'web', 'dist');
  if (serveWeb && fs.existsSync(webDist)) {
    // dynamic wildcard: a new web build shows up without restarting the server.
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && req.url !== '/events') return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not found' });
    });
  }

  return app;
}
