import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { createLogger } from '@nexora/shared';
import { requestId } from './middleware/requestId.js';
import { csrfGuard } from './middleware/csrf.js';
import { rateLimit } from './middleware/rateLimit.js';
import { authenticate, requireAuth } from './middleware/auth.js';
import { requireWorkspace, requireBusiness } from './middleware/tenant.js';
import { idempotency } from './middleware/idempotency.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createAuthService } from './modules/auth/service.js';
import { authRoutes } from './modules/auth/routes.js';
import { createWorkspaceService } from './modules/workspaces/service.js';
import { workspaceRoutes } from './modules/workspaces/routes.js';
import { createBusinessService } from './modules/businesses/service.js';
import { businessRoutes } from './modules/businesses/routes.js';
import { objectiveRoutes } from './modules/objectives/routes.js';
import { planRoutes } from './modules/plans/routes.js';
import { workflowRoutes } from './modules/workflows/routes.js';
import { createEvents } from './lib/events.js';
import { knowledgeRoutes } from './modules/knowledge/routes.js';
import { videoRoutes } from './modules/videos/routes.js';
import { projectRoutes } from './modules/projects/routes.js';
import { integrationRoutes } from './modules/integrations/routes.js';
import { salesRoutes } from './modules/sales/routes.js';
import { financeRoutes } from './modules/finance/routes.js';
import { supportRoutes } from './modules/support/routes.js';
import { operationsRoutes } from './modules/operations/routes.js';
import { marketingRoutes } from './modules/marketing/routes.js';
import { agentRoutes } from './modules/agents/routes.js';
import { approvalRoutes } from './modules/approvals/routes.js';
import { autonomyRoutes } from './modules/autonomy/routes.js';
import { analyticsRoutes } from './modules/analytics/routes.js';
import { notificationRoutes } from './modules/notifications/routes.js';
import { invitationRoutes } from './modules/invitations/routes.js';
import { auditRoutes } from './modules/audit/routes.js';
import { healthRoutes } from './modules/health/routes.js';
import { aiProviderRoutes, aiBusinessRoutes } from './modules/ai/routes.js';
import { createVault } from '@nexora/security';
import { googleFromEnv, metaFromEnv } from '@nexora/integrations';
import { searchConfigured } from '@nexora/research';
import { createSearch } from '@nexora/knowledge';
import { embedderFromEnv, createGateway, createHealthTracker, redisHealthStore, createPrismaUsageStore, providersFromEnv } from '@nexora/llm-gateway';

/**
 * Build the Express app. Dependencies are injected so tests can use their own clients.
 * @param {{ prisma: import('@prisma/client').PrismaClient, redis: import('ioredis').Redis,
 *           config: import('./config.js').ApiConfig, logger?: import('pino').Logger,
 *           events?: ReturnType<typeof createEvents>,
 *           webSearch?: boolean, embedder?: ReturnType<typeof embedderFromEnv>,
 *           vault?: ReturnType<typeof createVault>, google?: ReturnType<typeof googleFromEnv>, meta?: ReturnType<typeof metaFromEnv>, fetch?: typeof globalThis.fetch,
 *           llmProviders?: ReturnType<typeof providersFromEnv> }} deps
 */
export function createApp({ prisma, redis, config, logger = createLogger('api'), events = createEvents({ redis, logger }), webSearch = searchConfigured(), embedder = embedderFromEnv(), llmProviders = providersFromEnv(), vault = createVault(), google = googleFromEnv(), meta = metaFromEnv(), fetch }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(requestId);
  app.use(pinoHttp({
    logger,
    genReqId: (req) => req.id,
    autoLogging: config.NODE_ENV !== 'test' && { ignore: (req) => req.url.startsWith('/api/v1/health') },
    serializers: {
      // Without what follows "?": it can hold a customer's name that was searched for, or a one-time code from Google.
      req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  }));
  app.use(helmet());
  app.use(cors({
    origin: config.WEB_ORIGIN,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Retry-After'],
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const authService = createAuthService({ prisma, config });
  const workspaceService = createWorkspaceService({ prisma });
  const businessService = createBusinessService({ prisma });
  const idem = idempotency(prisma);
  // The API only reads provider status; LLM calls run in workers (Phase 4). Health is shared via Redis.
  const gateway = createGateway({
    providers: llmProviders, logger,
    health: createHealthTracker({ store: redisHealthStore(redis) }),
    usageStore: createPrismaUsageStore({ prisma, defaultMonthlyLimitUsd: config.LLM_DEFAULT_MONTHLY_BUDGET_USD }),
  });

  const authLimiter = rateLimit({ redis, logger, name: 'auth', limit: config.RATE_LIMIT_AUTH_PER_MIN,
    key: (req) => req.ip ?? 'unknown' });
  const apiLimiter = rateLimit({ redis, logger, name: 'api', limit: config.RATE_LIMIT_API_PER_MIN,
    key: (req) => req.auth?.userId ?? req.ip ?? 'unknown' });

  const v1 = express.Router();
  v1.use('/health', healthRoutes({ prisma, redis }));
  v1.use(csrfGuard);
  v1.use(authenticate(authService));
  const invitations = invitationRoutes({ prisma, authLimiter });
  v1.use('/auth', authRoutes({ authService, config, prisma, authLimiter, limiter: (o) => rateLimit({ redis, logger, ...o }), invitedEmail: invitations.invitedEmail }));

  const integration = integrationRoutes({ prisma, redis, vault, google, meta, webOrigin: config.WEB_ORIGIN, fetch, logger });
  v1.use('/oauth', authLimiter, integration.callback);

  v1.use('/invitations', invitations.links);

  v1.use(requireAuth, apiLimiter);
  const ws = workspaceRoutes({ workspaceService, idempotency: idem });
  const biz = businessRoutes({ businessService, idempotency: idem });
  v1.use('/workspaces', ws.root);

  const wsPath = '/workspaces/:workspaceId';
  const bizPath = `${wsPath}/businesses/:businessId`;
  v1.use(wsPath, requireWorkspace(prisma));
  v1.use(`${wsPath}/businesses`, biz.list);
  v1.use(bizPath, requireBusiness(prisma));
  v1.use(`${bizPath}/objectives`, objectiveRoutes({ prisma }));
  // Every successful change in a business refreshes the pages that have it open.
  v1.use(bizPath, (req, res, next) => {
    if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) events.publish(req.tenant.businessId); });
    next();
  });
  /** The worker refreshes this key while it runs (apps/worker). */
  const workerOnline = async () => { try { return (await redis.exists('worker:heartbeat')) === 1; } catch { return false; } };
  const agent = agentRoutes({ prisma, workerOnline, webSearch });
  const flow = workflowRoutes({ prisma, events, idempotency: idem });
  v1.use(`${bizPath}/workflows`, flow.workflows);
  v1.use(`${bizPath}/tasks`, flow.tasks);
  v1.use(`${bizPath}/events`, flow.stream);
  v1.use(`${bizPath}/agents`, agent.agents);
  v1.use(`${bizPath}/agent-runs`, agent.runs);
  const approvals = approvalRoutes({ prisma });
  v1.use(`${bizPath}/approvals`, approvals.business);
  v1.use(`${bizPath}/autonomy`, autonomyRoutes({ prisma }));
  v1.use(`${bizPath}/audit-logs`, auditRoutes({ prisma }));
  v1.use(`${bizPath}/knowledge`, knowledgeRoutes({ prisma, embedder, search: createSearch({ prisma, embedder, logger }) }));
  v1.use(`${bizPath}/videos`, videoRoutes({ prisma }));
  v1.use(`${bizPath}/projects`, projectRoutes({ prisma }));
  const marketing = marketingRoutes({ prisma });
  v1.use(`${bizPath}/campaigns`, marketing.campaigns);
  v1.use(`${bizPath}/content`, marketing.content);
  v1.use(`${bizPath}/sales`, salesRoutes({ prisma, vault, fetch }));
  v1.use(`${bizPath}/integrations`, integration.business);
  v1.use(`${bizPath}/finance`, financeRoutes({ prisma }));
  v1.use(`${bizPath}/tickets`, supportRoutes({ prisma }));
  v1.use(`${bizPath}/operations`, operationsRoutes({ prisma }));
  v1.use(`${bizPath}/plans`, planRoutes({ prisma }));
  v1.use(`${bizPath}/analytics`, analyticsRoutes({ prisma }));
  v1.use(`${bizPath}/ai`, aiBusinessRoutes({ prisma, config }));
  v1.use(bizPath, biz.scoped);
  v1.use(`${wsPath}/notifications`, notificationRoutes({ prisma, config }));
  v1.use(`${wsPath}/invitations`, invitations.scoped);
  v1.use(`${wsPath}/approvals`, approvals.workspace);
  v1.use(`${wsPath}/audit-logs`, auditRoutes({ prisma }));
  v1.use(`${wsPath}/ai`, aiProviderRoutes({ gateway }));
  v1.use(wsPath, ws.scoped);

  app.use('/api/v1', v1);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
